/// <reference types="vitest/config" />
import { defineConfig } from 'vitest/config';

/**
 * Link previews need absolute URLs: set SITE_URL (e.g. https://example.org)
 * when building for deployment. Unset, the share tags stay site-relative.
 */
const siteUrl = (process.env.SITE_URL ?? '').replace(/\/+$/, '');

export default defineConfig({
  plugins: [
    {
      name: 'site-url',
      transformIndexHtml: (html) => html.replaceAll('__SITE_URL__', siteUrl),
    },
  ],
  test: {
    globals: false,
    environment: 'node',
    // Full-campus world builds take several seconds per test.
    testTimeout: 60_000,
    // Several files build the whole campus synchronously. With a worker per
    // core they starve each other (3-4x slower) and long blocks trip the
    // worker's onTaskUpdate RPC timeout; half the cores keeps each near its
    // solo time.
    maxWorkers: '50%',
    include: ['tests/**/*.test.ts'],
  },
});
