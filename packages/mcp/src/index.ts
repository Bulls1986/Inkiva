import { realpathSync } from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { parseArgs } from 'node:util'
import { runStdioServer } from './lib'

export * from './lib'

const normalizeEntryPath = (targetPath: string): string => {
  try {
    return realpathSync(targetPath)
  } catch {
    return path.resolve(targetPath)
  }
}

const isMainEntry = (): boolean => {
  const entry = process.argv[1]
  if (!entry) return false
  return normalizeEntryPath(fileURLToPath(import.meta.url)) === normalizeEntryPath(entry)
}

if (isMainEntry()) {
  const { values } = parseArgs({
    args: process.argv.slice(2),
    options: {
      root: { type: 'string', short: 'r' },
      allow: { type: 'string', multiple: true },
      deny: { type: 'string', multiple: true }
    },
    allowPositionals: true
  })

  const rootDir = path.resolve(values.root ?? process.cwd())
  runStdioServer({ rootDir, allow: values.allow, deny: values.deny })
    .then(() => {
      process.exit(0)
    })
    .catch((err) => {
      process.stderr.write(`[inkiva-mcp] fatal: ${err instanceof Error ? err.message : String(err)}\n`)
      process.exit(1)
    })
}
