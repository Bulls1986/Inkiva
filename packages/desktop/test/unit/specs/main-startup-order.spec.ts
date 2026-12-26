import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

const startupEvents: string[] = []
const electronAppMock = {
  isPackaged: false,
  isReady: vi.fn(() => false),
  getVersion: vi.fn(() => '0.15.1'),
  getAppPath: vi.fn(() => '/tmp/inkiva-app'),
  getPath: vi.fn<(name: string) => string>(),
  setPath: vi.fn<(name: string, value: string) => void>((name, value) => {
    startupEvents.push(`setPath:${name}:${value}`)
  }),
  disableHardwareAcceleration: vi.fn(),
  commandLine: {
    appendSwitch: vi.fn()
  },
  requestSingleInstanceLock: vi.fn(() => true),
  on: vi.fn(),
  quit: vi.fn()
}

const crashReporterMock = {
  start: vi.fn(() => {
    startupEvents.push('crashReporter.start')
  })
}

const ipcMainMock = {
  on: vi.fn()
}

const dialogMock = {
  showMessageBox: vi.fn(),
  showErrorBox: vi.fn()
}

const clipboardMock = {
  writeText: vi.fn(() => Promise.resolve())
}

const cliMock = vi.fn<() => Record<string, unknown>>(() => ({ _: [] }))

const logMock = {
  initialize: vi.fn(),
  error: vi.fn(),
  transports: {
    console: { level: 'error' },
    file: {
      level: 'info',
      sync: true,
      resolvePathFn: undefined as unknown
    }
  },
  errorHandler: {
    startCatching: vi.fn()
  }
}

vi.mock('electron', () => ({
  app: electronAppMock,
  crashReporter: crashReporterMock,
  ipcMain: ipcMainMock,
  dialog: dialogMock,
  clipboard: clipboardMock,
  protocol: {
    registerSchemesAsPrivileged: vi.fn(),
    handle: vi.fn()
  }
}))

vi.mock('electron-log', () => ({
  default: logMock
}))

vi.mock('@electron-toolkit/utils', () => ({
  electronApp: { setAppUserModelId: vi.fn() },
  optimizer: { watchWindowShortcuts: vi.fn() }
}))

vi.mock('main_renderer/cli', () => ({
  default: cliMock
}))

vi.mock('main_renderer/cli/stdinInput', () => ({
  formatStdinErrorMessage: vi.fn(() => ''),
  isReadableStdinFd: vi.fn(() => false),
  readCliStdin: vi.fn(async() => ({ hasData: false, content: '' })),
  writeStdinTempFile: vi.fn(() => '')
}))

vi.mock('main_renderer/cli/waitSession', () => ({
  createWaitSocketPath: vi.fn(() => ''),
  startCliWaitServer: vi.fn(async() => ({
    socketPath: '',
    waitPromise: Promise.resolve({ reason: 'done', exitCode: 0 }),
    close: vi.fn()
  }))
}))

vi.mock('main_renderer/app/envPath', () => ({
  patchEnvPath: vi.fn()
}))

vi.mock('main_renderer/utils', () => ({
  getLogLevel: vi.fn(() => 'info')
}))

vi.mock('main_renderer/app/accessor', () => ({
  default: class MockAccessor {
    shutdownCoordinator = null
    windowManager = { on: vi.fn() }
  }
}))

vi.mock('main_renderer/app', () => ({
  default: class MockApp {
    isBridgeActive = false
    init = vi.fn()
    disposeBridge = vi.fn(async() => {})
  }
}))

vi.mock('main_renderer/i18n', () => ({
  t: vi.fn((key: string) => key)
}))

vi.mock('main_renderer/ipc', () => ({
  registerCoreIpcHandlers: vi.fn(),
  registerSandboxIpcHandlers: vi.fn()
}))

vi.mock('main_renderer/performance/runtime', () => ({
  captureConfig: { reportDirectory: '' },
  mainPerformance: {
    enabled: false,
    flush: vi.fn(async() => ({ ok: true }))
  }
}))

vi.mock('main_renderer/pdfPreview/imageDimensionStore', () => ({
  DEFAULT_QUIT_BUDGET_MS: 1500,
  flushShutdownWithBudget: vi.fn(async() => {})
}))

vi.mock('main_renderer/pdfPreview/imageDimensionService', () => ({
  flushImageDimensionsOnQuit: vi.fn(async() => {}),
  hasPdfImageDimensionStore: vi.fn(() => false)
}))

vi.mock('main_renderer/utils/createGitHubIssue', () => ({
  createAndOpenGitHubIssueUrl: vi.fn()
}))

describe('main process crashReporter startup order', () => {
  const originalBenchMode = process.env.INKIVA_BENCH_MODE
  const originalNodeEnv = process.env.NODE_ENV
  const originalVersion = (globalThis as Record<string, unknown>).INKIVA_VERSION
  const originalVersionString = (globalThis as Record<string, unknown>).INKIVA_VERSION_STRING
  let tempDirs: string[] = []
  let stdoutErrorCount = 0
  let stderrErrorCount = 0
  let uncaughtCount = 0
  let unhandledCount = 0

  const makeTempUserData = (): string => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'inkiva-main-startup-'))
    tempDirs.push(dir)
    return dir
  }

  beforeEach(() => {
    startupEvents.length = 0
    electronAppMock.getPath.mockReset()
    electronAppMock.setPath.mockClear()
    electronAppMock.on.mockReset()
    crashReporterMock.start.mockClear()
    ipcMainMock.on.mockReset()
    cliMock.mockReset()
    delete process.env.INKIVA_BENCH_MODE
    process.env.NODE_ENV = 'development'
    ;(globalThis as Record<string, unknown>).INKIVA_VERSION = '0.15.1'
    ;(globalThis as Record<string, unknown>).INKIVA_VERSION_STRING = '0.15.1'
    stdoutErrorCount = process.stdout.listenerCount('error')
    stderrErrorCount = process.stderr.listenerCount('error')
    uncaughtCount = process.listenerCount('uncaughtException')
    unhandledCount = process.listenerCount('unhandledRejection')
    vi.resetModules()
  })

  afterEach(() => {
    // Clean up listeners attached by importing main_renderer/index or exceptionHandler
    for (const [emitter, event, initial] of [
      [process.stdout, 'error', stdoutErrorCount],
      [process.stderr, 'error', stderrErrorCount],
      [process, 'uncaughtException', uncaughtCount],
      [process, 'unhandledRejection', unhandledCount]
    ] as Array<[NodeJS.EventEmitter, string, number]>) {
      const listeners = emitter.listeners(event)
      for (const listener of listeners.slice(initial)) {
        emitter.removeListener(event, listener as (...args: unknown[]) => void)
      }
    }

    if (originalBenchMode === undefined) {
      delete process.env.INKIVA_BENCH_MODE
    } else {
      process.env.INKIVA_BENCH_MODE = originalBenchMode
    }
    if (originalNodeEnv === undefined) {
      delete process.env.NODE_ENV
    } else {
      process.env.NODE_ENV = originalNodeEnv
    }
    if (originalVersion === undefined) {
      delete (globalThis as Record<string, unknown>).INKIVA_VERSION
    } else {
      ;(globalThis as Record<string, unknown>).INKIVA_VERSION = originalVersion
    }
    if (originalVersionString === undefined) {
      delete (globalThis as Record<string, unknown>).INKIVA_VERSION_STRING
    } else {
      ;(globalThis as Record<string, unknown>).INKIVA_VERSION_STRING = originalVersionString
    }
    for (const dir of tempDirs) {
      fs.rmSync(dir, { recursive: true, force: true })
    }
    tempDirs = []
  })

  it('sets crashDumps path strictly before the single crashReporter.start() call in bench mode', async() => {
    process.env.INKIVA_BENCH_MODE = '1'
    const userDataDir = makeTempUserData()
    const expectedCrashDumps = path.join(userDataDir, 'crashDumps')
    cliMock.mockReturnValue({
      _: [],
      '--user-data-dir': userDataDir
    })

    await import('main_renderer/index')

    const crashDumpsEventIndex = startupEvents.indexOf(`setPath:crashDumps:${expectedCrashDumps}`)
    const crashReporterStartIndex = startupEvents.indexOf('crashReporter.start')

    expect(crashDumpsEventIndex).toBeGreaterThanOrEqual(0)
    expect(crashReporterStartIndex).toBeGreaterThan(crashDumpsEventIndex)
    expect(crashReporterMock.start).toHaveBeenCalledTimes(1)
  })

  it('starts crashReporter once without overriding crashDumps outside bench mode', async() => {
    const userDataDir = makeTempUserData()
    cliMock.mockReturnValue({
      _: [],
      '--user-data-dir': userDataDir
    })

    await import('main_renderer/index')

    expect(startupEvents.some((event) => event.startsWith('setPath:crashDumps:'))).toBe(false)
    expect(crashReporterMock.start).toHaveBeenCalledTimes(1)
    expect(startupEvents.indexOf('crashReporter.start')).toBeGreaterThan(
      startupEvents.indexOf(`setPath:userData:${userDataDir}`)
    )
  })
})
