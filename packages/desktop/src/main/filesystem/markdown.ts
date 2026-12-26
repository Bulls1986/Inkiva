import { createHash } from 'node:crypto'
import fsPromises from 'fs/promises'
import { constants as fsConstants } from 'node:fs'
import path from 'path'
import log from 'electron-log'
import iconv from 'iconv-lite'
import { LINE_ENDING_REG, LF_LINE_ENDING_REG, CRLF_LINE_ENDING_REG } from '../config'
import { isDirectory2 } from 'common/filesystem'
import { isMarkdownFile } from 'common/filesystem/paths'
import { normalizeAndResolvePath, writeFile, writeFileDirect } from '../filesystem'
import type { DocumentWriteResult } from './writeQueue'
import { isEncryptedDocumentContent } from '@shared/encryption/documentEncryptionFormat'
import { documentEncryptionSessions } from '../encryption/encryptionSessionStore'
import { guessEncoding } from './encoding'
import type { Encoding } from 'common/encoding'
import type { LineEnding } from '@shared/types/files'

export interface MarkdownDocumentOptions {
  adjustLineEndingOnSave: boolean
  lineEnding: LineEnding
  encoding: Encoding
}

export interface MarkdownDocumentRaw {
  markdown: string
  filename: string
  pathname: string
  encoding: Encoding
  lineEnding: LineEnding
  adjustLineEndingOnSave: boolean
  trimTrailingNewline: number
  isMixedLineEndings: boolean
  /** BL-058: OS-level read-only state probed in parallel while loading. */
  isFileReadOnly: boolean
  readOnlySource: 'none' | 'os-readonly'
  readOnlyReason?: 'fs-readonly' | 'dir-readonly'
  /** BL-075: Single-document local encryption state. */
  isEncrypted?: boolean
  isLocked?: boolean
  /** Main-process file commit version captured before reading this document from disk. */
  baseFileVersion?: number
  /** Main-process SHA-256 hex digest of raw disk bytes read at load time. */
  diskDigest?: string
}

const getLineEnding = (lineEnding: LineEnding): string => {
  if (lineEnding === 'lf') {
    return '\n'
  } else if (lineEnding === 'crlf') {
    return '\r\n'
  }

  // This should not happen but use fallback value.
  log.error(`Invalid end of line character: expected "lf" or "crlf" but got "${lineEnding}".`)
  return '\n'
}

const convertLineEndings = (text: string, lineEnding: LineEnding): string => {
  return text.replace(LINE_ENDING_REG, getLineEnding(lineEnding))
}

/**
 * Special function to normalize directory and markdown file paths.
 * Returns the normalized path and a directory hint, or null if it's not a
 * directory or markdown file.
 */
export const normalizeMarkdownPath = (
  pathname: string
): { isDir: boolean; path: string } | null => {
  const isDir = isDirectory2(pathname)
  if (isDir || isMarkdownFile(pathname)) {
    const resolved = normalizeAndResolvePath(pathname)
    if (resolved) {
      return { isDir, path: resolved }
    } else {
      console.error(`[ERROR] Cannot resolve "${pathname}".`)
    }
  }
  return null
}

/**
 * Encode markdown text into its persisted byte buffer preserving BOM and EOL.
 */
export const encodeMarkdownBuffer = (
  content: string,
  options: MarkdownDocumentOptions
): Buffer => {
  const { adjustLineEndingOnSave, lineEnding } = options
  const { encoding, isBom } = options.encoding

  const normalized = adjustLineEndingOnSave ? convertLineEndings(content, lineEnding) : content
  return iconv.encode(normalized, encoding, { addBOM: isBom })
}

/**
 * Write markdown content directly without re-entering DocumentWriteQueue.
 * Callers must already hold the DocumentWriteQueue lock for `pathname`.
 */
export const writeMarkdownFileDirect = (
  pathname: string,
  content: string,
  options: MarkdownDocumentOptions
): Promise<void> => {
  const extension = path.extname(pathname) || '.md'
  const buffer = encodeMarkdownBuffer(content, options)
  return writeFileDirect(pathname, buffer, extension, undefined)
}

/**
 * Write the content into a file.
 */
export const writeMarkdownFile = (
  pathname: string,
  content: string,
  options: MarkdownDocumentOptions,
  revision?: number,
  revisionScope?: string,
  beforeCommit?: () => void,
  baseFileVersion?: number
): Promise<DocumentWriteResult> => {
  const extension = path.extname(pathname) || '.md'
  const buffer = encodeMarkdownBuffer(content, options)

  return writeFile(
    pathname,
    buffer,
    extension,
    undefined,
    revision,
    revisionScope,
    beforeCommit,
    baseFileVersion
  )
}

/**
 * BL-058 read-only probe result for a loaded markdown document.
 */
export interface MarkdownReadOnlyProbe {
  isFileReadOnly: boolean
  readOnlySource: 'none' | 'os-readonly'
  readOnlyReason?: 'fs-readonly' | 'dir-readonly'
}

/**
 * `true` when the target passes a `W_OK` check (or cannot be classified,
 * e.g. a missing file — the subsequent read fails naturally and no read-only
 * state is reported for it).
 */
const probeWritable = async(target: string): Promise<boolean> => {
  try {
    await fsPromises.access(target, fsConstants.W_OK)
    return true
  } catch (err) {
    const code = (err as NodeJS.ErrnoException).code
    if (code === 'ENOENT') {
      return true
    }
    return false
  }
}

/**
 * BL-058: detect whether the OS would currently block writing this file —
 * through the file's own permissions, or (on POSIX) a non-writable parent
 * directory, which would also break write-file-atomic's rename step.
 */
const probeFileReadOnlyState = async(resolvedPath: string): Promise<MarkdownReadOnlyProbe> => {
  const dirProbe =
    process.platform === 'win32' ? Promise.resolve(true) : probeWritable(path.dirname(resolvedPath))
  const [fileWritable, dirWritable] = await Promise.all([probeWritable(resolvedPath), dirProbe])
  if (fileWritable && dirWritable) {
    return { isFileReadOnly: false, readOnlySource: 'none' }
  }
  return {
    isFileReadOnly: true,
    readOnlySource: 'os-readonly',
    readOnlyReason: fileWritable ? 'dir-readonly' : 'fs-readonly'
  }
}

/**
 * Reads the contents of a markdown file.
 */
export const loadMarkdownFile = async(
  pathname: string,
  preferredEol: LineEnding,
  autoGuessEncoding: boolean = true,
  trimTrailingNewline: number = 2,
  autoNormalizeLineEndings: boolean = false
): Promise<MarkdownDocumentRaw> => {
  // TODO: Use streams to not buffer the file multiple times and only guess
  //       encoding on the first 256/512 bytes.

  const resolvedPath = path.resolve(pathname)
  // BL-058: probe OS-level read-only state in parallel with the read so the
  // renderer learns about a read-only target without a second round trip.
  const [buffer, readOnlyProbe] = await Promise.all([
    fsPromises.readFile(resolvedPath),
    probeFileReadOnlyState(resolvedPath)
  ])
  const diskDigest = createHash('sha256').update(buffer).digest('hex')

  const encoding = guessEncoding(buffer, autoGuessEncoding)
  const supported = iconv.encodingExists(encoding.encoding)
  if (!supported) {
    throw new Error(`"${encoding.encoding}" encoding is not supported.`)
  }

  let markdown = iconv.decode(buffer, encoding.encoding)
  const filename = path.basename(pathname)

  if (isEncryptedDocumentContent(markdown)) {
    documentEncryptionSessions.markEncryptedPath(resolvedPath)
    return {
      markdown: '',
      filename,
      pathname,
      encoding,
      lineEnding: preferredEol,
      adjustLineEndingOnSave: false,
      trimTrailingNewline: trimTrailingNewline === 2 ? 3 : trimTrailingNewline,
      isMixedLineEndings: false,
      isFileReadOnly: readOnlyProbe.isFileReadOnly,
      readOnlySource: readOnlyProbe.readOnlySource,
      ...(readOnlyProbe.readOnlyReason
        ? { readOnlyReason: readOnlyProbe.readOnlyReason }
        : {}),
      isEncrypted: true,
      isLocked: true,
      diskDigest
    }
  }

  // Detect line ending
  const isLf = LF_LINE_ENDING_REG.test(markdown)
  const isCrlf = CRLF_LINE_ENDING_REG.test(markdown)
  const isMixedLineEndings = isLf && isCrlf
  const isUnknownEnding = !isLf && !isCrlf
  let lineEnding: LineEnding = preferredEol
  if (isLf && !isCrlf) {
    lineEnding = 'lf'
  } else if (isCrlf && !isLf) {
    lineEnding = 'crlf'
  }

  let adjustLineEndingOnSave = false

  if (isMixedLineEndings || isUnknownEnding || lineEnding !== 'lf') {
    markdown = convertLineEndings(markdown, 'lf')
    // MarkText always uses LF internally. If the user did not request LF line
    // endings, we need to adjust on save.
    adjustLineEndingOnSave = !autoNormalizeLineEndings && lineEnding !== 'lf'
  }

  // Detect final newline
  if (trimTrailingNewline === 2) {
    if (!markdown) {
      trimTrailingNewline = 3
    } else {
      const lastIndex = markdown.length - 1
      if (lastIndex >= 1 && markdown[lastIndex] === '\n' && markdown[lastIndex - 1] === '\n') {
        trimTrailingNewline = 2
      } else if (markdown[lastIndex] === '\n') {
        trimTrailingNewline = 1
      } else {
        trimTrailingNewline = 0
      }
    }
  }

  return {
    markdown,
    filename,
    pathname,
    encoding,
    lineEnding,
    adjustLineEndingOnSave,
    trimTrailingNewline,
    isMixedLineEndings,
    isFileReadOnly: readOnlyProbe.isFileReadOnly,
    readOnlySource: readOnlyProbe.readOnlySource,
    ...(readOnlyProbe.readOnlyReason
      ? { readOnlyReason: readOnlyProbe.readOnlyReason }
      : {}),
    diskDigest
  }
}
