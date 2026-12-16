import {
  BrowserWindow,
  app,
  dialog,
  ipcMain,
  session,
  type IpcMainInvokeEvent
} from 'electron'
import { createHash } from 'node:crypto'
import fs from 'node:fs/promises'
import path from 'node:path'
import log from 'electron-log'
import writeFileAtomic from 'write-file-atomic'

import {
  PDF_PREVIEW_CHANNELS,
  type PdfImageDimensionLookupRequest,
  type PdfImageDimensionReport,
  type PdfPreviewGenerateRequest,
  type PdfPreviewGenerateResponse,
  type PdfPreviewInvalidateReason,
  type PdfPreviewSaveRequest,
  type PdfPreviewSaveResponse
} from '@shared/types/pdfPreview'
import { inspectPhysicalFile } from '../filesystem/atomicSaveReceipt'
import { getPdfImageDimensionStore } from '../pdfPreview/imageDimensionService'
import {
  isResolvedDimensionCompatible,
  normalizeSourceIdentityUrl
} from '@shared/pdf/authorImageDimensions'
import {
  PDF_PRINT_PARTITION,
  buildAuthorImageSettlementPayload,
  buildSettlementEvalScript,
  computePrintViewportSize,
  computePrintableBodyHeightPx,
  createPartitionRequestRouter,
  normalizeAuthorizedLocalPath,
  prepareAndRegisterPrintShell,
  raceWithPageLifecycle,
  type PartitionRequestRouter,
  type PrintPageSettlementResult
} from '../pdfPreview/isolatedPrintShell'
import type { PdfPageSizeOptions } from '../pdfPreview/pageOptions'
import {
  PdfPreviewService,
  type PdfPreviewFailureLike,
  type PdfPrintPage,
  type PdfPrintPageLoadOptions
} from '../pdfPreview/pdfPreviewService'

// One service per editor window: the artifact, the isolated print page and the
// last confirmed export target all belong to that window's document/preview
// lifetime.

const servicesBySender = new Map<number, PdfPreviewService>()
const lastTargetBySender = new Map<number, string>()
let printPartitionRouter: PartitionRequestRouter | null = null

const getPrintPartitionRouter = (): PartitionRequestRouter => {
  if (!printPartitionRouter) {
    // Dedicated non-persistent partition isolates print jobs from editor cookies
    // and never overrides session.defaultSession.webRequest (C-05 / S-02).
    const printSession = session.fromPartition(PDF_PRINT_PARTITION, { cache: false })
    printPartitionRouter = createPartitionRequestRouter({
      webRequest: {
        onBeforeRequest: (cb) => {
          printSession.webRequest.onBeforeRequest(cb as Parameters<Electron.WebRequest['onBeforeRequest']>[0])
        },
        onCompleted: (cb) => {
          printSession.webRequest.onCompleted(cb as Parameters<Electron.WebRequest['onCompleted']>[0])
        },
        onErrorOccurred: (cb) => {
          printSession.webRequest.onErrorOccurred(cb as Parameters<Electron.WebRequest['onErrorOccurred']>[0])
        }
      }
    })
  }
  return printPartitionRouter
}

const PRINT_PAGE_TIMEOUT_MS = 30000

/**
 * Content identity of a referenced image, recomputed by main right before a
 * write. `null` means missing or unreadable, which is itself an identity value.
 */
const hashLocalFile = async(filePath: string): Promise<string | null> => {
  try {
    const bytes = await fs.readFile(filePath)
    return createHash('sha256').update(bytes).digest('hex')
  } catch {
    return null
  }
}

const temporaryPreviewRoot = (): string =>
  path.join(app.getPath('temp'), 'inkiva-pdf-preview')

/**
 * The isolated print page. It renders the export HTML alone (no editor DOM, no
 * application state) inside a non-persistent `inkiva-pdf-print` partition and
 * is thrown away after one job (S-01 ~ S-04).
 */
export const createIsolatedPrintPage = (pageOptions?: PdfPageSizeOptions): PdfPrintPage => {
  const viewport = computePrintViewportSize(pageOptions)
  const win = new BrowserWindow({
    show: false,
    width: viewport.width,
    height: viewport.height,
    webPreferences: {
      partition: PDF_PRINT_PARTITION,
      sandbox: true,
      contextIsolation: true,
      nodeIntegration: false,
      javascript: true,
      backgroundThrottling: false
    }
  })
  win.webContents.setWindowOpenHandler(() => ({ action: 'deny' }))
  win.webContents.on('will-navigate', (event) => {
    event.preventDefault()
  })

  const htmlPath = path.join(
    temporaryPreviewRoot(),
    'print-' + process.pid + '-' + Math.random().toString(36).slice(2) + '.html'
  )
  const abortController = new AbortController()
  let registration: { dispose: () => void } | null = null
  let destroyedPromise: Promise<void> | null = null

  const detachDebugger = (): void => {
    try {
      if (!win.isDestroyed() && !win.webContents.isDestroyed() && win.webContents.debugger.isAttached()) {
        win.webContents.debugger.detach()
      }
    } catch {
      // Already detached or window gone.
    }
  }

  const cleanupResources = async(): Promise<void> => {
    detachDebugger()
    registration?.dispose()
    registration = null
    await fs.rm(htmlPath, { force: true }).catch(() => {})
  }

  return {
    async loadHtml(html: string, loadOptions?: PdfPrintPageLoadOptions) {
      registration?.dispose()
      const prepared = await prepareAndRegisterPrintShell({
        html,
        htmlPath,
        webContentsId: win.webContents.id,
        router: getPrintPartitionRouter(),
        mkdir: (dirPath) => fs.mkdir(dirPath, { recursive: true }),
        writeFile: (filePath, content) => fs.writeFile(filePath, content, 'utf8'),
        blockRemoteImages: Boolean(loadOptions?.blockRemoteImages) && loadOptions?.remoteImagePolicy !== 'allow-once'
      })
      const { articleHtml, allowedPaths } = prepared
      registration = prepared.registration

      await raceWithPageLifecycle(
        win,
        win.webContents,
        abortController.signal,
        win.loadFile(htmlPath)
      )

      let settled: PrintPageSettlementResult
      try {
        win.webContents.debugger.attach('1.3')
        await raceWithPageLifecycle(
          win,
          win.webContents,
          abortController.signal,
          win.webContents.debugger.sendCommand('Emulation.setEmulatedMedia', {
            media: 'print'
          })
        )
        const payload = buildAuthorImageSettlementPayload({
          articleHtml,
          knownDimensions: loadOptions?.knownDimensions,
          expectedImageSources: loadOptions?.expectedImageSources,
          missingLabel: loadOptions?.missingLabel,
          remoteImagePolicy: loadOptions?.remoteImagePolicy,
          blockRemoteImages: loadOptions?.blockRemoteImages,
          usablePageHeightPx: computePrintableBodyHeightPx(pageOptions)
        })
        settled = (await raceWithPageLifecycle(
          win,
          win.webContents,
          abortController.signal,
          win.webContents.executeJavaScript(buildSettlementEvalScript(payload), true)
        )) as PrintPageSettlementResult
      } finally {
        detachDebugger()
      }

      const authorizedSelected = (settled?.selectedLocalPaths ?? []).filter((localPath) =>
        allowedPaths.has(normalizeAuthorizedLocalPath(localPath))
      )
      return {
        missingImages: settled?.missingImages ?? [],
        selectedLocalPaths: authorizedSelected,
        resolvedDimensions: settled?.resolvedDimensions ?? []
      }
    },
    printToPdf(options: Record<string, unknown>): Promise<Uint8Array> {
      return raceWithPageLifecycle(
        win,
        win.webContents,
        abortController.signal,
        win.webContents.printToPDF(
          options as Electron.PrintToPDFOptions
        ) as Promise<Uint8Array>
      )
    },
    destroy(): Promise<void> {
      if (destroyedPromise) return destroyedPromise
      abortController.abort()
      destroyedPromise = new Promise<void>((resolve) => {
        let settled = false
        const timers: { fallback?: ReturnType<typeof setTimeout> } = {}
        const finished = (): void => {
          if (settled) return
          settled = true
          if (timers.fallback) clearTimeout(timers.fallback)
          cleanupResources().finally(() => resolve())
        }
        if (win.isDestroyed() || win.webContents.isDestroyed()) {
          finished()
          return
        }
        win.once('closed', finished)
        // webContents 'destroyed' fires even when the window was already gone.
        win.webContents.once('destroyed', finished)
        // Belt and braces: a teardown that never reports back would hold the
        // one-print-page queue forever.
        timers.fallback = setTimeout(finished, 5000)
        try {
          win.destroy()
        } catch (error) {
          log.warn('[pdf-preview] print page destroy failed', error)
          finished()
        }
      })
      return destroyedPromise
    }
  }
}

const createService = (
  senderId: number,
  getOwner: () => BrowserWindow | null
): PdfPreviewService => {
  return new PdfPreviewService({
    createPrintPage: createIsolatedPrintPage,
    showSaveDialog: async({ defaultPath }) => {
      const owner = getOwner()
      const filters = [{ name: 'Portable Document Format', extensions: ['pdf'] }]
      const result = owner
        ? await dialog.showSaveDialog(owner, { defaultPath, filters })
        : await dialog.showSaveDialog({ defaultPath, filters })
      return { canceled: result.canceled, filePath: result.filePath }
    },
    writeFile: async(filePath, data) => {
      await writeFileAtomic(filePath, Buffer.from(data))
    },
    hashFile: hashLocalFile,
    // B4a: a window that is gone must not write, even if its renderer managed to
    // ask for the commit before the teardown finished.
    isOwnerAlive: () => {
      const owner = getOwner()
      return !!owner && !owner.isDestroyed() && !owner.webContents.isDestroyed()
    },
    onArtifactGenerated: ({ request, resolvedDimensions }) => {
      const ctx = request.dimensionRecordContext
      if (!ctx || resolvedDimensions.length === 0) return
      void (async() => {
        const physical = ctx.documentPath
          ? await inspectPhysicalFile(ctx.documentPath)
          : null
        const store = getPdfImageDimensionStore()
        for (const dim of resolvedDimensions) {
          const ref = ctx.refs[dim.index]
          if (!ref || !(dim.naturalWidth > 0 && dim.naturalHeight > 0)) continue
          if (!isResolvedDimensionCompatible(ref, dim.sourceUrl)) continue
          store.record({
            docIdentity: physical?.key ?? null,
            ephemeralDocId: ctx.ephemeralDocId,
            snapshotHash: ctx.snapshotHash ?? null,
            entry: {
              origin: 'pdf',
              occurrenceKey: ref.occurrenceKey,
              syntaxKind: ref.syntaxKind,
              rawSrc: ref.rawSrc,
              sourceIdentity: normalizeSourceIdentityUrl(ref.sourceIdentity || dim.sourceUrl),
              refLabel: ref.refLabel,
              declaredWidth: ref.declaredWidth ?? null,
              declaredHeight: ref.declaredHeight ?? null,
              blockContainerKind: ref.blockContainerKind,
              prevContext: ref.prevContext,
              nextContext: ref.nextContext,
              naturalWidth: dim.naturalWidth,
              naturalHeight: dim.naturalHeight,
              lastBoxWidth: dim.boxWidth > 0 ? Math.round(dim.boxWidth) : undefined,
              lastBoxHeight: dim.boxHeight > 0 ? Math.round(dim.boxHeight) : undefined,
              layoutSignature: ctx.layoutSignature
            }
          })
        }
      })().catch((error) => {
        log.warn('[pdf-preview] failed to record settled pdf image dimensions', error)
      })
    },
    generationTimeoutMs: PRINT_PAGE_TIMEOUT_MS
  })
}

const getService = (event: IpcMainInvokeEvent): PdfPreviewService => {
  const senderId = event.sender.id
  let service = servicesBySender.get(senderId)
  if (!service) {
    const sender = event.sender
    service = createService(senderId, () => BrowserWindow.fromWebContents(sender))
    servicesBySender.set(senderId, service)
    // Drop any parked save permit as soon as the owning window closes: the user
    // closed the export while the native dialog was still open (B4a).
    BrowserWindow.fromWebContents(sender)?.once('close', () => {
      servicesBySender.get(senderId)?.revokePending()
    })
    event.sender.once('destroyed', () => {
      servicesBySender.get(senderId)?.dispose()
      servicesBySender.delete(senderId)
      lastTargetBySender.delete(senderId)
    })
  }
  return service
}

export const registerPdfPreviewHandlers = (): void => {
  // Two-phase save (save-race): phase 1 picks the target and re-hashes without
  // writing; phase 2 consumes the single-use permit in one synchronous section.
  ipcMain.handle(PDF_PREVIEW_CHANNELS.prepareSave, async(event, request: PdfPreviewSaveRequest) => {
    try {
      const result = await getService(event).prepareSave(request)
      return { ok: true, ...result }
    } catch (error) {
      log.warn('[pdf-preview] prepare save failed', error)
      const failure = error as PdfPreviewFailureLike
      return { ok: false, code: failure.code ?? 'save-failed', message: failure.message }
    }
  })

  ipcMain.handle(PDF_PREVIEW_CHANNELS.commitSave, async(event, request: Parameters<PdfPreviewService['commitSave']>[0]) => {
    try {
      const result = await getService(event).commitSave(request)
      if (result.status === 'saved') {
        // Same success path as the single-phase save: the editor shows the
        // export notice and remembers the last target (save-race regression).
        lastTargetBySender.set(event.sender.id, result.filePath)
        event.sender.send('mt::export-success', {
          type: 'pdf',
          filePath: result.filePath,
          missingImageCount: result.missingImageCount ?? 0
        })
      }
      return { ok: true, ...result }
    } catch (error) {
      log.warn('[pdf-preview] commit save failed', error)
      const failure = error as PdfPreviewFailureLike
      return { ok: false, code: failure.code ?? 'save-failed', message: failure.message }
    }
  })

  ipcMain.handle(
    PDF_PREVIEW_CHANNELS.generate,
    async(event, request: PdfPreviewGenerateRequest): Promise<PdfPreviewGenerateResponse> => {
      try {
        const descriptor = await getService(event).generate(request)
        return { ok: true, ...descriptor }
      } catch (error) {
        log.warn('[pdf-preview] generation failed', error)
        const failure = error as PdfPreviewFailureLike
        return {
          ok: false,
          code: failure.code ?? 'generation-failed',
          message: failure.message
        }
      }
    }
  )

  ipcMain.handle(PDF_PREVIEW_CHANNELS.read, (event, previewId: string) => {
    return getService(event).read(previewId)
  })

  ipcMain.handle(
    PDF_PREVIEW_CHANNELS.save,
    async(event, request: PdfPreviewSaveRequest): Promise<PdfPreviewSaveResponse> => {
      const service = getService(event)
      const senderId = event.sender.id
      try {
        const saved = await service.save(
          request.reuseLastPath
            ? { ...request, defaultPath: lastTargetBySender.get(senderId) ?? request.defaultPath }
            : request
        )
        if (saved.status === 'saved') {
          lastTargetBySender.set(senderId, saved.filePath)
          // Reuse the existing success notification path so the editor reports
          // the write exactly like every other export.
          event.sender.send('mt::export-success', {
            type: 'pdf',
            filePath: saved.filePath,
            missingImageCount: saved.missingImageCount ?? 0
          })
        }
        return saved.status === 'saved' ? { ok: true, ...saved } : { ok: true, status: 'canceled' }
      } catch (error) {
        log.warn('[pdf-preview] save failed', error)
        const failure = error as PdfPreviewFailureLike
        return {
          ok: false,
          code: failure.code ?? 'save-failed',
          message: failure.message
        }
      }
    }
  )

  ipcMain.on(PDF_PREVIEW_CHANNELS.cancel, (event) => {
    getService(event).cancel()
  })

  ipcMain.on(PDF_PREVIEW_CHANNELS.release, (event, previewId: string) => {
    getService(event).release(previewId)
  })

  ipcMain.on(
    PDF_PREVIEW_CHANNELS.invalidate,
    (event, reason: PdfPreviewInvalidateReason) => {
      getService(event).invalidate(reason)
    }
  )

  ipcMain.on(
    PDF_PREVIEW_CHANNELS.recordImageDimension,
    (_event, report: PdfImageDimensionReport) => {
      void (async() => {
        const physical = report.documentPath
          ? await inspectPhysicalFile(report.documentPath)
          : null
        getPdfImageDimensionStore().record({
          docIdentity: physical?.key ?? null,
          ephemeralDocId: report.ephemeralDocId,
          snapshotHash: report.snapshotHash,
          entry: {
            ...report,
            sourceIdentity: normalizeSourceIdentityUrl(report.sourceIdentity)
          }
        })
      })().catch((error) => {
        log.warn('[pdf-preview] failed to record image dimension', error)
      })
    }
  )

  ipcMain.handle(
    PDF_PREVIEW_CHANNELS.resolveImageDimensions,
    async(_event, request: PdfImageDimensionLookupRequest) => {
      const physical = request.documentPath
        ? await inspectPhysicalFile(request.documentPath)
        : null
      return getPdfImageDimensionStore().resolveForDocument({
        docIdentity: physical?.key ?? null,
        ephemeralDocId: request.ephemeralDocId,
        snapshotHash: request.snapshotHash,
        refs: request.refs.map((ref) => ({
          ...ref,
          sourceIdentity: ref.sourceIdentity
            ? normalizeSourceIdentityUrl(ref.sourceIdentity)
            : ref.sourceIdentity
        }))
      })
    }
  )
}
