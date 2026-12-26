import { readlinkSync, ensureDir } from 'fs-extra'
import fs, { constants as fsConstants } from 'node:fs'
import { createHash } from 'node:crypto'
import fsPromises from 'node:fs/promises'
import { performance } from 'node:perf_hooks'
import path from 'path'
import log from 'electron-log'
import { isDirectory, isFile, isSymbolicLink } from 'common/filesystem'
import {
  DocumentWriteQueue,
  DocumentWriteScopeRegistry,
  WriteFileConflictError,
  WriteFileExternalConflictError,
  WritePathOpSupersededError,
  WriteScopeRetiredError,
  type DocumentWriteResult,
  type WindowWriteGeneration,
  type WriteScopeIdentity
} from './writeQueue'
import { canonicalizeFsPath } from './pathCaseSensitivity'

export {
  WriteFileConflictError,
  WriteFileExternalConflictError,
  WritePathOpSupersededError,
  WriteScopeRetiredError
}
import { atomicWriteWithIdentityReceipt, roundDurationMs } from './atomicSaveReceipt'
import { createSaveFailureError } from './saveError'
import { getCollapseStateStore } from '../documentState/collapseStateService'
import { getReviewAnnotationStore } from '../documentState/reviewAnnotationStore'
import { getViewStateStore } from '../documentState/viewStateStore'
import { rekeyImageDimensionsAfterVerifiedSave } from '../pdfPreview/imageDimensionService'
import { mainPerformance } from '../performance/runtime'

const documentWriteScopeRegistry = new DocumentWriteScopeRegistry()
const documentWriteQueue = new DocumentWriteQueue({
  isScopeRetired: (pathname, scope) => documentWriteScopeRegistry.isScopeRetired(scope) && Boolean(pathname)
})

/**
 * Normalize the path into an absolute path and resolves the link target if needed.
 *
 * Returns the absolute path and resolved link, or an empty string if the link
 * target cannot be resolved.
 */
export const normalizeAndResolvePath = (pathname: string): string => {
  if (isSymbolicLink(pathname)) {
    const absPath = path.dirname(pathname)
    const targetPath = path.resolve(absPath, readlinkSync(pathname))
    if (isFile(targetPath) || isDirectory(targetPath)) {
      return path.resolve(targetPath)
    }
    console.error(`Cannot resolve link target "${pathname}" (${targetPath}).`)
    return ''
  }
  return path.resolve(pathname)
}

/**
 * BL-058: `write-file-atomic` renames a temp file over the target, which on
 * POSIX only requires write access to the parent directory — a chmod-444
 * target would be silently replaced, destroying the original content. Verify
 * an existing target is writable before any write begins and refuse with a
 * structured EACCES error instead. Missing targets (new files) are unaffected.
 */
export const ensureExistingTargetWritable = async(resolvedPath: string): Promise<void> => {
  try {
    await fsPromises.access(resolvedPath, fsConstants.W_OK)
  } catch (err) {
    const code = (err as NodeJS.ErrnoException).code
    if (code === 'ENOENT') {
      return
    }
    if (code === 'EACCES' || code === 'EPERM') {
      throw createSaveFailureError('EACCES')
    }
    throw err
  }
}

export const runInDocumentWriteQueue = <T>(
  pathname: string,
  task: () => Promise<T>
): Promise<T> => {
  return documentWriteQueue.enqueueTask(pathname, task)
}

export const issueDocumentWriteWindowGeneration = (windowId: number): WindowWriteGeneration => {
  return documentWriteScopeRegistry.issueWindowGeneration(windowId)
}

export const getActiveDocumentWriteWindowGeneration = (
  windowId: number
): WindowWriteGeneration | null => {
  return documentWriteScopeRegistry.getActiveWindowGeneration(windowId)
}

export const isDocumentWriteGenerationActive = (
  windowId: number,
  windowGeneration: number | undefined
): boolean => {
  return documentWriteScopeRegistry.isGenerationActive(windowId, windowGeneration)
}

export const resolveBoundDocumentWriteScope = (
  windowId: number,
  tabId: string,
  writeMeta?: WriteScopeIdentity
): string | null => {
  return documentWriteScopeRegistry.resolveBoundScope(windowId, tabId, writeMeta)
}

export const getDocumentWriteScope = (windowId: number, tabId: string): string => {
  return documentWriteScopeRegistry.getScope(windowId, tabId)
}

export const isDocumentWriteScopeRetired = (pathname: string, revisionScope: string): boolean => {
  return documentWriteQueue.isScopeRetired(pathname, revisionScope)
}

export const isDocumentTabWriteRetired = (
  windowId: number,
  tabId: string | undefined,
  pathname: string,
  writeMeta?: WriteScopeIdentity
): boolean => {
  if (!tabId) return false
  if (writeMeta !== undefined && !isDocumentWriteGenerationActive(windowId, writeMeta.windowGeneration)) {
    return true
  }
  const boundScope = resolveBoundDocumentWriteScope(windowId, tabId, writeMeta)
  if (boundScope) {
    return documentWriteScopeRegistry.isScopeRetired(boundScope) ||
      isDocumentWriteScopeRetired(pathname, boundScope)
  }
  if (writeMeta?.windowGeneration !== undefined) {
    const genScope = `win:${windowId}:g:${writeMeta.windowGeneration}:tab:${tabId}`
    return documentWriteScopeRegistry.isScopeRetired(genScope) ||
      isDocumentWriteScopeRetired(pathname, genScope)
  }
  const fallbackScope = getDocumentWriteScope(windowId, tabId)
  return documentWriteScopeRegistry.isScopeRetired(fallbackScope) ||
    isDocumentWriteScopeRetired(pathname, fallbackScope)
}

export const getDocumentFileCommitVersion = (pathname: string): number => {
  return documentWriteQueue.getFileCommitVersion(pathname)
}

export const observeDocumentFileVersion = (
  pathname: string,
  revisionScope: string,
  options?: { version?: number; reset?: boolean }
): number => {
  return documentWriteQueue.observeFileVersion(pathname, revisionScope, options)
}

export const observeDocumentDiskDigest = (
  pathname: string,
  revisionScope: string,
  diskDigest: string,
  options?: { reset?: boolean }
): void => {
  documentWriteQueue.observeDiskDigest(pathname, revisionScope, diskDigest, options)
}

export const clearDocumentDiskDigest = (
  pathname: string,
  revisionScope: string | undefined
): void => {
  documentWriteQueue.clearObservedDiskDigest(pathname, revisionScope)
}

export const isDocumentDiskDigestConflictSync = (
  pathname: string,
  revisionScope: string | undefined
): boolean => {
  const expected = documentWriteQueue.getObservedDiskDigest(pathname, revisionScope)
  if (!expected) return false
  let currentBytes: Buffer
  try {
    currentBytes = fs.readFileSync(pathname)
  } catch (err) {
    const code = (err as NodeJS.ErrnoException | null)?.code
    if (code === 'ENOENT') {
      // Missing/deleted target falls through to existing recreate behavior (#3509).
      return false
    }
    return false
  }
  const actual = createHash('sha256').update(currentBytes).digest('hex')
  return actual !== expected
}

export const recordDocumentFileCommit = (
  pathname: string,
  revisionScope: string | undefined
): number => {
  return documentWriteQueue.recordFileCommit(pathname, revisionScope)
}

export const isDocumentFileVersionConflict = (
  pathname: string,
  revisionScope: string | undefined,
  baseFileVersion: number | undefined
): boolean => {
  return documentWriteQueue.isFileVersionConflict(pathname, revisionScope, baseFileVersion)
}

/**
 * Resolve the effective write scope & conflict status for encryption IPC calls
 * (which may arrive either with explicit `writeMeta` or as legacy calls with
 * only `(windowId, tabId, pathname)`).
 */
export const resolveEncryptionWriteScope = (
  windowId: number,
  tabId: string,
  pathname: string,
  writeMeta?: WriteScopeIdentity & { baseFileVersion?: number }
): { scope: string | undefined; baseFileVersion: number | undefined; conflict: boolean } => {
  const bound = resolveBoundDocumentWriteScope(windowId, tabId, writeMeta)
  if (bound) {
    const baseFileVersion =
      typeof writeMeta?.baseFileVersion === 'number' &&
      Number.isSafeInteger(writeMeta.baseFileVersion) &&
      writeMeta.baseFileVersion >= 0
        ? writeMeta.baseFileVersion
        : undefined
    return {
      scope: bound,
      baseFileVersion,
      conflict: documentWriteQueue.isFileVersionConflict(pathname, bound, baseFileVersion)
    }
  }
  const activeGen = documentWriteScopeRegistry.getActiveWindowGeneration(windowId)
  if (activeGen) {
    const windowPrefix = `win:${windowId}:g:${activeGen.windowGeneration}:`
    const observedMatch = documentWriteQueue.findObservedScopeForWindowTab(
      pathname,
      windowPrefix,
      tabId
    )
    if (observedMatch) {
      return {
        scope: observedMatch.scope,
        baseFileVersion: observedMatch.baseFileVersion,
        conflict: observedMatch.conflict
      }
    }
    return {
      scope: `win:${windowId}:g:${activeGen.windowGeneration}:tab:${tabId}`,
      baseFileVersion: undefined,
      conflict: false
    }
  }
  return { scope: undefined, baseFileVersion: undefined, conflict: false }
}

export interface CommittedAssetRelocation {
  windowId: number
  tabId: string
  tabInstanceId?: string
  opSeq?: number
  fromDocPath: string
  toDocPath: string
  oldAssetsDir: string
  newAssetsDir: string
  commitVersion: number
  rewrite: (
    markdown: string,
    fromDocPath: string,
    toDocPath: string
  ) => { markdown: string; rewrittenCount: number }
}

const MAX_COMMITTED_ASSET_RELOCATIONS = 128
let assetRelocationSeq = 0
const committedAssetRelocations: CommittedAssetRelocation[] = []

export const getAssetRelocationVersion = (): number => assetRelocationSeq

export const recordCommittedAssetRelocation = (
  entry: Omit<CommittedAssetRelocation, 'commitVersion'>
): number => {
  const version = ++assetRelocationSeq
  committedAssetRelocations.push({ ...entry, commitVersion: version })
  if (committedAssetRelocations.length > MAX_COMMITTED_ASSET_RELOCATIONS) {
    committedAssetRelocations.splice(0, committedAssetRelocations.length - MAX_COMMITTED_ASSET_RELOCATIONS)
  }
  return version
}

export const applyCommittedAssetRelocations = (input: {
  windowId: number
  tabId: string
  writeMeta?: WriteScopeIdentity
  markdown: string
  fromDocPath: string
  toDocPath: string
  baseAssetRelocationVersion: number
}): { markdown: string; rewrittenCount: number } => {
  const { windowId, tabId, writeMeta, fromDocPath, toDocPath, baseAssetRelocationVersion } = input
  if (committedAssetRelocations.length === 0) {
    return { markdown: input.markdown, rewrittenCount: 0 }
  }
  let currentMarkdown = input.markdown
  let totalRewritten = 0
  let currentFromDoc = fromDocPath
  const tabInst =
    typeof writeMeta?.tabInstanceId === 'string' && writeMeta.tabInstanceId
      ? writeMeta.tabInstanceId
      : undefined
  for (const reloc of committedAssetRelocations) {
    if (reloc.commitVersion <= baseAssetRelocationVersion) continue
    if (reloc.windowId !== windowId) continue
    const sameTab = tabInst
      ? reloc.tabInstanceId === tabInst
      : reloc.tabId === tabId
    if (!sameTab) continue
    const res = reloc.rewrite(currentMarkdown, currentFromDoc || reloc.fromDocPath, toDocPath)
    if (res.rewrittenCount > 0) {
      currentMarkdown = res.markdown
      totalRewritten += res.rewrittenCount
      currentFromDoc = toDocPath
    }
  }
  return { markdown: currentMarkdown, rewrittenCount: totalRewritten }
}

export const getCommittedDocumentPath = (
  windowId: number,
  tabId: string,
  writeMeta?: WriteScopeIdentity
): string | undefined => {
  return documentWriteScopeRegistry.getCommittedPath(windowId, tabId, writeMeta)
}

export const isDocumentPathOpStale = (
  windowId: number,
  tabId: string,
  writeMeta?: WriteScopeIdentity
): boolean => {
  return documentWriteScopeRegistry.isPathOpStale(windowId, tabId, writeMeta)
}

export const tryCommitDocumentPathOp = (
  windowId: number,
  tabId: string,
  writeMeta?: WriteScopeIdentity,
  nextPathname?: string
): boolean => {
  return documentWriteScopeRegistry.tryCommitPathOp(windowId, tabId, writeMeta, nextPathname)
}

export const getDocumentWriteScopeStats = () => {
  return documentWriteScopeRegistry.getStats()
}

const activeTabPathMutations = new Map<string, Promise<void>>()

const acquireOrderedLockKeys = async(keys: readonly string[]): Promise<() => void> => {
  const sorted = Array.from(new Set(keys)).sort()
  const releases: Array<() => void> = []
  for (const key of sorted) {
    const prev = activeTabPathMutations.get(key) ?? Promise.resolve()
    let release!: () => void
    const current = new Promise<void>((resolve) => {
      release = resolve
    })
    const chained = prev.then(() => current)
    activeTabPathMutations.set(key, chained)
    await prev
    releases.push(() => {
      release()
      if (activeTabPathMutations.get(key) === chained) {
        activeTabPathMutations.delete(key)
      }
    })
  }
  return () => {
    for (let i = releases.length - 1; i >= 0; i -= 1) {
      releases[i]()
    }
  }
}

/**
 * Check synchronously whether an exclusive path mutation (`mt::rename`, `Save As`,
 * `assetsRename`, rollback) currently holds `pathname`.
 */
export const isDocumentPathMutationActive = (pathname: string): boolean => {
  if (!pathname) return false
  return activeTabPathMutations.has(`path:${canonicalizeFsPath(pathname)}`)
}

/**
 * Wait until no exclusive path mutation holds any of `paths` without acquiring
 * a lock that could block an explicit Save As or Rename behind a stalled autosave.
 * Used by ordinary already-pathed saves so they never race between a rename's
 * existence checks and its filesystem move, while preserving stalled-autosave non-blocking.
 */
export const waitForActiveDocumentPathMutations = async(
  paths: readonly (string | undefined | null)[]
): Promise<void> => {
  while (true) {
    const waits: Array<Promise<void>> = []
    if (paths) {
      for (const p of paths) {
        if (typeof p === 'string' && p.length > 0) {
          const active = activeTabPathMutations.get(`path:${canonicalizeFsPath(p)}`)
          if (active) waits.push(active)
        }
      }
    }
    if (waits.length === 0) return
    await Promise.all(waits)
  }
}

/**
 * Serialize ordinary exclusive ops (e.g. encryption writes) on canonical file paths
 * with path-mutating commits using the exact same sorted `path:<canonical>` key
 * namespace (Lock 1 -> Lock 2, deadlock-free).
 */
export const runExclusiveDocumentPaths = async<T>(
  paths: readonly (string | undefined | null)[],
  task: () => Promise<T>
): Promise<T> => {
  const keys: string[] = []
  for (const p of paths) {
    if (typeof p === 'string' && p.length > 0) {
      keys.push(`path:${canonicalizeFsPath(p)}`)
    }
  }
  if (keys.length === 0) {
    return task()
  }
  const releaseAll = await acquireOrderedLockKeys(keys)
  try {
    return await task()
  } finally {
    releaseAll()
  }
}

/**
 * Serialize path-mutating commits (Save As, untitled save-to-path, ordinary
 * rename, move-to, and assetsRename) for the same window + tab instance AND
 * across any canonical file paths involved so neither same-tab nor cross-window
 * operations can race and clobber a newer draft or move the old source / assets.
 */
export const runExclusiveDocumentPathMutation = async<T>(
  windowId: number,
  tabId: string,
  writeMeta: WriteScopeIdentity | undefined,
  task: () => Promise<T>,
  paths?: readonly (string | undefined | null)[]
): Promise<T> => {
  const keys: string[] = []
  const scopeKey =
    typeof writeMeta?.tabInstanceId === 'string' && writeMeta.tabInstanceId
      ? `win:${windowId}:inst:${writeMeta.tabInstanceId}`
      : `win:${windowId}:tab:${tabId}`
  keys.push(scopeKey)
  if (paths) {
    for (const p of paths) {
      if (typeof p === 'string' && p.length > 0) {
        keys.push(`path:${canonicalizeFsPath(p)}`)
      }
    }
  }
  const releaseAll = await acquireOrderedLockKeys(keys)
  try {
    return await task()
  } finally {
    releaseAll()
  }
}

export const retireDocumentWriteScope = (
  pathname: string,
  revisionScopeOrTabId: string,
  windowId?: number,
  writeMeta?: WriteScopeIdentity
): boolean => {
  if (windowId !== undefined) {
    if (writeMeta !== undefined) {
      const scope = documentWriteScopeRegistry.retireTab(windowId, revisionScopeOrTabId, writeMeta)
      if (!scope) return false
      documentWriteQueue.retireScope(pathname, scope)
      documentWriteQueue.retireScopeEverywhere(scope)
      return true
    }
    const scope = documentWriteScopeRegistry.retireTab(windowId, revisionScopeOrTabId)
    if (!scope) return false
    documentWriteQueue.retireScope(pathname, scope)
    documentWriteQueue.retireScopeEverywhere(scope)
    return true
  }
  documentWriteQueue.retireScope(pathname, revisionScopeOrTabId)
  return true
}

export const retireDocumentWriteWindow = (windowId: number): void => {
  const prefix = documentWriteScopeRegistry.retireWindow(windowId)
  if (prefix) {
    documentWriteQueue.retireWindow(prefix)
  }
}

export const writeFileDirect = async(
  pathname: string,
  content: string | Buffer,
  extension?: string,
  options: BufferEncoding | undefined = 'utf-8'
): Promise<void> => {
  if (!pathname) {
    throw new Error('[ERROR] Cannot save file without path.')
  }
  const resolvedPath = !extension || pathname.endsWith(extension) ? pathname : `${pathname}${extension}`

  // BL-058: refuse to silently replace a read-only existing target.
  await ensureExistingTargetWritable(resolvedPath)

  // write-file-atomic does not create parent directories; recreate a moved
  // or deleted folder first so an (auto)save into it still succeeds (#3509).
  // Only do this when the parent does not already exist. On Windows fs.mkdir
  // returns EPERM (not EEXIST) for an existing volume root (e.g. "E:\"), so
  // for an existing parent — drive roots included — ensureDir would throw
  // and block saving directly to a drive root instead of being a harmless
  // no-op (#5150).
  const dir = path.dirname(resolvedPath)
  if (!isDirectory(dir)) {
    await ensureDir(dir)
  }

  // Durable atomic save with four-point `tmpfileCreated` physical identity
  // receipt verification (C-02): migrate collapse state and image dimension
  // records only when pre-write, tmpfile, post-rename realpath/identity,
  // and written byte length all confirm continuous file ownership.
  await atomicWriteWithIdentityReceipt({
    pathname: resolvedPath,
    content,
    encoding: options,
    onVerifiedRekey: async(previousKey, nextKey) => {
      try {
        await Promise.all([
          getCollapseStateStore().rekey(previousKey, nextKey),
          getReviewAnnotationStore().rekey(previousKey, nextKey),
          getViewStateStore().rekey(previousKey, nextKey),
          rekeyImageDimensionsAfterVerifiedSave(previousKey, nextKey)
        ])
      } catch {
        // Verified rekey bookkeeping must never turn an already written
        // document into a failed save; degrade silently.
      }
    }
  })
}

export const writeFile = async(
  pathname: string,
  content: string | Buffer,
  extension?: string,
  options: BufferEncoding | undefined = 'utf-8',
  revision?: number,
  revisionScope?: string,
  beforeCommit?: () => void,
  baseFileVersion?: number
): Promise<DocumentWriteResult> => {
  if (!pathname) {
    return Promise.reject(new Error('[ERROR] Cannot save file without path.'))
  }
  pathname = !extension || pathname.endsWith(extension) ? pathname : `${pathname}${extension}`

  const enqueuedAt = performance.now()
  return documentWriteQueue.enqueue({
    pathname,
    revision,
    revisionScope,
    baseFileVersion,
    write: async() => {
      const writeStartedAt = performance.now()
      const queueWaitMs = roundDurationMs(writeStartedAt - enqueuedAt)
      const assertCanCommit = (): void => {
        if (revisionScope && documentWriteQueue.isScopeRetired(pathname, revisionScope)) {
          throw new WriteScopeRetiredError(pathname, revisionScope)
        }
        if (
          revisionScope &&
          documentWriteQueue.isFileVersionConflict(pathname, revisionScope, baseFileVersion)
        ) {
          throw new WriteFileConflictError(pathname, revisionScope)
        }
        if (revisionScope && isDocumentDiskDigestConflictSync(pathname, revisionScope)) {
          throw new WriteFileExternalConflictError(pathname, revisionScope)
        }
        beforeCommit?.()
      }

      // BL-058: refuse to silently replace a read-only existing target
      // (POSIX rename bypass) before any mutation begins.
      await ensureExistingTargetWritable(pathname)
      assertCanCommit()
      // write-file-atomic does not create parent directories; recreate a moved
      // or deleted folder first so an (auto)save into it still succeeds (#3509).
      // Only do this when the parent does not already exist. On Windows fs.mkdir
      // returns EPERM (not EEXIST) for an existing volume root (e.g. "E:\"), so
      // for an existing parent — drive roots included — ensureDir would throw
      // and block saving directly to a drive root instead of being a harmless
      // no-op (#5150).
      const dir = path.dirname(pathname)
      const ensureDirStart = performance.now()
      if (!isDirectory(dir)) {
        await ensureDir(dir)
      }
      const ensureDirMs = roundDurationMs(performance.now() - ensureDirStart)

      assertCanCommit()

      // Durable atomic save with four-point `tmpfileCreated` physical identity
      // receipt verification (C-02): migrate collapse state and image dimension
      // records only when pre-write, tmpfile, post-rename realpath/identity,
      // and written byte length all confirm continuous file ownership.
      const receipt = await atomicWriteWithIdentityReceipt({
        pathname,
        content,
        encoding: options,
        beforeCommit: assertCanCommit,
        onVerifiedRekey: async(previousKey, nextKey) => {
          try {
            await Promise.all([
              getCollapseStateStore().rekey(previousKey, nextKey),
              getReviewAnnotationStore().rekey(previousKey, nextKey),
              getViewStateStore().rekey(previousKey, nextKey),
              rekeyImageDimensionsAfterVerifiedSave(previousKey, nextKey)
            ])
          } catch {
            // Verified rekey bookkeeping must never turn an already written
            // document into a failed save; degrade silently.
          }
        }
      })

      if (revisionScope) {
        const writtenBuf =
          typeof content === 'string' ? Buffer.from(content, options ?? 'utf-8') : content
        const writtenDigest = createHash('sha256').update(writtenBuf).digest('hex')
        documentWriteQueue.setWrittenDiskDigest(pathname, revisionScope, writtenDigest)
      }

      if (mainPerformance.enabled) {
        const { preInspectMs, atomicWriteFsyncMs, postInspectMs, rekeyMs } =
          receipt.diagnostics.timings
        const totalMs = roundDurationMs(performance.now() - enqueuedAt)
        const payload = {
          queueWaitMs,
          ensureDirMs,
          preInspectMs,
          atomicWriteFsyncMs,
          postInspectMs,
          rekeyMs,
          totalMs,
          rekeyed: receipt.rekeyed
        }
        mainPerformance.recordSample('save.main.queueWait', 'ms', queueWaitMs, { phase: 'save' })
        mainPerformance.recordSample('save.main.atomicWriteFsync', 'ms', atomicWriteFsyncMs, {
          phase: 'save',
          metadata: { rekeyed: receipt.rekeyed }
        })
        mainPerformance.recordSample('save.main.preInspect', 'ms', preInspectMs, { phase: 'save' })
        mainPerformance.recordSample('save.main.postInspect', 'ms', postInspectMs, { phase: 'save' })
        mainPerformance.recordSample('save.main.rekey', 'ms', rekeyMs, { phase: 'save' })
        mainPerformance.recordSample('save.main.total', 'ms', totalMs, {
          phase: 'save',
          metadata: { rekeyed: receipt.rekeyed }
        })
        log.info('[save-perf] writeFile segmented timings', payload)
      }
    }
  })
}
