import { randomUUID } from 'node:crypto'
import fsPromises from 'node:fs/promises'
import path from 'node:path'
import { buildTypstDocument } from '@shared/typst/markdownToTypst'
import {
  TYPST_INSTALL_URL,
  type TypstCliProbeResult,
  type TypstMarginPreset,
  type TypstPaperSize,
  type TypstPdfExportErrorCode,
  type TypstPdfExportResponse,
  type TypstTemplateId
} from '@shared/types/typstExport'
import {
  EXTERNAL_CLI_DEFAULT_TIMEOUT_MS,
  probeCliTool,
  sharedExternalCliRunner,
  type CliProbeResult,
  type ExternalCliErrorCode,
  type ExternalCliRunner,
  type ProbeCliOptions
} from '../utils/externalCliRunner'

export interface TypstExportServiceOptions {
  probeImpl?: (command: string, options?: ProbeCliOptions) => CliProbeResult
  runner?: ExternalCliRunner
}

export interface TypstPdfExportOptions {
  targetPath: string
  markdown: string
  docDir?: string | null
  title?: string | null
  template: TypstTemplateId
  paperSize: TypstPaperSize
  margin: TypstMarginPreset
  fontSizePt?: number
  fontFamily?: string
  timeoutMs?: number
  tempDir?: string
}

const inFlightTargets = new Set<string>()

function parseTypstVersion(stdout: string): string | null {
  const match = /typst(?:\.exe)?\s+([^\s\r\n]+)/i.exec(stdout)
  return match ? match[1] : null
}

function mapExternalErrorCode(code: ExternalCliErrorCode | undefined): TypstPdfExportErrorCode {
  switch (code) {
    case 'cli-missing':
      return 'typst-missing'
    case 'timeout':
      return 'timeout'
    case 'nonzero-exit':
      return 'nonzero-exit'
    case 'permission':
      return 'permission'
    default:
      return 'unknown'
  }
}

function mapRenameErrorCode(err: NodeJS.ErrnoException): TypstPdfExportErrorCode {
  if (err.code === 'EACCES' || err.code === 'EPERM') return 'permission'
  if (err.code === 'EBUSY') return 'busy'
  return 'io-error'
}

export async function probeTypstCli(
  options: TypstExportServiceOptions = {}
): Promise<TypstCliProbeResult> {
  const probe = (options.probeImpl ?? probeCliTool)('typst', {
    envVar: 'INKIVA_TYPST'
  })

  if (!probe.available || !probe.executablePath) {
    return {
      available: false,
      executablePath: null,
      version: null,
      source: probe.source,
      installUrl: TYPST_INSTALL_URL
    }
  }

  const runner = options.runner ?? sharedExternalCliRunner
  const versionRes = await runner.run({
    command: probe.executablePath,
    args: ['--version'],
    timeoutMs: 5_000,
    useCache: false
  })

  return {
    available: true,
    executablePath: probe.executablePath,
    version: versionRes.ok ? parseTypstVersion(versionRes.stdout) : null,
    source: probe.source,
    installUrl: TYPST_INSTALL_URL
  }
}

export async function exportMarkdownViaTypst(
  options: TypstPdfExportOptions,
  deps: TypstExportServiceOptions = {}
): Promise<TypstPdfExportResponse> {
  const targetPath = path.resolve(options.targetPath)
  if (inFlightTargets.has(targetPath)) {
    return {
      ok: false,
      errorCode: 'busy',
      message: 'An export is already in progress for this file. Please wait for it to finish.'
    }
  }
  inFlightTargets.add(targetPath)

  let tmpOutput: string | null = null
  try {
    const probe = (deps.probeImpl ?? probeCliTool)('typst', {
      envVar: 'INKIVA_TYPST'
    })
    if (!probe.available || !probe.executablePath) {
      return {
        ok: false,
        errorCode: 'typst-missing',
        message: 'Local typst CLI was not found on PATH or INKIVA_TYPST.'
      }
    }

    const tempDir = options.tempDir ?? path.dirname(targetPath)
    tmpOutput = path.join(tempDir, `.inkiva-typst-${randomUUID()}.pdf.tmp`)

    const typstSource = buildTypstDocument(options.markdown, {
      template: options.template,
      paperSize: options.paperSize,
      margin: options.margin,
      title: options.title,
      fontSizePt: options.fontSizePt,
      fontFamily: options.fontFamily
    })

    const args: string[] = ['compile']
    if (options.docDir) {
      args.push('--root', path.resolve(options.docDir))
    }
    args.push('--format', 'pdf', '-', tmpOutput)

    const runner = deps.runner ?? sharedExternalCliRunner
    const runRes = await runner.run({
      command: probe.executablePath,
      args,
      stdin: typstSource,
      cwd: options.docDir ? path.resolve(options.docDir) : undefined,
      timeoutMs: options.timeoutMs ?? EXTERNAL_CLI_DEFAULT_TIMEOUT_MS,
      useCache: false
    })

    if (!runRes.ok) {
      return {
        ok: false,
        errorCode: mapExternalErrorCode(runRes.errorCode),
        message: runRes.message || 'Typst failed to export PDF',
        stderr: runRes.stderr || runRes.message || '',
        stderrTruncated: runRes.stderrTruncated,
        exitCode: runRes.exitCode
      }
    }

    try {
      await fsPromises.rename(tmpOutput, targetPath)
      tmpOutput = null
      const stat = await fsPromises.stat(targetPath)
      return {
        ok: true,
        filePath: targetPath,
        sizeBytes: stat.size
      }
    } catch (err) {
      const errno = err as NodeJS.ErrnoException
      return {
        ok: false,
        errorCode: mapRenameErrorCode(errno),
        message: errno.message || 'Failed to finalize exported PDF file'
      }
    }
  } finally {
    inFlightTargets.delete(targetPath)
    if (tmpOutput) {
      await fsPromises.rm(tmpOutput, { force: true }).catch(() => undefined)
    }
  }
}
