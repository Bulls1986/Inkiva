import { EventEmitter } from 'node:events'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import type { MenuItemConstructorOptions } from 'electron'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { Context } from '@inkiva/kernel'
import { ExternalCliRunner, EXTERNAL_CLI_STDERR_LIMIT_BYTES } from '../../../src/main/utils/externalCliRunner'
import {
  DIAGRAM_CLI_SERVICE_NAME,
  diagramCliPlugin,
  type DiagramCliService
} from '@/services/diagramCli/diagramCliPlugin'
import type {
  IpcInvokeChannels,
  IpcMainEventChannels
} from '@shared/types/ipc'
import {
  TYPST_EXPORT_CHANNELS,
  toPlainTypstPdfExportRequest,
  type TypstPdfExportRequest
} from '@shared/types/typstExport'
import {
  buildTypstDocument,
  escapeTypstText
} from '@shared/typst/markdownToTypst'
import {
  probeDiagramCli,
  renderDiagramWithCli
} from '../../../src/main/diagram/diagramCliService'
import {
  exportMarkdownViaTypst,
  probeTypstCli
} from '../../../src/main/export/typstExportService'

vi.mock('ced', () => ({ default: () => 'UTF-8' }))

vi.mock('electron', () => ({
  app: { quit: vi.fn(), getPath: vi.fn(() => '/tmp') },
  BrowserWindow: { fromWebContents: vi.fn() },
  dialog: { showSaveDialog: vi.fn(), showOpenDialog: vi.fn(), showMessageBox: vi.fn() },
  ipcMain: { handle: vi.fn(), on: vi.fn(), emit: vi.fn() },
  shell: { openExternal: vi.fn(), showItemInFolder: vi.fn() }
}))

vi.mock('electron-log', () => ({
  default: { error: vi.fn(), warn: vi.fn(), info: vi.fn() }
}))

vi.mock('main_renderer/i18n', () => ({
  t: (key: string) => key
}))

class MockChildProcess extends EventEmitter {
  stdin = {
    write: vi.fn(),
    end: vi.fn()
  }

  stdout = new EventEmitter()
  stderr = new EventEmitter()
  kill = vi.fn()
}

describe('BL-073 Typst CLI integration, transpiler & PDF export', () => {
  const tempDirs: string[] = []

  afterEach(() => {
    vi.useRealTimers()
    vi.restoreAllMocks()
    delete process.env.INKIVA_TYPST
    for (const dir of tempDirs.splice(0)) {
      fs.rmSync(dir, { recursive: true, force: true })
    }
  })

  it('probes INKIVA_TYPST override, parses version, and degrades cleanly when missing', async() => {
    const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'inkiva-typst-probe-'))
    tempDirs.push(tmpDir)
    const fakeBin = path.join(tmpDir, 'typst')
    fs.writeFileSync(fakeBin, '#!/bin/sh\necho "typst 0.12.0 (abc)"\n', { mode: 0o755 })

    process.env.INKIVA_TYPST = fakeBin
    const runner = new ExternalCliRunner({
      spawnImpl: vi.fn((cmd, args, opts) => {
        expect(cmd).toBe(fakeBin)
        expect(args).toEqual(['--version'])
        expect(opts?.shell).toBe(false)
        const child = new MockChildProcess()
        queueMicrotask(() => {
          child.stdout.emit('data', Buffer.from('typst 0.12.0 (deadbeef)\n'))
          child.emit('close', 0, null)
        })
        return child as never
      }) as never
    })

    const probe = await probeTypstCli({ runner })
    expect(probe.available).toBe(true)
    expect(probe.executablePath).toBe(fakeBin)
    expect(probe.source).toBe('env')
    expect(probe.version).toBe('0.12.0')
    expect(probe.installUrl).toContain('typst.app')

    delete process.env.INKIVA_TYPST
    const missingProbe = await probeTypstCli({
      probeImpl: () => ({ available: false, executablePath: null, source: 'missing' })
    })
    expect(missingProbe.available).toBe(false)
    expect(missingProbe.executablePath).toBeNull()
    expect(missingProbe.version).toBeNull()
  })

  it('renders typst code blocks via diagramCliService + sanitizes SVG in diagramCliPlugin', async() => {
    const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'inkiva-typst-diagram-'))
    tempDirs.push(tmpDir)
    const fakeBin = path.join(tmpDir, 'typst')
    fs.writeFileSync(fakeBin, '#!/bin/sh\nexit 0\n', { mode: 0o755 })
    process.env.INKIVA_TYPST = fakeBin

    const probe = probeDiagramCli('typst')
    expect(probe.available).toBe(true)
    expect(probe.installUrl).toContain('typst.app')

    const spawnMock = vi.fn((cmd, args, opts) => {
      expect(cmd).toBe(fakeBin)
      expect(args).toEqual(['compile', '--format', 'svg', '-', '-'])
      expect(opts?.shell).toBe(false)
      const child = new MockChildProcess()
      queueMicrotask(() => {
        child.stdout.emit(
          'data',
          Buffer.from('<svg viewBox="0 0 100 40"><script>alert(1)</script><rect width="10" height="10"/></svg>')
        )
        child.emit('close', 0, null)
      })
      return child as never
    })
    const runner = new ExternalCliRunner({ spawnImpl: spawnMock as never })
    const rawRes = await renderDiagramWithCli(
      { type: 'typst', source: '= Hello Typst' },
      { runner }
    )
    expect(rawRes.status).toBe('ok')

    const ctx = new Context()
    ctx.plugin(diagramCliPlugin, {
      bridge: {
        probe: async() => probe,
        render: async(req) => await renderDiagramWithCli(req, { runner })
      }
    })
    const svc = ctx.get<DiagramCliService>(DIAGRAM_CLI_SERVICE_NAME)
    if (!svc) {
      throw new Error('diagramCliService not provided')
    }
    const sanitized = await svc.renderExternal({
      type: 'typst',
      source: '= Hello Typst'
    })
    expect(sanitized.status).toBe('ok')
    if (sanitized.status === 'ok') {
      expect(sanitized.svg).toContain('<rect')
      expect(sanitized.svg).not.toContain('<script')
    }
  })

  it('escapes untrusted Typst markup tokens and transpiles Markdown blocks safely', () => {
    const escaped = escapeTypstText('Use #import "evil.typ" & $x^2$ and *bold* _em_ [a] <lbl> @ref ~ `c` \\')
    expect(escaped).toContain('\\#import')
    expect(escaped).toContain('\\$x^2\\$')
    expect(escaped).toContain('\\*bold\\*')
    expect(escaped).toContain('\\_em\\_')
    expect(escaped).toContain('\\[a\\]')
    expect(escaped).toContain('\\<lbl\\>')
    expect(escaped).toContain('\\@ref')

    const doc = buildTypstDocument(
      [
        '---',
        'title: Typst Spec',
        'author: Alice',
        '---',
        '',
        '# Heading One',
        '',
        'Paragraph with **bold**, *italic*, ~~strike~~, ==mark==, `inline()` and [link](https://example.com).',
        '',
        '- [x] Done item',
        '- [ ] Todo item',
        '',
        '1. First step',
        '2. Second step',
        '',
        '> Quoted #raw-like text',
        '',
        '| Col A | Col B |',
        '| :--- | ---: |',
        '| `x` | $a + b$ |',
        '',
        '```typst',
        '#set page(paper: "a5")',
        '```',
        '',
        '$$',
        '\\frac{a}{b} + \\sqrt{c}',
        '$$',
        '',
        '![Diagram](./assets/arch.png)',
        '![Remote](https://example.com/pic.png)'
      ].join('\n'),
      {
        template: 'academic',
        paperSize: 'us-letter',
        margin: 'compact',
        title: 'Fallback Title'
      }
    )

    expect(doc).toContain('#set page(paper: "us-letter"')
    expect(doc).toContain('margin: (x: 1.4cm, y: 1.5cm)')
    expect(doc).toContain('#set heading(numbering: "1.1")')
    expect(doc).toContain('= Heading One')
    expect(doc).toContain('*bold*')
    expect(doc).toContain('_italic_')
    expect(doc).toContain('#strike[strike]')
    expect(doc).toContain('#highlight[mark]')
    expect(doc).toContain('#raw("inline()")')
    expect(doc).toContain('#link("https://example.com")[link]')
    expect(doc).toContain('#quote(block: true)[')
    expect(doc).toContain('#table(')
    expect(doc).toContain('#raw(block: true, lang: "typst", "#set page(paper: \\"a5\\")")')
    expect(doc).toContain('frac(a, b)')
    expect(doc).toContain('sqrt(c)')
    expect(doc).toContain('image("assets/arch.png")')
    expect(doc).toContain('#link("https://example.com/pic.png")')
    expect(doc).not.toContain('image("https://example.com/pic.png")')
  })

  it('compiles PDF atomically with shell: false, truncates stderr at 16 KB, and handles timeout', async() => {
    const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'inkiva-typst-export-'))
    tempDirs.push(tmpDir)
    const fakeBin = path.join(tmpDir, 'typst')
    fs.writeFileSync(fakeBin, '#!/bin/sh\nexit 0\n', { mode: 0o755 })
    const docDir = path.join(tmpDir, 'docs')
    fs.mkdirSync(docDir, { recursive: true })
    const targetPath = path.join(docDir, 'out.pdf')

    let capturedStdin = ''
    const spawnSuccess = vi.fn((cmd, args: string[], opts) => {
      expect(cmd).toBe(fakeBin)
      expect(opts?.shell).toBe(false)
      expect(args.slice(0, 5)).toEqual(['compile', '--root', docDir, '--format', 'pdf'])
      expect(args[5]).toBe('-')
      const tmpOut = args[6]
      expect(tmpOut).toContain('.inkiva-typst-')
      const child = new MockChildProcess()
      child.stdin.write = vi.fn((chunk: string) => {
        capturedStdin += chunk
      })
      child.stdin.end = vi.fn(() => {
        fs.writeFileSync(tmpOut, '%PDF-1.7\n')
        queueMicrotask(() => {
          child.emit('close', 0, null)
        })
      })
      return child as never
    })

    const successRes = await exportMarkdownViaTypst(
      {
        targetPath,
        markdown: '# Hello World',
        docDir,
        template: 'clean',
        paperSize: 'a4',
        margin: 'normal'
      },
      {
        probeImpl: () => ({ available: true, executablePath: fakeBin, source: 'env' }),
        runner: new ExternalCliRunner({ spawnImpl: spawnSuccess as never })
      }
    )

    expect(successRes.ok).toBe(true)
    expect(successRes.filePath).toBe(path.resolve(targetPath))
    expect(successRes.sizeBytes).toBeGreaterThan(0)
    expect(fs.existsSync(targetPath)).toBe(true)
    expect(capturedStdin).toContain('= Hello World')
    // Must never leave temp .md/.typ files next to user document
    expect(fs.readdirSync(docDir)).toEqual(['out.pdf'])

    // Compile error truncates stderr at 16 KB and cleans temp artifact
    const noisyErr = Buffer.alloc(EXTERNAL_CLI_STDERR_LIMIT_BYTES + 2048, 'e')
    const failTarget = path.join(docDir, 'fail.pdf')
    const spawnFail = vi.fn((_cmd, args: string[], opts) => {
      expect(opts?.shell).toBe(false)
      const tmpOut = args[6]
      fs.writeFileSync(tmpOut, 'partial')
      const child = new MockChildProcess()
      queueMicrotask(() => {
        child.stderr.emit('data', noisyErr)
        child.emit('close', 1, null)
      })
      return child as never
    })

    const failRes = await exportMarkdownViaTypst(
      {
        targetPath: failTarget,
        markdown: '# Broken',
        docDir,
        template: 'whitepaper',
        paperSize: 'a4',
        margin: 'normal'
      },
      {
        probeImpl: () => ({ available: true, executablePath: fakeBin, source: 'env' }),
        runner: new ExternalCliRunner({ spawnImpl: spawnFail as never })
      }
    )

    expect(failRes.ok).toBe(false)
    expect(failRes.errorCode).toBe('nonzero-exit')
    expect(failRes.stderrTruncated).toBe(true)
    expect(Buffer.byteLength(failRes.stderr ?? '', 'utf8')).toBeLessThanOrEqual(
      EXTERNAL_CLI_STDERR_LIMIT_BYTES
    )
    expect(fs.existsSync(failTarget)).toBe(false)
    expect(fs.readdirSync(docDir)).toEqual(['out.pdf'])

    // Timeout escalation SIGTERM -> SIGKILL
    vi.useFakeTimers()
    const timeoutProc = new MockChildProcess()
    const timeoutTarget = path.join(docDir, 'timeout.pdf')
    const timeoutPromise = exportMarkdownViaTypst(
      {
        targetPath: timeoutTarget,
        markdown: '# Slow',
        docDir,
        template: 'clean',
        paperSize: 'a4',
        margin: 'normal',
        timeoutMs: 1000
      },
      {
        probeImpl: () => ({ available: true, executablePath: fakeBin, source: 'env' }),
        runner: new ExternalCliRunner({
          spawnImpl: vi.fn((_c, _a, opts) => {
            expect(opts?.shell).toBe(false)
            return timeoutProc as never
          }) as never
        })
      }
    )

    await vi.advanceTimersByTimeAsync(1000)
    expect(timeoutProc.kill).toHaveBeenCalledWith('SIGTERM')
    await vi.advanceTimersByTimeAsync(2000)
    expect(timeoutProc.kill).toHaveBeenCalledWith('SIGKILL')
    timeoutProc.emit('close', null, 'SIGKILL')
    const timeoutRes = await timeoutPromise
    expect(timeoutRes.ok).toBe(false)
    expect(timeoutRes.errorCode).toBe('timeout')
  })

  it('keeps IPC contracts plain-object safe and exposes File -> Export -> PDF (Typst) & Command Palette entries', async() => {
    const reactiveLike = new Proxy<TypstPdfExportRequest>(
      {
        tabId: 'tab-1',
        markdown: '# Doc',
        pathname: '/docs/a.md',
        title: 'Doc',
        template: 'clean',
        paperSize: 'a4',
        margin: 'normal'
      },
      {}
    )
    const plain = toPlainTypstPdfExportRequest(reactiveLike)
    expect(plain).toEqual({
      tabId: 'tab-1',
      markdown: '# Doc',
      pathname: '/docs/a.md',
      title: 'Doc',
      template: 'clean',
      paperSize: 'a4',
      margin: 'normal'
    })

    type ProbeArgs = IpcInvokeChannels[typeof TYPST_EXPORT_CHANNELS.probe]['args']
    type ExportArgs = IpcInvokeChannels[typeof TYPST_EXPORT_CHANNELS.exportPdf]['args']
    type OpenSend = IpcMainEventChannels['mt::open-typst-export']
    const probeArgs: ProbeArgs = [{ refresh: true }]
    const exportArgs: ExportArgs = [plain]
    const openSend: OpenSend = []
    expect(probeArgs[0]?.refresh).toBe(true)
    expect(exportArgs[0].template).toBe('clean')
    expect(openSend).toEqual([])
    expect(TYPST_EXPORT_CHANNELS.probe).toBe('mt::typst-export::probe')
    expect(TYPST_EXPORT_CHANNELS.exportPdf).toBe('mt::typst-export::export-pdf')

    const { default: buildFileMenu } = await import('main_renderer/menu/templates/file')
    const fileMenu = buildFileMenu({ getAccelerator: () => null } as never, { getAll: () => ({ autoSave: false }) } as never, [])
    const fileSub = (fileMenu.submenu as MenuItemConstructorOptions[]) ?? []
    const exportEntry = fileSub.find((item) => Array.isArray(item.submenu) && item.submenu.some((sub) => sub.id === 'exportCenterMenuItem'))
    expect(exportEntry).toBeTruthy()
    expect((exportEntry!.submenu as MenuItemConstructorOptions[]).some((sub) => sub.id === 'exportTypstPdfMenuItem')).toBe(false)

    const { default: commands, getCommandsWithDescriptions } = await import('@/commands')
    await getCommandsWithDescriptions()
    const exportCmd = commands.find((c) => c.id === 'file.export-file')
    const subIds = exportCmd?.subcommands?.map((s) => s.id) ?? []
    expect(subIds).toContain('file.export-file-typst-pdf')
  })

  it('routes runTypstPdfExport through CLI probe, save dialog cancellation, and docDir export', async() => {
    const { runTypstPdfExport } = await import('../../../src/main/ipc/typstExport')

    const missingRes = await runTypstPdfExport(
      {} as never,
      {
        tabId: 'tab-1',
        markdown: '# Hi',
        pathname: '/docs/note.md',
        template: 'clean',
        paperSize: 'a4',
        margin: 'normal'
      },
      {
        probeTypst: async() => ({
          available: false,
          executablePath: null,
          version: null,
          source: 'missing',
          installUrl: 'https://typst.app/open-source/#download'
        }),
        showSaveDialog: vi.fn(),
        exportTypst: vi.fn(),
        getDocumentsDir: () => '/docs'
      }
    )
    expect(missingRes.ok).toBe(false)
    expect(missingRes.errorCode).toBe('typst-missing')

    const canceledRes = await runTypstPdfExport(
      {} as never,
      {
        tabId: 'tab-1',
        markdown: '# Hi',
        pathname: '/docs/note.md',
        template: 'clean',
        paperSize: 'a4',
        margin: 'normal'
      },
      {
        probeTypst: async() => ({
          available: true,
          executablePath: '/usr/local/bin/typst',
          version: '0.12.0',
          source: 'path',
          installUrl: 'https://typst.app/open-source/#download'
        }),
        showSaveDialog: async() => ({ canceled: true }),
        exportTypst: vi.fn(),
        getDocumentsDir: () => '/docs'
      }
    )
    expect(canceledRes.ok).toBe(false)
    expect(canceledRes.canceled).toBe(true)

    const exportMock = vi.fn(async(opts) => ({
      ok: true,
      filePath: opts.targetPath,
      sizeBytes: 1024
    }))
    const okRes = await runTypstPdfExport(
      {} as never,
      {
        tabId: 'tab-1',
        markdown: '# Hi',
        pathname: '/docs/note.md',
        template: 'whitepaper',
        paperSize: 'us-letter',
        margin: 'compact'
      },
      {
        probeTypst: async() => ({
          available: true,
          executablePath: '/usr/local/bin/typst',
          version: '0.12.0',
          source: 'path',
          installUrl: 'https://typst.app/open-source/#download'
        }),
        showSaveDialog: async() => ({ canceled: false, filePath: '/docs/note' }),
        exportTypst: exportMock,
        getDocumentsDir: () => '/docs'
      }
    )
    expect(okRes.ok).toBe(true)
    expect(okRes.filePath).toBe('/docs/note.pdf')
    expect(exportMock).toHaveBeenCalledWith(
      expect.objectContaining({
        targetPath: '/docs/note.pdf',
        docDir: '/docs',
        template: 'whitepaper',
        paperSize: 'us-letter',
        margin: 'compact'
      })
    )
  })

  it('ships complete 10-locale keys and accessible modal/toast controls in TypstExportDialog.vue', () => {
    const desktopRoot = path.resolve(path.dirname(new URL(import.meta.url).pathname), '../../..')
    const dialogSrc = fs.readFileSync(
      path.join(desktopRoot, 'src/renderer/src/components/typstExport/TypstExportDialog.vue'),
      'utf8'
    )
    expect(dialogSrc).toContain('role="dialog"')
    expect(dialogSrc).toContain('aria-modal="true"')
    expect(dialogSrc).toContain('typst-export-cli-missing')
    expect(dialogSrc).toContain('typst-export-success-toast')
    expect(dialogSrc).toContain('typst-export-show-in-folder')

    const locales = ['de', 'en', 'es', 'fr', 'ja', 'ko', 'pt', 'tr', 'zh-CN', 'zh-TW']
    for (const loc of locales) {
      const json = JSON.parse(
        fs.readFileSync(path.join(desktopRoot, `static/locales/${loc}.json`), 'utf8')
      ) as {
        menu?: { file?: { exportTypstPdf?: string } }
        commands?: { file?: { exportFileTypstPdf?: string } }
        export?: { typstPdf?: { templates?: { clean?: string; academic?: string; whitepaper?: string } } }
      }
      expect(json.menu?.file?.exportTypstPdf).toBeTruthy()
      expect(json.commands?.file?.exportFileTypstPdf).toBeTruthy()
      expect(json.export?.typstPdf?.templates?.clean).toBeTruthy()
      expect(json.export?.typstPdf?.templates?.academic).toBeTruthy()
      expect(json.export?.typstPdf?.templates?.whitepaper).toBeTruthy()
    }
  })
})
