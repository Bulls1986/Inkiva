import path from 'node:path'
import { writeFile } from '../filesystem'
import type { DocumentWriteResult } from '../filesystem/writeQueue'
import {
  encodeMarkdownBuffer,
  writeMarkdownFile,
  type MarkdownDocumentOptions
} from '../filesystem/markdown'
import { isEncryptedFileOnDisk } from './documentEncryption'
import { documentEncryptionSessions } from './encryptionSessionStore'

export interface EncryptedAwareSaveResult {
  isEncrypted: boolean
  expectedWatcherContent: string
  writeResult?: DocumentWriteResult
}

/**
 * Persist a tab's markdown to disk, transparently encrypting in memory when the
 * tab has an active encryption session and refusing to clobber an encrypted
 * disk file with plaintext when locked.
 */
const extractWindowIdFromScope = (scope?: string): number | undefined => {
  if (!scope) return undefined
  const match = /^win:(-?\d+):/.exec(scope)
  if (!match) return undefined
  const parsed = Number(match[1])
  return Number.isSafeInteger(parsed) ? parsed : undefined
}

export const writeTabMarkdownToDisk = async(input: {
  tabId: string
  windowId?: number
  revisionScope?: string
  filePath: string
  markdown: string
  options: MarkdownDocumentOptions
  revision?: number
  /**
   * Optional single-shot guard invoked after writing an encrypted envelope and
   * before rebinding the active encryption session's pathname, so a late
   * Save As completion can never regress session pathname back to an older path.
   */
  onBeforePathnameUpdate?: () => boolean
  /**
   * Optional synchronous guard checked right before creating/writing the
   * temp file and immediately before the atomic `renameSync` replace so a
   * paused older save can never overwrite or recreate a superseded path.
   */
  beforeCommit?: () => void
  /**
   * Optional monotonic file commit version observed when this write started.
   */
  baseFileVersion?: number
}): Promise<EncryptedAwareSaveResult> => {
  const {
    tabId,
    windowId,
    revisionScope = tabId,
    filePath,
    markdown,
    options,
    revision,
    onBeforePathnameUpdate,
    beforeCommit,
    baseFileVersion
  } = input
  const resolvedWindowId = windowId ?? extractWindowIdFromScope(revisionScope)
  const extension = path.extname(filePath) || '.md'

  if (documentEncryptionSessions.hasActiveSession(tabId, resolvedWindowId)) {
    const encodedPlaintext = encodeMarkdownBuffer(markdown, options)
    let envelope: string | null
    try {
      envelope = documentEncryptionSessions.encryptForTab(tabId, encodedPlaintext, resolvedWindowId)
    } finally {
      encodedPlaintext.fill(0)
    }
    if (!envelope) {
      throw new Error('Encrypted document session disappeared before save.')
    }
    const writeResult = await writeFile(
      filePath,
      Buffer.from(envelope, 'utf8'),
      extension,
      undefined,
      revision,
      revisionScope,
      beforeCommit,
      baseFileVersion
    )
    if (!writeResult || writeResult.written) {
      if (onBeforePathnameUpdate ? onBeforePathnameUpdate() : true) {
        documentEncryptionSessions.updatePathname(tabId, filePath, resolvedWindowId)
      } else {
        // Keep ciphertext path marked encrypted without regressing the session's active pathname.
        documentEncryptionSessions.markEncryptedPath(filePath)
      }
    }
    return {
      isEncrypted: true,
      expectedWatcherContent: envelope,
      writeResult
    }
  }

  if (await isEncryptedFileOnDisk(filePath) || documentEncryptionSessions.isEncryptedPath(filePath)) {
    throw new Error('Encrypted document is locked; unlock before saving.')
  }

  const writeResult = await writeMarkdownFile(
    filePath,
    markdown,
    options,
    revision,
    revisionScope,
    beforeCommit,
    baseFileVersion
  )
  return {
    isEncrypted: false,
    expectedWatcherContent: markdown,
    writeResult
  }
}
