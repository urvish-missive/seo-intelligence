// backend/scripts/tunnel.mjs
// Opens the ngrok tunnel to this backend (http://localhost:3001), so the frontend
// on Vercel works from any device:  npm run tunnel
//
// The ngrok address comes from NGROK_DOMAIN in backend/.env (default below).
// In Vercel, VITE_API_BASE_URL must be https://<that address>/api/v1.

import { spawn } from 'node:child_process';
import { existsSync, readdirSync } from 'node:fs';
import path from 'node:path';

const domain = (process.env.NGROK_DOMAIN || 'outlet-footrest-snoring.ngrok-free.dev').replace(/^https?:\/\//, '').replace(/\/+$/, '');
const port = process.env.PORT || '3001';

/** ngrok on PATH, or where WinGet installs it on Windows. */
function findNgrok() {
  const local = process.env.LOCALAPPDATA;
  if (local) {
    const link = path.join(local, 'Microsoft', 'WinGet', 'Links', 'ngrok.exe');
    if (existsSync(link)) return link;
    const pkgs = path.join(local, 'Microsoft', 'WinGet', 'Packages');
    if (existsSync(pkgs)) {
      const dir = readdirSync(pkgs).find((d) => d.toLowerCase().startsWith('ngrok.ngrok'));
      if (dir && existsSync(path.join(pkgs, dir, 'ngrok.exe'))) return path.join(pkgs, dir, 'ngrok.exe');
    }
  }
  return 'ngrok';
}

const up = await fetch(`http://localhost:${port}/api/v1/health`, { signal: AbortSignal.timeout(3000) })
  .then((r) => r.ok)
  .catch(() => false);
if (!up) {
  console.warn(`\n  ! The backend is not answering on http://localhost:${port}. Start it with "npm run dev" in another terminal.\n`);
}

const child = spawn(findNgrok(), ['http', port, `--url=${domain}`, '--log=stdout', '--log-level=warn'], { stdio: ['ignore', 'pipe', 'pipe'] });
console.log(`\n  Backend tunnel: https://${domain}  ->  http://localhost:${port}`);
console.log(`  Vercel VITE_API_BASE_URL = https://${domain}/api/v1`);
console.log('  Keep this window open. Ctrl+C to stop.\n');

const show = (buf) => {
  const text = buf.toString();
  if (text.includes('ERR_NGROK_334')) {
    console.error('  ! This ngrok address is already online somewhere else (another ngrok window). Close that one, then run this again.');
  } else if (text.includes('ERR_NGROK_4018') || text.includes('authtoken')) {
    console.error('  ! ngrok needs your authtoken once: ngrok config add-authtoken <token from dashboard.ngrok.com>');
  } else {
    process.stdout.write(text);
  }
};
child.stdout.on('data', show);
child.stderr.on('data', show);
child.on('error', (err) => {
  console.error(`  ! Could not start ngrok (${err.message}). Install it with: winget install ngrok.ngrok`);
  process.exit(1);
});
child.on('exit', (code) => process.exit(code ?? 0));
