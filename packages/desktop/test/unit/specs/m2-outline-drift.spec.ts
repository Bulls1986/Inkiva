// @vitest-environment jsdom
import fs from 'node:fs'
import path from 'node:path'
import { describe, expect, it, vi } from 'vitest'
import {
  BlockKind,
  InkivayaEditor,
  OutlineIndex,
  type ActiveOutlineHeading,
  type DomElementLike,
  type DomFactoryLike
} from '@inkiva/inkivaya'
import { InkivayaHostAdapter } from '../../../src/renderer/src/editor/InkivayaHostAdapter'
import { attachInkivaBenchHook } from '../../../src/renderer/src/editor/inkivaBenchHook'

function createBrowserFactory(): DomFactoryLike {
  return {
    createElement: (tag: string) => document.createElement(tag) as unknown as DomElementLike,
    createTextNode: (text: string) => document.createTextNode(text) as unknown as ReturnType<DomFactoryLike['createTextNode']>
  }
}

function buildLongHeadingDoc(headingCount: number, parasPerSection = 3): string {
  const parts: string[] = []
  for (let i = 0; i < headingCount; i++) {
    const level = (i % 3) + 1
    const hashes = '#'.repeat(level)
    parts.push(`${hashes} Section ${i} Heading`)
    for (let p = 0; p < parasPerSection; p++) {
      parts.push(`Body paragraph ${p} under section ${i} with stable content.`)
    }
  }
  return parts.join('\n')
}

function createBenchWindow(
  overrides: Partial<{
    requestAnimationFrame: (cb: (ts: number) => void) => number
  }> = {}
) {
  let ts = 0
  return {
    electron: { process: { env: { INKIVA_BENCH_MODE: '1' } } },
    __inkivaBenchIpc: { readFixture: vi.fn(async() => '') },
    requestAnimationFrame:
      overrides.requestAnimationFrame ??
      ((cb: (nextTs: number) => void) => {
        ts += 16.6
        cb(ts)
        return Math.round(ts)
      }),
    getSelection: () => null,
    document
  } as unknown as Window & Record<string, unknown>
}

describe('M2-Stream B: OutlineIndex O(log H) lookup & InkivayaEditor outline API', () => {
  it('tracks 220+ headings with O(log H) findActiveHeadingAtY and incremental single-block updates', () => {
    const md = buildLongHeadingDoc(220, 4)
    const editor = new InkivayaEditor()
    const container = document.createElement('div')
    Object.defineProperty(container, 'clientHeight', { value: 600, configurable: true })
    editor.mount(container as unknown as DomElementLike, md, {
      factory: createBrowserFactory(),
      viewportHeight: 600
    })

    const outline = editor.getOutlineSnapshot()
    expect(outline.length).toBe(220)
    expect(outline[0].content).toBe('Section 0 Heading')
    expect(outline[0].slug).toBe('section-0-heading')
    expect(outline[219].content).toBe('Section 219 Heading')

    // At y = 0, heading 0 should be active
    const atTop = editor.getActiveHeadingAtY(0)
    expect(atTop).not.toBeNull()
    expect(atTop!.blockIndex).toBe(outline[0].blockIndex)
    expect(atTop!.slug).toBe('section-0-heading')

    // Jump to heading #150 offset -> exact match
    const h150Offset = editor.surface.getBlockOffset(outline[150].blockIndex)!
    expect(h150Offset).toBeGreaterThan(0)
    const at150 = editor.getActiveHeadingAtY(h150Offset)
    expect(at150?.blockIndex).toBe(outline[150].blockIndex)
    expect(at150?.slug).toBe(outline[150].slug)

    // 1px before heading #150 -> still heading #149
    const before150 = editor.getActiveHeadingAtY(h150Offset - 2)
    expect(before150?.blockIndex).toBe(outline[149].blockIndex)

    // Beyond the last heading -> stays on last heading
    const atBottom = editor.getActiveHeadingAtY(9_999_999)
    expect(atBottom?.blockIndex).toBe(outline[219].blockIndex)

    // Verify onOutlineChange fires on heading edit and does NOT fire on body paragraph edit
    const listener = vi.fn()
    const dispose = editor.onOutlineChange(listener)

    editor.replaceBlockText(outline[0].blockIndex + 1, 'Edited body paragraph without changing outline')
    expect(listener).not.toHaveBeenCalled()

    editor.replaceBlockText(outline[1].blockIndex, '## Renamed Section One')
    expect(listener).toHaveBeenCalledTimes(1)
    const nextOutline = editor.getOutlineSnapshot()
    expect(nextOutline[1].content).toBe('Renamed Section One')
    expect(nextOutline[1].slug).toBe('renamed-section-one')
    expect(nextOutline[1].lvl).toBe(2)

    dispose()
    editor.replaceBlockText(outline[2].blockIndex, '### Renamed Section Two')
    expect(listener).toHaveBeenCalledTimes(1)

    // Direct sanity check on exported OutlineIndex class
    expect(typeof OutlineIndex).toBe('function')
    expect(BlockKind.Heading).toBe(2)
    editor.destroy()
  })

  it('forwards getOutlineSnapshot, getActiveHeadingAtY, and onOutlineChange through InkivayaHostAdapter', () => {
    const container = document.createElement('div')
    Object.defineProperty(container, 'clientHeight', { value: 600, configurable: true })
    const host = new InkivayaHostAdapter()
    host.mount(container, buildLongHeadingDoc(12, 2), {})

    const snapshot = host.getOutlineSnapshot()
    expect(snapshot).toHaveLength(12)
    expect(host.getTOC()).toEqual(snapshot)

    const h5Offset = host.surface.getBlockOffset(snapshot[5].blockIndex)!
    const active = host.getActiveHeadingAtY(h5Offset)
    expect(active?.slug).toBe(snapshot[5].slug)
    expect(active?.blockIndex).toBe(snapshot[5].blockIndex)

    const listener = vi.fn()
    const dispose = host.onOutlineChange(listener)
    host.getInkivayaEditor()!.replaceBlockText(snapshot[0].blockIndex, '# Updated Root Heading')
    expect(listener).toHaveBeenCalledTimes(1)
    expect(host.getActiveHeadingAtY(0)?.slug).toBe('updated-root-heading')

    dispose()
    host.getInkivayaEditor()!.replaceBlockText(snapshot[1].blockIndex, '## Updated Second Heading')
    expect(listener).toHaveBeenCalledTimes(1)
    host.destroy()
  })
})

describe('M2-Stream B: real outlineDriftCount sampling (positive + fail-closed counterexamples)', () => {
  it('reports outlineDriftCount === 0 when outline tracks scroll position faithfully', async() => {
    const container = document.createElement('div')
    Object.defineProperty(container, 'clientHeight', { value: 400, configurable: true })
    Object.defineProperty(container, 'scrollHeight', { value: 4000, configurable: true })
    document.body.appendChild(container)

    const host = new InkivayaHostAdapter()
    host.mount(container, buildLongHeadingDoc(40, 3), {})
    const win = createBenchWindow()

    const dispose = attachInkivaBenchHook({
      win,
      host,
      container,
      getObservedActiveHeading: (scrollTop: number): ActiveOutlineHeading | null =>
        host.getActiveHeadingAtY(scrollTop)
    })

    const bench = (win as unknown as { __INKIVA_BENCH__: { scrollSweepAndMeasure: (n: number) => Promise<{ outlineDriftCount: number; blankFrameCount: number }> } }).__INKIVA_BENCH__
    const res = await bench.scrollSweepAndMeasure(8)
    expect(res.blankFrameCount).toBe(0)
    expect(res.outlineDriftCount).toBe(0)

    dispose()
    host.destroy()
    container.remove()
  })

  it('COUNTEREXAMPLE (Fail-Closed): detects outlineDriftCount >= 1 when 1 frame reports a mismatched outline heading', async() => {
    const container = document.createElement('div')
    Object.defineProperty(container, 'clientHeight', { value: 400, configurable: true })
    Object.defineProperty(container, 'scrollHeight', { value: 4000, configurable: true })
    document.body.appendChild(container)

    const host = new InkivayaHostAdapter()
    host.mount(container, buildLongHeadingDoc(40, 3), {})
    const win = createBenchWindow()
    let callCount = 0

    const dispose = attachInkivaBenchHook({
      win,
      host,
      container,
      getObservedActiveHeading: (scrollTop: number): ActiveOutlineHeading | null => {
        callCount += 1
        const expected = host.getActiveHeadingAtY(scrollTop)
        // Artificially inject exactly 1 frame of outline desync
        if (callCount === 2 && expected) {
          return {
            blockIndex: expected.blockIndex + 99,
            slug: 'wrong-drifted-heading',
            lvl: expected.lvl,
            offsetY: expected.offsetY
          }
        }
        return expected
      }
    })

    const bench = (win as unknown as { __INKIVA_BENCH__: { scrollSweepAndMeasure: (n: number) => Promise<{ outlineDriftCount: number }> } }).__INKIVA_BENCH__
    const res = await bench.scrollSweepAndMeasure(6)
    expect(res.outlineDriftCount).toBeGreaterThanOrEqual(1)
    expect(res.outlineDriftCount).toBe(1)

    dispose()
    host.destroy()
    container.remove()
  })

  it('COUNTEREXAMPLE (Fail-Closed): detects outlineDriftCount >= 1 when DOM data-active-toc-slug drifts from expected heading', async() => {
    const container = document.createElement('div')
    Object.defineProperty(container, 'clientHeight', { value: 400, configurable: true })
    Object.defineProperty(container, 'scrollHeight', { value: 4000, configurable: true })
    document.body.appendChild(container)

    const host = new InkivayaHostAdapter()
    host.mount(container, buildLongHeadingDoc(40, 3), {})
    const win = createBenchWindow()

    // Lock a stale slug attribute on the container to simulate a frozen TOC panel
    container.setAttribute('data-active-toc-slug', 'stale-frozen-heading')

    const dispose = attachInkivaBenchHook({ win, host, container })
    const bench = (win as unknown as { __INKIVA_BENCH__: { scrollSweepAndMeasure: (n: number) => Promise<{ outlineDriftCount: number }> } }).__INKIVA_BENCH__
    const res = await bench.scrollSweepAndMeasure(5)
    expect(res.outlineDriftCount).toBeGreaterThanOrEqual(1)

    dispose()
    host.destroy()
    container.remove()
  })

  it('does not report false drift when active heading is scrolled above the virtual overscan window', async() => {
    // 1 heading followed by 120 body paragraphs so active heading scrolls out of mounted DOM
    const lines = ['# Very Top Heading']
    for (let i = 0; i < 120; i++) {
      lines.push(`Filler paragraph line ${i} to push the heading out of the overscan window.`)
    }
    const container = document.createElement('div')
    Object.defineProperty(container, 'clientHeight', { value: 400, configurable: true })
    Object.defineProperty(container, 'scrollHeight', { value: 3100, configurable: true })
    document.body.appendChild(container)

    const host = new InkivayaHostAdapter()
    host.mount(container, lines.join('\n'), {})
    const win = createBenchWindow()

    const dispose = attachInkivaBenchHook({ win, host, container })
    const bench = (win as unknown as { __INKIVA_BENCH__: { scrollSweepAndMeasure: (n: number) => Promise<{ outlineDriftCount: number; blankFrameCount: number }> } }).__INKIVA_BENCH__
    const res = await bench.scrollSweepAndMeasure(6)
    expect(res.blankFrameCount).toBe(0)
    expect(res.outlineDriftCount).toBe(0)

    dispose()
    host.destroy()
    container.remove()
  })
})

describe('M2-Stream B: tocVirtualized.vue & toc.vue EditorHostPort wiring contract', () => {
  const sidebarDir = path.resolve(__dirname, '../../../src/renderer/src/components/sideBar')

  it('tocVirtualized.vue accepts editorHost prop and links getTOC / revealBlock bidirectionally', () => {
    const src = fs.readFileSync(path.join(sidebarDir, 'tocVirtualized.vue'), 'utf8')
    expect(src).toContain('EditorHostPort')
    expect(src).toContain('editorHost')
    expect(src).toContain('getTOC')
    expect(src).toContain('revealBlock')
  })

  it('toc.vue forwards editorHost to toc-virtualized and calls revealBlock on heading click', () => {
    const src = fs.readFileSync(path.join(sidebarDir, 'toc.vue'), 'utf8')
    expect(src).toContain('EditorHostPort')
    expect(src).toContain(':editor-host="editorHost"')
    expect(src).toContain('revealBlock')
  })
})
