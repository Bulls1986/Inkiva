import fsPromises from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'
import { afterEach, describe, expect, it } from 'vitest'
import { SessionManifestStore } from '../../../src/main/session/sessionManifestStore'
import { DraftStore } from '../../../src/main/session/draftStore'
import { buildV2RestorePlan } from '../../../src/main/session/restorePlan'
import { migrateLegacyRecoveryStores } from '../../../src/main/session/recoveryMigration'
import { RecoveryCenterSession } from '../../../src/main/session/recoveryCenter'
import { mergeBufferStoreContents } from '../../../src/main/editorBufferStore/restore'
import { SESSION_MANIFEST_VERSION } from '../../../src/shared/types/ipc'

const tempDirs: string[] = []

const makeTempDir = async(): Promise<string> => {
  const dir = await fsPromises.mkdtemp(path.join(os.tmpdir(), 'inkiva-a402-v2-'))
  tempDirs.push(dir)
  return dir
}

afterEach(async() => {
  while (tempDirs.length > 0) {
    const dir = tempDirs.pop()!
    await fsPromises.rm(dir, { recursive: true, force: true })
  }
})

describe('A4-02 recovered copy on Session V2', () => {
  it('keeps Hot Exit windowStates isolated while annotating cross-window pendingEntries with recoveredCopy ordinals', async() => {
    const dir = await makeTempDir()
    const manifestStore = new SessionManifestStore(dir)
    const draftStore = new DraftStore(dir, { isEncryptedPathOnDisk: async() => false })
    const docPath = path.join(dir, 'architecture.md')

    await draftStore.save('win-1', {
      documentId: 'tab-1',
      generation: 1,
      revision: 1,
      pathname: docPath,
      markdown: '# Window 1 edit',
      isSaved: false,
      updatedAt: 1_700_000_001_000
    })
    await draftStore.save('win-2', {
      documentId: 'tab-2',
      generation: 1,
      revision: 1,
      pathname: docPath,
      markdown: '# Window 2 edit',
      isSaved: false,
      updatedAt: 1_700_000_002_000
    })
    await manifestStore.commit('win-1', {
      activeId: 'tab-1',
      tabs: [{ id: 'tab-1', pathname: docPath, filename: 'architecture.md' }],
      retainedDraftIds: [],
      project: null,
      layout: null
    })
    await manifestStore.commit('win-2', {
      activeId: 'tab-2',
      tabs: [{ id: 'tab-2', pathname: docPath, filename: 'architecture.md' }],
      retainedDraftIds: [],
      project: null,
      layout: null
    })

    const plan = await buildV2RestorePlan({ manifestStore, draftStore })
    expect(plan.isV2).toBe(true)

    // Hot Exit ON per-window isolation stays untouched.
    expect(plan.windowStates?.['win-1']?.tabs[0]).toMatchObject({
      pathname: docPath,
      markdown: '# Window 1 edit',
      isSaved: false
    })
    expect(plan.windowStates?.['win-2']?.tabs[0]).toMatchObject({
      pathname: docPath,
      markdown: '# Window 2 edit',
      isSaved: false
    })

    // Cross-window pendingEntries preserve both drafts with the second detached.
    expect(plan.pendingEntries).toHaveLength(2)
    expect(plan.pendingEntries?.[0]?.tab).toMatchObject({
      pathname: docPath,
      markdown: '# Window 1 edit'
    })
    expect(plan.pendingEntries?.[0]?.tab.recoveredCopy).toBeUndefined()
    expect(plan.pendingEntries?.[1]?.tab).toMatchObject({
      pathname: '',
      markdown: '# Window 2 edit',
      recoveredCopy: {
        pathname: docPath,
        ordinal: 1,
        protectedAt: 1_700_000_002_000
      }
    })

    // Recovery Center refuses direct replaceFile on a detached recovered copy.
    const rc = new RecoveryCenterSession()
    rc.setRestorePlan(plan, {
      safeMode: false,
      bufferStore: {} as never,
      userDataPath: dir,
      manifestStore,
      draftStore
    })
    const state = await rc.getState()
    const copyItem = state.items.find((item) => Boolean(item.recoveredCopy))
    expect(copyItem).toBeDefined()
    const replaceRes = await rc.replaceFile(copyItem!.id, null)
    expect(replaceRes).toMatchObject({ ok: false, reason: 'unavailable' })
  })

  it('persists recoveredCopy in V2 manifest/draft only when unlinked and never leaks markdown into manifest', async() => {
    const dir = await makeTempDir()
    const manifestStore = new SessionManifestStore(dir)
    const draftStore = new DraftStore(dir, { isEncryptedPathOnDisk: async() => false })
    const copy = { pathname: path.join(dir, 'note.md'), ordinal: 2, protectedAt: 1_700_000_005_000 }

    await draftStore.save('win-1', {
      documentId: 'copy-1',
      generation: 1,
      revision: 1,
      pathname: '',
      markdown: '# Secret draft body',
      isSaved: false,
      recoveredCopy: copy
    })
    // Linked tab must drop recoveredCopy.
    await draftStore.save('win-1', {
      documentId: 'linked-1',
      generation: 1,
      revision: 1,
      pathname: path.join(dir, 'note.md'),
      markdown: '# Linked body',
      isSaved: false,
      recoveredCopy: copy
    })
    await manifestStore.commit('win-1', {
      activeId: 'copy-1',
      tabs: [
        { id: 'copy-1', pathname: '', recoveredCopy: copy, markdown: '# Leak attempt' } as never,
        { id: 'linked-1', pathname: path.join(dir, 'note.md'), recoveredCopy: copy }
      ],
      retainedDraftIds: [],
      project: null,
      layout: null
    })

    const rawManifest = await fsPromises.readFile(manifestStore.getManifestPath('win-1'), 'utf8')
    expect(rawManifest).not.toContain('Secret draft body')
    expect(rawManifest).not.toContain('Leak attempt')
    expect(rawManifest).not.toContain('"markdown"')

    const manifest = await manifestStore.read('win-1')
    expect(manifest?.tabs[0]?.recoveredCopy).toEqual(copy)
    expect(manifest?.tabs[1]?.recoveredCopy).toBeUndefined()

    expect((await draftStore.read('win-1', 'copy-1'))?.recoveredCopy).toEqual(copy)
    expect((await draftStore.read('win-1', 'linked-1'))?.recoveredCopy).toBeUndefined()
  })

  it('migrates V1 recoveredCopy drafts into V2 preserving protectedAt fallback', async() => {
    const dir = await makeTempDir()
    const manifestStore = new SessionManifestStore(dir)
    const draftStore = new DraftStore(dir, { isEncryptedPathOnDisk: async() => false })
    const legacyFile = path.join(dir, 'legacy-win_editor_buffer_store.json')
    const copy = { pathname: path.join(dir, 'origin.md'), ordinal: 1 }

    await fsPromises.writeFile(legacyFile, JSON.stringify({
      version: 1,
      tabs: [
        {
          id: 'legacy-copy',
          pathname: '',
          markdown: '# Migrated copy',
          isSaved: false,
          recoveredCopy: copy
        }
      ],
      currentFileId: 'legacy-copy'
    }), 'utf8')
    const legacyStat = await fsPromises.stat(legacyFile)

    const report = await migrateLegacyRecoveryStores({
      editorBufferStorePath: dir,
      manifestStore,
      draftStore
    })
    expect(report.failedSources).toEqual([])
    expect(report.migratedSources).toEqual(['legacy-win'])

    const manifest = await manifestStore.read('legacy-win')
    expect(manifest?.version).toBe(SESSION_MANIFEST_VERSION)
    expect(manifest?.tabs[0]?.recoveredCopy).toEqual(copy)

    const draft = await draftStore.read('legacy-win', 'legacy-copy')
    expect(draft?.recoveredCopy).toEqual(copy)
    expect(draft?.markdown).toBe('# Migrated copy')
    expect(draft?.isSaved).toBe(false)
    expect(draft?.updatedAt).toBe(legacyStat.mtimeMs)
  })

  it('respects case-sensitive path identity (FU-658-01) when merging windows', () => {
    const merged = mergeBufferStoreContents(
      [
        { tabs: [{ id: 'a', pathname: 'C:\\CaseDir\\note.md', markdown: '# lower', isSaved: false }] },
        { tabs: [{ id: 'b', pathname: 'C:\\CaseDir\\NOTE.md', markdown: '# upper', isSaved: false }] }
      ],
      {
        platform: 'win32',
        isSamePath: (a, b) => a === b
      }
    )

    expect(merged.tabs).toHaveLength(2)
    expect(merged.tabs[0]).toMatchObject({ pathname: 'C:\\CaseDir\\note.md', markdown: '# lower' })
    expect(merged.tabs[1]).toMatchObject({ pathname: 'C:\\CaseDir\\NOTE.md', markdown: '# upper' })
    expect(merged.tabs[1]?.recoveredCopy).toBeUndefined()
  })
})
