import type {
  Disposer,
  ReadOnlyDecoration,
  ReadOnlyDecorationPort,
  ReadOnlyDecorationProvider
} from '@shared/types/contracts'

/**
 * In-memory registry backing `ReadOnlyDecorationPort`.
 * Keeps overlay providers decoupled from Muya DOM mutations so Wave 2 Git Gutter,
 * Wave 3 Authorship, and Wave 4 inline diagnostics share one viewport projection.
 */
export function createReadOnlyDecorationRegistry(): ReadOnlyDecorationPort {
  const providers = new Map<string, ReadOnlyDecorationProvider>()
  const decorationsByProvider = new Map<string, Map<string, readonly ReadOnlyDecoration[]>>()
  const listeners = new Set<(documentId?: string) => void>()

  const notify = (documentId?: string): void => {
    for (const listener of listeners) {
      listener(documentId)
    }
  }

  return {
    registerProvider(provider: ReadOnlyDecorationProvider): Disposer {
      providers.set(provider.id, provider)
      if (!decorationsByProvider.has(provider.id)) {
        decorationsByProvider.set(provider.id, new Map())
      }
      notify()
      return () => {
        providers.delete(provider.id)
        const docMap = decorationsByProvider.get(provider.id)
        decorationsByProvider.delete(provider.id)
        if (docMap && docMap.size > 0) {
          for (const docId of docMap.keys()) notify(docId)
        } else {
          notify()
        }
      }
    },

    setDecorations(
      providerId: string,
      documentId: string,
      decorations: readonly ReadOnlyDecoration[]
    ): void {
      if (!providers.has(providerId)) return
      let docMap = decorationsByProvider.get(providerId)
      if (!docMap) {
        docMap = new Map()
        decorationsByProvider.set(providerId, docMap)
      }
      if (decorations.length === 0) {
        docMap.delete(documentId)
      } else {
        docMap.set(documentId, [...decorations])
      }
      notify(documentId)
    },

    clearDecorations(providerId: string, documentId?: string): void {
      const docMap = decorationsByProvider.get(providerId)
      if (!docMap) return
      if (documentId !== undefined) {
        if (docMap.delete(documentId)) notify(documentId)
        return
      }
      if (docMap.size > 0) {
        docMap.clear()
        notify()
      }
    },

    getDecorations(documentId: string): readonly ReadOnlyDecoration[] {
      const result: ReadOnlyDecoration[] = []
      for (const provider of providers.values()) {
        const list = decorationsByProvider.get(provider.id)?.get(documentId)
        if (list && list.length > 0) {
          result.push(...list)
        }
      }
      return result
    },

    hasActiveProviders(): boolean {
      return providers.size > 0
    },

    onChange(listener: (documentId?: string) => void): Disposer {
      listeners.add(listener)
      return () => {
        listeners.delete(listener)
      }
    }
  }
}

export const sharedReadOnlyDecorations = createReadOnlyDecorationRegistry()
