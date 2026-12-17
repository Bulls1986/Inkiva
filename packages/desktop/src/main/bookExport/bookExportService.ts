import { spawn } from 'node:child_process'
import { randomUUID } from 'node:crypto'
import fs from 'node:fs/promises'
import path from 'node:path'
import writeFileAtomic from 'write-file-atomic'
import type {
  BookExportProgress,
  BookExportRenderRequest,
  BookExportResult,
  BookExportStartRequest
} from '@shared/types/bookExport'
import type { PandocStatusResult } from '@shared/types/documentExport'
import {
  PANDOC_DEFAULT_TIMEOUT_MS,
  PANDOC_STDERR_LIMIT_BYTES,
  resolvePandocCommand
} from '../export/pandocExportService'
import { getPdfPageOptions } from '../pdfPreview/pageOptions'
import type { PdfPrintPage } from '../pdfPreview/pdfPreviewService'
import { buildEpub3Archive } from './bookEpubService'
import { mergeBookChapters, type MergedBookResult } from './bookMergeService'

const PANDOC_INPUT_FORMAT = 'gfm+tex_math_dollars+yaml_metadata_block'
const PANDOC_KILL_GRACE_MS = 2_000

export interface BookExportServiceDeps {
  renderBookToHtml: (input: Omit<BookExportRenderRequest, 'requestId'> & {
    author?: string
    includeCover: boolean
  }) => Promise<string>
  createPrintPage?: () => PdfPrintPage
  checkPandoc: () => Promise<PandocStatusResult>
  spawnPandoc?: (
    command: string,
    args: string[],
    options: { shell: boolean; stdio: ['pipe', 'ignore', 'pipe'] }
  ) => ReturnType<typeof spawn>
  writeFileAtomicFn?: (targetPath: string, data: Buffer | Uint8Array) => Promise<void>
}

export class BookExportService {
  private readonly _activeJobs = new Set<string>()
  private readonly _cancelledJobs = new Set<string>()

  constructor(private readonly _deps: BookExportServiceDeps) {}

  cancel(jobId: string): boolean {
    if (!this._activeJobs.has(jobId)) return false
    this._cancelledJobs.add(jobId)
    return true
  }

  async exportBook(
    request: BookExportStartRequest,
    onProgress?: (progress: BookExportProgress) => void
  ): Promise<BookExportResult> {
    if (!request.targetPath || !path.isAbsolute(request.targetPath)) {
      throw new TypeError('targetPath must be an absolute path')
    }

    const jobId = request.jobId || randomUUID()
    const total = request.chapters.length
    this._activeJobs.add(jobId)

    const emit = (progress: Omit<BookExportProgress, 'jobId'>): void => {
      onProgress?.({ jobId, ...progress })
    }

    try {
      emit({
        stage: 'preparing',
        completed: 0,
        total,
        currentChapter: request.chapters[0] ? path.basename(request.chapters[0]) : null
      })

      const merged = await mergeBookChapters({
        chapters: request.chapters,
        baseDir: request.baseDir,
        title: request.title,
        author: request.author,
        language: request.language,
        includeCover: request.includeCover,
        includeToc: request.includeToc,
        pageBreakBetweenChapters: request.pageBreakBetweenChapters
      })

      if (this._cancelledJobs.has(jobId)) {
        emit({ stage: 'cancelled', completed: 0, total, currentChapter: null })
        return {
          ok: false,
          jobId,
          format: request.format,
          chapterCount: total,
          totalWords: merged.totalWords,
          cancelled: true,
          errorCode: 'cancelled',
          message: 'Book export was cancelled.'
        }
      }

      if (request.format === 'pdf') {
        return await this._exportPdf(jobId, request, merged, emit)
      }

      return await this._exportEpub(jobId, request, merged, emit)
    } catch (err) {
      return {
        ok: false,
        jobId,
        format: request.format,
        chapterCount: total,
        totalWords: 0,
        errorCode: 'io-error',
        message: err instanceof Error ? err.message : String(err)
      }
    } finally {
      this._activeJobs.delete(jobId)
      this._cancelledJobs.delete(jobId)
    }
  }

  private async _exportPdf(
    jobId: string,
    request: BookExportStartRequest,
    merged: MergedBookResult,
    emit: (progress: Omit<BookExportProgress, 'jobId'>) => void
  ): Promise<BookExportResult> {
    if (!this._deps.createPrintPage) {
      throw new Error('createPrintPage dependency is not configured')
    }

    const total = merged.chapters.length
    emit({ stage: 'rendering', completed: Math.max(0, Math.floor(total / 2)), total, currentChapter: null })

    const html = await this._deps.renderBookToHtml({
      markdown: merged.mergedMarkdown,
      title: merged.title,
      author: merged.author,
      includeCover: merged.includeCover,
      tocHtml: merged.tocHtml,
      baseDir: request.baseDir ?? null
    })

    if (this._cancelledJobs.has(jobId)) {
      emit({ stage: 'cancelled', completed: total, total, currentChapter: null })
      return {
        ok: false,
        jobId,
        format: 'pdf',
        chapterCount: total,
        totalWords: merged.totalWords,
        cancelled: true,
        errorCode: 'cancelled'
      }
    }

    emit({ stage: 'packaging', completed: total, total, currentChapter: null })

    const page = this._deps.createPrintPage()
    try {
      await page.loadHtml(html, {
        blockRemoteImages: Boolean(request.blockRemoteImages)
      })
      const pdfBytes = await page.printToPdf(
        getPdfPageOptions((request.pageOptions ?? {}) as Record<string, unknown>) as unknown as Record<string, unknown>
      )
      const writeFn =
        this._deps.writeFileAtomicFn ??
        (async(targetPath: string, data: Buffer | Uint8Array) => {
          await writeFileAtomic(targetPath, Buffer.from(data))
        })
      const resolvedTarget = path.resolve(request.targetPath)
      await writeFn(resolvedTarget, pdfBytes)
      const stat = await fs.stat(resolvedTarget).catch(() => null)
      const imageCount = merged.chapters.reduce((sum, ch) => sum + ch.localImages.length, 0)

      emit({ stage: 'done', completed: total, total, currentChapter: null })
      return {
        ok: true,
        jobId,
        format: 'pdf',
        filePath: resolvedTarget,
        sizeBytes: stat?.size ?? pdfBytes.byteLength,
        chapterCount: total,
        totalWords: merged.totalWords,
        imageCount,
        skippedRemote: merged.skippedRemote,
        missingImages: merged.missingImages,
        escapedImages: merged.escapedImages
      }
    } finally {
      await page.destroy()
    }
  }

  private async _exportEpub(
    jobId: string,
    request: BookExportStartRequest,
    merged: MergedBookResult,
    emit: (progress: Omit<BookExportProgress, 'jobId'>) => void
  ): Promise<BookExportResult> {
    const total = merged.chapters.length
    const resolvedTarget = path.resolve(request.targetPath)
    const desiredEngine = request.epubEngine ?? 'auto'
    const pandocStatus = desiredEngine === 'builtin'
      ? { available: false }
      : await this._deps.checkPandoc()
    const usePandoc = desiredEngine === 'pandoc' || (desiredEngine === 'auto' && pandocStatus.available)

    if (usePandoc && !pandocStatus.available) {
      return {
        ok: false,
        jobId,
        format: 'epub',
        chapterCount: total,
        totalWords: merged.totalWords,
        errorCode: 'pandoc-missing',
        message: 'Pandoc was not found on this system.'
      }
    }

    emit({ stage: 'packaging', completed: total, total, currentChapter: null })

    if (usePandoc) {
      const pandocRes = await this._runPandocEpub(resolvedTarget, merged)
      if (!pandocRes.ok) {
        return {
          ...pandocRes,
          jobId,
          format: 'epub',
          chapterCount: total,
          totalWords: merged.totalWords
        }
      }
      emit({ stage: 'done', completed: total, total, currentChapter: null })
      const uniqueImages = new Set(merged.chapters.flatMap((ch) => ch.localImages.map((img) => img.absPath)))
      return {
        ok: true,
        jobId,
        format: 'epub',
        filePath: resolvedTarget,
        sizeBytes: pandocRes.sizeBytes,
        chapterCount: total,
        totalWords: merged.totalWords,
        epubEngineUsed: 'pandoc',
        imageCount: uniqueImages.size,
        skippedRemote: merged.skippedRemote,
        missingImages: merged.missingImages,
        escapedImages: merged.escapedImages
      }
    }

    const epubBuffer = await buildEpub3Archive(merged)
    const writeFn =
      this._deps.writeFileAtomicFn ??
      (async(targetPath: string, data: Buffer | Uint8Array) => {
        await writeFileAtomic(targetPath, Buffer.from(data))
      })
    await writeFn(resolvedTarget, epubBuffer)

    const uniqueImages = new Set(merged.chapters.flatMap((ch) => ch.localImages.map((img) => img.absPath)))
    emit({ stage: 'done', completed: total, total, currentChapter: null })
    return {
      ok: true,
      jobId,
      format: 'epub',
      filePath: resolvedTarget,
      sizeBytes: epubBuffer.byteLength,
      chapterCount: total,
      totalWords: merged.totalWords,
      epubEngineUsed: 'builtin',
      imageCount: uniqueImages.size,
      skippedRemote: merged.skippedRemote,
      missingImages: merged.missingImages,
      escapedImages: merged.escapedImages
    }
  }

  private _runPandocEpub(
    targetPath: string,
    merged: MergedBookResult
  ): Promise<{
    ok: boolean
    sizeBytes?: number
    errorCode?: string
    message?: string
    stderr?: string
    stderrTruncated?: boolean
    exitCode?: number | null
  }> {
    const command = resolvePandocCommand()
    const tempDir = path.dirname(targetPath)
    const tmpOutput = path.join(tempDir, `.inkiva-book-${randomUUID()}.epub.tmp`)
    const args: string[] = [
      '-f',
      PANDOC_INPUT_FORMAT,
      '-t',
      'epub3',
      '-o',
      tmpOutput,
      `--metadata=title:${merged.title}`,
      `--metadata=lang:${merged.language}`,
      `--resource-path=${merged.resourcePaths.join(path.delimiter)}`
    ]
    if (merged.author) {
      args.push(`--metadata=author:${merged.author}`)
    }
    if (merged.includeToc) {
      args.push('--toc')
    }

    const spawnFn = this._deps.spawnPandoc ?? spawn
    return new Promise((resolve) => {
      let settled = false
      let timedOut = false
      let graceTimer: NodeJS.Timeout | null = null
      const stderrChunks: Buffer[] = []
      let stderrBytes = 0
      let stderrTruncated = false

      const finish = (result: {
        ok: boolean
        sizeBytes?: number
        errorCode?: string
        message?: string
        stderr?: string
        stderrTruncated?: boolean
        exitCode?: number | null
      }): void => {
        if (settled) return
        settled = true
        clearTimeout(timeoutTimer)
        if (graceTimer) clearTimeout(graceTimer)
        resolve(result)
      }

      const child = spawnFn(command, args, {
        shell: false,
        stdio: ['pipe', 'ignore', 'pipe']
      })

      const timeoutTimer = setTimeout(() => {
        timedOut = true
        child.kill('SIGTERM')
        graceTimer = setTimeout(() => {
          child.kill('SIGKILL')
        }, PANDOC_KILL_GRACE_MS)
      }, PANDOC_DEFAULT_TIMEOUT_MS)

      child.stdin?.on('error', () => {})
      child.stdin?.end(merged.pandocMarkdown, 'utf8')

      child.stderr?.on('data', (chunk: Buffer) => {
        if (stderrBytes >= PANDOC_STDERR_LIMIT_BYTES) {
          stderrTruncated = true
          return
        }
        const room = PANDOC_STDERR_LIMIT_BYTES - stderrBytes
        if (chunk.length > room) {
          stderrChunks.push(chunk.subarray(0, room))
          stderrBytes += room
          stderrTruncated = true
        } else {
          stderrChunks.push(chunk)
          stderrBytes += chunk.length
        }
      })

      const stderrText = (): string | undefined =>
        stderrBytes > 0 ? Buffer.concat(stderrChunks).toString('utf8') : undefined

      child.on('error', (err: NodeJS.ErrnoException) => {
        void fs.rm(tmpOutput, { force: true }).catch(() => {})
        finish({
          ok: false,
          errorCode: err.code === 'ENOENT' ? 'pandoc-missing' : 'unknown',
          message: err.message,
          stderr: stderrText(),
          stderrTruncated: stderrTruncated || undefined
        })
      })

      child.on('close', (code) => {
        void (async() => {
          if (timedOut) {
            await fs.rm(tmpOutput, { force: true }).catch(() => {})
            finish({
              ok: false,
              errorCode: 'timeout',
              message: 'Pandoc timed out during EPUB export.',
              stderr: stderrText(),
              stderrTruncated: stderrTruncated || undefined
            })
            return
          }
          if (code !== 0) {
            await fs.rm(tmpOutput, { force: true }).catch(() => {})
            finish({
              ok: false,
              errorCode: 'nonzero-exit',
              message: `Pandoc exited with code ${code ?? 'unknown'}.`,
              exitCode: code,
              stderr: stderrText(),
              stderrTruncated: stderrTruncated || undefined
            })
            return
          }
          try {
            await fs.rename(tmpOutput, targetPath)
            const stat = await fs.stat(targetPath).catch(() => null)
            finish({ ok: true, sizeBytes: stat?.size })
          } catch (err) {
            await fs.rm(tmpOutput, { force: true }).catch(() => {})
            finish({
              ok: false,
              errorCode: 'io-error',
              message: err instanceof Error ? err.message : String(err)
            })
          }
        })()
      })
    })
  }
}
