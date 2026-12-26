import type { FileEncoding, LineEnding, WriteScopeMeta } from './files'

export const ENCRYPTION_CHANNELS = {
  encrypt: 'encryption:encrypt-document',
  unlock: 'encryption:unlock-document',
  changePassword: 'encryption:change-password',
  removeEncryption: 'encryption:remove-encryption',
  lock: 'encryption:lock-document'
} as const

export interface EncryptionDocumentOptionsInput {
  encoding?: Partial<FileEncoding>
  lineEnding?: LineEnding | string
  adjustLineEndingOnSave?: boolean
  trimTrailingNewline?: number
}

export interface EncryptDocumentRequest {
  tabId: string
  pathname: string | null
  filename: string
  markdown: string
  password: string
  defaultPath?: string
  options?: EncryptionDocumentOptionsInput
  writeMeta?: WriteScopeMeta
}

export interface UnlockDocumentRequest {
  tabId: string
  pathname: string
  password: string
  preferredEol?: LineEnding
  autoGuessEncoding?: boolean
  trimTrailingNewline?: number
  autoNormalizeLineEndings?: boolean
  writeMeta?: WriteScopeMeta
}

export interface ChangePasswordRequest {
  tabId: string
  pathname: string
  currentPassword: string
  newPassword: string
  markdown: string
  options?: EncryptionDocumentOptionsInput
  writeMeta?: WriteScopeMeta
}

export interface RemoveEncryptionRequest {
  tabId: string
  pathname: string
  currentPassword: string
  markdown: string
  options?: EncryptionDocumentOptionsInput
  writeMeta?: WriteScopeMeta
}

export interface LockDocumentRequest {
  tabId: string
  pathname?: string | null
}

export type EncryptionFailureReason =
  | 'canceled'
  | 'invalid-input'
  | 'wrong-password'
  | 'invalid-envelope'
  | 'unsupported-version'
  | 'unsupported-params'
  | 'not-encrypted'
  | 'session-missing'
  | 'conflict'
  | 'io-error'

export interface EncryptDocumentResult {
  ok: boolean
  canceled?: boolean
  reason?: EncryptionFailureReason
  message?: string
  pathname?: string
  filename?: string
}

export interface UnlockDocumentResult {
  ok: boolean
  reason?: EncryptionFailureReason
  message?: string
  markdown?: string
  encoding?: FileEncoding
  lineEnding?: LineEnding
  adjustLineEndingOnSave?: boolean
  trimTrailingNewline?: number
  isMixedLineEndings?: boolean
}

export interface EncryptionActionResult {
  ok: boolean
  reason?: EncryptionFailureReason
  message?: string
}

export interface EncryptionMenuState {
  hasDocument: boolean
  isEncrypted: boolean
  isLocked: boolean
}

const normalizeOptions = (
  options?: EncryptionDocumentOptionsInput
): {
  encoding: FileEncoding
  lineEnding: LineEnding
  adjustLineEndingOnSave: boolean
  trimTrailingNewline: number
} => ({
  encoding: {
    encoding: typeof options?.encoding?.encoding === 'string' && options.encoding.encoding ? options.encoding.encoding : 'utf8',
    isBom: Boolean(options?.encoding?.isBom)
  },
  lineEnding: options?.lineEnding === 'crlf' ? 'crlf' : 'lf',
  adjustLineEndingOnSave: Boolean(options?.adjustLineEndingOnSave),
  trimTrailingNewline: typeof options?.trimTrailingNewline === 'number' ? options.trimTrailingNewline : 2
})

const cloneWriteMeta = (writeMeta?: WriteScopeMeta): WriteScopeMeta | undefined => {
  if (!writeMeta || typeof writeMeta !== 'object') return undefined
  const out: WriteScopeMeta = {}
  if (typeof writeMeta.windowGeneration === 'number') out.windowGeneration = writeMeta.windowGeneration
  if (typeof writeMeta.tabInstanceId === 'string') out.tabInstanceId = writeMeta.tabInstanceId
  if (typeof writeMeta.requestId === 'string') out.requestId = writeMeta.requestId
  if (typeof writeMeta.opSeq === 'number') out.opSeq = writeMeta.opSeq
  if (typeof writeMeta.basePathOpSeq === 'number') out.basePathOpSeq = writeMeta.basePathOpSeq
  if (typeof writeMeta.baseFileVersion === 'number') out.baseFileVersion = writeMeta.baseFileVersion
  return Object.keys(out).length > 0 ? out : undefined
}

export const toPlainEncryptDocumentRequest = (
  req: EncryptDocumentRequest
): EncryptDocumentRequest => {
  const writeMeta = cloneWriteMeta(req.writeMeta)
  return {
    tabId: String(req.tabId ?? ''),
    pathname: typeof req.pathname === 'string' && req.pathname ? req.pathname : null,
    filename: String(req.filename ?? ''),
    markdown: String(req.markdown ?? ''),
    password: String(req.password ?? ''),
    ...(typeof req.defaultPath === 'string' && req.defaultPath ? { defaultPath: req.defaultPath } : {}),
    options: normalizeOptions(req.options),
    ...(writeMeta ? { writeMeta } : {})
  }
}

export const toPlainUnlockDocumentRequest = (
  req: UnlockDocumentRequest
): UnlockDocumentRequest => {
  const writeMeta = cloneWriteMeta(req.writeMeta)
  return {
    tabId: String(req.tabId ?? ''),
    pathname: String(req.pathname ?? ''),
    password: String(req.password ?? ''),
    preferredEol: req.preferredEol === 'crlf' ? 'crlf' : 'lf',
    autoGuessEncoding: req.autoGuessEncoding !== false,
    trimTrailingNewline: typeof req.trimTrailingNewline === 'number' ? req.trimTrailingNewline : 2,
    autoNormalizeLineEndings: Boolean(req.autoNormalizeLineEndings),
    ...(writeMeta ? { writeMeta } : {})
  }
}

export const toPlainChangePasswordRequest = (
  req: ChangePasswordRequest
): ChangePasswordRequest => {
  const writeMeta = cloneWriteMeta(req.writeMeta)
  return {
    tabId: String(req.tabId ?? ''),
    pathname: String(req.pathname ?? ''),
    currentPassword: String(req.currentPassword ?? ''),
    newPassword: String(req.newPassword ?? ''),
    markdown: String(req.markdown ?? ''),
    options: normalizeOptions(req.options),
    ...(writeMeta ? { writeMeta } : {})
  }
}

export const toPlainRemoveEncryptionRequest = (
  req: RemoveEncryptionRequest
): RemoveEncryptionRequest => {
  const writeMeta = cloneWriteMeta(req.writeMeta)
  return {
    tabId: String(req.tabId ?? ''),
    pathname: String(req.pathname ?? ''),
    currentPassword: String(req.currentPassword ?? ''),
    markdown: String(req.markdown ?? ''),
    options: normalizeOptions(req.options),
    ...(writeMeta ? { writeMeta } : {})
  }
}

export const toPlainLockDocumentRequest = (
  req: LockDocumentRequest
): LockDocumentRequest => ({
  tabId: String(req.tabId ?? ''),
  ...(typeof req.pathname === 'string' && req.pathname ? { pathname: req.pathname } : {})
})

export const formatEncryptionErrorMessage = (
  res: { reason?: EncryptionFailureReason; message?: string },
  t: (key: string) => string,
  te: (key: string) => boolean
): string => {
  if (res.reason === 'wrong-password') {
    return t('encryption.wrongPassword')
  }
  if (res.reason === 'unsupported-params') {
    return te('encryption.unsupportedParams')
      ? t('encryption.unsupportedParams')
      : (res.message || t('encryption.operationFailed'))
  }
  return res.message || t('encryption.operationFailed')
}
