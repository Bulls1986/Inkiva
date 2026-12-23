import { describe, expect, it } from 'vitest'
import { readFileSync } from 'node:fs'
import { dirname, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { compileStyle, parse } from '@vue/compiler-sfc'

const here = dirname(fileURLToPath(import.meta.url))
const repoRoot = resolve(here, '../../../../..')
const read = (relativePath: string): string =>
  readFileSync(resolve(repoRoot, relativePath), 'utf8')

const extractRule = (css: string, selector: string): string => {
  const escaped = selector.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
  const match = new RegExp(`${escaped}\\s*\\{([^}]*)\\}`).exec(css)
  return match?.[1] ?? ''
}

describe('Task list checkbox & document boundary visual polish contract', () => {
  const blockCss = read('packages/desktop/src/renderer/src/assets/styles/blockSyntax.css')
  const surfaceCss = read('packages/desktop/src/renderer/src/assets/styles/inkivayaSurface.css')
  const sideBarVue = read('packages/desktop/src/renderer/src/components/sideBar/index.vue')
  const darkThemeCss = read('packages/desktop/src/renderer/src/assets/themes/dark.theme.css')
  const editorVue = read('packages/desktop/src/renderer/src/components/editorWithTabs/editor.vue')

  it('uses a self-sized 16x16 rounded-square checkbox with SVG mask checkmark and no legacy offsets/rotations', () => {
    expect(blockCss).not.toContain('inset-inline-start: -23px')
    expect(blockCss).not.toMatch(/li\.mu-task-list-item[\s\S]*?rotate\(-45deg\)/)
    expect(blockCss).not.toMatch(
      /li\.mu-task-list-item > input\[type='checkbox'\]::before,\s*li\.mu-task-list-item > span\.mu-task-list-checkbox::before\s*\{/
    )

    const boxRule = extractRule(
      blockCss,
      "li.mu-task-list-item > input[type='checkbox'],\nli.mu-task-list-item > span.mu-task-list-checkbox"
    )
    expect(boxRule).toContain('width: 16px;')
    expect(boxRule).toContain('height: 16px;')
    expect(boxRule).toContain('box-sizing: border-box;')
    expect(boxRule).toContain('border: 1.5px solid')
    expect(boxRule).toContain('border-radius: 4.5px;')
    expect(boxRule).toContain('inset-inline-start: 1px;')
    expect(boxRule).toContain('cursor: pointer;')
    expect(boxRule).toContain('top: calc(var(--mu-line-height, 1.7) * 0.5 * var(--mu-font-size, 16px) - 8px);')

    const afterRule = extractRule(
      blockCss,
      "li.mu-task-list-item > input[type='checkbox']::after,\nli.mu-task-list-item > span.mu-task-list-checkbox::after"
    )
    expect(afterRule).toContain('inset: 0;')
    expect(afterRule).toMatch(/background:\s*#fff\b/i)
    expect(afterRule).toContain('mask:')
    expect(afterRule).toContain('-webkit-mask:')
    expect(afterRule).toContain('data:image/svg+xml')
    expect(afterRule).toContain('M2.4 6.2 4.9 8.7 9.7 3.5')
    expect(afterRule).toContain('opacity: 0;')
    expect(afterRule).toContain('transform: scale(0.7);')

    const checkedAfterRule = extractRule(
      blockCss,
      'li.mu-task-list-item > input.mu-checkbox-checked::after,\nli.mu-task-list-item > span.mu-checkbox-checked::after'
    )
    expect(checkedAfterRule).toContain('opacity: 1;')
    expect(checkedAfterRule).toContain('transform: scale(1);')

    const focusRule = extractRule(
      blockCss,
      "li.mu-task-list-item > input[type='checkbox']:focus-visible,\nli.mu-task-list-item > span.mu-task-list-checkbox:focus-visible"
    )
    expect(focusRule).toContain('var(--focus-ring)')
  })

  it('prevents double indentation, supports nested data-task-indent, and configures Light/Dark/Paper colors without strikethrough', () => {
    expect(extractRule(blockCss, 'ul.mu-task-list')).toContain('padding-inline-start: 0;')
    expect(
      extractRule(surfaceCss, ".editor-component[data-inkiva-kernel='inkivaya'] ul.mu-task-list")
    ).toContain('padding-inline-start: 0;')

    const liRule = extractRule(blockCss, 'li.mu-task-list-item')
    expect(liRule).toContain('padding-inline-start: 26px;')
    expect(liRule).toContain('margin-inline-start: calc(var(--task-indent, 0) * 24px);')

    for (let level = 1; level <= 6; level += 1) {
      expect(blockCss).toMatch(
        new RegExp(`li\\.mu-task-list-item\\[data-task-indent='${level}'\\]\\s*\\{\\s*--task-indent:\\s*${level};\\s*\\}`)
      )
    }

    // Light colors
    expect(liRule).toMatch(/--task-checkbox-border:\s*#8c959f/i)
    expect(liRule).toMatch(/--task-checkbox-hover-border:\s*#0b63e5/i)
    expect(liRule).toMatch(/--task-checkbox-hover-bg:\s*rgb\(11 99 229 \/ 8%\)/i)
    expect(liRule).toMatch(/--task-checkbox-checked-bg:\s*#0b63e5/i)

    // Dark colors
    const darkRule = extractRule(blockCss, ":root[data-inkiva-appearance='dark'] li.mu-task-list-item")
    expect(darkRule).toMatch(/--task-checkbox-border:\s*#6e7784/i)
    expect(darkRule).toMatch(/--task-checkbox-hover-border:\s*#4c9aff/i)
    expect(darkRule).toMatch(/--task-checkbox-hover-bg:\s*rgb\(76 154 255 \/ 14%\)/i)
    expect(darkRule).toContain('var(--color-accent-solid')

    // Paper colors
    const paperRule = extractRule(blockCss, ":root[data-inkiva-appearance='paper'] li.mu-task-list-item")
    expect(paperRule).toMatch(/--task-checkbox-border:\s*#7a8187/i)
    expect(paperRule).toContain('var(--color-accent)')
    expect(paperRule).toContain('var(--color-accent-soft)')
    expect(paperRule).toContain('var(--color-accent-solid)')

    // Checked label color without strikethrough
    const checkedLabelRule = extractRule(
      blockCss,
      'li.mu-task-list-item > input.mu-checkbox-checked ~ *,\nli.mu-task-list-item > span.mu-checkbox-checked ~ *'
    )
    expect(checkedLabelRule).toContain('color: var(--text-tertiary);')
    expect(checkedLabelRule).not.toContain('line-through')
  })

  it('uses safe narrow-window horizontal padding on .mu-container and Inkivaya editor surface', () => {
    const muContainerRule = extractRule(blockCss, '.mu-container')
    expect(muContainerRule).toContain('clamp(32px, 5vw, 56px)')
    expect(muContainerRule).toMatch(/padding-inline:\s*max\(32px,\s*var\(--markdown-content-side-padding,\s*clamp\(32px, 5vw, 56px\)\)\)/)

    const inkivayaSurfaceRule = extractRule(
      editorVue,
      ".editor-component[data-inkiva-kernel='inkivaya']"
    )
    expect(inkivayaSurfaceRule).toContain('clamp(32px, 5vw, 56px)')
    expect(inkivayaSurfaceRule).toContain('max(32px, var(--markdown-content-side-padding')
  })

  it('softens .side-bar right divider to hairlines across Light, Paper, and Dark while preserving overlay border', () => {
    expect(extractRule(sideBarVue, '.side-bar')).toContain('border-right: 1px solid rgb(15 23 42 / 7%);')
    expect(
      extractRule(sideBarVue, ":root[data-inkiva-appearance='paper'] .side-bar:not(.side-bar--overlay)")
    ).toContain('border-right-color: rgb(32 34 38 / 8%);')
    expect(
      extractRule(sideBarVue, ":root[data-inkiva-appearance='dark'] .side-bar:not(.side-bar--overlay)")
    ).toContain('border-right-color: rgb(255 255 255 / 7%);')

    // Verify Vue SFC scoped compilation keeps `.side-bar[data-v-...]:not(.side-bar--overlay)` intact
    // (using `:global(:root[...]) .side-bar` drops the subject selector).
    const { descriptor } = parse(sideBarVue)
    const scopedStyle = descriptor.styles.find((style) => style.scoped)
    expect(scopedStyle).toBeDefined()
    const compiled = compileStyle({
      source: scopedStyle!.content,
      filename: 'sideBar/index.vue',
      id: 'data-v-sidebar-test',
      scoped: true
    })
    expect(compiled.errors).toEqual([])
    expect(compiled.code).toMatch(
      /:root\[data-inkiva-appearance='paper'\] \.side-bar\[data-v-sidebar-test\]:not\(\.side-bar--overlay\)\s*\{\s*border-right-color:\s*rgb\(32 34 38 \/ 8%\);/
    )
    expect(compiled.code).toMatch(
      /:root\[data-inkiva-appearance='dark'\] \.side-bar\[data-v-sidebar-test\]:not\(\.side-bar--overlay\)\s*\{\s*border-right-color:\s*rgb\(255 255 255 \/ 7%\);/
    )

    // dark.theme.css must not clobber the scoped hairline with `!important`.
    expect(extractRule(darkThemeCss, '.side-bar')).not.toContain('!important')

    const overlayRule = extractRule(sideBarVue, '.side-bar--overlay')
    expect(overlayRule).toContain('border-right: 1px solid var(--border-subtle);')
    expect(overlayRule).toContain('box-shadow: 4px 0 20px rgb(15 23 42 / 14%);')
  })
})
