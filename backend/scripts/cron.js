// backend/scripts/cron.js
// Keep-alive for Hostinger: its LiteSpeed server stops the app after 5 minutes
// without requests, which also pauses scheduled syncs and reports. A cron job
// runs this every 5 minutes; the request keeps the app running (or starts it).
//
// Hostinger cron command:
//   node --env-file=<app env file> <app folder>/scripts/cron.js
// Address: PUBLIC_API_URL from the env file, else https://seoapi.missive.digital

const base = String(process.env.PUBLIC_API_URL || 'https://seoapi.missive.digital').replace(/\/+$/, '');
const url = `${base}/api/v1/health`;
const started = Date.now();

try {
  // The first request after a stop also starts the app, so allow time for that
  const res = await fetch(url, { signal: AbortSignal.timeout(60000) });
  console.log(`[keep-alive] ${new Date().toISOString()} ${url} -> HTTP ${res.status} in ${Date.now() - started} ms`);
  process.exitCode = res.ok ? 0 : 1;
} catch (err) {
  console.error(`[keep-alive] ${new Date().toISOString()} ${url} failed: ${err.cause?.code || err.message}`);
  process.exitCode = 1;
}
