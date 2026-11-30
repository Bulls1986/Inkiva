import { expect, test } from '@playwright/test'
import type { Page } from 'playwright'
import * as fs from 'node:fs'
import * as os from 'node:os'
import * as path from 'node:path'
import { launchElectron, waitForEditor } from './helpers'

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
  const container = document.querySelector('.mu-container')?.parentElement as HTMLElement | null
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
  page.locator('.mu-container > h2, .mu-container > .mu-virtual-segment > h2').filter({ hasText: text }).first()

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
  await first.page.locator('.mu-container p').first().click()
  await first.page.keyboard.press('Control+End')
  await first.page.waitForTimeout(1800)
  await expect(heading(first.page, LAST)).toBeVisible({ timeout: 15000 })
  // the real document end must be on screen, not just a mounted block
  await expect(first.page.locator('.mu-container p, .mu-virtual-segment p').filter({ hasText: 'Child body 0240.' }).first())
    .toBeVisible({ timeout: 15_000 })

  const toggle = heading(first.page, LAST).getByTestId('heading-collapse-toggle')
  await toggle.click()
  await expect(toggle).toHaveAttribute('aria-expanded', 'false', { timeout: 10_000 })
  await first.app.close()
  await new Promise((resolve) => setTimeout(resolve, 1500))

  // session 2: restored collapsed tail - Ctrl+End must still get there
  const second = await launchElectron([file], { userDataDir, suppressErrorDialog: true })
  await waitForEditor(second.page)
  await second.page.locator('.mu-container p').first().click()
  await second.page.keyboard.press('Control+End')
  await second.page.waitForTimeout(1800)

  const restoredHeading = heading(second.page, LAST)
  await expect(restoredHeading).toBeVisible({ timeout: 15_000 })
  await expect(restoredHeading.getByTestId('heading-collapse-toggle')).toHaveAttribute('aria-expanded', 'false')
  const caret = await caretState(second.page)
  expect(caret.inHeading).toBe(true)
  expect(caret.caretText).toContain('Section 0240')
  expect(caret.visibleInViewport).toBe(true)

  // expanding it must keep Ctrl+End working for the now longer document
  await restoredHeading.getByTestId('heading-collapse-toggle').click()
  await expect(restoredHeading.getByTestId('heading-collapse-toggle')).toHaveAttribute('aria-expanded', 'true')
  await second.page.locator('.mu-container p').first().click()
  await second.page.keyboard.press('Control+End')
  await second.page.waitForTimeout(1800)
  await expect(second.page.locator('.mu-container p, .mu-virtual-segment p').filter({ hasText: 'Child body 0240.' }).first())
    .toBeVisible({ timeout: 15_000 })
  await second.app.close()
})
