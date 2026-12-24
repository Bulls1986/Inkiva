import {
  filterLanguageOptions,
  findLanguageEntry,
  readRecentLanguages,
  recordRecentLanguage,
  sanitizeCustomLanguage,
  type CodeLanguageEntry
} from './codeLanguageCatalog'

const PICKER_STYLE_ELEMENT_ID = 'inkivaya-code-picker-style'
const SVG_NS = 'http://www.w3.org/2000/svg'
const POPOVER_WIDTH_PX = 256
const POPOVER_ESTIMATED_HEIGHT_PX = 310
const VIEWPORT_MARGIN_PX = 12

export interface CodeLanguagePickerOptions {
  readonly doc: Document
  readonly container: HTMLElement
  readonly isReadOnly?: () => boolean
  readonly getLocale?: () => string
  readonly onSelectLanguage: (blockEl: HTMLElement, langId: string, mode: 'path-a' | 'path-b') => void
}

export interface CodeLanguagePickerController {
  readonly openForTrigger: (blockEl: HTMLElement, triggerEl: HTMLElement) => void
  readonly openFenceAutocomplete: (blockEl: HTMLElement, query: string) => void
  readonly handleFenceAutocompleteKeyDown: (ev: KeyboardEvent) => boolean
  readonly close: (restoreFocus?: boolean) => void
  readonly isOpen: () => boolean
  readonly isOpenForBlock: (blockEl: HTMLElement) => boolean
  readonly updateTriggerAppearance: (
    triggerEl: HTMLButtonElement,
    rawLang: string,
    readOnly: boolean
  ) => void
  readonly createCodeKindIcon: (isDiagram: boolean) => SVGSVGElement
  readonly createChevronIcon: () => SVGSVGElement
  readonly createCopyIcon: () => SVGSVGElement
  readonly dispose: () => void
}

interface PopoverOptionItem {
  readonly id: string
  readonly isCustom: boolean
  readonly entry?: CodeLanguageEntry
}

export function ensureCodePickerStyles(doc: Document): void {
  if (doc.getElementById(PICKER_STYLE_ELEMENT_ID)) return
  const head = doc.head ?? doc.documentElement
  if (!head) return
  const style = doc.createElement('style')
  style.id = PICKER_STYLE_ELEMENT_ID
  style.textContent = [
    /* In-block 34px lightweight header (replaces floating top: -1.8em .mu-language-input) */
    '.editor-component[data-inkiva-kernel="inkivaya"] .mu-fenced-code > .mu-code-header {',
    '  display: flex;',
    '  align-items: center;',
    '  justify-content: space-between;',
    '  gap: 8px;',
    '  height: 34px;',
    '  padding: 0 8px 0 10px;',
    '  background: var(--surface-subtle, var(--surface-chrome));',
    '  border-bottom: 1px solid var(--border-subtle);',
    '  border-radius: calc(var(--radius-lg, 8px) - 1px) calc(var(--radius-lg, 8px) - 1px) 0 0;',
    '  user-select: none;',
    '  font-family: var(--font-family-ui);',
    '}',
    '.editor-component[data-inkiva-kernel="inkivaya"] .mu-fenced-code.mu-diagram-preview-only:not(.mu-diagram-editing) > .mu-code-header {',
    '  display: none !important;',
    '}',
    '.editor-component[data-inkiva-kernel="inkivaya"] .mu-fenced-code > .mu-code-header .mu-code-header-left,',
    '.editor-component[data-inkiva-kernel="inkivaya"] .mu-fenced-code > .mu-code-header .mu-code-header-right {',
    '  display: flex;',
    '  align-items: center;',
    '  gap: 6px;',
    '  min-width: 0;',
    '}',
    '.editor-component[data-inkiva-kernel="inkivaya"] .mu-fenced-code > .mu-code-header .mu-lang-trigger {',
    '  display: inline-flex;',
    '  align-items: center;',
    '  gap: 5px;',
    '  height: 24px;',
    '  padding: 0 7px;',
    '  border: 1px solid transparent;',
    '  border-radius: var(--radius-sm, 4px);',
    '  background: transparent;',
    '  color: var(--text-primary);',
    '  font-family: var(--font-family-mono, monospace);',
    '  font-size: 12px;',
    '  font-weight: 500;',
    '  cursor: pointer;',
    '  transition: background var(--motion-fast, 120ms) ease, border-color var(--motion-fast, 120ms) ease, color var(--motion-fast, 120ms) ease;',
    '}',
    '.editor-component[data-inkiva-kernel="inkivaya"] .mu-fenced-code > .mu-code-header .mu-lang-trigger:hover:not(:disabled) {',
    '  background: var(--surface-hover);',
    '  border-color: var(--border-subtle);',
    '}',
    '.editor-component[data-inkiva-kernel="inkivaya"] .mu-fenced-code > .mu-code-header .mu-lang-trigger[aria-expanded="true"] {',
    '  background: var(--color-accent-soft);',
    '  border-color: var(--color-accent-focus);',
    '  color: var(--color-accent-text);',
    '}',
    '.editor-component[data-inkiva-kernel="inkivaya"] .mu-fenced-code > .mu-code-header .mu-lang-trigger:focus-visible {',
    '  outline: none;',
    '  box-shadow: var(--focus-ring);',
    '}',
    '.editor-component[data-inkiva-kernel="inkivaya"] .mu-fenced-code > .mu-code-header .mu-lang-trigger.is-empty {',
    '  font-family: var(--font-family-ui);',
    '  color: var(--text-tertiary);',
    '  font-weight: 400;',
    '}',
    '.editor-component[data-inkiva-kernel="inkivaya"] .mu-fenced-code > .mu-code-header .mu-lang-trigger.is-empty:hover:not(:disabled) {',
    '  color: var(--text-secondary);',
    '}',
    '.editor-component[data-inkiva-kernel="inkivaya"] .mu-fenced-code > .mu-code-header .mu-lang-trigger[data-readonly="true"],',
    '.editor-component[data-inkiva-kernel="inkivaya"] .mu-fenced-code > .mu-code-header .mu-lang-trigger:disabled {',
    '  cursor: default;',
    '  opacity: 0.85;',
    '}',
    '.editor-component[data-inkiva-kernel="inkivaya"] .mu-fenced-code > .mu-code-header .mu-lang-trigger[data-readonly="true"] .ico-chevron {',
    '  display: none;',
    '}',
    '.editor-component[data-inkiva-kernel="inkivaya"] .mu-fenced-code > .mu-code-header .mu-lang-trigger .ico-kind {',
    '  width: 13px;',
    '  height: 13px;',
    '  flex-shrink: 0;',
    '  color: var(--text-tertiary);',
    '}',
    '.editor-component[data-inkiva-kernel="inkivaya"] .mu-fenced-code > .mu-code-header .mu-lang-trigger.is-diagram .ico-kind {',
    '  color: var(--color-important);',
    '}',
    '.editor-component[data-inkiva-kernel="inkivaya"] .mu-fenced-code > .mu-code-header .mu-lang-trigger[aria-expanded="true"] .ico-kind {',
    '  color: var(--color-accent-text);',
    '}',
    '.editor-component[data-inkiva-kernel="inkivaya"] .mu-fenced-code > .mu-code-header .mu-lang-trigger .ico-chevron {',
    '  width: 12px;',
    '  height: 12px;',
    '  color: var(--text-tertiary);',
    '  transition: transform var(--motion-fast, 120ms) ease;',
    '}',
    '.editor-component[data-inkiva-kernel="inkivaya"] .mu-fenced-code > .mu-code-header .mu-lang-trigger[aria-expanded="true"] .ico-chevron {',
    '  transform: rotate(180deg);',
    '  color: var(--color-accent-text);',
    '}',
    '.editor-component[data-inkiva-kernel="inkivaya"] .mu-fenced-code > .mu-code-header .mu-diagram-mode-pill {',
    '  font-size: 11px;',
    '  font-weight: 500;',
    '  line-height: 1.5;',
    '  color: var(--color-important);',
    '  background: var(--color-important-soft);',
    '  padding: 1px 7px;',
    '  border-radius: 999px;',
    '  white-space: nowrap;',
    '}',
    '.editor-component[data-inkiva-kernel="inkivaya"] .mu-fenced-code > .mu-code-header .mu-code-copy,',
    '.editor-component[data-inkiva-kernel="inkivaya"] .mu-fenced-code > .mu-code-header .mu-diagram-done-btn {',
    '  display: inline-flex;',
    '  align-items: center;',
    '  gap: 4px;',
    '  width: auto;',
    '  height: 24px;',
    '  padding: 0 7px;',
    '  border: 0;',
    '  border-radius: var(--radius-sm, 4px);',
    '  background: transparent;',
    '  color: var(--text-secondary);',
    '  font-family: var(--font-family-ui);',
    '  font-size: 11.5px;',
    '  font-weight: 500;',
    '  line-height: 1;',
    '  white-space: nowrap;',
    '  cursor: pointer;',
    '  transition: background var(--motion-fast, 120ms) ease, color var(--motion-fast, 120ms) ease;',
    '}',
    '.editor-component[data-inkiva-kernel="inkivaya"] .mu-fenced-code > .mu-code-header .mu-code-copy .mu-code-copy-label {',
    '  display: inline;',
    '}',
    '.editor-component[data-inkiva-kernel="inkivaya"] .mu-fenced-code > .mu-code-header .mu-code-copy svg {',
    '  width: 13px;',
    '  height: 13px;',
    '}',
    '.editor-component[data-inkiva-kernel="inkivaya"] .mu-fenced-code > .mu-code-header .mu-code-copy:hover,',
    '.editor-component[data-inkiva-kernel="inkivaya"] .mu-fenced-code > .mu-code-header .mu-diagram-done-btn:hover {',
    '  background: var(--surface-hover);',
    '  color: var(--text-primary);',
    '}',
    '.editor-component[data-inkiva-kernel="inkivaya"] .mu-fenced-code > .mu-code-header .mu-code-copy.is-copied {',
    '  color: var(--color-success-text);',
    '}',
    '.editor-component[data-inkiva-kernel="inkivaya"] .mu-fenced-code > .mu-code-header .mu-diagram-done-btn {',
    '  color: var(--color-accent-text);',
    '  background: var(--color-accent-soft);',
    '}',
    '.editor-component[data-inkiva-kernel="inkivaya"] .mu-fenced-code > .mu-code-header .mu-diagram-done-btn:hover {',
    '  background: var(--color-accent-selected);',
    '  color: var(--color-accent-text);',
    '}',
    /* Keep legacy .mu-language-input visually hidden when .mu-code-header is present */
    '.editor-component[data-inkiva-kernel="inkivaya"] .mu-fenced-code:has(> .mu-code-header) > .mu-language-input {',
    '  position: absolute !important;',
    '  width: 1px !important;',
    '  height: 1px !important;',
    '  min-width: 0 !important;',
    '  overflow: hidden !important;',
    '  clip: rect(0 0 0 0) !important;',
    '  opacity: 0 !important;',
    '  pointer-events: none !important;',
    '  top: 0 !important;',
    '  left: 0 !important;',
    '}',
    /* Suppress legacy floating ``` pseudo-elements above/below Inkivaya fenced blocks */
    '.editor-component[data-inkiva-kernel="inkivaya"] pre.mu-active.mu-fenced-code::before,',
    '.editor-component[data-inkiva-kernel="inkivaya"] pre.mu-active.mu-fenced-code::after {',
    '  content: none !important;',
    '  display: none !important;',
    '}',
    /* Popover */
    '.mu-lang-popover {',
    '  position: fixed;',
    '  z-index: 10000;',
    `  width: ${POPOVER_WIDTH_PX}px;`,
    '  background: var(--surface-elevated);',
    '  border: 1px solid var(--border-default);',
    '  border-radius: var(--radius-lg, 8px);',
    '  box-shadow: var(--elevation-floating);',
    '  display: none;',
    '  flex-direction: column;',
    '  overflow: hidden;',
    '  font-family: var(--font-family-ui);',
    '  color: var(--text-primary);',
    '}',
    '.mu-lang-popover.is-open {',
    '  display: flex;',
    '}',
    '.mu-lang-search-wrap {',
    '  display: flex;',
    '  align-items: center;',
    '  gap: 6px;',
    '  padding: 8px 10px;',
    '  border-bottom: 1px solid var(--border-subtle);',
    '}',
    '.mu-lang-search-wrap svg {',
    '  width: 13px;',
    '  height: 13px;',
    '  color: var(--text-tertiary);',
    '  flex-shrink: 0;',
    '}',
    '.mu-lang-search {',
    '  width: 100%;',
    '  border: 0;',
    '  background: transparent;',
    '  color: var(--text-primary);',
    '  font-family: var(--font-family-ui);',
    '  font-size: 12.5px;',
    '  outline: none;',
    '}',
    '.mu-lang-search::placeholder {',
    '  color: var(--text-tertiary);',
    '}',
    '.mu-lang-list {',
    '  max-height: 236px;',
    '  overflow-y: auto;',
    '  padding: 6px;',
    '}',
    '.mu-lang-group-label {',
    '  padding: 6px 8px 4px;',
    '  font-size: 10.5px;',
    '  font-weight: 600;',
    '  letter-spacing: 0.05em;',
    '  text-transform: uppercase;',
    '  color: var(--text-tertiary);',
    '}',
    '.mu-lang-option {',
    '  width: 100%;',
    '  display: flex;',
    '  align-items: center;',
    '  justify-content: space-between;',
    '  gap: 8px;',
    '  height: 30px;',
    '  padding: 0 8px;',
    '  border: 0;',
    '  border-radius: var(--radius-sm, 4px);',
    '  background: transparent;',
    '  color: var(--text-primary);',
    '  font-family: var(--font-family-ui);',
    '  font-size: 12.5px;',
    '  cursor: pointer;',
    '  text-align: left;',
    '}',
    '.mu-lang-option-left {',
    '  display: flex;',
    '  align-items: center;',
    '  gap: 7px;',
    '  min-width: 0;',
    '}',
    '.mu-lang-dot {',
    '  width: 7px;',
    '  height: 7px;',
    '  border-radius: 50%;',
    '  flex-shrink: 0;',
    '}',
    '.mu-lang-alias {',
    '  font-family: var(--font-family-mono, monospace);',
    '  font-size: 11px;',
    '  color: var(--text-tertiary);',
    '}',
    '.mu-lang-option:hover,',
    '.mu-lang-option.is-kbd-active {',
    '  background: var(--color-accent-selected);',
    '}',
    '.mu-lang-option.is-selected {',
    '  color: var(--color-accent-text);',
    '  font-weight: 600;',
    '}',
    '.mu-lang-check {',
    '  width: 13px;',
    '  height: 13px;',
    '  color: var(--color-accent-text);',
    '  flex-shrink: 0;',
    '}',
    '.mu-lang-empty {',
    '  padding: 12px 10px;',
    '  text-align: center;',
    '  font-size: 12px;',
    '  color: var(--text-tertiary);',
    '}',
    '.mu-lang-foot {',
    '  display: flex;',
    '  align-items: center;',
    '  justify-content: space-between;',
    '  padding: 6px 10px;',
    '  border-top: 1px solid var(--border-subtle);',
    '  background: var(--surface-chrome);',
    '  font-size: 11px;',
    '  color: var(--text-tertiary);',
    '}',
    '.mu-lang-foot kbd {',
    '  font-family: var(--font-family-mono, monospace);',
    '  font-size: 10px;',
    '  padding: 1px 4px;',
    '  border: 1px solid var(--border-default);',
    '  border-radius: 3px;',
    '  background: var(--surface-editor);',
    '  color: var(--text-secondary);',
    '}'
  ].join('\n')
  head.appendChild(style)
}

const makeSvg = (doc: Document, className: string, paths: string[], viewBox = '0 0 16 16', strokeWidth = '1.4'): SVGSVGElement => {
  const svg = doc.createElementNS(SVG_NS, 'svg')
  svg.setAttribute('viewBox', viewBox)
  svg.setAttribute('fill', 'none')
  svg.setAttribute('stroke', 'currentColor')
  svg.setAttribute('stroke-width', strokeWidth)
  svg.setAttribute('aria-hidden', 'true')
  if (className) svg.setAttribute('class', className)
  for (const d of paths) {
    const p = doc.createElementNS(SVG_NS, 'path')
    p.setAttribute('d', d)
    p.setAttribute('stroke-linecap', 'round')
    p.setAttribute('stroke-linejoin', 'round')
    svg.appendChild(p)
  }
  return svg
}

const createDiagramIcon = (doc: Document): SVGSVGElement => {
  const svg = doc.createElementNS(SVG_NS, 'svg')
  svg.setAttribute('viewBox', '0 0 16 16')
  svg.setAttribute('fill', 'none')
  svg.setAttribute('stroke', 'currentColor')
  svg.setAttribute('stroke-width', '1.4')
  svg.setAttribute('class', 'ico-kind')
  svg.setAttribute('aria-hidden', 'true')
  const rects: Array<[string, string, string, string]> = [
    ['1.5', '2.5', '4.5', '3.5'],
    ['10', '2.5', '4.5', '3.5'],
    ['5.75', '10', '4.5', '3.5']
  ]
  for (const [x, y, w, h] of rects) {
    const r = doc.createElementNS(SVG_NS, 'rect')
    r.setAttribute('x', x)
    r.setAttribute('y', y)
    r.setAttribute('width', w)
    r.setAttribute('height', h)
    r.setAttribute('rx', '1')
    svg.appendChild(r)
  }
  const p = doc.createElementNS(SVG_NS, 'path')
  p.setAttribute('d', 'M6 4.25h4M8 4.25V10')
  svg.appendChild(p)
  return svg
}

const createCodeIcon = (doc: Document): SVGSVGElement =>
  makeSvg(doc, 'ico-kind', ['M5.5 4.5 2 8l3.5 3.5M10.5 4.5 14 8l-3.5 3.5'])

const createChevronIcon = (doc: Document): SVGSVGElement =>
  makeSvg(doc, 'ico-chevron', ['M4.5 6.25 8 9.75l3.5-3.5'], '0 0 16 16', '1.6')

const createCopyIcon = (doc: Document): SVGSVGElement => {
  const svg = doc.createElementNS(SVG_NS, 'svg')
  svg.setAttribute('viewBox', '0 0 16 16')
  svg.setAttribute('fill', 'none')
  svg.setAttribute('stroke', 'currentColor')
  svg.setAttribute('stroke-width', '1.4')
  svg.setAttribute('aria-hidden', 'true')
  const rect = doc.createElementNS(SVG_NS, 'rect')
  rect.setAttribute('x', '5')
  rect.setAttribute('y', '5')
  rect.setAttribute('width', '8.5')
  rect.setAttribute('height', '8.5')
  rect.setAttribute('rx', '1.5')
  const path = doc.createElementNS(SVG_NS, 'path')
  path.setAttribute('d', 'M3.5 11H3a1.5 1.5 0 0 1-1.5-1.5V3A1.5 1.5 0 0 1 3 1.5h6.5A1.5 1.5 0 0 1 11 3v.5')
  svg.append(rect, path)
  return svg
}

const createSearchIcon = (doc: Document): SVGSVGElement => {
  const svg = doc.createElementNS(SVG_NS, 'svg')
  svg.setAttribute('viewBox', '0 0 16 16')
  svg.setAttribute('fill', 'none')
  svg.setAttribute('stroke', 'currentColor')
  svg.setAttribute('stroke-width', '1.5')
  svg.setAttribute('aria-hidden', 'true')
  const circle = doc.createElementNS(SVG_NS, 'circle')
  circle.setAttribute('cx', '7')
  circle.setAttribute('cy', '7')
  circle.setAttribute('r', '4.5')
  const path = doc.createElementNS(SVG_NS, 'path')
  path.setAttribute('d', 'm10.5 10.5 3 3')
  path.setAttribute('stroke-linecap', 'round')
  svg.append(circle, path)
  return svg
}

const createCheckIcon = (doc: Document): SVGSVGElement =>
  makeSvg(doc, 'mu-lang-check', ['M3.5 8.5 6.5 11.5 12.5 5'], '0 0 16 16', '2')

export function createCodeLanguagePicker(
  options: CodeLanguagePickerOptions
): CodeLanguagePickerController {
  const { doc, container, isReadOnly = () => false, getLocale, onSelectLanguage } = options
  const isZh = (): boolean => (getLocale?.() || doc.documentElement?.lang || 'zh-CN').trim().toLowerCase().startsWith('zh')
  ensureCodePickerStyles(doc)

  let disposed = false
  let popoverEl: HTMLDivElement | null = null
  let searchInputEl: HTMLInputElement | null = null
  let listEl: HTMLDivElement | null = null
  let activeBlock: HTMLElement | null = null
  let activeTrigger: HTMLElement | null = null
  let activeMode: 'path-a' | 'path-b' = 'path-b'
  let currentQuery = ''
  let activeIndex = -1
  let userNavigated = false
  let flatOptions: PopoverOptionItem[] = []
  let openedScrollTop = 0

  const positionPopover = (): void => {
    if (!popoverEl || !activeBlock) return
    const anchor = activeTrigger ?? activeBlock.querySelector(':scope > .mu-code-header') ?? activeBlock
    const rect = anchor.getBoundingClientRect()
    const win = doc.defaultView ?? (typeof window !== 'undefined' ? window : null)
    const vw = win?.innerWidth || 1280
    const vh = win?.innerHeight || 720

    const spaceBelow = vh - rect.bottom - VIEWPORT_MARGIN_PX
    const measuredHeight = popoverEl.getBoundingClientRect().height || POPOVER_ESTIMATED_HEIGHT_PX
    const placeTop = spaceBelow < Math.min(measuredHeight, 220) && rect.top > spaceBelow

    const maxLeft = Math.max(VIEWPORT_MARGIN_PX, vw - POPOVER_WIDTH_PX - VIEWPORT_MARGIN_PX)
    const left = Math.min(Math.max(VIEWPORT_MARGIN_PX, rect.left), maxLeft)

    popoverEl.setAttribute('data-placement', placeTop ? 'top' : 'bottom')
    popoverEl.style.left = `${Math.round(left)}px`
    if (placeTop) {
      const topPx = Math.max(VIEWPORT_MARGIN_PX, rect.top - measuredHeight - 4)
      popoverEl.style.top = `${Math.round(topPx)}px`
      popoverEl.style.bottom = 'auto'
    } else {
      const topPx = Math.min(rect.bottom + 4, Math.max(VIEWPORT_MARGIN_PX, vh - 80))
      popoverEl.style.top = `${Math.round(topPx)}px`
      popoverEl.style.bottom = 'auto'
    }
  }

  const updateActiveHighlight = (): void => {
    if (!listEl) return
    const buttons = listEl.querySelectorAll('.mu-lang-option')
    for (let i = 0; i < buttons.length; i++) {
      const btn = buttons[i] as HTMLElement
      const isAct = i === activeIndex
      btn.classList.toggle('is-kbd-active', isAct)
      if (isAct && typeof btn.scrollIntoView === 'function') {
        btn.scrollIntoView({ block: 'nearest' })
      }
    }
  }

  const commitSelection = (langId: string): void => {
    const block = activeBlock
    const mode = activeMode
    if (!block) {
      close(false)
      return
    }
    if (langId) {
      recordRecentLanguage(langId)
    }
    close(mode === 'path-b')
    onSelectLanguage(block, langId, mode)
  }

  const renderOptions = (): void => {
    const targetList = listEl
    if (!targetList || !activeBlock) return
    while (targetList.firstChild) targetList.removeChild(targetList.firstChild)

    const currentLang = (activeBlock.getAttribute('data-code-lang') ?? '').trim().toLowerCase()
    const recentIds = readRecentLanguages()
    const groups = filterLanguageOptions(currentQuery, recentIds)
    const nextFlat: PopoverOptionItem[] = []

    const appendGroupLabel = (title: string): void => {
      const label = doc.createElement('div')
      label.className = 'mu-lang-group-label'
      label.textContent = title
      targetList.appendChild(label)
    }

    const appendEntryButton = (entry: CodeLanguageEntry, idx: number): void => {
      const btn = doc.createElement('button')
      btn.type = 'button'
      const isSelected = entry.id === currentLang
      btn.className = 'mu-lang-option'
      if (isSelected) btn.classList.add('is-selected')
      if (idx === activeIndex) btn.classList.add('is-kbd-active')
      btn.setAttribute('data-opt-id', entry.id)
      btn.setAttribute('role', 'option')
      btn.setAttribute('aria-selected', isSelected ? 'true' : 'false')

      const left = doc.createElement('span')
      left.className = 'mu-lang-option-left'
      const dot = doc.createElement('span')
      dot.className = 'mu-lang-dot'
      dot.style.background = entry.color
      const isZh = (doc.documentElement?.lang || 'en').trim().toLowerCase().startsWith('zh')
      const nameSpan = doc.createElement('span')
      nameSpan.textContent =
        entry.id === '' && currentLang
          ? (isZh ? '清除语言（设为纯文本）' : 'Clear language (plain text)')
          : (entry.id === '' ? (isZh ? entry.label : 'Plain Text') : entry.label)
      const aliasSpan = doc.createElement('span')
      aliasSpan.className = 'mu-lang-alias'
      aliasSpan.textContent = entry.displayAlias
      left.append(dot, nameSpan, aliasSpan)
      btn.appendChild(left)

      if (isSelected) {
        btn.appendChild(createCheckIcon(doc))
      }

      btn.addEventListener('pointerdown', (ev) => {
        ev.preventDefault()
        ev.stopPropagation()
      })
      btn.addEventListener('mousedown', (ev) => {
        ev.preventDefault()
        ev.stopPropagation()
      })
      btn.addEventListener('click', (ev) => {
        ev.preventDefault()
        ev.stopPropagation()
        commitSelection(entry.id)
      })
      btn.addEventListener('mouseenter', () => {
        activeIndex = idx
        updateActiveHighlight()
      })

      targetList.appendChild(btn)
    }

    if (groups.recent.length > 0) {
      appendGroupLabel(isZh() ? '最近使用' : 'Recent')
      for (const entry of groups.recent) {
        const idx = nextFlat.length
        nextFlat.push({ id: entry.id, isCustom: false, entry })
        appendEntryButton(entry, idx)
      }
    }

    if (groups.diagrams.length > 0) {
      appendGroupLabel(isZh() ? '图表' : 'Diagrams')
      for (const entry of groups.diagrams) {
        const idx = nextFlat.length
        nextFlat.push({ id: entry.id, isCustom: false, entry })
        appendEntryButton(entry, idx)
      }
    }

    if (groups.languages.length > 0) {
      appendGroupLabel(isZh() ? '常用语言' : 'Languages')
      for (const entry of groups.languages) {
        const idx = nextFlat.length
        nextFlat.push({ id: entry.id, isCustom: false, entry })
        appendEntryButton(entry, idx)
      }
    }

    if (groups.plainText) {
      const idx = nextFlat.length
      nextFlat.push({ id: '', isCustom: false, entry: groups.plainText })
      appendEntryButton(groups.plainText, idx)
    }

    if (groups.customCandidate) {
      const candidate = groups.customCandidate
      const idx = nextFlat.length
      nextFlat.push({ id: candidate, isCustom: true })
      const btn = doc.createElement('button')
      btn.type = 'button'
      btn.className = 'mu-lang-option'
      if (idx === activeIndex) btn.classList.add('is-kbd-active')
      btn.setAttribute('data-opt-id', candidate)
      btn.setAttribute('data-custom-lang', 'true')
      btn.setAttribute('role', 'option')
      btn.textContent = `使用自定义语法 "${candidate}"`
      btn.addEventListener('pointerdown', (ev) => {
        ev.preventDefault()
        ev.stopPropagation()
      })
      btn.addEventListener('mousedown', (ev) => {
        ev.preventDefault()
        ev.stopPropagation()
      })
      btn.addEventListener('click', (ev) => {
        ev.preventDefault()
        ev.stopPropagation()
        commitSelection(candidate)
      })
      targetList.appendChild(btn)
    }

    if (nextFlat.length === 0) {
      const empty = doc.createElement('div')
      empty.className = 'mu-lang-empty'
      empty.textContent = '无匹配语言'
      targetList.appendChild(empty)
    }

    flatOptions = nextFlat
    if (activeIndex >= flatOptions.length) {
      activeIndex = flatOptions.length > 0 ? 0 : -1
    }
    updateActiveHighlight()
  }

  const close = (restoreFocus = false): void => {
    const prevTrigger = activeTrigger
    if (prevTrigger) {
      prevTrigger.setAttribute('aria-expanded', 'false')
    }
    if (popoverEl) {
      popoverEl.classList.remove('is-open')
      popoverEl.remove()
      popoverEl = null
    }
    searchInputEl = null
    listEl = null
    activeBlock = null
    activeTrigger = null
    currentQuery = ''
    activeIndex = -1
    userNavigated = false
    flatOptions = []
    if (restoreFocus && prevTrigger && prevTrigger.isConnected) {
      prevTrigger.focus()
    }
  }

  const ensurePopoverMounted = (blockEl: HTMLElement, triggerEl: HTMLElement | null, mode: 'path-a' | 'path-b', initialQuery: string): void => {
    if (disposed || isReadOnly()) return
    if (activeBlock === blockEl && activeMode === mode && mode === 'path-a' && popoverEl) {
      currentQuery = initialQuery
      activeIndex = initialQuery.trim() ? 0 : -1
      userNavigated = false
      if (searchInputEl) searchInputEl.value = initialQuery
      renderOptions()
      positionPopover()
      return
    }

    close(false)
    activeBlock = blockEl
    activeTrigger = triggerEl
    activeMode = mode
    currentQuery = initialQuery
    userNavigated = false
    activeIndex = mode === 'path-b' || initialQuery.trim().length > 0 ? 0 : -1
    openedScrollTop = container.scrollTop || 0

    if (triggerEl) {
      triggerEl.setAttribute('aria-expanded', 'true')
    }

    const popover = doc.createElement('div')
    popover.className = 'mu-lang-popover is-open'
    popover.setAttribute('role', 'dialog')
    popover.setAttribute('aria-label', isZh() ? '选择代码或图表语言' : 'Select code or diagram language')
    popover.setAttribute('data-inkiva-ui-chrome', 'true')

    const searchWrap = doc.createElement('div')
    searchWrap.className = 'mu-lang-search-wrap'
    searchWrap.appendChild(createSearchIcon(doc))

    const input = doc.createElement('input')
    input.type = 'text'
    input.className = 'mu-lang-search'
    input.placeholder = isZh() ? '搜索图表或编程语言…' : 'Search diagrams or languages…'
    input.setAttribute('aria-label', isZh() ? '过滤语言' : 'Filter languages')
    input.value = initialQuery
    searchWrap.appendChild(input)

    const list = doc.createElement('div')
    list.className = 'mu-lang-list'
    list.setAttribute('role', 'listbox')

    const foot = doc.createElement('div')
    foot.className = 'mu-lang-foot'
    const hintLeft = doc.createElement('span')
    hintLeft.textContent = '↑↓ 选择 · Enter 确认'
    const hintRight = doc.createElement('span')
    hintRight.textContent = 'Esc 关闭'
    foot.append(hintLeft, hintRight)

    popover.append(searchWrap, list, foot)
    doc.body.appendChild(popover)

    popoverEl = popover
    searchInputEl = input
    listEl = list

    input.addEventListener('input', () => {
      currentQuery = input.value
      activeIndex = 0
      userNavigated = false
      renderOptions()
      positionPopover()
    })

    input.addEventListener('keydown', (ev) => {
      if (ev.key === 'ArrowDown') {
        ev.preventDefault()
        ev.stopPropagation()
        if (flatOptions.length > 0) {
          userNavigated = true
          activeIndex = (activeIndex + 1) % flatOptions.length
          updateActiveHighlight()
        }
      } else if (ev.key === 'ArrowUp') {
        ev.preventDefault()
        ev.stopPropagation()
        if (flatOptions.length > 0) {
          userNavigated = true
          activeIndex = (activeIndex - 1 + flatOptions.length) % flatOptions.length
          updateActiveHighlight()
        }
      } else if (ev.key === 'Home') {
        ev.preventDefault()
        ev.stopPropagation()
        if (flatOptions.length > 0) {
          userNavigated = true
          activeIndex = 0
          updateActiveHighlight()
        }
      } else if (ev.key === 'End') {
        ev.preventDefault()
        ev.stopPropagation()
        if (flatOptions.length > 0) {
          userNavigated = true
          activeIndex = flatOptions.length - 1
          updateActiveHighlight()
        }
      } else if (ev.key === 'Enter') {
        ev.preventDefault()
        ev.stopPropagation()
        if (flatOptions.length > 0 && activeIndex >= 0) {
          commitSelection(flatOptions[activeIndex].id)
        } else {
          const custom = sanitizeCustomLanguage(input.value)
          if (custom) {
            commitSelection(custom)
          } else {
            close(true)
          }
        }
      } else if (ev.key === 'Escape') {
        ev.preventDefault()
        ev.stopPropagation()
        close(true)
      }
    })

    renderOptions()
    positionPopover()
    if (mode === 'path-b') {
      input.focus()
    }
  }

  const openForTrigger = (blockEl: HTMLElement, triggerEl: HTMLElement): void => {
    if (disposed || isReadOnly()) return
    if (activeBlock === blockEl && popoverEl && activeMode === 'path-b') {
      close(true)
      return
    }
    ensurePopoverMounted(blockEl, triggerEl, 'path-b', '')
  }

  const openFenceAutocomplete = (blockEl: HTMLElement, query: string): void => {
    if (disposed || isReadOnly()) return
    const triggerEl = blockEl.querySelector(':scope > .mu-code-header .mu-lang-trigger') as HTMLElement | null
    ensurePopoverMounted(blockEl, triggerEl, 'path-a', query)
  }

  const handleFenceAutocompleteKeyDown = (ev: KeyboardEvent): boolean => {
    if (!popoverEl || activeMode !== 'path-a') return false
    if (ev.key === 'ArrowDown') {
      ev.preventDefault()
      ev.stopPropagation()
      if (flatOptions.length > 0) {
        userNavigated = true
        activeIndex = (activeIndex + 1) % flatOptions.length
        updateActiveHighlight()
      }
      return true
    }
    if (ev.key === 'ArrowUp') {
      ev.preventDefault()
      ev.stopPropagation()
      if (flatOptions.length > 0) {
        userNavigated = true
        activeIndex = (activeIndex - 1 + flatOptions.length) % flatOptions.length
        updateActiveHighlight()
      }
      return true
    }
    if (ev.key === 'Escape') {
      ev.preventDefault()
      ev.stopPropagation()
      close(false)
      return true
    }
    if (ev.key === 'Enter' || ev.key === 'Tab') {
      const hasQuery = currentQuery.trim().length > 0
      // Critical UX guard: bare Enter after typing ``` with no filter and no arrow navigation
      // must create a plain no-language code block without auto-selecting the first option.
      if (!hasQuery && !userNavigated) {
        close(false)
        return false
      }
      ev.preventDefault()
      ev.stopPropagation()
      if (flatOptions.length > 0 && activeIndex >= 0) {
        const option = flatOptions[activeIndex]
        const trimmedQuery = currentQuery.trim().toLowerCase()
        const exactAliasMatch =
          ev.key === 'Enter' &&
          !userNavigated &&
          option.entry !== undefined &&
          option.entry.group !== 'diagrams' &&
          (option.entry.id.toLowerCase() === trimmedQuery ||
            option.entry.aliases.some((alias) => alias.toLowerCase() === trimmedQuery))
        commitSelection(exactAliasMatch ? trimmedQuery : option.id)
        return true
      }
      const custom = sanitizeCustomLanguage(currentQuery)
      if (custom) {
        commitSelection(custom)
        return true
      }
      close(false)
      return false
    }
    return false
  }

  const onOutsidePointerDown = (ev: Event): void => {
    if (!popoverEl) return
    const target = ev.target as Node | null
    if (!target) return
    if (popoverEl.contains(target)) return
    if (activeTrigger && activeTrigger.contains(target)) return
    close(false)
  }

  const onContainerScroll = (): void => {
    if (!popoverEl) return
    if (Math.abs((container.scrollTop || 0) - openedScrollTop) > 4) {
      close(false)
    }
  }

  const onWindowBlur = (): void => {
    if (popoverEl) close(false)
  }

  const updateTriggerAppearance = (
    triggerEl: HTMLButtonElement,
    rawLang: string,
    readOnly: boolean
  ): void => {
    const clean = rawLang.trim().toLowerCase()
    const entry = findLanguageEntry(clean)
    const isDiagram = Boolean(entry?.isDiagram)
    const isEmpty = !clean

    triggerEl.classList.toggle('is-empty', isEmpty)
    triggerEl.classList.toggle('is-diagram', isDiagram)
    triggerEl.disabled = readOnly
    if (readOnly) {
      triggerEl.setAttribute('data-readonly', 'true')
      triggerEl.setAttribute('aria-disabled', 'true')
    } else {
      triggerEl.removeAttribute('data-readonly')
      triggerEl.removeAttribute('aria-disabled')
    }

    const prevKind = triggerEl.getAttribute('data-kind-icon')
    const nextKind = isDiagram ? 'diagram' : 'code'
    if (prevKind !== nextKind) {
      triggerEl.setAttribute('data-kind-icon', nextKind)
      const oldIcon = triggerEl.querySelector('.ico-kind')
      const nextIcon = nextKind === 'diagram' ? createDiagramIcon(doc) : createCodeIcon(doc)
      if (oldIcon) {
        oldIcon.replaceWith(nextIcon)
      } else {
        triggerEl.prepend(nextIcon)
      }
    }

    const labelSpan = triggerEl.querySelector('.mu-lang-text')
    const nextText = isEmpty ? (isZh() ? '选择语言' : 'Select language') : clean
    if (labelSpan && labelSpan.textContent !== nextText) {
      labelSpan.textContent = nextText
    }
  }

  doc.addEventListener('pointerdown', onOutsidePointerDown, true)
  doc.addEventListener('mousedown', onOutsidePointerDown, true)
  container.addEventListener('scroll', onContainerScroll, { passive: true })
  const win = doc.defaultView ?? (typeof window !== 'undefined' ? window : null)
  win?.addEventListener('blur', onWindowBlur)

  return {
    openForTrigger,
    openFenceAutocomplete,
    handleFenceAutocompleteKeyDown,
    close,
    isOpen: () => Boolean(popoverEl),
    isOpenForBlock: (blockEl) => Boolean(popoverEl && activeBlock === blockEl),
    updateTriggerAppearance,
    createCodeKindIcon: (isDiagram) => (isDiagram ? createDiagramIcon(doc) : createCodeIcon(doc)),
    createChevronIcon: () => createChevronIcon(doc),
    createCopyIcon: () => createCopyIcon(doc),
    dispose: () => {
      if (disposed) return
      disposed = true
      close(false)
      doc.removeEventListener('pointerdown', onOutsidePointerDown, true)
      doc.removeEventListener('mousedown', onOutsidePointerDown, true)
      container.removeEventListener('scroll', onContainerScroll)
      win?.removeEventListener('blur', onWindowBlur)
    }
  }
}
