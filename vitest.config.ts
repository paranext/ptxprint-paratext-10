import path from 'path';
import { defineConfig } from 'vitest/config';

// Follows paranext-core's extensions/vitest.config.ts: @papi modules exist only inside
// Platform.Bible, so tests get small stand-ins
const config = defineConfig({
  test: {
    environment: 'node',
    include: ['src/**/*.test.ts', 'src/**/*.test.tsx', 'e2e/**/*.test.ts'],
  },
  resolve: {
    alias: {
      '@papi/backend': path.resolve(__dirname, '__test-mocks__/@papi/backend.ts'),
    },
  },
});

export default config;
