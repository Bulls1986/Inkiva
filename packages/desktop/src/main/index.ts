import './globalSetting'
import path from 'path'
import { app, dialog, crashReporter, protocol } from 'electron'
import log from 'electron-log'
import { electronApp, optimizer } from '@electron-toolkit/utils'

import cli from './cli'
import {
  formatStdinErrorMessage,
  isReadableStdinFd,
  readCliStdin,
  writeStdinTempFile
} from './cli/stdinInput'
import {
  createWaitSocketPath,
  startCliWaitServer,
  type CliAdditionalData,
  type CliWaitServerHandle
} from './cli/waitSession'
import setupExceptionHandler, { initExceptionLogger } from './exceptionHandler'
import setupEnvironment from './app/env'
import type { AppEnvironment } from './app/env'
import { getLogLevel } from './utils'
import Accessor from './app/accessor'
import App from './app'
import { t } from './i18n'
import { registerCoreIpcHandlers } from './ipc'
import { captureConfig, mainPerformance, mainProcessPerformanceMonitor } from './performance/runtime'
import { DEFAULT_QUIT_BUDGET_MS, flushShutdownWithBudget } from './pdfPreview/imageDimensionStore'
import {
  flushImageDimensionsOnQuit,
  hasPdfImageDimensionStore
} from './pdfPreview/imageDimensionService'

// Register custom read-only local media protocol synchronously before app.whenReady().
protocol.registerSchemesAsPrivileged([
  {
    scheme: 'inkiva-media',
    privileges: {
      standard: true,
      secure: true,
      supportFetchAPI: true,
      stream: true,
      corsEnabled: true
    }
  }
])

// Set version strings into global and process.versions
process.env.INKIVA_VERSION = INKIVA_VERSION
process.env.INKIVA_VERSION_STRING = INKIVA_VERSION_STRING

// -----------------------------------------------
// Exception handling and logging setup
setupExceptionHandler()
const args = cli()
const appEnvironment = setupEnvironment(args as Record<string, unknown>)

const initializeLogger = (env: AppEnvironment): void => {
  log.initialize() // allows listening for logs from the renderer process
  log.transports.console.level = process.env.NODE_ENV === 'development' ? 'info' : 'error'
  log.transports.file.resolvePathFn = (variables) => {
    // electron-log's PathVariables type doesn't model the browserWindow field
    // that's available at runtime for renderer-process logs. Cast through
    // unknown to access it without weakening the rest of the variables type.
    const vars = variables as unknown as { browserWindow?: { id?: number } }
    if (vars.browserWindow && vars.browserWindow.id) {
      return path.join(env.paths.logPath, `renderer-${vars.browserWindow.id}.log`)
    }
    return path.join(env.paths.logPath, 'main.log')
  }
  log.transports.file.level = getLogLevel()
  // Do not synchronously flush every startup log entry to disk. On slow disks
  // this unnecessarily blocks the Electron main thread before the first window
  // can respond. electron-log keeps the file transport ordered asynchronously.
  log.transports.file.sync = false
  log.errorHandler.startCatching({
    onError(error: unknown) {
      // This callback receives the full Error object with stack
      log.error('Uncaught Exception:', (error as Error)?.stack)
    }
  })
  initExceptionLogger()
}

initializeLogger(appEnvironment)

// Handles native level crashes (must start after setupEnvironment sets userData/crashDumps)
crashReporter.start({
  companyName: '',
  productName: 'Inkiva',
  uploadToServer: false, // collect locally
  compress: true
})
process.on('uncaughtException', (err: Error) => {
  log.error('Main uncaughtException:', err.stack)
})
process.on('unhandledRejection', (reason) => {
  log.error('Main unhandledRejection:', reason)
})

// -----------------------------------------------
// Disable GPU if requested
if (args['--disable-gpu']) {
  app.disableHardwareAcceleration()
}

// Enable experimental web platform features for `backdrop-filter` CSS rules before ready
if (process.platform === 'darwin') {
  app.commandLine.appendSwitch('enable-experimental-web-platform-features', 'true')
}

// Single instance lock & startup bootstrap
const bootstrap = async(): Promise<void> => {
  const rawPositional = Array.isArray(args._) ? args._ : []
  const explicitDash = rawPositional.includes('-')
  const nonDashArgs = rawPositional.filter((item) => item !== '-')
  const fromClipboard = Boolean(args['--from-clipboard'])
  const waitFlag = Boolean(args['--wait'])

  let stdinTempPath: string | undefined
  const shouldReadStdin =
    explicitDash ||
    (!process.stdin.isTTY && nonDashArgs.length === 0 && !fromClipboard && isReadableStdinFd(0))

  if (shouldReadStdin) {
    const stdinResult = await readCliStdin(process.stdin, { explicitDash })
    if (stdinResult.errorCode) {
      process.stderr.write(`${formatStdinErrorMessage(stdinResult.errorCode)}\n`)
      process.exit(1)
    }
    if (stdinResult.hasData) {
      stdinTempPath = writeStdinTempFile(stdinResult.content)
    }
  }

  const hasWaitTarget = nonDashArgs.length > 0 || Boolean(stdinTempPath) || fromClipboard

  if (!process.mas && process.env.NODE_ENV !== 'development') {
    const additionalData: CliAdditionalData = {
      ...(waitFlag ? { wait: true } : {}),
      ...(fromClipboard ? { fromClipboard: true } : {}),
      ...(stdinTempPath ? { stdinTempPath } : {})
    }

    let waitServer: CliWaitServerHandle | null = null
    if (waitFlag && hasWaitTarget) {
      try {
        waitServer = await startCliWaitServer(createWaitSocketPath())
        additionalData.waitSocketPath = waitServer.socketPath
      } catch (error) {
        log.error('Failed to initialize CLI wait socket:', error)
      }
    }

    const gotLock = app.requestSingleInstanceLock(additionalData)
    if (!gotLock) {
      if (waitServer) {
        const onSignal = (): void => {
          waitServer?.close()
          process.exit(130)
        }
        process.once('SIGINT', onSignal)
        process.once('SIGTERM', onSignal)
        const completion = await waitServer.waitPromise
        process.removeListener('SIGINT', onSignal)
        process.removeListener('SIGTERM', onSignal)
        if (completion.reason === 'error' && completion.exitCode !== 0) {
          process.stderr.write('Timed out waiting for Inkiva primary instance.\n')
        }
        process.exit(completion.exitCode)
      }
      process.exit(0)
    }

    // Primary instance does not need the secondary wait server
    waitServer?.close()
  }

  // Register startup-essential sandbox-safe IPC handlers immediately; heavy
  // feature handlers load lazily on StartupPhaseCoordinator.onEditorInteractive.
  registerCoreIpcHandlers()

  // Windows-specific AppUserModelID
  electronApp.setAppUserModelId('com.github.bulls1986.inkiva')

  // Dev shortcuts and reload suppression
  app.on('browser-window-created', (_, window) => {
    optimizer.watchWindowShortcuts(window)
  })

  // Instantiate and start the main App controller
  let accessor: Accessor
  try {
    accessor = new Accessor(appEnvironment)
  } catch (err) {
    const errorObj = err instanceof Error ? err : new Error(String(err))
    const msgHint = errorObj.message.includes('Config schema violation')
      ? t('error.configSchemaViolation')
      : ''
    log.error(t('error.initializationFailed', { hint: msgHint }), errorObj)

    const EXIT_ON_ERROR = !!process.env.INKIVA_EXIT_ON_ERROR
    const SHOW_ERROR_DIALOG = !process.env.INKIVA_ERROR_INTERACTION
    if (!EXIT_ON_ERROR && SHOW_ERROR_DIALOG) {
      dialog.showErrorBox(
        t('error.startupError'),
        `${msgHint}${errorObj.message}\n\n${errorObj.stack ?? ''}`
      )
    }
    process.exit(1)
  }
  const appController = new App(accessor, {
    ...(args as Record<string, unknown>),
    _: nonDashArgs,
    ...(stdinTempPath ? { __stdinTempPath: stdinTempPath } : {})
  })
  appController.init()

  // Share a single <= 1500ms parallel shutdown budget across any async exit flushes
  // (persistent PDF image dimensions + optional performance report) so quitting
  // never blocks serially or stalls on slow disks (C-10).
  const SHUTDOWN_FLUSH_BUDGET_MS = DEFAULT_QUIT_BUDGET_MS
  let shutdownFlushInProgress = false
  let staticShutdownFlushed = false
  let sessionV2Drained = false
  let bridgeShutdownInProgress = false
  let bridgeShutdownFlushed = false
  app.on('before-quit', (event) => {
    const shouldFlushPerformance =
      !staticShutdownFlushed && mainPerformance.enabled && !!captureConfig.reportDirectory
    const shouldFlushDimensions = !staticShutdownFlushed && hasPdfImageDimensionStore()
    const shouldDrainSessionV2 = !sessionV2Drained
    const shouldDrainCriticalTasks = Boolean(accessor.shutdownCoordinator?.hasActiveCriticalTasks())
    if (
      shutdownFlushInProgress ||
      (!shouldFlushPerformance &&
        !shouldFlushDimensions &&
        !shouldDrainSessionV2 &&
        !shouldDrainCriticalTasks)
    ) {
      return
    }

    event.preventDefault()
    shutdownFlushInProgress = true
    const tasks: Array<() => Promise<unknown>> = []
    if (shouldDrainCriticalTasks && accessor.shutdownCoordinator) {
      const coordinator = accessor.shutdownCoordinator
      tasks.push(() => coordinator.drainActiveCriticalTasks(SHUTDOWN_FLUSH_BUDGET_MS))
    }
    if (shouldDrainSessionV2) {
      sessionV2Drained = true
      tasks.push(() =>
        accessor.draftStore
          .drain(SHUTDOWN_FLUSH_BUDGET_MS, {
            commitManifest: async() => {
              const res = await accessor.sessionManifestStore.drain(
                undefined,
                SHUTDOWN_FLUSH_BUDGET_MS
              )
              return res.committed
            }
          })
          .then((result) => {
            if (
              !result.manifestCommitted ||
              result.timedOutIds.length > 0 ||
              result.failedIds.length > 0
            ) {
              log.warn('Session V2 quit drain finished with pending items:', {
                manifestCommitted: result.manifestCommitted,
                timedOutIds: result.timedOutIds,
                failedIds: result.failedIds
              })
            }
          })
          .catch((error: unknown) => {
            log.error('Unable to drain session V2 stores on quit:', error)
          })
      )
    }
    if (shouldFlushDimensions) {
      tasks.push(() => flushImageDimensionsOnQuit(SHUTDOWN_FLUSH_BUDGET_MS))
    }
    if (shouldFlushPerformance) {
      tasks.push(() =>
        mainPerformance
          .flush()
          .then((result) => {
            if (!result.ok) log.error('Unable to write performance report:', result.error)
          })
          .catch((error: unknown) => {
            log.error('Unable to flush performance report:', error)
          })
      )
    }
    if (shouldFlushDimensions || shouldFlushPerformance) {
      staticShutdownFlushed = true
    }
    void flushShutdownWithBudget(tasks, SHUTDOWN_FLUSH_BUDGET_MS).finally(() => {
      shutdownFlushInProgress = false
      app.quit()
    })
  })
  app.on('will-quit', (event) => {
    mainProcessPerformanceMonitor.dispose()
    const shouldDisposeBridge = !bridgeShutdownFlushed && appController.isBridgeActive
    if (bridgeShutdownInProgress || !shouldDisposeBridge) {
      return
    }

    event.preventDefault()
    bridgeShutdownInProgress = true
    bridgeShutdownFlushed = true
    void flushShutdownWithBudget(
      [
        () =>
          appController.disposeBridge().catch((error: unknown) => {
            log.error('Unable to dispose ai.bridge cleanly:', error)
          })
      ],
      SHUTDOWN_FLUSH_BUDGET_MS
    ).finally(() => {
      bridgeShutdownInProgress = false
      app.quit()
    })
  })
}

void bootstrap()

// Quit when all windows are closed (except on macOS)
app.on('window-all-closed', () => {
  if (process.platform !== 'darwin') {
    app.quit()
  }
})
