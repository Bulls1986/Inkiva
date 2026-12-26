import type { IpcMainInvokeEvent } from 'electron'
import {
  SESSION_V2_CHANNELS,
  type DraftCommitInput,
  type SessionManifestInput
} from '@shared/types/ipc'
import type { DraftStore } from '../session/draftStore'
import type { SessionManifestStore } from '../session/sessionManifestStore'

export interface IpcMainHandleLike {
  handle(
    channel: string,
    listener: (event: IpcMainInvokeEvent, ...args: unknown[]) => unknown
  ): void
}

export interface SessionV2IpcDeps {
  manifestStore: SessionManifestStore
  draftStore: DraftStore
  resolveWindowId: (event: IpcMainInvokeEvent) => string | null
}

let activeDraftStore: DraftStore | null = null

export const getSessionV2DraftStore = (): DraftStore | null => activeDraftStore

export const setSessionV2DraftStore = (draftStore: DraftStore | null): void => {
  activeDraftStore = draftStore
}

const parseOptionalGeneration = (raw: unknown): number | undefined => {
  if (typeof raw === 'number' && Number.isInteger(raw) && raw >= 0) {
    return raw
  }
  return undefined
}

/**
 * Registers the V2 decoupled session manifest & per-document draft IPC handlers.
 *
 * Security boundary: `windowId` is ALWAYS resolved from the authenticated sender
 * BrowserWindow's `restoreBufferId`; renderer-supplied window ids are never
 * trusted.
 */
export const registerSessionV2IpcHandlers = (
  ipcMain: IpcMainHandleLike,
  deps: SessionV2IpcDeps
): void => {
  const { manifestStore, draftStore, resolveWindowId } = deps
  activeDraftStore = draftStore

  ipcMain.handle(SESSION_V2_CHANNELS.commitManifest, async(event, rawInput) => {
    const windowId = resolveWindowId(event)
    if (!windowId) return null
    const input = rawInput as SessionManifestInput
    return manifestStore.commit(windowId, input)
  })

  ipcMain.handle(SESSION_V2_CHANNELS.readManifest, async(event) => {
    const windowId = resolveWindowId(event)
    if (!windowId) return null
    return manifestStore.read(windowId)
  })

  ipcMain.handle(SESSION_V2_CHANNELS.saveDraft, async(event, rawInput, rawOptions) => {
    const windowId = resolveWindowId(event)
    if (!windowId) return null
    const input = rawInput as DraftCommitInput
    const options =
      rawOptions && typeof rawOptions === 'object'
        ? (rawOptions as { mustPersist?: boolean })
        : undefined
    return draftStore.save(windowId, input, options)
  })

  ipcMain.handle(SESSION_V2_CHANNELS.readDraft, async(event, rawDocumentId) => {
    const windowId = resolveWindowId(event)
    if (!windowId || typeof rawDocumentId !== 'string' || !rawDocumentId) return null
    return draftStore.read(windowId, rawDocumentId)
  })

  ipcMain.handle(
    SESSION_V2_CHANNELS.cancelDraft,
    (event, rawDocumentId, rawExpectedGeneration) => {
      const windowId = resolveWindowId(event)
      if (!windowId || typeof rawDocumentId !== 'string' || !rawDocumentId) return false
      draftStore.cancel(windowId, rawDocumentId, parseOptionalGeneration(rawExpectedGeneration))
      return true
    }
  )

  ipcMain.handle(SESSION_V2_CHANNELS.discardDraft, async(event, rawDocumentId) => {
    const windowId = resolveWindowId(event)
    if (!windowId || typeof rawDocumentId !== 'string' || !rawDocumentId) return null
    return draftStore.discard(windowId, rawDocumentId)
  })

  ipcMain.handle(SESSION_V2_CHANNELS.reopenDraft, (event, rawDocumentId) => {
    const windowId = resolveWindowId(event)
    if (!windowId || typeof rawDocumentId !== 'string' || !rawDocumentId) return null
    return draftStore.reopen(windowId, rawDocumentId)
  })

  ipcMain.handle(
    SESSION_V2_CHANNELS.invalidateSavedDraft,
    async(event, rawDocumentId, rawSavedRevision, rawExpectedGeneration) => {
      const windowId = resolveWindowId(event)
      if (
        !windowId ||
        typeof rawDocumentId !== 'string' ||
        !rawDocumentId ||
        typeof rawSavedRevision !== 'number' ||
        !Number.isFinite(rawSavedRevision)
      ) {
        return false
      }
      await draftStore.invalidateSaved(
        windowId,
        rawDocumentId,
        rawSavedRevision,
        parseOptionalGeneration(rawExpectedGeneration)
      )
      return true
    }
  )

  ipcMain.handle(
    SESSION_V2_CHANNELS.clearEncryptedDraft,
    (event, rawDocumentId, rawExpectedGeneration) => {
      const windowId = resolveWindowId(event)
      if (!windowId || typeof rawDocumentId !== 'string' || !rawDocumentId) return false
      return draftStore.clearEncryptedDraft(
        windowId,
        rawDocumentId,
        parseOptionalGeneration(rawExpectedGeneration)
      )
    }
  )

  ipcMain.handle(SESSION_V2_CHANNELS.drain, async(event, rawOptions) => {
    const windowId = resolveWindowId(event)
    if (!windowId) return null
    const opts =
      rawOptions && typeof rawOptions === 'object'
        ? (rawOptions as { budgetMs?: number; requiredDocumentIds?: string[] })
        : {}
    const budgetMs =
      typeof opts.budgetMs === 'number' && Number.isFinite(opts.budgetMs)
        ? Math.max(0, opts.budgetMs)
        : 1500
    const requiredSet = Array.isArray(opts.requiredDocumentIds)
      ? new Set(opts.requiredDocumentIds.filter((id): id is string => typeof id === 'string'))
      : null

    try {
      return await draftStore.drain(budgetMs, {
        windowId,
        releaseDrainOnFinish: true,
        commitManifest: async() => {
          const res = await manifestStore.drain(windowId, budgetMs)
          return res.committed
        },
        isRequired: requiredSet
          ? (_winId, docId) => requiredSet.has(docId)
          : undefined
      })
    } catch (error) {
      try {
        draftStore.resetDrain(windowId)
      } catch {
        // Preserve original drain error when windowId validation fails.
      }
      throw error
    }
  })
}
