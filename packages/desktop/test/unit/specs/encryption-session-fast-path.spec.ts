import type * as Fs from 'node:fs'
import path from 'node:path'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

const realpathSpy = vi.hoisted(() => vi.fn((p: string) => p))

vi.mock('node:fs', async(importOriginal) => {
  const actual = await importOriginal<typeof Fs>()
  return {
    ...actual,
    realpathSync: (...args: unknown[]) => realpathSpy(...(args as [string]))
  }
})

import { EncryptedDocumentSessionStore } from 'main_renderer/encryption/encryptionSessionStore'

describe('EncryptedDocumentSessionStore empty-set fast-return (D-3)', () => {
  let store: EncryptedDocumentSessionStore

  beforeEach(() => {
    store = new EncryptedDocumentSessionStore()
    realpathSpy.mockClear()
  })

  afterEach(() => {
    store.clearAll()
  })

  it('skips realpathSync completely in isEncryptedPath and movePath when store is empty', () => {
    expect(store.isEncryptedPath('/tmp/plain.md')).toBe(false)
    expect(store.movePath('/tmp/plain-old.md', '/tmp/plain-new.md')).toBe(false)
    expect(realpathSpy).not.toHaveBeenCalled()
  })

  it('preserves full path resolution and move behavior when encrypted entries exist', () => {
    const oldPath = path.resolve('/tmp/enc-old.md')
    const newPath = path.resolve('/tmp/enc-new.md')

    store.markEncryptedPath(oldPath)
    realpathSpy.mockClear()

    expect(store.isEncryptedPath(oldPath)).toBe(true)
    expect(realpathSpy).toHaveBeenCalled()
    expect(store.movePath(oldPath, newPath)).toBe(true)
    expect(store.isEncryptedPath(oldPath)).toBe(false)
    expect(store.isEncryptedPath(newPath)).toBe(true)
  })
})
