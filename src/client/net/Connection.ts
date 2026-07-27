// WebSocket client to the host server. Sends typed ClientMessages and dispatches
// ServerMessages to subscribers. Same-origin: the page is served by the host
// server on :8888, so the socket targets `location.host` automatically.

import { decode, encode, type ClientMessage, type ServerMessage } from '../../shared/protocol';

export type ServerHandler = (msg: ServerMessage) => void;
export type StatusHandler = (connected: boolean) => void;

/** A per-TAB id, kept in sessionStorage so a reload reclaims the same player slot but
 *  separate tabs on one machine are distinct players (needed for multi-tab testing). */
function reconnectToken(): string {
  try {
    const k = 'voxelcraft-mp-token';
    let t = sessionStorage.getItem(k);
    if (!t) {
      t = 'tok-' + Math.random().toString(36).slice(2) + Date.now().toString(36);
      sessionStorage.setItem(k, t);
    }
    return t;
  } catch {
    return 'tok-' + Math.random().toString(36).slice(2); // storage blocked → per-connection token
  }
}

export class Connection {
  private ws: WebSocket | null = null;
  private readonly url: string;
  private readonly handlers = new Set<ServerHandler>();
  private readonly statusHandlers = new Set<StatusHandler>();
  private manualClose = false;
  private reconnectTimer: ReturnType<typeof setTimeout> | null = null;

  /** populated from the server `welcome` */
  playerId = '';
  role: 'host' | 'player' = 'player';
  code = '';
  connected = false;

  constructor(asHost: boolean) {
    const proto = location.protocol === 'https:' ? 'wss:' : 'ws:';
    const params = new URLSearchParams();
    if (asHost) params.set('host', '1');
    params.set('token', reconnectToken()); // stable per-browser id → reclaim our slot after a blip
    this.url = `${proto}//${location.host}/?${params.toString()}`;
  }

  connect(): void {
    this.manualClose = false;
    let ws: WebSocket;
    try {
      ws = new WebSocket(this.url);
    } catch {
      this.scheduleReconnect();
      return;
    }
    this.ws = ws;
    ws.onopen = () => {
      this.connected = true;
      this.statusHandlers.forEach((h) => h(true));
    };
    ws.onmessage = (e) => {
      let msg: ServerMessage;
      try {
        msg = decode<ServerMessage>(String(e.data));
      } catch {
        return;
      }
      if (msg.t === 'welcome') {
        this.playerId = msg.playerId;
        this.role = msg.role;
        this.code = msg.code;
      } else if (
        msg.t === 'error' &&
        (msg.reason === 'kicked' || msg.reason === 'room-full' || msg.reason === 'too-many-connections')
      ) {
        // the server refused this socket on purpose — retrying every second forever would
        // just hammer the host and show the student nothing
        this.manualClose = true;
      }
      this.handlers.forEach((h) => h(msg));
    };
    ws.onclose = () => {
      this.connected = false;
      this.statusHandlers.forEach((h) => h(false));
      if (!this.manualClose) this.scheduleReconnect();
    };
    ws.onerror = () => {
      try {
        ws.close();
      } catch {
        /* ignore */
      }
    };
  }

  private scheduleReconnect(): void {
    if (this.reconnectTimer) return;
    this.reconnectTimer = setTimeout(() => {
      this.reconnectTimer = null;
      this.connect();
    }, 1000);
  }

  onMessage(h: ServerHandler): () => void {
    this.handlers.add(h);
    return () => this.handlers.delete(h);
  }

  onStatus(h: StatusHandler): () => void {
    this.statusHandlers.add(h);
    return () => this.statusHandlers.delete(h);
  }

  send(msg: ClientMessage): void {
    if (this.ws && this.connected) this.ws.send(encode(msg));
  }

  close(): void {
    this.manualClose = true;
    if (this.reconnectTimer) {
      clearTimeout(this.reconnectTimer);
      this.reconnectTimer = null;
    }
    try {
      this.ws?.close();
    } catch {
      /* ignore */
    }
    this.ws = null;
    this.connected = false;
  }
}
