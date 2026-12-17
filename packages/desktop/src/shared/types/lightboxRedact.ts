export type LightboxRedactTool = 'mosaic' | 'rect' | 'arrow'

export type SupportedBitmapMimeType = 'image/png' | 'image/jpeg' | 'image/webp'

export const LIGHTBOX_REDACT_CHANNELS = {
  overwrite: 'mt::lightbox-redact::overwrite',
  revert: 'mt::lightbox-redact::revert',
  clearTab: 'mt::lightbox-redact::clear-tab'
} as const

export const LIGHTBOX_REDACT_DEFAULT_COLOR = '#D64545'
export const LIGHTBOX_REDACT_DEFAULT_LINE_WIDTH = 3
export const LIGHTBOX_REDACT_DEFAULT_MOSAIC_BLOCK_SIZE = 12
export const LIGHTBOX_REDACT_DEFAULT_ARROW_HEAD_LENGTH = 14

export interface MosaicCommand {
  id: string
  tool: 'mosaic'
  x: number
  y: number
  width: number
  height: number
  blockSize?: number
}

export interface RectCommand {
  id: string
  tool: 'rect'
  x: number
  y: number
  width: number
  height: number
  color?: string
  lineWidth?: number
}

export interface ArrowCommand {
  id: string
  tool: 'arrow'
  x1: number
  y1: number
  x2: number
  y2: number
  color?: string
  lineWidth?: number
  headLength?: number
}

export type LightboxRedactCommand = MosaicCommand | RectCommand | ArrowCommand

export type LightboxRedactOverwriteErrorCode =
  | 'encrypted-blocked'
  | 'unsupported-format'
  | 'path-escape'
  | 'symlink-escape'
  | 'not-found'
  | 'read-only'
  | 'invalid-payload'
  | 'io-error'

export type LightboxRedactRevertErrorCode =
  | 'backup-missing'
  | 'encrypted-blocked'
  | 'path-escape'
  | 'symlink-escape'
  | 'read-only'
  | 'io-error'

export interface LightboxRedactOverwriteRequest {
  tabId: string
  windowId?: number
  documentPath?: string | null
  workspaceRoot?: string | null
  imagePath: string
  data: Uint8Array | number[]
  isEncryptedDocument?: boolean
}

export interface LightboxRedactOverwriteResult {
  ok: boolean
  targetPath: string | null
  mimeType: SupportedBitmapMimeType | null
  backupToken: string | null
  canRevert: boolean
  errorCode?: LightboxRedactOverwriteErrorCode
  message?: string
}

export interface LightboxRedactRevertRequest {
  tabId: string
  backupToken: string
}

export interface LightboxRedactRevertResult {
  ok: boolean
  targetPath: string | null
  restoredBytes?: number
  errorCode?: LightboxRedactRevertErrorCode
  message?: string
}

export interface LightboxRedactClearTabRequest {
  tabId: string
}

export interface LightboxRedactAPI {
  overwrite(request: LightboxRedactOverwriteRequest): Promise<LightboxRedactOverwriteResult>
  revert(request: LightboxRedactRevertRequest): Promise<LightboxRedactRevertResult>
  clearTab(request: LightboxRedactClearTabRequest): Promise<number>
}

function toPlainBytes(raw: Uint8Array | number[] | unknown): Uint8Array {
  if (raw instanceof Uint8Array) {
    return new Uint8Array(raw)
  }
  if (Array.isArray(raw)) {
    return Uint8Array.from(raw, (byte) => Number(byte) & 0xff)
  }
  return new Uint8Array(0)
}

export function toPlainLightboxRedactOverwriteRequest(
  request: LightboxRedactOverwriteRequest
): LightboxRedactOverwriteRequest {
  const plain: LightboxRedactOverwriteRequest = {
    tabId: String(request.tabId ?? ''),
    imagePath: String(request.imagePath ?? ''),
    data: toPlainBytes(request.data)
  }
  if (typeof request.windowId === 'number' && Number.isFinite(request.windowId)) {
    plain.windowId = Math.trunc(request.windowId)
  }
  if (typeof request.documentPath === 'string' && request.documentPath.trim()) {
    plain.documentPath = request.documentPath
  } else if (request.documentPath === null) {
    plain.documentPath = null
  }
  if (typeof request.workspaceRoot === 'string' && request.workspaceRoot.trim()) {
    plain.workspaceRoot = request.workspaceRoot
  } else if (request.workspaceRoot === null) {
    plain.workspaceRoot = null
  }
  if (typeof request.isEncryptedDocument === 'boolean') {
    plain.isEncryptedDocument = request.isEncryptedDocument
  }
  return plain
}

export function toPlainLightboxRedactRevertRequest(
  request: LightboxRedactRevertRequest
): LightboxRedactRevertRequest {
  return {
    tabId: String(request.tabId ?? ''),
    backupToken: String(request.backupToken ?? '')
  }
}

export function toPlainLightboxRedactClearTabRequest(
  request: LightboxRedactClearTabRequest
): LightboxRedactClearTabRequest {
  return {
    tabId: String(request.tabId ?? '')
  }
}
