import fs from 'node:fs'
import path from 'node:path'

export interface CliPathTarget {
  filePath: string
  line?: number
  column?: number
}

const LINE_COL_SUFFIX_RE = /^(.*?):(\d+)(?::(\d+))?$/

/**
 * Parses a CLI path argument that may carry a `:line` or `:line:col` suffix.
 *
 * Checks filesystem existence for the literal path first so real filenames
 * containing `:digits` (e.g. `foo:12.md`) are never misparsed, and preserves
 * Windows drive prefixes such as `C:\repo\doc.md`.
 */
export function parseCliPathTarget(
  rawArg: string,
  workingDirectory: string,
  exists: (candidatePath: string) => boolean = fs.existsSync
): CliPathTarget {
  const resolvedRaw = path.resolve(workingDirectory, rawArg)
  if (exists(resolvedRaw)) {
    return { filePath: resolvedRaw, line: undefined, column: undefined }
  }

  const match = LINE_COL_SUFFIX_RE.exec(rawArg)
  if (!match) {
    return { filePath: resolvedRaw, line: undefined, column: undefined }
  }

  const [, rawPrefix, rawLine, rawColumn] = match
  if (!rawPrefix || /^[A-Za-z]$/.test(rawPrefix)) {
    return { filePath: resolvedRaw, line: undefined, column: undefined }
  }

  const parsedLine = Number.parseInt(rawLine, 10)
  const parsedColumn = rawColumn ? Number.parseInt(rawColumn, 10) : undefined
  const resolvedPrefix = path.resolve(workingDirectory, rawPrefix)

  if (!Number.isInteger(parsedLine) || parsedLine <= 0) {
    return { filePath: resolvedPrefix, line: undefined, column: undefined }
  }

  return {
    filePath: resolvedPrefix,
    line: parsedLine,
    column: parsedColumn && Number.isInteger(parsedColumn) && parsedColumn > 0 ? parsedColumn : undefined
  }
}
