export type ExternalDiagramCliType = 'd2' | 'plantuml' | 'typst'

export const DIAGRAM_CLI_CHANNELS = {
  probe: 'mt::diagram-cli::probe',
  render: 'mt::diagram-cli::render'
} as const

export interface DiagramCliProbeRequest {
  type: ExternalDiagramCliType
  refresh?: boolean
}

export interface DiagramCliProbeResult {
  type: ExternalDiagramCliType
  available: boolean
  executablePath: string | null
  source: 'explicit' | 'env' | 'path' | 'missing'
  installUrl: string
}

export interface DiagramCliRenderRequest {
  type: ExternalDiagramCliType
  source: string
  refreshProbe?: boolean
  timeoutMs?: number
}

export type DiagramCliRenderResponse =
  | {
    status: 'ok'
    type: ExternalDiagramCliType
    svg: string
    cached: boolean
    executablePath: string | null
  }
  | {
    status: 'cli-missing'
    type: ExternalDiagramCliType
    cli: ExternalDiagramCliType
    executablePath: null
    installUrl: string
    message: string
    stderr: string
  }
  | {
    status: 'compile-error'
    type: ExternalDiagramCliType
    cli: ExternalDiagramCliType
    message: string
    stderr: string
    stderrTruncated: boolean
    exitCode?: number | null
  }
