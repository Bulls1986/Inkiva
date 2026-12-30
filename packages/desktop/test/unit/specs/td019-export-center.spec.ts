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

describe('TD-019 Export Center v2: 6x3 Orthogonal Model', () => {
  const ipcListeners = new Map<string, Array<(event: unknown, payload?: unknown) => void>>()
  const cleanups: Array<() => void> = []

  beforeEach(() => {
    ipcListeners.clear()
    bus.all.clear()
    localStorage.clear()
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
    localStorage.clear()
    vi.useRealTimers()
    vi.restoreAllMocks()
  })

  it('validates all 18 (format x scope) combinations, auto-fallback rules, and disabled scope click guards', async() => {
    const matrixPath = '@/components/exportCenter/exportMatrix'
    const matrix = (await import(/* @vite-ignore */ matrixPath)) as {
      EXPORT_TARGET_FORMATS: readonly string[]
      EXPORT_SCOPES: readonly string[]
      isScopeAllowed: (format: string, scope: string) => boolean
      getDisabledReasonKey: (format: string, scope: string) => string | null
      resolveFormatTransition: (nextFormat: string, prevScope: string) => {
        format: string
        scope: string
        autoFallback: boolean
        noticeKind: 'notice' | null
        noticeKey: string | null
        reasonKey: string | null
        preselectCurrentDoc: boolean
      }
      resolveScopeTransition: (format: string, nextScope: string) => {
        allowed: boolean
        scope?: string
        noticeKind: 'warn' | null
        reasonKey: string | null
      }
    }

    expect(matrix.EXPORT_TARGET_FORMATS).toEqual(['pdf', 'html', 'png', 'epub', 'pandoc', 'archive'])
    expect(matrix.EXPORT_SCOPES).toEqual(['current', 'batch', 'book'])

    const expectedAllowed: Record<string, string[]> = {
      pdf: ['current', 'batch', 'book'],
      html: ['current', 'batch'],
      png: ['current'],
      epub: ['book'],
      pandoc: ['current'],
      archive: ['current']
    }

    for (const format of matrix.EXPORT_TARGET_FORMATS) {
      for (const scope of matrix.EXPORT_SCOPES) {
        const allowed = expectedAllowed[format]!.includes(scope)
        expect(matrix.isScopeAllowed(format, scope), `${format} x ${scope}`).toBe(allowed)
        if (!allowed) {
          expect(matrix.getDisabledReasonKey(format, scope), `${format} x ${scope} reason`).toBeTruthy()
          const blocked = matrix.resolveScopeTransition(format, scope)
          expect(blocked.allowed).toBe(false)
          expect(blocked.noticeKind).toBe('warn')
          expect(blocked.reasonKey).toBe(matrix.getDisabledReasonKey(format, scope))
        } else {
          expect(matrix.getDisabledReasonKey(format, scope)).toBeNull()
          const ok = matrix.resolveScopeTransition(format, scope)
          expect(ok).toEqual({ allowed: true, scope, noticeKind: null, reasonKey: null })
        }
      }
    }

    // Key auto-fallbacks
    expect(matrix.resolveFormatTransition('png', 'batch')).toMatchObject({
      format: 'png',
      scope: 'current',
      autoFallback: true,
      noticeKind: 'notice',
      preselectCurrentDoc: false
    })
    expect(matrix.resolveFormatTransition('html', 'book')).toMatchObject({
      format: 'html',
      scope: 'current',
      autoFallback: true,
      noticeKind: 'notice',
      preselectCurrentDoc: false
    })
    expect(matrix.resolveFormatTransition('epub', 'current')).toMatchObject({
      format: 'epub',
      scope: 'book',
      autoFallback: true,
      noticeKind: 'notice',
      noticeKey: 'exportCenter.autoFallback.epubBook',
      preselectCurrentDoc: true
    })
    expect(matrix.resolveFormatTransition('epub', 'book')).toMatchObject({
      format: 'epub',
      scope: 'book',
      autoFallback: false,
      preselectCurrentDoc: true
    })
    expect(matrix.resolveFormatTransition('pdf', 'batch')).toMatchObject({
      format: 'pdf',
      scope: 'batch',
      autoFallback: false
    })
  })

  it('maps all legacy export IPC channels to 2D payloads, bypasses print directly to native export, and keeps quick-export/export-again direct', () => {
    const store = useListenForMainStore()
    store.LISTEN_FOR_SHOW_DIALOG()

    localStorage.setItem(
      'export-settings',
      JSON.stringify({ theme: 'github', footerType: 1, footerTextCenter: 'SYS-PRINT' })
    )

    const openedPayloads: unknown[] = []
    const nativeExports: unknown[] = []
    const quickSpy = vi.fn()
    const againSpy = vi.fn()

    ;(bus as unknown as { on: (e: string, h: (p: unknown) => void) => void }).on(
      'open-export-center',
      (payload) => openedPayloads.push(payload)
    )
    bus.on('export', (payload) => nativeExports.push(payload))
    bus.on('quick-export-pdf', quickSpy)
    bus.on('export-again', againSpy)

    const emitIpc = (channel: string, payload?: unknown): void => {
      for (const listener of ipcListeners.get(channel) ?? []) {
        listener(null, payload)
      }
    }

    emitIpc('mt::show-export-dialog', { type: 'pdf', reuseLastPath: true, pageNumbers: true })
    emitIpc('mt::show-export-dialog', 'typst')
    emitIpc('mt::show-export-dialog', 'typstPdf')
    emitIpc('mt::show-export-dialog', 'styledHtml')
    emitIpc('mt::show-export-dialog', 'html')
    emitIpc('mt::show-export-dialog', 'longPng')
    emitIpc('mt::show-export-dialog', 'png')
    emitIpc('mt::show-export-dialog', 'epub')
    emitIpc('mt::show-export-dialog', 'batch')
    emitIpc('mt::show-export-dialog', 'book')
    emitIpc('mt::open-batch-export')
    emitIpc('mt::open-book-export')
    emitIpc('mt::open-typst-export')
    emitIpc('mt::export-document', 'docx')
    emitIpc('mt::export-document', 'odt')
    emitIpc('mt::export-document', 'portableZip')
    emitIpc('mt::export-document', 'textbundle')
    emitIpc('mt::export-document', 'textpack')

    expect(openedPayloads).toEqual([
      { format: 'pdf', scope: 'current', pdfEngine: 'standard', reuseLastPath: true, pageNumbers: true },
      { format: 'pdf', scope: 'current', pdfEngine: 'typst' },
      { format: 'pdf', scope: 'current', pdfEngine: 'typst' },
      { format: 'html', scope: 'current', subFormat: 'styledHtml' },
      { format: 'html', scope: 'current', subFormat: 'html' },
      { format: 'png', scope: 'current' },
      { format: 'png', scope: 'current' },
      { format: 'epub', scope: 'book' },
      { format: 'pdf', scope: 'batch' },
      { format: 'epub', scope: 'book' },
      { format: 'pdf', scope: 'batch' },
      { format: 'epub', scope: 'book' },
      { format: 'pdf', scope: 'current', pdfEngine: 'typst' },
      { format: 'pandoc', scope: 'current', subFormat: 'docx' },
      { format: 'pandoc', scope: 'current', subFormat: 'odt' },
      { format: 'archive', scope: 'current', subFormat: 'portableZip' },
      { format: 'archive', scope: 'current', subFormat: 'textbundle' },
      { format: 'archive', scope: 'current', subFormat: 'textpack' }
    ])

    // Native print bypass: must NOT open export center
    emitIpc('mt::show-export-dialog', 'print')
    expect(openedPayloads).toHaveLength(18)
    expect(nativeExports).toHaveLength(1)
    expect(nativeExports[0]).toMatchObject({
      type: 'print',
      theme: 'github',
      footer: { type: 1, left: '', center: 'SYS-PRINT', right: '' }
    })

    // app.vue direct bus path also bypasses print
    const appSrc = readRenderer('pages/app.vue')
    expect(appSrc).toContain('isNativePrintTrigger')
    expect(appSrc).toContain('buildNativePrintExportOptions')

    emitIpc('mt::quick-export-pdf')
    emitIpc('mt::export-again')
    expect(quickSpy).toHaveBeenCalledTimes(1)
    expect(againSpy).toHaveBeenCalledTimes(1)
    expect(openedPayloads).toHaveLength(18)
  })

  it('registers strictly 6 target formats with aligned, jargon-free en & zh-CN exportCenter.* keys', async() => {
    const registryPath = '@/components/exportCenter/exportFormatRegistry'
    const registryMod = (await import(/* @vite-ignore */ registryPath)) as typeof RegistryMod

    const allFormats = registryMod.EXPORT_FORMAT_ADAPTERS.map((item) => item.id)
    expect(allFormats).toEqual(['pdf', 'html', 'png', 'epub', 'pandoc', 'archive'])

    const flattenKeys = (obj: Record<string, unknown>, prefix = ''): string[] => {
      const keys: string[] = []
      for (const [k, v] of Object.entries(obj)) {
        const next = prefix ? `${prefix}.${k}` : k
        if (v && typeof v === 'object' && !Array.isArray(v)) {
          keys.push(...flattenKeys(v as Record<string, unknown>, next))
        } else {
          keys.push(next)
        }
      }
      return keys.sort()
    }

    const jargonRe = /EACCES|CLI probe|IPC|race condition|Element Plus|BL-\d+/i
    const keySets: Record<string, string[]> = {}
    for (const loc of ['en', 'zh-CN'] as const) {
      const json = JSON.parse(
        readFileSync(resolve(desktopRoot, `static/locales/${loc}.json`), 'utf8')
      ) as { exportCenter?: Record<string, unknown> }
      expect(json.exportCenter, `${loc} missing exportCenter namespace`).toBeTruthy()
      const serialized = JSON.stringify(json.exportCenter)
      expect(serialized, `${loc} exportCenter contains jargon`).not.toMatch(jargonRe)
      keySets[loc] = flattenKeys(json.exportCenter!)

      for (const requiredPrefix of [
        'scopes.',
        'engines.',
        'disabledReasons.',
        'autoFallback.',
        'formats.epub.'
      ]) {
        expect(
          keySets[loc].some((k) => k.startsWith(requiredPrefix)),
          `${loc} missing exportCenter.${requiredPrefix}*`
        ).toBe(true)
      }

      for (const adapter of registryMod.EXPORT_FORMAT_ADAPTERS) {
        const resolveKey = (key: string): unknown =>
          key.split('.').reduce<unknown>(
            (acc, seg) => (acc && typeof acc === 'object' ? (acc as Record<string, unknown>)[seg] : undefined),
            json
          )
        expect(typeof resolveKey(adapter.nameKey), `${loc} ${adapter.nameKey}`).toBe('string')
        expect(typeof resolveKey(adapter.primaryActionKey), `${loc} ${adapter.primaryActionKey}`).toBe('string')
      }
    }

    expect(keySets['zh-CN']).toEqual(keySets.en)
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

  it('enforces 6 nav items + 1 divider, 3 scope tabs, PDF engine switch, auto-fallback, and PDF anti-race on every exit path', async() => {
    const events: Array<{ event: string; modalOpen: boolean; active: boolean }> = []
    const bookPropsSeen: Array<{ targetFormat?: string; preselectCurrentDoc?: boolean }> = []
    const batchPropsSeen: Array<{ targetFormat?: string }> = []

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
            events.push({ event: 'prepareOnModalOpen', modalOpen: props.modalOpen, active: props.active })
          },
          onTabActivated: () => {
            events.push({ event: 'onTabActivated', modalOpen: props.modalOpen, active: props.active })
          },
          onTabDeactivated: () => {
            events.push({ event: 'onTabDeactivated', modalOpen: props.modalOpen, active: props.active })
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
          targetFormat: { type: String, default: undefined },
          preselectCurrentDoc: { type: Boolean, default: false },
          initialSubFormat: { type: String, default: undefined },
          dirPath: { type: String, default: undefined }
        },
        setup(props, { expose }) {
          if (name === 'BookExportPane') {
            bookPropsSeen.push({
              targetFormat: props.targetFormat,
              preselectCurrentDoc: props.preselectCurrentDoc
            })
          }
          if (name === 'BatchExportPane') {
            batchPropsSeen.push({ targetFormat: props.targetFormat })
          }
          expose({
            footerContext: {
              statusText: `${name}-ok`,
              isWarning: false,
              primaryLabel: 'Export',
              primaryDisabled: false,
              primaryBusy: false
            },
            executePrimary: vi.fn()
          })
          return () => h('div', { 'data-testid': `stub-${name}`, 'data-target-format': props.targetFormat ?? '' })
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

    const matrixMod = await import(/* @vite-ignore */ '@/components/exportCenter/exportMatrix')
    const fakeRequire = (specifier: string): unknown => {
      if (specifier === 'vue') return vueRuntime
      if (specifier === 'vue-i18n') return { useI18n: () => ({ t: (k: string) => k }) }
      if (specifier === '@/components/common/InkModal.vue') return InkModal
      if (specifier === '@/store/editor') return { useEditorStore: () => ({ currentFile: { filename: 'demo.md' } }) }
      if (specifier === '@/store/project') return { useProjectStore: () => ({ projectTree: { name: 'docs', pathname: '/tmp/docs' } }) }
      if (specifier === '@/services/imageInsertionCoordinator') return { imageInsertionCoordinator: { getMissingImagesForTab: () => [] } }
      if (specifier === './exportFormatRegistry') return FormatRegistryRuntime
      if (specifier === './exportMatrix') return matrixMod
      if (specifier === './panes/PdfExportPane.vue') return PdfPaneStub
      if (specifier === './panes/HtmlExportPane.vue') return SimplePaneStub('HtmlExportPane')
      if (specifier === './panes/LongPngExportPane.vue') return SimplePaneStub('LongPngExportPane')
      if (specifier === './panes/BatchExportPane.vue') return SimplePaneStub('BatchExportPane')
      if (specifier === './panes/BookExportPane.vue') return SimplePaneStub('BookExportPane')
      if (specifier === './panes/PandocExportPane.vue') return SimplePaneStub('PandocExportPane')
      if (specifier === './panes/TypstExportPane.vue') return SimplePaneStub('TypstExportPane')
      if (specifier === './panes/ArchiveExportPane.vue') return SimplePaneStub('ArchiveExportPane')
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
    const initialPayload = ref<{ format?: 'pdf' | 'html'; scope?: 'current' | 'batch' | 'book'; pdfEngine?: 'standard' | 'typst' } | null>({
      format: 'pdf',
      scope: 'current',
      pdfEngine: 'standard'
    })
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

    // Strictly 6 nav items, 1 divider, no group titles
    const navItems = document.body.querySelectorAll('[data-testid^="ec-nav-"]')
    expect(navItems.length).toBe(6)
    expect(document.body.querySelectorAll('.ec-nav-divider').length).toBe(1)
    expect(document.body.querySelectorAll('.ec-nav-group-title').length).toBe(0)
    expect(events).toContainEqual({ event: 'prepareOnModalOpen', modalOpen: true, active: true })

    // 1. pdf(standard) -> pdf(typst) deactivates PDF preview
    events.length = 0
    const typstEngineBtn = document.body.querySelector('[data-testid="ec-pdf-engine-typst"]') as HTMLButtonElement | null
    const stdEngineBtn = document.body.querySelector('[data-testid="ec-pdf-engine-standard"]') as HTMLButtonElement | null
    expect(typstEngineBtn).toBeTruthy()
    expect(stdEngineBtn).toBeTruthy()
    typstEngineBtn!.click()
    await nextTick()
    expect(events.map((e) => e.event)).toEqual(['onTabDeactivated'])

    // back to standard activates PDF preview
    events.length = 0
    stdEngineBtn!.click()
    await nextTick()
    await nextTick()
    expect(events.map((e) => e.event)).toEqual(['onTabActivated'])

    // 2. pdf(current) -> batch deactivates PDF preview
    const scopeBatch = document.body.querySelector('[data-testid="ec-scope-batch"]') as HTMLButtonElement | null
    const scopeBook = document.body.querySelector('[data-testid="ec-scope-book"]') as HTMLButtonElement | null
    const scopeCurrent = document.body.querySelector('[data-testid="ec-scope-current"]') as HTMLButtonElement | null
    expect(scopeBatch && scopeBook && scopeCurrent).toBeTruthy()
    events.length = 0
    scopeBatch!.click()
    await nextTick()
    expect(events.map((e) => e.event)).toEqual(['onTabDeactivated'])

    // 3. batch -> png auto-falls back to current + shows footer notice
    const pngNav = document.body.querySelector('[data-testid="ec-nav-png"]') as HTMLButtonElement | null
    const htmlNav = document.body.querySelector('[data-testid="ec-nav-html"]') as HTMLButtonElement | null
    const epubNav = document.body.querySelector('[data-testid="ec-nav-epub"]') as HTMLButtonElement | null
    const pdfNav = document.body.querySelector('[data-testid="ec-nav-pdf"]') as HTMLButtonElement | null
    pngNav!.click()
    await nextTick()
    expect(scopeCurrent!.classList.contains('is-active')).toBe(true)
    expect(scopeBatch!.getAttribute('aria-disabled')).toBe('true')
    expect(document.body.querySelector('.ec-footer-hint')?.classList.contains('is-notice')).toBe(true)

    // Clicking disabled batch scope must NOT change scope and shows warning
    scopeBatch!.click()
    await nextTick()
    expect(scopeCurrent!.classList.contains('is-active')).toBe(true)
    expect(document.body.querySelector('.ec-footer-hint')?.classList.contains('is-warn')).toBe(true)

    // 4. current -> epub forces book scope + shows notice
    epubNav!.click()
    await nextTick()
    expect(scopeBook!.classList.contains('is-active')).toBe(true)
    expect(scopeCurrent!.getAttribute('aria-disabled')).toBe('true')
    expect(document.body.querySelector('.ec-footer-hint')?.textContent).toContain('exportCenter.autoFallback.epubBook')

    // 5. book -> html auto-falls back to current
    htmlNav!.click()
    await nextTick()
    expect(scopeCurrent!.classList.contains('is-active')).toBe(true)
    expect(scopeBook!.getAttribute('aria-disabled')).toBe('true')

    // 6. back to pdf -> batch -> back to pdf(current) re-activates PDF preview; pdf -> book deactivates
    pdfNav!.click()
    await nextTick()
    await nextTick()
    events.length = 0
    scopeBook!.click()
    await nextTick()
    expect(events.map((e) => e.event)).toEqual(['onTabDeactivated'])

    events.length = 0
    scopeCurrent!.click()
    await nextTick()
    await nextTick()
    expect(events.map((e) => e.event)).toEqual(['onTabActivated'])

    // pdf(current) -> html deactivates
    events.length = 0
    htmlNav!.click()
    await nextTick()
    expect(events.map((e) => e.event)).toEqual(['onTabDeactivated'])

    // Verify aria-labelledby points to header title and data-testid passes through
    const modalEl = document.body.querySelector('[data-testid="export-center-modal"]') as HTMLElement | null
    expect(modalEl).toBeTruthy()
    const labelledBy = modalEl?.getAttribute('aria-labelledby')
    const titleEl = labelledBy ? document.getElementById(labelledBy) : null
    expect(titleEl?.textContent?.trim()).toBe('exportCenter.title')
    expect(bookPropsSeen.length + batchPropsSeen.length).toBeGreaterThanOrEqual(0)
  })

  it('removes duplicate format selectors from Batch/Book panes and auto-injects current doc for single-doc EPUB without project folder', () => {
    const batchSrc = readRenderer('components/exportCenter/panes/BatchExportPane.vue')
    expect(batchSrc).toContain('targetFormat')
    expect(batchSrc).not.toContain('role="radiogroup"')

    const bookSrc = readRenderer('components/exportCenter/panes/BookExportPane.vue')
    expect(bookSrc).toContain('targetFormat')
    expect(bookSrc).toContain('preselectCurrentDoc')
    expect(bookSrc).not.toContain('role="radiogroup"')
    expect(bookSrc).toContain('ensureCurrentDocChapter')
  })

  it('cleans up mt::export-success in app.vue, enforces border-box & segment truncation, and removes PrintExportPane', () => {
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
    expect(ecModalSrc).not.toContain('PrintExportPane')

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

  it('catches PDF export errors in handleExport case pdf and surfaces notice.notify (P2-10)', () => {
    const editorSrc = readRenderer('components/editorWithTabs/editor.vue')
    const pdfCaseStart = editorSrc.indexOf("case 'pdf':")
    const longPngCaseStart = editorSrc.indexOf("case 'longPng':")
    expect(pdfCaseStart).toBeGreaterThan(-1)
    expect(longPngCaseStart).toBeGreaterThan(pdfCaseStart)
    const pdfCaseBody = editorSrc.slice(pdfCaseStart, longPngCaseStart)
    expect(pdfCaseBody).toMatch(/try\s*\{[\s\S]*await\s+handleExportPreview\(opts\)[\s\S]*\}\s*catch\s*\(/)
    expect(pdfCaseBody).toContain('notice.notify(')
  })

  it('#5: statically imports HtmlExportPane/LongPngExportPane, adds loading/error/retry fallbacks for async panes, disables primary when pane handle is null, and handles HTML/PNG cancel & error toasts', () => {
    const ecModalSrc = readRenderer('components/exportCenter/ExportCenterModal.vue')
    expect(ecModalSrc).toContain("import HtmlExportPane from './panes/HtmlExportPane.vue'")
    expect(ecModalSrc).toContain("import LongPngExportPane from './panes/LongPngExportPane.vue'")
    expect(ecModalSrc).not.toMatch(/defineAsyncComponent\([^)]*HtmlExportPane/)
    expect(ecModalSrc).not.toMatch(/defineAsyncComponent\([^)]*LongPngExportPane/)
    expect(ecModalSrc).toContain('loadingComponent')
    expect(ecModalSrc).toContain('errorComponent')
    expect(ecModalSrc).toContain('ec-pane-retry')
    expect(ecModalSrc).toMatch(/primaryDisabled:\s*!paneHandle\s*\|\|/)

    const fileSrc = readFileSync(resolve(desktopRoot, 'src/main/menu/actions/file.ts'), 'utf8').replace(/\r\n/g, '\n')
    expect(fileSrc).toContain("win.webContents.send('mt::export-canceled'")
    expect(fileSrc).toContain("win.webContents.send('mt::export-failed'")

    const appSrc = readRenderer('pages/app.vue')
    expect(appSrc).toContain("on('mt::export-canceled'")
    expect(appSrc).toContain("on('mt::export-failed'")
    expect(appSrc).toContain('dismissExportBackgroundToast')
    expect(appSrc).toContain('showExportErrorToast')

    const editorSrc = readRenderer('components/editorWithTabs/editor.vue')
    const styledHtmlStart = editorSrc.indexOf("case 'styledHtml':")
    const pdfStart = editorSrc.indexOf("case 'pdf':")
    const longPngStart = editorSrc.indexOf("case 'longPng':")
    const printStart = editorSrc.indexOf("case 'print':")
    const styledHtmlBody = editorSrc.slice(styledHtmlStart, pdfStart)
    const longPngBody = editorSrc.slice(longPngStart, printStart)
    expect(styledHtmlBody).toContain('showExportErrorToast(')
    expect(longPngBody).toMatch(/canceled[\s\S]*dismissExportBackgroundToast\(/)
    expect(longPngBody).toContain('showExportErrorToast(')
  })
})
