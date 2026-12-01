// frontend/scripts/share.mjs
// `npm run share`: opens a public Cloudflare tunnel to the local dev server
// (http://localhost:5173) and prints the https://….trycloudflare.com link.
// Finds cloudflared even in terminals opened before it was installed.

import { spawn, spawnSync } from 'node:child_process';
import { existsSync } from 'node:fs';

const candidates = [
  'C:\\Program Files (x86)\\cloudflared\\cloudflared.exe',
  'C:\\Program Files\\cloudflared\\cloudflared.exe',
  '/usr/local/bin/cloudflared',
  '/opt/homebrew/bin/cloudflared',
  '/usr/bin/cloudflared',
];

const onPath = spawnSync('cloudflared', ['--version'], { stdio: 'ignore', shell: false }).status === 0;
const bin = onPath ? 'cloudflared' : candidates.find((p) => existsSync(p));

if (!bin) {
  console.error('cloudflared is not installed. On Windows run:\n  winget install --id Cloudflare.cloudflared -e');
  process.exit(1);
}

console.log('Starting the tunnel. Keep `npm run dev` running in another terminal.');
console.log('Look for the https://….trycloudflare.com link below, then share it. Press Ctrl + C to stop.\n');

const child = spawn(bin, ['tunnel', '--no-autoupdate', '--url', 'http://localhost:5173'], { stdio: ['ignore', 'pipe', 'pipe'] });

let shown = false;
const watch = (chunk) => {
  const text = chunk.toString();
  const m = text.match(/https:\/\/[a-z0-9-]+\.trycloudflare\.com/);
  if (m && !shown) {
    shown = true;
    console.log(`\n  Your live link:  ${m[0]}\n`);
  } else if (/ERR|error/i.test(text) && !/Unsupported/i.test(text)) {
    process.stderr.write(text);
  }
};
child.stdout.on('data', watch);
child.stderr.on('data', watch);
child.on('exit', (code) => process.exit(code ?? 0));
process.on('SIGINT', () => child.kill('SIGINT'));
