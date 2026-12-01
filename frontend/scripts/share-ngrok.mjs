// frontend/scripts/share-ngrok.mjs
// `npm run share:ngrok`: opens your permanent ngrok link to the local dev
// server (http://localhost:5173). The address is read from NGROK_DOMAIN in
// frontend/.env.local, e.g. NGROK_DOMAIN=your-name.ngrok-free.app
// Finds ngrok even in terminals opened before it was installed.

import { spawn, spawnSync } from 'node:child_process';
import { existsSync, readFileSync, readdirSync } from 'node:fs';
import path from 'node:path';

function readDomain() {
  if (process.env.NGROK_DOMAIN) return process.env.NGROK_DOMAIN;
  const file = path.resolve(process.cwd(), '.env.local');
  if (!existsSync(file)) return null;
  const line = readFileSync(file, 'utf8')
    .split(/\r?\n/)
    .find((l) => l.trim().startsWith('NGROK_DOMAIN='));
  return line ? line.split('=')[1].trim().replace(/^["']|["']$/g, '') : null;
}

function findNgrok() {
  if (spawnSync('ngrok', ['version'], { stdio: 'ignore' }).status === 0) return 'ngrok';
  const pkgs = path.join(process.env.LOCALAPPDATA || '', 'Microsoft', 'WinGet', 'Packages');
  if (existsSync(pkgs)) {
    const dir = readdirSync(pkgs).find((d) => d.startsWith('Ngrok.Ngrok'));
    if (dir && existsSync(path.join(pkgs, dir, 'ngrok.exe'))) return path.join(pkgs, dir, 'ngrok.exe');
  }
  return ['/usr/local/bin/ngrok', '/opt/homebrew/bin/ngrok'].find((p) => existsSync(p)) || null;
}

const bin = findNgrok();
if (!bin) {
  console.error('ngrok is not installed. On Windows run:\n  winget install --id Ngrok.Ngrok -e');
  process.exit(1);
}
const domain = readDomain()?.replace(/^https?:\/\//, '').replace(/\/$/, '');
if (!domain) {
  console.error(
    'No ngrok address set. Claim your free static domain at https://dashboard.ngrok.com/domains,\n' +
      'then add this line to frontend/.env.local:\n  NGROK_DOMAIN=your-name.ngrok-free.app'
  );
  process.exit(1);
}

// Warn if the dev server isn't up: the link would only show ngrok's error page
const devUp = await fetch('http://localhost:5173/', { signal: AbortSignal.timeout(3000) })
  .then(() => true)
  .catch(() => false);
if (!devUp) {
  console.warn(
    '\n  ! The frontend dev server is not running on http://localhost:5173.\n' +
      '    Start it in another terminal with:  npm run dev\n' +
      '    (and the backend with npm run dev in the backend folder), or visitors will see an ngrok error page.\n'
  );
}

console.log('Keep `npm run dev` running in another terminal. Press Ctrl + C to stop sharing.');
console.log(`\n  Your live link:  https://${domain}\n`);

const child = spawn(bin, ['http', '5173', `--url=${domain}`, '--log=stdout', '--log-level=warn'], { stdio: ['ignore', 'pipe', 'pipe'] });
let shownBusy = false;
const show = (chunk) => {
  const text = chunk.toString();
  if (/ERR_NGROK_334/.test(text)) {
    if (!shownBusy) {
      shownBusy = true;
      console.error(
        `\nThe link is already running somewhere else (another terminal, or a Claude session), so it is already live:\n  https://${domain}\n` +
          'To run it from here instead, stop the other one first (Ctrl + C in that terminal), then run npm run share:ngrok again.'
      );
    }
  } else if (/ERR_NGROK_4018|ERR_NGROK_105|authtoken/i.test(text)) {
    console.error('ngrok needs your authtoken first. Run:\n  ngrok config add-authtoken <your token from https://dashboard.ngrok.com/get-started/your-authtoken>');
  } else if (/lvl=(eror|crit|warn)|ERR_NGROK/i.test(text)) {
    process.stderr.write(text);
  }
};
child.stdout.on('data', show);
child.stderr.on('data', show);
child.on('exit', (code) => process.exit(code ?? 0));
process.on('SIGINT', () => child.kill('SIGINT'));
