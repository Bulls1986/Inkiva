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
    // C6: No new English user-facing warning strings in restoreWarnings
    expect(plan.state?.restoreWarnings ?? []).toEqual([])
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

    const initialState = await session.getState()
    const itemA = initialState.items.find((i) => i.recoveryMarkdown === '# Draft A')!
    const itemB = initialState.items.find((i) => i.recoveryMarkdown === '# Draft B')!
    expect(itemA.id).not.toBe(itemB.id)

    await expect(session.discard(itemB.id)).resolves.toBe(true)
    expect(writeLegacy).not.toHaveBeenCalled()
    expect(await draftStore.read('win-1', 'doc-b')).toBeNull()
    expect((await draftStore.read('win-1', 'doc-a'))?.markdown).toBe('# Draft A')
    const updatedManifest = await manifestStore.read('win-1')
    expect(updatedManifest?.tabs.map((t) => t.id)).toEqual(['doc-a'])

    // Discard last item -> manifest removed, no V1 write
    await expect(session.discard(itemA.id)).resolves.toBe(true)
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
    expect(retried.items).toHaveLength(1)
    expect(path.basename(retried.items[0]?.pathname ?? '')).toBe('plain.md')
    expect(retried.items[0]?.recoveryMarkdown).toBe('# Recovered draft')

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

  it('B1: forwards expectedGeneration on cancel/invalidate/clearEncryptedDraft and full DraftDrainResult', async() => {
    const dir = await createTempDir()
    const manifestStore = new SessionManifestStore(dir)
    const draftStore = new DraftStore(dir)
    const handlers = new Map<string, (...args: unknown[]) => unknown>()
    const fakeIpcMain: IpcMainHandleLike = {
      handle: (channel, handler) => {
        handlers.set(channel, handler as (...args: unknown[]) => unknown)
      }
    }
    const sender = {}
    const senderWindowMap = new WeakMap<object, string>([[sender, 'win-b1']])
    registerSessionV2IpcHandlers(fakeIpcMain, {
      manifestStore,
      draftStore,
      resolveWindowId: (event) => senderWindowMap.get(event.sender) ?? null
    })

    const getHandler = (channel: string) => {
      const fn = handlers.get(channel)
      if (!fn) throw new Error(`Missing handler for ${channel}`)
      return fn
    }

    // Write generation 1 plaintext draft, then reopen to generation 2 with new draft
    await getHandler(SESSION_V2_CHANNELS.saveDraft)({ sender }, {
      documentId: 'doc-enc',
      generation: 1,
      revision: 1,
      pathname: '/docs/secret.md',
      markdown: '# Gen 1 plaintext'
    })
    await getHandler(SESSION_V2_CHANNELS.reopenDraft)({ sender }, 'doc-enc')
    await getHandler(SESSION_V2_CHANNELS.saveDraft)({ sender }, {
      documentId: 'doc-enc',
      generation: 1,
      revision: 1,
      pathname: '/docs/secret.md',
      markdown: '# Gen 1 plaintext'
    })
    await getHandler(SESSION_V2_CHANNELS.saveDraft)({ sender }, {
      documentId: 'doc-enc',
      generation: 2,
      revision: 2,
      pathname: '/docs/secret.md',
      markdown: '# Gen 2 plaintext'
    })

    // Stale expectedGeneration=1 must NOT delete gen 2 draft
    expect(
      await getHandler(SESSION_V2_CHANNELS.clearEncryptedDraft)({ sender }, 'doc-enc', 1)
    ).toBe(false)
    expect((await draftStore.read('win-b1', 'doc-enc'))?.markdown).toBe('# Gen 2 plaintext')

    // Stale invalidateSavedDraft with expectedGeneration=1 must NOT delete gen 2 draft
    await getHandler(SESSION_V2_CHANNELS.invalidateSavedDraft)({ sender }, 'doc-enc', 99, 1)
    expect((await draftStore.read('win-b1', 'doc-enc'))?.markdown).toBe('# Gen 2 plaintext')

    // Current expectedGeneration=2 clears plaintext draft
    expect(
      await getHandler(SESSION_V2_CHANNELS.clearEncryptedDraft)({ sender }, 'doc-enc', 2)
    ).toBe(true)
    expect(await draftStore.read('win-b1', 'doc-enc')).toBeNull()

    // mustPersist encrypted save marks skippedEncryptedIds & drain reports completed=false
    const encRes = await getHandler(SESSION_V2_CHANNELS.saveDraft)(
      { sender },
      {
        documentId: 'doc-enc-2',
        generation: 1,
        revision: 1,
        pathname: '/docs/secret2.md',
        markdown: '# Secret',
        isEncrypted: true
      },
      { mustPersist: true }
    )
    expect(encRes).toMatchObject({ status: 'skipped-encrypted' })

    const drainRes = (await getHandler(SESSION_V2_CHANNELS.drain)({ sender }, { budgetMs: 500 })) as {
      manifestCommitted: boolean
      completed?: boolean
      skippedEncryptedIds?: string[]
      pendingIds?: string[]
    }
    expect(drainRes.manifestCommitted).toBe(true)
    expect(drainRes.completed).toBe(false)
    expect(drainRes.skippedEncryptedIds).toContain('doc-enc-2')
    expect(Array.isArray(drainRes.pendingIds)).toBe(true)
  })

  it('R2-2: releases window drain lock after SESSION_V2_CHANNELS.drain (success and failure) without breaking window isolation', async() => {
    const dir = await createTempDir()
    const manifestStore = new SessionManifestStore(dir)
    const draftStore = new DraftStore(dir)
    const handlers = new Map<string, (...args: unknown[]) => unknown>()
    const fakeIpcMain: IpcMainHandleLike = {
      handle: (channel, handler) => {
        handlers.set(channel, handler as (...args: unknown[]) => unknown)
      }
    }
    const senderW1 = {}
    const senderW2 = {}
    const senderWindowMap = new WeakMap<object, string>([
      [senderW1, 'win-r2-1'],
      [senderW2, 'win-r2-2']
    ])
    registerSessionV2IpcHandlers(fakeIpcMain, {
      manifestStore,
      draftStore,
      resolveWindowId: (event) => senderWindowMap.get(event.sender) ?? null
    })

    const getHandler = (channel: string) => {
      const fn = handlers.get(channel)
      if (!fn) throw new Error(`Missing handler for ${channel}`)
      return fn
    }

    // 1. Drain win-r2-1 when manifest drain succeeds; win-r2-1 must remain writable afterwards
    const okDrain = (await getHandler(SESSION_V2_CHANNELS.drain)(
      { sender: senderW1 },
      { budgetMs: 500, requiredDocumentIds: [] }
    )) as { manifestCommitted: boolean; completed?: boolean }
    expect(okDrain.manifestCommitted).toBe(true)
    expect(okDrain.completed).toBe(true)

    const saveAfterOk = await getHandler(SESSION_V2_CHANNELS.saveDraft)(
      { sender: senderW1 },
      {
        documentId: 'doc-after-ok',
        generation: 1,
        revision: 1,
        pathname: '/docs/a.md',
        markdown: '# Still writable after drain'
      }
    )
    expect(saveAfterOk).toMatchObject({ status: 'committed', generation: 1, revision: 1 })

    // 2. Drain win-r2-1 when manifest drain fails (e.g. ENOSPC); win-r2-1 must still remain writable
    const drainSpy = vi
      .spyOn(manifestStore, 'drain')
      .mockResolvedValueOnce({ committed: false, timedOut: false, error: 'ENOSPC' })
    const failedDrain = (await getHandler(SESSION_V2_CHANNELS.drain)(
      { sender: senderW1 },
      { budgetMs: 500, requiredDocumentIds: [] }
    )) as { manifestCommitted: boolean; completed?: boolean }
    drainSpy.mockRestore()
    expect(failedDrain.manifestCommitted).toBe(false)
    expect(failedDrain.completed).toBe(false)

    const saveAfterFail = await getHandler(SESSION_V2_CHANNELS.saveDraft)(
      { sender: senderW1 },
      {
        documentId: 'doc-after-fail',
        generation: 1,
        revision: 1,
        pathname: '/docs/b.md',
        markdown: '# Writable after failed drain'
      }
    )
    expect(saveAfterFail).toMatchObject({ status: 'committed', generation: 1, revision: 1 })

    // 3. Cross-window isolation: win-r2-2 can still save even if win-r2-1's drain threw unexpectedly
    const resetSpy = vi.spyOn(draftStore, 'resetDrain')
    const throwSpy = vi.spyOn(draftStore, 'drain').mockRejectedValueOnce(new Error('boom'))
    await expect(
      getHandler(SESSION_V2_CHANNELS.drain)(
        { sender: senderW1 },
        { budgetMs: 500, requiredDocumentIds: [] }
      )
    ).rejects.toThrow('boom')
    throwSpy.mockRestore()
    expect(resetSpy).toHaveBeenCalledWith('win-r2-1')
    resetSpy.mockRestore()

    const w2Save = await getHandler(SESSION_V2_CHANNELS.saveDraft)(
      { sender: senderW2 },
      {
        documentId: 'doc-w2',
        generation: 1,
        revision: 1,
        pathname: '/docs/w2.md',
        markdown: '# Window 2 untouched'
      }
    )
    expect(w2Save).toMatchObject({ status: 'committed', generation: 1, revision: 1 })
  })
})

describe('Stage 2 round-1 review regressions (C1-C6)', () => {
  it('C1: isolates two windows with same path AND same documentId in RecoveryCenterSession', async() => {
    const dir = await createTempDir()
    const manifestStore = new SessionManifestStore(dir)
    const draftStore = new DraftStore(dir)
    const sharedPath = path.join(dir, 'same.md')
    await writeFile(sharedPath, '# Disk', 'utf8')

    await manifestStore.commit('win-1', {
      activeId: 'doc-1',
      tabs: [{ id: 'doc-1', pathname: sharedPath }],
      retainedDraftIds: [],
      project: null,
      layout: null
    })
    await draftStore.save('win-1', {
      documentId: 'doc-1',
      generation: 1,
      revision: 1,
      pathname: sharedPath,
      markdown: '# Window 1 body'
    })

    await manifestStore.commit('win-2', {
      activeId: 'doc-1',
      tabs: [{ id: 'doc-1', pathname: sharedPath }],
      retainedDraftIds: [],
      project: null,
      layout: null
    })
    await draftStore.save('win-2', {
      documentId: 'doc-1',
      generation: 1,
      revision: 1,
      pathname: sharedPath,
      markdown: '# Window 2 body'
    })

    const plan = await buildV2RestorePlan({ manifestStore, draftStore })
    const session = new RecoveryCenterSession()
    session.setRestorePlan(plan, {
      safeMode: false,
      bufferStore: { writeBufferStoreFile: vi.fn(async() => undefined) } as never,
      userDataPath: dir,
      manifestStore,
      draftStore
    })

    const state = await session.getState()
    expect(state.items).toHaveLength(2)
    expect(state.items[0]?.id).not.toBe(state.items[1]?.id)
    const win1Item = state.items.find((i) => i.recoveryMarkdown === '# Window 1 body')!
    const win2Item = state.items.find((i) => i.recoveryMarkdown === '# Window 2 body')!
    expect(win1Item).toBeDefined()
    expect(win2Item).toBeDefined()

    // Discard window 1's item -> MUST NOT delete window 2's draft!
    await expect(session.discard(win1Item.id)).resolves.toBe(true)
    expect(await draftStore.read('win-1', 'doc-1')).toBeNull()
    expect((await draftStore.read('win-2', 'doc-1'))?.markdown).toBe('# Window 2 body')
    const afterState = await session.getState()
    expect(afterState.items).toHaveLength(1)
    expect(afterState.items[0]?.id).toBe(win2Item.id)
  })

  it('C2: preserves unrestored secondary window drafts on hotExit ON and hands off saved tabs on hotExit OFF', async() => {
    const { resolveRecoveryCenterRestorePlan } = await import('main_renderer/session/hotExitScratch')
    const dir = await createTempDir()
    const manifestStore = new SessionManifestStore(dir)
    const draftStore = new DraftStore(dir)
    const fileA = path.join(dir, 'a.md')
    const fileB = path.join(dir, 'b.md')
    await writeFile(fileA, '# A', 'utf8')
    await writeFile(fileB, '# B', 'utf8')

    // Case 2a: Hot Exit ON with 2 windows -> if only win-1 is restored, win-2's dirty tab stays in Recovery Center
    await manifestStore.commit('win-1', {
      activeId: 'a',
      tabs: [{ id: 'a', pathname: fileA }],
      retainedDraftIds: [],
      project: null,
      layout: null
    })
    await draftStore.save('win-1', {
      documentId: 'a',
      generation: 1,
      revision: 1,
      pathname: fileA,
      markdown: '# Dirty A in win-1',
      isSaved: false
    })
    await manifestStore.commit('win-2', {
      activeId: 'b',
      tabs: [{ id: 'b', pathname: fileB }],
      retainedDraftIds: [],
      project: null,
      layout: null
    })
    await draftStore.save('win-2', {
      documentId: 'b',
      generation: 1,
      revision: 1,
      pathname: fileB,
      markdown: '# Dirty B in win-2',
      isSaved: false
    })

    const multiPlan = await buildV2RestorePlan({ manifestStore, draftStore })
    const rcHotPlan = resolveRecoveryCenterRestorePlan(multiPlan, {
      hotExitEnabled: true,
      useSafeRestore: false
    })
    expect(rcHotPlan.pendingTabs.map((t) => t.markdown)).toEqual(['# Dirty B in win-2'])

    // Case 2b: Hot Exit OFF handoff -> old source has dirty A + saved B;
    // handing off saved B to win-new removes B from old source while keeping dirty A.
    const handoffDir = await createTempDir()
    const hManifest = new SessionManifestStore(handoffDir)
    const hDraft = new DraftStore(handoffDir)
    await hManifest.commit('win-old', {
      activeId: 'tab-b',
      tabs: [
        { id: 'tab-a', pathname: fileA },
        { id: 'tab-b', pathname: fileB }
      ],
      retainedDraftIds: [],
      project: null,
      layout: null
    })
    await hDraft.save('win-old', {
      documentId: 'tab-a',
      generation: 1,
      revision: 1,
      pathname: fileA,
      markdown: '# Dirty A',
      isSaved: false
    })
    const offPlan = await buildV2RestorePlan({ manifestStore: hManifest, draftStore: hDraft })
    const { handoffV2SavedTabsToWindow } = await import('main_renderer/session/restorePlan')
    await handoffV2SavedTabsToWindow(offPlan, 'win-new', offPlan.automaticState!, hManifest)

    // User closes B in win-new
    await hManifest.commit('win-new', {
      activeId: null,
      tabs: [],
      retainedDraftIds: [],
      project: null,
      layout: null
    })

    // Restart: B must NOT resurrect, dirty A must still be in pendingTabs
    const restartPlan = await buildV2RestorePlan({ manifestStore: hManifest, draftStore: hDraft })
    expect(restartPlan.automaticState?.tabs ?? []).toEqual([])
    expect(restartPlan.pendingTabs.map((t) => t.id)).toEqual(['tab-a'])
  })

  it('C3: isolates Windows per-directory case sensitivity cache by bigint physical directory identity', async() => {
    const origPlatform = Object.getOwnPropertyDescriptor(process, 'platform')
    Object.defineProperty(process, 'platform', { value: 'win32', configurable: true })
    try {
      const {
        isPathCaseInsensitive,
        clearVolumeCaseSensitivityCache
      } = await import('main_renderer/filesystem/pathCaseSensitivity')
      clearVolumeCaseSensitivityCache()

      // Simulate C:\Parent (case-sensitive) containing:
      //   C:\Parent\Docs (ino=100n, case-insensitive) with a.md (ino=101n)
      //   C:\Parent\docs (ino=200n, case-sensitive) with b.md (ino=201n) and B.md (ino=202n)
      const statTable = new Map<string, { dev: bigint; ino: bigint; birthtimeNs: bigint; isDir: boolean }>([
        ['C:\\Parent', { dev: 1n, ino: 10n, birthtimeNs: 100n, isDir: true }],
        ['C:\\Parent\\Docs', { dev: 1n, ino: 100n, birthtimeNs: 1000n, isDir: true }],
        ['C:\\Parent\\Docs\\a.md', { dev: 1n, ino: 101n, birthtimeNs: 1001n, isDir: false }],
        ['C:\\Parent\\Docs\\A.MD', { dev: 1n, ino: 101n, birthtimeNs: 1001n, isDir: false }],
        ['C:\\Parent\\docs', { dev: 1n, ino: 200n, birthtimeNs: 2000n, isDir: true }],
        ['C:\\Parent\\docs\\b.md', { dev: 1n, ino: 201n, birthtimeNs: 2001n, isDir: false }],
        ['C:\\Parent\\docs\\B.md', { dev: 1n, ino: 202n, birthtimeNs: 2002n, isDir: false }]
      ])
      const lookup = (target: unknown) => {
        const key = String(target)
        const entry = statTable.get(key)
        if (!entry) {
          const err = new Error(`ENOENT: ${key}`) as NodeJS.ErrnoException
          err.code = 'ENOENT'
          throw err
        }
        return {
          dev: entry.dev,
          ino: entry.ino,
          birthtimeNs: entry.birthtimeNs,
          isDirectory: () => entry.isDir,
          isFile: () => !entry.isDir
        } as unknown as fs.BigIntStats
      }
      vi.spyOn(fs, 'statSync').mockImplementation((p) => lookup(p) as unknown as fs.Stats)
      vi.spyOn(fs, 'lstatSync').mockImplementation((p) => lookup(p) as unknown as fs.Stats)
      vi.spyOn(fs.realpathSync, 'native').mockImplementation((p) => String(p))

      // Warm cache with case-insensitive Docs\a.md
      expect(isPathCaseInsensitive('C:\\Parent\\Docs\\a.md')).toBe(true)
      // Separate case-sensitive docs\ directory must NOT hit Docs cache
      expect(isPathCaseInsensitive('C:\\Parent\\docs\\b.md')).toBe(false)
      expect(canonicalPathKey('C:\\Parent\\docs\\b.md', 'win32')).not.toBe(
        canonicalPathKey('C:\\Parent\\docs\\B.md', 'win32')
      )
      clearVolumeCaseSensitivityCache()
    } finally {
      if (origPlatform) Object.defineProperty(process, 'platform', origPlatform)
    }
  })

  it('C4: prevents re-entrant before-quit exits and resets drain state on failure for safe retry', async() => {
    const { createQuitBeforeQuitHandler } = await import('main_renderer/session/quitDrainCoordinator')
    let releaseDrain!: () => void
    let drainCall = 0
    const resetDrain = vi.fn()
    const quit = vi.fn()

    const onBeforeQuit = createQuitBeforeQuitHandler({
      budgetMs: 1500,
      hasActiveCriticalTasks: () => false,
      drainCriticalTasks: async() => undefined,
      shouldFlushDimensions: () => false,
      flushDimensions: async() => undefined,
      shouldFlushPerformance: () => false,
      flushPerformance: async() => undefined,
      drainSessionV2: async() => {
        drainCall += 1
        if (drainCall === 1) {
          await new Promise<void>((resolve) => { releaseDrain = resolve })
          return {
            manifestCommitted: false,
            completed: false,
            committedIds: [],
            failedIds: ['doc-a'],
            timedOutIds: [],
            canceledIds: [],
            pendingIds: []
          }
        }
        return {
          manifestCommitted: true,
          completed: true,
          committedIds: ['doc-a'],
          failedIds: [],
          timedOutIds: [],
          canceledIds: [],
          pendingIds: []
        }
      },
      resetSessionV2Drain: resetDrain,
      requestQuit: quit
    })

    const ev1 = { preventDefault: vi.fn() }
    const ev2 = { preventDefault: vi.fn() }
    onBeforeQuit(ev1)
    onBeforeQuit(ev2)

    expect(ev1.preventDefault).toHaveBeenCalledOnce()
    expect(ev2.preventDefault).toHaveBeenCalledOnce()

    // First drain fails -> must reset drain state and NOT auto-call quit()
    releaseDrain()
    await new Promise((resolve) => setTimeout(resolve, 20))
    expect(resetDrain).toHaveBeenCalledOnce()
    expect(quit).not.toHaveBeenCalled()

    // Subsequent quit retries cleanly and proceeds
    const ev3 = { preventDefault: vi.fn() }
    onBeforeQuit(ev3)
    expect(ev3.preventDefault).toHaveBeenCalledOnce()
    await new Promise((resolve) => setTimeout(resolve, 20))
    expect(drainCall).toBe(2)
    expect(quit).toHaveBeenCalledOnce()
  })

  it('C5 & C6: isolates invalid document ID x/y without blanking restore plan and emits zero user-facing draft warnings', async() => {
    const dir = await createTempDir()
    const manifestStore = new SessionManifestStore(dir)
    const draftStore = new DraftStore(dir)

    await manifestStore.commit('win-bad-id', {
      activeId: 'doc-good',
      tabs: [
        { id: 'doc-good', pathname: '/docs/good.md' },
        { id: 'x/y', pathname: '/docs/evil.md' }
      ],
      retainedDraftIds: ['../escape'],
      project: null,
      layout: null
    })
    await draftStore.save('win-bad-id', {
      documentId: 'doc-good',
      generation: 1,
      revision: 1,
      pathname: '/docs/good.md',
      markdown: '# Healthy survivor'
    })

    const plan = await buildV2RestorePlan({ manifestStore, draftStore })
    expect(plan.kind).toBe('restore')
    expect(plan.state?.tabs.find((t) => t.id === 'doc-good')?.markdown).toBe('# Healthy survivor')
    expect(plan.state?.tabs.find((t) => t.id === 'x/y')).toBeUndefined()
    expect(plan.state?.restoreWarnings ?? []).toEqual([])
  })

  it('QA-B3: quit coordinator exposes isQuitting/cancelQuit, clears drainingAll on cancel, and prevents stale requestQuit mid-drain', async() => {
    const { createQuitBeforeQuitHandler } = await import('main_renderer/session/quitDrainCoordinator')
    let releaseDrain!: () => void
    let drainCalls = 0
    const resetDrain = vi.fn()
    const requestQuit = vi.fn()

    const onBeforeQuit = createQuitBeforeQuitHandler({
      budgetMs: 1500,
      hasActiveCriticalTasks: () => false,
      drainCriticalTasks: async() => undefined,
      shouldFlushDimensions: () => false,
      flushDimensions: async() => undefined,
      shouldFlushPerformance: () => false,
      flushPerformance: async() => undefined,
      drainSessionV2: async() => {
        drainCalls += 1
        if (drainCalls === 1) {
          await new Promise<void>((resolve) => { releaseDrain = resolve })
        }
        return {
          manifestCommitted: true,
          completed: true,
          committedIds: [],
          failedIds: [],
          timedOutIds: [],
          canceledIds: [],
          pendingIds: []
        }
      },
      resetSessionV2Drain: resetDrain,
      requestQuit
    })

    expect(onBeforeQuit.isQuitting()).toBe(false)

    // First quit enters drain -> quitting=true; cancel mid-drain prevents auto requestQuit
    onBeforeQuit({ preventDefault: vi.fn() })
    expect(onBeforeQuit.isQuitting()).toBe(true)

    onBeforeQuit.cancelQuit()
    expect(onBeforeQuit.isQuitting()).toBe(false)
    expect(resetDrain).toHaveBeenCalledTimes(1)

    releaseDrain()
    await new Promise((resolve) => setTimeout(resolve, 20))
    expect(requestQuit).not.toHaveBeenCalled()

    // Second quit re-drains cleanly and stays quitting=true after passing through the 2nd before-quit
    onBeforeQuit({ preventDefault: vi.fn() })
    expect(onBeforeQuit.isQuitting()).toBe(true)
    await new Promise((resolve) => setTimeout(resolve, 20))
    expect(drainCalls).toBe(2)
    expect(requestQuit).toHaveBeenCalledTimes(1)

    const passThroughEv = { preventDefault: vi.fn() }
    onBeforeQuit(passThroughEv)
    expect(passThroughEv.preventDefault).not.toHaveBeenCalled()
    expect(onBeforeQuit.isQuitting()).toBe(true)

    // User cancels after drain (e.g. Cancel button in close dialog) -> unlocks drainingAll and clears quitting
    onBeforeQuit.cancelQuit()
    expect(onBeforeQuit.isQuitting()).toBe(false)
    expect(resetDrain).toHaveBeenCalledTimes(2)
  })

  it('ignores schema-valid empty V2 manifests without reporting them as damaged recovery sources', async() => {
    const dir = await createTempDir()
    const manifestStore = new SessionManifestStore(dir)
    const draftStore = new DraftStore(dir)
    const savedPath = path.join(dir, 'saved.md')
    await writeFile(savedPath, '# Saved', 'utf8')

    // Valid empty manifest (e.g. Welcome window with an open folder, or closed all tabs)
    await manifestStore.commit('win-empty', {
      activeId: null,
      tabs: [],
      retainedDraftIds: [],
      project: { rootDirectory: dir },
      layout: null
    })

    // Only empty manifests -> blank plan with zero skipped/damaged sources
    const emptyOnlyPlan = await buildV2RestorePlan({ manifestStore, draftStore })
    expect(emptyOnlyPlan.kind).toBe('blank')
    expect(emptyOnlyPlan.skippedSources).toEqual([])

    // Empty manifest alongside a valid session with tabs -> valid session restored, no false damaged source
    await manifestStore.commit('win-active', {
      activeId: 'tab-1',
      tabs: [{ id: 'tab-1', pathname: savedPath }],
      retainedDraftIds: [],
      project: null,
      layout: null
    })
    const mixedPlan = await buildV2RestorePlan({ manifestStore, draftStore })
    expect(mixedPlan.kind).toBe('restore')
    expect(mixedPlan.skippedSources).toEqual([])
    expect(mixedPlan.sources.map((s) => s.id)).toEqual(['win-active'])
  })

  it('consolidates saved multi-window V2 manifests into primary source and preserves retained drafts', async() => {
    const dir = await createTempDir()
    const manifestStore = new SessionManifestStore(dir)
    const draftStore = new DraftStore(dir)
    const fileA = path.join(dir, 'a.md')
    const fileB = path.join(dir, 'b.md')
    const fileC = path.join(dir, 'c.md')
    await writeFile(fileA, '# A', 'utf8')
    await writeFile(fileB, '# B', 'utf8')
    await writeFile(fileC, '# C', 'utf8')

    await manifestStore.commit('win-1', {
      activeId: 'tab-a',
      tabs: [{ id: 'tab-a', pathname: fileA }],
      retainedDraftIds: [],
      project: null,
      layout: null
    })
    await manifestStore.commit('win-2', {
      activeId: 'tab-b',
      tabs: [{ id: 'tab-b', pathname: fileB }],
      retainedDraftIds: [],
      project: null,
      layout: null
    })
    await manifestStore.commit('win-3', {
      activeId: 'tab-c',
      tabs: [{ id: 'tab-c', pathname: fileC }],
      retainedDraftIds: ['retained-1'],
      project: null,
      layout: null
    })
    await draftStore.save('win-3', {
      documentId: 'retained-1',
      generation: 1,
      revision: 1,
      pathname: '',
      markdown: '# Retained',
      isSaved: false
    })

    const plan = await buildV2RestorePlan({ manifestStore, draftStore })
    const { consolidateV2Manifests } = await import('main_renderer/session/restorePlan')
    await consolidateV2Manifests(plan, plan.state!, manifestStore)

    const primary = await manifestStore.read('win-1')
    expect(primary?.tabs.map((t) => t.id)).toEqual(['tab-a', 'tab-b', 'tab-c'])
    expect(primary?.retainedDraftIds).not.toContain('retained-1')
    expect(primary?.retainedDraftIds).toEqual([])
    expect(await manifestStore.read('win-2')).toBeNull()
    // win-3 still owns retained-1 draft, so its manifest stays while merged tab-c is stripped.
    const secondary3 = await manifestStore.read('win-3')
    expect(secondary3).not.toBeNull()
    expect(secondary3?.tabs).toEqual([])
    expect(secondary3?.retainedDraftIds).toEqual(['retained-1'])
  })

  it('P2-1/P4-1: strips deduplicated secondary tab IDs and does not delete unreadable secondary manifests', async() => {
    const dir = await createTempDir()
    const manifestStore = new SessionManifestStore(dir)
    const draftStore = new DraftStore(dir)
    const sharedFile = path.join(dir, 'shared.md')
    await writeFile(sharedFile, '# Shared', 'utf8')

    await manifestStore.commit('win-1', {
      activeId: 's1',
      tabs: [{ id: 's1', pathname: sharedFile }],
      retainedDraftIds: [],
      project: null,
      layout: null
    })
    await manifestStore.commit('win-2', {
      activeId: 's2',
      tabs: [{ id: 's2', pathname: sharedFile }],
      retainedDraftIds: ['keep-me'],
      project: null,
      layout: null
    })
    await draftStore.save('win-2', {
      documentId: 'keep-me',
      generation: 1,
      revision: 1,
      pathname: '',
      markdown: '# Keep',
      isSaved: false
    })

    const plan = await buildV2RestorePlan({ manifestStore, draftStore })
    const { consolidateV2Manifests } = await import('main_renderer/session/restorePlan')
    // Inject an unreadable/missing secondary source id (simulates corrupt manifest read returning null)
    const planWithMissingSecondary = {
      ...plan,
      sources: [
        ...plan.sources,
        { id: 'win-missing', filePath: manifestStore.getManifestPath('win-missing') }
      ]
    }
    const removeSpy = vi.spyOn(manifestStore, 'remove')
    await consolidateV2Manifests(planWithMissingSecondary, plan.state!, manifestStore)

    const primary = await manifestStore.read('win-1')
    expect(primary?.retainedDraftIds).toEqual([])
    const secondary2 = await manifestStore.read('win-2')
    expect(secondary2?.tabs).toEqual([])
    expect(secondary2?.retainedDraftIds).toEqual(['keep-me'])
    expect(removeSpy).not.toHaveBeenCalledWith('win-missing')
  })

  it('does not treat a clean blank untitled tab without a draft file as pending recovery, but flags a corrupt untitled draft file', async() => {
    const dir = await createTempDir()
    const manifestStore = new SessionManifestStore(dir)
    const draftStore = new DraftStore(dir)

    // Clean blank untitled tab created by mt::new-untitled-tab (manifest entry only, no draft file)
    await manifestStore.commit('win-blank', {
      activeId: 'untitled-clean',
      tabs: [{ id: 'untitled-clean', pathname: '' }],
      retainedDraftIds: [],
      project: null,
      layout: null
    })

    const cleanPlan = await buildV2RestorePlan({ manifestStore, draftStore })
    expect(cleanPlan.kind).toBe('restore')
    expect(cleanPlan.pendingTabs).toEqual([])
    expect(cleanPlan.pendingEntries).toEqual([])
    expect(cleanPlan.skippedSources).toEqual([])
    expect(cleanPlan.state?.tabs[0]?.isSaved).toBe(true)

    // Corrupt draft file on disk for an untitled tab MUST remain flagged for recovery
    const corruptDraftPath = draftStore.getDraftPath('win-corrupt', 'untitled-corrupt')
    fs.mkdirSync(path.dirname(corruptDraftPath), { recursive: true })
    await writeFile(corruptDraftPath, '{broken', 'utf8')
    await manifestStore.commit('win-corrupt', {
      activeId: 'untitled-corrupt',
      tabs: [{ id: 'untitled-corrupt', pathname: '' }],
      retainedDraftIds: [],
      project: null,
      layout: null
    })

    const corruptPlan = await buildV2RestorePlan({ manifestStore, draftStore })
    expect(corruptPlan.pendingEntries?.map((e) => e.tab.id)).toEqual(['untitled-corrupt'])

    // P3-1: mismatched draft.documentId on an untitled tab must also be flagged as pending recovery
    const mismatchDraftPath = draftStore.getDraftPath('win-mismatch', 'untitled-expected')
    fs.mkdirSync(path.dirname(mismatchDraftPath), { recursive: true })
    await writeFile(
      mismatchDraftPath,
      JSON.stringify({
        version: 2,
        windowId: 'win-mismatch',
        documentId: 'other-doc-id',
        generation: 1,
        revision: 1,
        pathname: '',
        markdown: '# Mismatched',
        encoding: 'utf8',
        lineEnding: 'lf',
        isSaved: false,
        updatedAt: Date.now()
      }),
      'utf8'
    )
    await manifestStore.commit('win-mismatch', {
      activeId: 'untitled-expected',
      tabs: [{ id: 'untitled-expected', pathname: '' }],
      retainedDraftIds: [],
      project: null,
      layout: null
    })

    const mismatchPlan = await buildV2RestorePlan({ manifestStore, draftStore })
    expect(mismatchPlan.pendingEntries?.map((e) => e.tab.id)).toContain('untitled-expected')
  })

  it('P3-2: reports skippedSources when a non-empty V2 manifest hydrates to zero tabs', async() => {
    const dir = await createTempDir()
    const manifestStore = new SessionManifestStore(dir)
    const draftStore = new DraftStore(dir)

    await manifestStore.commit('win-all-invalid', {
      activeId: 'bad/id',
      tabs: [{ id: 'bad/id', pathname: '' }],
      retainedDraftIds: [],
      project: null,
      layout: null
    })

    const plan = await buildV2RestorePlan({ manifestStore, draftStore })
    expect(plan.kind).toBe('blank')
    expect(plan.skippedSources).toEqual([
      expect.objectContaining({ id: 'win-all-invalid', reason: 'invalid-state' })
    ])
  })
})
