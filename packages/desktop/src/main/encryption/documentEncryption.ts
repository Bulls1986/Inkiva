import crypto from 'node:crypto'
import fsPromises from 'node:fs/promises'
import {
  DEFAULT_SCRYPT_PARAMS,
  INKIVA_ENCRYPTION_CIPHER,
  INKIVA_ENCRYPTION_VERSION,
  formatEncryptedEnvelope,
  isEncryptedDocumentContent,
  parseEncryptedEnvelope,
  type ScryptParams
} from '@shared/encryption/documentEncryptionFormat'

const ENVELOPE_AAD = Buffer.from(INKIVA_ENCRYPTION_VERSION, 'utf8')
const SALT_BYTES = 16
const IV_BYTES = 12
const MAX_SCRYPT_MEM = 64 * 1024 * 1024

export interface EncryptedEnvelopeResult {
  envelope: string
  derivedKey: Buffer
  salt: Buffer
  scrypt: ScryptParams
}

export type DecryptEnvelopeResult =
  | {
    ok: true
    plaintext: string
    plaintextBytes: Buffer
    derivedKey: Buffer
    salt: Buffer
    scrypt: ScryptParams
  }
  | {
    ok: false
    reason: 'wrong-password' | 'invalid-envelope' | 'unsupported-version' | 'not-encrypted'
  }

const deriveKeyScrypt = (
  password: string,
  salt: Buffer,
  scrypt: ScryptParams
): Promise<Buffer> =>
  new Promise((resolve, reject) => {
    const pwBuf = Buffer.from(password, 'utf8')
    crypto.scrypt(
      pwBuf,
      salt,
      scrypt.dkLen,
      { N: scrypt.N, r: scrypt.r, p: scrypt.p, maxmem: MAX_SCRYPT_MEM },
      (err, derivedKey) => {
        pwBuf.fill(0)
        if (err) {
          reject(err)
          return
        }
        resolve(derivedKey)
      }
    )
  })

export const encryptWithDerivedKey = (
  plaintext: string | Buffer,
  derivedKey: Buffer,
  salt: Buffer,
  scrypt: ScryptParams = DEFAULT_SCRYPT_PARAMS
): string => {
  const iv = crypto.randomBytes(IV_BYTES)
  const cipher = crypto.createCipheriv(INKIVA_ENCRYPTION_CIPHER, derivedKey, iv)
  cipher.setAAD(ENVELOPE_AAD)
  const plainBuf = Buffer.isBuffer(plaintext) ? plaintext : Buffer.from(plaintext, 'utf8')
  const ciphertext = Buffer.concat([cipher.update(plainBuf), cipher.final()])
  const tag = cipher.getAuthTag()
  return formatEncryptedEnvelope({ salt, iv, tag, ciphertext, scrypt })
}

export const encryptDocumentEnvelope = async(
  plaintext: string | Buffer,
  password: string,
  scrypt: ScryptParams = DEFAULT_SCRYPT_PARAMS
): Promise<EncryptedEnvelopeResult> => {
  const salt = crypto.randomBytes(SALT_BYTES)
  const derivedKey = await deriveKeyScrypt(password, salt, scrypt)
  try {
    const envelope = encryptWithDerivedKey(plaintext, derivedKey, salt, scrypt)
    return { envelope, derivedKey, salt, scrypt }
  } catch (err) {
    derivedKey.fill(0)
    salt.fill(0)
    throw err
  }
}

export const decryptDocumentEnvelope = async(
  envelope: string,
  password: string
): Promise<DecryptEnvelopeResult> => {
  const parsed = parseEncryptedEnvelope(envelope)
  if (!parsed.ok) {
    return { ok: false, reason: parsed.reason }
  }

  const { scrypt, salt, iv, tag, ciphertext } = parsed.value
  let derivedKey: Buffer
  try {
    derivedKey = await deriveKeyScrypt(password, salt, scrypt)
  } catch {
    return { ok: false, reason: 'invalid-envelope' }
  }

  try {
    const decipher = crypto.createDecipheriv(INKIVA_ENCRYPTION_CIPHER, derivedKey, iv)
    decipher.setAAD(ENVELOPE_AAD)
    decipher.setAuthTag(tag)
    const plaintextBytes = Buffer.concat([decipher.update(ciphertext), decipher.final()])
    return {
      ok: true,
      plaintext: plaintextBytes.toString('utf8'),
      plaintextBytes,
      derivedKey,
      salt,
      scrypt
    }
  } catch {
    derivedKey.fill(0)
    salt.fill(0)
    return { ok: false, reason: 'wrong-password' }
  }
}

export const verifyPasswordForSession = async(
  password: string,
  salt: Buffer,
  expectedDerivedKey: Buffer,
  scrypt: ScryptParams = DEFAULT_SCRYPT_PARAMS
): Promise<boolean> => {
  if (!password) return false
  const candidate = await deriveKeyScrypt(password, salt, scrypt)
  try {
    if (candidate.length !== expectedDerivedKey.length) return false
    return crypto.timingSafeEqual(candidate, expectedDerivedKey)
  } finally {
    candidate.fill(0)
  }
}

export const isEncryptedFileOnDisk = async(filePath: string): Promise<boolean> => {
  if (!filePath || typeof filePath !== 'string' || filePath.includes('\0')) return false
  let handle: fsPromises.FileHandle | null = null
  try {
    handle = await fsPromises.open(filePath, 'r')
    const buf = Buffer.alloc(512)
    const { bytesRead } = await handle.read(buf, 0, buf.length, 0)
    if (bytesRead <= 0) return false
    const prefix = buf.subarray(0, bytesRead).toString('utf8')
    return isEncryptedDocumentContent(prefix)
  } catch {
    return false
  } finally {
    await handle?.close().catch(() => undefined)
  }
}
