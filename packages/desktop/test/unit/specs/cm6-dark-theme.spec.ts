import { readFileSync } from 'node:fs'
import { dirname, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { afterEach, describe, expect, it, vi } from 'vitest'

vi.mock('ced', () => ({
  default: () => 'UTF-8'
}))

vi.mock('electron-log', () => ({
  default: { error: vi.fn(), warn: vi.fn(), info: vi.fn() }
}))

import codeMirror, { type Cm6EditorAdapter } from '@/codeMirror'

const here = dirname(fileURLToPath(import.meta.url))
const desktopRoot = resolve(here, '../../..')
const rendererRoot = resolve(desktopRoot, 'src/renderer/src')

const readRenderer = (relPath: string): string =>
  readFileSync(resolve(rendererRoot, relPath), 'utf8').replace(/\r\n/g, '\n')

const readDesktop = (relPath: string): string =>
  readFileSync(resolve(desktopRoot, relPath), 'utf8').replace(/\r\n/g, '\n')

describe('PR 1A: Shared CM6 Dark/Paper/Light theme (cmInkivaTheme) & split source pane polish', () => {
  const activeAdapters: Cm6EditorAdapter[] = []
  const containers: HTMLElement[] = []

  afterEach(() => {
    for (const adapter of activeAdapters.splice(0)) {
      adapter.destroy()
    }
    for (const container of containers.splice(0)) {
      container.remove()
    }
  })

  it('exports cmInkivaTheme bound to semantic Inkiva CSS tokens with zero hardcoded light #fff/#f5f5f5 backgrounds', async() => {
    const mod = await import('@/util/cmInkivaTheme')
    expect(mod.cmInkivaTheme).toBeDefined()

    const src = readRenderer('util/cmInkivaTheme.ts')
    expect(src).toContain('EditorView.theme')
    expect(src).toContain('.cm-gutters')
    expect(src).toContain('.cm-content')
    expect(src).toContain('.cm-cursor')
    expect(src).toContain('.cm-selectionBackground')
    expect(src).toContain('.cm-activeLine')
    expect(src).toContain('.cm-panels')
    expect(src).toContain('var(--surface-gutter')
    expect(src).toContain('var(--surface-editor')
    expect(src).toContain('var(--text-primary')
    expect(src).toContain('var(--markdown-selection')
    expect(src).toContain('var(--source-syntax-heading')
    expect(src).not.toMatch(/#f5f5f5|#ffffff|#fff\b/i)
  })

  it('mounts CM6 adapter with cmInkivaTheme inside a split-source-code-container without relying on .source-code wrapper', () => {
    const container = document.createElement('div')
    container.className = 'split-source-code-container'
    document.body.appendChild(container)
    containers.push(container)

    const adapter = codeMirror(container, {
      value: '# Heading\n\n*italic* and [link](https://inkiva.net)',
      mode: 'markdown',
      lineNumbers: true
    })
    activeAdapters.push(adapter)

    const cmIndexSrc = readRenderer('codeMirror/index.ts')
    expect(cmIndexSrc).toContain('cmInkivaTheme')

    const splitPaneVue = readRenderer('components/editorWithTabs/SplitSourcePane.vue')
    expect(splitPaneVue).toContain('var(--surface-editor')
    expect(splitPaneVue).toContain('var(--text-primary')
    expect(splitPaneVue).toContain('var(--font-family-mono')
    expect(splitPaneVue).not.toContain('var(--editorBgColor)')
    expect(splitPaneVue).not.toContain('var(--editorColor)')
  })

  it('scopes sourceCode.vue styles to prevent global CM6 style leakage and strips (CM6) from split.sourceBadge', () => {
    const sourceCodeVue = readRenderer('components/editorWithTabs/sourceCode.vue')
    expect(sourceCodeVue).toContain('<style scoped>')
    expect(sourceCodeVue).toContain('var(--editorBottomOverscrollPadding, 45vh)')
    expect(sourceCodeVue).not.toMatch(/\n<style>\s*\n\.source-code/)

    const zhCn = JSON.parse(readDesktop('static/locales/zh-CN.json')) as { split: { sourceBadge: string } }
    const en = JSON.parse(readDesktop('static/locales/en.json')) as { split: { sourceBadge: string } }
    expect(zhCn.split.sourceBadge).toBe('源码')
    expect(en.split.sourceBadge).toBe('Source')
  })
})
