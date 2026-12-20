import { realpath, stat } from 'node:fs/promises'
import path from 'node:path'

const RESTRICTED_DIR_SEGMENTS = new Set(['.git', 'node_modules'])
const MARKDOWN_EXTS = new Set(['.md', '.markdown', '.mdown', '.mkd'])
export const MAX_DOC_BYTES = 10 * 1024 * 1024

export const isMarkdownFile = (filePath: string): boolean =>
  MARKDOWN_EXTS.has(path.extname(filePath).toLowerCase())

export class BridgeScopeError extends Error {
  readonly code = 'PATH_OUT_OF_SCOPE' as const

  constructor(message: string) {
    super(message)
    this.name = 'BridgeScopeError'
  }
}

export interface ResolvedWorkspaceFile {
  readonly workspaceRootReal: string
  readonly fileReal: string
  readonly relativePath: string
}

function isInsideRoot(rootReal: string, candidateReal: string): boolean {
  const rel = path.relative(rootReal, candidateReal)
  return rel === '' || (!rel.startsWith('..') && !path.isAbsolute(rel))
}

async function resolveRealWithMissingLeaf(targetPath: string): Promise<string> {
  try {
    return await realpath(targetPath)
  } catch (err) {
    if ((err as NodeJS.ErrnoException).code !== 'ENOENT') {
      throw err
    }
    const parent = path.dirname(targetPath)
    if (parent === targetPath) return targetPath
    const parentReal = await resolveRealWithMissingLeaf(parent)
    return path.join(parentReal, path.basename(targetPath))
  }
}

export class BridgeWorkspaceScope {
  private readonly _getWorkspaces: () => readonly string[]

  constructor(getWorkspaces: () => readonly string[]) {
    this._getWorkspaces = getWorkspaces
  }

  async resolveInScope(requestedPath: string): Promise<ResolvedWorkspaceFile> {
    if (!requestedPath || typeof requestedPath !== 'string' || requestedPath.includes('\0')) {
      throw new BridgeScopeError('Invalid document path')
    }

    const rawSegments = requestedPath.replace(/\\/g, '/').split('/').filter(Boolean)
    if (rawSegments.some((seg) => RESTRICTED_DIR_SEGMENTS.has(seg))) {
      throw new BridgeScopeError(`Access to restricted directory is forbidden: ${requestedPath}`)
    }

    const workspaces = this._getWorkspaces()
    if (workspaces.length === 0) {
      throw new BridgeScopeError('No active workspace configured')
    }

    const rootsReal: string[] = []
    for (const ws of workspaces) {
      try {
        rootsReal.push(await realpath(ws))
      } catch {
        // Skip nonexistent workspace entry
      }
    }

    if (rootsReal.length === 0) {
      throw new BridgeScopeError('No readable workspace directory configured')
    }

    const candidates = path.isAbsolute(requestedPath)
      ? [path.resolve(requestedPath)]
      : rootsReal.map((root) => path.resolve(root, requestedPath))

    for (const candidate of candidates) {
      // First ensure lexical containment against at least one workspace
      const lexicalRoot = rootsReal.find((root) => isInsideRoot(root, candidate))
      if (!lexicalRoot) continue

      const fileReal = await resolveRealWithMissingLeaf(candidate)
      if (!isInsideRoot(lexicalRoot, fileReal)) {
        throw new BridgeScopeError(`Symlink escapes workspace root: ${requestedPath}`)
      }

      const rel = path.relative(lexicalRoot, fileReal).split(path.sep).join('/')
      if (rel.split('/').some((seg) => RESTRICTED_DIR_SEGMENTS.has(seg))) {
        throw new BridgeScopeError(`Access to restricted directory is forbidden: ${requestedPath}`)
      }

      if (!isMarkdownFile(fileReal)) {
        throw new BridgeScopeError(`Only Markdown files are allowed in bridge scope: ${requestedPath}`)
      }

      try {
        const info = await stat(fileReal)
        if (!info.isFile()) {
          throw new BridgeScopeError(`Target is not a regular file: ${requestedPath}`)
        }
        if (info.size > MAX_DOC_BYTES) {
          throw new BridgeScopeError(`Document exceeds 10 MB limit (${info.size} bytes): ${requestedPath}`)
        }
      } catch (err) {
        if ((err as NodeJS.ErrnoException).code !== 'ENOENT') {
          throw err
        }
      }

      return {
        workspaceRootReal: lexicalRoot,
        fileReal,
        relativePath: path.relative(lexicalRoot, candidate).split(path.sep).join('/')
      }
    }

    throw new BridgeScopeError(`Path is outside allowed workspaces: ${requestedPath}`)
  }
}
