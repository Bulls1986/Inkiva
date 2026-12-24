import { nextTick, onBeforeUnmount, toValue, watch, type MaybeRefOrGetter, type Ref } from 'vue'

const FOCUSABLE_SELECTOR = [
  'a[href]',
  'button:not([disabled])',
  'input:not([disabled]):not([type="hidden"])',
  'select:not([disabled])',
  'textarea:not([disabled])',
  '[tabindex]:not([tabindex="-1"])',
  '[contenteditable="true"]'
].join(', ')

export interface UseFocusTrapOptions {
  closeOnEsc?: MaybeRefOrGetter<boolean>
  restoreFocus?: boolean
  onEscape?: () => void
}

const isElementFocusable = (el: HTMLElement): boolean => {
  if (el.hasAttribute('disabled') || el.getAttribute('aria-hidden') === 'true') {
    return false
  }
  const style = window.getComputedStyle(el)
  return style.display !== 'none' && style.visibility !== 'hidden'
}

export const getFocusableElements = (container: HTMLElement): HTMLElement[] =>
  Array.from(container.querySelectorAll<HTMLElement>(FOCUSABLE_SELECTOR)).filter(isElementFocusable)

const activeTrapStack: symbol[] = []

/**
 * Traps Tab/Shift+Tab keyboard focus inside `containerRef` while `active` is true,
 * forwards Escape when `closeOnEsc` is enabled, and restores focus on close.
 */
export function useFocusTrap(
  containerRef: Ref<HTMLElement | null>,
  active: Ref<boolean>,
  options: UseFocusTrapOptions = {}
): void {
  const { closeOnEsc = true, restoreFocus = true, onEscape } = options
  const trapId = Symbol('focus-trap')
  let previousFocus: HTMLElement | null = null
  let isListening = false

  const handleKeydown = (event: KeyboardEvent): void => {
    if (!active.value) return
    if (activeTrapStack[activeTrapStack.length - 1] !== trapId) return
    const container = containerRef.value
    if (!container) return

    if (event.key === 'Escape') {
      if (event.isComposing || event.keyCode === 229) return
      // Always block Escape from leaking to underlying drawers/windows while a
      // trapped modal is active, even when closeOnEsc is false (locked state).
      event.stopPropagation()
      event.stopImmediatePropagation()
      event.preventDefault()
      if (toValue(closeOnEsc)) {
        onEscape?.()
      }
      return
    }

    if (event.key !== 'Tab') return

    const focusables = getFocusableElements(container)
    if (focusables.length === 0) {
      event.preventDefault()
      container.focus()
      return
    }

    const first = focusables[0]
    const last = focusables[focusables.length - 1]
    const current = document.activeElement as HTMLElement | null

    if (event.shiftKey) {
      if (!current || current === first || current === container || !container.contains(current)) {
        event.preventDefault()
        last.focus()
      }
      return
    }

    if (!current || current === last || current === container || !container.contains(current)) {
      event.preventDefault()
      first.focus()
    }
  }

  const detach = (): void => {
    const idx = activeTrapStack.indexOf(trapId)
    if (idx !== -1) {
      activeTrapStack.splice(idx, 1)
    }
    if (isListening) {
      document.removeEventListener('keydown', handleKeydown)
      isListening = false
    }
  }

  const attachAndFocus = async(): Promise<void> => {
    await nextTick()
    const container = containerRef.value
    if (!container || !active.value) return

    if (!activeTrapStack.includes(trapId)) {
      activeTrapStack.push(trapId)
    }
    if (!isListening) {
      document.addEventListener('keydown', handleKeydown)
      isListening = true
    }

    if (!container.contains(document.activeElement)) {
      const autofocusEl = container.querySelector<HTMLElement>('[autofocus]')
      const focusables = getFocusableElements(container)
      const target =
        autofocusEl && isElementFocusable(autofocusEl)
          ? autofocusEl
          : (focusables[0] ?? container)
      target.focus()
    }
  }

  const restore = (): void => {
    detach()
    if (restoreFocus && previousFocus && previousFocus.isConnected) {
      previousFocus.focus()
    }
    previousFocus = null
  }

  watch(
    active,
    (isOpen) => {
      if (isOpen) {
        previousFocus = document.activeElement as HTMLElement | null
        void attachAndFocus()
      } else {
        restore()
      }
    },
    { immediate: true, flush: 'post' }
  )

  onBeforeUnmount(() => {
    restore()
  })
}
