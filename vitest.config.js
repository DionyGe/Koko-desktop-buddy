import { defineConfig } from 'vitest/config';

export default defineConfig({
  test: {
    // Main process tests run in Node, renderer tests in jsdom
    environmentMatchGlobs: [
      ['test/renderer/**', 'jsdom'],
      ['test/**', 'node'],
    ],
    globals: true,
    testTimeout: 10000,
  },
});
