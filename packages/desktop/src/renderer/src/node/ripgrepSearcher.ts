// Thin renderer wrapper over the main-process ripgrep IPC bridge.
// Returns a cancellable thenable with the same public shape as the legacy
// in-renderer searcher (so call sites in search.vue and quickOpen don't need
// to change).

import { deepClone } from '../util'
import type { RipgrepSearchOptions as RipgrepIpcSearchOptions } from '@shared/types/ipc'

export type RipgrepMode = 'text' | 'files'

export interface RipgrepProgressDetail {
  num: number
  scannedFiles: number
  totalFiles?: number
  excludedCount: number
  hasInkivaIgnore: boolean
  truncated?: boolean
}

export interface RipgrepDoneDetail {
  excludedCount: number
  hasInkivaIgnore: boolean
  truncated?: boolean
  partial?: boolean
}

export interface RipgrepSearchOptions extends RipgrepIpcSearchOptions {
  didMatch?: (payload: unknown) => void
  didSearchPaths?: (num: unknown) => void
  didProgressDetail?: (detail: RipgrepProgressDetail) => void
  didDone?: (detail: RipgrepDoneDetail) => void
  didCancelled?: (detail: RipgrepDoneDetail) => void
}

export interface CancellableSearch extends Promise<void> {
  cancel: () => void
}

interface StartArgs {
  mode: RipgrepMode
  directories: unknown
  pattern: unknown
  options: RipgrepSearchOptions
}

interface RipgrepPayloadEnvelope {
  searchId: string
  batchId?: unknown
  payload?: unknown
  num?: unknown
  scannedFiles?: unknown
  totalFiles?: unknown
  excludedCount?: unknown
  hasInkivaIgnore?: unknown
  truncated?: unknown
  partial?: unknown
  error?: string
}

const isBatchId = (value: unknown): value is number =>
  typeof value === 'number' && Number.isInteger(value) && value >= 1

let nextId = 1
const genId = (): string => `rg-${Date.now()}-${nextId++}`

const startSearch = ({ mode, directories, pattern, options }: StartArgs): CancellableSearch => {
  const searchId = genId()
  const didMatch = options.didMatch || ((): void => {})
  const didSearchPaths = options.didSearchPaths || ((): void => {})
  const didProgressDetail = options.didProgressDetail
  const didDone = options.didDone
  const didCancelled = options.didCancelled

  let offMatch: (() => void) | null = null
  let offProgress: (() => void) | null = null
  let offDone: (() => void) | null = null
  let offError: (() => void) | null = null
  let offCancelled: (() => void) | null = null
  let cancelled = false

  const cleanup = (): void => {
    if (offMatch) offMatch()
    if (offProgress) offProgress()
    if (offDone) offDone()
    if (offError) offError()
    if (offCancelled) offCancelled()
    offMatch = offProgress = offDone = offError = offCancelled = null
  }

  const promise = new Promise<void>((resolve, reject) => {
    offMatch = window.ripgrep.onMatch((payload: unknown) => {
      const env = payload as RipgrepPayloadEnvelope | null
      if (!env || env.searchId !== searchId) return
      if (cancelled) {
        if (isBatchId(env.batchId)) {
          try {
            window.ripgrep.ack(searchId, env.batchId)
          } catch {
            /* ignore late ack errors */
          }
        }
        return
      }
      if (!isBatchId(env.batchId)) {
        // Keep compatibility with an older main process that does not attach
        // batch IDs. Only the explicit protocol participates in ACK gating.
        try {
          didMatch(env.payload)
        } catch (err) {
          console.error(err)
        }
        return
      }
      try {
        didMatch(env.payload)
      } catch (err) {
        console.error(err)
      } finally {
        try {
          window.ripgrep.ack(searchId, env.batchId)
        } catch (err) {
          console.error(err)
        }
      }
    })
    offProgress = window.ripgrep.onProgress((payload: unknown) => {
      const env = payload as RipgrepPayloadEnvelope | null
      if (!env || env.searchId !== searchId || cancelled) return
      try {
        didSearchPaths(env.num)
        if (didProgressDetail) {
          const num = typeof env.num === 'number' ? env.num : 0
          didProgressDetail({
            num,
            scannedFiles: typeof env.scannedFiles === 'number' ? env.scannedFiles : num,
            ...(typeof env.totalFiles === 'number' ? { totalFiles: env.totalFiles } : {}),
            excludedCount: typeof env.excludedCount === 'number' ? env.excludedCount : 0,
            hasInkivaIgnore: Boolean(env.hasInkivaIgnore),
            ...(env.truncated ? { truncated: true } : {})
          })
        }
      } catch (err) {
        console.error(err)
      }
    })
    offDone = window.ripgrep.onDone((payload: unknown) => {
      const env = payload as RipgrepPayloadEnvelope | null
      if (!env || env.searchId !== searchId) return
      cleanup()
      if (!cancelled && didDone) {
        try {
          didDone({
            excludedCount: typeof env.excludedCount === 'number' ? env.excludedCount : 0,
            hasInkivaIgnore: Boolean(env.hasInkivaIgnore),
            ...(env.truncated ? { truncated: true } : {})
          })
        } catch (err) {
          console.error(err)
        }
      }
      resolve()
    })
    offError = window.ripgrep.onError((payload: unknown) => {
      const env = payload as RipgrepPayloadEnvelope | null
      if (!env || env.searchId !== searchId) return
      cleanup()
      reject(new Error(env.error || 'Ripgrep search failed'))
    })
    offCancelled = window.ripgrep.onCancelled((payload: unknown) => {
      const env = payload as RipgrepPayloadEnvelope | null
      if (!env || env.searchId !== searchId) return
      cleanup()
      if (didCancelled) {
        try {
          didCancelled({
            excludedCount: typeof env.excludedCount === 'number' ? env.excludedCount : 0,
            hasInkivaIgnore: Boolean(env.hasInkivaIgnore),
            partial: true
          })
        } catch (err) {
          console.error(err)
        }
      }
      resolve()
    })

    // Strip non-serializable callbacks before shipping options across IPC.
    // Pinia/Vue can hand us reactive Proxies that fail structured clone, so
    // do a JSON round-trip on the remaining options to get plain values.

    const {
      didMatch: _a,
      didSearchPaths: _b,
      didProgressDetail: _c,
      didDone: _d,
      didCancelled: _e,
      ...rest
    } = options
    let serializable: RipgrepIpcSearchOptions
    try {
      serializable = deepClone(rest)
    } catch {
      serializable = rest
    }
    const plainDirectories = Array.isArray(directories) ? directories.map((d) => String(d)) : []
    window.ripgrep
      .start({
        searchId,
        mode,
        directories: plainDirectories,
        pattern: typeof pattern === 'string' ? pattern : String(pattern || ''),
        options: serializable
      })
      .catch((err) => {
        cleanup()
        reject(err)
      })
  }) as CancellableSearch

  promise.cancel = (): void => {
    if (cancelled) return
    cancelled = true
    window.ripgrep.cancel(searchId)
  }
  return promise
}

class RipgrepDirectorySearcher {
  rgPath: string

  constructor() {
    const inkiva = window.inkiva
    this.rgPath = inkiva?.paths?.ripgrepBinaryPath || window.rgPath || ''
  }

  search(directories: string[], pattern: string, options: RipgrepSearchOptions): CancellableSearch {
    return startSearch({ mode: 'text', directories, pattern, options })
  }
}

export default RipgrepDirectorySearcher

export class FileSearcher {
  search(
    directories: string[],
    _pattern: string,
    options: RipgrepSearchOptions
  ): CancellableSearch {
    return startSearch({ mode: 'files', directories, pattern: '', options })
  }
}
