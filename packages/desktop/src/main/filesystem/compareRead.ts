import fsPromises from 'node:fs/promises'
import type { CompareFileReadResult, ComparePairReadResult } from '@shared/types/git'

export const MAX_COMPARE_FILE_BYTES = 10 * 1024 * 1024

/**
 * Reads a local Markdown/text file read-only for side-by-side comparison,
 * enforcing a 10 MB UTF-8 size cap before reading bytes into memory.
 */
export async function readCompareMarkdownFile(
  filePath: string,
  maxBytes: number = MAX_COMPARE_FILE_BYTES
): Promise<CompareFileReadResult> {
  if (!filePath || typeof filePath !== 'string') {
    return {
      ok: false,
      filePath: String(filePath ?? ''),
      errorCode: 'NOT_FOUND',
      message: 'File path is required'
    }
  }

  let stats
  try {
    stats = await fsPromises.stat(filePath)
  } catch (err) {
    const code = (err as NodeJS.ErrnoException | null)?.code
    return {
      ok: false,
      filePath,
      errorCode: code === 'ENOENT' ? 'NOT_FOUND' : 'READ_ERROR',
      message: err instanceof Error ? err.message : String(err)
    }
  }

  if (!stats.isFile()) {
    return {
      ok: false,
      filePath,
      errorCode: 'NOT_A_FILE',
      message: 'Target path is not a regular file'
    }
  }

  if (stats.size > maxBytes) {
    return {
      ok: false,
      filePath,
      errorCode: 'FILE_TOO_LARGE',
      message: `File exceeds the ${Math.round(maxBytes / (1024 * 1024))} MB comparison limit`,
      sizeBytes: stats.size,
      maxBytes
    }
  }

  try {
    const buf = await fsPromises.readFile(filePath)
    if (buf.byteLength > maxBytes) {
      return {
        ok: false,
        filePath,
        errorCode: 'FILE_TOO_LARGE',
        message: `File exceeds the ${Math.round(maxBytes / (1024 * 1024))} MB comparison limit`,
        sizeBytes: buf.byteLength,
        maxBytes
      }
    }
    let content = buf.toString('utf8')
    if (content.charCodeAt(0) === 0xfeff) {
      content = content.slice(1)
    }
    return {
      ok: true,
      filePath,
      content,
      sizeBytes: buf.byteLength
    }
  } catch (err) {
    return {
      ok: false,
      filePath,
      errorCode: 'READ_ERROR',
      message: err instanceof Error ? err.message : String(err)
    }
  }
}

export async function readCompareMarkdownPair(
  leftPath: string,
  rightPath: string,
  maxBytes: number = MAX_COMPARE_FILE_BYTES
): Promise<ComparePairReadResult> {
  const [left, right] = await Promise.all([
    readCompareMarkdownFile(leftPath, maxBytes),
    readCompareMarkdownFile(rightPath, maxBytes)
  ])
  if (!left.ok) {
    return { ok: false, failedSide: 'left', error: left }
  }
  if (!right.ok) {
    return { ok: false, failedSide: 'right', error: right }
  }
  return { ok: true, left, right }
}
