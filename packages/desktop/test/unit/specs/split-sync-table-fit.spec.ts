import { readFile } from 'node:fs/promises'
import { resolve } from 'node:path'
import { onBeforeUnmount, onMounted, ref, shallowRef, watch } from 'vue'
import { storeToRefs } from 'pinia'
import { compileScript, parse } from 'vue/compiler-sfc'
import ts from 'typescript'
import { afterEach, describe, expect, it, vi } from 'vitest'
import type { EditorHostPort } from '@/editor/EditorHostPort'
import {
  SPLIT_SCROLL_LOCK_MS,
  SplitScrollSyncLock,
  computeCm6ScrollAnchor,
  computeCm6ScrollTopForLine,
  computeWysiwygAnchorFromDom,
  computeWysiwygScrollTopForLine
} from '@/util/splitSync'
import splitSourcePaneVueRaw from '../../../src/renderer/src/components/editorWithTabs/SplitSourcePane.vue?raw'

const DESKTOP_ROOT = resolve(__dirname, '../../..')

const loadTableTools = async() => import('@/editor/inkivayaTableTools')

const stripImports = (content: string): string =>
  content
    .replace(/^\s*import\s+(?:type\s+)?\{[\s\S]*?\}\s+from\s+['"][^'"]+['"];?\s*\r?\n?/gm, '')
    .replace(/^\s*import\s+[\s\S]*?\s+from\s+['"][^'"]+['"];?\s*\r?\n?/gm, '')
    .replace(/^\s*import\s+['"][^'"]+['"];?\s*\r?\n?/gm, '')

describe('PR-F4: bidirectional source-line-anchor split sync & narrow-screen wide table fit', () => {
  afterEach(() => {
    document.body.replaceChildren()
    vi.restoreAllMocks()
  })

  it('aligns line 30 across a 2.5:1 nonlinear table layout without echo loops and handles edge inputs', () => {
    const TOTAL_LINES = 51
    const cmLineHeight = 20
    const cmOffsets: number[] = []
    for (let i = 0; i < TOTAL_LINES; i++) cmOffsets.push(i * cmLineHeight)

    const cmView = {
      state: {
        doc: {
          lines: TOTAL_LINES,
          line: (lineNo: number) => ({ from: (lineNo - 1) * 10 }),
          lineAt: (pos: number) => ({ number: Math.min(TOTAL_LINES, Math.floor(pos / 10) + 1) })
        }
      },
      lineBlockAt: (pos: number) => {
        const lineIdx = Math.min(TOTAL_LINES - 1, Math.floor(pos / 10))
        return { from: lineIdx * 10, top: cmOffsets[lineIdx], height: cmLineHeight }
      },
      lineBlockAtHeight: (height: number) => {
        const lineIdx = Math.max(0, Math.min(TOTAL_LINES - 1, Math.floor(height / cmLineHeight)))
        return { from: lineIdx * 10, top: cmOffsets[lineIdx], height: cmLineHeight }
      }
    }

    const wysiwygOffsets: number[] = [0]
    for (let i = 0; i < TOTAL_LINES; i++) {
      const h = (i >= 21 && i <= 25) ? 160 : (i >= 33 && i <= 36) ? 140 : 28
      wysiwygOffsets.push(wysiwygOffsets[i] + h)
    }

    const leftContainer = document.createElement('div')
    leftContainer.scrollTop = wysiwygOffsets[29]
    leftContainer.getBoundingClientRect = () => ({
      top: 0, bottom: 600, left: 0, right: 420, width: 420, height: 600, x: 0, y: 0, toJSON: () => ({})
    })
    const headingLine30 = document.createElement('h2')
    headingLine30.setAttribute('data-block-index', '29')
    headingLine30.setAttribute('data-block-kind', 'heading')
    headingLine30.textContent = '## 三、 发版文档调整规范'
    headingLine30.getBoundingClientRect = () => ({
      top: 0, bottom: 36, left: 0, right: 420, width: 420, height: 36, x: 0, y: 0, toJSON: () => ({})
    })
    leftContainer.appendChild(headingLine30)

    const wysiwygAnchor = computeWysiwygAnchorFromDom(leftContainer)
    expect(wysiwygAnchor).not.toBeNull()
    expect(wysiwygAnchor!.topLine).toBe(30)

    const targetCmScrollTop = computeCm6ScrollTopForLine(cmView, wysiwygAnchor!.topLine, wysiwygAnchor!.lineFrac)
    expect(targetCmScrollTop).not.toBeNull()
    expect(Math.abs(targetCmScrollTop! - cmOffsets[29])).toBeLessThanOrEqual(cmLineHeight)

    const naiveRatio = SplitScrollSyncLock.computeScrollRatio(wysiwygOffsets[29], wysiwygOffsets[TOTAL_LINES], 600)
    const naiveCmTop = SplitScrollSyncLock.computeScrollTopFromRatio(naiveRatio, TOTAL_LINES * cmLineHeight, 600)
    expect(Math.abs(naiveCmTop - cmOffsets[29])).toBeGreaterThan(cmLineHeight)

    const cmAnchor = computeCm6ScrollAnchor(cmView, cmOffsets[29])
    expect(cmAnchor).not.toBeNull()
    expect(cmAnchor!.topLine).toBe(30)
    const mockHost = {
      surface: {
        getBlockOffset: (idx: number) => wysiwygOffsets[idx] ?? null
      }
    }
    const targetWysiwygTop = computeWysiwygScrollTopForLine(leftContainer, cmAnchor!.topLine, cmAnchor!.lineFrac, mockHost)
    expect(targetWysiwygTop).not.toBeNull()
    expect(Math.abs(targetWysiwygTop! - wysiwygOffsets[29])).toBeLessThanOrEqual(36)

    // Edge cases: empty container / null host / null view
    expect(computeWysiwygAnchorFromDom(document.createElement('div'))).toBeNull()
    expect(computeCm6ScrollAnchor(null, 0)).toBeNull()
    expect(computeCm6ScrollTopForLine(null, 10, 0)).toBeNull()
    expect(computeWysiwygScrollTopForLine(document.createElement('div'), 10, 0, null)).toBeNull()

    // Echo lock prevents ping-pong feedback within 120ms
    const lock = new SplitScrollSyncLock(true, SPLIT_SCROLL_LOCK_MS)
    expect(lock.acquire('primary', 1000)).toBe(true)
    expect(lock.acquire('secondary', 1040)).toBe(false)
    expect(lock.acquire('secondary', 1125)).toBe(true)
  })

  it('exercises SplitSourcePane.vue scroll anchor emission, scrollToLine, and external sync guard', () => {
    const { descriptor } = parse(splitSourcePaneVueRaw)
    const compiled = compileScript(descriptor, { id: 'split-source-pane-test' })
    const js = ts.transpileModule(stripImports(compiled.content), {
      compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2020 }
    }).outputText

    const listenerRef: { onChange: ((instance: unknown) => void) | null } = { onChange: null }
    let cmDoc = '# Title\n\nBody'
    const mockView = {
      state: {
        doc: {
          lines: 10,
          line: (lineNo: number) => ({ from: (lineNo - 1) * 10 }),
          lineAt: (pos: number) => ({ number: Math.min(10, Math.floor(pos / 10) + 1) })
        }
      },
      lineBlockAt: (pos: number) => {
        const idx = Math.floor(pos / 10)
        return { from: idx * 10, top: idx * 20, height: 20 }
      },
      lineBlockAtHeight: (h: number) => {
        const idx = Math.max(0, Math.min(9, Math.floor(h / 20)))
        return { from: idx * 10, top: idx * 20, height: 20 }
      }
    }
    const syncValueWithoutHistory = vi.fn((next: string) => { cmDoc = next })
    const fakeCm = {
      view: mockView,
      getValue: () => cmDoc,
      setValue: vi.fn((next: string) => { cmDoc = next }),
      syncValueWithoutHistory,
      setOption: vi.fn(),
      destroy: vi.fn(),
      on: vi.fn((ev: string, cb: (instance: unknown) => void) => {
        if (ev === 'change') listenerRef.onChange = cb
      })
    }

    const hooks: { mounted: (() => void) | null; unmount: (() => void) | null } = { mounted: null, unmount: null }
    const emitted: Array<{ event: string; payload: unknown }> = []
    let exposed: {
      scrollToLine: (line: number, frac?: number) => void
      setScrollRatio: (ratio: number) => void
      applySyncedMarkdown: (next: string) => void
    } | null = null

    // eslint-disable-next-line no-new-func
    const factory = new Function(
      '__deps',
      'exports',
      'module',
      `const { _defineComponent, onBeforeUnmount, onMounted, ref, shallowRef, watch, storeToRefs, codeMirror, setTextDirection, usePreferencesStore, SplitScrollSyncLock, computeCm6ScrollAnchor, computeCm6ScrollTopForLine } = __deps
      ${js}
      return module.exports`
    )
    const mod = { exports: {} as Record<string, unknown> }
    factory(
      {
        _defineComponent: (c: unknown) => c,
        onBeforeUnmount: (fn: () => void) => { hooks.unmount = fn },
        onMounted: (fn: () => void) => { hooks.mounted = fn },
        ref,
        shallowRef,
        watch,
        storeToRefs,
        codeMirror: () => fakeCm,
        setTextDirection: vi.fn(),
        usePreferencesStore: () => ({ tabSize: ref(2) }),
        SplitScrollSyncLock,
        computeCm6ScrollAnchor,
        computeCm6ScrollTopForLine
      },
      mod.exports,
      mod
    )

    const comp = mod.exports.default as {
      setup: (
        props: { markdown: string; readOnly: boolean; textDirection: string; tabId: string },
        ctx: { emit: (ev: string, p: unknown) => void; expose: (obj: typeof exposed) => void }
      ) => { containerRef: { value: HTMLDivElement | null }; handleScroll: () => void }
    }
    const bindings = comp.setup(
      { markdown: cmDoc, readOnly: false, textDirection: 'ltr', tabId: 'tab-1' },
      {
        emit: (event, payload) => emitted.push({ event, payload }),
        expose: (obj) => { exposed = obj }
      }
    )

    const el = document.createElement('div')
    Object.defineProperty(el, 'scrollHeight', { value: 600, configurable: true })
    Object.defineProperty(el, 'clientHeight', { value: 200, configurable: true })
    el.scrollTop = 60
    bindings.containerRef.value = el
    hooks.mounted?.()

    // Scroll emits line anchor (60 / 20 = line index 3 => topLine 4)
    bindings.handleScroll()
    expect(emitted.at(-1)).toEqual({
      event: 'scroll',
      payload: {
        scrollTop: 60,
        scrollHeight: 600,
        clientHeight: 200,
        topLine: 4,
        lineFrac: 0
      }
    })

    // scrollToLine moves el.scrollTop deterministically
    exposed!.scrollToLine(6, 0.5)
    expect(el.scrollTop).toBe(110)

    // applySyncedMarkdown updates via syncValueWithoutHistory and suppresses echo edit emission
    emitted.length = 0
    exposed!.applySyncedMarkdown('# Updated')
    expect(syncValueWithoutHistory).toHaveBeenCalledWith('# Updated')
    expect(emitted.filter((e) => e.event === 'edit')).toHaveLength(0)

    // User-driven change emits edit
    cmDoc = '# User Edit'
    listenerRef.onChange?.(fakeCm)
    expect(emitted.at(-1)).toEqual({ event: 'edit', payload: '# User Edit' })

    hooks.unmount?.()
    expect(fakeCm.destroy).toHaveBeenCalledTimes(1)
  })

  it('enforces min-width: 72px on table cells and drops data-table-fit="full" when container shrinks 900px -> 420px', async() => {
    const inkivayaSurfaceCssRaw = await readFile(
      resolve(DESKTOP_ROOT, 'src/renderer/src/assets/styles/inkivayaSurface.css'),
      'utf8'
    )
    expect(inkivayaSurfaceCssRaw).toMatch(/table\.mu-table\s+th,\s*[\s\S]*?table\.mu-table\s+td\s*\{[^}]*min-width:\s*72px/m)

    const { attachInkivayaTableTools } = await loadTableTools()
    const origRO = globalThis.ResizeObserver
    let resizeCb: (() => void) | null = null
    class MockResizeObserver {
      constructor(cb: () => void) {
        resizeCb = cb
      }

      observe() {}
      unobserve() {}
      disconnect() {}
    }
    globalThis.ResizeObserver = MockResizeObserver as unknown as typeof ResizeObserver

    try {
      let containerWidth = 900
      const container = document.createElement('div')
      container.className = 'mu-editor editor-component'
      Object.defineProperty(container, 'clientWidth', { get: () => containerWidth })

      const table = document.createElement('table')
      table.className = 'mu-table'
      table.setAttribute('data-block-index', '33')
      table.setAttribute('data-block-kind', 'table')
      table.setAttribute('data-table-group-end', '36')
      const row = document.createElement('tr')
      for (const header of ['业务服务名称', 'GitLab 仓库地址', '分支 / Tag 名', '是否已完成安全扫描', '备注']) {
        const td = document.createElement('td')
        td.textContent = header
        row.appendChild(td)
      }
      table.appendChild(row)
      Object.defineProperty(table, 'scrollWidth', { get: () => 560 })
      table.getBoundingClientRect = () => ({
        top: 0,
        bottom: 120,
        left: 0,
        right: table.getAttribute('data-table-fit') === 'full' ? containerWidth : 560,
        width: table.getAttribute('data-table-fit') === 'full' ? containerWidth : 560,
        height: 120,
        x: 0,
        y: 0,
        toJSON: () => ({})
      })
      container.appendChild(table)
      document.body.appendChild(container)

      const host = {
        kernel: 'inkivaya',
        captureSnapshot: () => ({ docVersion: 1, toUtf8Chunks: function * () {}, toMarkdownString: () => '', release: () => {} }),
        replaceContent: () => {},
        on: () => () => {}
      } as unknown as EditorHostPort

      const handle = attachInkivayaTableTools({
        container,
        host,
        getEngine: () => null,
        isReadOnly: () => false,
        confirmTableOverwrite: async() => true
      })

      await new Promise((resolve) => setTimeout(resolve, 20))
      expect(table.getAttribute('data-table-fit')).toBe('full')

      containerWidth = 420
      expect(resizeCb).not.toBeNull()
      resizeCb!()
      await new Promise((resolve) => setTimeout(resolve, 20))
      expect(table.getAttribute('data-table-fit')).toBeNull()

      handle.dispose()
    } finally {
      globalThis.ResizeObserver = origRO
    }
  })
})
