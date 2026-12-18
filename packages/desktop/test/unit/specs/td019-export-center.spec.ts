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
import * as FormatRegistryRuntime from '@/components/exportCenter/exportFormatRegistry'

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

  it('syncs PdfExportPane props before calling prepareOnModalOpen on initial pdf open and onTabActivated when switching back from a non-PDF tab', async() => {
    const events: Array<{ event: string; modalOpen: boolean; active: boolean }> = []

    const PdfPaneStub = defineComponent({
      name: 'PdfExportPane',
      props: {
        modalOpen: { type: Boolean, default: false },
        active: { type: Boolean, default: false },
        hiddenForNativeSave: { type: Boolean, default: false },
        repeatExport: { type: Boolean, default: false },
        initialPageNumbers: { type: Boolean, default: false }
      },
      setup(props, { expose }) {
        expose({
          footerContext: {
            statusText: 'ready',
            isWarning: false,
            primaryLabel: 'Save PDF',
            primaryDisabled: false,
            primaryBusy: false
          },
          executePrimary: vi.fn(),
          prepareOnModalOpen: () => {
            events.push({
              event: 'prepareOnModalOpen',
              modalOpen: props.modalOpen,
              active: props.active
            })
          },
          onTabActivated: () => {
            events.push({
              event: 'onTabActivated',
              modalOpen: props.modalOpen,
              active: props.active
            })
          },
          onTabDeactivated: () => {
            events.push({
              event: 'onTabDeactivated',
              modalOpen: props.modalOpen,
              active: props.active
            })
          },
          onModalClosed: vi.fn(),
          onCancelAndClose: vi.fn()
        })
        return () => h('div', { 'data-testid': 'pdf-pane-stub' })
      }
    })

    const SimplePaneStub = (name: string) =>
      defineComponent({
        name,
        props: {
          active: { type: Boolean, default: false },
          initialSubFormat: { type: String, default: undefined },
          dirPath: { type: String, default: undefined }
        },
        setup(_props, { expose }) {
          expose({
            footerContext: {
              statusText: 'ok',
              isWarning: false,
              primaryLabel: 'Export',
              primaryDisabled: false,
              primaryBusy: false
            },
            executePrimary: vi.fn()
          })
          return () => h('div', { 'data-testid': `stub-${name}` })
        }
      })

    const InkModal = compileInkModal()
    const relPath = 'components/exportCenter/ExportCenterModal.vue'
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
      if (specifier === 'vue-i18n') return { useI18n: () => ({ t: (k: string) => k }) }
      if (specifier === '@/components/common/InkModal.vue') return InkModal
      if (specifier === '@/store/editor') return { useEditorStore: () => ({ currentFile: { filename: 'demo.md' } }) }
      if (specifier === './exportFormatRegistry') return FormatRegistryRuntime
      if (specifier === './panes/PdfExportPane.vue') return PdfPaneStub
      if (specifier === './panes/HtmlExportPane.vue') return SimplePaneStub('HtmlExportPane')
      if (specifier === './panes/LongPngExportPane.vue') return SimplePaneStub('LongPngExportPane')
      if (specifier === './panes/BatchExportPane.vue') return SimplePaneStub('BatchExportPane')
      if (specifier === './panes/BookExportPane.vue') return SimplePaneStub('BookExportPane')
      if (specifier === './panes/PandocExportPane.vue') return SimplePaneStub('PandocExportPane')
      if (specifier === './panes/TypstExportPane.vue') return SimplePaneStub('TypstExportPane')
      if (specifier === './panes/ArchiveExportPane.vue') return SimplePaneStub('ArchiveExportPane')
      if (specifier === './panes/PrintExportPane.vue') return SimplePaneStub('PrintExportPane')
      if (specifier === './exportCenter.css') return {}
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
    const ExportCenterModal = factory(fakeRequire, m.exports, m).default

    const open = ref(true)
    const initialPayload = ref<{ format?: 'pdf' | 'html' } | null>({ format: 'pdf' })
    const mountHost = document.createElement('div')
    document.body.appendChild(mountHost)
    const Host = defineComponent({
      render() {
        return h(ExportCenterModal, {
          open: open.value,
          initialPayload: initialPayload.value,
          'onUpdate:open': (v: boolean) => {
            open.value = v
          }
        })
      }
    })
    const app = createApp(Host)
    app.mount(mountHost)
    cleanups.push(() => app.unmount())

    await nextTick()
    await nextTick()

    expect(events).toContainEqual({
      event: 'prepareOnModalOpen',
      modalOpen: true,
      active: true
    })

    events.length = 0
    const htmlNav = document.body.querySelector('[data-testid="ec-nav-html"]') as HTMLButtonElement | null
    const pdfNav = document.body.querySelector('[data-testid="ec-nav-pdf"]') as HTMLButtonElement | null
    expect(htmlNav).toBeTruthy()
    expect(pdfNav).toBeTruthy()

    htmlNav!.click()
    await nextTick()
    expect(events).toEqual([
      {
        event: 'onTabDeactivated',
        modalOpen: true,
        active: true
      }
    ])

    events.length = 0
    pdfNav!.click()
    await nextTick()
    await nextTick()
    expect(events).toEqual([
      {
        event: 'onTabActivated',
        modalOpen: true,
        active: true
      }
    ])

    // Verify aria-labelledby points to a real header title element and data-testid passes through to <section class="ink-modal">
    const modalEl = document.body.querySelector('[data-testid="export-center-modal"]') as HTMLElement | null
    expect(modalEl).toBeTruthy()
    const labelledBy = modalEl?.getAttribute('aria-labelledby')
    expect(labelledBy).toBeTruthy()
    const titleEl = labelledBy ? document.getElementById(labelledBy) : null
    expect(titleEl?.textContent?.trim()).toBe('exportCenter.title')

    // Verify open: true -> false -> true transition re-runs prepareOnModalOpen with synced props
    events.length = 0
    open.value = false
    await nextTick()
    await nextTick()
    open.value = true
    await nextTick()
    await nextTick()
    await nextTick()
    expect(events).toContainEqual({
      event: 'prepareOnModalOpen',
      modalOpen: true,
      active: true
    })
  })

  it('cleans up mt::export-success in app.vue, enforces border-box & segment truncation, and applies P2 cleanups', () => {
    const appSrc = readRenderer('pages/app.vue')
    expect(appSrc).toContain('handleExportSuccess')
    expect(appSrc).toContain('disposeExportSuccessListener')

    const inkModalSrc = readRenderer('components/common/InkModal.vue')
    expect(inkModalSrc).toContain('v-bind="$attrs"')
    expect(inkModalSrc).toContain(':title-id="titleId"')
    expect(inkModalSrc).toContain('box-sizing: border-box')

    const ecModalSrc = readRenderer('components/exportCenter/ExportCenterModal.vue')
    expect(ecModalSrc).toContain('defineAsyncComponent')
    expect(ecModalSrc).toContain('box-sizing: border-box')

    const pdfPaneSrc = readRenderer('components/exportCenter/panes/PdfExportPane.vue')
    expect(pdfPaneSrc).toContain('box-sizing: border-box')

    const cssSrc = readRenderer('components/exportCenter/exportCenter.css')
    expect(cssSrc).toContain('min-width: 0;')
    expect(cssSrc).toContain('text-overflow: ellipsis;')
    expect(cssSrc).toContain('color-mix(in srgb, var(--color-warning)')
    expect(cssSrc).toContain('color-mix(in srgb, var(--color-success)')

    const pandocSrc = readRenderer('components/exportCenter/panes/PandocExportPane.vue')
    expect(pandocSrc).not.toContain('embedMedia')
    expect(pandocSrc).not.toContain("'CLI'")
  })

  it('records last saved PDF export options only after save completes, not during auto-preview', () => {
    const editorSrc = readRenderer('components/editorWithTabs/editor.vue')
    const pdfPaneSrc = readRenderer('components/exportCenter/panes/PdfExportPane.vue')
    const appSrc = readRenderer('pages/app.vue')

    expect(pdfPaneSrc).toContain("bus.emit('pdf-export-saved'")
    expect(appSrc).toContain("bus.emit('pdf-export-saved'")
    expect(editorSrc).toContain("registerBusHandler('pdf-export-saved'")
    // handleExportPreview must not overwrite lastExportRequest before save
    const previewBody = editorSrc.slice(
      editorSrc.indexOf('const handleExportPreview = async'),
      editorSrc.indexOf('const handleExportPreviewRequest')
    )
    expect(previewBody).not.toContain('rememberLastExport')
  })
})
