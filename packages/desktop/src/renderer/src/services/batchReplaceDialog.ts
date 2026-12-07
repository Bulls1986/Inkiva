import { readonly, ref } from 'vue'
import type { BatchReplaceFileSummary } from '@shared/types/batchReplace'
import { formatBatchReplaceSnapshotLabel } from '@/components/sideBar/batchReplaceState'

export interface BatchReplaceConfirmRequest {
  query: string
  replacement: string
  fileCount: number
  matchCount: number
  dirtyFiles: BatchReplaceFileSummary[]
  dirtyOtherWindowFiles: BatchReplaceFileSummary[]
  diskAndCleanFileCount: number
  snapshotLabel: string
}

export interface BatchReplaceConfirmDecision {
  confirmed: boolean
  createProtectionSnapshots: boolean
  snapshotLabel: string
}

interface PendingConfirmSession {
  request: BatchReplaceConfirmRequest
  resolve: (decision: BatchReplaceConfirmDecision) => void
}

const activeSession = ref<PendingConfirmSession | null>(null)
const pendingQueue: PendingConfirmSession[] = []

export const batchReplaceDialogState = readonly(activeSession)

const showNextOrClear = (): void => {
  const next = pendingQueue.shift() ?? null
  activeSession.value = next
}

export const openBatchReplaceConfirmDialog = (
  request: Omit<BatchReplaceConfirmRequest, 'snapshotLabel'> & { snapshotLabel?: string }
): Promise<BatchReplaceConfirmDecision> => {
  return new Promise((resolve) => {
    const normalized: BatchReplaceConfirmRequest = {
      ...request,
      snapshotLabel: request.snapshotLabel ?? formatBatchReplaceSnapshotLabel()
    }
    const session: PendingConfirmSession = {
      request: normalized,
      resolve
    }
    if (!activeSession.value) {
      activeSession.value = session
    } else {
      pendingQueue.push(session)
    }
  })
}

export const resolveBatchReplaceConfirmDialog = (
  decision: BatchReplaceConfirmDecision
): void => {
  const current = activeSession.value
  if (!current) return
  current.resolve(decision)
  showNextOrClear()
}
