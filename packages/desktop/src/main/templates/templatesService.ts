import fs from 'node:fs/promises'
import path from 'node:path'
import type { LocalTemplateEntry } from '@shared/types/templates'
import { isPathWithinRealRoot } from '../workspaceRead/workspaceReadService'

export const TEMPLATES_DIR_NAME = 'templates'
export const MAX_TEMPLATE_FILE_BYTES = 256 * 1024
export const MAX_TEMPLATE_COUNT = 64

export const assertSafeTemplateFileName = (fileName: string): string => {
  if (
    !fileName ||
    fileName.includes('/') ||
    fileName.includes('\\') ||
    fileName.includes('..') ||
    fileName.includes('\0')
  ) {
    throw new Error(`Invalid template file name: ${fileName}`)
  }
  const lower = fileName.toLowerCase()
  if (!lower.endsWith('.md') && !lower.endsWith('.markdown')) {
    throw new Error(`Template must be a Markdown file: ${fileName}`)
  }
  return fileName
}

export const isTemplatePathWithinRoot = (
  rootReal: string,
  targetReal: string,
  platform: NodeJS.Platform = process.platform
): boolean => {
  const caseFold = platform === 'win32' || platform === 'darwin'
  const normalizedRoot = caseFold ? path.resolve(rootReal).toLowerCase() : path.resolve(rootReal)
  const normalizedTarget = caseFold ? path.resolve(targetReal).toLowerCase() : path.resolve(targetReal)
  if (normalizedTarget === normalizedRoot) return false
  return isPathWithinRealRoot(normalizedRoot, normalizedTarget)
}

export class TemplatesService {
  private readonly _templatesDir: string

  constructor(userDataPath: string) {
    this._templatesDir = path.join(userDataPath, TEMPLATES_DIR_NAME)
  }

  getTemplatesDir(): string {
    return this._templatesDir
  }

  private async _resolveSafeTarget(fileName: string): Promise<string> {
    const safeName = assertSafeTemplateFileName(fileName)
    const rootReal = await fs.realpath(this._templatesDir)
    const candidate = path.join(rootReal, safeName)
    const targetReal = await fs.realpath(candidate)
    if (!isTemplatePathWithinRoot(rootReal, targetReal)) {
      throw new Error(`Template path escapes templates directory: ${fileName}`)
    }
    return targetReal
  }

  async listTemplates(): Promise<LocalTemplateEntry[]> {
    try {
      await fs.access(this._templatesDir)
    } catch {
      return []
    }

    const rootReal = await fs.realpath(this._templatesDir)
    const entries = await fs.readdir(rootReal, { withFileTypes: true })
    const results: LocalTemplateEntry[] = []

    for (const entry of entries) {
      if (results.length >= MAX_TEMPLATE_COUNT) break
      const lower = entry.name.toLowerCase()
      if (!lower.endsWith('.md') && !lower.endsWith('.markdown')) continue

      try {
        const resolved = await this._resolveSafeTarget(entry.name)
        const stat = await fs.stat(resolved)
        if (!stat.isFile() || stat.size > MAX_TEMPLATE_FILE_BYTES) continue
        const content = await fs.readFile(resolved, 'utf8')
        results.push({
          name: entry.name.replace(/\.(md|markdown)$/i, ''),
          fileName: entry.name,
          content,
          updatedAt: stat.mtimeMs
        })
      } catch {
        // Skip unreadable or symlink-escaping entries
      }
    }

    return results.sort((a, b) => a.fileName.localeCompare(b.fileName))
  }

  async readTemplate(fileName: string): Promise<string> {
    const resolved = await this._resolveSafeTarget(fileName)
    const stat = await fs.stat(resolved)
    if (!stat.isFile() || stat.size > MAX_TEMPLATE_FILE_BYTES) {
      throw new Error(`Template exceeds size limit or is not a file: ${fileName}`)
    }
    return fs.readFile(resolved, 'utf8')
  }
}
