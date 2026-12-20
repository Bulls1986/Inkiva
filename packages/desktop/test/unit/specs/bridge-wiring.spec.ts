import { chmod, lstat, mkdtemp, readFile, rm, stat, writeFile } from 'node:fs/promises'
import net from 'node:net'
import os from 'node:os'
import path from 'node:path'
import { afterEach, describe, expect, it, vi } from 'vitest'
import {
  AI_BRIDGE_PROTOCOL_VERSION,
  BRIDGE_SERVICE_NAME,
  type GetOutlineResponse,
  type StructuredWriteResult
} from '@inkiva/inkivaya/headless'
import {
  AI_BRIDGE_HUMAN_LIST_PROPOSALS_CHANNEL,
  AI_BRIDGE_HUMAN_RESOLVE_CHANNEL,
  AI_BRIDGE_IPC_REQUEST_CHANNEL,
  AI_BRIDGE_IPC_RESPONSE_CHANNEL,
  BridgeService,
  BridgeWorkspaceScope,
  LiveTabIpcRouter,
  MainBridgeRuntime,
  PerFileMutex,
  StagingProposalStore,
  createDualStateDispatcher,
  type IpcMainEventLike,
  type IpcMainLike,
  type LiveTabIpcRequestPayload,
  type LiveTabTarget
} from '../../../src/main/bridge'

const tempDirs: string[] = []

const makeTempDir = async(prefix: string): Promise<string> => {
  const dir = await mkdtemp(path.join(os.tmpdir(), prefix))
  tempDirs.push(dir)
  return dir
}

afterEach(async() => {
  while (tempDirs.length > 0) {
    const dir = tempDirs.pop()!
    await rm(dir, { recursive: true, force: true })
  }
})

interface MockWebContents {
  readonly id: number
  sent: Array<{ channel: string; payload: unknown }>
  listeners: Map<string, Array<() => void>>
  destroyed: boolean
  send: (channel: string, payload: unknown) => void
  isDestroyed: () => boolean
  once: (event: 'destroyed', listener: () => void) => void
  removeListener: (event: 'destroyed', listener: () => void) => void
  emitDestroyed: () => void
}

function createMockWebContents(id: number): MockWebContents {
  const listeners = new Map<string, Array<() => void>>()
  const sent: Array<{ channel: string; payload: unknown }> = []
  const wc: MockWebContents = {
    id,
    sent,
    listeners,
    destroyed: false,
    send(channel, payload) {
      if (wc.destroyed) throw new Error('webContents destroyed')
      sent.push({ channel, payload })
    },
    isDestroyed() {
      return wc.destroyed
    },
    once(event, listener) {
      const list = listeners.get(event) ?? []
      list.push(listener)
      listeners.set(event, list)
    },
    removeListener(event, listener) {
      const list = listeners.get(event)
      if (!list) return
      const idx = list.indexOf(listener)
      if (idx !== -1) list.splice(idx, 1)
    },
    emitDestroyed() {
      wc.destroyed = true
      const list = listeners.get('destroyed') ?? []
      listeners.set('destroyed', [])
      for (const fn of list) fn()
    }
  }
  return wc
}

type MockIpcOnListener = (event: IpcMainEventLike, ...args: unknown[]) => void
type MockIpcHandleListener = (event: IpcMainEventLike, ...args: unknown[]) => unknown

interface MockIpcMain extends IpcMainLike {
  onHandlers: Map<string, MockIpcOnListener[]>
  handleHandlers: Map<string, MockIpcHandleListener>
}

function createMockIpcMain(): MockIpcMain {
  const onHandlers = new Map<string, MockIpcOnListener[]>()
  const handleHandlers = new Map<string, MockIpcHandleListener>()
  return {
    onHandlers,
    handleHandlers,
    on(channel, listener) {
      const list = onHandlers.get(channel) ?? []
      list.push(listener)
      onHandlers.set(channel, list)
    },
    removeListener(channel, listener) {
      const list = onHandlers.get(channel)
      if (!list) return
      const idx = list.indexOf(listener)
      if (idx !== -1) list.splice(idx, 1)
    },
    handle(channel, listener) {
      handleHandlers.set(channel, listener)
    },
    removeHandler(channel) {
      handleHandlers.delete(channel)
    }
  }
}

async function sendRpc(
  endpoint: string,
  token: string,
  method: string,
  params: Record<string, unknown>
): Promise<{ result?: unknown; error?: { code: number; message: string } }> {
  return new Promise((resolve, reject) => {
    const socket = net.createConnection({ path: endpoint })
    let buf = ''
    let step = 0
    socket.on('connect', () => {
      socket.write(`${JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'bridge/auth', params: { token } })}\n`)
    })
    socket.on('data', (chunk) => {
      buf += chunk.toString('utf8')
      let nl = buf.indexOf('\n')
      while (nl !== -1) {
        const line = buf.slice(0, nl).trim()
        buf = buf.slice(nl + 1)
        if (line) {
          const parsed = JSON.parse(line) as { id: number; result?: unknown; error?: { code: number; message: string } }
          if (step === 0) {
            step = 1
            socket.write(`${JSON.stringify({ jsonrpc: '2.0', id: 2, method, params })}\n`)
          } else {
            socket.end()
            resolve(parsed)
            return
          }
        }
        nl = buf.indexOf('\n')
      }
    })
    socket.on('error', reject)
  })
}

describe('M3-Stream A-3: N-2 approved delete replay, LiveTabIpcRouter, and MainBridgeRuntime', () => {
  it('N-2: human-ui resolve_proposal(accept) on delete_block applies deletion without secondary DELETE_GUARD degradation', async() => {
    const workspace = await makeTempDir('inkiva-a3-n2-')
    const docPath = path.join(workspace, 'note.md')
    await writeFile(docPath, '# Title\n\nAlpha paragraph.\n\nBeta paragraph.\n', 'utf8')
    if (process.platform !== 'win32') {
      await chmod(docPath, 0o644)
    }

    const proposals = new StagingProposalStore()
    const dispatcher = createDualStateDispatcher({
      workspaceScope: new BridgeWorkspaceScope(() => [workspace]),
      fileMutex: new PerFileMutex(),
      proposals
    })

    const outline = await dispatcher.getOutline({ path: 'note.md' })
    const section = await dispatcher.readSection({ path: 'note.md', headingPath: ['Title'], includeBlocks: true })
    const beta = section.section.blocks?.find((b) => b.content.includes('Beta'))
    expect(beta).toBeDefined()

    // MCP client attempting delete_block must still degrade to stage with DELETE_GUARD
    const staged = await dispatcher.executeWrite({
      protocolVersion: AI_BRIDGE_PROTOCOL_VERSION,
      requestId: 'del-stage-1',
      docPath: 'note.md',
      actor: { kind: 'mcp-client', id: 'agent-1' },
      mode: 'apply',
      baseDocRevision: outline.docRevision,
      baseDocFingerprint: outline.docFingerprint,
      op: {
        kind: 'delete_block',
        anchor: {
          headingPath: ['Title'],
          blockFingerprint: beta!.blockFingerprint
        }
      }
    })
    expect(staged.status).toBe('staged')
    expect(staged.degradedReason).toBe('DELETE_GUARD')
    expect(staged.proposalId).toBeDefined()

    // human-ui accepting the staged delete_block proposal must apply cleanly (no duplicate proposal)
    const accepted = await dispatcher.executeWrite({
      protocolVersion: AI_BRIDGE_PROTOCOL_VERSION,
      requestId: 'del-accept-1',
      docPath: 'note.md',
      actor: { kind: 'human-ui', id: 'desktop-ui' },
      mode: 'apply',
      baseDocRevision: outline.docRevision,
      baseDocFingerprint: outline.docFingerprint,
      op: {
        kind: 'resolve_proposal',
        proposalId: staged.proposalId!,
        decision: 'accept'
      }
    })

    expect(accepted.status).toBe('applied')
    expect(accepted.docRevision).toBe(0)
    expect(accepted.degradedReason).toBeUndefined()
    expect(proposals.get(staged.proposalId!)?.status).toBe('accepted')
    expect(proposals.list('note.md')).toHaveLength(1)

    const diskAfter = await readFile(docPath, 'utf8')
    expect(diskAfter).toContain('Alpha paragraph.')
    expect(diskAfter).not.toContain('Beta paragraph.')
    if (process.platform !== 'win32') {
      expect((await stat(docPath)).mode & 0o777).toBe(0o644)
    }
  })

  it('LiveTabIpcRouter handles live hit, sender-id spoofing rejection, cold miss, timeout fallback error, and webContents destroy', async() => {
    const workspace = await makeTempDir('inkiva-a3-ipc-')
    const liveDoc = path.join(workspace, 'live.md')
    const coldDoc = path.join(workspace, 'cold.md')
    await writeFile(liveDoc, '# Live\n\nDisk text.\n', 'utf8')
    await writeFile(coldDoc, '# Cold\n\nCold text.\n', 'utf8')

    const wc = createMockWebContents(42)
    const targets = new Map<string, LiveTabTarget>()
    targets.set(await (await import('node:fs/promises')).realpath(liveDoc), {
      windowId: 7,
      webContents: wc
    })

    const router = new LiveTabIpcRouter({
      resolveTarget: (fileReal) => targets.get(fileReal),
      readTimeoutMs: 80,
      writeTimeoutMs: 80
    })

    const dispatcher = createDualStateDispatcher({
      workspaceScope: new BridgeWorkspaceScope(() => [workspace]),
      fileMutex: new PerFileMutex(),
      proposals: new StagingProposalStore(),
      liveTabRouter: router
    })

    // 1. Cold miss routes to disk-cold
    const coldOutline = await dispatcher.getOutline({ path: 'cold.md' })
    expect(coldOutline.source).toBe('disk-cold')
    expect(wc.sent).toHaveLength(0)

    // 2. Live hit routes over mt::ai-bridge-request and rejects spoofed sender
    const outlinePromise = dispatcher.getOutline({ path: 'live.md' })
    await vi.waitFor(() => expect(wc.sent).toHaveLength(1))
    const reqMsg = wc.sent[0]
    expect(reqMsg.channel).toBe(AI_BRIDGE_IPC_REQUEST_CHANNEL)
    const payload = reqMsg.payload as LiveTabIpcRequestPayload
    expect(payload.method).toBe('getOutline')

    const fakeOutline: GetOutlineResponse = {
      ...coldOutline,
      path: 'live.md',
      source: 'live-editor',
      docRevision: 5
    }
    // Wrong sender must be ignored
    expect(
      router.handleResponse(999, { requestId: payload.requestId, ok: true, result: fakeOutline })
    ).toBe(false)
    // Right sender resolves
    expect(
      router.handleResponse(42, { requestId: payload.requestId, ok: true, result: fakeOutline })
    ).toBe(true)
    const liveOutline = await outlinePromise
    expect(liveOutline.source).toBe('live-editor')
    expect(liveOutline.docRevision).toBe(5)

    // 2b. Approved human-ui delete_block replay over live tab forwards options.allowApprovedDelete = true
    const liveSectionResp = await dispatcher.readSection({ path: 'cold.md', headingPath: ['Cold'], includeBlocks: true })
    const coldBlockFp = liveSectionResp.section.blocks?.[0]?.blockFingerprint ?? fakeOutline.docFingerprint
    const liveProposals = new StagingProposalStore()
    const liveRouterForDelete = new LiveTabIpcRouter({
      resolveTarget: (fileReal) => targets.get(fileReal),
      readTimeoutMs: 80,
      writeTimeoutMs: 80
    })
    const liveDelDispatcher = createDualStateDispatcher({
      workspaceScope: new BridgeWorkspaceScope(() => [workspace]),
      fileMutex: new PerFileMutex(),
      proposals: liveProposals,
      liveTabRouter: liveRouterForDelete
    })
    const liveDocReal = await (await import('node:fs/promises')).realpath(liveDoc)
    const stagedLiveDel = liveProposals.stage({
      envelope: {
        protocolVersion: AI_BRIDGE_PROTOCOL_VERSION,
        requestId: 'live-del-stage',
        docPath: 'live.md',
        actor: { kind: 'mcp-client', id: 'agent-1' },
        mode: 'apply',
        baseDocRevision: 5,
        baseDocFingerprint: fakeOutline.docFingerprint,
        op: { kind: 'delete_block', anchor: { headingPath: ['Live'], blockFingerprint: coldBlockFp } }
      },
      payloadHash: fakeOutline.docFingerprint,
      rebased: false,
      degradedFromApply: true,
      degradedReason: 'DELETE_GUARD'
    })
    const acceptLiveDelPromise = liveDelDispatcher.executeWrite({
      protocolVersion: AI_BRIDGE_PROTOCOL_VERSION,
      requestId: 'live-del-accept',
      docPath: 'live.md',
      actor: { kind: 'human-ui', id: 'desktop-ui' },
      mode: 'apply',
      baseDocRevision: 5,
      baseDocFingerprint: fakeOutline.docFingerprint,
      op: { kind: 'resolve_proposal', proposalId: stagedLiveDel.proposalId, decision: 'accept' }
    })
    await vi.waitFor(() => expect(wc.sent).toHaveLength(2))
    const delReq = wc.sent[1].payload as LiveTabIpcRequestPayload
    expect(delReq.method).toBe('executeWrite')
    expect(delReq.fileReal).toBe(liveDocReal)
    expect(delReq.options?.allowApprovedDelete).toBe(true)
    liveRouterForDelete.handleResponse(42, {
      requestId: delReq.requestId,
      ok: true,
      result: {
        requestId: delReq.requestId,
        status: 'applied',
        docPath: 'live.md',
        docRevision: 6,
        docFingerprint: fakeOutline.docFingerprint
      }
    })
    const acceptLiveDelResult = await acceptLiveDelPromise
    expect(acceptLiveDelResult.status).toBe('applied')
    expect(liveProposals.get(stagedLiveDel.proposalId)?.status).toBe('accepted')
    liveRouterForDelete.dispose()

    // 3. Timeout on read rejects cleanly; timeout on write returns rejected BRIDGE_OFFLINE without touching disk
    await expect(dispatcher.getOutline({ path: 'live.md' })).rejects.toThrow(/timed out/i)
    const timedOutWrite = await dispatcher.executeWrite({
      protocolVersion: AI_BRIDGE_PROTOCOL_VERSION,
      requestId: 'live-timeout-w',
      docPath: 'live.md',
      actor: { kind: 'mcp-client', id: 'agent-1' },
      mode: 'apply',
      baseDocRevision: 5,
      baseDocFingerprint: fakeOutline.docFingerprint,
      op: {
        kind: 'insert_after_heading',
        headingPath: ['Live'],
        headingFingerprint: fakeOutline.sections[0].headingFingerprint,
        position: 'end',
        markdown: 'Should not hit disk.'
      }
    })
    expect(timedOutWrite.status).toBe('rejected')
    expect(timedOutWrite.error?.code).toBe('BRIDGE_OFFLINE')
    expect(await readFile(liveDoc, 'utf8')).toBe('# Live\n\nDisk text.\n')

    // 4. Destroyed webContents aborts in-flight request immediately
    const sentBeforeDestroy = wc.sent.length
    const destroyPromise = dispatcher.getOutline({ path: 'live.md' })
    await vi.waitFor(() => expect(wc.sent.length).toBe(sentBeforeDestroy + 1))
    wc.emitDestroyed()
    await expect(destroyPromise).rejects.toThrow(/destroyed/i)

    // Once destroyed, hasLiveTab returns false so subsequent read falls back to disk-cold
    const afterDestroy = await dispatcher.getOutline({ path: 'live.md' })
    expect(afterDestroy.source).toBe('disk-cold')

    router.dispose()
  })

  it('MainBridgeRuntime wires BridgeService lifecycle, internal human-ui IPC approval, and EffectScope LIFO cleanup', async() => {
    const userData = await makeTempDir('inkiva-a3-rt-ud-')
    const workspace = await makeTempDir('inkiva-a3-rt-ws-')
    const docPath = path.join(workspace, 'doc.md')
    await writeFile(docPath, '# H1\n\nKeep me.\n\nDelete me.\n', 'utf8')

    const ipc = createMockIpcMain()
    const trustedSenderId = 101
    const untrustedSenderId = 202

    const runtime = new MainBridgeRuntime({
      userDataPath: userData,
      getWorkspaces: () => [workspace],
      resolveLiveTabTarget: () => undefined,
      isTrustedEditorSender: (wcId) => wcId === trustedSenderId
    })

    runtime.registerIpc(ipc)
    await runtime.start()

    const service = runtime.ctx.get<BridgeService>(BRIDGE_SERVICE_NAME)
    expect(service).toBeInstanceOf(BridgeService)
    expect(service?.isRunning).toBe(true)

    const lockPath = path.join(userData, 'bridge.lock.json')
    const lock = JSON.parse(await readFile(lockPath, 'utf8')) as { endpoint: string; token: string }
    if (process.platform !== 'win32') {
      expect((await stat(lockPath)).mode & 0o777).toBe(0o600)
      expect((await stat(lock.endpoint)).mode & 0o777).toBe(0o600)
    }

    // External MCP client stages a delete_block proposal via 0600 socket
    const outlineResp = await sendRpc(lock.endpoint, lock.token, 'bridge/getOutline', { path: 'doc.md' })
    const outline = outlineResp.result as GetOutlineResponse
    const sectionResp = await sendRpc(lock.endpoint, lock.token, 'bridge/readSection', {
      path: 'doc.md',
      headingPath: ['H1'],
      includeBlocks: true
    })
    const section = sectionResp.result as { section: { blocks?: Array<{ content: string; blockFingerprint: string }> } }
    const targetBlock = section.section.blocks?.find((b) => b.content.includes('Delete me'))
    expect(targetBlock).toBeDefined()

    const stageResp = await sendRpc(lock.endpoint, lock.token, 'bridge/executeWrite', {
      protocolVersion: AI_BRIDGE_PROTOCOL_VERSION,
      requestId: 'rt-del-1',
      docPath: 'doc.md',
      actor: { kind: 'mcp-client', id: 'ext-mcp' },
      mode: 'apply',
      baseDocRevision: outline.docRevision,
      baseDocFingerprint: outline.docFingerprint,
      op: {
        kind: 'delete_block',
        anchor: { headingPath: ['H1'], blockFingerprint: targetBlock!.blockFingerprint }
      }
    })
    const staged = stageResp.result as StructuredWriteResult
    expect(staged.status).toBe('staged')
    expect(staged.degradedReason).toBe('DELETE_GUARD')

    // External MCP client still cannot accept
    const badAcceptResp = await sendRpc(lock.endpoint, lock.token, 'bridge/executeWrite', {
      protocolVersion: AI_BRIDGE_PROTOCOL_VERSION,
      requestId: 'rt-spoof-1',
      docPath: 'doc.md',
      actor: { kind: 'human-ui', id: 'spoofed' },
      mode: 'apply',
      baseDocRevision: outline.docRevision,
      baseDocFingerprint: outline.docFingerprint,
      op: { kind: 'resolve_proposal', proposalId: staged.proposalId!, decision: 'accept' }
    })
    expect((badAcceptResp.result as StructuredWriteResult).error?.code).toBe('FORBIDDEN_ACTOR')

    // Untrusted renderer sender rejected by internal human-ui IPC channel
    const resolveHandler = ipc.handleHandlers.get(AI_BRIDGE_HUMAN_RESOLVE_CHANNEL)!
    const listHandler = ipc.handleHandlers.get(AI_BRIDGE_HUMAN_LIST_PROPOSALS_CHANNEL)!
    expect(resolveHandler).toBeTypeOf('function')
    expect(listHandler).toBeTypeOf('function')
    expect(ipc.onHandlers.get(AI_BRIDGE_IPC_RESPONSE_CHANNEL)).toHaveLength(1)

    const untrustedRes = await resolveHandler(
      { sender: { id: untrustedSenderId } },
      {
        requestId: 'untrusted-1',
        docPath: 'doc.md',
        proposalId: staged.proposalId!,
        decision: 'accept',
        baseDocRevision: outline.docRevision,
        baseDocFingerprint: outline.docFingerprint
      }
    ) as StructuredWriteResult
    expect(untrustedRes.status).toBe('rejected')
    expect(untrustedRes.error?.code).toBe('FORBIDDEN_ACTOR')

    // Trusted editor sender approves delete_block via internal IPC channel -> applied cleanly
    const listed = await listHandler({ sender: { id: trustedSenderId } }, { path: 'doc.md' }) as unknown[]
    expect(listed).toHaveLength(1)

    const accepted = await resolveHandler(
      { sender: { id: trustedSenderId } },
      {
        requestId: 'trusted-accept-1',
        docPath: 'doc.md',
        proposalId: staged.proposalId!,
        decision: 'accept',
        baseDocRevision: outline.docRevision,
        baseDocFingerprint: outline.docFingerprint
      }
    ) as StructuredWriteResult
    expect(accepted.status).toBe('applied')
    expect(await readFile(docPath, 'utf8')).not.toContain('Delete me.')
    expect(await readFile(docPath, 'utf8')).toContain('Keep me.')

    // Dispose cleans up IPC listeners, socket, and lock file via EffectScope LIFO
    await runtime.dispose()
    expect(service?.isRunning).toBe(false)
    expect(ipc.handleHandlers.size).toBe(0)
    expect(ipc.onHandlers.get(AI_BRIDGE_IPC_RESPONSE_CHANNEL) ?? []).toHaveLength(0)
    await expect(lstat(lockPath)).rejects.toThrow()
    if (process.platform !== 'win32') {
      await expect(lstat(lock.endpoint)).rejects.toThrow()
    }
  })

  it('A-4: mirrors Live Tab staged proposals (executeWrite + streamFinish) into main StagingProposalStore and syncs accept/reject/stale status', async() => {
    const workspace = await makeTempDir('inkiva-a4-mirror-')
    const liveDoc = path.join(workspace, 'live.md')
    await writeFile(liveDoc, '# Live\n\nOriginal text.\n', 'utf8')
    const liveDocReal = await (await import('node:fs/promises')).realpath(liveDoc)

    const wc = createMockWebContents(77)
    const router = new LiveTabIpcRouter({
      resolveTarget: (fileReal) => (fileReal === liveDocReal ? { windowId: 1, webContents: wc } : undefined),
      readTimeoutMs: 200,
      writeTimeoutMs: 200
    })

    const proposals = new StagingProposalStore()
    const dispatcher = createDualStateDispatcher({
      workspaceScope: new BridgeWorkspaceScope(() => [workspace]),
      fileMutex: new PerFileMutex(),
      proposals,
      liveTabRouter: router
    })

    const baseFp = 'sha256:0000000000000000000000000000000000000000000000000000000000000001' as const

    // 1. Live Tab executeWrite returns status='staged' with its own proposalId
    const writePromise = dispatcher.executeWrite({
      protocolVersion: AI_BRIDGE_PROTOCOL_VERSION,
      requestId: 'a4-write-1',
      docPath: 'live.md',
      actor: { kind: 'mcp-client', id: 'mcp-1' },
      mode: 'apply',
      baseDocRevision: 3,
      baseDocFingerprint: baseFp,
      op: {
        kind: 'insert_after_heading',
        headingPath: ['Live'],
        headingFingerprint: baseFp,
        position: 'end',
        markdown: 'Live staged insert.'
      }
    })
    await vi.waitFor(() => expect(wc.sent).toHaveLength(1))
    const writeReq = wc.sent[0].payload as LiveTabIpcRequestPayload
    router.handleResponse(77, {
      requestId: writeReq.requestId,
      ok: true,
      result: {
        requestId: 'a4-write-1',
        status: 'staged',
        docPath: 'live.md',
        docRevision: 3,
        docFingerprint: baseFp,
        proposalId: 'prop_live_001',
        degradedFromApply: true,
        degradedReason: 'CURSOR_NEIGHBORHOOD'
      }
    })
    const writeRes = await writePromise
    expect(writeRes.status).toBe('staged')
    expect(writeRes.proposalId).toBe('prop_live_001')

    // Mirrored record MUST be visible via listProposals and preserve exact proposalId + metadata
    const listed1 = await dispatcher.listProposals({ path: 'live.md' })
    expect(listed1).toHaveLength(1)
    expect(listed1[0].proposalId).toBe('prop_live_001')
    expect(listed1[0].status).toBe('pending')
    expect(listed1[0].degradedFromApply).toBe(true)
    expect(listed1[0].degradedReason).toBe('CURSOR_NEIGHBORHOOD')
    expect(listed1[0].actor).toEqual({ kind: 'mcp-client', id: 'mcp-1' })

    // 2. Live Tab streamFinish returning staged also mirrors into main StagingProposalStore
    const sStartPromise = dispatcher.streamStart?.({
      streamSessionId: 'stream-a4-1',
      docPath: 'live.md',
      anchor: null,
      actor: { kind: 'mcp-client', id: 'mcp-1' }
    })
    await vi.waitFor(() => expect(wc.sent).toHaveLength(2))
    const sStartReq = wc.sent[1].payload as LiveTabIpcRequestPayload
    router.handleResponse(77, { requestId: sStartReq.requestId, ok: true, result: undefined })
    await sStartPromise

    const sFinishPromise = dispatcher.streamFinish?.({
      streamSessionId: 'stream-a4-1',
      mode: 'stage',
      envelope: {
        protocolVersion: AI_BRIDGE_PROTOCOL_VERSION,
        requestId: 'a4-stream-1',
        docPath: 'live.md',
        actor: { kind: 'mcp-client', id: 'mcp-1' },
        mode: 'stage',
        baseDocRevision: 3,
        baseDocFingerprint: baseFp,
        op: {
          kind: 'insert_blocks',
          anchor: null,
          position: 'after',
          markdown: 'Streamed staged.'
        }
      }
    })
    await vi.waitFor(() => expect(wc.sent).toHaveLength(3))
    const sFinishReq = wc.sent[2].payload as LiveTabIpcRequestPayload
    router.handleResponse(77, {
      requestId: sFinishReq.requestId,
      ok: true,
      result: {
        requestId: 'a4-stream-1',
        status: 'staged',
        docPath: 'live.md',
        docRevision: 3,
        docFingerprint: baseFp,
        proposalId: 'prop_stream_002'
      }
    })
    const sFinishRes = await sFinishPromise
    expect(sFinishRes?.proposalId).toBe('prop_stream_002')
    expect(proposals.get('prop_stream_002')?.streamSessionId).toBe('stream-a4-1')
    expect(await dispatcher.listProposals({ path: 'live.md' })).toHaveLength(2)

    // 3. human-ui resolve_proposal(accept) syncs status to 'accepted'
    const acceptPromise = dispatcher.executeWrite({
      protocolVersion: AI_BRIDGE_PROTOCOL_VERSION,
      requestId: 'a4-accept-1',
      docPath: 'live.md',
      actor: { kind: 'human-ui', id: 'desktop-ui' },
      mode: 'apply',
      baseDocRevision: 3,
      baseDocFingerprint: baseFp,
      op: { kind: 'resolve_proposal', proposalId: 'prop_live_001', decision: 'accept' }
    })
    await vi.waitFor(() => expect(wc.sent).toHaveLength(4))
    const accReq = wc.sent[3].payload as LiveTabIpcRequestPayload
    router.handleResponse(77, {
      requestId: accReq.requestId,
      ok: true,
      result: {
        requestId: accReq.requestId,
        status: 'applied',
        docPath: 'live.md',
        docRevision: 4,
        docFingerprint: baseFp
      }
    })
    const accRes = await acceptPromise
    expect(accRes.status).toBe('applied')
    expect(proposals.get('prop_live_001')?.status).toBe('accepted')

    // 4. human-ui resolve_proposal(reject) syncs status to 'rejected' (and file untouched)
    const rejRes = await dispatcher.executeWrite({
      protocolVersion: AI_BRIDGE_PROTOCOL_VERSION,
      requestId: 'a4-reject-2',
      docPath: 'live.md',
      actor: { kind: 'human-ui', id: 'desktop-ui' },
      mode: 'apply',
      baseDocRevision: 4,
      baseDocFingerprint: baseFp,
      op: { kind: 'resolve_proposal', proposalId: 'prop_stream_002', decision: 'reject' }
    })
    expect(rejRes.status).toBe('rejected')
    expect(proposals.get('prop_stream_002')?.status).toBe('rejected')
    expect(await readFile(liveDoc, 'utf8')).toBe('# Live\n\nOriginal text.\n')

    router.dispose()
  })

  it('B-3d: forwards tabPath on LiveTabIpcRouter, guards StagingProposalStore.stage idempotency/cross-doc, and marks CAS_DOC_MISMATCH as stale', async() => {
    const workspace = await makeTempDir('inkiva-b3d-polish-')
    const liveDoc = path.join(workspace, 'live.md')
    await writeFile(liveDoc, '# Live\n\nBody.\n', 'utf8')
    const liveDocReal = await (await import('node:fs/promises')).realpath(liveDoc)
    const symlinkPath = path.join(workspace, 'live-link.md')

    const wc = createMockWebContents(88)
    const router = new LiveTabIpcRouter({
      resolveTarget: (fileReal) =>
        fileReal === liveDocReal ? { windowId: 1, webContents: wc, tabPath: symlinkPath } : undefined,
      readTimeoutMs: 200,
      writeTimeoutMs: 200
    })

    const proposals = new StagingProposalStore()
    const dispatcher = createDualStateDispatcher({
      workspaceScope: new BridgeWorkspaceScope(() => [workspace]),
      fileMutex: new PerFileMutex(),
      proposals,
      liveTabRouter: router
    })

    const baseFp = 'sha256:0000000000000000000000000000000000000000000000000000000000000002' as const

    // 1. LiveTabIpcRouter includes matched tabPath in outgoing request payload
    const outlinePromise = router.getOutline(liveDocReal, 'live.md')
    await vi.waitFor(() => expect(wc.sent).toHaveLength(1))
    const sentOutline = wc.sent[0].payload as LiveTabIpcRequestPayload & { tabPath?: string }
    expect(sentOutline.tabPath).toBe(symlinkPath)
    router.handleResponse(88, {
      requestId: sentOutline.requestId,
      ok: true,
      result: {
        path: 'live.md',
        docRevision: 1,
        docFingerprint: baseFp,
        source: 'live-editor',
        sections: []
      }
    })
    await outlinePromise

    // 2. StagingProposalStore.stage returns existing record unchanged for same (proposalId, docPath, payloadHash)
    const sampleEnvelope = {
      protocolVersion: AI_BRIDGE_PROTOCOL_VERSION,
      requestId: 'b3d-stage-1',
      docPath: 'live.md',
      actor: { kind: 'mcp-client' as const, id: 'mcp-1' },
      mode: 'stage' as const,
      baseDocRevision: 1,
      baseDocFingerprint: baseFp,
      op: {
        kind: 'insert_blocks' as const,
        anchor: null,
        position: 'after' as const,
        markdown: 'Draft.'
      }
    }
    const firstRec = proposals.stage({
      proposalId: 'prop_b3d_1',
      envelope: sampleEnvelope,
      payloadHash: baseFp,
      rebased: false,
      degradedFromApply: false
    })
    await new Promise((resolve) => setTimeout(resolve, 10))
    const replayRec = proposals.stage({
      proposalId: 'prop_b3d_1',
      envelope: sampleEnvelope,
      payloadHash: baseFp,
      rebased: false,
      degradedFromApply: false
    })
    expect(replayRec).toBe(firstRec)
    expect(replayRec.updatedAt).toBe(firstRec.updatedAt)

    // Cross-document overwrite with same proposalId must throw
    expect(() =>
      proposals.stage({
        proposalId: 'prop_b3d_1',
        envelope: { ...sampleEnvelope, docPath: 'other.md' },
        payloadHash: baseFp,
        rebased: false,
        degradedFromApply: false
      })
    ).toThrow()

    // 3. Live Tab returning CAS_DOC_MISMATCH on resolve_proposal(accept) syncs status to 'stale'
    const acceptPromise = dispatcher.executeWrite({
      protocolVersion: AI_BRIDGE_PROTOCOL_VERSION,
      requestId: 'b3d-accept-stale',
      docPath: 'live.md',
      actor: { kind: 'human-ui', id: 'desktop-ui' },
      mode: 'apply',
      baseDocRevision: 1,
      baseDocFingerprint: baseFp,
      op: { kind: 'resolve_proposal', proposalId: 'prop_b3d_1', decision: 'accept' }
    })
    await vi.waitFor(() => expect(wc.sent).toHaveLength(2))
    const acceptReq = wc.sent[1].payload as LiveTabIpcRequestPayload
    router.handleResponse(88, {
      requestId: acceptReq.requestId,
      ok: true,
      result: {
        requestId: acceptReq.requestId,
        status: 'rejected',
        docPath: 'live.md',
        docRevision: 2,
        docFingerprint: baseFp,
        error: { code: 'CAS_DOC_MISMATCH', message: 'Document changed' }
      }
    })
    const acceptRes = await acceptPromise
    expect(acceptRes.status).toBe('rejected')
    expect(acceptRes.error?.code).toBe('CAS_DOC_MISMATCH')
    expect(proposals.get('prop_b3d_1')?.status).toBe('stale')

    router.dispose()
  })
})
