import * as pdfjs from 'pdfjs-dist'
import workerUrl from 'pdfjs-dist/build/pdf.worker.min.mjs?url'

/**
 * PDF.js wrapper for the print preview.
 *
 * The bytes rendered here are the ones main generated and will write on save,
 * so page count and pagination always match the saved file (P1/P7). The worker
 * is bundled by Vite and loaded lazily: the editor pays for PDF.js only when a
 * user actually opens a PDF preview.
 */

let workerReady = false

const ensureWorker = (): void => {
  if (workerReady) return
  pdfjs.GlobalWorkerOptions.workerSrc = workerUrl
  workerReady = true
}

export interface PdfTextLine {
  text: string
  /** Distance from the top edge of the page, in PDF points. */
  top: number
  bottom: number
  height: number
  /** Horizontal box in PDF points so columns on the same row stay separate. */
  x?: number
  width?: number
}

export const mapPdfTextItems = (items: unknown[], pageHeightPt: number): PdfTextLine[] =>
  items
    .filter((item): item is { str: string, transform: number[], width?: number, height?: number } => {
      const candidate = item as { str?: unknown, transform?: unknown } | null
      return Boolean(
        candidate &&
        typeof candidate.str === 'string' &&
        candidate.str.trim() !== '' &&
        Array.isArray(candidate.transform) &&
        candidate.transform.length >= 6
      )
    })
    .map((textItem) => {
      const rawHeight = textItem.height
      const height =
        typeof rawHeight === 'number' && Number.isFinite(rawHeight) && rawHeight > 0 ? rawHeight : 0
      const rawX = textItem.transform[4]
      const rawWidth = textItem.width
      const hasX = typeof rawX === 'number' && Number.isFinite(rawX)
      const hasWidth = typeof rawWidth === 'number' && Number.isFinite(rawWidth)
      const normalizedX = hasX && hasWidth && rawWidth < 0 ? rawX + rawWidth : rawX
      return {
        text: textItem.str,
        top: pageHeightPt - (textItem.transform[5] + height),
        bottom: pageHeightPt - textItem.transform[5],
        height,
        ...(hasX ? { x: normalizedX } : {}),
        ...(hasWidth ? { width: Math.abs(rawWidth) } : {})
      }
    })

export interface PdfPageText {
  pageHeightPt: number
  items: PdfTextLine[]
}

export interface PdfDocumentHandle {
  numPages: number
  /** Render one page into a canvas constrained by CSS width and optional max height. */
  renderPage(
    pageNumber: number,
    canvas: HTMLCanvasElement,
    cssWidth: number,
    maxHeight?: number
  ): Promise<void>
  /**
   * Extracted text boxes of one page, in PDF points from the top of the page.
   * Used by the P5 layout check: the real artifact decides whether the page
   * number, the footer and the body stay apart.
   */
  collectLines?(pageNumber: number): Promise<PdfPageText>
  destroy(): Promise<void>
}

export const openPdfDocument = async(data: Uint8Array): Promise<PdfDocumentHandle> => {
  ensureWorker()
  const task = pdfjs.getDocument({ data: data.slice() })
  const doc = await task.promise
  return {
    numPages: doc.numPages,
    async renderPage(pageNumber, canvas, cssWidth, maxHeight) {
      const page = await doc.getPage(pageNumber)
      const base = page.getViewport({ scale: 1 })
      const widthScale = cssWidth / base.width
      const scale =
        maxHeight && maxHeight > 0
          ? Math.min(widthScale, maxHeight / base.height)
          : widthScale
      const viewport = page.getViewport({ scale })
      const ratio = window.devicePixelRatio || 1
      canvas.width = Math.floor(viewport.width * ratio)
      canvas.height = Math.floor(viewport.height * ratio)
      canvas.style.width = Math.floor(viewport.width) + 'px'
      canvas.style.height = Math.floor(viewport.height) + 'px'
      const context = canvas.getContext('2d')
      if (!context) return
      const renderTask = page.render({
        canvas,
        canvasContext: context,
        viewport,
        transform: ratio === 1 ? undefined : [ratio, 0, 0, ratio, 0, 0]
      } as Parameters<typeof page.render>[0])
      await renderTask.promise
      page.cleanup()
    },
    async collectLines(pageNumber) {
      const page = await doc.getPage(pageNumber)
      const viewport = page.getViewport({ scale: 1 })
      const content = await page.getTextContent()
      const items = mapPdfTextItems(content.items, viewport.height)
      page.cleanup()
      return { pageHeightPt: viewport.height, items }
    },
    async destroy() {
      await task.destroy()
    }
  }
}
