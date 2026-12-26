import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { createPinia, setActivePinia } from 'pinia'
import staticPreferences from '../../../static/preference.json'
import preferenceSchema from '../../../src/main/preferences/schema.json'
import enLocale from '../../../static/locales/en.json'
import zhLocale from '../../../static/locales/zh-CN.json'
import { usePreferencesStore } from '@/store/preferences'
import { useEditorStore } from '@/store/editor'
import { documentRevisionSnapshots } from '@/services/documentRevisionSnapshot'
import {
  deriveScratchDraftFilename,
  validateScratchDirectory,
  writeScratchDraftFile,
  flushHotExitUntitledDrafts,
  resolveRecoveryCenterRestorePlan
} from '../../../src/main/session/hotExitScratch'
import { formatEncryptedEnvelope } from '@shared/encryption/documentEncryptionFormat'
import { SESSION_V2_CHANNELS } from '@shared/types/ipc'
import type { RestorePlan } from '../../../src/main/session/restorePlan'

const defaultEntries = preferenceSchema as Record<string, { default?: unknown }>

describe('BL-134: Hot Exit preferences & i18n defaults', () => {
  beforeEach(() => {
    setActivePinia(createPinia())
  })

  it('defaults hotExitEnabled to false and hotExitScratchDirectory to empty string across all sources', () => {
    const prefs = usePreferencesStore()
    expect(staticPreferences.hotExitEnabled).toBe(false)
    expect(defaultEntries.hotExitEnabled?.default).toBe(false)
    expect(prefs.hotExitEnabled).toBe(false)

    expect(staticPreferences.hotExitScratchDirectory).toBe('')
    expect(defaultEntries.hotExitScratchDirectory?.default).toBe('')
    expect(prefs.hotExitScratchDirectory).toBe('')
  })

  it('ships complete en and zh-CN copy for Hot Exit without missing keys', () => {
    const enAutoSave = enLocale.preferences.general.autoSave as unknown as Record<string, unknown>
    const zhAutoSave = zhLocale.preferences.general.autoSave as unknown as Record<string, unknown>
    for (const key of [
      'hotExitEnabled',
      'hotExitEnabledNotes',
      'hotExitScratchDirectory',
      'hotExitScratchDirectoryNotes',
      'hotExitScratchChoose',
      'hotExitScratchClear',
      'hotExitScratchUnset',
      'hotExitScratchNotWritable'
    ]) {
      expect(enAutoSave[key], `en.${key}`).toBeTruthy()
      expect(zhAutoSave[key], `zh-CN.${key}`).toBeTruthy()
    }
  })
})

describe('BL-134: hotExitScratch safe filename, validation & anti-overwrite rules', () => {
  let tempDir: string

  beforeEach(() => {
    tempDir = fs.mkdtempSync(path.join(os.tmpdir(), 'inkiva-hot-exit-'))
  })

  afterEach(() => {
    fs.rmSync(tempDir, { recursive: true, force: true })
  })

  it('derives timestamped .md filename from first heading and neutralizes traversal/reserved chars', () => {
    const fixed = new Date(2026, 11, 24, 9, 5, 3)
    const name1 = deriveScratchDraftFilename('# ../../Secret: Plan?*\nBody', 'Untitled-1', fixed)
    expect(name1).toMatch(/^20261224-090503-.+\.md$/)
    expect(name1).not.toContain('..')
    expect(name1).not.toContain('/')
    expect(name1).not.toContain('\\')
    expect(path.basename(name1)).toBe(name1)

    const reserved = deriveScratchDraftFilename('# CON\nBody', 'Untitled-2', fixed)
    expect(reserved).toBe('20261224-090503-draft-CON.md')

    const fallback = deriveScratchDraftFilename('   \n   ', 'Untitled-3', fixed)
    expect(fallback).toBe('20261224-090503-Untitled-3.md')
  })

  it('validates directory existence, absoluteness, and type', async() => {
    expect((await validateScratchDirectory('')).ok).toBe(false)
    expect((await validateScratchDirectory('./relative')).ok).toBe(false)
    expect((await validateScratchDirectory(path.join(tempDir, 'missing'))).ok).toBe(false)

    const filePath = path.join(tempDir, 'not-a-dir.md')
    fs.writeFileSync(filePath, 'hi', 'utf8')
    expect((await validateScratchDirectory(filePath)).ok).toBe(false)

    const ok = await validateScratchDirectory(tempDir)
    expect(ok.ok).toBe(true)
  })

  it('writes standard .md files without overwriting existing files', async() => {
    const fixed = new Date(2026, 11, 24, 11, 20, 30)
    const first = await writeScratchDraftFile(
      tempDir,
      { id: 't1', filename: 'Untitled-1', pathname: '', markdown: '# Quick Note\nHello' },
      { now: fixed }
    )
    const second = await writeScratchDraftFile(
      tempDir,
      { id: 't2', filename: 'Untitled-2', pathname: '', markdown: '# Quick Note\nSecond' },
      { now: fixed }
    )
    expect(first.ok).toBe(true)
    expect(second.ok).toBe(true)
    if (first.ok && second.ok) {
      expect(first.pathname).not.toBe(second.pathname)
      expect(fs.readFileSync(first.pathname, 'utf8')).toBe('# Quick Note\nHello')
      expect(fs.readFileSync(second.pathname, 'utf8')).toBe('# Quick Note\nSecond')
      if (process.platform !== 'win32') {
        expect(fs.statSync(first.pathname).mode & 0o777).toBe(0o600)
        expect(fs.statSync(second.pathname).mode & 0o777).toBe(0o600)
      }
    }
  })

  it('rejects read-only unwritable scratch directories with not-writable', async() => {
    if (process.platform === 'win32' || process.getuid?.() === 0) return
    const readOnlyDir = path.join(tempDir, 'readonly')
    fs.mkdirSync(readOnlyDir, { mode: 0o555 })
    try {
      const res = await validateScratchDirectory(readOnlyDir)
      expect(res).toEqual({ ok: false, reason: 'not-writable' })
    } finally {
      fs.chmodSync(readOnlyDir, 0o755)
    }
  })

  it('clears pendingTabs for Recovery Center when Hot Exit auto-restores (outside safe mode) while preserving skippedSources', () => {
    const mockPlan: RestorePlan = {
      kind: 'restore',
      windows: [],
      state: { version: 1, tabs: [{ id: 'd1', isSaved: false }] },
      automaticState: { version: 1, tabs: [] },
      pendingTabs: [{ id: 'd1', isSaved: false }],
      primarySource: { id: 'win-1', filePath: '/tmp/win-1.json' },
      sources: [{ id: 'win-1', filePath: '/tmp/win-1.json' }],
      skippedSources: [
        { id: 'bad', filePath: '/tmp/bad.json', reason: 'invalid-state', message: 'corrupt' }
      ]
    }
    const hotExitPlan = resolveRecoveryCenterRestorePlan(mockPlan, {
      hotExitEnabled: true,
      useSafeRestore: false
    })
    expect(hotExitPlan.pendingTabs).toEqual([])
    expect(hotExitPlan.skippedSources).toEqual(mockPlan.skippedSources)

    const safeModePlan = resolveRecoveryCenterRestorePlan(mockPlan, {
      hotExitEnabled: true,
      useSafeRestore: true
    })
    expect(safeModePlan.pendingTabs).toEqual(mockPlan.pendingTabs)

    const normalPlan = resolveRecoveryCenterRestorePlan(mockPlan, {
      hotExitEnabled: false,
      useSafeRestore: false
    })
    expect(normalPlan.pendingTabs).toEqual(mockPlan.pendingTabs)
  })

  it('refuses to write encrypted, locked, or envelope-encrypted drafts in plaintext', async() => {
    const envelope = formatEncryptedEnvelope({
      salt: Buffer.alloc(16, 1),
      iv: Buffer.alloc(12, 2),
      tag: Buffer.alloc(16, 3),
      ciphertext: Buffer.from('secret-bytes')
    })
    const res = await flushHotExitUntitledDrafts(tempDir, [
      { id: 'enc1', filename: 'Untitled-1', pathname: '', markdown: '# Secret', isEncrypted: true },
      { id: 'lock1', filename: 'Untitled-2', pathname: '', markdown: '# Locked', isLocked: true },
      { id: 'env1', filename: 'Untitled-3', pathname: '', markdown: envelope },
      { id: 'empty1', filename: 'Untitled-4', pathname: '', markdown: '   \n' },
      { id: 'disk1', filename: 'a.md', pathname: path.join(tempDir, 'a.md'), markdown: '# Saved' }
    ])
    expect(res.saved).toHaveLength(0)
    expect(res.skipped).toHaveLength(5)
    expect(fs.readdirSync(tempDir)).toHaveLength(0)
  })
})

describe('BL-134: editor store Hot Exit close flow', () => {
  const listeners = new Map<string, (...args: unknown[]) => unknown>()
  const send = vi.fn()
  const invoke = vi.fn()

  beforeEach(() => {
    setActivePinia(createPinia())
    listeners.clear()
    send.mockReset()
    invoke.mockReset()
    ;(globalThis as unknown as { window: unknown }).window = {
      electron: {
        ipcRenderer: {
          on: vi.fn((channel: string, cb: (...args: unknown[]) => unknown) => {
            listeners.set(channel, cb)
            return () => listeners.delete(channel)
          }),
          send,
          invoke
        }
      },
      path: {
        dirname: (p: string) => path.dirname(p)
      },
      fileUtils: {
        isSamePathSync: (a: string, b: string) => a === b
      }
    }
  })

  it('keeps traditional close-window-confirm dialog when hotExitEnabled is false', async() => {
    const prefs = usePreferencesStore()
    prefs.hotExitEnabled = false
    const editor = useEditorStore()
    editor.tabs = [
      {
        id: 'tab-1',
        filename: 'Untitled-1',
        pathname: '',
        markdown: 'hello stdin draft',
        isSaved: false
      } as never
    ]
    editor.LISTEN_FOR_CLOSE()
    listeners.get('mt::ask-for-close')?.()
    await Promise.resolve()

    expect(send).toHaveBeenCalledWith('mt::close-window-confirm', expect.any(Array))
    expect(send).not.toHaveBeenCalledWith('mt::close-window')
  })

  it('closes silently and persists recovery buffer when hotExitEnabled is true (default cache-only)', async() => {
    invoke.mockImplementation((channel: string, arg?: unknown) => {
      if (channel === SESSION_V2_CHANNELS.commitManifest) {
        return Promise.resolve({
          version: 2,
          windowId: 'win-1',
          revision: 1,
          ...(arg as Record<string, unknown>)
        })
      }
      if (channel === SESSION_V2_CHANNELS.saveDraft) {
        const input = arg as { generation: number; revision: number }
        return Promise.resolve({
          status: 'committed',
          generation: input.generation,
          revision: input.revision
        })
      }
      if (channel === SESSION_V2_CHANNELS.drain) {
        return Promise.resolve({
          manifestCommitted: true,
          committedIds: [],
          failedIds: [],
          timedOutIds: [],
          canceledIds: []
        })
      }
      return Promise.resolve(undefined)
    })
    const prefs = usePreferencesStore()
    prefs.hotExitEnabled = true
    prefs.hotExitScratchDirectory = ''

    const editor = useEditorStore()
    editor.tabs = [
      {
        id: 'tab-1',
        filename: 'Untitled-1',
        pathname: '',
        markdown: 'stdin draft from BL-042',
        isSaved: false
      } as never,
      {
        id: 'tab-2',
        filename: 'note.md',
        pathname: '/tmp/project/note.md',
        markdown: '# Dirty project file',
        isSaved: false
      } as never
    ]
    editor.LISTEN_FOR_CLOSE()
    listeners.get('mt::ask-for-close')?.()
    await new Promise((resolve) => setTimeout(resolve, 20))

    expect(send).not.toHaveBeenCalledWith('mt::close-window-confirm', expect.anything())
    expect(invoke).not.toHaveBeenCalledWith('mt::hot-exit-flush-untitled-drafts', expect.anything())
    expect(invoke).toHaveBeenCalledWith(SESSION_V2_CHANNELS.commitManifest, expect.any(Object))
    expect(invoke).toHaveBeenCalledWith(SESSION_V2_CHANNELS.drain, expect.any(Object))
    expect(invoke).not.toHaveBeenCalledWith('update-buffer-state', expect.anything())
    expect(send).toHaveBeenCalledWith('mt::close-window')
  })

  it('flushes only non-encrypted untitled drafts to scratch dir when configured, then saves buffer and closes', async() => {
    invoke.mockImplementation((channel: string, payload?: { drafts?: Array<{ id: string }> }) => {
      if (channel === 'mt::hot-exit-flush-untitled-drafts') {
        expect(payload?.drafts?.map((d) => d.id)).toEqual(['tab-draft'])
        return Promise.resolve({
          saved: [
            {
              id: 'tab-draft',
              pathname: '/tmp/scratch/20261224-110000-idea.md',
              filename: '20261224-110000-idea.md'
            }
          ],
          skipped: [],
          errors: []
        })
      }
      if (channel === SESSION_V2_CHANNELS.commitManifest) {
        return Promise.resolve({ version: 2, windowId: 'win-1', revision: 1 })
      }
      if (channel === SESSION_V2_CHANNELS.saveDraft) {
        return Promise.resolve({ status: 'committed', generation: 0, revision: 0 })
      }
      if (channel === SESSION_V2_CHANNELS.drain) {
        return Promise.resolve({
          manifestCommitted: true,
          committedIds: [],
          failedIds: [],
          timedOutIds: [],
          canceledIds: []
        })
      }
      return Promise.resolve(undefined)
    })

    const prefs = usePreferencesStore()
    prefs.hotExitEnabled = true
    prefs.hotExitScratchDirectory = '/tmp/scratch'

    const editor = useEditorStore()
    editor.tabs = [
      {
        id: 'tab-draft',
        filename: 'Untitled-1',
        pathname: '',
        markdown: '# Idea\ncontent',
        isSaved: false
      } as never,
      {
        id: 'tab-enc',
        filename: 'Untitled-2',
        pathname: '',
        markdown: '# Secret',
        isSaved: true,
        isEncrypted: true
      } as never,
      {
        id: 'tab-disk',
        filename: 'doc.md',
        pathname: '/tmp/project/doc.md',
        markdown: '# Edited disk file',
        isSaved: false
      } as never
    ]
    editor.LISTEN_FOR_CLOSE()
    listeners.get('mt::ask-for-close')?.()
    await new Promise((resolve) => setTimeout(resolve, 20))

    expect(invoke).toHaveBeenCalledWith('mt::hot-exit-flush-untitled-drafts', expect.any(Object))
    expect(editor.tabs[0].pathname).toBe('/tmp/scratch/20261224-110000-idea.md')
    expect(editor.tabs[0].isSaved).toBe(true)
    expect(editor.tabs[2].isSaved).toBe(false)
    expect(send).toHaveBeenCalledWith('mt::close-window', { hotExitPreserve: true })
  })

  it('falls back to close-window-confirm if recovery cache persistence fails during Hot Exit', async() => {
    invoke.mockImplementation((channel: string) => {
      if (channel === SESSION_V2_CHANNELS.commitManifest) return Promise.resolve(null)
      return Promise.resolve(undefined)
    })
    const prefs = usePreferencesStore()
    prefs.hotExitEnabled = true
    const editor = useEditorStore()
    editor.tabs = [
      {
        id: 'tab-1',
        filename: 'Untitled-1',
        pathname: '',
        markdown: 'must not lose this',
        isSaved: false
      } as never
    ]
    editor.LISTEN_FOR_CLOSE()
    listeners.get('mt::ask-for-close')?.()
    await new Promise((resolve) => setTimeout(resolve, 20))

    expect(send).toHaveBeenCalledWith('mt::close-window-confirm', expect.any(Array))
    expect(send).not.toHaveBeenCalledWith('mt::close-window')
  })

  it('snapshots draft content before filtering, blocks envelope-encrypted untitled drafts, and recomputes remainingUnsaved on recovery write failure', async() => {
    const envelope = formatEncryptedEnvelope({
      salt: Buffer.alloc(16, 4),
      iv: Buffer.alloc(12, 5),
      tag: Buffer.alloc(16, 6),
      ciphertext: Buffer.from('cipher')
    })

    const flushedIds: string[] = []
    invoke.mockImplementation((channel: string, payload?: { drafts?: Array<{ id: string }> }) => {
      if (channel === 'mt::hot-exit-flush-untitled-drafts') {
        flushedIds.push(...(payload?.drafts?.map((d) => d.id) ?? []))
        return Promise.resolve({
          saved: [
            {
              id: 'tab-snap-only',
              pathname: '/tmp/scratch/20261224-112000-snap.md',
              filename: '20261224-112000-snap.md'
            }
          ],
          skipped: [],
          errors: []
        })
      }
      if (channel === SESSION_V2_CHANNELS.commitManifest) return Promise.resolve(null)
      return Promise.resolve(undefined)
    })

    const prefs = usePreferencesStore()
    prefs.hotExitEnabled = true
    prefs.hotExitScratchDirectory = '/tmp/scratch'

    const editor = useEditorStore()
    editor.tabs = [
      {
        id: 'tab-snap-only',
        filename: 'Untitled-1',
        pathname: '',
        markdown: '   ',
        isSaved: false
      } as never,
      {
        id: 'tab-envelope',
        filename: 'Untitled-2',
        pathname: '',
        markdown: envelope,
        isSaved: false
      } as never,
      {
        id: 'tab-disk-dirty',
        filename: 'project.md',
        pathname: '/tmp/project/project.md',
        markdown: '# Still dirty',
        isSaved: false
      } as never
    ]
    const rev = documentRevisionSnapshots.advanceContentRevision('tab-snap-only')
    documentRevisionSnapshots.seedMarkdown('tab-snap-only', rev, '# Snapshot Draft\nLatest body')

    editor.LISTEN_FOR_CLOSE()
    listeners.get('mt::ask-for-close')?.()
    await new Promise((resolve) => setTimeout(resolve, 25))

    expect(flushedIds).toEqual([])
    expect(send).not.toHaveBeenCalledWith('mt::close-window')
    const confirmCall = send.mock.calls.find(([ch]) => ch === 'mt::close-window-confirm')
    expect(confirmCall).toBeTruthy()
    const remainingIds = (confirmCall?.[1] as Array<{ id: string }>).map((f) => f.id)
    expect(remainingIds).toContain('tab-snap-only')
    expect(remainingIds).toContain('tab-disk-dirty')
    documentRevisionSnapshots.release('tab-snap-only')
  })

  it('EditorWindow.applyRestorePlan auto-restores dirty tabs when hotExitEnabled is true and keeps Recovery Center gating when false', async() => {
    vi.doMock('ced', () => ({ default: () => null }))
    vi.doMock('electron', () => ({
      app: { getPath: () => os.tmpdir(), getVersion: () => '0.16.0' },
      BrowserWindow: class {},
      dialog: { showMessageBox: vi.fn() },
      Menu: { buildFromTemplate: vi.fn(), getApplicationMenu: vi.fn(() => null) },
      screen: { getAllDisplays: () => [] },
      nativeTheme: { shouldUseDarkColors: false },
      ipcMain: { emit: vi.fn(), on: vi.fn(), handle: vi.fn() }
    }))
    vi.doMock('electron-log', () => ({
      default: { info: vi.fn(), warn: vi.fn(), error: vi.fn(), debug: vi.fn() },
      info: vi.fn(),
      warn: vi.fn(),
      error: vi.fn(),
      debug: vi.fn()
    }))
    vi.doMock('electron-window-state', () => ({
      default: () => ({ x: 0, y: 0, width: 1200, height: 800, manage: vi.fn(), unmanage: vi.fn() })
    }))
    const { default: EditorWindow } = await import('../../../src/main/windows/editor')
    const plan: RestorePlan = {
      kind: 'restore',
      windows: [],
      state: { version: 1, tabs: [{ id: 'dirty-1', isSaved: false, pathname: '', markdown: '# Draft' }] },
      automaticState: { version: 1, tabs: [] },
      pendingTabs: [{ id: 'dirty-1', isSaved: false, pathname: '', markdown: '# Draft' }],
      primarySource: { id: 'win-src', filePath: '/tmp/win-src.json' },
      sources: [{ id: 'win-src', filePath: '/tmp/win-src.json' }],
      skippedSources: []
    }

    const makeStubWindow = (hotExitEnabled: boolean) => {
      const stub = Object.create(EditorWindow.prototype) as {
        _contentDeferred: boolean
        _deferredRestorePlan: RestorePlan | null
        _deferredContentReady: Promise<void>
        _accessor: { preferences: { getItem: (k: string) => unknown } }
        bufferStoreInfo: { id: string; filePath: string | null; restoredState?: unknown }
        browserWindow: { restoreBufferId?: string }
        _reserveInitialRestoreState: ReturnType<typeof vi.fn>
        _applyDeferredRestorePlan: ReturnType<typeof vi.fn>
      }
      stub._contentDeferred = true
      stub._deferredRestorePlan = null
      stub._deferredContentReady = Promise.resolve()
      stub._accessor = {
        preferences: { getItem: (k: string) => (k === 'hotExitEnabled' ? hotExitEnabled : false) }
      }
      stub.bufferStoreInfo = { id: 'fresh', filePath: '/tmp/fresh.json' }
      stub.browserWindow = {}
      stub._reserveInitialRestoreState = vi.fn()
      stub._applyDeferredRestorePlan = vi.fn()
      return stub
    }

    const hotStub = makeStubWindow(true)
    await (hotStub as unknown as { applyRestorePlan: (p: RestorePlan) => Promise<void> }).applyRestorePlan(plan)
    expect(hotStub.bufferStoreInfo.filePath).toBe('/tmp/win-src.json')
    expect(hotStub.bufferStoreInfo.restoredState).toEqual(plan.state)
    expect(hotStub.browserWindow.restoreBufferId).toBe('win-src')

    const normalStub = makeStubWindow(false)
    await (normalStub as unknown as { applyRestorePlan: (p: RestorePlan) => Promise<void> }).applyRestorePlan(plan)
    expect(normalStub.bufferStoreInfo.filePath).toBeNull()
    expect(normalStub.bufferStoreInfo.restoredState).toEqual(plan.automaticState)
  })

  it('R2-4: EditorWindow.applyRestorePlan reserves initial restore state before deferred V2 handoff', async() => {
    vi.doMock('ced', () => ({ default: () => null }))
    vi.doMock('electron', () => ({
      app: { getPath: () => os.tmpdir(), getVersion: () => '0.16.0' },
      BrowserWindow: class {},
      dialog: { showMessageBox: vi.fn() },
      Menu: { buildFromTemplate: vi.fn(), getApplicationMenu: vi.fn(() => null) },
      screen: { getAllDisplays: () => [] },
      nativeTheme: { shouldUseDarkColors: false },
      ipcMain: { emit: vi.fn(), on: vi.fn(), handle: vi.fn() }
    }))
    vi.doMock('electron-log', () => ({
      default: { info: vi.fn(), warn: vi.fn(), error: vi.fn(), debug: vi.fn() },
      info: vi.fn(),
      warn: vi.fn(),
      error: vi.fn(),
      debug: vi.fn()
    }))
    vi.doMock('electron-window-state', () => ({
      default: () => ({ x: 0, y: 0, width: 1200, height: 800, manage: vi.fn(), unmanage: vi.fn() })
    }))
    const { default: EditorWindow } = await import('../../../src/main/windows/editor')

    const callOrder: string[] = []
    let releaseDeferred!: () => void
    const deferredReady = new Promise<void>((resolve) => {
      releaseDeferred = resolve
    })
    let releaseHandoff!: () => void
    const handoffBlocked = new Promise<void>((resolve) => {
      releaseHandoff = resolve
    })

    const v2Plan: RestorePlan = {
      kind: 'restore',
      isV2: true,
      windows: [],
      state: {
        version: 1,
        tabs: [
          { id: 'saved-1', isSaved: true, pathname: '/docs/saved.md' },
          { id: 'dirty-1', isSaved: false, pathname: '/docs/dirty.md', markdown: '# Draft' }
        ],
        project: { rootDirectory: '/docs' }
      },
      automaticState: {
        version: 1,
        tabs: [{ id: 'saved-1', isSaved: true, pathname: '/docs/saved.md' }],
        project: { rootDirectory: '/docs' }
      },
      pendingTabs: [
        { id: 'dirty-1', isSaved: false, pathname: '/docs/dirty.md', markdown: '# Draft' }
      ],
      primarySource: { id: 'win-src', filePath: '/tmp/win-src.json' },
      sources: [{ id: 'win-src', filePath: '/tmp/win-src.json' }],
      skippedSources: []
    }

    const stub = Object.create(EditorWindow.prototype) as {
      _contentDeferred: boolean
      _deferredRestorePlan: RestorePlan | null
      _deferredContentReady: Promise<void>
      _initialFilePaths: Set<string>
      _initialRootDirectories: Set<string>
      _accessor: {
        preferences: { getItem: (k: string) => unknown }
        sessionManifestStore: {
          read: ReturnType<typeof vi.fn>
          commit: ReturnType<typeof vi.fn>
        }
      }
      bufferStoreInfo: { id: string; filePath: string | null; restoredState?: unknown }
      browserWindow: { restoreBufferId?: string }
      _reserveInitialRestoreState: ReturnType<typeof vi.fn>
      _applyDeferredRestorePlan: ReturnType<typeof vi.fn>
    }
    stub._contentDeferred = true
    stub._deferredRestorePlan = null
    stub._deferredContentReady = deferredReady
    stub._initialFilePaths = new Set<string>()
    stub._initialRootDirectories = new Set<string>()
    stub._accessor = {
      preferences: { getItem: () => false },
      sessionManifestStore: {
        read: vi.fn(async() => {
          await handoffBlocked
          return null
        }),
        commit: vi.fn(async() => null)
      }
    }
    stub.bufferStoreInfo = { id: 'fresh-v2', filePath: null }
    stub.browserWindow = {}
    const origReserve = (EditorWindow.prototype as unknown as {
      _reserveInitialRestoreState: (state: unknown) => void
    })._reserveInitialRestoreState
    stub._reserveInitialRestoreState = vi.fn((state: unknown) => {
      callOrder.push('reserve')
      origReserve.call(stub, state)
    })
    stub._applyDeferredRestorePlan = vi.fn(() => {
      callOrder.push('applyDeferred')
    })

    const applyPromise = (
      stub as unknown as { applyRestorePlan: (p: RestorePlan) => Promise<void> }
    ).applyRestorePlan(v2Plan)

    // Before async handoff/restore resolves, initial file & root directory MUST already be reserved
    expect(stub._reserveInitialRestoreState).toHaveBeenCalledTimes(1)
    expect(stub._reserveInitialRestoreState).toHaveBeenCalledWith(v2Plan.automaticState)
    expect(callOrder).toEqual(['reserve', 'applyDeferred'])
    expect(stub._initialFilePaths.has('/docs/saved.md')).toBe(true)
    expect(stub._initialRootDirectories.has('/docs')).toBe(true)

    releaseHandoff()
    releaseDeferred()
    await applyPromise
  })

  it('QA-B2: EditorWindow._restoreAllState falls back to first openable tab and forwards hotExitAutoRestore when currentFileId is null', async() => {
    const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'inkiva-qab2-'))
    const savedPath = path.join(tmpDir, 'saved-a.md')
    fs.writeFileSync(savedPath, '# Saved From Disk', 'utf8')
    try {
      vi.doMock('ced', () => ({ default: () => null }))
      vi.doMock('electron', () => ({
        app: { getPath: () => os.tmpdir(), getVersion: () => '0.16.0' },
        BrowserWindow: class {},
        dialog: { showMessageBox: vi.fn() },
        Menu: { buildFromTemplate: vi.fn(), getApplicationMenu: vi.fn(() => null) },
        screen: { getAllDisplays: () => [] },
        nativeTheme: { shouldUseDarkColors: false },
        ipcMain: { emit: vi.fn(), on: vi.fn(), handle: vi.fn() }
      }))
      vi.doMock('electron-log', () => ({
        default: { info: vi.fn(), warn: vi.fn(), error: vi.fn(), debug: vi.fn() },
        info: vi.fn(),
        warn: vi.fn(),
        error: vi.fn(),
        debug: vi.fn()
      }))
      vi.doMock('electron-window-state', () => ({
        default: () => ({ x: 0, y: 0, width: 1200, height: 800, manage: vi.fn(), unmanage: vi.fn() })
      }))
      const { default: EditorWindow } = await import('../../../src/main/windows/editor')
      const { WindowLifecycle } = await import('../../../src/main/windows/base')
      const sent: Array<[string, unknown]> = []
      const stub = Object.create(EditorWindow.prototype) as {
        lifecycle: number
        browserWindow: { webContents: { send: (ch: string, payload: unknown) => void } }
        bufferStoreInfo: { id: string; filePath: string | null; restoredState: unknown }
        _initialFilePaths: Set<string>
        _accessor: {
          menu: { addRecentlyUsedDocument: ReturnType<typeof vi.fn> }
          preferences: {
            getPreferredEol: () => string
            getAll: () => Record<string, unknown>
            getItem: (k: string) => unknown
          }
          editorBufferStore: Record<string, unknown>
          draftStore?: unknown
        }
        hasPath: (p: string) => boolean
        addToOpenedFiles: ReturnType<typeof vi.fn>
        _getOpeningPathKey: (p: string) => string
        _openInitialFolder: ReturnType<typeof vi.fn>
      }
      stub.lifecycle = WindowLifecycle.READY
      stub.browserWindow = {
        webContents: {
          send: (ch: string, payload: unknown) => {
            sent.push([ch, payload])
          }
        }
      }
      stub.bufferStoreInfo = {
        id: 'win-qab2',
        filePath: null,
        restoredState: {
          version: 2,
          currentFileId: null,
          tabs: [
            { id: 'mt-1', pathname: savedPath, filename: 'saved-a.md', markdown: '', isSaved: true, pinned: true }
          ]
        }
      }
      stub._initialFilePaths = new Set([savedPath])
      stub._accessor = {
        menu: { addRecentlyUsedDocument: vi.fn() },
        preferences: {
          getPreferredEol: () => 'lf',
          getAll: () => ({
            autoGuessEncoding: false,
            trimTrailingNewline: 0,
            autoNormalizeLineEndings: false,
            hotExitEnabled: true
          }),
          getItem: (k: string) => (k === 'hotExitEnabled' ? true : undefined)
        },
        editorBufferStore: {}
      }
      stub.hasPath = () => false
      stub.addToOpenedFiles = vi.fn()
      stub._getOpeningPathKey = (p: string) => p
      stub._openInitialFolder = vi.fn()

      await (stub as unknown as { _restoreAllState: () => Promise<void> })._restoreAllState()

      const loadStateCall = sent.find(([ch]) => ch === 'mt::load-state')
      expect(loadStateCall).toBeTruthy()
      const payload = loadStateCall![1] as {
        currentFileId: string | null
        hotExitAutoRestore?: boolean
        tabs: Array<{ id: string; markdown: string }>
      }
      expect(payload.hotExitAutoRestore).toBe(true)
      expect(payload.currentFileId).toBe('mt-1')
      expect(payload.tabs[0]?.markdown).toBe('# Saved From Disk')
    } finally {
      fs.rmSync(tmpDir, { recursive: true, force: true })
    }
  })

  it('EditorWindow.applyRestorePlan merges multi-window V2 saved tabs when hotExitEnabled is false and isolates primary window when true', async() => {
    vi.doMock('ced', () => ({ default: () => null }))
    vi.doMock('electron', () => ({
      app: { getPath: () => os.tmpdir(), getVersion: () => '0.16.0' },
      BrowserWindow: class {},
      dialog: { showMessageBox: vi.fn() },
      Menu: { buildFromTemplate: vi.fn(), getApplicationMenu: vi.fn(() => null) },
      screen: { getAllDisplays: () => [] },
      nativeTheme: { shouldUseDarkColors: false },
      ipcMain: { emit: vi.fn(), on: vi.fn(), handle: vi.fn() }
    }))
    vi.doMock('electron-log', () => ({
      default: { info: vi.fn(), warn: vi.fn(), error: vi.fn(), debug: vi.fn() },
      info: vi.fn(),
      warn: vi.fn(),
      error: vi.fn(),
      debug: vi.fn()
    }))
    vi.doMock('electron-window-state', () => ({
      default: () => ({ x: 0, y: 0, width: 1200, height: 800, manage: vi.fn(), unmanage: vi.fn() })
    }))
    const { default: EditorWindow } = await import('../../../src/main/windows/editor')

    const win1State = {
      version: 2,
      tabs: [{ id: 't1', pathname: '/tmp/a.md', isSaved: true }],
      currentFileId: 't1'
    }
    const win2State = {
      version: 2,
      tabs: [{ id: 't2', pathname: '/tmp/b.md', isSaved: true }],
      currentFileId: 't2'
    }
    const mergedState = {
      version: 1,
      tabs: [...win1State.tabs, ...win2State.tabs],
      currentFileId: 't1'
    }
    const plan: RestorePlan = {
      kind: 'restore',
      isV2: true,
      windows: [],
      state: mergedState,
      automaticState: mergedState,
      pendingTabs: [],
      primarySource: { id: 'win-1', filePath: '/tmp/win-1.json' },
      sources: [
        { id: 'win-1', filePath: '/tmp/win-1.json' },
        { id: 'win-2', filePath: '/tmp/win-2.json' }
      ],
      skippedSources: [],
      windowStates: { 'win-1': win1State, 'win-2': win2State }
    }

    const makeStub = (hotExitEnabled: boolean) => {
      const stub = Object.create(EditorWindow.prototype) as {
        _contentDeferred: boolean
        _deferredRestorePlan: RestorePlan | null
        _deferredContentReady: Promise<void>
        _accessor: {
          preferences: { getItem: (k: string) => unknown }
          sessionManifestStore?: {
            read: ReturnType<typeof vi.fn>
            commit: ReturnType<typeof vi.fn>
            remove: ReturnType<typeof vi.fn>
          }
        }
        bufferStoreInfo: { id: string; filePath: string | null; restoredState?: unknown }
        browserWindow: { restoreBufferId?: string }
        _reserveInitialRestoreState: ReturnType<typeof vi.fn>
        _applyDeferredRestorePlan: ReturnType<typeof vi.fn>
      }
      stub._contentDeferred = true
      stub._deferredRestorePlan = null
      stub._deferredContentReady = Promise.resolve()
      stub._accessor = {
        preferences: { getItem: (k: string) => (k === 'hotExitEnabled' ? hotExitEnabled : false) },
        sessionManifestStore: {
          read: vi.fn(async(id: string) => ({
            tabs: id === 'win-2' ? win2State.tabs : win1State.tabs,
            retainedDraftIds: [],
            activeId: id === 'win-2' ? 't2' : 't1',
            project: null,
            layout: null
          })),
          commit: vi.fn(async() => ({})),
          remove: vi.fn(async() => undefined)
        }
      }
      stub.bufferStoreInfo = { id: 'fresh', filePath: null }
      stub.browserWindow = {}
      stub._reserveInitialRestoreState = vi.fn()
      stub._applyDeferredRestorePlan = vi.fn()
      return stub
    }

    const normalStub = makeStub(false)
    await (normalStub as unknown as { applyRestorePlan: (p: RestorePlan) => Promise<void> }).applyRestorePlan(plan)
    expect(normalStub.bufferStoreInfo.restoredState).toEqual(mergedState)
    expect(normalStub._accessor.sessionManifestStore?.commit).toHaveBeenCalledWith(
      'win-1',
      expect.objectContaining({ tabs: expect.arrayContaining([expect.objectContaining({ id: 't1' }), expect.objectContaining({ id: 't2' })]) })
    )
    expect(normalStub._accessor.sessionManifestStore?.remove).toHaveBeenCalledWith('win-2')

    const hotStub = makeStub(true)
    await (hotStub as unknown as { applyRestorePlan: (p: RestorePlan) => Promise<void> }).applyRestorePlan(plan)
    expect(hotStub.bufferStoreInfo.restoredState).toEqual(win1State)
    expect(hotStub._accessor.sessionManifestStore?.remove).not.toHaveBeenCalled()
  })
})
