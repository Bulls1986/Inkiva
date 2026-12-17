import { buildFormattedImageFilename } from '@shared/imageNaming'

export type FileCreateType = 'file' | 'directory'
export type PasteType = 'cut' | 'copy'
export type HashType = 'sha1' | 'sha256' | 'sha512'

export const create = async(pathname: string, type: FileCreateType): Promise<void> => {
  return type === 'directory'
    ? window.fileUtils.ensureDir(pathname)
    : window.fileUtils.outputFile(pathname, '')
}

export interface PasteOptions {
  src: string
  dest: string
  type: PasteType
}

export const paste = async({ src, dest, type }: PasteOptions): Promise<void> => {
  return type === 'cut' ? window.fileUtils.move(src, dest) : window.fileUtils.copy(src, dest)
}

export const rename = async(src: string, dest: string): Promise<void> => {
  return window.fileUtils.move(src, dest)
}

const toHex = (buf: ArrayBuffer | Uint8Array): string => {
  const bytes = buf instanceof Uint8Array ? buf : new Uint8Array(buf)
  let out = ''
  for (let i = 0; i < bytes.length; i++) out += bytes[i].toString(16).padStart(2, '0')
  return out
}

const formatTimestamp = (date = new Date()): string => {
  const two = (value: number): string => String(value).padStart(2, '0')
  return `${date.getFullYear()}-${two(date.getMonth() + 1)}-${two(date.getDate())}-${two(date.getHours())}-${two(date.getMinutes())}-${two(date.getSeconds())}`
}

// Replacement for crypto.createHash that uses the Web Crypto API. Only SHA-1 is
// used by callers in this file.
export const getHash = async(
  content: string | Uint8Array | ArrayBuffer,
  encoding?: string,
  type?: HashType
): Promise<string> => {
  const algo = type === 'sha1' ? 'SHA-1' : type === 'sha256' ? 'SHA-256' : 'SHA-512'
  let data: Uint8Array
  if (encoding === 'utf8' || encoding == null) {
    data = new TextEncoder().encode(typeof content === 'string' ? content : String(content))
  } else if (content instanceof Uint8Array) {
    data = content
  } else if (content instanceof ArrayBuffer) {
    data = new Uint8Array(content)
  } else if (typeof content === 'string') {
    data = new TextEncoder().encode(content)
  } else {
    data = new TextEncoder().encode(String(content))
  }
  // TS lib's Uint8Array<ArrayBufferLike> doesn't satisfy BufferSource's
  // strict ArrayBuffer expectation in newer @types/node; cast through unknown.
  const digest = await window.crypto.subtle.digest(algo, data as unknown as BufferSource)
  return toHex(digest)
}

export const getContentHash = (content: string | Uint8Array | ArrayBuffer): Promise<string> =>
  getHash(content, 'utf8', 'sha1')

export interface MoveImageNamingOptions {
  useFormattedNaming?: boolean
  template?: string
  customName?: string
  docFilename?: string
}

export const moveImageToFolder = async(
  pathname: string,
  image: string | File,
  outputDir: string,
  isRelative = false,
  currentPathname: string | null = null,
  naming?: MoveImageNamingOptions
): Promise<string> => {
  await window.fileUtils.ensureDir(outputDir)
  const toResult = (absolutePath: string) =>
    isRelative && currentPathname
      ? window.path
        .relative(window.path.dirname(currentPathname), absolutePath)
        .split(window.path.sep)
        .join('/')
      : absolutePath
  const useFormattedNaming = Boolean(naming?.useFormattedNaming)
  const isPath = typeof image === 'string'
  if (isPath) {
    // Unsaved tabs have no filesystem anchor. An absolute image path remains
    // usable, but resolving a relative one against the process CWD would
    // silently link the wrong file.
    if (!window.path.isAbsolute(image) && !pathname) {
      throw new Error('Save this document before inserting a relative image path.')
    }
    const imagePath = window.path.isAbsolute(image)
      ? window.path.normalize(image)
      : window.path.resolve(window.path.dirname(pathname), image)
    const isImage = await window.fileUtils.isImageFile(imagePath)
    if (isImage) {
      const filename = window.path.basename(imagePath)
      const ext = window.path.extname(imagePath) || '.png'
      const noHashPath = window.path.join(outputDir, filename)
      if (noHashPath === imagePath) {
        return toResult(imagePath)
      }
      if (useFormattedNaming) {
        let hashSource: string | Uint8Array | ArrayBuffer = imagePath
        try {
          hashSource = await window.fileUtils.readFile(imagePath)
        } catch {
          // Fall back to path string hash if byte read is unavailable.
        }
        const hash8 = (await getContentHash(hashSource)).slice(0, 8)
        const built = buildFormattedImageFilename({
          template: naming?.template,
          customName: naming?.customName,
          docFilename:
            naming?.docFilename ??
            (currentPathname ? window.path.basename(currentPathname) : 'untitled'),
          hash8,
          ext
        })
        const saved = await window.fileUtils.copyImageUnique({
          outputDir,
          baseName: built.sanitizedBase,
          ext: built.sanitizedExt,
          srcPath: imagePath
        })
        return toResult(saved.filePath)
      }
      const hash = await getContentHash(imagePath)
      const hashFilePath = window.path.join(outputDir, `${hash}-${window.crypto.randomUUID()}${ext}`)
      await window.fileUtils.copyNew(imagePath, hashFilePath)
      return toResult(hashFilePath)
    } else {
      return image as string
    }
  } else {
    const file = image as File
    const buffer = new Uint8Array(await file.arrayBuffer())
    if (useFormattedNaming) {
      const ext = window.path.extname(file.name) || '.png'
      const hash8 = (await getContentHash(buffer)).slice(0, 8)
      const built = buildFormattedImageFilename({
        template: naming?.template,
        customName: naming?.customName,
        docFilename:
          naming?.docFilename ??
          (currentPathname ? window.path.basename(currentPathname) : 'untitled'),
        hash8,
        ext
      })
      const saved = await window.fileUtils.saveImageUnique({
        outputDir,
        baseName: built.sanitizedBase,
        ext: built.sanitizedExt,
        data: buffer
      })
      return toResult(saved.filePath)
    }
    const imagePath = window.path.join(outputDir, `${formatTimestamp()}-${window.crypto.randomUUID()}-${window.path.basename(file.name)}`)

    await window.fileUtils.writeFileNew(imagePath, buffer)

    return toResult(imagePath)
  }
}

export interface UploadImagePreferences {
  currentUploader: string
  cliScript?: string
  cliCommand?: string
  cliArgs?: string[]
  picgoAppPath?: string
  piclistMode?: 'http' | 'cli'
  piclistPort?: number
  piclistAppPath?: string
}

export const uploadImage = async(
  pathname: string,
  image: string | File,
  preferences: UploadImagePreferences
): Promise<unknown> => {
  // Pass only a plain serializable object — the full Pinia $state is a Vue
  // Proxy which Electron's structured-clone algorithm cannot serialize.
  const ipcPrefs: {
    currentUploader: string
    cliScript: string
    cliCommand?: string
    cliArgs?: string[]
    picgoAppPath?: string
    piclistMode?: 'http' | 'cli'
    piclistPort?: number
    piclistAppPath?: string
  } = {
    currentUploader: preferences.currentUploader,
    cliScript: preferences.cliScript ?? ''
  }
  if (preferences.currentUploader === 'picgoApp') {
    ipcPrefs.picgoAppPath = preferences.picgoAppPath ?? ''
  } else if (preferences.currentUploader === 'piclist') {
    ipcPrefs.piclistMode = preferences.piclistMode === 'cli' ? 'cli' : 'http'
    ipcPrefs.piclistPort =
      typeof preferences.piclistPort === 'number' && Number.isFinite(preferences.piclistPort)
        ? preferences.piclistPort
        : 36677
    ipcPrefs.piclistAppPath = preferences.piclistAppPath ?? ''
  } else if (preferences.currentUploader === 'cliScript') {
    ipcPrefs.cliCommand = preferences.cliCommand ?? preferences.cliScript ?? ''
    ipcPrefs.cliArgs = Array.isArray(preferences.cliArgs)
      ? preferences.cliArgs.map((arg) => String(arg))
      : []
  }
  const isPath = typeof image === 'string'
  if (isPath) {
    return window.uploader.uploadImage({ pathname, image, isPath: true, preferences: ipcPrefs })
  }
  const file = image as File
  const arrayBuffer = await file.arrayBuffer()
  const payload = {
    pathname,
    image: {
      data: new Uint8Array(arrayBuffer),
      name: file.name
    },
    isPath: false,
    preferences: ipcPrefs
  }
  return window.uploader.uploadImage(payload)
}

export const isFileExecutable = (filepath: string): Promise<boolean> =>
  window.fileUtils.isExecutable(filepath)
