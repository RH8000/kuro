import { defineConfig } from 'vitest/config'
import { alias } from '../../vitest.config.ts'

// All cases drive a real desktop window. Running in parallel would steal focus
// from the reader and change what counts as active reading time.
export default defineConfig({
  resolve: { alias },
  test: {
    include: ['tests/e2e/**/*.test.mjs'],
    environment: 'node',
    fileParallelism: false,
    testTimeout: 90_000,
    hookTimeout: 25_000,
    // Longer than the second it usually is: the PC may be busy with something else.
    expect: { poll: { timeout: 5_000 } }
  }
})
