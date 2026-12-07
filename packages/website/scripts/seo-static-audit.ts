import { access, readdir, readFile, stat } from 'node:fs/promises'
import { relative, resolve } from 'node:path'

export interface StaticAuditResult {
  htmlFilesScanned: number
  assetReferencesChecked: number
  sitemapUrlsChecked: number
}

async function isExistingFile(filePath: string): Promise<boolean> {
  try {
    await access(filePath)
    const info = await stat(filePath)
    return info.isFile()
  } catch {
    return false
  }
}

export async function collectHtmlFiles(dir: string): Promise<string[]> {
  const entries = await readdir(dir, { withFileTypes: true })
  const files: string[] = []

  for (const entry of entries) {
    const fullPath = resolve(dir, entry.name)
    if (entry.isDirectory()) {
      files.push(...(await collectHtmlFiles(fullPath)))
    } else if (entry.isFile() && entry.name.endsWith('.html')) {
      files.push(fullPath)
    }
  }

  return files.sort()
}

export function extractRootRelativeRefs(html: string): string[] {
  const stripped = html
    .replace(/(<script\b[^>]*>)[\s\S]*?(<\/script>)/gi, '$1$2')
    .replace(/(<style\b[^>]*>)[\s\S]*?(<\/style>)/gi, '$1$2')

  const refs: string[] = []
  for (const tagMatch of stripped.matchAll(/<[a-z][a-z0-9:-]*(?:\s+[^<>]*)?>/gi)) {
    const tag = tagMatch[0]
    for (const attrMatch of tag.matchAll(/\b(?:href|src)="(\/[^"]*)"/gi)) {
      const value = attrMatch[1].replace(/&amp;/g, '&')
      if (!value.startsWith('//')) {
        refs.push(value)
      }
    }
  }

  return refs
}

export function resolveStaticCandidates(outDir: string, rootRelativePath: string): string[] {
  const withoutHash = rootRelativePath.split('#', 1)[0]
  const withoutQuery = withoutHash.split('?', 1)[0]
  let decoded = withoutQuery
  try {
    decoded = decodeURIComponent(withoutQuery)
  } catch {
    decoded = withoutQuery
  }

  if (decoded === '' || decoded === '/') {
    return [resolve(outDir, 'index.html')]
  }

  const trimmed = decoded.replace(/^\/+/, '')
  if (decoded.endsWith('/')) {
    return [resolve(outDir, trimmed, 'index.html')]
  }

  if (/\.[a-z0-9]+$/i.test(trimmed)) {
    return [resolve(outDir, trimmed)]
  }

  return [
    resolve(outDir, trimmed),
    resolve(outDir, trimmed, 'index.html'),
    resolve(outDir, `${trimmed}.html`)
  ]
}

async function assertTargetExists(
  outDir: string,
  rootRelativePath: string,
  sourceLabel: string
): Promise<void> {
  const normalizedOut = resolve(outDir)
  const candidates = resolveStaticCandidates(normalizedOut, rootRelativePath).filter(
    (candidate) =>
      candidate === normalizedOut || candidate.startsWith(`${normalizedOut}\\`) || candidate.startsWith(`${normalizedOut}/`)
  )

  for (const candidate of candidates) {
    if (await isExistingFile(candidate)) {
      return
    }
  }

  throw new Error(
    `[seo] broken static reference "${rootRelativePath}" found in ${sourceLabel} (checked: ${candidates
      .map((candidate) => relative(normalizedOut, candidate))
      .join(', ')})`
  )
}

export async function verifyStaticHtmlAndSitemapTargets(outDir: string): Promise<StaticAuditResult> {
  const htmlFiles = await collectHtmlFiles(outDir)
  const checkedPaths = new Set<string>()
  let assetReferencesChecked = 0

  for (const htmlFile of htmlFiles) {
    const html = await readFile(htmlFile, 'utf8')
    const relSource = relative(outDir, htmlFile)
    const refs = extractRootRelativeRefs(html)
    for (const ref of refs) {
      assetReferencesChecked += 1
      const dedupeKey = ref.split('#', 1)[0].split('?', 1)[0]
      if (checkedPaths.has(dedupeKey)) continue
      checkedPaths.add(dedupeKey)
      await assertTargetExists(outDir, ref, relSource)
    }
  }

  const sitemapPath = resolve(outDir, 'sitemap.xml')
  const sitemapXml = await readFile(sitemapPath, 'utf8')
  const sitemapUrls = [...sitemapXml.matchAll(/<loc>([^<]+)<\/loc>/g)].map((match) => match[1])
  for (const url of sitemapUrls) {
    const { pathname } = new URL(url)
    await assertTargetExists(outDir, pathname, 'sitemap.xml')
  }

  return {
    htmlFilesScanned: htmlFiles.length,
    assetReferencesChecked,
    sitemapUrlsChecked: sitemapUrls.length
  }
}
