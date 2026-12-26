import type { DraftDrainResult } from '@shared/types/ipc'
import { flushShutdownWithBudget } from '../pdfPreview/imageDimensionStore'

export interface BeforeQuitEventLike {
  preventDefault(): void
}

export interface QuitDrainHandlerDeps {
  budgetMs: number
  hasActiveCriticalTasks: () => boolean
  drainCriticalTasks: (budgetMs: number) => Promise<unknown>
  shouldFlushDimensions: () => boolean
  flushDimensions: (budgetMs: number) => Promise<unknown>
  shouldFlushPerformance: () => boolean
  flushPerformance: () => Promise<unknown>
  drainSessionV2: (budgetMs: number) => Promise<DraftDrainResult>
  resetSessionV2Drain: () => void
  requestQuit: () => void
  onWarn?: (message: string, detail?: unknown) => void
  onError?: (message: string, error: unknown) => void
}

export const isRetryableSessionV2DrainFailure = (result: DraftDrainResult): boolean =>
  !result.manifestCommitted ||
  result.timedOutIds.length > 0 ||
  result.failedIds.length > 0 ||
  (result.pendingIds?.length ?? 0) > 0

/**
 * Coordinates the Electron `before-quit` asynchronous drain sequence.
 *
 * Guarantees (C4):
 *   1. Re-entrant `before-quit` events arriving while a drain is in progress
 *      ALWAYS call `event.preventDefault()` so the app never exits mid-write.
 *   2. On retryable V2 drain failure (manifest not committed, failed draft,
 *      timeout, pending item, or thrown error), `sessionV2Drained` stays false,
 *      `resetSessionV2Drain()` restores writeability for all windows, and
 *      `requestQuit()` is NOT auto-re-invoked (preventing infinite quit loops
 *      while leaving the next user quit free to retry).
 *   3. `skippedEncryptedIds` alone is NOT treated as a retryable failure
 *      because encrypted documents are intentionally excluded from plaintext
 *      recovery storage.
 */
export interface QuitBeforeQuitHandler {
  (event: BeforeQuitEventLike): void
  isQuitting: () => boolean
  cancelQuit: () => void
}

export const createQuitBeforeQuitHandler = (
  deps: QuitDrainHandlerDeps
): QuitBeforeQuitHandler => {
  let shutdownFlushInProgress = false
  let staticShutdownFlushed = false
  let sessionV2Drained = false
  let quitting = false
  let drainAttempt = 0

  const handler = ((event: BeforeQuitEventLike): void => {
    quitting = true
    if (shutdownFlushInProgress) {
      event.preventDefault()
      return
    }

    const shouldFlushPerformance = !staticShutdownFlushed && deps.shouldFlushPerformance()
    const shouldFlushDimensions = !staticShutdownFlushed && deps.shouldFlushDimensions()
    const shouldDrainSessionV2 = !sessionV2Drained
    const shouldDrainCriticalTasks = deps.hasActiveCriticalTasks()

    if (
      !shouldFlushPerformance &&
      !shouldFlushDimensions &&
      !shouldDrainSessionV2 &&
      !shouldDrainCriticalTasks
    ) {
      return
    }

    event.preventDefault()
    shutdownFlushInProgress = true
    const attempt = ++drainAttempt
    let v2FailedRetryable = false
    const tasks: Array<() => Promise<unknown>> = []

    if (shouldDrainCriticalTasks) {
      tasks.push(() => deps.drainCriticalTasks(deps.budgetMs))
    }

    if (shouldDrainSessionV2) {
      tasks.push(() =>
        deps
          .drainSessionV2(deps.budgetMs)
          .then((result) => {
            if (attempt !== drainAttempt) return
            const hasRetryableFailure = isRetryableSessionV2DrainFailure(result)
            if (hasRetryableFailure) {
              v2FailedRetryable = true
              quitting = false
              sessionV2Drained = false
              deps.resetSessionV2Drain()
              deps.onWarn?.('Session V2 quit drain finished with retryable pending items:', {
                manifestCommitted: result.manifestCommitted,
                completed: result.completed,
                timedOutIds: result.timedOutIds,
                failedIds: result.failedIds,
                pendingIds: result.pendingIds,
                skippedEncryptedIds: result.skippedEncryptedIds
              })
              return
            }

            sessionV2Drained = true
            if ((result.skippedEncryptedIds?.length ?? 0) > 0) {
              deps.onWarn?.('Session V2 quit drain skipped encrypted documents:', {
                skippedEncryptedIds: result.skippedEncryptedIds
              })
            }
          })
          .catch((error: unknown) => {
            if (attempt !== drainAttempt) return
            v2FailedRetryable = true
            quitting = false
            sessionV2Drained = false
            deps.resetSessionV2Drain()
            deps.onError?.('Unable to drain session V2 stores on quit:', error)
          })
      )
    }

    if (shouldFlushDimensions) {
      tasks.push(() => deps.flushDimensions(deps.budgetMs))
    }

    if (shouldFlushPerformance) {
      tasks.push(() => deps.flushPerformance())
    }

    if (shouldFlushDimensions || shouldFlushPerformance) {
      staticShutdownFlushed = true
    }

    void flushShutdownWithBudget(tasks, deps.budgetMs).finally(() => {
      if (attempt !== drainAttempt) return
      shutdownFlushInProgress = false
      if (v2FailedRetryable) {
        quitting = false
      } else if (quitting) {
        deps.requestQuit()
      }
    })
  }) as QuitBeforeQuitHandler

  handler.isQuitting = () => quitting
  handler.cancelQuit = () => {
    drainAttempt += 1
    quitting = false
    sessionV2Drained = false
    shutdownFlushInProgress = false
    deps.resetSessionV2Drain()
  }

  return handler
}
