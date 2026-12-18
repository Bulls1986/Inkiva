import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { createPinia, setActivePinia } from 'pinia'
import { beforeEach, describe, expect, it, vi } from 'vitest'

const readDesktop = (rel: string): string =>
  readFileSync(resolve(process.cwd(), rel), 'utf8').replace(/\r\n/g, '\n')

describe('BL-065 Sidebar Tags & Tasks Aggregation Panel & Store', () => {
  beforeEach(() => {
    setActivePinia(createPinia())
  })

  it('builds nested tag tree, filters tasks, navigates to file/line, and ignores stale scan responses', async() => {
    let resolveFirst!: (val: unknown) => void
    const firstScanPromise = new Promise((resolve) => {
      resolveFirst = resolve
    })
    const scanMock = vi
      .fn()
      .mockReturnValueOnce(firstScanPromise)
      .mockResolvedValueOnce({
        workspaceRoot: '/wsB',
        scannedFiles: 5000,
        truncated: true,
        maxFiles: 5000,
        hasInkivaIgnore: false,
        tags: [
          {
            tag: 'dev/v015/ui',
            count: 2,
            occurrences: [
              { filePath: '/wsB/spec.md', relativePath: 'spec.md', fileName: 'spec.md', line: 4, source: 'inline' },
              { filePath: '/wsB/plan.md', relativePath: 'plan.md', fileName: 'plan.md', line: 9, source: 'inline' }
            ]
          },
          {
            tag: 'dev/api',
            count: 1,
            occurrences: [
              { filePath: '/wsB/api.md', relativePath: 'api.md', fileName: 'api.md', line: 2, source: 'frontmatter' }
            ]
          }
        ],
        tasks: [
          {
            id: '/wsB/spec.md:12',
            filePath: '/wsB/spec.md',
            relativePath: 'spec.md',
            fileName: 'spec.md',
            line: 12,
            text: 'Finish tags panel',
            checked: false,
            marker: '-',
            indent: ''
          },
          {
            id: '/wsB/spec.md:15',
            filePath: '/wsB/spec.md',
            relativePath: 'spec.md',
            fileName: 'spec.md',
            line: 15,
            text: 'Completed item',
            checked: true,
            marker: '-',
            indent: ''
          }
        ]
      })

    const toggleTaskMock = vi.fn().mockResolvedValue({
      ok: true,
      checked: true
    })
    const sendMock = vi.fn()

    ;(window as unknown as Record<string, unknown>).tagsTasks = {
      scan: scanMock,
      toggleTask: toggleTaskMock
    }
    ;(window as unknown as Record<string, unknown>).electron = {
      ipcRenderer: {
        send: sendMock,
        invoke: vi.fn(),
        on: vi.fn(),
        once: vi.fn(),
        removeListener: vi.fn(),
        removeAllListeners: vi.fn()
      }
    }

    const { useTagsTasksStore } = await import('@/store/tagsTasks')
    const store = useTagsTasksStore()

    const p1 = store.scanWorkspace('/wsA')
    const p2 = store.scanWorkspace('/wsB')
    await p2

    resolveFirst({
      workspaceRoot: '/wsA',
      scannedFiles: 1,
      truncated: false,
      maxFiles: 5000,
      hasInkivaIgnore: false,
      tags: [{ tag: 'stale', count: 1, occurrences: [] }],
      tasks: []
    })
    await p1

    expect(store.workspaceRoot).toBe('/wsB')
    expect(store.truncated).toBe(true)
    expect(store.filteredTasks.map((t) => t.line)).toEqual([12])

    store.setTaskStatusFilter('all')
    expect(store.filteredTasks.map((t) => t.line)).toEqual([12, 15])

    // Nested tag tree reflects dev -> api & dev -> v015 -> ui
    expect(store.nestedTagTree.map((n) => n.segment)).toEqual(['dev'])
    expect(store.nestedTagTree[0]?.children.map((n) => n.segment)).toEqual(['api', 'v015'])

    // Click jumps directly to file & line
    store.openLocation('/wsB/spec.md', 12)
    expect(sendMock).toHaveBeenCalledWith('mt::open-file', '/wsB/spec.md', { line: 12 })

    // Toggling task updates checked state & emits toast
    const ok = await store.toggleTask(store.tasks[0])
    expect(ok).toBe(true)
    expect(toggleTaskMock).toHaveBeenCalledWith(
      expect.objectContaining({
        workspaceRoot: '/wsB',
        filePath: '/wsB/spec.md',
        line: 12,
        expectedChecked: false,
        nextChecked: true
      })
    )
    expect(store.tasks[0]?.checked).toBe(true)
    expect(store.lastWritebackToast).toContain('spec.md:L12')
  })

  it('defines BL-065 tokens, UI panel, sidebar navigation, i18n keys, and keeps Wave 2 files untouched', () => {
    const tokensCss = readDesktop('src/renderer/src/assets/styles/design-tokens.css')
    expect(tokensCss).toContain('--tag-pill-bg: rgb(107 70 193 / 8%);')
    expect(tokensCss).toContain('--tag-pill-text: #5B35B2;')
    expect(tokensCss).toContain('--tag-pill-bg: rgb(184 153 240 / 14%);')
    expect(tokensCss).toContain('--tag-pill-text: #C9B2F6;')
    expect(tokensCss).toContain('--tag-pill-bg: rgb(100 69 168 / 9%);')
    expect(tokensCss).toContain('--tag-pill-text: #553896;')

    const sidebarHelp = readDesktop('src/renderer/src/components/sideBar/help.ts')
    const sidebarIndex = readDesktop('src/renderer/src/components/sideBar/index.vue')
    const panelVue = readDesktop('src/renderer/src/components/sideBar/TagsTasksPanel.vue')

    expect(sidebarHelp).not.toContain("id: 'tags-tasks'")
    expect(sidebarIndex).not.toContain("rightColumn === 'tags-tasks'")
    expect(sidebarIndex).not.toContain("'sidebar-tags-tasks-button'")
    expect(panelVue).not.toMatch(/[\u4e00-\u9fff]/)
    expect(panelVue).toContain('cap-banner')
    expect(panelVue).toContain('type="checkbox"')

    const en = JSON.parse(readDesktop('static/locales/en.json'))
    const zh = JSON.parse(readDesktop('static/locales/zh-CN.json'))
    for (const locale of [en, zh]) {
      expect(locale.sideBar.icons.tagsTasks).toBeTruthy()
      expect(locale.sideBar.aggregate.tags).toBeTruthy()
      expect(locale.sideBar.aggregate.tasks).toBeTruthy()
      expect(locale.sideBar.aggregate.openOnly).toBeTruthy()
      expect(locale.sideBar.aggregate.allTasks).toBeTruthy()
      expect(locale.sideBar.aggregate.scanCapNotice).toBeTruthy()
    }
  })
})
