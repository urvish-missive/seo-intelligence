// backend/src/config/environment.js
// Validates all required environment variables at startup.
// Server refuses to start if critical vars are missing.

import { z } from 'zod';

const envSchema = z.object({
  NODE_ENV: z.enum(['development', 'production', 'test']).default('development'),
  PORT: z.string().default('3001').transform(Number),
  FRONTEND_URL: z.string().url().default('http://localhost:5173'),

  // Database
  // Either DATABASE_URL, or DB_HOST + DB_PORT + DB_USER + DB_PASSWORD + DB_NAME (see applyDatabaseParts)
  DATABASE_URL: z.string().min(1, 'Set DATABASE_URL, or DB_HOST, DB_USER, DB_PASSWORD and DB_NAME'),

  // CORS Origins (comma-separated or single)
  CORS_ORIGINS: z.string().optional(),
  // Extra public addresses of the app (e.g. Vercel frontend URL), comma-separated
  PUBLIC_APP_URLS: z.string().optional(),
  // Public address of this backend when the frontend is hosted separately (e.g. Vercel)
  PUBLIC_API_URL: z.string().url().optional(),
  // 'true' when the frontend is on another site (Vercel): refresh cookie becomes SameSite=None; Secure
  CROSS_SITE_COOKIES: z.string().default('false').transform((v) => v === 'true'),
  // Proxy hops in front of the app (hosting panel / load balancer), so rate limits see each
  // visitor's real IP. Defaults to 1 in production, 0 locally. Use 0 if the app is reached directly.
  TRUST_PROXY: z.string().optional(),

  // JWT
  JWT_SECRET: z.string().min(32, 'JWT_SECRET must be at least 32 characters'),
  JWT_EXPIRY: z.string().default('15m'),
  REFRESH_TOKEN_SECRET: z.string().min(32, 'REFRESH_TOKEN_SECRET must be at least 32 characters'),
  JWT_REFRESH_SECRET: z.string().min(32).optional(),
  REFRESH_TOKEN_EXPIRY: z.string().default('7d'),
  COOKIE_SECRET: z.string().min(16, 'COOKIE_SECRET must be at least 16 characters'),

  // Encryption
  ENCRYPTION_KEY: z.string().length(64, 'ENCRYPTION_KEY must be exactly 64 hex characters (32 bytes)'),

  // Google OAuth
  GOOGLE_CLIENT_ID: z.string().trim().optional(),
  GOOGLE_CLIENT_SECRET: z.string().trim().optional(),
  GOOGLE_REDIRECT_URI: z.string().trim().default('https://seoapi.missive.digital/api/v1/integrations/google/callback'),

  // Ollama
  OLLAMA_BASE_URL: z.string().default('http://127.0.0.1:11434'),
  OLLAMA_MODEL: z.string().default('qwen2.5:7b'),
  OLLAMA_TIMEOUT_MS: z.string().default('120000').transform(Number),
  OLLAMA_MAX_CONTEXT_TOKENS: z.string().default('8000').transform(Number),

  // Gemini (AI summary in client emails; off when no key is set). Key 2 is an optional backup.
  GEMINI_API_KEY: z.string().trim().optional(),
  GEMINI_API_KEY_2: z.string().trim().optional(),
  GEMINI_MODEL: z.string().trim().optional().transform((v) => v || 'gemini-3.5-flash-lite'),
  // Blog Studio writes with a stronger model than the short email summaries
  GEMINI_BLOG_MODEL: z.string().trim().optional().transform((v) => v || 'gemini-3.8-flash'),

  // Sync
  DEFAULT_SYNC_INTERVAL_MINUTES: z.string().default('360').transform(Number),
  MAX_SYNC_RETRIES: z.string().default('3').transform(Number),
  SYNC_RETRY_DELAY_MS: z.string().default('5000').transform(Number),

  // Rate limiting
  RATE_LIMIT_WINDOW_MS: z.string().default('900000').transform(Number),
  RATE_LIMIT_MAX_REQUESTS: z.string().default('1000').transform(Number),
  AUTH_RATE_LIMIT_MAX: z.string().default('5').transform(Number),

  // Logging (console output only; hosting panel collects stdout/stderr)
  LOG_LEVEL: z.enum(['error', 'warn', 'info', 'debug']).default('info'),

  // Reports & File Storage
  // Where generated PDF/Excel files are kept; must survive redeploys. Production default:
  // <home folder>/missive-seo-storage/reports, outside the app's build folder.
  REPORTS_DIR: z.string().optional(),
  FILE_STORAGE_PATH: z.string().default('./storage/reports'),

  // Email / SMTP (optional global defaults; workspaces can also configure their own SMTP)
  SMTP_HOST: z.string().trim().optional(),
  SMTP_PORT: z.string().default('587').transform(Number),
  SMTP_SECURE: z.string().default('false').transform(v => v === 'true'),
  SMTP_USER: z.string().trim().optional(),
  SMTP_PASS: z.string().optional(),
  SMTP_FROM_NAME: z.string().trim().default('Missive SEO Intelligence'),
  SMTP_FROM_EMAIL: z.string().trim().optional(),
});

/**
 * Database settings may be given as separate parts (DB_HOST, DB_PORT, DB_USER,
 * DB_PASSWORD, DB_NAME) instead of DATABASE_URL. When DB_HOST is set the parts win,
 * and are turned into DATABASE_URL here (user and password safely encoded), before
 * Prisma reads it.
 */
function applyDatabaseParts() {
  const { DB_HOST, DB_PORT, DB_USER, DB_PASSWORD, DB_NAME } = process.env;

  // DATABASE_URL may reference the parts, e.g. mysql://${DB_USER}:${DB_PASSWORD}@${DB_HOST}:${DB_PORT}/${DB_NAME}?...
  // Neither Node nor hosting panels fill these in, so do it here (values URL-encoded, so any password works).
  const template = process.env.DATABASE_URL;
  if (template?.includes('${')) {
    const unset = [];
    process.env.DATABASE_URL = template.replace(/\$\{(\w+)\}/g, (_, name) => {
      const value = process.env[name];
      if (value === undefined || value === '') {
        if (name !== 'DB_PASSWORD') unset.push(name);
        return '';
      }
      return name === 'DB_HOST' || name === 'DB_PORT' ? value.trim() : encodeURIComponent(name === 'DB_PASSWORD' ? value : value.trim());
    });
    if (unset.length) {
      console.error(`❌ DATABASE_URL uses ${unset.map((n) => '${' + n + '}').join(', ')} but ${unset.length > 1 ? 'they are' : 'it is'} not set.`);
      process.exit(1);
    }
    return;
  }

  if (!DB_HOST?.trim()) return;

  const missing = ['DB_USER', 'DB_NAME'].filter((k) => !process.env[k]?.trim());
  if (missing.length) {
    console.error(`❌ DB_HOST is set but ${missing.join(' and ')} ${missing.length > 1 ? 'are' : 'is'} empty.`);
    process.exit(1);
  }

  const auth = encodeURIComponent(DB_USER.trim()) + (DB_PASSWORD ? `:${encodeURIComponent(DB_PASSWORD)}` : '');
  const port = DB_PORT?.trim() || '3306';
  const params = process.env.DB_PARAMS?.trim() || 'connection_limit=10';
  process.env.DATABASE_URL = `mysql://${auth}@${DB_HOST.trim()}:${port}/${encodeURIComponent(DB_NAME.trim())}?${params}`;
}

function loadEnvironment() {
  applyDatabaseParts();
  const result = envSchema.safeParse(process.env);

  if (!result.success) {
    console.error('❌ Environment configuration error:');
    result.error.issues.forEach(issue => {
      console.error(`  - ${issue.path.join('.')}: ${issue.message}`);
    });
    console.error('\nCopy .env.example to .env and fill in all required values.');
    process.exit(1);
  }

  return result.data;
}

// Singleton — only validate once
export const env = loadEnvironment();
export default env;
