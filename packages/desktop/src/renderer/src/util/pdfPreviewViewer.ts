import * as pdfjs from 'pdfjs-dist'
import workerUrl from 'pdfjs-dist/build/pdf.worker.min.mjs?url'
import { compactPdfText } from '@/services/pageNumberLayoutCheck'
import type {
  PdfMissingImageLocation,
  PdfPreviewMissingImageSummary
} from '@shared/types/pdfPreview'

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
  collectMissingImageBoxes?(
    missingLabel: string,
    items: PdfPreviewMissingImageSummary[]
  ): Promise<PdfMissingImageLocation[]>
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
    async collectMissingImageBoxes(missingLabel, missingItems) {
      if (!missingItems.length) return []
      const labelCompact = compactPdfText(missingLabel || 'Missing image')
      if (!labelCompact) return []

      interface MatchCandidate {
        pageNumber: number
        pageWidthPt: number
        pageHeightPt: number
        x: number
        top: number
        right: number
        bottom: number
        rowTextCompact: string
      }
      const candidates: MatchCandidate[] = []

      for (let pageNumber = 1; pageNumber <= doc.numPages; pageNumber += 1) {
        const page = await doc.getPage(pageNumber)
        const viewport = page.getViewport({ scale: 1 })
        const content = await page.getTextContent()
        const lines = mapPdfTextItems(content.items, viewport.height)
        page.cleanup()

        // Group text runs sitting on the same visual row so split glyphs (notably CJK) reassemble cleanly.
        const sorted = [...lines].sort((a, b) => a.top - b.top || (a.x ?? 0) - (b.x ?? 0))
        const rows: Array<{
          top: number
          bottom: number
          x: number
          right: number
          runs: PdfTextLine[]
        }> = []
        for (const run of sorted) {
          const runBottom = run.bottom
          const runTop = run.bottom > run.top ? run.top : run.bottom - Math.max(run.height, 1)
          const rx = run.x ?? 0
          const rRight = rx + (run.width ?? 0)
          const existing = rows.find((row) => {
            const overlap = Math.min(row.bottom, runBottom) - Math.max(row.top, runTop)
            const smaller = Math.max(1, Math.min(row.bottom - row.top, runBottom - runTop))
            return overlap > 0 && overlap >= smaller * 0.45
          })
          if (!existing) {
            rows.push({ top: runTop, bottom: runBottom, x: rx, right: rRight, runs: [run] })
          } else {
            existing.top = Math.min(existing.top, runTop)
            existing.bottom = Math.max(existing.bottom, runBottom)
            existing.x = Math.min(existing.x, rx)
            existing.right = Math.max(existing.right, rRight)
            existing.runs.push(run)
          }
        }

        for (const row of rows) {
          row.runs.sort((a, b) => (a.x ?? 0) - (b.x ?? 0))
          // Also scan clustered segments on a row so multiple inline placeholders on one line resolve separately.
          let segText = ''
          let segLeft = 0
          let segRight = 0
          let segTop = 0
          let segBottom = 0
          const flushIfMatch = () => {
            const c = compactPdfText(segText)
            if (c.includes(labelCompact)) {
              candidates.push({
                pageNumber,
                pageWidthPt: viewport.width,
                pageHeightPt: viewport.height,
                x: segLeft,
                top: segTop,
                right: segRight,
                bottom: segBottom,
                rowTextCompact: c
              })
            }
            segText = ''
          }

          for (const run of row.runs) {
            const rx = run.x ?? 0
            const rRight = rx + (run.width ?? 0)
            if (!segText) {
              segText = run.text
              segLeft = rx
              segRight = rRight
              segTop = run.top
              segBottom = run.bottom
            } else {
              const gap = rx - segRight
              // Keep tight placeholder wording cohesive while breaking wide multi-placeholder inline gaps.
              if (gap > Math.max(24, run.height * 2.5)) {
                flushIfMatch()
                segText = run.text
                segLeft = rx
                segRight = rRight
                segTop = run.top
                segBottom = run.bottom
              } else {
                segText += run.text
                segLeft = Math.min(segLeft, rx)
                segRight = Math.max(segRight, rRight)
                segTop = Math.min(segTop, run.top)
                segBottom = Math.max(segBottom, run.bottom)
              }
            }
          }
          if (segText) flushIfMatch()
        }
      }

      const orderedItems = [...missingItems].sort((a, b) => a.index - b.index)
      const results: PdfMissingImageLocation[] = []
      const used = new Set<number>()

      for (let pos = 0; pos < orderedItems.length; pos += 1) {
        const item = orderedItems[pos]
        const altCompact = compactPdfText(item.alt || '')
        let chosenIdx = -1

        if (pos < candidates.length && !used.has(pos)) {
          const direct = candidates[pos]
          if (!altCompact || direct.rowTextCompact.includes(altCompact)) {
            chosenIdx = pos
          }
        }
        if (chosenIdx === -1) {
          chosenIdx = candidates.findIndex(
            (cand, idx) =>
              !used.has(idx) && (!altCompact || cand.rowTextCompact.includes(altCompact))
          )
        }
        if (chosenIdx === -1) {
          chosenIdx = candidates.findIndex((_, idx) => !used.has(idx))
        }
        if (chosenIdx === -1) continue

        used.add(chosenIdx)
        const cand = candidates[chosenIdx]
        const pw = Math.max(1, cand.pageWidthPt)
        const ph = Math.max(1, cand.pageHeightPt)
        const labelW = Math.max(24, cand.right - cand.x)
        const labelH = Math.max(12, cand.bottom - cand.top)
        const boxW = Math.min(pw, Math.max(labelW + 16, item.boxWidthPt ?? labelW + 16))
        const boxH = Math.min(ph, Math.max(labelH + 10, item.boxHeightPt ?? labelH + 10))
        const cx = (cand.x + cand.right) / 2
        const cy = (cand.top + cand.bottom) / 2
        const leftPt = Math.min(Math.max(0, cx - boxW / 2), Math.max(0, pw - boxW))
        const topPt = Math.min(Math.max(0, cy - boxH / 2), Math.max(0, ph - boxH))

        results.push({
          index: item.index,
          pageNumber: cand.pageNumber,
          leftRatio: leftPt / pw,
          topRatio: topPt / ph,
          widthRatio: boxW / pw,
          heightRatio: boxH / ph
        })
      }

      return results
    },
    async destroy() {
      await task.destroy()
    }
  }
}
