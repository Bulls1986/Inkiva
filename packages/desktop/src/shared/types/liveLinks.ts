export const LIVE_LINKS_CHANNELS = {
  readTarget: 'mt::live-links::read-target'
} as const

export const LIVE_LINKS_MAX_FILE_BYTES = 1024 * 1024
export const LIVE_LINKS_DEFAULT_MAX_CSV_ROWS = 2000

export type LiveLinkAdapterKind =
  | 'table-csv'
  | 'source-lines'
  | 'metric-json'
  | 'metric-csv'
  | 'code-fence'

export interface LiveLinkAdapter<TInput = unknown, TOutput = unknown> {
  readonly id: string
  readonly kind: LiveLinkAdapterKind
  render(input: TInput): TOutput | Promise<TOutput>
}

export interface LiveLinkRegistry {
  register<TInput, TOutput>(adapter: LiveLinkAdapter<TInput, TOutput>): () => void
  unregister(id: string): boolean
  get(id: string): LiveLinkAdapter | undefined
  listByKind(kind: LiveLinkAdapterKind): LiveLinkAdapter[]
  list(): LiveLinkAdapter[]
}

export type TableAggregationOp = 'sum' | 'avg' | 'count'

export interface ColumnAggregationResult {
  colIndex: number
  header: string
  numericCount: number
  sum: number
  avg: number
  count: number
}

export interface CsvParseOptions {
  maxRows?: number
  delimiter?: string
}

export interface CsvTableData {
  headers: string[]
  rows: string[][]
  truncated: boolean
  totalParsedRows: number
}

export type SvgChartKind = 'bar' | 'line' | 'pie'

export interface SvgChartSpec {
  kind: SvgChartKind
  title?: string
  labels: string[]
  values: number[]
  width?: number
  height?: number
}

export interface SourceLineReference {
  label: string
  relativePath: string
  startLine: number
  endLine: number
  raw: string
}

export type SourceLineExtractResult =
  | {
    ok: true
    degraded: false
    relativePath: string
    language: string
    startLine: number
    endLine: number
    totalLines: number
    lines: Array<{ lineNumber: number; text: string }>
    text: string
  }
  | {
    ok: false
    degraded: true
    code:
      | 'FILE_MISSING'
      | 'RANGE_OUT_OF_BOUNDS'
      | 'PATH_ESCAPED'
      | 'ENCRYPTED_BLOCKED'
      | 'FILE_TOO_LARGE'
      | 'INVALID_REFERENCE'
    reason: string
  }

export interface CodeFenceMetadata {
  language: string
  rawMeta: string
  title?: string
  highlightedLines: number[]
  diffMode: boolean
  showLineNumbers: boolean
  startLineNumber: number
}

export interface CodeFenceLineAnnotation {
  lineNumber: number
  text: string
  highlighted: boolean
  diffKind?: 'add' | 'del' | 'neutral'
}

export interface MetricPointerReference {
  kind: 'json' | 'csv'
  relativePath: string
  pointer: string
  raw: string
}

export type MetricQueryResult =
  | {
    ok: true
    degraded: false
    kind: 'json' | 'csv'
    rawValue: string | number | boolean | null
    formattedValue: string
  }
  | {
    ok: false
    degraded: true
    code: 'FORBIDDEN_KEY' | 'NOT_FOUND' | 'INVALID_POINTER' | 'INVALID_JSON' | 'INVALID_CSV'
    reason: string
  }

export interface LiveLinkReadTargetRequest {
  sourceFilePath: string
  relativePath: string
  maxBytes?: number
}

export type LiveLinkReadTargetResult =
  | {
    ok: true
    realPath: string
    content: string
    byteLength: number
  }
  | {
    ok: false
    code:
      | 'NO_WORKSPACE_ROOT'
      | 'INVALID_PATH'
      | 'PATH_ESCAPED'
      | 'SYMLINK_BLOCKED'
      | 'ENCRYPTED_BLOCKED'
      | 'FILE_TOO_LARGE'
      | 'NOT_REGULAR_FILE'
      | 'READ_ERROR'
    error: string
  }

export interface LiveLinksAPI {
  readTarget: (request: LiveLinkReadTargetRequest) => Promise<LiveLinkReadTargetResult>
}

export const toPlainLiveLinkReadTargetRequest = (
  request: LiveLinkReadTargetRequest
): LiveLinkReadTargetRequest => ({
  sourceFilePath: String(request?.sourceFilePath ?? ''),
  relativePath: String(request?.relativePath ?? ''),
  ...(typeof request?.maxBytes === 'number' && Number.isFinite(request.maxBytes)
    ? { maxBytes: Math.max(1, Math.trunc(request.maxBytes)) }
    : {})
})
