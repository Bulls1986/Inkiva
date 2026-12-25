import { expect, test } from '@playwright/test'
import type { Page } from 'playwright'
import * as fs from 'node:fs'
import * as os from 'node:os'
import * as path from 'node:path'
import {
  expectNoRendererErrors,
  launchElectron,
  launchWithMarkdown,
  showSidebarPanel,
  waitForEditor
} from './helpers'

const waitScrollSettled = async(page: Page, stableFrames = 2): Promise<void> => {
  await page.evaluate(
    (needed) =>
      new Promise<void>((resolve) => {
        const readTop = () => {
          const el = (document.querySelector('.mu-container')?.parentElement ??
            document.querySelector('.editor-component[data-inkiva-kernel="inkivaya"]')) as HTMLElement | null
          return el?.scrollTop ?? 0
        }
        let prev = readTop()
        let stable = 0
        let remaining = 30
        const tick = (): void => {
          const cur = readTop()
          if (Math.abs(cur - prev) <= 0.5) {
            stable += 1
          } else {
            stable = 0
            prev = cur
          }
          remaining -= 1
          if (stable >= needed || remaining <= 0) {
            resolve()
            return
          }
          requestAnimationFrame(tick)
        }
        requestAnimationFrame(tick)
      }),
    stableFrames
  )
}

// Merged from collapse-end-key-short.spec.ts
test.describe('collapse: End key on short documents', () => {
  // D13 on short, non-virtualised documents: the trailing section has no child
  // heading and therefore no hidden *range* to consult, which is where the first
  // version of the fix still landed on a hidden block. Landing rule: a collapsed
  // tail -> the visible trailing heading, still collapsed; nothing collapsed ->
  // the real end of the text.

  const SHORT = ['# Long document', '',
    '## Section 0001', '', 'Body of section 0001.', '',
    '## Section 0002', '', 'Body of section 0002.', '',
    '## Section 0003', '', 'Body of section 0003.', '',
    '## Section 0004', '', 'Body of section 0004.', '',
    '### Sub 0004', '', 'Child body 0004.', '',
    '## Section 0005', '', 'Body of section 0005.', '',
    '## Section 0006', '', 'Body of section 0006.', ''].join('\n')
  const NO_TRAILING_BLANK = ['# Long document', '', '## Section 0001', '', 'Body of section 0001.', '', '## Section 0002', '', 'Body of section 0002.'].join('\n')
  const SINGLE_ROOT = ['# Single root', '', '## Only Section', '', 'Body one.', '', 'Body two.', ''].join('\n')
  const HEADING_SEL = '.mu-container > h2, .mu-container > h3, .mu-container > .mu-virtual-segment > h2, .mu-container > .mu-virtual-segment > h3, .editor-component[data-inkiva-kernel="inkivaya"] > h2, .editor-component[data-inkiva-kernel="inkivaya"] > h3'

  const heading = (page: Page, text: string) => page.locator(HEADING_SEL).filter({ hasText: text }).first()
  const toggleOf = (page: Page, text: string) => heading(page, text).getByTestId('heading-collapse-toggle')
  const isCollapsed = async(page: Page, text: string): Promise<boolean> =>
    (await toggleOf(page, text).getAttribute('aria-expanded', { timeout: 10_000 })) === 'false'
  const caretBlock = async(page: Page): Promise<string> =>
    await page.evaluate(() => {
      const selection = window.getSelection()
      const node = selection?.focusNode as HTMLElement | null
      if (!node) { return '(no caret)' }
      const element = (node.nodeType === 3 ? node.parentElement : node) as HTMLElement | null
      const block = element?.closest('h1,h2,h3,p,li,div') as HTMLElement | null
      return (block?.textContent ?? '').trim().slice(0, 40) || '(empty)'
    })

  const pressEndFromTop = async(page: Page) => {
    const muyaContainer = page.locator('.mu-container')
    if ((await muyaContainer.count()) > 0) {
      await muyaContainer.click({ position: { x: 5, y: 5 } })
    } else {
      await page.locator('.editor-component[data-inkiva-kernel="inkivaya"] > [data-block-index]').first().click({ position: { x: 20, y: 8 } })
    }
    await page.keyboard.press('Control+End')
    await waitScrollSettled(page)
  }

  const setup = (doc: string) => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'inkiva-endkey-short-'))
    const file = path.join(dir, 'doc.md')
    const userDataDir = path.join(dir, 'userdata')
    fs.mkdirSync(userDataDir)
    fs.writeFileSync(file, doc)
    return { dir, file, userDataDir }
  }

  const cleanup = (dir: string) => {
    try { fs.rmSync(dir, { recursive: true, force: true }) } catch { /* ignore */ }
  }

  test.describe.configure({ timeout: 240_000 })

  test.describe('D13 short documents', () => {
    test('lands on the collapsed trailing heading without a child heading', async() => {
      const { dir, file, userDataDir } = setup(SHORT)
      try {
        const { app, page } = await launchElectron([file], { userDataDir, suppressErrorDialog: true })
        try {
          await waitForEditor(page)
          await toggleOf(page, 'Section 0006').click()
          await expect.poll(() => isCollapsed(page, 'Section 0006')).toBe(true)
          await pressEndFromTop(page)
          await expect.poll(() => caretBlock(page)).toContain('Section 0006')
          expect(await isCollapsed(page, 'Section 0006')).toBe(true)
        } finally {
          await app.close()
        }
      } finally {
        cleanup(dir)
      }
    })

    test('two consecutive collapsed trailing sections resolve to the last heading', async() => {
      const { dir, file, userDataDir } = setup(SHORT)
      try {
        const { app, page } = await launchElectron([file], { userDataDir, suppressErrorDialog: true })
        try {
          await waitForEditor(page)
          await toggleOf(page, 'Section 0005').click()
          await toggleOf(page, 'Section 0006').click()
          await expect.poll(() => isCollapsed(page, 'Section 0006')).toBe(true)
          await pressEndFromTop(page)
          await expect.poll(() => caretBlock(page)).toContain('Section 0006')
          expect(await isCollapsed(page, 'Section 0005')).toBe(true)
          expect(await isCollapsed(page, 'Section 0006')).toBe(true)
        } finally {
          await app.close()
        }
      } finally {
        cleanup(dir)
      }
    })

    test('one root heading covering the document keeps both ends on that heading', async() => {
      const { dir, file, userDataDir } = setup(SINGLE_ROOT)
      try {
        const { app, page } = await launchElectron([file], { userDataDir, suppressErrorDialog: true })
        try {
          await waitForEditor(page)
          const rootToggle = page
            .locator('.mu-container > h1, .editor-component[data-inkiva-kernel="inkivaya"] > h1')
            .first()
            .getByTestId('heading-collapse-toggle')
          await rootToggle.click()
          await expect.poll(async() => (await rootToggle.getAttribute('aria-expanded')) === 'false').toBe(true)
          await pressEndFromTop(page)
          await expect.poll(() => caretBlock(page)).toContain('Single root')
          await page.keyboard.press('Control+Home')
          await waitScrollSettled(page)
          await expect.poll(() => caretBlock(page)).toContain('Single root')
          expect(await rootToggle.getAttribute('aria-expanded')).toBe('false')
        } finally {
          await app.close()
        }
      } finally {
        cleanup(dir)
      }
    })

    test('reaches the real end after expanding the trailing section', async() => {
      const { dir, file, userDataDir } = setup(SHORT)
      try {
        const { app, page } = await launchElectron([file], { userDataDir, suppressErrorDialog: true })
        try {
          await waitForEditor(page)
          await toggleOf(page, 'Section 0006').click()
          await expect.poll(() => isCollapsed(page, 'Section 0006')).toBe(true)
          await toggleOf(page, 'Section 0006').click()
          await expect.poll(() => isCollapsed(page, 'Section 0006')).toBe(false)
          await pressEndFromTop(page)
          await expect.poll(() => caretBlock(page)).toContain('Body of section 0006.')
        } finally {
          await app.close()
        }
      } finally {
        cleanup(dir)
      }
    })

    test('after End on the collapsed heading, expanding and pressing End again reaches the text end (Z)', async() => {
      const { dir, file, userDataDir } = setup(SHORT)
      try {
        const { app, page } = await launchElectron([file], { userDataDir, suppressErrorDialog: true })
        try {
          await waitForEditor(page)
          await toggleOf(page, 'Section 0006').click()
          await expect.poll(() => isCollapsed(page, 'Section 0006')).toBe(true)
          await pressEndFromTop(page)
          await expect.poll(() => caretBlock(page)).toContain('Section 0006')
          await toggleOf(page, 'Section 0006').click()
          await expect.poll(() => isCollapsed(page, 'Section 0006')).toBe(false)
          await page.keyboard.press('Control+End')
          await expect.poll(() => caretBlock(page)).toContain('Body of section 0006.')
        } finally {
          await app.close()
        }
      } finally {
        cleanup(dir)
      }
    })

    test('the same two-stage sequence works without a trailing blank line (W)', async() => {
      const { dir, file, userDataDir } = setup(NO_TRAILING_BLANK)
      try {
        const { app, page } = await launchElectron([file], { userDataDir, suppressErrorDialog: true })
        try {
          await waitForEditor(page)
          await toggleOf(page, 'Section 0002').click()
          await expect.poll(() => isCollapsed(page, 'Section 0002')).toBe(true)
          await pressEndFromTop(page)
          await expect.poll(() => caretBlock(page)).toContain('Section 0002')
          await toggleOf(page, 'Section 0002').click()
          await expect.poll(() => isCollapsed(page, 'Section 0002')).toBe(false)
          await page.keyboard.press('Control+End')
          await expect.poll(() => caretBlock(page)).toContain('Body of section 0002.')
        } finally {
          await app.close()
        }
      } finally {
        cleanup(dir)
      }
    })

    test('keeps the real end without a trailing blank line and no collapse', async() => {
      const { dir, file, userDataDir } = setup(NO_TRAILING_BLANK)
      try {
        const { app, page } = await launchElectron([file], { userDataDir, suppressErrorDialog: true })
        try {
          await waitForEditor(page)
          await pressEndFromTop(page)
          await expect.poll(() => caretBlock(page)).toContain('Body of section 0002.')
        } finally {
          await app.close()
        }
      } finally {
        cleanup(dir)
      }
    })
  })
})

// Merged from collapse-end-key-structures.spec.ts
test.describe('collapse: End key with structures', () => {
  const EMPTY_CODE = ['# Doc', '', '## Section', '', 'Body of section.', '', '```', '', '```', ''].join('\n')
  const EMPTY_LIST_ITEM = ['# Doc', '', '## Section', '', 'Body of section.', '', '- item one', '- ', ''].join('\n')

  const caretInfo = async(page: Page) => await page.evaluate(() => {
    const selection = window.getSelection()
    const node = selection?.focusNode as HTMLElement | null
    const element = (node?.nodeType === 3 ? node.parentElement : node) as HTMLElement | null
    const blocks = Array.from(
      document.querySelectorAll('.mu-container > *, .editor-component[data-inkiva-kernel="inkivaya"] > [data-block-index]')
    )
    const last = blocks[blocks.length - 1] as HTMLElement | undefined
    const owned = element ? (blocks.find((block) => block.contains(element)) as HTMLElement | undefined) : undefined
    return {
      blockCount: blocks.length,
      lastTag: last?.tagName ?? null,
      caretTag: owned?.tagName ?? null,
      caretIsLast: Boolean(owned && last && owned === last),
      caretText: (owned?.textContent ?? '').trim().slice(0, 24)
    }
  })

  const setup = (doc: string) => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'inkiva-struct-'))
    const file = path.join(dir, 'doc.md')
    const userDataDir = path.join(dir, 'userdata')
    fs.mkdirSync(userDataDir)
    fs.writeFileSync(file, doc)
    return { dir, file, userDataDir }
  }

  test.describe.configure({ timeout: 240_000 })

  test('empty fenced code block at the end is a valid landing target', async() => {
    const { dir, file, userDataDir } = setup(EMPTY_CODE)
    try {
      const { app, page } = await launchElectron([file], { userDataDir, suppressErrorDialog: true })
      try {
        await waitForEditor(page)
        const target = page.locator('.mu-container')
        if ((await target.count()) > 0) {
          await target.click({ position: { x: 5, y: 5 } })
        } else {
          await page.locator('.editor-component[data-inkiva-kernel="inkivaya"] > [data-block-index]').first().click({ position: { x: 20, y: 8 } })
        }
        await page.keyboard.press('Control+End')
        await expect.poll(async() => (await caretInfo(page)).caretIsLast).toBe(true)
        const info = await caretInfo(page)
        console.log('CODE ' + JSON.stringify(info))
      } finally {
        await app.close()
      }
    } finally {
      try { fs.rmSync(dir, { recursive: true, force: true }) } catch { /* ignore */ }
    }
  })

  test('a list whose last item is empty is a valid landing target', async() => {
    const { dir, file, userDataDir } = setup(EMPTY_LIST_ITEM)
    try {
      const { app, page } = await launchElectron([file], { userDataDir, suppressErrorDialog: true })
      try {
        await waitForEditor(page)
        const target = page.locator('.mu-container')
        if ((await target.count()) > 0) {
          await target.click({ position: { x: 5, y: 5 } })
        } else {
          await page.locator('.editor-component[data-inkiva-kernel="inkivaya"] > [data-block-index]').first().click({ position: { x: 20, y: 8 } })
        }
        await page.keyboard.press('Control+End')
        await expect.poll(async() => (await caretInfo(page)).caretIsLast).toBe(true)
        const info = await caretInfo(page)
        console.log('LIST ' + JSON.stringify(info))
      } finally {
        await app.close()
      }
    } finally {
      try { fs.rmSync(dir, { recursive: true, force: true }) } catch { /* ignore */ }
    }
  })
})

// Merged from collapse-position-stability.spec.ts
test.describe('collapse: position stability', () => {
  const buildNonVirtualizedDoc = (): string => {
    const lines = ['# Short Document', '']
    for (let i = 1; i <= 20; i += 1) {
      lines.push(`## Section ${String(i).padStart(2, '0')}`, '', `Paragraph A for section ${i}.`, '', `Paragraph B for section ${i}.`, '')
    }
    lines.push('## Target Bottom', '')
    for (let p = 1; p <= 20; p += 1) {
      lines.push(`Target bottom paragraph ${p}.`, '')
    }
    lines.push('## Tail End', '', 'Final tail paragraph.', '')
    return lines.join('\n')
  }

  const buildVirtualizedDoc = (): string => {
    const lines = ['# Long Document', '']
    for (let i = 1; i <= 240; i += 1) {
      const id = String(i).padStart(4, '0')
      lines.push(`## Section ${id}`, '', `First body paragraph of section ${id}.`, '', `Second body paragraph of section ${id}.`, '')
    }
    return lines.join('\n')
  }

  const headingLocator = (page: Page, text: string) =>
    page.locator(
      '.mu-container > h2, .mu-container > .mu-virtual-segment > h2, .editor-component[data-inkiva-kernel="inkivaya"] > h2'
    )
      .filter({ hasText: text })
      .first()

  const getScrollTop = async(page: Page): Promise<number> =>
    await page.evaluate(() => {
      const container = (document.querySelector('.mu-container')?.parentElement ??
        document.querySelector('.editor-component[data-inkiva-kernel="inkivaya"]')) as HTMLElement | null
      return container?.scrollTop ?? 0
    })

  test.describe.configure({ timeout: 240_000 })

  test.describe('heading collapse and expand viewport position stability', () => {
    test('restores non-virtualized heading viewport position after collapse near bottom and expand via ellipsis and shortcut', async() => {
      const launched = await launchWithMarkdown(buildNonVirtualizedDoc(), { suppressErrorDialog: true })
      const { app, page } = launched

      try {
        await waitForEditor(page)

        const target = headingLocator(page, 'Target Bottom')
        // Scroll so Target Bottom is in the upper-middle of the viewport while
        // collapsing its 20 paragraphs shrinks scrollHeight enough to clamp scrollTop.
        const hasMuya = (await page.locator('.mu-container').count()) > 0
        if (hasMuya) {
          await page.evaluate(() => {
            const container = document.querySelector('.mu-container')?.parentElement as HTMLElement | null
            const h2 = Array.from(document.querySelectorAll('.mu-container > h2'))
              .find(el => el.textContent?.includes('Target Bottom')) as HTMLElement | null
            if (!container || !h2) return
            const targetOffset = h2.getBoundingClientRect().top - container.getBoundingClientRect().top
            container.scrollTop = Math.max(0, container.scrollTop + targetOffset - 120)
          })
          await waitScrollSettled(page)
        } else {
          for (const ratio of [0, 0.25, 0.45, 0.65, 0.85, 1]) {
            await page.evaluate((r) => {
              const container = document.querySelector('.editor-component[data-inkiva-kernel="inkivaya"]') as HTMLElement | null
              if (!container) return
              container.scrollTop = Math.floor(container.scrollHeight * r)
            }, ratio)
            await waitScrollSettled(page)
            if ((await target.count()) > 0) break
          }
          await page.evaluate(() => {
            const container = document.querySelector('.editor-component[data-inkiva-kernel="inkivaya"]') as HTMLElement | null
            const h2 = Array.from(
              document.querySelectorAll('.editor-component[data-inkiva-kernel="inkivaya"] > h2')
            ).find(el => el.textContent?.includes('Target Bottom')) as HTMLElement | null
            if (!container || !h2) return
            const targetOffset = h2.getBoundingClientRect().top - container.getBoundingClientRect().top
            container.scrollTop = Math.max(0, container.scrollTop + targetOffset - 120)
          })
          await waitScrollSettled(page)
        }

        await expect(target).toBeVisible()
        const beforeBox = await target.boundingBox()
        const beforeScrollTop = await getScrollTop(page)
        expect(beforeBox).not.toBeNull()
        expect(beforeScrollTop).toBeGreaterThan(0)

        // 1. Collapse via toggle button, then expand via ellipsis button.
        const toggle = target.getByTestId('heading-collapse-toggle')
        await target.hover()
        await toggle.click()
        await expect(toggle).toHaveAttribute('aria-expanded', 'false')

        const ellipsis = target.getByTestId('heading-collapse-ellipsis')
        await expect(ellipsis).toBeVisible()
        await ellipsis.click()
        await expect(toggle).toHaveAttribute('aria-expanded', 'true')
        await waitScrollSettled(page)

        const afterEllipsisBox = await target.boundingBox()
        const afterEllipsisScrollTop = await getScrollTop(page)
        expect(afterEllipsisBox).not.toBeNull()
        expect(Math.abs(afterEllipsisBox!.y - beforeBox!.y)).toBeLessThanOrEqual(2)
        expect(Math.abs(afterEllipsisScrollTop - beforeScrollTop)).toBeLessThanOrEqual(2)

        // 2. Collapse & expand via keyboard (Enter on focused toggle) while caret is inside section body.
        await page
          .locator('.mu-container p, .editor-component[data-inkiva-kernel="inkivaya"] p')
          .filter({ hasText: 'Target bottom paragraph 2.' })
          .first()
          .click()
        await toggle.focus()
        await page.keyboard.press('Enter')
        await expect(toggle).toHaveAttribute('aria-expanded', 'false')

        await toggle.focus()
        await page.keyboard.press('Enter')
        await expect(toggle).toHaveAttribute('aria-expanded', 'true')
        await waitScrollSettled(page)

        const afterShortcutBox = await target.boundingBox()
        const afterShortcutScrollTop = await getScrollTop(page)
        expect(afterShortcutBox).not.toBeNull()
        expect(Math.abs(afterShortcutBox!.y - beforeBox!.y)).toBeLessThanOrEqual(2)
        expect(Math.abs(afterShortcutScrollTop - beforeScrollTop)).toBeLessThanOrEqual(2)

        await expectNoRendererErrors(app)
      } finally {
        await app.close()
      }
    })

    test('keeps virtualized long-document heading viewport position stable across collapse and expand', async() => {
      const launched = await launchWithMarkdown(buildVirtualizedDoc(), { suppressErrorDialog: true })
      const { app, page } = launched

      try {
        await waitForEditor(page)
        await showSidebarPanel(app, page, 'toc')

        const tocTarget = page.locator('[data-testid="toc-node-label"]').filter({ hasText: 'Section 0120' }).first()
        await expect(tocTarget).toBeVisible({ timeout: 15_000 })
        await tocTarget.click()

        const target = headingLocator(page, 'Section 0120')
        await expect(target).toBeVisible({ timeout: 15_000 })
        await waitScrollSettled(page)

        const beforeBox = await target.boundingBox()
        const beforeScrollTop = await getScrollTop(page)
        expect(beforeBox).not.toBeNull()
        expect(beforeScrollTop).toBeGreaterThan(0)

        // Collapse via toggle button, then expand via toggle button.
        const toggle = target.getByTestId('heading-collapse-toggle')
        await target.hover()
        await toggle.click()
        await expect(toggle).toHaveAttribute('aria-expanded', 'false')
        await waitScrollSettled(page)

        const collapsedBox = await target.boundingBox()
        expect(collapsedBox).not.toBeNull()
        expect(Math.abs(collapsedBox!.y - beforeBox!.y)).toBeLessThanOrEqual(2)

        await toggle.click()
        await expect(toggle).toHaveAttribute('aria-expanded', 'true')
        await waitScrollSettled(page)

        const afterToggleBox = await target.boundingBox()
        const afterToggleScrollTop = await getScrollTop(page)
        expect(afterToggleBox).not.toBeNull()
        expect(Math.abs(afterToggleBox!.y - beforeBox!.y)).toBeLessThanOrEqual(2)
        expect(Math.abs(afterToggleScrollTop - beforeScrollTop)).toBeLessThanOrEqual(2)

        // Also verify expanding via ellipsis button preserves position.
        await target.hover()
        await toggle.click()
        await expect(toggle).toHaveAttribute('aria-expanded', 'false')
        await waitScrollSettled(page)

        const ellipsis = target.getByTestId('heading-collapse-ellipsis')
        await expect(ellipsis).toBeVisible()
        await ellipsis.click()
        await expect(toggle).toHaveAttribute('aria-expanded', 'true')
        await waitScrollSettled(page)

        const afterEllipsisBox = await target.boundingBox()
        const afterEllipsisScrollTop = await getScrollTop(page)
        expect(afterEllipsisBox).not.toBeNull()
        expect(Math.abs(afterEllipsisBox!.y - beforeBox!.y)).toBeLessThanOrEqual(2)
        expect(Math.abs(afterEllipsisScrollTop - beforeScrollTop)).toBeLessThanOrEqual(2)

        await expectNoRendererErrors(app)
      } finally {
        await app.close()
      }
    })
  })
})

// Merged from collapse-end-key-240.spec.ts
test.describe('collapse: End key on 240-heading document (D13)', () => {
  // D13 acceptance: with the trailing section collapsed, Ctrl+End must still reach
  // the last visible content - before and after a restart - and it must not expand
  // the section or move the caret to the document start.

  const SECTIONS = 240
  const pad = (value: number) => String(value).padStart(4, '0')
  const LONG_DOCUMENT = (() => {
    const lines = ['# Long document', '']
    for (let i = 1; i <= SECTIONS; i += 1) {
      lines.push(`## Section ${pad(i)}`, '', `Body of section ${pad(i)}.`, '')
      if (i % 4 === 0) { lines.push(`### Sub ${pad(i)}`, '', `Child body ${pad(i)}.`, '') }
    }
    return lines.join('\n')
  })()
  const LAST = 'Section 0240'

  // Where the caret ended up, and whether that heading is inside the visible viewport.
  const caretState = async(page: Page) => await page.evaluate(() => {
    const selection = window.getSelection()
    const anchor = selection?.anchorNode ?? null
    const node = anchor?.nodeType === 3 ? anchor.parentElement : (anchor as HTMLElement | null)
    const container = (document.querySelector('.mu-container')?.parentElement ??
      document.querySelector('.editor-component[data-inkiva-kernel="inkivaya"]')) as HTMLElement | null
    const headingNode = node?.closest('h1, h2, h3, h4, h5, h6') as HTMLElement | null
    const box = headingNode?.getBoundingClientRect() ?? null
    const view = container?.getBoundingClientRect() ?? null
    return {
      caretText: node?.textContent?.slice(0, 40) ?? null,
      inHeading: Boolean(headingNode),
      visibleInViewport: Boolean(box && view && box.top >= view.top - 2 && box.bottom <= view.bottom + 2)
    }
  })

  const heading = (page: Page, text: string) =>
    page.locator(
      '.mu-container > h2, .mu-container > .mu-virtual-segment > h2, .editor-component[data-inkiva-kernel="inkivaya"] > h2'
    ).filter({ hasText: text }).first()

  test.describe.configure({ timeout: 240_000 })

  test('Ctrl+End reaches a collapsed trailing section and keeps its state across a restart', async() => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'inkiva-endkey-'))
    const file = path.join(dir, 'long.md')
    const userDataDir = path.join(dir, 'userdata')
    fs.mkdirSync(userDataDir)
    fs.writeFileSync(file, LONG_DOCUMENT)

    // session 1: baseline - an expanded document ends at the real document end
    const first = await launchElectron([file], { userDataDir, suppressErrorDialog: true })
    await waitForEditor(first.page)
    await first.page.locator('.mu-container p, .editor-component[data-inkiva-kernel="inkivaya"] p:not(:empty)').first().click()
    await first.page.keyboard.press('Control+End')
    await expect(heading(first.page, LAST)).toBeVisible({ timeout: 15000 })
    // the real document end must be on screen, not just a mounted block
    await expect(first.page.locator('.mu-container p, .mu-virtual-segment p, .editor-component[data-inkiva-kernel="inkivaya"] p').filter({ hasText: 'Child body 0240.' }).first())
      .toBeVisible({ timeout: 15_000 })

    const toggle = heading(first.page, LAST).getByTestId('heading-collapse-toggle')
    await toggle.click()
    await expect(toggle).toHaveAttribute('aria-expanded', 'false', { timeout: 10_000 })
    await first.app.close()
    await new Promise((resolve) => setTimeout(resolve, 1500))

    // session 2: restored collapsed tail - Ctrl+End must still get there
    const second = await launchElectron([file], { userDataDir, suppressErrorDialog: true })
    await waitForEditor(second.page)
    await second.page.locator('.mu-container p, .editor-component[data-inkiva-kernel="inkivaya"] p:not(:empty)').first().click()
    await second.page.keyboard.press('Control+End')

    const restoredHeading = heading(second.page, LAST)
    await expect(restoredHeading).toBeVisible({ timeout: 15_000 })
    await expect(restoredHeading.getByTestId('heading-collapse-toggle')).toHaveAttribute('aria-expanded', 'false')
    await expect.poll(async() => (await caretState(second.page)).inHeading).toBe(true)
    const caret = await caretState(second.page)
    expect(caret.caretText).toContain('Section 0240')
    expect(caret.visibleInViewport).toBe(true)

    // expanding it must keep Ctrl+End working for the now longer document
    await restoredHeading.getByTestId('heading-collapse-toggle').click()
    await expect(restoredHeading.getByTestId('heading-collapse-toggle')).toHaveAttribute('aria-expanded', 'true')
    await second.page.locator('.mu-container p, .editor-component[data-inkiva-kernel="inkivaya"] p:not(:empty)').first().click()
    await second.page.keyboard.press('Control+End')
    await expect(second.page.locator('.mu-container p, .mu-virtual-segment p, .editor-component[data-inkiva-kernel="inkivaya"] p').filter({ hasText: 'Child body 0240.' }).first())
      .toBeVisible({ timeout: 15_000 })
    await second.app.close()
  })
})
