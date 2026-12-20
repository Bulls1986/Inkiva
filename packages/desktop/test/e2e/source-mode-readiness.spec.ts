import { expect, test } from '@playwright/test'
import type { ElectronApplication, Page } from 'playwright'
import * as fs from 'node:fs'
import {
  clearRendererErrors,
  clickMenuById,
  enterSourceMode,
  exitSourceMode,
  expectNoRendererErrors,
  launchWithMarkdown,
  sendIpcToRenderer,
  showSidebarPanel
} from './helpers'

// Merged from source-mode-readiness.spec.ts
test.describe('source mode readiness: core', () => {
  type SourcePosition = { line: number; ch: number }

  const sourceValue = (page: Page): Promise<string> =>
    page.evaluate(() => {
      const root = document.querySelector('.source-code .cm-editor') as
        | (Element & { cm6Adapter?: { getValue(): string } })
        | null
      if (!root?.cm6Adapter) throw new Error('CodeMirror source editor is unavailable')
      return root.cm6Adapter.getValue()
    })

  const ensureSourceSurface = async(page: Page, app: ElectronApplication): Promise<void> => {
    const already = await page.evaluate(() => !!document.querySelector('.source-code .cm-editor'))
    if (!already) await clickMenuById(app, 'sourceCodeModeMenuItem')
    await page.waitForSelector('.source-code .cm-editor', { state: 'attached', timeout: 60000 })
    await page.waitForFunction(
      () => {
        const cm = document.querySelector('.source-code .cm-editor') as
          | (Element & { cm6Adapter?: unknown })
          | null
        return !!cm?.cm6Adapter
      },
      null,
      { timeout: 60000 }
    )
  }

  const replaceSourceRange = (
    page: Page,
    text: string,
    from: SourcePosition,
    to?: SourcePosition
  ): Promise<void> =>
    page.evaluate(
      ({ text, from, to }) => {
        const root = document.querySelector('.source-code .cm-editor') as
          | (Element & {
            cm6Adapter?: {
              focus(): void
              replaceRange(text: string, from: SourcePosition, to?: SourcePosition): void
            }
          })
          | null
        if (!root?.cm6Adapter) throw new Error('CodeMirror source editor is unavailable')
        root.cm6Adapter.focus()
        root.cm6Adapter.replaceRange(text, from, to)
      },
      { text, from, to }
    )

  const setSourceValue = (page: Page, markdown: string): Promise<void> =>
    page.evaluate((value) => {
      const root = document.querySelector('.source-code .cm-editor') as
        | (Element & { cm6Adapter?: { setValue(value: string): void } })
        | null
      if (!root?.cm6Adapter) throw new Error('CodeMirror source editor is unavailable')
      root.cm6Adapter.setValue(value)
    }, markdown)

  const save = (app: ElectronApplication): Promise<void> =>
    sendIpcToRenderer(app, 'mt::editor-ask-file-save')

  const readDiskEventually = async(
    filePath: string,
    expected: string,
    timeout = 15000
  ): Promise<string> => {
    await expect
      .poll(() => (fs.existsSync(filePath) ? fs.readFileSync(filePath, 'utf8') : ''), { timeout })
      .toContain(expected)
    return fs.readFileSync(filePath, 'utf8')
  }

  const sourceSelectAll = (page: Page): Promise<string> =>
    page.evaluate(() => {
      const root = document.querySelector('.source-code .cm-editor') as
        | (Element & {
          cm6Adapter?: {
            focus(): void
            execCommand(name: string): void
            getSelection(): string
          }
        })
        | null
      if (!root?.cm6Adapter) throw new Error('CodeMirror source editor is unavailable')
      root.cm6Adapter.focus()
      root.cm6Adapter.execCommand('selectAll')
      return root.cm6Adapter.getSelection()
    })

  const buildSizedMarkdown = (targetBytes: number): string => {
    const lines: string[] = ['# SOURCE_READINESS_HEAD']
    let bytes = Buffer.byteLength(lines[0] + '\n', 'utf8')
    let index = 0
    while (bytes < targetBytes - 80) {
      const line =
        'line-' +
        index.toString().padStart(7, '0') +
        ' Source readiness 中文 🚀 payload'
      lines.push(line)
      bytes += Buffer.byteLength(line + '\n', 'utf8')
      index += 1
    }
    lines.push('SOURCE_READINESS_TAIL')
    return lines.join('\n') + '\n'
  }

  test.describe('CORRECTNESS-02 / Source Mode readiness', () => {
    test('P0 revision/save: immediate save persists the newest source revision', async() => {
      const launched = await launchWithMarkdown('# Base\n\nbody\n', {
        suppressErrorDialog: true
      })
      try {
        await clearRendererErrors(launched.app)
        await enterSourceMode(launched.page, launched.app)
        await replaceSourceRange(
          launched.page,
          ' IMMEDIATE_SAVE',
          { line: 0, ch: '# Base'.length }
        )

        // Deliberately do not wait for the source debounce.
        await save(launched.app)
        const disk = await readDiskEventually(launched.filePath, '# Base IMMEDIATE_SAVE')
        expect(disk).toContain('body')
        expect(await sourceValue(launched.page)).toBe(disk)
        await expectNoRendererErrors(launched.app)
      } finally {
        await launched.app.close()
      }
    })

    test('P0 mode switch: an immediate Source edit cannot be stale-overwritten', async() => {
      const launched = await launchWithMarkdown('# A\n\nbody\n', {
        suppressErrorDialog: true
      })
      try {
        await clearRendererErrors(launched.app)
        await enterSourceMode(launched.page, launched.app)
        await replaceSourceRange(
          launched.page,
          'B',
          { line: 0, ch: 2 },
          { line: 0, ch: 3 }
        )
        await exitSourceMode(launched.page, launched.app)
        await expect(launched.page.locator('.editor-component')).toContainText('B')
        await enterSourceMode(launched.page, launched.app)
        expect(await sourceValue(launched.page)).toBe('# B\n\nbody\n')
        await expectNoRendererErrors(launched.app)
      } finally {
        await launched.app.close()
      }
    })

    test('P0 consistency: 100 Source/WYSIWYG switches preserve exact Markdown', async() => {
      test.setTimeout(120000)
      const launched = await launchWithMarkdown('# Switch baseline\n\nbody\n', {
        suppressErrorDialog: true
      })
      try {
        await clearRendererErrors(launched.app)
        let expected = '# Switch baseline\n\nbody\n'
        for (let cycle = 1; cycle <= 100; cycle++) {
          await enterSourceMode(launched.page, launched.app)
          await expect(launched.page.locator('.source-code .cm-editor')).toHaveCount(1)
          if (cycle % 10 === 0) {
            const marker = 'cycle-' + String(cycle) + '\n'
            const lastLine = expected.split('\n').length - 1
            await replaceSourceRange(launched.page, marker, { line: lastLine, ch: 0 })
            expected += marker
          }
          expect(await sourceValue(launched.page)).toBe(expected)
          await exitSourceMode(launched.page, launched.app)
          await expect(launched.page.locator('.source-code .cm-editor')).toHaveCount(0)
        }
        await enterSourceMode(launched.page, launched.app)
        expect(await sourceValue(launched.page)).toBe(expected)
        await save(launched.app)
        expect(await readDiskEventually(launched.filePath, 'cycle-100')).toBe(expected)
        await expectNoRendererErrors(launched.app)
      } finally {
        await launched.app.close()
      }
    })

    test('P0 clipboard/full document: Select All and Copy address complete source', async() => {
      const markdown =
        Array.from(
          { length: 1400 },
          (_, index) => 'line ' + index + ' 中文 mixed 🚀 ' + 'x'.repeat(24)
        ).join('\n') + '\n'
      const launched = await launchWithMarkdown(markdown, {
        suppressErrorDialog: true
      })
      try {
        await clearRendererErrors(launched.app)
        await enterSourceMode(launched.page, launched.app)
        expect(await sourceSelectAll(launched.page)).toBe(markdown)

        const modifier = process.platform === 'darwin' ? 'Meta' : 'Control'
        await launched.page.keyboard.press(modifier + '+C')
        const clipboard = await launched.app.evaluate(({ clipboard }) => clipboard.readText())
        expect(clipboard).toBe(markdown)
        await expectNoRendererErrors(launched.app)
      } finally {
        await launched.app.close()
      }
    })

    test('P0 unsafe Markdown remains in Source and saves byte-for-byte', async() => {
      const fence = String.fromCharCode(96).repeat(3)
      const invalid = [
        '# Incomplete document',
        '',
        '**unclosed emphasis',
        '',
        '[unfinished link](',
        '',
        '![unfinished image](',
        '',
        '| bad | table |',
        '| --- |',
        '',
        fence + 'mermaid',
        'graph TD',
        '  A[开始] -->',
        '',
        '<div><span>unfinished html',
        '',
        fence + 'ts',
        'const incomplete = true'
      ].join('\n')
      const launched = await launchWithMarkdown('# baseline\n', {
        suppressErrorDialog: true
      })
      try {
        await clearRendererErrors(launched.app)
        await enterSourceMode(launched.page, launched.app)
        await setSourceValue(launched.page, invalid)
        expect(await sourceValue(launched.page)).toBe(invalid)

        await clickMenuById(launched.app, 'sourceCodeModeMenuItem')
        await expect(launched.page.locator('.source-code .cm-editor')).toHaveCount(1)
        expect(await sourceValue(launched.page)).toBe(invalid)

        await save(launched.app)
        const disk = await readDiskEventually(launched.filePath, 'unfinished html')
        expect(disk).toBe(invalid)
        await expectNoRendererErrors(launched.app)
      } finally {
        await launched.app.close()
      }
    })
  })

  for (const [label, bytes] of [
    ['50K', 50 * 1024],
    ['500K', 500 * 1024],
    ['1M', 1024 * 1024]
  ] as const) {
    test('CORRECTNESS-02 large Source ' + label + ': head/middle/tail save', async() => {
      test.setTimeout(label === '1M' ? 120000 : 60000)
      const initial = buildSizedMarkdown(bytes)
      const launched = await launchWithMarkdown(initial, {
        filename: 'source-readiness-' + label.toLowerCase() + '.md',
        suppressErrorDialog: true,
        waitForEditorTimeout: 60000
      })
      try {
        await clearRendererErrors(launched.app)
        await ensureSourceSurface(launched.page, launched.app)
        const source = await sourceValue(launched.page)
        expect(source).toBe(initial)

        const lines = source.split('\n')
        const middleLine = Math.floor((lines.length - 1) / 2)
        const tailLine = lines.length - 2
        await replaceSourceRange(launched.page, 'HEAD_EDIT ', { line: 0, ch: 0 })
        await replaceSourceRange(
          launched.page,
          ' MID_EDIT',
          { line: middleLine, ch: lines[middleLine].length }
        )
        await replaceSourceRange(
          launched.page,
          ' TAIL_EDIT',
          { line: tailLine, ch: lines[tailLine].length }
        )

        await save(launched.app)
        const disk = await readDiskEventually(launched.filePath, 'TAIL_EDIT', 30000)
        expect(disk.startsWith('HEAD_EDIT # SOURCE_READINESS_HEAD')).toBe(true)
        expect(disk).toContain(' MID_EDIT')
        expect(disk).toContain('SOURCE_READINESS_TAIL TAIL_EDIT')
        expect(Buffer.byteLength(disk, 'utf8')).toBeGreaterThan(bytes - 200)
        expect(await sourceValue(launched.page)).toBe(disk)
        await expectNoRendererErrors(launched.app)
      } finally {
        await launched.app.close()
      }
    })
  }
})

// Merged from source-mode-readiness-p1.spec.ts
test.describe('source mode readiness: P1', () => {
  type SourcePosition = { line: number; ch: number }

  const sourceValue = (page: Page): Promise<string> =>
    page.evaluate(() => {
      const root = document.querySelector('.source-code .cm-editor') as
        | (Element & { cm6Adapter?: { getValue(): string } })
        | null
      if (!root?.cm6Adapter) throw new Error('CodeMirror source editor is unavailable')
      return root.cm6Adapter.getValue()
    })

  const replaceSourceRange = (
    page: Page,
    text: string,
    from: SourcePosition,
    to?: SourcePosition
  ): Promise<void> =>
    page.evaluate(
      ({ text, from, to }) => {
        const root = document.querySelector('.source-code .cm-editor') as
          | (Element & {
            cm6Adapter?: {
              focus(): void
              replaceRange(text: string, from: SourcePosition, to?: SourcePosition): void
            }
          })
          | null
        if (!root?.cm6Adapter) throw new Error('CodeMirror source editor is unavailable')
        root.cm6Adapter.focus()
        root.cm6Adapter.replaceRange(text, from, to)
      },
      { text, from, to }
    )

  const setSourceValue = (page: Page, markdown: string): Promise<void> =>
    page.evaluate((value) => {
      const root = document.querySelector('.source-code .cm-editor') as
        | (Element & { cm6Adapter?: { setValue(value: string): void } })
        | null
      if (!root?.cm6Adapter) throw new Error('CodeMirror source editor is unavailable')
      root.cm6Adapter.setValue(value)
    }, markdown)

  const sourceCursor = (page: Page): Promise<{ anchor: SourcePosition; focus: SourcePosition }> =>
    page.evaluate(() => {
      const root = document.querySelector('.source-code .cm-editor') as
        | (Element & {
          cm6Adapter?: {
            getCursor(which: 'anchor' | 'focus'): SourcePosition
          }
        })
        | null
      if (!root?.cm6Adapter) throw new Error('CodeMirror source editor is unavailable')
      return {
        anchor: root.cm6Adapter.getCursor('anchor'),
        focus: root.cm6Adapter.getCursor('focus')
      }
    })

  test.describe('CORRECTNESS-02 / Source Mode P1 readiness', () => {
    test('Find follows the latest Source edit and the subsequent Source undo', async() => {
      const marker = 'SOURCE_FIND_LATEST_唯一🚀'
      const launched = await launchWithMarkdown('# Find\n\nbase text\n', {
        suppressErrorDialog: true
      })
      try {
        await clearRendererErrors(launched.app)
        await enterSourceMode(launched.page, launched.app)
        await replaceSourceRange(launched.page, '\n' + marker + '\n', { line: 2, ch: 9 })

        // Open Find immediately after the Source edit. The search UI delegates to
        // the hidden WYSIWYG editor, so this proves the current revision reaches
        // that search surface instead of searching a stale document.
        await sendIpcToRenderer(launched.app, 'mt::editor-edit-action', 'find')
        const input = launched.page.locator('.search-bar .search input')
        await expect(input).toBeVisible({ timeout: 5000 })
        await input.fill(marker)
        await expect(launched.page.locator('.search-bar .search-result'))
          .toContainText('1 / 1', { timeout: 10000 })
        await launched.page.keyboard.press('Escape')

        await sendIpcToRenderer(launched.app, 'mt::editor-edit-action', 'undo')
        await expect.poll(() => sourceValue(launched.page), { timeout: 5000 }).not.toContain(marker)

        await sendIpcToRenderer(launched.app, 'mt::editor-edit-action', 'find')
        await expect(input).toBeVisible({ timeout: 5000 })
        await input.fill(marker)
        await expect(launched.page.locator('.search-bar .search-result'))
          .toContainText('0 / 0', { timeout: 10000 })
        await launched.page.keyboard.press('Escape')
        await expectNoRendererErrors(launched.app)
      } finally {
        await launched.app.close()
      }
    })

    test('8 Source tabs keep independent buffers and undo never crosses documents', async() => {
      test.setTimeout(120000)
      const launched = await launchWithMarkdown('# TAB_0\n', { suppressErrorDialog: true })
      try {
        await clearRendererErrors(launched.app)
        await enterSourceMode(launched.page, launched.app)
        await replaceSourceRange(launched.page, '\nMARKER_0\n', { line: 1, ch: 0 })

        for (let index = 1; index < 8; index++) {
          await sendIpcToRenderer(
            launched.app,
            'mt::new-untitled-tab',
            true,
            '# TAB_' + index + '\n'
          )
          await expect.poll(() => sourceValue(launched.page), { timeout: 5000 })
            .toContain('# TAB_' + index)
          await replaceSourceRange(
            launched.page,
            '\nMARKER_' + index + '\n',
            { line: 1, ch: 0 }
          )
        }

        for (let index = 0; index < 8; index++) {
          await sendIpcToRenderer(launched.app, 'mt::switch-tab-by-index', index)
          await expect.poll(() => sourceValue(launched.page), { timeout: 5000 })
            .toContain('MARKER_' + index)
          const current = await sourceValue(launched.page)
          expect(current).toContain('# TAB_' + index)
          for (let other = 0; other < 8; other++) {
            if (other !== index) expect(current).not.toContain('MARKER_' + other)
          }
        }

        // Source history may be rebuilt on a tab switch; the hard contract is
        // isolation. Undo on TAB_3 may undo its own edit or be a no-op, but it
        // must never reveal content/history from another document.
        await sendIpcToRenderer(launched.app, 'mt::switch-tab-by-index', 3)
        await expect.poll(() => sourceValue(launched.page), { timeout: 5000 })
          .toContain('MARKER_3')
        await sendIpcToRenderer(launched.app, 'mt::editor-edit-action', 'undo')
        const afterUndo = await sourceValue(launched.page)
        expect(afterUndo).toContain('# TAB_3')
        for (let other = 0; other < 8; other++) {
          if (other !== 3) expect(afterUndo).not.toContain('MARKER_' + other)
        }

        await sendIpcToRenderer(launched.app, 'mt::switch-tab-by-index', 7)
        await expect.poll(() => sourceValue(launched.page), { timeout: 5000 })
          .toContain('MARKER_7')
        await expectNoRendererErrors(launched.app)
      } finally {
        await launched.app.close()
      }
    })

    test('CJK and Unicode edit/delete/undo/redo survive a mode round trip exactly', async() => {
      const original = '中文，标点。Emoji😀🚀 FullＡＢＣ 日本語 한국어\n'
      const replaced = '中文，标点。Emoji🙂🚀 FullＡＢＣ 日本語 한국어\n'
      const launched = await launchWithMarkdown(original, { suppressErrorDialog: true })
      try {
        await clearRendererErrors(launched.app)
        await enterSourceMode(launched.page, launched.app)
        const emojiStart = original.indexOf('😀')
        expect(emojiStart).toBeGreaterThan(0)
        await replaceSourceRange(
          launched.page,
          '🙂',
          { line: 0, ch: emojiStart },
          { line: 0, ch: emojiStart + '😀'.length }
        )
        expect(await sourceValue(launched.page)).toBe(replaced)

        await sendIpcToRenderer(launched.app, 'mt::editor-edit-action', 'undo')
        expect(await sourceValue(launched.page)).toBe(original)
        await sendIpcToRenderer(launched.app, 'mt::editor-edit-action', 'redo')
        expect(await sourceValue(launched.page)).toBe(replaced)

        await exitSourceMode(launched.page, launched.app)
        await enterSourceMode(launched.page, launched.app)
        expect(await sourceValue(launched.page)).toBe(replaced)
        const cursor = await sourceCursor(launched.page)
        expect(cursor.anchor.line).toBeGreaterThanOrEqual(0)
        expect(cursor.focus.line).toBeGreaterThanOrEqual(0)
        await expectNoRendererErrors(launched.app)
      } finally {
        await launched.app.close()
      }
    })

    test('500 Source headings refresh Outline in order and remain navigable', async() => {
      test.setTimeout(120000)
      const headings = Array.from(
        { length: 500 },
        (_, index) => '# Source Heading ' + String(index + 1).padStart(3, '0') + '\n\nbody ' + index
      )
      const markdown = headings.join('\n\n') + '\n'
      const launched = await launchWithMarkdown('# seed\n', { suppressErrorDialog: true })
      try {
        await clearRendererErrors(launched.app)
        await enterSourceMode(launched.page, launched.app)
        await setSourceValue(launched.page, markdown)
        await exitSourceMode(launched.page, launched.app)
        await showSidebarPanel(launched.app, launched.page, 'toc', 15000)

        const tocSnapshot = await launched.page.evaluate(() => {
          const root = document.querySelector('#app') as
            | (Element & { __vue_app__?: { config?: { globalProperties?: { $pinia?: { _s?: Map<string, unknown> } } } } })
            | null
          const stores = root?.__vue_app__?.config?.globalProperties?.$pinia?._s
          const editor = stores?.get('editor') as {
            listToc?: Array<{ content?: string; blockIndex?: number }>
          } | undefined
          return editor?.listToc?.map((item) => ({
            content: item.content ?? '',
            blockIndex: item.blockIndex ?? -1
          })) ?? []
        })
        expect(tocSnapshot).toHaveLength(500)
        expect(tocSnapshot[0]?.content).toBe('Source Heading 001')
        expect(tocSnapshot[499]?.content).toBe('Source Heading 500')
        const targetBlockIndex = tocSnapshot[499]?.blockIndex ?? -1
        expect(targetBlockIndex).toBeGreaterThanOrEqual(0)

        const virtualTree = launched.page.locator('.side-bar-toc .toc-virtualized-tree')
        await expect(virtualTree).toBeVisible({ timeout: 10000 })
        const labels = virtualTree.locator('.toc-node-label')
        await expect(labels.first()).toHaveText('Source Heading 001')
        await virtualTree.evaluate((element) => {
          element.scrollTop = element.scrollHeight
          element.dispatchEvent(new Event('scroll'))
        })
        await expect(labels.last()).toHaveText('Source Heading 500', { timeout: 10000 })
        await labels.last().click()
        await expect
          .poll(
            () =>
              launched.page.evaluate((blockIndex) => {
                const editor = document.querySelector<HTMLElement>('.editor-component')
                if (editor?.getAttribute('data-inkiva-kernel') === 'inkivaya') {
                  const win = editor.getAttribute('data-virtual-window') ?? ''
                  const target = editor.querySelector<HTMLElement>(
                    `[data-block-index="${blockIndex}"]`
                  )
                  return editor.scrollTop > 0 &&
                    win.includes('mounted=') &&
                    target?.isConnected === true
                }
                const surface = document.querySelector<HTMLElement>('.mu-container[data-virtualization-enabled="true"]')
                if (!editor || !surface) return false
                const windowStart = Number(surface.dataset.virtualWindowStart ?? -1)
                const windowEnd = Number(surface.dataset.virtualWindowEnd ?? -1)
                const target = surface.querySelector<HTMLElement>(
                  `[data-virtual-block-index="${blockIndex}"]`
                )
                return editor.scrollTop > 0 &&
                  windowStart <= blockIndex &&
                  blockIndex < windowEnd &&
                  target?.isConnected === true
              }, targetBlockIndex),
            { timeout: 10000 }
          )
          .toBe(true)
        await expectNoRendererErrors(launched.app)
      } finally {
        await launched.app.close()
      }
    })
  })
})
