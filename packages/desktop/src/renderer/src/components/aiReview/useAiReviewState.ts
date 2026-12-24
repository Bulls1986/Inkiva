import {
  computed,
  getCurrentScope,
  isRef,
  onScopeDispose,
  ref,
  shallowRef,
  watch,
  type Ref
} from 'vue'
import type {
  BridgeActor,
  DegradedReason,
  ProposalRecord,
  StagedProposalSummary,
  StructuredWriteResult
} from '@inkiva/inkivaya'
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

export interface AiReviewHumanBridgeResolvePayload {
  readonly requestId: string
  readonly docPath: string
  readonly proposalId: string
  readonly decision: 'accept' | 'reject' | 'withdraw'
  readonly baseDocRevision: number
  readonly baseDocFingerprint: `sha256:${string}`
}

export interface AiReviewHumanBridge {
  listProposals(docPath: string): Promise<readonly StagedProposalSummary[]>
  resolveProposal(payload: AiReviewHumanBridgeResolvePayload): Promise<StructuredWriteResult>
}

export interface AiReviewItem {
  readonly proposalId: string
  readonly docPath: string
  readonly status: ProposalRecord['status']
  readonly degradedReason?: DegradedReason
  readonly opKind: ProposalRecord['op']['kind']
  readonly anchorLabel: string
  readonly previewText: string
  readonly baseDocRevision: number
  readonly baseDocFingerprint?: `sha256:${string}`
  readonly source: 'local' | 'ipc'
  readonly rawRecord?: ProposalRecord
}

export interface UseAiReviewStateOptions {
  readonly store?: StagingStore
  readonly humanBridge?: AiReviewHumanBridge
  readonly docPath: string | Ref<string>
  readonly activeStreams?: Ref<readonly ActiveStreamSummary[]>
  readonly onAbortStream?: (streamId: string) => void
  readonly verifyFingerprint?: (record: ProposalRecord) => boolean | Promise<boolean>
  readonly currentDocFingerprint?: `sha256:${string}` | undefined | Ref<`sha256:${string}` | undefined>
  readonly onAccepted?: (record: ProposalRecord) => void
  readonly onIpcResolved?: (result: StructuredWriteResult) => void
}

const ZERO_DIGEST: `sha256:${string}` = `sha256:${'0'.repeat(64)}`

function isPassiveListOutOfScopeError(err: unknown): boolean {
  const message = err instanceof Error ? err.message : String(err)
  return (
    message.includes('PATH_OUT_OF_SCOPE') ||
    message.includes('Path is outside allowed workspaces') ||
    message.includes('No active workspace configured') ||
    message.includes('No readable workspace directory configured') ||
    message.includes('BRIDGE_OFFLINE')
  )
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

function toReviewItemFromRecord(record: ProposalRecord): AiReviewItem {
  return {
    proposalId: record.proposalId,
    docPath: record.docPath,
    status: record.status,
    ...(record.degradedReason ? { degradedReason: record.degradedReason } : {}),
    opKind: record.op.kind,
    anchorLabel: formatProposalAnchor(record),
    previewText: formatProposalPreview(record),
    baseDocRevision: record.baseDocRevision,
    baseDocFingerprint: record.baseDocFingerprint,
    source: 'local',
    rawRecord: record
  }
}

function toReviewItemFromSummary(summary: StagedProposalSummary): AiReviewItem {
  return {
    proposalId: summary.proposalId,
    docPath: summary.docPath,
    status: summary.status,
    ...(summary.degradedReason ? { degradedReason: summary.degradedReason } : {}),
    opKind: summary.opKind,
    anchorLabel: `${summary.docPath} (rev ${summary.baseDocRevision})`,
    previewText: `[${summary.opKind}] ${summary.proposalId}`,
    baseDocRevision: summary.baseDocRevision,
    source: 'ipc'
  }
}

const REJECT_ERROR_MESSAGES: Record<string, string> = {
  PROPOSAL_STALE: '提案已过期（文档已被修改），已阻止静默覆盖。',
  PROPOSAL_NOT_FOUND: '未找到该提案，可能已被处理或清理。',
  PROPOSAL_ALREADY_RESOLVED: '该提案已被处理，请刷新列表。',
  READ_ONLY: '当前文档为只读模式，无法应用提案。',
  ENCRYPTED_DOCUMENT: '已加密文档不支持直接应用 AI 提案。',
  REJECTED: '操作未获允许，请稍后重试。'
}

const formatRejectError = (code: string | undefined, fallbackMessage?: string): string => {
  if (code && REJECT_ERROR_MESSAGES[code]) return REJECT_ERROR_MESSAGES[code]
  return fallbackMessage || '操作未完成，请稍后重试。'
}

export function useAiReviewState(options: UseAiReviewStateOptions) {
  const docPathRef = isRef(options.docPath) ? options.docPath : ref(options.docPath)
  const docFingerprintRef = isRef(options.currentDocFingerprint)
    ? options.currentDocFingerprint
    : ref(options.currentDocFingerprint)

  const items = shallowRef<readonly AiReviewItem[]>([])
  const dismissedIds = shallowRef<ReadonlySet<string>>(new Set())
  const busyProposalId = ref<string | null>(null)
  const staleAlert = ref<string | null>(null)
  const errorMessage = ref<string | null>(null)
  const streamsRef = options.activeStreams ?? shallowRef<readonly ActiveStreamSummary[]>([])
  let refreshSeq = 0
  let resolveSeq = 0
  let disposed = false

  const visibleProposals = computed(() =>
    items.value.filter(
      (p) => (p.status === 'pending' || p.status === 'stale') && !dismissedIds.value.has(p.proposalId)
    )
  )

  const refresh = async(): Promise<void> => {
    const activeDocPath = docPathRef.value
    if (disposed || !activeDocPath) {
      if (!disposed) items.value = []
      return
    }
    const seq = ++refreshSeq
    const merged: AiReviewItem[] = []
    const seenIds = new Set<string>()

    if (options.store) {
      const localList = await options.store.listProposals(activeDocPath, HUMAN_UI_ACTOR)
      for (const rec of localList) {
        if (!seenIds.has(rec.proposalId)) {
          seenIds.add(rec.proposalId)
          merged.push(toReviewItemFromRecord(rec))
        }
      }
    }

    if (options.humanBridge) {
      try {
        const ipcList = await options.humanBridge.listProposals(activeDocPath)
        for (const summary of ipcList) {
          if (!seenIds.has(summary.proposalId)) {
            seenIds.add(summary.proposalId)
            merged.push(toReviewItemFromSummary(summary))
          }
        }
      } catch (err) {
        if (!disposed && seq === refreshSeq && !isPassiveListOutOfScopeError(err)) {
          errorMessage.value = err instanceof Error ? err.message : String(err)
        }
      }
    }

    if (!disposed && seq === refreshSeq) {
      items.value = merged
    }
  }

  const accept = async(proposalId: string): Promise<boolean> => {
    const activeDocPath = docPathRef.value
    if (disposed || busyProposalId.value !== null || !activeDocPath) return false
    const target = items.value.find((p) => p.proposalId === proposalId)
    busyProposalId.value = proposalId
    errorMessage.value = null
    try {
      if (target?.source === 'ipc' && options.humanBridge) {
        const res = await options.humanBridge.resolveProposal({
          requestId: `human-ui-accept-${++resolveSeq}-${proposalId}`,
          docPath: target.docPath || activeDocPath,
          proposalId,
          decision: 'accept',
          baseDocRevision: target.baseDocRevision,
          baseDocFingerprint: docFingerprintRef.value ?? ZERO_DIGEST
        })
        await refresh()
        if (res.status === 'rejected') {
          if (res.error?.code === 'PROPOSAL_STALE') {
            staleAlert.value = `提案 ${proposalId} 已过期（文档已被修改），已阻止静默覆盖。`
          } else {
            errorMessage.value = formatRejectError(res.error?.code, res.error?.message)
          }
          return false
        }
        staleAlert.value = null
        options.onIpcResolved?.(res)
        return true
      }

      if (!options.store) return false
      const res = await options.store.resolveProposal(
        activeDocPath,
        proposalId,
        'accept',
        HUMAN_UI_ACTOR,
        {
          verifyFingerprint: options.verifyFingerprint,
          currentDocFingerprint: docFingerprintRef.value
        }
      )
      await refresh()
      if (!res.ok) {
        if (res.code === 'PROPOSAL_STALE') {
          staleAlert.value = `提案 ${proposalId} 已过期（文档已被修改），已阻止静默覆盖。`
        } else {
          errorMessage.value = formatRejectError(res.code, res.message)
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
    const activeDocPath = docPathRef.value
    if (disposed || busyProposalId.value !== null || !activeDocPath) return false
    const current = items.value.find((p) => p.proposalId === proposalId)
    if (current?.status === 'stale') {
      const nextDismissed = new Set(dismissedIds.value)
      nextDismissed.add(proposalId)
      dismissedIds.value = nextDismissed
      return true
    }
    busyProposalId.value = proposalId
    errorMessage.value = null
    try {
      if (current?.source === 'ipc' && options.humanBridge) {
        const res = await options.humanBridge.resolveProposal({
          requestId: `human-ui-reject-${++resolveSeq}-${proposalId}`,
          docPath: current.docPath || activeDocPath,
          proposalId,
          decision: 'reject',
          baseDocRevision: current.baseDocRevision,
          baseDocFingerprint: docFingerprintRef.value ?? ZERO_DIGEST
        })
        await refresh()
        if (res.status === 'rejected' && res.error) {
          errorMessage.value = formatRejectError(res.error.code, res.error.message)
          return false
        }
        options.onIpcResolved?.(res)
        return true
      }

      if (!options.store) return false
      const res = await options.store.resolveProposal(
        activeDocPath,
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

  const stopDocWatch = watch(docPathRef, (next, prev) => {
    if (disposed || next === prev) return
    staleAlert.value = null
    errorMessage.value = null
    dismissedIds.value = new Set()
    refresh()
  })

  const dispose = (): void => {
    if (disposed) return
    disposed = true
    stopDocWatch()
    items.value = []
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
