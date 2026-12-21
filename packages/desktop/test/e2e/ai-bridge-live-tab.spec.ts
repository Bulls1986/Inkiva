import { mkdtemp, readFile, rm, stat, writeFile } from 'node:fs/promises'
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
  test.skip(process.env.INKIVA_KERNEL === 'muya', 'Not applicable on legacy INKIVA_KERNEL=muya fallback')

  test('authenticates over 0600 local socket, reads live-editor, stages without polluting disk, and resolves via human-ui IPC', async() => {
    const workspaceDir = await mkdtemp(path.join(os.tmpdir(), 'inkiva-bridge-ws-'))
    const userDataDir = await mkdtemp(path.join(os.tmpdir(), 'inkiva-bridge-ud-'))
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

  test('Redline 4: keeps human typing and immediate AI write in separate UndoGroups', async() => {
    const workspaceDir = await mkdtemp(path.join(os.tmpdir(), 'inkiva-bridge-undo-ws-'))
    const userDataDir = await mkdtemp(path.join(os.tmpdir(), 'inkiva-bridge-undo-ud-'))
    const docPath = path.join(workspaceDir, 'undo-isolation.md')
    const initialMarkdown = [
      '# Human Section',
      '',
      'Initial human line.',
      '',
      '# AI Section',
      '',
      'Initial AI line.',
      ''
    ].join('\n')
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
      const fileEntry = page.locator('.side-bar .tree-view').getByRole('button', { name: /undo-isolation\.md/ }).first()
      await expect(fileEntry).toBeVisible({ timeout: 10_000 })
      await fileEntry.click()
      await waitForEditor(page, 20_000)
      expect(await isInkivayaActive(page)).toBe(true)

      const lockPath = path.join(userDataDir, 'bridge.lock.json')
      const lock = await waitForLockFile(lockPath)
      client = new LocalBridgeTestClient(lock.endpoint)
      await client.waitConnected()
      const auth = await client.call<{ ok: boolean }>('bridge/auth', { token: lock.token })
      expect(auth.ok).toBe(true)

      let outline: OutlineResponse | null = null
      await expect
        .poll(
          async() => {
            try {
              const res = await client!.call<OutlineResponse>('bridge/getOutline', { path: docPath })
              outline = res
              return res.source
            } catch {
              return 'pending'
            }
          },
          { timeout: 10_000, intervals: [150, 250, 500] }
        )
        .toBe('live-editor')

      expect((outline as unknown as OutlineResponse).sections.length).toBeGreaterThanOrEqual(2)

      // 1. Human types in the first section body paragraph.
      const humanPara = page.locator('.editor-component [data-block-index="2"]').first()
      await humanPara.click()
      await page.keyboard.press('End')
      const tBeforeType = Date.now()
      await page.keyboard.type(' +HUMAN')
      const tAfterType = Date.now()

      const afterHumanOutline = await client.call<OutlineResponse>('bridge/getOutline', { path: docPath })
      const aiSection = afterHumanOutline.sections.find((s) => s.headingPath.includes('AI Section'))
      expect(aiSection).toBeDefined()

      // 2. WITHOUT waiting for the 600ms coalescing window, immediately send an AI apply write.
      const immediateWrite = await client.call<WriteResult>('bridge/executeWrite', {
        protocolVersion: lock.protocolVersion,
        requestId: 'redline4-immediate-apply',
        docPath,
        actor: { kind: 'mcp-client', id: 'redline4-e2e' },
        mode: 'apply',
        baseDocRevision: afterHumanOutline.docRevision,
        baseDocFingerprint: afterHumanOutline.docFingerprint,
        op: {
          kind: 'replace_section',
          headingPath: aiSection!.headingPath,
          headingFingerprint: aiSection!.headingFingerprint,
          markdown: 'AI updated line.'
        }
      })
      const elapsedAfterHumanMs = Date.now() - tAfterType
      expect(elapsedAfterHumanMs).toBeLessThan(600)
      expect(tAfterType - tBeforeType).toBeGreaterThanOrEqual(0)

      // Inside the 1500ms active-typing window, Bridge degrades mode:'apply' to staged.
      expect(immediateWrite.status).toBe('staged')
      expect(immediateWrite.degradedReason).toBe('ACTIVE_TYPING_WINDOW')
      expect(immediateWrite.proposalId).toBeTruthy()
      const proposalId = immediateWrite.proposalId as string

      // Verify human edit is intact and AI text has NOT silently landed yet.
      const beforeAcceptHuman = await client.call<ReadSectionResponse>('bridge/readSection', {
        path: docPath,
        headingPath: ['Human Section']
      })
      const beforeAcceptAi = await client.call<ReadSectionResponse>('bridge/readSection', {
        path: docPath,
        headingPath: ['AI Section']
      })
      expect(JSON.stringify(beforeAcceptHuman)).toContain('+HUMAN')
      expect(JSON.stringify(beforeAcceptAi)).not.toContain('AI updated line.')

      // M4 Task #8: Trusted human-ui explicit Accept MUST succeed immediately without waiting
      // for the 1500ms active-typing window to expire, while external AI apply stayed guarded above.
      const acceptStartMs = Date.now()
      const accepted = await page.evaluate(
        async(payload: {
          requestId: string
          docPath: string
          proposalId: string
          decision: 'accept'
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
          requestId: 'redline4-accept',
          docPath,
          proposalId,
          decision: 'accept' as const,
          baseDocRevision: afterHumanOutline.docRevision,
          baseDocFingerprint: afterHumanOutline.docFingerprint
        }
      )
      expect(accepted.status).toBe('applied')
      expect(acceptStartMs - tAfterType).toBeLessThan(1_500)

      const readBoth = async(): Promise<{ human: string; ai: string }> => {
        const [h, a] = await Promise.all([
          client!.call<ReadSectionResponse>('bridge/readSection', {
            path: docPath,
            headingPath: ['Human Section']
          }),
          client!.call<ReadSectionResponse>('bridge/readSection', {
            path: docPath,
            headingPath: ['AI Section']
          })
        ])
        return { human: JSON.stringify(h), ai: JSON.stringify(a) }
      }

      const sendEditAction = async(action: 'undo' | 'redo'): Promise<void> => {
        await app!.evaluate(({ BrowserWindow }, act) => {
          BrowserWindow.getAllWindows()[0]?.webContents.send('mt::editor-edit-action', act)
        }, action)
        await page.waitForTimeout(120)
      }

      const appliedState = await readBoth()
      expect(appliedState.human).toContain('+HUMAN')
      expect(appliedState.ai).toContain('AI updated line.')

      // 3. First Undo reverts ONLY AI edit and strictly preserves human input.
      await sendEditAction('undo')
      const afterUndo1 = await readBoth()
      expect(afterUndo1.ai).not.toContain('AI updated line.')
      expect(afterUndo1.ai).toContain('Initial AI line.')
      expect(afterUndo1.human).toContain('+HUMAN')

      // 4. Redo restores ONLY AI edit.
      await sendEditAction('redo')
      const afterRedo = await readBoth()
      expect(afterRedo.ai).toContain('AI updated line.')
      expect(afterRedo.human).toContain('+HUMAN')

      // 5. Undo AI again, then second Undo reverts human input.
      await sendEditAction('undo')
      const afterUndoAiAgain = await readBoth()
      expect(afterUndoAiAgain.ai).not.toContain('AI updated line.')
      expect(afterUndoAiAgain.human).toContain('+HUMAN')

      await sendEditAction('undo')
      const afterUndo2 = await readBoth()
      expect(afterUndo2.human).not.toContain('+HUMAN')
      expect(afterUndo2.human).toContain('Initial human line.')

      // Disk file remains untouched prior to explicit save.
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
