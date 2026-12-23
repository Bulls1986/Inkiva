import { mkdtempSync, rmSync } from 'node:fs'
import type * as FsPromises from 'node:fs/promises'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { afterEach, describe, expect, it, vi } from 'vitest'

const readdirState = vi.hoisted(() => ({ vanishDirName: '' }))

vi.mock('node:fs/promises', async(importOriginal) => {
  const actual = await importOriginal<typeof FsPromises>()
  return {
    ...actual,
    readdir: vi.fn(async(target: string, options?: unknown) => {
      if (readdirState.vanishDirName && target.endsWith(readdirState.vanishDirName)) {
        const err = Object.assign(new Error('ENOENT: no such file or directory'), {
          code: 'ENOENT'
        })
        throw err
      }
      return actual.readdir(target, options as never)
    })
  }
})

import { mkdir } from 'node:fs/promises'
import { LocalHistoryStore } from 'main_renderer/documentIntelligence/localHistoryStore'

const tempDirs: string[] = []
afterEach(() => {
  readdirState.vanishDirName = ''
  for (const dir of tempDirs.splice(0)) rmSync(dir, { recursive: true, force: true })
})

describe('LocalHistoryStore listAllSnapshots ENOENT tolerance (P2-5)', () => {
  it('skips subdirectories that disappear concurrently with ENOENT during prune scan', async() => {
    const root = mkdtempSync(path.join(tmpdir(), 'inkiva-hist-enoent-'))
    tempDirs.push(root)
    const historyRoot = path.join(root, 'history')
    const store = new LocalHistoryStore({
      rootPath: historyRoot,
      createId: () => 'valid-1'
    })

    await store.save({ filePath: path.join(root, 'a.md'), content: '# A' })
    readdirState.vanishDirName = 'vanished-subdir'
    await mkdir(path.join(historyRoot, readdirState.vanishDirName), { recursive: true })

    // Use a fresh store instance so prune() builds metadataIndex via listAllSnapshots().
    const coldStore = new LocalHistoryStore({ rootPath: historyRoot })
    const result = await coldStore.prune()
    expect(result.deleted).toBe(0)
  })
})
