import Prism from 'prismjs'

export interface InkivayaCodeHighlightOptions {
  readonly container: HTMLElement
}

export interface InkivayaCodeHighlightHandle {
  readonly refresh: () => void
  readonly dispose: () => void
}

const STYLE_ELEMENT_ID = 'inkivaya-code-highlight-style'
const OVERLAY_CLASS = 'mu-code-highlight-overlay'
const DIAGRAM_LANGS = new Set(['mermaid', 'plantuml'])
const MAX_HIGHLIGHT_CHARS = 100_000

const LANG_ALIASES: Record<string, string> = {
  js: 'javascript',
  mjs: 'javascript',
  cjs: 'javascript',
  ts: 'typescript',
  mts: 'typescript',
  cts: 'typescript',
  py: 'python',
  sh: 'bash',
  shell: 'bash',
  zsh: 'bash',
  yml: 'yaml',
  md: 'markdown',
  html: 'markup',
  xml: 'markup',
  svg: 'markup'
}

const ensureHighlightStyles = (doc: Document): void => {
  if (doc.getElementById(STYLE_ELEMENT_ID)) return
  const head = doc.head ?? doc.documentElement
  if (!head) return
  const style = doc.createElement('style')
  style.id = STYLE_ELEMENT_ID
  style.textContent = [
    '.editor-component[data-inkiva-kernel="inkivaya"] .mu-fenced-code > .mu-code {',
    '  position: relative;',
    '}',
    `.editor-component[data-inkiva-kernel="inkivaya"] .mu-fenced-code .${OVERLAY_CLASS} {`,
    '  position: absolute;',
    '  inset: 0;',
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
  if (!lower || DIAGRAM_LANGS.has(lower)) return null
  const normalized = LANG_ALIASES[lower] ?? lower
  return Prism.languages[normalized] ?? Prism.languages[lower] ?? null
}

/**
 * Attaches non-destructive Prism syntax highlighting overlays to Inkivaya
 * fenced code blocks. Uses `Prism.tokenize` + `createElement`/`textContent`
 * (zero `innerHTML`) and never mutates Inkivaya's editable text nodes.
 */
export function attachInkivayaCodeHighlight(
  options: InkivayaCodeHighlightOptions
): InkivayaCodeHighlightHandle {
  const { container } = options
  const doc = container.ownerDocument ?? document
  ensureHighlightStyles(doc)

  let disposed = false
  let isMutating = false
  const signatures = new WeakMap<HTMLElement, string>()
  let observer: MutationObserver | null = null

  const clearOverlay = (blockEl: HTMLElement): void => {
    const existing = blockEl.querySelector(`:scope > .mu-code > .${OVERLAY_CLASS}`)
    if (existing) existing.remove()
    blockEl.removeAttribute('data-code-highlighted')
    signatures.delete(blockEl)
  }

  const highlightBlock = (blockEl: HTMLElement): void => {
    if (disposed) return
    const rawLang = (blockEl.getAttribute('data-code-lang') ?? '').trim().toLowerCase()
    const grammar = resolveGrammar(rawLang)
    const codeEl = blockEl.querySelector(':scope > .mu-code') as HTMLElement | null
    const bodyEl = codeEl?.querySelector('[data-code-body="true"], .mu-codeblock-content') as HTMLElement | null
    if (!grammar || !codeEl || !bodyEl) {
      if (blockEl.getAttribute('data-code-highlighted') === 'true') {
        isMutating = true
        try {
          clearOverlay(blockEl)
        } finally {
          observer?.takeRecords()
          isMutating = false
        }
      }
      return
    }
    const text = (bodyEl.textContent ?? '').replace(/\r\n/g, '\n')
    if (!text || text.length > MAX_HIGHLIGHT_CHARS) {
      if (blockEl.getAttribute('data-code-highlighted') === 'true') {
        isMutating = true
        try {
          clearOverlay(blockEl)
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
    const blocks = container.querySelectorAll('.mu-fenced-code[data-code-lang]')
    for (let i = 0; i < blocks.length; i++) {
      highlightBlock(blocks[i] as HTMLElement)
    }
  }

  const SCROLL_IDLE_MS = 120
  let scrollTimer: ReturnType<typeof setTimeout> | null = null
  let isScrolling = false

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
    isScrolling = true
    scheduleScan(SCROLL_IDLE_MS)
  }

  container.addEventListener('scroll', onScroll, { passive: true })

  if (typeof MutationObserver !== 'undefined') {
    observer = new MutationObserver(() => {
      if (!disposed && !isMutating) {
        scheduleScan(isScrolling ? SCROLL_IDLE_MS : 16)
      }
    })
    observer.observe(container, { childList: true, subtree: true, characterData: true })
  }

  scan()

  return {
    refresh: () => {
      if (disposed) return
      clearScrollTimer()
      isScrolling = false
      scan()
    },
    dispose: () => {
      if (disposed) return
      disposed = true
      clearScrollTimer()
      container.removeEventListener('scroll', onScroll)
      observer?.disconnect()
      observer = null
      const blocks = container.querySelectorAll('.mu-fenced-code[data-code-highlighted="true"]')
      for (let i = 0; i < blocks.length; i++) {
        clearOverlay(blocks[i] as HTMLElement)
      }
    }
  }
}
