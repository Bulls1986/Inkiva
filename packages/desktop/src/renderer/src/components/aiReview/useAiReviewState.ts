import { computed, getCurrentScope, onScopeDispose, ref, shallowRef, type Ref } from 'vue'
import type { BridgeActor, ProposalRecord } from '@inkiva/inkivaya'
import type { StagingStore } from '@/editor/ai/stagingStore'

export const HUMAN_UI_ACTOR: BridgeActor = Object.freeze({
  kind: 'human-ui',
  id: 'desktop-ui'
})

export interface ActiveStreamSummary {
  readonly streamId: string
  readonly docId: string
  readonly previewText: string
  readonly byteLength: number
}

export interface UseAiReviewStateOptions {
  readonly store: StagingStore
  readonly docPath: string
  readonly activeStreams?: Ref<readonly ActiveStreamSummary[]>
  readonly onAbortStream?: (streamId: string) => void
  readonly verifyFingerprint?: (record: ProposalRecord) => boolean | Promise<boolean>
  readonly currentDocFingerprint?: `sha256:${string}`
  readonly onAccepted?: (record: ProposalRecord) => void
}

export function formatProposalAnchor(record: ProposalRecord): string {
  const { op } = record
  if (op.kind === 'replace_section' || op.kind === 'insert_after_heading') {
    return op.headingPath.length > 0 ? op.headingPath.join(' / ') : '(root)'
  }
  if (op.anchor) {
    const heading = op.anchor.headingPath.length > 0 ? op.anchor.headingPath.join(' / ') : '(root)'
    const hint = op.anchor.blockIndexHint !== undefined ? ` #${op.anchor.blockIndexHint}` : ''
    return `${heading}${hint}`
  }
  return '(document)'
}

export function formatProposalPreview(record: ProposalRecord, maxChars = 480): string {
  const { op } = record
  if (op.kind === 'delete_block') {
    return `[delete block] ${op.anchor.blockFingerprint.slice(0, 18)}…`
  }
  const text = op.markdown
  if (text.length <= maxChars) return text
  return `${text.slice(0, maxChars)}\n…`
}

export function useAiReviewState(options: UseAiReviewStateOptions) {
  const proposals = shallowRef<readonly ProposalRecord[]>([])
  const dismissedIds = shallowRef<ReadonlySet<string>>(new Set())
  const busyProposalId = ref<string | null>(null)
  const staleAlert = ref<string | null>(null)
  const errorMessage = ref<string | null>(null)
  const streamsRef = options.activeStreams ?? shallowRef<readonly ActiveStreamSummary[]>([])
  let disposed = false

  const visibleProposals = computed(() =>
    proposals.value.filter(
      (p) => (p.status === 'pending' || p.status === 'stale') && !dismissedIds.value.has(p.proposalId)
    )
  )

  const refresh = async(): Promise<void> => {
    if (disposed || !options.docPath) return
    const next = await options.store.listProposals(options.docPath, HUMAN_UI_ACTOR)
    if (!disposed) {
      proposals.value = next.slice()
    }
  }

  const accept = async(proposalId: string): Promise<boolean> => {
    if (disposed || busyProposalId.value !== null) return false
    busyProposalId.value = proposalId
    errorMessage.value = null
    try {
      const res = await options.store.resolveProposal(
        options.docPath,
        proposalId,
        'accept',
        HUMAN_UI_ACTOR,
        {
          verifyFingerprint: options.verifyFingerprint,
          currentDocFingerprint: options.currentDocFingerprint
        }
      )
      await refresh()
      if (!res.ok) {
        if (res.code === 'PROPOSAL_STALE') {
          staleAlert.value = `提案 ${proposalId} 已过期（文档已被修改），已阻止静默覆盖。`
        } else {
          errorMessage.value = `${res.code}: ${res.message}`
        }
        return false
      }
      staleAlert.value = null
      options.onAccepted?.(res.proposal)
      return true
    } finally {
      busyProposalId.value = null
    }
  }

  const reject = async(proposalId: string): Promise<boolean> => {
    if (disposed || busyProposalId.value !== null) return false
    const current = proposals.value.find((p) => p.proposalId === proposalId)
    if (current?.status === 'stale') {
      const nextDismissed = new Set(dismissedIds.value)
      nextDismissed.add(proposalId)
      dismissedIds.value = nextDismissed
      return true
    }
    busyProposalId.value = proposalId
    errorMessage.value = null
    try {
      const res = await options.store.resolveProposal(
        options.docPath,
        proposalId,
        'reject',
        HUMAN_UI_ACTOR
      )
      await refresh()
      if (!res.ok) {
        errorMessage.value = `${res.code}: ${res.message}`
        return false
      }
      return true
    } finally {
      busyProposalId.value = null
    }
  }

  const abortStream = (streamId: string): void => {
    if (disposed) return
    options.onAbortStream?.(streamId)
  }

  const dispose = (): void => {
    if (disposed) return
    disposed = true
    proposals.value = []
    dismissedIds.value = new Set()
    busyProposalId.value = null
    staleAlert.value = null
    errorMessage.value = null
  }

  if (getCurrentScope()) {
    onScopeDispose(dispose)
  }

  return {
    visibleProposals,
    activeStreams: streamsRef,
    busyProposalId,
    staleAlert,
    errorMessage,
    refresh,
    accept,
    reject,
    abortStream,
    dispose
  }
}
