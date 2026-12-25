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
export const writeTabMarkdownToDisk = async(input: {
  tabId: string
  revisionScope?: string
  filePath: string
  markdown: string
  options: MarkdownDocumentOptions
  revision?: number
}): Promise<EncryptedAwareSaveResult> => {
  const { tabId, revisionScope = tabId, filePath, markdown, options, revision } = input
  const extension = path.extname(filePath) || '.md'

  if (documentEncryptionSessions.hasActiveSession(tabId)) {
    const encodedPlaintext = encodeMarkdownBuffer(markdown, options)
    let envelope: string | null
    try {
      envelope = documentEncryptionSessions.encryptForTab(tabId, encodedPlaintext)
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
      revisionScope
    )
    if (!writeResult || writeResult.written) {
      documentEncryptionSessions.updatePathname(tabId, filePath)
    }
    return {
      isEncrypted: true,
      expectedWatcherContent: envelope,
      writeResult
    }
  }

  if (await isEncryptedFileOnDisk(filePath)) {
    throw new Error('Encrypted document is locked; unlock before saving.')
  }

  const writeResult = await writeMarkdownFile(filePath, markdown, options, revision, revisionScope)
  return {
    isEncrypted: false,
    expectedWatcherContent: markdown,
    writeResult
  }
}
