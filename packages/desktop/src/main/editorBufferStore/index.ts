import { createHash } from 'node:crypto'
import fs from 'fs'
import fsPromises from 'fs/promises'
import path from 'path'
import writeFileAtomic from 'write-file-atomic'
import { BrowserWindow, ipcMain, type IpcMainInvokeEvent } from 'electron'
import { TypedEmitter } from '@shared/types/typedEmitter'
import type BaseWindow from '../windows/base'
import {
  createEmptyBufferStoreState,
  normalizeBufferStoreState,
  type BufferStoreState
} from './restore'
import buildRestorePlan, {
  createPendingOnlyRecoveryState,
  type RecoverySource,
  type RestorePlan
} from '../session/restorePlan'
import { isEncryptedDocumentContent } from '@shared/encryption/documentEncryptionFormat'
import { isEncryptedFileOnDisk } from '../encryption/documentEncryption'
import { documentEncryptionSessions } from '../encryption/encryptionSessionStore'

const isEncryptedBufferTabSync = (tab: {
  isEncrypted?: unknown
  pathname?: unknown
  markdown?: unknown
}): boolean => {
  if (tab.isEncrypted === true) return true
  if (typeof tab.pathname === 'string' && documentEncryptionSessions.isEncryptedPath(tab.pathname)) {
    return true
  }
  if (typeof tab.markdown === 'string' && isEncryptedDocumentContent(tab.markdown)) {
    return true
  }
  return false
}

const sanitizeEncryptedBufferTab = <T extends Record<string, unknown>>(tab: T): T => ({
  ...tab,
  markdown: '',
  isSaved: true,
  isEncrypted: true,
  isLocked: true,
  cursor: null,
  muyaIndexCursor: null,
  history: { stack: [], index: -1 },
  blocks: undefined
})

const sanitizeBufferStateSync = (state: BufferStoreState): BufferStoreState => {
  let changed = false
  const nextTabs = state.tabs.map((tab) => {
    if (isEncryptedBufferTabSync(tab)) {
      changed = true
      return sanitizeEncryptedBufferTab(tab)
    }
    return tab
  })
  let nextRetained: Array<Record<string, unknown>> | undefined
  if (Array.isArray(state.retainedRecoveryTabs)) {
    const filtered = (state.retainedRecoveryTabs as Array<Record<string, unknown>>).filter(
      (tab) => !isEncryptedBufferTabSync(tab)
    )
    if (filtered.length !== state.retainedRecoveryTabs.length) {
      changed = true
      nextRetained = filtered
    }
  }
  if (!changed) return state
  return {
    ...state,
    tabs: nextTabs,
    ...(nextRetained !== undefined ? { retainedRecoveryTabs: nextRetained } : {})
  }
}

interface SanitizeBufferStateOptions {
  preserveExistingUnsavedDrafts?: boolean
}

const sanitizeBufferStateAsync = async(
  state: BufferStoreState,
  options?: SanitizeBufferStateOptions
): Promise<BufferStoreState> => {
  const syncSanitized = sanitizeBufferStateSync(state)
  let changed = syncSanitized !== state
  const preserveUnsaved = options?.preserveExistingUnsavedDrafts === true
  const nextTabs = await Promise.all(
    syncSanitized.tabs.map(async(tab) => {
      if (isEncryptedBufferTabSync(tab)) {
        changed = true
        return sanitizeEncryptedBufferTab(tab)
      }
      if (preserveUnsaved && tab.isSaved === false) {
        return tab
      }
      if (typeof tab.pathname === 'string' && tab.pathname && (await isEncryptedFileOnDisk(tab.pathname))) {
        changed = true
        return sanitizeEncryptedBufferTab(tab)
      }
      return tab
    })
  )
  const rawRetained = Array.isArray(syncSanitized.retainedRecoveryTabs)
    ? (syncSanitized.retainedRecoveryTabs as Array<Record<string, unknown>>)
    : undefined
  let nextRetained: Array<Record<string, unknown>> | undefined
  if (rawRetained) {
    const kept = (
      await Promise.all(
        rawRetained.map(async(tab) => {
          if (isEncryptedBufferTabSync(tab)) return null
          if (preserveUnsaved && tab.isSaved === false) {
            return tab
          }
          if (typeof tab.pathname === 'string' && tab.pathname && (await isEncryptedFileOnDisk(tab.pathname))) {
            return null
          }
          return tab
        })
      )
    ).filter((tab): tab is Record<string, unknown> => tab !== null)
    if (kept.length !== rawRetained.length) {
      changed = true
      nextRetained = kept
    }
  }
  if (!changed) return state
  return {
    ...syncSanitized,
    tabs: nextTabs,
    ...(nextRetained !== undefined ? { retainedRecoveryTabs: nextRetained } : {})
  }
}

interface EditorBufferStorePaths {
  editorBufferStorePath: string
}

interface BufferStoreEntry {
  id: string
  filePath: string
}

interface EditorWindow {
  id: number
  win: BaseWindow
}

interface MergedBufferStoreFiles {
  state: BufferStoreState
  primaryFilePath: string
  sourceFilePaths: string[]
}

interface PendingWrite {
  running: RecoveryWriteTask | null
  next: RecoveryWriteTask | null
  drainPromise: Promise<void> | null
}

interface RecoveryWriteTask {
  state: BufferStoreState
  fingerprint: string
  serialized?: string
  enqueueSeq: number
  waiters: Array<{ resolve: () => void; reject: (error: unknown) => void }>
}

interface ClosedTabRecord {
  seq: number
  tabId?: string
  pathname?: string
}

interface ClosedTabsEntry {
  seq: number
  records: ClosedTabRecord[]
}

interface PendingCloseCleanup {
  restoreBufferId: string
  editorWindowCount: number
  preserveSecondary: boolean
}

const isSameRecordedPath = (pathA: string, pathB: string): boolean => {
  const a = path.normalize(pathA)
  const b = path.normalize(pathB)
  if (a === b) return true
  if (a.toLowerCase() !== b.toLowerCase()) return false
  try {
    const fiA = fs.statSync(a)
    const fiB = fs.statSync(b)
    if (fiA.dev === fiB.dev && fiA.ino === fiB.ino) {
      if (fiA.ino !== 0) return true
      if (typeof fs.realpathSync?.native === 'function') {
        return fs.realpathSync.native(a) === fs.realpathSync.native(b)
      }
    }
    return false
  } catch {
    return false
  }
}

const isClosedTabMatch = (
  tab: { id?: unknown; pathname?: unknown },
  records: readonly ClosedTabRecord[]
): boolean => {
  const tabId = typeof tab.id === 'string' && tab.id ? tab.id : undefined
  const tabPath = typeof tab.pathname === 'string' && tab.pathname ? tab.pathname : undefined
  return records.some((rec) => {
    if (tabId && rec.tabId && rec.tabId === tabId) return true
    if (tabPath && rec.pathname && isSameRecordedPath(tabPath, rec.pathname)) return true
    return false
  })
}

const serializeForFingerprint = (
  state: BufferStoreState
): { fingerprint: string; serialized?: string } => {
  let strippedVolatile = false
  const canonical = JSON.stringify(state, (key, value: unknown) => {
    if (key === 'protectedAt') {
      strippedVolatile = true
      return undefined
    }
    return value
  })
  return {
    fingerprint: createHash('sha256').update(canonical).digest('hex'),
    serialized: strippedVolatile ? undefined : canonical
  }
}

// No instance-level events emitted; kept as TypedEmitter for parity with the
// other main classes.
type EditorBufferStoreEvents = Record<string, unknown[]>

const MAX_BUFFER_STORE_FILE_BYTES = 50 * 1024 * 1024

class EditorBufferStore extends TypedEmitter<EditorBufferStoreEvents> {
  editorBufferStorePath: string
  bufferStores: Record<string, BufferStoreEntry> | null
  serviceName: string
  encryptKeys: string[]
  private bufferStoresScanned = false
  private _pendingWrites: Map<string, PendingWrite>
  private _lastWrittenStateFingerprints: Map<string, string>
  private _closedTabsSinceWrite: Map<string, ClosedTabsEntry>
  private _pendingCloseCleanups: Map<string, PendingCloseCleanup>
  private _closeSeq = 0

  constructor(paths: EditorBufferStorePaths) {
    super()

    const { editorBufferStorePath } = paths
    this.editorBufferStorePath = editorBufferStorePath
    // Object of paths to buffer stores. Buffer stores are NOT held in memory
    // for performance reasons — they are read from disk when needed and
    // written to disk when updated.
    this.bufferStores = null
    this.serviceName = 'marktext'
    this.encryptKeys = []
    this._pendingWrites = new Map()
    this._lastWrittenStateFingerprints = new Map()
    this._closedTabsSinceWrite = new Map()
    this._pendingCloseCleanups = new Map()

    this.init()
  }

  init(): void {
    if (!fs.existsSync(this.editorBufferStorePath)) {
      fs.mkdirSync(this.editorBufferStorePath, { recursive: true })
    }
    this._listenForIpcMain()
  }

  getAll(): Record<string, BufferStoreEntry> {
    return this.getAllBufferStores()
  }

  getAllBufferStores(): Record<string, BufferStoreEntry> {
    if (!this.bufferStores || !this.bufferStoresScanned) {
      this.bufferStores = this.findEditorBufferStores(this.editorBufferStorePath)
      this.bufferStoresScanned = true
    }

    return this.bufferStores
  }

  clearBufferStoresWithAllSaved(): void {
    this.bufferStores = this.getAllBufferStores()

    for (const id in this.bufferStores) {
      const filePath = this.bufferStores[id].filePath
      try {
        const buffer = this.readBufferStoreFile(filePath)
        const allSaved = buffer.tabs.every((file) => file.isSaved)
        const hasRetainedRecoveryTabs =
          Array.isArray(buffer.retainedRecoveryTabs) && buffer.retainedRecoveryTabs.length > 0
        if ((buffer.tabs.length === 0 || allSaved) && !hasRetainedRecoveryTabs) {
          try {
            fs.unlinkSync(filePath)
            delete this.bufferStores[id]
            this._getLastWrittenStateFingerprints().delete(filePath)
          } catch (e) {
            console.error('Failed to delete buffer store file during clear', e)
          }
        }
      } catch (e) {
        console.error('Failed to read buffer store file during clear', e)
      }
    }
  }

  handleClose(
    restoreBufferId: string | undefined,
    editorWindows: EditorWindow[],
    options?: { preserveSecondary?: boolean }
  ): void {
    // If a recovery write is still in flight, keep the recovery file. Deleting
    // it while an async atomic write is pending can race the final state write;
    // retaining a fully-saved buffer is harmless and it will be cleaned later.
    if (!restoreBufferId) {
      console.warn('No restoreBufferId found for window, skipping buffer cleanup')
      return
    }

    const targetFilePath = path.join(
      this.editorBufferStorePath,
      `${restoreBufferId}_editor_buffer_store.json`
    )
    const pending = this._getPendingWrites().get(targetFilePath)
    if (pending?.running || pending?.next) {
      this._getPendingCloseCleanups().set(targetFilePath, {
        restoreBufferId,
        editorWindowCount: editorWindows.length,
        preserveSecondary: Boolean(options?.preserveSecondary)
      })
      return
    }

    if (!this.bufferStores || !this.bufferStoresScanned) {
      this.bufferStores = this.findEditorBufferStores(this.editorBufferStorePath)
      this.bufferStoresScanned = true
    }

    if (!(restoreBufferId in this.bufferStores)) {
      console.warn('No buffer store found for restoreBufferId, skipping buffer cleanup')
      return
    }

    const filePath = this.bufferStores[restoreBufferId].filePath
    this._getPendingCloseCleanups().delete(filePath)
    this._applyCloseCleanupSync(filePath, {
      restoreBufferId,
      editorWindowCount: editorWindows.length,
      preserveSecondary: Boolean(options?.preserveSecondary)
    })
  }

  private _applyCloseCleanupSync(filePath: string, cleanup: PendingCloseCleanup): void {
    if (!fs.existsSync(filePath)) {
      this._getClosedTabsSinceWrite().delete(filePath)
      return
    }
    try {
      let buffer = this.readBufferStoreFile(filePath)
      const closedEntry = this._getClosedTabsSinceWrite().get(filePath)
      if (closedEntry && closedEntry.records.length > 0) {
        const filteredTabs = buffer.tabs.filter((tab) => !isClosedTabMatch(tab, closedEntry.records))
        if (filteredTabs.length !== buffer.tabs.length) {
          const nextCurrentFileId =
            typeof buffer.currentFileId === 'string' &&
            filteredTabs.some((tab) => tab.id === buffer.currentFileId)
              ? buffer.currentFileId
              : (filteredTabs.find((tab) => typeof tab.id === 'string' && tab.id)?.id ?? null)
          buffer = {
            ...buffer,
            tabs: filteredTabs,
            currentFileId: nextCurrentFileId,
            ...('currentFile' in buffer
              ? { currentFile: nextCurrentFileId ? { id: nextCurrentFileId } : null }
              : {})
          }
          const hasRetainedAfterPrune =
            Array.isArray(buffer.retainedRecoveryTabs) && buffer.retainedRecoveryTabs.length > 0
          if (filteredTabs.length > 0 || hasRetainedAfterPrune) {
            writeFileAtomic.sync(filePath, JSON.stringify(buffer), 'utf8')
            this._getLastWrittenStateFingerprints().delete(filePath)
          }
        }
        this._getClosedTabsSinceWrite().delete(filePath)
      }
      const allSaved = buffer.tabs.every((file) => file.isSaved)
      const hasRetainedRecoveryTabs =
        Array.isArray(buffer.retainedRecoveryTabs) && buffer.retainedRecoveryTabs.length > 0
      const shouldRemoveEmpty = buffer.tabs.length === 0 && !hasRetainedRecoveryTabs
      const shouldRemoveSecondarySaved =
        cleanup.editorWindowCount > 1 &&
        allSaved &&
        !hasRetainedRecoveryTabs &&
        !cleanup.preserveSecondary
      if (shouldRemoveEmpty || shouldRemoveSecondarySaved) {
        fs.unlinkSync(filePath)
        if (this.bufferStores) {
          delete this.bufferStores[cleanup.restoreBufferId]
        }
        this._getLastWrittenStateFingerprints().delete(filePath)
      }
    } catch (e) {
      if ((e as NodeJS.ErrnoException)?.code !== 'ENOENT') {
        console.error('Failed to read or parse buffer store file during cleanup', e)
      }
    }
  }

  findEditorBufferStores(dir: string): Record<string, BufferStoreEntry> {
    const results: Record<string, BufferStoreEntry> = {}
    try {
      if (!fs.existsSync(dir)) {
        return results
      }

      const entries = fs.readdirSync(dir, { withFileTypes: true })

      for (const entry of entries) {
        const fullPath = path.join(dir, entry.name)

        if (entry.isFile() && entry.name.endsWith('_editor_buffer_store.json')) {
          const id = entry.name.replace('_editor_buffer_store.json', '')
          results[id] = { id, filePath: fullPath }
        }
      }
    } catch (error) {
      console.error('Failed to scan editor buffer store directory', error)
    }

    return results
  }

  async findEditorBufferStoresAsync(dir: string): Promise<Record<string, BufferStoreEntry>> {
    const results: Record<string, BufferStoreEntry> = {}
    try {
      const entries = await fsPromises.readdir(dir, { withFileTypes: true })
      for (const entry of entries) {
        if (!entry.isFile() || !entry.name.endsWith('_editor_buffer_store.json')) continue
        const id = entry.name.replace('_editor_buffer_store.json', '')
        results[id] = { id, filePath: path.join(dir, entry.name) }
      }
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code === 'ENOENT') return results
      throw error
    }

    return results
  }

  getBufferStoreInfo(restoreBufferId: string): BufferStoreEntry {
    if (!this.bufferStores) {
      // Do not scan the whole recovery directory on the normal new-window path.
      // A random UUID collision is practically impossible; populate the cache
      // lazily with the exact requested entry instead.
      this.bufferStores = {}
    }

    if (!this.bufferStores[restoreBufferId]) {
      this.bufferStores[restoreBufferId] = {
        id: restoreBufferId,
        filePath: path.join(
          this.editorBufferStorePath,
          `${restoreBufferId}_editor_buffer_store.json`
        )
      }
    }

    return this.bufferStores[restoreBufferId]
  }

  readBufferStoreFile(filePath: string): BufferStoreState {
    const stat = fs.statSync(filePath)
    if (stat.size > MAX_BUFFER_STORE_FILE_BYTES) {
      throw new Error(`Buffer store file exceeds size limit (50 MB): ${filePath}`)
    }
    const content = fs.readFileSync(filePath, 'utf8')
    return this._parseBufferStore(content)
  }

  async readBufferStoreFileAsync(filePath: string): Promise<BufferStoreState> {
    const stat = await fsPromises.stat(filePath)
    if (stat.size > MAX_BUFFER_STORE_FILE_BYTES) {
      throw new Error(`Buffer store file exceeds size limit (50 MB): ${filePath}`)
    }
    const content = await fsPromises.readFile(filePath, 'utf8')
    return this._parseBufferStore(content)
  }

  /**
   * Read a recovery file without applying the current schema validator. The
   * RestorePlan owns migration and validation so legacy wrappers can be
   * handled consistently before any restore tabs are created.
   */
  async readRawBufferStoreFileAsync(filePath: string): Promise<unknown> {
    const stat = await fsPromises.stat(filePath)
    if (stat.size > MAX_BUFFER_STORE_FILE_BYTES) {
      throw new Error(`Buffer store file exceeds size limit (50 MB): ${filePath}`)
    }
    const content = await fsPromises.readFile(filePath, 'utf8')
    if (!content.trim()) throw new Error('Buffer store file is empty.')
    return JSON.parse(content) as unknown
  }

  async buildRestorePlan(): Promise<RestorePlan> {
    const bufferStores = await this.findEditorBufferStoresAsync(this.editorBufferStorePath)
    this.bufferStores = bufferStores
    const sources: RecoverySource[] = Object.values(bufferStores)
      .filter(
        (entry): entry is BufferStoreEntry =>
          typeof entry.id === 'string' &&
          entry.id.length > 0 &&
          typeof entry.filePath === 'string' &&
          entry.filePath.length > 0
      )
      .map(({ id, filePath }) => ({ id, filePath }))

    return buildRestorePlan(sources, (source) => this.readRawBufferStoreFileAsync(source.filePath))
  }

  private _parseBufferStore(content: string): BufferStoreState {
    if (!content.trim()) {
      throw new Error('Buffer store file is empty.')
    }

    return normalizeBufferStoreState(JSON.parse(content))
  }

  /**
   * Read all recovery files that were left by previous editor windows through
   * the same migration/validation/deduplication pipeline used by startup.
   * A single invalid file should not prevent valid documents from being
   * restored after an upgrade.
   */
  async readAndMergeBufferStoreFilesAsync(
    bufferStoreInfos: Array<{ id: string; filePath: string }>
  ): Promise<MergedBufferStoreFiles> {
    if (bufferStoreInfos.length === 0) {
      throw new Error('No editor buffer stores were provided.')
    }

    const restorePlan = await buildRestorePlan(
      bufferStoreInfos,
      (source) => this.readRawBufferStoreFileAsync(source.filePath)
    )
    for (const skippedSource of restorePlan.skippedSources) {
      console.error(
        `Failed to restore editor buffer store ${skippedSource.filePath}: ${skippedSource.message}`
      )
    }

    if (restorePlan.kind !== 'restore' || !restorePlan.state || !restorePlan.primarySource) {
      return {
        state: createEmptyBufferStoreState(),
        primaryFilePath: bufferStoreInfos[0].filePath,
        sourceFilePaths: [...new Set(bufferStoreInfos.map(({ filePath }) => filePath))]
      }
    }

    return {
      state: restorePlan.state,
      primaryFilePath: restorePlan.primarySource.filePath,
      sourceFilePaths: restorePlan.sources.map(({ filePath }) => filePath)
    }
  }

  /**
   * Persist the merged recovery state before deleting stale per-window
   * files. This makes the migration recoverable if the application exits
   * during the next startup.
   */
  async consolidateBufferStoreFiles(
    primaryFilePath: string,
    sourceFilePaths: string[],
    state: BufferStoreState
  ): Promise<void> {
    if (!primaryFilePath || sourceFilePaths.length <= 1) return

    try {
      await this.writeBufferStoreFile(primaryFilePath, normalizeBufferStoreState(state), undefined, {
        preserveExistingUnsavedDrafts: true
      })
    } catch (error) {
      console.error(`Failed to consolidate editor buffer stores into ${primaryFilePath}`, error)
      return
    }

    for (const filePath of sourceFilePaths) {
      if (filePath === primaryFilePath) continue
      try {
        await fsPromises.unlink(filePath)
        this._getLastWrittenStateFingerprints().delete(filePath)
      } catch (error) {
        // The file may have disappeared between the directory scan and the
        // migration. Keep startup successful in either case.
        if ((error as NodeJS.ErrnoException).code === 'ENOENT') {
          this._getLastWrittenStateFingerprints().delete(filePath)
        } else {
          console.error(`Failed to remove stale editor buffer store ${filePath}`, error)
        }
      }
    }

    this.bufferStores = await this.findEditorBufferStoresAsync(this.editorBufferStorePath)
  }

  /**
   * Decouple unresolved dirty recovery drafts from automatic (saved) tabs when
   * Recovery Center owns pending drafts separately from the live window.
   * Writes automaticState to the new live window buffer first so no open tab
   * can be lost if the app crashes mid-startup, then trims the old recovery
   * source to pendingTabs so closing a saved tab never resurrects it on the
   * next launch.
   */
  async decouplePendingRecoveryState(
    plan: RestorePlan,
    activeBufferId: string
  ): Promise<RestorePlan> {
    if (
      plan.kind !== 'restore' ||
      !plan.primarySource ||
      !plan.state ||
      !plan.automaticState ||
      plan.pendingTabs.length === 0 ||
      plan.automaticState.tabs.length === 0 ||
      !activeBufferId ||
      activeBufferId === plan.primarySource.id
    ) {
      return plan
    }

    const { retainedRecoveryTabs: _ignoredRetained, ...liveAutomaticState } =
      plan.automaticState as BufferStoreState & { retainedRecoveryTabs?: unknown }
    const activeBufferStore = this.getBufferStoreInfo(activeBufferId)
    await this.writeBufferStoreFile(activeBufferStore.filePath, liveAutomaticState)

    const pendingOnlyState = createPendingOnlyRecoveryState(plan.state, plan.pendingTabs)
    this._getLastWrittenStateFingerprints().delete(plan.primarySource.filePath)
    await this.writeBufferStoreFile(plan.primarySource.filePath, pendingOnlyState, undefined, {
      preserveExistingUnsavedDrafts: true
    })
    this.bufferStores = await this.findEditorBufferStoresAsync(this.editorBufferStorePath)

    return {
      ...plan,
      state: pendingOnlyState
    }
  }

  async writeBufferStoreFile(
    filePath: string,
    newState: unknown,
    serializedState?: string,
    options?: SanitizeBufferStateOptions
  ): Promise<void> {
    // Callers use _enqueueBufferWrite for version normalization and
    // coalescing. Always scrub encrypted-tab plaintext before writing to disk.
    const sanitized =
      newState && typeof newState === 'object' && Array.isArray((newState as BufferStoreState).tabs)
        ? await sanitizeBufferStateAsync(newState as BufferStoreState, options)
        : newState
    const payload =
      sanitized !== newState || !serializedState ? JSON.stringify(sanitized) : serializedState
    await writeFileAtomic(filePath, payload, {
      encoding: 'utf8'
    })
  }

  private _getClosedTabsSinceWrite(): Map<string, ClosedTabsEntry> {
    if (!this._closedTabsSinceWrite) this._closedTabsSinceWrite = new Map()
    return this._closedTabsSinceWrite
  }

  private _getPendingCloseCleanups(): Map<string, PendingCloseCleanup> {
    if (!this._pendingCloseCleanups) this._pendingCloseCleanups = new Map()
    return this._pendingCloseCleanups
  }

  recordClosedTab(restoreBufferId: string | undefined, pathname?: string, tabId?: string): void {
    if (!restoreBufferId) return
    const normalizedTabId = typeof tabId === 'string' && tabId ? tabId : undefined
    const normalizedPath = typeof pathname === 'string' && pathname ? path.normalize(pathname) : undefined
    if (!normalizedPath && !normalizedTabId) return
    const filePath = this.getBufferStoreInfo(restoreBufferId).filePath
    const map = this._getClosedTabsSinceWrite()
    let entry = map.get(filePath)
    if (!entry) {
      entry = { seq: 0, records: [] }
      map.set(filePath, entry)
    }
    this._closeSeq = (this._closeSeq ?? 0) + 1
    entry.seq = this._closeSeq
    entry.records.push({
      seq: this._closeSeq,
      ...(normalizedTabId ? { tabId: normalizedTabId } : {}),
      ...(normalizedPath ? { pathname: normalizedPath } : {})
    })
  }

  clearClosedTab(restoreBufferId: string | undefined, pathname?: string, tabId?: string): void {
    if (!restoreBufferId) return
    const normalizedTabId = typeof tabId === 'string' && tabId ? tabId : undefined
    const normalizedPath = typeof pathname === 'string' && pathname ? path.normalize(pathname) : undefined
    if (!normalizedPath && !normalizedTabId) return
    const filePath = this.getBufferStoreInfo(restoreBufferId).filePath
    const map = this._getClosedTabsSinceWrite()
    const entry = map.get(filePath)
    if (!entry) return
    entry.records = entry.records.filter((rec) => {
      if (normalizedTabId && rec.tabId && rec.tabId === normalizedTabId) return false
      if (normalizedPath && rec.pathname && isSameRecordedPath(rec.pathname, normalizedPath)) {
        return false
      }
      return true
    })
    if (entry.records.length === 0) {
      map.delete(filePath)
    } else {
      entry.seq = entry.records.reduce((max, rec) => (rec.seq > max ? rec.seq : max), 0)
    }
  }

  private _getPendingWrites(): Map<string, PendingWrite> {
    // Some recovery tests construct this class without Electron's constructor;
    // initialize lazily so that path still exercises the production queue.
    if (!this._pendingWrites) this._pendingWrites = new Map()
    return this._pendingWrites
  }

  private _getLastWrittenStateFingerprints(): Map<string, string> {
    if (!this._lastWrittenStateFingerprints) this._lastWrittenStateFingerprints = new Map()
    return this._lastWrittenStateFingerprints
  }

  private _enqueueBufferWrite(filePath: string, newState: unknown): Promise<void> {
    const state = sanitizeBufferStateSync(normalizeBufferStoreState(newState))
    const { fingerprint, serialized } = serializeForFingerprint(state)
    const pendingWrites = this._getPendingWrites()
    const existingPending = pendingWrites.get(filePath)
    const hasInFlightOrQueued = Boolean(existingPending?.running || existingPending?.next)
    const lastWrittenStateFingerprints = this._getLastWrittenStateFingerprints()
    if (!hasInFlightOrQueued && lastWrittenStateFingerprints.get(filePath) === fingerprint) {
      return Promise.resolve()
    }

    let pending = existingPending
    if (!pending) {
      pending = { running: null, next: null, drainPromise: null }
      pendingWrites.set(filePath, pending)
    }
    const pendingEntry = pending

    const running = pendingEntry.running
    if (!pendingEntry.next && running?.fingerprint === fingerprint) {
      return new Promise<void>((resolve, reject) => {
        running.waiters.push({ resolve, reject })
      })
    }

    const next = pendingEntry.next
    if (next?.fingerprint === fingerprint) {
      return new Promise<void>((resolve, reject) => {
        next.waiters.push({ resolve, reject })
      })
    }

    const enqueueSeq = this._closeSeq ?? 0
    const result = new Promise<void>((resolve, reject) => {
      const task: RecoveryWriteTask = {
        state,
        fingerprint,
        serialized,
        enqueueSeq,
        waiters: [{ resolve, reject }]
      }

      if (pendingEntry.next) {
        // Only one not-yet-started snapshot is needed. A newer snapshot
        // supersedes it while all callers still await the eventual write.
        pendingEntry.next = {
          state,
          fingerprint,
          serialized,
          enqueueSeq,
          waiters: pendingEntry.next.waiters.concat(task.waiters)
        }
      } else {
        pendingEntry.next = task
      }
    })

    if (!pendingEntry.running && !pendingEntry.drainPromise) {
      pendingEntry.drainPromise = this._drainBufferWrites(filePath, pendingEntry).finally(() => {
        pendingEntry.drainPromise = null
      })
    }
    return result
  }

  hasPendingWrites(): boolean {
    const pendingWrites = this._getPendingWrites()
    for (const pending of pendingWrites.values()) {
      if (pending.running || pending.next || pending.drainPromise) {
        return true
      }
    }
    return false
  }

  flushPendingCloseCleanupsSync(): void {
    const pendingCleanups = this._getPendingCloseCleanups()
    if (pendingCleanups.size === 0) return
    const closedTabsMap = this._getClosedTabsSinceWrite()
    for (const [filePath, cleanup] of Array.from(pendingCleanups.entries())) {
      pendingCleanups.delete(filePath)
      const remainingClosed = closedTabsMap.get(filePath)
      if (remainingClosed && remainingClosed.records.length > 0) {
        this._applyCloseCleanupSync(filePath, cleanup)
      }
    }
  }

  async drainPendingWrites(timeoutMs = 1500): Promise<boolean> {
    const deadline = Date.now() + Math.max(0, timeoutMs)
    while (true) {
      const pendingWrites = this._getPendingWrites()
      const drains: Promise<void>[] = []
      for (const pending of pendingWrites.values()) {
        if (pending.drainPromise) {
          drains.push(pending.drainPromise.catch(() => undefined))
        }
      }
      if (drains.length === 0) {
        return !this.hasPendingWrites()
      }

      const remainingMs = deadline - Date.now()
      if (remainingMs <= 0) {
        this.flushPendingCloseCleanupsSync()
        return false
      }

      let timedOut = false
      let timeoutId: ReturnType<typeof setTimeout> | undefined
      const timeoutPromise = new Promise<void>((resolve) => {
        timeoutId = setTimeout(() => {
          timedOut = true
          resolve()
        }, remainingMs)
      })
      try {
        await Promise.race([Promise.all(drains), timeoutPromise])
      } finally {
        if (timeoutId !== undefined) clearTimeout(timeoutId)
      }
      if (timedOut) {
        this.flushPendingCloseCleanupsSync()
        return false
      }
    }
  }

  private async _drainBufferWrites(filePath: string, pending: PendingWrite): Promise<void> {
    const pendingWrites = this._getPendingWrites()
    const lastWrittenStateFingerprints = this._getLastWrittenStateFingerprints()
    const closedTabsMap = this._getClosedTabsSinceWrite()
    while (pending.next) {
      const task = pending.next
      pending.next = null
      pending.running = task

      try {
        await this.writeBufferStoreFile(filePath, task.state, task.serialized)
        lastWrittenStateFingerprints.set(filePath, task.fingerprint)
        const closedEntry = closedTabsMap.get(filePath)
        if (closedEntry) {
          closedEntry.records = closedEntry.records.filter((rec) => rec.seq > task.enqueueSeq)
          if (closedEntry.records.length === 0) {
            closedTabsMap.delete(filePath)
          } else {
            closedEntry.seq = closedEntry.records.reduce(
              (max, rec) => (rec.seq > max ? rec.seq : max),
              0
            )
          }
        }
        task.waiters.forEach(({ resolve }) => resolve())
      } catch (error) {
        task.waiters.forEach(({ reject }) => reject(error))
      } finally {
        pending.running = null
      }
    }

    if (!pending.running && !pending.next) {
      pendingWrites.delete(filePath)
      const pendingClose = this._getPendingCloseCleanups().get(filePath)
      if (pendingClose) {
        this._getPendingCloseCleanups().delete(filePath)
        const remainingClosed = closedTabsMap.get(filePath)
        if (remainingClosed && remainingClosed.records.length > 0) {
          this._applyCloseCleanupSync(filePath, pendingClose)
        }
      }
    }
  }

  async updateBufferState(e: IpcMainInvokeEvent, newState: unknown): Promise<boolean> {
    const win = BrowserWindow.fromWebContents(e.sender)
    const restoreBufferId = (win as unknown as { restoreBufferId?: string })?.restoreBufferId

    if (!restoreBufferId) {
      console.warn('No restoreBufferId found for window, skipping buffer state update')
      return false
    }

    const bufferStore = this.getBufferStoreInfo(restoreBufferId)
    await this._enqueueBufferWrite(bufferStore.filePath, newState)
    return true
  }

  getUnUsedBufferUUID(): string {
    // crypto.randomUUID() provides enough uniqueness that scanning every
    // recovery file before opening each new window only adds cold-start I/O.
    return crypto.randomUUID()
  }

  _listenForIpcMain(): void {
    ipcMain.handle('update-buffer-state', (e, newState) => {
      return this.updateBufferState(e, newState)
    })
  }
}

export default EditorBufferStore
