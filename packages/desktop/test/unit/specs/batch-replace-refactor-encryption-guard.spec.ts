import { EventEmitter } from 'node:events'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

vi.mock('ced', () => ({ default: () => 'UTF-8' }))

const rgMocks = vi.hoisted(() => ({
  handlers: new Map<string, (...args: unknown[]) => unknown>(),
  listeners: new Map<string, (...args: unknown[]) => unknown>(),
  spawn: vi.fn()
}))

vi.mock('electron', () => ({
  app: { getPath: () => os.tmpdir() },
  ipcMain: {
    handle: (channel: string, listener: (...args: unknown[]) => unknown) =>
      rgMocks.handlers.set(channel, listener),
    on: (channel: string, listener: (...args: unknown[]) => unknown) =>
      rgMocks.listeners.set(channel, listener),
    emit: vi.fn()
  }
}))
vi.mock('child_process', () => ({ default: { spawn: rgMocks.spawn }, spawn: rgMocks.spawn }))
vi.mock('@vscode/ripgrep', () => ({ rgPath: '/fake/rg' }))
vi.mock('electron-log', () => ({ default: { warn: vi.fn(), error: vi.fn(), info: vi.fn() } }))

import { BatchReplaceEngine } from 'main_renderer/batchReplace/batchReplaceEngine'
import { LocalHistoryService } from 'main_renderer/documentIntelligence/localHistoryService'
import { encryptDocumentEnvelope } from 'main_renderer/encryption/documentEncryption'
import { documentEncryptionSessions } from 'main_renderer/encryption/encryptionSessionStore'
import { LinkRefactorService } from 'main_renderer/linkRefactor/linkRefactorService'
import { AssetsRenameService } from 'main_renderer/assetsRename/assetsRenameService'
import { executeBatchRefactor } from 'main_renderer/workspaceExt/batchRefactorService'
import { registerRipgrepHandlers } from 'main_renderer/ipc/ripgrep'

const tempDirs: string[] = []
const makeTempDir = (prefix: string): string => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), prefix))
  tempDirs.push(dir)
  return dir
}

beforeEach(() => {
  documentEncryptionSessions.clearAll()
  rgMocks.handlers.clear()
  rgMocks.listeners.clear()
  rgMocks.spawn.mockReset()
})

afterEach(() => {
  documentEncryptionSessions.clearAll()
  for (const dir of tempDirs.splice(0)) {
    fs.rmSync(dir, { recursive: true, force: true })
  }
})

describe('P0-1: BatchReplaceEngine explicit encryption guard', () => {
  it('skips encrypted envelope and encrypted-session paths during preview and never overwrites them when snapshots are disabled', async() => {
    const root = makeTempDir('inkiva-br-enc-')
    const histDir = makeTempDir('inkiva-br-hist-')
    const plainFile = path.join(root, 'plain.md')
    const encFile = path.join(root, 'secret.md')
    const sessionFile = path.join(root, 'unlocked-path.md')

    const { envelope } = await encryptDocumentEnvelope('# Top Secret', 'pw-br-1')
    fs.writeFileSync(plainFile, 'INKIVA plain note\n', 'utf8')
    fs.writeFileSync(encFile, envelope, 'utf8')
    fs.writeFileSync(sessionFile, 'INKIVA unlocked note\n', 'utf8')
    documentEncryptionSessions.markEncryptedPath(sessionFile)

    const engine = new BatchReplaceEngine({
      localHistory: new LocalHistoryService({ rootPath: histDir })
    })

    const preview = await engine.preview({
      rootPath: root,
      options: { query: 'INKIVA', replacement: 'REPLACED', isCaseSensitive: true }
    })

    expect(preview.files.map((f) => path.basename(f.filePath))).toEqual(['plain.md'])
    expect(preview.skippedScanFiles).toBeGreaterThanOrEqual(2)

    const applyResult = await engine.apply({
      planId: preview.planId,
      createProtectionSnapshots: false
    })
    expect(applyResult.updatedDiskCount).toBe(1)
    expect(fs.readFileSync(encFile, 'utf8')).toBe(envelope)
    expect(fs.readFileSync(plainFile, 'utf8')).toBe('REPLACED plain note\n')
    expect(fs.readFileSync(sessionFile, 'utf8')).toBe('INKIVA unlocked note\n')
  })
})

describe('P1-3: batchRefactorService frontmatter key $ replacement safety', () => {
  it('preserves $$, $&, and $1 literally when renaming a frontmatter key', async() => {
    const root = makeTempDir('inkiva-bf-dollar-')
    const snapDir = makeTempDir('inkiva-bf-snap-')
    const docPath = path.join(root, 'doc.md')
    fs.writeFileSync(docPath, '---\noldKey: 100\n---\n\nBody\n', 'utf8')

    const res = await executeBatchRefactor({
      workspaceRoot: root,
      snapshotBaseDir: snapDir,
      rules: [{ kind: 'frontmatter-rename-key', fromKey: 'oldKey', toKey: 'price_$$_$&_$1' }]
    })

    expect(res.ok).toBe(true)
    expect(res.modifiedFiles).toHaveLength(1)
    const updated = fs.readFileSync(docPath, 'utf8')
    expect(updated).toContain('\nprice_$$_$&_$1: 100\n')
  })
})

describe('P1-4: LinkRefactorService and AssetsRenameService explicit encryption guards', () => {
  it('skips encrypted files in LinkRefactorService inspect and apply even with a permissive snapshot stub', async() => {
    const root = makeTempDir('inkiva-lr-enc-')
    const oldTarget = path.join(root, 'old.md')
    const newTarget = path.join(root, 'new.md')
    const plainDoc = path.join(root, 'ref.md')
    const encDoc = path.join(root, 'secret-ref.md')
    const markedDoc = path.join(root, 'marked-ref.md')

    const { envelope } = await encryptDocumentEnvelope('See [old](./old.md)', 'pw-lr-1')
    fs.writeFileSync(newTarget, '# New\n', 'utf8')
    fs.writeFileSync(plainDoc, 'See [old](./old.md)\n', 'utf8')
    fs.writeFileSync(encDoc, `${envelope}\n[fake](./old.md)\n`, 'utf8')
    fs.writeFileSync(markedDoc, 'See [old](./old.md)\n', 'utf8')
    documentEncryptionSessions.markEncryptedPath(markedDoc)

    const service = new LinkRefactorService({
      createSnapshot: vi.fn(async() => ({
        id: 'snap-1',
        filePath: '',
        createdAt: Date.now(),
        reason: 'before-external-change' as const,
        size: 1,
        encoding: 'utf8',
        isBom: false,
        lineEnding: 'lf' as const
      }))
    })

    const inspected = await service.inspect({
      workspaceRoot: root,
      fromPath: oldTarget,
      toPath: newTarget,
      pathKind: 'file'
    })
    expect(inspected.files.map((f) => path.basename(f.filePath))).toEqual(['ref.md'])

    const applied = await service.apply({
      workspaceRoot: root,
      fromPath: oldTarget,
      toPath: newTarget,
      pathKind: 'file',
      selectedFilePaths: [plainDoc, encDoc, markedDoc]
    })
    expect(applied.updatedFiles.map((f) => path.basename(f.filePath))).toEqual(['ref.md'])
    expect(fs.readFileSync(encDoc, 'utf8')).toContain('[fake](./old.md)')
    expect(fs.readFileSync(markedDoc, 'utf8')).toBe('See [old](./old.md)\n')
  })

  it('skips rewriting encrypted documents on disk in AssetsRenameService.execute', async() => {
    const root = makeTempDir('inkiva-ar-enc-')
    const fromPath = path.join(root, 'secret.md')
    const toPath = path.join(root, 'secret-renamed.md')
    const oldAssetsDir = path.join(root, 'secret.assets')
    fs.mkdirSync(oldAssetsDir)
    fs.writeFileSync(path.join(oldAssetsDir, 'a.png'), 'png')
    const { envelope } = await encryptDocumentEnvelope('![a](./secret.assets/a.png)', 'pw-ar-1')
    const envelopeWithFakeLink = `${envelope}\n![a](./secret.assets/a.png)\n`
    fs.writeFileSync(fromPath, envelopeWithFakeLink, 'utf8')

    const writeTextFile = vi.fn(async(target: string, content: string) => {
      fs.writeFileSync(target, content, 'utf8')
    })
    const service = new AssetsRenameService({
      probeOpenTabs: async() => ({ ok: true, tabs: [] }),
      writeTextFile
    })

    const res = await service.execute({
      fromPath,
      toPath,
      rootPath: root,
      renameAssetsDir: true
    })

    expect(res.ok).toBe(true)
    expect(writeTextFile).not.toHaveBeenCalled()
    expect(fs.readFileSync(toPath, 'utf8')).toBe(envelopeWithFakeLink)
  })
})

describe('P2-10: ripgrep getPositionFromColumn bounds guard', () => {
  it('does not throw TypeError when a submatch column exceeds lines length', async() => {
    class FakeStream extends EventEmitter {
      pause = vi.fn()
      resume = vi.fn()
      destroy = vi.fn()
    }
    class FakeChild extends EventEmitter {
      stdout = new FakeStream()
      stderr = new FakeStream()
      kill = vi.fn()
    }
    const child = new FakeChild()
    rgMocks.spawn.mockReturnValueOnce(child)

    registerRipgrepHandlers()
    const startHandler = rgMocks.handlers.get('mt::rg::start')
    expect(startHandler).toBeTypeOf('function')

    const messages: Array<{ channel: string; payload: unknown }> = []
    const sender = {
      isDestroyed: () => false,
      once: vi.fn(),
      removeListener: vi.fn(),
      send: vi.fn((channel: string, payload: unknown) => {
        messages.push({ channel, payload })
      })
    }

    const donePromise = new Promise<void>((resolve, reject) => {
      const origSend = sender.send
      sender.send = vi.fn((channel: string, payload: unknown) => {
        origSend(channel, payload)
        if (channel === 'mt::rg::match') {
          const batchId = (payload as { batchId?: number }).batchId
          const ackHandler = rgMocks.listeners.get('mt::rg::ack')
          queueMicrotask(() => ackHandler?.({ sender }, 'oob-col-test', batchId))
        }
        if (channel === 'mt::rg::done') resolve()
        if (channel === 'mt::rg::error') reject(new Error(JSON.stringify(payload)))
      })
    })

    expect(() =>
      startHandler?.(
        { sender },
        {
          searchId: 'oob-col-test',
          mode: 'text',
          directories: ['/tmp'],
          pattern: 'x',
          options: {}
        }
      )
    ).not.toThrow()

    const oobLine =
      [
        JSON.stringify({ type: 'begin', data: { path: { text: '/tmp/a.md' } } }),
        JSON.stringify({
          type: 'match',
          data: {
            lines: { text: 'short\n' },
            submatches: [{ start: 0, end: 999, match: { text: 'short' } }],
            line_number: 1,
            path: { text: '/tmp/a.md' }
          }
        }),
        JSON.stringify({ type: 'end', data: { path: { text: '/tmp/a.md' } } })
      ].join('\n') + '\n'

    expect(() => {
      child.stdout.emit('data', oobLine)
      child.stdout.emit('end')
      child.emit('close', 0)
    }).not.toThrow()

    await donePromise
    expect(messages.some((m) => m.channel === 'mt::rg::match')).toBe(true)
  })
})

describe('Cross-batch: EncryptedDocumentSessionStore directory movePath & windowManager wiring', () => {
  it('remaps descendant encryptedPaths and active session pathnames when moving a directory', async() => {
    const oldDir = path.resolve('/tmp/vault/old-dir')
    const siblingDir = path.resolve('/tmp/vault/old-dir-sibling')
    const newDir = path.resolve('/tmp/vault/new-dir')
    const oldFile = path.join(oldDir, 'nested', 'secret.md')
    const oldLocked = path.join(oldDir, 'locked.md')
    const siblingFile = path.join(siblingDir, 'keep.md')

    const { derivedKey, salt, scrypt } = await encryptDocumentEnvelope('# Secret', 'pw-dir-1')
    documentEncryptionSessions.setSession({
      tabId: 'tab-dir-1',
      windowId: 1,
      pathname: oldFile,
      derivedKey,
      salt,
      scrypt
    })
    documentEncryptionSessions.markEncryptedPath(oldLocked)
    documentEncryptionSessions.markEncryptedPath(siblingFile)

    const moved = (
      documentEncryptionSessions as unknown as {
        movePath: (from: string, to: string, isDirectory?: boolean) => boolean
      }
    ).movePath(oldDir, newDir, true)

    expect(moved).toBe(true)
    expect(documentEncryptionSessions.getSession('tab-dir-1')?.pathname).toBe(
      path.join(newDir, 'nested', 'secret.md')
    )
    expect(documentEncryptionSessions.isEncryptedPath(oldFile)).toBe(false)
    expect(documentEncryptionSessions.isEncryptedPath(path.join(newDir, 'nested', 'secret.md'))).toBe(true)
    expect(documentEncryptionSessions.isEncryptedPath(oldLocked)).toBe(false)
    expect(documentEncryptionSessions.isEncryptedPath(path.join(newDir, 'locked.md'))).toBe(true)
    expect(documentEncryptionSessions.isEncryptedPath(siblingFile)).toBe(true)
  })

  it('calls documentEncryptionSessions.movePath inside mt::window-change-file-path in windowManager.ts', () => {
    const wmPath = path.resolve(__dirname, '../../../src/main/app/windowManager.ts')
    const wmSrc = fs.readFileSync(wmPath, 'utf8')
    const blockStart = wmSrc.indexOf("'mt::window-change-file-path'")
    const blockEnd = wmSrc.indexOf("'mt::window-closed-tabs-state'")
    expect(blockStart).toBeGreaterThan(-1)
    expect(blockEnd).toBeGreaterThan(blockStart)
    const block = wmSrc.slice(blockStart, blockEnd)
    expect(block).toContain(
      "documentEncryptionSessions.movePath(payload.src, payload.dest, payload.pathKind === 'directory')"
    )
  })
})
