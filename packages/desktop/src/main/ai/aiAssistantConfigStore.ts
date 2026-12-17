import path from 'node:path'
import { app, safeStorage } from 'electron'
import {
  DEFAULT_AI_TIMEOUT_MS,
  DEFAULT_OLLAMA_BASE_URL,
  DEFAULT_OLLAMA_MODEL,
  clampAiTimeoutMs,
  maskApiKey,
  normalizeAiBaseUrl
} from '@shared/ai/aiAssistantEngine'
import type {
  AiAssistantConfigInput,
  AiAssistantSanitizedConfig,
  AiEncryptionMode,
  AiProviderType
} from '@shared/types/aiAssistant'
import {
  createAtomicUserDataSidecarStore,
  type SidecarMetadataEntry,
  type SidecarMetadataStore
} from '../documentState/sidecarMetadataStore'

export const AI_ASSISTANT_STORE_NAMESPACE = 'ai-assistant'
const CONFIG_DOC_KEY = 'default'

export interface AiAssistantStoredEntry extends SidecarMetadataEntry {
  enabled: boolean
  provider: AiProviderType
  baseUrl: string
  model: string
  timeoutMs: number
  linkAuthorship: boolean
  apiKeyCiphertext: string | null
  apiKeyFallback: string | null
  encryptionMode: AiEncryptionMode
}

export interface AiSafeStorageAdapter {
  isEncryptionAvailable: () => boolean
  encryptString: (plainText: string) => Buffer
  decryptString: (encrypted: Buffer) => string
}

export interface AiAssistantRuntimeConfig extends AiAssistantSanitizedConfig {
  apiKey: string
}

export interface AiAssistantConfigStoreDeps {
  filePath?: string
  store?: SidecarMetadataStore<AiAssistantStoredEntry>
  safeStorage?: AiSafeStorageAdapter
  now?: () => number
}

const defaultSafeStorageAdapter = (): AiSafeStorageAdapter => ({
  isEncryptionAvailable: () => {
    try {
      return safeStorage.isEncryptionAvailable()
    } catch {
      return false
    }
  },
  encryptString: (plainText: string) => safeStorage.encryptString(plainText),
  decryptString: (encrypted: Buffer) => safeStorage.decryptString(encrypted)
})

const createDefaultEntry = (now: () => number): AiAssistantStoredEntry => ({
  enabled: false,
  provider: 'ollama',
  baseUrl: DEFAULT_OLLAMA_BASE_URL,
  model: DEFAULT_OLLAMA_MODEL,
  timeoutMs: DEFAULT_AI_TIMEOUT_MS,
  linkAuthorship: true,
  apiKeyCiphertext: null,
  apiKeyFallback: null,
  encryptionMode: 'none',
  updatedAt: now()
})

const isValidStoredEntry = (value: unknown): value is AiAssistantStoredEntry => {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return false
  const entry = value as Record<string, unknown>
  if (entry.provider !== 'ollama' && entry.provider !== 'openai-compatible') return false
  if (typeof entry.baseUrl !== 'string' || typeof entry.model !== 'string') return false
  if (typeof entry.enabled !== 'boolean') return false
  return true
}

const cloneEntry = (entry: AiAssistantStoredEntry): AiAssistantStoredEntry => ({
  ...entry
})

export const createAiAssistantConfigStore = (deps: AiAssistantConfigStoreDeps = {}) => {
  const now = deps.now ?? Date.now
  const storageAdapter = deps.safeStorage ?? defaultSafeStorageAdapter()
  const store =
    deps.store ??
    createAtomicUserDataSidecarStore<AiAssistantStoredEntry>({
      filePath: deps.filePath ?? path.join(app.getPath('userData'), `${AI_ASSISTANT_STORE_NAMESPACE}.json`),
      version: 1,
      maxEntries: 4,
      now,
      validateEntry: isValidStoredEntry,
      cloneEntry
    })

  const decryptApiKey = (entry: AiAssistantStoredEntry): string => {
    if (entry.encryptionMode === 'safeStorage' && entry.apiKeyCiphertext) {
      try {
        if (!storageAdapter.isEncryptionAvailable()) return ''
        const buf = Buffer.from(entry.apiKeyCiphertext, 'base64')
        return storageAdapter.decryptString(buf)
      } catch {
        return ''
      }
    }
    if (entry.encryptionMode === 'plain-fallback' && entry.apiKeyFallback) {
      return entry.apiKeyFallback
    }
    return ''
  }

  const toSanitized = (entry: AiAssistantStoredEntry): AiAssistantSanitizedConfig => {
    const rawKey = decryptApiKey(entry)
    return {
      enabled: entry.enabled,
      provider: entry.provider,
      baseUrl: entry.baseUrl,
      model: entry.model,
      timeoutMs: clampAiTimeoutMs(entry.timeoutMs),
      linkAuthorship: entry.linkAuthorship,
      hasApiKey: rawKey.length > 0,
      maskedApiKey: rawKey ? maskApiKey(rawKey) : '',
      encryptionMode: rawKey ? entry.encryptionMode : 'none'
    }
  }

  const loadEntry = async(): Promise<AiAssistantStoredEntry> => {
    const loaded = await store.get(CONFIG_DOC_KEY)
    return loaded ?? createDefaultEntry(now)
  }

  return {
    async getSanitizedConfig(): Promise<AiAssistantSanitizedConfig> {
      const entry = await loadEntry()
      return toSanitized(entry)
    },

    async getRuntimeConfig(): Promise<AiAssistantRuntimeConfig> {
      const entry = await loadEntry()
      const sanitized = toSanitized(entry)
      return {
        ...sanitized,
        apiKey: decryptApiKey(entry)
      }
    },

    async saveConfig(input: AiAssistantConfigInput): Promise<AiAssistantSanitizedConfig> {
      const existing = await loadEntry()
      const provider: AiProviderType =
        input.provider === 'openai-compatible' ? 'openai-compatible' : 'ollama'
      const baseUrl = normalizeAiBaseUrl(provider, input.baseUrl)
      const model =
        typeof input.model === 'string' && input.model.trim().length > 0
          ? input.model.trim()
          : existing.model || DEFAULT_OLLAMA_MODEL

      let apiKeyCiphertext = existing.apiKeyCiphertext
      let apiKeyFallback = existing.apiKeyFallback
      let encryptionMode: AiEncryptionMode = existing.encryptionMode

      if (input.clearApiKey === true) {
        apiKeyCiphertext = null
        apiKeyFallback = null
        encryptionMode = 'none'
      } else if (typeof input.apiKey === 'string' && input.apiKey.trim().length > 0) {
        const cleanKey = input.apiKey.trim()
        if (storageAdapter.isEncryptionAvailable()) {
          try {
            apiKeyCiphertext = storageAdapter.encryptString(cleanKey).toString('base64')
            apiKeyFallback = null
            encryptionMode = 'safeStorage'
          } catch {
            apiKeyCiphertext = null
            apiKeyFallback = cleanKey
            encryptionMode = 'plain-fallback'
          }
        } else {
          apiKeyCiphertext = null
          apiKeyFallback = cleanKey
          encryptionMode = 'plain-fallback'
        }
      }

      const nextEntry: AiAssistantStoredEntry = {
        enabled: typeof input.enabled === 'boolean' ? input.enabled : existing.enabled,
        provider,
        baseUrl,
        model,
        timeoutMs: clampAiTimeoutMs(input.timeoutMs ?? existing.timeoutMs),
        linkAuthorship:
          typeof input.linkAuthorship === 'boolean'
            ? input.linkAuthorship
            : existing.linkAuthorship,
        apiKeyCiphertext,
        apiKeyFallback,
        encryptionMode,
        updatedAt: now()
      }

      await store.set(CONFIG_DOC_KEY, nextEntry)
      return toSanitized(nextEntry)
    }
  }
}

export type AiAssistantConfigStore = ReturnType<typeof createAiAssistantConfigStore>

let sharedConfigStore: AiAssistantConfigStore | null = null

export const getAiAssistantConfigStore = (): AiAssistantConfigStore => {
  if (!sharedConfigStore) {
    sharedConfigStore = createAiAssistantConfigStore()
  }
  return sharedConfigStore
}
