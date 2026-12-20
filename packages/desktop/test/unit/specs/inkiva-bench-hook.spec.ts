import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { afterEach, describe, expect, it, vi } from 'vitest'

vi.mock('electron', () => ({
  ipcMain: { handle: vi.fn() }
}))
import { INKIVA_BENCH_CHANNELS } from '../../../src/shared/types/inkivaBench'
import {
  isInkivaBenchModeEnabled,
  registerInkivaBenchHandlers,
  resolveValidatedFixturePath
} from '../../../src/main/ipc/inkivaBench'
import {
  attachInkivaBenchHook,
  isRendererBenchModeEnabled
} from '../../../src/renderer/src/editor/inkivaBenchHook'
import { InkivayaHostAdapter } from '../../../src/renderer/src/editor/InkivayaHostAdapter'
import { MuyaHostAdapter } from '../../../src/renderer/src/editor/MuyaHostAdapter'

describe('INKIVA_BENCH_MODE main IPC and path traversal guard', () => {
  const tempDirs: string[] = []

  const makeTempDir = (): string => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'inkiva-bench-test-'))
    tempDirs.push(dir)
    return dir
  }

  afterEach(() => {
    for (const dir of tempDirs.splice(0)) {
      fs.rmSync(dir, { recursive: true, force: true })
    }
  })

  it('enables bench mode strictly when INKIVA_BENCH_MODE === "1"', () => {
    expect(isInkivaBenchModeEnabled({})).toBe(false)
    expect(isInkivaBenchModeEnabled({ INKIVA_BENCH_MODE: '' })).toBe(false)
    expect(isInkivaBenchModeEnabled({ INKIVA_BENCH_MODE: '0' })).toBe(false)
    expect(isInkivaBenchModeEnabled({ INKIVA_BENCH_MODE: 'true' })).toBe(false)
    expect(isInkivaBenchModeEnabled({ INKIVA_BENCH_MODE: '1' })).toBe(true)
  })

  it('registers zero IPC handlers when INKIVA_BENCH_MODE is disabled', () => {
    const handle = vi.fn()
    registerInkivaBenchHandlers({ handle }, { INKIVA_BENCH_MODE: '0' })
    registerInkivaBenchHandlers({ handle }, {})
    expect(handle).not.toHaveBeenCalled()
  })

  it('registers readFixture IPC handler only when enabled and enforces fixturesDir boundary', async() => {
    const root = makeTempDir()
    const sibling = makeTempDir()
    const nested = path.join(root, 'fixture-8tab-mixed')
    fs.mkdirSync(nested)

    const validFile = path.join(nested, 'tab-01.md')
    fs.writeFileSync(validFile, '# 标题\n正文内容', 'utf8')

    const outsideFile = path.join(sibling, 'secret.md')
    fs.writeFileSync(outsideFile, 'top-secret', 'utf8')

    const symlinkEscape = path.join(root, 'escape.md')
    fs.symlinkSync(outsideFile, symlinkEscape)

    const handlers = new Map<string, (_event: unknown, arg: string) => Promise<string>>()
    const handle = vi.fn((channel: string, listener: (_event: unknown, arg: string) => Promise<string>) => {
      handlers.set(channel, listener)
    })

    registerInkivaBenchHandlers(
      { handle },
      { INKIVA_BENCH_MODE: '1', INKIVA_BENCH_FIXTURES_DIR: root }
    )

    expect(handle).toHaveBeenCalledTimes(1)
    expect(handle).toHaveBeenCalledWith(INKIVA_BENCH_CHANNELS.readFixture, expect.any(Function))

    const handler = handlers.get(INKIVA_BENCH_CHANNELS.readFixture)
    expect(handler).toBeDefined()
    if (!handler) throw new Error('expected readFixture handler')
    expect(await handler({}, validFile)).toBe('# 标题\n正文内容')

    await expect(handler({}, path.join(root, '../', path.basename(sibling), 'secret.md'))).rejects.toThrow()
    await expect(handler({}, outsideFile)).rejects.toThrow()
    await expect(handler({}, symlinkEscape)).rejects.toThrow()
    await expect(handler({}, root)).rejects.toThrow()
    await expect(handler({}, 'relative/tab-01.md')).rejects.toThrow()
    await expect(handler({}, `${validFile}\0.md`)).rejects.toThrow()
  })

  it('rejects prefix-spoofed sibling directories and missing fixturesDir', async() => {
    const base = makeTempDir()
    const fixturesDir = path.join(base, 'fixtures')
    const evilDir = path.join(base, 'fixtures-evil')
    fs.mkdirSync(fixturesDir)
    fs.mkdirSync(evilDir)
    const evilFile = path.join(evilDir, 'pwn.md')
    fs.writeFileSync(evilFile, 'nope', 'utf8')

    await expect(resolveValidatedFixturePath(evilFile, fixturesDir)).rejects.toThrow()
    await expect(resolveValidatedFixturePath(evilFile, '')).rejects.toThrow()
    await expect(resolveValidatedFixturePath(evilFile, undefined)).rejects.toThrow()
  })
})

describe('window.__INKIVA_BENCH__ renderer hook', () => {
  const createFakeContainer = () => {
    const attrs = new Map<string, string>()
    const children: unknown[] = []
    const makeEl = (tag: string): Record<string, unknown> => {
      const elAttrs = new Map<string, string>()
      const elChildren: Array<Record<string, unknown>> = []
      const el: Record<string, unknown> = {
        tagName: tag.toUpperCase(),
        childNodes: elChildren,
        ownerDocument: null,
        setAttribute: (k: string, v: string) => elAttrs.set(k, String(v)),
        getAttribute: (k: string) => elAttrs.get(k) ?? null,
        removeAttribute: (k: string) => elAttrs.delete(k),
        appendChild: (node: Record<string, unknown>) => {
          elChildren.push(node)
          return node
        },
        insertBefore: (node: Record<string, unknown>, ref: Record<string, unknown> | null) => {
          const idx = ref ? elChildren.indexOf(ref) : -1
          if (idx >= 0) elChildren.splice(idx, 0, node)
          else elChildren.push(node)
          return node
        },
        removeChild: (node: Record<string, unknown>) => {
          const idx = elChildren.indexOf(node)
          if (idx >= 0) elChildren.splice(idx, 1)
          return node
        },
        focus: vi.fn(),
        blur: vi.fn(),
        get firstChild() {
          return elChildren[0] ?? null
        },
        get textContent() {
          return elChildren.map((c) => String(c.data ?? c.textContent ?? '')).join('')
        }
      }
      return el
    }

    const doc = {
      createElement: (tag: string) => makeEl(tag),
      createTextNode: (text: string) => {
        const node = {
          data: text,
          get textContent() {
            return node.data
          },
          replaceData: (offset: number, count: number, replacement: string) => {
            node.data = node.data.slice(0, offset) + replacement + node.data.slice(offset + count)
          }
        }
        return node
      }
    }

    const container = {
      ownerDocument: doc,
      clientHeight: 600,
      scrollTop: 0,
      scrollHeight: 2400,
      childNodes: children,
      get childElementCount() {
        return children.length
      },
      get firstChild() {
        return children[0] ?? null
      },
      setAttribute: (k: string, v: string) => attrs.set(k, String(v)),
      getAttribute: (k: string) => attrs.get(k) ?? null,
      removeAttribute: (k: string) => attrs.delete(k),
      appendChild: (node: unknown) => {
        children.push(node)
        return node
      },
      insertBefore: (node: unknown, ref: unknown) => {
        const idx = ref ? children.indexOf(ref) : -1
        if (idx >= 0) children.splice(idx, 0, node)
        else children.push(node)
        return node
      },
      removeChild: (node: unknown) => {
        const idx = children.indexOf(node)
        if (idx >= 0) children.splice(idx, 1)
        return node
      },
      addEventListener: vi.fn(),
      removeEventListener: vi.fn(),
      querySelector: (selector: string) => {
        const match = /^\[data-block-index="(\d+)"\]$/.exec(selector)
        if (!match) return null
        const target = match[1]
        return (
          (children as Array<Record<string, unknown>>).find(
            (c) => typeof c.getAttribute === 'function' && (c.getAttribute as (k: string) => string | null)('data-block-index') === target
          ) ?? null
        )
      },
      querySelectorAll: () => children,
      focus: vi.fn(),
      blur: vi.fn()
    }
    return container as unknown as HTMLElement
  }

  it('keeps window.__INKIVA_BENCH__ undefined when bench mode is disabled', () => {
    const win = {
      electron: { process: { env: {} } }
    } as unknown as Window & Record<string, unknown>

    expect(isRendererBenchModeEnabled(win)).toBe(false)
    const host = new InkivayaHostAdapter()
    const container = createFakeContainer()
    const dispose = attachInkivaBenchHook({
      win,
      host,
      container
    })
    expect(win.__INKIVA_BENCH__).toBeUndefined()
    dispose()
    expect(win.__INKIVA_BENCH__).toBeUndefined()
  })

  it('supports all G1-G7 hook methods on real InkivayaHostAdapter and cleans up on dispose', async() => {
    const fixtures = new Map<string, string>([
      ['/fixtures/tab-0.md', '# 标题零\n\n第一段中文架构测试文本用于压测。\n\n第二段结束。'],
      ['/fixtures/tab-1.md', '# 标题一\n\n另一个标签页的中文内容。']
    ])
    const win = {
      electron: { process: { env: { INKIVA_BENCH_MODE: '1' } } },
      __inkivaBenchIpc: {
        readFixture: vi.fn(async(absPath: string) => {
          const val = fixtures.get(absPath)
          if (val === undefined) throw new Error('missing fixture')
          return val
        })
      },
      requestAnimationFrame: (cb: (ts: number) => void) => {
        cb(performance.now() + 16)
        return 1
      },
      getSelection: () => null
    } as unknown as Window & Record<string, unknown>

    const container = createFakeContainer()
    const host = new InkivayaHostAdapter()
    host.mount(container, '', {})

    const dispose = attachInkivaBenchHook({ win, host, container })
    const bench = win.__INKIVA_BENCH__ as {
      readFixture: (p: string) => Promise<string>
      openAndMeasureEditable: (md: string) => Promise<{ editableMs: number; firstScreenMs?: number }>
      focusBlock: (idx: number, off?: number) => Promise<{ focused: boolean; blockId?: string; actualOffset?: number }>
      measureTypingKeystroke: (text: string) => Promise<{ inputToCommitMs: number; totalMs?: number }>
      getActiveBlockSnapshot: () => Promise<{ blockId?: string; text: string; caretUtf16Offset: number; composing?: boolean } | null>
      switchTabAndMeasure: (tabIdx: number, path?: string) => Promise<{ switchMs: number }>
      triggerSaveSnapshotAndMeasure: () => Promise<{ mainThreadMs: number; savedMarkdown?: string }>
      searchInDocumentAndMeasure: (query: string) => Promise<{ firstHitMs: number; matchCount?: number }>
      scrollSweepAndMeasure: (samples: number) => Promise<{ fpsSamples?: number[]; minFps?: number; blankFrameCount?: number; outlineDriftCount?: number }>
      sampleMemoryMb: () => Promise<{ heapDelta500kMb: number; coldTabMb: number }>
    }

    expect(bench).toBeDefined()
    const md0 = await bench.readFixture('/fixtures/tab-0.md')
    expect(md0).toContain('标题零')

    const openRes = await bench.openAndMeasureEditable(md0)
    expect(openRes.editableMs).toBeGreaterThanOrEqual(0)

    const focusRes = await bench.focusBlock(2, 2)
    expect(focusRes.focused).toBe(true)
    expect(focusRes.actualOffset).toBe(2)

    const typeRes = await bench.measureTypingKeystroke('测')
    expect(typeRes.inputToCommitMs).toBeGreaterThanOrEqual(0)

    const snapAfter = await bench.getActiveBlockSnapshot()
    expect(snapAfter?.text).toContain('第一测段')
    expect(snapAfter?.caretUtf16Offset).toBe(3)
    expect(snapAfter?.composing).toBe(false)

    const saveRes = await bench.triggerSaveSnapshotAndMeasure()
    expect(saveRes.mainThreadMs).toBeGreaterThanOrEqual(0)
    expect(saveRes.savedMarkdown).toContain('第一测段')

    const searchRes = await bench.searchInDocumentAndMeasure('架构')
    expect(searchRes.firstHitMs).toBeGreaterThanOrEqual(0)
    expect(searchRes.matchCount).toBeGreaterThanOrEqual(1)

    const switchRes = await bench.switchTabAndMeasure(1, '/fixtures/tab-1.md')
    expect(switchRes.switchMs).toBeGreaterThanOrEqual(0)
    const switchBack = await bench.switchTabAndMeasure(0, '/fixtures/tab-0.md')
    expect(switchBack.switchMs).toBeGreaterThanOrEqual(0)

    const scrollRes = await bench.scrollSweepAndMeasure(4)
    expect(scrollRes.fpsSamples?.length).toBeGreaterThanOrEqual(2)
    expect(scrollRes.blankFrameCount).toBe(0)

    const memRes = await bench.sampleMemoryMb()
    expect(memRes.heapDelta500kMb).toBeGreaterThanOrEqual(0)
    expect(memRes.coldTabMb).toBeGreaterThanOrEqual(0)

    dispose()
    expect(win.__INKIVA_BENCH__).toBeUndefined()
  })

  it('supports MuyaHostAdapter via the same minimal hook contract', async() => {
    let md = '# 标题\n\nMuya 原始段落文本'
    const mockMuya = {
      editor: { scrollPage: { revealBlock: () => true, getBlockOffset: () => 0, isWindowed: () => false, prepareForNavigation: () => {} } },
      getMarkdown: () => md,
      setContent: (next: string) => {
        md = next
      },
      search: (q: string) => ({
        index: 0,
        matches: md.includes(q) ? [{ start: 0, end: q.length, match: q }] : []
      }),
      find: () => ({ index: 0, matches: [] }),
      destroy: () => {}
    }

    const container = createFakeContainer()
    const blockEl = container.ownerDocument.createElement('p')
    blockEl.setAttribute('data-block-id', 'muya-1')
    blockEl.setAttribute('data-block-index', '0')
    blockEl.appendChild(container.ownerDocument.createTextNode('Muya 原始段落文本'))
    container.appendChild(blockEl)

    const host = MuyaHostAdapter.adoptMountedInstance(mockMuya, container)
    const win = {
      electron: { process: { env: { INKIVA_BENCH_MODE: '1' } } },
      __inkivaBenchIpc: { readFixture: vi.fn(async() => md) },
      requestAnimationFrame: (cb: (ts: number) => void) => {
        cb(performance.now() + 16)
        return 1
      },
      getSelection: () => null
    } as unknown as Window & Record<string, unknown>

    const dispose = attachInkivaBenchHook({ win, host, container })
    const bench = win.__INKIVA_BENCH__ as {
      openAndMeasureEditable: (text: string) => Promise<{ editableMs: number }>
      focusBlock: (idx: number, off?: number) => Promise<{ focused: boolean; blockId?: string; actualOffset?: number }>
      triggerSaveSnapshotAndMeasure: () => Promise<{ mainThreadMs: number; savedMarkdown?: string }>
      searchInDocumentAndMeasure: (query: string) => Promise<{ firstHitMs: number; matchCount?: number }>
      getActiveBlockSnapshot: () => Promise<{ blockId?: string; text: string; caretUtf16Offset: number } | null>
    }

    expect((await bench.openAndMeasureEditable('# 新标题\n\n段落')).editableMs).toBeGreaterThanOrEqual(0)
    expect((await bench.triggerSaveSnapshotAndMeasure()).savedMarkdown).toBe('# 新标题\n\n段落')
    expect((await bench.searchInDocumentAndMeasure('段落')).matchCount).toBe(1)
    const focusRes = await bench.focusBlock(0, 5)
    expect(focusRes.focused).toBe(true)
    const snap = await bench.getActiveBlockSnapshot()
    expect(snap?.text).toContain('Muya')

    dispose()
    expect(win.__INKIVA_BENCH__).toBeUndefined()
  })

  it('Fix 1: adopts muya.domNode over detached origin element and focuses .mu-container contenteditable blocks without data-block-index', async() => {
    const detachedOrigin = createFakeContainer()
    const realDomNode = createFakeContainer()
    const muContainer = realDomNode.ownerDocument.createElement('div')
    muContainer.setAttribute('class', 'mu-container')
    const pEl = realDomNode.ownerDocument.createElement('p')
    const editableSpan = realDomNode.ownerDocument.createElement('span')
    editableSpan.setAttribute('class', 'mu-content')
    editableSpan.setAttribute('contenteditable', 'true')
    editableSpan.appendChild(realDomNode.ownerDocument.createTextNode('Muya 真实块文本'))
    pEl.appendChild(editableSpan)
    muContainer.appendChild(pEl)
    realDomNode.appendChild(muContainer)

    // Simulate real querySelector/querySelectorAll matching `.mu-container [contenteditable="true"]`
    const realQueryAll = (selector: string): unknown[] => {
      if (selector.includes('.mu-container [contenteditable="true"]')) {
        return [editableSpan]
      }
      if (selector.includes('[data-block-id]')) {
        return [pEl]
      }
      return []
    }
    ;(realDomNode as unknown as { querySelector: (s: string) => unknown }).querySelector = () => null
    ;(realDomNode as unknown as { querySelectorAll: (s: string) => unknown[] }).querySelectorAll = realQueryAll

    const mockMuya = {
      domNode: realDomNode,
      editor: { scrollPage: { revealBlock: () => true, getBlockOffset: () => 0, isWindowed: () => false, prepareForNavigation: () => {} } },
      getMarkdown: () => 'Muya 真实块文本',
      setContent: () => {},
      search: () => ({ index: 0, matches: [] }),
      find: () => ({ index: 0, matches: [] }),
      destroy: () => {}
    }

    const host = MuyaHostAdapter.adoptMountedInstance(mockMuya, detachedOrigin)
    expect(realDomNode.getAttribute('data-inkiva-editor-root')).toBe('true')
    expect(realDomNode.getAttribute('data-inkiva-kernel')).toBe('muya')
    expect(detachedOrigin.getAttribute('data-inkiva-editor-root')).toBeNull()

    const win = {
      electron: { process: { env: { INKIVA_BENCH_MODE: '1' } } },
      __inkivaBenchIpc: { readFixture: vi.fn(async() => '') },
      requestAnimationFrame: (cb: (ts: number) => void) => {
        cb(performance.now() + 16)
        return 1
      },
      getSelection: () => null
    } as unknown as Window & Record<string, unknown>

    const dispose = attachInkivaBenchHook({ win, host, container: detachedOrigin })
    const bench = win.__INKIVA_BENCH__ as {
      focusBlock: (idx: number, off?: number) => Promise<{ focused: boolean; blockId?: string; actualOffset?: number }>
      scrollSweepAndMeasure: (samples: number) => Promise<{ blankFrameCount?: number; fpsSamples?: number[] }>
    }

    const focusRes = await bench.focusBlock(0, 2)
    expect(focusRes.focused).toBe(true)
    expect(editableSpan.focus).toHaveBeenCalled()

    const scrollRes = await bench.scrollSweepAndMeasure(4)
    expect(scrollRes.blankFrameCount).toBe(0)
    dispose()
  })

  it('Fix 2: runs 2 warmup rAF frames before timing scrollSweepAndMeasure so cold start does not pollute minFps', async() => {
    const timestamps = [0, 120, 240, 256.6, 273.2, 289.8, 306.4, 323.0, 339.6, 356.2]
    let callIdx = 0
    const win = {
      electron: { process: { env: { INKIVA_BENCH_MODE: '1' } } },
      __inkivaBenchIpc: { readFixture: vi.fn(async() => '') },
      requestAnimationFrame: (cb: (ts: number) => void) => {
        const ts = timestamps[Math.min(callIdx, timestamps.length - 1)]
        callIdx += 1
        cb(ts)
        return callIdx
      },
      getSelection: () => null
    } as unknown as Window & Record<string, unknown>

    const container = createFakeContainer()
    const host = new InkivayaHostAdapter()
    host.mount(container, '# 标题\n\n段落一\n\n段落二', {})

    const dispose = attachInkivaBenchHook({ win, host, container })
    const bench = win.__INKIVA_BENCH__ as {
      scrollSweepAndMeasure: (samples: number) => Promise<{ fpsSamples?: number[]; minFps?: number }>
    }
    const res = await bench.scrollSweepAndMeasure(4)
    expect(callIdx).toBe(10)
    expect(res.fpsSamples).toHaveLength(4)
    expect(res.minFps).toBeGreaterThanOrEqual(58)
    dispose()
  })

  it('G6-fix: uses kernel model as sole truth in getActiveBlockSnapshot() and focuses container rather than child block', async() => {
    const container = createFakeContainer()
    const doc = container.ownerDocument as unknown as Record<string, unknown>
    doc.activeElement = null
    doc.createRange = () => {
      let endOff = 0
      return {
        setStart: () => {},
        collapse: () => {},
        selectNodeContents: () => {},
        setEnd: (_node: unknown, off: number) => {
          endOff = off
        },
        toString: () => 'x'.repeat(endOff)
      }
    }
    ;(container as unknown as { focus: () => void }).focus = vi.fn(() => {
      doc.activeElement = container
    })

    let fakeDomCaret = 0
    const win = {
      electron: { process: { env: { INKIVA_BENCH_MODE: '1' } } },
      __inkivaBenchIpc: { readFixture: vi.fn(async() => '') },
      requestAnimationFrame: (cb: (ts: number) => void) => {
        cb(performance.now() + 16)
        return 1
      },
      getSelection: () => ({
        rangeCount: 1,
        getRangeAt: () => ({ startContainer: container.firstChild, startOffset: fakeDomCaret }),
        removeAllRanges: vi.fn(),
        addRange: vi.fn()
      }),
      document: doc
    } as unknown as Window & Record<string, unknown>

    const host = new InkivayaHostAdapter()
    host.mount(container, '# 标题\n\n第一段模型文本。\n\n第三段。', {})

    const dispose = attachInkivaBenchHook({ win, host, container })
    const bench = win.__INKIVA_BENCH__ as {
      focusBlock: (idx: number, off?: number) => Promise<{ focused: boolean; blockId?: string; actualOffset?: number }>
      getActiveBlockSnapshot: () => Promise<{
        blockId?: string
        text: string
        caretUtf16Offset: number
        domText?: string
        domCaretUtf16Offset?: number | null
        modelDomTextSynced?: boolean
        activeElementIsEditorRoot?: boolean
      } | null>
    }

    const focusRes = await bench.focusBlock(2, 3)
    expect(focusRes.focused).toBe(true)
    expect(focusRes.actualOffset).toBe(3)
    expect(container.focus).toHaveBeenCalledTimes(1)
    expect(doc.activeElement).toBe(container)
    expect(host.getInkivayaEditor()?.getSelection()?.focus).toEqual({ blockIndex: 2, utf16Offset: 3 })

    // Simulate DOM text and DOM selection drifting ahead of the kernel model
    const blockEl = container.querySelector('[data-block-index="2"]') as HTMLElement & { contains?: (n: unknown) => boolean }
    blockEl.contains = () => true
    expect(blockEl.focus).not.toHaveBeenCalled()
    if (blockEl.firstChild && 'replaceData' in blockEl.firstChild) {
      ;(blockEl.firstChild as unknown as Text).replaceData(0, 0, 'UNSYNCED')
    }
    fakeDomCaret = 9

    const snap = await bench.getActiveBlockSnapshot()
    expect(snap?.text).toBe('第一段模型文本。')
    expect(snap?.caretUtf16Offset).toBe(3)
    expect(snap?.domText).toBe('UNSYNCED第一段模型文本。')
    expect(snap?.domCaretUtf16Offset).toBe(9)
    expect(snap?.modelDomTextSynced).toBe(false)
    expect(snap?.activeElementIsEditorRoot).toBe(true)

    dispose()
  })

  it('G4-fix: computes 4-frame sliding window FPS from samples+3 intervals to suppress split BeginFrame phase jitter while catching real slow/dropped frames', async() => {
    const runSweep = async(timestamps: number[], samples: number) => {
      let idx = 0
      const win = {
        electron: { process: { env: { INKIVA_BENCH_MODE: '1' } } },
        __inkivaBenchIpc: { readFixture: vi.fn(async() => '') },
        requestAnimationFrame: (cb: (ts: number) => void) => {
          const ts = timestamps[Math.min(idx, timestamps.length - 1)]
          idx += 1
          cb(ts)
          return idx
        },
        getSelection: () => null
      } as unknown as Window & Record<string, unknown>
      const container = createFakeContainer()
      const host = new InkivayaHostAdapter()
      host.mount(container, '# 标题\n\n段落一\n\n段落二', {})
      const dispose = attachInkivaBenchHook({ win, host, container })
      const bench = win.__INKIVA_BENCH__ as {
        scrollSweepAndMeasure: (n: number) => Promise<{
          fpsSamples?: number[]
          window2Fps?: number[]
          window4Fps?: number[]
          minFps?: number
          rawMinFps?: number
          avgFps?: number
          consecutiveSlowFramePairs?: number
          hardSpikeFrameCount?: number
        }>
      }
      const res = await bench.scrollSweepAndMeasure(samples)
      dispose()
      return { res, calls: idx }
    }

    // 2 warmup + 1 anchor + 7 timed intervals (dts: 14.7, 16.6, 18.7, 16.6, 14.9, 16.7, 18.5)
    // Mirrors real macOS Display-Asleep BeginFrame jitter where short/long frames are separated by a normal 16.6ms frame.
    const splitJitter = await runSweep([0, 100, 200, 214.7, 231.3, 250.0, 266.6, 281.5, 298.2, 316.7], 4)
    expect(splitJitter.calls).toBe(10)
    expect(splitJitter.res.window4Fps).toHaveLength(4)
    expect(splitJitter.res.fpsSamples).toEqual(splitJitter.res.window4Fps)
    expect(splitJitter.res.minFps).toBeGreaterThanOrEqual(58)
    expect(splitJitter.res.rawMinFps).toBeLessThan(58)
    expect(splitJitter.res.avgFps).toBeGreaterThan(59)
    expect(splitJitter.res.consecutiveSlowFramePairs).toBe(0)
    expect(splitJitter.res.hardSpikeFrameCount).toBe(0)

    // Real single slow frame (22.0ms) MUST still drop window4Fps below 58 fps!
    const realSlow = await runSweep([0, 100, 200, 216.6, 238.6, 255.2, 271.8, 288.4, 305.0, 321.6], 4)
    expect(realSlow.res.minFps).toBeLessThan(58)

    // Consecutive slow frame pair: dts = [16.6, 18.0, 18.0, 16.6, 16.6, 16.6, 16.6]
    const slowPair = await runSweep([0, 100, 200, 216.6, 234.6, 252.6, 269.2, 285.8, 302.4, 319.0], 4)
    expect(slowPair.res.consecutiveSlowFramePairs).toBe(1)

    // Single hard spike frame (> 25.0ms): dts = [16.6, 26.0, 16.6, 16.6, 16.6, 16.6, 16.6]
    const spike = await runSweep([0, 100, 200, 216.6, 242.6, 259.2, 275.8, 292.4, 309.0, 325.6], 4)
    expect(spike.res.hardSpikeFrameCount).toBe(1)
  })

  it('G6-fix: validates TR table-row cells strictly against Markdown pipe-delimited model text', async() => {
    const doc = document
    const container = doc.createElement('div')
    const table = doc.createElement('table')
    const tbody = doc.createElement('tbody')
    const tr = doc.createElement('tr')
    tr.setAttribute('data-block-index', '0')
    tr.setAttribute('data-block-id', 'row-0')
    const td0 = doc.createElement('td')
    td0.textContent = 'Col A'
    const td1 = doc.createElement('td')
    td1.textContent = 'x|y'
    const td2 = doc.createElement('td')
    td2.textContent = '中文测试'
    tr.append(td0, td1, td2)
    tbody.appendChild(tr)
    table.appendChild(tbody)
    container.appendChild(table)
    doc.body.appendChild(container)

    let modelRowText = '| Col A | x\\|y | 中文测试 |'
    const fakeEditor = {
      focusBlock: () => ({ focused: true, blockId: 'row-0', actualOffset: 0 }),
      getBlockText: () => ({ id: 'row-0', text: modelRowText }),
      getSelection: () => ({ focus: { utf16Offset: 4 } })
    }
    const fakeHost = {
      kernel: 'inkivaya',
      getInkivayaEditor: () => fakeEditor,
      surface: { revealBlock: () => true, getBlockOffset: () => 0, isWindowed: () => false, prepareForNavigation: () => {} },
      getTOC: () => []
    } as unknown as InkivayaHostAdapter

    const win = {
      electron: { process: { env: { INKIVA_BENCH_MODE: '1' } } },
      __inkivaBenchIpc: { readFixture: vi.fn(async() => '') },
      getSelection: () => null,
      document: doc
    } as unknown as Window & Record<string, unknown>

    const dispose = attachInkivaBenchHook({ win, host: fakeHost, container })
    const bench = win.__INKIVA_BENCH__ as {
      focusBlock: (idx: number, off?: number) => Promise<{ focused: boolean }>
      getActiveBlockSnapshot: () => Promise<{ modelDomTextSynced?: boolean; domText?: string; text: string } | null>
    }
    expect((await bench.focusBlock(0, 0)).focused).toBe(true)

    // Exact per-cell match (with escaped pipe \| in markdown) MUST sync === true
    const matched = await bench.getActiveBlockSnapshot()
    expect(matched?.domText).not.toBe(matched?.text)
    expect(matched?.modelDomTextSynced).toBe(true)

    // Single dropped character in any cell MUST sync === false
    td2.textContent = '中文测'
    expect((await bench.getActiveBlockSnapshot())?.modelDomTextSynced).toBe(false)

    // Restoring text but mismatching cell count MUST sync === false
    td2.textContent = '中文测试'
    modelRowText = '| Col A | x\\|y | 中文测试 | extra |'
    expect((await bench.getActiveBlockSnapshot())?.modelDomTextSynced).toBe(false)

    dispose()
    container.remove()
  })
})
