import { readFile, stat } from 'node:fs/promises'
import path from 'node:path'
import { parseArgs } from 'node:util'
import {
  buildContextBundle,
  estimateTokensHeuristic,
  formatPathLineRef,
  parseOutlineWithLines,
  sliceSections
} from '@inkiva/doc-core'
import {
  MAX_DOC_BYTES,
  inspectWorkspaceScope,
  isEncryptedDocumentContent,
  listSafeMarkdownFiles,
  readSafeDocText,
  runStdioServer,
  type ScopeInspectionResult
} from '@inkiva/mcp'
import { installMcpConfig, type McpClientName } from './mcpInstall'

export interface CliIo {
  stdout: NodeJS.WritableStream
  stderr: NodeJS.WritableStream
  stdin?: NodeJS.ReadableStream
}

const VALID_CLIENTS = new Set<McpClientName>(['claude-code', 'cursor', 'codex'])

const readBoundedTextFile = async(
  absPath: string,
  maxBytes: number = MAX_DOC_BYTES
): Promise<string> => {
  const fileStat = await stat(absPath)
  if (!fileStat.isFile()) {
    throw new Error(`Target is not a regular file: ${absPath}`)
  }
  if (fileStat.size > maxBytes) {
    throw new Error(
      `File exceeds maximum readable size (${maxBytes} bytes): ${absPath} (${fileStat.size} bytes)`
    )
  }
  return await readFile(absPath, 'utf8')
}

const formatScopeCheckReport = (report: ScopeInspectionResult): string => {
  const lines = [
    `Workspace root: ${report.rootReal}`,
    `.inkivaignore: ${report.ignoreFile ?? '(none)'} (${report.ignoreRules.length} rules)`,
    `Hard-ignored dirs: ${report.hardIgnoredDirs.join(', ')}`,
    `Allow rules: ${report.allowRules.length > 0 ? report.allowRules.join(', ') : '(all non-denied)'}`,
    `Deny rules: ${report.denyRules.length > 0 ? report.denyRules.join(', ') : '(none)'}`,
    `Allowed files: ${report.allowedCount}`,
    `Denied files: ${report.deniedCount}`
  ]
  if (report.deniedSamples.length > 0) {
    lines.push('Denied sample paths:')
    for (const sample of report.deniedSamples) {
      const ruleInfo = sample.matchedRule ? `, rule: ${sample.matchedRule}` : ''
      lines.push(`  - ${sample.path} (${sample.reason}${ruleInfo})`)
    }
  }
  return lines.join('\n')
}

const printHelp = (stdout: NodeJS.WritableStream): void => {
  stdout.write(
    [
      'Usage: inkiva-cli <command> [options]',
      '',
      'Commands:',
      '  outline <file> [--json]                       Print Markdown heading outline',
      '  section <file> <heading-or-slug>              Extract a single section',
      '  search <query> [--root <dir>] [--json]        Search Markdown files safely',
      '  tokens <file-or-dir>                          Estimate heuristic token count',
      '  bundle <files...> [--strip-frontmatter] [--strip-comments]',
      '                                                Build clean context bundle',
      '  mcp serve [--root <dir>] [--allow <glob,...>] [--deny <glob,...>]',
      '                                                Start read-only stdio MCP server',
      '  mcp install --client claude-code|cursor|codex [--root <dir>] [--allow <glob,...>] [--deny <glob,...>] [--dry-run] [--config <path>]',
      '                                                Merge Inkiva stdio MCP entry',
      '  mcp scope-check [--root <dir>] [--allow <glob,...>] [--deny <glob,...>] [--json]',
      '                                                Preview effective MCP scope rules and file counts'
    ].join('\n') + '\n'
  )
}

export const executeCli = async(argv: string[], io: CliIo): Promise<number> => {
  const [command, ...rest] = argv

  if (!command || command === '--help' || command === '-h') {
    printHelp(io.stdout)
    return 0
  }

  switch (command) {
    case 'outline': {
      const { values, positionals } = parseArgs({
        args: rest,
        options: { json: { type: 'boolean', default: false } },
        allowPositionals: true
      })
      const file = positionals[0]
      if (!file) throw new Error('outline requires <file>')
      const absFile = path.resolve(file)
      const content = await readBoundedTextFile(absFile)
      if (isEncryptedDocumentContent(content)) {
        throw new Error(`Encrypted document cannot be read in plaintext: ${absFile}`)
      }
      const outline = parseOutlineWithLines(content)

      if (values.json) {
        io.stdout.write(`${JSON.stringify({ file: absFile, sections: outline }, null, 2)}\n`)
      } else {
        for (const sec of outline) {
          const indent = '  '.repeat(sec.level - 1)
          io.stdout.write(
            `${indent}${'#'.repeat(sec.level)} ${sec.title} (${formatPathLineRef('', sec.startLine, sec.endLine).replace(/^:/, '')}, ~${sec.tokenEstimate} tok)\n`
          )
        }
      }
      return 0
    }

    case 'section': {
      const { positionals } = parseArgs({
        args: rest,
        options: {},
        allowPositionals: true
      })
      const [file, heading] = positionals
      if (!file || !heading) throw new Error('section requires <file> <heading-or-slug>')
      const absFile = path.resolve(file)
      const content = await readBoundedTextFile(absFile)
      if (isEncryptedDocumentContent(content)) {
        throw new Error(`Encrypted document cannot be read in plaintext: ${file}`)
      }
      const outline = parseOutlineWithLines(content)
      const lower = heading.toLowerCase()
      const matched = outline.find(
        (sec) => sec.id === heading || sec.slug === lower || sec.title.toLowerCase() === lower
      )
      if (!matched) {
        throw new Error(`Section not found: ${heading}`)
      }
      const sliced = sliceSections(content, [matched.id], { includeSubsections: true })
      io.stdout.write(`${sliced[0]?.content ?? ''}\n`)
      return 0
    }

    case 'search': {
      const { values, positionals } = parseArgs({
        args: rest,
        options: {
          root: { type: 'string', short: 'r' },
          json: { type: 'boolean', default: false }
        },
        allowPositionals: true
      })
      const query = positionals[0]
      if (!query) throw new Error('search requires <query>')
      const rootDir = path.resolve(values.root ?? process.cwd())
      const lowerQuery = query.toLowerCase()
      const files = await listSafeMarkdownFiles(rootDir)
      const matches: Array<{ path: string; line: number; text: string }> = []

      for (const file of files) {
        try {
          const { content } = await readSafeDocText(rootDir, file.relativePath)
          const lines = content.replace(/\r\n?/g, '\n').split('\n')
          for (let i = 0; i < lines.length; i++) {
            if (lines[i].toLowerCase().includes(lowerQuery)) {
              matches.push({
                path: file.relativePath,
                line: i + 1,
                text: lines[i].trim()
              })
            }
          }
        } catch {
          continue
        }
      }

      if (values.json) {
        io.stdout.write(`${JSON.stringify({ query, matches }, null, 2)}\n`)
      } else {
        for (const match of matches) {
          io.stdout.write(`${match.path}:${match.line}: ${match.text}\n`)
        }
      }
      return 0
    }

    case 'tokens': {
      const { values, positionals } = parseArgs({
        args: rest,
        options: { json: { type: 'boolean', default: false } },
        allowPositionals: true
      })
      const target = positionals[0]
      if (!target) throw new Error('tokens requires <file-or-dir>')
      const absTarget = path.resolve(target)
      const targetStat = await stat(absTarget)

      if (targetStat.isFile()) {
        const content = await readBoundedTextFile(absTarget)
        if (isEncryptedDocumentContent(content)) {
          throw new Error(`Encrypted document cannot be read in plaintext: ${absTarget}`)
        }
        const result = estimateTokensHeuristic(content)
        if (values.json) {
          io.stdout.write(`${JSON.stringify({ path: absTarget, ...result }, null, 2)}\n`)
        } else {
          io.stdout.write(`${result.tokens}\n`)
        }
        return 0
      }

      if (targetStat.isDirectory()) {
        const files = await listSafeMarkdownFiles(absTarget)
        let totalTokens = 0
        for (const f of files) {
          try {
            const { content } = await readSafeDocText(absTarget, f.relativePath)
            totalTokens += estimateTokensHeuristic(content).tokens
          } catch {
            continue
          }
        }
        if (values.json) {
          io.stdout.write(
            `${JSON.stringify({ path: absTarget, files: files.length, tokens: totalTokens }, null, 2)}\n`
          )
        } else {
          io.stdout.write(`${totalTokens}\n`)
        }
        return 0
      }

      throw new Error(`Unsupported target: ${target}`)
    }

    case 'bundle': {
      const { values, positionals } = parseArgs({
        args: rest,
        options: {
          'strip-frontmatter': { type: 'boolean', default: false },
          'strip-comments': { type: 'boolean', default: false },
          format: { type: 'string', default: 'markdown' }
        },
        allowPositionals: true
      })
      if (positionals.length === 0) throw new Error('bundle requires at least one <file>')

      const files = await Promise.all(
        positionals.map(async(p) => {
          const abs = path.resolve(p)
          const content = await readBoundedTextFile(abs)
          if (isEncryptedDocumentContent(content)) {
            throw new Error(`Encrypted document cannot be read in plaintext: ${abs}`)
          }
          const rel = path.relative(process.cwd(), abs).split(path.sep).join('/')
          const relativePath =
            !rel || rel.startsWith('..') || path.isAbsolute(rel) ? path.basename(abs) : rel
          return {
            relativePath,
            content
          }
        })
      )

      const result = buildContextBundle(files, {
        format: values.format === 'xml' ? 'xml' : 'markdown',
        stripFrontmatter: values['strip-frontmatter'],
        stripHtmlComments: values['strip-comments']
      })
      io.stdout.write(`${result.output}\n`)
      return 0
    }

    case 'mcp': {
      const [subcommand, ...subRest] = rest
      if (subcommand === 'serve') {
        const { values } = parseArgs({
          args: subRest,
          options: {
            root: { type: 'string', short: 'r' },
            allow: { type: 'string', multiple: true },
            deny: { type: 'string', multiple: true }
          },
          allowPositionals: true
        })
        const rootDir = path.resolve(values.root ?? process.cwd())
        await runStdioServer({
          rootDir,
          allow: values.allow,
          deny: values.deny,
          stdin: io.stdin ?? process.stdin,
          stdout: io.stdout,
          stderr: io.stderr
        })
        return 0
      }

      if (subcommand === 'install') {
        const { values } = parseArgs({
          args: subRest,
          options: {
            client: { type: 'string' },
            root: { type: 'string', short: 'r' },
            allow: { type: 'string', multiple: true },
            deny: { type: 'string', multiple: true },
            'dry-run': { type: 'boolean', default: false },
            config: { type: 'string' }
          },
          allowPositionals: true
        })
        const client = values.client as McpClientName | undefined
        if (!client || !VALID_CLIENTS.has(client)) {
          throw new Error('--client must be one of: claude-code, cursor, codex')
        }
        const rootDir = path.resolve(values.root ?? process.cwd())
        const res = await installMcpConfig({
          client,
          rootDir,
          allow: values.allow,
          deny: values.deny,
          dryRun: values['dry-run'],
          configPath: values.config
        })
        io.stdout.write(`${JSON.stringify(res, null, 2)}\n`)
        return 0
      }

      if (subcommand === 'scope-check') {
        const { values } = parseArgs({
          args: subRest,
          options: {
            root: { type: 'string', short: 'r' },
            allow: { type: 'string', multiple: true },
            deny: { type: 'string', multiple: true },
            json: { type: 'boolean', default: false }
          },
          allowPositionals: true
        })
        const rootDir = path.resolve(values.root ?? process.cwd())
        const report = await inspectWorkspaceScope(rootDir, {
          allow: values.allow,
          deny: values.deny
        })
        if (values.json) {
          io.stdout.write(`${JSON.stringify(report, null, 2)}\n`)
        } else {
          io.stdout.write(`${formatScopeCheckReport(report)}\n`)
        }
        return 0
      }

      throw new Error(`Unknown mcp subcommand: ${subcommand ?? '(missing)'}`)
    }

    default:
      throw new Error(`Unknown command: ${command}`)
  }
}
