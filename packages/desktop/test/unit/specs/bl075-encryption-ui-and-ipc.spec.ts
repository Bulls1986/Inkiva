import { readFileSync } from 'node:fs'
import path from 'node:path'
import { createPinia, setActivePinia } from 'pinia'
import { beforeEach, describe, expect, it, vi } from 'vitest'

import { useEditorStore } from '@/store/editor'

import {
  evaluatePasswordStrength,
  isEncryptedDocumentContent
} from '../../../src/shared/encryption/documentEncryptionFormat'
import {
  ENCRYPTION_CHANNELS,
  toPlainChangePasswordRequest,
  toPlainEncryptDocumentRequest,
  toPlainLockDocumentRequest,
  toPlainRemoveEncryptionRequest,
  toPlainUnlockDocumentRequest
} from '../../../src/shared/types/encryption'

const DESKTOP_ROOT = path.resolve(process.cwd())
const readDesktop = (rel: string): string =>
  readFileSync(path.resolve(DESKTOP_ROOT, rel), 'utf8').replace(/\r\n/g, '\n')

describe('BL-075 encryption IPC contracts, password strength, and UI wiring', () => {
  it('keeps encryption IPC normalizers structuredClone-safe and free of reactive wrappers', () => {
    const encryptReq = toPlainEncryptDocumentRequest({
      tabId: 'tab-1',
      pathname: '/notes/secret.md',
      filename: 'secret.md',
      markdown: '# Secret',
      password: 'strong-password-123',
      options: {
        encoding: { encoding: 'utf8', isBom: false },
        lineEnding: 'lf',
        adjustLineEndingOnSave: false,
        trimTrailingNewline: 1
      }
    })
    const unlockReq = toPlainUnlockDocumentRequest({
      tabId: 'tab-1',
      pathname: '/notes/secret.md',
      password: 'strong-password-123'
    })
    const changeReq = toPlainChangePasswordRequest({
      tabId: 'tab-1',
      pathname: '/notes/secret.md',
      currentPassword: 'old',
      newPassword: 'new-strong-password',
      markdown: '# Secret',
      options: {
        encoding: { encoding: 'utf8', isBom: false },
        lineEnding: 'lf',
        adjustLineEndingOnSave: false,
        trimTrailingNewline: 1
      }
    })
    const removeReq = toPlainRemoveEncryptionRequest({
      tabId: 'tab-1',
      pathname: '/notes/secret.md',
      currentPassword: 'new-strong-password',
      markdown: '# Secret',
      options: {
        encoding: { encoding: 'utf8', isBom: false },
        lineEnding: 'lf',
        adjustLineEndingOnSave: false,
        trimTrailingNewline: 1
      }
    })
    const lockReq = toPlainLockDocumentRequest({
      tabId: 'tab-1',
      pathname: '/notes/secret.md'
    })

    expect(() => structuredClone(encryptReq)).not.toThrow()
    expect(() => structuredClone(unlockReq)).not.toThrow()
    expect(() => structuredClone(changeReq)).not.toThrow()
    expect(() => structuredClone(removeReq)).not.toThrow()
    expect(() => structuredClone(lockReq)).not.toThrow()
    expect(Object.values(ENCRYPTION_CHANNELS).length).toBeGreaterThanOrEqual(5)
  })

  it('evaluates password strength and detects INKIVA-ENC-v1 envelopes', () => {
    expect(evaluatePasswordStrength('')).toBe('weak')
    expect(evaluatePasswordStrength('abc')).toBe('weak')
    expect(evaluatePasswordStrength('Abcdef12')).toBe('medium')
    expect(evaluatePasswordStrength('Correct!Horse99Battery')).toBe('strong')

    expect(isEncryptedDocumentContent('# Normal markdown')).toBe(false)
    expect(
      isEncryptedDocumentContent(
        '-----BEGIN INKIVA ENCRYPTED DOCUMENT-----\nVersion: INKIVA-ENC-v1\n\nabc\n-----END INKIVA ENCRYPTED DOCUMENT-----'
      )
    ).toBe(true)
  })

  it('wires EditorStatusBar lock pill with zero DOM when unencrypted and <=550px icon-only collapse', () => {
    const statusBar = readDesktop('src/renderer/src/components/statusBar/EditorStatusBar.vue')
    const modal = readDesktop('src/renderer/src/components/encryption/DocumentEncryptionModal.vue')
    const placeholder = readDesktop(
      'src/renderer/src/components/encryption/LockedDocumentPlaceholder.vue'
    )
    const editorWithTabs = readDesktop('src/renderer/src/components/editorWithTabs/index.vue')
    const fileMenu = readDesktop('src/main/menu/templates/file.ts')
    const commandsIndex = readDesktop('src/renderer/src/commands/index.ts')

    // Status bar badge: only rendered when encrypted & unlocked, hides text <=550px, never hides EOL
    expect(statusBar).toContain('data-testid="statusbar-encryption-pill"')
    expect(statusBar).toMatch(/v-if="showEncryptionPill"/)
    expect(statusBar).toMatch(/@media \(max-width:\s*550px\)[\s\S]*\.statusbar-encryption-label\s*\{\s*display:\s*none/)
    expect(statusBar).toContain('var(--color-important-soft)')
    expect(statusBar).toContain('var(--color-important-text)')

    // Modal & placeholder adhere to wave6-ui-spec & 0 new tokens (<InkModal> provides role=dialog & aria-modal)
    expect(modal).toContain('<InkModal')
    expect(modal).toContain('size="sm"')
    expect(modal).toContain('var(--color-accent-solid)')
    expect(modal).toContain('var(--color-warning-soft)')
    expect(modal).toContain('encryption.warningIrreversible')
    expect(placeholder).toContain('data-testid="locked-document-placeholder"')
    expect(editorWithTabs).toContain('locked-document-placeholder')

    // Menu & commands
    expect(fileMenu).toContain('encryptDocumentMenuItem')
    expect(fileMenu).toContain('lockDocumentMenuItem')
    expect(fileMenu).toContain('changePasswordMenuItem')
    expect(fileMenu).toContain('removeEncryptionMenuItem')
    expect(commandsIndex).toContain('file.encrypt-document')
    expect(commandsIndex).toContain('file.lock-document')
    expect(commandsIndex).toContain('file.change-document-password')
    expect(commandsIndex).toContain('file.remove-document-encryption')
  })

  it('keeps 10 locale files synchronized for encryption keys', () => {
    const en = JSON.parse(readDesktop('static/locales/en.json')) as {
      encryption?: Record<string, unknown>
      menu?: { file?: Record<string, unknown> }
    }
    expect(en.encryption).toBeDefined()
    expect(en.menu?.file?.encryptDocument).toBeDefined()
    expect(en.menu?.file?.lockDocument).toBeDefined()

    const codes = ['de', 'en', 'es', 'fr', 'ja', 'ko', 'pt', 'tr', 'zh-CN', 'zh-TW']
    const enKeys = Object.keys(en.encryption ?? {}).sort()
    for (const code of codes) {
      const loc = JSON.parse(readDesktop(`static/locales/${code}.json`)) as {
        encryption?: Record<string, unknown>
        menu?: { file?: Record<string, unknown> }
      }
      expect(Object.keys(loc.encryption ?? {}).sort()).toEqual(enKeys)
      expect(loc.menu?.file?.encryptDocument).toBeTypeOf('string')
      expect(loc.menu?.file?.lockDocument).toBeTypeOf('string')
      expect(loc.menu?.file?.changePassword).toBeTypeOf('string')
      expect(loc.menu?.file?.removeEncryption).toBeTypeOf('string')
    }
  })

  describe('editorStore encryption isolation and lock behavior', () => {
    beforeEach(() => {
      setActivePinia(createPinia())
      const w = globalThis as unknown as {
        window?: Record<string, unknown>
      }
      w.window ??= {}
      w.window.path ??= { sep: '/', dirname: (p: string) => path.dirname(p) }
      w.window.inkiva ??= { env: { windowId: 1 } }
      w.window.electron ??= {
        ipcRenderer: {
          send: vi.fn(),
          invoke: vi.fn(async() => true),
          on: vi.fn()
        }
      }
      w.window.documentEncryption = {
        lockDocument: vi.fn(async() => true)
      }
    })

    it('CREATE_BUFFERED_STATE strips encrypted plaintext and LOCK_ENCRYPTED_TAB wipes memory', async() => {
      const store = useEditorStore()
      store.NEW_TAB_WITH_CONTENT({
        markdownDocument: {
          filename: 'vault-note.md',
          pathname: '/notes/vault-note.md',
          markdown: '',
          isEncrypted: true,
          isLocked: true
        },
        selected: true
      })

      expect(store.currentFile?.isEncrypted).toBe(true)
      expect(store.currentFile?.isLocked).toBe(true)
      expect(store.currentFile?.markdown).toBe('')

      // Simulate unlocked state in memory
      if (store.currentFile) {
        store.currentFile.isLocked = false
        store.currentFile.markdown = 'DECRYPTED PLAINTEXT SECRET'
        store.currentFile.isSaved = true
      }

      const buffered = store.CREATE_BUFFERED_STATE()
      expect(buffered?.tabs[0]?.markdown).toBe('')
      expect(buffered?.tabs[0]?.isEncrypted).toBe(true)
      expect(buffered?.tabs[0]?.isLocked).toBe(true)

      const locked = await store.LOCK_ENCRYPTED_TAB(store.currentFile?.id)
      expect(locked).toBe(true)
      expect(store.currentFile?.isLocked).toBe(true)
      expect(store.currentFile?.markdown).toBe('')
      expect(store.currentFile?.history.stack).toEqual([])
    })
  })
})
