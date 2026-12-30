import path from 'node:path'
import fs from 'fs-extra'
import { sanitizeImageBaseName, sanitizeImageExtension } from '../../shared/imageNaming'

const MAX_COLLISION_ATTEMPTS = 10_000

const isWithinDirectory = (rootReal: string, candidatePath: string): boolean => {
  const rel = path.relative(rootReal, candidatePath)
  return (
    rel !== '' &&
    rel !== '..' &&
    !rel.startsWith(`..${path.sep}`) &&
    !path.isAbsolute(rel)
  )
}

export const toNodeBuffer = (data: unknown): Buffer => {
  if (Buffer.isBuffer(data)) return data
  if (data instanceof Uint8Array) return Buffer.from(data)
  if (ArrayBuffer.isView(data)) {
    return Buffer.from(data.buffer, data.byteOffset, data.byteLength)
  }
  if (data instanceof ArrayBuffer) return Buffer.from(data)
  if (
    typeof data === 'object' &&
    data !== null &&
    (data as { type?: string }).type === 'Buffer' &&
    Array.isArray((data as { data?: unknown }).data)
  ) {
    return Buffer.from((data as { data: number[] }).data)
  }
  if (typeof data === 'string') return Buffer.from(data, 'utf8')
  throw new TypeError('Image payload must be binary bytes or Buffer')
}

const isExistsError = (err: unknown): boolean => {
  if (!err || typeof err !== 'object') return false
  const record = err as { code?: unknown; message?: unknown }
  return (
    record.code === 'EEXIST' ||
    (typeof record.message === 'string' && (/\bEEXIST\b/i.test(record.message) || /already exists/i.test(record.message)))
  )
}

const resolveBoundedCandidate = (
  outputReal: string,
  safeBase: string,
  safeExt: string,
  attempt: number
): { candidateName: string; candidatePath: string } => {
  const candidateName = attempt === 1 ? `${safeBase}${safeExt}` : `${safeBase}-${attempt}${safeExt}`
  const candidatePath = path.resolve(outputReal, candidateName)
  if (
    path.dirname(candidatePath) !== outputReal ||
    !isWithinDirectory(outputReal, candidatePath)
  ) {
    throw new Error(`Unsafe image destination rejected: ${candidateName}`)
  }
  return { candidateName, candidatePath }
}

export interface SaveImageUniqueInput {
  outputDir: string
  baseName: string
  ext?: string
  data: unknown
}

export interface CopyImageUniqueInput {
  outputDir: string
  baseName: string
  ext?: string
  srcPath: string
}

export interface UniqueImageResult {
  filePath: string
  fileName: string
}

/**
 * Write binary image bytes atomically using exclusive `wx` creation, adding
 * `-2`, `-3` suffixes on collision and rejecting path traversal outside outputDir.
 */
export const saveImageUniqueToDir = async(
  input: SaveImageUniqueInput
): Promise<UniqueImageResult> => {
  await fs.ensureDir(input.outputDir)
  const outputReal = await fs.realpath(input.outputDir)
  const safeBase = sanitizeImageBaseName(input.baseName, 'image')
  const safeExt = sanitizeImageExtension(input.ext, '.png')
  const bytes = toNodeBuffer(input.data)

  for (let attempt = 1; attempt <= MAX_COLLISION_ATTEMPTS; attempt += 1) {
    const { candidateName, candidatePath } = resolveBoundedCandidate(
      outputReal,
      safeBase,
      safeExt,
      attempt
    )
    try {
      await fs.writeFile(candidatePath, bytes, { flag: 'wx' })
      return { filePath: candidatePath, fileName: candidateName }
    } catch (error) {
      if (isExistsError(error)) continue
      throw error
    }
  }
  throw new Error(`Exceeded maximum unique image filename attempts (${MAX_COLLISION_ATTEMPTS})`)
}

/**
 * Copy a local image into `outputDir` without overwriting existing assets,
 * adding `-2`, `-3` suffixes cleanly when an identically named file exists.
 */
export const copyImageUniqueToDir = async(
  input: CopyImageUniqueInput
): Promise<UniqueImageResult> => {
  await fs.ensureDir(input.outputDir)
  const outputReal = await fs.realpath(input.outputDir)
  const srcReal = await fs.realpath(input.srcPath)
  const safeBase = sanitizeImageBaseName(input.baseName, 'image')
  const safeExt = sanitizeImageExtension(
    input.ext ?? path.extname(srcReal),
    '.png'
  )

  // If the source already resides directly inside outputDir, return it untouched.
  if (path.dirname(srcReal) === outputReal) {
    return { filePath: srcReal, fileName: path.basename(srcReal) }
  }

  for (let attempt = 1; attempt <= MAX_COLLISION_ATTEMPTS; attempt += 1) {
    const { candidateName, candidatePath } = resolveBoundedCandidate(
      outputReal,
      safeBase,
      safeExt,
      attempt
    )
    try {
      await fs.copyFile(srcReal, candidatePath, fs.constants.COPYFILE_EXCL)
      return { filePath: candidatePath, fileName: candidateName }
    } catch (error) {
      if (isExistsError(error)) continue
      throw error
    }
  }
  throw new Error(`Exceeded maximum unique image filename attempts (${MAX_COLLISION_ATTEMPTS})`)
}
