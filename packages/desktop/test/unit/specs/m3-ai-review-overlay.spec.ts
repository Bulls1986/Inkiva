import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import ts from 'typescript'
import * as vueRuntime from 'vue'
import { createApp, effectScope, nextTick, ref, type Component } from 'vue'
import { compileScript, compileTemplate, parse } from 'vue/compiler-sfc'
import { describe, expect, it, vi } from 'vitest'
import { sha256Digest } from '@inkiva/inkivaya'
import { StagingStore, type StagingFsAdapter } from '@/editor/ai/stagingStore'
import * as aiReviewStateModule from '@/components/aiReview/useAiReviewState'
import {
  HUMAN_UI_ACTOR,
  useAiReviewState,
  type ActiveStreamSummary
} from '@/components/aiReview/useAiReviewState'

function compileAiReviewOverlay(): Component {
  const relPath = 'components/aiReview/AiReviewOverlay.vue'
  const filePath = resolve(__dirname, '../../../src/renderer/src', relPath)
  const src = readFileSync(filePath, 'utf8').replace(/\r\n/g, '\n')
  const { descriptor } = parse(src)
  const compiled = compileScript(descriptor, { id: relPath })
  const scriptJs = ts.transpileModule(compiled.content, {
    compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2020 }
  }).outputText
  const tpl = descriptor.template
    ? compileTemplate({
      source: descriptor.template.content,
      filename: relPath,
      id: relPath,
      compilerOptions: { bindingMetadata: compiled.bindings }
    }).code
    : ''
  const tplJs = tpl
    ? ts.transpileModule(tpl, {
      compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2020 }
    }).outputText
    : ''

  const fakeRequire = (specifier: string): unknown => {
    if (specifier === 'vue') return vueRuntime
    if (specifier === 'vue-i18n') {
      return { useI18n: () => ({ t: (k: string) => k, te: () => false }) }
    }
    if (specifier === './useAiReviewState') return aiReviewStateModule
    throw new Error(`Unmocked SFC import "${specifier}" in ${relPath}`)
  }

  // eslint-disable-next-line no-new-func
  const factory = new Function(
    'require',
    'exports',
    'module',
    `${scriptJs}
    ${tplJs ? `(function() { const tplExports = {}; (function(exports){ ${tplJs} })(tplExports); module.exports.default.render = tplExports.render; })();` : ''}
    return module.exports`
  ) as (req: (id: string) => unknown, exports: object, module: object) => { default: Component }
  const m = { exports: {} as Record<string, unknown> }
  return factory(fakeRequire, m.exports, m).default
}

function createMemoryFs(): StagingFsAdapter {
  const files = new Map<string, string>()
  return {
    async mkdirp() {},
    async readText(filePath) {
      return files.get(filePath) ?? null
    },
    async writeAtomic(filePath, content) {
      files.set(filePath, content)
    }
  }
}

const FP_V1 = sha256Digest('v1')
const DOC_PATH = '/workspace/draft.md'

async function flushAsync() {
  for (let i = 0; i < 8; i++) {
    await Promise.resolve()
  }
  await nextTick()
}

describe('M3-Stream B-2: aiReview overlay & state composable', () => {
  it('enforces human-ui actor on accept/reject, blocks silent overwrite on PROPOSAL_STALE, and cleans EffectScope', async() => {
    const store = new StagingStore({ userDataDir: '/u', fs: createMemoryFs() })
    const resolveSpy = vi.spyOn(store, 'resolveProposal')
    const onAccepted = vi.fn()
    const abortStream = vi.fn()

    const p1 = await store.createProposal({
      docPath: DOC_PATH,
      requestId: 'req-ui-1',
      baseDocRevision: 1,
      baseDocFingerprint: FP_V1,
      actor: { kind: 'mcp-client', id: 'agent-1' },
      degradedFromApply: true,
      degradedReason: 'ACTIVE_TYPING_WINDOW',
      op: {
        kind: 'patch_block',
        anchor: { headingPath: ['Summary'], blockIndexHint: 2, blockFingerprint: FP_V1 },
        markdown: 'Updated summary line'
      }
    })
    const p2 = await store.createProposal({
      docPath: DOC_PATH,
      requestId: 'req-ui-2',
      baseDocRevision: 1,
      baseDocFingerprint: FP_V1,
      actor: { kind: 'mcp-client', id: 'agent-1' },
      op: {
        kind: 'replace_section',
        headingPath: ['Details'],
        headingFingerprint: FP_V1,
        markdown: 'Replaced details'
      }
    })
    expect(p1.ok && p2.ok).toBe(true)
    if (!p1.ok || !p2.ok) return

    const streams = ref<ActiveStreamSummary[]>([
      { streamId: 's-1', docId: DOC_PATH, previewText: 'Streaming draft...', byteLength: 18 }
    ])

    const scope = effectScope()
    const state = scope.run(() =>
      useAiReviewState({
        store,
        docPath: DOC_PATH,
        activeStreams: streams,
        onAbortStream: (streamId) => {
          abortStream(streamId)
          streams.value = streams.value.filter((s) => s.streamId !== streamId)
        },
        verifyFingerprint: (record) => record.proposalId !== p1.proposal.proposalId,
        onAccepted
      })
    )
    expect(state).toBeDefined()
    if (!state) return

    await state.refresh()
    expect(state.visibleProposals.value).toHaveLength(2)
    expect(state.visibleProposals.value[0].degradedReason).toBe('ACTIVE_TYPING_WINDOW')

    // Accept p1 fails CAS -> transitions to stale, sets staleAlert, does NOT call onAccepted
    await state.accept(p1.proposal.proposalId)
    expect(resolveSpy).toHaveBeenCalledWith(
      DOC_PATH,
      p1.proposal.proposalId,
      'accept',
      HUMAN_UI_ACTOR,
      expect.any(Object)
    )
    expect(HUMAN_UI_ACTOR).toEqual({ kind: 'human-ui', id: 'desktop-ui' })
    expect(state.staleAlert.value).toContain(p1.proposal.proposalId)
    expect(onAccepted).not.toHaveBeenCalled()
    expect(state.visibleProposals.value.find((p) => p.proposalId === p1.proposal.proposalId)?.status).toBe('stale')

    // Accept p2 succeeds
    await state.accept(p2.proposal.proposalId)
    expect(onAccepted).toHaveBeenCalledTimes(1)
    expect(onAccepted).toHaveBeenCalledWith(expect.objectContaining({ proposalId: p2.proposal.proposalId, status: 'accepted' }))

    // Reject stale p1 removes it from visible list
    await state.reject(p1.proposal.proposalId)
    expect(state.visibleProposals.value).toHaveLength(0)

    // Abort active stream
    state.abortStream('s-1')
    expect(abortStream).toHaveBeenCalledWith('s-1')
    expect(state.activeStreams.value).toHaveLength(0)

    // Scope dispose clears reactive state cleanly
    scope.stop()
    expect(state.visibleProposals.value).toHaveLength(0)
    expect(state.staleAlert.value).toBeNull()
  })

  it('renders proposals, degraded badge, XSS-safe preview, Accept/Reject/Abort controls, and unmounts cleanly', async() => {
    const AiReviewOverlay = compileAiReviewOverlay()
    const store = new StagingStore({ userDataDir: '/u', fs: createMemoryFs() })
    await store.createProposal({
      docPath: DOC_PATH,
      requestId: 'req-dom-1',
      baseDocRevision: 1,
      baseDocFingerprint: FP_V1,
      actor: { kind: 'mcp-client', id: 'agent-dom' },
      degradedFromApply: true,
      degradedReason: 'CURSOR_NEIGHBORHOOD',
      op: {
        kind: 'patch_block',
        anchor: { headingPath: ['Body'], blockIndexHint: 3, blockFingerprint: FP_V1 },
        markdown: '<script>alert(1)</script>safe text'
      }
    })

    const onAbortStream = vi.fn()
    const streams: ActiveStreamSummary[] = [
      { streamId: 'stream-dom-1', docId: DOC_PATH, previewText: 'Live chunk', byteLength: 10 }
    ]

    const mountEl = document.createElement('div')
    document.body.appendChild(mountEl)
    const app = createApp(AiReviewOverlay, {
      store,
      docPath: DOC_PATH,
      activeStreams: streams,
      onAbortStream,
      verifyFingerprint: () => false
    })

    try {
      app.mount(mountEl)
      await flushAsync()
      await flushAsync()

      expect(mountEl.querySelector('[data-testid="ai-review-overlay"]')).not.toBeNull()
      expect(mountEl.textContent).toContain('CURSOR_NEIGHBORHOOD')
      expect(mountEl.textContent).toContain('<script>alert(1)</script>safe text')
      expect(mountEl.querySelector('script')).toBeNull()

      const abortBtn = mountEl.querySelector('[data-testid="ai-review-abort-stream"]') as HTMLButtonElement | null
      expect(abortBtn).not.toBeNull()
      abortBtn?.click()
      expect(onAbortStream).toHaveBeenCalledWith('stream-dom-1')

      const acceptBtn = mountEl.querySelector('[data-testid="ai-review-accept"]') as HTMLButtonElement | null
      expect(acceptBtn).not.toBeNull()
      acceptBtn?.click()
      await flushAsync()
      await flushAsync()

      expect(mountEl.querySelector('[data-testid="ai-review-stale-alert"]')).not.toBeNull()
      expect((mountEl.querySelector('[data-testid="ai-review-accept"]') as HTMLButtonElement | null)?.disabled).toBe(true)

      app.unmount()
      expect(mountEl.childElementCount).toBe(0)
    } finally {
      mountEl.remove()
    }
  })

  it('refreshes proposals and uses updated fingerprint when docPath changes reactively across tabs (N-1)', async() => {
    const AiReviewOverlay = compileAiReviewOverlay()
    const store = new StagingStore({ userDataDir: '/u', fs: createMemoryFs() })
    const docA = '/workspace/a.md'
    const docB = '/workspace/b.md'
    const fpA = sha256Digest('doc-a')
    const fpB = sha256Digest('doc-b')

    await store.createProposal({
      docPath: docA,
      requestId: 'req-a',
      baseDocRevision: 1,
      baseDocFingerprint: fpA,
      actor: { kind: 'mcp-client', id: 'agent-1' },
      op: {
        kind: 'patch_block',
        anchor: { headingPath: ['A'], blockIndexHint: 0, blockFingerprint: fpA },
        markdown: 'proposal-for-tab-a'
      }
    })
    await store.createProposal({
      docPath: docB,
      requestId: 'req-b',
      baseDocRevision: 2,
      baseDocFingerprint: fpB,
      actor: { kind: 'mcp-client', id: 'agent-1' },
      op: {
        kind: 'patch_block',
        anchor: { headingPath: ['B'], blockIndexHint: 0, blockFingerprint: fpB },
        markdown: 'proposal-for-tab-b'
      }
    })

    const docPathRef = ref(docA)
    const fpRef = ref(fpA)
    const mountEl = document.createElement('div')
    document.body.appendChild(mountEl)
    const app = createApp(vueRuntime.defineComponent({
      setup() {
        return () => vueRuntime.h(AiReviewOverlay, {
          store,
          docPath: docPathRef.value,
          currentDocFingerprint: fpRef.value
        })
      }
    }))

    try {
      app.mount(mountEl)
      await flushAsync()
      await flushAsync()
      expect(mountEl.textContent).toContain('proposal-for-tab-a')
      expect(mountEl.textContent).not.toContain('proposal-for-tab-b')

      // Switch tab to docB
      docPathRef.value = docB
      fpRef.value = fpB
      await flushAsync()
      await flushAsync()
      expect(mountEl.textContent).toContain('proposal-for-tab-b')
      expect(mountEl.textContent).not.toContain('proposal-for-tab-a')

      // Accept on docB succeeds using reactive fpB (not stale fpA)
      const acceptBtn = mountEl.querySelector('[data-testid="ai-review-accept"]') as HTMLButtonElement | null
      expect(acceptBtn).not.toBeNull()
      acceptBtn?.click()
      await flushAsync()
      await flushAsync()
      expect(mountEl.querySelector('[data-testid="ai-review-stale-alert"]')).toBeNull()
      expect(mountEl.querySelector('[data-testid="ai-review-proposal-card"]')).toBeNull()

      app.unmount()
    } finally {
      mountEl.remove()
    }
  })

  it('supports humanBridge IPC mode without sending renderer actor and shows PROPOSAL_STALE alert', async() => {
    const scope = effectScope()
    const docPathRef = ref(DOC_PATH)
    const fpRef = ref(FP_V1)
    const listProposals = vi.fn(async(docPath: string) => [
      {
        proposalId: 'prop_ipc_1',
        requestId: 'req_ipc_1',
        docPath,
        actor: { kind: 'mcp-client' as const, id: 'ext-agent' },
        status: 'pending' as const,
        baseDocRevision: 4,
        degradedFromApply: true,
        degradedReason: 'DELETE_GUARD' as const,
        createdAt: '2026-12-20T00:00:00.000Z',
        updatedAt: '2026-12-20T00:00:00.000Z',
        opKind: 'delete_block' as const
      }
    ])
    let sentPayload: Record<string, unknown> | undefined
    const resolveProposal = vi.fn(async(payload: unknown) => {
      sentPayload = payload as Record<string, unknown>
      return {
        requestId: 'req',
        status: 'rejected' as const,
        docPath: DOC_PATH,
        docRevision: 4,
        docFingerprint: FP_V1,
        error: { code: 'PROPOSAL_STALE' as const, message: 'doc changed' }
      }
    })

    const state = scope.run(() =>
      useAiReviewState({
        docPath: docPathRef,
        currentDocFingerprint: fpRef,
        humanBridge: { listProposals, resolveProposal }
      })
    )
    expect(state).toBeDefined()
    if (!state) return

    await state.refresh()
    expect(listProposals).toHaveBeenCalledWith(DOC_PATH)
    expect(state.visibleProposals.value).toHaveLength(1)

    const accepted = await state.accept('prop_ipc_1')
    expect(accepted).toBe(false)
    expect(resolveProposal).toHaveBeenCalledTimes(1)
    expect(sentPayload?.proposalId).toBe('prop_ipc_1')
    expect(sentPayload?.decision).toBe('accept')
    expect(sentPayload?.baseDocRevision).toBe(4)
    expect(sentPayload?.baseDocFingerprint).toBe(FP_V1)
    expect(sentPayload ? 'actor' in sentPayload : true).toBe(false)
    expect(state.staleAlert.value).toContain('prop_ipc_1')

    scope.stop()
  })

  it('B-3f: suppresses passive out-of-scope errors from listProposals so no blocking ai-review-error overlay renders', async() => {
    const scope = effectScope()
    const listProposals = vi.fn(async() => {
      throw new Error('PATH_OUT_OF_SCOPE: Path is outside allowed workspaces: /tmp/demo.md')
    })
    const resolveProposal = vi.fn()
    const state = scope.run(() =>
      useAiReviewState({
        docPath: '/tmp/demo.md',
        humanBridge: { listProposals, resolveProposal }
      })
    )
    expect(state).toBeDefined()
    if (!state) return

    await state.refresh()
    expect(state.visibleProposals.value).toHaveLength(0)
    expect(state.errorMessage.value).toBeNull()

    // Non-scope unexpected failures must still surface
    listProposals.mockRejectedValueOnce(new Error('INTERNAL_FAILURE: boom'))
    await state.refresh()
    expect(state.errorMessage.value).toContain('INTERNAL_FAILURE')

    scope.stop()
  })
})
