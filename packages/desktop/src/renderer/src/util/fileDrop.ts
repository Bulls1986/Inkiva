export interface WindowFileDropControllerOptions {
  getIsImportDialogOpen: () => boolean
  onOverlayChange: (visible: boolean) => void
  onDropFiles: (filePaths: string[]) => void
  getPathForFile: (file: File) => string
  hideDelayMs?: number
  windowTarget?: Window
}

export interface WindowFileDropController {
  attach: () => void
  dispose: () => void
  hide: () => void
  isOverlayVisible: () => boolean
}

const DEFAULT_HIDE_DELAY_MS = 280

export function hasFilesTransferType(dataTransfer: DataTransfer | null | undefined): boolean {
  const types = dataTransfer?.types
  if (!types) return false
  return Array.from(types).includes('Files')
}

export function isImageOnlyFileDrag(dataTransfer: DataTransfer | null | undefined): boolean {
  if (!dataTransfer) return false
  const items = dataTransfer.items
  if (items && items.length > 0) {
    return Array.from(items).every(
      (item) => item.kind === 'file' && typeof item.type === 'string' && item.type.startsWith('image/')
    )
  }
  const files = dataTransfer.files
  if (files && files.length > 0) {
    return Array.from(files).every(
      (file) => typeof file.type === 'string' && file.type.startsWith('image/')
    )
  }
  return false
}

export function extractDroppedFilePaths(
  dataTransfer: DataTransfer | null | undefined,
  getPathForFile: (file: File) => string
): string[] {
  if (!dataTransfer) return []
  const paths: string[] = []
  const pushPath = (file: File | null | undefined): void => {
    if (!file) return
    const resolved = getPathForFile(file)
    if (typeof resolved === 'string' && resolved.length > 0) {
      paths.push(resolved)
    }
  }

  if (dataTransfer.files && dataTransfer.files.length > 0) {
    for (const file of Array.from(dataTransfer.files)) {
      pushPath(file)
    }
    return paths
  }

  if (dataTransfer.items && dataTransfer.items.length > 0) {
    for (const item of Array.from(dataTransfer.items)) {
      if (item.kind === 'file') {
        pushPath(item.getAsFile())
      }
    }
  }
  return paths
}

export function isDragLeaveOutsideWindow(
  event: DragEvent,
  viewport: { width: number; height: number }
): boolean {
  if (event.relatedTarget !== null) return false
  return (
    event.clientX <= 0 ||
    event.clientY <= 0 ||
    event.clientX >= viewport.width ||
    event.clientY >= viewport.height
  )
}

export function createWindowFileDropController(
  options: WindowFileDropControllerOptions
): WindowFileDropController {
  const {
    getIsImportDialogOpen,
    onOverlayChange,
    onDropFiles,
    getPathForFile,
    hideDelayMs = DEFAULT_HIDE_DELAY_MS,
    windowTarget = window
  } = options

  let attached = false
  let isInternalDrag = false
  let overlayVisible = false
  let hideTimer: ReturnType<typeof setTimeout> | null = null

  const clearHideTimer = (): void => {
    if (hideTimer !== null) {
      clearTimeout(hideTimer)
      hideTimer = null
    }
  }

  const hideOverlay = (): void => {
    clearHideTimer()
    if (!overlayVisible) return
    overlayVisible = false
    onOverlayChange(false)
  }

  // Heartbeat-driven visibility avoids Electron dragenter/dragleave counter drift
  // across nested elements and window edges.
  const showOverlayWithHeartbeat = (): void => {
    if (!overlayVisible) {
      overlayVisible = true
      onOverlayChange(true)
    }
    clearHideTimer()
    hideTimer = setTimeout(() => {
      hideTimer = null
      if (!overlayVisible) return
      overlayVisible = false
      onOverlayChange(false)
    }, hideDelayMs)
  }

  const handleDragStart = (): void => {
    isInternalDrag = true
    hideOverlay()
  }

  const handleDragEnd = (): void => {
    isInternalDrag = false
    hideOverlay()
  }

  const handleWindowBlur = (): void => {
    isInternalDrag = false
    hideOverlay()
  }

  const handleKeyDown = (event: KeyboardEvent): void => {
    if (event.key === 'Escape') {
      hideOverlay()
    }
  }

  const handleDragLeave = (event: DragEvent): void => {
    if (!overlayVisible) return
    if (
      isDragLeaveOutsideWindow(event, {
        width: windowTarget.innerWidth,
        height: windowTarget.innerHeight
      })
    ) {
      hideOverlay()
    }
  }

  const handleDragOver = (event: DragEvent): void => {
    const dt = event.dataTransfer
    if (!dt || !dt.types?.length) return
    if (isInternalDrag) return
    if (!hasFilesTransferType(dt)) return

    if (isImageOnlyFileDrag(dt)) {
      hideOverlay()
      // Leave default-prevented events untouched for the editor's image drop tool.
      // Otherwise prevent default so Electron does not navigate to a local image file.
      if (!event.defaultPrevented) {
        event.preventDefault()
      }
      return
    }

    event.preventDefault()
    dt.dropEffect = 'copy'

    if (getIsImportDialogOpen()) {
      hideOverlay()
      return
    }
    showOverlayWithHeartbeat()
  }

  const handleDrop = (event: DragEvent): void => {
    const wasInternal = isInternalDrag
    isInternalDrag = false
    hideOverlay()

    if (event.defaultPrevented || wasInternal) return
    const dt = event.dataTransfer
    if (!hasFilesTransferType(dt)) return

    if (isImageOnlyFileDrag(dt)) {
      // Prevent Electron from navigating to the image when dropped outside an open editor.
      event.preventDefault()
      return
    }

    event.preventDefault()
    const filePaths = extractDroppedFilePaths(dt, getPathForFile)
    if (filePaths.length > 0) {
      onDropFiles(filePaths)
    }
  }

  const attach = (): void => {
    if (attached) return
    attached = true
    // Stay in bubble phase so editor image drops and the manual import dialog
    // can claim their events via preventDefault()/stopPropagation() first.
    windowTarget.addEventListener('dragstart', handleDragStart, false)
    windowTarget.addEventListener('dragend', handleDragEnd, false)
    windowTarget.addEventListener('dragover', handleDragOver, false)
    windowTarget.addEventListener('dragleave', handleDragLeave, false)
    windowTarget.addEventListener('drop', handleDrop, false)
    windowTarget.addEventListener('blur', handleWindowBlur, false)
    windowTarget.addEventListener('keydown', handleKeyDown, false)
  }

  const dispose = (): void => {
    if (!attached) return
    attached = false
    isInternalDrag = false
    hideOverlay()
    windowTarget.removeEventListener('dragstart', handleDragStart, false)
    windowTarget.removeEventListener('dragend', handleDragEnd, false)
    windowTarget.removeEventListener('dragover', handleDragOver, false)
    windowTarget.removeEventListener('dragleave', handleDragLeave, false)
    windowTarget.removeEventListener('drop', handleDrop, false)
    windowTarget.removeEventListener('blur', handleWindowBlur, false)
    windowTarget.removeEventListener('keydown', handleKeyDown, false)
  }

  return {
    attach,
    dispose,
    hide: hideOverlay,
    isOverlayVisible: () => overlayVisible
  }
}
