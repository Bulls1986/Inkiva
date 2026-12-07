import path from 'node:path'

import type {
  OrphanImageOpenTabInput,
  OrphanImageScanRequest,
  OrphanImageScanResult,
  OrphanImageTrashRequest,
  OrphanImageTrashResult
} from '@shared/types/orphanImages'

export interface OrphanImageHandlerService {
  scan(request: OrphanImageScanRequest, scopeId?: number): Promise<OrphanImageScanResult>
  trash(request: OrphanImageTrashRequest, scopeId?: number): Promise<OrphanImageTrashResult>
}

export interface OrphanImageHandlers {
  scan(request: unknown): Promise<OrphanImageScanResult>
  trash(request: unknown): Promise<OrphanImageTrashResult>
}

const isRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === 'object' && value !== null && !Array.isArray(value)

const requireString = (value: unknown, name: string, allowEmpty = false): string => {
  if (typeof value !== 'string') {
    throw new TypeError(`${name} must be a string`)
  }
  if (!allowEmpty && value.length === 0) {
    throw new TypeError(`${name} must not be empty`)
  }
  return value
}

const requireNullableAbsolutePath = (value: unknown, name: string): string | null => {
  if (value === null || value === undefined) return null
  const str = requireString(value, name)
  if (!path.isAbsolute(str)) {
    throw new TypeError(`${name} must be an absolute path or null`)
  }
  return str
}

const requireAbsolutePathArray = (value: unknown, name: string): string[] => {
  if (!Array.isArray(value)) {
    throw new TypeError(`${name} must be an array`)
  }
  return value.map((item, idx) => {
    const str = requireString(item, `${name}[${idx}]`)
    if (!path.isAbsolute(str)) {
      throw new TypeError(`${name}[${idx}] must be an absolute path`)
    }
    return str
  })
}

const optionalBoolean = (value: unknown, name: string): boolean | undefined => {
  if (value === undefined) return undefined
  if (typeof value !== 'boolean') {
    throw new TypeError(`${name} must be a boolean`)
  }
  return value
}

const optionalNumber = (value: unknown, name: string): number | undefined => {
  if (value === undefined) return undefined
  if (typeof value !== 'number' || !Number.isFinite(value)) {
    throw new TypeError(`${name} must be a finite number`)
  }
  return value
}

const requireOpenTabs = (value: unknown, name: string): OrphanImageOpenTabInput[] | undefined => {
  if (value === undefined) return undefined
  if (!Array.isArray(value)) {
    throw new TypeError(`${name} must be an array`)
  }
  return value.map((item, idx) => {
    if (!isRecord(item)) {
      throw new TypeError(`${name}[${idx}] must be an object`)
    }
    if (typeof item.isSaved !== 'boolean') {
      throw new TypeError(`${name}[${idx}].isSaved must be a boolean`)
    }
    const windowId = optionalNumber(item.windowId, `${name}[${idx}].windowId`)
    if (
      item.identityKey !== undefined &&
      item.identityKey !== null &&
      typeof item.identityKey !== 'string'
    ) {
      throw new TypeError(`${name}[${idx}].identityKey must be a string or null`)
    }
    return {
      tabId: requireString(item.tabId, `${name}[${idx}].tabId`),
      pathname: requireString(item.pathname, `${name}[${idx}].pathname`, true),
      markdown: requireString(item.markdown, `${name}[${idx}].markdown`, true),
      isSaved: item.isSaved,
      ...(windowId !== undefined ? { windowId } : {}),
      ...(item.identityKey !== undefined ? { identityKey: item.identityKey as string | null } : {})
    }
  })
}

const normalizeScanRequest = (value: unknown): OrphanImageScanRequest => {
  if (!isRecord(value)) {
    throw new TypeError('scan request must be an object')
  }
  const rootPath = requireNullableAbsolutePath(value.rootPath, 'rootPath')
  const currentFilePath = requireNullableAbsolutePath(value.currentFilePath, 'currentFilePath')
  const openTabs = requireOpenTabs(value.openTabs, 'openTabs')
  const imagePreferRelativeDirectory = optionalBoolean(
    value.imagePreferRelativeDirectory,
    'imagePreferRelativeDirectory'
  )
  let imageRelativeDirectoryBase: 'file' | 'folder' | undefined
  if (value.imageRelativeDirectoryBase !== undefined) {
    if (
      value.imageRelativeDirectoryBase !== 'file' &&
      value.imageRelativeDirectoryBase !== 'folder'
    ) {
      throw new TypeError('imageRelativeDirectoryBase must be file or folder')
    }
    imageRelativeDirectoryBase = value.imageRelativeDirectoryBase
  }
  const imageRelativeDirectoryName =
    value.imageRelativeDirectoryName === undefined
      ? undefined
      : requireString(value.imageRelativeDirectoryName, 'imageRelativeDirectoryName', true)
  const explicitAssetDirectories =
    value.explicitAssetDirectories === undefined
      ? undefined
      : requireAbsolutePathArray(value.explicitAssetDirectories, 'explicitAssetDirectories')

  return {
    rootPath,
    currentFilePath,
    ...(openTabs !== undefined ? { openTabs } : {}),
    ...(imagePreferRelativeDirectory !== undefined ? { imagePreferRelativeDirectory } : {}),
    ...(imageRelativeDirectoryBase !== undefined ? { imageRelativeDirectoryBase } : {}),
    ...(imageRelativeDirectoryName !== undefined ? { imageRelativeDirectoryName } : {}),
    ...(explicitAssetDirectories !== undefined ? { explicitAssetDirectories } : {})
  }
}

export const createOrphanImageHandlers = (
  service: OrphanImageHandlerService,
  scopeId?: number
): OrphanImageHandlers => ({
  async scan(request) {
    const normalized = normalizeScanRequest(request)
    return scopeId === undefined ? service.scan(normalized) : service.scan(normalized, scopeId)
  },

  async trash(request) {
    if (!isRecord(request)) {
      throw new TypeError('trash request must be an object')
    }
    const base = normalizeScanRequest(request)
    const filePaths = requireAbsolutePathArray(request.filePaths, 'filePaths')
    const normalized: OrphanImageTrashRequest = {
      ...base,
      filePaths
    }
    return scopeId === undefined ? service.trash(normalized) : service.trash(normalized, scopeId)
  }
})
