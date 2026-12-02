import { describe, expect, it, vi } from 'vitest'
import {
  PdfPreviewSession,
  type PdfDocumentLike,
  type PdfPreviewSessionDeps
} from '@/services/pdfPreviewSession'

/**
 * P5 on a blocked layout: the product requires the *previous* preview to stay
 * on screen for reference, with a warning and saving disabled. The checked
 * artifact is measured before it replaces anything, so a broken page never
 * becomes what the user is looking at — and the first generation, which has no
 * previous preview, shows the warning with nothing to show behind it.
 */

const BYTES = new Uint8Array([0x25, 0x50, 0x44, 0x46])
const KEY = { documentVersion: 'd1', settingsVersion: 's1', resourceVersion: 'r1' }
const GUARD = { pattern: '第 %page% / %total% 页', footerTexts: ['内部资料'] }

const line = (text: string, top: number, bottom: number) => ({
  text,
  top,
  bottom,
  height: bottom - top
})

const CLEAN = [
  line('正文最后一行', 700, 710),
  line('内部资料', 780, 790),
  line('第 1 / 3 页', 815, 820)
]
const COLLIDING = [
  line('正文压到页脚', 783, 793),
  line('内部资料', 780, 790),
  line('第 1 / 3 页', 815, 820)
]

interface Harness {
  session: PdfPreviewSession
  release: ReturnType<typeof vi.fn>
  documents: PdfDocumentLike[]
  queueDocument(lines: ReturnType<typeof line>[] | 'no-collect' | 'throws', numPages?: number): void
}

const createHarness = (): Harness => {
  const documents: PdfDocumentLike[] = []
  const release = vi.fn()
  let pending: Array<{ lines: ReturnType<typeof line>[] | 'no-collect' | 'throws', numPages: number }> = []
  let seq = 0

  const deps: PdfPreviewSessionDeps = {
    generate: async() => {
      seq += 1
      return { ok: true, previewId: 'preview-' + seq, byteLength: BYTES.length }
    },
    read: async() => BYTES,
    save: async() => ({ ok: true, status: 'saved', filePath: '/tmp/x.pdf', byteLength: BYTES.length }),
    cancel: () => undefined,
    release,
    openDocument: async() => {
      const spec = pending.shift()
      if (!spec) throw new Error('no document queued')
      const doc: PdfDocumentLike = {
        numPages: spec.numPages,
        destroy: vi.fn(async() => undefined),
        renderPage: async() => undefined
      }
      if (spec.lines === 'throws') {
        doc.collectLines = async() => {
          throw new Error('text extraction failed')
        }
      } else if (spec.lines !== 'no-collect') {
        const items = spec.lines
        doc.collectLines = async() => ({ pageHeightPt: 842.88, items })
      }
      documents.push(doc)
      return doc
    }
  }

  return {
    session: new PdfPreviewSession(deps),
    release,
    documents,
    queueDocument(lines, numPages = 3) {
      pending = [...pending, { lines, numPages }]
    }
  }
}

const request = (harness: Harness, guard?: typeof GUARD) =>
  harness.session.requestPreview({
    html: '<html></html>',
    versions: KEY,
    layoutGuard: guard
  })

describe('P5 blocked layout keeps the previous preview', () => {
  it('adopts a clean artifact', async() => {
    const h = createHarness()
    h.queueDocument(CLEAN)
    await request(h, GUARD)
    expect(h.session.state.status).toBe('ready')
    expect(h.session.state.pageCount).toBe(3)
    expect(h.session.state.layoutProblem).toBeNull()
  })

  it('keeps the previous preview and blocks saving when the new page collides', async() => {
    const h = createHarness()
    h.queueDocument(CLEAN)
    await request(h, GUARD)
    const firstPreviewId = h.session.state.previewId

    h.queueDocument(COLLIDING)
    await request(h, GUARD)

    // The old preview is still what the user sees; saving stays disabled.
    expect(h.session.state.status).toBe('stale')
    expect(h.session.state.previewId).toBe(firstPreviewId)
    expect(h.session.state.pageCount).toBe(3)
    expect(h.session.state.layoutProblem).toBe('footer-overlaps-body')
    // The rejected artifact is released instead of being kept around.
    expect(h.release).toHaveBeenCalledWith('preview-2')
    await expect(h.session.save({ defaultPath: '/tmp/x.pdf' })).resolves.toBe('blocked')
  })

  it('survives the first generation having nothing to keep', async() => {
    const h = createHarness()
    h.queueDocument(COLLIDING)
    await request(h, GUARD)
    expect(h.session.state.status).toBe('failed')
    expect(h.session.state.pageCount).toBe(0)
    expect(h.session.state.layoutProblem).toBe('footer-overlaps-body')
    await expect(h.session.save({ defaultPath: '/tmp/x.pdf' })).resolves.toBe('blocked')
  })

  it('recovers after the layout is fixed', async() => {
    const h = createHarness()
    h.queueDocument(COLLIDING)
    await request(h, GUARD)
    expect(h.session.state.status).toBe('failed')

    h.queueDocument(CLEAN)
    await request(h, GUARD)
    expect(h.session.state.status).toBe('ready')
    expect(h.session.state.layoutProblem).toBeNull()
    expect(h.session.state.pageCount).toBe(3)
  })

  it('treats a missing or failing text extractor as unsafe', async() => {
    const h = createHarness()
    h.queueDocument(CLEAN, 3)
    await request(h, GUARD)
    const firstPreviewId = h.session.state.previewId

    h.queueDocument('no-collect')
    await request(h, GUARD)
    expect(h.session.state.layoutProblem).toBe('extraction-unavailable')
    expect(h.session.state.previewId).toBe(firstPreviewId)
    expect(h.session.state.status).toBe('stale')

    h.queueDocument('throws')
    await request(h, GUARD)
    expect(h.session.state.layoutProblem).toBe('extraction-unavailable')
  })

  it('does not keep a stale preview when nothing was checked', async() => {
    const h = createHarness()
    h.queueDocument(CLEAN)
    await request(h) // page numbers off: no guard, no check
    expect(h.session.state.status).toBe('ready')
    expect(h.session.state.layoutProblem).toBeNull()
  })
})
