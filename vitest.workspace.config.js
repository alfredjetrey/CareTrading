// Root Vitest config for all back-end workspaces (shared lib + microservices).
// The front end has its own Vitest config (jsdom environment).
import { defineConfig } from 'vitest/config';

export default defineConfig({
  test: {
    include: ['packages/*/test/**/*.test.js', 'services/*/test/**/*.test.js'],
    environment: 'node',
    // Fast password hashing in tests only; production uses OWASP-recommended scrypt cost.
    env: { NODE_ENV: 'test', LOG_LEVEL: 'silent', SCRYPT_COST: '1024' },
    coverage: {
      provider: 'v8',
      include: ['packages/*/src/**', 'services/*/src/**'],
      exclude: ['**/server.js'],
      thresholds: { lines: 70, functions: 70, branches: 60, statements: 70 },
    },
  },
});
