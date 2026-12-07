import path from 'node:path'

import type {
  BatchReplaceApplyRequest,
  BatchReplaceApplyResult,
  BatchReplaceBaseline,
  BatchReplaceFilePlan,
  BatchReplaceFileSelection,
  BatchReplaceFileTargetKind,
  BatchReplaceMatch,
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

const VALID_TARGET_KINDS = new Set<BatchReplaceFileTargetKind>([
  'dirty-current-window',
  'clean-current-window',
  'dirty-other-window',
  'clean-other-window',
  'unopened'
])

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

const requireBaseline = (value: unknown, name: string): BatchReplaceBaseline | null => {
  if (value === null) return null
  if (!isRecord(value)) {
    throw new TypeError(`${name} must be an object or null`)
  }
  if (
    value.identityKey !== null &&
    typeof value.identityKey !== 'string'
  ) {
    throw new TypeError(`${name}.identityKey must be a string or null`)
  }
  if (typeof value.mtimeMs !== 'number' || !Number.isFinite(value.mtimeMs)) {
    throw new TypeError(`${name}.mtimeMs must be a finite number`)
  }
  if (typeof value.isBom !== 'boolean') {
    throw new TypeError(`${name}.isBom must be a boolean`)
  }
  if (value.lineEnding !== 'lf' && value.lineEnding !== 'crlf') {
    throw new TypeError(`${name}.lineEnding must be lf or crlf`)
  }
  return {
    identityKey: value.identityKey,
    realpath: requireAbsolutePath(value.realpath, `${name}.realpath`),
    mtimeMs: value.mtimeMs,
    sha256: requireString(value.sha256, `${name}.sha256`),
    encoding: requireString(value.encoding, `${name}.encoding`),
    isBom: value.isBom,
    lineEnding: value.lineEnding
  }
}

const requireMatches = (value: unknown, name: string): BatchReplaceMatch[] => {
  if (!Array.isArray(value)) {
    throw new TypeError(`${name} must be an array`)
  }
  return value.map((item, idx) => {
    if (!isRecord(item)) {
      throw new TypeError(`${name}[${idx}] must be an object`)
    }
    const startOffset = optionalNumber(item.startOffset, `${name}[${idx}].startOffset`)
    const endOffset = optionalNumber(item.endOffset, `${name}[${idx}].endOffset`)
    const line = optionalNumber(item.line, `${name}[${idx}].line`)
    const column = optionalNumber(item.column, `${name}[${idx}].column`)
    if (
      startOffset === undefined ||
      endOffset === undefined ||
      line === undefined ||
      column === undefined
    ) {
      throw new TypeError(`${name}[${idx}] offsets and position must be finite numbers`)
    }
    return {
      id: requireString(item.id, `${name}[${idx}].id`),
      startOffset,
      endOffset,
      line,
      column,
      lineText: requireString(item.lineText, `${name}[${idx}].lineText`, true),
      matchText: requireString(item.matchText, `${name}[${idx}].matchText`, true),
      replacementText: requireString(item.replacementText, `${name}[${idx}].replacementText`, true)
    }
  })
}

const requireFilePlans = (value: unknown): BatchReplaceFilePlan[] => {
  if (!Array.isArray(value)) {
    throw new TypeError('plan.files must be an array')
  }
  return value.map((item, idx) => {
    if (!isRecord(item)) {
      throw new TypeError(`plan.files[${idx}] must be an object`)
    }
    if (
      typeof item.targetKind !== 'string' ||
      !VALID_TARGET_KINDS.has(item.targetKind as BatchReplaceFileTargetKind)
    ) {
      throw new TypeError(`plan.files[${idx}].targetKind is invalid`)
    }
    const ownerWindowId = optionalNumber(
      item.ownerWindowId,
      `plan.files[${idx}].ownerWindowId`
    )
    const tabId =
      item.tabId === undefined
        ? undefined
        : requireString(item.tabId, `plan.files[${idx}].tabId`)
    return {
      filePath: requireAbsolutePath(item.filePath, `plan.files[${idx}].filePath`),
      relativePath: requireString(item.relativePath, `plan.files[${idx}].relativePath`),
      targetKind: item.targetKind as BatchReplaceFileTargetKind,
      ...(tabId !== undefined ? { tabId } : {}),
      ...(ownerWindowId !== undefined ? { ownerWindowId } : {}),
      beforeMarkdown: requireString(item.beforeMarkdown, `plan.files[${idx}].beforeMarkdown`, true),
      afterMarkdown: requireString(item.afterMarkdown, `plan.files[${idx}].afterMarkdown`, true),
      baseline: requireBaseline(item.baseline, `plan.files[${idx}].baseline`),
      matches: requireMatches(item.matches, `plan.files[${idx}].matches`)
    }
  })
}

const requirePreviewResult = (value: unknown): BatchReplacePreviewResult => {
  if (!isRecord(value)) {
    throw new TypeError('plan must be an object')
  }
  const totalFilesScanned = optionalNumber(value.totalFilesScanned, 'plan.totalFilesScanned')
  const skippedScanFiles = optionalNumber(value.skippedScanFiles, 'plan.skippedScanFiles')
  const totalMatches = optionalNumber(value.totalMatches, 'plan.totalMatches')
  if (
    totalFilesScanned === undefined ||
    skippedScanFiles === undefined ||
    totalMatches === undefined
  ) {
    throw new TypeError('plan numeric counters must be finite numbers')
  }
  if (typeof value.patternValid !== 'boolean') {
    throw new TypeError('plan.patternValid must be a boolean')
  }
  return {
    planId: requireString(value.planId, 'plan.planId'),
    rootPath: requireAbsolutePath(value.rootPath, 'plan.rootPath'),
    patternValid: value.patternValid,
    ...(value.patternError !== undefined
      ? { patternError: requireString(value.patternError, 'plan.patternError', true) }
      : {}),
    totalFilesScanned,
    skippedScanFiles,
    files: requireFilePlans(value.files),
    totalMatches,
    warnings: requireStringArray(value.warnings, 'plan.warnings')
  }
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
    const plan = requirePreviewResult(request.plan)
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
      plan,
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
