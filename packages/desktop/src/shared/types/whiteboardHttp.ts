export type WhiteboardElementKind =
  | 'rect'
  | 'rounded-rect'
  | 'ellipse'
  | 'text'
  | 'arrow'

export interface WhiteboardElement {
  id: string
  kind: WhiteboardElementKind
  x: number
  y: number
  width: number
  height: number
  x2?: number
  y2?: number
  rx?: number
  text?: string
  stroke?: string
  fill?: string
  strokeWidth?: number
  fontSize?: number
}

export interface WhiteboardDocument {
  schemaVersion: 1
  width: number
  height: number
  gridSize: number
  snapToGrid: boolean
  elements: WhiteboardElement[]
}

export type WhiteboardCommand =
  | { type: 'add'; element: WhiteboardElement }
  | { type: 'remove'; elementId: string }
  | { type: 'update'; elementId: string; patch: Partial<Omit<WhiteboardElement, 'id'>> }
  | { type: 'replace-all'; elements: WhiteboardElement[] }

export type WhiteboardParseResult =
  | {
    ok: true
    document: WhiteboardDocument
    strippedVectors: string[]
    recoveredFromMetadata: boolean
  }
  | {
    ok: false
    code: 'INVALID_SVG' | 'SECURITY_BLOCKED'
    error: string
    strippedVectors: string[]
  }

export interface WhiteboardLiveLinkAdapter {
  id: string
  kind: 'svg-whiteboard'
  matchesHref: (href: string) => boolean
  inspectSvgSource: (svgText: string) => {
    isWhiteboard: boolean
    elementCount: number
    securityViolations: string[]
    summaryText: string
  }
}

export type HttpAllowedMethod = 'GET' | 'POST' | 'PUT' | 'PATCH' | 'DELETE' | 'HEAD'

export interface ParsedHttpLiveBlock {
  method: HttpAllowedMethod
  rawUrl: string
  headers: Record<string, string>
  body: string
  placeholders: string[]
}

export type HttpLiveBlockErrorCode =
  | 'PLUGIN_DISABLED'
  | 'EXPLICIT_TRIGGER_REQUIRED'
  | 'OFFLINE_BLOCKED'
  | 'ENCRYPTED_BLOCKED'
  | 'PARSE_ERROR'
  | 'INVALID_URL'
  | 'BLOCKED_PROTOCOL'
  | 'SSRF_BLOCKED'
  | 'TRANSPORT_ERROR'

export interface HttpLiveBlockTransportRequest {
  method: HttpAllowedMethod
  url: string
  headers: Record<string, string>
  body: string
  timeoutMs: number
  maxResponseBytes: number
}

export interface HttpLiveBlockTransportResponse {
  status: number
  statusText: string
  headers: Record<string, string>
  body: string
  durationMs: number
  truncated?: boolean
}

export interface HttpLiveBlockTransport {
  send: (request: HttpLiveBlockTransportRequest) => Promise<HttpLiveBlockTransportResponse>
}

export interface HttpLiveBlockExecuteOptions {
  source: string
  env?: Record<string, string>
  offlineMode?: boolean
  isEncryptedDocument?: boolean
  documentContent?: string
  pluginEnabled?: boolean
  userExplicitTrigger?: boolean
  allowLocalhost?: boolean
  allowedHosts?: readonly string[]
  timeoutMs?: number
  maxResponseBytes?: number
  transport: HttpLiveBlockTransport
}

export type HttpLiveBlockExecuteResult =
  | {
    ok: true
    request: {
      method: HttpAllowedMethod
      redactedUrl: string
      redactedHeaders: Record<string, string>
    }
    response: HttpLiveBlockTransportResponse
  }
  | {
    ok: false
    code: HttpLiveBlockErrorCode
    error: string
  }
