import fs from 'node:fs/promises'
import path from 'node:path'
import {
  EMBED_DEFAULT_MAX_DEPTH,
  expandMarkdownEmbedsPure,
  hasEmbedDirectiveSyntax,
  MARKDOWN_EMBED_EXTENSIONS,
  type EmbedReadTargetOutcome
} from '@shared/embed/markdownEmbedEngine'
import type {
  EmbedOpenTabInput,
  EmbedResolveRequest,
  EmbedResolveResult
} from '@shared/types/embed'
import { isEncryptedDocumentContent } from '@shared/encryption/documentEncryptionFormat'
import { documentEncryptionSessions } from '../encryption/encryptionSessionStore'
import { isPathWithinRealRoot } from '../workspaceRead/workspaceReadService'

export const EMBED_MAX_FILE_BYTES = 2 * 1024 * 1024

const normalizeComparePath = (candidate: string): string =>
  process.platform === 'win32' ? candidate.toLowerCase() : candidate

const resolveCanonicalWithExistingAncestor = async(candidatePath: string): Promise<string> => {
  const resolved = path.resolve(candidatePath)
  const trailing: string[] = []
  let current = resolved
  while (true) {
    try {
      const real = await fs.realpath(current)
      return trailing.length === 0 ? real : path.join(real, ...trailing.reverse())
    } catch {
      const parent = path.dirname(current)
      if (parent === current) return resolved
      trailing.push(path.basename(current))
      current = parent
    }
  }
}

const isSameOrWithinRealRoot = (realRoot: string, realTarget: string): boolean => {
  const normRoot = normalizeComparePath(path.resolve(realRoot))
  const normTarget = normalizeComparePath(path.resolve(realTarget))
  if (normRoot === normTarget) return true
  return isPathWithinRealRoot(realRoot, realTarget)
}

const resolveAllowedRealRoot = async(
  sourceRealPath: string | null,
  workspaceRoot: string | null
): Promise<string | null> => {
  const docDir = sourceRealPath ? path.dirname(sourceRealPath) : null
  if (workspaceRoot && typeof workspaceRoot === 'string' && !workspaceRoot.includes('\0')) {
    try {
      const realRoot = await fs.realpath(path.resolve(workspaceRoot))
      const stat = await fs.stat(realRoot)
      if (stat.isDirectory()) {
        if (!docDir || isSameOrWithinRealRoot(realRoot, docDir)) {
          return realRoot
        }
      }
    } catch {
      // Fall back to parent directory of the document.
    }
  }
  return docDir
}

const buildOpenTabMap = async(
  openTabs: readonly EmbedOpenTabInput[] | undefined
): Promise<Map<string, EmbedOpenTabInput>> => {
  const map = new Map<string, EmbedOpenTabInput>()
  if (!Array.isArray(openTabs)) return map
  for (const tab of openTabs) {
    if (!tab?.pathname || typeof tab.markdown !== 'string') continue
    try {
      const real = await fs.realpath(path.resolve(tab.pathname))
      map.set(normalizeComparePath(real), tab)
    } catch {
      // Unsaved or missing path skipped safely.
    }
  }
  return map
}

export class EmbedService {
  async resolve(request: EmbedResolveRequest): Promise<EmbedResolveResult> {
    const markdown = String(request?.markdown ?? '')
    const maxDepth = Math.min(
      EMBED_DEFAULT_MAX_DEPTH,
      Math.max(1, request?.maxDepth ?? EMBED_DEFAULT_MAX_DEPTH)
    )
    const sourcePathRaw = request?.sourcePath

    if (!sourcePathRaw || typeof sourcePathRaw !== 'string' || sourcePathRaw.includes('\0')) {
      return {
        sourcePath: null,
        blocks: [],
        maxDepth
      }
    }

    if (!hasEmbedDirectiveSyntax(markdown)) {
      return {
        sourcePath: sourcePathRaw,
        blocks: [],
        maxDepth
      }
    }

    const sourceRealPath = await resolveCanonicalWithExistingAncestor(sourcePathRaw)

    const allowedRoot = await resolveAllowedRealRoot(sourceRealPath, request.workspaceRoot)
    if (!allowedRoot) {
      return {
        sourcePath: sourceRealPath,
        blocks: [],
        maxDepth
      }
    }

    const openTabMap = await buildOpenTabMap(request.openTabs)
    const readTarget = this.createTargetReader(allowedRoot, openTabMap)

    const result = await expandMarkdownEmbedsPure({
      docPath: sourceRealPath,
      markdown,
      maxDepth,
      docDisplayLabel: path.basename(sourceRealPath),
      readTarget
    })

    return {
      sourcePath: sourceRealPath,
      blocks: result.blocks,
      maxDepth
    }
  }

  async expandDocumentForExport(input: {
    docPath: string
    allowedRoot: string
    markdown: string
    maxDepth?: number
  }): Promise<string> {
    const realDocPath = await fs.realpath(path.resolve(input.docPath)).catch(() => path.resolve(input.docPath))
    if (
      documentEncryptionSessions.isEncryptedPath(realDocPath) ||
      isEncryptedDocumentContent(input.markdown)
    ) {
      return input.markdown
    }
    if (!hasEmbedDirectiveSyntax(input.markdown)) {
      return input.markdown
    }
    const realRoot = await fs.realpath(path.resolve(input.allowedRoot)).catch(() => path.resolve(input.allowedRoot))
    const readTarget = this.createTargetReader(realRoot, new Map())
    const expanded = await expandMarkdownEmbedsPure({
      docPath: realDocPath,
      markdown: input.markdown,
      maxDepth: input.maxDepth ?? EMBED_DEFAULT_MAX_DEPTH,
      docDisplayLabel: path.basename(realDocPath),
      readTarget
    })
    return expanded.expandedMarkdown
  }

  private createTargetReader(
    allowedRoot: string,
    openTabMap: ReadonlyMap<string, EmbedOpenTabInput>
  ) {
    return async(fromDocPath: string, rawTargetPath: string): Promise<EmbedReadTargetOutcome> => {
      if (!rawTargetPath || rawTargetPath.includes('\0')) {
        return { status: 'missing' }
      }
      const normalizedRel = rawTargetPath.replaceAll('\\', '/')
      const candidatePath = path.resolve(path.dirname(fromDocPath), normalizedRel)

      // Check lexical containment before disk stat/realpath
      if (!isSameOrWithinRealRoot(allowedRoot, candidatePath)) {
        return { status: 'outside-workspace' }
      }

      let realTarget: string
      try {
        realTarget = await fs.realpath(candidatePath)
      } catch (err) {
        const code = (err as NodeJS.ErrnoException).code
        if (code === 'ENOENT' || code === 'ENOTDIR') {
          return { status: 'missing' }
        }
        return { status: 'outside-workspace' }
      }

      // Enforce symlink containment using resolved realpath
      if (!isSameOrWithinRealRoot(allowedRoot, realTarget)) {
        return { status: 'outside-workspace' }
      }

      if (documentEncryptionSessions.isEncryptedPath(realTarget)) {
        return { status: 'encrypted-blocked', displayLabel: path.basename(realTarget) }
      }

      let stat
      try {
        stat = await fs.stat(realTarget)
      } catch {
        return { status: 'missing' }
      }
      if (!stat.isFile()) {
        return { status: 'missing' }
      }
      if (stat.size > EMBED_MAX_FILE_BYTES) {
        return { status: 'too-large' }
      }

      const openTab = openTabMap.get(normalizeComparePath(realTarget))
      let content: string
      if (openTab && !openTab.isSaved) {
        content = openTab.markdown
      } else {
        try {
          content = await fs.readFile(realTarget, 'utf8')
        } catch {
          return { status: 'missing' }
        }
      }

      const ext = path.extname(realTarget).toLowerCase()
      if (isEncryptedDocumentContent(content)) {
        return { status: 'encrypted-blocked', displayLabel: path.basename(realTarget) }
      }
      return {
        status: 'ok',
        canonicalPath: realTarget,
        displayLabel: path.basename(realTarget),
        content,
        isCodeFile: !MARKDOWN_EMBED_EXTENSIONS.has(ext),
        ext
      }
    }
  }
}

export const sharedEmbedService = new EmbedService()
