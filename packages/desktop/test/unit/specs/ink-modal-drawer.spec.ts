import { readFileSync } from 'node:fs'
import { dirname, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { createApp, defineComponent, h, nextTick, ref, type Component } from 'vue'
import * as vueRuntime from 'vue'
import { compileScript, parse } from 'vue/compiler-sfc'
import ts from 'typescript'

const here = dirname(fileURLToPath(import.meta.url))
const rendererRoot = resolve(here, '../../../src/renderer/src')

const readRenderer = (relPath: string): string =>
  readFileSync(resolve(rendererRoot, relPath), 'utf8').replace(/\r\n/g, '\n')

describe('PR 1A: InkModal, InkDrawer & useFocusTrap', () => {
  const cleanups: Array<() => void> = []

  afterEach(() => {
    for (const fn of cleanups.splice(0)) {
      fn()
    }
    document.body.innerHTML = ''
  })

  it('traps Tab / Shift+Tab focus, invokes onEscape on Escape, and restores focus to trigger on close', async() => {
    const { useFocusTrap } = await import('@/composables/useFocusTrap')

    const triggerBtn = document.createElement('button')
    triggerBtn.textContent = 'Open'
    document.body.appendChild(triggerBtn)
    triggerBtn.focus()
    expect(document.activeElement).toBe(triggerBtn)

    const onEscape = vi.fn()
    const mountHost = document.createElement('div')
    document.body.appendChild(mountHost)

    const open = ref(false)
    let trapContainer: HTMLElement | null = null
    const getTrapContainer = (): HTMLElement | null => trapContainer

    const TestComp = defineComponent({
      setup() {
        const containerRef = ref<HTMLElement | null>(null)
        useFocusTrap(containerRef, open, { onEscape })
        return { containerRef, open }
      },
      render() {
        if (!this.open) return null
        return h(
          'div',
          {
            ref: (el: unknown) => {
              this.containerRef = el as HTMLElement | null
              trapContainer = el as HTMLElement | null
            },
            tabindex: -1
          },
          [
            h('button', { id: 'first-btn' }, 'First'),
            h('input', { id: 'mid-input', type: 'text' }),
            h('button', { id: 'last-btn' }, 'Last')
          ]
        )
      }
    })

    const app = createApp(TestComp)
    app.mount(mountHost)
    cleanups.push(() => app.unmount())

    open.value = true
    await nextTick()
    await nextTick()

    const firstBtn = document.getElementById('first-btn') as HTMLButtonElement
    const lastBtn = document.getElementById('last-btn') as HTMLButtonElement
    const activeTrapEl = getTrapContainer()
    if (!activeTrapEl) throw new Error('Expected trap container to mount')
    expect(document.activeElement).toBe(firstBtn)

    // Tab at last focusable wraps to first
    lastBtn.focus()
    const tabForward = new KeyboardEvent('keydown', { key: 'Tab', bubbles: true, cancelable: true })
    activeTrapEl.dispatchEvent(tabForward)
    expect(tabForward.defaultPrevented).toBe(true)
    expect(document.activeElement).toBe(firstBtn)

    // Shift+Tab at first focusable wraps to last
    firstBtn.focus()
    const tabBackward = new KeyboardEvent('keydown', {
      key: 'Tab',
      shiftKey: true,
      bubbles: true,
      cancelable: true
    })
    activeTrapEl.dispatchEvent(tabBackward)
    expect(tabBackward.defaultPrevented).toBe(true)
    expect(document.activeElement).toBe(lastBtn)

    // Escape triggers onEscape
    const escEvent = new KeyboardEvent('keydown', { key: 'Escape', bubbles: true, cancelable: true })
    activeTrapEl.dispatchEvent(escEvent)
    expect(onEscape).toHaveBeenCalledTimes(1)

    // Closing restores focus back to triggerBtn
    open.value = false
    await nextTick()
    await nextTick()
    expect(document.activeElement).toBe(triggerBtn)
  })

  it('ships lightweight InkModal.vue with Teleport, role=dialog, aria-modal, sizes sm/md/lg/xl, 20px padding & Esc/backdrop close', () => {
    const modalSrc = readRenderer('components/common/InkModal.vue')

    expect(modalSrc).toContain('<Teleport to="body">')
    expect(modalSrc).toContain('role="dialog"')
    expect(modalSrc).toContain('aria-modal="true"')
    expect(modalSrc).toContain('useFocusTrap')
    expect(modalSrc).toContain('update:open')
    expect(modalSrc).toContain('closeOnBackdrop')
    expect(modalSrc).toContain('closeOnEsc')
    expect(modalSrc).toContain('showClose')
    // Size tokens: 420 / 560 / 720 / 880px
    expect(modalSrc).toContain('420px')
    expect(modalSrc).toContain('560px')
    expect(modalSrc).toContain('720px')
    expect(modalSrc).toContain('880px')
    // 20px padding, 1px subtle border, radius-lg, focus-visible (never raw :focus)
    expect(modalSrc).toContain('20px')
    expect(modalSrc).toContain('var(--border-subtle)')
    expect(modalSrc).toContain('var(--radius-lg)')
    expect(modalSrc).toContain(':focus-visible')
    expect(modalSrc).not.toMatch(/:focus(?![-\w])/)
  })

  it('ships lightweight InkDrawer.vue supporting left/right placement, modal & non-modal mode, topOffset & Esc handling', () => {
    const drawerSrc = readRenderer('components/common/InkDrawer.vue')

    expect(drawerSrc).toContain('<Teleport to="body">')
    expect(drawerSrc).toContain('role="dialog"')
    expect(drawerSrc).toContain(':aria-modal="modal ? \'true\' : \'false\'"')
    expect(drawerSrc).toContain('useFocusTrap')
    expect(drawerSrc).toContain("placement: 'right'")
    expect(drawerSrc).toContain('var(--title-bar-height)')
    expect(drawerSrc).toContain('header-actions')
    expect(drawerSrc).toContain(':focus-visible')
    expect(drawerSrc).not.toMatch(/:focus(?![-\w])/)
  })

  it('emits update:open and close exactly once on Escape in both modal and non-modal modes, and respects closeOnEsc=false', async() => {
    const focusTrapMod = await import('@/composables/useFocusTrap')
    const { descriptor } = parse(readRenderer('components/common/InkDrawer.vue'))
    const compiled = compileScript(descriptor, {
      id: 'ink-drawer-esc-test',
      inlineTemplate: true
    })
    const js = ts.transpileModule(compiled.content, {
      compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2020 }
    }).outputText
    const mod = { exports: {} as { default?: Component } }
    const localRequire = (id: string): unknown => {
      if (id === 'vue') return vueRuntime
      if (id === '@/composables/useFocusTrap') return focusTrapMod
      throw new Error(`Unexpected import in InkDrawer.vue: ${id}`)
    }
    // eslint-disable-next-line no-new-func
    const run = new Function('require', 'exports', 'module', js) as (
      req: (id: string) => unknown,
      exp: object,
      m: object
    ) => void
    run(localRequire, mod.exports, mod)
    const InkDrawer = mod.exports.default
    if (!InkDrawer) throw new Error('Failed to compile InkDrawer.vue')

    const mountDrawer = async(modal: boolean, closeOnEsc: boolean) => {
      const mountHost = document.createElement('div')
      document.body.appendChild(mountHost)
      const onUpdateOpen = vi.fn()
      const onClose = vi.fn()
      const open = ref(true)

      const Host = defineComponent({
        setup() {
          return () =>
            h(
              InkDrawer,
              {
                open: open.value,
                modal,
                closeOnEsc,
                title: 'Test Drawer',
                'onUpdate:open': onUpdateOpen,
                onClose
              },
              {
                default: () => h('button', { id: `drawer-btn-${modal}-${closeOnEsc}` }, 'Action')
              }
            )
        }
      })

      const app = createApp(Host)
      app.mount(mountHost)
      cleanups.push(() => app.unmount())
      await nextTick()
      await nextTick()

      const drawerEl = document.body.querySelector('aside.ink-drawer') as HTMLElement | null
      if (!drawerEl) throw new Error('Expected InkDrawer aside element to mount in body')

      return { drawerEl, onUpdateOpen, onClose }
    }

    const modalCase = await mountDrawer(true, true)
    modalCase.drawerEl.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true, cancelable: true }))
    expect(modalCase.onUpdateOpen).toHaveBeenCalledTimes(1)
    expect(modalCase.onUpdateOpen).toHaveBeenCalledWith(false)
    expect(modalCase.onClose).toHaveBeenCalledTimes(1)

    document.body.innerHTML = ''
    const nonModalCase = await mountDrawer(false, true)
    nonModalCase.drawerEl.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true, cancelable: true }))
    expect(nonModalCase.onUpdateOpen).toHaveBeenCalledTimes(1)
    expect(nonModalCase.onUpdateOpen).toHaveBeenCalledWith(false)
    expect(nonModalCase.onClose).toHaveBeenCalledTimes(1)

    document.body.innerHTML = ''
    const disabledEscModal = await mountDrawer(true, false)
    disabledEscModal.drawerEl.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true, cancelable: true }))
    expect(disabledEscModal.onUpdateOpen).not.toHaveBeenCalled()
    expect(disabledEscModal.onClose).not.toHaveBeenCalled()

    document.body.innerHTML = ''
    const disabledEscNonModal = await mountDrawer(false, false)
    disabledEscNonModal.drawerEl.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true, cancelable: true }))
    expect(disabledEscNonModal.onUpdateOpen).not.toHaveBeenCalled()
    expect(disabledEscNonModal.onClose).not.toHaveBeenCalled()
  })
})
