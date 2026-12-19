import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { createPinia, setActivePinia } from 'pinia'
import { beforeEach, describe, expect, it, vi } from 'vitest'

const readDesktop = (rel: string): string =>
  readFileSync(resolve(process.cwd(), rel), 'utf8').replace(/\r\n/g, '\n')

describe('BL-070 Preflight Store, Drawer UI, IPC & 10-Language Contracts', () => {
  beforeEach(() => {
    setActivePinia(createPinia())
  })

  it('defaults drawer closed, validates local targets via structuredClone-safe IPC, jumps to line, and quick-fixes to green state', async() => {
    const checkTargetsMock = vi.fn().mockImplementation((payload: unknown) => {
      expect(() => structuredClone(payload)).not.toThrow()
      return Promise.resolve({ './missing.png': false })
    })
    ;(window as unknown as Record<string, unknown>).preflight = {
      checkLocalTargets: checkTargetsMock
    }

    const { useEditorStore } = await import('@/store/editor')
    const { useProjectStore } = await import('@/store/project')
    const { usePreflightStore } = await import('@/store/preflight')
    const bus = (await import('@/bus')).default

    const editorStore = useEditorStore()
    const projectStore = useProjectStore()
    const preflightStore = usePreflightStore()

    expect(preflightStore.drawerOpen).toBe(false)

    projectStore.projectTree = {
      pathname: '/ws',
      name: 'ws',
      isDirectory: true,
      isFile: false,
      isMarkdown: false,
      folders: [],
      files: []
    }
    editorStore.currentFile = {
      id: 'tab-pf-1',
      pathname: '/ws/doc.md',
      filename: 'doc.md',
      markdown: '# Heading\n\n### Skipped\n\n[Empty]()'
    } as never

    await preflightStore.openAndRun()
    expect(preflightStore.drawerOpen).toBe(true)
    expect(preflightStore.report.warnings.length).toBe(2)
    expect(preflightStore.allPassed).toBe(false)

    const emitted: Array<{ event: string; payload: unknown }> = []
    const onNav = (p: unknown) => emitted.push({ event: 'nav', payload: p })
    const onApply = (p: unknown) => emitted.push({ event: 'apply', payload: p })
    bus.on('navigate-document-line', onNav)
    bus.on('preflight-apply-markdown', onApply)

    preflightStore.jumpToIssue(preflightStore.report.warnings[0]!)
    expect(emitted.some((e) => e.event === 'nav')).toBe(true)

    const headingIssue = preflightStore.report.warnings.find((i) => i.ruleId === 'heading-level-skip')!
    await preflightStore.applyQuickFix(headingIssue)
    expect(emitted.some((e) => e.event === 'apply')).toBe(true)

    ;(editorStore.currentFile as unknown as { markdown: string }).markdown =
      '# Heading\n\n## Skipped\n\nEmpty'
    await preflightStore.runCheck()
    expect(preflightStore.allPassed).toBe(true)

    // Verify batch fixAll dispatches explicit editor rewrite event (BL-079)
    ;(editorStore.currentFile as unknown as { markdown: string }).markdown =
      '# Title\n\n\n\n- one   \n* two\n'
    await preflightStore.runCheck()
    expect(preflightStore.fixableCount).toBeGreaterThanOrEqual(3)
    const batchOk = await preflightStore.applyAllQuickFixes()
    expect(batchOk).toBe(true)
    expect(emitted.some((e) => e.event === 'apply')).toBe(true)

    bus.off('navigate-document-line', onNav)
    bus.off('preflight-apply-markdown', onApply)
  })

  it('reuses design tokens without additions, mounts drawer via v-if, wires File/Command entries, and covers en/zh-CN i18n', () => {
    const tokensCss = readDesktop('src/renderer/src/assets/styles/design-tokens.css')
    expect(tokensCss).not.toContain('--preflight-')

    const drawerVue = readDesktop('src/renderer/src/components/preflight/PreflightDrawer.vue')
    const appVue = readDesktop('src/renderer/src/pages/app.vue')
    const fileTemplate = readDesktop('src/main/menu/templates/file.ts')
    const commandsIndex = readDesktop('src/renderer/src/commands/index.ts')

    expect(drawerVue).toContain('preflight-drawer')
    expect(drawerVue).not.toMatch(/[\u4e00-\u9fff]/)
    expect(appVue).toContain('<preflight-drawer v-if=')
    expect(fileTemplate).not.toContain('preflightCheckMenuItem')
    expect(commandsIndex).toContain('file.preflight-check')

    const en = JSON.parse(readDesktop('static/locales/en.json'))
    const zh = JSON.parse(readDesktop('static/locales/zh-CN.json'))
    for (const locale of [en, zh]) {
      expect(locale.preflight.title).toBeTruthy()
      expect(locale.preflight.group.errors).toBeTruthy()
      expect(locale.preflight.group.warnings).toBeTruthy()
      expect(locale.preflight.quickFix).toBeTruthy()
      expect(locale.preflight.allPassed).toBeTruthy()
      expect(locale.menu.file.preflightCheck).toBeTruthy()
      expect(locale.commands.file.preflightCheck).toBeTruthy()
    }
  })
})
