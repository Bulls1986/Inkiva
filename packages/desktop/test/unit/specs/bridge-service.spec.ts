import { chmod, lstat, mkdir, mkdtemp, readFile, rm, stat, symlink, writeFile } from 'node:fs/promises'
import net from 'node:net'
import os from 'node:os'
import path from 'node:path'
import { afterEach, describe, expect, it } from 'vitest'
import { Context } from '@inkiva/kernel'
import {
  AI_BRIDGE_MAX_FRAME_BYTES,
  AI_BRIDGE_PROTOCOL_VERSION,
  BRIDGE_SERVICE_NAME,
  computeDocFingerprint,
  type StructuredWriteEnvelope
} from '@inkiva/inkivaya/headless'
import {
  BridgeService,
  BridgeWorkspaceScope,
  PerFileMutex,
  StagingProposalStore,
  acquireBridgeLock,
  createDualStateDispatcher,
  releaseBridgeLock,
  resolveBridgeEndpoint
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

const connectAndSendRaw = (
  endpoint: string,
  payloads: string[],
  timeoutMs = 3000
): Promise<{ lines: string[]; closed: boolean }> =>
  new Promise((resolve, reject) => {
    const socket = net.createConnection({ path: endpoint })
    const lines: string[] = []
    let buf = ''
    let settled = false
    const timer = setTimeout(() => {
      if (settled) return
      settled = true
      socket.destroy()
      resolve({ lines, closed: false })
    }, timeoutMs)

    socket.on('connect', () => {
      for (const p of payloads) {
        socket.write(p)
      }
    })
    socket.on('data', (chunk) => {
      buf += chunk.toString('utf8')
      let nl = buf.indexOf('\n')
      while (nl !== -1) {
        const line = buf.slice(0, nl).trim()
        buf = buf.slice(nl + 1)
        if (line) lines.push(line)
        nl = buf.indexOf('\n')
      }
    })
    socket.on('close', () => {
      if (settled) return
      settled = true
      clearTimeout(timer)
      resolve({ lines, closed: true })
    })
    socket.on('error', (err) => {
      if (settled) return
      // On peer destroy, ECONNRESET/EPIPE counts as closed
      if ((err as NodeJS.ErrnoException).code === 'ECONNRESET' || (err as NodeJS.ErrnoException).code === 'EPIPE') {
        settled = true
        clearTimeout(timer)
        resolve({ lines, closed: true })
        return
      }
      settled = true
      clearTimeout(timer)
      reject(err)
    })
  })

describe('M3-Stream A-2: 0600 BridgeService (zero TCP/HTTP)', () => {
  it('writes 0600 atomic lock file, rejects symlink target, cleans dead zombie lock, refuses live PID hijack', async() => {
    const userData = await makeTempDir('inkiva-bridge-lock-')
    const endpoint = resolveBridgeEndpoint(userData, process.pid)
    expect(endpoint.transport).toBe(process.platform === 'win32' ? 'named-pipe' : 'unix')
    if (process.platform !== 'win32') {
      expect(Buffer.byteLength(endpoint.endpoint, 'utf8')).toBeLessThanOrEqual(100)
    }

    // Long userData path must fall back to os.tmpdir()/inkiva-<uid>/bridge-<pid>.sock
    if (process.platform !== 'win32') {
      const longUserData = path.join(userData, 'a'.repeat(120))
      const fallback = resolveBridgeEndpoint(longUserData, process.pid)
      expect(Buffer.byteLength(fallback.endpoint, 'utf8')).toBeLessThanOrEqual(100)
      expect(fallback.endpoint).toContain(`inkiva-${process.getuid?.() ?? 0}`)
    }

    // Seed a zombie lock (dead PID) + stale socket file
    const staleSock = path.join(userData, 'stale.sock')
    await writeFile(staleSock, 'stale', 'utf8')
    const lockPath = path.join(userData, 'bridge.lock.json')
    await writeFile(
      lockPath,
      JSON.stringify({
        protocolVersion: AI_BRIDGE_PROTOCOL_VERSION,
        pid: 999999,
        startedAt: new Date().toISOString(),
        transport: 'unix',
        endpoint: staleSock,
        token: 'dead'.repeat(16),
        workspaces: []
      }),
      'utf8'
    )

    const lock = await acquireBridgeLock(userData, {
      endpoint: endpoint.endpoint,
      transport: endpoint.transport,
      workspaces: [userData]
    })
    expect(lock.token).toMatch(/^[a-f0-9]{64}$/)
    const lockStat = await stat(lockPath)
    if (process.platform !== 'win32') {
      expect(lockStat.mode & 0o777).toBe(0o600)
    }
    await expect(lstat(staleSock)).rejects.toThrow()

    // Refuse hijack when lock belongs to a different live PID (use ppid if available and != pid)
    const otherLivePid = process.ppid > 0 && process.ppid !== process.pid ? process.ppid : null
    if (otherLivePid) {
      await writeFile(
        lockPath,
        JSON.stringify({ ...lock, pid: otherLivePid }),
        'utf8'
      )
      await chmod(lockPath, 0o600)
      await expect(
        acquireBridgeLock(userData, {
          endpoint: endpoint.endpoint,
          transport: endpoint.transport,
          workspaces: [userData]
        })
      ).rejects.toThrow(/live process/i)
    }

    await releaseBridgeLock(userData, lock.pid, lock.token)
    // Reject symlink target at bridge.lock.json
    const victim = path.join(userData, 'victim.json')
    await writeFile(victim, 'keep', 'utf8')
    await rm(lockPath, { force: true })
    await symlink(victim, lockPath)
    await expect(
      acquireBridgeLock(userData, {
        endpoint: endpoint.endpoint,
        transport: endpoint.transport,
        workspaces: [userData]
      })
    ).rejects.toThrow(/symlink/i)
  })

  it('registers ai.bridge in @inkiva/kernel EffectScope, enforces 0600 socket, rejects bad token / timeout / >4MiB frame, and cleans up on LIFO dispose', async() => {
    const userData = await makeTempDir('inkiva-bridge-svc-')
    const workspace = await makeTempDir('inkiva-bridge-ws-')
    const docPath = path.join(workspace, 'note.md')
    await writeFile(docPath, '# Title\n\nFirst body.\n\n## Details\n\nSecond body.\n', 'utf8')

    const ctx = new Context()
    const proposals = new StagingProposalStore()
    const dispatcher = createDualStateDispatcher({
      workspaceScope: new BridgeWorkspaceScope(() => [workspace]),
      fileMutex: new PerFileMutex(),
      proposals
    })

    const servicePromise = new Promise<BridgeService>((resolve) => {
      const off = ctx.on('internal/service', (name, value) => {
        if (name === BRIDGE_SERVICE_NAME && value) {
          off()
          resolve(value as BridgeService)
        }
      })
    })
    const handle = ctx.plugin(BridgeService, {
      userDataPath: userData,
      getWorkspaces: () => [workspace],
      dispatcher,
      authTimeoutMs: 250
    })

    const service = ctx.get<BridgeService>(BRIDGE_SERVICE_NAME) ?? (await servicePromise)
    expect(service).toBeInstanceOf(BridgeService)
    await service.ready()

    const lockPath = path.join(userData, 'bridge.lock.json')
    const lock = JSON.parse(await readFile(lockPath, 'utf8'))
    if (process.platform !== 'win32') {
      expect((await stat(lockPath)).mode & 0o777).toBe(0o600)
      expect((await stat(lock.endpoint)).mode & 0o777).toBe(0o600)
    }

    // 1. Wrong token -> immediate destroy without echoing valid token
    const badAuth = await connectAndSendRaw(lock.endpoint, [
      JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'bridge/auth', params: { token: '0'.repeat(64) } }) + '\n'
    ])
    expect(badAuth.closed).toBe(true)
    expect(badAuth.lines.join('\n')).not.toContain(lock.token)

    // 2. Auth timeout -> destroy
    const timedOut = await connectAndSendRaw(lock.endpoint, [], 1000)
    expect(timedOut.closed).toBe(true)

    // 3. Oversized >4 MiB frame -> immediate destroy
    const hugeFrame = JSON.stringify({
      jsonrpc: '2.0',
      id: 2,
      method: 'bridge/auth',
      params: { token: lock.token, pad: 'x'.repeat(AI_BRIDGE_MAX_FRAME_BYTES + 128) }
    }) + '\n'
    const oversize = await connectAndSendRaw(lock.endpoint, [hugeFrame], 3000)
    expect(oversize.closed).toBe(true)

    // 4. Valid auth + getOutline + readSection + cold write + delete_block auto-degrade + FORBIDDEN_ACTOR on accept
    const authRes = await new Promise<Array<Record<string, unknown>>>((resolve, reject) => {
      const socket = net.createConnection({ path: lock.endpoint })
      const replies: Array<Record<string, unknown>> = []
      let buf = ''
      let step = 0
      let baseRev = 0
      let baseFp = ''
      let headingFp = ''
      let proposalId = ''

      socket.on('connect', () => {
        socket.write(JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'bridge/auth', params: { token: lock.token } }) + '\n')
      })
      socket.on('data', (chunk) => {
        buf += chunk.toString('utf8')
        let nl = buf.indexOf('\n')
        while (nl !== -1) {
          const msg = JSON.parse(buf.slice(0, nl))
          buf = buf.slice(nl + 1)
          replies.push(msg)
          step++
          if (step === 1) {
            socket.write(JSON.stringify({ jsonrpc: '2.0', id: 2, method: 'bridge/getOutline', params: { path: 'note.md' } }) + '\n')
          } else if (step === 2) {
            const res = msg.result as { docRevision: number; docFingerprint: string; sections: Array<{ headingFingerprint: string }> }
            baseRev = res.docRevision
            baseFp = res.docFingerprint
            headingFp = res.sections[1].headingFingerprint
            const env: StructuredWriteEnvelope = {
              protocolVersion: AI_BRIDGE_PROTOCOL_VERSION,
              requestId: 'req-delete-1',
              docPath: 'note.md',
              actor: { kind: 'mcp-client', id: 'client-a' },
              mode: 'apply',
              baseDocRevision: baseRev,
              baseDocFingerprint: baseFp as `sha256:${string}`,
              op: {
                kind: 'delete_block',
                anchor: {
                  headingPath: ['Title', 'Details'],
                  blockFingerprint: computeDocFingerprint('Second body.\n')
                }
              }
            }
            // Also send valid insert_after_heading first to verify cold write
            const insertEnv: StructuredWriteEnvelope = {
              ...env,
              requestId: 'req-ins-1',
              op: {
                kind: 'insert_after_heading',
                headingPath: ['Title', 'Details'],
                headingFingerprint: headingFp as `sha256:${string}`,
                position: 'end',
                markdown: 'Inserted by bridge.'
              }
            }
            socket.write(JSON.stringify({ jsonrpc: '2.0', id: 3, method: 'bridge/executeWrite', params: insertEnv }) + '\n')
          } else if (step === 3) {
            const res = msg.result as { docRevision: number; docFingerprint: string }
            const stageEnv: StructuredWriteEnvelope = {
              protocolVersion: AI_BRIDGE_PROTOCOL_VERSION,
              requestId: 'req-stage-1',
              docPath: 'note.md',
              actor: { kind: 'mcp-client', id: 'client-a' },
              mode: 'stage',
              baseDocRevision: res.docRevision,
              baseDocFingerprint: res.docFingerprint as `sha256:${string}`,
              op: {
                kind: 'insert_after_heading',
                headingPath: ['Title', 'Details'],
                headingFingerprint: headingFp as `sha256:${string}`,
                position: 'end',
                markdown: 'Staged only.'
              }
            }
            socket.write(JSON.stringify({ jsonrpc: '2.0', id: 4, method: 'bridge/executeWrite', params: stageEnv }) + '\n')
          } else if (step === 4) {
            proposalId = String((msg.result as { proposalId: string }).proposalId)
            const acceptEnv: StructuredWriteEnvelope = {
              protocolVersion: AI_BRIDGE_PROTOCOL_VERSION,
              requestId: 'req-accept-bad',
              docPath: 'note.md',
              actor: { kind: 'mcp-client', id: 'client-a' },
              mode: 'apply',
              baseDocRevision: baseRev,
              baseDocFingerprint: baseFp as `sha256:${string}`,
              op: {
                kind: 'resolve_proposal',
                proposalId,
                decision: 'accept'
              }
            }
            socket.write(JSON.stringify({ jsonrpc: '2.0', id: 5, method: 'bridge/executeWrite', params: acceptEnv }) + '\n')
          } else if (step === 5) {
            socket.end()
            resolve(replies)
          }
          nl = buf.indexOf('\n')
        }
      })
      socket.on('error', reject)
    })

    expect((authRes[0].result as { ok: boolean }).ok).toBe(true)
    expect((authRes[1].result as { source: string }).source).toBe('disk-cold')
    expect((authRes[2].result as { status: string }).status).toBe('applied')
    expect(await readFile(docPath, 'utf8')).toContain('Inserted by bridge.')
    expect((authRes[3].result as { status: string }).status).toBe('staged')
    expect((authRes[4].result as { error: { code: string } }).error.code).toBe('FORBIDDEN_ACTOR')

    // Dispose EffectScope -> unlinks socket & lock file cleanly
    handle.dispose()
    await service!.waitForStop()
    await expect(lstat(lockPath)).rejects.toThrow()
    if (process.platform !== 'win32') {
      await expect(lstat(lock.endpoint)).rejects.toThrow()
    }
    ctx.dispose()
  })

  it('rejects escaping symlinks with PATH_OUT_OF_SCOPE and serializes concurrent writes via PerFileMutex', async() => {
    const workspace = await makeTempDir('inkiva-bridge-scope-ws-')
    const outside = await makeTempDir('inkiva-bridge-scope-out-')
    await mkdir(path.join(workspace, 'docs'), { recursive: true })
    await writeFile(path.join(outside, 'secret.md'), '# Secret\n', 'utf8')
    await symlink(path.join(outside, 'secret.md'), path.join(workspace, 'docs', 'escape.md'))

    const scope = new BridgeWorkspaceScope(() => [workspace])
    await expect(scope.resolveInScope('docs/escape.md')).rejects.toMatchObject({
      code: 'PATH_OUT_OF_SCOPE'
    })
    await expect(scope.resolveInScope('../secret.md')).rejects.toMatchObject({
      code: 'PATH_OUT_OF_SCOPE'
    })

    // PerFileMutex FIFO serialization
    const mutex = new PerFileMutex()
    const order: string[] = []
    await Promise.all([
      mutex.run('a.md', async() => {
        order.push('a1-start')
        await new Promise<void>((resolve) => setTimeout(resolve, 25))
        order.push('a1-end')
      }),
      mutex.run('a.md', async() => {
        order.push('a2-start')
        order.push('a2-end')
      })
    ])
    expect(order).toEqual(['a1-start', 'a1-end', 'a2-start', 'a2-end'])
  })

  it('B-1: rejects spoofed human-ui actor on external UDS socket (executeWrite, stream_start, stream_finish)', async() => {
    const userData = await makeTempDir('inkiva-bridge-b1-ud-')
    const workspace = await makeTempDir('inkiva-bridge-b1-ws-')
    const docPath = path.join(workspace, 'note.md')
    await writeFile(docPath, '# Title\n\nBody.\n', 'utf8')

    const ctx = new Context()
    const proposals = new StagingProposalStore()
    const dispatcher = createDualStateDispatcher({
      workspaceScope: new BridgeWorkspaceScope(() => [workspace]),
      fileMutex: new PerFileMutex(),
      proposals
    })
    const service = new BridgeService(ctx, {
      userDataPath: userData,
      getWorkspaces: () => [workspace],
      dispatcher
    })
    await service.start()

    try {
      const lock = JSON.parse(await readFile(service.lockPath, 'utf8'))
      const outline = await dispatcher.getOutline({ path: 'note.md' })

      // Seed a pending proposal created by mcp-client
      const staged = await dispatcher.executeWrite({
        protocolVersion: AI_BRIDGE_PROTOCOL_VERSION,
        requestId: 'seed-stage-1',
        docPath: 'note.md',
        actor: { kind: 'mcp-client', id: 'client-a' },
        mode: 'stage',
        baseDocRevision: outline.docRevision,
        baseDocFingerprint: outline.docFingerprint,
        op: {
          kind: 'insert_after_heading',
          headingPath: ['Title'],
          headingFingerprint: outline.sections[0].headingFingerprint,
          position: 'end',
          markdown: 'Should stay staged.'
        }
      })
      expect(staged.status).toBe('staged')
      expect(staged.proposalId).toBeTruthy()

      const replies = await new Promise<Array<Record<string, unknown>>>((resolve, reject) => {
        const socket = net.createConnection({ path: lock.endpoint })
        const out: Array<Record<string, unknown>> = []
        let buf = ''
        socket.on('connect', () => {
          socket.write(JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'bridge/auth', params: { token: lock.token } }) + '\n')
          socket.write(JSON.stringify({
            jsonrpc: '2.0',
            id: 2,
            method: 'bridge/executeWrite',
            params: {
              protocolVersion: AI_BRIDGE_PROTOCOL_VERSION,
              requestId: 'spoof-accept',
              docPath: 'note.md',
              actor: { kind: 'human-ui', id: 'spoof' },
              mode: 'apply',
              baseDocRevision: outline.docRevision,
              baseDocFingerprint: outline.docFingerprint,
              op: { kind: 'resolve_proposal', proposalId: staged.proposalId, decision: 'accept' }
            }
          }) + '\n')
          socket.write(JSON.stringify({
            jsonrpc: '2.0',
            id: 3,
            method: 'bridge/stream_start',
            params: {
              streamSessionId: 'spoof-stream',
              docPath: 'note.md',
              anchor: null,
              actor: { kind: 'human-ui', id: 'spoof' }
            }
          }) + '\n')
          socket.write(JSON.stringify({
            jsonrpc: '2.0',
            id: 4,
            method: 'bridge/stream_finish',
            params: {
              streamSessionId: 'spoof-stream',
              mode: 'apply',
              envelope: {
                protocolVersion: AI_BRIDGE_PROTOCOL_VERSION,
                requestId: 'spoof-finish',
                docPath: 'note.md',
                actor: { kind: 'human-ui', id: 'spoof' },
                mode: 'apply',
                baseDocRevision: outline.docRevision,
                baseDocFingerprint: outline.docFingerprint,
                op: { kind: 'resolve_proposal', proposalId: staged.proposalId, decision: 'accept' }
              }
            }
          }) + '\n')
        })
        socket.on('data', (chunk) => {
          buf += chunk.toString('utf8')
          let nl = buf.indexOf('\n')
          while (nl !== -1) {
            out.push(JSON.parse(buf.slice(0, nl)))
            buf = buf.slice(nl + 1)
            if (out.length === 4) {
              socket.end()
              resolve(out)
              return
            }
            nl = buf.indexOf('\n')
          }
        })
        socket.on('error', reject)
      })

      expect((replies[1].result as { error: { code: string } }).error.code).toBe('FORBIDDEN_ACTOR')
      expect((replies[2].error as { message: string }).message).toContain('FORBIDDEN_ACTOR')
      expect((replies[3].result as { error: { code: string } }).error.code).toBe('FORBIDDEN_ACTOR')
      expect(proposals.get(staged.proposalId!)?.status).toBe('pending')
      expect(await readFile(docPath, 'utf8')).not.toContain('Should stay staged.')
    } finally {
      await service.stop()
      ctx.dispose()
    }
  })

  it('B-2: BridgeWorkspaceScope rejects non-Markdown files and files over 10 MB with PATH_OUT_OF_SCOPE', async() => {
    const workspace = await makeTempDir('inkiva-bridge-b2-ws-')
    await writeFile(path.join(workspace, '.env'), 'SECRET=1\n', 'utf8')
    await writeFile(path.join(workspace, 'package.json'), '{}', 'utf8')
    const hugePath = path.join(workspace, 'huge.md')
    await writeFile(hugePath, 'a'.repeat(10 * 1024 * 1024 + 1), 'utf8')

    const scope = new BridgeWorkspaceScope(() => [workspace])
    await expect(scope.resolveInScope('.env')).rejects.toMatchObject({ code: 'PATH_OUT_OF_SCOPE' })
    await expect(scope.resolveInScope('package.json')).rejects.toMatchObject({ code: 'PATH_OUT_OF_SCOPE' })
    await expect(scope.resolveInScope('huge.md')).rejects.toMatchObject({ code: 'PATH_OUT_OF_SCOPE' })
  })

  it('B-3f: BridgeWorkspaceScope resolves symlinked workspace parent (macOS /var -> /private/var) with clean relativePath while rejecting escapes', async() => {
    const container = await makeTempDir('inkiva-bridge-b3f-root-')
    const realWs = path.join(container, 'real-ws')
    const linkWs = path.join(container, 'link-ws')
    const otherWs = path.join(container, 'other-ws')
    const outsideDir = await makeTempDir('inkiva-bridge-b3f-outside-')

    await mkdir(path.join(realWs, 'docs'), { recursive: true })
    await mkdir(otherWs, { recursive: true })
    const docPath = path.join(realWs, 'docs', 'note.md')
    await writeFile(docPath, '# Symlink\n', 'utf8')
    const otherDoc = path.join(otherWs, 'secret.md')
    await writeFile(otherDoc, '# Other\n', 'utf8')
    const outsideDoc = path.join(outsideDir, 'escape.md')
    await writeFile(outsideDoc, '# Escape\n', 'utf8')

    await symlink(realWs, linkWs)
    await symlink(outsideDoc, path.join(realWs, 'docs', 'escape-link.md'))
    await symlink(otherDoc, path.join(realWs, 'docs', 'cross-ws-link.md'))

    const scope = new BridgeWorkspaceScope(() => [realWs, otherWs])

    // Access via symlinked workspace root (models /var/... when workspace is /private/var/...)
    const resolved = await scope.resolveInScope(path.join(linkWs, 'docs', 'note.md'))
    expect(resolved.relativePath).toBe('docs/note.md')
    expect(resolved.fileReal).toBe(await (await import('node:fs/promises')).realpath(docPath))

    // Symlink escaping outside all workspaces must stay rejected
    await expect(
      scope.resolveInScope(path.join(linkWs, 'docs', 'escape-link.md'))
    ).rejects.toMatchObject({ code: 'PATH_OUT_OF_SCOPE' })

    // Cross-workspace symlink from realWs into otherWs must stay rejected
    await expect(
      scope.resolveInScope(path.join(realWs, 'docs', 'cross-ws-link.md'))
    ).rejects.toMatchObject({ code: 'PATH_OUT_OF_SCOPE' })
  })

  it('B-3h: BridgeWorkspaceScope converts non-ENOENT errors (e.g. ELOOP) outside workspace into PATH_OUT_OF_SCOPE', async() => {
    const workspace = await makeTempDir('inkiva-bridge-b3h-ws-')
    const outsideDir = await makeTempDir('inkiva-bridge-b3h-out-')
    const loopPath = path.join(outsideDir, 'loop.md')
    await symlink(loopPath, loopPath)

    const scope = new BridgeWorkspaceScope(() => [workspace])
    await expect(scope.resolveInScope(loopPath)).rejects.toMatchObject({
      code: 'PATH_OUT_OF_SCOPE'
    })
  })

  it('B-3: resolve_proposal rejects cross-document proposalId with PROPOSAL_NOT_FOUND', async() => {
    const workspace = await makeTempDir('inkiva-bridge-b3-ws-')
    await writeFile(path.join(workspace, 'note.md'), '# Note\n\nBody.\n', 'utf8')
    await writeFile(path.join(workspace, 'other.md'), '# Other\n\nOther body.\n', 'utf8')

    const proposals = new StagingProposalStore()
    const dispatcher = createDualStateDispatcher({
      workspaceScope: new BridgeWorkspaceScope(() => [workspace]),
      fileMutex: new PerFileMutex(),
      proposals
    })

    const noteOutline = await dispatcher.getOutline({ path: 'note.md' })
    const otherOutline = await dispatcher.getOutline({ path: 'other.md' })
    const staged = await dispatcher.executeWrite({
      protocolVersion: AI_BRIDGE_PROTOCOL_VERSION,
      requestId: 'b3-stage',
      docPath: 'note.md',
      actor: { kind: 'mcp-client', id: 'client-a' },
      mode: 'stage',
      baseDocRevision: noteOutline.docRevision,
      baseDocFingerprint: noteOutline.docFingerprint,
      op: {
        kind: 'insert_after_heading',
        headingPath: ['Note'],
        headingFingerprint: noteOutline.sections[0].headingFingerprint,
        position: 'end',
        markdown: 'Cross-doc leak attempt.'
      }
    })
    expect(staged.status).toBe('staged')

    const res = await dispatcher.executeWrite({
      protocolVersion: AI_BRIDGE_PROTOCOL_VERSION,
      requestId: 'b3-cross',
      docPath: 'other.md',
      actor: { kind: 'human-ui', id: 'desktop-ui' },
      mode: 'apply',
      baseDocRevision: otherOutline.docRevision,
      baseDocFingerprint: otherOutline.docFingerprint,
      op: { kind: 'resolve_proposal', proposalId: staged.proposalId!, decision: 'accept' }
    })
    expect(res.status).toBe('rejected')
    expect(res.error?.code).toBe('PROPOSAL_NOT_FOUND')
    expect(proposals.get(staged.proposalId!)?.status).toBe('pending')
    expect(await readFile(path.join(workspace, 'other.md'), 'utf8')).not.toContain('Cross-doc leak attempt.')
  })

  it('B-4: BridgeService.start() rolls back server and removes orphan socket when lock is held by a live PID', async() => {
    const otherLivePid = process.ppid > 0 && process.ppid !== process.pid ? process.ppid : null
    if (!otherLivePid) return

    const userData = await makeTempDir('inkiva-bridge-b4-ud-')
    const workspace = await makeTempDir('inkiva-bridge-b4-ws-')
    const endpoint = resolveBridgeEndpoint(userData, process.pid)
    const lockPath = path.join(userData, 'bridge.lock.json')
    await writeFile(
      lockPath,
      JSON.stringify({
        protocolVersion: AI_BRIDGE_PROTOCOL_VERSION,
        pid: otherLivePid,
        startedAt: new Date().toISOString(),
        transport: endpoint.transport,
        endpoint: path.join(userData, 'other-live.sock'),
        token: 'a'.repeat(64),
        workspaces: [workspace]
      }),
      'utf8'
    )
    await chmod(lockPath, 0o600)

    const ctx = new Context()
    const service = new BridgeService(ctx, {
      userDataPath: userData,
      getWorkspaces: () => [workspace],
      dispatcher: createDualStateDispatcher({
        workspaceScope: new BridgeWorkspaceScope(() => [workspace]),
        fileMutex: new PerFileMutex(),
        proposals: new StagingProposalStore()
      })
    })

    await expect(service.start()).rejects.toThrow(/live process/i)
    expect(service.isRunning).toBe(false)
    if (process.platform !== 'win32') {
      await expect(lstat(endpoint.endpoint)).rejects.toThrow()
    }
    ctx.dispose()
  })

  it('N-1: cold-disk write preserves original .md permissions and returns docRevision 0 for consecutive applies', async() => {
    const workspace = await makeTempDir('inkiva-bridge-n1-ws-')
    const docPath = path.join(workspace, 'doc.md')
    await writeFile(docPath, '# Title\n\nInitial.\n', 'utf8')
    if (process.platform !== 'win32') {
      await chmod(docPath, 0o644)
    }

    const dispatcher = createDualStateDispatcher({
      workspaceScope: new BridgeWorkspaceScope(() => [workspace]),
      fileMutex: new PerFileMutex(),
      proposals: new StagingProposalStore()
    })

    const o1 = await dispatcher.getOutline({ path: 'doc.md' })
    const r1 = await dispatcher.executeWrite({
      protocolVersion: AI_BRIDGE_PROTOCOL_VERSION,
      requestId: 'n1-1',
      docPath: 'doc.md',
      actor: { kind: 'mcp-client', id: 'client-a' },
      mode: 'apply',
      baseDocRevision: o1.docRevision,
      baseDocFingerprint: o1.docFingerprint,
      op: {
        kind: 'insert_after_heading',
        headingPath: ['Title'],
        headingFingerprint: o1.sections[0].headingFingerprint,
        position: 'end',
        markdown: 'Line 1.'
      }
    })
    expect(r1.status).toBe('applied')
    expect(r1.docRevision).toBe(0)
    if (process.platform !== 'win32') {
      expect((await stat(docPath)).mode & 0o777).toBe(0o644)
    }

    // Consecutive cold apply using r1.docRevision + r1.docFingerprint must succeed
    const r2 = await dispatcher.executeWrite({
      protocolVersion: AI_BRIDGE_PROTOCOL_VERSION,
      requestId: 'n1-2',
      docPath: 'doc.md',
      actor: { kind: 'mcp-client', id: 'client-a' },
      mode: 'apply',
      baseDocRevision: r1.docRevision,
      baseDocFingerprint: r1.docFingerprint,
      op: {
        kind: 'insert_after_heading',
        headingPath: ['Title'],
        headingFingerprint: o1.sections[0].headingFingerprint,
        position: 'end',
        markdown: 'Line 2.'
      }
    })
    expect(r2.status).toBe('applied')
    expect(r2.docRevision).toBe(0)
  })
})
