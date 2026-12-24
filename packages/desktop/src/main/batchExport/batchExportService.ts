import fs from 'node:fs/promises'
import path from 'node:path'
import { randomUUID } from 'node:crypto'
import writeFileAtomic from 'write-file-atomic'
import type {
  BatchExportFileEntry,
  BatchExportFormat,
  BatchExportItemResult,
  BatchExportProgress,
  BatchExportResult,
  BatchExportScanResult,
  BatchExportStartRequest,
  IBatchExportOrchestrator
} from '@shared/types/batchExport'
import { isEncryptedDocumentContent } from '@shared/encryption/documentEncryptionFormat'
import { writeSelfContainedHtmlFile } from '../htmlExport/selfContainedHtml'
import { getPdfPageOptions } from '../pdfPreview/pageOptions'
import type { PdfPrintPage } from '../pdfPreview/pdfPreviewService'

const BATCH_MARKDOWN_EXTENSIONS = new Set(['.md', '.markdown'])

export interface BatchExportRenderInput {
  sourcePath: string
  markdown: string
  dirPath: string
  format: BatchExportFormat
}

export interface BatchExportServiceDeps {
  renderMarkdownToHtml: (input: BatchExportRenderInput) => Promise<string>
  createPrintPage?: () => PdfPrintPage
  writePdfFile?: (filePath: string, data: Uint8Array) => Promise<void>
  writeSelfContainedHtml?: typeof writeSelfContainedHtmlFile
}

const CASE_INSENSITIVE_FS = process.platform === 'win32' || process.platform === 'darwin'
const WINDOWS_RESERVED_NAME_RE = /^(?:CON|PRN|AUX|NUL|COM[1-9]|LPT[1-9])(?:\..*)?$/i

const fsPathKey = (targetPath: string): string => {
  const resolved = path.resolve(targetPath)
  return CASE_INSENSITIVE_FS ? resolved.toLowerCase() : resolved
}

const sanitizeOutputStem = (sourcePath: string): string => {
  const ext = path.extname(sourcePath)
  const rawStem = path.basename(sourcePath, ext)
  const withoutControl = Array.from(rawStem, (ch) => (ch.charCodeAt(0) < 0x20 ? '-' : ch)).join('')
  const cleaned = withoutControl
    .replace(/[/\\:*?"<>|]/g, '-')
    .replace(/\.\.+/g, '.')
    .replace(/[ .]+$/g, '')
    .trim()
  if (!cleaned) return 'untitled'
  if (WINDOWS_RESERVED_NAME_RE.test(cleaned)) {
    return `_${cleaned}`
  }
  return cleaned
}

/**
 * Resolve a safe, collision-free output path strictly inside `outputDir`.
 */
export const resolveBatchOutputPath = (
  outputDir: string,
  sourcePath: string,
  format: BatchExportFormat,
  usedOutputPaths: Set<string>
): string => {
  if (!outputDir || !path.isAbsolute(outputDir)) {
    throw new TypeError('outputDir must be an absolute path')
  }
  const resolvedOutputDir = path.resolve(outputDir)
  const stem = sanitizeOutputStem(sourcePath)
  const ext = format === 'pdf' ? '.pdf' : '.html'

  let candidate = path.join(resolvedOutputDir, `${stem}${ext}`)
  let suffix = 1
  while (usedOutputPaths.has(fsPathKey(candidate))) {
    candidate = path.join(resolvedOutputDir, `${stem} (${suffix})${ext}`)
    suffix += 1
  }

  const rel = path.relative(resolvedOutputDir, candidate)
  if (!rel || rel.startsWith('..') || path.isAbsolute(rel)) {
    throw new Error(`Resolved output path escapes outputDir: ${candidate}`)
  }

  usedOutputPaths.add(fsPathKey(candidate))
  return candidate
}

/**
 * Scan only the top-level directory for `.md`/`.markdown` files (strictly non-recursive).
 */
export const scanDirectoryMarkdownFiles = async(dirPath: string): Promise<BatchExportScanResult> => {
  if (!dirPath || !path.isAbsolute(dirPath)) {
    throw new TypeError('dirPath must be an absolute path')
  }
  const resolvedDir = path.resolve(dirPath)
  const stat = await fs.stat(resolvedDir)
  if (!stat.isDirectory()) {
    throw new TypeError('dirPath must point to an existing directory')
  }

  const entries = await fs.readdir(resolvedDir, { withFileTypes: true })
  const files: BatchExportFileEntry[] = []

  for (const entry of entries) {
    if (!entry.isFile()) continue
    const ext = path.extname(entry.name).toLowerCase()
    if (!BATCH_MARKDOWN_EXTENSIONS.has(ext)) continue

    const fullPath = path.join(resolvedDir, entry.name)
    try {
      const fileStat = await fs.stat(fullPath)
      if (!fileStat.isFile()) continue
      files.push({
        path: fullPath,
        filename: entry.name,
        sizeBytes: fileStat.size,
        mtimeMs: fileStat.mtimeMs
      })
    } catch {
      // Skip unreadable entries without aborting the directory scan
    }
  }

  files.sort((a, b) => a.filename.localeCompare(b.filename))
  return { dirPath: resolvedDir, files }
}

/**
 * Decoupled single-directory batch export orchestrator.
 * Enforces `concurrency = 1` to bound Chromium print window memory usage.
 */
export class BatchExportService implements IBatchExportOrchestrator {
  private readonly _cancelledJobs = new Set<string>()
  private readonly _activeJobs = new Set<string>()
  private readonly _activeAbortControllers = new Map<string, AbortController>()

  constructor(private readonly _deps: BatchExportServiceDeps) {}

  scanDirectory(dirPath: string): Promise<BatchExportScanResult> {
    return scanDirectoryMarkdownFiles(dirPath)
  }

  cancel(jobId: string): boolean {
    if (!this._activeJobs.has(jobId)) {
      return false
    }
    this._cancelledJobs.add(jobId)
    this._activeAbortControllers.get(jobId)?.abort()
    return true
  }

  async start(
    request: BatchExportStartRequest,
    onProgress?: (progress: BatchExportProgress) => void
  ): Promise<BatchExportResult> {
    if (!request.dirPath || !path.isAbsolute(request.dirPath)) {
      throw new TypeError('dirPath must be an absolute path')
    }
    if (!request.outputDir || !path.isAbsolute(request.outputDir)) {
      throw new TypeError('outputDir must be an absolute path')
    }

    const resolvedDir = path.resolve(request.dirPath)
    const resolvedOutputDir = path.resolve(request.outputDir)
    const outStat = await fs.stat(resolvedOutputDir)
    if (!outStat.isDirectory()) {
      throw new TypeError('outputDir must point to an existing directory')
    }

    const jobId = request.jobId || randomUUID()
    const total = request.files.length
    const usedOutputPaths = new Set<string>()
    const items: BatchExportItemResult[] = []
    let succeededCount = 0
    let failedCount = 0

    const jobController = new AbortController()
    this._activeJobs.add(jobId)
    this._activeAbortControllers.set(jobId, jobController)
    onProgress?.({
      jobId,
      completed: 0,
      total,
      succeededCount: 0,
      failedCount: 0,
      currentFile: total > 0 ? path.basename(request.files[0]) : null,
      cancelled: false,
      done: total === 0
    })

    try {
      for (let i = 0; i < total; i += 1) {
        const sourcePath = path.resolve(request.files[i])
        const filename = path.basename(sourcePath)

        if (this._cancelledJobs.has(jobId)) {
          items.push({
            sourcePath,
            filename,
            status: 'cancelled'
          })
          continue
        }

        try {
          if (fsPathKey(path.dirname(sourcePath)) !== fsPathKey(resolvedDir)) {
            throw new Error('Source file must belong to the selected directory')
          }

          const outputPath = resolveBatchOutputPath(
            resolvedOutputDir,
            sourcePath,
            request.format,
            usedOutputPaths
          )
          const markdown = await fs.readFile(sourcePath, 'utf8')
          if (isEncryptedDocumentContent(markdown)) {
            throw new Error('Encrypted document skipped from batch export')
          }
          const html = await this._deps.renderMarkdownToHtml({
            sourcePath,
            markdown,
            dirPath: resolvedDir,
            format: request.format
          })

          if (request.format === 'styledHtml') {
            const writeHtml = this._deps.writeSelfContainedHtml ?? writeSelfContainedHtmlFile
            await writeHtml({
              filePath: outputPath,
              html,
              selfContained: true,
              baseDir: resolvedDir,
              blockRemoteImages: Boolean(request.blockRemoteImages)
            })
          } else {
            await this._exportSinglePdf(html, outputPath, request, jobController.signal)
          }

          succeededCount += 1
          items.push({
            sourcePath,
            filename,
            outputPath,
            status: 'succeeded'
          })
        } catch (err) {
          failedCount += 1
          items.push({
            sourcePath,
            filename,
            status: 'failed',
            error: err instanceof Error ? err.message : String(err)
          })
        }

        const cancelledAfterItem = this._cancelledJobs.has(jobId)
        const nextFile =
          !cancelledAfterItem && i + 1 < total ? path.basename(request.files[i + 1]) : null
        onProgress?.({
          jobId,
          completed: i + 1,
          total,
          succeededCount,
          failedCount,
          currentFile: nextFile,
          cancelled: cancelledAfterItem,
          done: i + 1 === total && !cancelledAfterItem
        })
      }

      const cancelled = this._cancelledJobs.has(jobId)
      if (cancelled) {
        onProgress?.({
          jobId,
          completed: total,
          total,
          succeededCount,
          failedCount,
          currentFile: null,
          cancelled: true,
          done: true
        })
      }

      return {
        jobId,
        outputDir: resolvedOutputDir,
        format: request.format,
        total,
        succeededCount,
        failedCount,
        cancelled,
        items
      }
    } finally {
      this._activeAbortControllers.delete(jobId)
      this._activeJobs.delete(jobId)
      this._cancelledJobs.delete(jobId)
    }
  }

  private async _exportSinglePdf(
    html: string,
    outputPath: string,
    request: BatchExportStartRequest,
    signal?: AbortSignal
  ): Promise<void> {
    if (!this._deps.createPrintPage) {
      throw new Error('createPrintPage dependency is not configured')
    }
    if (signal?.aborted) {
      throw new Error('Batch export cancelled')
    }

    const page = this._deps.createPrintPage()
    let destroyed = false
    const destroyOnce = (): void => {
      if (destroyed) return
      destroyed = true
      void Promise.resolve(page.destroy()).catch(() => undefined)
    }
    const onAbort = (): void => {
      destroyOnce()
    }
    signal?.addEventListener('abort', onAbort, { once: true })
    try {
      await page.loadHtml(html, {
        blockRemoteImages: Boolean(request.blockRemoteImages)
      })
      if (signal?.aborted) {
        throw new Error('Batch export cancelled')
      }
      const pdfBytes = await page.printToPdf(
        getPdfPageOptions((request.pageOptions ?? {}) as Record<string, unknown>) as unknown as Record<string, unknown>
      )
      if (signal?.aborted) {
        throw new Error('Batch export cancelled')
      }
      const writePdf =
        this._deps.writePdfFile ??
        (async(targetPath: string, data: Uint8Array) => {
          await writeFileAtomic(targetPath, Buffer.from(data))
        })
      await writePdf(outputPath, pdfBytes)
    } finally {
      signal?.removeEventListener('abort', onAbort)
      if (!destroyed) {
        destroyed = true
        await page.destroy()
      }
    }
  }
}
