import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { createPinia, setActivePinia } from 'pinia'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { useWordGoalStore } from '@/store/wordGoal'

const readDesktop = (rel: string): string =>
  readFileSync(resolve(process.cwd(), rel), 'utf8').replace(/\r\n/g, '\n')

describe('BL-012 Word Goal Store, StatusBar Ring, Popover & i18n/Token Contracts', () => {
  beforeEach(() => {
    setActivePinia(createPinia())
  })

  it('manages unset/set/clear goal lifecycle with structuredClone-safe IPC calls', async() => {
    const saveCalls: unknown[] = []
    Object.defineProperty(window, 'wordGoal', {
      configurable: true,
      value: {
        load: vi.fn(async() => null),
        save: vi.fn(async(_pathname: string | null, input: unknown) => {
          structuredClone(input)
          saveCalls.push(input)
          return { ...(input as { target: number; unit: 'words' | 'chars' }), updatedAt: 100 }
        }),
        clear: vi.fn(async() => true)
      }
    })

    const store = useWordGoalStore()
    expect(store.getGoal('/tmp/doc.md', 'tab-1')).toBeNull()

    await store.saveGoal('/tmp/doc.md', { target: 2000, unit: 'words' }, 'tab-1')
    expect(saveCalls).toEqual([{ target: 2000, unit: 'words' }])
    expect(store.getGoal('/tmp/doc.md', 'tab-1')).toMatchObject({ target: 2000, unit: 'words' })

    await store.clearGoal('/tmp/doc.md', 'tab-1')
    expect(store.getGoal('/tmp/doc.md', 'tab-1')).toBeNull()
  })

  it('renders statusbar ring only when goal is set, protects 550px width without hiding statusbar-eol, and adds 0 CSS tokens', () => {
    const tokensCss = readDesktop('src/renderer/src/assets/styles/design-tokens.css')
    expect(tokensCss).not.toContain('--word-goal-')

    const statusBarVue = readDesktop('src/renderer/src/components/statusBar/EditorStatusBar.vue')
    const popoverVue = readDesktop('src/renderer/src/components/statusBar/WordGoalPopover.vue')

    expect(statusBarVue).toContain('statusbar-word-goal-ring')
    expect(statusBarVue).toContain('WordGoalPopover')
    expect(statusBarVue).toContain('v-if="wordGoalProgress"')
    expect(popoverVue).toContain('word-goal-eol-toggle')
    expect(statusBarVue).toMatch(/@media \(max-width:\s*600px\)[\s\S]*\.word-goal-pct/)
    expect(statusBarVue).toMatch(
      /@media \(max-width:\s*600px\)[\s\S]*\.statusbar-mode-focus[\s\S]*\.statusbar-mode-typewriter[\s\S]*display:\s*none/
    )
    expect(popoverVue).not.toMatch(/[\u4e00-\u9fff]/)

    const en = JSON.parse(readDesktop('static/locales/en.json'))
    const zh = JSON.parse(readDesktop('static/locales/zh-CN.json'))
    for (const locale of [en, zh]) {
      expect(locale.wordGoal.title).toBeTruthy()
      expect(locale.wordGoal.clear).toBeTruthy()
      expect(locale.wordGoal.save).toBeTruthy()
      expect(locale.wordGoal.reached).toBeTruthy()
      expect(locale.wordGoal.sidecarNote).toBeTruthy()
    }
  })
})
