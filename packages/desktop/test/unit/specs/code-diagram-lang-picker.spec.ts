import fs from 'node:fs'
import path from 'node:path'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import {
  attachInkivayaCodeHighlight,
  type InkivayaCodeHighlightHandle
} from '@/editor/inkivayaCodeHighlight'
import {
  attachInkivayaDiagramTools,
  type InkivayaDiagramToolsHandle
} from '@/editor/inkivayaDiagramTools'
import {
  filterLanguageOptions,
  findLanguageEntry,
  getDiagramLanguageEntries,
  readRecentLanguages,
  recordRecentLanguage,
  CODE_LANGUAGE_ENTRIES
} from '@/editor/codeLanguageCatalog'
import {
  getRegisteredDiagramLanguages,
  registerDiagramLanguage
} from '@/editor/plugins/builtin/diagramNodeViewPlugin'

const DESKTOP_ROOT = path.resolve(__dirname, '../../..')
const BLOCK_SYNTAX_CSS = path.join(DESKTOP_ROOT, 'src/renderer/src/assets/styles/blockSyntax.css')
const PDF_TS = path.join(DESKTOP_ROOT, 'src/renderer/src/util/pdf.ts')

const makeFencedCodeBlock = (lang: string, body: string, idx = 0): HTMLElement => {
  const pre = document.createElement('pre')
  pre.className = 'mu-code-block mu-fenced-code'
  pre.setAttribute('data-block-index', String(idx))
  if (lang) {
    pre.setAttribute('data-code-lang', lang)
  }
  const langSpan = document.createElement('span')
  langSpan.className = 'mu-language-input'
  langSpan.setAttribute('data-code-lang-input', 'true')
  langSpan.textContent = lang
  const code = document.createElement('code')
  code.className = 'mu-code'
  const bodySpan = document.createElement('span')
  bodySpan.className = 'mu-codeblock-content'
  bodySpan.setAttribute('data-code-body', 'true')
  bodySpan.textContent = body
  code.appendChild(bodySpan)
  pre.append(langSpan, code)
  return pre
}

describe('code & diagram language picker', () => {
  let codeHandle: InkivayaCodeHighlightHandle | null = null
  let diagramHandle: InkivayaDiagramToolsHandle | null = null

  beforeEach(() => {
    localStorage.clear()
  })

  afterEach(() => {
    codeHandle?.dispose()
    codeHandle = null
    diagramHandle?.dispose()
    diagramHandle = null
    document.body.innerHTML = ''
    document.getElementById('inkivaya-code-highlight-style')?.remove()
    document.getElementById('inkivaya-code-picker-style')?.remove()
    document.getElementById('inkivaya-diagram-tools-style')?.remove()
    vi.restoreAllMocks()
  })

  it('dynamically reads diagram languages from diagramNodeViewPlugin registry', () => {
    const initial = getRegisteredDiagramLanguages()
    expect(initial).toContain('mermaid')
    expect(initial).toContain('plantuml')

    const dispose = registerDiagramLanguage('d2')
    try {
      expect(getRegisteredDiagramLanguages()).toContain('d2')
      expect(getDiagramLanguageEntries().some((entry) => entry.id === 'd2')).toBe(true)
    } finally {
      dispose()
    }
    expect(getRegisteredDiagramLanguages()).not.toContain('d2')
  })

  it('deduplicates graphviz/dot aliases in diagram language entries while keeping both registered', () => {
    expect(getRegisteredDiagramLanguages()).toContain('dot')
    expect(getRegisteredDiagramLanguages()).toContain('graphviz')
    const dotEntries = getDiagramLanguageEntries().filter(
      (entry) => entry.displayAlias === 'dot' || entry.id === 'dot' || entry.id === 'graphviz'
    )
    expect(dotEntries).toHaveLength(1)
    expect(dotEntries[0].id).toBe('dot')
    expect(dotEntries[0].aliases).toContain('graphviz')
    expect(findLanguageEntry('graphviz')?.id).toBe('dot')
    const filtered = filterLanguageOptions('graphviz', [])
    expect(filtered.diagrams.map((entry) => entry.id)).toEqual(['dot'])
  })

  it('filters 21 Prism languages + diagrams by alias/label/Chinese and caps recent languages at 3', () => {
    expect(CODE_LANGUAGE_ENTRIES).toHaveLength(21)

    expect(readRecentLanguages()).toEqual([])
    const emptyRecent = filterLanguageOptions('', readRecentLanguages())
    expect(emptyRecent.recent).toEqual([])

    recordRecentLanguage('typescript')
    recordRecentLanguage('python')
    recordRecentLanguage('mermaid')
    recordRecentLanguage('rust')
    expect(readRecentLanguages()).toEqual(['rust', 'mermaid', 'python'])

    const byAlias = filterLanguageOptions('yml', [])
    expect(byAlias.languages.some((e) => e.id === 'yaml')).toBe(true)

    const byChinese = filterLanguageOptions('图', [])
    expect(byChinese.diagrams.some((e) => e.id === 'mermaid')).toBe(true)
    expect(byChinese.diagrams.some((e) => e.id === 'plantuml')).toBe(true)

    const custom = filterLanguageOptions('glsl', [])
    expect(custom.diagrams).toEqual([])
    expect(custom.languages).toEqual([])
    expect(custom.customCandidate).toBe('glsl')

    const invalidCustom = filterLanguageOptions('foo bar`', [])
    expect(invalidCustom.customCandidate).toBeNull()
  })

  it('eliminates negative top: -1.8em floating .mu-language-input and hides picker chrome in PDF export', () => {
    const css = fs.readFileSync(BLOCK_SYNTAX_CSS, 'utf8')
    expect(css).not.toMatch(/\.mu-language-input[^{]*\{[^}]*top:\s*-1\.8em/)

    const pdfSource = fs.readFileSync(PDF_TS, 'utf8')
    expect(pdfSource).toContain('.markdown-body .mu-code-header')
    expect(pdfSource).toContain('.markdown-body .mu-lang-popover')
  })

  it('mounts 34px in-block .mu-code-header without legacy .mu-code-lang-badge and supports empty + read-only states', () => {
    const container = document.createElement('div')
    container.className = 'editor-component'
    container.setAttribute('data-inkiva-kernel', 'inkivaya')
    const tsBlock = makeFencedCodeBlock('typescript', 'const a = 1', 0)
    const emptyBlock = makeFencedCodeBlock('', 'plain text', 1)
    container.append(tsBlock, emptyBlock)
    document.body.appendChild(container)

    let readOnly = false
    codeHandle = attachInkivayaCodeHighlight({
      container,
      isReadOnly: () => readOnly
    })

    const tsHeader = tsBlock.querySelector(':scope > .mu-code-header')
    expect(tsHeader).not.toBeNull()
    expect(tsBlock.firstElementChild).toBe(tsHeader)
    expect(tsBlock.querySelector('.mu-code-lang-badge')).toBeNull()

    const tsTrigger = tsHeader?.querySelector('.mu-lang-trigger') as HTMLButtonElement | null
    expect(tsTrigger?.textContent).toContain('typescript')
    expect(tsTrigger?.classList.contains('is-empty')).toBe(false)

    const emptyTrigger = emptyBlock.querySelector('.mu-lang-trigger') as HTMLButtonElement | null
    expect(emptyTrigger?.classList.contains('is-empty')).toBe(true)
    expect(emptyTrigger?.textContent).toContain('选择语言')

    // Read-only disables trigger and hides chevron
    readOnly = true
    codeHandle.refresh()
    expect(tsTrigger?.disabled).toBe(true)
    expect(tsTrigger?.getAttribute('data-readonly')).toBe('true')
    tsTrigger?.click()
    expect(document.querySelector('.mu-lang-popover')).toBeNull()
  })

  it('opens searchable .mu-lang-popover on click (Path B), handles keyboard navigation, clears language, and flips upward near viewport bottom', () => {
    const container = document.createElement('div')
    container.className = 'editor-component'
    container.setAttribute('data-inkiva-kernel', 'inkivaya')
    const block = makeFencedCodeBlock('javascript', 'console.log(1)', 2)
    container.appendChild(block)
    document.body.appendChild(container)

    const setLang = vi.fn((_idx: number, nextLang: string) => {
      if (nextLang) block.setAttribute('data-code-lang', nextLang)
      else block.removeAttribute('data-code-lang')
      return true
    })

    codeHandle = attachInkivayaCodeHighlight({
      container,
      isReadOnly: () => false,
      onSetCodeBlockLanguage: setLang
    })

    const trigger = block.querySelector('.mu-lang-trigger') as HTMLButtonElement
    trigger.getBoundingClientRect = () =>
      ({
        top: 680,
        bottom: 704,
        left: 40,
        right: 140,
        width: 100,
        height: 24,
        x: 40,
        y: 680,
        toJSON: () => ({})
      }) as DOMRect
    Object.defineProperty(window, 'innerHeight', { value: 720, configurable: true })

    trigger.click()
    const popover = document.querySelector('.mu-lang-popover.is-open') as HTMLElement | null
    expect(popover).not.toBeNull()
    expect(popover?.getAttribute('data-placement')).toBe('top')
    const groupLabels = Array.from(popover!.querySelectorAll('.mu-lang-group-label')).map((el) => el.textContent)
    expect(groupLabels).toContain('常用语言')
    expect(groupLabels.some((label) => (label ?? '').includes('·'))).toBe(false)

    const search = popover?.querySelector('.mu-lang-search') as HTMLInputElement
    expect(document.activeElement).toBe(search)

    // Filter by alias 'ts' and confirm with Enter
    search.value = 'ts'
    search.dispatchEvent(new Event('input', { bubbles: true }))
    search.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true, cancelable: true }))

    expect(setLang).toHaveBeenCalledWith(2, 'typescript')
    expect(block.getAttribute('data-code-lang')).toBe('typescript')
    expect(readRecentLanguages()[0]).toBe('typescript')
    expect(document.querySelector('.mu-lang-popover.is-open')).toBeNull()

    // Re-open and clear to plain text
    trigger.click()
    const popover2 = document.querySelector('.mu-lang-popover.is-open') as HTMLElement
    const clearBtn = popover2.querySelector('[data-opt-id=""]') as HTMLButtonElement | null
    expect(clearBtn).not.toBeNull()
    clearBtn?.click()
    expect(setLang).toHaveBeenCalledWith(2, '')
    expect(block.querySelector('.mu-lang-trigger')?.classList.contains('is-empty')).toBe(true)
  })

  it('Path A: Enter with empty query and no arrow navigation does NOT auto-select first item; typing or arrow+Enter confirms and focuses body', () => {
    const container = document.createElement('div')
    container.className = 'editor-component'
    container.setAttribute('data-inkiva-kernel', 'inkivaya')
    const block = makeFencedCodeBlock('', '', 0)
    container.appendChild(block)
    document.body.appendChild(container)

    const setLang = vi.fn(() => true)
    const focusBody = vi.fn()
    codeHandle = attachInkivayaCodeHighlight({
      container,
      isReadOnly: () => false,
      onSetCodeBlockLanguage: setLang,
      onFocusCodeBlockBody: focusBody
    })

    const api = codeHandle as unknown as {
      openFenceAutocomplete: (blockEl: HTMLElement, query: string) => void
      handleFenceAutocompleteKeyDown: (ev: KeyboardEvent) => boolean
    }
    expect(typeof api.openFenceAutocomplete).toBe('function')

    // Case 1: bare Enter after typing ``` must NOT pick the first option (mermaid)
    api.openFenceAutocomplete(block, '')
    expect(document.querySelector('.mu-lang-popover.is-open')).not.toBeNull()
    const bareEnter = new KeyboardEvent('keydown', { key: 'Enter', bubbles: true, cancelable: true })
    const handledBare = api.handleFenceAutocompleteKeyDown(bareEnter)
    expect(handledBare).toBe(false)
    expect(setLang).not.toHaveBeenCalled()
    expect(document.querySelector('.mu-lang-popover.is-open')).toBeNull()

    // Case 2: typing 'mer' + Enter confirms mermaid and focuses body
    api.openFenceAutocomplete(block, 'mer')
    const filteredEnter = new KeyboardEvent('keydown', { key: 'Enter', bubbles: true, cancelable: true })
    expect(api.handleFenceAutocompleteKeyDown(filteredEnter)).toBe(true)
    expect(setLang).toHaveBeenCalledWith(0, 'mermaid')
    expect(focusBody).toHaveBeenCalledWith(0)

    // Case 3: Escape only closes popover
    api.openFenceAutocomplete(block, 'py')
    const esc = new KeyboardEvent('keydown', { key: 'Escape', bubbles: true, cancelable: true })
    expect(api.handleFenceAutocompleteKeyDown(esc)).toBe(true)
    expect(esc.defaultPrevented).toBe(true)
    expect(document.querySelector('.mu-lang-popover.is-open')).toBeNull()
  })

  it('Path A: exact alias + Enter preserves literal alias, while prefix fuzzy Enter, Tab, and navigated Enter apply canonical id', () => {
    const container = document.createElement('div')
    container.className = 'editor-component'
    container.setAttribute('data-inkiva-kernel', 'inkivaya')
    const block = makeFencedCodeBlock('', '', 0)
    container.appendChild(block)
    document.body.appendChild(container)

    const setLang = vi.fn(() => true)
    const focusBody = vi.fn()
    codeHandle = attachInkivayaCodeHighlight({
      container,
      isReadOnly: () => false,
      onSetCodeBlockLanguage: setLang,
      onFocusCodeBlockBody: focusBody
    })

    const api = codeHandle as unknown as {
      openFenceAutocomplete: (blockEl: HTMLElement, query: string) => void
      handleFenceAutocompleteKeyDown: (ev: KeyboardEvent) => boolean
    }

    // 1. Exact alias 'js' + Enter (no arrow navigation) preserves literal 'js' and records canonical recent
    api.openFenceAutocomplete(block, 'js')
    const jsEnter = new KeyboardEvent('keydown', { key: 'Enter', bubbles: true, cancelable: true })
    expect(api.handleFenceAutocompleteKeyDown(jsEnter)).toBe(true)
    expect(setLang).toHaveBeenLastCalledWith(0, 'js')
    expect(focusBody).toHaveBeenLastCalledWith(0)
    expect(readRecentLanguages()[0]).toBe('javascript')

    // 2. Prefix fuzzy 'mer' + Enter completes to canonical 'mermaid'
    api.openFenceAutocomplete(block, 'mer')
    const merEnter = new KeyboardEvent('keydown', { key: 'Enter', bubbles: true, cancelable: true })
    expect(api.handleFenceAutocompleteKeyDown(merEnter)).toBe(true)
    expect(setLang).toHaveBeenLastCalledWith(0, 'mermaid')

    // 3. Exact alias 'js' + Tab completes to canonical 'javascript'
    api.openFenceAutocomplete(block, 'js')
    const jsTab = new KeyboardEvent('keydown', { key: 'Tab', bubbles: true, cancelable: true })
    expect(api.handleFenceAutocompleteKeyDown(jsTab)).toBe(true)
    expect(setLang).toHaveBeenLastCalledWith(0, 'javascript')

    // 4. User navigated with arrow keys on 'js' + Enter completes to canonical 'javascript'
    api.openFenceAutocomplete(block, 'js')
    expect(api.handleFenceAutocompleteKeyDown(new KeyboardEvent('keydown', { key: 'ArrowDown', bubbles: true, cancelable: true }))).toBe(true)
    expect(api.handleFenceAutocompleteKeyDown(new KeyboardEvent('keydown', { key: 'ArrowUp', bubbles: true, cancelable: true }))).toBe(true)
    const navEnter = new KeyboardEvent('keydown', { key: 'Enter', bubbles: true, cancelable: true })
    expect(api.handleFenceAutocompleteKeyDown(navEnter)).toBe(true)
    expect(setLang).toHaveBeenLastCalledWith(0, 'javascript')
  })

  it('switches bidirectionally between regular code block and diagram while preserving edit mode, Esc layering, and source code', async() => {
    const container = document.createElement('div')
    container.className = 'editor-component'
    container.setAttribute('data-inkiva-kernel', 'inkivaya')
    const block = makeFencedCodeBlock('typescript', 'graph TD\nA --> B', 0)
    container.appendChild(block)
    document.body.appendChild(container)

    diagramHandle = attachInkivayaDiagramTools({
      container,
      getPlantumlServer: () => 'https://www.plantuml.com/plantuml',
      getMermaidTheme: () => 'default',
      renderMermaid: async() =>
        '<svg xmlns="http://www.w3.org/2000/svg" width="100" height="60"><rect width="100" height="60"/></svg>'
    })

    const setLang = vi.fn((_idx: number, nextLang: string) => {
      if (nextLang) block.setAttribute('data-code-lang', nextLang)
      else block.removeAttribute('data-code-lang')
      return true
    })

    codeHandle = attachInkivayaCodeHighlight({
      container,
      isReadOnly: () => false,
      onSetCodeBlockLanguage: setLang,
      onLanguageChanged: (el, nextLang, prevLang) => {
        diagramHandle?.handleLanguageChanged?.(el, nextLang, prevLang)
      },
      onExitDiagramEdit: (el) => {
        diagramHandle?.exitEditMode?.(el)
      }
    })

    // Code -> Mermaid: stays in editing mode and mounts preview dock
    const trigger = block.querySelector('.mu-lang-trigger') as HTMLButtonElement
    trigger.click()
    const popover = document.querySelector('.mu-lang-popover.is-open') as HTMLElement
    const mermaidOpt = popover.querySelector('[data-opt-id="mermaid"]') as HTMLButtonElement
    mermaidOpt.click()

    await vi.waitFor(() => {
      expect(block.querySelector('.mu-diagram-preview svg')).not.toBeNull()
    })
    expect(block.classList.contains('mu-diagram-editing')).toBe(true)
    expect(block.classList.contains('mu-diagram-preview-only')).toBe(false)
    expect(block.querySelector('.mu-diagram-mode-pill')).not.toBeNull()
    expect(block.querySelector('.mu-diagram-done-btn')).not.toBeNull()

    // Esc #1 closes popover only (keeps editing mode)
    trigger.click()
    expect(document.querySelector('.mu-lang-popover.is-open')).not.toBeNull()
    const search = document.querySelector('.mu-lang-search') as HTMLInputElement
    search.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true, cancelable: true }))
    expect(document.querySelector('.mu-lang-popover.is-open')).toBeNull()
    expect(block.classList.contains('mu-diagram-editing')).toBe(true)

    // Esc #2 exits diagram edit mode
    container.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true, cancelable: true }))
    expect(block.classList.contains('mu-diagram-editing')).toBe(false)
    expect(block.classList.contains('mu-diagram-preview-only')).toBe(true)

    // Re-enter edit mode and switch Mermaid -> TypeScript: removes diagram preview & restores highlight
    diagramHandle.enterEditMode?.(block)
    expect(block.classList.contains('mu-diagram-editing')).toBe(true)
    trigger.click()
    const popover2 = document.querySelector('.mu-lang-popover.is-open') as HTMLElement
    const tsOpt = popover2.querySelector('[data-opt-id="typescript"]') as HTMLButtonElement
    tsOpt.click()

    await vi.waitFor(() => {
      expect(block.classList.contains('mu-diagram-block')).toBe(false)
      expect(block.querySelector('.mu-diagram-preview')).toBeNull()
      expect(block.querySelector('.mu-diagram-container')).toBeNull()
    })
    expect(block.querySelector('[data-code-body="true"]')?.textContent).toBe('graph TD\nA --> B')
    expect(block.querySelector('.mu-diagram-mode-pill')).toBeNull()
  })
})
