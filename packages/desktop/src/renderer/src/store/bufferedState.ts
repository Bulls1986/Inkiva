import debounce from '@/util/debounce'
import { useEditorStore } from './editor'
import { useProjectStore } from './project'
import { useLayoutStore } from './layout'

const BUFFERED_STATE_DEBOUNCE_MS = 1000
const BUFFERED_STATE_IDLE_TIMEOUT_MS = 1500
const BUFFERED_STATE_VERSION = 1

interface StoreCache {
  editorStore: ReturnType<typeof useEditorStore> | null
  projectStore: ReturnType<typeof useProjectStore> | null
  layoutStore: ReturnType<typeof useLayoutStore> | null
}

const stores: StoreCache = {
  editorStore: null,
  projectStore: null,
  layoutStore: null
}

export const createBufferedState = (): Record<string, unknown> | null => {
  if (!stores.editorStore) {
    stores.editorStore = useEditorStore()
  }
  if (!stores.projectStore) {
    stores.projectStore = useProjectStore()
  }
  if (!stores.layoutStore) {
    stores.layoutStore = useLayoutStore()
  }

  const editorState = stores.editorStore.CREATE_BUFFERED_STATE()
  if (!editorState) return null

  return {
    version: BUFFERED_STATE_VERSION,
    ...editorState,
    project: stores.projectStore?.CREATE_BUFFERED_STATE?.() || null,
    layout: stores.layoutStore?.CREATE_BUFFERED_STATE?.() || null
  }
}

let pendingIdleCallback: number | ReturnType<typeof setTimeout> | null = null
let pendingIdleKind: 'idle' | 'timeout' | null = null

const clearPendingIdleCallback = (): void => {
  if (pendingIdleCallback === null) return
  if (pendingIdleKind === 'idle' && 'cancelIdleCallback' in window) {
    window.cancelIdleCallback(pendingIdleCallback as number)
  } else {
    clearTimeout(pendingIdleCallback as ReturnType<typeof setTimeout>)
  }
  pendingIdleCallback = null
  pendingIdleKind = null
}

const scheduleBufferedStateSend = (): void => {
  if (pendingIdleCallback !== null) return

  const send = (): void => {
    pendingIdleCallback = null
    pendingIdleKind = null
    sendBufferedState().catch((err) => {
      console.error('Failed to update buffered state', err)
    })
  }

  if ('requestIdleCallback' in window) {
    pendingIdleKind = 'idle'
    pendingIdleCallback = window.requestIdleCallback(send, {
      timeout: BUFFERED_STATE_IDLE_TIMEOUT_MS
    })
  } else {
    // Electron versions without requestIdleCallback still defer the expensive
    // full-state snapshot until after the current input/render task finishes.
    pendingIdleKind = 'timeout'
    pendingIdleCallback = setTimeout(send, 0)
  }
}

export const debouncedSendBufferedState = debounce(
  scheduleBufferedStateSend,
  BUFFERED_STATE_DEBOUNCE_MS
)

export const sendBufferedState = (): Promise<unknown> => {
  // An explicit flush supersedes any queued debounced/idle snapshot so stale
  // timers cannot fire during or after teardown.
  debouncedSendBufferedState.cancel()
  clearPendingIdleCallback()

  const snapshot = createBufferedState()
  if (snapshot) {
    const revisions = stores.editorStore?.GET_DOCUMENT_REVISIONS() ?? {}
    return window.electron.ipcRenderer.invoke('update-buffer-state', snapshot).then(
      (result) => {
        if (result === true) {
          stores.editorStore?.MARK_RECOVERY_PERSISTED(revisions)
        } else {
          stores.editorStore?.MARK_RECOVERY_FAILED(
            revisions,
            new Error('Recovery storage did not confirm the draft write.')
          )
        }
        return result
      },
      (error) => {
        stores.editorStore?.MARK_RECOVERY_FAILED(revisions, error)
        throw error
      }
    )
  }

  return Promise.resolve(false)
}
