import { expect, test } from '@playwright/test'
import type { ElectronApplication, Page } from 'playwright'
import * as fs from 'node:fs'
import * as os from 'node:os'
import * as path from 'node:path'
import {
  launchElectron,
  waitForEditor,
  waitForMenuReady,
  enterSourceMode,
  exitSourceMode,
  installMessageBoxCapture,
  getMessageBoxCalls,
  sendIpcToRenderer
} from './helpers'
import { isInkivayaActive, KERNEL_SELECTORS } from './kernelSelectors'

const CORPUS_DIR = path.resolve(
  __dirname,
  '../../../muya/test/spec/fixtures/git-fidelity-corpus'
)

const isDirty = (page: Page): Promise<boolean> =>
  page.evaluate(() => !!document.querySelector('.editor-tabs li.unsaved'))

const saveAndWaitClean = async(app: ElectronApplication, page: Page): Promise<void> => {
  await sendIpcToRenderer(app, 'mt::editor-ask-file-save')
  await expect.poll(() => isDirty(page), { timeout: 10000 }).toBe(false)
}

const copyCorpusFixtureToTemp = (filename: string): { dir: string; filePath: string; original: Buffer } => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'inkiva-m3-fidelity-'))
  const src = path.join(CORPUS_DIR, filename)
  const original = fs.readFileSync(src)
  const filePath = path.join(dir, filename)
  fs.writeFileSync(filePath, original)
  return { dir, filePath, original }
}

const GATE1_FIXTURES = [
  { filename: '04-flink-kafka.md', label: 'frontmatter + mixed list + HTML + code empty lines' },
  { filename: '07-druid-moving-average-readme.md', label: 'Setext headings (===)' },
  { filename: '11-rocketmq-best-practice-en.md', label: 'CRLF line endings + table' },
  { filename: '15-eslint-readme.md', label: 'lazy 1. ordered lists + HTML' },
  { filename: '19-braces-readme.md', label: 'table + [^1] + details HTML' }
]

test.describe('BL-018 Stage A Fidelity Gates (real Electron)', () => {
  for (const fixture of GATE1_FIXTURES) {
    test(`Gate 1 zero-false-dirty: open -> scroll -> collapse/expand -> source toggle -> close (${fixture.filename}: ${fixture.label})`, async() => {
      test.setTimeout(90_000)
      const { dir, filePath, original } = copyCorpusFixtureToTemp(fixture.filename)
      let app: ElectronApplication | undefined
      try {
        const launched = await launchElectron([filePath], {
          waitForReady: false,
          suppressErrorDialog: true
        })
        app = launched.app
        const { page } = launched
        await waitForEditor(page)
        await waitForMenuReady(app)
        await installMessageBoxCapture(app, 3)
        await page.waitForTimeout(400)

        expect(await isDirty(page)).toBe(false)

        // Scroll down and back up
        await page.evaluate(() => {
          const scroller = document.querySelector('.editor-wrapper') as HTMLElement | null
          if (scroller) {
            scroller.scrollTop = Math.min(400, scroller.scrollHeight)
            scroller.scrollTop = 0
          }
        })
        await page.waitForTimeout(150)

        // Collapse then expand first collapsible heading if a visible toggle exists
        const visibleToggle = page
          .locator('.mu-heading-collapse-toggle:not([hidden]):not(.mu-heading-collapse-toggle-hidden)')
          .first()
        if ((await visibleToggle.count()) > 0) {
          await visibleToggle.focus()
          await page.keyboard.press('Enter')
          await expect(visibleToggle).toHaveAttribute('aria-expanded', 'false')
          await visibleToggle.focus()
          await page.keyboard.press('Enter')
          await expect(visibleToggle).toHaveAttribute('aria-expanded', 'true')
        }
        expect(await isDirty(page)).toBe(false)

        // Toggle Source Mode on and back off without editing
        await enterSourceMode(page, app)
        await page.waitForTimeout(200)
        await exitSourceMode(page, app)
        await page.waitForTimeout(400)

        // Must remain 100% clean (zero false dirty)
        expect(await isDirty(page)).toBe(false)

        // Close window: clean tab must close immediately with zero unsaved prompts
        const closePromise = page.waitForEvent('close', { timeout: 10000 })
        await page.evaluate(() => {
          window.electron.ipcRenderer.send('mt::win::close')
        })
        await closePromise
        expect(page.isClosed()).toBe(true)
        expect(fs.readFileSync(filePath).equals(original)).toBe(true)
      } finally {
        if (app) {
          try {
            await app.close()
          } catch {
            /* window may already be closed */
          }
        }
        fs.rmSync(dir, { recursive: true, force: true })
      }
    })
  }

  test('Gate 2 & Gate 3: CRLF preserved + idempotent re-save diff = 0 on 11-rocketmq-best-practice-en.md', async() => {
    test.setTimeout(90_000)
    const { dir, filePath } = copyCorpusFixtureToTemp('11-rocketmq-best-practice-en.md')
    let app: ElectronApplication | undefined
    try {
      const launched = await launchElectron([filePath], {
        waitForReady: false,
        suppressErrorDialog: true
      })
      app = launched.app
      const { page } = launched
      await waitForEditor(page)
      await waitForMenuReady(app)
      await page.waitForTimeout(400)

      // Edit one paragraph line in WYSIWYG mode
      const edited = await page.evaluate(() => {
        const paras = Array.from(document.querySelectorAll('.editor-component p.mu-paragraph span.mu-paragraph-content'))
        const target = paras.find((el) => (el.textContent ?? '').includes('Producer')) as HTMLElement | undefined
        if (!target) return false
        const range = document.createRange()
        range.selectNodeContents(target)
        range.collapse(false)
        const sel = window.getSelection()
        sel?.removeAllRanges()
        sel?.addRange(range)
        document.dispatchEvent(new Event('selectionchange'))
        return true
      })
      if (edited) {
        await page.keyboard.type(' [edited]', { delay: 0 })
        await expect.poll(() => isDirty(page), { timeout: 5000 }).toBe(true)
        await saveAndWaitClean(app, page)
      }

      const savedOnce = fs.readFileSync(filePath, 'utf8')
      expect(savedOnce).toContain('\r\n')
      await app.close()
      app = undefined

      // Gate 3: reopen saved file -> toggle source -> save again -> exact byte equality
      const relaunched = await launchElectron([filePath], {
        waitForReady: false,
        suppressErrorDialog: true
      })
      app = relaunched.app
      const page2 = relaunched.page
      await waitForEditor(page2)
      await waitForMenuReady(app)
      await page2.waitForTimeout(400)

      expect(await isDirty(page2)).toBe(false)
      await enterSourceMode(page2, app)
      await exitSourceMode(page2, app)
      await page2.waitForTimeout(300)
      expect(await isDirty(page2)).toBe(false)

      await saveAndWaitClean(app, page2)
      const savedTwice = fs.readFileSync(filePath, 'utf8')
      expect(savedTwice).toBe(savedOnce)
    } finally {
      if (app) {
        try {
          await app.close()
        } catch {
          /* ignore */
        }
      }
      fs.rmSync(dir, { recursive: true, force: true })
    }
  })

  test('fresh-install default preserves leading/trailing empty lines in code blocks after unrelated edit + save', async() => {
    test.setTimeout(90_000)
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'inkiva-m3-code-empty-'))
    const filePath = path.join(dir, 'code-empty.md')
    const initial = [
      '# Code Block Fidelity',
      '',
      'First paragraph line.',
      '',
      '```ts',
      '',
      'const preserved = true',
      '',
      '```',
      '',
      'Tail paragraph line.',
      ''
    ].join('\n')
    fs.writeFileSync(filePath, initial, 'utf8')

    let app: ElectronApplication | undefined
    try {
      const launched = await launchElectron([filePath], {
        waitForReady: false,
        suppressErrorDialog: true
      })
      app = launched.app
      const { page } = launched
      await waitForEditor(page)
      await waitForMenuReady(app)
      await page.waitForTimeout(400)

      expect(await isDirty(page)).toBe(false)

      // Toggle Source Mode on and off without edits -> must stay clean and keep code block empty lines
      await enterSourceMode(page, app)
      await exitSourceMode(page, app)
      await page.waitForTimeout(300)
      expect(await isDirty(page)).toBe(false)

      // Edit only the first paragraph line and save
      if (await isInkivayaActive(page)) {
        const targetPara = page
          .locator(`.editor-component :is(${KERNEL_SELECTORS.paragraphText})`)
          .filter({ hasText: 'First paragraph line.' })
          .first()
        await targetPara.click()
        await page.keyboard.press(process.platform === 'darwin' ? 'Meta+ArrowRight' : 'End')
      } else {
        const placed = await page.evaluate(() => {
          const paras = Array.from(document.querySelectorAll('.editor-component p.mu-paragraph span.mu-paragraph-content'))
          const target = paras.find((el) => (el.textContent ?? '').includes('First paragraph line.')) as HTMLElement | undefined
          if (!target) return false
          const range = document.createRange()
          range.selectNodeContents(target)
          range.collapse(false)
          const sel = window.getSelection()
          sel?.removeAllRanges()
          sel?.addRange(range)
          document.dispatchEvent(new Event('selectionchange'))
          return true
        })
        expect(placed).toBe(true)
      }
      await page.keyboard.type(' Updated.', { delay: 0 })
      await expect.poll(() => isDirty(page), { timeout: 5000 }).toBe(true)
      await saveAndWaitClean(app, page)

      const saved = fs.readFileSync(filePath, 'utf8').replace(/\r\n/g, '\n')
      expect(saved).toBe(initial.replace('First paragraph line.', 'First paragraph line. Updated.'))
    } finally {
      if (app) {
        try {
          await app.close()
        } catch {
          /* ignore */
        }
      }
      fs.rmSync(dir, { recursive: true, force: true })
    }
  })

  test('tab switch onto second document + source toggle does not falsely mark dirty', async() => {
    test.setTimeout(90_000)
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'inkiva-m3-tab-switch-'))
    const fileA = path.join(dir, 'a.md')
    const fileB = path.join(dir, 'b.md')
    fs.writeFileSync(fileA, '# Doc A\n\n* star item\n', 'utf8')
    fs.writeFileSync(fileB, '# Doc B\n\n+ plus item\n\n| col |\n| - |\n| val |\n', 'utf8')

    let app: ElectronApplication | undefined
    try {
      const launched = await launchElectron([fileA, fileB], {
        waitForReady: false,
        suppressErrorDialog: true
      })
      app = launched.app
      const { page } = launched
      await waitForEditor(page)
      await waitForMenuReady(app)
      await page.waitForTimeout(400)

      // Click the inactive tab to switch tabs cleanly, then toggle source mode on/off
      const tabs = page.locator('.editor-tabs li')
      const tabCount = await tabs.count()
      expect(tabCount).toBe(2)
      const inactiveTab = page.locator('.editor-tabs li:not(.active)').first()
      await inactiveTab.click()
      await page.waitForTimeout(400)
      expect(await isDirty(page)).toBe(false)

      await enterSourceMode(page, app)
      await exitSourceMode(page, app)
      await page.waitForTimeout(400)
      expect(await isDirty(page)).toBe(false)
    } finally {
      if (app) {
        try {
          await app.close()
        } catch {
          /* ignore */
        }
      }
      fs.rmSync(dir, { recursive: true, force: true })
    }
  })
})
