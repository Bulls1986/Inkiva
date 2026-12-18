// @vitest-environment jsdom
import { readFileSync } from 'node:fs'
import { dirname, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { compileScript, compileTemplate, parse } from 'vue/compiler-sfc'
import * as vueRuntime from 'vue'
import { createApp, nextTick, ref, type Component } from 'vue'
import { createPinia, setActivePinia, storeToRefs } from 'pinia'
import ts from 'typescript'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import zhCN from '../../../static/locales/zh-CN.json'
import enLocale from '../../../static/locales/en.json'

const here = dirname(fileURLToPath(import.meta.url))
const desktopRoot = resolve(here, '../../..')
const rendererRoot = resolve(desktopRoot, 'src/renderer/src')

const readRenderer = (relPath: string): string =>
  readFileSync(resolve(rendererRoot, relPath), 'utf8').replace(/\r\n/g, '\n')

function compileSfcModule(
  relPath: string,
  modules: Record<string, unknown>
): Component {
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
    if (specifier in modules) return modules[specifier]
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

const translateZh = (key: string, params?: Record<string, unknown>): string => {
  const raw = key.split('.').reduce<unknown>((acc, seg) => {
    if (acc && typeof acc === 'object') return (acc as Record<string, unknown>)[seg]
    return undefined
  }, zhCN)
  if (typeof raw !== 'string') return key
  if (!params) return raw
  return raw.replace(/\{(\w+)\}/g, (_m, k) => String(params[k] ?? `{${k}}`))
}

describe('Batch 2 PR 2A: Sidebar 5->3, Minimal Welcome, and Command Palette Shrink + Full zh-CN Localization', () => {
  beforeEach(() => {
    setActivePinia(createPinia())
    localStorage.clear()
    Object.assign(window, {
      i18nUtils: {
        loadTranslations: async(loc: string) => (loc.startsWith('zh') ? zhCN : enLocale)
      }
    })
  })

  afterEach(() => {
    document.body.innerHTML = ''
    vi.restoreAllMocks()
  })

  it('converges sidebar primary tabs strictly to 3 items (files, toc, search), keeps labels visible >= 220px, and hides UniversalFilterBar by default', async() => {
    const { sideBarIcons } = await import('@/components/sideBar/help')
    expect(sideBarIcons.map((entry) => entry.id)).toEqual(['files', 'toc', 'search'])

    const sidebarVue = readRenderer('components/sideBar/index.vue')
    expect(sidebarVue).not.toContain('sidebar-tags-tasks-button')
    expect(sidebarVue).not.toContain('<tags-tasks-panel')
    expect(sidebarVue).not.toContain('COMPACT_NAV_WIDTH_THRESHOLD = 260')

    const treeVue = readRenderer('components/sideBar/tree.vue')
    expect(treeVue).not.toContain('<universal-filter-bar')
  })

  it('renders minimal welcome state without scenario cards or sandbox CTA, hides empty recent list, caps recent items at 5, and routes shortcuts hint to keybindings', async() => {
    const recentVueSource = readRenderer('components/recent/index.vue')
    expect(recentVueSource).not.toContain('welcome-scenario-section')
    expect(recentVueSource).not.toContain('welcome-scenario-card')
    expect(recentVueSource).not.toContain('welcome-sandbox-cta')
    expect(recentVueSource).not.toContain('welcome-whats-new-capsule')
    expect(recentVueSource).toContain('data-testid="welcome-new-file"')
    expect(recentVueSource).toContain('data-testid="welcome-open-folder"')
    expect(recentVueSource).toContain('data-testid="welcome-quick-open"')
    expect(recentVueSource).toContain('data-testid="welcome-open-keybindings"')

    const openSettingsMock = vi.fn()
    Object.assign(window, {
      path: {
        basename: (p: string) => p.split('/').pop() || p,
        dirname: (p: string) => p.split('/').slice(0, -1).join('/') || '/'
      },
      electron: {
        ipcRenderer: { send: vi.fn(), on: vi.fn(), invoke: vi.fn() },
        commands: {
          openFolderDialog: vi.fn(),
          openSettings: openSettingsMock,
          openFileByWindowId: vi.fn(),
          openFolderByWindowId: vi.fn()
        },
        shell: { showItemInFolder: vi.fn() }
      },
      fileUtils: {
        isDirectory: vi.fn(),
        isFile: vi.fn()
      }
    })

    const recentItemsRef = ref<Array<{ pathname: string; kind: 'file' | 'folder'; lastOpenedAt: number; pinned: boolean }>>([])
    const { default: bus } = await import('@/bus')

    const RecentComp = compileSfcModule('components/recent/index.vue', {
      vue: vueRuntime,
      pinia: { storeToRefs },
      '@/store/editor': { useEditorStore: () => ({ NEW_UNTITLED_TAB: vi.fn() }) },
      '@/store/recentDocuments': {
        useRecentDocumentsStore: () => ({
          items: recentItemsRef,
          TOGGLE_PIN: vi.fn(),
          REMOVE: vi.fn(),
          CLEAR: vi.fn()
        })
      },
      '@/util': { isOsx: false },
      '@element-plus/icons-vue': {
        Close: { template: '<span />' },
        Document: { template: '<span />' },
        DocumentAdd: { template: '<span />' },
        FolderOpened: { template: '<span />' }
      },
      'vue-i18n': { useI18n: () => ({ t: translateZh, locale: ref('zh-CN') }) },
      '@/services/notification': { __esModule: true, default: { notify: vi.fn(async() => undefined) } },
      '../../contextMenu/recent': { showRecentContextMenu: vi.fn() },
      '../../bus': { __esModule: true, default: bus }
    })

    const host = document.createElement('div')
    document.body.appendChild(host)
    const app = createApp(RecentComp)
    app.component('el-button', vueRuntime.defineComponent({
      setup(_props, { slots }) {
        return () => vueRuntime.h('button', slots.default?.())
      }
    }))
    app.component('el-icon', vueRuntime.defineComponent({
      setup(_props, { slots }) {
        return () => vueRuntime.h('span', slots.default?.())
      }
    }))
    app.mount(host)
    await nextTick()

    expect(host.querySelector('[data-testid="recent-documents-list"]')).toBeNull()
    expect(host.querySelector('[data-testid="welcome-new-file"]')).not.toBeNull()
    expect(host.querySelector('[data-testid="welcome-open-folder"]')).not.toBeNull()
    expect(host.querySelector('[data-testid="welcome-open-file"]')).toBeNull()

    const keybindingsBtn = host.querySelector('[data-testid="welcome-open-keybindings"]') as HTMLButtonElement | null
    expect(keybindingsBtn).not.toBeNull()
    keybindingsBtn?.click()
    expect(openSettingsMock).toHaveBeenCalledWith('keybindings')

    recentItemsRef.value = Array.from({ length: 7 }, (_, i) => ({
      pathname: `/docs/note-${i + 1}.md`,
      kind: 'file',
      lastOpenedAt: 1000 - i,
      pinned: false
    }))
    await nextTick()
    expect(host.querySelector('[data-testid="recent-documents-list"]')).not.toBeNull()
    expect(host.querySelectorAll('[data-testid="recent-document-item"]').length).toBe(5)

    app.unmount()
  })

  it('prunes default command palette registry to <= 70 commands, removes all 7 orphan commands, and 100% localizes command names in zh-CN without prefixes or jargon', async() => {
    const { setLanguage } = await import('@/i18n')
    await setLanguage('zh-CN')

    const [{ default: staticCommands, getCommandsWithDescriptions }, { default: getCommandDescriptionById }] =
      await Promise.all([
        import('@/commands'),
        import('@/commands/descriptions')
      ])

    const described = await getCommandsWithDescriptions()
    expect(described.length).toBeLessThanOrEqual(70)
    expect(described.length).toBeGreaterThanOrEqual(66)

    const ids = new Set(staticCommands.map((cmd) => cmd.id))
    const orphanIds = [
      'file.delivery-hub',
      'view.export-portable-bundle',
      'view.outline-intelligence',
      'view.whiteboard-draw',
      'onboarding.whats-new',
      'onboarding.start-sandbox',
      'view.live-links'
    ]
    for (const orphan of orphanIds) {
      expect(ids.has(orphan), `orphan command ${orphan} must be removed`).toBe(false)
      for (const cmd of staticCommands) {
        if (cmd.subcommands) {
          expect(cmd.subcommands.some((s) => s.id === orphan), `orphan subcommand ${orphan} must be removed`).toBe(false)
        }
      }
    }

    expect(ids.has('file.local-history')).toBe(true)
    expect(getCommandDescriptionById('file.local-history')).toMatch(/[\u4e00-\u9fff]/)

    const jargonRe = /BL-[0-9]+|ssrfGuard|DeliveryTargetAdapter|@inkiva\/kernel|\(CM6\)|引擎\s*[1-5]|Engine\s*[1-5]|E[1-5]/
    const prefixRe = /^(File|View|Edit|Format|Paragraph|Window|文件|视图|编辑)\s*[:：]/i
    const englishOnlyRe = /^[A-Za-z0-9\s.,:;!?'"()/_+\-…&]+$/

    for (const cmd of described) {
      const label = cmd.description ?? ''
      expect(label, `missing description for ${cmd.id}`).toBeTruthy()
      expect(label, `untranslated description for ${cmd.id}: ${label}`).not.toMatch(englishOnlyRe)
      expect(label, `prefix found in ${cmd.id}: ${label}`).not.toMatch(prefixRe)
      expect(label, `jargon found in ${cmd.id}: ${label}`).not.toMatch(jargonRe)
      for (const sub of cmd.subcommands ?? []) {
        const subLabel = sub.description ?? ''
        expect(subLabel, `missing subcommand description for ${sub.id}`).toBeTruthy()
        expect(subLabel, `untranslated subcommand ${sub.id}: ${subLabel}`).not.toMatch(englishOnlyRe)
        expect(subLabel, `jargon found in subcommand ${sub.id}: ${subLabel}`).not.toMatch(jargonRe)
      }
    }
  })

  it('removes engine filter pills and E1-E5 badges from commandPalette, supports recent/all filter, Chinese/English/Pinyin search, and :line jump', async() => {
    const paletteSource = readRenderer('components/commandPalette/index.vue')
    expect(paletteSource).not.toContain('command-palette-engine-filter')
    expect(paletteSource).not.toContain('command-palette-engine-badge')
    expect(paletteSource).not.toContain('engineFilterPills')
    expect(paletteSource).toContain('command-palette-filter-all')
    expect(paletteSource).toContain('command-palette-filter-recent')

    const matcherPath = resolve(rendererRoot, 'commands/searchMatcher.ts')
    const { matchCommandQuery } = await import(/* @vite-ignore */ matcherPath)
    expect(matchCommandQuery({ label: '导出文档', englishAlias: 'Export File', id: 'file.export-file' }, 'dc')).toBe(true)
    expect(matchCommandQuery({ label: '导出文档', englishAlias: 'Export File', id: 'file.export-file' }, 'export')).toBe(true)
    expect(matchCommandQuery({ label: '切换源码模式', englishAlias: 'Source Code Mode', id: 'view.source-code-mode' }, 'qhym')).toBe(true)
    expect(matchCommandQuery({ label: '新建标签页', englishAlias: 'New Tab', id: 'file.new-tab' }, 'xjbqy')).toBe(true)
    expect(matchCommandQuery({ label: '重排脚注编号', englishAlias: 'Renumber Footnotes', id: 'edit.renumber-footnotes' }, 'cp')).toBe(true)

    const { default: bus } = await import('@/bus')
    const {
      getCommandCategoryId,
      getCommandTranslationKeyById,
      getEnglishCommandDescriptionById
    } = await import('@/commands/descriptions')
    const rootCommandRef = ref({
      id: '#',
      subcommands: [
        { id: 'file.save', description: '保存', execute: vi.fn() },
        { id: 'view.source-code-mode', description: '切换源码模式', execute: vi.fn() }
      ]
    })

    const PaletteComp = compileSfcModule('components/commandPalette/index.vue', {
      vue: vueRuntime,
      '@/store/commandCenter': { useCommandCenterStore: () => vueRuntime.reactive({ rootCommand: rootCommandRef }) },
      '@/store/editor': {
        useEditorStore: () => ({
          listToc: [],
          currentFile: {
            id: 'tab-1',
            pathname: '/docs/sample.md',
            markdown: Array.from({ length: 100 }, (_, i) => `Line ${i + 1}`).join('\n')
          },
          UPDATE_ACTIVE_TOC: vi.fn()
        })
      },
      '@/commands/descriptions': {
        getCommandCategoryId,
        getCommandTranslationKeyById,
        getEnglishCommandDescriptionById
      },
      '@/commands/searchMatcher': { matchCommandQuery },
      '@element-plus/icons-vue': { Search: { template: '<span />' } },
      'electron-log': { __esModule: true, default: { error: vi.fn() } },
      '../../bus': { __esModule: true, default: bus },
      '../loading/index.vue': { __esModule: true, default: { template: '<div />' } },
      'vue-i18n': { useI18n: () => ({ t: translateZh, locale: ref('zh-CN') }) }
    })

    const host = document.createElement('div')
    document.body.appendChild(host)
    const app = createApp(PaletteComp)
    app.component('el-dialog', vueRuntime.defineComponent({
      props: {
        modelValue: { type: Boolean, default: false }
      },
      emits: ['close', 'closed'],
      setup(props, { slots, emit }) {
        vueRuntime.watch(
          () => props.modelValue,
          (val, oldVal) => {
            if (oldVal && !val) {
              emit('close')
              emit('closed')
            }
          }
        )
        return () => (props.modelValue ? vueRuntime.h('div', slots.default?.()) : null)
      }
    }))
    app.mount(host)

    const navSpy = vi.fn()
    bus.on('navigate-document-line', navSpy)
    try {
      bus.emit('show-command-palette')
      await nextTick()
      await Promise.resolve()
      await nextTick()

      expect(host.querySelector('[data-testid="command-palette-engine-filter"]')).toBeNull()
      expect(host.querySelector('[data-testid="command-palette-engine-badge"]')).toBeNull()
      expect(host.querySelector('[data-testid="command-palette-filter-all"]')).not.toBeNull()
      expect(host.querySelector('[data-testid="command-palette-filter-recent"]')).not.toBeNull()

      const input = host.querySelector('input.search') as HTMLInputElement | null
      expect(input).not.toBeNull()
      if (input) {
        input.value = ':42'
        input.dispatchEvent(new Event('input'))
        await nextTick()
        const options = host.querySelectorAll('[data-testid="command-palette-option"]')
        expect(options.length).toBe(1)
        input.dispatchEvent(new KeyboardEvent('keyup', { key: 'Enter' }))
        await nextTick()
      }

      expect(navSpy).toHaveBeenCalledWith(
        expect.objectContaining({
          documentId: 'tab-1',
          pathname: '/docs/sample.md',
          line: 42
        })
      )
    } finally {
      bus.off('navigate-document-line', navSpy)
      app.unmount()
    }
  })

  it('awaits async setLanguage("zh-CN") before emitting language-changed on cold start and reactively translates displayLabel', async() => {
    vi.resetModules()

    const ipcListeners = new Map<string, Array<(...args: unknown[]) => unknown>>()
    const zhDeferred: { resolve?: (val: Record<string, unknown>) => void } = {}
    const zhLoadPromise = new Promise<Record<string, unknown>>((resolve) => {
      zhDeferred.resolve = resolve
    })

    Object.assign(window, {
      i18nUtils: {
        loadTranslations: vi.fn((loc: string) => (loc === 'zh-CN' ? zhLoadPromise : Promise.resolve(enLocale)))
      },
      electron: {
        ipcRenderer: {
          send: vi.fn(),
          on: vi.fn((channel: string, cb: (...args: unknown[]) => unknown) => {
            const list = ipcListeners.get(channel) ?? []
            list.push(cb)
            ipcListeners.set(channel, list)
          })
        }
      }
    })

    const [{ getCurrentLanguage }, { useCommandCenterStore }, { default: bus }] = await Promise.all([
      import('@/i18n'),
      import('@/store/commandCenter'),
      import('@/bus')
    ])

    const store = useCommandCenterStore()
    await store.LISTEN_COMMAND_CENTER_BUS()

    const startupListeners = ipcListeners.get('mt::current-language') ?? []
    expect(startupListeners.length).toBeGreaterThan(0)
    for (const listener of startupListeners) {
      listener({}, 'zh-CN')
    }

    // Resolve async zh-CN translation bundle after startup IPC arrived
    zhDeferred.resolve?.(zhCN as unknown as Record<string, unknown>)
    await Promise.resolve()
    await Promise.resolve()
    await new Promise((resolve) => setTimeout(resolve, 20))

    expect(getCurrentLanguage()).toBe('zh-CN')
    const englishOnlyRe = /^[A-Za-z0-9\s.,:;!?'"()/_+\-…&]+$/
    const saveCmd = store.rootCommand.subcommands.find((c) => c.id === 'file.save')
    expect(saveCmd?.description).toBe(zhCN.commands.file.save)
    for (const cmd of store.rootCommand.subcommands) {
      expect(cmd.description, `cold-start command ${cmd.id} fell back to English: ${cmd.description}`).not.toMatch(englishOnlyRe)
    }

    // Verify language-changed IPC listener also awaits async setLanguage before emitting bus event
    const langChangedListeners = ipcListeners.get('language-changed') ?? []
    expect(langChangedListeners.length).toBeGreaterThan(0)
    for (const listener of langChangedListeners) {
      await listener({}, 'en')
    }
    expect(getCurrentLanguage()).toBe('en')
    expect(store.rootCommand.subcommands.find((c) => c.id === 'file.save')?.description).toBe(enLocale.commands.file.save)
    for (const listener of langChangedListeners) {
      await listener({}, 'zh-CN')
    }
    expect(getCurrentLanguage()).toBe('zh-CN')
    expect(store.rootCommand.subcommands.find((c) => c.id === 'file.save')?.description).toBe(zhCN.commands.file.save)

    // Also verify reactive fallback in commandPalette displayLabel even if rootCommand carries stale English descriptions
    const { getCommandCategoryId, getEnglishCommandDescriptionById } = await import('@/commands/descriptions')
    const descriptionsMod = await import('@/commands/descriptions')
    const localeRef = ref('en')
    const reactiveT = (key: string): string => {
      const dict = localeRef.value.startsWith('zh') ? zhCN : enLocale
      const raw = key.split('.').reduce<unknown>((acc, seg) => (
        acc && typeof acc === 'object' ? (acc as Record<string, unknown>)[seg] : undefined
      ), dict)
      return typeof raw === 'string' ? raw : key
    }

    const PaletteComp = compileSfcModule('components/commandPalette/index.vue', {
      vue: vueRuntime,
      '@/store/commandCenter': {
        useCommandCenterStore: () => vueRuntime.reactive({
          rootCommand: ref({
            id: '#',
            subcommands: [
              { id: 'file.save', description: 'Save', execute: vi.fn() },
              { id: 'view.source-code-mode', description: 'Source Code Mode', execute: vi.fn() }
            ]
          })
        })
      },
      '@/store/editor': {
        useEditorStore: () => ({ listToc: [], currentFile: null, UPDATE_ACTIVE_TOC: vi.fn() })
      },
      '@/commands/descriptions': {
        getCommandCategoryId,
        getEnglishCommandDescriptionById,
        ...(typeof (descriptionsMod as Record<string, unknown>).getCommandTranslationKeyById === 'function'
          ? { getCommandTranslationKeyById: (descriptionsMod as Record<string, unknown>).getCommandTranslationKeyById }
          : {})
      },
      '@/commands/searchMatcher': { matchCommandQuery: () => true },
      '@element-plus/icons-vue': { Search: { template: '<span />' } },
      'electron-log': { __esModule: true, default: { error: vi.fn() } },
      '../../bus': { __esModule: true, default: bus },
      '../loading/index.vue': { __esModule: true, default: { template: '<div />' } },
      'vue-i18n': { useI18n: () => ({ t: reactiveT, locale: localeRef }) }
    })

    const host = document.createElement('div')
    document.body.appendChild(host)
    const app = createApp(PaletteComp)
    app.component('el-dialog', vueRuntime.defineComponent({
      props: { modelValue: { type: Boolean, default: false } },
      emits: ['close', 'closed'],
      setup(props, { slots }) {
        return () => (props.modelValue ? vueRuntime.h('div', slots.default?.()) : null)
      }
    }))
    app.mount(host)

    try {
      bus.emit('show-command-palette')
      await nextTick()
      await Promise.resolve()
      await nextTick()

      localeRef.value = 'zh-CN'
      await nextTick()

      const titles = Array.from(host.querySelectorAll('.command-option .title')).map((el) => el.textContent?.trim())
      expect(titles).toContain(zhCN.commands.file.save)
      expect(titles).toContain(zhCN.commands.view.sourceCodeMode)
    } finally {
      app.unmount()
    }
  })
})
