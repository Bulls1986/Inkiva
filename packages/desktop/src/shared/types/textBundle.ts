export type TextBundleErrorCode =
  | 'unsafe-path'
  | 'symlink-blocked'
  | 'invalid-bundle'
  | 'limit-exceeded'
  | 'permission'
  | 'io-error'
  | 'unknown'

export interface TextBundleImportRequest {
  sourcePath: string
  outputParentDir?: string
}

export interface TextBundleImportResult {
  ok: boolean
  canceled?: boolean
  sourcePath?: string
  markdownPath?: string
  outputDir?: string
  imageCount: number
  errorCode?: TextBundleErrorCode
  message?: string
}

export const TEXTBUNDLE_CHANNELS = {
  pickAndImport: 'mt::textbundle::pick-and-import',
  importPath: 'mt::textbundle::import-path'
} as const
