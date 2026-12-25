import fsPromises from 'node:fs/promises'
import path from 'node:path'
import writeFileAtomic from 'write-file-atomic'
import { isEncryptedDocumentContent } from '../../shared/encryption/documentEncryptionFormat'
import { getRecoveredCopy, type RecoveredCopy } from '../../shared/recoveredCopy'
import {
  RECOVERY_MIGRATION_VERSION,
  type RecoveryMigrationMarkV2,
  type RecoveryMigrationSkippedSource,
  type SessionTabEntry
} from '../../shared/types/ipc'
import { migrateRestoreState } from './restorePlan'
import type { DraftStore } from './draftStore'
import {
  sanitizeLayoutMetadata,
  sanitizeProjectMetadata,
  sanitizeTabEntry,
  type SessionManifestStore
} from './sessionManifestStore'

const LEGACY_SUFFIX = '_editor_buffer_store.json'

export interface LegacyMigrationOptions {
  editorBufferStorePath: string
  manifestStore: SessionManifestStore
  draftStore: DraftStore
  writeMigrationMark?: (targetPath: string, payload: string) => Promise<void>
}

export interface LegacyMigrationReport {
  migrationMarkPath: string
  migratedSources: string[]
  newlyMigratedSources: string[]
  skippedSources: RecoveryMigrationSkippedSource[]
  failedSources: Array<{ sourceId: string; message: string }>
}

const isPlainRecord = (value: unknown): value is Record<string, unknown> =>
  !!value && typeof value === 'object' && !Array.isArray(value)

const getMigrationMarkPath = (editorBufferStorePath: string): string =>
  path.join(editorBufferStorePath, 'v2', 'migration.json')

const defaultWriteMigrationMark = async(targetPath: string, payload: string): Promise<void> => {
  await fsPromises.mkdir(path.dirname(targetPath), { recursive: true })
  await writeFileAtomic(targetPath, payload, { encoding: 'utf8' })
}

const readMigrationMark = async(markPath: string): Promise<RecoveryMigrationMarkV2> => {
  try {
    const content = await fsPromises.readFile(markPath, 'utf8')
    const parsed: unknown = JSON.parse(content)
    if (
      isPlainRecord(parsed) &&
      parsed.version === RECOVERY_MIGRATION_VERSION &&
      Array.isArray(parsed.migratedSources)
    ) {
      return {
        version: RECOVERY_MIGRATION_VERSION,
        completedAt: typeof parsed.completedAt === 'number' ? parsed.completedAt : Date.now(),
        migratedSources: parsed.migratedSources.filter(
          (id): id is string => typeof id === 'string' && id.length > 0
        ),
        skippedSources: Array.isArray(parsed.skippedSources)
          ? (parsed.skippedSources as RecoveryMigrationSkippedSource[])
          : []
      }
    }
  } catch (error) {
    if ((error as NodeJS.ErrnoException)?.code !== 'ENOENT') {
      console.error(`Failed to read migration mark ${markPath}`, error)
    }
  }
  return {
    version: RECOVERY_MIGRATION_VERSION,
    completedAt: 0,
    migratedSources: [],
    skippedSources: []
  }
}

const isEncryptedLegacyTab = (tab: Record<string, unknown>): boolean => {
  if (tab.isEncrypted === true || tab.isLocked === true) return true
  if (typeof tab.markdown === 'string' && isEncryptedDocumentContent(tab.markdown)) return true
  return false
}

const toSessionTabEntry = (tab: Record<string, unknown>): SessionTabEntry => {
  const pathname = typeof tab.pathname === 'string' ? tab.pathname : ''
  const isEncrypted = isEncryptedLegacyTab(tab)
  const recoveredCopy = !pathname && !isEncrypted ? getRecoveredCopy(tab.recoveredCopy) : undefined
  return sanitizeTabEntry({
    id: String(tab.id),
    pathname,
    ...(typeof tab.pinned === 'boolean' ? { pinned: tab.pinned } : {}),
    ...(typeof tab.filename === 'string' && tab.filename.length > 0 ? { filename: tab.filename } : {}),
    ...(typeof tab.sourceCodeMode === 'boolean' ? { sourceCodeMode: tab.sourceCodeMode } : {}),
    ...(typeof tab.isReadOnly === 'boolean' ? { isReadOnly: tab.isReadOnly } : {}),
    ...(tab.readOnlySource === 'none' ||
      tab.readOnlySource === 'user' ||
      tab.readOnlySource === 'os-readonly'
      ? { readOnlySource: tab.readOnlySource }
      : {}),
    ...(typeof tab.scrollTop === 'number' && Number.isFinite(tab.scrollTop)
      ? { scrollTop: tab.scrollTop }
      : {}),
    ...(tab.cursor !== undefined ? { cursor: tab.cursor } : {}),
    ...(tab.muyaIndexCursor !== undefined ? { muyaIndexCursor: tab.muyaIndexCursor } : {}),
    ...(recoveredCopy ? { recoveredCopy } : {})
  })
}

const extractEncoding = (
  value: unknown
): string | { encoding: string; isBom: boolean } => {
  if (typeof value === 'string' && value.length > 0) return value
  if (
    isPlainRecord(value) &&
    typeof value.encoding === 'string' &&
    typeof value.isBom === 'boolean'
  ) {
    return { encoding: value.encoding, isBom: value.isBom }
  }
  return 'utf8'
}

const resolveActiveId = (state: Record<string, unknown>): string | null => {
  if (typeof state.currentFileId === 'string' && state.currentFileId.length > 0) {
    return state.currentFileId
  }
  const currentFile = state.currentFile
  if (isPlainRecord(currentFile) && typeof currentFile.id === 'string' && currentFile.id.length > 0) {
    return currentFile.id
  }
  return null
}

/**
 * Migrate legacy V1 `<uuid>_editor_buffer_store.json` files into V2 layout:
 *   1. Legacy files are strictly read-only (never modified or deleted).
 *   2. Supports both root-level `tabs` and wrapped `editor.tabs` shapes.
 *   3. Order per source: write & verify each draft -> commit manifest ->
 *      atomically commit `v2/migration.json`.
 *   4. Interrupted migrations are idempotent on retry; completed sources are
 *      never re-imported (prevents resurrecting tabs closed after upgrade).
 *   5. Corrupted sources are isolated, logged, and recorded in `skippedSources`.
 *   6. Encrypted tabs never emit plaintext drafts into `v2/drafts/`.
 */
export const migrateLegacyRecoveryStores = async(
  options: LegacyMigrationOptions
): Promise<LegacyMigrationReport> => {
  const {
    editorBufferStorePath,
    manifestStore,
    draftStore,
    writeMigrationMark = defaultWriteMigrationMark
  } = options

  const migrationMarkPath = getMigrationMarkPath(editorBufferStorePath)
  const existingMark = await readMigrationMark(migrationMarkPath)
  const migratedSet = new Set(existingMark.migratedSources)
  const skippedMap = new Map<string, RecoveryMigrationSkippedSource>(
    existingMark.skippedSources.map((item) => [item.sourceId, item])
  )
  const newlyMigratedSources: string[] = []
  const failedSources: Array<{ sourceId: string; message: string }> = []

  let entries: Array<{ name: string; isFile: () => boolean }>
  try {
    entries = await fsPromises.readdir(editorBufferStorePath, { withFileTypes: true })
  } catch (error) {
    if ((error as NodeJS.ErrnoException)?.code === 'ENOENT') {
      return {
        migrationMarkPath,
        migratedSources: [...migratedSet],
        newlyMigratedSources,
        skippedSources: [...skippedMap.values()],
        failedSources
      }
    }
    throw error
  }

  const legacyFiles = entries
    .filter((entry) => entry.isFile() && entry.name.endsWith(LEGACY_SUFFIX))
    .map((entry) => ({
      sourceId: entry.name.slice(0, -LEGACY_SUFFIX.length),
      filePath: path.join(editorBufferStorePath, entry.name)
    }))
    .sort((a, b) => a.sourceId.localeCompare(b.sourceId))

  for (const legacy of legacyFiles) {
    if (!legacy.sourceId || migratedSet.has(legacy.sourceId)) {
      continue
    }

    let raw: unknown
    let legacyMtimeMs: number | undefined
    try {
      const stats = await fsPromises.stat(legacy.filePath)
      if (typeof stats.mtimeMs === 'number' && stats.mtimeMs > 0) {
        legacyMtimeMs = stats.mtimeMs
      }
      const content = await fsPromises.readFile(legacy.filePath, 'utf8')
      if (!content.trim()) {
        throw new Error('Legacy buffer store file is empty.')
      }
      raw = JSON.parse(content) as unknown
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error)
      console.error(`Failed to read legacy buffer store ${legacy.filePath}: ${message}`)
      skippedMap.set(legacy.sourceId, {
        sourceId: legacy.sourceId,
        reason: 'read-failed',
        message
      })
      continue
    }

    const normalized = migrateRestoreState(raw)
    if (!normalized) {
      const message = 'Legacy buffer store does not contain a valid tab list.'
      console.error(`Invalid legacy buffer store ${legacy.filePath}: ${message}`)
      skippedMap.set(legacy.sourceId, {
        sourceId: legacy.sourceId,
        reason: 'invalid-state',
        message
      })
      continue
    }

    try {
      // A3: If a V2 manifest already exists for this window (e.g. previous run
      // committed manifest but failed writing migration.json, or migration.json
      // was corrupted), V2 is authoritative. Never overwrite V2 drafts or
      // resurrect tabs that were closed after upgrade.
      const existingManifest = await manifestStore.read(legacy.sourceId)
      if (existingManifest) {
        migratedSet.add(legacy.sourceId)
        skippedMap.delete(legacy.sourceId)
        const nextMark: RecoveryMigrationMarkV2 = {
          version: RECOVERY_MIGRATION_VERSION,
          completedAt: Date.now(),
          migratedSources: [...migratedSet].sort((a, b) => a.localeCompare(b)),
          skippedSources: [...skippedMap.values()].sort((a, b) => a.sourceId.localeCompare(b.sourceId))
        }
        try {
          await writeMigrationMark(migrationMarkPath, JSON.stringify(nextMark))
        } catch (markErr) {
          console.error(`Failed to heal migration mark ${migrationMarkPath}`, markErr)
        }
        continue
      }

      const existingDraftIds = new Set(await draftStore.listDocumentIds(legacy.sourceId))
      const sessionTabs: SessionTabEntry[] = []
      const retainedDraftIds: string[] = []
      const pendingDrafts: Array<{
        documentId: string
        pathname: string
        markdown: string
        encoding: string | { encoding: string; isBom: boolean }
        lineEnding: string
        filename?: string
        isSaved: boolean
        updatedAt?: number
        recoveredCopy?: RecoveredCopy
      }> = []

      for (const rawTab of normalized.tabs) {
        if (!isPlainRecord(rawTab) || typeof rawTab.id !== 'string' || rawTab.id.length === 0) {
          continue
        }
        sessionTabs.push(toSessionTabEntry(rawTab))

        if (isEncryptedLegacyTab(rawTab)) {
          continue
        }
        const pathname = typeof rawTab.pathname === 'string' ? rawTab.pathname : ''
        const recoveredCopy = !pathname ? getRecoveredCopy(rawTab.recoveredCopy) : undefined
        const shouldPersistDraft =
          rawTab.isSaved === false || !pathname || Boolean(recoveredCopy)
        if (shouldPersistDraft && typeof rawTab.markdown === 'string') {
          const updatedAt =
            typeof rawTab.protectedAt === 'number' && rawTab.protectedAt > 0
              ? rawTab.protectedAt
              : recoveredCopy?.protectedAt ?? legacyMtimeMs
          pendingDrafts.push({
            documentId: rawTab.id,
            pathname,
            markdown: rawTab.markdown,
            encoding: extractEncoding(rawTab.encoding),
            lineEnding: typeof rawTab.lineEnding === 'string' ? rawTab.lineEnding : 'lf',
            ...(typeof rawTab.filename === 'string' ? { filename: rawTab.filename } : {}),
            isSaved: !recoveredCopy && rawTab.isSaved !== false,
            ...(updatedAt !== undefined ? { updatedAt } : {}),
            ...(recoveredCopy ? { recoveredCopy } : {})
          })
        }
      }

      if (Array.isArray(normalized.retainedRecoveryTabs)) {
        for (const rawRetained of normalized.retainedRecoveryTabs) {
          if (
            !isPlainRecord(rawRetained) ||
            typeof rawRetained.id !== 'string' ||
            rawRetained.id.length === 0
          ) {
            continue
          }
          if (isEncryptedLegacyTab(rawRetained)) {
            continue
          }
          const pathname = typeof rawRetained.pathname === 'string' ? rawRetained.pathname : ''
          const recoveredCopy = !pathname ? getRecoveredCopy(rawRetained.recoveredCopy) : undefined
          const updatedAt =
            typeof rawRetained.protectedAt === 'number' && rawRetained.protectedAt > 0
              ? rawRetained.protectedAt
              : recoveredCopy?.protectedAt ?? legacyMtimeMs
          retainedDraftIds.push(rawRetained.id)
          pendingDrafts.push({
            documentId: rawRetained.id,
            pathname,
            markdown: typeof rawRetained.markdown === 'string' ? rawRetained.markdown : '',
            encoding: extractEncoding(rawRetained.encoding),
            lineEnding: typeof rawRetained.lineEnding === 'string' ? rawRetained.lineEnding : 'lf',
            ...(typeof rawRetained.filename === 'string' ? { filename: rawRetained.filename } : {}),
            isSaved: false,
            ...(updatedAt !== undefined ? { updatedAt } : {}),
            ...(recoveredCopy ? { recoveredCopy } : {})
          })
        }
      }

      // Step 1: Write and verify each draft before committing the manifest.
      // Existing valid V2 drafts are preserved and never overwritten.
      for (const draft of pendingDrafts) {
        if (existingDraftIds.has(draft.documentId)) {
          const existingDraft = await draftStore.read(legacy.sourceId, draft.documentId)
          if (existingDraft) {
            continue
          }
        }
        const res = await draftStore.save(
          legacy.sourceId,
          {
            documentId: draft.documentId,
            generation: 1,
            revision: 1,
            pathname: draft.pathname,
            markdown: draft.markdown,
            encoding: draft.encoding,
            lineEnding: draft.lineEnding,
            filename: draft.filename,
            isSaved: draft.isSaved,
            ...(draft.updatedAt !== undefined ? { updatedAt: draft.updatedAt } : {}),
            ...(draft.recoveredCopy ? { recoveredCopy: draft.recoveredCopy } : {})
          },
          { mustPersist: true }
        )
        if (res.status === 'skipped-encrypted') {
          continue
        }
        if (res.status !== 'committed') {
          throw new Error(
            `Draft migration failed for ${legacy.sourceId}/${draft.documentId}: ${res.status}`
          )
        }
        const verified = await draftStore.read(legacy.sourceId, draft.documentId)
        if (!verified || verified.markdown !== draft.markdown) {
          throw new Error(
            `Draft verification failed for ${legacy.sourceId}/${draft.documentId}`
          )
        }
      }

      // Step 2: Commit lightweight session manifest using explicit whitelist sanitizers.
      await manifestStore.commit(legacy.sourceId, {
        activeId: resolveActiveId(normalized),
        tabs: sessionTabs,
        retainedDraftIds: [...new Set(retainedDraftIds)],
        project: sanitizeProjectMetadata(isPlainRecord(normalized.project) ? normalized.project : null),
        layout: sanitizeLayoutMetadata(isPlainRecord(normalized.layout) ? normalized.layout : null)
      })

      // Step 3: Atomically persist migration mark only after drafts + manifest succeed.
      migratedSet.add(legacy.sourceId)
      skippedMap.delete(legacy.sourceId)
      newlyMigratedSources.push(legacy.sourceId)

      const nextMark: RecoveryMigrationMarkV2 = {
        version: RECOVERY_MIGRATION_VERSION,
        completedAt: Date.now(),
        migratedSources: [...migratedSet].sort((a, b) => a.localeCompare(b)),
        skippedSources: [...skippedMap.values()].sort((a, b) => a.sourceId.localeCompare(b.sourceId))
      }
      await writeMigrationMark(migrationMarkPath, JSON.stringify(nextMark))
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error)
      console.error(`Legacy recovery migration interrupted for ${legacy.sourceId}: ${message}`)
      failedSources.push({ sourceId: legacy.sourceId, message })
    }
  }

  return {
    migrationMarkPath,
    migratedSources: [...migratedSet].sort((a, b) => a.localeCompare(b)),
    newlyMigratedSources,
    skippedSources: [...skippedMap.values()].sort((a, b) => a.sourceId.localeCompare(b.sourceId)),
    failedSources
  }
}
