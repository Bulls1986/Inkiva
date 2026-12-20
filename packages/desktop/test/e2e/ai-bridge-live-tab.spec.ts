import { mkdtemp, readFile, realpath, rm, stat, writeFile } from 'node:fs/promises'
import net from 'node:net'
import os from 'node:os'
import path from 'node:path'
import { expect, test } from '@playwright/test'
import { launchElectron, showSidebarPanel, waitForEditor, waitForWorkspaceReady } from './helpers'
import { isInkivayaActive } from './kernelSelectors'

interface BridgeLockFile {
  protocolVersion: string
  pid: number
  startedAt: string
  transport: 'unix' | 'named-pipe'
  endpoint: string
  token: string
  workspaces: string[]
}

interface OutlineSection {
  headingPath: string[]
  headingFingerprint: string
  heading?: string
  text?: string
}

interface OutlineResponse {
  source: string
  docPath: string
  docRevision: number
  docFingerprint: string
  sections: OutlineSection[]
}

interface ReadSectionResponse {
  source: string
  blocks?: Array<{ text?: string; blockFingerprint: string; kind: string }>
  content?: string
}

interface ProposalSummary {
  proposalId: string
  status: string
  docPath?: string
}

interface WriteResult {
  status: string
  proposalId?: string
  degradedReason?: string
  docRevision: number
  docFingerprint: string
  error?: { code: string; message: string }
}

interface JsonRpcResponse<T = unknown> {
  jsonrpc: '2.0'
  id: number | null
  result?: T
  error?: { code: number; message: string }
}

class LocalBridgeTestClient {
  private readonly socket: net.Socket
  private nextId = 1
  private buffer = Buffer.alloc(0)
  private readonly pending = new Map<
    number,
    { resolve: (value: unknown) => void; reject: (err: Error) => void }
  >()

  constructor(endpoint: string) {
    this.socket = net.createConnection({ path: endpoint })
    this.socket.on('data', (chunk: Buffer | string) => {
      const next = typeof chunk === 'string' ? Buffer.from(chunk, 'utf8') : chunk
      this.buffer = Buffer.concat([this.buffer, next])
      while (true) {
        const nl = this.buffer.indexOf(0x0a)
        if (nl === -1) break
        const line = this.buffer.subarray(0, nl).toString('utf8').trim()
        this.buffer = this.buffer.subarray(nl + 1)
        if (!line) continue
        const frame = JSON.parse(line) as JsonRpcResponse
        if (typeof frame.id === 'number') {
          const entry = this.pending.get(frame.id)
          if (!entry) continue
          this.pending.delete(frame.id)
          if (frame.error) {
            entry.reject(new Error(`RPC error ${frame.error.code}: ${frame.error.message}`))
          } else {
            entry.resolve(frame.result)
          }
        }
      }
    })
    this.socket.on('close', () => {
      for (const [, entry] of this.pending) {
        entry.reject(new Error('Bridge socket closed'))
      }
      this.pending.clear()
    })
    this.socket.on('error', (err) => {
      for (const [, entry] of this.pending) {
        entry.reject(err)
      }
      this.pending.clear()
    })
  }

  async waitConnected(): Promise<void> {
    if (this.socket.readyState === 'open') return
    await new Promise<void>((resolve, reject) => {
      this.socket.once('connect', () => resolve())
      this.socket.once('error', reject)
    })
  }

  call<T = unknown>(method: string, params: Record<string, unknown> = {}): Promise<T> {
    const id = this.nextId++
    return new Promise<T>((resolve, reject) => {
      this.pending.set(id, {
        resolve: (value) => resolve(value as T),
        reject
      })
      this.socket.write(`${JSON.stringify({ jsonrpc: '2.0', id, method, params })}\n`)
    })
  }

  close(): void {
    this.socket.end()
    this.socket.destroy()
  }
}

async function waitForLockFile(lockPath: string, timeoutMs = 15_000): Promise<BridgeLockFile> {
  const deadline = Date.now() + timeoutMs
  let lastError: unknown = null
  while (Date.now() < deadline) {
    try {
      const raw = await readFile(lockPath, 'utf8')
      const parsed = JSON.parse(raw) as BridgeLockFile
      if (parsed && typeof parsed.endpoint === 'string' && typeof parsed.token === 'string') {
        return parsed
      }
    } catch (err) {
      lastError = err
    }
    await new Promise((resolve) => setTimeout(resolve, 100))
  }
  throw new Error(`Timed out waiting for bridge.lock.json at ${lockPath}: ${String(lastError)}`)
}

test.describe('AI Bridge Live Tab E2E smoke (Inkivaya)', () => {
  test.skip(process.env.INKIVA_KERNEL !== 'inkivaya', 'Requires INKIVA_KERNEL=inkivaya')

  test('authenticates over 0600 local socket, reads live-editor, stages without polluting disk, and resolves via human-ui IPC', async() => {
    // Canonicalize macOS /var -> /private/var symlink because workspaceScope.ts checks lexical containment against realpath(workspace)
    const workspaceDir = await realpath(await mkdtemp(path.join(os.tmpdir(), 'inkiva-bridge-ws-')))
    const userDataDir = await realpath(await mkdtemp(path.join(os.tmpdir(), 'inkiva-bridge-ud-')))
    const docPath = path.join(workspaceDir, 'note.md')
    const initialMarkdown = '# Bridge Smoke\n\nLive body paragraph.\n'
    await writeFile(docPath, initialMarkdown, 'utf8')

    let client: LocalBridgeTestClient | null = null
    let app: Awaited<ReturnType<typeof launchElectron>>['app'] | null = null

    try {
      const launched = await launchElectron([workspaceDir], {
        userDataDir,
        suppressErrorDialog: true
      })
      app = launched.app
      const { page } = launched

      await waitForWorkspaceReady(page)
      await showSidebarPanel(app, page, 'files')
      const fileEntry = page.locator('.side-bar .tree-view').getByRole('button', { name: /note\.md/ }).first()
      await expect(fileEntry).toBeVisible({ timeout: 10_000 })
      await fileEntry.click()
      await waitForEditor(page, 20_000)
      expect(await isInkivayaActive(page)).toBe(true)

      const lockPath = path.join(userDataDir, 'bridge.lock.json')
      const lock = await waitForLockFile(lockPath)

      if (process.platform !== 'win32') {
        expect((await stat(lockPath)).mode & 0o777).toBe(0o600)
        if (lock.transport === 'unix') {
          expect((await stat(lock.endpoint)).mode & 0o777).toBe(0o600)
        }
      }

      client = new LocalBridgeTestClient(lock.endpoint)
      await client.waitConnected()
      const auth = await client.call<{ ok: boolean; protocolVersion: string }>('bridge/auth', {
        token: lock.token
      })
      expect(auth.ok).toBe(true)

      // Poll until the live editor tab is registered and visible to BridgeService.
      let outline: OutlineResponse | null = null
      let lastOutlineErr = ''
      await expect
        .poll(
          async() => {
            try {
              const res = await client!.call<OutlineResponse>('bridge/getOutline', {
                path: docPath
              })
              outline = res
              return res.source
            } catch (err) {
              lastOutlineErr = err instanceof Error ? err.message : String(err)
              return `error:${lastOutlineErr}`
            }
          },
          { timeout: 10_000, intervals: [150, 250, 500] }
        )
        .toBe('live-editor')

      expect(outline).not.toBeNull()
      const liveOutline = outline as unknown as OutlineResponse
      expect(liveOutline.sections.length).toBeGreaterThan(0)
      const targetSection = liveOutline.sections[0]
      expect(targetSection.headingPath).toContain('Bridge Smoke')

      const section = await client.call<ReadSectionResponse>('bridge/readSection', {
        path: docPath,
        headingPath: targetSection.headingPath,
        includeBlocks: true
      })
      expect(section.source).toBe('live-editor')
      const sectionText = JSON.stringify(section)
      expect(sectionText).toContain('Live body paragraph.')

      // Stage write must return proposalId and never modify the .md file on disk.
      const staged = await client.call<WriteResult>('bridge/executeWrite', {
        protocolVersion: lock.protocolVersion,
        requestId: 'e2e-stage-1',
        docPath,
        actor: { kind: 'mcp-client', id: 'e2e-smoke' },
        mode: 'stage',
        baseDocRevision: liveOutline.docRevision,
        baseDocFingerprint: liveOutline.docFingerprint,
        op: {
          kind: 'insert_after_heading',
          headingPath: targetSection.headingPath,
          headingFingerprint: targetSection.headingFingerprint,
          position: 'end',
          markdown: 'Staged by E2E smoke.'
        }
      })
      expect(staged.status).toBe('staged')
      expect(staged.proposalId).toBeTruthy()
      const proposalId = staged.proposalId as string

      // Verify main-process StagingProposalStore mirrors the Live Tab proposal.
      const proposalsViaBridge = await client.call<ProposalSummary[]>('bridge/listProposals', {
        path: docPath
      })
      expect(proposalsViaBridge.some((p) => p.proposalId === proposalId)).toBe(true)

      const proposalsViaHumanUi = await page.evaluate(
        async(targetPath: string) => {
          const bridge = (
            window as unknown as { aiBridge?: { listProposals: (p?: string) => Promise<ProposalSummary[]> } }
          ).aiBridge
          if (!bridge) throw new Error('window.aiBridge is unavailable')
          return bridge.listProposals(targetPath)
        },
        docPath
      )
      expect(proposalsViaHumanUi.some((p) => p.proposalId === proposalId)).toBe(true)

      // Disk file must remain untouched (zero .md pollution).
      expect(await readFile(docPath, 'utf8')).toBe(initialMarkdown)

      // Resolve via controlled human-ui IPC channel and verify store state sync.
      const resolved = await page.evaluate(
        async(payload: {
          requestId: string
          docPath: string
          proposalId: string
          decision: 'reject'
          baseDocRevision: number
          baseDocFingerprint: string
        }) => {
          const bridge = (
            window as unknown as {
              aiBridge?: { resolveProposal: (p: typeof payload) => Promise<WriteResult> }
            }
          ).aiBridge
          if (!bridge) throw new Error('window.aiBridge is unavailable')
          return bridge.resolveProposal(payload)
        },
        {
          requestId: 'e2e-resolve-1',
          docPath,
          proposalId,
          decision: 'reject' as const,
          baseDocRevision: liveOutline.docRevision,
          baseDocFingerprint: liveOutline.docFingerprint
        }
      )
      expect(resolved.status).toBe('rejected')
      expect(resolved.error).toBeUndefined()

      const proposalsAfterResolve = await client.call<ProposalSummary[]>('bridge/listProposals', {
        path: docPath
      })
      const afterEntry = proposalsAfterResolve.find((p) => p.proposalId === proposalId)
      expect(afterEntry?.status).toBe('rejected')

      // Disk file still untouched after reject.
      expect(await readFile(docPath, 'utf8')).toBe(initialMarkdown)
    } finally {
      client?.close()
      if (app) {
        await app.close()
      }
      await rm(workspaceDir, { recursive: true, force: true })
      await rm(userDataDir, { recursive: true, force: true })
    }
  })
})
