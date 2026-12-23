import path from 'node:path'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

const writeFileMock = vi.fn()

vi.mock('main_renderer/filesystem', () => ({
  writeFile: (...args: unknown[]) => writeFileMock(...args)
}))

vi.mock('main_renderer/filesystem/markdown', () => ({
  encodeMarkdownBuffer: (markdown: string) => Buffer.from(markdown, 'utf8'),
  writeMarkdownFile: vi.fn(async() => undefined)
}))

import { encryptDocumentEnvelope } from 'main_renderer/encryption/documentEncryption'
import { documentEncryptionSessions } from 'main_renderer/encryption/encryptionSessionStore'
import { writeTabMarkdownToDisk } from 'main_renderer/encryption/encryptedSaveHelper'

describe('encryptedSaveHelper write-before-session-update (P1-4)', () => {
  beforeEach(() => {
    vi.clearAllMocks()
    documentEncryptionSessions.clearAll()
  })

  afterEach(() => {
    documentEncryptionSessions.clearAll()
  })

  it('does not update session pathname or mark target path encrypted when writeFile fails', async() => {
    const originalPath = path.resolve('/tmp/inkiva-p14-original.md')
    const failedTarget = path.resolve('/tmp/inkiva-p14-failed-target.md')
    const { derivedKey, salt, scrypt } = await encryptDocumentEnvelope('# Secret', 'pw-p14')

    documentEncryptionSessions.setSession({
      tabId: 'tab-p14',
      windowId: 1,
      pathname: originalPath,
      derivedKey,
      salt,
      scrypt
    })

    writeFileMock.mockRejectedValueOnce(new Error('EACCES: permission denied'))

    await expect(
      writeTabMarkdownToDisk({
        tabId: 'tab-p14',
        filePath: failedTarget,
        markdown: '# Secret',
        options: {
          encoding: { encoding: 'utf8', isBom: false },
          lineEnding: 'lf',
          adjustLineEndingOnSave: false
        }
      })
    ).rejects.toThrow('EACCES')

    expect(documentEncryptionSessions.getSession('tab-p14')?.pathname).toBe(originalPath)
    expect(documentEncryptionSessions.isEncryptedPath(failedTarget)).toBe(false)
    expect(documentEncryptionSessions.isEncryptedPath(originalPath)).toBe(true)

    // Once writeFile succeeds, session pathname and encryptedPaths update to the saved target.
    writeFileMock.mockResolvedValueOnce(undefined)
    await writeTabMarkdownToDisk({
      tabId: 'tab-p14',
      filePath: failedTarget,
      markdown: '# Secret',
      options: {
        encoding: { encoding: 'utf8', isBom: false },
        lineEnding: 'lf',
        adjustLineEndingOnSave: false
      }
    })

    expect(documentEncryptionSessions.getSession('tab-p14')?.pathname).toBe(failedTarget)
    expect(documentEncryptionSessions.isEncryptedPath(failedTarget)).toBe(true)
  })
})
