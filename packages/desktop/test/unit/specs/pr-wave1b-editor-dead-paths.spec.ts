import { afterEach, describe, expect, it, vi } from 'vitest'
import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import {
  attachInkivayaImageTools,
  type InkivayaImageToolsHandle
} from '@/editor/inkivayaImageTools'
import * as inkivayaEditorCommands from '@/editor/inkivayaEditorCommands'
import type { EditorHostPort } from '@/editor/EditorHostPort'
import * as imageToolsMod from '@/editor/inkivayaImageTools'

const makeMockHost = (initialMd: string): {
  host: EditorHostPort & {
    getCursorOffset: () => { anchor: { line: number; ch: number }; focus: { line: number; ch: number } } | null
    setCursorByOffset: (cursor: { anchor: { line: number; ch: number }; focus: { line: number; ch: number } }) => boolean
    getSelectedText: () => string
  }
  getMarkdown: () => string
  getCursor: () => { anchor: { line: number; ch: number }; focus: { line: number; ch: number } } | null
  setCursor: (c: { anchor: { line: number; ch: number }; focus: { line: number; ch: number } } | null) => void
  setSelected: (s: string) => void
} => {
  let md = initialMd
  let cursor: { anchor: { line: number; ch: number }; focus: { line: number; ch: number } } | null = {
    anchor: { line: 0, ch: 0 },
    focus: { line: 0, ch: 0 }
  }
  let selected = ''
  const host = {
    kernel: 'inkivaya' as const,
    surface: {
      revealBlock: vi.fn(() => true),
      getBlockOffset: vi.fn(() => 0),
      isWindowed: vi.fn(() => true),
      prepareForNavigation: vi.fn()
    },
    mount: vi.fn(),
    attachTab: vi.fn(),
    detachTab: vi.fn(),
    destroy: vi.fn(),
    captureSnapshot: () => ({
      docVersion: 1,
      toUtf8Chunks: function * () {},
      toMarkdownString: () => md,
      release: () => {}
    }),
    setContent: vi.fn((next: string) => { md = next }),
    replaceContent: vi.fn((next: string) => { md = next }),
    undo: vi.fn(),
    redo: vi.fn(),
    focus: vi.fn(),
    blur: vi.fn(),
    hasFocus: vi.fn(() => true),
    selectAll: vi.fn(),
    search: vi.fn(),
    getTOC: vi.fn(() => []),
    setOptions: vi.fn(),
    on: vi.fn(() => () => {}),
    getCursorOffset: vi.fn(() => cursor),
    setCursorByOffset: vi.fn((next) => {
      cursor = next
      return true
    }),
    getSelectedText: vi.fn(() => selected)
  }
  return {
    host: host as unknown as ReturnType<typeof makeMockHost>['host'],
    getMarkdown: () => md,
    getCursor: () => cursor,
    setCursor: (c) => { cursor = c },
    setSelected: (s) => { selected = s }
  }
}

describe('Wave 1B: inkivayaImageTools.invalidateImageCache', () => {
  let handle: InkivayaImageToolsHandle | null = null

  afterEach(() => {
    handle?.dispose()
    handle = null
    document.body.innerHTML = ''
  })

  it('appends ?mucache=<v> only to local file:// URLs after invalidateImageCache() without mutating markdown', () => {
    const appendLocalImageCacheBust = (
      imageToolsMod as unknown as {
        appendLocalImageCacheBust?: (url: string | null, version: number) => string | null
      }
    ).appendLocalImageCacheBust
    expect(typeof appendLocalImageCacheBust).toBe('function')
    expect(appendLocalImageCacheBust?.('file:///tmp/photo.png', 0)).toBe('file:///tmp/photo.png')
    expect(appendLocalImageCacheBust?.('file:///tmp/photo.png', 1)).toBe('file:///tmp/photo.png?mucache=1')
    expect(appendLocalImageCacheBust?.('file:///tmp/photo.png?mucache=1', 2)).toBe('file:///tmp/photo.png?mucache=2')
    expect(appendLocalImageCacheBust?.('file:///tmp/photo.png?foo=bar#h', 3)).toBe('file:///tmp/photo.png?foo=bar&mucache=3#h')
    expect(appendLocalImageCacheBust?.('https://cdn.example.com/a.png', 2)).toBe('https://cdn.example.com/a.png')
    expect(appendLocalImageCacheBust?.('data:image/png;base64,AAA', 2)).toBe('data:image/png;base64,AAA')

    const initialMd = '![local](./photo.png)\n\n![remote](https://cdn.example.com/a.png)\n'
    const mock = makeMockHost(initialMd)
    const container = document.createElement('div')
    const pLocal = document.createElement('p')
    pLocal.className = 'mu-paragraph'
    pLocal.textContent = '![local](./photo.png)'
    const pRemote = document.createElement('p')
    pRemote.className = 'mu-paragraph'
    pRemote.textContent = '![remote](https://cdn.example.com/a.png)'
    container.append(pLocal, pRemote)
    document.body.appendChild(container)

    handle = attachInkivayaImageTools({
      container,
      host: mock.host,
      isReadOnly: () => false,
      getDirname: () => '/tmp/docs',
      isRemoteImageBlocked: () => false
    })

    const localBefore = pLocal.querySelector('img')?.getAttribute('src')
    const remoteBefore = pRemote.querySelector('img')?.getAttribute('src')
    const expectedBase = `inkiva-media://local?path=${encodeURIComponent('/tmp/docs/photo.png')}`
    expect(localBefore).toBe(expectedBase)
    expect(remoteBefore).toBe('https://cdn.example.com/a.png')

    expect(typeof handle.invalidateImageCache).toBe('function')
    handle.invalidateImageCache()
    expect(pLocal.querySelector('img')?.getAttribute('src')).toBe(`${expectedBase}&mucache=1`)
    expect(pRemote.querySelector('img')?.getAttribute('src')).toBe('https://cdn.example.com/a.png')
    expect(mock.getMarkdown()).toBe(initialMd)

    handle.invalidateImageCache()
    expect(pLocal.querySelector('img')?.getAttribute('src')).toBe(`${expectedBase}&mucache=2`)
    expect(mock.host.replaceContent).not.toHaveBeenCalled()
  })
})

describe('Wave 1B: inkivayaEditorCommands & editor.vue dead-path recovery', () => {
  it('supports frontmatter detection, paragraph insertion, spellcheck replace, image insert, inline completion, transform, and line navigation', () => {
    const cmds = inkivayaEditorCommands

    // Frontmatter detection
    expect(cmds.hasMarkdownFrontMatter('---\ntitle: hi\n---\n\nbody')).toBe(true)
    expect(cmds.hasMarkdownFrontMatter('+++\ntitle = "hi"\n+++\n\nbody')).toBe(true)
    expect(cmds.hasMarkdownFrontMatter(';;;\n{"title":"hi"}\n;;;\n\nbody')).toBe(true)
    expect(cmds.hasMarkdownFrontMatter('---\nno closing')).toBe(false)
    expect(cmds.hasMarkdownFrontMatter('# Title\n\n---\n')).toBe(false)

    // insertBlankParagraphAtLine (before / after, CRLF preserved, isolated both sides)
    const afterRes = cmds.insertBlankParagraphAtLine('line1\nline2', 0, 'after')
    expect(afterRes.markdown).toBe('line1\n\n\n\nline2')
    expect(afterRes.cursorLine).toBe(2)
    const beforeRes = cmds.insertBlankParagraphAtLine('line1\r\nline2', 1, 'before')
    expect(beforeRes.markdown).toBe('line1\r\n\r\n\r\n\r\nline2')
    expect(beforeRes.cursorLine).toBe(2)

    // replaceCurrentWordInMarkdown
    const spellRes = cmds.replaceCurrentWordInMarkdown('Hello teh world', 8, 'teh', 'the')
    expect(spellRes?.markdown).toBe('Hello the world')
    expect(spellRes?.nextOffset).toBe(9)

    // buildMarkdownImageInsert (CommonMark <...> when path contains spaces, (), or <>)
    const imgRes = cmds.buildMarkdownImageInsert('alpha beta', 5, '/tmp/my img.png')
    expect(imgRes.markdown).toBe('alpha![](</tmp/my img.png>) beta')
    expect(cmds.buildMarkdownImageInsert('', 0, 'image(1).png').markdown).toBe('![](<image(1).png>)')
    expect(cmds.buildMarkdownImageInsert('', 0, '截屏(2026).png').markdown).toBe('![](<截屏(2026).png>)')
    expect(cmds.buildMarkdownImageInsert('', 0, 'a<b>c.png').markdown).toBe('![](<a\\<b\\>c.png>)')
    expect(cmds.buildMarkdownImageInsert('', 0, '</tmp/my img.png>').markdown).toBe('![](</tmp/my img.png>)')

    // applyHostInlineReplacement (link / citation / snippet / latex)
    const mock = makeMockHost('See [@smi')
    mock.setCursor({ anchor: { line: 0, ch: 9 }, focus: { line: 0, ch: 9 } })
    const ok = cmds.applyHostInlineReplacement(mock.host, 4, 9, '[@smith2024]')
    expect(ok).toBe(true)
    expect(mock.getMarkdown()).toBe('See [@smith2024]')
    expect(mock.getCursor()).toEqual({ anchor: { line: 0, ch: 16 }, focus: { line: 0, ch: 16 } })

    // applyHostTransformSelectedText
    const txMock = makeMockHost('hello world')
    txMock.setCursor({ anchor: { line: 0, ch: 0 }, focus: { line: 0, ch: 5 } })
    txMock.setSelected('hello')
    const txOk = cmds.applyHostTransformSelectedText(txMock.host, (s) => s.toUpperCase())
    expect(txOk).toBe(true)
    expect(txMock.getMarkdown()).toBe('HELLO world')
    expect(txMock.getCursor()).toEqual({ anchor: { line: 0, ch: 0 }, focus: { line: 0, ch: 5 } })

    // navigateHostToLine (1-based -> 0-based + focus + revealBlock)
    const navMock = makeMockHost('l1\nl2\nl3')
    const expandAll = vi.fn()
    const navOk = cmds.navigateHostToLine(
      navMock.host,
      { line: 3, column: 2 },
      { hasCollapsedHeadings: () => true, expandAllHeadings: expandAll }
    )
    expect(navOk).toBe(true)
    expect(expandAll).toHaveBeenCalledTimes(1)
    expect(navMock.host.setCursorByOffset).toHaveBeenCalledWith({
      anchor: { line: 2, ch: 1 },
      focus: { line: 2, ch: 1 }
    })
    expect(navMock.host.focus).toHaveBeenCalledTimes(1)
  })

  it('wires all 3 bus events, spellcheckHideMarks, invalidateImageCache, and all editorHostPort fallbacks in editor.vue', () => {
    const editorVuePath = resolve(
      __dirname,
      '../../../src/renderer/src/components/editorWithTabs/editor.vue'
    )
    const src = readFileSync(editorVuePath, 'utf-8')

    // 3 recovered bus listeners via registerBusHandler
    expect(src).toContain("registerBusHandler('navigate-document-line'")
    expect(src).toContain("registerBusHandler('split-sync-to-wysiwyg'")
    expect(src).toContain("registerBusHandler('insertParagraph'")

    // spellcheckHideMarks CSS class toggle
    expect(src).toContain("classList.toggle('mu-hide-spelling-marks'")

    // invalidateImageCache calls inkivayaImageTools
    expect(src).toContain('inkivayaImageTools?.invalidateImageCache()')

    // closeImageLightbox restores focus to editorHostPort
    expect(src).toMatch(/closeImageLightbox[\s\S]{0,260}editorHostPort\.value\?\.focus\(\)/)

    // hasFrontMatter uses markdown check when editor.value is null
    expect(src).toContain('hasMarkdownFrontMatter(')
  })
})
