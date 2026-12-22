import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { createPinia, setActivePinia } from 'pinia'
import {
  resolveTocHeadingElement,
  syncInkivayaTocHeadingAnchors,
  TOP_LEVEL_HEADINGS_SELECTOR
} from '@/util/tocNavigation'
import { InkivayaHostAdapter } from '@/editor/InkivayaHostAdapter'
import type { EditorTocItem } from '@/editor/EditorHostPort'

vi.mock('@/util/dompurify', () => ({
  EXPORT_DOMPURIFY_CONFIG: {},
  sanitize: (html: string) => html
}))

describe('M4-Wave 2B: TOC navigation, Inkivaya outline/collapse & macOS batch-replace path matching', () => {
  let container: HTMLDivElement

  beforeEach(() => {
    container = document.createElement('div')
    container.className = 'editor-component'
    container.setAttribute('data-inkiva-kernel', 'inkivaya')
    document.body.appendChild(container)
  })

  afterEach(() => {
    container.remove()
    document.body.replaceChildren()
  })

  it('TOP_LEVEL_HEADINGS_SELECTOR and syncInkivayaTocHeadingAnchors match Inkivaya headings by data-block-index', () => {
    const h1 = document.createElement('h1')
    h1.setAttribute('data-block-kind', 'heading')
    h1.setAttribute('data-block-index', '0')
    h1.setAttribute('data-block-id', '101')
    h1.textContent = '# Product guide'

    const h2 = document.createElement('h2')
    h2.setAttribute('data-block-kind', 'heading')
    h2.setAttribute('data-block-index', '4')
    h2.setAttribute('data-block-id', '105')
    h2.textContent = '## Configuration'

    container.append(h1, h2)

    expect(container.querySelectorAll(TOP_LEVEL_HEADINGS_SELECTOR)).toHaveLength(2)

    const toc: EditorTocItem[] = [
      { content: 'Product guide', lvl: 1, slug: 'product-guide', blockIndex: 0 },
      { content: 'Installation', lvl: 2, slug: 'installation', blockIndex: 2 },
      { content: 'Configuration', lvl: 2, slug: 'configuration', blockIndex: 4 }
    ]

    syncInkivayaTocHeadingAnchors(container, toc)
    expect(h1.getAttribute('data-inkiva-toc-slug')).toBe('product-guide')
    expect(h2.getAttribute('data-inkiva-toc-slug')).toBe('configuration')
    expect(resolveTocHeadingElement(container, toc, 'configuration')).toBe(h2)
    expect(resolveTocHeadingElement(container, toc, 'installation')).toBeNull()
  })

  it('InkivayaHostAdapter stabilizes heading runtime slugs across renames and manages nested heading collapse state', () => {
    const doc = [
      '# Product guide',
      '',
      '## Installation',
      '',
      'Install the app.',
      '',
      '## Configuration',
      '',
      'Configuration notes.',
      '',
      '### Advanced configuration',
      '',
      'Advanced notes.',
      '',
      '## Troubleshooting',
      '',
      'Troubleshooting notes.',
      ''
    ].join('\n')

    const adapter = new InkivayaHostAdapter()
    adapter.mount(container, doc, { viewportHeight: 720 })

    const initialToc = adapter.getTOC()
    const configBefore = initialToc.find((item) => item.content === 'Configuration')
    const advancedBefore = initialToc.find((item) => item.content === 'Advanced configuration')
    expect(configBefore).toBeTruthy()
    expect(advancedBefore).toBeTruthy()

    const configSlug = configBefore!.slug
    const advancedSlug = advancedBefore!.slug

    // Toggle button mounted with clean zero-text content and aria-expanded="true"
    const configHeading = container.querySelector(
      `h2[data-inkiva-toc-slug="${configSlug}"]`
    ) as HTMLElement | null
    expect(configHeading).not.toBeNull()
    const configToggle = configHeading!.querySelector('[data-testid="heading-collapse-toggle"]')
    expect(configToggle).not.toBeNull()
    expect(configToggle?.getAttribute('aria-expanded')).toBe('true')
    expect(configToggle?.textContent).toBe('')

    // Collapse child, then parent, then grandparent -> expand grandparent preserves child collapsed state
    adapter.setHeadingCollapsed(advancedSlug, true)
    adapter.setHeadingCollapsed(configSlug, true)
    const guideSlug = initialToc.find((item) => item.content === 'Product guide')!.slug
    adapter.setHeadingCollapsed(guideSlug, true)

    // Under kernel-level collapsed ranges, hidden child headings are evicted from DOM (not just display:none).
    expect(container.querySelector('h2[data-block-kind="heading"]')).toBeNull()

    adapter.setHeadingCollapsed(guideSlug, false)
    const installHeading = container.querySelector(
      'h2[data-block-kind="heading"]'
    ) as HTMLElement | null
    expect(installHeading).not.toBeNull()
    expect(installHeading!.hidden).toBe(false)
    expect(
      adapter.getHeadingCollapseState().find((entry) => entry.key === advancedSlug)?.collapsed
    ).toBe(true)

    // revealHeadingTarget expands only blocking ancestor (Configuration), leaving Advanced collapsed
    adapter.revealHeadingTarget(advancedSlug)
    const stateAfterReveal = adapter.getHeadingCollapseState()
    expect(stateAfterReveal.find((entry) => entry.key === configSlug)?.collapsed).toBe(false)
    expect(stateAfterReveal.find((entry) => entry.key === advancedSlug)?.collapsed).toBe(true)

    // Rename heading: runtime slug stays stable!
    const renamed = doc.replace('## Configuration', '## Configuration updated')
    adapter.replaceContent(renamed)
    const renamedToc = adapter.getTOC()
    const renamedConfig = renamedToc.find((item) => item.content === 'Configuration updated')
    expect(renamedConfig?.slug).toBe(configSlug)

    const renamedHeadingEl = container.querySelector(
      `h2[data-inkiva-toc-slug="${configSlug}"]`
    ) as HTMLElement | null
    expect(renamedHeadingEl).not.toBeNull()

    // Collapse all & expand all
    adapter.collapseAllHeadings()
    expect(
      adapter.getHeadingCollapseState().every((entry) => !entry.collapsible || entry.collapsed)
    ).toBe(true)
    adapter.expandAllHeadings()
    expect(
      adapter.getHeadingCollapseState().every((entry) => !entry.collapsed)
    ).toBe(true)

    adapter.destroy()
    expect(container.querySelectorAll('[data-testid="heading-collapse-toggle"]')).toHaveLength(0)
  })

  it('APPLY_BATCH_REPLACE_UPDATES matches macOS /var vs /private/var symlinked paths for dirty-draft tabs', async() => {
    setActivePinia(createPinia())
    const origElectron = (window as unknown as Record<string, unknown>).electron
    const origFileUtils = (window as unknown as Record<string, unknown>).fileUtils
    ;(window as unknown as Record<string, unknown>).electron = {
      process: { platform: 'darwin', env: {} },
      ipcRenderer: { send: vi.fn(), on: vi.fn(), invoke: vi.fn() }
    }
    ;(window as unknown as Record<string, unknown>).fileUtils = {
      isSamePathSync: (a: string, b: string) => a === b,
      isChildOfDirectory: () => false,
      hasMarkdownExtension: () => true
    }

    try {
      const { useEditorStore } = await import('@/store/editor')
      const store = useEditorStore()
      store.tabs = [
        {
          id: 'tab-dirty-1',
          pathname: '/var/folders/xx/notes/dirty.md',
          filename: 'dirty.md',
          markdown: '# Dirty\n\nold-target.md\n',
          isSaved: false,
          isReadOnly: false,
          trimTrailingNewline: 2,
          encoding: { encoding: 'utf8', isBom: false },
          history: { stack: [], index: -1, lastEditIndex: -1, lastInitIndex: -1 },
          lastSavedHistoryId: 0
        } as never
      ]
      store.tabIdToIndex = { 'tab-dirty-1': 0 }
      store.currentFile = store.tabs[0]

      const res = store.APPLY_BATCH_REPLACE_UPDATES([
        {
          tabId: 'tab-dirty-1',
          pathname: '/private/var/folders/xx/notes/dirty.md',
          mode: 'dirty-draft',
          expectedMarkdown: '# Dirty\n\nold-target.md\n',
          nextMarkdown: '# Dirty\n\nnew-target.md\n',
          appliedMatchCount: 1
        }
      ])

      expect(res.appliedCount).toBe(1)
      expect(res.skippedStaleCount).toBe(0)
      expect(store.tabs[0].markdown).toBe('# Dirty\n\nnew-target.md\n')
      expect(store.tabs[0].isSaved).toBe(false)

      // Completely unrelated path must still be rejected
      const bad = store.APPLY_BATCH_REPLACE_UPDATES([
        {
          tabId: 'tab-dirty-1',
          pathname: '/private/var/folders/xx/notes/other.md',
          mode: 'dirty-draft',
          expectedMarkdown: '# Dirty\n\nnew-target.md\n',
          nextMarkdown: '# Dirty\n\nshould-not-apply.md\n',
          appliedMatchCount: 1
        }
      ])
      expect(bad.appliedCount).toBe(0)
      expect(bad.skippedStaleCount).toBe(1)
      expect(store.tabs[0].markdown).toBe('# Dirty\n\nnew-target.md\n')
    } finally {
      ;(window as unknown as Record<string, unknown>).electron = origElectron
      ;(window as unknown as Record<string, unknown>).fileUtils = origFileUtils
    }
  })

  it('clears stale collapse markers when a collapsed pooled block element is re-inserted after expand', async() => {
    const doc = [
      '# Top',
      '',
      '## Section 1',
      '',
      'Paragraph A.',
      '',
      'Paragraph B.',
      '',
      '## Target Bottom',
      '',
      ...Array.from({ length: 12 }, (_, i) => `Target paragraph ${i + 1}.\n`)
    ].join('\n')

    const adapter = new InkivayaHostAdapter()
    adapter.mount(container, doc, { viewportHeight: 720 })

    const toc = adapter.getTOC()
    const target = toc.find((item) => item.content === 'Target Bottom')
    expect(target).toBeTruthy()

    // Collapse target section so its mounted paragraphs are evicted from DOM by the kernel.
    adapter.setHeadingCollapsed(target!.slug, true)
    expect(container.querySelector(`[data-block-index="${target!.blockIndex + 1}"]`)).toBeNull()

    // Simulate a stale recycled DOM element carrying legacy collapsed marker attributes.
    const recycledEl = document.createElement('p')
    recycledEl.hidden = true
    recycledEl.setAttribute('data-inkiva-collapsed-hidden', 'true')
    recycledEl.style.display = 'none'

    // Expand target section while the recycled element is detached.
    adapter.setHeadingCollapsed(target!.slug, false)

    // Re-insert the recycled element back into the container (as viewport pool reuse does).
    recycledEl.setAttribute('data-block-index', '3')
    container.appendChild(recycledEl)
    await Promise.resolve()

    expect(recycledEl.hidden).toBe(false)
    expect(recycledEl.getAttribute('data-inkiva-collapsed-hidden')).toBeNull()
    expect(recycledEl.style.display).toBe('')

    adapter.destroy()
  })
})
