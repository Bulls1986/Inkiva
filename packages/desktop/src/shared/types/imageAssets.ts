export const IMAGE_ASSETS_CHANNELS = {
  saveToTemp: 'mt::image-asset::save-to-temp',
  migrateTemp: 'mt::image-asset::migrate-temp',
  cleanupTemp: 'mt::image-asset::cleanup-temp',
  cleanupStaleTemp: 'mt::image-asset::cleanup-stale-temp',
  deleteCreatedCopy: 'mt::image-asset::delete-created-copy',
  checkTargetExists: 'mt::image-asset::check-target-exists',
  pickFolder: 'mt::image-asset::pick-folder',
  scanFolderMatches: 'mt::image-asset::scan-folder-matches',
  copyMatchedImage: 'mt::image-asset::copy-matched-image',
  checkMissingLocal: 'mt::image-asset::check-missing-local'
} as const

export type ImageStorageStrategy = 'assets' | 'global' | 'keep'
export type ImageCollisionMode = 'rename' | 'overwrite'

export interface SaveImageToTempRequest {
  tabInstanceId: string
  srcPath?: string
  data?: unknown
  baseName: string
  ext?: string
}

export type SaveImageToTempResult =
  | {
    ok: true
    filePath: string
    fileName: string
    tempRoot: string
  }
  | {
    ok: false
    error: string
  }

export interface MigrateTempImagesRequest {
  tabInstanceId: string
  strategy: 'assets' | 'global'
  documentPath: string
  relativeDirName?: string
  filePaths: string[]
}

export interface MigratedTempImageItem {
  originalPath: string
  newPath: string
  fileName: string
  markdownSrc: string
  allowedRootDir: string
  createdNewCopy: true
}

export type MigrateTempImagesResult =
  | {
    ok: true
    migrated: MigratedTempImageItem[]
    failed: Array<{ originalPath: string; error: string }>
    targetDir: string
  }
  | {
    ok: false
    error: string
    migrated: MigratedTempImageItem[]
    failed: Array<{ originalPath: string; error: string }>
  }

export interface CleanupTempImagesRequest {
  tabInstanceId: string
}

export interface CleanupTempImagesResult {
  ok: boolean
  removed: boolean
  error?: string
}

export interface CleanupStaleTempImagesRequest {
  retainedTabIds?: string[]
  maxAgeMs?: number
}

export interface CleanupStaleTempImagesResult {
  ok: boolean
  removed: string[]
  skipped: string[]
}

export interface DeleteCreatedAssetCopyRequest {
  filePath: string
  allowedRootDir: string
  createdByInkiva: boolean
  otherReferenceCount: number
}

export interface DeleteCreatedAssetCopyResult {
  ok: boolean
  deleted: boolean
  reason?:
    | 'not-created-by-inkiva'
    | 'invalid-path'
    | 'symlink-rejected'
    | 'outside-allowed-root'
    | 'still-referenced'
    | 'not-found'
    | 'io-error'
  error?: string
}

export interface CheckImageTargetExistsRequest {
  outputDir: string
  fileName: string
}

export interface CheckImageTargetExistsResult {
  exists: boolean
  suggestedFileName: string
  suggestedPath: string
  existingFileNames: string[]
}

export interface MissingImageRefInput {
  rawSrc: string
  fileName: string
  alt?: string
}

export interface ScanFolderMissingImagesRequest {
  folderPath: string
  missingItems: MissingImageRefInput[]
  documentPath: string | null
  copyToAssets: boolean
  relativeDirName?: string
}

export interface MissingImageMatchResult {
  rawSrc: string
  fileName: string
  status: 'found' | 'not-found'
  matchedPath?: string
  newMarkdownSrc?: string
}

export interface ScanFolderMissingImagesResult {
  ok: boolean
  matches: MissingImageMatchResult[]
  error?: string
}

export interface CopyMatchedImageRequest {
  srcPath: string
  documentPath: string
  relativeDirName?: string
  overwrite?: boolean
}

export type CopyMatchedImageResult =
  | {
    ok: true
    filePath: string
    fileName: string
    markdownSrc: string
    allowedRootDir: string
    createdNewCopy: boolean
  }
  | {
    ok: false
    error: string
  }

export interface CheckMissingLocalImagesRequest {
  documentPath: string | null
  rawSrcList: string[]
}

export interface CheckMissingLocalImagesResult {
  missingRawSrcs: string[]
}

export interface ImageAssetsAPI {
  saveToTemp(request: SaveImageToTempRequest): Promise<SaveImageToTempResult>
  migrateTemp(request: MigrateTempImagesRequest): Promise<MigrateTempImagesResult>
  cleanupTemp(request: CleanupTempImagesRequest): Promise<CleanupTempImagesResult>
  cleanupStaleTemp(request?: CleanupStaleTempImagesRequest): Promise<CleanupStaleTempImagesResult>
  deleteCreatedCopy(request: DeleteCreatedAssetCopyRequest): Promise<DeleteCreatedAssetCopyResult>
  checkTargetExists(request: CheckImageTargetExistsRequest): Promise<CheckImageTargetExistsResult>
  pickFolder(): Promise<string | null>
  scanFolderMatches(request: ScanFolderMissingImagesRequest): Promise<ScanFolderMissingImagesResult>
  copyMatchedImage(request: CopyMatchedImageRequest): Promise<CopyMatchedImageResult>
  checkMissingLocal(request: CheckMissingLocalImagesRequest): Promise<CheckMissingLocalImagesResult>
}
