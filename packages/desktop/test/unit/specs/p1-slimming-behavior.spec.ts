import { describe, expect, it, vi, beforeEach, afterEach } from 'vitest'
import { debounce } from '@/util/debounce'
import { setupTabDrag } from '@/components/editorWithTabs/tabDrag'

describe('debounce', () => {
  beforeEach(() => {
    vi.useFakeTimers()
  })

  afterEach(() => {
    vi.useRealTimers()
  })

  it('runs once for rapid calls and retains the latest arguments', () => {
    const fn = vi.fn()
    const debounced = debounce(fn, 150)

    debounced('first')
    debounced('second')
    vi.advanceTimersByTime(149)
    expect(fn).not.toHaveBeenCalled()
    vi.advanceTimersByTime(1)

    expect(fn).toHaveBeenCalledTimes(1)
    expect(fn).toHaveBeenCalledWith('second')
  })

  it('cancels pending calls', () => {
    const fn = vi.fn()
    const debounced = debounce(fn, 150)

    debounced('pending')
    debounced.cancel()
    vi.advanceTimersByTime(200)

    expect(fn).not.toHaveBeenCalled()
  })
})

describe('tab drag', () => {
  const createTab = (id: string): HTMLElement => {
    const tab = document.createElement('li')
    tab.setAttribute('role', 'tab')
    tab.dataset.id = id
    return tab
  }

  const dragEvent = (type: string, target: HTMLElement): DragEvent => {
    const event = new MouseEvent(type, { bubbles: true, cancelable: true }) as DragEvent
    Object.defineProperty(event, 'dataTransfer', {
      value: {
        effectAllowed: '',
        dropEffect: '',
        setData: vi.fn()
      }
    })
    Object.defineProperty(event, 'target', { value: target })
    Object.defineProperty(event, 'currentTarget', { value: target })
    return event
  }

  it('reorders the dragged tab before the hovered sibling', () => {
    const container = document.createElement('ul')
    const first = createTab('first')
    const second = createTab('second')
    container.append(first, second)
    const onReorder = vi.fn()
    const drag = setupTabDrag(container, onReorder)

    container.dispatchEvent(dragEvent('dragstart', first))
    expect(drag.isDragging()).toBe(true)
    container.dispatchEvent(dragEvent('dragover', second))
    container.dispatchEvent(dragEvent('drop', second))
    drag.destroy()

    expect(onReorder).toHaveBeenCalledWith('first', 'second')
    expect(second.classList.contains('tab-drop-before')).toBe(false)
  })

  it('uses a null target for a drop at the end', () => {
    const container = document.createElement('ul')
    const first = createTab('first')
    const second = createTab('second')
    container.append(first, second)
    const onReorder = vi.fn()
    const drag = setupTabDrag(container, onReorder)

    container.dispatchEvent(dragEvent('dragstart', first))
    container.dispatchEvent(dragEvent('dragover', second))
    drag.destroy()

    expect(onReorder).not.toHaveBeenCalled()
  })
})
