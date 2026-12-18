// @vitest-environment jsdom
import { readFileSync } from 'node:fs'
import { dirname, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { afterEach, beforeEach, describe, expect, it, vi, type Mock } from 'vitest'
import { createPinia, setActivePinia } from 'pinia'
import { compileScript, compileTemplate, parse } from 'vue/compiler-sfc'
import * as vueRuntime from 'vue'
import { createApp, defineComponent, h, nextTick, reactive, ref, type Component } from 'vue'
import ts from 'typescript'

vi.hoisted(() => {
  const w = globalThis as unknown as { window?: { path?: { sep: string } } }
  w.window ??= {}
  w.window.path ??= { sep: '/' }
})

import bus from '@/bus'
import { useListenForMainStore } from '@/store/listenForMain'
import type * as RegistryMod from '@/components/exportCenter/exportFormatRegistry'
import type * as AutoPreviewMod from '@/components/exportCenter/usePdfAutoPreview'

const here = dirname(fileURLToPath(import.meta.url))
const desktopRoot = resolve(here, '../../..')
const rendererRoot = resolve(desktopRoot, 'src/renderer/src')

const readRenderer = (relPath: string): string =>
  readFileSync(resolve(rendererRoot, relPath), 'utf8').replace(/\r\n/g, '\n')

function compileInkModal(): Component {
  const relPath = 'components/common/InkModal.vue'
  const src = readRenderer(relPath)
  const { descriptor } = parse(src)
  const compiled = compileScript(descriptor, { id: relPath })
  const scriptJs = ts.transpileModule(compiled.content, {
    compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2020 }
  }).outputText
  const tpl = descriptor.template
    ? compileTemplate({
      source: descriptor.template.content,
      filename: relPath,
      id: relPath,
      compilerOptions: { bindingMetadata: compiled.bindings }
    }).code
    : ''
  const tplJs = tpl
    ? ts.transpileModule(tpl, {
      compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2020 }
    }).outputText
    : ''

  const fakeRequire = (specifier: string): unknown => {
    if (specifier === 'vue') return vueRuntime
    if (specifier === '@/composables/useFocusTrap') {
      return { useFocusTrap: vi.fn() }
    }
    throw new Error(`Unmocked SFC import "${specifier}" in ${relPath}`)
  }

  // eslint-disable-next-line no-new-func
  const factory = new Function(
    'require',
    'exports',
    'module',
    `${scriptJs}
    ${tplJs ? `(function() { const tplExports = {}; (function(exports){ ${tplJs} })(tplExports); module.exports.default.render = tplExports.render; })();` : ''}
    return module.exports`
  ) as (req: (id: string) => unknown, exports: object, module: object) => { default: Component }
  const m = { exports: {} as Record<string, unknown> }
  return factory(fakeRequire, m.exports, m).default
}

describe('TD-019 PR 3A-1: Unified Export Center', () => {
  const ipcListeners = new Map<string, Array<(event: unknown, payload?: unknown) => void>>()
  const cleanups: Array<() => void> = []

  beforeEach(() => {
    ipcListeners.clear()
    bus.all.clear()
    const win = window as unknown as {
      electron?: { ipcRenderer: { on: Mock; send: Mock; invoke: Mock } }
      inkiva?: { env: { windowId: number } }
    }
    win.electron = {
      ipcRenderer: {
        on: vi.fn((channel: string, cb: (event: unknown, payload?: unknown) => void) => {
          const list = ipcListeners.get(channel) ?? []
          list.push(cb)
          ipcListeners.set(channel, list)
        }),
        send: vi.fn(),
        invoke: vi.fn(() => Promise.resolve(false))
      }
    }
    win.inkiva = { env: { windowId: 1 } }
    setActivePinia(createPinia())
  })

  afterEach(() => {
    for (const fn of cleanups.splice(0)) fn()
    document.body.innerHTML = ''
    bus.all.clear()
    vi.useRealTimers()
    vi.restoreAllMocks()
  })

  it('routes all 5 main export IPC channels to open-export-center while keeping quick-export-pdf and export-again direct', () => {
    const store = useListenForMainStore()
    store.LISTEN_FOR_SHOW_DIALOG()

    const openedPayloads: unknown[] = []
    const quickSpy = vi.fn()
    const againSpy = vi.fn()

    ;(bus as unknown as { on: (e: string, h: (p: unknown) => void) => void }).on(
      'open-export-center',
      (payload) => openedPayloads.push(payload)
    )
    bus.on('quick-export-pdf', quickSpy)
    bus.on('export-again', againSpy)

    const emitIpc = (channel: string, payload?: unknown): void => {
      for (const listener of ipcListeners.get(channel) ?? []) {
        listener(null, payload)
      }
    }

    emitIpc('mt::show-export-dialog', { type: 'pdf', reuseLastPath: true, pageNumbers: true })
    emitIpc('mt::show-export-dialog', 'styledHtml')
    emitIpc('mt::show-export-dialog', 'longPng')
    emitIpc('mt::show-export-dialog', 'print')
    emitIpc('mt::open-batch-export')
    emitIpc('mt::open-book-export')
    emitIpc('mt::open-typst-export')
    emitIpc('mt::export-document', 'docx')
    emitIpc('mt::export-document', 'portableZip')

    expect(openedPayloads).toEqual([
      { format: 'pdf', reuseLastPath: true, pageNumbers: true },
      { format: 'html', subFormat: 'styledHtml' },
      { format: 'png' },
      { format: 'print' },
      { format: 'batch' },
      { format: 'book' },
      { format: 'typst' },
      { format: 'pandoc', subFormat: 'docx' },
      { format: 'archive', subFormat: 'portableZip' }
    ])

    emitIpc('mt::quick-export-pdf')
    emitIpc('mt::export-again')
    expect(quickSpy).toHaveBeenCalledTimes(1)
    expect(againSpy).toHaveBeenCalledTimes(1)
    expect(openedPayloads).toHaveLength(9)
  })

  it('registers all 3 format groups and 9 formats with complete jargon-free en & zh-CN exportCenter.* keys', async() => {
    const registryPath = '@/components/exportCenter/exportFormatRegistry'
    const registryMod = (await import(/* @vite-ignore */ registryPath)) as typeof RegistryMod
    const groups = registryMod.getExportFormatGroups()
    expect(groups.map((g) => g.id)).toEqual(['single', 'batchBook', 'proArchive'])

    const allFormats = groups.flatMap((g) => g.items.map((item) => item.id))
    expect(allFormats).toEqual([
      'pdf',
      'html',
      'png',
      'batch',
      'book',
      'pandoc',
      'typst',
      'archive',
      'print'
    ])

    const jargonRe = /EACCES|CLI probe|IPC|race condition|Element Plus|BL-\d+/i
    for (const loc of ['en', 'zh-CN'] as const) {
      const json = JSON.parse(
        readFileSync(resolve(desktopRoot, `static/locales/${loc}.json`), 'utf8')
      ) as { exportCenter?: Record<string, unknown> }
      expect(json.exportCenter, `${loc} missing exportCenter namespace`).toBeTruthy()
      const serialized = JSON.stringify(json.exportCenter)
      expect(serialized, `${loc} exportCenter contains jargon`).not.toMatch(jargonRe)

      for (const adapter of registryMod.EXPORT_FORMAT_ADAPTERS) {
        const resolveKey = (key: string): unknown =>
          key.split('.').reduce<unknown>(
            (acc, seg) => (acc && typeof acc === 'object' ? (acc as Record<string, unknown>)[seg] : undefined),
            json
          )
        expect(typeof resolveKey(adapter.nameKey), `${loc} ${adapter.nameKey}`).toBe('string')
        expect(typeof resolveKey(adapter.descKey), `${loc} ${adapter.descKey}`).toBe('string')
        expect(typeof resolveKey(adapter.primaryActionKey), `${loc} ${adapter.primaryActionKey}`).toBe('string')
      }
    }
  })

  it('guards cross-tab PDF preview switches against async races, preserves valid cache on return, and tears down only when not hiddenForNativeSave', async() => {
    vi.useFakeTimers()
    const autoPreviewPath = '@/components/exportCenter/usePdfAutoPreview'
    const { usePdfAutoPreview } = (await import(/* @vite-ignore */ autoPreviewPath)) as typeof AutoPreviewMod

    const modalOpen = ref(true)
    const pdfActive = ref(true)
    const hiddenForNativeSave = ref(false)
    const invalidMargin = ref(false)
    const settingsObj = reactive({ pageSize: 'A4', isLandscape: false })
    const docVersion = ref('tab-1:1')

    const sessionState = reactive({
      status: 'idle' as 'idle' | 'generating' | 'ready' | 'stale' | 'failed' | 'saving' | 'saved',
      versions: null as { documentVersion: string; settingsVersion: string; resourceVersion: string } | null,
      layoutProblem: null as string | null
    })
    const invalidate = vi.fn((_reason: 'settings' | 'document' | 'resources') => {
      sessionState.status = 'stale'
    })
    const teardown = vi.fn()
    const close = vi.fn()
    const cancelPendingRequests = vi.fn()
    const requestPreview = vi.fn(async() => {})

    const controller = usePdfAutoPreview({
      isModalOpen: () => modalOpen.value,
      isPdfTabActive: () => pdfActive.value,
      isHiddenForNativeSave: () => hiddenForNativeSave.value,
      hasInvalidMargin: () => invalidMargin.value,
      collectOptions: () => ({ ...settingsObj }),
      getDocumentVersion: () => docVersion.value,
      session: {
        state: sessionState as never,
        invalidate,
        teardown,
        close
      },
      requestPreview,
      cancelPendingRequests
    })

    // 1. Switching away while debounce timer is pending cancels timer + bumps seq + cancels pending editor requests
    controller.scheduleAutoPreview(120)
    const seqBeforeLeave = controller.getRequestSeq()
    pdfActive.value = false
    controller.onTabDeactivated()
    expect(controller.getRequestSeq()).toBeGreaterThan(seqBeforeLeave)
    expect(cancelPendingRequests).toHaveBeenCalledTimes(1)
    vi.advanceTimersByTime(500)
    expect(requestPreview).not.toHaveBeenCalled()

    // 2. Switching away during active generation invalidates in-flight session
    pdfActive.value = true
    sessionState.status = 'generating'
    controller.onTabDeactivated()
    expect(invalidate).toHaveBeenCalledWith('settings')

    // 3. Switching back when a matching ready preview is cached re-displays cache without requesting regeneration
    sessionState.status = 'ready'
    sessionState.versions = {
      documentVersion: 'tab-1:1',
      settingsVersion: controller.previewSettingsVersion.value,
      resourceVersion: 'res-1'
    }
    pdfActive.value = true
    controller.onTabActivated()
    vi.advanceTimersByTime(500)
    expect(requestPreview).not.toHaveBeenCalled()

    // 4. Hiding for native save preserves session; normal close calls teardown
    hiddenForNativeSave.value = true
    modalOpen.value = false
    controller.onModalClosed()
    expect(teardown).not.toHaveBeenCalled()

    hiddenForNativeSave.value = false
    controller.onModalClosed()
    expect(teardown).toHaveBeenCalledTimes(1)
  })

  it('extends InkModal with size="2xl" and flushBody without !important overrides', async() => {
    const modalSrc = readRenderer('components/common/InkModal.vue')
    expect(modalSrc).toContain("'2xl'")
    expect(modalSrc).toContain('flushBody')
    expect(modalSrc).toContain('min(1120px, calc(100vw - 32px))')
    expect(modalSrc).toContain('max-width: 1120px')
    expect(modalSrc).toContain('min(740px, calc(100vh - 40px))')
    expect(modalSrc).toContain('ink-modal__body--flush')
    expect(modalSrc).not.toContain('!important')

    const InkModal = compileInkModal()
    const mountHost = document.createElement('div')
    document.body.appendChild(mountHost)
    const Host = defineComponent({
      render() {
        return h(
          InkModal,
          { open: true, size: '2xl', flushBody: true, title: '导出中心' },
          { default: () => h('div', { class: 'ec-test-child' }, 'Body') }
        )
      }
    })
    const app = createApp(Host)
    app.mount(mountHost)
    cleanups.push(() => app.unmount())
    await nextTick()

    const dialog = document.body.querySelector('section.ink-modal')
    const body = document.body.querySelector('.ink-modal__body')
    expect(dialog?.classList.contains('ink-modal--2xl')).toBe(true)
    expect(body?.classList.contains('ink-modal__body--flush')).toBe(true)
  })

  it('eliminates services -> components reverse dependency and converges 5 export mount points in app.vue', () => {
    const runtimeSrc = readRenderer('services/pdfPreviewRuntime.ts')
    expect(runtimeSrc).toContain('@/services/export/previewVersions')
    expect(runtimeSrc).not.toContain('@/components/exportSettings/previewVersions')

    const appSrc = readRenderer('pages/app.vue')
    expect(appSrc).toContain('ExportCenterModal')
    expect(appSrc).toContain('defineAsyncComponent')
    expect(appSrc).not.toContain('<export-setting-dialog')
    expect(appSrc).not.toContain('<batch-export-dialog')
    expect(appSrc).not.toContain('<book-export-dialog')
    expect(appSrc).not.toContain('<typst-export-dialog')
    expect(appSrc).not.toContain('<document-export-overlay')
  })
})
