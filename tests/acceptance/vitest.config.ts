import { defineConfig } from 'vitest/config'
import { alias } from '../../vitest.config.ts'

export default defineConfig({
  resolve: { alias },
  test: {
    include: ['tests/acceptance/*.test.mjs'],
    fileParallelism: false,
    testTimeout: 240_000,
    hookTimeout: 30_000,
    // Longer than the second it usually is: the PC may be busy with something else.
    expect: { poll: { timeout: 5_000 } }
  }
})
