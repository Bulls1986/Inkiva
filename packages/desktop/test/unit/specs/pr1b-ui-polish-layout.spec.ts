// @vitest-environment jsdom
import { readFileSync } from 'node:fs'
import { dirname, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { compileScript, compileTemplate, parse } from 'vue/compiler-sfc'
import { computed, createApp, defineAsyncComponent, nextTick, onBeforeUnmount, onMounted, reactive, ref, watch } from 'vue'
import type { Component } from 'vue'
import { createPinia, setActivePinia, storeToRefs } from 'pinia'
import ts from 'typescript'
import { beforeEach, describe, expect, it, vi } from 'vitest'

const here = dirname(fileURLToPath(import.meta.url))
const desktopRoot = resolve(here, '../../..')
const rendererRoot = resolve(desktopRoot, 'src/renderer/src')

const readSrc = (rel: string): string =>
  readFileSync(resolve(rendererRoot, rel), 'utf8').replace(/\r\n/g, '\n')

function compileSfcModule<T = Record<string, unknown>>(
  relPath: string,
  deps: Record<string, unknown>,
  depNames: string[]
): { setup: (props: Record<string, unknown>, ctx: { expose: () => void; emit?: (...a: unknown[]) => void }) => T; render?: unknown } {
  const src = readSrc(relPath)
  const { descriptor } = parse(src)
  const compiled = compileScript(descriptor, { id: relPath })
  const noImports = compiled.content
    .replace(/^\s*import\s+[\s\S]*?\s+from\s+['"][^'"]+['"]\s*;?\s*$/gm, '')
    .replace(/^\s*import\s+['"][^'"]+['"]\s*;?\s*$/gm, '')
  const js = ts.transpileModule(noImports, {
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
  const tplClean = tpl
    .replace(/^\s*import\s+[\s\S]*?\s+from\s+['"][^'"]+['"]\s*;?\s*$/gm, '')
    .replace(/export function render/, 'function render')

  // eslint-disable-next-line no-new-func
  const factory = new Function(
    '__deps',
    'exports',
    'module',
    `const { ${depNames.join(', ')} } = __deps
    ${js}
    ${tplClean ? `${tplClean}\nmodule.exports.default.render = render;` : ''}
    return module.exports`
  ) as (deps: Record<string, unknown>, exports: object, module: object) => {
    default: {
      setup: (props: Record<string, unknown>, ctx: { expose: () => void; emit?: (...a: unknown[]) => void }) => T
      render?: unknown
    }
  }
  const m = { exports: {} as Record<string, unknown> }
  return factory(deps, m.exports, m).default
}

describe('PR 1B UI Polish & Layout Subtraction Contracts', () => {
  beforeEach(() => {
    setActivePinia(createPinia())
    Object.defineProperty(window, 'electron', {
      configurable: true,
      value: {
        ipcRenderer: {
          on: vi.fn(() => vi.fn()),
          send: vi.fn(),
          invoke: vi.fn(async() => undefined),
          removeAllListeners: vi.fn()
        },
        clipboard: {
          writeText: vi.fn()
        }
      }
    })
  })

  it('keeps EditorStatusBar silent on left and <= 4 permanent right items in normal editable state', async() => {
    const vueRuntime = await import('vue')
    const currentFile = ref({
      id: 'tab-1',
      pathname: '/tmp/demo.md',
      filename: 'demo.md',
      markdown: '# Title\n\nBody text.',
      isSaved: true,
      isReadOnly: false,
      readOnlySource: 'none',
      isEncrypted: false,
      isLocked: false,
      lineEnding: 'lf',
      wordCount: { word: 81, character: 389, paragraph: 4, all: 389 },
      cursor: { anchor: { line: 1 } }
    })
    const wordGoalOpen = ref(false)
    const vuePrefixed = Object.fromEntries(
      Object.entries(vueRuntime).map(([k, v]) => [`_${k}`, v])
    )
    const deps = {
      ...vueRuntime,
      ...vuePrefixed,
      _defineComponent: (o: unknown) => o,
      useI18n: () => ({ t: (k: string) => k }),
      storeToRefs: (s: Record<string, unknown>) => s,
      estimateTokensHeuristic: () => ({ tokens: 135 }),
      formatPathLineRef: (p: string, l: number) => `${p}:${l}`,
      isPlainTextDocumentPath: (p?: string) => Boolean(p?.endsWith('.txt')),
      bus: { on: vi.fn(), off: vi.fn(), emit: vi.fn() },
      Lock: { template: '<svg />' },
      Unlock: { template: '<svg />' },
      UpdateStatusBar: { template: '<div />' },
      useEditorStore: () => ({
        currentFile,
        readOnlyBlockedHintTabId: ref(null),
        saveFailureByTabId: ref({}),
        externalSyncNotice: ref(null),
        blockedRemoteImagesByTab: ref({}),
        temporarilyAllowedRemoteImageTabs: ref({}),
        dismissedRemoteImageBannerByTab: ref({}),
        GET_TAB_SAVE_STATUS: () => ({
          kind: 'saved',
          recoveredCopy: false,
          unlinked: false,
          inConflict: false,
          justSaved: false,
          lastSavedAt: null,
          lastExternalReload: null,
          failureSummary: null,
          failureCode: null
        })
      }),
      useDocumentIntelligenceStore: () => ({}),
      useGitStore: () => ({ isGitRepo: false, hasActiveHeadBaseline: false, branch: 'main', activeSummary: { hunks: [] } }),
      useAuthorshipStore: () => ({
        reviewDrawerOpen: ref(false),
        activeSummary: ref({ totalChars: 100, humanPct: 100, aiPct: 0, pastePct: 0 })
      }),
      usePreferencesStore: () => ({
        sourceCode: ref(false),
        focus: ref(false),
        typewriter: ref(false),
        spellcheckerEnabled: ref(false),
        spellcheckerLanguage: ref('en-US'),
        spellcheckerLanguages: ref(['en-US']),
        blockRemoteImages: ref(false)
      }),
      useProjectStore: () => ({ projectTree: null }),
      useAgentsLintStore: () => ({ badgeVisible: ref(false), panelOpen: ref(false), result: ref(null) }),
      usePreflightStore: () => ({ drawerOpen: ref(false), errorCount: ref(0), warningCount: ref(0) }),
      useWordGoalStore: () => ({
        popoverOpen: wordGoalOpen,
        getGoal: () => null,
        ensureLoaded: vi.fn(async() => undefined),
        openPopover: () => { wordGoalOpen.value = true },
        togglePopover: () => { wordGoalOpen.value = !wordGoalOpen.value },
        closePopover: () => { wordGoalOpen.value = false }
      }),
      useMainStore: () => ({ appVersion: '0.15.0' }),
      useOnboardingDiscoveryStore: () => ({ evaluateUpgradeWhatsNew: () => ({ shouldShowNudge: false }) }),
      computeWordGoalProgress: () => null,
      checkIsOsx: false,
      SpellChecker: { getDictionaryStatus: vi.fn(async() => ({ availableLanguages: [], cachedLanguages: [] })) },
      getLanguageName: (c: string) => c
    }

    const comp = compileSfcModule(
      'components/statusBar/EditorStatusBar.vue',
      deps,
      [
        '_defineComponent', 'computed', 'defineAsyncComponent', 'onBeforeUnmount', 'onMounted', 'ref', 'watch',
        'useI18n', 'storeToRefs', 'estimateTokensHeuristic', 'formatPathLineRef', 'isPlainTextDocumentPath',
        'bus', 'Lock', 'Unlock', 'UpdateStatusBar',
        'useEditorStore', 'useDocumentIntelligenceStore', 'useGitStore', 'useAuthorshipStore',
        'usePreferencesStore', 'useProjectStore', 'useAgentsLintStore', 'usePreflightStore',
        'useWordGoalStore', 'useMainStore', 'useOnboardingDiscoveryStore',
        'computeWordGoalProgress', 'checkIsOsx', 'SpellChecker', 'getLanguageName',
        '_createElementVNode', '_createCommentVNode', '_createElementBlock', '_openBlock',
        '_createVNode', '_createBlock', '_toDisplayString', '_normalizeClass', '_normalizeStyle',
        '_withCtx', '_withModifiers', '_renderList', '_Fragment', '_resolveComponent',
        '_resolveDynamicComponent', '_vModelCheckbox', '_mergeProps', '_createTextVNode'
      ]
    )

    const host = document.createElement('div')
    document.body.appendChild(host)
    const app = createApp(comp as Component)
    app.config.compilerOptions.isCustomElement = () => false
    app.mount(host)
    await nextTick()

    expect(host.querySelector('[data-testid="statusbar-readonly-toggle"]')).toBeNull()
    expect(host.querySelector('[data-testid="statusbar-source-exit"]')).toBeNull()
    expect(host.querySelector('[data-testid="statusbar-preflight-pill"]')).toBeNull()
    expect(host.querySelector('[data-testid="statusbar-token-count"]')).toBeNull()
    expect(host.querySelector('[data-testid="statusbar-eol"]')).toBeNull()
    expect(host.querySelector('[data-testid="statusbar-authorship-pill"]')).toBeNull()
    expect(host.querySelector('[data-testid="statusbar-spellcheck-pill"]')).toBeNull()

    const wordBtn = host.querySelector('[data-testid="statusbar-word-count"]') as HTMLButtonElement | null
    expect(wordBtn).not.toBeNull()
    expect(host.querySelector('[data-testid="statusbar-mode-source"]')).not.toBeNull()
    expect(host.querySelector('[data-testid="statusbar-mode-focus"]')).not.toBeNull()
    expect(host.querySelector('[data-testid="statusbar-mode-typewriter"]')).not.toBeNull()

    // Clicking word count opens WordGoalPopover instead of cycling counter mode
    wordBtn!.click()
    await nextTick()
    expect(wordGoalOpen.value).toBe(true)

    app.unmount()
    host.remove()
  })

  it('includes token estimate and line ending toggle in WordGoalPopover and replaces :focus with :focus-visible', () => {
    const popoverSrc = readSrc('components/statusBar/WordGoalPopover.vue')
    expect(popoverSrc).toContain('data-testid="word-goal-stats-details"')
    expect(popoverSrc).toContain('data-testid="word-goal-token-copy"')
    expect(popoverSrc).toContain('data-testid="word-goal-eol-toggle"')
    expect(popoverSrc).not.toContain('.wg-number-input:focus {')
    expect(popoverSrc).toContain('.wg-number-input:focus-visible')
    expect(popoverSrc).not.toMatch(/[\u4e00-\u9fff]/)
  })

  it('removes duplicate titlebar word count and uses borderless linear icon for closed split button in tabs', () => {
    const titleBar = readSrc('components/titleBar/index.vue')
    expect(titleBar).not.toContain('custom-word-count-tooltip')
    expect(titleBar).not.toContain('data-testid="titlebar-stats"')

    const tabs = readSrc('components/editorWithTabs/tabs.vue')
    expect(tabs).not.toContain('🔒')
    expect(tabs).not.toContain('🔓')
    expect(tabs).toContain('split-open-icon-btn')

    const statusBar = readSrc('components/statusBar/EditorStatusBar.vue')
    expect(statusBar).toMatch(/@media \(max-width:\s*600px\)[\s\S]*\.statusbar-mode-focus/)
    expect(statusBar).toMatch(/@media \(max-width:\s*600px\)[\s\S]*\.statusbar-mode-typewriter/)
    expect(statusBar).toMatch(/@media \(max-width:\s*590px\)[\s\S]*\.statusbar-spellcheck-wrap/)
  })

  it('unifies dual YAML Frontmatter into FrontmatterPropertyBar and hides duplicate Muya frontmatter block with cursor guard', () => {
    const editorWithTabs = readSrc('components/editorWithTabs/index.vue')
    expect(editorWithTabs).toContain("'has-frontmatter-bar': hasFrontmatterBar")
    expect(editorWithTabs).toContain(':hide-frontmatter="hasFrontmatterBar"')
    expect(editorWithTabs).toContain('@switch-source="handleFrontmatterSwitchSource"')
    expect(editorWithTabs).toMatch(/\.primary-editor-pane\.has-frontmatter-bar\s+:deep\(pre\.mu-frontmatter\)/)

    const editorVue = readSrc('components/editorWithTabs/editor.vue')
    expect(editorVue).toContain('hideFrontmatter?: boolean')
    expect(editorVue).toContain('hideFrontmatter: Boolean(props.hideFrontmatter)')
    expect(editorVue).toContain('editor.value?.setOptions({ hideFrontmatter')
  })

  it('removes duplicate pref-page-search, renders schematic theme cards, fixes \\n placeholder, and cleans plugins page', () => {
    const preferenceVue = readSrc('pages/preference.vue')
    expect(preferenceVue).not.toContain('pref-page-search')

    const themeVue = readSrc('prefComponents/theme/index.vue')
    expect(themeVue).toContain('theme-schematic')
    expect(themeVue).not.toContain('themeMd')
    expect(themeVue).not.toContain('placeholder=":root {\\n')

    const pluginsVue = readSrc('prefComponents/plugins/index.vue')
    expect(pluginsVue).not.toContain('@inkiva/kernel')
    expect(pluginsVue).not.toContain('kernel-badge')
    expect(pluginsVue).not.toContain('<bool')
    expect(pluginsVue).toContain('v-if="bibtexPluginEnabled"')
    expect(pluginsVue).toContain('v-if="languagetoolPluginEnabled"')
    expect(pluginsVue).toContain('v-if="blogPublishPluginEnabled"')
    expect(pluginsVue).toContain('v-if="codeRunPluginEnabled"')
  })

  it('fixes PDF export dialog: single paper control with More/A6/B5, 20mm standard default margins, sole Export PDF primary CTA, race-free auto-preview, and scroll padding', () => {
    const exportVue = readSrc('components/exportSettings/index.vue')
    const panelVue = readSrc('components/exportSettings/PdfPreviewPanel.vue')
    const exportOptionsTs = readSrc('components/exportSettings/exportOptions.ts')

    expect(exportVue).toContain('data-testid="pdf-paper-preset-more"')
    expect(exportVue).toContain('v-if="showMorePaperSelect"')
    expect(exportVue).toContain('morePageSizeList')
    expect(exportVue).toMatch(/更多…|More…/)
    expect(exportOptionsTs).toContain('getMorePageSizeList')
    expect(exportOptionsTs).toContain("'A6'")
    expect(exportOptionsTs).toContain("'B5'")

    expect(exportVue).toMatch(/const pageMarginTop = ref\(20\)/)
    expect(exportVue).toMatch(/const pageMarginRight = ref\(20\)/)
    expect(exportVue).toMatch(/const pageMarginBottom = ref\(20\)/)
    expect(exportVue).toMatch(/const pageMarginLeft = ref\(20\)/)

    expect(panelVue).toContain('pdf-preview-generate')
    expect(panelVue).toContain('pdf-preview-regenerate')
    expect(panelVue).toContain('preview-skeleton-page')
    expect(exportVue).not.toContain('data-testid="pdf-preview-generate"')
    expect(exportVue).toContain('class="button-primary"')
    expect(exportVue).toContain('isPreparingPreview')
    expect(exportVue).toContain('autoPreviewTimer')
    expect(exportVue).toContain('previewRequestSeq')
    expect(exportVue).toContain('cancelPendingPdfPreviewRequests')

    expect(exportVue).toMatch(/\.print-settings-dialog--pdf\s+\.dialog-settings\s+\.el-tabs__content[\s\S]*padding:\s*0\s+12px\s+24px\s+0/)
  })
})
