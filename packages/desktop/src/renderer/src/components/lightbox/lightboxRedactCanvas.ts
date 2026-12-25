import { ref } from 'vue'
import { fromLocalMediaUrl } from '@shared/media/localMediaUrl'
import {
  LightboxRedactController,
  renderRedactCommandsToCanvas,
  resolveBitmapFormatFromPath,
  type Canvas2DLike
} from '@shared/lightboxRedact'
import {
  toPlainLightboxRedactOverwriteRequest,
  toPlainLightboxRedactRevertRequest,
  type LightboxRedactAPI,
  type LightboxRedactCommand,
  type LightboxRedactOverwriteResult,
  type LightboxRedactRevertResult,
  type LightboxRedactTool,
  type SupportedBitmapMimeType
} from '@shared/types/lightboxRedact'

export interface DragStrokeInput {
  startX: number
  startY: number
  endX: number
  endY: number
  blockSize?: number
  color?: string
  lineWidth?: number
}

export interface SaveWritebackParams {
  tabId: string
  documentPath?: string | null
  imageSrc: string
  bytes: Uint8Array
  isReadOnly?: boolean
  isEncryptedDocument?: boolean
}

export type LightboxRedactBridge = Pick<LightboxRedactAPI, 'overwrite' | 'revert'>

function getDefaultBridge(): LightboxRedactBridge | undefined {
  return (globalThis as { window?: { lightboxRedact?: LightboxRedactBridge } }).window?.lightboxRedact
}

export function stripQueryAndFileProtocol(src: string): string {
  const trimmed = (src ?? '').trim()
  const localMediaPath = fromLocalMediaUrl(trimmed)
  if (localMediaPath) return localMediaPath
  const withoutHashQuery = trimmed.split('?')[0]?.split('#')[0] ?? ''
  if (/^file:\/\//i.test(withoutHashQuery)) {
    try {
      const parsed = new URL(withoutHashQuery)
      const pathname = decodeURIComponent(parsed.pathname)
      return /^\/[A-Za-z]:\//.test(pathname) ? pathname.slice(1) : pathname
    } catch {
      return withoutHashQuery.replace(/^file:\/\//i, '')
    }
  }
  return withoutHashQuery
}

export function isLocalEditableBitmapSrc(src: string): boolean {
  const raw = (src ?? '').trim()
  if (!raw || /^(https?:|data:|blob:)/i.test(raw)) return false
  const cleanPath = stripQueryAndFileProtocol(raw)
  return resolveBitmapFormatFromPath(cleanPath) !== null
}

export function resolveCanvasMimeFromSrc(src: string): SupportedBitmapMimeType {
  const cleanPath = stripQueryAndFileProtocol(src)
  return resolveBitmapFormatFromPath(cleanPath) ?? 'image/png'
}

export function createLightboxRedactSession(options: { bridge?: LightboxRedactBridge } = {}) {
  const controller = new LightboxRedactController()
  const activeTool = ref<LightboxRedactTool | null>(null)
  const backupToken = ref<string | null>(null)
  const commandCount = ref(0)
  const canUndoRef = ref(false)
  const canRedoRef = ref(false)
  const saving = ref(false)

  function syncRefs(): void {
    commandCount.value = controller.getCommands().length
    canUndoRef.value = controller.canUndo()
    canRedoRef.value = controller.canRedo()
  }

  function canEdit(params: {
    src: string
    isReadOnly?: boolean
    isEncryptedDocument?: boolean
  }): boolean {
    if (params.isReadOnly || params.isEncryptedDocument) return false
    return isLocalEditableBitmapSrc(params.src)
  }

  function selectTool(tool: LightboxRedactTool | null): void {
    activeTool.value = activeTool.value === tool ? null : tool
  }

  function addDragStroke(input: DragStrokeInput): boolean {
    const tool = activeTool.value
    if (!tool) return false

    let applied: boolean
    if (tool === 'arrow') {
      applied = controller.apply({
        id: '',
        tool: 'arrow',
        x1: input.startX,
        y1: input.startY,
        x2: input.endX,
        y2: input.endY,
        ...(input.color ? { color: input.color } : {}),
        ...(typeof input.lineWidth === 'number' ? { lineWidth: input.lineWidth } : {})
      })
    } else if (tool === 'mosaic') {
      applied = controller.apply({
        id: '',
        tool: 'mosaic',
        x: Math.min(input.startX, input.endX),
        y: Math.min(input.startY, input.endY),
        width: Math.abs(input.endX - input.startX),
        height: Math.abs(input.endY - input.startY),
        ...(typeof input.blockSize === 'number' ? { blockSize: input.blockSize } : {})
      })
    } else {
      applied = controller.apply({
        id: '',
        tool: 'rect',
        x: Math.min(input.startX, input.endX),
        y: Math.min(input.startY, input.endY),
        width: Math.abs(input.endX - input.startX),
        height: Math.abs(input.endY - input.startY),
        ...(input.color ? { color: input.color } : {}),
        ...(typeof input.lineWidth === 'number' ? { lineWidth: input.lineWidth } : {})
      })
    }

    syncRefs()
    return applied
  }

  function undo(): readonly LightboxRedactCommand[] {
    const res = controller.undo()
    syncRefs()
    return res
  }

  function redo(): readonly LightboxRedactCommand[] {
    const res = controller.redo()
    syncRefs()
    return res
  }

  function clear(): void {
    controller.clear()
    syncRefs()
  }

  function resetAll(): void {
    activeTool.value = null
    controller.reset()
    backupToken.value = null
    saving.value = false
    syncRefs()
  }

  function getCommands(): readonly LightboxRedactCommand[] {
    return controller.getCommands()
  }

  function renderOnCanvas(
    ctx: Canvas2DLike,
    canvasWidth: number,
    canvasHeight: number
  ): void {
    renderRedactCommandsToCanvas(ctx, canvasWidth, canvasHeight, controller.getCommands())
  }

  async function saveWriteback(
    params: SaveWritebackParams
  ): Promise<LightboxRedactOverwriteResult> {
    if (params.isReadOnly) {
      return {
        ok: false,
        targetPath: null,
        mimeType: null,
        backupToken: null,
        canRevert: false,
        errorCode: 'read-only',
        message: 'Read-only document cannot modify local images'
      }
    }
    if (params.isEncryptedDocument) {
      return {
        ok: false,
        targetPath: null,
        mimeType: null,
        backupToken: null,
        canRevert: false,
        errorCode: 'encrypted-blocked',
        message: 'Encrypted document blocks local image writeback'
      }
    }
    if (!isLocalEditableBitmapSrc(params.imageSrc)) {
      return {
        ok: false,
        targetPath: null,
        mimeType: null,
        backupToken: null,
        canRevert: false,
        errorCode: 'unsupported-format',
        message: 'Only local bitmap images support writeback'
      }
    }

    const bridge = options.bridge ?? getDefaultBridge()
    if (!bridge?.overwrite) {
      return {
        ok: false,
        targetPath: null,
        mimeType: null,
        backupToken: null,
        canRevert: false,
        errorCode: 'io-error',
        message: 'Lightbox redaction bridge unavailable'
      }
    }

    saving.value = true
    try {
      const cleanPath = stripQueryAndFileProtocol(params.imageSrc)
      const res = await bridge.overwrite(
        toPlainLightboxRedactOverwriteRequest({
          tabId: params.tabId,
          documentPath: params.documentPath ?? null,
          imagePath: cleanPath,
          data: params.bytes,
          isEncryptedDocument: Boolean(params.isEncryptedDocument)
        })
      )
      if (res.ok) {
        backupToken.value = res.backupToken
        controller.reset()
        activeTool.value = null
        syncRefs()
      }
      return res
    } finally {
      saving.value = false
    }
  }

  async function revertLastWriteback(tabId: string): Promise<LightboxRedactRevertResult | null> {
    if (!backupToken.value) return null
    const bridge = options.bridge ?? getDefaultBridge()
    if (!bridge?.revert) return null
    const res = await bridge.revert(
      toPlainLightboxRedactRevertRequest({
        tabId,
        backupToken: backupToken.value
      })
    )
    if (res.ok) {
      backupToken.value = null
    }
    return res
  }

  return {
    activeTool,
    backupToken,
    commandCount,
    canUndo: canUndoRef,
    canRedo: canRedoRef,
    saving,
    canEdit,
    selectTool,
    addDragStroke,
    undo,
    redo,
    clear,
    resetAll,
    getCommands,
    renderOnCanvas,
    saveWriteback,
    revertLastWriteback
  }
}
