import { defineConfig } from 'vitest/config'
import { bridges, folders } from './scripts/vite/interface.ts'

/** The same names as in the app. The desktop tests share them. */
export const alias = { ...folders, ...bridges.app }

export default defineConfig({
  resolve: { alias },
  define: { __WEB__: 'false' },
  test: {
    include: ['tests/unit/**/*.test.ts', 'tests/integration/**/*.test.ts'],
    environment: 'node',
    testTimeout: 20_000,
    hookTimeout: 20_000
  }
})
