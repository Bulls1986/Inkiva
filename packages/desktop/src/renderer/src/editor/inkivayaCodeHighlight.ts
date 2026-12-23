import Prism from 'prismjs'
import {
  isBuiltinDiagramRenderer,
  isRegisteredDiagramLanguage,
  normalizeCodeLanguage
} from './codeLanguageCatalog'
import {
  createCodeLanguagePicker,
  type CodeLanguagePickerController
} from './inkivayaCodeLanguagePicker'

export interface InkivayaCodeHighlightOptions {
  readonly container: HTMLElement
  readonly isReadOnly?: () => boolean
  readonly getLocale?: () => string
  readonly onSetCodeBlockLanguage?: (blockIndex: number, nextLang: string) => boolean
  readonly onLanguageChanged?: (blockEl: HTMLElement, nextLang: string, prevLang: string) => void
  readonly onExitDiagramEdit?: (blockEl: HTMLElement) => void
  readonly onFocusCodeBlockBody?: (blockIndex: number) => void
}

export interface InkivayaCodeHighlightHandle {
  readonly refresh: () => void
  readonly openFenceAutocomplete: (blockEl: HTMLElement, query: string) => void
  readonly openLanguagePickerForTrigger?: (blockEl: HTMLElement, triggerEl: HTMLElement) => void
  readonly handleFenceAutocompleteKeyDown: (ev: KeyboardEvent) => boolean
  readonly closeLanguagePicker: () => void
  readonly dispose: () => void
}

const STYLE_ELEMENT_ID = 'inkivaya-code-highlight-style'
const OVERLAY_CLASS = 'mu-code-highlight-overlay'
const LEGACY_TOOLBAR_CLASS = 'mu-code-toolbar'
const HEADER_CLASS = 'mu-code-header'
const HEADER_LEFT_CLASS = 'mu-code-header-left'
const HEADER_RIGHT_CLASS = 'mu-code-header-right'
const TRIGGER_CLASS = 'mu-lang-trigger'
const DIAGRAM_PILL_CLASS = 'mu-diagram-mode-pill'
const DONE_BTN_CLASS = 'mu-diagram-done-btn'
const COPY_BTN_CLASS = 'mu-code-copy'
const COPY_LABEL_CLASS = 'mu-code-copy-label'
const MAX_HIGHLIGHT_CHARS = 100_000
const COPIED_FEEDBACK_MS = 1500

const GRAMMAR_DEPS: Record<string, readonly string[]> = {
  javascript: ['clike'],
  typescript: ['javascript'],
  jsx: ['markup', 'javascript'],
  tsx: ['jsx', 'typescript'],
  c: ['clike'],
  cpp: ['c'],
  java: ['clike'],
  go: ['clike'],
  rust: [],
  python: [],
  bash: [],
  json: [],
  yaml: [],
  sql: [],
  diff: [],
  markdown: ['markup'],
  docker: [],
  toml: [],
  css: [],
  markup: [],
  clike: []
}

// Explicit on-demand dynamic imports so Vite splits each grammar into its own async chunk
// without statically bundling all Prism languages into the main renderer bundle.
const LOAD_GRAMMAR_MAP: Record<string, () => Promise<unknown>> = {
  clike: () => import('prismjs/components/prism-clike'),
  markup: () => import('prismjs/components/prism-markup'),
  css: () => import('prismjs/components/prism-css'),
  javascript: () => import('prismjs/components/prism-javascript'),
  typescript: () => import('prismjs/components/prism-typescript'),
  jsx: () => import('prismjs/components/prism-jsx'),
  tsx: () => import('prismjs/components/prism-tsx'),
  python: () => import('prismjs/components/prism-python'),
  bash: () => import('prismjs/components/prism-bash'),
  json: () => import('prismjs/components/prism-json'),
  yaml: () => import('prismjs/components/prism-yaml'),
  go: () => import('prismjs/components/prism-go'),
  rust: () => import('prismjs/components/prism-rust'),
  java: () => import('prismjs/components/prism-java'),
  c: () => import('prismjs/components/prism-c'),
  cpp: () => import('prismjs/components/prism-cpp'),
  sql: () => import('prismjs/components/prism-sql'),
  diff: () => import('prismjs/components/prism-diff'),
  markdown: () => import('prismjs/components/prism-markdown'),
  docker: () => import('prismjs/components/prism-docker'),
  toml: () => import('prismjs/components/prism-toml')
}

const grammarLoadCache = new Map<string, Promise<boolean>>()

const ensureGlobalPrism = (): void => {
  const g = globalThis as { Prism?: typeof Prism }
  if (!g.Prism) {
    g.Prism = Prism
  }
}

const ensureGrammarLoaded = (normalizedLang: string): Promise<boolean> => {
  if (Prism.languages[normalizedLang]) return Promise.resolve(true)
  const loader = LOAD_GRAMMAR_MAP[normalizedLang]
  if (!loader) return Promise.resolve(false)
  const cached = grammarLoadCache.get(normalizedLang)
  if (cached) return cached

  ensureGlobalPrism()
  const task = (async(): Promise<boolean> => {
    const deps = GRAMMAR_DEPS[normalizedLang] ?? []
    for (const dep of deps) {
      await ensureGrammarLoaded(dep)
    }
    if (!Prism.languages[normalizedLang]) {
      await loader()
    }
    return Boolean(Prism.languages[normalizedLang])
  })().catch(() => false)

  grammarLoadCache.set(normalizedLang, task)
  return task
}

const ensureHighlightStyles = (doc: Document): void => {
  if (doc.getElementById(STYLE_ELEMENT_ID)) return
  const head = doc.head ?? doc.documentElement
  if (!head) return
  const style = doc.createElement('style')
  style.id = STYLE_ELEMENT_ID
  style.textContent = [
    '.editor-component[data-inkiva-kernel="inkivaya"] .mu-fenced-code {',
    '  position: relative;',
    '}',
    '.editor-component[data-inkiva-kernel="inkivaya"] .mu-fenced-code > .mu-code {',
    '  position: relative;',
    '  display: block;',
    '}',
    `.editor-component[data-inkiva-kernel="inkivaya"] .mu-fenced-code .${OVERLAY_CLASS} {`,
    '  position: absolute;',
    '  inset: 0;',
    '  padding: inherit;',
    '  pointer-events: none;',
    '  user-select: none;',
    '  white-space: pre;',
    '  font: inherit;',
    '  line-height: inherit;',
    '  letter-spacing: inherit;',
    '  tab-size: inherit;',
    '  overflow: hidden;',
    '}',
    '.editor-component[data-inkiva-kernel="inkivaya"] .mu-fenced-code[data-code-highlighted="true"] > .mu-code > [data-code-body="true"] {',
    '  color: transparent;',
    '  caret-color: var(--editor-color);',
    '}',
    /* Light/Paper syntax colors using registered design tokens; Dark keeps bundled dark.theme.css. */
    'body:not(.dark) .editor-component[data-inkiva-kernel="inkivaya"] .token.comment,',
    'body:not(.dark) .editor-component[data-inkiva-kernel="inkivaya"] .token.prolog,',
    'body:not(.dark) .editor-component[data-inkiva-kernel="inkivaya"] .token.doctype,',
    'body:not(.dark) .editor-component[data-inkiva-kernel="inkivaya"] .token.cdata {',
    '  color: var(--text-tertiary);',
    '}',
    'body:not(.dark) .editor-component[data-inkiva-kernel="inkivaya"] .token.keyword,',
    'body:not(.dark) .editor-component[data-inkiva-kernel="inkivaya"] .token.operator,',
    'body:not(.dark) .editor-component[data-inkiva-kernel="inkivaya"] .token.boolean {',
    '  color: var(--color-accent);',
    '}',
    'body:not(.dark) .editor-component[data-inkiva-kernel="inkivaya"] .token.string,',
    'body:not(.dark) .editor-component[data-inkiva-kernel="inkivaya"] .token.char,',
    'body:not(.dark) .editor-component[data-inkiva-kernel="inkivaya"] .token.attr-value {',
    '  color: var(--color-success);',
    '}',
    'body:not(.dark) .editor-component[data-inkiva-kernel="inkivaya"] .token.number,',
    'body:not(.dark) .editor-component[data-inkiva-kernel="inkivaya"] .token.constant {',
    '  color: var(--color-warning);',
    '}',
    'body:not(.dark) .editor-component[data-inkiva-kernel="inkivaya"] .token.function,',
    'body:not(.dark) .editor-component[data-inkiva-kernel="inkivaya"] .token.class-name {',
    '  color: var(--color-important-text);',
    '}',
    'body:not(.dark) .editor-component[data-inkiva-kernel="inkivaya"] .token.punctuation {',
    '  color: var(--text-secondary);',
    '}'
  ].join('\n')
  head.appendChild(style)
}

const appendTokenNodes = (
  parent: DocumentFragment | HTMLElement,
  tokens: ReadonlyArray<string | Prism.Token>,
  doc: Document
): void => {
  for (const token of tokens) {
    if (typeof token === 'string') {
      parent.appendChild(doc.createTextNode(token))
      continue
    }
    const span = doc.createElement('span')
    const classes = ['token', token.type]
    if (typeof token.alias === 'string' && token.alias) {
      classes.push(token.alias)
    } else if (Array.isArray(token.alias)) {
      for (const a of token.alias) {
        if (a) classes.push(a)
      }
    }
    span.className = classes.join(' ')
    if (typeof token.content === 'string') {
      span.appendChild(doc.createTextNode(token.content))
    } else if (Array.isArray(token.content)) {
      appendTokenNodes(span, token.content as ReadonlyArray<string | Prism.Token>, doc)
    } else {
      appendTokenNodes(span, [token.content as Prism.Token], doc)
    }
    parent.appendChild(span)
  }
}

const resolveGrammar = (rawLang: string): Prism.Grammar | null => {
  const lower = rawLang.trim().toLowerCase()
  if (!lower || isBuiltinDiagramRenderer(lower)) return null
  const normalized = normalizeCodeLanguage(lower)
  return Prism.languages[normalized] ?? Prism.languages[lower] ?? null
}

/**
 * Attaches non-destructive Prism syntax highlighting overlays (with on-demand dynamic
 * grammar loading), an in-block 34px `.mu-code-header` (replaces floating `.mu-language-input`
 * and legacy read-only `.mu-code-lang-badge`), and a searchable code/diagram language picker.
 */
export function attachInkivayaCodeHighlight(
  options: InkivayaCodeHighlightOptions
): InkivayaCodeHighlightHandle {
  const {
    container,
    isReadOnly = () => false,
    getLocale,
    onSetCodeBlockLanguage,
    onLanguageChanged,
    onExitDiagramEdit,
    onFocusCodeBlockBody
  } = options
  const doc = container.ownerDocument ?? document
  ensureHighlightStyles(doc)

  let disposed = false
  let isMutating = false
  const signatures = new WeakMap<HTMLElement, string>()
  const copiedTimers = new Set<ReturnType<typeof setTimeout>>()
  const pendingLangLoads = new Set<string>()
  let observer: MutationObserver | null = null

  const applyLanguageSelection = (
    blockEl: HTMLElement,
    nextLang: string,
    mode: 'path-a' | 'path-b'
  ): void => {
    if (disposed || isReadOnly()) return
    const prevLang = (blockEl.getAttribute('data-code-lang') ?? '').trim().toLowerCase()
    const cleanNext = nextLang.trim().toLowerCase()
    const rawIdx = blockEl.getAttribute('data-block-index')
    const blockIdx = rawIdx !== null ? Number.parseInt(rawIdx, 10) : Number.NaN

    let updated = false
    if (onSetCodeBlockLanguage && Number.isInteger(blockIdx) && blockIdx >= 0) {
      updated = onSetCodeBlockLanguage(blockIdx, cleanNext)
    }

    // Keep DOM attributes synchronized even when a host adapter handles edits asynchronously or in unit tests.
    if (!updated || (blockEl.getAttribute('data-code-lang') ?? '').trim().toLowerCase() !== cleanNext) {
      isMutating = true
      try {
        if (cleanNext) {
          blockEl.setAttribute('data-code-lang', cleanNext)
        } else {
          blockEl.removeAttribute('data-code-lang')
        }
        const langInput = blockEl.querySelector(':scope > .mu-language-input')
        if (langInput && langInput.textContent !== cleanNext) {
          langInput.textContent = cleanNext
        }
      } finally {
        observer?.takeRecords()
        isMutating = false
      }
    }

    signatures.delete(blockEl)
    if (prevLang !== cleanNext) {
      onLanguageChanged?.(blockEl, cleanNext, prevLang)
    }
    highlightBlock(blockEl)

    if (mode === 'path-a' && Number.isInteger(blockIdx) && blockIdx >= 0) {
      onFocusCodeBlockBody?.(blockIdx)
    }
  }

  const picker: CodeLanguagePickerController = createCodeLanguagePicker({
    doc,
    container,
    isReadOnly,
    getLocale,
    onSelectLanguage: applyLanguageSelection
  })

  const clearOverlayOnly = (blockEl: HTMLElement): void => {
    const existing = blockEl.querySelector(`:scope > .mu-code > .${OVERLAY_CLASS}`)
    if (existing) existing.remove()
    blockEl.removeAttribute('data-code-highlighted')
    signatures.delete(blockEl)
  }

  const clearAll = (blockEl: HTMLElement): void => {
    clearOverlayOnly(blockEl)
    const legacy = blockEl.querySelector(`:scope > .${LEGACY_TOOLBAR_CLASS}`)
    if (legacy) legacy.remove()
    const header = blockEl.querySelector(`:scope > .${HEADER_CLASS}`)
    if (header) header.remove()
  }

  const removeLegacyToolbar = (blockEl: HTMLElement): void => {
    const legacy = blockEl.querySelector(`:scope > .${LEGACY_TOOLBAR_CLASS}`)
    if (legacy) {
      isMutating = true
      try {
        legacy.remove()
      } finally {
        observer?.takeRecords()
        isMutating = false
      }
    }
  }

  const isZhLocale = (): boolean =>
    (getLocale?.() || doc.documentElement?.lang || 'zh-CN').trim().toLowerCase().startsWith('zh')

  const ensureHeader = (blockEl: HTMLElement, rawLang: string): void => {
    const readOnly = isReadOnly()
    const isZh = isZhLocale()
    const isDiagram = isRegisteredDiagramLanguage(rawLang)
    const isDiagramEditing = isDiagram && blockEl.classList.contains('mu-diagram-editing')
    const defaultCopyText = isDiagramEditing
      ? (isZh ? '复制源码' : 'Copy source')
      : (isZh ? '复制' : 'Copy')
    const copyAriaLabel = isZh ? '复制代码' : 'Copy code'
    const copiedText = isZh ? '已复制' : 'Copied'
    const triggerAriaLabel = isZh ? '选择代码或图表语言' : 'Select code or diagram language'
    const emptyLangLabel = isZh ? '选择语言' : 'Select language'
    const diagramPillText = isBuiltinDiagramRenderer(rawLang)
      ? (isZh ? '图表源码' : 'Diagram source')
      : (isZh ? '图表' : 'Diagram')
    const doneBtnText = isZh ? '完成预览' : 'Done'
    const doneBtnTitle = isZh ? '完成预览 (Esc)' : 'Done (Esc)'

    isMutating = true
    try {
      let header = blockEl.querySelector(`:scope > .${HEADER_CLASS}`) as HTMLElement | null
      if (!header) {
        header = doc.createElement('div')
        header.className = HEADER_CLASS
        header.setAttribute('contenteditable', 'false')
        header.setAttribute('data-inkiva-ui-chrome', 'true')

        const left = doc.createElement('div')
        left.className = HEADER_LEFT_CLASS

        const trigger = doc.createElement('button')
        trigger.type = 'button'
        trigger.className = TRIGGER_CLASS
        trigger.setAttribute('aria-haspopup', 'listbox')
        trigger.setAttribute('aria-expanded', 'false')
        trigger.setAttribute('aria-label', triggerAriaLabel)

        const kindIcon = picker.createCodeKindIcon(isDiagram)
        trigger.setAttribute('data-kind-icon', isDiagram ? 'diagram' : 'code')
        const labelSpan = doc.createElement('span')
        labelSpan.className = 'mu-lang-text'
        labelSpan.textContent = rawLang || emptyLangLabel
        const chevron = picker.createChevronIcon()
        trigger.append(kindIcon, labelSpan, chevron)

        trigger.addEventListener('pointerdown', (ev) => {
          ev.preventDefault()
          ev.stopPropagation()
        })
        trigger.addEventListener('mousedown', (ev) => {
          ev.preventDefault()
          ev.stopPropagation()
        })
        trigger.addEventListener('click', (ev) => {
          ev.preventDefault()
          ev.stopPropagation()
          if (isReadOnly()) return
          picker.openForTrigger(blockEl, trigger)
        })

        left.appendChild(trigger)

        const right = doc.createElement('div')
        right.className = HEADER_RIGHT_CLASS

        const copyBtn = doc.createElement('button')
        copyBtn.type = 'button'
        copyBtn.className = COPY_BTN_CLASS
        copyBtn.setAttribute('aria-label', copyAriaLabel)

        const copyIcon = picker.createCopyIcon()
        const copyLabel = doc.createElement('span')
        copyLabel.className = COPY_LABEL_CLASS
        copyLabel.textContent = defaultCopyText
        copyBtn.append(copyIcon, copyLabel)

        copyBtn.addEventListener('pointerdown', (ev) => {
          ev.preventDefault()
          ev.stopPropagation()
        })
        copyBtn.addEventListener('mousedown', (ev) => {
          ev.preventDefault()
          ev.stopPropagation()
        })
        copyBtn.addEventListener('click', (ev) => {
          ev.preventDefault()
          ev.stopPropagation()
          const bodyEl = blockEl.querySelector(
            ':scope > .mu-code > [data-code-body="true"], :scope > .mu-code > .mu-codeblock-content'
          ) as HTMLElement | null
          const text = (bodyEl?.textContent ?? '').replace(/\r\n/g, '\n')
          const clipboard = typeof navigator !== 'undefined' ? navigator.clipboard : undefined
          if (clipboard && typeof clipboard.writeText === 'function') {
            void clipboard.writeText(text).catch(() => {})
          }
          const zhNow = isZhLocale()
          copyBtn.classList.add('is-copied')
          copyLabel.textContent = zhNow ? '已复制' : 'Copied'
          const timer = setTimeout(() => {
            copiedTimers.delete(timer)
            if (disposed) return
            copyBtn.classList.remove('is-copied')
            const curLang = (blockEl.getAttribute('data-code-lang') ?? '').trim().toLowerCase()
            const curEditing = isRegisteredDiagramLanguage(curLang) && blockEl.classList.contains('mu-diagram-editing')
            const zhAfter = isZhLocale()
            copyLabel.textContent = curEditing
              ? (zhAfter ? '复制源码' : 'Copy source')
              : (zhAfter ? '复制' : 'Copy')
          }, COPIED_FEEDBACK_MS)
          copiedTimers.add(timer)
        })

        right.appendChild(copyBtn)
        header.append(left, right)
        blockEl.insertBefore(header, blockEl.firstChild)
      } else if (blockEl.firstElementChild !== header) {
        blockEl.insertBefore(header, blockEl.firstChild)
      }

      const trigger = header.querySelector(`.${TRIGGER_CLASS}`) as HTMLButtonElement | null
      if (trigger) {
        trigger.setAttribute('aria-label', triggerAriaLabel)
        picker.updateTriggerAppearance(trigger, rawLang, readOnly)
      }

      const left = header.querySelector(`.${HEADER_LEFT_CLASS}`) as HTMLElement | null
      if (left) {
        let pill = left.querySelector(`.${DIAGRAM_PILL_CLASS}`) as HTMLElement | null
        if (isDiagram && (isDiagramEditing || !isBuiltinDiagramRenderer(rawLang))) {
          if (!pill) {
            pill = doc.createElement('span')
            pill.className = DIAGRAM_PILL_CLASS
            left.appendChild(pill)
          }
          pill.textContent = diagramPillText
        } else if (pill) {
          pill.remove()
        }
      }

      const right = header.querySelector(`.${HEADER_RIGHT_CLASS}`) as HTMLElement | null
      if (right) {
        const copyBtn = right.querySelector(`.${COPY_BTN_CLASS}`) as HTMLButtonElement | null
        const copyLabel = copyBtn?.querySelector(`.${COPY_LABEL_CLASS}`) as HTMLElement | null
        if (copyBtn) {
          copyBtn.setAttribute('aria-label', copyAriaLabel)
        }
        if (copyBtn && copyLabel) {
          if (copyBtn.classList.contains('is-copied')) {
            if (copyLabel.textContent !== copiedText) copyLabel.textContent = copiedText
          } else if (copyLabel.textContent !== defaultCopyText) {
            copyLabel.textContent = defaultCopyText
          }
        }

        let doneBtn = right.querySelector(`.${DONE_BTN_CLASS}`) as HTMLButtonElement | null
        if (isDiagramEditing && isBuiltinDiagramRenderer(rawLang)) {
          if (!doneBtn) {
            doneBtn = doc.createElement('button')
            doneBtn.type = 'button'
            doneBtn.className = DONE_BTN_CLASS
            doneBtn.addEventListener('pointerdown', (ev) => {
              ev.preventDefault()
              ev.stopPropagation()
            })
            doneBtn.addEventListener('mousedown', (ev) => {
              ev.preventDefault()
              ev.stopPropagation()
            })
            doneBtn.addEventListener('click', (ev) => {
              ev.preventDefault()
              ev.stopPropagation()
              picker.close(false)
              onExitDiagramEdit?.(blockEl)
            })
            right.appendChild(doneBtn)
          }
          doneBtn.textContent = doneBtnText
          doneBtn.title = doneBtnTitle
        } else if (doneBtn) {
          doneBtn.remove()
        }
      }
    } finally {
      observer?.takeRecords()
      isMutating = false
    }
  }

  const requestGrammarLoad = (rawLang: string): void => {
    const normalized = normalizeCodeLanguage(rawLang)
    if (!normalized || isBuiltinDiagramRenderer(rawLang) || !LOAD_GRAMMAR_MAP[normalized]) return
    if (pendingLangLoads.has(normalized)) return
    pendingLangLoads.add(normalized)
    void ensureGrammarLoaded(normalized).then((loaded) => {
      pendingLangLoads.delete(normalized)
      if (!loaded || disposed || isMutating) return
      scan()
    })
  }

  const highlightBlock = (blockEl: HTMLElement): void => {
    if (disposed) return
    const rawLang = (blockEl.getAttribute('data-code-lang') ?? '').trim().toLowerCase()
    removeLegacyToolbar(blockEl)
    ensureHeader(blockEl, rawLang)

    if (isBuiltinDiagramRenderer(rawLang)) {
      if (
        blockEl.getAttribute('data-code-highlighted') === 'true' ||
        Boolean(blockEl.querySelector(`:scope > .mu-code > .${OVERLAY_CLASS}`))
      ) {
        isMutating = true
        try {
          clearOverlayOnly(blockEl)
        } finally {
          observer?.takeRecords()
          isMutating = false
        }
      }
      return
    }

    const grammar = resolveGrammar(rawLang)
    const codeEl = blockEl.querySelector(':scope > .mu-code') as HTMLElement | null
    const bodyEl = codeEl?.querySelector('[data-code-body="true"], .mu-codeblock-content') as HTMLElement | null
    if (!grammar) {
      requestGrammarLoad(rawLang)
      if (blockEl.getAttribute('data-code-highlighted') === 'true') {
        isMutating = true
        try {
          clearOverlayOnly(blockEl)
        } finally {
          observer?.takeRecords()
          isMutating = false
        }
      }
      return
    }
    if (!codeEl || !bodyEl) return

    const text = (bodyEl.textContent ?? '').replace(/\r\n/g, '\n')
    if (!text || text.length > MAX_HIGHLIGHT_CHARS) {
      if (blockEl.getAttribute('data-code-highlighted') === 'true') {
        isMutating = true
        try {
          clearOverlayOnly(blockEl)
        } finally {
          observer?.takeRecords()
          isMutating = false
        }
      }
      return
    }
    const sig = `${rawLang}:${text}`
    if (
      signatures.get(blockEl) === sig &&
      codeEl.querySelector(`:scope > .${OVERLAY_CLASS}`)
    ) {
      return
    }

    const tokens = Prism.tokenize(text, grammar)
    const fragment = doc.createDocumentFragment()
    appendTokenNodes(fragment, tokens, doc)

    isMutating = true
    try {
      let overlay = codeEl.querySelector(`:scope > .${OVERLAY_CLASS}`) as HTMLSpanElement | null
      if (!overlay) {
        overlay = doc.createElement('span')
        overlay.className = OVERLAY_CLASS
        overlay.setAttribute('aria-hidden', 'true')
        codeEl.appendChild(overlay)
      } else {
        while (overlay.firstChild) overlay.removeChild(overlay.firstChild)
      }
      overlay.appendChild(fragment)
      blockEl.setAttribute('data-code-highlighted', 'true')
      signatures.set(blockEl, sig)
    } finally {
      observer?.takeRecords()
      isMutating = false
    }
  }

  const scan = (): void => {
    if (disposed || isMutating) return
    const blocks = container.querySelectorAll('.mu-fenced-code')
    for (let i = 0; i < blocks.length; i++) {
      highlightBlock(blocks[i] as HTMLElement)
    }
  }

  const SCROLL_IDLE_MS = 120
  let scrollTimer: ReturnType<typeof setTimeout> | null = null
  let isScrolling = false
  let lastScrollTop = typeof container.scrollTop === 'number' ? container.scrollTop : 0

  const clearScrollTimer = (): void => {
    if (scrollTimer !== null) {
      clearTimeout(scrollTimer)
      scrollTimer = null
    }
  }

  const scheduleScan = (delayMs = 0): void => {
    if (disposed) return
    if (scrollTimer !== null) {
      clearTimeout(scrollTimer)
    }
    scrollTimer = setTimeout(() => {
      scrollTimer = null
      isScrolling = false
      if (!disposed && !isMutating) {
        scan()
      }
    }, delayMs)
  }

  const onScroll = (): void => {
    if (disposed) return
    const nextScrollTop = typeof container.scrollTop === 'number' ? container.scrollTop : lastScrollTop
    if (Math.abs(nextScrollTop - lastScrollTop) <= 0.5) return
    lastScrollTop = nextScrollTop
    isScrolling = true
    scheduleScan(SCROLL_IDLE_MS)
  }

  const onContainerKeyDownCapture = (ev: Event): void => {
    if (disposed) return
    picker.handleFenceAutocompleteKeyDown(ev as KeyboardEvent)
  }

  container.addEventListener('scroll', onScroll, { passive: true })
  container.addEventListener('keydown', onContainerKeyDownCapture, true)

  if (typeof MutationObserver !== 'undefined') {
    observer = new MutationObserver((records) => {
      if (disposed || isMutating) return
      let relevant = false
      for (let i = 0; i < records.length; i++) {
        const rec = records[i]
        if (rec.type === 'attributes') {
          const el = rec.target as Element
          if (el.classList?.contains('mu-fenced-code')) {
            relevant = true
            break
          }
        } else {
          relevant = true
          break
        }
      }
      if (!relevant) return
      scheduleScan(isScrolling ? SCROLL_IDLE_MS : 16)
    })
    observer.observe(container, {
      childList: true,
      subtree: true,
      characterData: true,
      attributes: true,
      attributeFilter: ['data-code-lang', 'class']
    })
  }

  scan()

  return {
    refresh: () => {
      if (disposed) return
      clearScrollTimer()
      isScrolling = false
      scan()
    },
    openFenceAutocomplete: (blockEl: HTMLElement, query: string) => {
      if (disposed || isReadOnly()) return
      ensureHeader(blockEl, (blockEl.getAttribute('data-code-lang') ?? '').trim().toLowerCase())
      picker.openFenceAutocomplete(blockEl, query)
    },
    openLanguagePickerForTrigger: (blockEl: HTMLElement, triggerEl: HTMLElement) => {
      if (disposed || isReadOnly()) return
      picker.openForTrigger(blockEl, triggerEl)
    },
    handleFenceAutocompleteKeyDown: (ev: KeyboardEvent) => picker.handleFenceAutocompleteKeyDown(ev),
    closeLanguagePicker: () => picker.close(false),
    dispose: () => {
      if (disposed) return
      disposed = true
      clearScrollTimer()
      for (const timer of copiedTimers) clearTimeout(timer)
      copiedTimers.clear()
      picker.dispose()
      container.removeEventListener('scroll', onScroll)
      container.removeEventListener('keydown', onContainerKeyDownCapture, true)
      observer?.disconnect()
      observer = null
      const blocks = container.querySelectorAll(
        `.mu-fenced-code[data-code-highlighted="true"], .mu-fenced-code:has(> .${LEGACY_TOOLBAR_CLASS}), .mu-fenced-code:has(> .${HEADER_CLASS})`
      )
      for (let i = 0; i < blocks.length; i++) {
        clearAll(blocks[i] as HTMLElement)
      }
    }
  }
}
