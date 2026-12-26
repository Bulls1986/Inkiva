import { ref } from 'vue'
import type { WriteScopeMeta } from '@shared/types/files'
import type {
  AssetsRenameExecuteResult,
  AssetsRenameInspectResult,
  AssetsRenameOpenTabInput
} from '@shared/types/assetsRename'

export interface AssetsRenameDialogState {
  visible: boolean
  fromPath: string
  toPath: string
  fromName: string
  toName: string
  inspection: AssetsRenameInspectResult | null
}

export const assetsRenameDialogState = ref<AssetsRenameDialogState>({
  visible: false,
  fromPath: '',
  toPath: '',
  fromName: '',
  toName: '',
  inspection: null
})

export interface AssetsRenameDecision {
  confirmed: boolean
  renameAssetsDir: boolean
}

let pendingResolve: ((decision: AssetsRenameDecision) => void) | null = null

export const promptAssetsRenameDialog = (payload: {
  fromPath: string
  toPath: string
  inspection: AssetsRenameInspectResult
}): Promise<AssetsRenameDecision> => {
  if (pendingResolve) {
    pendingResolve({ confirmed: false, renameAssetsDir: false })
    pendingResolve = null
  }
  assetsRenameDialogState.value = {
    visible: true,
    fromPath: payload.fromPath,
    toPath: payload.toPath,
    fromName: window.path.basename(payload.fromPath),
    toName: window.path.basename(payload.toPath),
    inspection: payload.inspection
  }
  return new Promise<AssetsRenameDecision>((resolve) => {
    pendingResolve = resolve
  })
}

export const resolveAssetsRenameDialog = (decision: AssetsRenameDecision): void => {
  assetsRenameDialogState.value.visible = false
  const resolve = pendingResolve
  pendingResolve = null
  if (resolve) resolve(decision)
}

export interface RunAssetsGuardedRenameOptions {
  tabId?: string
  writeMeta?: WriteScopeMeta
  fromPath: string
  toPath: string
  rootPath?: string | null
  openTabs: AssetsRenameOpenTabInput[]
  fallbackRename: () => Promise<void> | void
  onBeforeExecute?: () => void
  onExecuted?: (result: AssetsRenameExecuteResult) => void
  onAborted?: (message: string, result?: AssetsRenameExecuteResult) => void
}

export const runAssetsGuardedRename = async(
  options: RunAssetsGuardedRenameOptions
): Promise<'fallback' | 'executed' | 'cancelled' | 'aborted'> => {
  if (
    typeof window.assetsRename?.inspect !== 'function' ||
    typeof window.assetsRename?.execute !== 'function'
  ) {
    await options.fallbackRename()
    return 'fallback'
  }

  const inspection = await window.assetsRename.inspect({
    fromPath: options.fromPath,
    toPath: options.toPath,
    rootPath: options.rootPath ?? null,
    openTabs: options.openTabs
  })

  if (!inspection.hasAssetsDir) {
    await options.fallbackRename()
    return 'fallback'
  }

  const decision = await promptAssetsRenameDialog({
    fromPath: options.fromPath,
    toPath: options.toPath,
    inspection
  })

  if (!decision.confirmed) {
    return 'cancelled'
  }

  options.onBeforeExecute?.()
  const result = await window.assetsRename.execute({
    tabId: options.tabId,
    ...(options.writeMeta ? { writeMeta: options.writeMeta } : {}),
    fromPath: options.fromPath,
    toPath: options.toPath,
    rootPath: options.rootPath ?? null,
    renameAssetsDir: !inspection.isShared && decision.renameAssetsDir,
    openTabs: options.openTabs
  })

  if (!result.ok) {
    options.onAborted?.(result.error || 'Companion asset directory rename failed', result)
    return 'aborted'
  }

  options.onExecuted?.(result)
  return 'executed'
}
