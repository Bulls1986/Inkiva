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

/**
 * In-memory registry of unlocked encrypted document keys.
 * Keys live strictly as Buffers in main process memory and are zeroed with
 * `.fill(0)` whenever a tab locks, closes, removes encryption, or the app exits.
 */
export class EncryptedDocumentSessionStore {
  private readonly sessions = new Map<string, EncryptedTabSession>()
  private readonly encryptedPaths = new Set<string>()

  setSession(session: EncryptedTabSession): void {
    const existing = this.sessions.get(session.tabId)
    if (existing) {
      existing.derivedKey.fill(0)
      existing.salt.fill(0)
    }
    this.sessions.set(session.tabId, {
      ...session,
      pathname: path.resolve(session.pathname)
    })
    this.markEncryptedPath(session.pathname)
  }

  getSession(tabId: string): EncryptedTabSession | undefined {
    return this.sessions.get(tabId)
  }

  getSessionForWindow(tabId: string, windowId: number): EncryptedTabSession | undefined {
    const session = this.sessions.get(tabId)
    if (!session || session.windowId !== windowId) return undefined
    return session
  }

  findSessionTabIdByPath(filePath: string, windowId?: number): string | undefined {
    if (!filePath || this.sessions.size === 0) return undefined
    const targetKey = normalizePathKey(filePath)
    for (const [tabId, session] of this.sessions.entries()) {
      if (windowId !== undefined && session.windowId !== windowId) continue
      if (normalizePathKey(session.pathname) === targetKey) {
        return tabId
      }
    }
    return undefined
  }

  hasActiveSession(tabId: string): boolean {
    return this.sessions.has(tabId)
  }

  updatePathname(tabId: string, newPathname: string): void {
    const existing = this.sessions.get(tabId)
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

  encryptForTab(tabId: string, plaintextBytes: Buffer): string | null {
    const session = this.sessions.get(tabId)
    if (!session) return null
    return encryptWithDerivedKey(plaintextBytes, session.derivedKey, session.salt, session.scrypt)
  }

  decryptForTab(
    tabId: string,
    envelope: string
  ): { ok: true; plaintext: string; plaintextBytes: Buffer } | { ok: false; reason: string } {
    const session = this.sessions.get(tabId)
    if (!session) return { ok: false, reason: 'no-session' }
    return decryptWithDerivedKey(envelope, session.derivedKey)
  }

  lockTab(tabId: string): boolean {
    const existing = this.sessions.get(tabId)
    if (!existing) return false
    existing.derivedKey.fill(0)
    existing.salt.fill(0)
    this.sessions.delete(tabId)
    return true
  }

  clearWindowSessions(windowId: number): number {
    let cleared = 0
    for (const [tabId, session] of this.sessions.entries()) {
      if (session.windowId === windowId) {
        session.derivedKey.fill(0)
        session.salt.fill(0)
        this.sessions.delete(tabId)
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
