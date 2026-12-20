import { app, ipcMain } from 'electron'
import { rgPath } from '@vscode/ripgrep'
import { MARKDOWN_INCLUSIONS } from 'common/filesystem/paths'
import type { BootInfo } from '@shared/types/ipc'
import { mainPerformance } from '../performance/runtime'

const ENV_ALLOWLIST = [
  'NODE_ENV',
  'PERF_TESTING',
  'INKIVA_E2E_RENDERER_STARTUP_DELAY_MS',
  'APPIMAGE',
  'INKIVA_VERSION',
  'INKIVA_VERSION_STRING',
  'INKIVA_PERF_CAPTURE',
  'INKIVA_PERF_SAMPLE_INTERVAL_MS',
  'INKIVA_RIPGREP_PATH',
  'INKIVA_KERNEL',
  'PATH',
  'HOME'
]

const pickEnv = (): Record<string, string> => {
  const out: Record<string, string> = {}
  for (const key of ENV_ALLOWLIST) {
    const value = process.env[key]
    if (value !== undefined) out[key] = value
  }
  if (process.env.INKIVA_BENCH_MODE === '1') {
    out.INKIVA_BENCH_MODE = '1'
  }
  return out
}

const resolveRipgrepBinary = (): string => {
  if (process.env.INKIVA_RIPGREP_PATH) {
    return process.env.INKIVA_RIPGREP_PATH
  }
  return rgPath.replace(/\bapp\.asar\b/, 'app.asar.unpacked')
}

const buildBootInfo = (): BootInfo => ({
  platform: process.platform,
  arch: process.arch,
  versions: {
    node: process.versions.node,
    chrome: process.versions.chrome,
    electron: process.versions.electron
  },
  env: pickEnv(),
  paths: {
    ripgrepBinary: resolveRipgrepBinary(),
    resources: process.resourcesPath,
    userData: app.getPath('userData'),
    cwd: process.cwd()
  },
  MARKDOWN_INCLUSIONS: [...MARKDOWN_INCLUSIONS],
  performance: mainPerformance.getBootInfo()
})

let cached: BootInfo | null = null

export const registerBootInfo = (): void => {
  ipcMain.on('mt::boot-info', (event) => {
    if (!cached) cached = buildBootInfo()
    event.returnValue = cached
  })
  ipcMain.handle('mt::boot-info-async', () => {
    if (!cached) cached = buildBootInfo()
    return cached
  })
}

export const getBootInfo = (): BootInfo => {
  if (!cached) cached = buildBootInfo()
  return cached
}
