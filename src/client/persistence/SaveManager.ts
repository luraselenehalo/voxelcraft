import { openDB, type IDBPDatabase } from 'idb';
import { Chunk } from '../world/Chunk';
import { chunkKey, localIndex, worldToChunk, worldToLocal, type ChunkKey } from '../world/coords';
import { mergeSettings, type Settings } from '../core/Settings';

const DB_NAME = 'voxelcraft';
const DB_VERSION = 1;
const STORE_EDITS = 'edits';
const STORE_META = 'meta';
const SAVE_DEBOUNCE_MS = 800;

/** Block id (16 bits) + state (8 bits) in one JS number, so the edit map stays flat. */
function pack(id: number, state: number): number {
  return (id & 0xffff) | ((state & 0xff) << 16);
}

/** Save format version written into each record. Absent → the original (v1) layout,
 *  which had no per-block state. Block ids widened to Uint16 in v2, but ids were always
 *  stored as plain JS numbers here, so v1 records load unchanged. */
const SAVE_FORMAT = 2;

interface StoredEdits {
  ver?: number; // undefined = v1
  i: number[]; // local indices
  v: number[]; // block ids
  s?: number[]; // per-block state bits (v2+); omitted entirely when all zero
}

/**
 * Persists only the blocks the player changed (a diff from what the generator
 * produced). On load, generated chunks get these edits re-applied; everything
 * else is regenerated from the seed. (PLAN Phase 6)
 */
export class SaveManager {
  private db: IDBPDatabase | null = null;
  private seed = 1;
  private settings: Settings = mergeSettings(null);
  /** true when no settings were stored yet (lets us auto-pick a device preset once) */
  private firstRun = true;
  /** raw survival inventory record from IndexedDB (validated by the inventory module) */
  private storedInventory: unknown = undefined;
  /** raw survival health record from IndexedDB */
  private storedHealth: { health?: number; air?: number } | undefined = undefined;
  /** chunkKey → (local index → block id packed with its state: id | state<<16) */
  private readonly edits = new Map<ChunkKey, Map<number, number>>();
  private readonly dirty = new Set<ChunkKey>();
  private timer: ReturnType<typeof setTimeout> | null = null;

  async open(): Promise<void> {
    try {
      this.db = await openDB(DB_NAME, DB_VERSION, {
        upgrade(db) {
          if (!db.objectStoreNames.contains(STORE_EDITS)) db.createObjectStore(STORE_EDITS);
          if (!db.objectStoreNames.contains(STORE_META)) db.createObjectStore(STORE_META);
        },
      });

      const storedSeed = (await this.db.get(STORE_META, 'seed')) as number | undefined;
      if (typeof storedSeed === 'number') {
        this.seed = storedSeed;
      } else {
        this.seed = (Math.random() * 0x7fffffff) | 0;
        await this.db.put(STORE_META, this.seed, 'seed');
      }

      const storedSettings = (await this.db.get(STORE_META, 'settings')) as Partial<Settings> | undefined;
      this.firstRun = storedSettings === undefined;
      this.settings = mergeSettings(storedSettings);
      this.storedInventory = await this.db.get(STORE_META, 'inventory');
      this.storedHealth = (await this.db.get(STORE_META, 'health')) as { health?: number; air?: number } | undefined;

      const keys = (await this.db.getAllKeys(STORE_EDITS)) as ChunkKey[];
      const values = (await this.db.getAll(STORE_EDITS)) as StoredEdits[];
      for (let i = 0; i < keys.length; i++) {
        const stored = values[i];
        if (!stored) continue;
        const map = new Map<number, number>();
        for (let j = 0; j < stored.i.length; j++) {
          // v1 records have no `s` — every block was stateless, so 0 is exactly right
          map.set(stored.i[j]!, pack(stored.v[j]!, stored.s?.[j] ?? 0));
        }
        this.edits.set(keys[i]!, map);
      }

      window.addEventListener('pagehide', () => void this.flush());
      document.addEventListener('visibilitychange', () => {
        if (document.visibilityState === 'hidden') void this.flush();
      });
    } catch (err) {
      console.warn('[SaveManager] persistence unavailable, running in-memory only:', err);
      this.db = null;
      this.seed = 1337;
    }
  }

  getSeed(): number {
    return this.seed;
  }

  /** The survival inventory as stored (raw — the caller deserialises it defensively). */
  getStoredInventory(): unknown {
    return this.storedInventory;
  }

  /** Persist the survival inventory (fire-and-forget, like settings). */
  saveInventory(data: unknown): void {
    this.storedInventory = data;
    if (this.db) void this.db.put(STORE_META, data, 'inventory');
  }

  /** Survival health/air as stored, or undefined for a fresh world. */
  getStoredHealth(): { health?: number; air?: number } | undefined {
    return this.storedHealth;
  }

  /** Written on health-changing events only — never per tick. */
  saveHealth(data: { health: number; air: number }): void {
    this.storedHealth = data;
    if (this.db) void this.db.put(STORE_META, data, 'health');
  }

  getSettings(): Settings {
    return this.settings;
  }

  /** True the first time the game runs (no settings persisted yet). */
  isFirstRun(): boolean {
    return this.firstRun;
  }

  /** Merge a partial settings change and persist it (fire-and-forget). */
  saveSettings(partial: Partial<Settings>): Settings {
    this.settings = mergeSettings({ ...this.settings, ...partial });
    if (this.db) void this.db.put(STORE_META, this.settings, 'settings');
    return this.settings;
  }

  /** Re-apply any stored edits onto a freshly generated chunk. */
  applyEdits(chunk: Chunk): void {
    const map = this.edits.get(chunkKey(chunk.cx, chunk.cy, chunk.cz));
    if (!map) return;
    for (const [idx, packed] of map) {
      const lx = idx & 15;
      const ly = (idx >> 4) & 15;
      const lz = (idx >> 8) & 15;
      chunk.set(lx, ly, lz, packed & 0xffff, packed >>> 16);
    }
  }

  /** Record a player edit at world coords and schedule a debounced save. */
  recordEdit(x: number, y: number, z: number, id: number, state = 0): void {
    const key = chunkKey(worldToChunk(x), worldToChunk(y), worldToChunk(z));
    const idx = localIndex(worldToLocal(x), worldToLocal(y), worldToLocal(z));
    let map = this.edits.get(key);
    if (!map) {
      map = new Map();
      this.edits.set(key, map);
    }
    map.set(idx, pack(id, state));
    this.dirty.add(key);
    this.scheduleSave();
  }

  private scheduleSave(): void {
    if (!this.db) return;
    if (this.timer) clearTimeout(this.timer);
    this.timer = setTimeout(() => void this.flush(), SAVE_DEBOUNCE_MS);
  }

  /** Persist all dirty chunks to IndexedDB. */
  async flush(): Promise<void> {
    if (!this.db || this.dirty.size === 0) return;
    if (this.timer) {
      clearTimeout(this.timer);
      this.timer = null;
    }
    const keys = [...this.dirty];
    this.dirty.clear();
    const tx = this.db.transaction(STORE_EDITS, 'readwrite');
    for (const key of keys) {
      const map = this.edits.get(key);
      if (!map || map.size === 0) {
        await tx.store.delete(key);
        continue;
      }
      const idx: number[] = [];
      const ids: number[] = [];
      const states: number[] = [];
      let anyState = false;
      for (const [i, packed] of map) {
        idx.push(i);
        ids.push(packed & 0xffff);
        const s = packed >>> 16;
        states.push(s);
        if (s !== 0) anyState = true;
      }
      // keep stateless worlds byte-identical in size to the old format
      const stored: StoredEdits = anyState
        ? { ver: SAVE_FORMAT, i: idx, v: ids, s: states }
        : { ver: SAVE_FORMAT, i: idx, v: ids };
      await tx.store.put(stored, key);
    }
    await tx.done;
  }

  /** Wipe the saved world (used by a "new world" action). */
  async reset(): Promise<void> {
    this.edits.clear();
    this.dirty.clear();
    this.storedInventory = undefined; // a new world starts empty-handed
    this.storedHealth = undefined;
    if (!this.db) return;
    await this.db.clear(STORE_EDITS);
    await this.db.clear(STORE_META);
  }
}
