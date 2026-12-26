import crypto from 'node:crypto'
import { constants as fsConstants } from 'node:fs'
import fsPromises from 'node:fs/promises'
import path from 'node:path'
import { isEncryptedDocumentContent } from '@shared/encryption/documentEncryptionFormat'
import type { RestorePlan } from './restorePlan'

export interface HotExitScratchDraft {
  id: string
  filename: string
  pathname?: string
  markdown: string
  isEncrypted?: boolean
  isLocked?: boolean
}

export interface HotExitScratchSavedEntry {
  id: string
  pathname: string
  filename: string
}

export interface HotExitScratchSkippedEntry {
  id: string
  reason: 'encrypted' | 'empty' | 'has-pathname' | 'invalid-dir'
}

export interface HotExitScratchErrorEntry {
  id: string
  reason: string
  error: string
}

export type HotExitScratchDirValidation =
  | { ok: true; resolvedPath: string }
  | {
    ok: false
    reason: 'empty' | 'relative' | 'not-found' | 'not-directory' | 'not-writable'
  }

export type HotExitScratchWriteResult =
  | { ok: true; id: string; pathname: string; filename: string }
  | { ok: false; skipped: true; id: string; reason: 'encrypted' | 'empty' | 'has-pathname' }
  | { ok: false; skipped: false; id: string; reason: string; error: string }

export interface HotExitScratchFlushResult {
  saved: HotExitScratchSavedEntry[]
  skipped: HotExitScratchSkippedEntry[]
  errors: HotExitScratchErrorEntry[]
}

const WINDOWS_RESERVED_BASENAME_RE = /^(?:con|prn|aux|nul|com[1-9]|lpt[1-9])$/i
const UNSAFE_FILENAME_CHARS_RE = /[<>:"/\\|?*]+/g
const MAX_SLUG_LENGTH = 48
const MAX_COLLISION_ATTEMPTS = 100

const stripControlChars = (input: string): string => {
  let out = ''
  for (let i = 0; i < input.length; i++) {
    const code = input.charCodeAt(i)
    out += code <= 0x1f || code === 0x7f ? ' ' : input[i]
  }
  return out
}

const pad2 = (n: number): string => String(n).padStart(2, '0')

const formatLocalTimestamp = (now: Date): string =>
  `${now.getFullYear()}${pad2(now.getMonth() + 1)}${pad2(now.getDate())}-${pad2(now.getHours())}${pad2(now.getMinutes())}${pad2(now.getSeconds())}`

const sanitizeFilenameSlug = (raw: string): string => {
  const normalized = stripControlChars(raw)
    .replace(/\.\.+/g, ' ')
    .replace(UNSAFE_FILENAME_CHARS_RE, ' ')
    .replace(/\s+/g, '-')
    .replace(/-+/g, '-')
    .replace(/^[-.]+|[-.]+$/g, '')
  const cleaned = Array.from(normalized)
    .slice(0, MAX_SLUG_LENGTH)
    .join('')
    .replace(/[-.]+$/g, '')
  if (!cleaned) return ''
  return WINDOWS_RESERVED_BASENAME_RE.test(cleaned) ? `draft-${cleaned}` : cleaned
}

const extractTitleCandidate = (markdown: string): string => {
  const lines = markdown.replace(/^\uFEFF/, '').replace(/\r\n/g, '\n').split('\n')
  let startIndex = 0
  if (lines[0]?.trim() === '---') {
    for (let i = 1; i < lines.length; i++) {
      const marker = lines[i].trim()
      if (marker === '---' || marker === '...') {
        startIndex = i + 1
        break
      }
    }
  }
  for (let i = startIndex; i < lines.length; i++) {
    const trimmed = lines[i].trim()
    if (!trimmed) continue
    const heading = /^#{1,6}[ \t]+(.+?)[ \t]*#*$/.exec(trimmed)
    if (heading && heading[1].trim()) {
      return heading[1].trim()
    }
    return trimmed
  }
  return ''
}

export function deriveScratchDraftFilename(
  markdown: string,
  fallbackName: string,
  now: Date = new Date()
): string {
  const stamp = formatLocalTimestamp(now)
  const headingOrFirstLine = extractTitleCandidate(markdown)
  const rawSlug = sanitizeFilenameSlug(headingOrFirstLine) || sanitizeFilenameSlug(fallbackName) || 'draft'
  const candidate = `${stamp}-${rawSlug}.md`
  return path.basename(candidate)
}

export async function validateScratchDirectory(dirPath: string): Promise<HotExitScratchDirValidation> {
  if (typeof dirPath !== 'string') {
    return { ok: false, reason: 'empty' }
  }
  const trimmed = dirPath.trim()
  if (!trimmed) {
    return { ok: false, reason: 'empty' }
  }
  if (!path.isAbsolute(trimmed)) {
    return { ok: false, reason: 'relative' }
  }
  const normalized = path.resolve(trimmed)
  let stat: Awaited<ReturnType<typeof fsPromises.stat>>
  try {
    stat = await fsPromises.stat(normalized)
  } catch {
    return { ok: false, reason: 'not-found' }
  }
  if (!stat.isDirectory()) {
    return { ok: false, reason: 'not-directory' }
  }
  let resolvedPath: string
  try {
    resolvedPath = await fsPromises.realpath(normalized)
  } catch {
    return { ok: false, reason: 'not-found' }
  }
  try {
    await fsPromises.access(resolvedPath, fsConstants.W_OK | fsConstants.X_OK)
  } catch {
    return { ok: false, reason: 'not-writable' }
  }
  return { ok: true, resolvedPath }
}

const isWithinDirectory = (rootDir: string, candidatePath: string): boolean => {
  const resolvedRoot = path.resolve(rootDir)
  const resolvedCandidate = path.resolve(candidatePath)
  const rel = path.relative(resolvedRoot, resolvedCandidate)
  return rel.length > 0 && !rel.startsWith('..') && !path.isAbsolute(rel)
}

export function isEncryptedOrLockedDraft(draft: HotExitScratchDraft): boolean {
  if (draft.isEncrypted === true || draft.isLocked === true) return true
  if (typeof draft.markdown === 'string' && isEncryptedDocumentContent(draft.markdown)) return true
  return false
}

export async function writeScratchDraftFile(
  scratchDir: string,
  draft: HotExitScratchDraft,
  options: { now?: Date; validatedDir?: string } = {}
): Promise<HotExitScratchWriteResult> {
  if (typeof draft.pathname === 'string' && draft.pathname.trim().length > 0) {
    return { ok: false, skipped: true, id: draft.id, reason: 'has-pathname' }
  }
  if (isEncryptedOrLockedDraft(draft)) {
    return { ok: false, skipped: true, id: draft.id, reason: 'encrypted' }
  }
  if (typeof draft.markdown !== 'string' || draft.markdown.trim().length === 0) {
    return { ok: false, skipped: true, id: draft.id, reason: 'empty' }
  }

  let resolvedDir = options.validatedDir
  if (!resolvedDir) {
    const validation = await validateScratchDirectory(scratchDir)
    if (!validation.ok) {
      return {
        ok: false,
        skipped: false,
        id: draft.id,
        reason: validation.reason,
        error: `Scratch directory is invalid: ${validation.reason}`
      }
    }
    resolvedDir = validation.resolvedPath
  }

  const baseFilename = deriveScratchDraftFilename(draft.markdown, draft.filename, options.now)
  const stem = baseFilename.slice(0, -3)

  const totalAttempts = MAX_COLLISION_ATTEMPTS + 16
  for (let attempt = 1; attempt <= totalAttempts; attempt++) {
    let filename: string
    if (attempt === 1) {
      filename = baseFilename
    } else if (attempt <= MAX_COLLISION_ATTEMPTS) {
      filename = `${stem}-${attempt}.md`
    } else {
      const ms = String((options.now ?? new Date()).getMilliseconds()).padStart(3, '0')
      const suffix = crypto.randomBytes(3).toString('hex')
      filename = `${stem}-${ms}-${suffix}.md`
    }
    if (path.basename(filename) !== filename || filename.includes('\0')) {
      return {
        ok: false,
        skipped: false,
        id: draft.id,
        reason: 'unsafe-filename',
        error: 'Derived filename failed path safety validation.'
      }
    }
    const targetPath = path.resolve(resolvedDir, filename)
    if (!isWithinDirectory(resolvedDir, targetPath)) {
      return {
        ok: false,
        skipped: false,
        id: draft.id,
        reason: 'path-traversal',
        error: 'Derived path escapes the configured scratch directory.'
      }
    }
    try {
      await fsPromises.writeFile(targetPath, draft.markdown, {
        encoding: 'utf8',
        flag: 'wx',
        mode: 0o600
      })
      return { ok: true, id: draft.id, pathname: targetPath, filename }
    } catch (error) {
      const code = (error as NodeJS.ErrnoException)?.code
      if (code === 'EEXIST') {
        continue
      }
      return {
        ok: false,
        skipped: false,
        id: draft.id,
        reason: code || 'write-failed',
        error: error instanceof Error ? error.message : String(error)
      }
    }
  }

  return {
    ok: false,
    skipped: false,
    id: draft.id,
    reason: 'name-collision',
    error: 'Could not allocate a unique draft filename.'
  }
}

export async function flushHotExitUntitledDrafts(
  scratchDir: string,
  drafts: readonly HotExitScratchDraft[],
  options: { now?: Date } = {}
): Promise<HotExitScratchFlushResult> {
  const saved: HotExitScratchSavedEntry[] = []
  const skipped: HotExitScratchSkippedEntry[] = []
  const errors: HotExitScratchErrorEntry[] = []

  if (!Array.isArray(drafts) || drafts.length === 0) {
    return { saved, skipped, errors }
  }

  const validation = await validateScratchDirectory(scratchDir)
  if (!validation.ok) {
    for (const draft of drafts) {
      if (isEncryptedOrLockedDraft(draft)) {
        skipped.push({ id: draft.id, reason: 'encrypted' })
      } else if (typeof draft.pathname === 'string' && draft.pathname.trim().length > 0) {
        skipped.push({ id: draft.id, reason: 'has-pathname' })
      } else if (typeof draft.markdown !== 'string' || draft.markdown.trim().length === 0) {
        skipped.push({ id: draft.id, reason: 'empty' })
      } else {
        errors.push({
          id: draft.id,
          reason: validation.reason,
          error: `Scratch directory is invalid: ${validation.reason}`
        })
      }
    }
    return { saved, skipped, errors }
  }

  for (const draft of drafts) {
    const result = await writeScratchDraftFile(scratchDir, draft, {
      now: options.now,
      validatedDir: validation.resolvedPath
    })
    if (result.ok) {
      saved.push({ id: result.id, pathname: result.pathname, filename: result.filename })
    } else if (result.skipped) {
      skipped.push({ id: result.id, reason: result.reason })
    } else {
      errors.push({ id: result.id, reason: result.reason, error: result.error })
    }
  }

  return { saved, skipped, errors }
}

export function resolveRecoveryCenterRestorePlan(
  plan: RestorePlan,
  options: {
    hotExitEnabled: boolean
    useSafeRestore: boolean
    restoredWindowIds?: readonly string[]
  }
): RestorePlan {
  if (options.hotExitEnabled && !options.useSafeRestore) {
    if (plan.isV2 && plan.windowStates && Object.keys(plan.windowStates).length > 1) {
      const restoredSet = new Set(
        options.restoredWindowIds ?? (plan.primarySource ? [plan.primarySource.id] : [])
      )
      const remainingEntries =
        plan.pendingEntries && plan.pendingEntries.length > 0
          ? plan.pendingEntries.filter((entry) => !restoredSet.has(entry.windowId))
          : Object.entries(plan.windowStates).flatMap(([windowId, st]) =>
            restoredSet.has(windowId)
              ? []
              : st.tabs
                .filter((tab) => tab.isSaved === false)
                .map((tab) => ({ windowId, tab }))
          )
      return {
        ...plan,
        pendingEntries: remainingEntries,
        pendingTabs: remainingEntries.map((entry) => entry.tab)
      }
    }
    return {
      ...plan,
      pendingTabs: [],
      ...(plan.pendingEntries ? { pendingEntries: [] } : {})
    }
  }
  return plan
}
