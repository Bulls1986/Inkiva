import { EventEmitter } from 'node:events'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { Context } from '@inkiva/kernel'
import {
  EXTERNAL_CLI_STDERR_LIMIT_BYTES,
  ExternalCliRunner,
  probeCliTool
} from '../../../src/main/utils/externalCliRunner'
import {
  probeDiagramCli,
  renderDiagramWithCli
} from '../../../src/main/diagram/diagramCliService'
import {
  DIAGRAM_CLI_SERVICE_NAME,
  diagramCliPlugin,
  sanitizeDiagramSvg,
  type DiagramCliService
} from '@/services/diagramCli/diagramCliPlugin'

class MockChildProcess extends EventEmitter {
  stdin = {
    write: vi.fn(),
    end: vi.fn()
  }

  stdout = new EventEmitter()
  stderr = new EventEmitter()
  kill = vi.fn()
}

describe('BL-036 externalCliRunner & d2/plantuml CLI rendering', () => {
  const tempDirs: string[] = []

  afterEach(() => {
    vi.useRealTimers()
    vi.restoreAllMocks()
    delete process.env.INKIVA_D2
    delete process.env.INKIVA_PLANTUML
    for (const dir of tempDirs.splice(0)) {
      fs.rmSync(dir, { recursive: true, force: true })
    }
  })

  it('probes env override before PATH and enforces shell: false + SHA-256 LRU cache', async() => {
    const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'inkiva-cli-probe-'))
    tempDirs.push(tmpDir)
    const fakeBin = path.join(tmpDir, 'custom-d2')
    fs.writeFileSync(fakeBin, '#!/bin/sh\necho ok\n', { mode: 0o755 })

    process.env.INKIVA_D2 = fakeBin
    const probe = probeCliTool('d2', { envVar: 'INKIVA_D2' })
    expect(probe.available).toBe(true)
    expect(probe.executablePath).toBe(fakeBin)
    expect(probe.source).toBe('env')

    const spawnMock = vi.fn((_cmd, _args, spawnOpts) => {
      expect(spawnOpts?.shell).toBe(false)
      const child = new MockChildProcess()
      queueMicrotask(() => {
        child.stdout.emit('data', Buffer.from('<svg viewBox="0 0 10 10"><rect width="10" height="10"/></svg>'))
        child.emit('close', 0, null)
      })
      return child as never
    })

    const runner = new ExternalCliRunner({
      spawnImpl: spawnMock as never,
      maxCacheEntries: 8
    })

    const first = await runner.run({
      command: fakeBin,
      args: ['-', '-'],
      stdin: 'a -> b'
    })
    const second = await runner.run({
      command: fakeBin,
      args: ['-', '-'],
      stdin: 'a -> b'
    })

    expect(first.ok).toBe(true)
    expect(first.cached).toBe(false)
    expect(second.ok).toBe(true)
    expect(second.cached).toBe(true)
    expect(spawnMock).toHaveBeenCalledTimes(1)
  })

  it('escalates timeout SIGTERM -> SIGKILL and truncates stderr at 16 KB', async() => {
    vi.useFakeTimers()

    const timeoutProc = new MockChildProcess()
    const timeoutRunner = new ExternalCliRunner({
      spawnImpl: vi.fn((_c, _a, opts) => {
        expect(opts?.shell).toBe(false)
        return timeoutProc as never
      }) as never
    })

    const pending = timeoutRunner.run({
      command: '/usr/bin/d2',
      args: ['-', '-'],
      stdin: 'a -> b',
      timeoutMs: 1000
    })

    await vi.advanceTimersByTimeAsync(1000)
    expect(timeoutProc.kill).toHaveBeenCalledWith('SIGTERM')

    await vi.advanceTimersByTimeAsync(2000)
    expect(timeoutProc.kill).toHaveBeenCalledWith('SIGKILL')

    timeoutProc.emit('close', null, 'SIGKILL')
    const timeoutResult = await pending
    expect(timeoutResult.ok).toBe(false)
    expect(timeoutResult.errorCode).toBe('timeout')

    // 16 KB stderr truncation test
    vi.useRealTimers()
    const noisyProc = new MockChildProcess()
    const noisyRunner = new ExternalCliRunner({
      spawnImpl: vi.fn(() => {
        queueMicrotask(() => {
          noisyProc.stderr.emit('data', Buffer.alloc(EXTERNAL_CLI_STDERR_LIMIT_BYTES + 2048, 'E'))
          noisyProc.emit('close', 1, null)
        })
        return noisyProc as never
      }) as never
    })

    const failed = await noisyRunner.run({
      command: '/usr/bin/d2',
      args: ['-', '-'],
      stdin: 'invalid syntax >>>',
      useCache: false
    })

    expect(failed.ok).toBe(false)
    expect(failed.errorCode).toBe('nonzero-exit')
    expect(failed.stderrTruncated).toBe(true)
    expect(Buffer.byteLength(failed.stderr, 'utf8')).toBeLessThanOrEqual(EXTERNAL_CLI_STDERR_LIMIT_BYTES)
  })

  it('returns cli-missing gracefully when binary is absent and renders SVG / compile-error via diagramCliService', async() => {
    const missingRes = await renderDiagramWithCli(
      { type: 'd2', source: 'x -> y' },
      {
        probeImpl: () => ({ available: false, executablePath: null, source: 'missing' })
      }
    )

    expect(missingRes.status).toBe('cli-missing')
    expect(missingRes).toMatchObject({ cli: 'd2', installUrl: 'https://d2lang.com/tour/install' })
    expect(() => structuredClone(missingRes)).not.toThrow()

    const okRes = await renderDiagramWithCli(
      { type: 'plantuml', source: '@startuml\nAlice -> Bob\n@enduml' },
      {
        probeImpl: () => ({ available: true, executablePath: '/usr/local/bin/plantuml', source: 'path' }),
        runner: new ExternalCliRunner({
          spawnImpl: vi.fn(() => {
            const child = new MockChildProcess()
            queueMicrotask(() => {
              child.stdout.emit('data', Buffer.from('<svg xmlns="http://www.w3.org/2000/svg"><text>Hi</text></svg>'))
              child.emit('close', 0, null)
            })
            return child as never
          }) as never
        })
      }
    )

    expect(okRes.status).toBe('ok')
    if (okRes.status === 'ok') {
      expect(okRes.svg).toContain('<svg')
    }
    expect(() => structuredClone(okRes)).not.toThrow()

    const probeResult = probeDiagramCli('d2', {
      probeImpl: () => ({ available: false, executablePath: null, source: 'missing' })
    })
    expect(() => structuredClone(probeResult)).not.toThrow()
  })

  it('sanitizes SVG output strictly against script, on* handlers, and foreignObject', () => {
    const dirty = [
      '<svg xmlns="http://www.w3.org/2000/svg" onload="alert(1)">',
      '<script>alert("xss")</script>',
      '<foreignObject width="100" height="50"><body><img src=x onerror=alert(2)></body></foreignObject>',
      '<a xlink:href="javascript:alert(3)"><rect width="20" height="20" onclick="alert(4)"/></a>',
      '</svg>'
    ].join('')

    const clean = sanitizeDiagramSvg(dirty)
    expect(clean).toContain('<svg')
    expect(clean.toLowerCase()).not.toContain('<script')
    expect(clean.toLowerCase()).not.toContain('foreignobject')
    expect(clean.toLowerCase()).not.toContain('onload')
    expect(clean.toLowerCase()).not.toContain('onerror')
    expect(clean.toLowerCase()).not.toContain('onclick')
    expect(clean.toLowerCase()).not.toContain('javascript:')
  })

  it('registers @inkiva/kernel diagramCliPlugin cleanly and respects structuredClone IPC closure', async() => {
    const root = new Context()
    const renderMock = vi.fn(async(req: { type: 'd2' | 'plantuml'; source: string }) => {
      expect(() => structuredClone(req)).not.toThrow()
      return {
        status: 'ok' as const,
        type: req.type,
        svg: '<svg xmlns="http://www.w3.org/2000/svg"><script>bad()</script><rect width="10" height="10"/></svg>',
        cached: false,
        executablePath: '/usr/local/bin/d2'
      }
    })

    const handle = root.plugin(diagramCliPlugin, {
      bridge: {
        probe: vi.fn(),
        render: renderMock
      },
      isOffline: () => false
    })

    const service = root.get<DiagramCliService>(DIAGRAM_CLI_SERVICE_NAME)
    expect(service).toBeDefined()

    const outcome = await service!.renderExternal({ type: 'd2', source: 'a -> b' })
    expect(outcome.status).toBe('ok')
    if (outcome.status === 'ok') {
      expect(outcome.svg).not.toContain('<script')
      expect(outcome.svg).toContain('<rect')
    }

    handle.dispose()
    expect(root.get(DIAGRAM_CLI_SERVICE_NAME)).toBeUndefined()
  })

  it('renders Muya 34px missing-CLI banner, collapsible stderr panel, and sanitized SVG for d2', async() => {
    const { renderDiagram } = await import('../../../../muya/src/utils/diagram/renderer')

    const missingTarget = document.createElement('div')
    const missingOutcome = await renderDiagram({
      type: 'd2',
      code: 'a -> b',
      target: missingTarget,
      mermaidTheme: 'default',
      vegaTheme: 'latimes',
      sequenceTheme: 'hand',
      externalDiagramRenderer: async() => ({
        status: 'cli-missing',
        cli: 'd2',
        installUrl: 'https://d2lang.com/tour/install'
      })
    })
    missingOutcome.commit?.()
    expect(missingTarget.querySelector('.mu-diagram-cli-banner')).not.toBeNull()
    expect(missingTarget.querySelector('.mu-diagram-cli-install')?.getAttribute('data-install-url')).toBe(
      'https://d2lang.com/tour/install'
    )
    expect(missingTarget.querySelector('.mu-diagram-cli-recheck')).not.toBeNull()

    const errTarget = document.createElement('div')
    const errOutcome = await renderDiagram({
      type: 'd2',
      code: 'broken ::: d2',
      target: errTarget,
      mermaidTheme: 'default',
      vegaTheme: 'latimes',
      sequenceTheme: 'hand',
      externalDiagramRenderer: async() => ({
        status: 'compile-error',
        cli: 'd2',
        message: 'syntax error on line 1',
        stderr: 'line 1 col 7: unexpected token'
      })
    })
    errOutcome.commit?.()
    expect(errTarget.querySelector('.mu-diagram-cli-compile-error')).not.toBeNull()
    expect(errTarget.querySelector('.mu-diagram-stderr-details .mu-diagram-stderr')?.textContent).toContain(
      'unexpected token'
    )

    const okTarget = document.createElement('div')
    const okOutcome = await renderDiagram({
      type: 'd2',
      code: 'a -> b',
      target: okTarget,
      mermaidTheme: 'default',
      vegaTheme: 'latimes',
      sequenceTheme: 'hand',
      externalDiagramRenderer: async() => ({
        status: 'ok',
        svg: '<svg width="100" height="50" onload="evil()"><script>alert(1)</script><rect width="100" height="50"/></svg>'
      })
    })
    okOutcome.commit?.()
    const svg = okTarget.querySelector('svg')
    expect(svg).not.toBeNull()
    expect(svg?.getAttribute('viewBox')).toBe('0 0 100 50')
    expect(okTarget.innerHTML.toLowerCase()).not.toContain('<script')
    expect(okTarget.innerHTML.toLowerCase()).not.toContain('onload')
  })
})
