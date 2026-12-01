import { describe, expect, it, vi } from 'vitest'
import { PDF_PREVIEW_CHANNELS } from '@shared/types/pdfPreview'
import type { IpcSendChannels } from '@shared/types/ipc'
import { PdfPreviewService, PdfPreviewError } from '../../../src/main/pdfPreview/pdfPreviewService'
import { PdfPreviewSession } from '@/services/pdfPreviewSession'

const PDF_BYTES = new Uint8Array([0x25, 0x50, 0x44, 0x46, 0x2d, 0x31, 0x2e, 0x37])

describe('Layer 2: ARCH-02 explicit typed invalidation IPC + main revokePending (C-09, S-06)', () => {
  it('registers explicit typed invalidate channel on PDF_PREVIEW_CHANNELS and IpcSendChannels', () => {
    const channels = PDF_PREVIEW_CHANNELS as unknown as Record<string, string>
    expect(channels.invalidate).toBe('mt::pdf-preview::invalidate')

    // Type-level check: IpcSendChannels includes the invalidate channel
    type CheckInvalidate = 'mt::pdf-preview::invalidate' extends keyof IpcSendChannels ? true : false
    const typeOk: CheckInvalidate = true
    expect(typeOk).toBe(true)
  })

  it('notifies main on session invalidate and main revokePending drops parked permit so save rejects stale with 0 writes', async() => {
    const writes: string[] = []
    let releaseDialog!: () => void
    const dialogGate = new Promise<void>((resolve) => { releaseDialog = resolve })
    const service = new PdfPreviewService({
      createPrintPage: () => ({
        loadHtml: vi.fn(async() => {}),
        printToPdf: vi.fn(async() => PDF_BYTES),
        destroy: vi.fn(async() => {})
      }),
      writeFile: vi.fn(async(filePath) => { writes.push(filePath) }),
      showSaveDialog: vi.fn(async() => {
        await dialogGate
        return { canceled: false, filePath: '/tmp/out.pdf' }
      })
    })

    const generated = await service.generate({
      documentVersion: 'd1',
      settingsVersion: 's1',
      resourceVersion: 'r1',
      html: '<p>hi</p>'
    })

    const invalidateSpy = vi.fn(() => {
      service.revokePending()
    })

    const session = new PdfPreviewSession({
      generate: async() => ({ ok: true, previewId: generated.previewId, byteLength: PDF_BYTES.byteLength }),
      prepareSave: async(req) => ({ ok: true, ...(await service.prepareSave(req)) }),
      commitSave: async(req) => ({ ok: true, ...(await service.commitSave(req)) }),
      read: async() => PDF_BYTES,
      save: vi.fn(),
      cancel: vi.fn(),
      release: vi.fn(),
      openDocument: async() => ({ numPages: 1, destroy: async() => {} }),
      invalidate: invalidateSpy
    })

    await session.requestPreview({
      html: '<p>hi</p>',
      versions: { documentVersion: 'd1', settingsVersion: 's1', resourceVersion: 'r1' }
    })

    const savePromise = session.save({
      defaultPath: '/tmp/out.pdf',
      readCurrentVersions: () => ({ documentVersion: 'd1', settingsVersion: 's1' })
    })

    // Invalidate while native dialog is open -> must call invalidate IPC / revokePending
    session.invalidate('document')
    expect(invalidateSpy).toHaveBeenCalledWith('document')

    releaseDialog()
    const outcome = await savePromise
    expect(outcome).toBe('blocked')
    expect(writes).toHaveLength(0)

    // Direct main-process check: even after prepareSave issued a token, revokePending/invalidate blocks commitSave
    const prep = await service.prepareSave({
      previewId: generated.previewId,
      documentVersion: 'd1',
      settingsVersion: 's1',
      resourceVersion: 'r1',
      defaultPath: '/tmp/out.pdf'
    })
    expect(prep.status).toBe('prepared')
    service.revokePending()
    if (prep.status === 'prepared') {
      await expect(
        service.commitSave({
          token: prep.token,
          previewId: generated.previewId,
          currentDocumentVersion: 'd1',
          currentSettingsVersion: 's1'
        })
      ).rejects.toThrow(PdfPreviewError)
    }
    expect(writes).toHaveLength(0)
  })
})
