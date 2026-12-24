import { realpathSync } from 'node:fs'
import path from 'node:path'
import type { ScryptParams } from '@shared/encryption/documentEncryptionFormat'
import { encryptWithDerivedKey } from './documentEncryption'

export interface EncryptedTabSession {
  tabId: string
  windowId: number
  pathname: string
  derivedKey: Buffer
  salt: Buffer
  scrypt: ScryptParams
}

const normalizePathKey = (filePath: string): string => {
  let resolved = path.resolve(filePath)
  const trailing: string[] = []
  let current = resolved
  while (true) {
    try {
      const real = realpathSync(current)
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

    const resolveMovedTarget = (candidate: string): string | null => {
      const candidateKey = normalizePathKey(candidate)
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
      const nextPath = resolveMovedTarget(session.pathname)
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
  }
}

export const documentEncryptionSessions = new EncryptedDocumentSessionStore()
