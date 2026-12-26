import { realpathSync } from 'node:fs'
import path from 'node:path'
import type { ScryptParams } from '@shared/encryption/documentEncryptionFormat'
import { decryptWithDerivedKey, encryptWithDerivedKey } from './documentEncryption'

export interface EncryptedTabSession {
  tabId: string
  windowId: number
  pathname: string
  derivedKey: Buffer
  salt: Buffer
  scrypt: ScryptParams
}

const MAX_REALPATH_WALK_DEPTH = 32
const MAX_REALPATH_CACHE_ENTRIES = 256
const realpathCache = new Map<string, string>()

const cachedRealpathSync = (dirPath: string): string => {
  const cached = realpathCache.get(dirPath)
  if (cached !== undefined) return cached
  const real = realpathSync(dirPath)
  if (realpathCache.size >= MAX_REALPATH_CACHE_ENTRIES) {
    const firstKey = realpathCache.keys().next().value
    if (firstKey !== undefined) realpathCache.delete(firstKey)
  }
  realpathCache.set(dirPath, real)
  return real
}

const normalizePathKey = (filePath: string): string => {
  let resolved = path.resolve(filePath)
  const trailing: string[] = []
  let current = resolved
  for (let depth = 0; depth < MAX_REALPATH_WALK_DEPTH; depth += 1) {
    try {
      // Resolve the leaf directly so symlink swaps are never stale; cache ancestor directories.
      const real = depth === 0 ? realpathSync(current) : cachedRealpathSync(current)
      resolved = trailing.length === 0 ? real : path.join(real, ...trailing.reverse())
      break
    } catch {
      const parent = path.dirname(current)
      if (parent === current) break
      trailing.push(path.basename(current))
      current = parent
    }
  }
  return process.platform === 'win32' ? resolved.toLowerCase() : resolved
}

const makeSessionKey = (windowId: number, tabId: string): string => `${windowId}\0${tabId}`

/**
 * In-memory registry of unlocked encrypted document keys.
 * Keys live strictly as Buffers in main process memory, keyed by
 * `(windowId, tabId)` so identical tab IDs (e.g. `mt-0`) across windows never
 * overwrite or zero one another. Keys are zeroed with `.fill(0)` whenever a
 * tab locks, closes, removes encryption, or the app exits.
 */
export class EncryptedDocumentSessionStore {
  private readonly sessions = new Map<string, EncryptedTabSession>()
  private readonly encryptedPaths = new Set<string>()

  private _resolveKey(tabId: string, windowId?: number): string | undefined {
    if (windowId !== undefined) {
      const key = makeSessionKey(windowId, tabId)
      return this.sessions.has(key) ? key : undefined
    }
    let matchedKey: string | undefined
    for (const [key, session] of this.sessions.entries()) {
      if (session.tabId !== tabId) continue
      if (matchedKey !== undefined) {
        // Ambiguous tabId across multiple windows: fail closed instead of picking the wrong key.
        return undefined
      }
      matchedKey = key
    }
    return matchedKey
  }

  setSession(session: EncryptedTabSession): void {
    const key = makeSessionKey(session.windowId, session.tabId)
    const existing = this.sessions.get(key)
    if (existing) {
      existing.derivedKey.fill(0)
      existing.salt.fill(0)
    }
    this.sessions.set(key, {
      ...session,
      pathname: path.resolve(session.pathname)
    })
    this.markEncryptedPath(session.pathname)
  }

  getSession(tabId: string, windowId?: number): EncryptedTabSession | undefined {
    const key = this._resolveKey(tabId, windowId)
    return key !== undefined ? this.sessions.get(key) : undefined
  }

  getSessionForWindow(tabId: string, windowId: number): EncryptedTabSession | undefined {
    return this.sessions.get(makeSessionKey(windowId, tabId))
  }

  findSessionTabIdByPath(filePath: string, windowId?: number): string | undefined {
    if (!filePath || this.sessions.size === 0) return undefined
    const targetKey = normalizePathKey(filePath)
    for (const session of this.sessions.values()) {
      if (windowId !== undefined && session.windowId !== windowId) continue
      if (normalizePathKey(session.pathname) === targetKey) {
        return session.tabId
      }
    }
    return undefined
  }

  hasActiveSession(tabId: string, windowId?: number): boolean {
    if (windowId !== undefined) {
      return this.sessions.has(makeSessionKey(windowId, tabId))
    }
    // Fail closed for read-only security checks that don't carry a windowId.
    for (const session of this.sessions.values()) {
      if (session.tabId === tabId) return true
    }
    return false
  }

  updatePathname(tabId: string, newPathname: string, windowId?: number): void {
    const key = this._resolveKey(tabId, windowId)
    const existing = key !== undefined ? this.sessions.get(key) : undefined
    if (!existing) return
    existing.pathname = path.resolve(newPathname)
    this.markEncryptedPath(newPathname)
  }

  movePath(fromPath: string, toPath: string, isDirectory = false): boolean {
    if (!fromPath || !toPath || (this.sessions.size === 0 && this.encryptedPaths.size === 0)) {
      return false
    }
    const fromResolved = path.resolve(fromPath)
    const toResolved = path.resolve(toPath)
    const fromKey = normalizePathKey(fromResolved)

    const resolveMovedTarget = (candidateKey: string): string | null => {
      if (candidateKey === fromKey) {
        return toResolved
      }
      if (!isDirectory) return null
      const rel = path.relative(fromKey, candidateKey)
      if (!rel || rel === '..' || rel.startsWith(`..${path.sep}`) || path.isAbsolute(rel)) {
        return null
      }
      return path.join(toResolved, rel)
    }

    let moved = false
    const updatedEncryptedPaths = new Set<string>()
    for (const session of this.sessions.values()) {
      const nextPath = resolveMovedTarget(normalizePathKey(session.pathname))
      if (nextPath) {
        session.pathname = nextPath
        updatedEncryptedPaths.add(normalizePathKey(nextPath))
        moved = true
      }
    }

    for (const existingKey of this.encryptedPaths) {
      const nextPath = resolveMovedTarget(existingKey)
      if (nextPath) {
        updatedEncryptedPaths.add(normalizePathKey(nextPath))
        moved = true
      } else {
        updatedEncryptedPaths.add(existingKey)
      }
    }

    if (!moved) return false
    realpathCache.clear()
    this.encryptedPaths.clear()
    for (const nextKey of updatedEncryptedPaths) {
      this.encryptedPaths.add(nextKey)
    }
    return true
  }

  markEncryptedPath(filePath: string): void {
    if (!filePath) return
    this.encryptedPaths.add(normalizePathKey(filePath))
  }

  unmarkEncryptedPath(filePath: string): void {
    if (!filePath) return
    this.encryptedPaths.delete(normalizePathKey(filePath))
  }

  isEncryptedPath(filePath: string | null | undefined): boolean {
    if (!filePath || typeof filePath !== 'string' || this.encryptedPaths.size === 0) return false
    return this.encryptedPaths.has(normalizePathKey(filePath))
  }

  encryptForTab(tabId: string, plaintextBytes: Buffer, windowId?: number): string | null {
    const key = this._resolveKey(tabId, windowId)
    const session = key !== undefined ? this.sessions.get(key) : undefined
    if (!session) return null
    return encryptWithDerivedKey(plaintextBytes, session.derivedKey, session.salt, session.scrypt)
  }

  decryptForTab(
    tabId: string,
    envelope: string,
    windowId?: number
  ): { ok: true; plaintext: string; plaintextBytes: Buffer } | { ok: false; reason: string } {
    const key = this._resolveKey(tabId, windowId)
    const session = key !== undefined ? this.sessions.get(key) : undefined
    if (!session) return { ok: false, reason: 'no-session' }
    return decryptWithDerivedKey(envelope, session.derivedKey)
  }

  lockTab(tabId: string, windowId?: number): boolean {
    const key = this._resolveKey(tabId, windowId)
    const existing = key !== undefined ? this.sessions.get(key) : undefined
    if (!existing || key === undefined) return false
    existing.derivedKey.fill(0)
    existing.salt.fill(0)
    this.sessions.delete(key)
    return true
  }

  clearWindowSessions(windowId: number): number {
    let cleared = 0
    for (const [key, session] of this.sessions.entries()) {
      if (session.windowId === windowId) {
        session.derivedKey.fill(0)
        session.salt.fill(0)
        this.sessions.delete(key)
        cleared += 1
      }
    }
    return cleared
  }

  clearAll(): void {
    for (const session of this.sessions.values()) {
      session.derivedKey.fill(0)
      session.salt.fill(0)
    }
    this.sessions.clear()
    this.encryptedPaths.clear()
    realpathCache.clear()
  }
}

export const documentEncryptionSessions = new EncryptedDocumentSessionStore()
