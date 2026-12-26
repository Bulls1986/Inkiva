import crypto from 'node:crypto'
import fsPromises from 'node:fs/promises'
import {
  DEFAULT_SCRYPT_PARAMS,
  INKIVA_ENCRYPTION_CIPHER,
  INKIVA_ENCRYPTION_VERSION,
  MAX_SCRYPT_MEM,
  formatEncryptedEnvelope,
  isEncryptedDocumentPrefix,
  parseEncryptedEnvelope,
  type ScryptParams
} from '@shared/encryption/documentEncryptionFormat'

const ENVELOPE_AAD = Buffer.from(INKIVA_ENCRYPTION_VERSION, 'utf8')
const SALT_BYTES = 16
const IV_BYTES = 12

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
    reason: 'wrong-password' | 'invalid-envelope' | 'unsupported-version' | 'unsupported-params' | 'not-encrypted'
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

export const decryptWithDerivedKey = (
  envelope: string,
  derivedKey: Buffer
):
  | { ok: true; plaintext: string; plaintextBytes: Buffer }
  | { ok: false; reason: 'wrong-password' | 'invalid-envelope' | 'unsupported-version' | 'unsupported-params' | 'not-encrypted' } => {
  const parsed = parseEncryptedEnvelope(envelope)
  if (!parsed.ok) {
    return { ok: false, reason: parsed.reason }
  }
  const { iv, tag, ciphertext } = parsed.value
  try {
    const decipher = crypto.createDecipheriv(INKIVA_ENCRYPTION_CIPHER, derivedKey, iv)
    decipher.setAAD(ENVELOPE_AAD)
    decipher.setAuthTag(tag)
    const plaintextBytes = Buffer.concat([decipher.update(ciphertext), decipher.final()])
    return {
      ok: true,
      plaintext: plaintextBytes.toString('utf8'),
      plaintextBytes
    }
  } catch {
    return { ok: false, reason: 'wrong-password' }
  }
}

export const encryptDocumentEnvelope = async(
  plaintext: string | Buffer,
  password: string,
  scrypt: ScryptParams = DEFAULT_SCRYPT_PARAMS
): Promise<EncryptedEnvelopeResult> => {
  if (typeof password !== 'string' || password.length === 0) {
    throw new Error('Encryption password must not be empty.')
  }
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
  if (128 * scrypt.N * scrypt.r > MAX_SCRYPT_MEM) {
    return { ok: false, reason: 'unsupported-params' }
  }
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

const MAX_LEADING_SKIP_BYTES = 64 * 1024
const PREFIX_SCAN_CHUNK_BYTES = 1024

export const isEncryptedFileOnDisk = async(filePath: string): Promise<boolean> => {
  if (!filePath || typeof filePath !== 'string' || filePath.includes('\0')) return false
  let handle: fsPromises.FileHandle | null = null
  try {
    handle = await fsPromises.open(filePath, 'r')
    let pos = 0
    let bomSkipped = false
    let started = false
    const chunks: Buffer[] = []
    let collected = 0
    const buf = Buffer.alloc(PREFIX_SCAN_CHUNK_BYTES)

    while (pos < MAX_LEADING_SKIP_BYTES + PREFIX_SCAN_CHUNK_BYTES) {
      const { bytesRead } = await handle.read(buf, 0, buf.length, pos)
      if (bytesRead <= 0) break
      pos += bytesRead

      let slice = buf.subarray(0, bytesRead)
      if (!started) {
        let offset = 0
        if (
          !bomSkipped &&
          slice.length >= 3 &&
          slice[0] === 0xef &&
          slice[1] === 0xbb &&
          slice[2] === 0xbf
        ) {
          offset = 3
          bomSkipped = true
        }
        while (offset < slice.length) {
          const b = slice[offset]
          if (b === 0x20 || b === 0x09 || b === 0x0a || b === 0x0d || b === 0x0b || b === 0x0c) {
            offset += 1
          } else {
            started = true
            break
          }
        }
        if (!started) {
          if (pos >= MAX_LEADING_SKIP_BYTES) return false
          continue
        }
        slice = slice.subarray(offset)
      }

      const copy = Buffer.from(slice)
      chunks.push(copy)
      collected += copy.length
      if (collected >= PREFIX_SCAN_CHUNK_BYTES) break
    }

    if (collected === 0) return false
    const prefix = Buffer.concat(chunks).toString('utf8')
    return isEncryptedDocumentPrefix(prefix)
  } catch (err) {
    const code = (err as NodeJS.ErrnoException | null)?.code
    if (code === 'ENOENT' || code === 'ENOTDIR') {
      return false
    }
    throw err
  } finally {
    await handle?.close().catch(() => undefined)
  }
}
