import { defineConfig } from 'vitest/config'
import { alias } from '../../vitest.config.ts'

// Runs the built website with stand-ins for its sources, and real browsers that visit it.
export default defineConfig({
  resolve: { alias },
  define: { __WEB__: 'false' },
  test: {
    include: ['tests/web/**/*.test.ts'],
    environment: 'node',
    maxWorkers: 3,
    testTimeout: 90_000,
    hookTimeout: 30_000,
    expect: { poll: { timeout: 8_000 } }
  }
})
