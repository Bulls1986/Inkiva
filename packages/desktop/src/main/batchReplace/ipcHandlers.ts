import path from 'node:path'

import type {
  BatchReplaceApplyRequest,
  BatchReplaceApplyResult,
  BatchReplaceFileSelection,
  BatchReplaceOpenTabInput,
  BatchReplacePatternValidation,
  BatchReplacePreviewRequest,
  BatchReplacePreviewResult,
  BatchReplaceSearchOptions
} from '@shared/types/batchReplace'
import { validateBatchReplacePattern } from './batchReplaceEngine'

export interface BatchReplaceHandlerService {
  preview(request: BatchReplacePreviewRequest, scopeId?: number): Promise<BatchReplacePreviewResult>
  apply(request: BatchReplaceApplyRequest, scopeId?: number): Promise<BatchReplaceApplyResult>
  cancel(planId: string): boolean
}

export interface BatchReplaceHandlers {
  validatePattern(options: unknown): BatchReplacePatternValidation
  preview(request: unknown): Promise<BatchReplacePreviewResult>
  apply(request: unknown): Promise<BatchReplaceApplyResult>
  cancel(planId: unknown): boolean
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

const requireAbsolutePath = (value: unknown, name: string): string => {
  const str = requireString(value, name)
  if (!path.isAbsolute(str)) {
    throw new TypeError(`${name} must be an absolute path`)
  }
  return str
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

const requireStringArray = (value: unknown, name: string): string[] => {
  if (!Array.isArray(value) || value.some((item) => typeof item !== 'string')) {
    throw new TypeError(`${name} must be an array of strings`)
  }
  return value as string[]
}

const requireSearchOptions = (
  value: unknown,
  requireNonEmptyQuery = true
): BatchReplaceSearchOptions => {
  if (!isRecord(value)) {
    throw new TypeError('options must be an object')
  }
  const exclusions =
    value.exclusions === undefined ? undefined : requireStringArray(value.exclusions, 'exclusions')
  return {
    query: requireString(value.query, 'query', !requireNonEmptyQuery),
    replacement: requireString(value.replacement, 'replacement', true),
    isCaseSensitive: optionalBoolean(value.isCaseSensitive, 'isCaseSensitive'),
    isWholeWord: optionalBoolean(value.isWholeWord, 'isWholeWord'),
    isRegexp: optionalBoolean(value.isRegexp, 'isRegexp'),
    includeHidden: optionalBoolean(value.includeHidden, 'includeHidden'),
    ...(exclusions !== undefined ? { exclusions } : {})
  }
}

const requireOpenTabs = (value: unknown, name: string): BatchReplaceOpenTabInput[] | undefined => {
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
      ...(item.identityKey !== undefined
        ? { identityKey: item.identityKey as string | null }
        : {})
    }
  })
}

const requireSelections = (value: unknown): BatchReplaceFileSelection[] | undefined => {
  if (value === undefined) return undefined
  if (!Array.isArray(value)) {
    throw new TypeError('selections must be an array')
  }
  return value.map((item, idx) => {
    if (!isRecord(item)) {
      throw new TypeError(`selections[${idx}] must be an object`)
    }
    const selectedMatchIds =
      item.selectedMatchIds === undefined
        ? undefined
        : requireStringArray(item.selectedMatchIds, `selections[${idx}].selectedMatchIds`)
    return {
      filePath: requireAbsolutePath(item.filePath, `selections[${idx}].filePath`),
      ...(selectedMatchIds !== undefined ? { selectedMatchIds } : {})
    }
  })
}

export const createBatchReplaceHandlers = (
  service: BatchReplaceHandlerService,
  scopeId?: number
): BatchReplaceHandlers => ({
  validatePattern(options) {
    const validated = requireSearchOptions(options, false)
    return validateBatchReplacePattern(validated)
  },

  async preview(request) {
    if (!isRecord(request)) {
      throw new TypeError('preview request must be an object')
    }
    const rootPath = requireAbsolutePath(request.rootPath, 'rootPath')
    const options = requireSearchOptions(request.options, true)
    const openTabs = requireOpenTabs(request.openTabs, 'openTabs')
    const normalized: BatchReplacePreviewRequest = {
      rootPath,
      options,
      ...(openTabs !== undefined ? { openTabs } : {})
    }
    return scopeId === undefined ? service.preview(normalized) : service.preview(normalized, scopeId)
  },

  async apply(request) {
    if (!isRecord(request)) {
      throw new TypeError('apply request must be an object')
    }
    const planId = requireString(request.planId, 'planId')
    const selections = requireSelections(request.selections)
    const createProtectionSnapshots = optionalBoolean(
      request.createProtectionSnapshots,
      'createProtectionSnapshots'
    )
    const snapshotLabel =
      request.snapshotLabel === undefined
        ? undefined
        : requireString(request.snapshotLabel, 'snapshotLabel', true)
    const currentOpenTabs = requireOpenTabs(request.currentOpenTabs, 'currentOpenTabs')
    const normalized: BatchReplaceApplyRequest = {
      planId,
      ...(selections !== undefined ? { selections } : {}),
      ...(createProtectionSnapshots !== undefined ? { createProtectionSnapshots } : {}),
      ...(snapshotLabel !== undefined ? { snapshotLabel } : {}),
      ...(currentOpenTabs !== undefined ? { currentOpenTabs } : {})
    }
    return scopeId === undefined ? service.apply(normalized) : service.apply(normalized, scopeId)
  },

  cancel(planId) {
    const validPlanId = requireString(planId, 'planId')
    return service.cancel(validPlanId)
  }
})
