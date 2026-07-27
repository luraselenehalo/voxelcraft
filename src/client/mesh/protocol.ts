import type { AtlasInfo, MesherTables, MeshArrays } from './Mesher';

export interface InitMessage {
  type: 'init';
  tables: MesherTables;
  atlas: AtlasInfo;
}

export interface MeshRequest {
  type: 'mesh';
  id: number;
  cx: number;
  cy: number;
  cz: number;
  /** padded 18³ voxel volume (Uint16: block ids are no longer capped at 255) */
  volume: Uint16Array;
  /** padded 18³ sky-light volume (0..15) */
  sky: Uint8Array;
  /** padded 18³ block-light volume (0..15) */
  block: Uint8Array;
  /**
   * padded 18³ per-block state volume, or null when nothing in range is stateful.
   * Omitted for stateless terrain so the common case transfers nothing extra.
   */
  state?: Uint8Array | null;
  /** Fancy = smooth lighting + AO; Fast = flat per-face */
  smooth: boolean;
}

export interface MeshResponse {
  type: 'mesh';
  id: number;
  cx: number;
  cy: number;
  cz: number;
  opaque: MeshArrays | null;
  transparent: MeshArrays | null;
  cutout: MeshArrays | null;
  emissive: MeshArrays | null;
}

export type ToWorker = InitMessage | MeshRequest;
