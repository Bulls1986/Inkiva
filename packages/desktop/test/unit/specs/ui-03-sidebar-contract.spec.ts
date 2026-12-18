import { describe, expect, it } from 'vitest'
import { readFileSync } from 'node:fs'
import { dirname, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'

const here = dirname(fileURLToPath(import.meta.url))
const sidebar = resolve(here, '../../../src/renderer/src/components/sideBar')

const read = (relativePath: string): string =>
  readFileSync(resolve(sidebar, relativePath), 'utf8')

describe('Inkiva UI-03 sidebar contract', () => {
  it('uses one labeled, frameless navigation surface for the writing workflow', () => {
    const source = read('index.vue')

    expect(source).toContain('class="sidebar-navigation"')
    expect(source).toContain('sidebar-nav-button')
    expect(source).toContain('sidebar-settings-button')
    expect(source).toContain('data-testid="sidebar-panel-button"')
    expect(source).not.toContain("'sidebar-document-info-button'")
    expect(source).not.toContain("'sidebar-tags-tasks-button'")
    expect(source).not.toContain('class="left-column"')
    expect(source).not.toContain('width: var(--hit-target-sidebar);')
    expect(source).not.toContain('background: var(--surface-selected);')
    expect(source).not.toContain('transition: all')
  })

  it('uses a subtle current-file surface instead of a blue rail and blue label', () => {
    const css = read('treeFile.vue')

    expect(css).toContain('background: var(--color-accent-soft);')
    expect(css).toContain('color: var(--text-primary);')
    expect(css).toContain('margin-inline: 6px;')
    expect(css).not.toContain('side-bar-file.current::before')
    expect(css).not.toContain('width: 2px;')
    expect(css).not.toContain('transition: all')
  })

  it('uses a five-pixel drag hit area with a one-pixel visual affordance', () => {
    const css = read('index.vue')

    expect(css).toContain('width: 5px;')
    expect(css).toContain('border-right: 1px solid transparent;')
    expect(css).toContain('border-right-color: var(--color-accent);')
  })

  it('preserves the narrow and overlay breakpoints', () => {
    const source = read('index.vue')

    expect(source).toContain('NARROW_WINDOW_BREAKPOINT = 1000')
    expect(source).toContain('NARROW_SIDE_BAR_WIDTH = 240')
    expect(source).toContain('OVERLAY_WINDOW_BREAKPOINT = 590')
    expect(source).toContain("'side-bar--overlay'")
    expect(source).toContain("if (rightColumn.value === '') return 0")
  })

  it('keeps narrow overlay above tabs with backdrop/Esc dismiss and keeps icon + text visible at >= 220px for 3 primary tabs', () => {
    const source = read('index.vue')
    const helpSource = read('help.ts')

    expect(helpSource).toContain("id: 'files'")
    expect(helpSource).toContain("id: 'toc'")
    expect(helpSource).toContain("id: 'search'")
    expect(helpSource).not.toContain("id: 'document-intelligence'")
    expect(helpSource).not.toContain("id: 'tags-tasks'")
    expect(source).not.toContain('COMPACT_NAV_WIDTH_THRESHOLD = 260')
    expect(source).not.toContain("'side-bar--compact-nav'")
    expect(source).toContain('sidebar-overlay-backdrop')
    expect(source).toContain('z-index: var(--z-floating);')
    expect(source).toContain('z-index: calc(var(--z-floating) - 1);')
    expect(source).toContain("'Escape'")
    expect(source).toContain('closeOverlaySideBar')
  })
})
