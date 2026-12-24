import { readFileSync } from 'node:fs'
import { dirname, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { createApp, defineComponent, h, nextTick, ref, type Component } from 'vue'
import * as vueRuntime from 'vue'
import { compileScript, parse } from 'vue/compiler-sfc'
import ts from 'typescript'

const here = dirname(fileURLToPath(import.meta.url))
const desktopRoot = resolve(here, '../../..')
const rendererRoot = resolve(desktopRoot, 'src/renderer/src')

const readRenderer = (relPath: string): string =>
  readFileSync(resolve(rendererRoot, relPath), 'utf8').replace(/\r\n/g, '\n')

const readDesktop = (relPath: string): string =>
  readFileSync(resolve(desktopRoot, relPath), 'utf8').replace(/\r\n/g, '\n')

const P0_MODALS = [
  { path: 'components/rename/index.vue', size: 'sm' },
  { path: 'components/rename/AssetsRenameDialog.vue', size: 'sm' },
  { path: 'components/rename/ImageRenamePromptDialog.vue', size: 'sm' },
  { path: 'components/import/index.vue', size: 'md' },
  { path: 'components/webClipper/WebClipperDialog.vue', size: 'md' },
  { path: 'components/templates/TemplatePickerModal.vue', size: 'lg' },
  { path: 'components/encryption/DocumentEncryptionModal.vue', size: 'sm' },
  { path: 'components/editorWithTabs/SaveFailureRecoveryModal.vue', size: 'sm' },
  { path: 'components/sideBar/BatchReplaceConfirmModal.vue', size: 'md' },
  { path: 'components/about/index.vue', size: 'sm' }
] as const

const P0_DRAWERS = [
  { path: 'components/preflight/PreflightDrawer.vue', width: 380 },
  { path: 'components/contextBundle/ContextBundleDrawer.vue', width: 400 }
] as const

const SINGLE_CLOSE_COMPONENTS = [
  'components/sideBar/BatchReplaceConfirmModal.vue',
  'components/contextBundle/ContextBundleDrawer.vue',
  'components/encryption/DocumentEncryptionModal.vue',
  'components/templates/TemplatePickerModal.vue',
  'components/preflight/PreflightDrawer.vue',
  'components/rename/AssetsRenameDialog.vue',
  'components/rename/ImageRenamePromptDialog.vue',
  'components/editorWithTabs/SaveFailureRecoveryModal.vue'
] as const

const LOCALE_FILES = [
  'de.json',
  'en.json',
  'es.json',
  'fr.json',
  'ja.json',
  'ko.json',
  'pt.json',
  'tr.json',
  'zh-CN.json',
  'zh-TW.json'
] as const

const LEGACY_COLOR_RE =
  /#(?:fff(?:fff)?|303133|dcdfe6|2563eb|b45309|1f2329|e7e9ed|59636e|dadde3|3b82f6|f59e0b|ef4444|b91c1c|0959d0)\b|rgba?\(\s*(?:15[,\s]+23[,\s]+42|0[,\s]+0[,\s]+0|37[,\s]+99[,\s]+235|217[,\s]+119[,\s]+6|128[,\s]+128[,\s]+128)/i

const loadSfcComponent = async(
  relPath: string,
  id: string,
  extraMocks: Record<string, unknown> = {}
): Promise<Component> => {
  const focusTrapMod = await import('@/composables/useFocusTrap')
  const { descriptor } = parse(readRenderer(relPath))
  const compiled = compileScript(descriptor, { id, inlineTemplate: true })
  const js = ts.transpileModule(compiled.content, {
    compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2020 }
  }).outputText
  const mod = { exports: {} as { default?: Component } }
  const localRequire = (specifier: string): unknown => {
    if (specifier in extraMocks) return extraMocks[specifier]
    if (specifier === 'vue') return vueRuntime
    if (specifier === '@/composables/useFocusTrap') return focusTrapMod
    throw new Error(`Unexpected import in ${relPath}: ${specifier}`)
  }
  // eslint-disable-next-line no-new-func
  const run = new Function('require', 'exports', 'module', js) as (
    req: (specifier: string) => unknown,
    exp: object,
    m: object
  ) => void
  run(localRequire, mod.exports, mod)
  if (!mod.exports.default) throw new Error(`Failed to compile ${relPath}`)
  return mod.exports.default
}

describe('TD-019 PR 3A-2: P0 10 modals & 2 drawers migration to <InkModal> / <InkDrawer>', () => {
  const cleanups: Array<() => void> = []

  afterEach(() => {
    for (const fn of cleanups.splice(0)) fn()
    document.body.innerHTML = ''
  })

  it('migrates all 10 P0 modals to <InkModal> with spec sizes, zero <el-dialog>, and zero hand-written backdrops', () => {
    const failures: string[] = []
    for (const modal of P0_MODALS) {
      const src = readRenderer(modal.path)
      if (!src.includes('<InkModal')) failures.push(`${modal.path}: missing <InkModal>`)
      if (!src.includes(`size="${modal.size}"`)) failures.push(`${modal.path}: expected size="${modal.size}"`)
      if (src.includes('<el-dialog')) failures.push(`${modal.path}: still uses <el-dialog>`)
      if (/position:\s*fixed\s*;[\s\S]{0,80}inset:\s*0/.test(src)) {
        failures.push(`${modal.path}: still defines hand-written fixed backdrop`)
      }
    }
    expect(failures).toEqual([])
  })

  it('migrates both right drawers to <InkDrawer> with spec widths, title-bar offset, non-modal mode, and flush-body', () => {
    const failures: string[] = []
    for (const drawer of P0_DRAWERS) {
      const src = readRenderer(drawer.path)
      if (!src.includes('<InkDrawer')) failures.push(`${drawer.path}: missing <InkDrawer>`)
      if (!src.includes(`:width="${drawer.width}"`)) failures.push(`${drawer.path}: expected :width="${drawer.width}"`)
      if (!src.includes('top-offset="var(--title-bar-height)"')) {
        failures.push(`${drawer.path}: missing top-offset="var(--title-bar-height)"`)
      }
      if (!src.includes(':modal="false"')) failures.push(`${drawer.path}: expected :modal="false"`)
      if (!src.includes(':flush-body="true"')) failures.push(`${drawer.path}: expected :flush-body="true"`)
      if (/position:\s*fixed/.test(src)) failures.push(`${drawer.path}: still uses position: fixed`)
    }
    expect(failures).toEqual([])
  })

  it('eliminates hardcoded legacy colors and raw :focus selectors across all 10 modals & 2 drawers', () => {
    const allFiles = [...P0_MODALS.map((m) => m.path), ...P0_DRAWERS.map((d) => d.path)]
    const colorHits: string[] = []
    const focusHits: string[] = []

    for (const rel of allFiles) {
      const src = readRenderer(rel)
      src.split('\n').forEach((line, idx) => {
        if (LEGACY_COLOR_RE.test(line)) {
          colorHits.push(`${rel}:${idx + 1}: ${line.trim()}`)
        }
        if (/:focus(?![-\w])/.test(line) && !line.includes(':focus-visible') && !line.includes(':focus-within')) {
          focusHits.push(`${rel}:${idx + 1}: ${line.trim()}`)
        }
      })
    }

    expect(colorHits).toEqual([])
    expect(focusHits).toEqual([])
  })

  it('removes raw POSIX error codes from SaveFailureRecoveryModal & saveFailure.reasons and cleans WebClipper/Preflight copy', () => {
    const saveModal = readRenderer('components/editorWithTabs/SaveFailureRecoveryModal.vue')
    expect(saveModal).not.toContain('save-failure-code-tag')
    expect(saveModal).not.toMatch(/\{\{\s*failure\.code\s*\}\}/)

    const clipperVue = readRenderer('components/webClipper/WebClipperDialog.vue')
    expect(clipperVue).not.toContain('15s timeout')

    const rawCodeRe = /\b(EACCES|EPERM|EROFS|EBUSY|ENOSPC)\b/
    const reasonCodeHits: string[] = []
    const missingTimeoutHints: string[] = []

    for (const file of LOCALE_FILES) {
      const json = JSON.parse(readDesktop(`static/locales/${file}`)) as {
        saveFailure?: { reasons?: Record<string, string> }
        webClipper?: { timeoutHint?: string }
        preflight?: { title?: string }
      }
      for (const [code, text] of Object.entries(json.saveFailure?.reasons ?? {})) {
        if (rawCodeRe.test(text)) {
          reasonCodeHits.push(`${file} saveFailure.reasons.${code}: ${text}`)
        }
      }
      if (!json.webClipper?.timeoutHint?.trim()) {
        missingTimeoutHints.push(file)
      }
    }

    expect(reasonCodeHits).toEqual([])
    expect(missingTimeoutHints).toEqual([])

    const zhCn = JSON.parse(readDesktop('static/locales/zh-CN.json')) as { preflight: { title: string } }
    expect(zhCn.preflight.title).not.toContain('Preflight')
    expect(zhCn.preflight.title).toBe('发布前检查')
  })

  it('forwards data-testid onto <aside role="dialog"> and supports flushBody in InkDrawer.vue', async() => {
    const InkDrawer = await loadSfcComponent('components/common/InkDrawer.vue', 'td019-ink-drawer-attrs')
    const mountHost = document.createElement('div')
    document.body.appendChild(mountHost)

    const app = createApp(
      defineComponent({
        render: () =>
          h(InkDrawer, {
            open: true,
            modal: false,
            flushBody: true,
            title: 'Preflight',
            'data-testid': 'preflight-drawer'
          })
      })
    )
    app.mount(mountHost)
    cleanups.push(() => app.unmount())
    await nextTick()
    await nextTick()

    const aside = document.body.querySelector('aside[data-testid="preflight-drawer"]')
    expect(aside).not.toBeNull()
    expect(aside?.getAttribute('role')).toBe('dialog')
    expect(aside?.querySelector('.ink-drawer__body--flush')).not.toBeNull()
  })

  it('keeps focus trapped inside InkModal with zero focusables and wraps Shift+Tab from container to last focusable', async() => {
    const InkModal = await loadSfcComponent('components/common/InkModal.vue', 'td019-ink-modal-trap')

    // Case A: zero focusable elements fallback
    const triggerA = document.createElement('button')
    triggerA.textContent = 'Trigger A'
    document.body.appendChild(triggerA)
    triggerA.focus()

    const openA = ref(true)
    const onCloseA = vi.fn()
    const hostA = document.createElement('div')
    document.body.appendChild(hostA)
    const appA = createApp(
      defineComponent({
        setup: () => ({ openA }),
        render: () =>
          h(
            InkModal,
            {
              open: openA.value,
              showClose: false,
              ariaLabel: 'Empty Modal',
              'data-testid': 'empty-modal',
              'onUpdate:open': (v: boolean) => { openA.value = v },
              onClose: onCloseA
            },
            { default: () => h('p', 'Read-only content') }
          )
      })
    )
    appA.mount(hostA)
    cleanups.push(() => appA.unmount())
    await nextTick()
    await nextTick()

    const dialogA = document.body.querySelector('section[data-testid="empty-modal"]') as HTMLElement
    expect(document.activeElement).toBe(dialogA)

    const tabEmpty = new KeyboardEvent('keydown', { key: 'Tab', bubbles: true, cancelable: true })
    dialogA.dispatchEvent(tabEmpty)
    expect(tabEmpty.defaultPrevented).toBe(true)
    expect(document.activeElement).toBe(dialogA)

    // Escape closes and restores focus to triggerA
    dialogA.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true, cancelable: true }))
    await nextTick()
    await nextTick()
    expect(onCloseA).toHaveBeenCalledTimes(1)
    expect(document.activeElement).toBe(triggerA)

    // Case B: Shift+Tab when focus is directly on dialog container wraps to last focusable
    document.body.innerHTML = ''
    const hostB = document.createElement('div')
    document.body.appendChild(hostB)
    const appB = createApp(
      defineComponent({
        render: () =>
          h(
            InkModal,
            {
              open: true,
              showClose: true,
              title: 'Trap Modal',
              'data-testid': 'trap-modal'
            },
            {
              default: () => [
                h('button', { id: 'modal-btn-first' }, 'First'),
                h('button', { id: 'modal-btn-last' }, 'Last')
              ]
            }
          )
      })
    )
    appB.mount(hostB)
    cleanups.push(() => appB.unmount())
    await nextTick()
    await nextTick()

    const dialogB = document.body.querySelector('section[data-testid="trap-modal"]') as HTMLElement
    const lastBtn = document.getElementById('modal-btn-last') as HTMLButtonElement
    dialogB.focus()
    const shiftTab = new KeyboardEvent('keydown', {
      key: 'Tab',
      shiftKey: true,
      bubbles: true,
      cancelable: true
    })
    dialogB.dispatchEvent(shiftTab)
    expect(shiftTab.defaultPrevented).toBe(true)
    expect(document.activeElement).toBe(lastBtn)
  })

  it('removes redundant @update:open bindings on the 8 externally-controlled modals/drawers', () => {
    const doubleBindingHits: string[] = []
    for (const rel of SINGLE_CLOSE_COMPONENTS) {
      const src = readRenderer(rel)
      if (/@update:open=/.test(src)) doubleBindingHits.push(`${rel}: still binds @update:open`)
      if (!/@close=/.test(src)) doubleBindingHits.push(`${rel}: missing @close`)
      if (/handleOpenUpdate/.test(src)) doubleBindingHits.push(`${rel}: leftover handleOpenUpdate`)
    }
    expect(doubleBindingHits).toEqual([])
  })

  it('closes only the active item in BatchReplaceConfirmModal when two requests are queued', async() => {
    const batchReplaceDialog = await import('@/services/batchReplaceDialog')
    const InkModal = await loadSfcComponent('components/common/InkModal.vue', 'td019-br-ink-modal')
    const BatchReplaceConfirmModal = await loadSfcComponent(
      'components/sideBar/BatchReplaceConfirmModal.vue',
      'td019-br-confirm-modal',
      {
        'vue-i18n': { useI18n: () => ({ t: (key: string) => key }) },
        '@/components/common/InkModal.vue': InkModal,
        '@/services/batchReplaceDialog': batchReplaceDialog
      }
    )

    const host = document.createElement('div')
    document.body.appendChild(host)
    const app = createApp(BatchReplaceConfirmModal)
    app.mount(host)
    cleanups.push(() => {
      while (batchReplaceDialog.batchReplaceDialogState.value) {
        batchReplaceDialog.resolveBatchReplaceConfirmDialog({
          confirmed: false,
          createProtectionSnapshots: false,
          snapshotLabel: ''
        })
      }
      app.unmount()
    })

    const onFirstResolved = vi.fn()
    const onSecondResolved = vi.fn()
    const firstPromise = batchReplaceDialog.openBatchReplaceConfirmDialog({
      query: 'first-query',
      replacement: 'first-repl',
      fileCount: 1,
      matchCount: 2,
      dirtyFiles: [],
      dirtyOtherWindowFiles: [],
      diskAndCleanFileCount: 1,
      snapshotLabel: 'snap-1'
    }).then((decision) => {
      onFirstResolved(decision)
      return decision
    })
    const secondPromise = batchReplaceDialog.openBatchReplaceConfirmDialog({
      query: 'second-query',
      replacement: 'second-repl',
      fileCount: 2,
      matchCount: 4,
      dirtyFiles: [],
      dirtyOtherWindowFiles: [],
      diskAndCleanFileCount: 2,
      snapshotLabel: 'snap-2'
    }).then((decision) => {
      onSecondResolved(decision)
      return decision
    })

    await nextTick()
    await nextTick()
    expect(batchReplaceDialog.batchReplaceDialogState.value?.request.query).toBe('first-query')

    const closeBtn = document.body.querySelector('button[data-testid="ink-modal-close"]') as HTMLButtonElement | null
    expect(closeBtn).not.toBeNull()
    closeBtn?.click()
    await Promise.resolve()
    await nextTick()
    await nextTick()

    expect(onFirstResolved).toHaveBeenCalledTimes(1)
    expect(onFirstResolved).toHaveBeenCalledWith(expect.objectContaining({ confirmed: false }))
    expect(onSecondResolved).not.toHaveBeenCalled()
    expect(batchReplaceDialog.batchReplaceDialogState.value?.request.query).toBe('second-query')

    const secondDialog = document.body.querySelector('section[data-testid="batch-replace-confirm-modal"]')
    expect(secondDialog).not.toBeNull()
    expect(secondDialog?.textContent).toContain('second-query')

    // Cleanly close second queued item as well
    const closeBtn2 = document.body.querySelector('button[data-testid="ink-modal-close"]') as HTMLButtonElement | null
    closeBtn2?.click()
    const [firstDecision, secondDecision] = await Promise.all([firstPromise, secondPromise])
    expect(firstDecision.confirmed).toBe(false)
    expect(secondDecision.confirmed).toBe(false)
    expect(onSecondResolved).toHaveBeenCalledTimes(1)
    expect(batchReplaceDialog.batchReplaceDialogState.value).toBeNull()
  })

  it('uses standard scrollable InkModal body in SaveFailureRecoveryModal without flush-body clipping or duplicate padding', () => {
    const saveModal = readRenderer('components/editorWithTabs/SaveFailureRecoveryModal.vue')
    expect(saveModal).not.toContain(':flush-body="true"')
    expect(saveModal).not.toMatch(/\.sf-body\s*\{[^}]*padding\s*:/)
  })

  it('forwards titleId through InkDrawer #header slot and binds aria-labelledby targets in both drawers', async() => {
    for (const drawer of P0_DRAWERS) {
      const src = readRenderer(drawer.path)
      expect(src, drawer.path).toContain('#header="{ titleId }"')
      expect(src, drawer.path).toContain(':id="titleId"')
    }

    const InkDrawer = await loadSfcComponent('components/common/InkDrawer.vue', 'td019-ink-drawer-title-id')
    const host = document.createElement('div')
    document.body.appendChild(host)
    const app = createApp(
      defineComponent({
        render: () =>
          h(
            InkDrawer,
            { open: true, modal: false, 'data-testid': 'custom-header-drawer' },
            {
              header: ({ titleId }: { titleId: string }) =>
                h('h2', { id: titleId, class: 'custom-drawer-title' }, 'Custom Drawer Title')
            }
          )
      })
    )
    app.mount(host)
    cleanups.push(() => app.unmount())
    await nextTick()
    await nextTick()

    const aside = document.body.querySelector('aside[data-testid="custom-header-drawer"]')
    const labelledBy = aside?.getAttribute('aria-labelledby')
    expect(labelledBy).toBeTruthy()
    const heading = labelledBy ? document.getElementById(labelledBy) : null
    expect(heading).not.toBeNull()
    expect(heading?.textContent).toBe('Custom Drawer Title')
  })
})
