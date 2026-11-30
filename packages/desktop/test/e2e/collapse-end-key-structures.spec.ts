import { expect, test } from '@playwright/test'
import type { Page } from 'playwright'
import * as fs from 'node:fs'
import * as os from 'node:os'
import * as path from 'node:path'
import { launchElectron, waitForEditor } from './helpers'

const EMPTY_CODE = ['# Doc', '', '## Section', '', 'Body of section.', '', '```', '', '```', ''].join('\n')
const EMPTY_LIST_ITEM = ['# Doc', '', '## Section', '', 'Body of section.', '', '- item one', '- ', ''].join('\n')

const caretInfo = async(page: Page) => await page.evaluate(() => {
  const selection = window.getSelection()
  const node = selection?.focusNode as HTMLElement | null
  const element = (node?.nodeType === 3 ? node.parentElement : node) as HTMLElement | null
  const blocks = Array.from(document.querySelectorAll('.mu-container > *'))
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
      await page.locator('.mu-container').click({ position: { x: 5, y: 5 } })
      await page.keyboard.press('Control+End')
      await page.waitForTimeout(900)
      const info = await caretInfo(page)
      console.log('CODE ' + JSON.stringify(info))
      expect(info.caretIsLast).toBe(true)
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
      await page.locator('.mu-container').click({ position: { x: 5, y: 5 } })
      await page.keyboard.press('Control+End')
      await page.waitForTimeout(900)
      const info = await caretInfo(page)
      console.log('LIST ' + JSON.stringify(info))
      expect(info.caretIsLast).toBe(true)
    } finally {
      await app.close()
    }
  } finally {
    try { fs.rmSync(dir, { recursive: true, force: true }) } catch { /* ignore */ }
  }
})
