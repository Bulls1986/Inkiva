import { defineConfig } from 'vitest/config'
import { resolve, dirname } from 'path'
import { fileURLToPath } from 'url'

const __filename = fileURLToPath(import.meta.url)
const __dirname = dirname(__filename)

export default defineConfig({
  test: {
    environment: 'jsdom',
    include: ['test/unit/specs/**/*.spec.ts'],
    globals: true
  },
  resolve: {
    alias: {
      '@': resolve(__dirname, 'src/renderer/src'),
      '@inkiva/doc-core': resolve(__dirname, '../doc-core/src/index.ts'),
      '@inkiva/export-renderer': resolve(__dirname, '../export-renderer/src/index.ts'),
      '@inkiva/inkivaya/headless': resolve(__dirname, '../inkivaya/src/headless.ts'),
      '@inkiva/inkivaya': resolve(__dirname, '../inkivaya/src/index.ts'),
      '@inkiva/kernel': resolve(__dirname, '../kernel/src/index.ts'),
      common: resolve(__dirname, 'src/common'),
      '@shared': resolve(__dirname, 'src/shared'),
      main_renderer: resolve(__dirname, 'src/main')
    },
    extensions: ['.mjs', '.ts', '.js', '.json']
  }
})
