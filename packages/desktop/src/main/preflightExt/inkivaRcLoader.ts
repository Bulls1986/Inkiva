import fs from 'node:fs/promises'
import path from 'node:path'
import {
  INKIVA_RC_FILENAME,
  INKIVA_RC_MAX_BYTES,
  validateInkivaRcPayload
} from '@shared/preflightExt/inkivaRcSchema'
import type { InkivaRcLoadResult } from '@shared/types/preflightExt'
import { isPathWithinRealRoot } from '../workspaceRead/workspaceReadService'

export async function loadProjectInkivaRc(
  workspaceRoot: string | null | undefined
): Promise<InkivaRcLoadResult> {
  if (!workspaceRoot || typeof workspaceRoot !== 'string' || workspaceRoot.includes('\0')) {
    return { ok: true, found: false, config: null, warnings: [] }
  }

  let realRoot: string
  try {
    realRoot = await fs.realpath(workspaceRoot)
    const rootStat = await fs.stat(realRoot)
    if (!rootStat.isDirectory()) {
      return { ok: true, found: false, config: null, warnings: [] }
    }
  } catch {
    return { ok: true, found: false, config: null, warnings: [] }
  }

  const candidate = path.join(realRoot, INKIVA_RC_FILENAME)
  let lstat: Awaited<ReturnType<typeof fs.lstat>>
  try {
    lstat = await fs.lstat(candidate)
  } catch (err) {
    const code = (err as NodeJS.ErrnoException)?.code
    if (code === 'ENOENT') {
      return { ok: true, found: false, config: null, warnings: [] }
    }
    return {
      ok: false,
      found: false,
      config: null,
      warnings: [],
      errorCode: 'io-error',
      message: err instanceof Error ? err.message : 'Failed to inspect .inkivarc.json'
    }
  }

  if (lstat.isSymbolicLink()) {
    try {
      const realTarget = await fs.realpath(candidate)
      if (!isPathWithinRealRoot(realRoot, realTarget)) {
        return {
          ok: false,
          found: true,
          config: null,
          warnings: [],
          errorCode: 'symlink-escape',
          message: '.inkivarc.json symlink escapes workspace root'
        }
      }
    } catch {
      return {
        ok: false,
        found: true,
        config: null,
        warnings: [],
        errorCode: 'symlink-escape',
        message: 'Broken symlink for .inkivarc.json'
      }
    }
  }

  try {
    const stat = await fs.stat(candidate)
    if (!stat.isFile()) {
      return {
        ok: false,
        found: true,
        config: null,
        warnings: [],
        errorCode: 'invalid-schema',
        message: '.inkivarc.json must be a regular file'
      }
    }
    if (stat.size > INKIVA_RC_MAX_BYTES) {
      return {
        ok: false,
        found: true,
        config: null,
        warnings: [],
        errorCode: 'size-limit',
        message: `.inkivarc.json exceeds 256 KB limit (${INKIVA_RC_MAX_BYTES} bytes)`
      }
    }
    const raw = await fs.readFile(candidate, 'utf8')
    return validateInkivaRcPayload(raw)
  } catch (err) {
    return {
      ok: false,
      found: true,
      config: null,
      warnings: [],
      errorCode: 'io-error',
      message: err instanceof Error ? err.message : 'Failed to read .inkivarc.json'
    }
  }
}
