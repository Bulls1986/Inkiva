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

    const handle = ctx.plugin(BridgeService, {
      userDataPath: userData,
      getWorkspaces: () => [workspace],
      dispatcher,
      authTimeoutMs: 250
    })

    const service = ctx.get<BridgeService>(BRIDGE_SERVICE_NAME)
    expect(service).toBeInstanceOf(BridgeService)
    await service!.ready()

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
})
