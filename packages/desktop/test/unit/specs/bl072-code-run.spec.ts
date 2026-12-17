import { EventEmitter } from 'node:events'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { Context } from '@inkiva/kernel'
import { ExternalCliRunner } from '../../../src/main/utils/externalCliRunner'
import {
  executeCodeBlock,
  abortCodeBlockRun,
  probeCodeRunners
} from '../../../src/main/codeRun/codeRunService'
import {
  CODE_RUN_PLUGIN_ID,
  CODE_RUN_SERVICE_NAME,
  codeExecutionOutputs,
  codeRunPlugin,
  createCodeExecutionOutputsRegistry,
  insertCodeExecutionOutputBlock,
  normalizeExecutableLanguage,
  parseExecutableCodeBlocks,
  type CodeRunService
} from '@shared/plugins/codeRun'
import {
  CODE_RUN_CHANNELS,
  toPlainCodeRunAbortRequest,
  toPlainCodeRunExecuteRequest,
  type CodeRunExecuteResult
} from '@shared/types/codeRun'
import type { CodeExecutionOutputsRegistry } from '@shared/types/contracts'
import type { IpcInvokeChannels } from '@shared/types/ipc'

class MockChildProcess extends EventEmitter {
  stdin = {
    write: vi.fn(),
    end: vi.fn(),
    on: vi.fn()
  }

  stdout = new EventEmitter()
  stderr = new EventEmitter()
  kill = vi.fn()
}

describe('BL-072 executable code blocks (Literate Markdown)', () => {
  const tempDirs: string[] = []
  const desktopRoot = path.resolve(process.cwd())

  afterEach(() => {
    vi.useRealTimers()
    vi.restoreAllMocks()
    delete process.env.INKIVA_PYTHON
    delete process.env.INKIVA_BASH
    delete process.env.INKIVA_SH
    delete process.env.INKIVA_NODE
    codeExecutionOutputs.clearAll()
    for (const dir of tempDirs.splice(0)) {
      fs.rmSync(dir, { recursive: true, force: true })
    }
  })

  it('aborts in-flight ExternalCliRunner processes via AbortSignal and enforces stdout cap', async() => {
    vi.useFakeTimers()

    const abortProc = new MockChildProcess()
    const controller = new AbortController()
    const runner = new ExternalCliRunner({
      spawnImpl: vi.fn((_cmd, _args, opts) => {
        expect(opts?.shell).toBe(false)
        return abortProc as never
      }) as never
    })

    const runPromise = runner.run({
      command: '/usr/bin/python3',
      args: ['-u', '-'],
      stdin: 'import time; time.sleep(10)',
      signal: controller.signal,
      useCache: false
    })

    controller.abort()
    expect(abortProc.kill).toHaveBeenCalledWith('SIGTERM')
    await vi.advanceTimersByTimeAsync(2000)
    expect(abortProc.kill).toHaveBeenCalledWith('SIGKILL')
    abortProc.emit('close', null, 'SIGKILL')

    const abortedResult = await runPromise
    expect(abortedResult.ok).toBe(false)
    expect(abortedResult.aborted).toBe(true)
    expect(abortedResult.errorCode).toBe('aborted')

    const truncProc = new MockChildProcess()
    const truncRunner = new ExternalCliRunner({
      spawnImpl: vi.fn(() => {
        queueMicrotask(() => {
          truncProc.stdout.emit('data', Buffer.from('A'.repeat(200)))
          truncProc.emit('close', null, 'SIGTERM')
        })
        return truncProc as never
      }) as never
    })

    const capped = await truncRunner.run({
      command: '/usr/bin/node',
      args: ['-'],
      stdin: 'console.log("A".repeat(200))',
      maxStdoutBytes: 64,
      truncateStdoutOnLimit: true,
      useCache: false
    })

    expect(capped.stdoutTruncated).toBe(true)
    expect(Buffer.byteLength(capped.stdout, 'utf8')).toBeLessThanOrEqual(64)
    expect(truncProc.kill).toHaveBeenCalledWith('SIGTERM')
  })

  it('refuses main-process execution when plugin is disabled and executes safely via stdin when enabled', async() => {
    const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'inkiva-code-run-'))
    tempDirs.push(tmpDir)
    const fakePython = path.join(tmpDir, 'python3')
    fs.writeFileSync(fakePython, '#!/bin/sh\necho fake\n', { mode: 0o755 })
    process.env.INKIVA_PYTHON = fakePython

    const probe = probeCodeRunners({ env: process.env })
    const pyRuntime = probe.runtimes.find((r) => r.language === 'python')
    expect(pyRuntime?.available).toBe(true)
    expect(pyRuntime?.executablePath).toBe(fakePython)

    const disabledSpawn = vi.fn()
    const disabledRunner = new ExternalCliRunner({ spawnImpl: disabledSpawn as never })
    const disabledResult = await executeCodeBlock(
      {
        runId: 'run-disabled',
        tabId: 'tab-1',
        blockId: 'exec-0',
        language: 'python',
        code: 'print(123)'
      },
      {
        isPluginEnabled: () => false,
        runner: disabledRunner
      }
    )

    expect(disabledResult.ok).toBe(false)
    expect(disabledSpawn).not.toHaveBeenCalled()

    const spawnMock = vi.fn((cmd, args, opts) => {
      expect(cmd).toBe(fakePython)
      expect(args).toEqual(['-u', '-'])
      expect(opts?.shell).toBe(false)
      const child = new MockChildProcess()
      queueMicrotask(() => {
        child.stdout.emit('data', Buffer.from('hello literate markdown\n'))
        child.emit('close', 0, null)
      })
      return child as never
    })

    const runner = new ExternalCliRunner({ spawnImpl: spawnMock as never })
    const okResult = await executeCodeBlock(
      {
        runId: 'run-1',
        tabId: 'tab-1',
        blockId: 'exec-0',
        language: 'python',
        code: 'print("hello literate markdown")',
        cwd: tmpDir,
        timeoutMs: 5000,
        maxOutputBytes: 32 * 1024
      },
      {
        isPluginEnabled: () => true,
        runner
      }
    )

    expect(okResult.ok).toBe(true)
    expect(okResult.exitCode).toBe(0)
    expect(okResult.stdout).toBe('hello literate markdown\n')
    expect(okResult.stderr).toBe('')
    expect(okResult.timedOut).toBe(false)
    expect(okResult.aborted).toBe(false)
    expect(okResult.durationMs).toBeGreaterThanOrEqual(0)
  })

  it('supports cancelling an active execution by runId', async() => {
    const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'inkiva-code-abort-'))
    tempDirs.push(tmpDir)
    const fakeNode = path.join(tmpDir, 'node')
    fs.writeFileSync(fakeNode, '#!/bin/sh\n', { mode: 0o755 })
    process.env.INKIVA_NODE = fakeNode

    const proc = new MockChildProcess()
    const runner = new ExternalCliRunner({
      spawnImpl: vi.fn((_cmd, args, opts) => {
        expect(args).toEqual(['-'])
        expect(opts?.shell).toBe(false)
        return proc as never
      }) as never
    })

    const execPromise = executeCodeBlock(
      {
        runId: 'run-abort-1',
        tabId: 'tab-1',
        blockId: 'exec-0',
        language: 'node',
        code: 'setInterval(() => {}, 1000)'
      },
      {
        isPluginEnabled: () => true,
        runner
      }
    )

    // Allow probe & spawn setup microtask to register active run
    await Promise.resolve()
    const aborted = abortCodeBlockRun('run-abort-1')
    expect(aborted).toBe(true)
    expect(proc.kill).toHaveBeenCalledWith('SIGTERM')
    proc.emit('close', null, 'SIGTERM')

    const res = await execPromise
    expect(res.ok).toBe(false)
    expect(res.aborted).toBe(true)
    expect(abortCodeBlockRun('run-abort-1')).toBe(false)
  })

  it('parses executable fenced blocks accurately and inserts fenced output without mutating other content', () => {
    expect(normalizeExecutableLanguage('python')).toBe('python')
    expect(normalizeExecutableLanguage('py')).toBe('python')
    expect(normalizeExecutableLanguage('python3')).toBe('python')
    expect(normalizeExecutableLanguage('bash')).toBe('bash')
    expect(normalizeExecutableLanguage('sh')).toBe('sh')
    expect(normalizeExecutableLanguage('js')).toBe('node')
    expect(normalizeExecutableLanguage('javascript')).toBe('node')
    expect(normalizeExecutableLanguage('node')).toBe('node')
    expect(normalizeExecutableLanguage('mermaid')).toBeNull()
    expect(normalizeExecutableLanguage('json')).toBeNull()

    const md = [
      '# Title',
      '',
      '```json',
      '{"a": 1}',
      '```',
      '',
      '```python {#calc}',
      'print(42)',
      '```',
      '',
      'Paragraph below.',
      '',
      '```bash',
      'echo "ok"',
      '```'
    ].join('\n')

    const blocks = parseExecutableCodeBlocks(md)
    expect(blocks).toHaveLength(2)
    expect(blocks[0]).toMatchObject({
      blockId: 'calc',
      language: 'python',
      rawLanguage: 'python',
      blockIndex: 2,
      startLine: 7,
      endLine: 9,
      code: 'print(42)'
    })
    expect(blocks[1]).toMatchObject({
      blockId: 'exec-1',
      language: 'bash',
      rawLanguage: 'bash',
      blockIndex: 4,
      startLine: 13,
      endLine: 15,
      code: 'echo "ok"'
    })

    const nextMd = insertCodeExecutionOutputBlock(
      md,
      blocks[0],
      {
        stdout: '42\n```fence```\n',
        stderr: '',
        exitCode: 0,
        updatedAt: 1000
      },
      '(No output)'
    )

    expect(nextMd).toContain('````text\n42\n```fence```\n````')
    expect(nextMd).toContain('Paragraph below.')
    expect(nextMd).toContain('{"a": 1}')
  })

  it('implements Engine 2 codeExecutionOutputs contract and clears on tab switch and tab close', () => {
    const registry = createCodeExecutionOutputsRegistry()
    const contractView: CodeExecutionOutputsRegistry = registry

    expect(contractView.getOutput('tab-a', 'exec-0')).toBeNull()

    registry.setOutput('tab-a', 'exec-0', {
      stdout: 'hello',
      stderr: '',
      exitCode: 0,
      updatedAt: 123456,
      durationMs: 14,
      status: 'success',
      truncated: false,
      language: 'python'
    })

    expect(contractView.getOutput('tab-a', 'exec-0')).toEqual({
      stdout: 'hello',
      stderr: '',
      exitCode: 0,
      updatedAt: 123456
    })

    registry.setOutput('tab-b', 'exec-0', {
      stdout: 'from b',
      stderr: '',
      exitCode: 0,
      updatedAt: 123499,
      durationMs: 10,
      status: 'success',
      truncated: false,
      language: 'node'
    })

    // Switching away from tab-a clears tab-a while leaving unrelated state controllable
    registry.clearTab('tab-a')
    expect(contractView.getOutput('tab-a', 'exec-0')).toBeNull()
    expect(contractView.getOutput('tab-b', 'exec-0')).not.toBeNull()

    // Closing tab-b clears tab-b
    registry.clearTab('tab-b')
    expect(contractView.getOutput('tab-b', 'exec-0')).toBeNull()
  })

  it('mounts @inkiva/kernel plugin safely: zero auto-execution on load, manual run only, cleanup on stop', async() => {
    const bridgeExecute = vi.fn(
      async(): Promise<CodeRunExecuteResult> => ({
        ok: true,
        runId: 'run-kernel-1',
        tabId: 'tab-1',
        blockId: 'exec-0',
        language: 'python',
        stdout: '99\n',
        stderr: '',
        exitCode: 0,
        durationMs: 21,
        timedOut: false,
        aborted: false,
        truncated: false
      })
    )
    const bridgeAbort = vi.fn(async() => true)
    const bridgeProbe = vi.fn(async() => ({
      runtimes: [
        { language: 'python' as const, available: true, executablePath: '/usr/bin/python3' },
        { language: 'bash' as const, available: true, executablePath: '/bin/bash' },
        { language: 'sh' as const, available: true, executablePath: '/bin/sh' },
        { language: 'node' as const, available: true, executablePath: '/usr/bin/node' }
      ]
    }))

    const ctx = new Context()
    let readOnly = false
    const handle = ctx.plugin(codeRunPlugin, {
      bridge: {
        probe: bridgeProbe,
        execute: bridgeExecute,
        abort: bridgeAbort
      },
      registry: codeExecutionOutputs,
      isReadOnly: () => readOnly
    })

    const service = ctx.get<CodeRunService>(CODE_RUN_SERVICE_NAME)
    expect(service).toBeDefined()
    expect(CODE_RUN_PLUGIN_ID).toBe('inkiva.code-run')

    // Opening/parsing a document must NEVER execute anything automatically
    const blocks = parseExecutableCodeBlocks('```python\nprint(99)\n```')
    expect(blocks).toHaveLength(1)
    expect(bridgeExecute).not.toHaveBeenCalled()

    // Read-only document blocks execution
    readOnly = true
    const roRes = await service!.runBlock('tab-1', blocks[0], { timeoutMs: 15000, maxOutputBytes: 65536 })
    expect(roRes).toBeNull()
    expect(bridgeExecute).not.toHaveBeenCalled()

    // Explicit click on writable document runs once and publishes to codeExecutionOutputs
    readOnly = false
    const res = await service!.runBlock('tab-1', blocks[0], { timeoutMs: 15000, maxOutputBytes: 65536 })
    expect(res?.ok).toBe(true)
    expect(bridgeExecute).toHaveBeenCalledTimes(1)
    expect(codeExecutionOutputs.getOutput('tab-1', 'exec-0')).toMatchObject({
      stdout: '99\n',
      stderr: '',
      exitCode: 0
    })

    // Switching / closing clears outputs
    service!.clearTab('tab-1')
    expect(codeExecutionOutputs.getOutput('tab-1', 'exec-0')).toBeNull()

    // Re-run then dispose kernel plugin -> cleans up outputs
    await service!.runBlock('tab-1', blocks[0], { timeoutMs: 15000, maxOutputBytes: 65536 })
    expect(codeExecutionOutputs.getOutput('tab-1', 'exec-0')).not.toBeNull()
    handle.dispose()
    expect(codeExecutionOutputs.getOutput('tab-1', 'exec-0')).toBeNull()
  })

  it('closes IPC contract types and guarantees structuredClone-safe payloads', () => {
    expect(CODE_RUN_CHANNELS.probe).toBe('mt::code-run::probe')
    expect(CODE_RUN_CHANNELS.execute).toBe('mt::code-run::execute')
    expect(CODE_RUN_CHANNELS.abort).toBe('mt::code-run::abort')

    type ProbeArgs = IpcInvokeChannels['mt::code-run::probe']['args']
    type ExecuteArgs = IpcInvokeChannels['mt::code-run::execute']['args']
    type AbortArgs = IpcInvokeChannels['mt::code-run::abort']['args']

    const probeArgs: ProbeArgs = [true]
    const plainExec = toPlainCodeRunExecuteRequest({
      runId: 'run-1',
      tabId: 'tab-1',
      blockId: 'exec-0',
      language: 'python',
      code: 'print(1)',
      cwd: '/tmp/work',
      timeoutMs: 15000,
      maxOutputBytes: 65536
    })
    const execArgs: ExecuteArgs = [plainExec]
    const abortArgs: AbortArgs = [toPlainCodeRunAbortRequest({ runId: 'run-1' })]

    expect(probeArgs).toEqual([true])
    expect(() => structuredClone(execArgs)).not.toThrow()
    expect(() => structuredClone(abortArgs)).not.toThrow()
  })

  it('executes real Node subprocess safely (stdout, stderr, nonzero exit, and timeout)', async() => {
    process.env.INKIVA_NODE = process.execPath

    const okRun = await executeCodeBlock(
      {
        runId: 'real-node-ok',
        tabId: 'tab-real',
        blockId: 'exec-0',
        language: 'node',
        code: 'console.log("real-ok"); console.error("warn-err");'
      },
      { isPluginEnabled: () => true }
    )
    expect(okRun.ok).toBe(true)
    expect(okRun.exitCode).toBe(0)
    expect(okRun.stdout).toContain('real-ok')
    expect(okRun.stderr).toContain('warn-err')

    const failRun = await executeCodeBlock(
      {
        runId: 'real-node-exit',
        tabId: 'tab-real',
        blockId: 'exec-1',
        language: 'node',
        code: 'console.error("boom"); process.exit(7);'
      },
      { isPluginEnabled: () => true }
    )
    expect(failRun.ok).toBe(false)
    expect(failRun.exitCode).toBe(7)
    expect(failRun.stderr).toContain('boom')

    const timeoutRun = await executeCodeBlock(
      {
        runId: 'real-node-timeout',
        tabId: 'tab-real',
        blockId: 'exec-2',
        language: 'node',
        code: 'setTimeout(() => {}, 5000);',
        timeoutMs: 1000
      },
      { isPluginEnabled: () => true }
    )
    expect(timeoutRun.ok).toBe(false)
    expect(timeoutRun.timedOut).toBe(true)
    expect(timeoutRun.errorCode).toBe('timeout')
  })

  it('satisfies preferences defaults, lazy overlay loading, design tokens, and 10-locale completeness', () => {
    const schema = JSON.parse(
      fs.readFileSync(path.join(desktopRoot, 'src/main/preferences/schema.json'), 'utf8')
    ) as Record<string, { default?: unknown }>
    const defaults = JSON.parse(
      fs.readFileSync(path.join(desktopRoot, 'static/preference.json'), 'utf8')
    ) as Record<string, unknown>

    expect(schema.codeRunPluginEnabled?.default).toBe(false)
    expect(defaults.codeRunPluginEnabled).toBe(false)
    expect(schema.codeRunTimeoutSeconds?.default).toBe(15)
    expect(defaults.codeRunTimeoutSeconds).toBe(15)
    expect(schema.codeRunMaxOutputKb?.default).toBe(64)
    expect(defaults.codeRunMaxOutputKb).toBe(64)

    const editorSrc = fs.readFileSync(
      path.join(desktopRoot, 'src/renderer/src/components/editorWithTabs/editor.vue'),
      'utf8'
    )
    expect(editorSrc).toContain("defineAsyncComponent(() => import('./CodeBlockRunOverlay.vue'))")
    expect(editorSrc).toContain('v-if="codeRunOverlayVisible"')

    const overlaySrc = fs.readFileSync(
      path.join(desktopRoot, 'src/renderer/src/components/editorWithTabs/CodeBlockRunOverlay.vue'),
      'utf8'
    )
    expect(overlaySrc).toContain('prefers-reduced-motion')
    expect(overlaySrc).not.toMatch(/--bl072-/)

    const localesDir = path.join(desktopRoot, 'static/locales')
    const localeFiles = fs.readdirSync(localesDir).filter((f) => f.endsWith('.json'))
    expect(localeFiles.length).toBeGreaterThanOrEqual(10)
    for (const file of localeFiles) {
      const json = JSON.parse(fs.readFileSync(path.join(localesDir, file), 'utf8')) as {
        codeRun?: { run?: string; stop?: string; noOutput?: string }
      }
      expect(json.codeRun?.run).toBeTruthy()
      expect(json.codeRun?.stop).toBeTruthy()
      expect(json.codeRun?.noOutput).toBeTruthy()
    }
  })
})
