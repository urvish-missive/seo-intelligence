import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';
import path from 'path';
import { fileURLToPath } from 'url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));

export default defineConfig({
  plugins: [react()],
  resolve: {
    alias: {
      '@': path.resolve(__dirname, './src'),
      '@components': path.resolve(__dirname, './src/components'),
      '@features': path.resolve(__dirname, './src/features'),
      '@pages': path.resolve(__dirname, './src/pages'),
      '@hooks': path.resolve(__dirname, './src/hooks'),
      '@utils': path.resolve(__dirname, './src/utils'),
      '@assets': path.resolve(__dirname, './src/assets'),
    },
  },
  server: {
    port: 5173,
    // Let /api preflight (OPTIONS) reach the backend, which decides CORS (Vercel frontend)
    cors: false,
    // Allow the shareable tunnel links (npm run share) to reach the dev server
    allowedHosts: ['.trycloudflare.com'],
    proxy: {
      '/api': {
        // API_PROXY_TARGET picks another local backend (default port 3001)
        target: process.env.API_PROXY_TARGET || 'http://localhost:3001',
        changeOrigin: true,
        secure: false,
        // Requests arrive same-origin through this proxy; present them to the
        // backend as the local frontend so CORS accepts them from a tunnel link too
        configure: (proxy) => {
          // Only same-origin calls are rewritten; a Vercel-hosted frontend keeps its own
          // origin so the backend can answer it with the right CORS headers.
          proxy.on('proxyReq', (proxyReq, req) => {
            const origin = proxyReq.getHeader('origin');
            if (!origin) return;
            let host = '';
            try { host = new URL(origin).host; } catch { /* keep */ }
            if (host === req.headers.host) proxyReq.setHeader('origin', 'http://localhost:5173');
          });
        },
      },
    },
  },
  build: {
    outDir: 'dist',
    sourcemap: true,
  },
});
