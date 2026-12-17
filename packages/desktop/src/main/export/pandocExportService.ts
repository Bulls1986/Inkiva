import { spawn } from 'node:child_process'
import { randomUUID } from 'node:crypto'
import fsPromises from 'node:fs/promises'
import path from 'node:path'
import { isFile2 } from 'common/filesystem'
import { PANDOC_EXPORT_EXTENSIONS, type PandocExportFormat } from '../utils/exportTarget'

/**
 * BL-014a: export Markdown to DOCX/ODT through the user's local Pandoc CLI.
 *
 * Hard constraints (see BL-014 product spec):
 * - strictly `spawn(command, args, { shell: false })` — never string commands;
 * - latest (possibly unsaved) content is fed via stdin so no temp input file
 *   is ever written next to user documents;
 * - the artifact lands atomically: Pandoc writes to a temp file in the target
 *   directory, and it is renamed only on success;
 * - bounded stderr capture (16KB) and a hard timeout (SIGTERM → SIGKILL).
 */

export type PandocExportErrorCode =
  | 'pandoc-missing'
  | 'timeout'
  | 'nonzero-exit'
  | 'permission'
  | 'busy'
  | 'io-error'
  | 'unknown'

export interface PandocExportResult {
  ok: boolean
  /** Absolute path of the exported artifact on success. */
  filePath?: string
  errorCode?: PandocExportErrorCode
  /** Human-readable description for UI display. */
  message?: string
  /** Pandoc stderr, truncated to {@link PANDOC_STDERR_LIMIT_BYTES}. */
  stderr?: string
  stderrTruncated?: boolean
  exitCode?: number | null
  /** Artifact size in bytes on success. */
  sizeBytes?: number
}

export interface PandocExportOptions {
  format: PandocExportFormat
  /** Absolute (or cwd-relative) path of the export target (.docx/.odt). */
  targetPath: string
  /** Latest Markdown content, including unsaved drafts. */
  markdown: string
  /** Source document directory, used for `--resource-path` image resolution. */
  docDir?: string | null
  /** Defaults to 60s. */
  timeoutMs?: number
  /** Test/injection: explicit pandoc executable (default: INKIVA_PANDOC or `pandoc`). */
  pandocCommand?: string
  /** Test/injection: directory for the atomic temp artifact (default: target directory). */
  tempDir?: string
  /** BL-063: optional bibliography file (.bib / .json) passed with `--citeproc`. */
  bibliographyPath?: string | null
  /** BL-063: optional CSL style file passed with `--csl=`. */
  cslPath?: string | null
}

export const PANDOC_STDERR_LIMIT_BYTES = 16 * 1024
export const PANDOC_DEFAULT_TIMEOUT_MS = 60_000
const PANDOC_KILL_GRACE_MS = 2_000
const PANDOC_INPUT_FORMAT = 'gfm+tex_math_dollars+yaml_metadata_block'

const inFlightTargets = new Set<string>()

export const isPandocExportInFlight = (targetPath: string): boolean =>
  inFlightTargets.has(path.resolve(targetPath))

export const resolvePandocCommand = (): string => {
  const envPath = process.env.INKIVA_PANDOC
  if (envPath && isFile2(envPath)) {
    return envPath
  }
  return 'pandoc'
}

const mapSpawnErrorCode = (err: NodeJS.ErrnoException): PandocExportErrorCode => {
  if (err.code === 'ENOENT') return 'pandoc-missing'
  if (err.code === 'EACCES' || err.code === 'EPERM') return 'permission'
  return 'unknown'
}

const mapRenameErrorCode = (err: NodeJS.ErrnoException): PandocExportErrorCode => {
  if (err.code === 'EACCES' || err.code === 'EPERM') return 'permission'
  if (err.code === 'EBUSY') return 'busy'
  return 'io-error'
}

const buildResourcePath = (docDir?: string | null): string => {
  const parts: string[] = []
  if (docDir) {
    const resolved = path.resolve(docDir)
    if (!parts.includes(resolved)) parts.push(resolved)
  }
  const cwd = process.cwd()
  if (!parts.includes(cwd)) parts.push(cwd)
  return parts.join(path.delimiter)
}

export const buildPandocArgs = (options: PandocExportOptions, tmpOutput: string): string[] => {
  const args = [
    '-f',
    PANDOC_INPUT_FORMAT,
    '-t',
    options.format,
    '-o',
    tmpOutput,
    `--resource-path=${buildResourcePath(options.docDir)}`
  ]
  const bibliographyPath = options.bibliographyPath?.trim()
  if (bibliographyPath) {
    args.push('--citeproc', `--bibliography=${bibliographyPath}`)
    const cslPath = options.cslPath?.trim()
    if (cslPath) {
      args.push(`--csl=${cslPath}`)
    }
  }
  return args
}

export const exportMarkdownViaPandoc = async(
  options: PandocExportOptions
): Promise<PandocExportResult> => {
  if (!PANDOC_EXPORT_EXTENSIONS[options.format]) {
    throw new RangeError(`Unsupported Pandoc export format: ${options.format}`)
  }
  const targetPath = path.resolve(options.targetPath)
  if (inFlightTargets.has(targetPath)) {
    return {
      ok: false,
      errorCode: 'busy',
      message: 'An export is already in progress for this file. Please wait for it to finish.'
    }
  }
  inFlightTargets.add(targetPath)

  try {
    const command = options.pandocCommand ?? resolvePandocCommand()
    const timeoutMs = options.timeoutMs ?? PANDOC_DEFAULT_TIMEOUT_MS
    const tempDir = options.tempDir ?? path.dirname(targetPath)
    const tmpOutput = path.join(
      tempDir,
      `.inkiva-pandoc-${randomUUID()}${PANDOC_EXPORT_EXTENSIONS[options.format]}.tmp`
    )
    const args = buildPandocArgs(options, tmpOutput)

    return await new Promise<PandocExportResult>((resolve) => {
      let settled = false
      let timedOut = false
      let graceTimer: NodeJS.Timeout | null = null
      const stderrChunks: Buffer[] = []
      let stderrBytes = 0
      let stderrTruncated = false

      const finish = (result: PandocExportResult): void => {
        if (settled) return
        settled = true
        clearTimeout(timeoutTimer)
        if (graceTimer) clearTimeout(graceTimer)
        resolve(result)
      }

      const child = spawn(command, args, {
        shell: false,
        stdio: ['pipe', 'ignore', 'pipe']
      })

      const timeoutTimer = setTimeout(() => {
        timedOut = true
        child.kill('SIGTERM')
        graceTimer = setTimeout(() => {
          child.kill('SIGKILL')
        }, PANDOC_KILL_GRACE_MS)
      }, timeoutMs)

      child.stdin.on('error', () => {
        // Pandoc may exit before draining stdin (EPIPE); the exit/close path decides the outcome.
      })
      child.stdin.end(options.markdown, 'utf8')

      child.stderr.on('data', (chunk: Buffer) => {
        if (stderrBytes >= PANDOC_STDERR_LIMIT_BYTES) {
          stderrTruncated = true
          return
        }
        const room = PANDOC_STDERR_LIMIT_BYTES - stderrBytes
        if (chunk.length > room) {
          stderrChunks.push(chunk.subarray(0, room))
          stderrBytes += room
          stderrTruncated = true
        } else {
          stderrChunks.push(chunk)
          stderrBytes += chunk.length
        }
      })

      const stderrText = (): string | undefined =>
        stderrBytes > 0 ? Buffer.concat(stderrChunks).toString('utf8') : undefined

      child.on('error', (err: NodeJS.ErrnoException) => {
        const code = mapSpawnErrorCode(err)
        void fsPromises.rm(tmpOutput, { force: true }).catch(() => undefined)
        finish({
          ok: false,
          errorCode: code,
          message:
            code === 'pandoc-missing'
              ? 'Pandoc was not found. Install Pandoc or set INKIVA_PANDOC to its executable path.'
              : `Failed to launch Pandoc: ${err.message}`,
          stderr: stderrText(),
          stderrTruncated: stderrTruncated || undefined
        })
      })

      child.on('close', (code, signal) => {
        void (async() => {
          if (timedOut) {
            await fsPromises.rm(tmpOutput, { force: true }).catch(() => undefined)
            finish({
              ok: false,
              errorCode: 'timeout',
              message: `Pandoc did not finish within ${Math.round(timeoutMs / 1000)}s and was terminated.`,
              stderr: stderrText(),
              stderrTruncated: stderrTruncated || undefined
            })
            return
          }
          if (code === null) {
            await fsPromises.rm(tmpOutput, { force: true }).catch(() => undefined)
            finish({
              ok: false,
              errorCode: 'unknown',
              message: `Pandoc terminated by signal ${signal ?? 'unknown'}.`,
              stderr: stderrText(),
              stderrTruncated: stderrTruncated || undefined
            })
            return
          }
          if (code !== 0) {
            // Pandoc may have written a partial artifact before failing; never
            // leave temp files behind in the target directory.
            await fsPromises.rm(tmpOutput, { force: true }).catch(() => undefined)
            finish({
              ok: false,
              errorCode: 'nonzero-exit',
              message: `Pandoc exited with code ${code}.`,
              exitCode: code,
              stderr: stderrText(),
              stderrTruncated: stderrTruncated || undefined
            })
            return
          }

          const stat = await fsPromises.stat(tmpOutput).catch(() => null)
          if (!stat || !stat.isFile() || stat.size === 0) {
            await fsPromises.rm(tmpOutput, { force: true }).catch(() => undefined)
            finish({
              ok: false,
              errorCode: 'io-error',
              message: 'Pandoc finished but produced no output file.',
              exitCode: code
            })
            return
          }

          try {
            await fsPromises.rename(tmpOutput, targetPath)
          } catch (err) {
            await fsPromises.rm(tmpOutput, { force: true }).catch(() => undefined)
            const errorCode = mapRenameErrorCode(err as NodeJS.ErrnoException)
            finish({
              ok: false,
              errorCode,
              message:
                errorCode === 'busy'
                  ? 'The target file may be open in another program (Word/WPS). Close it and try again, or pick another file name.'
                  : `Failed to write the export file: ${(err as Error).message}`,
              exitCode: code
            })
            return
          }

          const finalStat = await fsPromises.stat(targetPath).catch(() => null)
          finish({
            ok: true,
            filePath: targetPath,
            sizeBytes: finalStat?.size,
            exitCode: code,
            stderr: stderrText(),
            stderrTruncated: stderrTruncated || undefined
          })
        })()
      })
    })
  } finally {
    inFlightTargets.delete(targetPath)
  }
}
