import path from 'node:path'
import { writeFile } from '../filesystem'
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
}

/**
 * Persist a tab's markdown to disk, transparently encrypting in memory when the
 * tab has an active encryption session and refusing to clobber an encrypted
 * disk file with plaintext when locked.
 */
export const writeTabMarkdownToDisk = async(input: {
  tabId: string
  filePath: string
  markdown: string
  options: MarkdownDocumentOptions
  revision?: number
}): Promise<EncryptedAwareSaveResult> => {
  const { tabId, filePath, markdown, options, revision } = input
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
    documentEncryptionSessions.updatePathname(tabId, filePath)
    await writeFile(filePath, Buffer.from(envelope, 'utf8'), extension, undefined, revision)
    return {
      isEncrypted: true,
      expectedWatcherContent: envelope
    }
  }

  if (await isEncryptedFileOnDisk(filePath)) {
    throw new Error('Encrypted document is locked; unlock before saving.')
  }

  await writeMarkdownFile(filePath, markdown, options, revision)
  return {
    isEncrypted: false,
    expectedWatcherContent: markdown
  }
}
