import { EventEmitter } from 'node:events'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { PassThrough } from 'node:stream'
import type { ChildProcess } from 'node:child_process'
import { Context } from '@inkiva/kernel'
import { afterEach, describe, expect, it, vi } from 'vitest'
import {
  OUTLINE_STUDIO_CHANNELS,
  toPlainCompileManuscriptRequest,
  toPlainOutlineTtsSpeakRequest,
  toPlainRecordWritingDeltaRequest
} from '@shared/types/outlineStudio'
import type { IpcInvokeChannels } from '@shared/types/ipc'
import {
  mutateChapterOutline,
  parseOutlineChapters
} from '@shared/outlineStudio/chapterTree'
import {
  analyzeOutlineDiagnostics,
  exportOutlineSummary
} from '@shared/outlineStudio/diagnosticsAndExport'
import { build12WeekHeatmapMatrix } from '@shared/outlineStudio/heatmapAndGoals'
import {
  createOutlineStudioPlugin,
  OUTLINE_STUDIO_SERVICE_NAME,
  type OutlineStudioService as KernelOutlineStudioService
} from '@shared/plugins/outlineStudio'
import { compileReadOnlyManuscript } from '../../../src/main/outlineStudio/manuscriptService'
import { WritingHeatmapSidecarStore } from '../../../src/main/outlineStudio/heatmapSidecarStore'
import { createAtomicUserDataSidecarStore } from '../../../src/main/documentState/sidecarMetadataStore'
import {
  buildMacSaySpec,
  buildWindowsSpeechSpec,
  NativeTtsService,
  type TtsSpawnImpl
} from '../../../src/main/outlineStudio/nativeTtsService'
import { encryptDocumentEnvelope } from '../../../src/main/encryption/documentEncryption'
import { documentEncryptionSessions } from '../../../src/main/encryption/encryptionSessionStore'

function createMockTtsSpawn(options: {
  exitCode?: number
  delayMs?: number
  capture?: Array<{
    command: string
    args: readonly string[]
    shell: unknown
    stdinChunks: string[]
  }>
}): TtsSpawnImpl {
  return (command, args, spawnOpts) => {
    const record = {
      command,
      args,
      shell: spawnOpts.shell,
      stdinChunks: [] as string[]
    }
    options.capture?.push(record)

    const child = new EventEmitter() as ChildProcess & { killedSignal?: string }
    const stdin = new PassThrough()
    const stdout = new PassThrough()
    const stderr = new PassThrough()
    stdin.on('data', (chunk) => {
      record.stdinChunks.push(Buffer.isBuffer(chunk) ? chunk.toString('utf8') : String(chunk))
    })
    child.stdin = stdin
    child.stdout = stdout
    child.stderr = stderr
    child.kill = ((signal?: NodeJS.Signals | number) => {
      child.killedSignal = String(signal ?? 'SIGTERM')
      setTimeout(() => {
        stdout.end()
        stderr.end()
        child.emit('close', null, signal ?? 'SIGTERM')
      }, 5)
      return true
    }) as ChildProcess['kill']

    setTimeout(() => {
      if (child.killedSignal) return
      stdout.end()
      stderr.end()
      child.emit('close', options.exitCode ?? 0, null)
    }, options.delayMs ?? 10)

    return child
  }
}

describe('Wave 10A Engine 4 Outline Studio & BL-125 Offline TTS Core', () => {
  const tempDirs: string[] = []

  afterEach(() => {
    vi.restoreAllMocks()
    documentEncryptionSessions.clearAll()
    for (const dir of tempDirs.splice(0)) {
      fs.rmSync(dir, { recursive: true, force: true })
    }
  })

  it('BL-094: parses chapters skipping frontmatter/code fences and safely moves/promotes/demotes with BL-058/BL-075 guards', () => {
    const md = [
      '---',
      'title: Book Draft',
      '---',
      '',
      '# Chapter One',
      'Intro paragraph.',
      '',
      '```md',
      '# Fake Heading Inside Code',
      '```',
      '',
      '## Section 1.1',
      'Detail one.',
      '',
      '# Chapter Two',
      'Second chapter text.'
    ].join('\n')

    const parsed = parseOutlineChapters(md)
    expect(parsed.chapters).toHaveLength(2)
    expect(parsed.flatChapters.map((c) => c.title)).toEqual([
      'Chapter One',
      'Section 1.1',
      'Chapter Two'
    ])
    expect(parsed.flatChapters.some((c) => c.title.includes('Fake Heading'))).toBe(false)
    expect(parsed.totalWords).toBeGreaterThan(0)

    const ch1 = parsed.chapters[0]
    const ch2 = parsed.chapters[1]
    expect(ch1 && ch2).toBeTruthy()
    if (!ch1 || !ch2) return

    // Move Chapter Two before Chapter One (preserving Ch1 subtree & code fence)
    const moved = mutateChapterOutline(md, {
      action: 'move-before',
      chapterId: ch2.id,
      targetChapterId: ch1.id
    })
    expect(moved.ok).toBe(true)
    const reparsed = parseOutlineChapters(moved.markdown)
    expect(reparsed.flatChapters.map((c) => c.title)).toEqual([
      'Chapter Two',
      'Chapter One',
      'Section 1.1'
    ])
    expect(moved.markdown).toContain('# Fake Heading Inside Code')

    // Demote Chapter Two -> ## Chapter Two
    const demoted = mutateChapterOutline(md, { action: 'demote', chapterId: ch2.id })
    expect(demoted.ok).toBe(true)
    expect(demoted.markdown).toContain('## Chapter Two')

    // Guards: BL-058 read-only & BL-075 encrypted
    const roRes = mutateChapterOutline(md, { action: 'demote', chapterId: ch2.id }, { isReadOnly: true })
    expect(roRes.ok).toBe(false)
    expect(roRes.reason).toBe('read-only')

    const encRes = mutateChapterOutline(
      md,
      { action: 'demote', chapterId: ch2.id },
      { isEncryptedDocument: true }
    )
    expect(encRes.ok).toBe(false)
    expect(encRes.reason).toBe('encrypted-blocked')
  })

  it('BL-095 + BL-097/098/108/109: compiles read-only multi-file manuscript skipping encrypted docs and emits structure diagnostics/exports', async() => {
    const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'inkiva-w10a-ms-'))
    tempDirs.push(tmpDir)
    const wsDir = path.join(tmpDir, 'book')
    const outsideDir = path.join(tmpDir, 'outside')
    fs.mkdirSync(wsDir, { recursive: true })
    fs.mkdirSync(outsideDir, { recursive: true })

    const ch1Path = path.join(wsDir, '01-intro.md')
    const ch2Path = path.join(wsDir, '02-body.md')
    const encPath = path.join(wsDir, '03-secret.md')
    const outsidePath = path.join(outsideDir, 'leak.md')

    fs.writeFileSync(ch1Path, '---\ntitle: Intro\n---\n# Intro\nFirst words.\n', 'utf8')
    fs.writeFileSync(ch2Path, '# Body\nSecond words.\n', 'utf8')
    const { envelope } = await encryptDocumentEnvelope('# Secret Chapter', 'pw-12345')
    fs.writeFileSync(encPath, envelope, 'utf8')
    fs.writeFileSync(outsidePath, '# Leaked Outside File', 'utf8')

    const compiled = await compileReadOnlyManuscript({
      workspaceRoot: wsDir,
      chapters: [
        { relativePath: '01-intro.md' },
        { relativePath: '03-secret.md' },
        { relativePath: '../outside/leak.md' },
        { relativePath: '02-body.md', titleOverride: 'Chapter 2 Body' }
      ]
    })

    expect(compiled.chapters).toHaveLength(2)
    expect(compiled.skippedEncryptedPaths).toEqual(['03-secret.md'])
    expect(compiled.blockedEscapePaths).toEqual(['../outside/leak.md'])
    expect(compiled.mergedMarkdown).toContain('Intro')
    expect(compiled.mergedMarkdown).toContain('Chapter 2 Body')
    expect(compiled.mergedMarkdown).not.toContain('Secret Chapter')
    // Source files untouched
    expect(fs.readFileSync(ch1Path, 'utf8')).toContain('title: Intro')

    const diagDoc = [
      '# Intro',
      '',
      '### Jumped Level',
      '',
      '# Empty Chapter',
      '',
      '# Intro',
      'Body with missing footnote [^missing-fn].'
    ].join('\n')

    const diagnostics = analyzeOutlineDiagnostics(diagDoc)
    const rules = diagnostics.map((d) => d.ruleId)
    expect(rules).toContain('heading-level-skip')
    expect(rules).toContain('empty-section')
    expect(rules).toContain('duplicate-heading')
    expect(rules).toContain('orphaned-footnote')

    const mdToc = exportOutlineSummary('# One\nText\n## Sub\nText', 'markdown')
    expect(mdToc).toContain('- [One]')
    expect(mdToc).toContain('  - [Sub]')
    const txtToc = exportOutlineSummary('# One\nText\n## Sub\nText', 'text')
    expect(txtToc).toContain('One')
    expect(txtToc).toContain('  Sub')
  })

  it('BL-096: computes 12-week writing heatmap matrix and persists deltas atomically under userData sidecar', async() => {
    const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'inkiva-w10a-hm-'))
    tempDirs.push(tmpDir)
    const sidecarFile = path.join(tmpDir, 'writing-heatmap.json')
    const store = new WritingHeatmapSidecarStore({
      store: createAtomicUserDataSidecarStore({ filePath: sidecarFile })
    })

    const wsDir = path.join(tmpDir, 'ws')
    fs.mkdirSync(wsDir, { recursive: true })

    await store.recordDelta(wsDir, { date: '2026-12-17', addedWords: 600 })
    await store.recordDelta(wsDir, { date: '2026-12-17', addedWords: 400 })
    await store.recordDelta(wsDir, { date: '2026-12-16', addedWords: 300 })

    const counts = await store.getCounts(wsDir)
    expect(counts['2026-12-17']).toBe(1000)
    expect(counts['2026-12-16']).toBe(300)

    const matrix = build12WeekHeatmapMatrix(counts, {
      nowMs: Date.UTC(2026, 11, 17, 12, 0, 0),
      targetDailyWords: 500
    })
    expect(matrix.weeks).toHaveLength(12)
    expect(matrix.weeks.every((w) => w.length === 7)).toBe(true)
    expect(matrix.totalWords).toBe(1300)
    expect(matrix.activeDays).toBe(2)
    expect(matrix.streakDays).toBeGreaterThanOrEqual(2)
  })

  it('BL-125: bridges macOS say & Windows SpeechSynthesizer with shell:false + stdin anti-injection, supports stop(), downgrades Linux, blocks BL-075 & enforces IPC trust boundary', async() => {
    // 1. macOS /usr/bin/say (rate whitelist + stdin text, zero arg/file injection)
    const macCalls: Array<{
      command: string
      args: readonly string[]
      shell: unknown
      stdinChunks: string[]
    }> = []
    const macTts = new NativeTtsService({
      platform: 'darwin',
      spawnImpl: createMockTtsSpawn({ capture: macCalls })
    })
    const trickyText = '-f /etc/passwd ; rm -rf / ; "hello world"'
    const macRes = await macTts.speak({ text: trickyText, rateWpm: 999 })
    expect(macRes.ok).toBe(true)
    expect(macRes.engine).toBe('macos-say')
    expect(macCalls[0]?.command).toBe('/usr/bin/say')
    expect(macCalls[0]?.shell).toBe(false)
    // Clamped rate & NO raw text in argv
    expect(macCalls[0]?.args).toEqual(['-r', '400'])
    expect(macCalls[0]?.stdinChunks.join('')).toBe(trickyText)

    const saySpec = buildMacSaySpec(trickyText, 50)
    expect(saySpec.args).toEqual(['-r', '80'])
    expect(saySpec.stdin).toBe(trickyText)

    // 2. Windows PowerShell -EncodedCommand reading stdin
    const winCalls: Array<{
      command: string
      args: readonly string[]
      shell: unknown
      stdinChunks: string[]
    }> = []
    const winTts = new NativeTtsService({
      platform: 'win32',
      spawnImpl: createMockTtsSpawn({ capture: winCalls })
    })
    const winRes = await winTts.speak({ text: 'Proofread paragraph', rateWpm: 200 })
    expect(winRes.ok).toBe(true)
    expect(winRes.engine).toBe('windows-sapi')
    expect(winCalls[0]?.command).toBe('powershell.exe')
    expect(winCalls[0]?.shell).toBe(false)
    expect(winCalls[0]?.args.slice(0, 3)).toEqual([
      '-NoProfile',
      '-NonInteractive',
      '-EncodedCommand'
    ])
    expect(winCalls[0]?.stdinChunks.join('')).toBe('Proofread paragraph')
    const winSpec = buildWindowsSpeechSpec(trickyText, 200)
    expect(winSpec.stdin).toBe(trickyText)

    // 3. stop() aborts active speech cleanly
    const longTts = new NativeTtsService({
      platform: 'darwin',
      spawnImpl: createMockTtsSpawn({ delayMs: 400 })
    })
    const pendingSpeak = longTts.speak({ text: 'Long speech sentence' })
    await new Promise((resolve) => setTimeout(resolve, 15))
    const stopped = longTts.stop()
    expect(stopped).toBe(true)
    const stoppedOutcome = await pendingSpeak
    expect(stoppedOutcome.ok).toBe(false)
    expect(stoppedOutcome.status).toBe('stopped')

    // 4. Linux graceful unsupported-platform downgrade
    const linuxTts = new NativeTtsService({
      platform: 'linux',
      spawnImpl: createMockTtsSpawn({})
    })
    expect((await linuxTts.checkCapability()).status).toBe('unsupported-platform')
    const linuxRes = await linuxTts.speak({ text: 'Hello' })
    expect(linuxRes.ok).toBe(false)
    expect(linuxRes.status).toBe('unsupported-platform')

    // 5. BL-075 encrypted document context blocked before spawning
    const encCalls: Array<{
      command: string
      args: readonly string[]
      shell: unknown
      stdinChunks: string[]
    }> = []
    const guardedTts = new NativeTtsService({
      platform: 'darwin',
      spawnImpl: createMockTtsSpawn({ capture: encCalls })
    })
    const encBlocked = await guardedTts.speak({
      text: 'Secret text',
      isEncryptedDocument: true
    })
    expect(encBlocked.ok).toBe(false)
    expect(encBlocked.status).toBe('encrypted-blocked')
    expect(encCalls).toHaveLength(0)

    // 6. @inkiva/kernel optional plugin stays inert at startup & cleans up on dispose
    const spyStop = vi.fn().mockResolvedValue(true)
    const spyCap = vi.fn()
    const ctx = new Context()
    const handle = ctx.plugin(
      createOutlineStudioPlugin({
        initialConfig: {
          enabled: false,
          ttsBridge: {
            speak: vi.fn(),
            stop: spyStop,
            checkCapability: spyCap
          }
        }
      })
    )
    expect(spyCap).not.toHaveBeenCalled()
    const pluginSvc = ctx.get<KernelOutlineStudioService>(OUTLINE_STUDIO_SERVICE_NAME)
    expect(pluginSvc?.isEnabled()).toBe(false)
    const disabledSpeak = await pluginSvc?.speak({ text: 'Test' })
    expect(disabledSpeak?.ok).toBe(false)
    handle.dispose()
    expect(spyStop).toHaveBeenCalledTimes(1)
    ctx.dispose()

    // 7. IPC Contract Closure & trusted window root
    expect(OUTLINE_STUDIO_CHANNELS.compileManuscript).toBe('mt::outline-studio::compile-manuscript')
    expect(OUTLINE_STUDIO_CHANNELS.ttsSpeak).toBe('mt::outline-studio::tts-speak')
    type CompileArgs = IpcInvokeChannels['mt::outline-studio::compile-manuscript']['args']
    type SpeakArgs = IpcInvokeChannels['mt::outline-studio::tts-speak']['args']
    const compileArgs: CompileArgs = [
      toPlainCompileManuscriptRequest({
        workspaceRoot: '/ws',
        chapters: [{ relativePath: 'ch1.md' }]
      })
    ]
    const speakArgs: SpeakArgs = [
      toPlainOutlineTtsSpeakRequest({ text: 'Hello world', rateWpm: 180 })
    ]
    const deltaArgs = toPlainRecordWritingDeltaRequest({ date: '2026-12-17', addedWords: 100 })
    expect(() => structuredClone(compileArgs)).not.toThrow()
    expect(() => structuredClone(speakArgs)).not.toThrow()
    expect(() => structuredClone(deltaArgs)).not.toThrow()

    vi.resetModules()
    const handlers = new Map<string, (event: unknown, req: unknown) => Promise<unknown>>()
    const compileMock = vi.fn().mockResolvedValue({
      workspaceRoot: '/trusted-ws',
      totalWords: 0,
      chapters: [],
      skippedEncryptedPaths: [],
      blockedEscapePaths: [],
      mergedMarkdown: ''
    })
    const resolveRootMock = vi.fn().mockReturnValue('/trusted-ws')

    vi.doMock('electron', () => ({
      ipcMain: {
        handle: (channel: string, listener: (event: unknown, req: unknown) => Promise<unknown>) => {
          handlers.set(channel, listener)
        }
      }
    }))
    vi.doMock('../../../src/main/ipc/workspaceRead', () => ({
      resolveWindowWorkspaceRoot: resolveRootMock
    }))
    vi.doMock('../../../src/main/outlineStudio/manuscriptService', () => ({
      compileReadOnlyManuscript: compileMock
    }))
    vi.doMock('../../../src/main/outlineStudio/heatmapSidecarStore', () => ({
      getWritingHeatmapStore: () => ({
        recordDelta: vi.fn().mockResolvedValue({}),
        getCounts: vi.fn().mockResolvedValue({})
      })
    }))
    vi.doMock('../../../src/main/outlineStudio/nativeTtsService', () => ({
      sharedNativeTtsService: {
        speak: vi.fn(),
        stop: vi.fn().mockReturnValue(true),
        checkCapability: vi.fn()
      }
    }))

    try {
      const { registerOutlineStudioHandlers } = await import(
        '../../../src/main/ipc/outlineStudio'
      )
      registerOutlineStudioHandlers()
      const compileHandler = handlers.get(OUTLINE_STUDIO_CHANNELS.compileManuscript)
      await compileHandler?.(
        { sender: { id: 1 } },
        { workspaceRoot: '/etc/evil', chapters: [{ relativePath: 'ch1.md' }] }
      )
      expect(compileMock).toHaveBeenCalledWith(
        expect.objectContaining({ workspaceRoot: '/trusted-ws' })
      )
    } finally {
      vi.doUnmock('electron')
      vi.doUnmock('../../../src/main/ipc/workspaceRead')
      vi.doUnmock('../../../src/main/outlineStudio/manuscriptService')
      vi.doUnmock('../../../src/main/outlineStudio/heatmapSidecarStore')
      vi.doUnmock('../../../src/main/outlineStudio/nativeTtsService')
      vi.resetModules()
    }
  })
})
