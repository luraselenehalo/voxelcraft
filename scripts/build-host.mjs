// Builds the "double-click and play" host distributable into dist-host/:
//   voxelcraft-host.cjs   — the whole server bundled into one CJS file (esbuild)
//   public/               — the built client (copied from dist/)
//   questions.csv         — editable teacher question bank (copy of the sample)
//   start-game.bat        — launcher (runs the exe if present, else `node ...cjs --open`)
//   README.txt            — teacher instructions
//   VoxelCraft-Host.exe   — standalone exe (via @yao-pkg/pkg; needs internet once)
//
// Run AFTER `npm run build` (needs dist/). Usage: node scripts/build-host.mjs [--exe|--no-exe]
import { build } from 'esbuild';
import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const OUT = path.join(ROOT, 'dist-host');
const r = (...p) => path.join(ROOT, ...p);
const o = (...p) => path.join(OUT, ...p);

const wantExe = process.argv.includes('--exe') || !process.argv.includes('--no-exe'); // default: try the exe

function log(msg) {
  console.log(`[build-host] ${msg}`);
}

if (!fs.existsSync(r('dist', 'index.html'))) {
  console.error('[build-host] dist/ not found — run `npm run build` first.');
  process.exit(1);
}

fs.rmSync(OUT, { recursive: true, force: true });
fs.mkdirSync(OUT, { recursive: true });

// 1) bundle the server (TS + ws + shared) into one CJS file
log('bundling server → voxelcraft-host.cjs');
await build({
  entryPoints: [r('src/server/main.ts')],
  bundle: true,
  platform: 'node',
  format: 'cjs',
  target: 'node18',
  outfile: o('voxelcraft-host.cjs'),
  external: ['bufferutil', 'utf-8-validate'], // optional ws native deps — ws works without them
  legalComments: 'none',
  logLevel: 'warning',
});

// 2) stage the client + question bank
log('copying client → public/');
fs.cpSync(r('dist'), o('public'), { recursive: true });
log('copying question bank → questions.csv');
fs.copyFileSync(r('src/server/questions.sample.csv'), o('questions.csv'));

// 3) launcher + readme
fs.writeFileSync(
  o('start-game.bat'),
  [
    '@echo off',
    'title VoxelCraft Host',
    'cd /d "%~dp0"',
    'rem Run the host IN THIS window (not via "start") so any error stays visible and the',
    'rem window does not just flash and close. We pause at the end no matter what.',
    'if exist "VoxelCraft-Host.exe" (',
    '  "VoxelCraft-Host.exe"',
    '  goto :stopped',
    ')',
    'where node >nul 2>nul',
    'if %errorlevel% neq 0 goto :nonode',
    'node voxelcraft-host.cjs --open',
    'goto :stopped',
    '',
    ':nonode',
    'echo.',
    'echo   VoxelCraft-Host.exe is missing and Node.js is not installed.',
    'echo   See README.txt.',
    'echo.',
    'pause',
    'exit /b',
    '',
    ':stopped',
    'echo.',
    'echo   The host has stopped.',
    'echo   If this window opened and closed in a flash, port 8888 is most likely',
    'echo   already in use (another VoxelCraft Host window is still open) — close it,',
    'echo   then run start-game.bat again.',
    'echo.',
    'pause',
  ].join('\r\n') + '\r\n',
);
fs.writeFileSync(
  o('README.txt'),
  [
    'VoxelCraft — Classroom Co-op (Host)',
    '===================================',
    '',
    'TO START (teacher):',
    '  Double-click  VoxelCraft-Host.exe   (or  start-game.bat ).',
    '  A console window opens and your browser goes to the host page.',
    '  Read the ROOM CODE + the join link aloud to the class.',
    '',
    'FIRST RUN — WINDOWS FIREWALL:',
    '  If Windows shows a Security Alert, click "Allow access" and TICK',
    '  "Private networks". Without it, students on the Wi-Fi cannot join.',
    '',
    'STUDENTS:',
    '  On the same Wi-Fi, open the http://<ip>:8888/ link (or scan the QR)',
    '  and type the 4-digit room code.',
    '',
    'YOUR OWN QUESTIONS:',
    '  Edit questions.csv (columns: question, A, B, C, D, correct(A-D), difficulty).',
    '  Saved next to this file; restart the host to reload.',
    '',
    'RESULTS:',
    '  At game end a voxelcraft-stats-<date>.csv is written next to this file',
    '  (per player: questions asked/correct, zombies killed, deaths).',
    '',
    'TO STOP:  close the console window.',
    '',
    'No exe? Run  start-game.bat  on a PC with Node.js installed. To rebuild the exe,',
    'run  npm run build:host:exe  on a machine with Node 20+ (uses Node SEA + postject).',
  ].join('\r\n') + '\r\n',
);
log('wrote start-game.bat + README.txt');

// 4) optional: standalone exe via Node SEA (reuses the LOCAL node binary — no download).
//    public/ + questions.csv ship as real files beside the exe, so we only embed the JS.
if (wantExe) {
  log('building VoxelCraft-Host.exe via Node SEA…');
  try {
    const cfg = o('sea-config.json');
    const blob = o('sea-prep.blob');
    const exe = o('VoxelCraft-Host.exe');
    fs.writeFileSync(
      cfg,
      JSON.stringify({ main: o('voxelcraft-host.cjs'), output: blob, disableExperimentalSEAWarning: true }),
    );
    runOrThrow(process.execPath, ['--experimental-sea-config', cfg]); // generate the SEA blob
    fs.copyFileSync(process.execPath, exe); // start from the local node runtime
    // inject the blob via the postject API (more robust than the npx CLI on Windows/MSYS)
    const postject = await import('postject');
    const inject = postject.inject ?? postject.default?.inject;
    if (typeof inject !== 'function') throw new Error('postject not available (npm i -D postject)');
    await inject(exe, 'NODE_SEA_BLOB', fs.readFileSync(blob), {
      sentinelFuse: 'NODE_SEA_FUSE_fce680ab2cc467b6e072b8b5df1996b2',
      overwrite: true,
    });
    fs.rmSync(blob, { force: true });
    fs.rmSync(cfg, { force: true });
    log('✓ VoxelCraft-Host.exe built (Node SEA). Note: it runs unsigned (modified node binary).');
  } catch (e) {
    log(`⚠ exe build failed: ${e.message}`);
    log('  The folder still works: run start-game.bat on any PC with Node.js installed,');
    log('  or rebuild the exe later (see README.txt). Needs Node 20+ and the postject package.');
  }
}

function runOrThrow(cmd, args) {
  const res = spawnSync(cmd, args, { stdio: 'inherit', cwd: ROOT });
  if (res.status !== 0) throw new Error(`${cmd} exited ${res.status ?? res.signal}`);
}

log(`done → ${OUT}`);
