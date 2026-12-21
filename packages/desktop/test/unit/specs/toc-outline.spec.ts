import { describe, expect, it, vi } from 'vitest'
import type { KeyedTocNode } from '@/util/tocKeys'
import {
  createTocRefreshScheduler,
  createTocScrollSync,
  filterTocTree,
  findActiveTocSlug,
  getExpandableTocKeys,
  syncTocHeadingAnchors,
  TOC_HEADING_SLUG_ATTRIBUTE
} from '@/util/tocOutline'

const outline: KeyedTocNode[] = [
  {
    key: 'guide',
    label: 'Guide',
    slug: 'uid-guide',
    children: [
      { key: 'api', label: 'API Reference', slug: 'uid-api', children: [] },
      { key: 'faq', label: 'FAQ', slug: 'uid-faq', children: [] }
    ]
  },
  { key: 'about', label: 'About', slug: 'uid-about', children: [] }
]

describe('TOC outline utilities', () => {
  it('filters case-insensitively while retaining matching ancestors', () => {
    const filtered = filterTocTree(outline, '  api  ')

    expect(filtered).toEqual([
      {
        key: 'guide',
        label: 'Guide',
        slug: 'uid-guide',
        children: [{ key: 'api', label: 'API Reference', slug: 'uid-api', children: [] }]
      }
    ])
    expect(outline[0].children).toHaveLength(2)
  })

  it('returns all expandable keys for expand/collapse controls', () => {
    expect(getExpandableTocKeys(outline)).toEqual(['guide'])
    expect(getExpandableTocKeys(filterTocTree(outline, 'faq'))).toEqual(['guide'])
  })

  it('selects the last heading before the activation line with binary search', () => {
    const positions = [
      { slug: 'first', top: 0 },
      { slug: 'second', top: 400 },
      { slug: 'third', top: 900 }
    ]

    expect(findActiveTocSlug(positions, 0, 40)).toBe('first')
    expect(findActiveTocSlug(positions, 380, 40)).toBe('second')
    expect(findActiveTocSlug(positions, 2000, 40)).toBe('third')
    expect(findActiveTocSlug([], 0)).toBeNull()
  })

  it('keeps the large-outline lookup free of per-scroll layout reads', () => {
    const positions = Array.from({ length: 10000 }, (_, index) => ({
      slug: `heading-${index}`,
      top: index * 48
    }))

    expect(findActiveTocSlug(positions, 456789, 40)).toBe('heading-9517')
    expect(findActiveTocSlug(positions, 0, 40)).toBe('heading-0')
  })

  it('debounces refreshes and cancels a stale document update', () => {
    vi.useFakeTimers()
    const refresh = vi.fn()
    const scheduler = createTocRefreshScheduler(50)

    scheduler.schedule('old-tab', refresh)
    scheduler.schedule('current-tab', refresh)
    vi.advanceTimersByTime(49)
    expect(refresh).not.toHaveBeenCalled()

    vi.advanceTimersByTime(1)
    expect(refresh).toHaveBeenCalledTimes(1)

    scheduler.schedule('current-tab', refresh)
    scheduler.cancel()
    vi.advanceTimersByTime(50)
    expect(refresh).toHaveBeenCalledTimes(1)
    vi.useRealTimers()
  })

  it('binds runtime slugs to only the headings represented by the TOC', () => {
    const container = document.createElement('div')
    container.innerHTML = `
      <div class="mu-container">
        <h1>First</h1>
        <blockquote><h2>Nested and ignored</h2></blockquote>
        <h2>Second</h2>
      </div>
    `

    syncTocHeadingAnchors(container, [{ slug: 'uid-first' }, { slug: 'uid-second' }])

    const headings = container.querySelectorAll('.mu-container > h1, .mu-container > h2')
    expect(headings[0].getAttribute(TOC_HEADING_SLUG_ATTRIBUTE)).toBe('uid-first')
    expect(headings[1].getAttribute(TOC_HEADING_SLUG_ATTRIBUTE)).toBe('uid-second')
    expect(container.querySelector('blockquote h2')?.hasAttribute(TOC_HEADING_SLUG_ATTRIBUTE)).toBe(
      false
    )
  })

  it('binds virtualized headings by document block index instead of mounted order', () => {
    const container = document.createElement('div')
    container.innerHTML = `
      <div class="mu-container">
        <h2 data-virtual-block-index="40">Middle</h2>
        <h2 data-virtual-block-index="80">Later</h2>
      </div>
    `
    syncTocHeadingAnchors(container, [
      { slug: 'uid-first', blockIndex: 2 },
      { slug: 'uid-middle', blockIndex: 40 },
      { slug: 'uid-later', blockIndex: 80 }
    ])

    const headings = container.querySelectorAll('.mu-container > h2')
    expect(headings[0].getAttribute(TOC_HEADING_SLUG_ATTRIBUTE)).toBe('uid-middle')
    expect(headings[1].getAttribute(TOC_HEADING_SLUG_ATTRIBUTE)).toBe('uid-later')
  })

  it('prefers mounted heading geometry over stale virtual-prefix estimates after navigation', () => {
    const container = document.createElement('div')
    const root = document.createElement('div')
    const segment = document.createElement('div')
    const firstHeading = document.createElement('h2')
    const middleHeading = document.createElement('h2')
    const laterHeading = document.createElement('h2')
    root.className = 'mu-container'
    segment.className = 'mu-virtual-segment'
    firstHeading.dataset.virtualBlockIndex = '2'
    middleHeading.dataset.virtualBlockIndex = '40'
    laterHeading.dataset.virtualBlockIndex = '80'
    segment.append(firstHeading, middleHeading, laterHeading)
    root.append(segment)
    container.append(root)
    document.body.append(container)
    container.scrollTop = 850

    const rect = (top: number): DOMRect => ({
      top,
      bottom: top + 40,
      height: 40,
      left: 0,
      right: 700,
      width: 700,
      x: 0,
      y: top,
      toJSON: () => ({})
    } as DOMRect)
    vi.spyOn(container, 'getBoundingClientRect').mockReturnValue(rect(0))
    vi.spyOn(firstHeading, 'getBoundingClientRect').mockReturnValue(rect(-700))
    vi.spyOn(middleHeading, 'getBoundingClientRect').mockReturnValue(rect(8))
    vi.spyOn(laterHeading, 'getBoundingClientRect').mockReturnValue(rect(600))

    // The logical prefix index is intentionally stale enough to select "later".
    // The mounted target is actually at the navigation activation line and must
    // remain the active outline entry as a local settled-DOM correction.
    const offsets = new Map([[2, 0], [40, 400], [80, 800]])
    const onActiveChange = vi.fn()
    const sync = createTocScrollSync(
      container,
      onActiveChange,
      40,
      (blockIndex) => offsets.get(blockIndex) ?? null
    )
    sync.update([
      { slug: 'uid-first', blockIndex: 2 },
      { slug: 'uid-middle', blockIndex: 40 },
      { slug: 'uid-later', blockIndex: 80 }
    ])
    sync.attach()
    sync.refresh()

    expect(onActiveChange).toHaveBeenLastCalledWith('uid-middle')
    sync.destroy()
    container.remove()
  })

  it('recognizes a heading mounted after the last TOC anchor refresh by its virtual block index', async() => {
    const container = document.createElement('div')
    const root = document.createElement('div')
    const segment = document.createElement('div')
    const previous = document.createElement('h2')
    root.className = 'mu-container'
    segment.className = 'mu-virtual-segment'
    previous.dataset.virtualBlockIndex = '40'
    segment.append(previous)
    root.append(segment)
    container.append(root)
    document.body.append(container)
    container.scrollTop = 850

    const rect = (top: number): DOMRect => ({
      top,
      bottom: top + 30,
      height: 30,
      x: 0,
      y: top,
      left: 0,
      right: 600,
      width: 600,
      toJSON: () => ({})
    } as DOMRect)
    vi.spyOn(container, 'getBoundingClientRect').mockReturnValue(rect(0))
    vi.spyOn(previous, 'getBoundingClientRect').mockReturnValue(rect(-450))
    const onActiveChange = vi.fn()
    const offsets = new Map([[40, 400], [80, 1600]])
    const sync = createTocScrollSync(
      container, onActiveChange, 40, index => offsets.get(index) ?? null
    )
    sync.update([
      { slug: 'uid-previous', blockIndex: 40 },
      { slug: 'uid-target', blockIndex: 80 }
    ])
    sync.attach()
    sync.refresh()
    expect(onActiveChange).toHaveBeenLastCalledWith('uid-previous')

    // Virtual hydration adds a heading without rebuilding the TOC. Its
    // data-virtual-block-index is authoritative even though the old DOM
    // anchor stamping pass has never seen this element.
    const target = document.createElement('h2')
    target.dataset.virtualBlockIndex = '80'
    vi.spyOn(target, 'getBoundingClientRect').mockReturnValue(rect(8))
    segment.append(target)
    expect(target.hasAttribute(TOC_HEADING_SLUG_ATTRIBUTE)).toBe(false)
    container.dispatchEvent(new Event('scroll'))
    await new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve)))

    expect(onActiveChange).toHaveBeenLastCalledWith('uid-target')
    sync.destroy()
    container.remove()
  })

  it('tracks active virtualized headings from document-level offsets', () => {
    const container = document.createElement('div')
    container.scrollTop = 850
    const onActiveChange = vi.fn()
    const offsets = new Map([[2, 0], [40, 800], [80, 1600]])
    const sync = createTocScrollSync(
      container,
      onActiveChange,
      40,
      (blockIndex) => offsets.get(blockIndex) ?? null
    )
    sync.update([
      { slug: 'uid-first', blockIndex: 2 },
      { slug: 'uid-middle', blockIndex: 40 },
      { slug: 'uid-later', blockIndex: 80 }
    ])
    sync.attach()
    sync.refresh()

    expect(onActiveChange).toHaveBeenLastCalledWith('uid-middle')
    sync.destroy()
  })

  it('falls back to DOM heading positions when the virtual offset provider is inactive', () => {
    const container = document.createElement('div')
    const root = document.createElement('div')
    const firstHeading = document.createElement('h1')
    const secondHeading = document.createElement('h2')
    root.className = 'mu-container'
    root.append(firstHeading, secondHeading)
    container.append(root)
    document.body.append(container)
    container.scrollTop = 0

    const rect = (top: number): DOMRect => ({
      top,
      bottom: top + 40,
      height: 40,
      left: 0,
      right: 700,
      width: 700,
      x: 0,
      y: top,
      toJSON: () => ({})
    } as DOMRect)
    vi.spyOn(container, 'getBoundingClientRect').mockReturnValue(rect(0))
    vi.spyOn(firstHeading, 'getBoundingClientRect').mockReturnValue(rect(0))
    vi.spyOn(secondHeading, 'getBoundingClientRect').mockReturnValue(rect(500))
    const onActiveChange = vi.fn()
    const sync = createTocScrollSync(container, onActiveChange, 40, () => null)
    sync.update([
      { slug: 'uid-first', blockIndex: 0 },
      { slug: 'uid-second', blockIndex: 1 }
    ])
    sync.attach()
    sync.refresh()

    expect(onActiveChange).toHaveBeenLastCalledWith('uid-first')
    sync.destroy()
    container.remove()
  })

  it('reads current virtual offsets on scroll after measured geometry changes', async() => {
    const container = document.createElement('div')
    container.scrollTop = 850
    const onActiveChange = vi.fn()
    const offsets = new Map([[2, 0], [40, 800], [80, 1600]])
    const sync = createTocScrollSync(
      container,
      onActiveChange,
      40,
      (blockIndex) => offsets.get(blockIndex) ?? null
    )
    sync.update([
      { slug: 'uid-first', blockIndex: 2 },
      { slug: 'uid-middle', blockIndex: 40 },
      { slug: 'uid-later', blockIndex: 80 }
    ])
    sync.attach()
    sync.refresh()
    expect(onActiveChange).toHaveBeenLastCalledWith('uid-middle')

    // Exact block measurements can move virtual offsets without rebuilding the
    // desktop TOC cache. The settled scroll commit must use the live offsets.
    offsets.set(40, 400)
    offsets.set(80, 800)
    container.dispatchEvent(new Event('scroll'))
    await new Promise((resolve) =>
      requestAnimationFrame(() => requestAnimationFrame(() => resolve(undefined)))
    )

    expect(onActiveChange).toHaveBeenLastCalledWith('uid-later')
    sync.destroy()
  })

  it('does not let a distant retained mounted heading override the live virtual prefix', () => {
    const container = document.createElement('div')
    const root = document.createElement('div')
    const retainedRoot = document.createElement('h1')
    root.className = 'mu-container'
    retainedRoot.setAttribute('data-virtual-block-index', '0')
    root.append(retainedRoot)
    container.append(root)
    document.body.append(container)
    container.scrollTop = 850

    const rect = (top: number): DOMRect => ({
      top,
      bottom: top + 40,
      height: 40,
      left: 0,
      right: 700,
      width: 700,
      x: 0,
      y: top,
      toJSON: () => ({})
    } as DOMRect)
    vi.spyOn(container, 'getBoundingClientRect').mockReturnValue(rect(0))
    vi.spyOn(retainedRoot, 'getBoundingClientRect').mockReturnValue(rect(-850))

    const offsets = new Map([[0, 0], [40, 800], [80, 1600]])
    const onActiveChange = vi.fn()
    const sync = createTocScrollSync(
      container,
      onActiveChange,
      40,
      (blockIndex) => offsets.get(blockIndex) ?? null
    )
    sync.update([
      { slug: 'uid-root', blockIndex: 0 },
      { slug: 'uid-middle', blockIndex: 40 },
      { slug: 'uid-later', blockIndex: 80 }
    ])
    sync.attach()
    sync.refresh()

    expect(onActiveChange).toHaveBeenLastCalledWith('uid-middle')
    sync.destroy()
    container.remove()
  })

  it('commits only the final active heading after two stable scroll paint boundaries', () => {
    const container = document.createElement('div')
    container.scrollTop = 850
    const onActiveChange = vi.fn()
    const offsets = new Map([[2, 0], [40, 800], [80, 1600]])
    const sync = createTocScrollSync(
      container,
      onActiveChange,
      40,
      (blockIndex) => offsets.get(blockIndex) ?? null
    )
    sync.update([
      { slug: 'uid-first', blockIndex: 2 },
      { slug: 'uid-middle', blockIndex: 40 },
      { slug: 'uid-later', blockIndex: 80 }
    ])
    sync.attach()
    sync.refresh()
    expect(onActiveChange).toHaveBeenLastCalledWith('uid-middle')
    onActiveChange.mockClear()

    let nextFrameId = 1
    const frames = new Map<number, FrameRequestCallback>()
    vi.stubGlobal('requestAnimationFrame', vi.fn((callback: FrameRequestCallback) => {
      const id = nextFrameId++
      frames.set(id, callback)
      return id
    }))
    vi.stubGlobal('cancelAnimationFrame', vi.fn((id: number) => {
      frames.delete(id)
    }))
    const runNextFrame = () => {
      const next = frames.entries().next().value as [number, FrameRequestCallback] | undefined
      if (!next) throw new Error('expected active-TOC frame')
      const [id, callback] = next
      frames.delete(id)
      callback(performance.now())
    }

    try {
      offsets.set(40, 400)
      offsets.set(80, 800)
      container.dispatchEvent(new Event('scroll'))
      runNextFrame()
      expect(onActiveChange).not.toHaveBeenCalled()

      // A newer scroll invalidates the pending second paint from the old viewport.
      container.scrollTop = 1650
      container.dispatchEvent(new Event('scroll'))
      runNextFrame()
      expect(onActiveChange).not.toHaveBeenCalled()
      runNextFrame()

      expect(onActiveChange).toHaveBeenCalledTimes(1)
      expect(onActiveChange).toHaveBeenLastCalledWith('uid-later')
    } finally {
      sync.destroy()
      vi.unstubAllGlobals()
    }
  })

  it('shifts cached headings locally when a preceding diagram changes size', () => {
    const container = document.createElement('div')
    const root = document.createElement('div')
    const diagram = document.createElement('figure')
    const firstHeading = document.createElement('h1')
    const secondHeading = document.createElement('h2')
    root.className = 'mu-container'
    diagram.className = 'mu-diagram-block'
    firstHeading.textContent = 'First'
    secondHeading.textContent = 'Second'
    root.append(diagram, firstHeading, secondHeading)
    container.append(root)
    document.body.append(container)
    container.scrollTop = 350

    const rect = (top: number): DOMRect => ({
      top,
      bottom: top + 40,
      height: 40,
      left: 0,
      right: 700,
      width: 700,
      x: 0,
      y: top,
      toJSON: () => ({})
    } as DOMRect)
    vi.spyOn(container, 'getBoundingClientRect').mockReturnValue(rect(0))
    vi.spyOn(firstHeading, 'getBoundingClientRect').mockReturnValue(rect(-350))
    const secondRect = vi.spyOn(secondHeading, 'getBoundingClientRect').mockReturnValue(rect(-50))
    const onActiveChange = vi.fn()
    const sync = createTocScrollSync(container, onActiveChange)
    sync.update([{ slug: 'first' }, { slug: 'second' }])
    sync.attach()
    sync.refresh()
    secondRect.mockClear()
    onActiveChange.mockClear()

    sync.reconcile([{
      element: diagram,
      index: 0,
      previous: { top: -250, height: 100, bottom: -150 },
      next: { top: -250, height: 220, bottom: -30 },
      delta: 120
    }])

    expect(secondRect).not.toHaveBeenCalled()
    expect(onActiveChange).toHaveBeenCalledWith('first')
    sync.destroy()
    container.remove()
  })

  it('schedules the initial rebuild on attach without requiring refresh', () => {
    const callbacks: FrameRequestCallback[] = []
    const requestFrame = vi
      .spyOn(window, 'requestAnimationFrame')
      .mockImplementation((callback) => {
        callbacks.push(callback)
        return callbacks.length
      })
    const container = document.createElement('div')
    container.scrollTop = 850
    const onActiveChange = vi.fn()
    const offsets = new Map([[2, 0], [40, 800], [80, 1600]])
    const sync = createTocScrollSync(
      container,
      onActiveChange,
      40,
      (blockIndex) => offsets.get(blockIndex) ?? null
    )
    sync.update([
      { slug: 'uid-first', blockIndex: 2 },
      { slug: 'uid-middle', blockIndex: 40 },
      { slug: 'uid-later', blockIndex: 80 }
    ])

    sync.attach()
    expect(onActiveChange).not.toHaveBeenCalled()
    expect(callbacks).toHaveLength(1)
    callbacks.shift()?.(0)
    expect(onActiveChange).toHaveBeenLastCalledWith('uid-middle')

    sync.destroy()
    requestFrame.mockRestore()
  })

  it('activates the final heading when scrolled to the bottom under reduced bottom overscroll', () => {
    const container = document.createElement('div')
    const root = document.createElement('div')
    const firstHeading = document.createElement('h1')
    const secondHeading = document.createElement('h2')
    const thirdHeading = document.createElement('h2')
    root.className = 'mu-container'
    root.append(firstHeading, secondHeading, thirdHeading)
    container.append(root)
    document.body.append(container)

    Object.defineProperty(container, 'clientHeight', { value: 700, configurable: true })
    Object.defineProperty(container, 'scrollHeight', { value: 840, configurable: true })
    container.scrollTop = 140

    const rect = (top: number): DOMRect => ({
      top,
      bottom: top + 30,
      height: 30,
      left: 0,
      right: 700,
      width: 700,
      x: 0,
      y: top,
      toJSON: () => ({})
    } as DOMRect)
    vi.spyOn(container, 'getBoundingClientRect').mockReturnValue(rect(0))
    vi.spyOn(firstHeading, 'getBoundingClientRect').mockReturnValue(rect(-120))
    vi.spyOn(secondHeading, 'getBoundingClientRect').mockReturnValue(rect(10))
    vi.spyOn(thirdHeading, 'getBoundingClientRect').mockReturnValue(rect(310))

    const onActiveChange = vi.fn()
    const sync = createTocScrollSync(container, onActiveChange, 40)
    sync.update([
      { slug: 'uid-first' },
      { slug: 'uid-second' },
      { slug: 'uid-third' }
    ])
    sync.attach()
    sync.refresh()

    expect(onActiveChange).toHaveBeenLastCalledWith('uid-third')
    sync.destroy()
    container.remove()
  })

  it('activates the last heading when scrolled to bottom with virtual offset provider active', () => {
    const container = document.createElement('div')
    container.setAttribute('data-inkiva-kernel', 'inkivaya')
    document.body.append(container)
    Object.defineProperty(container, 'clientHeight', { value: 700, configurable: true })
    Object.defineProperty(container, 'scrollHeight', { value: 1200, configurable: true })
    container.scrollTop = 500

    const offsets = new Map([[0, 0], [10, 320], [20, 640]])
    const onActiveChange = vi.fn()
    const sync = createTocScrollSync(
      container,
      onActiveChange,
      40,
      (blockIndex) => offsets.get(blockIndex) ?? null
    )
    sync.update([
      { slug: 'uid-first', blockIndex: 0 },
      { slug: 'uid-second', blockIndex: 10 },
      { slug: 'uid-last', blockIndex: 20 }
    ])
    sync.attach()
    sync.refresh()

    expect(onActiveChange).toHaveBeenLastCalledWith('uid-last')
    sync.destroy()
    container.remove()
  })

  it('never activates a mounted heading below the activation line via stale prefix estimates', () => {
    const container = document.createElement('div')
    container.setAttribute('data-inkiva-kernel', 'inkivaya')
    const h4 = document.createElement('h2')
    h4.setAttribute('data-block-kind', 'heading')
    h4.setAttribute('data-block-index', '30')
    container.appendChild(h4)
    document.body.append(container)
    Object.defineProperty(container, 'clientHeight', { value: 700, configurable: true })
    Object.defineProperty(container, 'scrollHeight', { value: 2400, configurable: true })
    container.scrollTop = 900

    const rect = (top: number): DOMRect => ({
      top,
      bottom: top + 36,
      height: 36,
      left: 0,
      right: 700,
      width: 700,
      x: 0,
      y: top,
      toJSON: () => ({})
    } as DOMRect)
    vi.spyOn(container, 'getBoundingClientRect').mockReturnValue(rect(0))
    // Mounted h4 is still 80px below viewport top (> activationOffset 40)
    vi.spyOn(h4, 'getBoundingClientRect').mockReturnValue(rect(80))

    // Stale prefix estimate wrongly claims h4 (block 30) is at 880 <= 940
    const offsets = new Map([[0, 0], [10, 300], [20, 600], [30, 880]])
    const onActiveChange = vi.fn()
    const sync = createTocScrollSync(
      container,
      onActiveChange,
      40,
      (blockIndex) => offsets.get(blockIndex) ?? null
    )
    sync.update([
      { slug: 'uid-h1', blockIndex: 0 },
      { slug: 'uid-h2', blockIndex: 10 },
      { slug: 'uid-h3', blockIndex: 20 },
      { slug: 'uid-h4', blockIndex: 30 }
    ])
    sync.attach()
    sync.refresh()

    expect(onActiveChange).toHaveBeenLastCalledWith('uid-h3')
    sync.destroy()
    container.remove()
  })

  it('keeps the first heading active at scrollTop 0 when the first heading sits slightly below activationOffset', () => {
    const container = document.createElement('div')
    container.setAttribute('data-inkiva-kernel', 'inkivaya')
    const h1 = document.createElement('h1')
    h1.setAttribute('data-block-kind', 'heading')
    h1.setAttribute('data-block-index', '0')
    container.appendChild(h1)
    document.body.append(container)
    Object.defineProperty(container, 'clientHeight', { value: 700, configurable: true })
    Object.defineProperty(container, 'scrollHeight', { value: 2400, configurable: true })
    container.scrollTop = 0

    const rect = (top: number): DOMRect => ({
      top,
      bottom: top + 36,
      height: 36,
      left: 0,
      right: 700,
      width: 700,
      x: 0,
      y: top,
      toJSON: () => ({})
    } as DOMRect)
    vi.spyOn(container, 'getBoundingClientRect').mockReturnValue(rect(0))
    vi.spyOn(h1, 'getBoundingClientRect').mockReturnValue(rect(48))

    const offsets = new Map([[0, 0], [10, 300]])
    const onActiveChange = vi.fn()
    const sync = createTocScrollSync(
      container,
      onActiveChange,
      40,
      (blockIndex) => offsets.get(blockIndex) ?? null
    )
    sync.update([
      { slug: 'uid-h1', blockIndex: 0 },
      { slug: 'uid-h2', blockIndex: 10 }
    ])
    sync.attach()
    sync.refresh()

    expect(onActiveChange).toHaveBeenLastCalledWith('uid-h1')
    sync.destroy()
    container.remove()
  })
})
