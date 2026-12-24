import { randomBytes } from 'node:crypto'
import { copyFile, mkdir, readFile, rename, unlink, writeFile } from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'
import {
  inspectWorkspaceScope,
  parseScopePatternList,
  type ScopeInspectionResult
} from '@inkiva/mcp'

export type McpClientName = 'claude-code' | 'cursor' | 'codex'

export interface McpInstallOptions {
  client: McpClientName
  rootDir: string
  dryRun?: boolean
  configPath?: string
  command?: string
  args?: string[]
  allow?: string | string[]
  deny?: string | string[]
}

export interface McpInstallResult {
  client: McpClientName
  configPath: string
  dryRun: boolean
  backupPath: string | null
  content: string
  scopePreview?: ScopeInspectionResult
}

export const resolveDefaultMcpConfigPath = (
  client: McpClientName,
  homeDir: string = os.homedir()
): string => {
  switch (client) {
    case 'claude-code':
      return path.join(homeDir, '.claude.json')
    case 'cursor':
      return path.join(homeDir, '.cursor', 'mcp.json')
    case 'codex':
      return path.join(homeDir, '.codex', 'config.toml')
  }
}

const escapeTomlString = (value: string): string =>
  // eslint-disable-next-line no-control-regex
  value.replace(/[\u0000-\u001f\u007f"\\]/g, (ch) => {
    switch (ch) {
      case '\\': return '\\\\'
      case '"': return '\\"'
      case '\b': return '\\b'
      case '\f': return '\\f'
      case '\n': return '\\n'
      case '\r': return '\\r'
      case '\t': return '\\t'
      default: return `\\u${ch.charCodeAt(0).toString(16).padStart(4, '0')}`
    }
  })

export const mergeJsonMcpConfig = (
  existingRaw: string | null,
  serverEntry: { command: string; args: string[] }
): string => {
  let parsed: Record<string, unknown> = {}
  if (existingRaw && existingRaw.trim().length > 0) {
    const rawParsed = JSON.parse(existingRaw) as unknown
    if (!rawParsed || typeof rawParsed !== 'object' || Array.isArray(rawParsed)) {
      throw new Error('Existing MCP config must be a JSON object')
    }
    parsed = { ...(rawParsed as Record<string, unknown>) }
  }

  const existingServers =
    parsed.mcpServers && typeof parsed.mcpServers === 'object' && !Array.isArray(parsed.mcpServers)
      ? { ...(parsed.mcpServers as Record<string, unknown>) }
      : {}

  existingServers.inkiva = serverEntry
  parsed.mcpServers = existingServers
  return `${JSON.stringify(parsed, null, 2)}\n`
}

export const mergeTomlMcpConfig = (
  existingRaw: string | null,
  serverEntry: { command: string; args: string[] }
): string => {
  const formattedArgs = serverEntry.args.map((a) => `"${escapeTomlString(a)}"`).join(', ')
  const sectionBlock = [
    '[mcp_servers.inkiva]',
    `command = "${escapeTomlString(serverEntry.command)}"`,
    `args = [${formattedArgs}]`
  ].join('\n')

  if (!existingRaw || existingRaw.trim().length === 0) {
    return `${sectionBlock}\n`
  }

  const lines = existingRaw.replace(/\r\n?/g, '\n').split('\n')
  const startIdx = lines.findIndex((line) =>
    /^\s*\[\s*mcp_servers\.inkiva\s*\]\s*(?:#.*)?$/.test(line)
  )
  if (startIdx === -1) {
    const trimmed = existingRaw.replace(/\s+$/, '')
    return `${trimmed}\n\n${sectionBlock}\n`
  }

  let endIdx = lines.length
  for (let i = startIdx + 1; i < lines.length; i++) {
    if (/^\s*\[[^\]]+\]\s*(?:#.*)?$/.test(lines[i])) {
      endIdx = i
      break
    }
  }

  const before = lines.slice(0, startIdx)
  const after = lines.slice(endIdx)
  const merged = [...before, sectionBlock, ...after].join('\n').replace(/\s+$/, '')
  return `${merged}\n`
}

export const installMcpConfig = async(options: McpInstallOptions): Promise<McpInstallResult> => {
  const client = options.client
  const targetPath = path.resolve(options.configPath ?? resolveDefaultMcpConfigPath(client))
  const rootDir = path.resolve(options.rootDir)
  const allowPatterns = parseScopePatternList(options.allow)
  const denyPatterns = parseScopePatternList(options.deny)
  const command = options.command ?? 'inkiva-cli'
  const defaultArgs = ['mcp', 'serve', '--root', rootDir]
  if (allowPatterns.length > 0) {
    defaultArgs.push('--allow', allowPatterns.join(','))
  }
  if (denyPatterns.length > 0) {
    defaultArgs.push('--deny', denyPatterns.join(','))
  }
  const args = options.args ?? defaultArgs
  const dryRun = Boolean(options.dryRun)
  const scopePreview = await inspectWorkspaceScope(rootDir, {
    allow: allowPatterns,
    deny: denyPatterns
  })

  let existingRaw: string | null = null
  try {
    existingRaw = await readFile(targetPath, 'utf8')
  } catch (err) {
    if ((err as NodeJS.ErrnoException)?.code !== 'ENOENT') {
      throw err
    }
  }

  const content =
    client === 'codex'
      ? mergeTomlMcpConfig(existingRaw, { command, args })
      : mergeJsonMcpConfig(existingRaw, { command, args })

  if (dryRun) {
    return {
      client,
      configPath: targetPath,
      dryRun: true,
      backupPath: null,
      content,
      scopePreview
    }
  }

  await mkdir(path.dirname(targetPath), { recursive: true })
  let backupPath: string | null = null
  if (existingRaw !== null) {
    backupPath = `${targetPath}.bak`
    await copyFile(targetPath, backupPath)
  }

  const tmpPath = path.join(
    path.dirname(targetPath),
    `.${path.basename(targetPath)}.tmp-${process.pid}-${randomBytes(4).toString('hex')}`
  )
  try {
    await writeFile(tmpPath, content, 'utf8')
    await rename(tmpPath, targetPath)
  } catch (err) {
    await unlink(tmpPath).catch(() => {})
    throw err
  }

  return {
    client,
    configPath: targetPath,
    dryRun: false,
    backupPath,
    content,
    scopePreview
  }
}
