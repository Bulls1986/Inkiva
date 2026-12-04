export interface ContextBridgeLike {
  exposeInMainWorld: (apiKey: string, api: unknown) => void
}

export interface PreloadExposeError {
  key: string
  message: string
  stack?: string
}

export interface PreloadExposeErrorReport extends PreloadExposeError {
  name: 'PreloadExposeError'
}

export type PreloadErrorReporter = (report: PreloadExposeErrorReport) => void

/**
 * Exposes a single preload API on the renderer main world inside an isolated
 * try/catch so a failure on one key never blocks subsequent bridge keys and
 * errors are both retained locally and forwarded to the main-process logger.
 */
export const exposeBridgeApi = (
  bridge: ContextBridgeLike,
  key: string,
  api: unknown,
  errors: PreloadExposeError[],
  reportError?: PreloadErrorReporter
): boolean => {
  try {
    bridge.exposeInMainWorld(key, api)
    return true
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error)
    const stack = error instanceof Error ? error.stack : undefined
    const entry: PreloadExposeError = {
      key,
      message,
      ...(stack ? { stack } : {})
    }
    errors.push(entry)
    console.error(`[preload] Failed to expose "${key}" on window:`, error)
    try {
      reportError?.({
        name: 'PreloadExposeError',
        key,
        message: `[${key}] ${message}`,
        ...(stack ? { stack } : {})
      })
    } catch {
      // Ignore IPC forwarding failures while preserving the local diagnostic entry.
    }
    return false
  }
}

/**
 * Exposes an ordered list of preload bridge entries without aborting on failure.
 */
export const exposeBridgeEntries = (
  bridge: ContextBridgeLike,
  entries: ReadonlyArray<readonly [string, unknown]>,
  errors: PreloadExposeError[],
  reportError?: PreloadErrorReporter
): void => {
  for (const [key, api] of entries) {
    exposeBridgeApi(bridge, key, api, errors, reportError)
  }
}
