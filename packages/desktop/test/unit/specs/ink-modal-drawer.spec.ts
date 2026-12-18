import { readFileSync } from 'node:fs'
import { dirname, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { defineComponent, h, nextTick, ref } from 'vue'
import { createApp } from 'vue'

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
})
