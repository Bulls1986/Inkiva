import fs from 'node:fs/promises'
import path from 'node:path'
import { ipcMain } from 'electron'
import { INKIVA_BENCH_CHANNELS } from '@shared/types/inkivaBench'

export interface InkivaBenchIpcRegistrar {
  handle: (
    channel: string,
    listener: (_event: unknown, absPath: string) => Promise<string>
  ) => void
}

/**
 * Strictly opt-in gate: returns true only when `INKIVA_BENCH_MODE === '1'`.
 */
export const isInkivaBenchModeEnabled = (
  env: Readonly<Record<string, string | undefined>> = process.env
): boolean => env.INKIVA_BENCH_MODE === '1'

/**
 * Resolves and validates a fixture path strictly inside `fixturesDir`.
 * Rejects relative paths, null bytes, sibling prefix spoofing, symlinks
 * escaping `fixturesDir`, and non-file targets.
 */
export const resolveValidatedFixturePath = async(
  rawPath: unknown,
  fixturesDir: string | undefined
): Promise<string> => {
  if (typeof fixturesDir !== 'string' || fixturesDir.trim() === '') {
    throw new Error('INKIVA_BENCH_FIXTURES_DIR is not configured')
  }
  if (typeof rawPath !== 'string' || rawPath.length === 0 || rawPath.includes('\0')) {
    throw new Error('Invalid fixture path')
  }
  if (!path.isAbsolute(rawPath)) {
    throw new Error('Fixture path must be absolute')
  }

  const realRoot = await fs.realpath(path.resolve(fixturesDir))
  const realTarget = await fs.realpath(path.resolve(rawPath))
  const rel = path.relative(realRoot, realTarget)
  if (!rel || rel.startsWith('..') || path.isAbsolute(rel)) {
    throw new Error('Fixture path escapes INKIVA_BENCH_FIXTURES_DIR')
  }

  const stat = await fs.stat(realTarget)
  if (!stat.isFile()) {
    throw new Error('Fixture target is not a regular file')
  }
  return realTarget
}

/**
 * Registers the minimal benchmark IPC handler only when `INKIVA_BENCH_MODE === '1'`.
 * Default runtime performs zero IPC registration.
 */
export const registerInkivaBenchHandlers = (
  ipc: InkivaBenchIpcRegistrar = ipcMain,
  env: Readonly<Record<string, string | undefined>> = process.env
): void => {
  if (!isInkivaBenchModeEnabled(env)) return

  ipc.handle(INKIVA_BENCH_CHANNELS.readFixture, async(_event, absPath: string) => {
    const validated = await resolveValidatedFixturePath(absPath, env.INKIVA_BENCH_FIXTURES_DIR)
    return fs.readFile(validated, 'utf8')
  })
}
