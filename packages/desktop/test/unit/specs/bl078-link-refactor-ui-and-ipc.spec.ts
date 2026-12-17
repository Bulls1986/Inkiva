import fs from 'node:fs'
import path from 'node:path'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { createPinia, setActivePinia } from 'pinia'

const mockState = vi.hoisted(() => ({
  inspect: vi.fn(),
  apply: vi.fn(),
  notify: vi.fn(),
  tabs: [] as Array<{ id: string; pathname: string; markdown: string; isSaved: boolean }>,
  currentFileId: null as string | null,
  rootFolder: '/ws',
  applyExternalRewrite: vi.fn()
}))

vi.mock('@/services/notification', () => ({
  default: { notify: mockState.notify, name: 'notify' }
}))

vi.mock('@/store/editor', () => ({
  useEditorStore: () => ({
    tabs: mockState.tabs,
    currentFile: mockState.tabs.find((t) => t.id === mockState.currentFileId) ?? null,
    APPLY_LINK_REFACTOR_UPDATES: mockState.applyExternalRewrite
  })
}))

vi.mock('@/store/project', () => ({
  useProjectStore: () => ({
    projectTree: { pathname: mockState.rootFolder }
  })
}))

import { useLinkRefactorStore } from '@/store/linkRefactor'

const REPO_ROOT = path.resolve(__dirname, '../../../..')

describe('BL-078 link refactor store, UI & design contracts', () => {
  beforeEach(() => {
    setActivePinia(createPinia())
    vi.clearAllMocks()
    mockState.tabs = [{ id: 'tab-1', pathname: '/ws/index.md', markdown: '[A](./old.md)', isSaved: true }]
    mockState.currentFileId = 'tab-1'
    mockState.rootFolder = '/ws'
    Object.assign(globalThis, {
      window: {
        ...(globalThis.window as unknown as Record<string, unknown> | undefined),
        linkRefactor: {
          inspect: mockState.inspect,
          apply: mockState.apply
        }
      }
    })
  })

  it('stays closed when 0 files reference the moved path', async() => {
    mockState.inspect.mockResolvedValue({
      workspaceRoot: '/ws',
      fromPath: '/ws/orphan.md',
      toPath: '/ws/moved.md',
      pathKind: 'file',
      files: [],
      totalFiles: 0,
      totalLinks: 0,
      truncated: false
    })

    const store = useLinkRefactorStore()
    await store.inspectAfterPathChange({
      fromPath: '/ws/orphan.md',
      toPath: '/ws/moved.md',
      pathKind: 'file'
    })

    expect(store.dialogVisible).toBe(false)
    expect(store.files).toEqual([])
  })

  it('opens 560px preview dialog with default-selected files, supports moveOnly & updateSelected with toast and structuredClone-safe IPC', async() => {
    mockState.inspect.mockResolvedValue({
      workspaceRoot: '/ws',
      fromPath: '/ws/old.md',
      toPath: '/ws/guides/new.md',
      pathKind: 'file',
      totalFiles: 2,
      totalLinks: 3,
      truncated: false,
      files: [
        {
          filePath: '/ws/index.md',
          relativePath: 'index.md',
          matchCount: 2,
          selectedByDefault: true,
          isDirtyOpenTab: false,
          occurrences: [
            {
              line: 1,
              kind: 'link',
              rawDestination: './old.md',
              nextDestination: './guides/new.md',
              rawTargetPath: './old.md',
              nextTargetPath: './guides/new.md'
            }
          ]
        },
        {
          filePath: '/ws/notes.md',
          relativePath: 'notes.md',
          matchCount: 1,
          selectedByDefault: true,
          isDirtyOpenTab: false,
          occurrences: [
            {
              line: 4,
              kind: 'link',
              rawDestination: './old.md#sec',
              nextDestination: './guides/new.md#sec',
              rawTargetPath: './old.md',
              nextTargetPath: './guides/new.md'
            }
          ]
        }
      ]
    })

    const updatedFiles = [
      {
        filePath: '/ws/index.md',
        relativePath: 'index.md',
        updatedCount: 2,
        updatedMarkdown: '[A](./guides/new.md)',
        writtenToDisk: true
      }
    ]
    mockState.apply.mockResolvedValue({
      updatedFiles,
      skippedFiles: [],
      totalUpdatedFiles: 1,
      totalUpdatedLinks: 2,
      snapshotCount: 1
    })

    const store = useLinkRefactorStore()
    await store.inspectAfterPathChange({
      fromPath: '/ws/old.md',
      toPath: '/ws/guides/new.md',
      pathKind: 'file'
    })

    expect(store.dialogVisible).toBe(true)
    expect(store.selectedFilePaths).toEqual(['/ws/index.md', '/ws/notes.md'])

    // Toggle one off
    store.toggleFileSelection('/ws/notes.md')
    expect(store.selectedFilePaths).toEqual(['/ws/index.md'])
    expect(store.selectedLinkCount).toBe(2)

    await store.confirmUpdateSelected()
    expect(mockState.apply).toHaveBeenCalledTimes(1)
    const applyPayload = mockState.apply.mock.calls[0][0]
    expect(() => structuredClone(applyPayload)).not.toThrow()
    expect(applyPayload.selectedFilePaths).toEqual(['/ws/index.md'])
    expect(mockState.applyExternalRewrite).toHaveBeenCalledWith(updatedFiles)
    expect(store.dialogVisible).toBe(false)
    expect(mockState.notify).toHaveBeenCalledTimes(1)

    // Move Only closes without calling apply
    await store.inspectAfterPathChange({
      fromPath: '/ws/old.md',
      toPath: '/ws/guides/new.md',
      pathKind: 'file'
    })
    expect(store.dialogVisible).toBe(true)
    store.moveOnly()
    expect(store.dialogVisible).toBe(false)
    expect(mockState.apply).toHaveBeenCalledTimes(1)
  })

  it('keeps LinkRefactorDialog lazy-mounted, zero hardcoded CJK, 560px modal width, and aligned i18n keys', () => {
    const appVue = fs.readFileSync(
      path.join(REPO_ROOT, 'desktop/src/renderer/src/pages/app.vue'),
      'utf8'
    )
    expect(appVue).toContain('LinkRefactorDialog')
    expect(appVue).toContain('v-if="linkRefactorStore.dialogVisible"')

    const dialogPath = path.join(
      REPO_ROOT,
      'desktop/src/renderer/src/components/linkRefactor/LinkRefactorDialog.vue'
    )
    const dialogSrc = fs.readFileSync(dialogPath, 'utf8')
    expect(dialogSrc).toContain('560px')
    expect(dialogSrc).toContain('260px')
    expect(dialogSrc).toContain('--diff-del-accent')
    expect(dialogSrc).toContain('--diff-add-accent')
    expect(dialogSrc).toContain('--color-info-soft')
    // Zero CJK literals inside SFC markup/script
    expect(/[\u4e00-\u9fff]/.test(dialogSrc)).toBe(false)

    const enJson = JSON.parse(
      fs.readFileSync(path.join(REPO_ROOT, 'desktop/static/locales/en.json'), 'utf8')
    )
    const zhJson = JSON.parse(
      fs.readFileSync(path.join(REPO_ROOT, 'desktop/static/locales/zh-CN.json'), 'utf8')
    )
    expect(enJson.linkRefactor?.title).toBe('Update Relative Links')
    expect(zhJson.linkRefactor?.title).toBe('更新相对链接')
    expect(enJson.linkRefactor?.moveOnly).toBeTruthy()
    expect(enJson.linkRefactor?.updateAll).toBeTruthy()
  })
})
