import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { LocalHistoryService } from 'main_renderer/documentIntelligence/localHistoryService'
import { createDocumentIntelligenceHandlers } from 'main_renderer/documentIntelligence/ipcHandlers'
import { DocumentIntelligenceService } from 'main_renderer/documentIntelligence/documentIntelligenceService'

describe('M2 external-sync history reason and restore echo suppression (BL-031)', () => {
  let rootDir: string
  let historyRoot: string
  let docPath: string

  beforeEach(async() => {
    rootDir = await mkdtemp(path.join(tmpdir(), 'inkiva-m2-history-'))
    historyRoot = path.join(rootDir, 'userData-local-history')
    docPath = path.join(rootDir, 'repo', 'plan.md')
    await import('node:fs/promises').then((fs) => fs.mkdir(path.dirname(docPath), { recursive: true }))
    await writeFile(docPath, '# Plan\n\nOriginal content\n', 'utf8')
  })

  afterEach(async() => {
    await rm(rootDir, { recursive: true, force: true })
  })

  it('accepts external-sync reason through IPC handlers and stores snapshots only under userData/local-history', async() => {
    const service = new DocumentIntelligenceService({ historyRootPath: historyRoot })
    const handlers = createDocumentIntelligenceHandlers(service, 1)

    const entry = await handlers.createSnapshot({
      filePath: docPath,
      content: '# Plan\n\nOriginal content\n',
      reason: 'external-sync'
    })

    expect(entry.reason).toBe('external-sync')
    const repoFiles = await import('node:fs/promises').then((fs) => fs.readdir(path.dirname(docPath)))
    expect(repoFiles).toEqual(['plan.md'])
  })

  it('saves before-restore snapshot, invokes onBeforeRestoreWrite before write, and invokes onAfterRestoreWrite strictly after write', async() => {
    const callOrder: string[] = []
    const onBeforeRestoreWrite = vi.fn(async(filePath: string, content: string) => {
      callOrder.push(`before:${filePath}:${content.trim()}`)
    })
    const onAfterRestoreWrite = vi.fn(async(filePath: string) => {
      const diskNow = await readFile(filePath, 'utf8')
      callOrder.push(`after:${diskNow.trim()}`)
    })
    const localHistory = new LocalHistoryService({
      rootPath: historyRoot,
      onBeforeRestoreWrite,
      onAfterRestoreWrite
    })

    const original = await localHistory.createSnapshot({
      filePath: docPath,
      content: '# Plan\n\nOriginal content\n',
      reason: 'external-sync'
    })

    await writeFile(docPath, '# Plan\n\nAI modified content\n', 'utf8')
    const restored = await localHistory.restoreSnapshot({
      filePath: docPath,
      id: original.id
    })

    expect(restored.content).toBe('# Plan\n\nOriginal content\n')
    expect(onBeforeRestoreWrite).toHaveBeenCalledTimes(1)
    expect(onAfterRestoreWrite).toHaveBeenCalledTimes(1)
    expect(callOrder[0]).toContain('before:')
    expect(callOrder[1]).toBe('after:# Plan\n\nOriginal content')
    expect(await readFile(docPath, 'utf8')).toBe('# Plan\n\nOriginal content\n')

    const entries = await localHistory.listSnapshots(docPath)
    expect(entries.some((e) => e.reason === 'before-restore')).toBe(true)
  })
})
