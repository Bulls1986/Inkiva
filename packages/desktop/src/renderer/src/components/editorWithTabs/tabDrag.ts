export const SPLIT_DROP_ZONE_RATIO = 0.25
export const SPLIT_DROP_MIN_WINDOW_WIDTH = 900

export interface TabSplitDropZoneResult {
  canSplit: boolean
  target: 'right-preview' | null
  splitTabId: string | null
}

export interface TabDropSplitAction {
  type: 'split-right-preview'
  layoutPatch: {
    splitEditor: true
    splitTabId: string
  }
}

export function evaluateTabSplitDropZone(input: {
  clientX: number
  containerRect: { left: number; right: number; width: number }
  windowWidth: number
  tabCount: number
  draggedId: string | null
}): TabSplitDropZoneResult {
  const { clientX, containerRect, windowWidth, tabCount, draggedId } = input
  if (
    !draggedId ||
    windowWidth < SPLIT_DROP_MIN_WINDOW_WIDTH ||
    tabCount <= 1 ||
    containerRect.width <= 0
  ) {
    return { canSplit: false, target: null, splitTabId: null }
  }
  const thresholdX = containerRect.left + containerRect.width * (1 - SPLIT_DROP_ZONE_RATIO)
  if (clientX >= thresholdX && clientX <= containerRect.right) {
    return { canSplit: true, target: 'right-preview', splitTabId: draggedId }
  }
  return { canSplit: false, target: null, splitTabId: null }
}

export function resolveTabDropAction(input: {
  zone: TabSplitDropZoneResult
  isEscPressed: boolean
}): TabDropSplitAction | null {
  if (input.isEscPressed || !input.zone.canSplit || !input.zone.splitTabId) {
    return null
  }
  return {
    type: 'split-right-preview',
    layoutPatch: {
      splitEditor: true,
      splitTabId: input.zone.splitTabId
    }
  }
}

export interface TabDragHandle {
  isDragging: () => boolean
  destroy: () => void
}

export function setupTabDrag(
  container: HTMLElement,
  onReorder: (fromId: string, toId: string | null) => void,
  onDragStateChange?: (draggingId: string | null) => void
): TabDragHandle {
  let draggingId: string | null = null

  const notifyDragState = (id: string | null): void => {
    draggingId = id
    onDragStateChange?.(id)
  }

  const tabs = (): HTMLElement[] =>
    Array.from(container.querySelectorAll<HTMLElement>('[role="tab"][data-id]'))

  const clearDropTarget = (): void => {
    tabs().forEach((tab) => tab.classList.remove('tab-drop-before'))
  }

  const handleDragStart = (event: DragEvent): void => {
    const tab = (event.target as HTMLElement).closest<HTMLElement>('[role="tab"][data-id]')
    const id = tab?.dataset.id ?? null
    if (!tab || !id || !event.dataTransfer) return

    notifyDragState(id)
    event.dataTransfer.effectAllowed = 'move'
    event.dataTransfer.setData('text/plain', id)
    tab.classList.add('tab-dragging')
  }

  const handleDragEnd = (event: DragEvent): void => {
    const tab = (event.target as HTMLElement).closest<HTMLElement>('[role="tab"][data-id]')
    tab?.classList.remove('tab-dragging')
    notifyDragState(null)
    clearDropTarget()
  }

  const handleDragOver = (event: DragEvent): void => {
    if (!draggingId) return
    event.preventDefault()
    if (event.dataTransfer) event.dataTransfer.dropEffect = 'move'

    const target = (event.target as HTMLElement).closest<HTMLElement>('[role="tab"][data-id]')
    clearDropTarget()
    if (target && target.dataset.id !== draggingId) target.classList.add('tab-drop-before')
  }

  const handleDrop = (event: DragEvent): void => {
    if (!draggingId) return
    event.preventDefault()
    const target = (event.target as HTMLElement).closest<HTMLElement>('[role="tab"][data-id]')
    const toId = target && target.dataset.id !== draggingId ? (target.dataset.id ?? null) : null
    const droppedId = draggingId
    notifyDragState(null)
    clearDropTarget()

    if (droppedId) onReorder(droppedId, toId)
  }

  const handleDragLeave = (event: DragEvent): void => {
    if (event.relatedTarget && container.contains(event.relatedTarget as HTMLElement)) return
    clearDropTarget()
  }

  container.addEventListener('dragstart', handleDragStart)
  container.addEventListener('dragend', handleDragEnd)
  container.addEventListener('dragover', handleDragOver)
  container.addEventListener('dragleave', handleDragLeave)
  container.addEventListener('drop', handleDrop)

  return {
    isDragging() {
      return draggingId !== null
    },
    destroy() {
      container.removeEventListener('dragstart', handleDragStart)
      container.removeEventListener('dragend', handleDragEnd)
      container.removeEventListener('dragover', handleDragOver)
      container.removeEventListener('dragleave', handleDragLeave)
      container.removeEventListener('drop', handleDrop)
      clearDropTarget()
    }
  }
}
