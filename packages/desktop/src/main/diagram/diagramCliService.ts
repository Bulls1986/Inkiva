import type {
  DiagramCliProbeResult,
  DiagramCliRenderRequest,
  DiagramCliRenderResponse,
  ExternalDiagramCliType
} from '@shared/types/diagramCli'
import {
  EXTERNAL_CLI_DEFAULT_TIMEOUT_MS,
  probeCliTool,
  sharedExternalCliRunner,
  type CliProbeResult,
  type ExternalCliRunner,
  type ProbeCliOptions
} from '../utils/externalCliRunner'

interface DiagramCliSpec {
  command: string
  envVar: string
  args: readonly string[]
  installUrl: string
}

const DIAGRAM_CLI_SPECS: Record<ExternalDiagramCliType, DiagramCliSpec> = {
  d2: {
    command: 'd2',
    envVar: 'INKIVA_D2',
    args: ['-', '-'],
    installUrl: 'https://d2lang.com/tour/install'
  },
  plantuml: {
    command: 'plantuml',
    envVar: 'INKIVA_PLANTUML',
    args: ['-tsvg', '-pipe'],
    installUrl: 'https://plantuml.com/starting'
  },
  typst: {
    command: 'typst',
    envVar: 'INKIVA_TYPST',
    args: ['compile', '--format', 'svg', '-', '-'],
    installUrl: 'https://typst.app/open-source/#download'
  }
}

export interface DiagramCliServiceOptions {
  probeImpl?: (command: string, options?: ProbeCliOptions) => CliProbeResult
  runner?: ExternalCliRunner
}

export function probeDiagramCli(
  type: ExternalDiagramCliType,
  options: DiagramCliServiceOptions = {}
): DiagramCliProbeResult {
  const spec = DIAGRAM_CLI_SPECS[type]
  const probe = (options.probeImpl ?? probeCliTool)(spec.command, {
    envVar: spec.envVar
  })
  return {
    type,
    available: probe.available,
    executablePath: probe.executablePath,
    source: probe.source,
    installUrl: spec.installUrl
  }
}

export async function renderDiagramWithCli(
  request: DiagramCliRenderRequest,
  options: DiagramCliServiceOptions = {}
): Promise<DiagramCliRenderResponse> {
  const spec = DIAGRAM_CLI_SPECS[request.type]
  const probe = probeDiagramCli(request.type, options)
  if (!probe.available || !probe.executablePath) {
    return {
      status: 'cli-missing',
      type: request.type,
      cli: request.type,
      executablePath: null,
      installUrl: spec.installUrl,
      message: `Local ${spec.command} CLI was not found on PATH or ${spec.envVar}.`,
      stderr: ''
    }
  }

  const runner = options.runner ?? sharedExternalCliRunner
  if (request.refreshProbe) {
    runner.clearCache()
  }

  const runResult = await runner.run({
    command: probe.executablePath,
    args: spec.args,
    stdin: request.source,
    timeoutMs: request.timeoutMs ?? EXTERNAL_CLI_DEFAULT_TIMEOUT_MS,
    cacheNamespace: `diagram:${request.type}`
  })

  if (!runResult.ok) {
    if (runResult.errorCode === 'cli-missing') {
      return {
        status: 'cli-missing',
        type: request.type,
        cli: request.type,
        executablePath: null,
        installUrl: spec.installUrl,
        message: runResult.message || `Local ${spec.command} CLI executable is unavailable.`,
        stderr: runResult.stderr
      }
    }
    return {
      status: 'compile-error',
      type: request.type,
      cli: request.type,
      message: runResult.message || `${spec.command} failed to render diagram`,
      stderr: runResult.stderr || runResult.message || '',
      stderrTruncated: runResult.stderrTruncated,
      exitCode: runResult.exitCode
    }
  }

  const svgOutput = runResult.stdout.trim()
  if (!/<svg[\s>]/i.test(svgOutput)) {
    return {
      status: 'compile-error',
      type: request.type,
      cli: request.type,
      message: `${spec.command} exited 0 without producing valid SVG output`,
      stderr: runResult.stderr || runResult.stdout.slice(0, 512),
      stderrTruncated: runResult.stderrTruncated,
      exitCode: runResult.exitCode
    }
  }

  return {
    status: 'ok',
    type: request.type,
    svg: svgOutput,
    cached: runResult.cached,
    executablePath: probe.executablePath
  }
}
