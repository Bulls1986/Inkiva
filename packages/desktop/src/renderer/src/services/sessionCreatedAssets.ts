export interface RegisteredCreatedAsset {
  readonly filePath: string
  readonly allowedRootDir: string
  readonly tabId: string
  readonly markdownSrc: string
  readonly createdAt: number
}

export type SafeDeleteCheckResult =
  | { allowed: true }
  | { allowed: false; reason: 'not-created-by-session' | 'still-referenced' }

const normalizePosix = (raw: string): string => {
  const normalized = (raw || '').replace(/\\/g, '/')
  const isAbs = normalized.startsWith('/')
  const parts = normalized.split('/')
  const stack: string[] = []
  for (const part of parts) {
    if (!part || part === '.') continue
    if (part === '..') {
      if (stack.length > 0 && stack[stack.length - 1] !== '..') {
        stack.pop()
      } else if (!isAbs) {
        stack.push('..')
      }
    } else {
      stack.push(part)
    }
  }
  return `${isAbs ? '/' : ''}${stack.join('/')}`
}

const dirnamePosix = (filePath: string): string => {
  const norm = normalizePosix(filePath)
  const idx = norm.lastIndexOf('/')
  if (idx < 0) return ''
  if (idx === 0) return '/'
  return norm.slice(0, idx)
}

const resolveRelativePosix = (baseDir: string, target: string): string => {
  const normTarget = target.replace(/\\/g, '/')
  if (normTarget.startsWith('/') || /^[a-zA-Z]:\//.test(normTarget)) {
    return normalizePosix(normTarget)
  }
  return normalizePosix(`${baseDir}/${normTarget}`)
}

const IMAGE_REF_RE =
  /!\[[^\]]*\]\(\s*(?:<([^>]+)>|([^\s)]+))(?:\s+(?:"[^"]*"|'[^']*'))?\s*\)|<img\b[^>]*?\bsrc\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s"'=<>`]+))/gi

const extractAllImageSrcs = (markdown: string): string[] => {
  const results: string[] = []
  if (!markdown) return results
  IMAGE_REF_RE.lastIndex = 0
  let match: RegExpExecArray | null
  while ((match = IMAGE_REF_RE.exec(markdown)) !== null) {
    const src = (match[1] ?? match[2] ?? match[3] ?? match[4] ?? match[5] ?? '').trim()
    if (src) results.push(src)
  }
  return results
}

const stripQueryHash = (src: string): string => {
  const hashIdx = src.indexOf('#')
  const withoutHash = hashIdx === -1 ? src : src.slice(0, hashIdx)
  const qIdx = withoutHash.indexOf('?')
  return qIdx === -1 ? withoutHash : withoutHash.slice(0, qIdx)
}

export const countAssetReferencesInMarkdown = (
  markdown: string,
  markdownSrc: string,
  filePath: string,
  documentPath: string | null
): number => {
  const targetNormPath = normalizePosix(filePath)
  const targetNormMdSrc = normalizePosix(stripQueryHash(markdownSrc))
  const docDir = documentPath ? dirnamePosix(documentPath) : ''
  let count = 0

  for (const raw of extractAllImageSrcs(markdown)) {
    const cleaned = stripQueryHash(raw)
    if (!cleaned || /^(?:https?:|data:|blob:)/i.test(cleaned)) continue
    let decoded = cleaned
    try {
      decoded = decodeURIComponent(cleaned)
    } catch {
      // Keep original string if not percent-encoded
    }
    const candidateNorm = normalizePosix(decoded)
    if (candidateNorm === targetNormMdSrc || candidateNorm === targetNormPath) {
      count += 1
      continue
    }
    if (docDir) {
      const resolved = resolveRelativePosix(docDir, decoded)
      if (resolved === targetNormPath) {
        count += 1
      }
    }
  }

  return count
}

/**
 * Tracks ONLY image files newly created by Inkiva in the current session.
 * Files from "keep original location" or "overwrite existing file" MUST NEVER
 * be registered here so undo can never delete a user's pre-existing image.
 */
export class SessionCreatedAssetRegistry {
  private readonly entries = new Map<string, RegisteredCreatedAsset>()

  registerCreatedAsset(input: {
    filePath: string
    allowedRootDir: string
    tabId: string
    markdownSrc: string
  }): void {
    const key = normalizePosix(input.filePath)
    if (!key || !input.allowedRootDir) return
    this.entries.set(key, {
      filePath: input.filePath,
      allowedRootDir: input.allowedRootDir,
      tabId: input.tabId,
      markdownSrc: input.markdownSrc,
      createdAt: Date.now()
    })
  }

  getRegistered(filePath: string): RegisteredCreatedAsset | null {
    return this.entries.get(normalizePosix(filePath)) ?? null
  }

  has(filePath: string): boolean {
    return this.entries.has(normalizePosix(filePath))
  }

  unregister(filePath: string): boolean {
    return this.entries.delete(normalizePosix(filePath))
  }

  clearTab(tabId: string): void {
    for (const [key, entry] of this.entries.entries()) {
      if (entry.tabId === tabId) {
        this.entries.delete(key)
      }
    }
  }

  clearAll(): void {
    this.entries.clear()
  }

  canSafelyDelete(
    filePath: string,
    currentMarkdown: string,
    documentPath: string | null,
    otherDocs: Array<{ markdown: string; documentPath: string | null }> = []
  ): SafeDeleteCheckResult {
    const entry = this.getRegistered(filePath)
    if (!entry) {
      return { allowed: false, reason: 'not-created-by-session' }
    }
    const refsInCurrent = countAssetReferencesInMarkdown(
      currentMarkdown,
      entry.markdownSrc,
      entry.filePath,
      documentPath
    )
    if (refsInCurrent > 0) {
      return { allowed: false, reason: 'still-referenced' }
    }
    for (const other of otherDocs) {
      const refsInOther = countAssetReferencesInMarkdown(
        other.markdown,
        entry.markdownSrc,
        entry.filePath,
        other.documentPath
      )
      if (refsInOther > 0) {
        return { allowed: false, reason: 'still-referenced' }
      }
    }
    return { allowed: true }
  }
}

export const sessionCreatedAssets = new SessionCreatedAssetRegistry()
