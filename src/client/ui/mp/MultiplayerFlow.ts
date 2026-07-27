// Orchestrates the M1 multiplayer menu flow: Join → Lobby (student) or
// HostLanding (teacher), driven by one Connection. Kept self-contained so main.ts
// only needs to call openJoin()/openHost() and provide an onExit (back to menu).
// On start it hands the live connection to the in-world game (M2) without closing it.

import { Connection } from '../../net/Connection';
import type { JoinInfo } from '../../net/NetClient';
import type { LobbyPlayer, ServerMessage } from '../../../shared/protocol';
import { JoinScreen } from './JoinScreen';
import { LobbyScreen } from './LobbyScreen';
import { HostLanding } from './HostLanding';

export interface MultiplayerCallbacks {
  onExit: () => void;
  onStarted?: (conn: Connection, role: 'host' | 'player', players: LobbyPlayer[], joinInfo: JoinInfo | null) => void;
}

export class MultiplayerFlow {
  private readonly join: JoinScreen;
  private readonly lobby: LobbyScreen;
  private readonly host: HostLanding;
  private conn: Connection | null = null;
  private unsub: Array<() => void> = [];
  private started = false;
  private joinInfo: JoinInfo | null = null;
  private latestPlayers: LobbyPlayer[] = [];

  constructor(parent: HTMLElement, private readonly cb: MultiplayerCallbacks) {
    this.join = new JoinScreen(parent, {
      onJoin: (code, name, skin) => this.startAsPlayer(code, name, skin),
      onBack: () => this.exit(),
    });
    this.lobby = new LobbyScreen(parent, { onLeave: () => this.exit() });
    this.host = new HostLanding(parent, { onStart: () => this.conn?.send({ t: 'host:start' }) });
  }

  openJoin(): void {
    this.hideAll();
    this.join.show();
  }

  openHost(): void {
    this.hideAll();
    this.host.show();
    this.openConnection(true);
  }

  private startAsPlayer(code: string, name: string, skin: string): void {
    this.joinInfo = { code, name, skin };
    this.openConnection(false);
    const conn = this.conn!;
    this.unsub.push(
      conn.onStatus((up) => {
        if (up) conn.send({ t: 'join', code, name, skin });
        this.lobby.setDisconnected(!up);
      }),
    );
    this.hideAll();
    this.lobby.show();
  }

  private openConnection(asHost: boolean): void {
    this.teardownConn();
    const conn = new Connection(asHost);
    this.conn = conn;
    this.unsub.push(conn.onMessage((m) => this.onMessage(m)));
    conn.connect();
  }

  private onMessage(msg: ServerMessage): void {
    switch (msg.t) {
      case 'welcome':
        this.lobby.setCode(msg.code);
        if (this.conn?.role === 'host') this.host.setInfo(msg.code, []);
        break;
      case 'hostInfo':
        this.host.setInfo(msg.code, msg.urls);
        break;
      case 'lobby':
        this.latestPlayers = msg.players;
        this.host.setPlayers(msg.players);
        this.lobby.setPlayers(msg.players, this.conn?.playerId ?? '');
        if (msg.phase !== 'lobby' && !this.started) this.onStart();
        break;
      case 'error': {
        const refusal =
          msg.reason === 'wrong-code'
            ? 'Wrong room code — check the host screen.'
            : msg.reason === 'room-full'
              ? 'This room is full — ask the teacher to make space.'
              : msg.reason === 'too-many-connections'
                ? 'Too many tabs open from this computer — close the others and try again.'
                : null;
        if (refusal) {
          this.join.showError(refusal);
          this.lobby.hide();
          this.join.show();
        }
        break;
      }
      default:
        break;
    }
  }

  private onStart(): void {
    this.started = true;
    this.host.setStarting();
    this.lobby.setStarting();
    const conn = this.conn!;
    const role = conn.role;
    this.unsub.forEach((u) => u());
    this.unsub = [];
    this.conn = null; // we no longer own it; exit() must not close it
    this.hideAll();
    this.cb.onStarted?.(conn, role, this.latestPlayers, this.joinInfo);
  }

  private hideAll(): void {
    this.join.hide();
    this.lobby.hide();
    this.host.hide();
  }

  private teardownConn(): void {
    this.unsub.forEach((u) => u());
    this.unsub = [];
    this.conn?.close();
    this.conn = null;
  }

  exit(): void {
    this.teardownConn();
    this.started = false;
    this.hideAll();
    this.cb.onExit();
  }
}
