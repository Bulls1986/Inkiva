import { mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'fs'
import { tmpdir } from 'os'
import path from 'path'
import { afterEach, describe, expect, it, vi } from 'vitest'

vi.mock('electron', () => ({}))

import {
  mergeBufferStoreContents,
  type BufferStoreState,
  type BufferStoreTab
} from 'main_renderer/editorBufferStore/restore'
import EditorBufferStore from 'main_renderer/editorBufferStore'

const temporaryDirectories: string[] = []

const createStoreWithoutElectron = (editorBufferStorePath: string): EditorBufferStore => {
  const store = Object.create(EditorBufferStore.prototype) as EditorBufferStore
  store.editorBufferStorePath = editorBufferStorePath
  store.bufferStores = null
  return store
}

afterEach(() => {
  for (const directory of temporaryDirectories.splice(0)) {
    rmSync(directory, { recursive: true, force: true })
  }
})

const makeTab = (
  id: string,
  pathname: string,
  markdown: string,
  isSaved = true
): BufferStoreTab => ({
  id,
  pathname,
  filename: pathname ? pathname.split(/[\\/]/).pop() : 'Untitled-1',
  markdown,
  isSaved
})

const makeState = (
  tabs: BufferStoreTab[],
  currentFileId: string,
  extra: Record<string, unknown> = {}
): BufferStoreState => ({
  version: 1,
  tabs,
  currentFileId,
  restoreWarnings: [],
  ...extra
})

describe('mergeBufferStoreContents', () => {
  it('combines recovery windows, removes duplicate paths, and remaps selection/warnings', () => {
    const firstPath = '/tmp/inkiva-recovery/first.md'
    const secondPath = '/tmp/inkiva-recovery/second.md'

    const merged = mergeBufferStoreContents([
      makeState([makeTab('first-old', firstPath, '# First')], 'first-old', {
        project: { rootDirectory: '/tmp/inkiva-recovery' },
        restoreWarnings: [{ tabId: 'first-old', pathname: firstPath, msg: 'first warning' }]
      }),
      makeState([makeTab('second', secondPath, '# Second')], 'second'),
      makeState([makeTab('first-duplicate', firstPath, '# First')], 'first-duplicate', {
        restoreWarnings: [{ tabId: 'first-duplicate', pathname: firstPath, msg: 'first warning' }]
      })
    ])

    expect(merged.tabs.map((tab) => tab.pathname)).toEqual([firstPath, secondPath])
    expect(merged.currentFileId).toBe('first-old')
    expect(merged.restoreWarnings).toEqual([
      { tabId: 'first-old', pathname: firstPath, msg: 'first warning' }
    ])
    expect(merged.project).toEqual({ rootDirectory: '/tmp/inkiva-recovery' })
  })

  it('keeps the dirty copy when duplicate recovery tabs disagree', () => {
    const pathname = '/tmp/inkiva-recovery/dirty.md'

    const merged = mergeBufferStoreContents([
      makeState([makeTab('clean', pathname, '# On disk')], 'clean'),
      makeState([makeTab('dirty', pathname, '# Unsaved edit', false)], 'dirty'),
      makeState(
        [
          makeTab('untitled-one', '', 'draft one', false),
          makeTab('untitled-two', '', 'draft two', false)
        ],
        'untitled-two'
      )
    ])

    expect(merged.tabs.map((tab) => tab.markdown)).toEqual([
      '# Unsaved edit',
      'draft one',
      'draft two'
    ])
    expect(merged.currentFileId).toBe('dirty')
    expect(merged.tabs.filter((tab) => tab.pathname === '')).toHaveLength(2)
  })

  it('preserves three distinct dirty drafts from three windows with one original path', () => {
    const pathname = '/tmp/inkiva-recovery/architecture.md'
    const merged = mergeBufferStoreContents([
      makeState([makeTab('original', pathname, '# Original draft', false)], 'original'),
      makeState([{
        ...makeTab('second', pathname, '# Second draft\n', false),
        protectedAt: 1700000000000,
        cursor: { line: 1 }
      }], 'second'),
      makeState([makeTab('third', pathname, '', false)], 'third')
    ])

    expect(merged.tabs.map(({ markdown }) => markdown)).toEqual([
      '# Original draft', '# Second draft\n', ''
    ])
    expect(merged.tabs).toMatchObject([
      { id: 'original', pathname, isSaved: false },
      {
        id: 'second',
        pathname: '',
        isSaved: false,
        cursor: { line: 1 },
        recoveredCopy: { pathname, ordinal: 1, protectedAt: 1700000000000 }
      },
      { id: 'third', pathname: '', isSaved: false, recoveredCopy: { pathname, ordinal: 2 } }
    ])
    expect(mergeBufferStoreContents([JSON.parse(JSON.stringify(merged))])).toEqual(merged)
  })

  it('deduplicates a repeated conflicting draft and keeps the existing copy number on restore', () => {
    const pathname = '/tmp/inkiva-recovery/notes.md'
    const initial = mergeBufferStoreContents([
      makeState([makeTab('clean', pathname, 'disk')], 'clean'),
      makeState([makeTab('original', pathname, 'draft A', false)], 'original'),
      makeState([makeTab('copy', pathname, 'draft B', false)], 'copy')
    ])
    const restored = mergeBufferStoreContents([
      initial,
      makeState([makeTab('same', pathname, 'draft B', false)], 'same', {
        restoreWarnings: [{ tabId: 'same', msg: 'copy warning' }]
      }),
      makeState([makeTab('last', pathname, 'draft C', false)], 'last')
    ])

    expect(restored.tabs.map((tab) => tab.id)).toEqual(['original', 'copy', 'last'])
    expect(restored.tabs[2]).toMatchObject({ recoveredCopy: { pathname, ordinal: 2 } })
    expect(restored.currentFileId).toBe('original')
    expect(restored.restoreWarnings).toEqual([{ tabId: 'copy', msg: 'copy warning' }])
  })

  it('preserves conflicting drafts when separate windows reuse the same tab id', () => {
    const pathname = '/tmp/inkiva-recovery/notes.md'
    const merged = mergeBufferStoreContents([
      makeState([makeTab('mt-0', pathname, 'draft A', false)], 'mt-0', {
        restoreWarnings: [{ tabId: 'mt-0', msg: 'original warning' }]
      }),
      makeState([makeTab('mt-0', pathname, 'draft B', false)], 'mt-0', {
        restoreWarnings: [{ tabId: 'mt-0', msg: 'copy warning' }]
      })
    ])

    expect(merged.tabs.map((tab) => tab.markdown)).toEqual(['draft A', 'draft B'])
    const [original, copy] = merged.tabs
    expect(copy.id).not.toBe(original.id)
    expect(merged.currentFileId).toBe(original.id)
    expect(merged.restoreWarnings).toEqual([
      { tabId: original.id, msg: 'original warning' },
      { tabId: copy.id, msg: 'copy warning' }
    ])
  })

  it('merges persisted copies replayed from separate snapshots without reusing a copy number', () => {
    const pathname = '/tmp/inkiva-recovery/notes.md'
    const copy = (id: string, markdown: string) => ({
      ...makeTab(id, '', markdown, false),
      recoveredCopy: { pathname, ordinal: 1 }
    })
    const merged = mergeBufferStoreContents([
      makeState([copy('old', 'draft A')], 'old'),
      makeState([copy('reopened', 'draft A')], 'reopened'),
      makeState([copy('edited', 'draft B')], 'edited')
    ])

    expect(merged.tabs).toMatchObject([
      { id: 'old', pathname: '', markdown: 'draft A', recoveredCopy: { ordinal: 1 } },
      { id: 'edited', pathname: '', markdown: 'draft B', recoveredCopy: { ordinal: 2 } }
    ])
  })

  it('reads three persisted windows and uses the source buffer time for legacy drafts', async() => {
    const directory = mkdtempSync(path.join(tmpdir(), 'inkiva-a402-three-windows-'))
    temporaryDirectories.push(directory)
    const pathname = path.join(directory, 'architecture.md')
    const sources = ['first', 'second', 'third'].map((id) => ({
      id,
      filePath: path.join(directory, `${id}_editor_buffer_store.json`)
    }))
    for (const { id, filePath } of sources) {
      writeFileSync(filePath, JSON.stringify(makeState([
        makeTab('mt-0', pathname, `# ${id}`, false)
      ], 'mt-0')), 'utf8')
    }

    const store = createStoreWithoutElectron(directory)
    const { state } = await store.readAndMergeBufferStoreFilesAsync(sources)

    expect(state.tabs).toMatchObject([
      { markdown: '# first', pathname },
      { markdown: '# second', pathname: '', recoveredCopy: { pathname, ordinal: 1, protectedAt: expect.any(Number) } },
      { markdown: '# third', pathname: '', recoveredCopy: { pathname, ordinal: 2, protectedAt: expect.any(Number) } }
    ])
    expect(new Set(state.tabs.map((tab) => tab.id)).size).toBe(3)
  })

  it('consolidates the merged state into the primary recovery file', async() => {
    const editorBufferStorePath = mkdtempSync(path.join(tmpdir(), 'inkiva-buffer-restore-'))
    temporaryDirectories.push(editorBufferStorePath)
    const firstFilePath = path.join(editorBufferStorePath, 'first_editor_buffer_store.json')
    const secondFilePath = path.join(editorBufferStorePath, 'second_editor_buffer_store.json')
    const firstState = makeState(
      [makeTab('first', '/tmp/inkiva-recovery/first.md', '# First')],
      'first'
    )
    const secondState = makeState(
      [makeTab('second', '/tmp/inkiva-recovery/second.md', '# Second')],
      'second'
    )
    writeFileSync(firstFilePath, JSON.stringify(firstState), 'utf8')
    writeFileSync(secondFilePath, JSON.stringify(secondState), 'utf8')

    const store = createStoreWithoutElectron(editorBufferStorePath)
    const merged = await store.readAndMergeBufferStoreFilesAsync([
      { id: 'first', filePath: firstFilePath },
      { id: 'second', filePath: secondFilePath }
    ])
    await store.consolidateBufferStoreFiles(
      merged.primaryFilePath,
      merged.sourceFilePaths,
      merged.state
    )

    expect(readdirSync(editorBufferStorePath)).toEqual(['first_editor_buffer_store.json'])
    expect(JSON.parse(readFileSync(firstFilePath, 'utf8')).tabs).toHaveLength(2)
  })

  it('ignores corrupt recovery candidates without blocking startup', async() => {
    const editorBufferStorePath = mkdtempSync(path.join(tmpdir(), 'inkiva-buffer-corrupt-'))
    temporaryDirectories.push(editorBufferStorePath)
    const corruptFilePath = path.join(editorBufferStorePath, 'corrupt_editor_buffer_store.json')
    writeFileSync(corruptFilePath, '{not-json', 'utf8')

    const store = createStoreWithoutElectron(editorBufferStorePath)
    const merged = await store.readAndMergeBufferStoreFilesAsync([
      { id: 'corrupt', filePath: corruptFilePath }
    ])

    expect(merged.state).toMatchObject({ version: 1, tabs: [], currentFileId: null })
  })

  it('rejects unsupported recovery versions and normalizes legacy state', async() => {
    const editorBufferStorePath = mkdtempSync(path.join(tmpdir(), 'inkiva-buffer-version-'))
    temporaryDirectories.push(editorBufferStorePath)
    const legacyFilePath = path.join(editorBufferStorePath, 'legacy_editor_buffer_store.json')
    const futureFilePath = path.join(editorBufferStorePath, 'future_editor_buffer_store.json')
    writeFileSync(legacyFilePath, JSON.stringify({ tabs: [] }), 'utf8')
    writeFileSync(futureFilePath, JSON.stringify({ version: 99, tabs: [] }), 'utf8')

    const store = createStoreWithoutElectron(editorBufferStorePath)
    const merged = await store.readAndMergeBufferStoreFilesAsync([
      { id: 'legacy', filePath: legacyFilePath },
      { id: 'future', filePath: futureFilePath }
    ])

    expect(merged.state.version).toBe(1)
    expect(merged.state.tabs).toEqual([])
  })

  it('coalesces identical recovery snapshots while keeping writes atomic', async() => {
    const editorBufferStorePath = mkdtempSync(path.join(tmpdir(), 'inkiva-buffer-queue-'))
    temporaryDirectories.push(editorBufferStorePath)
    const filePath = path.join(editorBufferStorePath, 'window_editor_buffer_store.json')
    const store = createStoreWithoutElectron(editorBufferStorePath) as unknown as {
      _enqueueBufferWrite: (path: string, state: unknown) => Promise<void>
      writeBufferStoreFile: (path: string, state: unknown) => Promise<void>
    }
    const writeSpy = vi.spyOn(store, 'writeBufferStoreFile')
    const state = { tabs: [{ id: 'tab-1', markdown: 'draft' }] }

    await Promise.all([
      store._enqueueBufferWrite(filePath, state),
      store._enqueueBufferWrite(filePath, { ...state })
    ])

    expect(writeSpy).toHaveBeenCalledTimes(1)
    expect(writeSpy.mock.calls[0]?.[1]).toMatchObject({ version: 1, tabs: state.tabs })
    expect(JSON.parse(readFileSync(filePath, 'utf8'))).toMatchObject({
      version: 1,
      tabs: state.tabs
    })
  })

  it('ignores volatile protectedAt timestamps when deduplicating identical recovery snapshots (RC-4)', async() => {
    const editorBufferStorePath = mkdtempSync(path.join(tmpdir(), 'inkiva-buffer-dedup-'))
    temporaryDirectories.push(editorBufferStorePath)
    const filePath = path.join(editorBufferStorePath, 'window_editor_buffer_store.json')
    const store = createStoreWithoutElectron(editorBufferStorePath) as unknown as {
      _enqueueBufferWrite: (path: string, state: unknown) => Promise<void>
      writeBufferStoreFile: (path: string, state: unknown) => Promise<void>
    }
    const writeSpy = vi.spyOn(store, 'writeBufferStoreFile')

    await store._enqueueBufferWrite(filePath, {
      tabs: [{ id: 'tab-1', markdown: 'draft', protectedAt: 1_000 }],
      retainedRecoveryTabs: [{ id: 'ret-1', markdown: 'closed', protectedAt: 2_000 }]
    })
    await store._enqueueBufferWrite(filePath, {
      tabs: [{ id: 'tab-1', markdown: 'draft', protectedAt: 9_999 }],
      retainedRecoveryTabs: [{ id: 'ret-1', markdown: 'closed', protectedAt: 8_888 }]
    })

    expect(writeSpy).toHaveBeenCalledTimes(1)
  })

  it('removes an empty buffer store file when closing the last window with no retained drafts', () => {
    const editorBufferStorePath = mkdtempSync(path.join(tmpdir(), 'inkiva-buffer-close-empty-'))
    temporaryDirectories.push(editorBufferStorePath)
    const filePath = path.join(editorBufferStorePath, 'window_editor_buffer_store.json')
    writeFileSync(
      filePath,
      JSON.stringify({ version: 1, tabs: [], currentFileId: null, restoreWarnings: [] }),
      'utf8'
    )

    const store = createStoreWithoutElectron(editorBufferStorePath)
    store.handleClose('window', [{ id: 1, win: {} as never }])

    expect(readdirSync(editorBufferStorePath)).toEqual([])
  })

  it('keeps an empty buffer store file when retainedRecoveryTabs are present', () => {
    const editorBufferStorePath = mkdtempSync(path.join(tmpdir(), 'inkiva-buffer-close-retained-'))
    temporaryDirectories.push(editorBufferStorePath)
    const filePath = path.join(editorBufferStorePath, 'window_editor_buffer_store.json')
    writeFileSync(
      filePath,
      JSON.stringify({
        version: 1,
        tabs: [],
        retainedRecoveryTabs: [{ id: 'ret-1', pathname: '', markdown: 'draft', isSaved: false }],
        currentFileId: null,
        restoreWarnings: []
      }),
      'utf8'
    )

    const store = createStoreWithoutElectron(editorBufferStorePath)
    store.handleClose('window', [{ id: 1, win: {} as never }])

    expect(readdirSync(editorBufferStorePath)).toEqual(['window_editor_buffer_store.json'])
  })

  it('keeps a non-empty saved buffer store file when closing the last window', () => {
    const editorBufferStorePath = mkdtempSync(path.join(tmpdir(), 'inkiva-buffer-close-saved-'))
    temporaryDirectories.push(editorBufferStorePath)
    const filePath = path.join(editorBufferStorePath, 'window_editor_buffer_store.json')
    writeFileSync(
      filePath,
      JSON.stringify(makeState([makeTab('tab-1', '/tmp/a.md', '# A')], 'tab-1')),
      'utf8'
    )

    const store = createStoreWithoutElectron(editorBufferStorePath)
    store.handleClose('window', [{ id: 1, win: {} as never }])

    expect(readdirSync(editorBufferStorePath)).toEqual(['window_editor_buffer_store.json'])
  })

  it('keeps buffer store files with retainedRecoveryTabs and clears cache/fingerprint on delete', () => {
    const editorBufferStorePath = mkdtempSync(path.join(tmpdir(), 'inkiva-buffer-clear-retained-'))
    temporaryDirectories.push(editorBufferStorePath)
    const retainedOnlyPath = path.join(editorBufferStorePath, 'retained_editor_buffer_store.json')
    const savedOnlyPath = path.join(editorBufferStorePath, 'saved_editor_buffer_store.json')
    writeFileSync(
      retainedOnlyPath,
      JSON.stringify({
        version: 1,
        tabs: [],
        retainedRecoveryTabs: [{ id: 'ret-1', pathname: '', markdown: 'draft', isSaved: false }],
        currentFileId: null,
        restoreWarnings: []
      }),
      'utf8'
    )
    writeFileSync(
      savedOnlyPath,
      JSON.stringify(makeState([makeTab('tab-1', '/tmp/saved.md', '# Saved', true)], 'tab-1')),
      'utf8'
    )

    const store = createStoreWithoutElectron(editorBufferStorePath)
    const fingerprints = (
      store as unknown as { _getLastWrittenStateFingerprints: () => Map<string, string> }
    )._getLastWrittenStateFingerprints()
    fingerprints.set(retainedOnlyPath, 'fp-retained')
    fingerprints.set(savedOnlyPath, 'fp-saved')

    store.clearBufferStoresWithAllSaved()

    expect(readdirSync(editorBufferStorePath)).toEqual(['retained_editor_buffer_store.json'])
    expect(store.bufferStores?.saved).toBeUndefined()
    expect(store.bufferStores?.retained).toBeDefined()
    expect(fingerprints.has(savedOnlyPath)).toBe(false)
    expect(fingerprints.has(retainedOnlyPath)).toBe(true)
  })

  it('merges and deduplicates retainedRecoveryTabs by id across windows', () => {
    const merged = mergeBufferStoreContents([
      makeState([makeTab('t1', '/tmp/a.md', '# A')], 't1', {
        retainedRecoveryTabs: [
          { id: 'ret-1', pathname: '', markdown: 'first copy', isSaved: false },
          { id: 'ret-2', pathname: '', markdown: 'second', isSaved: false }
        ]
      }),
      makeState([makeTab('t2', '/tmp/b.md', '# B')], 't2', {
        retainedRecoveryTabs: [
          { id: 'ret-1', pathname: '', markdown: 'duplicate copy', isSaved: false },
          { id: 'ret-3', pathname: '', markdown: 'third', isSaved: false }
        ]
      })
    ])

    expect(
      (merged.retainedRecoveryTabs as Array<{ id: string; markdown: string }>).map(
        ({ id, markdown }) => ({ id, markdown })
      )
    ).toEqual([
      { id: 'ret-1', markdown: 'first copy' },
      { id: 'ret-2', markdown: 'second' },
      { id: 'ret-3', markdown: 'third' }
    ])
  })

  it('clears cached fingerprints for stale files removed by consolidateBufferStoreFiles', async() => {
    const editorBufferStorePath = mkdtempSync(path.join(tmpdir(), 'inkiva-buffer-consolidate-fp-'))
    temporaryDirectories.push(editorBufferStorePath)
    const firstFilePath = path.join(editorBufferStorePath, 'first_editor_buffer_store.json')
    const secondFilePath = path.join(editorBufferStorePath, 'second_editor_buffer_store.json')
    writeFileSync(
      firstFilePath,
      JSON.stringify(makeState([makeTab('first', '/tmp/first.md', '# First')], 'first')),
      'utf8'
    )
    writeFileSync(
      secondFilePath,
      JSON.stringify(makeState([makeTab('second', '/tmp/second.md', '# Second')], 'second')),
      'utf8'
    )

    const store = createStoreWithoutElectron(editorBufferStorePath)
    const fingerprints = (
      store as unknown as { _getLastWrittenStateFingerprints: () => Map<string, string> }
    )._getLastWrittenStateFingerprints()
    fingerprints.set(firstFilePath, 'fp-first')
    fingerprints.set(secondFilePath, 'fp-second')

    await store.consolidateBufferStoreFiles(
      firstFilePath,
      [firstFilePath, secondFilePath],
      makeState([makeTab('first', '/tmp/first.md', '# First')], 'first')
    )

    expect(readdirSync(editorBufferStorePath)).toEqual(['first_editor_buffer_store.json'])
    expect(fingerprints.has(secondFilePath)).toBe(false)
  })
})
