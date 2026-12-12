import type { Disposer, DocumentEventBus, DocumentEventMap } from '@shared/types/contracts'

const MIN_CHANGED_DEBOUNCE_MS = 300

export function createDocumentEventBus(): DocumentEventBus {
  const listeners = new Map<keyof DocumentEventMap, Set<(payload: never) => void>>()
  const pendingTimers = new Map<string, ReturnType<typeof setTimeout>>()

  return {
    on<K extends keyof DocumentEventMap>(
      event: K,
      handler: (payload: DocumentEventMap[K]) => void
    ): Disposer {
      let bucket = listeners.get(event)
      if (!bucket) {
        bucket = new Set()
        listeners.set(event, bucket)
      }
      const typedHandler = handler as (payload: never) => void
      bucket.add(typedHandler)
      return () => {
        bucket?.delete(typedHandler)
      }
    },

    emit<K extends keyof DocumentEventMap>(event: K, payload: DocumentEventMap[K]): void {
      const bucket = listeners.get(event)
      if (!bucket) return
      for (const handler of [...bucket]) {
        ;(handler as (p: DocumentEventMap[K]) => void)(payload)
      }
    },

    scheduleChanged(
      payload: DocumentEventMap['doc:changed-debounced'],
      debounceMs = MIN_CHANGED_DEBOUNCE_MS
    ): void {
      const existing = pendingTimers.get(payload.documentId)
      if (existing !== undefined) {
        clearTimeout(existing)
      }
      const delay = Math.max(MIN_CHANGED_DEBOUNCE_MS, debounceMs)
      const timer = setTimeout(() => {
        pendingTimers.delete(payload.documentId)
        this.emit('doc:changed-debounced', payload)
      }, delay)
      pendingTimers.set(payload.documentId, timer)
    },

    dispose(): void {
      for (const timer of pendingTimers.values()) {
        clearTimeout(timer)
      }
      pendingTimers.clear()
      listeners.clear()
    }
  }
}
