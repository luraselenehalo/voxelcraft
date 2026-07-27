// VoxelCraft multiplayer host server. Serves the built client (dist/) over HTTP +
// a WebSocket routed through one classroom Room (server-authoritative). Pure Node
// — NO Three.js / DOM. Run via `npm run dev:mp` (builds the client then serves :8888).

import http from 'node:http';
import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import { spawn } from 'node:child_process';
import { WebSocketServer } from 'ws';
import { decode, encode, type ClientMessage } from '../shared/protocol';
import { MAX_WS_PAYLOAD_BYTES, MAX_SOCKETS_PER_ADDRESS } from '../shared/gameRules';
import { Room } from './Room';

const PORT = 8888;

/**
 * Locate the built client. Works in dev (cwd = project root → dist/) and when
 * packaged (the exe ships a `public/` folder beside it; double-click sets the cwd
 * to that folder, and process.execPath points at the exe). No import.meta.url, so
 * it survives bundling to a single CJS file for the exe.
 */
function findClientDir(): string {
  const candidates = [
    path.join(path.dirname(process.execPath), 'public'), // packaged: public/ beside the exe
    path.resolve(process.cwd(), 'public'), // launched from the host folder
    path.resolve(process.cwd(), 'dist'), // dev: cwd is the project root
  ];
  for (const c of candidates) {
    try {
      if (fs.existsSync(path.join(c, 'index.html'))) return c;
    } catch {
      /* keep looking */
    }
  }
  return candidates[0];
}
const DIST = findClientDir();

/**
 * Build stamp of the client we are ACTUALLY serving — read from build-info.json in DIST
 * (emitted by vite, and copied into the packaged host's public/ by build-host.mjs). Read
 * at runtime rather than imported, so a fresh checkout / missing build can't crash startup,
 * and the logged stamp can never disagree with what clients load from this same folder.
 */
function readBuildVersion(): string {
  try {
    const info = JSON.parse(fs.readFileSync(path.join(DIST, 'build-info.json'), 'utf8')) as { version?: string };
    return info.version ?? 'unknown';
  } catch {
    return 'unknown (no build-info.json — run `npm run build`)';
  }
}
const BUILD_VERSION = readBuildVersion();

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

// Vite emits content-hashed asset filenames (/assets/*-<hash>.js|css) → safe to cache
// forever. index.html (and everything else) must revalidate so a refresh always picks up
// a new build — without this the browser's heuristic cache can pin the OLD index.html,
// which then points at asset hashes that no longer exist.
const CACHE_IMMUTABLE = 'public, max-age=31536000, immutable';
const CACHE_REVALIDATE = 'no-cache';
const ASSETS_DIR = path.join(DIST, 'assets') + path.sep;
// Key the cache class off the RESOLVED file location under DIST, not the raw URL: a path
// like /assets/../index.html normalizes to index.html but its URL still startsWith('/assets/'),
// which would otherwise hand the SPA shell a 1-year immutable header.
function cacheControlForFile(filePath: string): string {
  return filePath.startsWith(ASSETS_DIR) ? CACHE_IMMUTABLE : CACHE_REVALIDATE;
}

function send(
  res: http.ServerResponse,
  status: number,
  body: string | Buffer,
  type: string,
  cacheControl?: string,
): void {
  const headers: Record<string, string> = { 'Content-Type': type };
  if (cacheControl) headers['Cache-Control'] = cacheControl;
  res.writeHead(status, headers);
  res.end(body);
}

const server = http.createServer((req, res) => {
  // `decodeURIComponent('/%')` throws URIError — unguarded it escaped this callback, left
  // the response unended (a leaked hung socket per request) and only the blanket
  // uncaughtException handler kept the host alive. One curl could do it.
  let urlPath: string;
  try {
    urlPath = decodeURIComponent((req.url ?? '/').split('?')[0] ?? '/');
  } catch {
    send(res, 400, 'Bad Request', 'text/plain; charset=utf-8');
    return;
  }
  const rel = urlPath === '/' ? '/index.html' : urlPath;
  const filePath = path.join(DIST, path.normalize(rel).replace(/^(\.\.[/\\])+/, ''));
  if (!filePath.startsWith(DIST)) {
    send(res, 403, 'Forbidden', 'text/plain; charset=utf-8');
    return;
  }
  fs.readFile(filePath, (err, data) => {
    if (err) {
      // SPA fallback: unknown path → index.html (must revalidate, never cache the shell)
      fs.readFile(path.join(DIST, 'index.html'), (e2, idx) => {
        if (e2) {
          send(res, 404, 'Client not built yet — run `npm run build`.', 'text/plain; charset=utf-8');
          return;
        }
        send(res, 200, idx, MIME['.html']!, CACHE_REVALIDATE);
      });
      return;
    }
    const ext = path.extname(filePath).toLowerCase();
    send(res, 200, data, MIME[ext] ?? 'application/octet-stream', cacheControlForFile(filePath));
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

// A classroom host must survive ANY packet a bored student can send. Nothing below this
// line may be able to end the process: an oversized frame, a malformed message, a socket
// error or a bug inside a handler must cost at most one socket, never everyone's game.
process.on('uncaughtException', (e) => {
  console.error('[fatal-guard] uncaught exception (server kept running):', e);
});
process.on('unhandledRejection', (e) => {
  console.error('[fatal-guard] unhandled rejection (server kept running):', e);
});

// maxPayload: no legitimate ClientMessage is anywhere near 64 KiB, and the default is
// 100 MiB — which the server would dutifully buffer, stringify and JSON.parse.
const wss = new WebSocketServer({ server, maxPayload: MAX_WS_PAYLOAD_BYTES });
const socketsPerAddress = new Map<string, number>();

/** Shape gate: `JSON.parse` happily returns null / 42 / [] — all of which used to reach
 *  Room.handle and throw on `msg.t`, killing the process for the whole class. */
function isClientMessage(m: unknown): m is ClientMessage {
  return !!m && typeof m === 'object' && !Array.isArray(m) && typeof (m as { t?: unknown }).t === 'string';
}

/** Reply on a socket that may already be closing — never throw out of a message handler. */
function safeReply(ws: { send: (d: string) => void }, reason: string): void {
  try {
    ws.send(encode({ t: 'error', reason }));
  } catch {
    /* socket gone */
  }
}

wss.on('connection', (ws, req) => {
  const params = new URL(req.url ?? '/', 'http://localhost').searchParams;
  const wantHost = params.get('host') === '1';
  const token = params.get('token') ?? '';
  // one socket dying must never take the process with it (ws re-throws 'error' when the
  // socket has no listener — an ordinary ECONNRESET was enough to end the session)
  ws.on('error', (e) => console.warn('[ws] socket error:', (e as Error).message));

  // cap concurrent sockets per machine so one laptop can't occupy every room slot
  const addr = req.socket.remoteAddress ?? 'unknown';
  const open = socketsPerAddress.get(addr) ?? 0;
  if (open >= MAX_SOCKETS_PER_ADDRESS) {
    try {
      ws.send(encode({ t: 'error', reason: 'too-many-connections' }));
      ws.close();
    } catch {
      /* ignore */
    }
    return;
  }
  socketsPerAddress.set(addr, open + 1);
  ws.on('close', () => {
    const n = (socketsPerAddress.get(addr) ?? 1) - 1;
    if (n <= 0) socketsPerAddress.delete(addr);
    else socketsPerAddress.set(addr, n);
  });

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
  if (!id) return; // room full — join() already sent the error and closed the socket
  console.log(`[ws] ${id} connected${wantHost ? ' (host)' : ''} — ${room.playerCount} online`);
  ws.on('message', (raw) => {
    let msg: unknown;
    try {
      msg = decode<unknown>(raw.toString());
    } catch {
      safeReply(ws, 'bad-json');
      return;
    }
    if (!isClientMessage(msg)) {
      safeReply(ws, 'bad-message');
      return;
    }
    // Last line of defence: a bug in ANY handler must cost this one message, not the room.
    try {
      room.handle(id, msg);
    } catch (e) {
      console.error(`[ws] handler error on '${msg.t}' from ${id}:`, (e as Error).message);
      safeReply(ws, 'bad-message');
    }
  });
  ws.on('close', () => {
    room.leave(id, ws); // pass the socket: only the slot's CURRENT socket may close it
    console.log(`[ws] ${id} disconnected — ${room.playerCount} online`);
  });
});

/** Open the host landing page in the default browser (packaged launch, or --open). */
function openBrowser(url: string): void {
  try {
    if (process.platform === 'win32') spawn('cmd', ['/c', 'start', '""', url], { detached: true, stdio: 'ignore' }).unref();
    else if (process.platform === 'darwin') spawn('open', [url], { detached: true, stdio: 'ignore' }).unref();
    else spawn('xdg-open', [url], { detached: true, stdio: 'ignore' }).unref();
  } catch {
    /* no browser / headless — the console URL still works */
  }
}

const HOST_URL = `http://localhost:${PORT}/?host=1`;
// "packaged" = the executable is our exe, not a plain node binary (covers Node SEA and
// pkg). Auto-open the browser only when packaged or asked (--open), so `npm run server`
// in dev doesn't pop a browser.
const PACKAGED = !/[\\/]node(\.exe)?$/i.test(process.execPath);
const AUTO_OPEN = (PACKAGED || process.argv.includes('--open')) && process.env.VOXEL_NO_OPEN !== '1';

// A clear message instead of an unhandled crash when the port is taken (the #1 reason
// a double-clicked launcher "flashes and closes": another host copy is still running).
// The listen error surfaces on the WebSocketServer (it wraps `server`), so handle BOTH.
let listenErrorShown = false;
function onListenError(err: NodeJS.ErrnoException): void {
  if (listenErrorShown) return;
  listenErrorShown = true;
  console.error('');
  if (err.code === 'EADDRINUSE') {
    console.error(`  ⚠  Port ${PORT} is already in use.`);
    console.error('     Another copy of VoxelCraft Host is probably still running.');
    console.error('     Close that window (or whatever is using port 8888) and start again.');
  } else if (err.code === 'EACCES') {
    console.error(`  ⚠  Permission denied binding port ${PORT}. Try again, or allow it in the firewall.`);
  } else {
    console.error(`  ⚠  Could not start the server: ${err.message}`);
  }
  console.error('');
  process.exit(1);
}
server.on('error', onListenError);
wss.on('error', onListenError);

server.listen(PORT, () => {
  console.log('');
  console.log('  ╔════════════════════════════════════════════════════╗');
  console.log('  ║   VoxelCraft — Classroom Co-op                      ║');
  console.log(`  ║   ROOM CODE:  ${ROOM_CODE}                                 ║`);
  console.log('  ╚════════════════════════════════════════════════════╝');
  console.log('');
  console.log(`    Teacher (host): ${HOST_URL}`);
  console.log('    Students join (same Wi-Fi):');
  const ips = localIPv4s();
  if (ips.length === 0) console.log(`        http://localhost:${PORT}/   (code ${ROOM_CODE})`);
  for (const ip of ips) console.log(`        http://${ip}:${PORT}/   (code ${ROOM_CODE})`);
  console.log('');
  console.log('  ┌─ Windows Firewall ─────────────────────────────────┐');
  console.log('  │  First run: if a Windows Security popup appears,    │');
  console.log('  │  click "Allow access" and TICK "Private networks". │');
  console.log('  │  Without it, students on the Wi-Fi cannot join.     │');
  console.log('  └────────────────────────────────────────────────────┘');
  console.log('');
  console.log(`  Serving the game from: ${DIST}`);
  console.log(`  Build: ${BUILD_VERSION}   (clients should show this same stamp on the menu)`);
  if (AUTO_OPEN) {
    console.log('  Opening the host page in your browser…');
    openBrowser(HOST_URL);
  } else {
    console.log(`  Open ${HOST_URL} to host.`);
  }
  console.log('  Keep this window open while you play. Close it to stop the server.');
});
