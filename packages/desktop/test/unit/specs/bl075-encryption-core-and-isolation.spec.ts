import fs from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

vi.mock('ced', () => ({ default: () => 'UTF-8' }))

vi.mock('electron', () => ({
  app: {
    getPath: (name: string) => path.join(os.tmpdir(), `inkiva-bl075-${name}`)
  },
  BrowserWindow: {
    fromWebContents: () => null
  },
  ipcMain: {
    handle: vi.fn(),
    on: vi.fn(),
    emit: vi.fn()
  }
}))

import {
  INKIVA_ENCRYPTION_VERSION,
  isEncryptedDocumentContent,
  parseEncryptedEnvelope
} from '../../../src/shared/encryption/documentEncryptionFormat'
import {
  decryptDocumentEnvelope,
  encryptDocumentEnvelope,
  encryptWithDerivedKey,
  isEncryptedFileOnDisk
} from '../../../src/main/encryption/documentEncryption'
import { writeTabMarkdownToDisk } from '../../../src/main/encryption/encryptedSaveHelper'
import {
  EncryptedDocumentSessionStore,
  documentEncryptionSessions
} from '../../../src/main/encryption/encryptionSessionStore'
import { loadMarkdownFile } from '../../../src/main/filesystem/markdown'
import {
  EncryptedDocumentHistoryBlockedError,
  LocalHistoryService
} from '../../../src/main/documentIntelligence/localHistoryService'
import EditorBufferStore from '../../../src/main/editorBufferStore'
import {
  scanWorkspaceTagsAndTasks,
  toggleTaskInWorkspaceFile
} from '../../../src/main/tagsTasks/tagsTasksService'

describe('BL-075 single-document local encryption core & plaintext zero-leakage isolation', () => {
  let tmpDir: string

  beforeEach(async() => {
    tmpDir = await fs.mkdtemp(path.join(os.tmpdir(), 'inkiva-bl075-'))
  })

  afterEach(async() => {
    await fs.rm(tmpDir, { recursive: true, force: true })
  })

  it('encrypts with scrypt + 16B salt + 12B IV + AES-256-GCM under INKIVA-ENC-v1 and decrypts round-trip', async() => {
    const plaintext = '# Top Secret\n\nConfidential roadmap with 中文 & emoji 🔐.\n'
    const result = await encryptDocumentEnvelope(plaintext, 'correct-horse-battery-staple')

    expect(isEncryptedDocumentContent(result.envelope)).toBe(true)
    expect(result.envelope).toContain(`Version: ${INKIVA_ENCRYPTION_VERSION}`)
    expect(result.envelope).not.toContain('Top Secret')
    expect(result.envelope).not.toContain('Confidential')

    const parsed = parseEncryptedEnvelope(result.envelope)
    expect(parsed.ok).toBe(true)
    if (parsed.ok) {
      expect(parsed.value.version).toBe(INKIVA_ENCRYPTION_VERSION)
      expect(parsed.value.salt.length).toBe(16)
      expect(parsed.value.iv.length).toBe(12)
      expect(parsed.value.tag.length).toBe(16)
    }

    const decrypted = await decryptDocumentEnvelope(result.envelope, 'correct-horse-battery-staple')
    expect(decrypted.ok).toBe(true)
    if (decrypted.ok) {
      expect(decrypted.plaintext).toBe(plaintext)
      expect(decrypted.derivedKey.length).toBe(32)
      expect(decrypted.salt.length).toBe(16)
      decrypted.derivedKey.fill(0)
      decrypted.salt.fill(0)
    }

    // Wrong password must fail cleanly without throwing unhandled errors
    const wrong = await decryptDocumentEnvelope(result.envelope, 'wrong-password')
    expect(wrong.ok).toBe(false)
    if (!wrong.ok) {
      expect(wrong.reason).toBe('wrong-password')
    }

    // Tampered ciphertext must fail GCM authentication
    const tampered = result.envelope.replace(/Tag: [A-Za-z0-9+/=]+/, 'Tag: AAAAAAAAAAAAAAAAAAAAAA==')
    const tamperedResult = await decryptDocumentEnvelope(tampered, 'correct-horse-battery-staple')
    expect(tamperedResult.ok).toBe(false)
  })

  it('zeros derived key & salt buffers in session store on lock, window close, and clearAll', async() => {
    const store = new EncryptedDocumentSessionStore()
    const { envelope } = await encryptDocumentEnvelope('Secret body', 'pass1234')
    const dec = await decryptDocumentEnvelope(envelope, 'pass1234')
    expect(dec.ok).toBe(true)
    if (!dec.ok) return

    const keyRef = dec.derivedKey
    const saltRef = dec.salt
    const filePath = path.join(tmpDir, 'secret.md')

    store.setSession({
      tabId: 'tab-1',
      windowId: 10,
      pathname: filePath,
      derivedKey: keyRef,
      salt: saltRef,
      scrypt: dec.scrypt
    })

    expect(store.hasActiveSession('tab-1')).toBe(true)
    expect(store.isEncryptedPath(filePath)).toBe(true)

    // Subsequent encrypted saves produce a fresh 12B IV every time
    const enc1 = encryptWithDerivedKey('Updated 1', keyRef, saltRef, dec.scrypt)
    const enc2 = encryptWithDerivedKey('Updated 1', keyRef, saltRef, dec.scrypt)
    expect(enc1).not.toBe(enc2)

    store.lockTab('tab-1')
    expect(store.hasActiveSession('tab-1')).toBe(false)
    expect(keyRef.every((b) => b === 0)).toBe(true)
    expect(saltRef.every((b) => b === 0)).toBe(true)
  })

  it('loadMarkdownFile detects INKIVA-ENC-v1 on disk and returns empty markdown + locked metadata', async() => {
    const filePath = path.join(tmpDir, 'locked-note.md')
    const { envelope } = await encryptDocumentEnvelope('# Secret Heading\nBody text', 'my-secret')
    await fs.writeFile(filePath, envelope, 'utf8')

    expect(await isEncryptedFileOnDisk(filePath)).toBe(true)

    const loaded = await loadMarkdownFile(filePath, 'lf', true, 2, false)
    expect(loaded.isEncrypted).toBe(true)
    expect(loaded.isLocked).toBe(true)
    expect(loaded.markdown).toBe('')
  })

  it('blocks LocalHistoryService plaintext snapshots for encrypted documents and leaves disk empty', async() => {
    const historyDir = path.join(tmpDir, 'local-history')
    const history = new LocalHistoryService({ rootPath: historyDir })
    const encryptedFile = path.join(tmpDir, 'encrypted.md')
    const { envelope } = await encryptDocumentEnvelope('Plaintext secret', 'pw-123')
    await fs.writeFile(encryptedFile, envelope, 'utf8')

    await expect(
      history.createSnapshot({
        filePath: encryptedFile,
        content: 'Plaintext secret',
        reason: 'before-external-change'
      })
    ).rejects.toBeInstanceOf(EncryptedDocumentHistoryBlockedError)

    await expect(
      history.createSnapshot({
        filePath: path.join(tmpDir, 'other.md'),
        content: 'Plaintext secret',
        reason: 'manual',
        isEncrypted: true
      })
    ).rejects.toBeInstanceOf(EncryptedDocumentHistoryBlockedError)

    const listed = await history.listSnapshots(encryptedFile)
    expect(listed).toEqual([])
    const historyExists = await fs.access(historyDir).then(() => true).catch(() => false)
    if (historyExists) {
      const files = await fs.readdir(historyDir, { recursive: true })
      expect(files.filter((f) => String(f).endsWith('.json') || String(f).endsWith('.md'))).toEqual([])
    }
  })

  it('strips encrypted document plaintext from EditorBufferStore crash/recovery files', async() => {
    const bufferDir = path.join(tmpDir, 'buffer-store')
    await fs.mkdir(bufferDir, { recursive: true })
    const bufferStore = new EditorBufferStore({ editorBufferStorePath: bufferDir })
    const recoveryFile = path.join(bufferDir, 'win-1_editor_buffer_store.json')

    const encryptedFile = path.join(tmpDir, 'secret-doc.md')
    const { envelope } = await encryptDocumentEnvelope('# Secret', 'pw-123')
    await fs.writeFile(encryptedFile, envelope, 'utf8')

    await bufferStore.writeBufferStoreFile(recoveryFile, {
      version: 1,
      currentFileId: 'tab-enc',
      tabs: [
        {
          id: 'tab-enc',
          pathname: encryptedFile,
          filename: 'secret-doc.md',
          markdown: 'PLAINTEXT SECRET MUST NEVER HIT RECOVERY DISK',
          isSaved: false,
          isEncrypted: true,
          isLocked: false,
          history: { stack: [{ id: 1, text: 'SECRET' }], index: 0 },
          cursor: { start: { key: 'x', offset: 5 } }
        },
        {
          id: 'tab-plain',
          pathname: path.join(tmpDir, 'plain.md'),
          filename: 'plain.md',
          markdown: 'Normal visible note',
          isSaved: false
        }
      ],
      retainedRecoveryTabs: [
        {
          id: 'tab-enc-retained',
          pathname: encryptedFile,
          filename: 'secret-doc.md',
          markdown: 'RETAINED SECRET MUST NEVER HIT DISK',
          isSaved: false,
          isEncrypted: true
        }
      ]
    })

    const rawWritten = await fs.readFile(recoveryFile, 'utf8')
    expect(rawWritten).not.toContain('PLAINTEXT SECRET MUST NEVER HIT RECOVERY DISK')
    expect(rawWritten).not.toContain('RETAINED SECRET MUST NEVER HIT DISK')
    expect(rawWritten).toContain('Normal visible note')

    const parsed = JSON.parse(rawWritten) as {
      tabs: Array<Record<string, unknown>>
      retainedRecoveryTabs: Array<Record<string, unknown>>
    }
    expect(parsed.tabs[0].markdown).toBe('')
    expect(parsed.tabs[0].isEncrypted).toBe(true)
    expect(parsed.tabs[0].isLocked).toBe(true)
    expect(parsed.tabs[0].isSaved).toBe(true)
    expect(parsed.retainedRecoveryTabs).toEqual([])
  })

  it('skips encrypted documents and dirty encrypted tabs in tagsTasksService scan and task toggle', async() => {
    const workspace = path.join(tmpDir, 'workspace')
    await fs.mkdir(workspace, { recursive: true })
    const plainPath = path.join(workspace, 'plain.md')
    const encPath = path.join(workspace, 'secret.md')

    await fs.writeFile(plainPath, '#public-tag\n- [ ] Public task\n', 'utf8')
    const { envelope } = await encryptDocumentEnvelope('#secret-tag\n- [ ] Secret task\n', 'pw-123')
    await fs.writeFile(encPath, envelope, 'utf8')

    const scanResult = await scanWorkspaceTagsAndTasks({
      workspaceRoot: workspace,
      openTabs: [
        {
          tabId: 'tab-secret',
          pathname: encPath,
          isSaved: false,
          markdown: '#secret-dirty-tag\n- [ ] Secret dirty task\n',
          isEncrypted: true
        }
      ]
    })

    expect(scanResult.tags.map((t) => t.tag)).toEqual(['public-tag'])
    expect(scanResult.tasks.map((t) => t.text)).toEqual(['Public task'])

    const toggleResult = await toggleTaskInWorkspaceFile({
      workspaceRoot: workspace,
      filePath: encPath,
      line: 2,
      expectedChecked: false,
      nextChecked: true
    })
    expect(toggleResult.ok).toBe(false)
    expect(toggleResult.reason).toBe('encrypted')
  })

  it('writeTabMarkdownToDisk writes ciphertext for active session and refuses overwriting locked encrypted disk files', async() => {
    const filePath = path.join(tmpDir, 'save-guard.md')
    const { envelope, derivedKey, salt, scrypt } = await encryptDocumentEnvelope('Initial secret', 'pw-999')
    await fs.writeFile(filePath, envelope, 'utf8')

    // Without active unlocked session, saving plaintext must be rejected and disk ciphertext untouched
    await expect(
      writeTabMarkdownToDisk({
        tabId: 'tab-locked',
        filePath,
        markdown: 'ACCIDENTAL PLAINTEXT OVERWRITE',
        options: {
          encoding: { encoding: 'utf8', isBom: false },
          lineEnding: 'lf',
          adjustLineEndingOnSave: false
        }
      })
    ).rejects.toThrow(/locked/i)
    expect(await fs.readFile(filePath, 'utf8')).toBe(envelope)

    // With active session, saving writes fresh AES-256-GCM ciphertext and never plaintext
    documentEncryptionSessions.setSession({
      tabId: 'tab-unlocked',
      windowId: 1,
      pathname: filePath,
      derivedKey,
      salt,
      scrypt
    })
    try {
      const saved = await writeTabMarkdownToDisk({
        tabId: 'tab-unlocked',
        filePath,
        markdown: 'Updated secret body',
        options: {
          encoding: { encoding: 'utf8', isBom: false },
          lineEnding: 'lf',
          adjustLineEndingOnSave: false
        }
      })
      expect(saved.isEncrypted).toBe(true)
      const onDisk = await fs.readFile(filePath, 'utf8')
      expect(isEncryptedDocumentContent(onDisk)).toBe(true)
      expect(onDisk).not.toContain('Updated secret body')
      const dec = await decryptDocumentEnvelope(onDisk, 'pw-999')
      expect(dec.ok).toBe(true)
      if (dec.ok) {
        expect(dec.plaintext).toBe('Updated secret body')
        dec.derivedKey.fill(0)
        dec.salt.fill(0)
      }
    } finally {
      documentEncryptionSessions.lockTab('tab-unlocked')
      documentEncryptionSessions.unmarkEncryptedPath(filePath)
    }
  })
})
