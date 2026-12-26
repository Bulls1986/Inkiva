import fs from 'node:fs'
import path from 'node:path'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { createPinia, setActivePinia } from 'pinia'
import { SESSION_V2_CHANNELS, type DraftCommitInput, type SessionManifestInput } from '@shared/types/ipc'
import { documentRevisionSnapshots } from '@/services/documentRevisionSnapshot'
import {
  cancelDraftForTab,
  commitSessionManifest,
  createSessionManifestPayload,
  discardDraftForTab,
  drainSessionV2,
  invalidateSavedDraftForTab,
  reopenDraftForTab,
  saveDraftForTab,
  scheduleDraftSave,
  scheduleSessionManifestCommit,
  seedRestoredDraftMetadata,
  resetSessionV2StateForTests
} from '@/store/bufferedState'
import { useEditorStore } from '@/store/editor'
import { useLayoutStore } from '@/store/layout'
import { usePreferencesStore } from '@/store/preferences'
import { useProjectStore } from '@/store/project'

type InvokeFn = (channel: string, ...args: unknown[]) => Promise<unknown>

const makeTab = (
  id: string,
  pathname: string,
  markdown: string,
  overrides: Record<string, unknown> = {}
) => ({
  id,
  filename: pathname ? path.basename(pathname) : `Untitled-${id}`,
  pathname,
  markdown,
  isSaved: overrides.isSaved ?? true,
  encoding: { encoding: 'utf8', isBom: false },
  lineEnding: 'lf',
  trimTrailingNewline: 3,
  adjustLineEndingOnSave: false,
  history: { stack: [], index: -1, lastEditIndex: -1, lastInitIndex: -1 },
  lastSavedHistoryId: 0,
  cursor: null,
  wordCount: { paragraph: 1, word: 1, character: markdown.length, all: markdown.length },
  searchMatches: { index: -1, matches: [], value: '' },
  scrollTop: 0,
  muyaIndexCursor: null,
  isReadOnly: false,
  readOnlySource: 'none' as const,
  isEncrypted: false,
  isLocked: false,
  viewportAnchorSlug: null,
  tocCollapsedKeys: [],
  notifications: [],
  ...overrides
})

describe('Session & Draft V2 renderer decoupling (Stage 3)', () => {
  const listeners = new Map<string, (...args: unknown[]) => unknown>()
  const send = vi.fn()
  const invoke = vi.fn<InvokeFn>()
  const drafts = new Map<string, DraftCommitInput>()
  let committedManifests: SessionManifestInput[] = []
  let draftGenCounter = 0

  beforeEach(() => {
    vi.useFakeTimers()
    setActivePinia(createPinia())
    resetSessionV2StateForTests()
    listeners.clear()
    send.mockReset()
    invoke.mockReset()
    drafts.clear()
    committedManifests = []
    draftGenCounter = 0

    invoke.mockImplementation(async(channel, ...args) => {
      if (channel === SESSION_V2_CHANNELS.commitManifest) {
        const input = args[0] as SessionManifestInput
        committedManifests.push(input)
        return {
          version: 2,
          windowId: 'win-1',
          revision: committedManifests.length,
          ...input
        }
      }
      if (channel === SESSION_V2_CHANNELS.saveDraft) {
        const input = args[0] as DraftCommitInput
        drafts.set(input.documentId, input)
        return {
          status: input.isEncrypted || input.isLocked ? 'skipped-encrypted' : 'committed',
          generation: input.generation,
          revision: input.revision
        }
      }
      if (channel === SESSION_V2_CHANNELS.cancelDraft) {
        return true
      }
      if (channel === SESSION_V2_CHANNELS.discardDraft) {
        const docId = args[0] as string
        drafts.delete(docId)
        draftGenCounter += 1
        return draftGenCounter
      }
      if (channel === SESSION_V2_CHANNELS.reopenDraft) {
        draftGenCounter += 1
        return draftGenCounter
      }
      if (channel === SESSION_V2_CHANNELS.invalidateSavedDraft) {
        const [docId, savedRev] = args as [string, number]
        const existing = drafts.get(docId)
        if (existing && existing.revision <= savedRev) {
          drafts.delete(docId)
        }
        return true
      }
      if (channel === SESSION_V2_CHANNELS.drain) {
        return {
          manifestCommitted: true,
          committedIds: [...drafts.keys()],
          failedIds: [],
          timedOutIds: [],
          canceledIds: []
        }
      }
      return undefined
    })

    ;(globalThis as unknown as { window: Record<string, unknown> }).window = {
      path: {
        sep: '/',
        dirname: (p: string) => path.dirname(p),
        basename: (p: string) => path.basename(p),
        join: (...parts: string[]) => path.join(...parts),
        normalize: (p: string) => path.normalize(p),
        relative: (from: string, to: string) => path.relative(from, to)
      },
      fileUtils: {
        isSamePathSync: (a: string, b: string) => a === b,
        isChildOfDirectory: (dir: string, file: string) => file.startsWith(`${dir}/`),
        isFile: vi.fn(async() => true)
      },
      electron: {
        clipboard: { writeText: vi.fn() },
        ipcRenderer: {
          on: vi.fn((channel: string, cb: (...args: unknown[]) => unknown) => {
            listeners.set(channel, cb)
            return () => listeners.delete(channel)
          }),
          send,
          invoke
        }
      }
    }
  })

  afterEach(() => {
    resetSessionV2StateForTests()
    documentRevisionSnapshots.release('doc-a')
    documentRevisionSnapshots.release('doc-b')
    vi.useRealTimers()
  })

  it('preload whitelist includes all 9 SESSION_V2_CHANNELS', () => {
    const preloadPath = path.resolve(__dirname, '../../../src/preload/index.ts')
    const preloadSource = fs.readFileSync(preloadPath, 'utf8')
    expect(preloadSource).toContain('SESSION_V2_CHANNELS')
    for (const key of Object.keys(SESSION_V2_CHANNELS)) {
      expect(preloadSource).toContain(`SESSION_V2_CHANNELS.${key}`)
    }
  })

  it('P1: high-frequency edits on large doc A make 0 manifest commits and 0 draft writes for doc B', async() => {
    const editor = useEditorStore()
    const docA = makeTab('doc-a', '/docs/A.md', 'initial A')
    const docB = makeTab('doc-b', '/docs/B.md', 'initial B')
    editor.tabs = [docA, docB] as never
    editor.currentFile = docA as never
    editor.updateTabIdToIndex()

    const bigChunk = 'x'.repeat(25_000)
    for (let i = 1; i <= 25; i += 1) {
      editor.LISTEN_FOR_CONTENT_CHANGE({
        id: 'doc-a',
        markdown: `${bigChunk}-${i}`
      })
    }

    await vi.advanceTimersByTimeAsync(1100)

    const manifestCalls = invoke.mock.calls.filter(([ch]) => ch === SESSION_V2_CHANNELS.commitManifest)
    const draftCalls = invoke.mock.calls.filter(([ch]) => ch === SESSION_V2_CHANNELS.saveDraft)
    const legacyCalls = invoke.mock.calls.filter(([ch]) => ch === 'update-buffer-state')

    expect(manifestCalls).toHaveLength(0)
    expect(legacyCalls).toHaveLength(0)
    expect(draftCalls).toHaveLength(1)
    expect((draftCalls[0]?.[1] as DraftCommitInput).documentId).toBe('doc-a')
    expect((draftCalls[0]?.[1] as DraftCommitInput).markdown).toBe(`${bigChunk}-25`)
  })

  it('AC-1 (P0): closing B after editing A and exiting at 0ms commits manifest without B (hotExit on & off)', async() => {
    // Hot Exit ON
    const prefs = usePreferencesStore()
    prefs.hotExitEnabled = true
    const editor = useEditorStore()
    const docA = makeTab('doc-a', '/docs/A.md', '# A')
    const docB = makeTab('doc-b', '/docs/B.md', '# B')
    editor.tabs = [docA, docB] as never
    editor.currentFile = docA as never
    editor.updateTabIdToIndex()
    editor.LISTEN_FOR_CLOSE()

    editor.LISTEN_FOR_CONTENT_CHANGE({ id: 'doc-a', markdown: '# A edited' })
    editor.FORCE_CLOSE_TAB(docB as never)

    listeners.get('mt::ask-for-close')?.()
    await vi.advanceTimersByTimeAsync(0)

    expect(invoke.mock.calls.some(([ch]) => ch === 'update-buffer-state')).toBe(false)
    expect(invoke).toHaveBeenCalledWith(SESSION_V2_CHANNELS.cancelDraft, 'doc-b', 0)
    const lastManifest = committedManifests[committedManifests.length - 1]
    expect(lastManifest?.tabs.map((t) => t.id)).toEqual(['doc-a'])
    expect(JSON.stringify(lastManifest)).not.toContain('# A edited')
    expect(send).toHaveBeenCalledWith('mt::close-window')

    // Reopen B via menu/shortcut then quit immediately at 0ms -> both A and B kept
    send.mockReset()
    await editor.REOPEN_CLOSED_TAB()
    expect(invoke).toHaveBeenCalledWith(SESSION_V2_CHANNELS.reopenDraft, 'doc-b')
    listeners.get('mt::ask-for-close')?.()
    await vi.advanceTimersByTimeAsync(0)
    const reopenedManifest = committedManifests[committedManifests.length - 1]
    expect(reopenedManifest?.tabs.map((t) => t.pathname)).toEqual(['/docs/A.md', '/docs/B.md'])

    // Hot Exit OFF clean close
    send.mockReset()
    prefs.hotExitEnabled = false
    const cleanA = editor.tabs.find((t) => t.pathname === '/docs/A.md')!
    const cleanB = editor.tabs.find((t) => t.pathname === '/docs/B.md')!
    cleanA.isSaved = true
    cleanB.isSaved = true
    editor.FORCE_CLOSE_TAB(cleanB)
    listeners.get('mt::ask-for-close')?.()
    await vi.advanceTimersByTimeAsync(0)
    expect(committedManifests[committedManifests.length - 1]?.tabs.map((t) => t.pathname)).toEqual([
      '/docs/A.md'
    ])
    expect(send).toHaveBeenCalledWith('mt::close-window')
  })

  it('AC-2 (P0): slow A draft write (>3.5s) resolve/reject/timeout never resurrects closed B or falls back to V1', async() => {
    const prefs = usePreferencesStore()
    prefs.hotExitEnabled = true
    const editor = useEditorStore()
    const docA = makeTab('doc-a', '/docs/A.md', '# A', { isSaved: false })
    const docB = makeTab('doc-b', '/docs/B.md', '# B', { isSaved: true })
    editor.tabs = [docA, docB] as never
    editor.currentFile = docA as never
    editor.updateTabIdToIndex()
    editor.LISTEN_FOR_CLOSE()

    let resolveSlowA!: (val: unknown) => void
    invoke.mockImplementation(async(channel, ...args) => {
      if (channel === SESSION_V2_CHANNELS.commitManifest) {
        const input = args[0] as SessionManifestInput
        committedManifests.push(input)
        return { version: 2, windowId: 'win-1', revision: committedManifests.length, ...input }
      }
      if (channel === SESSION_V2_CHANNELS.saveDraft) {
        return new Promise((resolve) => {
          resolveSlowA = resolve
        })
      }
      if (channel === SESSION_V2_CHANNELS.cancelDraft) return true
      if (channel === SESSION_V2_CHANNELS.drain) {
        return {
          manifestCommitted: true,
          committedIds: [],
          failedIds: [],
          timedOutIds: ['doc-a'],
          canceledIds: []
        }
      }
      return undefined
    })

    editor.FORCE_CLOSE_TAB(docB as never)
    listeners.get('mt::ask-for-close')?.()

    // Exceed Hot Exit 2000ms timeout while A's draft write is still pending (simulating >3.5s write)
    await vi.advanceTimersByTimeAsync(2100)

    expect(send).toHaveBeenCalledWith('mt::close-window-confirm', expect.any(Array))
    expect(send).not.toHaveBeenCalledWith('mt::close-window')
    expect(invoke.mock.calls.some(([ch]) => ch === 'update-buffer-state')).toBe(false)

    // Slow A resolves after 3.5s -> manifest still excludes B
    await vi.advanceTimersByTimeAsync(1500)
    resolveSlowA({ status: 'committed', generation: 0, revision: 1 })
    await Promise.resolve()

    expect(committedManifests[committedManifests.length - 1]?.tabs.map((t) => t.id)).toEqual(['doc-a'])
  })

  it('P0: discard B advances generation and late write from old cycle cannot overwrite reopened B', async() => {
    const editor = useEditorStore()
    const docB = makeTab('doc-b', '/docs/B.md', '# B v1', { isSaved: false })
    editor.tabs = [docB] as never
    editor.currentFile = docB as never
    editor.updateTabIdToIndex()

    await saveDraftForTab('doc-b')
    expect(drafts.get('doc-b')?.generation).toBe(0)

    const discardedGen = await discardDraftForTab('doc-b')
    expect(discardedGen).toBe(1)
    expect(drafts.has('doc-b')).toBe(false)

    const reopenedGen = await reopenDraftForTab('doc-b')
    expect(reopenedGen).toBe(2)

    await saveDraftForTab('doc-b')
    expect(drafts.get('doc-b')?.generation).toBe(2)
  })

  it('P1: retain-and-close persists draft (mustPersist) BEFORE committing retainedDraftIds to manifest', async() => {
    const callOrder: string[] = []
    invoke.mockImplementation(async(channel, ...args) => {
      if (channel === SESSION_V2_CHANNELS.saveDraft) {
        const [input, opts] = args as [DraftCommitInput, { mustPersist?: boolean }]
        callOrder.push(`saveDraft:${input.documentId}:must=${Boolean(opts?.mustPersist)}`)
        return { status: 'committed', generation: input.generation, revision: input.revision }
      }
      if (channel === SESSION_V2_CHANNELS.commitManifest) {
        const input = args[0] as SessionManifestInput
        committedManifests.push(input)
        callOrder.push(`commitManifest:retained=${input.retainedDraftIds.join(',')}`)
        return { version: 2, windowId: 'win-1', revision: committedManifests.length, ...input }
      }
      return true
    })

    const editor = useEditorStore()
    const docB = makeTab('doc-b', '/docs/B.md', '# Keep me', { isSaved: false })
    editor.tabs = [docB] as never
    editor.currentFile = docB as never
    editor.updateTabIdToIndex()
    editor.LISTEN_FOR_SAVE_CLOSE()

    const retainListener = listeners.get('mt::retain-and-close-tabs-by-id')
    expect(retainListener).toBeTypeOf('function')
    await retainListener?.(null, ['doc-b'])

    expect(callOrder[0]).toBe('saveDraft:doc-b:must=true')
    expect(callOrder[1]).toBe('commitManifest:retained=doc-b')
    expect(editor.tabs).toHaveLength(0)
    expect(committedManifests[committedManifests.length - 1]?.retainedDraftIds).toEqual(['doc-b'])
    expect(invoke.mock.calls.some(([ch]) => ch === SESSION_V2_CHANNELS.cancelDraft)).toBe(false)
  })

  it('P1: retain-and-close aborts cleanly when mustPersist draft fails', async() => {
    invoke.mockImplementation(async(channel) => {
      if (channel === SESSION_V2_CHANNELS.saveDraft) {
        throw new Error('ENOSPC')
      }
      return true
    })

    const editor = useEditorStore()
    const docB = makeTab('doc-b', '/docs/B.md', '# Keep me', { isSaved: false })
    editor.tabs = [docB] as never
    editor.currentFile = docB as never
    editor.updateTabIdToIndex()
    editor.LISTEN_FOR_SAVE_CLOSE()

    await listeners.get('mt::retain-and-close-tabs-by-id')?.(null, ['doc-b'])

    expect(editor.tabs.map((t) => t.id)).toEqual(['doc-b'])
    expect(editor.retainedRecoveryTabs).toHaveLength(0)
    expect(committedManifests).toHaveLength(0)
  })

  it('P1: closing last tab commits empty manifest; layout/project changes only commit manifest', async() => {
    const editor = useEditorStore()
    const layout = useLayoutStore()
    const project = useProjectStore()
    const only = makeTab('doc-only', '/docs/only.md', '# Only', { isSaved: true })
    editor.tabs = [only] as never
    editor.currentFile = only as never
    editor.updateTabIdToIndex()

    editor.FORCE_CLOSE_TAB(only as never)
    expect(committedManifests[committedManifests.length - 1]?.tabs).toEqual([])
    expect(committedManifests[committedManifests.length - 1]?.activeId).toBeNull()

    invoke.mockClear()
    layout.SET_LAYOUT({ showSideBar: true, rightColumn: 'files' })
    project.OPEN_PROJECT('/workspace')
    await vi.advanceTimersByTimeAsync(300)

    expect(invoke.mock.calls.some(([ch]) => ch === SESSION_V2_CHANNELS.commitManifest)).toBe(true)
    expect(invoke.mock.calls.some(([ch]) => ch === SESSION_V2_CHANNELS.saveDraft)).toBe(false)
    expect(invoke.mock.calls.some(([ch]) => ch === 'update-buffer-state')).toBe(false)
  })

  it('P1: saving disk file invalidates draft without rewriting manifest when path is unchanged', async() => {
    const editor = useEditorStore()
    const docA = makeTab('doc-a', '/docs/A.md', '# A dirty', { isSaved: false })
    editor.tabs = [docA] as never
    editor.currentFile = docA as never
    editor.updateTabIdToIndex()
    editor.LISTEN_FOR_SET_PATHNAME()

    const rev = documentRevisionSnapshots.advanceContentRevision('doc-a')
    await saveDraftForTab('doc-a')
    invoke.mockClear()
    committedManifests = []

    listeners.get('mt::tab-saved')?.(null, 'doc-a', rev)
    await vi.advanceTimersByTimeAsync(0)

    expect(invoke).toHaveBeenCalledWith(SESSION_V2_CHANNELS.invalidateSavedDraft, 'doc-a', rev, 0)
    expect(committedManifests).toHaveLength(0)
  })

  it('P1: manifest payload strictly excludes markdown, history, and blocks; restores stable IDs', () => {
    const editor = useEditorStore()
    editor.RESTORE_BUFFERED_STATE({
      tabs: [
        {
          id: 'stable-uuid-a',
          pathname: '/docs/A.md',
          filename: 'A.md',
          markdown: '# Restored A',
          isSaved: false,
          draftGeneration: 3,
          draftRevision: 7
        }
      ],
      currentFileId: 'stable-uuid-a',
      pinnedPathnames: [],
      restoreWarnings: []
    })

    expect(editor.tabs[0]?.id).toBe('stable-uuid-a')
    const payload = createSessionManifestPayload()
    expect(payload).not.toBeNull()
    expect(JSON.stringify(payload)).not.toContain('# Restored A')
    expect((payload?.tabs[0] as unknown as Record<string, unknown>)?.markdown).toBeUndefined()
    expect((payload?.tabs[0] as unknown as Record<string, unknown>)?.history).toBeUndefined()
    expect((payload?.tabs[0] as unknown as Record<string, unknown>)?.blocks).toBeUndefined()
  })

  it('P1: saving an unmodified restored draft bumps generation before invalidating stale on-disk revision', async() => {
    const editor = useEditorStore()
    const docA = makeTab('stable-uuid-a', '/docs/A.md', '# Restored', { isSaved: false })
    editor.tabs = [docA] as never
    editor.updateTabIdToIndex()

    seedRestoredDraftMetadata([{ id: 'stable-uuid-a', draftGeneration: 0, draftRevision: 5 }])
    await invalidateSavedDraftForTab('stable-uuid-a', 0)

    expect(invoke).toHaveBeenCalledWith(SESSION_V2_CHANNELS.reopenDraft, 'stable-uuid-a')
    expect(invoke).toHaveBeenCalledWith(SESSION_V2_CHANNELS.invalidateSavedDraft, 'stable-uuid-a', 0, 1)
  })

  it('exposes decoupled helper functions for drain, cancel, and schedule', async() => {
    const editor = useEditorStore()
    const docA = makeTab('doc-a', '/docs/A.md', '# A', { isSaved: false })
    editor.tabs = [docA] as never
    editor.updateTabIdToIndex()

    scheduleSessionManifestCommit()
    scheduleDraftSave('doc-a')
    cancelDraftForTab('doc-a')
    const ok = await drainSessionV2({ budgetMs: 1500, persistDirtyDrafts: false, requiredDocumentIds: [] })
    expect(ok).toBe(true)
    expect(await commitSessionManifest()).not.toBeNull()
  })

  it('B1: ENCRYPT_TAB clears plaintext draft with expectedGeneration', async() => {
    const editor = useEditorStore()
    const docA = makeTab('doc-enc', '/docs/secret.md', '# Plaintext', { isSaved: false })
    editor.tabs = [docA] as never
    editor.currentFile = docA as never
    editor.updateTabIdToIndex()

    const win = (globalThis as unknown as { window: Record<string, unknown> }).window
    win.documentEncryption = {
      encryptDocument: vi.fn(async() => ({
        ok: true,
        pathname: '/docs/secret.md',
        filename: 'secret.md'
      }))
    }

    await reopenDraftForTab('doc-enc')
    const result = await editor.ENCRYPT_TAB('doc-enc', 'pw-123456')
    expect(result.ok).toBe(true)
    expect(invoke).toHaveBeenCalledWith(SESSION_V2_CHANNELS.clearEncryptedDraft, 'doc-enc', 1)
  })

  it('B1: reconcile-restored-tab propagates encrypted/locked state even for dirty tab and clears plaintext draft', () => {
    const editor = useEditorStore()
    const docA = makeTab('doc-reconcile', '/docs/locked.md', '# Stale Plaintext', {
      isSaved: false
    })
    editor.tabs = [docA] as never
    editor.currentFile = docA as never
    editor.updateTabIdToIndex()
    editor.LISTEN_FOR_STATE_REPLACE()

    listeners.get('mt::reconcile-restored-tab')?.({}, {
      pathname: '/docs/locked.md',
      markdown: '',
      baseFileVersion: 7,
      diskDigest: 'sha256:enc-1',
      isEncrypted: true,
      isLocked: true
    })

    expect(editor.tabs[0]?.isEncrypted).toBe(true)
    expect(editor.tabs[0]?.isLocked).toBe(true)
    expect(editor.tabs[0]?.isSaved).toBe(true)
    expect(editor.tabs[0]?.markdown).toBe('')
    expect(invoke).toHaveBeenCalledWith(
      SESSION_V2_CHANNELS.clearEncryptedDraft,
      'doc-reconcile',
      0
    )
  })

  it('B1: drainSessionV2 returns false when required draft is skipped-encrypted or drain reports incomplete', async() => {
    const editor = useEditorStore()
    const docA = makeTab('doc-enc-req', '', '# Secret Envelope', { isSaved: false })
    editor.tabs = [docA] as never
    editor.updateTabIdToIndex()

    invoke.mockImplementation(async(channel, ...args) => {
      if (channel === SESSION_V2_CHANNELS.commitManifest) {
        return { version: 2, windowId: 'win-1', revision: 1, ...(args[0] as object) }
      }
      if (channel === SESSION_V2_CHANNELS.saveDraft) {
        const input = args[0] as DraftCommitInput
        return { status: 'skipped-encrypted', generation: input.generation, revision: input.revision }
      }
      if (channel === SESSION_V2_CHANNELS.drain) {
        return {
          manifestCommitted: true,
          completed: true,
          committedIds: [],
          failedIds: [],
          timedOutIds: [],
          canceledIds: [],
          skippedEncryptedIds: [],
          pendingIds: []
        }
      }
      return null
    })

    const skippedRes = await drainSessionV2({
      budgetMs: 1500,
      requiredDocumentIds: ['doc-enc-req'],
      persistDirtyDrafts: true
    })
    expect(skippedRes).toBe(false)

    invoke.mockImplementation(async(channel, ...args) => {
      if (channel === SESSION_V2_CHANNELS.commitManifest) {
        return { version: 2, windowId: 'win-1', revision: 1, ...(args[0] as object) }
      }
      if (channel === SESSION_V2_CHANNELS.drain) {
        return {
          manifestCommitted: true,
          completed: false,
          committedIds: [],
          failedIds: [],
          timedOutIds: [],
          canceledIds: [],
          skippedEncryptedIds: ['doc-enc-req'],
          pendingIds: []
        }
      }
      return null
    })

    const incompleteDrain = await drainSessionV2({
      budgetMs: 1500,
      requiredDocumentIds: [],
      persistDirtyDrafts: false
    })
    expect(incompleteDrain).toBe(false)

    invoke.mockImplementation(async(channel, ...args) => {
      if (channel === SESSION_V2_CHANNELS.commitManifest) {
        return { version: 2, windowId: 'win-1', revision: 1, ...(args[0] as object) }
      }
      if (channel === SESSION_V2_CHANNELS.drain) {
        return {
          manifestCommitted: true,
          committedIds: [],
          failedIds: [],
          timedOutIds: [],
          canceledIds: [],
          pendingIds: ['doc-pending']
        }
      }
      return null
    })

    const pendingDrain = await drainSessionV2({
      budgetMs: 1500,
      requiredDocumentIds: [],
      persistDirtyDrafts: false
    })
    expect(pendingDrain).toBe(false)
  })

  it('B1: cancelDraftForTab and invalidateSavedDraftForTab forward expectedGeneration', async() => {
    const editor = useEditorStore()
    const docA = makeTab('doc-gen', '/docs/G.md', '# G', { isSaved: false })
    editor.tabs = [docA] as never
    editor.updateTabIdToIndex()

    await reopenDraftForTab('doc-gen')
    cancelDraftForTab('doc-gen')
    await invalidateSavedDraftForTab('doc-gen', 2)

    expect(invoke).toHaveBeenCalledWith(SESSION_V2_CHANNELS.cancelDraft, 'doc-gen', 1)
    expect(invoke).toHaveBeenCalledWith(SESSION_V2_CHANNELS.invalidateSavedDraft, 'doc-gen', 2, 1)
  })

  it('B2: retain-and-close does NOT close tab if user edited v2 while v1 draft write was blocked', async() => {
    const editor = useEditorStore()
    const docB = makeTab('doc-b', '/docs/B.md', '# v1', { isSaved: false })
    editor.tabs = [docB] as never
    editor.currentFile = docB as never
    editor.updateTabIdToIndex()
    editor.LISTEN_FOR_SAVE_CLOSE()

    let resolveV1!: (value: unknown) => void
    invoke.mockImplementation((channel, ...args) => {
      if (channel === SESSION_V2_CHANNELS.saveDraft) {
        return new Promise((resolve) => {
          resolveV1 = resolve
        })
      }
      if (channel === SESSION_V2_CHANNELS.commitManifest) {
        const input = args[0] as SessionManifestInput
        committedManifests.push(input)
        return Promise.resolve({ version: 2, windowId: 'win-1', revision: committedManifests.length, ...input })
      }
      return Promise.resolve(true)
    })

    const handler = listeners.get('mt::retain-and-close-tabs-by-id')
    expect(handler).toBeTypeOf('function')
    handler?.({}, ['doc-b'])
    await vi.advanceTimersByTimeAsync(0)

    // User edits doc-b to v2 while v1 saveDraft is still in flight.
    const nextRev = documentRevisionSnapshots.advanceContentRevision('doc-b')
    documentRevisionSnapshots.seedMarkdown('doc-b', nextRev, '# v2')
    editor.tabs[0]!.markdown = '# v2'

    // Release v1 draft commit.
    resolveV1({ status: 'committed', generation: 0, revision: 0 })
    await vi.advanceTimersByTimeAsync(50)

    // Tab must stay open with v2 intact and NOT be moved into retainedRecoveryTabs.
    expect(editor.tabs.map((t) => t.id)).toEqual(['doc-b'])
    expect(editor.tabs[0]?.markdown).toBe('# v2')
    expect(editor.retainedRecoveryTabs).toHaveLength(0)
  })

  it('B3: RESTORE_UNTITLED_RECOVERY persists new draft before switching manifest and keeps original on ENOSPC', async() => {
    const editor = useEditorStore()
    const recovery = makeTab('orig-untitled', '', '# Important Draft', { isSaved: false })
    editor.pendingUntitledRecoveries = [{ ...recovery, originalIndex: 0, protectedAt: Date.now() }] as never
    editor.updateTabIdToIndex()

    const callOrder: string[] = []
    invoke.mockImplementation(async(channel, ...args) => {
      callOrder.push(channel)
      if (channel === SESSION_V2_CHANNELS.saveDraft) {
        throw new Error('ENOSPC: no space left on device')
      }
      if (channel === SESSION_V2_CHANNELS.commitManifest) {
        committedManifests.push(args[0] as SessionManifestInput)
        return { version: 2, windowId: 'win-1', revision: committedManifests.length }
      }
      return null
    })

    const failedId = await editor.RESTORE_UNTITLED_RECOVERY('orig-untitled')
    expect(failedId).toBeNull()
    expect(editor.pendingUntitledRecoveries.map((r) => r.id)).toEqual(['orig-untitled'])
    expect(editor.tabs).toHaveLength(0)
    expect(committedManifests).toHaveLength(0)

    // Success path: saveDraft MUST complete before commitManifest is invoked.
    callOrder.length = 0
    invoke.mockImplementation(async(channel, ...args) => {
      callOrder.push(channel)
      if (channel === SESSION_V2_CHANNELS.saveDraft) {
        const input = args[0] as DraftCommitInput
        drafts.set(input.documentId, input)
        return { status: 'committed', generation: input.generation, revision: input.revision }
      }
      if (channel === SESSION_V2_CHANNELS.commitManifest) {
        committedManifests.push(args[0] as SessionManifestInput)
        return { version: 2, windowId: 'win-1', revision: committedManifests.length }
      }
      return null
    })

    const restoredId = await editor.RESTORE_UNTITLED_RECOVERY('orig-untitled')
    expect(restoredId).toBeTruthy()
    expect(callOrder[0]).toBe(SESSION_V2_CHANNELS.saveDraft)
    expect(callOrder.indexOf(SESSION_V2_CHANNELS.commitManifest)).toBeGreaterThan(0)
    expect(drafts.has(restoredId!)).toBe(true)
    expect(editor.pendingUntitledRecoveries).toHaveLength(0)
  })

  it('B4: clean window close and hot-exit clean close do NOT send close-window when manifest commit fails', async() => {
    const prefs = usePreferencesStore()
    const editor = useEditorStore()
    const docA = makeTab('doc-a', '/docs/A.md', '# A', { isSaved: true })
    editor.tabs = [docA] as never
    editor.currentFile = docA as never
    editor.updateTabIdToIndex()
    editor.LISTEN_FOR_CLOSE()

    invoke.mockImplementation(async(channel) => {
      if (channel === SESSION_V2_CHANNELS.commitManifest) return null
      return { manifestCommitted: false, completed: false, committedIds: [], failedIds: [], timedOutIds: [], canceledIds: [] }
    })

    prefs.hotExitEnabled = false
    listeners.get('mt::ask-for-close')?.()
    await vi.advanceTimersByTimeAsync(100)
    expect(send).not.toHaveBeenCalledWith('mt::close-window')
    expect(send).not.toHaveBeenCalledWith('mt::close-window', expect.anything())

    send.mockReset()
    prefs.hotExitEnabled = true
    listeners.get('mt::ask-for-close')?.()
    await vi.advanceTimersByTimeAsync(100)
    expect(send).not.toHaveBeenCalledWith('mt::close-window')
    expect(send).not.toHaveBeenCalledWith('mt::close-window', expect.anything())
  })

  it('B5: APPLY_BATCH_REPLACE_UPDATES persists only applied doc A, skips stale doc B, and never commits manifest', async() => {
    const editor = useEditorStore()
    const docA = makeTab('doc-a', '/docs/A.md', 'old A', { isSaved: true })
    const docB = makeTab('doc-b', '/docs/B.md', 'newer B', { isSaved: true })
    editor.tabs = [docA, docB] as never
    editor.currentFile = docA as never
    editor.updateTabIdToIndex()

    const res = editor.APPLY_BATCH_REPLACE_UPDATES([
      {
        tabId: 'doc-a',
        pathname: '/docs/A.md',
        expectedMarkdown: 'old A',
        nextMarkdown: 'new A',
        mode: 'dirty-draft',
        appliedMatchCount: 1
      },
      {
        tabId: 'doc-b',
        pathname: '/docs/B.md',
        expectedMarkdown: 'stale B',
        nextMarkdown: 'bad B',
        mode: 'dirty-draft',
        appliedMatchCount: 1
      }
    ])

    expect(res.appliedCount).toBe(1)
    expect(res.skippedStaleCount).toBe(1)

    await vi.advanceTimersByTimeAsync(1500)
    const manifestCalls = invoke.mock.calls.filter(([ch]) => ch === SESSION_V2_CHANNELS.commitManifest)
    const draftCalls = invoke.mock.calls
      .filter(([ch]) => ch === SESSION_V2_CHANNELS.saveDraft)
      .map(([, input]) => (input as DraftCommitInput).documentId)

    expect(manifestCalls).toHaveLength(0)
    expect(draftCalls).toEqual(['doc-a'])
  })

  it('B6: RESTORE_BUFFERED_STATE restores pinnedTabIds from V2 per-tab pinned flag including untitled tabs', () => {
    const editor = useEditorStore()
    editor.RESTORE_BUFFERED_STATE({
      tabs: [
        { id: 'pin-saved', pathname: '/docs/P.md', filename: 'P.md', markdown: '# P', isSaved: true, pinned: true },
        { id: 'pin-untitled', pathname: '', filename: 'Untitled-1', markdown: '', isSaved: true, pinned: true },
        { id: 'unpinned', pathname: '/docs/U.md', filename: 'U.md', markdown: '# U', isSaved: true }
      ],
      currentFileId: 'pin-saved',
      restoreWarnings: []
    })

    expect(editor.pinnedTabIds).toContain('pin-saved')
    expect(editor.pinnedTabIds).toContain('pin-untitled')
    expect(editor.pinnedTabIds).not.toContain('unpinned')
  })

  it('C6: ignores draft_corrupted restore warnings without pushing user notifications', () => {
    const editor = useEditorStore()
    editor.RESTORE_BUFFERED_STATE({
      tabs: [{ id: 'doc-c6', pathname: '/docs/C6.md', filename: 'C6.md', markdown: '# C6', isSaved: true }],
      currentFileId: 'doc-c6',
      restoreWarnings: [
        {
          tabId: 'doc-c6',
          pathname: '/docs/C6.md',
          msg: 'Recovery draft corrupted for /docs/C6.md',
          showConfirm: false,
          style: 'warn',
          exclusiveType: 'draft_corrupted'
        }
      ]
    })

    expect(editor.tabs[0]?.notifications ?? []).toHaveLength(0)

    editor.PUSH_RESTORE_WARNING({
      tabId: 'doc-c6',
      pathname: '/docs/C6.md',
      msg: 'Recovery draft corrupted for /docs/C6.md',
      showConfirm: false,
      style: 'warn',
      exclusiveType: 'draft_corrupted'
    })
    expect(editor.tabs[0]?.notifications ?? []).toHaveLength(0)
  })

  it('QA-B1: hotExitAutoRestore keeps untitled dirty pinned tab in tabs/pinnedTabIds even before preferences IPC hydrates', () => {
    const prefs = usePreferencesStore()
    prefs.SET_USER_PREFERENCE({ hotExitEnabled: false })
    const editor = useEditorStore()

    editor.RESTORE_BUFFERED_STATE({
      hotExitAutoRestore: true,
      tabs: [
        makeTab('mt-1', '/docs/saved-a.md', '# A', { isSaved: false, pinned: true }),
        makeTab('mt-3', '', 'UNTITLED_BODY', {
          filename: 'Untitled-1',
          isSaved: false,
          pinned: true,
          draftGeneration: 1,
          draftRevision: 2
        })
      ],
      retainedRecoveryTabs: [
        makeTab('mt-9', '', 'RETAINED_ONLY', { filename: 'Untitled-9', isSaved: false })
      ],
      currentFileId: 'mt-3',
      restoreWarnings: []
    })

    expect(editor.tabs.map((tab) => tab.id)).toEqual(['mt-1', 'mt-3'])
    expect(editor.pinnedTabIds).toEqual(expect.arrayContaining(['mt-1', 'mt-3']))
    expect(editor.currentFile?.id).toBe('mt-3')
    expect(editor.pendingUntitledRecoveries.map((item) => item.id)).toEqual(['mt-9'])

    const manifest = createSessionManifestPayload()
    expect(manifest?.tabs.map((tab) => tab.id)).toEqual(['mt-1', 'mt-3'])
    expect(manifest?.retainedDraftIds).toEqual(['mt-9'])
  })

  it('QA-B1: hotExitAutoRestore=false still routes untitled dirty tabs to pendingUntitledRecoveries', () => {
    const prefs = usePreferencesStore()
    prefs.SET_USER_PREFERENCE({ hotExitEnabled: true })
    const editor = useEditorStore()

    editor.RESTORE_BUFFERED_STATE({
      hotExitAutoRestore: false,
      tabs: [
        makeTab('mt-1', '/docs/saved-a.md', '# A', { isSaved: true, pinned: true }),
        makeTab('mt-3', '', 'UNTITLED_BODY', { filename: 'Untitled-1', isSaved: false, pinned: true })
      ],
      currentFileId: 'mt-3',
      restoreWarnings: []
    })

    expect(editor.tabs.map((tab) => tab.id)).toEqual(['mt-1'])
    expect(editor.pendingUntitledRecoveries.map((item) => item.id)).toEqual(['mt-3'])
  })

  it('QA-B2: RESTORE_BUFFERED_STATE falls back to tabs[0] when currentFileId is null or unavailable', () => {
    const editor = useEditorStore()
    editor.RESTORE_BUFFERED_STATE({
      tabs: [
        makeTab('mt-1', '/docs/saved-a.md', '# Saved A', { isSaved: true, pinned: true })
      ],
      retainedRecoveryTabs: [
        makeTab('mt-3', '', 'UNTITLED', { filename: 'Untitled-1', isSaved: false })
      ],
      currentFileId: null,
      restoreWarnings: []
    })

    expect(editor.currentFile?.id).toBe('mt-1')
    expect(editor.tabs.map((tab) => tab.id)).toEqual(['mt-1'])
  })
})
