import { afterEach, describe, expect, it, vi } from 'vitest'
import fs from 'node:fs'
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'

vi.mock('electron', () => ({
  BrowserWindow: {
    fromWebContents: vi.fn()
  },
  ipcMain: {
    handle: vi.fn(),
    on: vi.fn()
  }
}))

import { isSamePathSync } from 'common/filesystem/paths'
import {
  areSamePhysicalPathsSync,
  canonicalPathKey,
  canonicalizePath
} from 'main_renderer/session/pathCanonicalizer'
import { mergeBufferStoreContents } from 'main_renderer/editorBufferStore/restore'
import EditorBufferStore from 'main_renderer/editorBufferStore'
import { SessionManifestStore } from 'main_renderer/session/sessionManifestStore'
import { DraftStore } from 'main_renderer/session/draftStore'
import { buildV2RestorePlan } from 'main_renderer/session/restorePlan'
import { RecoveryCenterSession } from 'main_renderer/session/recoveryCenter'
import { registerSessionV2IpcHandlers, type IpcMainHandleLike } from 'main_renderer/ipc/sessionV2'
import { SESSION_V2_CHANNELS } from '@shared/types/ipc'
import { encryptDocumentEnvelope } from 'main_renderer/encryption/documentEncryption'

const tempDirs: string[] = []

const createTempDir = async(prefix = 'inkiva-v2-main-'): Promise<string> => {
  const dir = await mkdtemp(path.join(os.tmpdir(), prefix))
  tempDirs.push(dir)
  return dir
}

const makeBigIntStat = (dev: bigint, ino: bigint, birthtimeNs: bigint) =>
  ({
    dev,
    ino,
    birthtimeNs,
    isFile: () => true
  }) as unknown as fs.Stats

afterEach(async() => {
  vi.restoreAllMocks()
  await Promise.all(tempDirs.splice(0).map((dir) => rm(dir, { recursive: true, force: true })))
})

describe('FU-658-01 full-precision file identity and Windows case-sensitive directories', () => {
  it('distinguishes adjacent 64-bit inodes in isSamePathSync using bigint stat precision', () => {
    const statSpy = vi.spyOn(fs, 'statSync').mockImplementation((targetPath, opts) => {
      const p = String(targetPath)
      const useBigInt = Boolean(opts && typeof opts === 'object' && 'bigint' in opts && opts.bigint)
      if (!useBigInt) {
        // Simulate JS Number precision collapse above 2^53 (9007199254740992)
        return { dev: 1, ino: 9007199254740992, birthtimeNs: 100 } as unknown as fs.Stats
      }
      if (p.endsWith('b.md')) return makeBigIntStat(1n, 9007199254740993n, 1000n)
      if (p.endsWith('B.md')) return makeBigIntStat(1n, 9007199254740994n, 1000n)
      throw new Error(`Unexpected path: ${p}`)
    })

    expect(isSamePathSync('/case-dir/b.md', '/case-dir/B.md')).toBe(false)
    expect(statSpy).toHaveBeenCalledWith('/case-dir/b.md', { bigint: true })
    expect(statSpy).toHaveBeenCalledWith('/case-dir/B.md', { bigint: true })
  })

  it('matches identical full-precision bigint identities and rejects unconfirmable zero fields', () => {
    vi.spyOn(fs, 'statSync').mockImplementation((targetPath) => {
      const p = String(targetPath)
      if (p.includes('same')) return makeBigIntStat(7n, 9007199254740995n, 2000n)
      if (p.includes('nobirth')) return makeBigIntStat(7n, 9007199254740995n, 0n)
      return makeBigIntStat(0n, 0n, 0n)
    })

    expect(isSamePathSync('/same/Note.md', '/same/note.md')).toBe(true)
    expect(isSamePathSync('/nobirth/Note.md', '/nobirth/note.md')).toBe(false)
    expect(isSamePathSync('/zero/Note.md', '/zero/note.md')).toBe(false)
  })

  it('preserves case in canonicalizePath on Windows when directory is case-sensitive', () => {
    const lower = canonicalizePath('C:\\CaseSensitive\\b.md', 'win32', { isCaseSensitive: true })
    const upper = canonicalizePath('C:\\CaseSensitive\\B.md', 'win32', { isCaseSensitive: true })

    expect(lower.key).not.toBe(upper.key)
    expect(canonicalPathKey('C:\\CaseSensitive\\b.md', 'win32', { isCaseSensitive: true })).toBe(
      'C:\\CaseSensitive\\b.md'
    )
    expect(canonicalPathKey('C:\\CaseSensitive\\B.md', 'win32', { isCaseSensitive: true })).toBe(
      'C:\\CaseSensitive\\B.md'
    )
  })

  it('distinguishes b.md and B.md in areSamePhysicalPathsSync for large inodes and unconfirmed identity', () => {
    const distinctResult = areSamePhysicalPathsSync('C:\\Dir\\b.md', 'C:\\Dir\\B.md', {
      platform: 'win32',
      inspectIdentity: (p) =>
        p.endsWith('b.md')
          ? {
            key: '1:9007199254740993:1000',
            realpath: p,
            dev: 1n,
            ino: 9007199254740993n,
            birthtimeNs: 1000n,
            size: 10n
          }
          : {
            key: '1:9007199254740994:1000',
            realpath: p,
            dev: 1n,
            ino: 9007199254740994n,
            birthtimeNs: 1000n,
            size: 10n
          }
    })
    expect(distinctResult).toBe(false)

    // Unconfirmed identity (key: null) must conservatively distinguish.
    const unconfirmedResult = areSamePhysicalPathsSync('C:\\Dir\\b.md', 'C:\\Dir\\B.md', {
      platform: 'win32',
      inspectIdentity: (p) => ({
        key: null,
        realpath: p,
        dev: 1n,
        ino: 9007199254740993n,
        birthtimeNs: 0n,
        size: 10n
      })
    })
    expect(unconfirmedResult).toBe(false)
  })

  it('never merges b.md and B.md unsaved drafts when closing b.md in a Windows case-sensitive dir', async() => {
    const merged = mergeBufferStoreContents(
      [
        {
          version: 1,
          currentFileId: 'doc-upper',
          tabs: [
            { id: 'doc-upper', pathname: 'C:\\Case\\B.md', markdown: '# UPPER DRAFT', isSaved: false },
            { id: 'doc-lower', pathname: 'C:\\Case\\b.md', markdown: '# lower draft', isSaved: false }
          ]
        }
      ],
      {
        platform: 'win32',
        isSamePath: (a, b) =>
          areSamePhysicalPathsSync(a, b, {
            platform: 'win32',
            isCaseSensitive: true
          })
      }
    )

    expect(merged.tabs).toHaveLength(2)
    expect(merged.tabs.map((t) => ({ id: t.id, markdown: t.markdown }))).toEqual([
      { id: 'doc-upper', markdown: '# UPPER DRAFT' },
      { id: 'doc-lower', markdown: '# lower draft' }
    ])
  })
})

describe('V2 restore plan isolation and multi-window drafts', () => {
  it('only restores tabs in manifest and retainedDraftIds; orphaned draft files never resurrect', async() => {
    const dir = await createTempDir()
    const manifestStore = new SessionManifestStore(dir)
    const draftStore = new DraftStore(dir)

    await manifestStore.commit('win-1', {
      activeId: 'doc-a',
      tabs: [{ id: 'doc-a', pathname: '/docs/A.md', pinned: true }],
      retainedDraftIds: ['doc-ret'],
      project: { rootDirectory: '/docs' },
      layout: { showSideBar: true }
    })
    await draftStore.save('win-1', {
      documentId: 'doc-a',
      generation: 1,
      revision: 2,
      pathname: '/docs/A.md',
      markdown: '# Draft A'
    })
    await draftStore.save('win-1', {
      documentId: 'doc-ret',
      generation: 1,
      revision: 1,
      pathname: '/docs/Retained.md',
      markdown: '# Retained Draft'
    })
    // Orphaned draft from a closed tab (not in manifest.tabs or retainedDraftIds)
    await draftStore.save('win-1', {
      documentId: 'doc-closed-b',
      generation: 1,
      revision: 5,
      pathname: '/docs/B.md',
      markdown: '# Should NEVER resurrect'
    })

    const plan = await buildV2RestorePlan({ manifestStore, draftStore })
    expect(plan.kind).toBe('restore')
    expect(plan.state?.tabs.map((t) => ({ id: t.id, markdown: t.markdown, pinned: t.pinned }))).toEqual([
      { id: 'doc-a', markdown: '# Draft A', pinned: true }
    ])
    expect(
      (plan.state?.retainedRecoveryTabs as Array<{ id: string; markdown: string }>).map((t) => ({
        id: t.id,
        markdown: t.markdown
      }))
    ).toEqual([{ id: 'doc-ret', markdown: '# Retained Draft' }])
    expect(plan.pendingTabs.map((t) => t.id)).toEqual(['doc-a'])
  })

  it('keeps two windows with the same file path isolated so closing one never overwrites the other', async() => {
    const dir = await createTempDir()
    const manifestStore = new SessionManifestStore(dir)
    const draftStore = new DraftStore(dir)
    const sharedPath = path.join(dir, 'shared.md')
    await writeFile(sharedPath, '# Disk baseline', 'utf8')

    await manifestStore.commit('win-1', {
      activeId: 'w1-doc',
      tabs: [{ id: 'w1-doc', pathname: sharedPath }],
      retainedDraftIds: [],
      project: null,
      layout: null
    })
    await draftStore.save('win-1', {
      documentId: 'w1-doc',
      generation: 1,
      revision: 1,
      pathname: sharedPath,
      markdown: '# Window 1 draft'
    })

    await manifestStore.commit('win-2', {
      activeId: 'w2-doc',
      tabs: [{ id: 'w2-doc', pathname: sharedPath }],
      retainedDraftIds: [],
      project: null,
      layout: null
    })
    await draftStore.save('win-2', {
      documentId: 'w2-doc',
      generation: 1,
      revision: 1,
      pathname: sharedPath,
      markdown: '# Window 2 draft'
    })

    const initialPlan = await buildV2RestorePlan({ manifestStore, draftStore })
    expect(initialPlan.windows).toHaveLength(2)
    expect(initialPlan.windowStates?.['win-1']?.tabs[0]?.markdown).toBe('# Window 1 draft')
    expect(initialPlan.windowStates?.['win-2']?.tabs[0]?.markdown).toBe('# Window 2 draft')

    // Close window 1 completely
    await draftStore.discard('win-1', 'w1-doc')
    await manifestStore.remove('win-1')

    const afterClosePlan = await buildV2RestorePlan({ manifestStore, draftStore })
    expect(afterClosePlan.windows).toHaveLength(1)
    expect(afterClosePlan.windows[0]?.windowId).toBe('win-2')
    expect(afterClosePlan.state?.tabs[0]?.markdown).toBe('# Window 2 draft')
  })

  it('degrades gracefully when a single draft file is corrupted without blocking other tabs', async() => {
    const dir = await createTempDir()
    const manifestStore = new SessionManifestStore(dir)
    const draftStore = new DraftStore(dir)

    await manifestStore.commit('win-1', {
      activeId: 'doc-good',
      tabs: [
        { id: 'doc-good', pathname: '/docs/good.md' },
        { id: 'doc-corrupt', pathname: '/docs/corrupt.md' }
      ],
      retainedDraftIds: [],
      project: null,
      layout: null
    })
    await draftStore.save('win-1', {
      documentId: 'doc-good',
      generation: 1,
      revision: 1,
      pathname: '/docs/good.md',
      markdown: '# Healthy draft'
    })
    const corruptPath = draftStore.getDraftPath('win-1', 'doc-corrupt')
    fs.mkdirSync(path.dirname(corruptPath), { recursive: true })
    await writeFile(corruptPath, '{corrupted json', 'utf8')

    const plan = await buildV2RestorePlan({ manifestStore, draftStore })
    expect(plan.kind).toBe('restore')
    expect(plan.state?.tabs.find((t) => t.id === 'doc-good')?.markdown).toBe('# Healthy draft')
    expect(plan.state?.tabs.find((t) => t.id === 'doc-corrupt')).toBeDefined()
    expect(plan.state?.restoreWarnings).toEqual(
      expect.arrayContaining([expect.objectContaining({ tabId: 'doc-corrupt' })])
    )
  })
})

describe('RecoveryCenterSession V2 per-document operations and V2 read-only legacy adapter', () => {
  it('discards a single document draft and updates only its V2 manifest without writing legacy V1 snapshot', async() => {
    const dir = await createTempDir()
    const manifestStore = new SessionManifestStore(dir)
    const draftStore = new DraftStore(dir)
    const noteA = path.join(dir, 'a.md')
    const noteB = path.join(dir, 'b.md')
    await writeFile(noteA, '# Disk A', 'utf8')
    await writeFile(noteB, '# Disk B', 'utf8')

    await manifestStore.commit('win-1', {
      activeId: 'doc-a',
      tabs: [
        { id: 'doc-a', pathname: noteA },
        { id: 'doc-b', pathname: noteB }
      ],
      retainedDraftIds: [],
      project: null,
      layout: null
    })
    await draftStore.save('win-1', {
      documentId: 'doc-a',
      generation: 1,
      revision: 1,
      pathname: noteA,
      markdown: '# Draft A'
    })
    await draftStore.save('win-1', {
      documentId: 'doc-b',
      generation: 1,
      revision: 1,
      pathname: noteB,
      markdown: '# Draft B'
    })

    const writeLegacy = vi.fn(async() => undefined)
    const plan = await buildV2RestorePlan({ manifestStore, draftStore })
    const session = new RecoveryCenterSession()
    session.setRestorePlan(plan, {
      safeMode: false,
      bufferStore: { writeBufferStoreFile: writeLegacy } as never,
      userDataPath: dir,
      manifestStore,
      draftStore
    })

    await expect(session.discard('doc-b')).resolves.toBe(true)
    expect(writeLegacy).not.toHaveBeenCalled()
    expect(await draftStore.read('win-1', 'doc-b')).toBeNull()
    expect((await draftStore.read('win-1', 'doc-a'))?.markdown).toBe('# Draft A')
    const updatedManifest = await manifestStore.read('win-1')
    expect(updatedManifest?.tabs.map((t) => t.id)).toEqual(['doc-a'])

    // Discard last item -> manifest removed, no V1 write
    await expect(session.discard('doc-a')).resolves.toBe(true)
    expect(writeLegacy).not.toHaveBeenCalled()
    expect(await manifestStore.read('win-1')).toBeNull()
  })

  it('retries a damaged V2 source without resurrecting orphaned drafts and blocks encrypted replace', async() => {
    const dir = await createTempDir()
    const manifestStore = new SessionManifestStore(dir)
    const draftStore = new DraftStore(dir)
    const plainPath = path.join(dir, 'plain.md')
    const encPath = path.join(dir, 'secret.md')
    const { envelope } = await encryptDocumentEnvelope('# Secret', 'pw-v2')
    await writeFile(plainPath, '# Disk plain', 'utf8')
    await writeFile(encPath, envelope, 'utf8')

    // Encrypted document drafts must be blocked from entering recovery storage in plaintext.
    const encSave = await draftStore.save('win-2', {
      documentId: 'doc-enc',
      generation: 1,
      revision: 1,
      pathname: encPath,
      markdown: '# Plaintext draft'
    })
    expect(encSave.status).toBe('skipped-encrypted')
    expect(await draftStore.read('win-2', 'doc-enc')).toBeNull()

    // Prepare damaged V2 manifest and then repair it before retry
    const manifestPath = manifestStore.getManifestPath('win-2')
    fs.mkdirSync(path.dirname(manifestPath), { recursive: true })
    await writeFile(manifestPath, '{broken', 'utf8')
    await draftStore.save('win-2', {
      documentId: 'doc-valid',
      generation: 1,
      revision: 1,
      pathname: plainPath,
      markdown: '# Recovered draft'
    })
    await draftStore.save('win-2', {
      documentId: 'orphan',
      generation: 1,
      revision: 1,
      pathname: path.join(dir, 'orphan.md'),
      markdown: '# Orphan must not appear'
    })

    const initialPlan = await buildV2RestorePlan({ manifestStore, draftStore })
    expect(initialPlan.skippedSources).toEqual([
      expect.objectContaining({ id: 'win-2' })
    ])

    const writeLegacy = vi.fn(async() => undefined)
    const session = new RecoveryCenterSession()
    session.setRestorePlan(initialPlan, {
      safeMode: true,
      bufferStore: { writeBufferStoreFile: writeLegacy } as never,
      userDataPath: dir,
      manifestStore,
      draftStore
    })

    // Repair manifest referencing only doc-valid (not orphan)
    await manifestStore.commit('win-2', {
      activeId: 'doc-valid',
      tabs: [{ id: 'doc-valid', pathname: plainPath }],
      retainedDraftIds: [],
      project: null,
      layout: null
    })

    const retried = await session.retryDamagedSource('source:win-2')
    expect(writeLegacy).not.toHaveBeenCalled()
    expect(retried.items.map((item) => item.id)).toEqual(['doc-valid'])

    // If the target file becomes encrypted on disk before replacement, replaceFile must refuse.
    await writeFile(plainPath, envelope, 'utf8')
    const validItem = retried.items[0]
    expect(validItem).toBeDefined()
    const replaceRes = await session.replaceFile(validItem.id, validItem.diskRevision)
    expect(replaceRes).toMatchObject({ ok: false, reason: 'unavailable' })
    await expect(readFile(plainPath, 'utf8')).resolves.toBe(envelope)
  })

  it('keeps legacy EditorBufferStore strictly read-only when V2 mode is enabled', async() => {
    const dir = await createTempDir()
    const legacyFile = path.join(dir, 'legacy-win_editor_buffer_store.json')
    const originalContent = JSON.stringify({
      version: 1,
      tabs: [{ id: 't1', pathname: '/docs/a.md', markdown: '# Old', isSaved: true }],
      currentFileId: 't1'
    })
    await writeFile(legacyFile, originalContent, 'utf8')

    const store = Object.create(EditorBufferStore.prototype) as EditorBufferStore
    store.editorBufferStorePath = dir
    store.bufferStores = null
    store.setV2ReadOnlyMode(true)

    store.clearBufferStoresWithAllSaved()
    store.handleClose('legacy-win', [{ id: 1, win: {} as never }])
    await store.consolidateBufferStoreFiles(legacyFile, [legacyFile, path.join(dir, 'other.json')], {
      version: 1,
      tabs: []
    })

    const res = await store.updateBufferState(
      { sender: {} } as never,
      { version: 1, tabs: [{ id: 't2', markdown: 'should not write' }] }
    )
    expect(res).toBe(false)
    await expect(readFile(legacyFile, 'utf8')).resolves.toBe(originalContent)
  })
})

describe('V2 IPC channel contract and sender-bound windowId isolation', () => {
  it('registers all V2 channels and enforces sender-bound windowId', async() => {
    const dir = await createTempDir()
    const manifestStore = new SessionManifestStore(dir)
    const draftStore = new DraftStore(dir)
    const handlers = new Map<string, (...args: unknown[]) => unknown>()
    const fakeIpcMain: IpcMainHandleLike = {
      handle: (channel, handler) => {
        handlers.set(channel, handler as (...args: unknown[]) => unknown)
      }
    }

    const senderWindowMap = new WeakMap<object, string>()
    registerSessionV2IpcHandlers(fakeIpcMain, {
      manifestStore,
      draftStore,
      resolveWindowId: (event) => senderWindowMap.get(event.sender) ?? null
    })

    for (const channel of Object.values(SESSION_V2_CHANNELS)) {
      expect(handlers.has(channel)).toBe(true)
    }

    const getHandler = (channel: string) => {
      const fn = handlers.get(channel)
      if (!fn) throw new Error(`Missing handler for ${channel}`)
      return fn
    }

    const unboundEvent = { sender: {} }
    expect(
      await getHandler(SESSION_V2_CHANNELS.commitManifest)(unboundEvent, {
        activeId: null,
        tabs: [],
        retainedDraftIds: [],
        project: null,
        layout: null
      })
    ).toBeNull()

    const senderA = {}
    senderWindowMap.set(senderA, 'win-ipc-a')
    const committed = await getHandler(SESSION_V2_CHANNELS.commitManifest)({ sender: senderA }, {
      activeId: 'doc-1',
      tabs: [{ id: 'doc-1', pathname: '/docs/a.md', markdown: 'MUST BE STRIPPED' }],
      retainedDraftIds: [],
      project: { rootDirectory: '/docs', markdown: 'STRIP' },
      layout: { showSideBar: true, blocks: ['STRIP'] }
    })
    expect(committed).toMatchObject({
      version: 2,
      windowId: 'win-ipc-a',
      activeId: 'doc-1'
    })
    const diskManifest = JSON.parse(
      await readFile(manifestStore.getManifestPath('win-ipc-a'), 'utf8')
    )
    expect(JSON.stringify(diskManifest)).not.toContain('MUST BE STRIPPED')
    expect(JSON.stringify(diskManifest)).not.toContain('STRIP')

    const saved = await getHandler(SESSION_V2_CHANNELS.saveDraft)({ sender: senderA }, {
      documentId: 'doc-1',
      generation: 1,
      revision: 1,
      pathname: '/docs/a.md',
      markdown: '# Hello V2 IPC'
    })
    expect(saved).toMatchObject({ status: 'committed', generation: 1, revision: 1 })
    expect((await getHandler(SESSION_V2_CHANNELS.readDraft)({ sender: senderA }, 'doc-1'))).toMatchObject({
      markdown: '# Hello V2 IPC'
    })

    expect(await getHandler(SESSION_V2_CHANNELS.discardDraft)({ sender: senderA }, 'doc-1')).toBe(2)
    expect(await getHandler(SESSION_V2_CHANNELS.readDraft)({ sender: senderA }, 'doc-1')).toBeNull()
    expect(await getHandler(SESSION_V2_CHANNELS.reopenDraft)({ sender: senderA }, 'doc-1')).toBe(3)
  })
})
