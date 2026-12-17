export type PicListMode = 'http' | 'cli'

export interface UploaderTestResult {
  ok: boolean
  url?: string
  durationMs: number
  exitCode?: number | null
  timedOut?: boolean
  error?: string
  stderr?: string
  stderrTruncated?: boolean
}

export interface PicListTestRequest {
  mode: PicListMode
  port: number
  appPath: string
}

export interface CustomCliTestRequest {
  cliCommand: string
  cliArgs: string[]
}

export interface PicListStatusResult {
  mode: PicListMode
  httpReachable: boolean
  executableFound: boolean
  executablePath: string | null
  serverUrl: string
}

export interface PickExecutableRequest {
  kind: 'cli' | 'piclist'
}
