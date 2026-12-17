import fs from 'node:fs/promises'
import path from 'node:path'
import type { TrustedHookDirEntry } from '@shared/types/preflightExt'
import {
  createAtomicUserDataSidecarStore,
  type SidecarMetadataStore
} from '../documentState/sidecarMetadataStore'

export const HOOK_TRUST_STORE_FILENAME = 'hook-trusted-dirs-v1.json'

export interface TrustedHookDirRecord extends TrustedHookDirEntry {
  updatedAt: number
}

const isValidTrustedDirRecord = (value: unknown): value is TrustedHookDirRecord => {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return false
  const rec = value as Record<string, unknown>
  return (
    typeof rec.realPath === 'string' &&
    rec.realPath.length > 0 &&
    typeof rec.trustedAt === 'number' &&
    Number.isFinite(rec.trustedAt) &&
    typeof rec.updatedAt === 'number' &&
    Number.isFinite(rec.updatedAt)
  )
}

const cloneTrustedDirRecord = (entry: TrustedHookDirRecord): TrustedHookDirRecord => ({
  realPath: entry.realPath,
  trustedAt: entry.trustedAt,
  updatedAt: entry.updatedAt
})

async function canonicalizeDirectory(dirPath: string): Promise<string | null> {
  if (!dirPath || typeof dirPath !== 'string' || dirPath.includes('\0')) return null
  try {
    const real = await fs.realpath(dirPath)
    const stat = await fs.stat(real)
    if (!stat.isDirectory()) return null
    return process.platform === 'win32' ? real.toLowerCase() : real
  } catch {
    return null
  }
}

export interface HookTrustStoreDeps {
  store: SidecarMetadataStore<TrustedHookDirRecord>
  now?: () => number
}

export const createHookTrustStore = (deps: HookTrustStoreDeps) => {
  const now = deps.now ?? Date.now

  return {
    async isWorkspaceTrusted(workspaceRoot: string | null | undefined): Promise<boolean> {
      if (!workspaceRoot) return false
      const key = await canonicalizeDirectory(workspaceRoot)
      if (!key) return false
      const existing = await deps.store.get(key)
      return existing !== null
    },

    async trustWorkspace(
      workspaceRoot: string | null | undefined
    ): Promise<{ ok: boolean; entry?: TrustedHookDirEntry; error?: string }> {
      if (!workspaceRoot) {
        return { ok: false, error: 'Missing workspace path' }
      }
      const key = await canonicalizeDirectory(workspaceRoot)
      if (!key) {
        return { ok: false, error: 'Directory does not exist or is not accessible' }
      }
      const ts = now()
      const record: TrustedHookDirRecord = {
        realPath: key,
        trustedAt: ts,
        updatedAt: ts
      }
      await deps.store.set(key, record)
      return {
        ok: true,
        entry: { realPath: record.realPath, trustedAt: record.trustedAt }
      }
    },

    async revokeWorkspace(workspaceRoot: string | null | undefined): Promise<boolean> {
      if (!workspaceRoot) return false
      const key = await canonicalizeDirectory(workspaceRoot)
      if (!key) {
        return await deps.store.delete(path.resolve(workspaceRoot))
      }
      return await deps.store.delete(key)
    },

    async listTrustedWorkspaces(): Promise<TrustedHookDirEntry[]> {
      const out: TrustedHookDirEntry[] = []
      await deps.store.mutate((documents) => {
        for (const rec of documents.values()) {
          out.push({ realPath: rec.realPath, trustedAt: rec.trustedAt })
        }
        return false
      })
      return out
    }
  }
}

export type HookTrustStore = ReturnType<typeof createHookTrustStore>

let defaultTrustStore: HookTrustStore | null = null

export const getHookTrustStore = (): HookTrustStore => {
  if (!defaultTrustStore) {
    // Lazy require avoids loading Electron binary during Vitest unit tests
    // eslint-disable-next-line @typescript-eslint/no-require-imports
    const electron = require('electron') as { app: { getPath: (name: string) => string } }
    const filePath = path.join(electron.app.getPath('userData'), 'sidecar', HOOK_TRUST_STORE_FILENAME)
    const store = createAtomicUserDataSidecarStore<TrustedHookDirRecord>({
      filePath,
      version: 1,
      maxEntries: 500,
      validateEntry: isValidTrustedDirRecord,
      cloneEntry: cloneTrustedDirRecord
    })
    defaultTrustStore = createHookTrustStore({ store })
  }
  return defaultTrustStore
}
