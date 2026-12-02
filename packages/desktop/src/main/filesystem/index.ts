import { readlinkSync, ensureDir } from 'fs-extra'
import path from 'path'
import { isDirectory, isFile, isSymbolicLink } from 'common/filesystem'
import { DocumentWriteQueue, type DocumentWriteResult } from './writeQueue'
import { atomicWriteWithIdentityReceipt } from './atomicSaveReceipt'
import { getCollapseStateStore } from '../documentState/collapseStateService'
import { rekeyImageDimensionsAfterVerifiedSave } from '../pdfPreview/imageDimensionService'

const documentWriteQueue = new DocumentWriteQueue()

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

export const writeFile = async(
  pathname: string,
  content: string | Buffer,
  extension?: string,
  options: BufferEncoding | undefined = 'utf-8',
  revision?: number
): Promise<DocumentWriteResult> => {
  if (!pathname) {
    return Promise.reject(new Error('[ERROR] Cannot save file without path.'))
  }
  pathname = !extension || pathname.endsWith(extension) ? pathname : `${pathname}${extension}`

  return documentWriteQueue.enqueue({
    pathname,
    revision,
    write: async() => {
      // write-file-atomic does not create parent directories; recreate a moved
      // or deleted folder first so an (auto)save into it still succeeds (#3509).
      // Only do this when the parent does not already exist. On Windows fs.mkdir
      // returns EPERM (not EEXIST) for an existing volume root (e.g. "E:\"), so
      // for an existing parent — drive roots included — ensureDir would throw
      // and block saving directly to a drive root instead of being a harmless
      // no-op (#5150).
      const dir = path.dirname(pathname)
      if (!isDirectory(dir)) {
        await ensureDir(dir)
      }

      // Durable atomic save with four-point `tmpfileCreated` physical identity
      // receipt verification (C-02): migrate collapse state and image dimension
      // records only when pre-write, tmpfile, post-rename realpath/identity,
      // and written byte length all confirm continuous file ownership.
      await atomicWriteWithIdentityReceipt({
        pathname,
        content,
        encoding: options,
        onVerifiedRekey: async(previousKey, nextKey) => {
          try {
            await Promise.all([
              getCollapseStateStore().rekey(previousKey, nextKey),
              rekeyImageDimensionsAfterVerifiedSave(previousKey, nextKey)
            ])
          } catch {
            // Verified rekey bookkeeping must never turn an already written
            // document into a failed save; degrade silently.
          }
        }
      })
    }
  })
}
