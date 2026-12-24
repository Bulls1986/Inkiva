import { mkdtempSync, mkdirSync, readFileSync, realpathSync, writeFileSync, rmSync } from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { resolve } from 'node:path'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { createPinia, setActivePinia } from 'pinia'
import { ref, defineComponent, h, nextTick, createApp } from 'vue'
import { useViewMorphStore } from '@/store/viewMorph'
import { useEditorStore } from '@/store/editor'
import { useFocusTrap } from '@/composables/useFocusTrap'
import { fuzzySearchPaths } from '@/node/workspaceSearch'
import { executeBatchRefactor, rollbackBatchRefactor } from '../../../src/main/workspaceExt/batchRefactorService'

const repoRoot = resolve(__dirname, '../../../../..')
const readSrc = (rel: string): string => readFileSync(resolve(repoRoot, rel), 'utf-8')

describe('v0.17.0 R2 Stream B: BL-138 viewMorph联动/脏Tab守卫/纯重命名刷新', () => {
  beforeEach(() => {
    setActivePinia(createPinia())
  })

  afterEach(() => {
    vi.restoreAllMocks()
  })

  it('clears lastBatchRefactorSnapshotId and count when switching or closing workspace', async() => {
    const store = useViewMorphStore()
    store.lastBatchRefactorSnapshotId = 'snap-123'
    store.lastBatchRefactorModifiedCount = 4

    await store.hydrateForWorkspace(null)
    expect(store.lastBatchRefactorSnapshotId).toBeNull()
    expect(store.lastBatchRefactorModifiedCount).toBe(0)

    store.lastBatchRefactorSnapshotId = 'snap-456'
    store.lastBatchRefactorModifiedCount = 2
    await store.hydrateForWorkspace('/ws-b')
    expect(store.lastBatchRefactorSnapshotId).toBeNull()
    expect(store.lastBatchRefactorModifiedCount).toBe(0)
  })

  it('refreshes index on pure rename (modifiedFiles empty, renamedPaths non-empty)', async() => {
    const store = useViewMorphStore()
    const scanMock = vi.fn().mockResolvedValue({
      workspaceRoot: '/ws',
      totalFiles: 1,
      skippedEncryptedCount: 0,
      truncated: false,
      entries: []
    })
    const execMock = vi.fn().mockResolvedValue({
      ok: true,
      snapshotId: 'snap-rename-only',
      modifiedFiles: [],
      renamedPaths: [{ fromPath: '/ws/old 0123456789abcdef0123456789abcdef.md', toPath: '/ws/old.md', kind: 'file' }],
      skippedEncryption: [],
      skippedReadOnly: [],
      skippedSymlinks: [],
      previews: []
    })
    Object.assign(window, {
      workspaceIndex: { scanWorkspace: scanMock },
      workspaceExt: { executeBatchRefactor: execMock }
    })
    store.workspaceRoot = '/ws'

    const res = await store.executeRefactor([{ kind: 'notion-strip-hex-id' }])
    expect(res.ok).toBe(true)
    expect(scanMock).toHaveBeenCalledTimes(1)
  })

  it('blocks executeRefactor and rollbackRefactor when workspace has dirty open tabs', async() => {
    const viewMorph = useViewMorphStore()
    const editorStore = useEditorStore()
    const execMock = vi.fn()
    const rollbackMock = vi.fn()
    Object.assign(window, {
      workspaceExt: {
        executeBatchRefactor: execMock,
        rollbackBatchRefactor: rollbackMock
      }
    })
    viewMorph.workspaceRoot = '/ws'
    editorStore.tabs = [
      {
        id: 'tab-dirty',
        pathname: '/ws/note.md',
        filename: 'note.md',
        markdown: 'unsaved',
        isSaved: false
      } as unknown as typeof editorStore.tabs[number]
    ]

    const execRes = await viewMorph.executeRefactor([{ kind: 'notion-strip-hex-id' }])
    expect(execRes.ok).toBe(false)
    expect(execMock).not.toHaveBeenCalled()

    const rbRes = await viewMorph.rollbackRefactor('snap-1')
    expect(rbRes.ok).toBe(false)
    expect(rollbackMock).not.toHaveBeenCalled()
  })

  it('syncs clean open tab pathname, filename, and disk content after executeRefactor and rollbackRefactor', async() => {
    const viewMorph = useViewMorphStore()
    const editorStore = useEditorStore()
    const readFileMock = vi.fn().mockImplementation(async(p: string) => {
      if (p === '/ws/notes/a.md') return 'reloaded new'
      if (p === '/ws/notes 0123456789abcdef0123456789abcdef/a.md') return 'reloaded old'
      return ''
    })
    Object.assign(window, {
      fileUtils: { ...(window.fileUtils ?? {}), readFile: readFileMock },
      workspaceIndex: { scanWorkspace: vi.fn().mockResolvedValue({ workspaceRoot: '/ws', totalFiles: 1, skippedEncryptedCount: 0, truncated: false, entries: [] }) },
      workspaceExt: {
        executeBatchRefactor: vi.fn().mockResolvedValue({
          ok: true,
          snapshotId: 'snap-sync',
          modifiedFiles: ['/ws/notes/a.md'],
          renamedPaths: [
            {
              fromPath: '/ws/notes 0123456789abcdef0123456789abcdef',
              toPath: '/ws/notes',
              kind: 'directory'
            }
          ],
          skippedEncryption: [],
          skippedReadOnly: [],
          skippedSymlinks: [],
          previews: []
        }),
        rollbackBatchRefactor: vi.fn().mockResolvedValue({
          ok: true,
          snapshotId: 'snap-sync',
          restoredFiles: ['/ws/notes 0123456789abcdef0123456789abcdef/a.md'],
          restoredRenames: [
            {
              fromPath: '/ws/notes 0123456789abcdef0123456789abcdef',
              toPath: '/ws/notes',
              kind: 'directory'
            }
          ]
        })
      }
    })
    viewMorph.workspaceRoot = '/ws'
    const tab = {
      id: 'tab-clean',
      pathname: '/ws/notes 0123456789abcdef0123456789abcdef/a.md',
      filename: 'a.md',
      markdown: 'old',
      isSaved: true
    } as unknown as typeof editorStore.tabs[number]
    editorStore.tabs = [tab]

    await viewMorph.executeRefactor([{ kind: 'notion-strip-hex-id' }])
    expect(tab.pathname).toBe('/ws/notes/a.md')
    expect(tab.markdown).toBe('reloaded new')

    await viewMorph.rollbackRefactor('snap-sync')
    expect(tab.pathname).toBe('/ws/notes 0123456789abcdef0123456789abcdef/a.md')
    expect(tab.markdown).toBe('reloaded old')
  })

  it('syncs open clean tab across real executeBatchRefactor and rollbackBatchRefactor for compound dir + file rename', async() => {
    const ws = realpathSync(mkdtempSync(path.join(os.tmpdir(), 'inkiva-r2-compound-')))
    const snap = realpathSync(mkdtempSync(path.join(os.tmpdir(), 'inkiva-r2-compound-snap-')))
    try {
      const hex = '0123456789abcdef0123456789abcdef'
      const oldDir = path.join(ws, `Guide ${hex}`)
      const oldFile = path.join(oldDir, `Note ${hex}.md`)
      const newDir = path.join(ws, 'Guide')
      const newFile = path.join(newDir, 'Note.md')
      mkdirSync(oldDir)
      writeFileSync(oldFile, '# Title\nbody\n', 'utf8')

      const viewMorph = useViewMorphStore()
      const editorStore = useEditorStore()
      const scanMock = vi.fn().mockResolvedValue({
        workspaceRoot: ws,
        totalFiles: 1,
        skippedEncryptedCount: 0,
        truncated: false,
        entries: []
      })
      const readFileMock = vi.fn().mockImplementation(async(p: string) => readFileSync(p, 'utf8'))
      Object.assign(window, {
        fileUtils: { ...(window.fileUtils ?? {}), readFile: readFileMock },
        workspaceIndex: { scanWorkspace: scanMock },
        workspaceExt: {
          executeBatchRefactor: (opts: { rules: Parameters<typeof executeBatchRefactor>[0]['rules'] }) =>
            executeBatchRefactor({
              workspaceRoot: ws,
              rules: opts.rules,
              dryRun: false,
              snapshotBaseDir: snap
            }),
          rollbackBatchRefactor: (opts: { snapshotId: string }) =>
            rollbackBatchRefactor({
              workspaceRoot: ws,
              snapshotId: opts.snapshotId,
              snapshotBaseDir: snap
            })
        }
      })

      viewMorph.workspaceRoot = ws
      const tab = {
        id: 'tab-compound',
        pathname: oldFile,
        filename: `Note ${hex}.md`,
        markdown: '# Title\nbody\n',
        isSaved: true
      } as unknown as typeof editorStore.tabs[number]
      editorStore.tabs = [tab]

      const execRes = await viewMorph.executeRefactor([{ kind: 'notion-strip-hex-id' }])
      expect(execRes.ok).toBe(true)
      expect(execRes.renamedPaths?.length).toBeGreaterThanOrEqual(2)
      expect(tab.pathname).toBe(newFile)
      expect(tab.filename).toBe('Note.md')
      expect(tab.markdown).toBe('# Title\nbody\n')
      expect(readFileMock).toHaveBeenLastCalledWith(newFile, 'utf8')

      expect(execRes.snapshotId).toBeTruthy()
      const rbRes = await viewMorph.rollbackRefactor(execRes.snapshotId!)
      expect(rbRes.ok).toBe(true)
      expect(rbRes.restoredRenames?.length).toBeGreaterThanOrEqual(2)
      expect(tab.pathname).toBe(oldFile)
      expect(tab.filename).toBe(`Note ${hex}.md`)
      expect(tab.markdown).toBe('# Title\nbody\n')
      expect(readFileMock).toHaveBeenLastCalledWith(oldFile, 'utf8')
    } finally {
      rmSync(ws, { recursive: true, force: true })
      rmSync(snap, { recursive: true, force: true })
    }
  })
})

describe('v0.17.0 R2 Stream B: batchRefactorService edge cases', () => {
  const tempDirs: string[] = []
  const makeTmp = (prefix: string): string => {
    const dir = mkdtempSync(path.join(os.tmpdir(), prefix))
    tempDirs.push(dir)
    return dir
  }

  afterEach(() => {
    for (const d of tempDirs.splice(0)) {
      rmSync(d, { recursive: true, force: true })
    }
  })

  it('handles empty workspace gracefully', async() => {
    const ws = makeTmp('inkiva-r2-empty-')
    const snap = makeTmp('inkiva-r2-snap-')
    const res = await executeBatchRefactor({
      workspaceRoot: ws,
      rules: [{ kind: 'notion-strip-hex-id' }],
      dryRun: true,
      snapshotBaseDir: snap
    })
    expect(res.ok).toBe(true)
    expect(res.modifiedFiles).toEqual([])
  })

  it('fixes parenthesized double-encoded %25 links when target exists', async() => {
    const ws = makeTmp('inkiva-r2-paren-')
    const snap = makeTmp('inkiva-r2-snap-')
    writeFileSync(path.join(ws, 'img (1).png'), 'png')
    writeFileSync(path.join(ws, 'doc.md'), '![pic](img%2520(1).png)\n')

    const res = await executeBatchRefactor({
      workspaceRoot: ws,
      rules: [{ kind: 'fix-double-encoded-links' }],
      dryRun: false,
      snapshotBaseDir: snap
    })
    expect(res.ok).toBe(true)
    const updated = readFileSync(path.join(ws, 'doc.md'), 'utf8')
    expect(updated).toBe('![pic](img%20(1).png)\n')
  })

  it('matches NFC/NFD image names consistently across macOS normalization', async() => {
    const ws = makeTmp('inkiva-r2-nfc-')
    const snap = makeTmp('inkiva-r2-snap-')
    const nfdName = 'cafe\u0301.png'
    const nfcName = 'café.png'.normalize('NFC')
    mkdirSync(path.join(ws, 'assets'))
    writeFileSync(path.join(ws, 'assets', nfdName), 'png')
    writeFileSync(path.join(ws, 'doc.md'), `![c](missing/${nfcName})\n`)

    const res = await executeBatchRefactor({
      workspaceRoot: ws,
      rules: [{ kind: 'repair-broken-image-links' }],
      dryRun: false,
      snapshotBaseDir: snap
    })
    expect(res.ok).toBe(true)
    expect(res.modifiedFiles.length).toBe(1)
  })

  it('avoids colliding with hidden dotfile siblings while still renaming parent dir', async() => {
    const ws = makeTmp('inkiva-r2-hidden-')
    const snap = makeTmp('inkiva-r2-snap-')
    // Hidden file `.note.md` exists, and a file whose stripped name matches `.note.md` shouldn't overwrite it;
    // more importantly a parent dir containing `.DS_Store` must still rename cleanly.
    const subDir = path.join(ws, 'Folder 0123456789abcdef0123456789abcdef')
    mkdirSync(subDir)
    writeFileSync(path.join(subDir, '.DS_Store'), 'junk')
    writeFileSync(path.join(subDir, 'item.md'), 'hello\n')

    const res = await executeBatchRefactor({
      workspaceRoot: ws,
      rules: [{ kind: 'notion-strip-hex-id' }],
      dryRun: false,
      snapshotBaseDir: snap
    })
    expect(res.ok).toBe(true)
    expect(res.renamedPaths?.some((r) => r.kind === 'directory' && r.toPath.endsWith('Folder'))).toBe(true)
    if (res.snapshotId) {
      const rb = await rollbackBatchRefactor({ workspaceRoot: ws, snapshotId: res.snapshotId, snapshotBaseDir: snap })
      expect(rb.ok).toBe(true)
    }

    const serviceSrc = readSrc('packages/desktop/src/main/workspaceExt/batchRefactorService.ts')
    const hiddenIdx = serviceSrc.indexOf("if (entry.name.startsWith('.') || IGNORED_DIRS.has(entry.name))")
    const hiddenLine = serviceSrc.slice(hiddenIdx, hiddenIdx + 320)
    expect(hiddenLine).toContain('parentChildren.push(candidate)')
  })
})

describe('v0.17.0 R2 Stream B: TD-019 IME Escape guard', () => {
  it('useFocusTrap ignores Escape during IME composition (isComposing / keyCode 229)', async() => {
    const onEscape = vi.fn()
    const host = document.createElement('div')
    document.body.appendChild(host)
    const app = createApp(defineComponent({
      setup() {
        const box = ref<HTMLElement | null>(null)
        const open = ref(true)
        useFocusTrap(box, open, { onEscape, closeOnEsc: true })
        return () => h('div', { ref: box, tabindex: -1 }, [h('input', { type: 'text' })])
      }
    }))
    app.mount(host)

    await nextTick()
    const composingEvt = new KeyboardEvent('keydown', { key: 'Escape', bubbles: true, cancelable: true })
    Object.defineProperty(composingEvt, 'isComposing', { value: true })
    document.dispatchEvent(composingEvt)
    expect(onEscape).not.toHaveBeenCalled()

    const kc229Evt = new KeyboardEvent('keydown', { key: 'Escape', bubbles: true, cancelable: true })
    Object.defineProperty(kc229Evt, 'keyCode', { value: 229 })
    document.dispatchEvent(kc229Evt)
    expect(onEscape).not.toHaveBeenCalled()

    document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true, cancelable: true }))
    expect(onEscape).toHaveBeenCalledTimes(1)
    app.unmount()
    host.remove()
  })

  it('InkDrawer.vue guards non-modal Escape against IME composition', () => {
    const src = readSrc('packages/desktop/src/renderer/src/components/common/InkDrawer.vue')
    const idx = src.indexOf('const handleNonModalEsc')
    const block = src.slice(idx, idx + 260)
    expect(block).toContain('event.isComposing')
    expect(block).toContain('229')
  })
})

describe('v0.17.0 R2 Stream B: toc lock & Windows workspaceSearch prefix', () => {
  it('toc.vue marks locked documents as read-only for outline edits', () => {
    const src = readSrc('packages/desktop/src/renderer/src/components/sideBar/toc.vue')
    expect(src).toContain('currentFile.value?.isLocked')
  })

  it('workspaceSearch handles Windows drive-letter case-insensitive prefix and regex metacharacters', async() => {
    const winRes = await fuzzySearchPaths(
      ['C:\\Docs\\Sub\\Meeting.md', 'C:\\Docs\\Other\\Notes.md'],
      'Sub Meeting',
      { rootPath: 'c:\\docs' }
    )
    expect(winRes).toEqual(['C:\\Docs\\Sub\\Meeting.md'])

    const metaRes = await fuzzySearchPaths(
      ['/ws/[a+b].md', '/ws/plain.md'],
      '[a+b]',
      { rootPath: '/ws' }
    )
    expect(metaRes).toEqual(['/ws/[a+b].md'])
  })
})
