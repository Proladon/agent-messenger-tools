import { fileURLToPath } from 'node:url'
import { defineConfig } from 'vitest/config'

const src = (path: string) => fileURLToPath(new URL(path, import.meta.url))

// Tests run against the sources, so they don't need a build first.
export default defineConfig({
  resolve: {
    alias: {
      '@agent-messenger-tools/core': src('./packages/core/src/index.ts'),
      '@agent-messenger-tools/discord': src('./packages/discord/src/index.ts'),
      '@agent-messenger-tools/pi': src('./packages/adapters/pi/src/index.ts'),
      '@agent-messenger-tools/vercel': src('./packages/adapters/vercel/src/index.ts'),
    },
  },
  test: {
    include: ['packages/**/test/**/*.test.ts'],
  },
})
