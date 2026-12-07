// vitest.config.js

import { defineConfig } from 'vitest/config';

export default defineConfig({
  test: {
    globals: true,
    environment: 'node',
    env: {
      ASTRO_TELEMETRY_DISABLED: '1',
    },
    testTimeout: 60000,
    coverage: {
      provider: 'v8',
      include: ['check-links.js', 'index.js'],
    },
  },
});
