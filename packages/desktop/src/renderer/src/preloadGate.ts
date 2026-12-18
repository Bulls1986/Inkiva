export interface PreloadGateWindowLike {
  __inkivaPreloadReady?: boolean
  __inkivaPreloadErrors?: Array<{ key: string; message: string; stack?: string }>
  electron?: unknown
  path?: unknown
  fileUtils?: unknown
  process?: unknown
}

export const PRELOAD_READY_ATTR = 'data-inkiva-preload-ready'
const DEFAULT_POLL_INTERVAL_MS = 2
// Allow enough margin for sandboxed preload + sync boot-info under concurrent E2E launches.
const DEFAULT_TIMEOUT_MS = 15000

const hasPreloadReady = (win: PreloadGateWindowLike, doc: Document | undefined): boolean => {
  if (win.__inkivaPreloadReady === true) {
    return true
  }
  if (doc?.documentElement?.getAttribute?.(PRELOAD_READY_ATTR) === '1') {
    return true
  }
  return Boolean(win.electron && win.path && win.fileUtils && win.process)
}

const formatPreloadTimeoutError = (win: PreloadGateWindowLike, timeoutMs: number): Error => {
  const missingFlags = ['electron', 'path', 'fileUtils', 'process'].filter(
    (key) => !(key in win) || win[key as keyof PreloadGateWindowLike] === undefined
  )
  const errors = Array.isArray(win.__inkivaPreloadErrors) ? win.__inkivaPreloadErrors : []
  const errorSummary =
    errors.length > 0
      ? errors.map((entry) => `${entry.key}: ${entry.message}`).join('; ')
      : 'none'
  return new Error(
    `Preload readiness timed out after ${timeoutMs}ms (missing: [${missingFlags.join(', ')}]; preloadErrors: ${errorSummary})`
  )
}

/**
 * Delays importing the renderer app module graph until contextBridge preload
 * globals are exposed (fast path when already ready; MutationObserver + 2ms
 * polling fallback when ESM module evaluation beats sandboxed preload).
 */
export const waitForPreloadReady = (
  win: PreloadGateWindowLike,
  doc: Document | undefined,
  loadAppEntry: () => Promise<unknown>,
  timeoutMs = DEFAULT_TIMEOUT_MS
): Promise<unknown> => {
  if (hasPreloadReady(win, doc)) {
    return loadAppEntry()
  }

  return new Promise((resolve, reject) => {
    let settled = false
    let observer: MutationObserver | null = null
    let pollTimer: ReturnType<typeof globalThis.setTimeout> | null = null
    let timeoutTimer: ReturnType<typeof globalThis.setTimeout> | null = null

    const cleanup = (): void => {
      if (observer) {
        observer.disconnect()
        observer = null
      }
      if (pollTimer !== null) {
        globalThis.clearTimeout(pollTimer)
        pollTimer = null
      }
      if (timeoutTimer !== null) {
        globalThis.clearTimeout(timeoutTimer)
        timeoutTimer = null
      }
    }

    const tryComplete = (): boolean => {
      if (settled || !hasPreloadReady(win, doc)) {
        return false
      }
      settled = true
      cleanup()
      Promise.resolve(loadAppEntry()).then(resolve, reject)
      return true
    }

    const schedulePoll = (): void => {
      pollTimer = globalThis.setTimeout(() => {
        if (!tryComplete() && !settled) {
          schedulePoll()
        }
      }, DEFAULT_POLL_INTERVAL_MS)
    }

    if (typeof MutationObserver === 'function' && doc?.documentElement) {
      observer = new MutationObserver(() => {
        tryComplete()
      })
      observer.observe(doc.documentElement, {
        attributes: true,
        attributeFilter: [PRELOAD_READY_ATTR]
      })
    }

    timeoutTimer = globalThis.setTimeout(() => {
      if (settled || tryComplete()) {
        return
      }
      settled = true
      cleanup()
      reject(formatPreloadTimeoutError(win, timeoutMs))
    }, timeoutMs)

    schedulePoll()
  })
}
