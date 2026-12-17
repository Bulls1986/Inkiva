import fs, { promises as fsPromises } from 'node:fs'
import path from 'node:path'
import { app } from 'electron'
import writeFileAtomic from 'write-file-atomic'
import type {
  AuthorshipReportFormat,
  AuthorshipSaveInput,
  AuthorshipSegment,
  AuthorshipSidecarRecord,
  AuthorshipSource
} from '@shared/types/authorship'
import { computeAuthorshipSummary } from '@shared/authorship/authorshipEngine'
import { documentEncryptionSessions } from '../encryption/encryptionSessionStore'
import {
  createAtomicUserDataSidecarStore,
  type SidecarMetadataStore
} from './sidecarMetadataStore'

export const AUTHORSHIP_STORE_NAMESPACE = 'authorship-v1'
export const AUTHORSHIP_MAX_ENTRIES = 200
export const AUTHORSHIP_COMPANION_FILENAME = '.inkiva-authorship.json'

const VALID_SOURCES = new Set<AuthorshipSource>(['human', 'paste', 'ai'])

const normalizeKeyForPlatform = (resolvedPath: string): string => {
  const parsed = path.parse(resolvedPath)
  const trimmed = resolvedPath === parsed.root ? resolvedPath : resolvedPath.replace(/[\\/]+$/, '')
  return process.platform === 'win32' ? trimmed.toLowerCase() : trimmed
}

export async function normalizeAuthorshipDocKey(pathname: string): Promise<string | null> {
  if (!pathname || typeof pathname !== 'string' || pathname.includes('\0')) return null
  const resolved = path.resolve(pathname)
  try {
    const real = await fsPromises.realpath(resolved)
    return normalizeKeyForPlatform(real)
  } catch {
    return normalizeKeyForPlatform(resolved)
  }
}

export function normalizeAuthorshipDocKeySync(pathname: string): string | null {
  if (!pathname || typeof pathname !== 'string' || pathname.includes('\0')) return null
  const resolved = path.resolve(pathname)
  try {
    const real = fs.realpathSync(resolved)
    return normalizeKeyForPlatform(real)
  } catch {
    return normalizeKeyForPlatform(resolved)
  }
}

const isValidSegment = (value: unknown): value is AuthorshipSegment => {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return false
  const record = value as Record<string, unknown>
  if (typeof record.id !== 'string' || record.id.length === 0) return false
  if (typeof record.source !== 'string' || !VALID_SOURCES.has(record.source as AuthorshipSource)) {
    return false
  }
  if (typeof record.startLine !== 'number' || !Number.isInteger(record.startLine) || record.startLine < 1) {
    return false
  }
  if (typeof record.endLine !== 'number' || !Number.isInteger(record.endLine) || record.endLine < record.startLine) {
    return false
  }
  if (typeof record.charCount !== 'number' || !Number.isFinite(record.charCount) || record.charCount < 0) {
    return false
  }
  if (!Array.isArray(record.lineHashes) || !record.lineHashes.every((h) => typeof h === 'string')) {
    return false
  }
  if (typeof record.updatedAt !== 'number' || !Number.isFinite(record.updatedAt)) {
    return false
  }
  if (record.note !== undefined && typeof record.note !== 'string') {
    return false
  }
  return true
}

export const isValidAuthorshipRecord = (value: unknown): value is AuthorshipSidecarRecord => {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return false
  const record = value as Record<string, unknown>
  if (typeof record.updatedAt !== 'number' || !Number.isFinite(record.updatedAt)) return false
  if (record.companionEnabled !== undefined && typeof record.companionEnabled !== 'boolean') {
    return false
  }
  if (!Array.isArray(record.segments) || !record.segments.every(isValidSegment)) {
    return false
  }
  return true
}

const sanitizeSegments = (segments: readonly AuthorshipSegment[]): AuthorshipSegment[] => {
  return segments
    .filter((seg) => isValidSegment(seg))
    .map((seg) => ({
      id: seg.id,
      source: seg.source,
      startLine: seg.startLine,
      endLine: seg.endLine,
      charCount: seg.charCount,
      lineHashes: [...seg.lineHashes],
      updatedAt: seg.updatedAt,
      ...(seg.note ? { note: seg.note } : {})
    }))
}

interface CompanionFilePayload {
  version: 1
  documents: Record<string, AuthorshipSidecarRecord>
}

const readCompanionRecord = async(docPath: string): Promise<AuthorshipSidecarRecord | null> => {
  const dir = path.dirname(docPath)
  const fileName = path.basename(docPath)
  const companionPath = path.join(dir, AUTHORSHIP_COMPANION_FILENAME)
  try {
    const raw = await fsPromises.readFile(companionPath, 'utf8')
    const parsed = JSON.parse(raw) as CompanionFilePayload
    if (!parsed || typeof parsed !== 'object' || !parsed.documents) return null
    const candidate = parsed.documents[fileName]
    return isValidAuthorshipRecord(candidate) ? candidate : null
  } catch {
    return null
  }
}

const writeCompanionRecord = async(
  docPath: string,
  record: AuthorshipSidecarRecord
): Promise<void> => {
  const dir = path.dirname(docPath)
  const fileName = path.basename(docPath)
  const companionPath = path.join(dir, AUTHORSHIP_COMPANION_FILENAME)
  let payload: CompanionFilePayload = { version: 1, documents: {} }
  try {
    const raw = await fsPromises.readFile(companionPath, 'utf8')
    const parsed = JSON.parse(raw) as CompanionFilePayload
    if (parsed && typeof parsed === 'object' && parsed.documents && typeof parsed.documents === 'object') {
      payload = { version: 1, documents: { ...parsed.documents } }
    }
  } catch {
    // Fresh companion file
  }
  payload.documents[fileName] = record
  await writeFileAtomic(companionPath, `${JSON.stringify(payload, null, 2)}\n`, { encoding: 'utf8' })
}

const removeCompanionRecord = async(docPath: string): Promise<void> => {
  const dir = path.dirname(docPath)
  const fileName = path.basename(docPath)
  const companionPath = path.join(dir, AUTHORSHIP_COMPANION_FILENAME)
  try {
    const raw = await fsPromises.readFile(companionPath, 'utf8')
    const parsed = JSON.parse(raw) as CompanionFilePayload
    if (!parsed?.documents || !(fileName in parsed.documents)) return
    delete parsed.documents[fileName]
    if (Object.keys(parsed.documents).length === 0) {
      await fsPromises.unlink(companionPath).catch(() => undefined)
    } else {
      await writeFileAtomic(companionPath, `${JSON.stringify(parsed, null, 2)}\n`, { encoding: 'utf8' })
    }
  } catch {
    // Companion file absent
  }
}

export interface AuthorshipStoreDeps {
  store: SidecarMetadataStore<AuthorshipSidecarRecord>
  now?: () => number
}

export function createAuthorshipStore(deps: AuthorshipStoreDeps) {
  const { store, now = () => Date.now() } = deps

  return {
    async load(pathname: string | null | undefined): Promise<AuthorshipSidecarRecord | null> {
      if (!pathname) return null
      const key = await normalizeAuthorshipDocKey(pathname)
      if (!key || documentEncryptionSessions.isEncryptedPath(key)) return null
      const existing = await store.get(key)
      if (existing) {
        return {
          segments: sanitizeSegments(existing.segments),
          companionEnabled: Boolean(existing.companionEnabled),
          updatedAt: existing.updatedAt
        }
      }
      // Fallback to companion file only if present on disk and not yet in sidecar.
      const companion = await readCompanionRecord(key)
      if (companion) {
        return {
          segments: sanitizeSegments(companion.segments),
          companionEnabled: true,
          updatedAt: companion.updatedAt
        }
      }
      return null
    },

    async save(
      pathname: string | null | undefined,
      input: AuthorshipSaveInput
    ): Promise<AuthorshipSidecarRecord | null> {
      if (!pathname) return null
      const key = await normalizeAuthorshipDocKey(pathname)
      if (!key || documentEncryptionSessions.isEncryptedPath(key)) return null
      const companionEnabled = Boolean(input?.companionEnabled)
      const entry: AuthorshipSidecarRecord = {
        segments: sanitizeSegments(input?.segments ?? []),
        companionEnabled,
        updatedAt: now()
      }
      await store.set(key, entry)
      if (companionEnabled) {
        await writeCompanionRecord(key, entry)
      }
      return entry
    },

    saveSync(pathname: string | null | undefined, input: AuthorshipSaveInput): boolean {
      if (!pathname) return false
      const key = normalizeAuthorshipDocKeySync(pathname)
      if (!key || documentEncryptionSessions.isEncryptedPath(key)) return false
      const entry: AuthorshipSidecarRecord = {
        segments: sanitizeSegments(input?.segments ?? []),
        companionEnabled: Boolean(input?.companionEnabled),
        updatedAt: now()
      }
      try {
        store.saveSync(key, entry)
        return true
      } catch {
        return false
      }
    },

    async clear(pathname: string | null | undefined, companionEnabled = false): Promise<boolean> {
      if (!pathname) return false
      const key = await normalizeAuthorshipDocKey(pathname)
      if (!key) return false
      const deleted = await store.delete(key)
      if (companionEnabled) {
        await removeCompanionRecord(key)
      }
      return deleted
    }
  }
}

export function buildProvenanceReport(options: {
  filePath: string | null
  markdown: string
  segments: readonly AuthorshipSegment[]
  format: AuthorshipReportFormat
  generatedAt?: number
}): { format: AuthorshipReportFormat; content: string } {
  const generatedAt = options.generatedAt ?? Date.now()
  const summary = computeAuthorshipSummary(options.markdown, options.segments)
  const docName = options.filePath ? path.basename(options.filePath) : 'Untitled.md'

  if (options.format === 'json') {
    const payload = {
      schema: 'inkiva-authorship-provenance-v1',
      generatedAt: new Date(generatedAt).toISOString(),
      document: {
        name: docName,
        path: options.filePath
      },
      summary,
      segments: options.segments.map((seg) => ({
        source: seg.source,
        startLine: seg.startLine,
        endLine: seg.endLine,
        charCount: seg.charCount,
        updatedAt: new Date(seg.updatedAt).toISOString(),
        ...(seg.note ? { note: seg.note } : {})
      }))
    }
    return {
      format: 'json',
      content: `${JSON.stringify(payload, null, 2)}\n`
    }
  }

  const lines = [
    `# Authorship Provenance Report — ${docName}`,
    '',
    `- **Generated**: ${new Date(generatedAt).toISOString()}`,
    ...(options.filePath ? [`- **Document**: \`${options.filePath}\``] : []),
    `- **Total Characters**: ${summary.totalChars}`,
    `- **Human**: ${summary.humanPct}% (${summary.humanChars} chars)`,
    `- **AI**: ${summary.aiPct}% (${summary.aiChars} chars)`,
    `- **External Paste**: ${summary.pastePct}% (${summary.pasteChars} chars)`,
    '',
    '## Attribution Segments',
    ''
  ]

  if (options.segments.length === 0) {
    lines.push('_No recorded segments (clean baseline)._')
  } else {
    for (const seg of options.segments) {
      lines.push(
        `- **L${seg.startLine}–L${seg.endLine}** [${seg.source.toUpperCase()}] (${seg.charCount} chars)${seg.note ? ` — \`${seg.note}\`` : ''}`
      )
    }
  }

  lines.push('')
  return {
    format: 'markdown',
    content: lines.join('\n')
  }
}

let singleton: ReturnType<typeof createAuthorshipStore> | null = null

export const getAuthorshipStore = (): ReturnType<typeof createAuthorshipStore> => {
  if (!singleton) {
    const filePath = path.join(app.getPath('userData'), `${AUTHORSHIP_STORE_NAMESPACE}.json`)
    const sidecar = createAtomicUserDataSidecarStore<AuthorshipSidecarRecord>({
      filePath,
      version: 1,
      maxEntries: AUTHORSHIP_MAX_ENTRIES,
      validateEntry: isValidAuthorshipRecord
    })
    singleton = createAuthorshipStore({ store: sidecar })
  }
  return singleton
}
