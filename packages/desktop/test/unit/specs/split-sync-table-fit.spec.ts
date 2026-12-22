import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { afterEach, describe, expect, it, vi } from 'vitest'
import type { EditorHostPort } from '@/editor/EditorHostPort'
import {
  SPLIT_SCROLL_LOCK_MS,
  SplitScrollSyncLock
} from '@/util/splitSync'

const DESKTOP_ROOT = resolve(__dirname, '../../..')

const loadSplitSync = async() => import('@/util/splitSync')
const loadTableTools = async() => import('@/editor/inkivayaTableTools')

describe('PR-F4: bidirectional source-line-anchor split sync & narrow-screen wide table fit', () => {
  afterEach(() => {
    document.body.replaceChildren()
    vi.restoreAllMocks()
  })

  it('aligns line 30 (## 三、 发版文档调整规范) across a 2.5:1 nonlinear table layout without echo loops', async() => {
    const mod = await loadSplitSync() as unknown as {
      computeCm6ScrollAnchor?: (view: unknown, scrollTop: number) => { topLine: number; lineFrac: number }
      computeCm6ScrollTopForLine?: (view: unknown, topLine: number, lineFrac?: number) => number
      computeWysiwygAnchorFromDom?: (container: HTMLElement) => { topLine: number; lineFrac: number } | null
      computeWysiwygScrollTopForLine?: (
        container: HTMLElement,
        topLine: number,
        lineFrac: number,
        host?: { surface?: { getBlockOffset?: (index: number) => number | null } } | null
      ) => number | null
    }

    expect(typeof mod.computeCm6ScrollAnchor).toBe('function')
    expect(typeof mod.computeCm6ScrollTopForLine).toBe('function')
    expect(typeof mod.computeWysiwygAnchorFromDom).toBe('function')
    expect(typeof mod.computeWysiwygScrollTopForLine).toBe('function')

    // 51-line document matching 关于调整生产环境发版流程的通知.md:
    // Source CM6: lines 1..29 = 20px each (580px), line 30 = 20px, total = 1020px (uniform 20px)
    // WYSIWYG: nonlinear 2.5:1 table expansion on lines 22..26 (each row ~150px, total top to line 30 = 1450px, doc total = 2550px)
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

    // Nonlinear WYSIWYG block offsets (0-based blockIndex = lineNo - 1)
    const wysiwygOffsets: number[] = [0]
    for (let i = 0; i < TOTAL_LINES; i++) {
      const h = (i >= 21 && i <= 25) ? 160 : (i >= 33 && i <= 36) ? 140 : 28
      wysiwygOffsets.push(wysiwygOffsets[i] + h)
    }

    // Left container scrolled so blockIndex 29 (1-based line 30: ## 三、 发版文档调整规范) sits at top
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

    const wysiwygAnchor = mod.computeWysiwygAnchorFromDom!(leftContainer)
    expect(wysiwygAnchor).not.toBeNull()
    expect(wysiwygAnchor!.topLine).toBe(30)

    // WYSIWYG -> Source: must align line 30 (580px) within <= 1 line height (20px)
    const targetCmScrollTop = mod.computeCm6ScrollTopForLine!(cmView, wysiwygAnchor!.topLine, wysiwygAnchor!.lineFrac)
    expect(Math.abs(targetCmScrollTop - cmOffsets[29])).toBeLessThanOrEqual(cmLineHeight)

    // Verify naive ratio mapping would have been badly skewed (> 1 line off!)
    const naiveRatio = SplitScrollSyncLock.computeScrollRatio(wysiwygOffsets[29], wysiwygOffsets[TOTAL_LINES], 600)
    const naiveCmTop = SplitScrollSyncLock.computeScrollTopFromRatio(naiveRatio, TOTAL_LINES * cmLineHeight, 600)
    expect(Math.abs(naiveCmTop - cmOffsets[29])).toBeGreaterThan(cmLineHeight)

    // Source -> WYSIWYG: right scrolled to line 30 maps back to wysiwygOffsets[29] within <= 1 line height
    const cmAnchor = mod.computeCm6ScrollAnchor!(cmView, cmOffsets[29])
    expect(cmAnchor.topLine).toBe(30)
    const mockHost = {
      surface: {
        getBlockOffset: (idx: number) => wysiwygOffsets[idx] ?? null
      }
    }
    const targetWysiwygTop = mod.computeWysiwygScrollTopForLine!(leftContainer, cmAnchor.topLine, cmAnchor.lineFrac, mockHost)
    expect(targetWysiwygTop).not.toBeNull()
    expect(Math.abs(targetWysiwygTop! - wysiwygOffsets[29])).toBeLessThanOrEqual(36)

    // Echo lock prevents ping-pong feedback within 120ms
    const lock = new SplitScrollSyncLock(true, SPLIT_SCROLL_LOCK_MS)
    expect(lock.acquire('primary', 1000)).toBe(true)
    expect(lock.acquire('secondary', 1040)).toBe(false)
    expect(lock.acquire('secondary', 1125)).toBe(true)
  })

  it('wires source-line-anchor sync across SplitSourcePane, splitDocumentPane, editorWithTabs/index.vue, and editor.vue', () => {
    const splitSource = readFileSync(
      resolve(DESKTOP_ROOT, 'src/renderer/src/components/editorWithTabs/SplitSourcePane.vue'),
      'utf8'
    )
    const splitDocPane = readFileSync(
      resolve(DESKTOP_ROOT, 'src/renderer/src/components/editorWithTabs/splitDocumentPane.vue'),
      'utf8'
    )
    const indexVue = readFileSync(
      resolve(DESKTOP_ROOT, 'src/renderer/src/components/editorWithTabs/index.vue'),
      'utf8'
    )
    const editorVue = readFileSync(
      resolve(DESKTOP_ROOT, 'src/renderer/src/components/editorWithTabs/editor.vue'),
      'utf8'
    )

    expect(splitSource).toContain('scrollToLine')
    expect(splitSource).toContain('computeCm6ScrollAnchor')
    expect(splitDocPane).toContain('scrollSourceToLine')
    expect(indexVue).toContain('scrollSourceToLine')
    expect(editorVue).toContain("bus.emit('split-wysiwyg-scroll'")
    expect(editorVue).toContain('computeWysiwygScrollTopForLine')
  })

  it('enforces min-width: 72px on table cells and drops data-table-fit="full" when container shrinks 900px -> 420px', async() => {
    const css = readFileSync(
      resolve(DESKTOP_ROOT, 'src/renderer/src/assets/styles/inkivayaSurface.css'),
      'utf8'
    )
    expect(css).toMatch(/table\.mu-table\s+th,\s*[\s\S]*?table\.mu-table\s+td\s*\{[^}]*min-width:\s*72px/m)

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
      // 5 columns with min-width protection have natural scrollWidth 560px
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

      // Flush initial rAF fit at 900px: 560 <= 901 -> full fit enabled
      await new Promise((resolve) => setTimeout(resolve, 20))
      expect(table.getAttribute('data-table-fit')).toBe('full')

      // Shrink container to 420px (split pane opened): ResizeObserver triggers revert to overflow-x: auto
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
