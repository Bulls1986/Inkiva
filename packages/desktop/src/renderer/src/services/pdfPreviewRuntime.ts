import { PdfPreviewSession } from './pdfPreviewSession'
import { useEditorStore } from '@/store/editor'

/**
 * The one PDF preview session for the current editor window.
 *
 * PDF.js is imported lazily inside `openDocument` so the editor bundle does not
 * pay for the renderer until a user actually generates a preview.
 */
export const pdfPreviewSession = new PdfPreviewSession({
  generate: (request) => {
    if (window.electron?.process?.env?.PERF_TESTING === 'true') {
      ;(globalThis as unknown as { __inkiva_pdf_preview_html__?: string })
        .__inkiva_pdf_preview_html__ = request.html
    }
    const editorStore = useEditorStore()
    const effectiveRequest = {
      ...request,
      blockRemoteImages:
        request.blockRemoteImages ??
        editorStore.isRemoteImageBlockedForTab(editorStore.currentFile?.id, 'https://example.com')
    }
    return window.pdfPreview.generate(effectiveRequest)
  },
  prepareSave: (request) => window.pdfPreview.prepareSave(request),
  commitSave: (request) => window.pdfPreview.commitSave(request),
  read: async(previewId) => {
    const bytes = await window.pdfPreview.read(previewId)
    // E2E evidence for P7: the saved file must hash identical to these bytes.
    if (bytes && window.electron?.process?.env?.PERF_TESTING === 'true') {
      const digest = await crypto.subtle.digest('SHA-256', bytes.slice().buffer)
      const hex = Array.from(new Uint8Array(digest))
        .map((byte) => byte.toString(16).padStart(2, '0'))
        .join('')
      ;(globalThis as unknown as { __inkiva_pdf_preview_hash__?: string })
        .__inkiva_pdf_preview_hash__ = hex
    }
    return bytes
  },
  save: (request) => window.pdfPreview.save(request),
  cancel: () => window.pdfPreview.cancel(),
  release: (previewId) => window.pdfPreview.release(previewId),
  invalidate: (reason) => window.pdfPreview.invalidate(reason),
  openDocument: async(bytes) => {
    const { openPdfDocument } = await import('@/util/pdfPreviewViewer')
    return openPdfDocument(bytes)
  },
  readResource: async(path) => {
    const { readResourceHash } = await import('@/components/exportSettings/previewVersions')
    return readResourceHash(path, (target) => window.fileUtils.readFile(target))
  }
})

if (window.electron?.process?.env?.PERF_TESTING === 'true') {
  ;(globalThis as unknown as {
    __inkiva_pdf_preview_invalidate_settings__?: () => void
  }).__inkiva_pdf_preview_invalidate_settings__ = () => {
    pdfPreviewSession.invalidate('settings')
  }
}
