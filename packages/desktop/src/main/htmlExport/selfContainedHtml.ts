import { randomUUID } from 'node:crypto'
import fsPromises from 'node:fs/promises'
import path from 'node:path'
import writeFileAtomic from 'write-file-atomic'
import { ensureDir } from 'fs-extra'
import { isDirectory } from 'common/filesystem'
import {
  fileUrlToLocalPath,
  parseSrcsetCandidates
} from '@shared/pdf/authorImageHtml'
import {
  HTML_EXPORT_SINGLE_IMAGE_WARN_BYTES,
  HTML_EXPORT_TOTAL_OUTPUT_WARN_BYTES,
  type HtmlExportAssetAnomaly,
  type HtmlExportInspectRequest,
  type HtmlExportInspectResult
} from '@shared/types/htmlExport'

// Multiple of 3 (16,384 * 3 bytes) so intermediate base64 chunks never emit `=` padding.
const BASE64_STREAM_CHUNK_BYTES = 48 * 1024

const MIME_BY_EXT: Record<string, string> = {
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.gif': 'image/gif',
  '.webp': 'image/webp',
  '.svg': 'image/svg+xml',
  '.bmp': 'image/bmp',
  '.avif': 'image/avif',
  '.ico': 'image/x-icon'
}

const DIAGRAM_CLASS_RE = /\b(?:mermaid|vega-lite|plantuml|flowchart|sequence)\b/i
const TOKEN_RE = /(?:<\/?div|<img|<source)\b(?:"[^"]*"|'[^']*'|[^>"'])*>/gi

const escapeHtmlAttrOrText = (raw: string): string =>
  raw
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;')

const stripQueryAndHash = (value: string): string => {
  const withoutHash = value.split('#')[0] ?? value
  const qIndex = withoutHash.indexOf('?')
  return qIndex === -1 ? withoutHash : withoutHash.slice(0, qIndex)
}

export const getImageMimeType = (filePath: string): string | null => {
  const direct = MIME_BY_EXT[path.extname(filePath).toLowerCase()]
  if (direct) return direct
  return MIME_BY_EXT[path.extname(stripQueryAndHash(filePath)).toLowerCase()] ?? null
}

const isRemoteHttpUrl = (src: string): boolean => /^https?:\/\//i.test(src.trim())

const isInlineDataUri = (src: string): boolean => /^data:/i.test(src.trim())

const resolveCandidateLocalPath = (
  rawSrc: string,
  baseDir?: string | null
): string | null => {
  const trimmed = rawSrc.trim()
  if (!trimmed || isRemoteHttpUrl(trimmed) || isInlineDataUri(trimmed)) {
    return null
  }
  if (trimmed.toLowerCase().startsWith('file://')) {
    return fileUrlToLocalPath(trimmed)
  }
  const clean = stripQueryAndHash(trimmed)
  if (!clean) return null
  let decoded: string
  try {
    decoded = decodeURIComponent(clean)
  } catch {
    decoded = clean
  }
  if (decoded.includes('\u0000')) return null
  if (path.isAbsolute(decoded) || /^[a-zA-Z]:[\\/]/.test(decoded) || decoded.startsWith('\\\\')) {
    return path.resolve(decoded)
  }
  if (baseDir) {
    const resolvedBase = path.resolve(baseDir)
    const resolved = path.resolve(resolvedBase, decoded)
    const rel = path.relative(resolvedBase, resolved)
    if (rel === '' || rel === '..' || rel.startsWith(`..${path.sep}`) || path.isAbsolute(rel)) {
      return null
    }
    return resolved
  }
  return null
}

const formatDisplayPath = (rawSrc: string, baseDir?: string | null): string => {
  const localPath = resolveCandidateLocalPath(rawSrc, baseDir)
  if (localPath && baseDir) {
    const rel = path.relative(baseDir, localPath).replace(/\\/g, '/')
    if (rel && !rel.startsWith('..') && !path.isAbsolute(rel)) {
      return rel.startsWith('.') ? rel : `./${rel}`
    }
  }
  return localPath ?? rawSrc
}

interface ResolvedLocalImageInfo {
  status: 'local' | 'missing'
  localPath: string | null
  mimeType: string | null
  bytes: number
}

const inspectLocalImageFile = async(
  rawSrc: string,
  baseDir?: string | null
): Promise<ResolvedLocalImageInfo> => {
  const localPath = resolveCandidateLocalPath(rawSrc, baseDir)
  if (!localPath) {
    return { status: 'missing', localPath: null, mimeType: null, bytes: 0 }
  }
  try {
    let targetPath = localPath
    if (baseDir) {
      const realBase = await fsPromises.realpath(path.resolve(baseDir))
      const realTarget = await fsPromises.realpath(localPath)
      const rel = path.relative(realBase, realTarget)
      if (rel === '' || rel === '..' || rel.startsWith(`..${path.sep}`) || path.isAbsolute(rel)) {
        return { status: 'missing', localPath, mimeType: null, bytes: 0 }
      }
      targetPath = realTarget
    }
    const stat = await fsPromises.stat(targetPath)
    if (!stat.isFile()) {
      return { status: 'missing', localPath: targetPath, mimeType: null, bytes: 0 }
    }
    const mimeType = getImageMimeType(targetPath)
    if (!mimeType) {
      return { status: 'missing', localPath: targetPath, mimeType: null, bytes: 0 }
    }
    return { status: 'local', localPath: targetPath, mimeType, bytes: stat.size }
  } catch {
    return { status: 'missing', localPath, mimeType: null, bytes: 0 }
  }
}

const base64ByteLength = (rawBytes: number): number =>
  rawBytes <= 0 ? 0 : Math.ceil(rawBytes / 3) * 4

export const inspectHtmlExportAssets = async(
  request: HtmlExportInspectRequest
): Promise<HtmlExportInspectResult> => {
  const baseDir = request.baseDir ?? null
  const seenSources = new Set<string>()
  const seenLocalPaths = new Set<string>()
  const anomalies: HtmlExportAssetAnomaly[] = []

  let localImageCount = 0
  let maxSingleImageBytes = 0
  let maxSingleImageName: string | null = null
  let totalEmbeddedImageBytes = 0
  let totalBase64Bytes = 0

  for (const rawSrc of request.imageSources) {
    const trimmed = rawSrc.trim()
    if (!trimmed || seenSources.has(trimmed)) continue
    seenSources.add(trimmed)

    if (isInlineDataUri(trimmed)) {
      continue
    }

    if (isRemoteHttpUrl(trimmed)) {
      anomalies.push({
        kind: 'remote',
        rawSrc: trimmed,
        displayPath: trimmed,
        reason: 'remote-image'
      })
      continue
    }

    const info = await inspectLocalImageFile(trimmed, baseDir)
    if (info.status === 'missing' || !info.localPath || !info.mimeType) {
      anomalies.push({
        kind: 'missing',
        rawSrc: trimmed,
        displayPath: formatDisplayPath(trimmed, baseDir),
        reason: 'missing-local'
      })
      continue
    }

    localImageCount += 1
    if (info.bytes > maxSingleImageBytes) {
      maxSingleImageBytes = info.bytes
      maxSingleImageName = path.basename(info.localPath)
    }
    if (!seenLocalPaths.has(info.localPath)) {
      seenLocalPaths.add(info.localPath)
    }
    totalEmbeddedImageBytes += info.bytes
    totalBase64Bytes += base64ByteLength(info.bytes) + `data:${info.mimeType};base64,`.length
  }

  for (let i = 0; i < request.plantumlCount; i += 1) {
    anomalies.push({
      kind: 'plantuml',
      rawSrc: `plantuml://${i + 1}`,
      displayPath: `PlantUML #${i + 1}`,
      reason: 'plantuml-remote'
    })
  }

  const estimatedTotalBytes = Math.max(0, request.baseHtmlBytes) + totalBase64Bytes
  return {
    localImageCount,
    mermaidCount: request.mermaidCount,
    plantumlCount: request.plantumlCount,
    hasMath: request.hasMath,
    estimatedTotalBytes,
    maxSingleImageBytes,
    maxSingleImageName,
    totalEmbeddedImageBytes,
    singleImageOver10Mb: maxSingleImageBytes > HTML_EXPORT_SINGLE_IMAGE_WARN_BYTES,
    totalOver25Mb: estimatedTotalBytes > HTML_EXPORT_TOTAL_OUTPUT_WARN_BYTES,
    anomalies
  }
}

const extractAttrValue = (tag: string, attrName: string): {
  fullMatchStart: number
  fullMatchEnd: number
  prefix: string
  quote: string
  value: string
} | null => {
  const re = new RegExp(`(\\s${attrName}\\s*=\\s*)(?:"([^"]*)"|'([^']*)')`, 'i')
  const match = re.exec(tag)
  if (!match) return null
  const quote = match[2] !== undefined ? '"' : '\''
  const value = match[2] ?? match[3] ?? ''
  return {
    fullMatchStart: match.index,
    fullMatchEnd: match.index + match[0].length,
    prefix: match[1],
    quote,
    value
  }
}

const buildMissingImagePlaceholder = (rawSrc: string, alt: string, baseDir?: string | null): string => {
  const label = alt.trim() || formatDisplayPath(rawSrc, baseDir)
  const escapedLabel = escapeHtmlAttrOrText(label)
  const escapedSrc = escapeHtmlAttrOrText(formatDisplayPath(rawSrc, baseDir))
  return (
    `<span class="inkiva-missing-image" role="img" aria-label="Missing image: ${escapedLabel}" ` +
    `data-missing-src="${escapedSrc}" ` +
    'style="display:inline-flex;align-items:center;gap:6px;padding:6px 10px;' +
    'border:1px dashed #d1242f;border-radius:6px;background-color:#fff1f2;color:#b42318;' +
    'font-size:12px;line-height:1.4;">' +
    `&#9888; Missing image: ${escapedLabel}</span>`
  )
}

const buildBlockedRemoteImagePlaceholder = (rawSrc: string, alt: string): string => {
  let host = rawSrc
  try {
    host = new URL(rawSrc).hostname || rawSrc
  } catch {
    // Keep rawSrc fallback if URL parsing fails
  }
  const cleanAlt = alt.trim()
  const label = cleanAlt ? `${cleanAlt} (${host})` : host
  const escapedLabel = escapeHtmlAttrOrText(label)
  const escapedSrc = escapeHtmlAttrOrText(rawSrc)
  return (
    `<span class="inkiva-blocked-remote-image" role="img" aria-label="Remote image blocked: ${escapedLabel}" ` +
    `data-blocked-remote-src="${escapedSrc}" title="${escapedSrc}" ` +
    'style="display:inline-flex;align-items:center;gap:6px;padding:6px 10px;' +
    'border:1px dashed #9aa4b2;border-radius:6px;background-color:#f6f8fa;color:#57606a;' +
    'font-size:12px;line-height:1.4;">' +
    `Remote image blocked: ${escapedLabel}</span>`
  )
}

export const streamFileAsBase64 = async(
  filePath: string,
  writeAscii: (chunk: string) => Promise<void>
): Promise<void> => {
  const handle = await fsPromises.open(filePath, 'r')
  // Keep 0-2 remainder bytes between reads so short reads never emit mid-stream `=` padding.
  const buffer = Buffer.allocUnsafe(BASE64_STREAM_CHUNK_BYTES + 2)
  let carryBytes = 0
  try {
    while (true) {
      const { bytesRead } = await handle.read(buffer, carryBytes, BASE64_STREAM_CHUNK_BYTES, null)
      if (bytesRead <= 0) break

      const totalBytes = carryBytes + bytesRead
      const remainder = totalBytes % 3
      const flushableBytes = totalBytes - remainder
      if (flushableBytes > 0) {
        await writeAscii(buffer.subarray(0, flushableBytes).toString('base64'))
      }
      if (remainder > 0) {
        buffer.copy(buffer, 0, flushableBytes, totalBytes)
      }
      carryBytes = remainder
    }
    if (carryBytes > 0) {
      await writeAscii(buffer.subarray(0, carryBytes).toString('base64'))
    }
  } finally {
    await handle.close()
  }
}

type HtmlSegment =
  | { kind: 'text'; value: string }
  | { kind: 'local-file-base64'; filePath: string; mimeType: string }

export interface WriteSelfContainedHtmlOptions {
  filePath: string
  html: string
  selfContained: boolean
  baseDir?: string | null
  blockRemoteImages?: boolean
}

export interface WriteSelfContainedHtmlResult {
  filePath: string
  embeddedLocalCount: number
  missingCount: number
  anomalies: HtmlExportAssetAnomaly[]
}

const writeSegmentsAtomically = async(
  targetPath: string,
  segments: HtmlSegment[]
): Promise<void> => {
  const dir = path.dirname(targetPath)
  if (!isDirectory(dir)) {
    await ensureDir(dir)
  }

  const tmpPath = path.join(
    dir,
    `.${path.basename(targetPath)}.inkiva-${process.pid}-${randomUUID()}.tmp`
  )
  const outHandle = await fsPromises.open(tmpPath, 'w', 0o666)
  try {
    const writeUtf8 = async(chunk: string): Promise<void> => {
      if (!chunk) return
      await outHandle.write(chunk, null, 'utf8')
    }
    for (const seg of segments) {
      if (seg.kind === 'text') {
        await writeUtf8(seg.value)
      } else {
        await writeUtf8(`data:${seg.mimeType};base64,`)
        await streamFileAsBase64(seg.filePath, writeUtf8)
      }
    }
    await outHandle.sync()
    await outHandle.close()
    await fsPromises.rename(tmpPath, targetPath)
  } catch (error) {
    await outHandle.close().catch(() => {})
    await fsPromises.rm(tmpPath, { force: true }).catch(() => {})
    throw error
  }
}

export const writeSelfContainedHtmlFile = async(
  options: WriteSelfContainedHtmlOptions
): Promise<WriteSelfContainedHtmlResult> => {
  const { filePath, html, selfContained, baseDir = null, blockRemoteImages = false } = options
  if (!selfContained) {
    const dir = path.dirname(filePath)
    if (!isDirectory(dir)) {
      await ensureDir(dir)
    }
    await writeFileAtomic(filePath, html, { encoding: 'utf8' })
    return {
      filePath,
      embeddedLocalCount: 0,
      missingCount: 0,
      anomalies: []
    }
  }

  const segments: HtmlSegment[] = []
  const anomalies: HtmlExportAssetAnomaly[] = []
  const seenAnomalyKeys = new Set<string>()
  let embeddedLocalCount = 0
  let missingCount = 0
  let plantumlIndex = 0
  let diagramDepth = 0
  let cursor = 0

  const recordAnomaly = (anomaly: HtmlExportAssetAnomaly): void => {
    const key = `${anomaly.kind}:${anomaly.rawSrc}`
    if (seenAnomalyKeys.has(key)) return
    seenAnomalyKeys.add(key)
    anomalies.push(anomaly)
  }

  const appendSrcsetAttributeSegments = async(
    token: string,
    tokenStart: number,
    srcsetAttr: NonNullable<ReturnType<typeof extractAttrValue>>
  ): Promise<boolean> => {
    const candidates = parseSrcsetCandidates(srcsetAttr.value)
    const candidateParts: Array<{ segments: HtmlSegment[]; descriptor: string }> = []
    let modified = false

    for (const candidate of candidates) {
      if (isRemoteHttpUrl(candidate.url)) {
        recordAnomaly({
          kind: 'remote',
          rawSrc: candidate.url,
          displayPath: candidate.url,
          reason: 'remote-image'
        })
        if (blockRemoteImages) {
          modified = true
        } else {
          candidateParts.push({
            segments: [{ kind: 'text', value: candidate.url }],
            descriptor: candidate.descriptor
          })
        }
        continue
      }
      if (isInlineDataUri(candidate.url)) {
        candidateParts.push({
          segments: [{ kind: 'text', value: candidate.url }],
          descriptor: candidate.descriptor
        })
        continue
      }

      const info = await inspectLocalImageFile(candidate.url, baseDir)
      if (info.status === 'local' && info.localPath && info.mimeType) {
        modified = true
        embeddedLocalCount += 1
        candidateParts.push({
          segments: [{ kind: 'local-file-base64', filePath: info.localPath, mimeType: info.mimeType }],
          descriptor: candidate.descriptor
        })
      } else {
        missingCount += 1
        recordAnomaly({
          kind: 'missing',
          rawSrc: candidate.url,
          displayPath: formatDisplayPath(candidate.url, baseDir),
          reason: 'missing-local'
        })
        candidateParts.push({
          segments: [{ kind: 'text', value: candidate.url }],
          descriptor: candidate.descriptor
        })
      }
    }

    if (!modified) return false

    segments.push({ kind: 'text', value: html.slice(cursor, tokenStart) })
    segments.push({
      kind: 'text',
      value: token.slice(0, srcsetAttr.fullMatchStart) + srcsetAttr.prefix + srcsetAttr.quote
    })
    candidateParts.forEach((part, index) => {
      if (index > 0) segments.push({ kind: 'text', value: ', ' })
      segments.push(...part.segments)
      if (part.descriptor) segments.push({ kind: 'text', value: ` ${part.descriptor}` })
    })
    segments.push({
      kind: 'text',
      value: srcsetAttr.quote + token.slice(srcsetAttr.fullMatchEnd)
    })
    cursor = TOKEN_RE.lastIndex
    return true
  }

  TOKEN_RE.lastIndex = 0
  let match: RegExpExecArray | null
  while ((match = TOKEN_RE.exec(html)) !== null) {
    const token = match[0]
    const lower = token.toLowerCase()

    if (lower.startsWith('</div')) {
      if (diagramDepth > 0) {
        diagramDepth -= 1
      }
      continue
    }

    if (lower.startsWith('<div')) {
      if (diagramDepth > 0) {
        diagramDepth += 1
      } else {
        const classAttr = extractAttrValue(token, 'class')
        const classes = classAttr?.value ?? ''
        if (DIAGRAM_CLASS_RE.test(classes)) {
          diagramDepth = 1
          if (/\bplantuml\b/i.test(classes)) {
            plantumlIndex += 1
            recordAnomaly({
              kind: 'plantuml',
              rawSrc: `plantuml://${plantumlIndex}`,
              displayPath: `PlantUML #${plantumlIndex}`,
              reason: 'plantuml-remote'
            })
          }
        }
      }
      continue
    }

    if (diagramDepth > 0) {
      continue
    }

    if (lower.startsWith('<img')) {
      const srcAttr = extractAttrValue(token, 'src')
      const srcsetAttr = extractAttrValue(token, 'srcset')
      if (!srcAttr && !srcsetAttr) continue

      const rawSrc = srcAttr?.value.trim() ?? ''
      if (rawSrc && isRemoteHttpUrl(rawSrc)) {
        recordAnomaly({
          kind: 'remote',
          rawSrc,
          displayPath: rawSrc,
          reason: 'remote-image'
        })
        if (blockRemoteImages) {
          const altAttr = extractAttrValue(token, 'alt')
          segments.push({ kind: 'text', value: html.slice(cursor, match.index) })
          segments.push({
            kind: 'text',
            value: buildBlockedRemoteImagePlaceholder(rawSrc, altAttr?.value ?? '')
          })
          cursor = TOKEN_RE.lastIndex
          continue
        }
      }

      if (srcAttr && rawSrc && !isRemoteHttpUrl(rawSrc) && !isInlineDataUri(rawSrc)) {
        const info = await inspectLocalImageFile(rawSrc, baseDir)
        if (info.status === 'missing' || !info.localPath || !info.mimeType) {
          missingCount += 1
          recordAnomaly({
            kind: 'missing',
            rawSrc,
            displayPath: formatDisplayPath(rawSrc, baseDir),
            reason: 'missing-local'
          })
          const altAttr = extractAttrValue(token, 'alt')
          segments.push({ kind: 'text', value: html.slice(cursor, match.index) })
          segments.push({
            kind: 'text',
            value: buildMissingImagePlaceholder(rawSrc, altAttr?.value ?? '', baseDir)
          })
          cursor = TOKEN_RE.lastIndex
          continue
        }

        embeddedLocalCount += 1
        segments.push({ kind: 'text', value: html.slice(cursor, match.index) })
        const beforeSrcValue = token.slice(0, srcAttr.fullMatchStart) + srcAttr.prefix + srcAttr.quote
        const afterSrcValue = srcAttr.quote + token.slice(srcAttr.fullMatchEnd)
        segments.push({ kind: 'text', value: beforeSrcValue })
        segments.push({
          kind: 'local-file-base64',
          filePath: info.localPath,
          mimeType: info.mimeType
        })
        segments.push({ kind: 'text', value: afterSrcValue })
        cursor = TOKEN_RE.lastIndex
        continue
      }

      if (srcsetAttr) {
        await appendSrcsetAttributeSegments(token, match.index, srcsetAttr)
      }
      continue
    }

    if (lower.startsWith('<source')) {
      const srcsetAttr = extractAttrValue(token, 'srcset')
      if (srcsetAttr) {
        await appendSrcsetAttributeSegments(token, match.index, srcsetAttr)
      }
    }
  }

  segments.push({ kind: 'text', value: html.slice(cursor) })
  await writeSegmentsAtomically(filePath, segments)

  return {
    filePath,
    embeddedLocalCount,
    missingCount,
    anomalies
  }
}
