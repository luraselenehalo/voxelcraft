// VoxelCraft multiplayer host server. Serves the built client (dist/) over HTTP +
// a WebSocket routed through one classroom Room (server-authoritative). Pure Node
// — NO Three.js / DOM. Run via `npm run dev:mp` (builds the client then serves :8888).

import http from 'node:http';
import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import { fileURLToPath } from 'node:url';
import { WebSocketServer } from 'ws';
import { decode, encode, type ClientMessage } from '../shared/protocol';
import { Room } from './Room';

const PORT = 8888;
const HERE = path.dirname(fileURLToPath(import.meta.url));
const DIST = path.resolve(HERE, '../../dist'); // <project>/dist

const MIME: Record<string, string> = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.mjs': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.svg': 'image/svg+xml',
  '.ico': 'image/x-icon',
  '.wasm': 'application/wasm',
};

function send(res: http.ServerResponse, status: number, body: string | Buffer, type: string): void {
  res.writeHead(status, { 'Content-Type': type });
  res.end(body);
}

const server = http.createServer((req, res) => {
  const urlPath = decodeURIComponent((req.url ?? '/').split('?')[0] ?? '/');
  const rel = urlPath === '/' ? '/index.html' : urlPath;
  const filePath = path.join(DIST, path.normalize(rel).replace(/^(\.\.[/\\])+/, ''));
  if (!filePath.startsWith(DIST)) {
    send(res, 403, 'Forbidden', 'text/plain; charset=utf-8');
    return;
  }
  fs.readFile(filePath, (err, data) => {
    if (err) {
      fs.readFile(path.join(DIST, 'index.html'), (e2, idx) => {
        if (e2) {
          send(res, 404, 'Client not built yet — run `npm run build`.', 'text/plain; charset=utf-8');
          return;
        }
        send(res, 200, idx, MIME['.html']!);
      });
      return;
    }
    const ext = path.extname(filePath).toLowerCase();
    send(res, 200, data, MIME[ext] ?? 'application/octet-stream');
  });
});

function localIPv4s(): string[] {
  const out: string[] = [];
  const nets = os.networkInterfaces();
  for (const name of Object.keys(nets)) {
    for (const ni of nets[name] ?? []) {
      if (ni.family === 'IPv4' && !ni.internal) out.push(ni.address);
    }
  }
  return out;
}

// ── one classroom room per server ──
const ROOM_CODE = String(1000 + Math.floor(Math.random() * 9000)); // 4 digits
const SEED = (Math.random() * 0x7fffffff) | 0;
const JOIN_URLS = localIPv4s().map((ip) => `http://${ip}:${PORT}/?code=${ROOM_CODE}`);
const room = new Room(ROOM_CODE, SEED, JOIN_URLS.length ? JOIN_URLS : [`http://localhost:${PORT}/?code=${ROOM_CODE}`]);

const wss = new WebSocketServer({ server });
wss.on('connection', (ws, req) => {
  const params = new URL(req.url ?? '/', 'http://localhost').searchParams;
  const wantHost = params.get('host') === '1';
  const token = params.get('token') ?? '';
  if (room.isKicked(token)) {
    // a kicked player's auto-reconnect must not reclaim a slot
    try {
      ws.send(encode({ t: 'error', reason: 'kicked' }));
      ws.close();
    } catch {
      /* ignore */
    }
    return;
  }
  const id = room.join(ws, wantHost, token);
  console.log(`[ws] ${id} connected${wantHost ? ' (host)' : ''} — ${room.playerCount} online`);
  ws.on('message', (raw) => {
    let msg: ClientMessage;
    try {
      msg = decode<ClientMessage>(raw.toString());
    } catch {
      ws.send(encode({ t: 'error', reason: 'bad-json' }));
      return;
    }
    room.handle(id, msg);
  });
  ws.on('close', () => {
    room.leave(id);
    console.log(`[ws] ${id} disconnected — ${room.playerCount} online`);
  });
});

server.listen(PORT, () => {
  console.log('');
  console.log('  ╔══════════════════════════════════════════╗');
  console.log(`  ║   VoxelCraft — Classroom Co-op            ║`);
  console.log(`  ║   ROOM CODE:  ${ROOM_CODE}                       ║`);
  console.log('  ╚══════════════════════════════════════════╝');
  console.log('');
  console.log(`    Teacher (host): http://localhost:${PORT}/?host=1`);
  console.log('    Students join:');
  for (const ip of localIPv4s()) console.log(`        http://${ip}:${PORT}/   (code ${ROOM_CODE})`);
  console.log('');
  console.log('  Windows Firewall: allow Node.js on Private networks the first time.');
});
