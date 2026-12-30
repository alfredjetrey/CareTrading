/**
 * Vite build configuration.
 * - Dev server proxies /api to the API gateway (same-origin => no CORS, and the
 *   SameSite=Strict refresh cookie works exactly as in production).
 * - Production build: hashed file names (immutable caching), no source maps
 *   shipped to users (do not hand attackers readable source), vendor split.
 */
import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';

export default defineConfig({
  plugins: [react()],
  server: {
    port: 5173,
    strictPort: true,
    proxy: { '/api': { target: 'http://localhost:8080', changeOrigin: false } },
  },
  build: {
    target: 'es2022',
    sourcemap: false,
    cssCodeSplit: true,
    chunkSizeWarningLimit: 300,
  },
});
