import { defineConfig } from '@playwright/test';

/**
 * The end-to-end test: Platform.Bible with this extension makes a PDF with PTXprint. It needs a
 * built paranext-core beside this repo (or at `PARANEXT_CORE_DIR`), a built extension, and
 * PTXprint. See `e2e/README.md`.
 */
const config = defineConfig({
  testDir: '.',
  testMatch: '*.spec.ts',
  globalSetup: './global-setup.ts',
  outputDir: './test-results',
  // One app at a time: it holds fixed ports
  workers: 1,
  fullyParallel: false,
  forbidOnly: !!process.env.CI,
  retries: 0,
  // Launch, two PDFs and closing; the first PDF in a fresh project takes longest
  timeout: 15 * 60_000,
  expect: { timeout: 15_000 },
  reporter: [['list'], ['html', { outputFolder: './playwright-report', open: 'never' }]],
  use: {
    trace: 'retain-on-failure',
    screenshot: 'only-on-failure',
  },
});

export default config;
