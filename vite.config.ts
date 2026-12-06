/// <reference types="vitest/config" />
import { defineConfig } from 'vitest/config';

export default defineConfig({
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
