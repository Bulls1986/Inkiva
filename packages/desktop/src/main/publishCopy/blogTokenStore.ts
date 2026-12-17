import fsPromises from 'node:fs/promises'
import path from 'node:path'
import { app, safeStorage } from 'electron'
import writeFileAtomic from 'write-file-atomic'
import type {
  BlogPublishPlatform,
  BlogTokenSaveResult,
  BlogTokenStatus
} from '@shared/types/publishCopy'

export interface SafeStorageAdapter {
  isAsyncEncryptionAvailable?: () => Promise<boolean>
  isEncryptionAvailable?: () => boolean
  encryptStringAsync?: (plainText: string) => Promise<Buffer>
  encryptString?: (plainText: string) => Buffer
  decryptStringAsync?: (encrypted: Buffer) => Promise<{ shouldReEncrypt: boolean; result: string }>
  decryptString?: (encrypted: Buffer) => string
  getSelectedStorageBackend?: () => string
}

interface StoredTokenEntry {
  scheme: 'safeStorage'
  ciphertextBase64: string
  maskedHint: string
  storageBackend: string
  updatedAt: number
}

interface StoredTokenFile {
  version: 1
  tokens: Partial<Record<BlogPublishPlatform, StoredTokenEntry>>
}

const TOKEN_FILENAME = 'blog-publish-tokens-v1.json'
const VALID_PLATFORMS = new Set<BlogPublishPlatform>([
  'ghost',
  'devto',
  'hashnode',
  'github-gist'
])

export function formatMaskedTokenHint(token: string): string {
  const trimmed = token.trim()
  if (trimmed.length <= 4) {
    return '••••'
  }
  return `••••${trimmed.slice(-4)}`
}

function getStorageBackend(adapter: SafeStorageAdapter): string {
  try {
    return adapter.getSelectedStorageBackend?.() || process.platform
  } catch {
    return process.platform
  }
}

async function checkEncryptionAvailable(adapter: SafeStorageAdapter): Promise<boolean> {
  if (typeof adapter.isAsyncEncryptionAvailable === 'function') {
    return Boolean(await adapter.isAsyncEncryptionAvailable())
  }
  if (typeof adapter.isEncryptionAvailable === 'function') {
    return Boolean(adapter.isEncryptionAvailable())
  }
  return false
}

async function encryptToken(adapter: SafeStorageAdapter, plain: string): Promise<Buffer> {
  if (typeof adapter.encryptStringAsync === 'function') {
    return await adapter.encryptStringAsync(plain)
  }
  if (typeof adapter.encryptString === 'function') {
    return adapter.encryptString(plain)
  }
  throw new Error('No safeStorage encryption primitive available')
}

async function decryptToken(
  adapter: SafeStorageAdapter,
  encrypted: Buffer
): Promise<{ result: string; shouldReEncrypt: boolean }> {
  if (typeof adapter.decryptStringAsync === 'function') {
    return await adapter.decryptStringAsync(encrypted)
  }
  if (typeof adapter.decryptString === 'function') {
    return { result: adapter.decryptString(encrypted), shouldReEncrypt: false }
  }
  throw new Error('No safeStorage decryption primitive available')
}

export interface BlogTokenStoreDeps {
  filePath?: string
  safeStorage?: SafeStorageAdapter
}

export function createBlogTokenStore(deps: BlogTokenStoreDeps = {}) {
  const adapter: SafeStorageAdapter = deps.safeStorage ?? safeStorage
  const resolvePath = (): string =>
    deps.filePath ?? path.join(app.getPath('userData'), TOKEN_FILENAME)

  let queue: Promise<unknown> = Promise.resolve()
  const serialized = <T>(op: () => Promise<T>): Promise<T> => {
    const next = queue.then(op, op)
    queue = next.catch(() => undefined)
    return next
  }

  const readStoreFile = async(): Promise<StoredTokenFile> => {
    const targetPath = resolvePath()
    try {
      const raw = await fsPromises.readFile(targetPath, 'utf8')
      const parsed = JSON.parse(raw) as StoredTokenFile
      if (parsed && parsed.version === 1 && parsed.tokens && typeof parsed.tokens === 'object') {
        return { version: 1, tokens: { ...parsed.tokens } }
      }
    } catch {
      // Fresh or absent file
    }
    return { version: 1, tokens: {} }
  }

  const writeStoreFile = async(data: StoredTokenFile): Promise<void> => {
    const targetPath = resolvePath()
    await fsPromises.mkdir(path.dirname(targetPath), { recursive: true })
    await writeFileAtomic(targetPath, `${JSON.stringify(data, null, 2)}\n`, {
      encoding: 'utf8',
      mode: 0o600
    })
  }

  return {
    async saveToken(
      platform: BlogPublishPlatform,
      rawToken: string
    ): Promise<BlogTokenSaveResult> {
      if (!VALID_PLATFORMS.has(platform)) {
        return {
          ok: false,
          encryptedWithSafeStorage: false,
          storageBackend: getStorageBackend(adapter),
          code: 'INVALID_TOKEN',
          error: 'Unsupported blog publish platform.'
        }
      }
      const token = typeof rawToken === 'string' ? rawToken.trim() : ''
      if (!token) {
        return {
          ok: false,
          encryptedWithSafeStorage: false,
          storageBackend: getStorageBackend(adapter),
          code: 'INVALID_TOKEN',
          error: 'Token must not be empty.'
        }
      }

      const available = await checkEncryptionAvailable(adapter).catch(() => false)
      const storageBackend = getStorageBackend(adapter)
      if (!available) {
        // Hard privacy rule: never persist plaintext tokens when OS keystore encryption is unavailable.
        return {
          ok: false,
          encryptedWithSafeStorage: false,
          storageBackend,
          code: 'SAFE_STORAGE_UNAVAILABLE',
          error: 'System keychain / safeStorage encryption is unavailable; plaintext token persistence is blocked.'
        }
      }

      return await serialized(async() => {
        try {
          const encrypted = await encryptToken(adapter, token)
          const data = await readStoreFile()
          const maskedHint = formatMaskedTokenHint(token)
          data.tokens[platform] = {
            scheme: 'safeStorage',
            ciphertextBase64: encrypted.toString('base64'),
            maskedHint,
            storageBackend,
            updatedAt: Date.now()
          }
          await writeStoreFile(data)
          return {
            ok: true,
            encryptedWithSafeStorage: true,
            storageBackend,
            maskedHint
          }
        } catch {
          return {
            ok: false,
            encryptedWithSafeStorage: false,
            storageBackend,
            code: 'WRITE_FAILED',
            error: 'Failed to encrypt and store blog publishing token.'
          }
        }
      })
    },

    async clearToken(platform: BlogPublishPlatform): Promise<{ ok: boolean }> {
      if (!VALID_PLATFORMS.has(platform)) return { ok: false }
      return await serialized(async() => {
        const data = await readStoreFile()
        if (data.tokens[platform]) {
          delete data.tokens[platform]
          await writeStoreFile(data)
        }
        return { ok: true }
      })
    },

    async getTokenStatus(platform: BlogPublishPlatform): Promise<BlogTokenStatus> {
      const storageBackend = getStorageBackend(adapter)
      const available = await checkEncryptionAvailable(adapter).catch(() => false)
      if (!VALID_PLATFORMS.has(platform)) {
        return { configured: false, encryptedWithSafeStorage: available, storageBackend }
      }
      const data = await readStoreFile()
      const entry = data.tokens[platform]
      if (!entry || !entry.ciphertextBase64) {
        return { configured: false, encryptedWithSafeStorage: available, storageBackend }
      }
      return {
        configured: true,
        encryptedWithSafeStorage: available && entry.scheme === 'safeStorage',
        storageBackend: entry.storageBackend || storageBackend,
        maskedHint: entry.maskedHint
      }
    },

    async readToken(platform: BlogPublishPlatform): Promise<string | null> {
      if (!VALID_PLATFORMS.has(platform)) return null
      const available = await checkEncryptionAvailable(adapter).catch(() => false)
      if (!available) return null

      const data = await readStoreFile()
      const entry = data.tokens[platform]
      if (!entry || entry.scheme !== 'safeStorage' || !entry.ciphertextBase64) {
        return null
      }

      try {
        const encrypted = Buffer.from(entry.ciphertextBase64, 'base64')
        const decrypted = await decryptToken(adapter, encrypted)
        if (decrypted.shouldReEncrypt && decrypted.result) {
          await this.saveToken(platform, decrypted.result)
        }
        return decrypted.result || null
      } catch {
        return null
      }
    }
  }
}

let singleton: ReturnType<typeof createBlogTokenStore> | null = null

export const getBlogTokenStore = (): ReturnType<typeof createBlogTokenStore> => {
  if (!singleton) {
    singleton = createBlogTokenStore()
  }
  return singleton
}
