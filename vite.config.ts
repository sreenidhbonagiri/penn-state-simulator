/// <reference types="vitest/config" />
import { defineConfig } from 'vitest/config';

export default defineConfig({
  test: {
    globals: false,
    environment: 'node',
    // Full-campus world builds take several seconds per test.
    testTimeout: 60_000,
    include: ['tests/**/*.test.ts'],
  },
});
