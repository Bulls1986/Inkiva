import { afterEach, describe, expect, it, vi } from 'vitest'
import { mkdtemp, rm } from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'

const tempDirs: string[] = []
const makeTempDir = async(): Promise<string> => {
  const dir = await mkdtemp(path.join(os.tmpdir(), 'inkiva-p14-hist-'))
  tempDirs.push(dir)
  return dir
}

const mocks = vi.hoisted(() => ({
  userDataPath: ''
}))

vi.mock('electron', () => ({
  app: { getPath: () => mocks.userDataPath },
  BrowserWindow: { fromWebContents: () => null },
  ipcMain: { handle: vi.fn(), on: vi.fn() }
}))

import * as recoveryHistoryPersistence from 'main_renderer/documentIntelligence/recoveryHistoryPersistence'
import {
  getDocumentIntelligenceService,
  registerDocumentIntelligenceHandlers
} from 'main_renderer/ipc/documentIntelligence'

afterEach(async() => {
  await Promise.all(tempDirs.splice(0).map((dir) => rm(dir, { recursive: true, force: true })))
})

describe('createRecoveryHistoryPersistence singleton reuse (P1-4)', () => {
  it('reuses getDocumentIntelligenceService singleton so snapshots are immediately visible in memory', async() => {
    const dir = await makeTempDir()
    mocks.userDataPath = dir
    registerDocumentIntelligenceHandlers()
    const singleton = getDocumentIntelligenceService()
    const filePath = path.join(dir, 'doc.md')

    // Prime singleton's in-memory metadataIndex before creating the recovery snapshot.
    await singleton.createSnapshot({ filePath, content: '# Initial', reason: 'manual', label: 'v1' })

    const persistence = recoveryHistoryPersistence.createRecoveryHistoryPersistence(dir)
    await persistence.createSnapshot({
      filePath,
      content: '# Before recovery replace',
      reason: 'before-external-change'
    })

    // Without reloading from disk, the singleton's listSnapshots must already include it.
    const listed = await singleton.listSnapshots(filePath)
    expect(listed.some((entry) => entry.reason === 'before-external-change')).toBe(true)
  })
})
