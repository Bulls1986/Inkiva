import { createHash } from 'node:crypto'
import fs, { promises as fsPromises } from 'node:fs'
import path from 'node:path'
import { app } from 'electron'
import { isEncryptedDocumentContent } from '@shared/encryption/documentEncryptionFormat'
import { isEncryptedFileOnDisk } from '../encryption/documentEncryption'
import type {
  InlineReviewBaselineSource,
  InlineReviewSidecarRecord,
  InlineReviewSidecarSaveInput,
  InlineReviewSidecarSaveResult,
  ReviewStorageMode
} from '@shared/types/inlineReview'
import { documentEncryptionSessions } from '../encryption/encryptionSessionStore'
import {
  createAtomicUserDataSidecarStore,
  type SidecarMetadataStore
} from './sidecarMetadataStore'

export const INLINE_REVIEW_STORE_NAMESPACE = 'inline-review-v1'
export const INLINE_REVIEW_MAX_ENTRIES = 200

const VALID_MODES = new Set<ReviewStorageMode>(['sidecar', 'critic-markup'])
const VALID_BASELINES = new Set<InlineReviewBaselineSource>([
  'git-head',
  'pre-ai',
  'history-snapshot',
  'external-file'
])

const sha256Hex = (content: string): string =>
  createHash('sha256').update(content, 'utf8').digest('hex')

const normalizeKeyForPlatform = (resolvedPath: string): string => {
  const parsed = path.parse(resolvedPath)
  const trimmed = resolvedPath === parsed.root ? resolvedPath : resolvedPath.replace(/[\\/]+$/, '')
  return process.platform === 'win32' ? trimmed.toLowerCase() : trimmed
}

export async function normalizeInlineReviewDocKey(pathname: string): Promise<string | null> {
  if (!pathname || typeof pathname !== 'string' || pathname.includes('\0')) return null
  const resolved = path.resolve(pathname)
  try {
    const real = await fsPromises.realpath(resolved)
    return normalizeKeyForPlatform(real)
  } catch {
    return normalizeKeyForPlatform(resolved)
  }
}

export function normalizeInlineReviewDocKeySync(pathname: string): string | null {
  if (!pathname || typeof pathname !== 'string' || pathname.includes('\0')) return null
  const resolved = path.resolve(pathname)
  try {
    const real = fs.realpathSync(resolved)
    return normalizeKeyForPlatform(real)
  } catch {
    return normalizeKeyForPlatform(resolved)
  }
}

const isValidInlineReviewRecord = (value: unknown): value is InlineReviewSidecarRecord => {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return false
  const rec = value as Record<string, unknown>
  if (rec.version !== 1) return false
  if (typeof rec.identity !== 'string' || !rec.identity) return false
  if (typeof rec.realpathHash !== 'string' || !rec.realpathHash) return false
  if (!VALID_MODES.has(rec.storageMode as ReviewStorageMode)) return false
  if (!VALID_BASELINES.has(rec.baselineSource as InlineReviewBaselineSource)) return false
  if (typeof rec.baselineLabel !== 'string') return false
  if (typeof rec.baselineSha256 !== 'string') return false
  if (typeof rec.baselineText !== 'string') return false
  if (!Array.isArray(rec.hunks) || !Array.isArray(rec.lockedRegions)) return false
  if (typeof rec.updatedAt !== 'number' || !Number.isFinite(rec.updatedAt)) return false
  return true
}

export interface InlineReviewSidecarStoreOptions {
  filePath?: string
  maxEntries?: number
  isEncryptedAndLocked?: (pathname: string) => boolean
  now?: () => number
}

export interface InlineReviewSidecarService {
  load(pathname: string): Promise<InlineReviewSidecarRecord | null>
  save(
    pathname: string,
    input: InlineReviewSidecarSaveInput
  ): Promise<InlineReviewSidecarSaveResult>
  clear(pathname: string): Promise<boolean>
}

export const createInlineReviewSidecarStore = (
  options: InlineReviewSidecarStoreOptions = {}
): InlineReviewSidecarService => {
  const filePath =
    options.filePath ??
    path.join(app.getPath('userData'), 'document-state', `${INLINE_REVIEW_STORE_NAMESPACE}.json`)
  const nowFn = options.now ?? (() => Date.now())
  const checkEncryptedPath =
    options.isEncryptedAndLocked ??
    ((targetPath: string) => documentEncryptionSessions.isEncryptedPath(targetPath))

  const isBlockedEncryptedTarget = async(key: string, pathname: string): Promise<boolean> => {
    if (checkEncryptedPath(key) || checkEncryptedPath(pathname)) {
      return true
    }
    return await isEncryptedFileOnDisk(key).catch(() => false)
  }

  const store: SidecarMetadataStore<InlineReviewSidecarRecord> = createAtomicUserDataSidecarStore({
    filePath,
    version: 1,
    maxEntries: options.maxEntries ?? INLINE_REVIEW_MAX_ENTRIES,
    validateEntry: isValidInlineReviewRecord,
    now: nowFn
  })

  return {
    async load(pathname: string): Promise<InlineReviewSidecarRecord | null> {
      const key = await normalizeInlineReviewDocKey(pathname)
      if (!key) return null
      if (await isBlockedEncryptedTarget(key, pathname)) {
        return null
      }
      return await store.get(key)
    },

    async save(
      pathname: string,
      input: InlineReviewSidecarSaveInput
    ): Promise<InlineReviewSidecarSaveResult> {
      const key = await normalizeInlineReviewDocKey(pathname)
      if (!key) {
        return { ok: false, code: 'INVALID_PATH', error: 'Invalid document pathname.' }
      }
      if (
        (await isBlockedEncryptedTarget(key, pathname)) ||
        isEncryptedDocumentContent(input.currentMarkdown) ||
        isEncryptedDocumentContent(input.baselineText)
      ) {
        return {
          ok: false,
          code: 'ENCRYPTED_GUARD',
          error: 'Inline review sidecar persistence is blocked for encrypted or locked documents.'
        }
      }

      const record: InlineReviewSidecarRecord = {
        version: 1,
        identity: key,
        realpathHash: sha256Hex(key),
        storageMode: input.storageMode,
        baselineSource: input.baselineSource,
        baselineLabel: input.baselineLabel,
        baselineSha256: sha256Hex(input.baselineText),
        baselineText: input.baselineText,
        hunks: input.hunks,
        lockedRegions: input.lockedRegions,
        updatedAt: nowFn()
      }

      try {
        await store.set(key, record)
        return { ok: true, record }
      } catch (error) {
        return {
          ok: false,
          code: 'IO_ERROR',
          error: error instanceof Error ? error.message : String(error)
        }
      }
    },

    async clear(pathname: string): Promise<boolean> {
      const key = await normalizeInlineReviewDocKey(pathname)
      if (!key) return false
      return await store.delete(key)
    }
  }
}

let sharedInlineReviewSidecarStore: InlineReviewSidecarService | null = null

export const getInlineReviewSidecarStore = (): InlineReviewSidecarService => {
  if (!sharedInlineReviewSidecarStore) {
    sharedInlineReviewSidecarStore = createInlineReviewSidecarStore()
  }
  return sharedInlineReviewSidecarStore
}
