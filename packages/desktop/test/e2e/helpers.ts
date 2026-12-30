import { expect } from '@playwright/test'
import { _electron, type ElectronApplication, type Page } from 'playwright'
import * as fs from 'node:fs'
import * as os from 'node:os'
import * as path from 'node:path'
import { spawnSync } from 'node:child_process'
import type { IpcSendChannels } from '../../src/shared/types/ipc'

const projectRoot = path.resolve(__dirname, '../..')

const getDateAsFilename = (): string => {
  const date = new Date()
  return '' + date.getFullYear() + (date.getMonth() + 1) + date.getDate()
}

const getTempPath = (suffix = ''): string => {
  const name =
    'inkiva-e2etest-' +
    getDateAsFilename() +
    '-' +
    Math.random().toString(36).slice(2, 8) +
    suffix
  return path.join(os.tmpdir(), name)
}

export const getElectronPath = (): string => {
  const pathTxt = path.join(projectRoot, 'node_modules/electron/path.txt')
  const relPath = fs.readFileSync(pathTxt, 'utf-8').trim()
  return path.join(projectRoot, 'node_modules/electron/dist', relPath)
}

// Track every temp directory we create so we can sweep them on process exit
// (Playwright workers persist across specs but die when the run ends).
const createdTempDirs = new Set<string>()
const trackTempDir = (dir: string): string => {
  createdTempDirs.add(dir)
  return dir
}
process.on('exit', () => {
  for (const dir of createdTempDirs) {
    try {
      fs.rmSync(dir, { recursive: true, force: true })
    } catch {
      /* ignore */
    }
  }
})

export interface LaunchResult {
  app: ElectronApplication
  page: Page
}

// Keep the original Playwright close method so every test gets the same
// bounded cleanup behavior without requiring each of the many existing specs
// to remember a special helper.
const gracefulCloseByApp = new WeakMap<ElectronApplication, () => Promise<void>>()

interface LaunchDiagnosticsState {
  pageErrors: string[]
  consoleEntries: string[]
  requestFailed: string[]
  crashed: boolean
  stderrTail: string
  exitCode: number | null
  exitSignal: NodeJS.Signals | null
}

const diagnosticsByPage = new WeakMap<Page, LaunchDiagnosticsState>()
const STDERR_RING_MAX_CHARS = 4096
const DIAG_EVALUATE_TIMEOUT_MS = 3000

const pushBounded = (target: string[], entry: string, limit = 25): void => {
  target.push(entry)
  if (target.length > limit) {
    target.shift()
  }
}

const appendRingBuffer = (prev: string, chunk: string): string => {
  const next = prev + chunk
  return next.length > STDERR_RING_MAX_CHARS
    ? next.slice(next.length - STDERR_RING_MAX_CHARS)
    : next
}

const collectPremountDiagnostics = async(page: Page): Promise<Record<string, unknown>> => {
  const state = diagnosticsByPage.get(page)
  const evalPromise = page
    .evaluate(() => {
      const win = window as unknown as {
        electron?: unknown
        path?: unknown
        process?: unknown
        fileUtils?: unknown
        __inkivaPreloadErrors?: unknown
        inkiva?: { env?: unknown }
      }
      const root = document.querySelector('#app') as
        | (Element & {
          __vue_app__?: {
            config?: { globalProperties?: Record<string, unknown> }
          }
        })
        | null
      const pinia = root?.__vue_app__?.config?.globalProperties?.$pinia as
        | {
          _s?: Map<string, {
            init?: boolean
            tabs?: unknown[]
            currentFile?: { id?: string } | null
          }>
        }
        | undefined
      const stores = pinia?._s
      return {
        href: window.location.href,
        readyState: document.readyState,
        title: document.title,
        hasElectron: Boolean(win.electron),
        hasPath: Boolean(win.path),
        hasProcess: Boolean(win.process),
        hasFileUtils: Boolean(win.fileUtils),
        preloadErrors: Array.isArray(win.__inkivaPreloadErrors) ? win.__inkivaPreloadErrors : [],
        hasInkivaEnv: Boolean(win.inkiva?.env),
        perfMarks: performance.getEntriesByType('mark').map((m) => m.name),
        hasVueApp: Boolean(root?.__vue_app__),
        mainInit: stores?.get('main')?.init ?? null,
        tabsCount: stores?.get('editor')?.tabs?.length ?? null,
        hasCurrentFile: Boolean(stores?.get('editor')?.currentFile),
        hasRecent: Boolean(document.querySelector('.recent-files-projects')),
        hasPlaceholder: Boolean(document.querySelector('.editor-placeholder')),
        hasEditorComponent: Boolean(document.querySelector('.editor-component'))
      }
    })
    .catch((err: unknown) => ({
      evaluateError: err instanceof Error ? err.message : String(err)
    }))

  let raceTimer: ReturnType<typeof setTimeout> | undefined
  const timeoutPromise = new Promise<{ evaluateTimedOut: boolean }>((resolve) => {
    raceTimer = setTimeout(() => resolve({ evaluateTimedOut: true }), DIAG_EVALUATE_TIMEOUT_MS)
  })
  const domDiag = await Promise.race([evalPromise, timeoutPromise])
  if (raceTimer) clearTimeout(raceTimer)

  return {
    ...domDiag,
    pageErrors: state?.pageErrors ?? [],
    consoleEntries: state?.consoleEntries ?? [],
    requestFailed: state?.requestFailed ?? [],
    crashed: state?.crashed ?? false,
    exitCode: state?.exitCode ?? null,
    exitSignal: state?.exitSignal ?? null,
    stderrTail: state?.stderrTail ?? ''
  }
}

const attachLaunchDiagnostics = (app: ElectronApplication, page: Page): void => {
  const state: LaunchDiagnosticsState = {
    pageErrors: [],
    consoleEntries: [],
    requestFailed: [],
    crashed: false,
    stderrTail: '',
    exitCode: null,
    exitSignal: null
  }
  diagnosticsByPage.set(page, state)

  const child = app.process()
  child?.stderr?.on('data', (chunk: Buffer | string) => {
    state.stderrTail = appendRingBuffer(state.stderrTail, String(chunk))
  })
  child?.on('exit', (code, signal) => {
    state.exitCode = code
    state.exitSignal = signal
  })

  page.on('pageerror', (err) => {
    pushBounded(state.pageErrors, err.stack || err.message || String(err))
  })
  page.on('console', (msg) => {
    const type = msg.type()
    if (type === 'error' || type === 'warning') {
      pushBounded(state.consoleEntries, `[${type}] ${msg.text()}`)
    }
  })
  page.on('requestfailed', (req) => {
    const failureText = req.failure()?.errorText ?? 'unknown'
    pushBounded(state.requestFailed, `${req.url()} (${failureText})`)
  })
  page.on('crash', () => {
    state.crashed = true
  })

  const origTitle = page.title.bind(page)
  Object.defineProperty(page, 'title', {
    configurable: true,
    value: async(): Promise<string> => {
      const value = await origTitle()
      if (value === 'Inkiva') {
        const diag = await collectPremountDiagnostics(page)
        console.error(`[E2E_TITLE_DIAG] ${JSON.stringify(diag)}`)
      }
      return value
    }
  })
}

export interface LaunchOptions {
  // When true, sets INKIVA_ERROR_INTERACTION=1 in the launch env so
  // src/main/exceptionHandler.ts suppresses the modal "Unexpected error"
  // dialog. Only crash-guard specs that explicitly call expectNoRendererErrors
  // should opt in — otherwise existing specs would silently ignore renderer
  // exceptions that previously surfaced as a dialog (a hidden regression risk).
  suppressErrorDialog?: boolean
  /** Skip the normal post-launch wait when observing the renderer's first paint. */
  waitForReady?: boolean
  /** Additional environment values for deterministic, opt-in E2E seams. */
  env?: Record<string, string>
  /** Electron/Chromium switches inserted before the app entrypoint. */
  electronSwitches?: string[]
  /** Use a prepared profile when testing persisted startup state. */
  userDataDir?: string
  /** Override the editor bootstrap wait for intentionally large fixtures. */
  waitForEditorTimeout?: number
  /** Override the temporary Markdown fixture filename for layout regressions. */
  filename?: string
}

export const launchElectron = async(
  userArgs?: string[],
  options: LaunchOptions = {}
): Promise<LaunchResult> => {
  userArgs = userArgs || []
  const executablePath = getElectronPath()
  // Pass project root as entry so Electron reads package.json and getAppPath() returns project root.
  // Passing out/main/index.js directly bypasses package.json and breaks __static path resolution.
  const userDataDir = trackTempDir(options.userDataDir ?? getTempPath())
  const args = [...(options.electronSwitches ?? []), projectRoot, '--user-data-dir', userDataDir].concat(userArgs)
  const env: Record<string, string> = {}
  for (const [k, v] of Object.entries(process.env)) if (v !== undefined) env[k] = v
  delete env.ELECTRON_RUN_AS_NODE
  env.PERF_TESTING = 'true'
  if (options.suppressErrorDialog) env.INKIVA_ERROR_INTERACTION = '1'
  Object.assign(env, options.env)
  const app = await _electron.launch({
    executablePath,
    args,
    cwd: projectRoot,
    env,
    timeout: 30000
  })
  gracefulCloseByApp.set(app, app.close.bind(app))
  Object.defineProperty(app, 'close', {
    configurable: true,
    value: (): Promise<void> => closeElectron(app)
  })
  if (options.suppressErrorDialog) await installRendererErrorCounter(app)
  const page = await app.firstWindow()
  attachLaunchDiagnostics(app, page)
  if (options.waitForReady !== false) {
    await page.waitForLoadState('domcontentloaded')
    await new Promise((resolve) => setTimeout(resolve, 500))
  }
  return { app, page }
}

/**
 * Close an Electron app without allowing a renderer shutdown handshake to
 * wedge the Playwright worker forever. Normal exits still use Playwright's
 * graceful close; the force-exit path is only a cleanup fallback.
 */
export const closeElectron = async(
  app: ElectronApplication,
  timeoutMs = 5000
): Promise<void> => {
  const gracefulClose = gracefulCloseByApp.get(app) ?? app.close.bind(app)
  let child: ReturnType<ElectronApplication['process']> | undefined
  try {
    child = app.process()
  } catch {
    await gracefulClose().catch(() => {})
    return
  }
  if (!child || child.exitCode !== null || child.signalCode !== null) {
    await gracefulClose().catch(() => {})
    return
  }

  let prepTimer: ReturnType<typeof setTimeout> | undefined
  await Promise.race([
    app
      .evaluate(({ dialog }) => {
        const g = globalThis as unknown as {
          __mt_message_boxes__?: unknown[]
          __mt_message_box_response__?: number
          __inkiva_teardown_dialog_installed__?: boolean
        }
        if (g.__inkiva_teardown_dialog_installed__) return
        if (g.__mt_message_boxes__ && g.__mt_message_box_response__ !== 3) return
        g.__inkiva_teardown_dialog_installed__ = true
        ;(dialog as unknown as {
          showMessageBox: (...args: unknown[]) => Promise<unknown>
        }).showMessageBox = async(...args: unknown[]) => {
          const opts = (args.length === 1 ? args[0] : args[1]) as
            | { buttons?: unknown[]; cancelId?: number }
            | undefined
          if (opts?.buttons?.length === 4 && opts?.cancelId === 3) {
            return { response: 2, checkboxChecked: false }
          }
          if (opts?.buttons?.length === 2 && opts?.cancelId === 1) {
            return { response: 0, checkboxChecked: false }
          }
          return { response: 0, checkboxChecked: false }
        }
        ;(dialog as unknown as {
          showSaveDialog: (...args: unknown[]) => Promise<unknown>
        }).showSaveDialog = async() => ({ canceled: true, filePath: '' })
      })
      .catch(() => {}),
    new Promise<void>((resolve) => {
      prepTimer = setTimeout(resolve, 800)
    })
  ])
  if (prepTimer) clearTimeout(prepTimer)

  const closePromise = gracefulClose().catch(() => {})
  let timer: ReturnType<typeof setTimeout> | undefined
  const didClose = await Promise.race([
    closePromise.then(() => true),
    new Promise<boolean>((resolve) => {
      timer = setTimeout(() => resolve(false), timeoutMs)
    })
  ])
  if (timer) clearTimeout(timer)
  if (didClose) return

  console.warn(
    `[E2E_FORCE_KILL_WARN] Electron graceful close timed out after ${timeoutMs}ms; forcing SIGKILL/taskkill`
  )

  // Playwright launches Electron in its own process group. Killing the group
  // is the only reliable last resort when app.quit() is blocked by a native
  // close handler or a crashed renderer. This is test cleanup only; normal
  // exits still use the graceful path above.
  try {
    if (child.pid && process.platform === 'win32') {
      // child.kill() terminates only the Electron browser process on Windows;
      // renderer/GPU/utility descendants can survive as orphans and accumulate
      // across the suite. taskkill /T is the Windows process-tree equivalent
      // of the POSIX process-group kill used below.
      spawnSync('taskkill', ['/pid', String(child.pid), '/T', '/F'], {
        windowsHide: true,
        stdio: 'ignore'
      })
    } else if (child.pid) {
      process.kill(-child.pid, 'SIGKILL')
    } else if (!child.killed) {
      child.kill()
    }
  } catch {
    // The process may have exited between the timeout and the hard cleanup.
  }

  let forceTimer: ReturnType<typeof setTimeout> | undefined
  await Promise.race([
    closePromise,
    new Promise<void>((resolve) => {
      forceTimer = setTimeout(resolve, 1000)
    })
  ])
  if (forceTimer) clearTimeout(forceTimer)
}

export interface CapturedMessageBox {
  message?: string
  detail?: string
}

export const installMessageBoxCapture = async(
  app: ElectronApplication,
  response = 0
): Promise<void> => {
  await app.evaluate(({ dialog }, response) => {
    const globalState = global as unknown as {
      __mt_message_boxes__?: CapturedMessageBox[]
      __mt_message_box_response__?: number
    }
    if (globalState.__mt_message_boxes__) return

    const calls: CapturedMessageBox[] = []
    globalState.__mt_message_boxes__ = calls
    globalState.__mt_message_box_response__ = response
    ;(dialog as unknown as {
      showMessageBox: (...args: unknown[]) => Promise<unknown>
    }).showMessageBox = async(...args: unknown[]) => {
      const options = (args.length === 1 ? args[0] : args[1]) as {
        message?: unknown
        detail?: unknown
      }
      calls.push({
        message: typeof options?.message === 'string' ? options.message : undefined,
        detail: typeof options?.detail === 'string' ? options.detail : undefined
      })
      return { response: globalState.__mt_message_box_response__ ?? 0, checkboxChecked: false }
    }
  }, response)
}

export const getMessageBoxCalls = async(app: ElectronApplication): Promise<CapturedMessageBox[]> =>
  await app.evaluate(() => {
    const globalState = global as unknown as { __mt_message_boxes__?: CapturedMessageBox[] }
    return (globalState.__mt_message_boxes__ ?? []).slice()
  })

export const setMessageBoxResponse = async(
  app: ElectronApplication,
  response: number
): Promise<void> => {
  await app.evaluate((_electron, response) => {
    const globalState = global as unknown as { __mt_message_box_response__?: number }
    globalState.__mt_message_box_response__ = response
  }, response)
}

// Capture renderer-process errors that would otherwise pop the "Unexpected
// error" dialog. We attach a parallel listener to the same IPC channel
// (`mt::handle-renderer-error`) that exceptionHandler.ts listens on, and
// accumulate the count in a shared global so specs can read it back via
// `getRendererErrors`. Multiple listeners are allowed on ipcMain.
const installRendererErrorCounter = async(app: ElectronApplication): Promise<void> => {
  await app.evaluate(({ ipcMain }) => {
    const g = global as unknown as {
      __mt_renderer_errors__?: Array<{ message?: string; name?: string; stack?: string }>
    }
    if (!g.__mt_renderer_errors__) {
      const sink: Array<{ message?: string; name?: string; stack?: string }> = []
      g.__mt_renderer_errors__ = sink
      ipcMain.on('mt::handle-renderer-error', (_e, error) => {
        sink.push(error)
      })
    }
  })
}

export const getRendererErrors = async(
  app: ElectronApplication
): Promise<Array<{ message?: string; name?: string; stack?: string }>> => {
  return await app.evaluate(() => {
    const g = global as unknown as {
      __mt_renderer_errors__?: Array<{ message?: string; name?: string; stack?: string }>
    }
    return (g.__mt_renderer_errors__ || []).slice()
  })
}

export const clearRendererErrors = async(app: ElectronApplication): Promise<void> => {
  await app.evaluate(() => {
    const g = global as unknown as {
      __mt_renderer_errors__?: Array<unknown>
    }
    if (g.__mt_renderer_errors__) g.__mt_renderer_errors__.length = 0
  })
}

// Assert that no renderer-process error has been captured since the last clear.
// On failure, prints the captured stacks so the spec output is actionable.
export const expectNoRendererErrors = async(app: ElectronApplication): Promise<void> => {
  const errors = await getRendererErrors(app)
  if (errors.length > 0) {
    const summary = errors.map((e) => `- ${e.name ?? 'Error'}: ${e.message}\n${e.stack ?? ''}`).join('\n\n')
    throw new Error(`Expected no renderer errors, captured ${errors.length}:\n\n${summary}`)
  }
  expect(errors.length).toBe(0)
}

// Poll until a renderer error matching `predicate` is captured (or timeout).
// Prefer this over a fixed `waitForTimeout` when waiting for an error to
// surface — IPC delivery time varies on slower CI runners.
export const waitForRendererError = async(
  app: ElectronApplication,
  predicate: (e: { message?: string; name?: string; stack?: string }) => boolean,
  timeoutMs = 5000,
  pollMs = 50
): Promise<{ message?: string; name?: string; stack?: string } | null> => {
  const deadline = Date.now() + timeoutMs
  while (Date.now() < deadline) {
    const errors = await getRendererErrors(app)
    const match = errors.find(predicate)
    if (match) return match
    await new Promise((resolve) => setTimeout(resolve, pollMs))
  }
  return null
}

export const waitForMenuReady = async(
  app: ElectronApplication,
  timeout = 10000
): Promise<void> => {
  const deadline = Date.now() + timeout
  while (Date.now() < deadline) {
    const ready = await app.evaluate(({ Menu }) => !!Menu.getApplicationMenu())
    if (ready) return
    await new Promise((resolve) => setTimeout(resolve, 100))
  }
  throw new Error('Application menu was not built within timeout')
}

export const clickMenuById = async(app: ElectronApplication, id: string): Promise<void> => {
  await app.evaluate(({ Menu, BrowserWindow }, menuId) => {
    const menu = Menu.getApplicationMenu()
    if (!menu) throw new Error('Application menu is not built yet')
    const item = menu.getMenuItemById(menuId)
    if (!item) throw new Error('Menu id not found: ' + menuId)
    const win = BrowserWindow.getFocusedWindow() || BrowserWindow.getAllWindows()[0]
    // Electron auto-toggles `checked` for checkbox/radio items on a real
    // click. Replicate that here so handlers that read `menuItem.checked`
    // (e.g. theme `follow-system-theme`) behave the same under tests.
    if (item.type === 'checkbox') {
      item.checked = !item.checked
    } else if (item.type === 'radio') {
      item.checked = true
    }
    // MenuItem.click signature: (event, focusedWindow, focusedWebContents).
    // Electron synthesizes the menuItem argument for template handlers via
    // _executeCommand, so we only need to forward window/webContents.
    // Do not call win.focus() — on xvfb that can collapse the renderer's
    // current DOM selection, breaking format/selection-driven menu actions.
    item.click(undefined, win, win ? win.webContents : undefined)
  }, id)
}

export type SidebarPanel = 'files' | 'toc' | 'search'

const sidebarPanelSelectors: Record<SidebarPanel, string> = {
  files: '.side-bar .right-column .tree-view',
  toc: '.side-bar .right-column .side-bar-toc',
  search: '.side-bar .right-column .side-bar-search'
}

const sidebarPanelIndexes: Record<SidebarPanel, number> = {
  files: 0,
  toc: 1,
  search: 2
}

export const ensureSidebarVisible = async(
  app: ElectronApplication,
  page: Page,
  timeout = 5000
): Promise<void> => {
  await page.waitForSelector('.side-bar', { state: 'attached', timeout })
  const sidebar = page.locator('.side-bar')
  if (await sidebar.isVisible()) return

  await clickMenuById(app, 'sideBarMenuItem')
  await expect(sidebar).toBeVisible({ timeout })
}

// The default right column is the ToC. Calling the ToC menu item blindly is
// therefore a toggle: it collapses an already-selected ToC into the icon
// strip. Tests should ask for the panel they need and only click when it is
// not already active.
export const showSidebarPanel = async(
  app: ElectronApplication,
  page: Page,
  panel: SidebarPanel,
  timeout = 5000
): Promise<void> => {
  await ensureSidebarVisible(app, page, timeout)
  const selector = sidebarPanelSelectors[panel]
  const panelLocator = page.locator(selector)
  if (!(await panelLocator.isVisible())) {
    await page.locator('[data-testid="sidebar-panel-button"]')
      .nth(sidebarPanelIndexes[panel])
      .click()
  }
  await expect(panelLocator).toBeVisible({ timeout })
}

export const waitForEditor = async(page: Page, timeout = 15000): Promise<void> => {
  try {
    await page.waitForSelector('.editor-component', { state: 'attached', timeout })
    await page.waitForFunction(
      () => {
        const el = document.querySelector('.editor-component')
        if (!el) return false
        if (el.children.length > 0) return true
        return (
          el.getAttribute('data-inkiva-kernel') === 'inkivaya' &&
          el.hasAttribute('data-virtual-window')
        )
      },
      null,
      { timeout }
    )
  } catch (err) {
    const diag = await collectPremountDiagnostics(page)
    if (err instanceof Error) {
      err.message = `${err.message}\nStartup diagnostic: ${JSON.stringify(diag)}`
    }
    throw err
  }
}

export const waitForWorkspaceReady = async(page: Page): Promise<void> => {
  try {
    await page.waitForFunction(
      () => {
        const root = document.querySelector('#app') as
          | (Element & {
            __vue_app__?: {
              config?: { globalProperties?: Record<string, unknown> }
            }
          })
          | null
        const pinia = root?.__vue_app__?.config?.globalProperties?.$pinia as
          | {
            _s?: Map<string, {
              init?: boolean
              projectTree?: unknown
              rootCommand?: { subcommands?: Array<{ id?: string }> }
            }>
          }
          | undefined
        const stores = pinia?._s
        const commandCenter = stores?.get('commandCenter')
        return (
          stores?.get('main')?.init === true &&
          stores?.get('project')?.projectTree != null &&
          commandCenter?.rootCommand?.subcommands?.some((command) => command.id === 'file.quick-open') === true
        )
      },
      null,
      { timeout: 15000 }
    )
  } catch (err) {
    const diag = await collectPremountDiagnostics(page)
    if (err instanceof Error) {
      err.message = `${err.message}\nStartup diagnostic: ${JSON.stringify(diag)}`
    }
    throw err
  }
  // Readiness is defined by initialized application/project stores plus the
  // registered quick-open command above. The command-palette wrapper is a UI
  // implementation detail (Element Plus may teleport/remount its dialog), so
  // requiring that hidden wrapper to remain attached makes unrelated workspace
  // tests flaky without proving any additional workspace capability.
}

export const enterSourceMode = async(page: Page, app: ElectronApplication): Promise<void> => {
  const already = await page.evaluate(() => !!document.querySelector('.source-code .cm-editor'))
  if (already) return
  await clickMenuById(app, 'sourceCodeModeMenuItem')
  await page.waitForSelector('.source-code .cm-editor', { state: 'attached', timeout: 10000 })
  await page.waitForFunction(
    () => {
      const cm = document.querySelector('.source-code .cm-editor') as
        | (Element & { cm6Adapter?: unknown })
        | null
      return cm && cm.cm6Adapter
    },
    null,
    { timeout: 10000 }
  )
}

export const exitSourceMode = async(page: Page, app: ElectronApplication): Promise<void> => {
  const inSource = await page.evaluate(() => !!document.querySelector('.source-code .cm-editor'))
  if (!inSource) return
  await clickMenuById(app, 'sourceCodeModeMenuItem')
  await page.waitForFunction(() => !document.querySelector('.source-code'), null, {
    timeout: 10000
  })
}

export const getMarkdownContent = async(
  page: Page,
  app: ElectronApplication
): Promise<string> => {
  const wasInSource = await page.evaluate(
    () => !!document.querySelector('.source-code .cm-editor')
  )
  if (!wasInSource) await enterSourceMode(page, app)
  const value = await page.evaluate(() => {
    const cm = document.querySelector('.source-code .cm-editor') as
      | (Element & { cm6Adapter?: { getValue(): string } })
      | null
    return cm && cm.cm6Adapter ? cm.cm6Adapter.getValue() : ''
  })
  if (!wasInSource) await exitSourceMode(page, app)
  return value
}

export const typeIntoEditor = async(page: Page, text: string): Promise<void> => {
  await page.click('.editor-component', { timeout: 5000 })
  await page.keyboard.type(text, { delay: 0 })
}

// The @muyajs/core engine wraps editable paragraph text in
// `span.mu-paragraph-content` (inside `p.mu-paragraph`). Selecting the inner
// content span is what the engine's selection logic expects, so we target it.
// Place a selection inside the first non-empty paragraph content span and let
// the engine commit it to its model. The @muyajs/core engine derives its
// `activeContentBlock` from `click`/`input`/`keydown`/`keyup` events on the
// editor root (see editor/index.ts), so a bare `selectionchange` is not enough
// — we dispatch a synthetic `keyup` on the editor so the active block updates.
interface CommitSelectionOptions {
  collapse: boolean
  useTextNodeBoundaries?: boolean
}

const commitSelection = ({ collapse, useTextNodeBoundaries = false }: CommitSelectionOptions) => {
  const root = document.querySelector('.editor-component') as HTMLElement | null
  if (!root) return false
  root.focus()
  const isInkivaya = root.getAttribute('data-inkiva-kernel') === 'inkivaya'
  const spans = isInkivaya
    ? root.querySelectorAll('[data-block-kind="paragraph"], [data-block-kind="blank"]')
    : root.querySelectorAll('span.mu-paragraph-content')
  let target: Element | null = null
  for (const span of spans) {
    if (span.textContent && span.textContent.trim().length > 0) {
      target = span
      break
    }
  }
  target = target || spans[0] || (isInkivaya ? root.querySelector('[data-block-index]') : null)
  if (!target) return false
  const range = document.createRange()
  if (useTextNodeBoundaries) {
    const textNodes: Text[] = []
    const walker = document.createTreeWalker(target, NodeFilter.SHOW_TEXT)
    let current: Node | null
    while ((current = walker.nextNode())) textNodes.push(current as Text)

    if (textNodes.length > 0) {
      const first = textNodes[0]
      const last = textNodes[textNodes.length - 1]
      if (collapse) {
        range.setStart(last, last.data.length)
        range.collapse(true)
      } else {
        range.setStart(first, 0)
        range.setEnd(last, last.data.length)
      }
    } else {
      range.selectNodeContents(target)
      if (collapse) range.collapse(false)
    }
  } else {
    range.selectNodeContents(target)
    if (collapse) range.collapse(false)
  }
  const sel = window.getSelection()
  if (!sel) return false
  sel.removeAllRanges()
  sel.addRange(range)
  document.dispatchEvent(new Event('selectionchange'))
  root.dispatchEvent(
    new KeyboardEvent('keyup', { key: 'ArrowRight', bubbles: true, cancelable: true })
  )
  return true
}

export const focusEditor = async(page: Page): Promise<void> => {
  await page.evaluate(commitSelection, { collapse: false })
  // Allow muya's selectionchange listener to commit the selection to its model.
  await page.waitForTimeout(150)
}

export const placeCaretInEditor = async(page: Page): Promise<void> => {
  await page.evaluate(commitSelection, { collapse: true })
  await page.waitForTimeout(150)
}

export const focusEditorAtTextBoundary = async(page: Page): Promise<void> => {
  await page.evaluate(commitSelection, { collapse: false, useTextNodeBoundaries: true })
  await page.waitForTimeout(150)
}

export const placeCaretAtTextBoundary = async(page: Page): Promise<void> => {
  await page.evaluate(commitSelection, { collapse: true, useTextNodeBoundaries: true })
  await page.waitForTimeout(150)
}

export const setSourceMarkdown = async(
  page: Page,
  app: ElectronApplication,
  markdown: string
): Promise<void> => {
  await enterSourceMode(page, app)
  await page.evaluate((value) => {
    const cm = document.querySelector('.source-code .cm-editor') as
      | (Element & { cm6Adapter?: { setValue(v: string): void } })
      | null
    if (cm && cm.cm6Adapter) cm.cm6Adapter.setValue(value)
  }, markdown)
  await exitSourceMode(page, app)
}

const writeTempMarkdown = (content: string, filename = 'note.md'): string => {
  const dir = trackTempDir(getTempPath('-doc'))
  fs.mkdirSync(dir, { recursive: true })
  const filePath = path.join(dir, filename)
  fs.writeFileSync(filePath, content, 'utf-8')
  return filePath
}

export const launchWithDoc = async(
  relativeFixture: string,
  options: LaunchOptions = {}
): Promise<LaunchResult> => {
  const { app, page } = await launchElectron([relativeFixture], {
    ...options,
    waitForReady: false
  })
  await waitForEditor(page, options.waitForEditorTimeout)
  await waitForMenuReady(app)
  return { app, page }
}

export interface LaunchWithMarkdownResult extends LaunchResult {
  filePath: string
}

export const launchWithMarkdown = async(
  markdown = '',
  options: LaunchOptions = {}
): Promise<LaunchWithMarkdownResult> => {
  const filePath = writeTempMarkdown(markdown, options.filename)
  const { app, page } = await launchElectron([filePath], {
    ...options,
    waitForReady: false
  })
  await waitForEditor(page, options.waitForEditorTimeout)
  await waitForMenuReady(app)
  return { app, page, filePath }
}

export const sendIpcToRenderer = async(
  app: ElectronApplication,
  channel: string,
  ...args: unknown[]
): Promise<void> => {
  await app.evaluate(
    ({ BrowserWindow }, payload) => {
      const win = BrowserWindow.getAllWindows()[0]
      win.webContents.send(payload.channel, ...payload.args)
    },
    { channel, args }
  )
}

export const sendIpcFromRenderer = async<K extends keyof IpcSendChannels>(
  page: Page,
  channel: K,
  ...args: IpcSendChannels[K]
): Promise<void> => {
  await page.evaluate(
    ({ channel: channelName, args: channelArgs }) => {
      window.electron.ipcRenderer.send(channelName, ...(channelArgs as never))
    },
    { channel, args }
  )
}

export const setUserPreferences = async(
  page: Page,
  preferences: Record<string, unknown>
): Promise<void> => {
  await page.evaluate((value) => {
    window.electron.ipcRenderer.send('mt::set-user-preference', value)
  }, preferences)
}

export const switchLanguage = async(
  app: ElectronApplication,
  language: string
): Promise<void> => {
  // Match the main-process ordering: the editor receives the locale event
  // before the preference broadcast, so both the Vue shell and Muya refresh.
  await sendIpcToRenderer(app, 'language-changed', language)
  await sendIpcToRenderer(app, 'mt::user-preference', { language })
}
