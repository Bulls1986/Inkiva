import type {
  EmbedBlockStatus,
  EmbedDirective,
  EmbedOpenTabInput,
  EmbedResolveRequest,
  EmbedResolvedBlock
} from '../types/embed'

export const EMBED_DEFAULT_MAX_DEPTH = 5

const URL_SCHEME_RE = /^[a-zA-Z][a-zA-Z0-9+.-]*:/
const WINDOWS_DRIVE_RE = /^[a-zA-Z]:/
const STANDALONE_EMBED_RE = /^[ \t]*!\[([^\]\r\n]*)\]\(([^)\r\n]+)\)[ \t]*$/

const IMAGE_EXTENSIONS = new Set([
  '.png',
  '.jpg',
  '.jpeg',
  '.gif',
  '.webp',
  '.svg',
  '.bmp',
  '.avif',
  '.ico',
  '.tif',
  '.tiff'
])

const CODE_LANG_BY_EXT: Record<string, string> = {
  '.ts': 'ts',
  '.tsx': 'tsx',
  '.js': 'js',
  '.jsx': 'jsx',
  '.mjs': 'js',
  '.cjs': 'js',
  '.vue': 'vue',
  '.py': 'python',
  '.rs': 'rust',
  '.go': 'go',
  '.java': 'java',
  '.c': 'c',
  '.cpp': 'cpp',
  '.h': 'c',
  '.hpp': 'cpp',
  '.cs': 'csharp',
  '.css': 'css',
  '.scss': 'scss',
  '.html': 'html',
  '.xml': 'xml',
  '.json': 'json',
  '.yaml': 'yaml',
  '.yml': 'yaml',
  '.toml': 'toml',
  '.sql': 'sql',
  '.sh': 'bash',
  '.bash': 'bash',
  '.zsh': 'zsh',
  '.typ': 'typst',
  '.txt': 'text'
}

export const MARKDOWN_EMBED_EXTENSIONS = new Set([
  '.md',
  '.markdown',
  '.mdown',
  '.mkdn',
  '.mkd',
  '.mdwn',
  '.mdtxt',
  '.mdtext',
  '.mdx'
])

export type EmbedReadTargetOutcome =
  | {
    status: 'ok'
    canonicalPath: string
    displayLabel: string
    content: string
    isCodeFile: boolean
    ext: string
  }
  | {
    status: 'missing' | 'outside-workspace' | 'encrypted-blocked' | 'too-large'
    displayLabel?: string
  }

export interface ExpandMarkdownEmbedsPureOptions {
  docPath: string
  markdown: string
  maxDepth?: number
  readTarget: (fromDocPath: string, rawTargetPath: string) => Promise<EmbedReadTargetOutcome>
  docDisplayLabel?: string
}

export interface ExpandMarkdownEmbedsPureResult {
  expandedMarkdown: string
  blocks: EmbedResolvedBlock[]
}

const stripDestinationToken = (rawInner: string): string | null => {
  const trimmed = rawInner.trim()
  if (!trimmed) return null
  if (trimmed.startsWith('<')) {
    const closeIdx = trimmed.indexOf('>')
    if (closeIdx <= 1) return null
    return trimmed.slice(1, closeIdx).trim()
  }
  const spaceIdx = trimmed.search(/[ \t]/)
  return (spaceIdx === -1 ? trimmed : trimmed.slice(0, spaceIdx)).trim()
}

const isRelativeEmbedTarget = (rawDest: string): boolean => {
  if (!rawDest || rawDest.startsWith('#') || rawDest.startsWith('//')) return false
  if (rawDest.startsWith('/') || rawDest.startsWith('\\')) return false
  const posixLike = rawDest.replaceAll('\\', '/')
  if (WINDOWS_DRIVE_RE.test(posixLike) || URL_SCHEME_RE.test(posixLike)) return false
  return true
}

const extractExtLower = (targetPath: string): string => {
  const clean = targetPath.replace(/[?#].*$/, '').trim()
  const slashIdx = Math.max(clean.lastIndexOf('/'), clean.lastIndexOf('\\'))
  const base = slashIdx === -1 ? clean : clean.slice(slashIdx + 1)
  const dotIdx = base.lastIndexOf('.')
  return dotIdx <= 0 ? '' : base.slice(dotIdx).toLowerCase()
}

export const isSupportedEmbedTargetPath = (targetPath: string): boolean => {
  const ext = extractExtLower(targetPath)
  if (!ext || IMAGE_EXTENSIONS.has(ext)) return false
  return MARKDOWN_EMBED_EXTENSIONS.has(ext) || Boolean(CODE_LANG_BY_EXT[ext])
}

export const hasEmbedDirectiveSyntax = (markdown: string): boolean =>
  typeof markdown === 'string' && markdown.includes('![') && markdown.includes('](')

const stripYamlFrontmatterRange = (lines: string[]): number => {
  if (lines.length === 0) return 0
  const first = lines[0].replace(/^\uFEFF/, '').trim()
  if (first !== '---') return 0
  for (let i = 1; i < lines.length; i += 1) {
    const t = lines[i].trim()
    if (t === '---' || t === '...') {
      return i + 1
    }
  }
  return 0
}

export const stripFrontmatterForEmbed = (markdown: string): string => {
  const normalized = markdown.replace(/^\uFEFF/, '').replace(/\r\n?/g, '\n')
  const lines = normalized.split('\n')
  const startIdx = stripYamlFrontmatterRange(lines)
  return startIdx > 0 ? lines.slice(startIdx).join('\n') : normalized
}

export const extractMarkdownEmbedDirectives = (markdown: string): EmbedDirective[] => {
  if (!hasEmbedDirectiveSyntax(markdown)) return []

  const normalized = markdown.replace(/^\uFEFF/, '').replace(/\r\n?/g, '\n')
  const lines = normalized.split('\n')
  const startLineIdx = stripYamlFrontmatterRange(lines)
  const directives: EmbedDirective[] = []

  let activeFenceChar: '`' | '~' | null = null
  let activeFenceLen = 0
  let inMathBlock = false

  for (let idx = startLineIdx; idx < lines.length; idx += 1) {
    const rawLine = lines[idx]
    const trimmed = rawLine.trim()

    if (activeFenceChar) {
      const closeRe = activeFenceChar === '`' ? /^`{3,}\s*$/ : /^~{3,}\s*$/
      if (closeRe.test(trimmed) && trimmed.length >= activeFenceLen) {
        activeFenceChar = null
        activeFenceLen = 0
      }
      continue
    }

    if (inMathBlock) {
      if (/^\$\$\s*$/.test(trimmed)) {
        inMathBlock = false
      }
      continue
    }

    const fenceMatch = /^(`{3,}|~{3,})(.*)$/.exec(trimmed)
    if (fenceMatch) {
      const marker = fenceMatch[1]
      const ch = marker[0] as '`' | '~'
      if (ch === '~' || !fenceMatch[2].includes('`')) {
        activeFenceChar = ch
        activeFenceLen = marker.length
        continue
      }
    }

    if (/^\$\$\s*$/.test(trimmed)) {
      inMathBlock = true
      continue
    }

    const match = STANDALONE_EMBED_RE.exec(rawLine)
    if (!match) continue

    const title = match[1].trim()
    const rawDestination = stripDestinationToken(match[2])
    if (!rawDestination || !isRelativeEmbedTarget(rawDestination)) continue

    const hashIdx = rawDestination.indexOf('#')
    const rawWithoutHash = hashIdx === -1 ? rawDestination : rawDestination.slice(0, hashIdx)
    const queryIdx = rawWithoutHash.indexOf('?')
    const targetPath = (queryIdx === -1 ? rawWithoutHash : rawWithoutHash.slice(0, queryIdx)).trim()
    const fragmentRaw = hashIdx === -1 ? '' : rawDestination.slice(hashIdx + 1).trim()
    const fragment = fragmentRaw ? safeDecodeUri(fragmentRaw) : null

    if (!isSupportedEmbedTargetPath(targetPath)) continue

    const lineNumber = idx + 1
    directives.push({
      id: `embed-${lineNumber}-${directives.length}`,
      line: lineNumber,
      rawLine,
      title,
      rawDestination,
      targetPath,
      fragment
    })
  }

  return directives
}

const safeDecodeUri = (value: string): string => {
  try {
    return decodeURIComponent(value)
  } catch {
    return value
  }
}

const generateGithubSlug = (text: string): string =>
  text
    .trim()
    .toLowerCase()
    .replace(/[^\w\s-]/g, '')
    .replace(/\s+/g, '-')
    .replace(/-+/g, '-')

export const extractEmbedSection = (
  rawContent: string,
  fragment: string | null,
  isCodeFile: boolean,
  ext: string
): { content: string; found: boolean; sourceLine: number } => {
  const normalized = rawContent.replace(/^\uFEFF/, '').replace(/\r\n?/g, '\n')

  if (isCodeFile) {
    const lines = normalized.split('\n')
    const lang = CODE_LANG_BY_EXT[ext.toLowerCase()] ?? ''
    if (!fragment) {
      return {
        content: `\`\`\`${lang}\n${normalized.replace(/\n+$/, '')}\n\`\`\``,
        found: true,
        sourceLine: 1
      }
    }
    const lineRange = /^L(\d+)(?:-L?(\d+))?$/i.exec(fragment)
    if (!lineRange) {
      return { content: '', found: false, sourceLine: 1 }
    }
    const start = Math.max(1, Number.parseInt(lineRange[1], 10))
    const end = lineRange[2] ? Math.max(start, Number.parseInt(lineRange[2], 10)) : start
    if (start > lines.length) {
      return { content: '', found: false, sourceLine: start }
    }
    const slice = lines.slice(start - 1, end).join('\n')
    return {
      content: `\`\`\`${lang}\n${slice}\n\`\`\``,
      found: true,
      sourceLine: start
    }
  }

  const bodyLines = normalized.split('\n')
  const frontmatterEnd = stripYamlFrontmatterRange(bodyLines)
  const contentLines = bodyLines.slice(frontmatterEnd)

  if (!fragment) {
    return {
      content: contentLines.join('\n').trim(),
      found: true,
      sourceLine: frontmatterEnd + 1
    }
  }

  const lineRange = /^L(\d+)(?:-L?(\d+))?$/i.exec(fragment)
  if (lineRange) {
    const start = Math.max(1, Number.parseInt(lineRange[1], 10))
    const end = lineRange[2] ? Math.max(start, Number.parseInt(lineRange[2], 10)) : start
    if (start > bodyLines.length) {
      return { content: '', found: false, sourceLine: start }
    }
    return {
      content: bodyLines.slice(start - 1, end).join('\n').trim(),
      found: true,
      sourceLine: start
    }
  }

  const wantedSlug = fragment.toLowerCase()
  const slugCounts = new Map<string, number>()
  let activeFence: '`' | '~' | null = null
  let activeFenceLen = 0
  let matchIdx = -1
  let matchLevel = 0

  for (let i = 0; i < contentLines.length; i += 1) {
    const trimmed = contentLines[i].trim()
    if (activeFence) {
      const closeRe = activeFence === '`' ? /^`{3,}\s*$/ : /^~{3,}\s*$/
      if (closeRe.test(trimmed) && trimmed.length >= activeFenceLen) {
        activeFence = null
        activeFenceLen = 0
      }
      continue
    }
    const fenceMatch = /^(`{3,}|~{3,})(.*)$/.exec(trimmed)
    if (fenceMatch) {
      const ch = fenceMatch[1][0] as '`' | '~'
      if (ch === '~' || !fenceMatch[2].includes('`')) {
        activeFence = ch
        activeFenceLen = fenceMatch[1].length
        continue
      }
    }

    const headingMatch = /^(#{1,6})\s+(.+?)(?:\s+#+\s*)?$/.exec(trimmed)
    if (!headingMatch) continue

    const level = headingMatch[1].length
    const base = generateGithubSlug(headingMatch[2])
    const prev = slugCounts.get(base) ?? 0
    slugCounts.set(base, prev + 1)
    const slug = prev === 0 ? base : `${base}-${prev}`

    if (matchIdx === -1) {
      if (slug === wantedSlug || base === wantedSlug) {
        matchIdx = i
        matchLevel = level
      }
    } else if (level <= matchLevel) {
      return {
        content: contentLines.slice(matchIdx, i).join('\n').trim(),
        found: true,
        sourceLine: frontmatterEnd + matchIdx + 1
      }
    }
  }

  if (matchIdx !== -1) {
    return {
      content: contentLines.slice(matchIdx).join('\n').trim(),
      found: true,
      sourceLine: frontmatterEnd + matchIdx + 1
    }
  }

  return { content: '', found: false, sourceLine: 1 }
}

const getBasenameLabel = (docPath: string): string => {
  const clean = docPath.replaceAll('\\', '/')
  const idx = clean.lastIndexOf('/')
  return idx === -1 ? clean : clean.slice(idx + 1)
}

interface InternalRecursiveResult {
  expandedMarkdown: string
  blocks: EmbedResolvedBlock[]
  terminalErrorStatus: EmbedBlockStatus | null
  terminalCycleChain?: string[]
}

const expandRecursiveInternal = async(input: {
  docPath: string
  markdown: string
  depth: number
  maxDepth: number
  visitedPaths: readonly string[]
  visitedLabels: readonly string[]
  readTarget: ExpandMarkdownEmbedsPureOptions['readTarget']
}): Promise<InternalRecursiveResult> => {
  const directives = extractMarkdownEmbedDirectives(input.markdown)
  if (directives.length === 0) {
    return {
      expandedMarkdown: input.markdown,
      blocks: [],
      terminalErrorStatus: null
    }
  }

  const lines = input.markdown.replace(/^\uFEFF/, '').replace(/\r\n?/g, '\n').split('\n')
  const replacementsByLine = new Map<number, string>()
  const blocks: EmbedResolvedBlock[] = []
  let firstErrorStatus: EmbedBlockStatus | null = null
  let firstCycleChain: string[] | undefined

  for (const directive of directives) {
    if (input.depth >= input.maxDepth) {
      const chain = [...input.visitedLabels, directive.targetPath]
      if (!firstErrorStatus) {
        firstErrorStatus = 'max-depth'
        firstCycleChain = chain
      }
      blocks.push({
        id: directive.id,
        line: directive.line,
        title: directive.title,
        rawDestination: directive.rawDestination,
        targetPath: directive.targetPath,
        fragment: directive.fragment,
        resolvedPath: null,
        status: 'max-depth',
        expandedMarkdown: '',
        cycleChain: chain
      })
      replacementsByLine.set(
        directive.line,
        `> [Embed depth limit reached (${input.maxDepth})]: ${chain.join(' → ')}`
      )
      continue
    }

    const readRes = await input.readTarget(input.docPath, directive.targetPath)
    if (readRes.status !== 'ok') {
      const status: EmbedBlockStatus = readRes.status
      if (!firstErrorStatus) {
        firstErrorStatus = status
      }
      blocks.push({
        id: directive.id,
        line: directive.line,
        title: directive.title,
        rawDestination: directive.rawDestination,
        targetPath: directive.targetPath,
        fragment: directive.fragment,
        resolvedPath: null,
        status,
        expandedMarkdown: ''
      })
      replacementsByLine.set(
        directive.line,
        `> [Embed ${status}]: ${directive.rawDestination}`
      )
      continue
    }

    const targetLabel = readRes.displayLabel || getBasenameLabel(readRes.canonicalPath)
    if (input.visitedPaths.includes(readRes.canonicalPath)) {
      const chain = [...input.visitedLabels, targetLabel]
      if (!firstErrorStatus) {
        firstErrorStatus = 'cycle'
        firstCycleChain = chain
      }
      blocks.push({
        id: directive.id,
        line: directive.line,
        title: directive.title,
        rawDestination: directive.rawDestination,
        targetPath: directive.targetPath,
        fragment: directive.fragment,
        resolvedPath: readRes.canonicalPath,
        status: 'cycle',
        expandedMarkdown: '',
        cycleChain: chain
      })
      replacementsByLine.set(
        directive.line,
        `> [Circular embed blocked]: ${chain.join(' → ')}`
      )
      continue
    }

    const extracted = extractEmbedSection(
      readRes.content,
      directive.fragment,
      readRes.isCodeFile,
      readRes.ext
    )
    if (!extracted.found) {
      if (!firstErrorStatus) {
        firstErrorStatus = 'missing'
      }
      blocks.push({
        id: directive.id,
        line: directive.line,
        title: directive.title,
        rawDestination: directive.rawDestination,
        targetPath: directive.targetPath,
        fragment: directive.fragment,
        resolvedPath: readRes.canonicalPath,
        status: 'missing',
        expandedMarkdown: ''
      })
      replacementsByLine.set(
        directive.line,
        `> [Embed section not found]: ${directive.rawDestination}`
      )
      continue
    }

    let finalContent = extracted.content
    let nestedErrorStatus: EmbedBlockStatus | null = null
    let nestedCycleChain: string[] | undefined

    if (!readRes.isCodeFile && hasEmbedDirectiveSyntax(extracted.content)) {
      const child = await expandRecursiveInternal({
        docPath: readRes.canonicalPath,
        markdown: extracted.content,
        depth: input.depth + 1,
        maxDepth: input.maxDepth,
        visitedPaths: [...input.visitedPaths, readRes.canonicalPath],
        visitedLabels: [...input.visitedLabels, targetLabel],
        readTarget: input.readTarget
      })
      finalContent = child.expandedMarkdown
      if (child.terminalErrorStatus === 'cycle' || child.terminalErrorStatus === 'max-depth') {
        nestedErrorStatus = child.terminalErrorStatus
        nestedCycleChain = child.terminalCycleChain
        if (!firstErrorStatus) {
          firstErrorStatus = nestedErrorStatus
          firstCycleChain = nestedCycleChain
        }
      }
    }

    const resolvedStatus: EmbedBlockStatus = nestedErrorStatus ?? 'ok'
    blocks.push({
      id: directive.id,
      line: directive.line,
      title: directive.title,
      rawDestination: directive.rawDestination,
      targetPath: directive.targetPath,
      fragment: directive.fragment,
      resolvedPath: readRes.canonicalPath,
      status: resolvedStatus,
      expandedMarkdown: finalContent,
      cycleChain: nestedCycleChain,
      sourceLine: extracted.sourceLine
    })
    replacementsByLine.set(directive.line, finalContent)
  }

  const expandedLines = lines.map((line, index) => {
    const rep = replacementsByLine.get(index + 1)
    return rep !== undefined ? rep : line
  })

  return {
    expandedMarkdown: expandedLines.join('\n'),
    blocks,
    terminalErrorStatus: firstErrorStatus,
    terminalCycleChain: firstCycleChain
  }
}

export const expandMarkdownEmbedsPure = async(
  options: ExpandMarkdownEmbedsPureOptions
): Promise<ExpandMarkdownEmbedsPureResult> => {
  const maxDepth = Math.min(
    EMBED_DEFAULT_MAX_DEPTH,
    Math.max(1, options.maxDepth ?? EMBED_DEFAULT_MAX_DEPTH)
  )
  const rootLabel = options.docDisplayLabel ?? getBasenameLabel(options.docPath)
  const result = await expandRecursiveInternal({
    docPath: options.docPath,
    markdown: options.markdown,
    depth: 0,
    maxDepth,
    visitedPaths: [options.docPath],
    visitedLabels: [rootLabel],
    readTarget: options.readTarget
  })
  return {
    expandedMarkdown: result.expandedMarkdown,
    blocks: result.blocks
  }
}

const toPlainOpenTabs = (
  tabs?: readonly EmbedOpenTabInput[]
): EmbedOpenTabInput[] | undefined => {
  if (!Array.isArray(tabs) || tabs.length === 0) return undefined
  return tabs.map((tab) => ({
    id: String(tab.id),
    pathname: String(tab.pathname),
    markdown: String(tab.markdown),
    isSaved: Boolean(tab.isSaved)
  }))
}

export const toPlainEmbedResolveRequest = (
  request: EmbedResolveRequest
): EmbedResolveRequest => ({
  sourcePath: request.sourcePath ? String(request.sourcePath) : null,
  workspaceRoot: request.workspaceRoot ? String(request.workspaceRoot) : null,
  markdown: String(request.markdown ?? ''),
  maxDepth:
    typeof request.maxDepth === 'number'
      ? Math.min(EMBED_DEFAULT_MAX_DEPTH, Math.max(1, request.maxDepth))
      : EMBED_DEFAULT_MAX_DEPTH,
  openTabs: toPlainOpenTabs(request.openTabs)
})
