import { afterEach, describe, expect, it, vi } from 'vitest'
import { chmod, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'

vi.mock('electron', () => ({
  app: { getPath: () => os.tmpdir(), getVersion: () => '0.16.0' },
  BrowserWindow: { fromWebContents: vi.fn(), getAllWindows: () => [] },
  ipcMain: { handle: vi.fn(), on: vi.fn(), emit: vi.fn() }
}))

import { RecoveryCenterSession } from 'main_renderer/session/recoveryCenter'
import { encryptDocumentEnvelope } from 'main_renderer/encryption/documentEncryption'
import type { RestorePlan } from 'main_renderer/session/restorePlan'

const tempDirs: string[] = []

const createTempDir = async(): Promise<string> => {
  const dir = await mkdtemp(path.join(os.tmpdir(), 'inkiva-us02-'))
  tempDirs.push(dir)
  return dir
}

const createPlan = (
  filePath: string,
  recoverySource: string,
  markdown = '# V2'
): RestorePlan => {
  const tab = {
    id: 'tab-1',
    filename: path.basename(filePath),
    pathname: filePath,
    markdown,
    isSaved: false
  }
  const state = {
    currentFileId: tab.id,
    tabs: [tab]
  }

  return {
    kind: 'restore',
    windows: [],
    state,
    automaticState: { ...state, currentFileId: null, tabs: [] },
    pendingTabs: [tab],
    primarySource: { id: 'source-1', filePath: recoverySource },
    sources: [{ id: 'source-1', filePath: recoverySource }],
    skippedSources: []
  }
}

afterEach(async() => {
  await Promise.all(tempDirs.splice(0).map((dir) => rm(dir, { recursive: true, force: true })))
})

describe('recovery center', () => {
  it('persists the current disk revision through the injected history boundary before replacement', async() => {
    const dir = await createTempDir()
    const filePath = path.join(dir, 'note.md')
    const recoverySource = path.join(dir, 'buffer.json')
    await writeFile(filePath, '# V1', 'utf8')
    await writeFile(recoverySource, '{}', 'utf8')

    const createSnapshot = vi.fn(async() => undefined)
    const createHistoryPersistence = vi.fn(() => ({ createSnapshot }))
    const session = new RecoveryCenterSession(createHistoryPersistence)
    session.setRestorePlan(createPlan(filePath, recoverySource), {
      safeMode: false,
      bufferStore: { writeBufferStoreFile: vi.fn(async() => undefined) } as never,
      userDataPath: dir
    })

    const item = (await session.getState()).items[0]!
    await expect(session.replaceFile(item.id, item.diskRevision)).resolves.toEqual({ ok: true })

    expect(createHistoryPersistence).toHaveBeenCalledOnce()
    expect(createHistoryPersistence).toHaveBeenCalledWith(dir)
    expect(createSnapshot).toHaveBeenCalledOnce()
    expect(createSnapshot).toHaveBeenCalledWith({
      filePath,
      content: '# V1',
      reason: 'before-external-change'
    })
    await expect(readFile(filePath, 'utf8')).resolves.toBe('# V2')
  })

  it('does not replace the disk file when the history boundary cannot retain its rollback snapshot', async() => {
    const dir = await createTempDir()
    const filePath = path.join(dir, 'note.md')
    const recoverySource = path.join(dir, 'buffer.json')
    await writeFile(filePath, '# V1', 'utf8')
    await writeFile(recoverySource, '{}', 'utf8')

    const createSnapshot = vi.fn(async() => {
      throw new Error('rollback snapshot was pruned')
    })
    const session = new RecoveryCenterSession(() => ({ createSnapshot }))
    session.setRestorePlan(createPlan(filePath, recoverySource), {
      safeMode: false,
      bufferStore: { writeBufferStoreFile: vi.fn(async() => undefined) } as never,
      userDataPath: dir
    })

    const item = (await session.getState()).items[0]!
    await expect(session.replaceFile(item.id, item.diskRevision)).rejects.toThrow(
      'rollback snapshot was pruned'
    )
    await expect(readFile(filePath, 'utf8')).resolves.toBe('# V1')
    expect((await session.getState()).items.map(({ id }) => id)).toContain(item.id)
  })

  it('opens the protected revision as a new document without overwriting or consuming disk V1', async() => {
    const dir = await createTempDir()
    const filePath = path.join(dir, 'note.md')
    const recoverySource = path.join(dir, 'buffer.json')
    await writeFile(filePath, '# V1', 'utf8')
    await writeFile(recoverySource, '{}', 'utf8')

    const writeBufferStoreFile = vi.fn(async() => undefined)
    const session = new RecoveryCenterSession()
    session.setRestorePlan(createPlan(filePath, recoverySource), {
      safeMode: false,
      bufferStore: { writeBufferStoreFile } as never,
      userDataPath: dir
    })

    const before = await session.getState()
    const item = before.items[0]!
    expect(item.diskMarkdown).toBe('# V1')
    expect(item.recoveryMarkdown).toBe('# V2')
    expect(item.differsFromDisk).toBe(true)

    await expect(session.openAsNewDocument(item.id)).resolves.toEqual({
      markdown: '# V2',
      sourcePath: filePath
    })
    await expect(readFile(filePath, 'utf8')).resolves.toBe('# V1')

    const after = await session.getState()
    expect(after.items.map(({ id }) => id)).toContain(item.id)
    expect(writeBufferStoreFile).not.toHaveBeenCalled()
  })

  it('opens detached conflicts from the recovery center with their source and document state', async() => {
    const dir = await createTempDir()
    const pathname = path.join(dir, 'note.md')
    const recoverySource = path.join(dir, 'buffer.json')
    const plan = createPlan(pathname, recoverySource)
    const original = plan.pendingTabs[0]!
    const draft = {
      ...original,
      id: 'detached',
      pathname: '',
      markdown: '',
      encoding: { encoding: 'utf8', isBom: true },
      recoveredCopy: { pathname, ordinal: 2, protectedAt: 1700000000000 }
    }
    plan.pendingTabs.push(draft)
    plan.state?.tabs.push(draft)
    const session = new RecoveryCenterSession()
    session.setRestorePlan(plan, {
      safeMode: false,
      bufferStore: { writeBufferStoreFile: vi.fn() } as never,
      userDataPath: dir
    })

    await expect(session.openAsNewDocument('detached')).resolves.toMatchObject({
      markdown: '', recoveredDraft: draft
    })
    expect((await session.getState()).items.map(({ id }) => id)).toContain('detached')
  })

  it('blocks replacement when the disk changes after preview and preserves the external V3', async() => {
    const dir = await createTempDir()
    const filePath = path.join(dir, 'note.md')
    const recoverySource = path.join(dir, 'buffer.json')
    await writeFile(filePath, '# V1', 'utf8')
    await writeFile(recoverySource, '{}', 'utf8')

    const session = new RecoveryCenterSession()
    session.setRestorePlan(createPlan(filePath, recoverySource), {
      safeMode: false,
      bufferStore: { writeBufferStoreFile: vi.fn(async() => undefined) } as never,
      userDataPath: dir
    })

    const item = (await session.getState()).items[0]!
    await writeFile(filePath, '# V3 external', 'utf8')

    await expect(session.replaceFile(item.id, item.diskRevision)).resolves.toMatchObject({
      ok: false,
      reason: 'external-change',
      message: '文件已在外部更改'
    })
    await expect(readFile(filePath, 'utf8')).resolves.toBe('# V3 external')
    expect((await session.getState()).items).toHaveLength(1)
  })

  it('discards safe-mode workspace recovery state only after an explicit decision', async() => {
    const dir = await createTempDir()
    const filePath = path.join(dir, 'note.md')
    const recoverySource = path.join(dir, 'buffer.json')
    const damagedSource = path.join(dir, 'damaged.json')
    await writeFile(filePath, '# V1', 'utf8')
    await writeFile(recoverySource, '{}', 'utf8')
    await writeFile(damagedSource, '{broken', 'utf8')

    const plan = createPlan(filePath, recoverySource)
    plan.skippedSources.push({
      id: 'damaged',
      filePath: damagedSource,
      reason: 'read-failed',
      message: 'invalid JSON'
    })

    const session = new RecoveryCenterSession()
    session.setRestorePlan(plan, {
      safeMode: true,
      bufferStore: { writeBufferStoreFile: vi.fn(async() => undefined) } as never,
      userDataPath: dir
    })

    await expect(session.discardWorkspaceState()).resolves.toBe(true)
    await expect(readFile(filePath, 'utf8')).resolves.toBe('# V1')
    await expect(readFile(recoverySource, 'utf8')).rejects.toMatchObject({ code: 'ENOENT' })
    await expect(readFile(damagedSource, 'utf8')).rejects.toMatchObject({ code: 'ENOENT' })
    expect((await session.getState()).items).toHaveLength(0)
  })

  it('keeps a damaged source visible without hiding a valid recovery revision', async() => {
    const dir = await createTempDir()
    const filePath = path.join(dir, 'note.md')
    const recoverySource = path.join(dir, 'buffer.json')
    const damagedSource = path.join(dir, 'damaged.json')
    await writeFile(filePath, '# V1', 'utf8')
    await writeFile(recoverySource, '{}', 'utf8')
    await writeFile(damagedSource, '{broken', 'utf8')

    const plan = createPlan(filePath, recoverySource)
    plan.skippedSources.push({
      id: 'damaged',
      filePath: damagedSource,
      reason: 'read-failed',
      message: 'invalid JSON'
    })

    const session = new RecoveryCenterSession()
    session.setRestorePlan(plan, {
      safeMode: true,
      bufferStore: { writeBufferStoreFile: vi.fn(async() => undefined) } as never,
      userDataPath: dir
    })

    const state = await session.getState()
    expect(state.safeMode).toBe(true)
    expect(state.items).toEqual(
      expect.arrayContaining([
        expect.objectContaining({ kind: 'revision', recoveryMarkdown: '# V2' }),
        expect.objectContaining({
          kind: 'damaged-source',
          sourcePath: damagedSource,
          error: 'invalid JSON'
        })
      ])
    )
  })

  it('unlinks the primary recovery file instead of persisting empty tabs when discarding the last item (P1-3)', async() => {
    const dir = await createTempDir()
    const filePath = path.join(dir, 'note.md')
    const recoverySource = path.join(dir, 'buffer.json')
    await writeFile(filePath, '# V1', 'utf8')
    await writeFile(recoverySource, JSON.stringify({ version: 1, tabs: [{ id: 'tab-1' }] }), 'utf8')

    const writeBufferStoreFile = vi.fn(async() => undefined)
    const session = new RecoveryCenterSession()
    session.setRestorePlan(createPlan(filePath, recoverySource), {
      safeMode: true,
      bufferStore: { writeBufferStoreFile } as never,
      userDataPath: dir
    })

    const item = (await session.getState()).items[0]!
    await expect(session.discard(item.id)).resolves.toBe(true)

    expect(writeBufferStoreFile).not.toHaveBeenCalled()
    await expect(readFile(recoverySource, 'utf8')).rejects.toMatchObject({ code: 'ENOENT' })
    expect((await session.getState()).items).toEqual([])
  })

  it('keeps persisting the primary recovery file when retainedRecoveryTabs remain (P1-3)', async() => {
    const dir = await createTempDir()
    const filePath = path.join(dir, 'note.md')
    const recoverySource = path.join(dir, 'buffer.json')
    await writeFile(filePath, '# V1', 'utf8')
    await writeFile(recoverySource, '{}', 'utf8')

    const plan = createPlan(filePath, recoverySource)
    plan.state!.retainedRecoveryTabs = [
      { id: 'ret-1', pathname: '', markdown: 'retained draft', isSaved: false }
    ]
    const writeBufferStoreFile = vi.fn(async() => undefined)
    const session = new RecoveryCenterSession()
    session.setRestorePlan(plan, {
      safeMode: true,
      bufferStore: { writeBufferStoreFile } as never,
      userDataPath: dir
    })

    const item = (await session.getState()).items[0]!
    await expect(session.discard(item.id)).resolves.toBe(true)

    expect(writeBufferStoreFile).toHaveBeenCalledTimes(1)
  })

  it('refuses to replace encrypted or read-only disk targets in replaceFile (A-5)', async() => {
    const dir = await createTempDir()
    const encPath = path.join(dir, 'secret.md')
    const roPath = path.join(dir, 'readonly.md')
    const recoverySource = path.join(dir, 'buffer.json')
    const { envelope } = await encryptDocumentEnvelope('# Secret', 'pw-rec')
    await writeFile(encPath, envelope, 'utf8')
    await writeFile(roPath, '# Read only', 'utf8')
    await chmod(roPath, 0o444)
    await writeFile(recoverySource, '{}', 'utf8')

    const createSnapshot = vi.fn(async() => undefined)
    const encSession = new RecoveryCenterSession(() => ({ createSnapshot }))
    encSession.setRestorePlan(createPlan(encPath, recoverySource, '# Plaintext overwrite'), {
      safeMode: false,
      bufferStore: { writeBufferStoreFile: vi.fn(async() => undefined) } as never,
      userDataPath: dir
    })
    const encItem = (await encSession.getState()).items[0]!
    const encRes = await encSession.replaceFile(encItem.id, encItem.diskRevision)
    expect(encRes).toMatchObject({ ok: false, reason: 'unavailable' })
    expect(createSnapshot).not.toHaveBeenCalled()
    await expect(readFile(encPath, 'utf8')).resolves.toBe(envelope)

    // Skip read-only assertion if running as root where W_OK always passes.
    if (process.getuid?.() !== 0) {
      const roSession = new RecoveryCenterSession(() => ({ createSnapshot }))
      roSession.setRestorePlan(createPlan(roPath, recoverySource, '# Overwrite RO'), {
        safeMode: false,
        bufferStore: { writeBufferStoreFile: vi.fn(async() => undefined) } as never,
        userDataPath: dir
      })
      const roItem = (await roSession.getState()).items[0]!
      const roRes = await roSession.replaceFile(roItem.id, roItem.diskRevision)
      expect(roRes).toMatchObject({ ok: false, reason: 'unavailable' })
      expect(createSnapshot).not.toHaveBeenCalled()
      await expect(readFile(roPath, 'utf8')).resolves.toBe('# Read only')
    }
    await chmod(roPath, 0o644)
  })
})
