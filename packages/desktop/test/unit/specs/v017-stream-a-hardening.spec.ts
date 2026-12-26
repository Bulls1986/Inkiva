import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { EventEmitter } from 'node:events'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { createPinia, setActivePinia } from 'pinia'

vi.mock('electron', () => ({
  app: {
    getPath: vi.fn(() => os.tmpdir()),
    on: vi.fn()
  },
  BrowserWindow: { fromWebContents: vi.fn(() => null) },
  dialog: {
    showSaveDialog: vi.fn(),
    showOpenDialog: vi.fn(async() => ({ canceled: true, filePaths: [] })),
    showMessageBox: vi.fn()
  },
  shell: { openPath: vi.fn(), openExternal: vi.fn() },
  ipcMain: { handle: vi.fn(), on: vi.fn() }
}))
import {
  AI_BRIDGE_PROTOCOL_VERSION,
  computeDocFingerprint,
  type StructuredWriteEnvelope
} from '@inkiva/inkivaya/headless'
import {
  BridgeWorkspaceScope,
  PerFileMutex,
  StagingProposalStore,
  createDualStateDispatcher,
  type LiveTabRouter
} from 'main_renderer/bridge'
import { MAX_DOC_BYTES } from 'main_renderer/bridge/workspaceScope'
import { encryptDocumentEnvelope } from 'main_renderer/encryption/documentEncryption'
import { documentEncryptionSessions } from 'main_renderer/encryption/encryptionSessionStore'
import {
  deriveScratchDraftFilename,
  writeScratchDraftFile
} from 'main_renderer/session/hotExitScratch'
import { decodeHtmlEntities } from 'main_renderer/webClipper/webClipperService'
import {
  fetchWithValidatedRedirects,
  inspectDeltaZipEntries
} from 'main_renderer/update/MacDeltaUpdater'
import { checkWithLanguageTool } from 'main_renderer/languagetool/languagetoolClient'
import { BatchExportService } from 'main_renderer/batchExport/batchExportService'
import { MediaDimensionCache } from 'main_renderer/media/mediaDimensionCache'
import {
  captureLongPng,
  estimateLongPngDimensions,
  type IsolatedCaptureWindow
} from 'main_renderer/imageExport/longImageExportService'
import { formatEncryptedEnvelope } from '@shared/encryption/documentEncryptionFormat'
import keybindingsDarwin from 'main_renderer/keyboard/keybindingsDarwin'
import keybindingsWindows from 'main_renderer/keyboard/keybindingsWindows'
import keybindingsLinux from 'main_renderer/keyboard/keybindingsLinux'
import { usePreferencesStore } from '@/store/preferences'
import { useEditorStore } from '@/store/editor'
import { documentRevisionSnapshots } from '@/services/documentRevisionSnapshot'

const tmpDirs: string[] = []
const makeTmp = (prefix = 'inkiva-v017-a-'): string => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), prefix))
  tmpDirs.push(dir)
  return dir
}

const makeEnvelope = (
  docPath: string,
  markdown = '# Note',
  requestId = 'req-1'
): StructuredWriteEnvelope => ({
  protocolVersion: AI_BRIDGE_PROTOCOL_VERSION,
  requestId,
  docPath,
  actor: { kind: 'mcp-client', id: 'agent-1' },
  mode: 'apply',
  baseDocRevision: 0,
  baseDocFingerprint: computeDocFingerprint(markdown),
  op: {
    kind: 'insert_blocks',
    anchor: null,
    position: 'after',
    markdown: 'New line'
  }
})

afterEach(() => {
  documentEncryptionSessions.clearAll()
  vi.useRealTimers()
  vi.restoreAllMocks()
  while (tmpDirs.length > 0) {
    fs.rmSync(tmpDirs.pop()!, { recursive: true, force: true })
  }
})

describe('v0.17 Stream A hardening TDD suite', () => {
  it('P0 #1: ipc/encryption.ts clears encryption sessions on will-quit, not before-quit', async() => {
    const appOn = new Map<string, Array<() => void>>()
    vi.doMock('electron', () => ({
      app: {
        on: vi.fn((event: string, cb: () => void) => {
          const list = appOn.get(event) ?? []
          list.push(cb)
          appOn.set(event, list)
        })
      },
      BrowserWindow: { fromWebContents: vi.fn(() => null) },
      dialog: { showSaveDialog: vi.fn(), showMessageBox: vi.fn() },
      ipcMain: { handle: vi.fn(), on: vi.fn() }
    }))
    vi.doMock('ced', () => ({ default: () => 'UTF-8' }))

    const { registerEncryptionHandlers } = await import('main_renderer/ipc/encryption')
    const { documentEncryptionSessions: mockedSessions } = await import(
      'main_renderer/encryption/encryptionSessionStore'
    )
    registerEncryptionHandlers()

    expect(appOn.has('before-quit')).toBe(false)
    const willQuitHandlers = appOn.get('will-quit') ?? []
    expect(willQuitHandlers.length).toBeGreaterThanOrEqual(1)

    const key = Buffer.alloc(32, 9)
    mockedSessions.setSession({
      windowId: 1,
      tabId: 't-quit',
      pathname: '/tmp/enc.md',
      derivedKey: key,
      salt: Buffer.alloc(16, 2),
      scrypt: { N: 16384, r: 8, p: 1, dkLen: 32 }
    })
    for (const handler of willQuitHandlers) handler()
    expect(mockedSessions.getSession('t-quit')).toBeUndefined()
    expect(key.every((b) => b === 0)).toBe(true)

    vi.doUnmock('electron')
    vi.doUnmock('ced')
  })

  it('P0 #2: bridgeDispatcher blocks live tab reads/writes/streams for encrypted documents', async() => {
    const dir = makeTmp()
    const secretPath = path.join(dir, 'secret.md')
    const { envelope: ciphertext } = await encryptDocumentEnvelope('# Top Secret', 'pw-live')
    fs.writeFileSync(secretPath, ciphertext, 'utf8')

    const liveGetOutline = vi.fn(async() => ({ path: 'secret.md', docRevision: 1, headings: [] }))
    const liveReadSection = vi.fn(async() => ({ path: 'secret.md', docRevision: 1, markdown: '# Top Secret' }))
    const liveExecuteWrite = vi.fn()
    const liveStreamStart = vi.fn()
    const liveRouter: LiveTabRouter = {
      hasLiveTab: () => true,
      getOutline: liveGetOutline as never,
      readSection: liveReadSection as never,
      executeWrite: liveExecuteWrite as never,
      streamStart: liveStreamStart as never
    }

    const dispatcher = createDualStateDispatcher({
      workspaceScope: new BridgeWorkspaceScope(() => [dir]),
      fileMutex: new PerFileMutex(),
      proposals: new StagingProposalStore(),
      liveTabRouter: liveRouter
    })

    await expect(dispatcher.getOutline({ path: 'secret.md' })).rejects.toThrow(/encrypted/i)
    await expect(
      dispatcher.readSection({ path: 'secret.md', headingPath: [] } as never)
    ).rejects.toThrow(/encrypted/i)
    const writeRes = await dispatcher.executeWrite(makeEnvelope('secret.md', '# Top Secret'))
    expect(writeRes.status).toBe('rejected')
    expect(writeRes.error?.code).toBe('DOCUMENT_READONLY')
    await expect(
      dispatcher.streamStart?.({
        streamSessionId: 's-live-enc',
        docPath: 'secret.md',
        actor: { kind: 'mcp-client', id: 'agent-1' },
        targetBlockId: 'b1'
      } as never)
    ).rejects.toThrow(/encrypted/i)

    expect(liveGetOutline).not.toHaveBeenCalled()
    expect(liveReadSection).not.toHaveBeenCalled()
    expect(liveExecuteWrite).not.toHaveBeenCalled()
    expect(liveStreamStart).not.toHaveBeenCalled()
  })

  it('P0 #2 + P1: bridgeDispatcher serializes streamStart concurrency and aborts live slot on STREAM_TOO_LARGE', async() => {
    const dir = makeTmp()
    const docPath = path.join(dir, 'doc.md')
    fs.writeFileSync(docPath, '# Hello\n', 'utf8')

    const streamAbort = vi.fn(async() => undefined)
    const liveRouter: LiveTabRouter = {
      hasLiveTab: () => true,
      getOutline: vi.fn(),
      readSection: vi.fn(),
      executeWrite: vi.fn(),
      streamStart: vi.fn(async() => undefined),
      streamChunk: vi.fn(async() => undefined),
      streamAbort
    }

    const dispatcher = createDualStateDispatcher({
      workspaceScope: new BridgeWorkspaceScope(() => [dir]),
      fileMutex: new PerFileMutex(),
      proposals: new StagingProposalStore(),
      liveTabRouter: liveRouter
    })

    await dispatcher.streamStart?.({
      streamSessionId: 's-big-live',
      docPath: 'doc.md',
      actor: { kind: 'mcp-client', id: 'agent-1' },
      targetBlockId: 'b1'
    } as never)

    await expect(
      dispatcher.streamChunk?.({
        streamSessionId: 's-big-live',
        seq: 1,
        deltaText: 'x'.repeat(MAX_DOC_BYTES + 1)
      } as never)
    ).rejects.toThrow(/STREAM_TOO_LARGE/)

    expect(streamAbort).toHaveBeenCalledWith(expect.any(String), {
      streamSessionId: 's-big-live',
      reason: 'stream_too_large'
    })
  })

  it('P0 #3 + #4: Hot Exit forces confirm for unsaved encrypted tabs and guards draft flush race', async() => {
    const listeners = new Map<string, (...args: unknown[]) => unknown>()
    const send = vi.fn()
    const invoke = vi.fn<(channel: string) => Promise<unknown>>((channel: string) => {
      if (channel === 'mt::session-v2::commit-manifest') return Promise.resolve({ version: 2, windowId: 'win-1', revision: 1 })
      if (channel === 'mt::session-v2::save-draft') return Promise.resolve({ status: 'committed', generation: 0, revision: 0 })
      if (channel === 'mt::session-v2::drain') return Promise.resolve({ manifestCommitted: true, committedIds: [], failedIds: [], timedOutIds: [], canceledIds: [] })
      return Promise.resolve(undefined)
    })
    ;(globalThis as unknown as { window: unknown }).window = {
      electron: {
        ipcRenderer: {
          on: vi.fn((channel: string, cb: (...args: unknown[]) => unknown) => {
            listeners.set(channel, cb)
            return () => listeners.delete(channel)
          }),
          send,
          invoke
        }
      },
      path: { dirname: (p: string) => path.dirname(p) },
      fileUtils: { isSamePathSync: (a: string, b: string) => a === b }
    }

    setActivePinia(createPinia())
    const prefs = usePreferencesStore()
    prefs.hotExitEnabled = true
    prefs.hotExitScratchDirectory = ''

    const editor = useEditorStore()
    editor.tabs = [
      {
        id: 'enc-dirty',
        filename: 'secret.md',
        pathname: '/tmp/secret.md',
        markdown: '# Secret edit',
        isSaved: false,
        isEncrypted: true
      } as never
    ]
    editor.LISTEN_FOR_CLOSE()
    listeners.get('mt::ask-for-close')?.()
    await new Promise((resolve) => setTimeout(resolve, 20))

    expect(send).toHaveBeenCalledWith('mt::close-window-confirm', expect.any(Array))
    expect(send).not.toHaveBeenCalledWith('mt::close-window')

    // Now test draft flush revision race: user types while flush IPC is in flight
    send.mockReset()
    invoke.mockReset()
    listeners.clear()

    let resolveFlush!: (v: unknown) => void
    invoke.mockImplementation((channel: string): Promise<unknown> => {
      if (channel === 'mt::session-v2::commit-manifest') return Promise.resolve({ version: 2, windowId: 'win-1', revision: 1 })
      if (channel === 'mt::session-v2::save-draft') return Promise.resolve({ status: 'committed', generation: 0, revision: 0 })
      if (channel === 'mt::session-v2::drain') return Promise.resolve({ manifestCommitted: true, committedIds: [], failedIds: [], timedOutIds: [], canceledIds: [] })
      if (channel === 'mt::hot-exit-flush-untitled-drafts') {
        return new Promise<unknown>((resolve) => {
          resolveFlush = resolve
        })
      }
      return Promise.resolve(undefined)
    })

    setActivePinia(createPinia())
    const prefs2 = usePreferencesStore()
    prefs2.hotExitEnabled = true
    prefs2.hotExitScratchDirectory = '/tmp/scratch'

    const editor2 = useEditorStore()
    editor2.tabs = [
      {
        id: 'draft-race',
        filename: 'Untitled-1',
        pathname: '',
        markdown: '# Initial',
        isSaved: false
      } as never
    ]
    const initialRev = documentRevisionSnapshots.advanceContentRevision('draft-race')
    documentRevisionSnapshots.seedMarkdown('draft-race', initialRev, '# Initial')

    editor2.LISTEN_FOR_CLOSE()
    listeners.get('mt::ask-for-close')?.()
    await new Promise((resolve) => setTimeout(resolve, 15))

    // Simulate user typing during async draft flush
    const newerRev = documentRevisionSnapshots.advanceContentRevision('draft-race')
    documentRevisionSnapshots.seedMarkdown('draft-race', newerRev, '# Initial + new text')
    resolveFlush({
      saved: [
        {
          id: 'draft-race',
          pathname: '/tmp/scratch/20261224-120000-Initial.md',
          filename: '20261224-120000-Initial.md'
        }
      ],
      skipped: [],
      errors: []
    })
    await new Promise((resolve) => setTimeout(resolve, 25))

    expect(editor2.tabs[0].isSaved).toBe(false)
    expect(editor2.tabs[0].pathname).toBe('')
    expect(send).toHaveBeenCalledWith('mt::close-window-confirm', expect.any(Array))
    expect(send).not.toHaveBeenCalledWith('mt::close-window')
    documentRevisionSnapshots.release('draft-race')
  })

  it('P1: Hot Exit falls back to confirm when scratch draft flush returns errors', async() => {
    const listeners = new Map<string, (...args: unknown[]) => unknown>()
    const send = vi.fn()
    const invoke = vi.fn((channel: string) => {
      if (channel === 'mt::session-v2::commit-manifest') return Promise.resolve({ version: 2, windowId: 'win-1', revision: 1 })
      if (channel === 'mt::session-v2::save-draft') return Promise.resolve({ status: 'committed', generation: 0, revision: 0 })
      if (channel === 'mt::session-v2::drain') return Promise.resolve({ manifestCommitted: true, committedIds: [], failedIds: [], timedOutIds: [], canceledIds: [] })
      if (channel === 'mt::hot-exit-flush-untitled-drafts') {
        return Promise.resolve({
          saved: [],
          skipped: [],
          errors: [{ id: 'draft-err', reason: 'not-writable', error: 'EACCES' }]
        })
      }
      return Promise.resolve(undefined)
    })
    ;(globalThis as unknown as { window: unknown }).window = {
      electron: {
        ipcRenderer: {
          on: vi.fn((channel: string, cb: (...args: unknown[]) => unknown) => {
            listeners.set(channel, cb)
            return () => listeners.delete(channel)
          }),
          send,
          invoke
        }
      },
      path: { dirname: (p: string) => path.dirname(p) },
      fileUtils: { isSamePathSync: (a: string, b: string) => a === b }
    }

    setActivePinia(createPinia())
    const prefs = usePreferencesStore()
    prefs.hotExitEnabled = true
    prefs.hotExitScratchDirectory = '/tmp/readonly-scratch'

    const editor = useEditorStore()
    editor.tabs = [
      {
        id: 'draft-err',
        filename: 'Untitled-1',
        pathname: '',
        markdown: '# Important draft',
        isSaved: false
      } as never
    ]
    editor.LISTEN_FOR_CLOSE()
    listeners.get('mt::ask-for-close')?.()
    await new Promise((resolve) => setTimeout(resolve, 25))

    expect(send).toHaveBeenCalledWith('mt::close-window-confirm', expect.any(Array))
    expect(send).not.toHaveBeenCalledWith('mt::close-window')
  })

  it('P1: main/app/index.ts enables restore pathway for folder/openLastFolder when hotExitEnabled', () => {
    const src = fs.readFileSync(
      path.resolve(__dirname, '../../../src/main/app/index.ts'),
      'utf8'
    )
    expect(src).toMatch(/startUpAction === 'folder'[\s\S]{0,200}isRestorePathway = true/)
    expect(src).toMatch(/startUpAction === 'openLastFolder'[\s\S]{0,200}isRestorePathway = true/)
  })

  it('P2: hotExitScratch skips YAML frontmatter, preserves Unicode code points, and survives >100 same-second collisions', async() => {
    const dir = makeTmp()
    const fixed = new Date(2026, 11, 24, 12, 0, 0)

    const fmName = deriveScratchDraftFilename('---\ntitle: Q4 Plan\n---\n\n# Real Heading\nBody', 'Untitled-1', fixed)
    expect(fmName).toBe('20261224-120000-Real-Heading.md')

    const emojiTitle = 'a'.repeat(47) + '🚀'
    const emojiName = deriveScratchDraftFilename(`# ${emojiTitle}\nBody`, 'Untitled-2', fixed)
    const lastSlugChar = emojiName.replace(/^20261224-120000-/, '').replace(/\.md$/, '').slice(-1).charCodeAt(0)
    expect(lastSlugChar >= 0xd800 && lastSlugChar <= 0xdbff).toBe(false)

    // Pre-create 105 colliding files for the exact same second
    fs.writeFileSync(path.join(dir, '20261224-120000-Same.md'), 'old', 'utf8')
    for (let i = 2; i <= 105; i++) {
      fs.writeFileSync(path.join(dir, `20261224-120000-Same-${i}.md`), 'old', 'utf8')
    }
    const res = await writeScratchDraftFile(
      dir,
      { id: 'c1', filename: 'Untitled', pathname: '', markdown: '# Same\nNew content' },
      { now: fixed }
    )
    expect(res.ok).toBe(true)
  })

  it('P1: webClipperService.decodeHtmlEntities does not throw RangeError on out-of-range code points', () => {
    expect(() => decodeHtmlEntities('&#9999999; &#x110000; &#xD800; &#65;')).not.toThrow()
    expect(decodeHtmlEntities('&#9999999; &#x110000; &#xD800; &#65;')).toBe(
      '&#9999999; &#x110000; &#xD800; A'
    )
  })

  it('P2: MacDeltaUpdater cancels redirect body, rejects duplicate/special zip entries', async() => {
    const cancel = vi.fn(async() => undefined)
    const fetchMock = vi
      .fn()
      .mockResolvedValueOnce({
        status: 302,
        url: 'https://example.com/a',
        headers: new Headers({ location: 'https://example.com/b' }),
        body: { cancel }
      })
      .mockResolvedValueOnce({
        status: 200,
        url: 'https://example.com/b',
        headers: new Headers()
      })

    await fetchWithValidatedRedirects(fetchMock as never, 'https://example.com/a', {
      assertAllowedDownloadUrl: (u) => new URL(u)
    })
    expect(cancel).toHaveBeenCalledTimes(1)

    // Build synthetic ZIP with duplicate central directory entry
    const makeZip = (names: string[], fileType = 0o100644, comment = Buffer.alloc(0)): Buffer => {
      const cdParts: Buffer[] = []
      for (const name of names) {
        const nameBuf = Buffer.from(name, 'utf8')
        const entry = Buffer.alloc(46 + nameBuf.length)
        entry.writeUInt32LE(0x02014b50, 0)
        entry.writeUInt16LE(nameBuf.length, 28)
        entry.writeUInt32LE((fileType << 16) >>> 0, 38)
        nameBuf.copy(entry, 46)
        cdParts.push(entry)
      }
      const cd = Buffer.concat(cdParts)
      const eocd = Buffer.alloc(22 + comment.length)
      eocd.writeUInt32LE(0x06054b50, 0)
      eocd.writeUInt16LE(names.length, 10)
      eocd.writeUInt32LE(cd.length, 12)
      eocd.writeUInt32LE(0, 16)
      eocd.writeUInt16LE(comment.length, 20)
      comment.copy(eocd, 22)
      return Buffer.concat([cd, eocd])
    }

    const dir = makeTmp()
    const dupZip = path.join(dir, 'dup.zip')
    fs.writeFileSync(dupZip, makeZip(['Inkiva.app/Contents/Info.plist', 'Inkiva.app/Contents/Info.plist']))
    await expect(inspectDeltaZipEntries(dupZip)).rejects.toThrow(/duplicate/i)

    const fifoZip = path.join(dir, 'fifo.zip')
    fs.writeFileSync(fifoZip, makeZip(['Inkiva.app/Contents/Info.plist'], 0o010644))
    await expect(inspectDeltaZipEntries(fifoZip)).rejects.toThrow(/disallowed|unsupported|special/i)

    const badCommentZip = path.join(dir, 'comment.zip')
    fs.writeFileSync(badCommentZip, Buffer.concat([makeZip(['Inkiva.app/Contents/Info.plist']), Buffer.from('junk')]))
    await expect(inspectDeltaZipEntries(badCommentZip)).rejects.toThrow(/comment|eocd|invalid/i)
  })

  it('P2: languagetoolClient cancels response body when rejecting 3xx redirect', async() => {
    const cancel = vi.fn(async() => undefined)
    const fetchMock = vi.fn(async() => ({
      status: 302,
      ok: false,
      headers: new Headers({ location: 'https://evil.example/api' }),
      body: { cancel }
    }))
    const res = await checkWithLanguageTool(
      { endpoint: 'http://127.0.0.1:8081/v2/check', language: 'en-US', text: 'hi' },
      { fetchImpl: fetchMock as never, blockRemoteImages: true }
    )
    expect(res.ok).toBe(false)
    expect(cancel).toHaveBeenCalledTimes(1)
  })

  it('P1: longImageExportService cleans temp HTML if createCaptureWindow throws and times out height measurement', async() => {
    const dir = makeTmp()
    const removed: string[] = []
    await expect(
      estimateLongPngDimensions(
        {
          tempDir: dir,
          writeSelfContainedHtml: async({ filePath, html }) => {
            fs.writeFileSync(filePath, html, 'utf8')
            return { filePath, embeddedLocalCount: 0, missingCount: 0, anomalies: [] }
          },
          removeFile: async(p) => {
            removed.push(p)
            fs.rmSync(p, { force: true })
          },
          createCaptureWindow: () => {
            throw new Error('window boom')
          }
        },
        {
          html: '<p>hi</p>',
          options: { widthPreset: 860, paddingPx: 24, dpr: 2, themeMode: 'light' }
        }
      )
    ).rejects.toThrow('window boom')
    expect(removed).toHaveLength(1)

    const hangingWin: IsolatedCaptureWindow = {
      loadFile: async() => undefined,
      attachDebugger: () => undefined,
      detachDebugger: () => undefined,
      destroy: () => undefined,
      sendDebuggerCommand: async() => new Promise(() => undefined),
      executeJavaScript: async<T = unknown>() => 100 as T
    }
    await expect(
      captureLongPng(
        {
          tempDir: dir,
          loadTimeoutMs: 50,
          captureTimeoutMs: 50,
          writeSelfContainedHtml: async({ filePath, html }) => {
            fs.writeFileSync(filePath, html, 'utf8')
            return { filePath, embeddedLocalCount: 0, missingCount: 0, anomalies: [] }
          },
          createCaptureWindow: () => hangingWin
        },
        {
          html: '<p>hi</p>',
          filePath: path.join(dir, 'out.png'),
          options: { widthPreset: 860, paddingPx: 24, dpr: 2, themeMode: 'light' }
        }
      )
    ).rejects.toThrow(/timed out/i)
  })

  it('P2: BatchExportService skips INKIVA-ENC-v1 encrypted markdown files without rendering ciphertext', async() => {
    const dir = makeTmp()
    const outDir = makeTmp()
    const encFile = path.join(dir, 'secret.md')
    const okFile = path.join(dir, 'public.md')
    const env = formatEncryptedEnvelope({
      salt: Buffer.alloc(16, 1),
      iv: Buffer.alloc(12, 2),
      tag: Buffer.alloc(16, 3),
      ciphertext: Buffer.from('cipher')
    })
    fs.writeFileSync(encFile, env, 'utf8')
    fs.writeFileSync(okFile, '# Public\n', 'utf8')

    const rendered: string[] = []
    const svc = new BatchExportService({
      renderMarkdownToHtml: async(input) => {
        rendered.push(input.sourcePath)
        return '<p>ok</p>'
      }
    })
    const res = await svc.start({
      dirPath: dir,
      files: [encFile, okFile],
      outputDir: outDir,
      format: 'styledHtml',
      blockRemoteImages: true
    })
    expect(rendered).toEqual([okFile])
    expect(res.succeededCount).toBe(1)
    expect(res.items.find((i) => i.sourcePath === encFile)?.status).not.toBe('succeeded')
  })

  it('P2: MediaDimensionCache avoids calling JSON.stringify on every recordUrlDimension', () => {
    const dir = makeTmp()
    const cache = new MediaDimensionCache({
      storePath: path.join(dir, 'dims.json'),
      maxEntries: 100,
      maxStoreBytes: 1024 * 1024
    })
    const stringifySpy = vi.spyOn(JSON, 'stringify')
    for (let i = 0; i < 20; i++) {
      cache.recordUrlDimension(`https://example.com/img-${i}.png`, 800, 600)
    }
    // Should NOT serialize the whole StoredUrlFile ({ version, entries }) on every recordUrlDimension
    expect(
      stringifySpy.mock.calls.filter(
        ([arg]) =>
          typeof arg === 'object' &&
          arg !== null &&
          !Array.isArray(arg) &&
          Object.prototype.hasOwnProperty.call(arg, 'entries')
      ).length
    ).toBe(0)
    cache.dispose()
  })

  it('P2: keybindings tables register paragraph.bulk-promote-headings and paragraph.bulk-demote-headings', () => {
    for (const [name, map] of [
      ['darwin', keybindingsDarwin],
      ['windows', keybindingsWindows],
      ['linux', keybindingsLinux]
    ] as const) {
      expect(map.has('paragraph.bulk-promote-headings'), name).toBe(true)
      expect(map.has('paragraph.bulk-demote-headings'), name).toBe(true)
    }
  })

  it('P2: ssrfGuard uses Inkiva/0.17 User-Agent and linkRefactorService avoids tagsTasksService import', () => {
    const ssrfSrc = fs.readFileSync(
      path.resolve(__dirname, '../../../src/main/net/ssrfGuard.ts'),
      'utf8'
    )
    expect(ssrfSrc).toContain("'User-Agent': 'Inkiva/0.17'")
    expect(ssrfSrc).not.toContain("'User-Agent': 'Inkiva/0.15'")

    const linkRefactorSrc = fs.readFileSync(
      path.resolve(__dirname, '../../../src/main/linkRefactor/linkRefactorService.ts'),
      'utf8'
    )
    expect(linkRefactorSrc).toContain("from '../tagsTasks/inkivaIgnore'")
    expect(linkRefactorSrc).not.toContain("from '../tagsTasks/tagsTasksService'")
  })

  it('P2: packaging/scoop/inkiva.json uses version 0.17.1', () => {
    const scoop = JSON.parse(
      fs.readFileSync(
        path.resolve(__dirname, '../../../../../packaging/scoop/inkiva.json'),
        'utf8'
      )
    ) as { version: string; architecture: { '64bit': { url: string } } }
    expect(scoop.version).toBe('0.17.1')
    expect(scoop.architecture['64bit'].url).toContain('/v0.17.1/inkiva-win-x64-0.17.1.zip')
  })

  it('P1: shortcutHandler.setUserKeybindings rejects duplicates before writing keybindings.json', async() => {
    vi.doMock('electron', () => ({
      shell: { openPath: vi.fn(), openExternal: vi.fn() }
    }))
    vi.doMock('@hfelix/electron-localshortcut', () => ({
      electronLocalshortcut: { register: vi.fn(), unregister: vi.fn(), setKeyboardLayout: vi.fn() },
      isValidElectronAccelerator: (acc: string) =>
        typeof acc === 'string' && /^[A-Za-z0-9+_-]+$/.test(acc) && acc.length > 0
    }))
    vi.doMock('main_renderer/keyboard', () => ({
      getKeyboardInfo: () => ({ layout: {}, keymap: {} }),
      keyboardLayoutMonitor: { addListener: vi.fn() }
    }))

    const { default: Keybindings } = await import('main_renderer/keyboard/shortcutHandler')
    const dir = makeTmp('inkiva-v017-kb-')
    const kb = new Keybindings(
      { has: () => true, execute: vi.fn() } as never,
      { paths: { userDataPath: dir }, isDevMode: false } as never
    )
    const saveSpy = vi.spyOn(kb, '_saveUserKeybindings')

    const dupOk = await kb.setUserKeybindings(
      new Map([
        ['file.new-tab', 'CmdOrCtrl+K'],
        ['file.open-file', 'CmdOrCtrl+K']
      ])
    )
    expect(dupOk).toBe(false)
    expect(saveSpy).not.toHaveBeenCalled()
    expect(fs.existsSync(kb.configPath)).toBe(false)

    vi.doUnmock('electron')
    vi.doUnmock('@hfelix/electron-localshortcut')
    vi.doUnmock('main_renderer/keyboard')
  })

  it('P1: ipc/fs.ts handlers reject invalid paths and gitReadOnlyService spawns detached with bounded stderr', async() => {
    const handles = new Map<string, (...args: unknown[]) => unknown>()
    vi.doMock('electron', () => ({
      BrowserWindow: { fromWebContents: vi.fn(() => null) },
      dialog: { showOpenDialog: vi.fn(async() => ({ canceled: true, filePaths: [] })) },
      ipcMain: {
        handle: (ch: string, cb: (...args: unknown[]) => unknown) => handles.set(ch, cb)
      }
    }))
    vi.doMock('ced', () => ({ default: () => 'UTF-8' }))

    const { registerFsHandlers } = await import('main_renderer/ipc/fs')
    registerFsHandlers()

    for (const ch of ['mt::fs::stat', 'mt::fs::read-file', 'mt::fs::path-exists', 'mt::fs::readdir', 'mt::fs::is-executable']) {
      const handler = handles.get(ch)
      expect(handler, ch).toBeTypeOf('function')
      await expect(async() => await handler!({}, 'relative/escape.md'), ch).rejects.toThrow(/Invalid filesystem/)
      await expect(async() => await handler!({}, '/tmp/bad\0.md'), ch).rejects.toThrow(/Invalid filesystem/)
    }

    const { GitReadOnlyService, GIT_MAX_STDERR_BYTES } = await import(
      'main_renderer/git/gitReadOnlyService'
    )
    let spawnOpts: { detached?: boolean } | undefined
    const spawnFn = vi.fn((_bin: string, _args: readonly string[], opts: { detached?: boolean }) => {
      spawnOpts = opts
      const child = new EventEmitter() as EventEmitter & {
        pid: number
        stdout: EventEmitter
        stderr: EventEmitter
        kill: () => boolean
      }
      child.pid = 99999
      child.stdout = new EventEmitter()
      child.stderr = new EventEmitter()
      child.kill = () => true
      queueMicrotask(() => {
        const chunk = Buffer.alloc(16 * 1024, 0x65)
        for (let i = 0; i < 8; i++) child.stderr.emit('data', chunk)
        child.emit('close', 1)
      })
      return child
    })

    const svc = new GitReadOnlyService({ spawnFn: spawnFn as never })
    const res = await (svc as unknown as {
      _execGit: (cwd: string, args: readonly string[], timeoutMs: number) => Promise<{ stderr: string }>
    })._execGit(makeTmp('inkiva-v017-git-'), ['rev-parse', '--show-toplevel'], 2000)

    expect(spawnOpts?.detached).toBe(process.platform !== 'win32')
    expect(Buffer.byteLength(res.stderr, 'utf8')).toBeLessThanOrEqual(GIT_MAX_STDERR_BYTES)

    vi.doUnmock('electron')
    vi.doUnmock('ced')
  })
})
