import type { WriteScopeMeta } from './files'

export const ASSETS_RENAME_CHANNELS = {
  inspect: 'mt::assets-rename::inspect',
  execute: 'mt::assets-rename::execute'
} as const

export interface AssetsRenameOpenTabInput {
  windowId?: number
  tabId?: string
  pathname: string
  markdown: string
  isSaved: boolean
}

export interface AssetsRenameInspectRequest {
  fromPath: string
  toPath: string
  rootPath?: string | null
  openTabs?: AssetsRenameOpenTabInput[]
}

export interface AssetsRenameInspectResult {
  hasAssetsDir: boolean
  oldAssetsDir: string | null
  newAssetsDir: string | null
  oldAssetsName: string | null
  newAssetsName: string | null
  imageCount: number
  isShared: boolean
  isFailClosedShared: boolean
  sharedByDocuments: string[]
  referenceCountInSourceDoc: number
  warnings: string[]
}

export interface AssetsRenameExecuteRequest {
  fromPath: string
  toPath: string
  rootPath?: string | null
  renameAssetsDir: boolean
  openTabs?: AssetsRenameOpenTabInput[]
  writeMeta?: WriteScopeMeta
}

export interface AssetsRenameExecuteResult {
  ok: boolean
  error?: string
  assetsRenamed: boolean
  actualAssetsDir?: string | null
  actualDocPath?: string
  rollbackFailed?: boolean
  rewriteFailed?: boolean
  oldAssetsDir: string | null
  newAssetsDir: string | null
  fromPath: string
  toPath: string
  rewrittenMarkdown?: string
  rewrittenCount: number
  isShared: boolean
  sharedByDocuments: string[]
}
