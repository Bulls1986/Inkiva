import type {
  BatchReplaceApplyResult,
  BatchReplaceFileOutcome,
  BatchReplaceFileSelection,
  BatchReplaceFileSummary,
  BatchReplaceMatch
} from '@shared/types/batchReplace'

export type BatchReplaceSelectionMap = Record<string, string[]>

export interface BatchReplaceFileSelectionState {
  checked: boolean
  indeterminate: boolean
  selectedCount: number
}

export interface BatchReplaceSelectionSummary {
  fileCount: number
  matchCount: number
  dirtyFiles: BatchReplaceFileSummary[]
  dirtyOtherWindowFiles: BatchReplaceFileSummary[]
  cleanOpenFiles: BatchReplaceFileSummary[]
  unopenedFiles: BatchReplaceFileSummary[]
}

export interface BatchReplaceMatchDiffParts {
  prefix: string
  matchText: string
  replacementText: string
  suffix: string
}

export interface BatchReplaceOutcomeSummary {
  hasIssues: boolean
  completedFileCount: number
  totalTargetFiles: number
  issueOutcomes: BatchReplaceFileOutcome[]
}

const MAX_PREFIX_PREVIEW_CHARS = 18
const MAX_SUFFIX_PREVIEW_CHARS = 36

const padTwoDigits = (value: number): string => String(value).padStart(2, '0')

export const formatBatchReplaceSnapshotLabel = (now: Date = new Date()): string => {
  const year = now.getFullYear()
  const month = padTwoDigits(now.getMonth() + 1)
  const day = padTwoDigits(now.getDate())
  const hours = padTwoDigits(now.getHours())
  const minutes = padTwoDigits(now.getMinutes())
  return `[Batch Replace] ${year}-${month}-${day} ${hours}:${minutes}`
}

export const initializeBatchReplaceSelection = (
  files: BatchReplaceFileSummary[]
): BatchReplaceSelectionMap => {
  const selection: BatchReplaceSelectionMap = {}
  for (const file of files) {
    selection[file.filePath] = file.matches.map((match) => match.id)
  }
  return selection
}

export const toggleBatchReplaceFileSelection = (
  current: BatchReplaceSelectionMap,
  file: BatchReplaceFileSummary,
  checked: boolean
): BatchReplaceSelectionMap => ({
  ...current,
  [file.filePath]: checked ? file.matches.map((match) => match.id) : []
})

export const toggleBatchReplaceMatchSelection = (
  current: BatchReplaceSelectionMap,
  filePath: string,
  matchId: string,
  checked: boolean
): BatchReplaceSelectionMap => {
  const existing = current[filePath] ?? []
  const next = checked
    ? existing.includes(matchId)
      ? existing
      : [...existing, matchId]
    : existing.filter((id) => id !== matchId)
  return {
    ...current,
    [filePath]: next
  }
}

export const getFileSelectionState = (
  selection: BatchReplaceSelectionMap,
  file: BatchReplaceFileSummary
): BatchReplaceFileSelectionState => {
  const selectedIds = new Set(selection[file.filePath] ?? [])
  const selectedCount = file.matches.reduce(
    (acc, match) => (selectedIds.has(match.id) ? acc + 1 : acc),
    0
  )
  const totalCount = file.matches.length
  return {
    checked: totalCount > 0 && selectedCount === totalCount,
    indeterminate: selectedCount > 0 && selectedCount < totalCount,
    selectedCount
  }
}

export const countSelectedBatchReplace = (
  selection: BatchReplaceSelectionMap,
  files: BatchReplaceFileSummary[]
): BatchReplaceSelectionSummary => {
  let fileCount = 0
  let matchCount = 0
  const dirtyFiles: BatchReplaceFileSummary[] = []
  const dirtyOtherWindowFiles: BatchReplaceFileSummary[] = []
  const cleanOpenFiles: BatchReplaceFileSummary[] = []
  const unopenedFiles: BatchReplaceFileSummary[] = []

  for (const file of files) {
    const { selectedCount } = getFileSelectionState(selection, file)
    if (selectedCount === 0) continue

    fileCount += 1
    matchCount += selectedCount
    if (file.targetKind === 'dirty-current-window') {
      dirtyFiles.push(file)
    } else if (file.targetKind === 'dirty-other-window') {
      dirtyOtherWindowFiles.push(file)
    } else if (
      file.targetKind === 'clean-current-window' ||
      file.targetKind === 'clean-other-window'
    ) {
      cleanOpenFiles.push(file)
    } else {
      unopenedFiles.push(file)
    }
  }

  return {
    fileCount,
    matchCount,
    dirtyFiles,
    dirtyOtherWindowFiles,
    cleanOpenFiles,
    unopenedFiles
  }
}

export const buildBatchReplaceSelections = (
  selection: BatchReplaceSelectionMap,
  files: BatchReplaceFileSummary[]
): BatchReplaceFileSelection[] => {
  const selections: BatchReplaceFileSelection[] = []
  for (const file of files) {
    const allowed = new Set(selection[file.filePath] ?? [])
    const selectedMatchIds = file.matches
      .filter((match) => allowed.has(match.id))
      .map((match) => match.id)
    if (selectedMatchIds.length > 0) {
      selections.push({
        filePath: file.filePath,
        selectedMatchIds
      })
    }
  }
  return selections
}

const truncateLeft = (text: string, maxChars: number): string => {
  if (text.length <= maxChars) return text
  return `…${text.slice(text.length - maxChars)}`
}

const truncateRight = (text: string, maxChars: number): string => {
  if (text.length <= maxChars) return text
  return `${text.slice(0, maxChars)}…`
}

const resolveSlice = (
  line: string,
  singleLineMatch: string,
  zeroBasedStart: number,
  rawEnd: number
): { start: number; end: number } => {
  if (line.slice(zeroBasedStart, rawEnd) === singleLineMatch) {
    return { start: zeroBasedStart, end: rawEnd }
  }
  const fallbackIndex = singleLineMatch ? line.indexOf(singleLineMatch) : -1
  if (fallbackIndex >= 0) {
    return { start: fallbackIndex, end: fallbackIndex + singleLineMatch.length }
  }
  return { start: zeroBasedStart, end: rawEnd }
}

export const buildMatchDiffParts = (match: BatchReplaceMatch): BatchReplaceMatchDiffParts => {
  const line = match.lineText
  const zeroBasedStart = Math.max(0, Math.min(line.length, match.column - 1))
  const singleLineMatch = match.matchText.split(/\r?\n/)[0] ?? match.matchText
  const rawEnd = Math.min(line.length, zeroBasedStart + singleLineMatch.length)
  const exactSlice = resolveSlice(line, singleLineMatch, zeroBasedStart, rawEnd)

  return {
    prefix: truncateLeft(line.slice(0, exactSlice.start), MAX_PREFIX_PREVIEW_CHARS),
    matchText: match.matchText,
    replacementText: match.replacementText,
    suffix: truncateRight(line.slice(exactSlice.end), MAX_SUFFIX_PREVIEW_CHARS)
  }
}

export const summarizeBatchReplaceOutcomes = (
  result: BatchReplaceApplyResult
): BatchReplaceOutcomeSummary => {
  const issueOutcomes = result.outcomes.filter(
    (outcome) =>
      outcome.status === 'failed' ||
      outcome.status === 'skipped' ||
      outcome.status === 'cancelled'
  )
  const completedFileCount = result.outcomes.filter(
    (outcome) =>
      outcome.status === 'updated-disk' || outcome.status === 'pending-tab-update'
  ).length
  return {
    hasIssues: issueOutcomes.length > 0 || result.cancelledByShutdown,
    completedFileCount,
    totalTargetFiles: result.outcomes.length,
    issueOutcomes
  }
}
