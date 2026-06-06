// Renders other players from server snapshots (M2). Each remote is an Avatar
// (the same body used in third-person) driven by an interpolation buffer ~100ms
// behind real time, so movement looks smooth on Wi-Fi. Skins come from the lobby
// roster; positions/orientation from snapshots.

import * as THREE from 'three';
import { Avatar } from '../player/Avatar';
import { Nametag } from './Nametag';
import type { LobbyPlayer, PlayerSnapshot } from '../../shared/protocol';
import { INTERP_DELAY_MS } from '../../shared/gameRules';

const NAMETAG_HEIGHT = 2.35; // blocks above the avatar's feet

interface Sample {
  t: number;
  x: number;
  y: number;
  z: number;
  yaw: number;
  pitch: number;
}

interface Remote {
  avatar: Avatar;
  nametag: Nametag;
  buf: Sample[];
  lastPos: THREE.Vector3;
  skin: string;
}

function lerpAngle(a: number, b: number, t: number): number {
  let d = b - a;
  while (d > Math.PI) d -= Math.PI * 2;
  while (d < -Math.PI) d += Math.PI * 2;
  return a + d * t;
}

export class RemotePlayers {
  private readonly map = new Map<string, Remote>();
  private readonly roster = new Map<string, { name: string; skin: string }>();
  private readonly tmp = new THREE.Vector3();

  constructor(private readonly scene: THREE.Scene) {}

  /** Update names/skins from a lobby broadcast; rebuild any avatar whose skin changed. */
  setRoster(players: LobbyPlayer[]): void {
    this.roster.clear();
    for (const p of players) this.roster.set(p.id, { name: p.name, skin: p.skin });
    for (const [id, r] of this.map) {
      const skin = this.roster.get(id)?.skin;
      if (skin && skin !== r.skin) {
        r.skin = skin;
        r.avatar.rebuild({ skinId: skin, slim: false });
        r.avatar.setVisible(true);
      }
    }
  }

  /** Ingest a snapshot: buffer transforms for each remote, create/remove as needed. */
  onSnapshot(players: PlayerSnapshot[], selfId: string, nowMs: number): void {
    const seen = new Set<string>();
    for (const p of players) {
      if (p.id === selfId || p.dead) continue; // self + ghosts (dead) are not rendered
      seen.add(p.id);
      let r = this.map.get(p.id);
      if (!r) r = this.create(p.id);
      r.buf.push({ t: nowMs, x: p.pos[0], y: p.pos[1], z: p.pos[2], yaw: p.yaw, pitch: p.pitch });
      if (r.buf.length > 24) r.buf.shift();
      r.nametag.setText(this.roster.get(p.id)?.name ?? '', p.kills, p.qCorrect, p.coins);
    }
    for (const id of [...this.map.keys()]) if (!seen.has(id)) this.remove(id);
  }

  /** Flash a remote player's body red (they took a hit). No-op if not rendered. */
  flashHit(id: string): void {
    this.map.get(id)?.avatar.flashHit();
  }

  private create(id: string): Remote {
    const avatar = new Avatar(this.scene);
    const skin = this.roster.get(id)?.skin ?? 'classic';
    avatar.rebuild({ skinId: skin, slim: false });
    avatar.setVisible(true);
    const r: Remote = { avatar, nametag: new Nametag(this.scene), buf: [], lastPos: new THREE.Vector3(), skin };
    this.map.set(id, r);
    return r;
  }

  private remove(id: string): void {
    const r = this.map.get(id);
    if (!r) return;
    r.avatar.remove();
    r.nametag.dispose();
    this.map.delete(id);
  }

  /** Advance every remote avatar toward its interpolated transform. */
  update(dt: number, nowMs: number): void {
    const renderT = nowMs - INTERP_DELAY_MS;
    for (const r of this.map.values()) {
      const s = sample(r.buf, renderT);
      if (!s) continue;
      this.tmp.set(s.x, s.y, s.z);
      const speed = Math.min(8, this.tmp.distanceTo(r.lastPos) / Math.max(dt, 1e-3));
      r.lastPos.copy(this.tmp);
      r.avatar.update(dt, this.tmp, s.yaw, s.pitch, speed, true);
      r.nametag.setPosition(s.x, s.y + NAMETAG_HEIGHT, s.z);
    }
  }

  clear(): void {
    for (const id of [...this.map.keys()]) this.remove(id);
    this.roster.clear();
  }
}

/** Interpolate the buffered samples at time `rt` (clamped to the buffer ends). */
function sample(buf: Sample[], rt: number): Sample | null {
  if (buf.length === 0) return null;
  if (rt <= buf[0]!.t) return buf[0]!;
  const lastIdx = buf.length - 1;
  if (rt >= buf[lastIdx]!.t) return buf[lastIdx]!;
  for (let i = 0; i < lastIdx; i++) {
    const a = buf[i]!;
    const b = buf[i + 1]!;
    if (rt >= a.t && rt <= b.t) {
      const f = (rt - a.t) / Math.max(1e-3, b.t - a.t);
      return {
        t: rt,
        x: a.x + (b.x - a.x) * f,
        y: a.y + (b.y - a.y) * f,
        z: a.z + (b.z - a.z) * f,
        yaw: lerpAngle(a.yaw, b.yaw, f),
        pitch: a.pitch + (b.pitch - a.pitch) * f,
      };
    }
  }
  return buf[lastIdx]!;
}
