import { realpathSync } from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { executeCli, type CliIo } from './commands'

export { executeCli, type CliIo } from './commands'
export {
  installMcpConfig,
  mergeJsonMcpConfig,
  mergeTomlMcpConfig,
  resolveDefaultMcpConfigPath,
  type McpClientName,
  type McpInstallOptions,
  type McpInstallResult
} from './mcpInstall'

export const runCli = async(
  argv: string[],
  io: CliIo = { stdout: process.stdout, stderr: process.stderr, stdin: process.stdin }
): Promise<number> => {
  try {
    return await executeCli(argv, io)
  } catch (err) {
    io.stderr.write(`${err instanceof Error ? err.message : String(err)}\n`)
    return 1
  }
}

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
  runCli(process.argv.slice(2)).then((code) => {
    process.exit(code)
  })
}
