import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { parseArgs } from 'node:util'
import { runStdioServer } from './server'

export { MAX_DOC_BYTES, SKIP_DIRS, listSafeMarkdownFiles, readSafeDocText, resolveSafeDocPath } from './security'
export { executeMcpTool, MCP_TOOLS, type McpToolDefinition } from './tools'
export {
  createMcpRequestHandler,
  runStdioServer,
  type JsonRpcRequest,
  type JsonRpcResponse,
  type McpServerOptions
} from './server'

const isMainEntry = (): boolean => {
  const entry = process.argv[1]
  if (!entry) return false
  return path.resolve(fileURLToPath(import.meta.url)) === path.resolve(entry)
}

if (isMainEntry()) {
  const { values } = parseArgs({
    args: process.argv.slice(2),
    options: {
      root: { type: 'string', short: 'r' }
    },
    allowPositionals: true
  })

  const rootDir = path.resolve(values.root ?? process.cwd())
  runStdioServer({ rootDir })
    .then(() => {
      process.exit(0)
    })
    .catch((err) => {
      process.stderr.write(`[inkiva-mcp] fatal: ${err instanceof Error ? err.message : String(err)}\n`)
      process.exit(1)
    })
}
