import { openDB, type IDBPDatabase } from 'idb';
import { Chunk } from '../world/Chunk';
import { chunkKey, localIndex, worldToChunk, worldToLocal, type ChunkKey } from '../world/coords';
import { mergeSettings, type Settings } from '../core/Settings';

const DB_NAME = 'voxelcraft';
const DB_VERSION = 1;
const STORE_EDITS = 'edits';
const STORE_META = 'meta';
const SAVE_DEBOUNCE_MS = 800;

interface StoredEdits {
  i: number[]; // local indices
  v: number[]; // block ids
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

      const keys = (await this.db.getAllKeys(STORE_EDITS)) as ChunkKey[];
      const values = (await this.db.getAll(STORE_EDITS)) as StoredEdits[];
      for (let i = 0; i < keys.length; i++) {
        const stored = values[i];
        if (!stored) continue;
        const map = new Map<number, number>();
        for (let j = 0; j < stored.i.length; j++) map.set(stored.i[j]!, stored.v[j]!);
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
    for (const [idx, id] of map) {
      const lx = idx & 15;
      const ly = (idx >> 4) & 15;
      const lz = (idx >> 8) & 15;
      chunk.set(lx, ly, lz, id);
    }
  }

  /** Record a player edit at world coords and schedule a debounced save. */
  recordEdit(x: number, y: number, z: number, id: number): void {
    const key = chunkKey(worldToChunk(x), worldToChunk(y), worldToChunk(z));
    const idx = localIndex(worldToLocal(x), worldToLocal(y), worldToLocal(z));
    let map = this.edits.get(key);
    if (!map) {
      map = new Map();
      this.edits.set(key, map);
    }
    map.set(idx, id);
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
      const stored: StoredEdits = { i: [...map.keys()], v: [...map.values()] };
      await tx.store.put(stored, key);
    }
    await tx.done;
  }

  /** Wipe the saved world (used by a "new world" action). */
  async reset(): Promise<void> {
    this.edits.clear();
    this.dirty.clear();
    if (!this.db) return;
    await this.db.clear(STORE_EDITS);
    await this.db.clear(STORE_META);
  }
}
