import { chmod, mkdir } from 'node:fs/promises'
import { dirname, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { build } from 'esbuild'

const __dirname = dirname(fileURLToPath(import.meta.url))
const outFile = resolve(__dirname, 'dist/index.mjs')

await mkdir(dirname(outFile), { recursive: true })
await build({
  entryPoints: [resolve(__dirname, 'src/index.ts')],
  outfile: outFile,
  bundle: true,
  platform: 'node',
  target: 'node22',
  format: 'esm',
  banner: {
    js: '#!/usr/bin/env node'
  }
})
await chmod(outFile, 0o755)
