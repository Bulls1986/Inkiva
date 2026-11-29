import { expect, test } from '@playwright/test'
import type { Page } from 'playwright'
import * as fs from 'node:fs'
import * as os from 'node:os'
import * as path from 'node:path'
import { launchElectron, waitForEditor } from './helpers'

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
const HEADING_SEL = '.mu-container > h2, .mu-container > h3, .mu-container > .mu-virtual-segment > h2, .mu-container > .mu-virtual-segment > h3'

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
  await page.locator('.mu-container').click({ position: { x: 5, y: 5 } })
  await page.keyboard.press('Control+End')
  await page.waitForTimeout(900)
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
        expect(await caretBlock(page)).toContain('Section 0006')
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
        expect(await caretBlock(page)).toContain('Section 0006')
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
        const rootToggle = page.locator('.mu-container > h1').first().getByTestId('heading-collapse-toggle')
        await rootToggle.click()
        await expect.poll(async() => (await rootToggle.getAttribute('aria-expanded')) === 'false').toBe(true)
        await pressEndFromTop(page)
        expect(await caretBlock(page)).toContain('Single root')
        await page.keyboard.press('Control+Home')
        await page.waitForTimeout(600)
        expect(await caretBlock(page)).toContain('Single root')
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
        expect(await caretBlock(page)).toContain('Body of section 0006.')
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
        expect(await caretBlock(page)).toContain('Section 0006')
        await toggleOf(page, 'Section 0006').click()
        await expect.poll(() => isCollapsed(page, 'Section 0006')).toBe(false)
        await page.keyboard.press('Control+End')
        await page.waitForTimeout(900)
        expect(await caretBlock(page)).toContain('Body of section 0006.')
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
        expect(await caretBlock(page)).toContain('Section 0002')
        await toggleOf(page, 'Section 0002').click()
        await expect.poll(() => isCollapsed(page, 'Section 0002')).toBe(false)
        await page.keyboard.press('Control+End')
        await page.waitForTimeout(900)
        expect(await caretBlock(page)).toContain('Body of section 0002.')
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
        expect(await caretBlock(page)).toContain('Body of section 0002.')
      } finally {
        await app.close()
      }
    } finally {
      cleanup(dir)
    }
  })
})
