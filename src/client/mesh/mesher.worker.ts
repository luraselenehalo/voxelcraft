/// <reference lib="webworker" />
import { buildChunkMesh, type AtlasInfo, type MesherTables, type MeshArrays } from './Mesher';
import type { ToWorker, MeshResponse } from './protocol';

let tables: MesherTables | null = null;
let atlas: AtlasInfo | null = null;

const ctx = self as unknown as DedicatedWorkerGlobalScope;

function collectBuffers(m: MeshArrays | null, out: ArrayBuffer[]): void {
  if (!m) return;
  out.push(
    m.positions.buffer as ArrayBuffer,
    m.uv.buffer as ArrayBuffer,
    m.color.buffer as ArrayBuffer,
    m.index.buffer as ArrayBuffer,
  );
}

ctx.onmessage = (e: MessageEvent<ToWorker>) => {
  const msg = e.data;
  if (msg.type === 'init') {
    tables = msg.tables;
    atlas = msg.atlas;
    return;
  }
  // mesh
  if (!tables || !atlas) return;
  const { opaque, transparent, cutout, emissive } = buildChunkMesh(
    msg.volume,
    msg.sky,
    msg.block,
    msg.state ?? null,
    tables,
    atlas,
    msg.smooth,
  );
  const response: MeshResponse = {
    type: 'mesh',
    id: msg.id,
    cx: msg.cx,
    cy: msg.cy,
    cz: msg.cz,
    opaque,
    transparent,
    cutout,
    emissive,
  };
  // transfer all geometry buffers back (no large clones — PLAN §8)
  const transfer: ArrayBuffer[] = [];
  collectBuffers(opaque, transfer);
  collectBuffers(transparent, transfer);
  collectBuffers(cutout, transfer);
  collectBuffers(emissive, transfer);
  ctx.postMessage(response, transfer);
};
