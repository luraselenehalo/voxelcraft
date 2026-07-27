import type { AtlasInfo, MesherTables, ChunkMeshResult } from './Mesher';
import { PAD } from './Mesher';
import type { MeshRequest, MeshResponse } from './protocol';

export { PAD };

type MeshCallback = (result: ChunkMeshResult) => void;

interface PendingJob {
  request: MeshRequest;
  cb: MeshCallback;
}

/**
 * A small pool of mesher Web Workers. Meshing happens off the main thread so
 * chunk loading never blocks the render loop (PLAN Phase 5).
 */
export class MesherPool {
  private readonly workers: Worker[] = [];
  private readonly busy: boolean[] = [];
  private readonly queue: PendingJob[] = [];
  private readonly pending = new Map<number, MeshCallback>();
  private nextId = 1;

  constructor(tables: MesherTables, atlas: AtlasInfo, size = MesherPool.defaultSize()) {
    for (let i = 0; i < size; i++) {
      const worker = new Worker(new URL('./mesher.worker.ts', import.meta.url), { type: 'module' });
      worker.postMessage({ type: 'init', tables, atlas });
      const workerIndex = i;
      worker.onmessage = (e: MessageEvent<MeshResponse>) => this.onResult(workerIndex, e.data);
      this.workers.push(worker);
      this.busy.push(false);
    }
  }

  private static defaultSize(): number {
    const cores = (typeof navigator !== 'undefined' && navigator.hardwareConcurrency) || 4;
    return Math.max(1, Math.min(4, cores - 1));
  }

  /** Number of jobs queued or in flight — used to throttle submissions. */
  get pendingCount(): number {
    return this.queue.length + this.pending.size;
  }

  /** Submit padded volumes for meshing. The volume buffers are transferred. */
  mesh(
    cx: number,
    cy: number,
    cz: number,
    volume: Uint16Array,
    sky: Uint8Array,
    block: Uint8Array,
    state: Uint8Array | null,
    smooth: boolean,
    cb: MeshCallback,
  ): void {
    const request: MeshRequest = { type: 'mesh', id: this.nextId++, cx, cy, cz, volume, sky, block, state, smooth };
    this.queue.push({ request, cb });
    this.dispatch();
  }

  private dispatch(): void {
    for (let i = 0; i < this.workers.length && this.queue.length > 0; i++) {
      if (this.busy[i]) continue;
      const job = this.queue.shift()!;
      this.busy[i] = true;
      this.pending.set(job.request.id, job.cb);
      const transfer: ArrayBuffer[] = [
        job.request.volume.buffer as ArrayBuffer,
        job.request.sky.buffer as ArrayBuffer,
        job.request.block.buffer as ArrayBuffer,
      ];
      if (job.request.state) transfer.push(job.request.state.buffer as ArrayBuffer);
      this.workers[i]!.postMessage(job.request, transfer);
    }
  }

  private onResult(workerIndex: number, res: MeshResponse): void {
    this.busy[workerIndex] = false;
    const cb = this.pending.get(res.id);
    this.pending.delete(res.id);
    if (cb) cb({ opaque: res.opaque, transparent: res.transparent, cutout: res.cutout, emissive: res.emissive });
    this.dispatch();
  }

  dispose(): void {
    for (const w of this.workers) w.terminate();
  }
}
