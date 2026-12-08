export interface TabDragHandle {
  isDragging: () => boolean
  destroy: () => void
}

export function setupTabDrag(
  container: HTMLElement,
  onReorder: (fromId: string, toId: string | null) => void
): TabDragHandle {
  let draggingId: string | null = null

  const tabs = (): HTMLElement[] =>
    Array.from(container.querySelectorAll<HTMLElement>('[role="tab"][data-id]'))

  const clearDropTarget = (): void => {
    tabs().forEach((tab) => tab.classList.remove('tab-drop-before'))
  }

  const handleDragStart = (event: DragEvent): void => {
    const tab = (event.target as HTMLElement).closest<HTMLElement>('[role="tab"][data-id]')
    const id = tab?.dataset.id ?? null
    if (!tab || !id || !event.dataTransfer) return

    draggingId = id
    event.dataTransfer.effectAllowed = 'move'
    event.dataTransfer.setData('text/plain', id)
    tab.classList.add('tab-dragging')
  }

  const handleDragEnd = (event: DragEvent): void => {
    const tab = (event.target as HTMLElement).closest<HTMLElement>('[role="tab"][data-id]')
    tab?.classList.remove('tab-dragging')
    draggingId = null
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
    draggingId = null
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
