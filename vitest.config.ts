import { fileURLToPath } from 'node:url'
import { defineConfig } from 'vitest/config'

const src = (path: string) => fileURLToPath(new URL(path, import.meta.url))

// Tests run against the sources, so they don't need a build first.
export default defineConfig({
  resolve: {
    alias: {
      '@agent-messenger-tools/core': src('./shared/core/src/index.ts'),
      '@agent-messenger-tools/discord': src('./shared/platforms/discord/src/index.ts'),
      '@agent-messenger-tools/pi': src('./sdk-tools/pi/src/index.ts'),
      '@agent-messenger-tools/vercel': src('./sdk-tools/vercel/src/index.ts'),
    },
  },
  test: {
    include: ['{shared,sdk-tools,cli}/**/test/**/*.test.ts'],
  },
})
