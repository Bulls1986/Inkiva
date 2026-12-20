import { expect, test } from '@playwright/test'
import type { ElectronApplication, Page } from 'playwright'
import * as fs from 'node:fs'
import * as os from 'node:os'
import * as path from 'node:path'
import {
  clearRendererErrors,
  clickMenuById,
  enterSourceMode,
  exitSourceMode,
  expectNoRendererErrors,
  launchElectron,
  launchWithMarkdown,
  sendIpcToRenderer,
  showSidebarPanel,
  waitForEditor,
  waitForMenuReady
} from './helpers'
import { getSearchHighlightCounts, isInkivayaActive } from './kernelSelectors'
import {
  MOUNTED_VIRTUAL_BLOCKS_SELECTOR,
  VIRTUAL_PARAGRAPH_SELECTOR,
  readVirtualSnapshot
} from './virtualizationSelectors'

// Merged from virtualization-outline-scroll.spec.ts
test.describe('virtualization: outline and scroll', () => {
  const HEADING_COUNT = 48
  const FILLERS_PER_HEADING = 8

  const buildHeadingDocument = (): string => {
    const parts: string[] = []
    for (let heading = 1; heading <= HEADING_COUNT; heading++) {
      parts.push(`# Virtual Heading ${heading}`)
      for (let filler = 0; filler < FILLERS_PER_HEADING; filler++) {
        parts.push(
          `section ${heading} filler ${filler} ${'outline-scroll-regression '.repeat(3)}`
        )
      }
    }
    return parts.join('\n\n') + '\n'
  }

  const activeOutlineLabel = (page: Page): Promise<string> =>
    page
      .locator('.side-bar-toc .toc-node-label.is-active[aria-current="location"]')
      .first()
      .textContent()
      .then((value) => value?.trim() ?? '')

  const expectedHeadingAtViewport = (page: Page): Promise<string> =>
    page.evaluate((selector) => {
      const editor = document.querySelector<HTMLElement>('.editor-component')
      if (!editor) return ''
      const viewport = editor.getBoundingClientRect()
      const blocks = Array.from(document.querySelectorAll<HTMLElement>(selector))
        .map((node) => ({ node, rect: node.getBoundingClientRect() }))
        .sort((left, right) => left.rect.top - right.rect.top)

      // The editor intentionally keeps one viewport of bottom writing space
      // (`padding-bottom: 100vh`). When the scrollbar is at the physical end there
      // may be no Markdown block inside the viewport; the active outline heading is
      // then the heading owning the nearest preceding logical block.
      const hasContent = (node: HTMLElement): boolean => (node.textContent ?? '').trim().length > 0
      const candidate = blocks.find(({ node, rect }) =>
        rect.bottom > viewport.top + 8 && rect.top < viewport.bottom && hasContent(node)
      )?.node ?? [...blocks].reverse().find(({ node, rect }) =>
        rect.bottom <= viewport.top + 8 && hasContent(node)
      )?.node
      if (!candidate) return ''

      const text = candidate.textContent ?? ''
      const fillerMatch = /^section (\d+) filler/.exec(text)
      if (fillerMatch) return `Virtual Heading ${fillerMatch[1]}`

      if (/^H[1-6]$/.test(candidate.tagName) || candidate.getAttribute('data-block-kind') === 'heading') {
        return text.replace(/^[#\s]+/, '').trim()
      }
      return ''
    }, MOUNTED_VIRTUAL_BLOCKS_SELECTOR)

  const scrollToRatio = async(page: Page, ratio: number): Promise<void> => {
    await page.locator('.editor-component').evaluate((node, targetRatio) => {
      const editor = node as HTMLElement
      editor.scrollTop = Math.max(0, (editor.scrollHeight - editor.clientHeight) * targetRatio)
      editor.dispatchEvent(new Event('scroll'))
    }, ratio)
  }

  const assertOutlineMatchesViewport = async(page: Page): Promise<void> => {
    await expect
      .poll(
        async() => {
          const expected = await expectedHeadingAtViewport(page)
          const active = await activeOutlineLabel(page)
          return expected !== '' && active === expected
        },
        { timeout: 8000 }
      )
      .toBe(true)
  }

  test.describe('@virtualization-core virtualization outline + scroll synchronization', () => {
    let app: ElectronApplication
    let page: Page

    test.beforeEach(async() => {
      const launched = await launchWithMarkdown(buildHeadingDocument(), {
        filename: 'virtualization-outline-scroll.md',
        suppressErrorDialog: true,
        waitForEditorTimeout: 30000
      })
      app = launched.app
      page = launched.page
      await clearRendererErrors(app)
      await showSidebarPanel(app, page, 'toc')
      await expect
        .poll(() => page.locator('.side-bar-toc [data-testid="toc-node-label"]').count(), {
          timeout: 10000
        })
        .toBe(HEADING_COUNT)
    })

    test.afterEach(async() => {
      if (app) await app.close()
    })

    test('OUT-006/OUT-007: document scroll and scrollbar-style jumps keep the active outline heading synchronized', async() => {
      for (const ratio of [0.18, 0.42, 0.68, 0.88]) {
        await scrollToRatio(page, ratio)
        await assertOutlineMatchesViewport(page)
      }
      await expectNoRendererErrors(app)
    })

    test('OUT-003/OUT-005: clicking distant outline entries mounts and lands on the exact heading repeatedly', async() => {
      const jumpTo = async(heading: number): Promise<void> => {
        const text = `Virtual Heading ${heading}`
        const label = page.locator('.side-bar-toc').getByText(text, { exact: true })
        await label.click()

        const target = page
          .locator('.mu-container h1, .mu-container h2, .mu-container h3, .mu-container h4, .mu-container h5, .mu-container h6, [data-block-kind="heading"]')
          .filter({ hasText: text })
          .first()
        await expect(target).toBeVisible({ timeout: 8000 })
        await expect
          .poll(() => activeOutlineLabel(page), { timeout: 8000 })
          .toBe(text)
        await expect.poll(() => expectedHeadingAtViewport(page), { timeout: 8000 }).toBe(text)
      }

      await jumpTo(42)
      await jumpTo(7)
      await jumpTo(46)
      await jumpTo(3)
      await expectNoRendererErrors(app)
    })

    test('OUT-015/OUT-020: repeated top-middle-bottom navigation does not accumulate outline mismatch', async() => {
      for (let cycle = 0; cycle < 5; cycle++) {
        await scrollToRatio(page, 0)
        await assertOutlineMatchesViewport(page)
        await scrollToRatio(page, 0.55)
        await assertOutlineMatchesViewport(page)
        await scrollToRatio(page, 1)
        await assertOutlineMatchesViewport(page)
      }
      await expectNoRendererErrors(app)
    })
  })
})

// Merged from virtualization-source-view-cjk.spec.ts
test.describe('virtualization: source view and CJK', () => {
  const SECTION_COUNT = 42
  const PARAGRAPHS_PER_SECTION = 8
  const DISTANT_CJK_NEEDLE = '远端中文目标段落-虚拟化查找'

  const buildDocument = (): string => {
    const parts: string[] = []
    for (let section = 1; section <= SECTION_COUNT; section++) {
      parts.push('# 中文标题 ' + section)
      for (let paragraph = 0; paragraph < PARAGRAPHS_PER_SECTION; paragraph++) {
        const suffix =
          section === SECTION_COUNT - 2 && paragraph === 6
            ? ' ' + DISTANT_CJK_NEEDLE
            : ''
        parts.push(
          '第' +
            section +
            '节第' +
            paragraph +
            '段 Inkiva 编辑器，包含中文标点“测试”、Emoji 🚀 与版本 v0.4.0。' +
            suffix
        )
      }
    }
    return parts.join('\n\n') + '\n'
  }

  const readVirtualization = async(page: Page): Promise<{
    enabled: boolean
    totalBlocks: number
    mountedBlocks: number
  }> => {
    const s = await readVirtualSnapshot(page)
    return { enabled: s.enabled, totalBlocks: s.totalBlocks, mountedBlocks: s.mountedBlocks }
  }

  const sourceValue = (page: Page): Promise<string> =>
    page.evaluate(() => {
      const root = document.querySelector('.source-code .cm-editor') as
        | (Element & { cm6Adapter?: { getValue(): string } })
        | null
      return root?.cm6Adapter?.getValue() ?? ''
    })

  const appendSource = async(page: Page, value: string): Promise<void> => {
    await page.evaluate((append) => {
      const root = document.querySelector('.source-code .cm-editor') as
        | (Element & {
          cm6Adapter?: {
            getValue(): string
            setValue(value: string): void
          }
        })
        | null
      if (!root?.cm6Adapter) throw new Error('CodeMirror source editor is unavailable')
      root.cm6Adapter.setValue(root.cm6Adapter.getValue() + append)
    }, value)
  }

  test.describe('@virtualization-core virtualization Source/Focus/CJK regressions', () => {
    let app: ElectronApplication
    let page: Page

    test.beforeEach(async() => {
      const launched = await launchWithMarkdown(buildDocument(), {
        filename: '虚拟化-中文-source-focus.md',
        suppressErrorDialog: true,
        waitForEditorTimeout: 30000
      })
      app = launched.app
      page = launched.page
      await clearRendererErrors(app)
    })

    test.afterEach(async() => {
      if (app) await app.close()
    })

    test('SOURCE-LIFE-006/SOURCE-SYNC-013: Source mode receives the complete logical Markdown, not only mounted WYSIWYG blocks', async() => {
      const before = await readVirtualization(page)
      expect(before.enabled).toBe(true)
      expect(before.mountedBlocks).toBeGreaterThan(0)
      expect(before.mountedBlocks).toBeLessThan(before.totalBlocks / 2)

      await enterSourceMode(page, app)
      const fullSource = await sourceValue(page)
      expect(fullSource).toContain('# 中文标题 1')
      expect(fullSource).toContain('# 中文标题 ' + SECTION_COUNT)
      expect(fullSource).toContain(DISTANT_CJK_NEEDLE)

      await appendSource(page, '\n# Source 新增中文标题 🚀\n\n源码新增段落。\n')
      expect(await sourceValue(page)).toContain('Source 新增中文标题 🚀')
      await exitSourceMode(page, app)

      await showSidebarPanel(app, page, 'toc')
      await expect(
        page.locator('.side-bar-toc').getByText('Source 新增中文标题 🚀', { exact: true })
      ).toBeVisible({ timeout: 10000 })

      const after = await readVirtualization(page)
      expect(after.enabled).toBe(true)
      expect(after.mountedBlocks).toBeLessThan(after.totalBlocks / 2)
      await expectNoRendererErrors(app)
    })

    test('CN-FIND-006/CN-OUT-003: distant Chinese Find and Outline navigation work independently of mounted DOM', async() => {
      await sendIpcToRenderer(app, 'mt::editor-edit-action', 'find')
      const input = page.locator('.search-bar .search input')
      await expect(input).toBeVisible()
      await input.fill(DISTANT_CJK_NEEDLE)
      await expect(page.locator('.search-result')).toContainText('1 / 1', { timeout: 8000 })
      await expect.poll(async() => (await getSearchHighlightCounts(page)).active, { timeout: 8000 }).toBeGreaterThan(0)
      if (!(await isInkivayaActive(page))) {
        await expect(page.locator('.mu-highlight').first()).toBeVisible({ timeout: 8000 })
      }
      await page.keyboard.press('Escape')

      await showSidebarPanel(app, page, 'toc')
      const targetText = '中文标题 37'
      await page.locator('.side-bar-toc').getByText(targetText, { exact: true }).click()
      await expect
        .poll(
          () =>
            page
              .locator('.side-bar-toc .toc-node-label.is-active[aria-current="location"]')
              .first()
              .textContent(),
          { timeout: 8000 }
        )
        .toContain(targetText)

      await expect(
        page
          .locator('.mu-container h1, .mu-container h2, .mu-container h3, [data-block-kind="heading"]')
          .filter({ hasText: targetText })
          .first()
      ).toBeVisible({ timeout: 8000 })
      await expectNoRendererErrors(app)
    })

    test('FOCUS-008/FOCUS-034/CN-FOCUS-001: Focus mode preserves the virtual reading anchor while editing Chinese text and undoing it', async() => {
      await showSidebarPanel(app, page, 'toc')
      const headingText = '中文标题 25'
      await page.locator('.side-bar-toc').getByText(headingText, { exact: true }).click()
      const heading = page
        .locator('.mu-container h1, .mu-container h2, .mu-container h3, [data-block-kind="heading"]')
        .filter({ hasText: headingText })
        .first()
      await expect(heading).toBeVisible({ timeout: 8000 })
      const paragraph = page
        .locator(VIRTUAL_PARAGRAPH_SELECTOR)
        .filter({ hasText: /^第25节第0段/ })
        .first()
      await expect(paragraph).toBeVisible({ timeout: 8000 })

      const scrollTop = (): Promise<number> =>
        page.locator('.editor-component').evaluate((node) => (node as HTMLElement).scrollTop)
      const beforeFocus = await scrollTop()

      await clickMenuById(app, 'focusModeMenuItem')
      await expect(page.locator('.editor-wrapper')).toHaveClass(/(^|\s)focus(\s|$)/)
      await expect.poll(() => scrollTop(), { timeout: 5000 }).toBeGreaterThan(beforeFocus - 80)

      await paragraph.click()
      await page.keyboard.press('End')
      await page.keyboard.insertText(' 中文输入😀')
      await expect(page.locator('.editor-component')).toContainText('中文输入😀')

      await sendIpcToRenderer(app, 'mt::editor-edit-action', 'undo')
      await expect(page.locator('.editor-component')).not.toContainText('中文输入😀')

      const beforeExit = await scrollTop()
      await clickMenuById(app, 'focusModeMenuItem')
      await expect(page.locator('.editor-wrapper')).not.toHaveClass(/(^|\s)focus(\s|$)/)
      const afterExit = await scrollTop()
      expect(Math.abs(afterExit - beforeExit)).toBeLessThanOrEqual(80)
      await expectNoRendererErrors(app)
    })
  })
})

// Merged from virtualization-diagram-recovery.spec.ts
test.describe('virtualization: diagram recovery', () => {
  const FENCE = '\x60\x60\x60'

  const diagram = (index: number): string => [
    FENCE + 'mermaid',
    'graph TD',
    '  A' + index + '[阶段 ' + index + ' 开始] --> B' + index + '{是否继续}',
    '  B' + index + ' -->|是| C' + index + '[执行步骤]',
    '  C' + index + ' --> D' + index + '[阶段 ' + index + ' 完成]',
    FENCE
  ].join('\n')

  const buildDiagramDocument = (): string => {
    const parts: string[] = ['# Diagram virtualization regression']
    for (let section = 1; section <= 5; section++) {
      parts.push('## Diagram Section ' + section)
      for (let filler = 0; filler < 55; filler++) {
        parts.push(
          'section ' + section + ' filler ' + filler + ' ' + 'diagram-scroll-anchor '.repeat(2)
        )
      }
      parts.push(diagram(section))
    }
    parts.push('## Document End', 'end marker')
    return parts.join('\n\n') + '\n'
  }

  const readScrollTop = (page: Page): Promise<number> =>
    page.locator('.editor-component').evaluate((node) => (node as HTMLElement).scrollTop)

  const waitForScrollSettled = async(page: Page): Promise<number> => {
    let previous = await readScrollTop(page)
    let stableSamples = 0
    const deadline = Date.now() + 6000

    while (Date.now() < deadline) {
      await new Promise((resolve) => setTimeout(resolve, 50))
      const current = await readScrollTop(page)
      if (Math.abs(current - previous) <= 2) stableSamples += 1
      else stableSamples = 0
      previous = current
      if (stableSamples >= 4) return current
    }
    throw new Error('editor scrollTop did not settle after diagram/height correction')
  }

  const setSourceValue = async(page: Page, value: string): Promise<void> => {
    await page.evaluate((markdown) => {
      const root = document.querySelector('.source-code .cm-editor') as
        | (Element & {
          cm6Adapter?: {
            setValue(value: string): void
            getValue(): string
          }
        })
        | null
      if (!root?.cm6Adapter) throw new Error('CodeMirror source editor is unavailable')
      root.cm6Adapter.setValue(markdown)
    }, value)
  }

  test.describe('@virtualization-core virtualization diagram scroll + invalid-source recovery', () => {
    let app: ElectronApplication
    let page: Page

    test.beforeEach(async() => {
      const launched = await launchWithMarkdown(buildDiagramDocument(), {
        filename: 'virtualization-diagram-recovery.md',
        suppressErrorDialog: true,
        waitForEditorTimeout: 30000
      })
      app = launched.app
      page = launched.page
      await clearRendererErrors(app)
    })

    test.afterEach(async() => {
      if (app) await app.close()
    })

    test('SCR-012/SCR-013/DIA-006: crossing multiple Mermaid regions never rolls the viewport back to an earlier diagram', async() => {
      const editor = page.locator('.editor-component')
      let previousSettled = 0

      for (const ratio of [0.16, 0.34, 0.52, 0.7, 0.88]) {
        const requested = await editor.evaluate((node, targetRatio) => {
          const surface = node as HTMLElement
          // Model real user navigation, not a naked programmatic scroll. The
          // trusted-input ownership contract yields any older async resize
          // correction before the browser applies the user's new position.
          surface.dispatchEvent(new WheelEvent('wheel', { deltaY: 120, bubbles: true }))
          surface.scrollTop = Math.max(
            0,
            (surface.scrollHeight - surface.clientHeight) * targetRatio
          )
          surface.dispatchEvent(new Event('scroll'))
          return surface.scrollTop
        }, ratio)

        const settled = await waitForScrollSettled(page)
        expect(settled).toBeGreaterThan(previousSettled + 20)
        expect(settled).toBeGreaterThanOrEqual(Math.max(0, requested - 32))
        previousSettled = settled

        await expect
          .poll(() => page.locator(MOUNTED_VIRTUAL_BLOCKS_SELECTOR).count())
          .toBeGreaterThan(0)
      }

      await expectNoRendererErrors(app)
    })

    test('DIA-008/DIA-009/SOURCE-INVALID-003: temporarily invalid Mermaid source is isolated and becomes renderable again after repair', async() => {
      const valid = [
        '# Mermaid recovery',
        '',
        FENCE + 'mermaid',
        'graph TD',
        '  A[开始] --> B[完成]',
        FENCE,
        '',
        'after diagram'
      ].join('\n')
      const invalid = [
        '# Mermaid recovery',
        '',
        FENCE + 'mermaid',
        'graph TD',
        '  A[开始] -->',
        FENCE,
        '',
        'after diagram'
      ].join('\n')

      await enterSourceMode(page, app)
      await setSourceValue(page, invalid)
      await exitSourceMode(page, app)

      await expect(page.locator('.editor-component')).toContainText('after diagram')
      await expect(page.locator('.mu-diagram-error-retry').first()).toBeVisible()
      await expectNoRendererErrors(app)

      await enterSourceMode(page, app)
      await setSourceValue(page, valid)
      await exitSourceMode(page, app)
      await expect(page.locator('.mu-diagram-preview svg').first()).toBeVisible({ timeout: 15000 })
      await expect(page.locator('.editor-component')).toContainText('after diagram')
      await expectNoRendererErrors(app)
    })
  })
})

// Merged from virtualization-local-image.spec.ts
test.describe('virtualization: local images', () => {
  const createdDirs: string[] = []

  // Known-valid 32x1200 PNG. Keep the fixture static so a failure proves editor
  // path/rendering behavior rather than a bug in test-side PNG construction.
  const TALL_PNG_BASE64 =
    'iVBORw0KGgoAAAANSUhEUgAAACAAAASwCAYAAACaU0ikAAACe0lEQVR4nO3OQQEAMAjEsGNqJnFi8TJk8EkNNHVf/yx2NucAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAEkytLcL290SzOcAAAAASUVORK5CYII='

  const writeFixture = (
    imageSource = '资源%20图片/架构图%2001.png'
  ): { docPath: string; imagePath: string } => {
    const docDir = fs.mkdtempSync(path.join(os.tmpdir(), 'inkiva-e2e-图片虚拟化-'))
    createdDirs.push(docDir)
    const imageDir = path.join(docDir, '资源 图片')
    fs.mkdirSync(imageDir, { recursive: true })
    const imagePath = path.join(imageDir, '架构图 01.png')
    const png = Buffer.from(TALL_PNG_BASE64, 'base64')
    fs.writeFileSync(imagePath, png)
    const asciiImageDir = path.join(docDir, 'assets')
    fs.mkdirSync(asciiImageDir, { recursive: true })
    fs.writeFileSync(path.join(asciiImageDir, 'tall.png'), png)

    const parts: string[] = ['# 本地图片虚拟化']
    for (let index = 0; index < 260; index++) parts.push('图片前段落 ' + index)
    parts.push('本地图片导航锚点 IMAGE_NAV_TARGET')
    // Use the same escaped destination Inkiva generates when users insert a
    // local path containing spaces (encodeImageSrc: space -> %20).
    parts.push(`![架构图](${imageSource})`)
    for (let index = 0; index < 260; index++) parts.push('图片后段落 ' + index)

    const docPath = path.join(docDir, '中文 图片测试.md')
    fs.writeFileSync(docPath, parts.join('\n\n') + '\n', 'utf-8')
    return { docPath, imagePath }
  }

  const sourceValue = (page: Page): Promise<string> =>
    page.evaluate(() => {
      const root = document.querySelector('.source-code .cm-editor') as
        | (Element & { cm6Adapter?: { getValue(): string } })
        | null
      return root?.cm6Adapter?.getValue() ?? ''
    })

  const revealImageRegion = async(app: ElectronApplication, page: Page): Promise<void> => {
    await sendIpcToRenderer(app, 'mt::editor-edit-action', 'find')
    const input = page.locator('.search-bar .search input')
    await expect(input).toBeVisible()
    await input.fill('IMAGE_NAV_TARGET')
    await expect(page.locator('.search-result')).toContainText('1 / 1', { timeout: 8000 })
    await expect.poll(async() => (await getSearchHighlightCounts(page)).active, { timeout: 8000 }).toBeGreaterThan(0)
    if (!(await isInkivayaActive(page))) {
      await expect(page.locator('.mu-highlight').first()).toBeVisible({ timeout: 8000 })
    }
    await page.keyboard.press('Escape')
  }

  test.describe('@virtualization-core virtualization local-image regressions', () => {
    let app: ElectronApplication
    let page: Page
    let imagePath: string

    test.beforeEach(async() => {
      const fixture = writeFixture()
      imagePath = fixture.imagePath
      const launched = await launchElectron([fixture.docPath], {
        suppressErrorDialog: true,
        waitForEditorTimeout: 30000
      })
      app = launched.app
      page = launched.page
      await waitForEditor(page, 30000)
      await waitForMenuReady(app)
    })

    test.afterEach(async() => {
      if (app) await app.close()
    })

    test.afterAll(() => {
      for (const dir of createdDirs) {
        try {
          fs.rmSync(dir, { recursive: true, force: true })
        } catch {
          // Best-effort test cleanup only.
        }
      }
    })

    test('IMG-VIRT-009/IMG-CN-002: an offscreen Chinese local image is not mounted until its virtual region is visited', async() => {
      expect(fs.existsSync(imagePath)).toBe(true)
      expect(await page.locator('.mu-image-container img').count()).toBe(0)

      // Navigate independently of the Outline implementation. Find must mount
      // the logical paragraph immediately before the image; the adjacent image
      // should then enter the virtualization window and load from local disk.
      await revealImageRegion(app, page)

      const image = page.locator('.mu-image-container img').first()
      await expect(image).toBeVisible({ timeout: 10000 })
      await expect
        .poll(() =>
          page.evaluate(() => {
            const img = document.querySelector<HTMLImageElement>('.mu-image-container img')
            return img ? { complete: img.complete, naturalHeight: img.naturalHeight } : null
          })
        )
        .toEqual({ complete: true, naturalHeight: 1200 })
      await expectNoRendererErrors(app)
    })

    test('IMG-VIRT-009 control: an equivalent ASCII relative image loads after its offscreen region is mounted', async() => {
      await app.close()
      const fixture = writeFixture('assets/tall.png')
      const launched = await launchElectron([fixture.docPath], {
        suppressErrorDialog: true,
        waitForEditorTimeout: 30000
      })
      app = launched.app
      page = launched.page
      await waitForEditor(page, 30000)
      await waitForMenuReady(app)

      expect(await page.locator('.mu-image-container img').count()).toBe(0)
      await revealImageRegion(app, page)

      const image = page.locator('.mu-image-container img').first()
      await expect(image).toBeVisible({ timeout: 10000 })
      await expect
        .poll(() =>
          page.evaluate(() => {
            const img = document.querySelector<HTMLImageElement>('.mu-image-container img')
            return img ? { complete: img.complete, naturalHeight: img.naturalHeight } : null
          })
        )
        .toEqual({ complete: true, naturalHeight: 1200 })
      await expectNoRendererErrors(app)
    })

    test('IMG-SRC-001/IMG-SRC-007: Source round-trip preserves Chinese/space local image syntax and returns to bounded WYSIWYG', async() => {
      await enterSourceMode(page, app)
      const markdown = await sourceValue(page)
      expect(markdown).toContain('![架构图](资源%20图片/架构图%2001.png)')
      expect(markdown).toContain('图片后段落 259')
      await exitSourceMode(page, app)

      const virtualization = await readVirtualSnapshot(page)
      expect(virtualization.enabled).toBe(true)
      expect(virtualization.mountedBlocks).toBeGreaterThan(0)
      expect(virtualization.mountedBlocks).toBeLessThan(virtualization.totalBlocks / 2)
      await expectNoRendererErrors(app)
    })
  })
})
