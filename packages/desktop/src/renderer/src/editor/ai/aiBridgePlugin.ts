import type { Context } from '@inkiva/kernel'
import {
  AI_STREAM_HIGHLIGHT_NAMESPACE,
  type HighlightDecorationRange
} from '@inkiva/inkivaya'
import type { InkivayaPluginService } from '../plugins/InkivayaPluginService'
import { AiStreamSlotManager, type AiStreamSlotManagerOptions } from './aiStreamSlot'

export const AI_BRIDGE_STAGED_HIGHLIGHT_NAMESPACE = 'plugin:ai-bridge:staged' as const

export interface AiBridgePluginOptions extends AiStreamSlotManagerOptions {
  readonly onHighlightsUpdated?: () => void
}

export interface AiBridgePluginHandle {
  readonly slotManager: AiStreamSlotManager
  setStagedRanges(proposalId: string, ranges: readonly HighlightDecorationRange[]): void
  clearStagedRanges(proposalId: string): void
  getActiveStreamCount(docId?: string): number
  getStagedRangeCount(): number
  dispose(): void
}

/**
 * `@inkiva/kernel` plugin registering AI Bridge's two isolated highlight namespaces
 * (`plugin:ai-bridge:stream` and `plugin:ai-bridge:staged`) and binding `AiStreamSlotManager`
 * lifecycle to `callerCtx.effect(...)` so unload/tab-close leaves zero DOM or highlight residue.
 */
export function installAiBridgePlugin(
  callerCtx: Context,
  service: InkivayaPluginService,
  options: AiBridgePluginOptions = {}
): AiBridgePluginHandle {
  const stagedByProposal = new Map<string, readonly HighlightDecorationRange[]>()
  let disposed = false

  const slotManager = new AiStreamSlotManager({
    ...options,
    onStateChange: () => {
      options.onStateChange?.()
      options.onHighlightsUpdated?.()
    }
  })

  const streamDisposer = service.registerHighlightProvider(callerCtx, {
    highlightName: AI_STREAM_HIGHLIGHT_NAMESPACE,
    collectForWindow(firstBlock, lastBlock) {
      if (disposed) return []
      return slotManager.getActiveAnchorRanges(firstBlock, lastBlock)
    }
  })

  const stagedDisposer = service.registerHighlightProvider(callerCtx, {
    highlightName: AI_BRIDGE_STAGED_HIGHLIGHT_NAMESPACE,
    collectForWindow(firstBlock, lastBlock) {
      if (disposed || stagedByProposal.size === 0) return []
      const hits: HighlightDecorationRange[] = []
      for (const ranges of stagedByProposal.values()) {
        for (let i = 0; i < ranges.length; i++) {
          const r = ranges[i]
          if (r.blockIndex >= firstBlock && r.blockIndex <= lastBlock) {
            hits.push(r)
          }
        }
      }
      return hits
    }
  })

  const cleanup = (): void => {
    if (disposed) return
    disposed = true
    slotManager.dispose()
    stagedByProposal.clear()
    options.onHighlightsUpdated?.()
  }

  const scopeDisposer = callerCtx.effect(cleanup)

  return {
    slotManager,
    setStagedRanges(proposalId, ranges) {
      if (disposed) return
      if (ranges.length === 0) {
        stagedByProposal.delete(proposalId)
      } else {
        stagedByProposal.set(proposalId, ranges.slice())
      }
      options.onHighlightsUpdated?.()
    },
    clearStagedRanges(proposalId) {
      if (!stagedByProposal.delete(proposalId)) return
      options.onHighlightsUpdated?.()
    },
    getActiveStreamCount(docId) {
      return slotManager.getActiveCount(docId)
    },
    getStagedRangeCount() {
      let total = 0
      for (const ranges of stagedByProposal.values()) total += ranges.length
      return total
    },
    dispose() {
      cleanup()
      stagedDisposer()
      streamDisposer()
      scopeDisposer()
    }
  }
}
