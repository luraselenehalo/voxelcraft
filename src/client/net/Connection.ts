// WebSocket client to the host server. Sends typed ClientMessages and dispatches
// ServerMessages to subscribers. Same-origin: the page is served by the host
// server on :8888, so the socket targets `location.host` automatically.

import { decode, encode, type ClientMessage, type ServerMessage } from '../../shared/protocol';

export type ServerHandler = (msg: ServerMessage) => void;
export type StatusHandler = (connected: boolean) => void;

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
    this.url = `${proto}//${location.host}/${asHost ? '?host=1' : ''}`;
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
