import { fileURLToPath } from 'node:url'
import { ClipboardItem, nativeImage, type Clipboard } from 'electron'
import * as plist from 'plist'

export type MainClipboardReader = Pick<Clipboard, 'read'>
export type MainClipboardWriter = Pick<Clipboard, 'write'>

export interface PngConvertibleImage {
  isEmpty: () => boolean
  toPNG: () => Buffer
}

const DARWIN_FILENAMES_FORMAT = 'electron application/osclipboard;format="NSFilenamesPboardType"'
const WIN32_FILENAME_W_FORMAT = 'electron application/osclipboard;format="FileNameW"'

const readItemBlob = async(item: Electron.ClipboardItem, mimeType: string): Promise<Blob | null> => {
  const value = await item.getType(mimeType)
  if (
    typeof value === 'object' &&
    value !== null &&
    'arrayBuffer' in value &&
    typeof value.arrayBuffer === 'function'
  ) {
    return value
  }
  return null
}

const findClipboardItemByType = (
  items: Electron.ClipboardItem[],
  predicate: (mimeType: string) => boolean
): { item: Electron.ClipboardItem; mimeType: string } | null => {
  for (const item of items) {
    const matchedType = item.types.find(predicate)
    if (matchedType) {
      return { item, mimeType: matchedType }
    }
  }
  return null
}

const extractFilePathFromUriList = (uriListText: string): string => {
  for (const rawLine of uriListText.split(/\r?\n/)) {
    const line = rawLine.trim()
    if (!line || line.startsWith('#')) continue
    try {
      const parsed = new URL(line)
      if (parsed.protocol === 'file:') {
        return fileURLToPath(parsed)
      }
    } catch {
      // Ignore malformed URI entries and continue scanning the URI list.
    }
  }
  return ''
}

/**
 * Extracts the first local file path from the system clipboard using Electron 44+
 * W3C ClipboardItem APIs (`text/uri-list` first, then legacy OS format fallbacks).
 */
export const guessFilePathFromClipboard = async(
  reader: MainClipboardReader,
  platform: NodeJS.Platform = process.platform
): Promise<string> => {
  if (platform !== 'darwin' && platform !== 'win32') {
    return ''
  }

  const items = await reader.read()
  const uriMatch = findClipboardItemByType(items, (type) => type === 'text/uri-list')
  if (uriMatch) {
    const blob = await readItemBlob(uriMatch.item, uriMatch.mimeType)
    if (blob) {
      const uriPath = extractFilePathFromUriList(await blob.text())
      if (uriPath) return uriPath
    }
  }

  if (platform === 'darwin') {
    const rawMatch = findClipboardItemByType(items, (type) => type === DARWIN_FILENAMES_FORMAT)
    if (rawMatch) {
      const blob = await readItemBlob(rawMatch.item, rawMatch.mimeType)
      if (blob) {
        const parsed = plist.parse(await blob.text())
        return Array.isArray(parsed) && typeof parsed[0] === 'string' ? parsed[0] : ''
      }
    }
  }

  if (platform === 'win32') {
    const rawMatch = findClipboardItemByType(items, (type) => type === WIN32_FILENAME_W_FORMAT)
    if (rawMatch) {
      const blob = await readItemBlob(rawMatch.item, rawMatch.mimeType)
      if (blob) {
        const raw = Buffer.from(await blob.arrayBuffer()).toString('utf16le')
        return raw.replace(/\0/g, '')
      }
    }
  }

  return ''
}

/**
 * Reads the first image from the system clipboard and normalizes it to PNG bytes,
 * matching pre-Electron-44 `clipboard.readImage().toPNG()` semantics.
 */
export const readClipboardPngBuffer = async(
  reader: MainClipboardReader,
  createImageFromBuffer: (buffer: Buffer) => PngConvertibleImage = (buffer) =>
    nativeImage.createFromBuffer(buffer)
): Promise<Buffer | null> => {
  const items = await reader.read()
  const pngMatch = findClipboardItemByType(items, (type) => type === 'image/png')
  const imageMatch = pngMatch ?? findClipboardItemByType(items, (type) => type.startsWith('image/'))
  if (!imageMatch) return null

  const blob = await readItemBlob(imageMatch.item, imageMatch.mimeType)
  if (!blob) return null
  const rawBuffer = Buffer.from(await blob.arrayBuffer())
  if (rawBuffer.length === 0) return null

  const image = createImageFromBuffer(rawBuffer)
  if (image.isEmpty()) return null
  return image.toPNG()
}

export interface RichClipboardWritePayload {
  html: string
  text: string
}

export const writeRichClipboard = async(
  writer: MainClipboardWriter,
  payload: RichClipboardWritePayload,
  ClipboardItemCtor: new (
    items: Record<string, string | Blob | Promise<string | Blob>>
  ) => Electron.ClipboardItem = ClipboardItem
): Promise<boolean> => {
  const html = typeof payload.html === 'string' ? payload.html : ''
  const text = typeof payload.text === 'string' ? payload.text : ''
  if (!html && !text) return false
  const item = new ClipboardItemCtor({
    'text/html': html,
    'text/plain': text
  })
  await writer.write([item])
  return true
}
