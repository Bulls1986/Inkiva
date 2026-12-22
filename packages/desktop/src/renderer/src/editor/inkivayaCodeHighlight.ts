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
const TOOLBAR_CLASS = 'mu-code-toolbar'
const LANG_BADGE_CLASS = 'mu-code-lang-badge'
const COPY_BTN_CLASS = 'mu-code-copy'
const COPY_LABEL_CLASS = 'mu-code-copy-label'
const DIAGRAM_LANGS = new Set(['mermaid', 'plantuml'])
const MAX_HIGHLIGHT_CHARS = 100_000
const COPIED_FEEDBACK_MS = 1500

const LANG_ALIASES: Record<string, string> = {
  js: 'javascript',
  mjs: 'javascript',
  cjs: 'javascript',
  ts: 'typescript',
  mts: 'typescript',
  cts: 'typescript',
  py: 'python',
  py3: 'python',
  sh: 'bash',
  shell: 'bash',
  zsh: 'bash',
  yml: 'yaml',
  md: 'markdown',
  html: 'markup',
  xml: 'markup',
  svg: 'markup',
  dockerfile: 'docker',
  golang: 'go',
  rs: 'rust',
  'c++': 'cpp',
  cc: 'cpp',
  cxx: 'cpp',
  hpp: 'cpp',
  'h++': 'cpp'
}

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
    `.editor-component[data-inkiva-kernel="inkivaya"] .mu-fenced-code > .${TOOLBAR_CLASS} {`,
    '  position: absolute;',
    '  top: 6px;',
    '  right: 8px;',
    '  z-index: 2;',
    '  display: inline-flex;',
    '  align-items: center;',
    '  gap: 6px;',
    '  padding: 2px 6px;',
    '  border-radius: 6px;',
    '  background: var(--surface-elevated, var(--float-bg-color, rgba(128, 128, 128, 0.12)));',
    '  border: 1px solid var(--border-subtle, rgba(128, 128, 128, 0.2));',
    '  font-size: 11px;',
    '  line-height: 1.4;',
    '  opacity: 0.9;',
    '  pointer-events: auto;',
    '  user-select: none;',
    '}',
    `.editor-component[data-inkiva-kernel="inkivaya"] .mu-fenced-code > .${TOOLBAR_CLASS} .${LANG_BADGE_CLASS} {`,
    '  color: var(--text-secondary, #59636e);',
    '  font-family: var(--font-family-mono, monospace);',
    '  text-transform: lowercase;',
    '}',
    `.editor-component[data-inkiva-kernel="inkivaya"] .mu-fenced-code > .${TOOLBAR_CLASS} .${COPY_BTN_CLASS} {`,
    '  width: auto;',
    '  height: 20px;',
    '  padding: 0 6px;',
    '  border: 0;',
    '  border-radius: 4px;',
    '  background: transparent;',
    '  color: var(--text-secondary, #59636e);',
    '  cursor: pointer;',
    '  font-size: 11px;',
    '}',
    `.editor-component[data-inkiva-kernel="inkivaya"] .mu-fenced-code > .${TOOLBAR_CLASS} .${COPY_BTN_CLASS} .${COPY_LABEL_CLASS} {`,
    '  display: inline;',
    '}',
    `.editor-component[data-inkiva-kernel="inkivaya"] .mu-fenced-code > .${TOOLBAR_CLASS} .${COPY_BTN_CLASS}.is-copied {`,
    '  color: var(--color-success, #1a7f37);',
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

const normalizeLang = (rawLang: string): string => {
  const lower = rawLang.trim().toLowerCase()
  return LANG_ALIASES[lower] ?? lower
}

const resolveGrammar = (rawLang: string): Prism.Grammar | null => {
  const lower = rawLang.trim().toLowerCase()
  if (!lower || DIAGRAM_LANGS.has(lower)) return null
  const normalized = LANG_ALIASES[lower] ?? lower
  return Prism.languages[normalized] ?? Prism.languages[lower] ?? null
}

/**
 * Attaches non-destructive Prism syntax highlighting overlays (with on-demand dynamic
 * grammar loading) and a read-only language badge + copy toolbar to Inkivaya fenced
 * code blocks. Uses `Prism.tokenize` + `createElement`/`textContent` (zero `innerHTML`).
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
  const copiedTimers = new Set<ReturnType<typeof setTimeout>>()
  const pendingLangLoads = new Set<string>()
  let observer: MutationObserver | null = null

  const clearOverlay = (blockEl: HTMLElement): void => {
    const existing = blockEl.querySelector(`:scope > .mu-code > .${OVERLAY_CLASS}`)
    if (existing) existing.remove()
    const toolbar = blockEl.querySelector(`:scope > .${TOOLBAR_CLASS}`)
    if (toolbar) toolbar.remove()
    blockEl.removeAttribute('data-code-highlighted')
    signatures.delete(blockEl)
  }

  const ensureToolbar = (blockEl: HTMLElement, rawLang: string): void => {
    if (DIAGRAM_LANGS.has(rawLang)) return
    const displayLang = rawLang || 'text'
    let toolbar = blockEl.querySelector(`:scope > .${TOOLBAR_CLASS}`) as HTMLElement | null
    isMutating = true
    try {
      if (!toolbar) {
        toolbar = doc.createElement('div')
        toolbar.className = TOOLBAR_CLASS
        toolbar.setAttribute('contenteditable', 'false')

        const badge = doc.createElement('span')
        badge.className = LANG_BADGE_CLASS
        badge.textContent = displayLang

        const copyBtn = doc.createElement('button')
        copyBtn.type = 'button'
        copyBtn.className = COPY_BTN_CLASS
        copyBtn.setAttribute('aria-label', 'Copy code')

        const copyLabel = doc.createElement('span')
        copyLabel.className = COPY_LABEL_CLASS
        copyLabel.textContent = '复制'
        copyBtn.appendChild(copyLabel)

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
          copyBtn.classList.add('is-copied')
          copyLabel.textContent = '已复制'
          const timer = setTimeout(() => {
            copiedTimers.delete(timer)
            if (disposed) return
            copyBtn.classList.remove('is-copied')
            copyLabel.textContent = '复制'
          }, COPIED_FEEDBACK_MS)
          copiedTimers.add(timer)
        })

        toolbar.append(badge, copyBtn)
        blockEl.appendChild(toolbar)
      } else {
        const badge = toolbar.querySelector(`.${LANG_BADGE_CLASS}`)
        if (badge && badge.textContent !== displayLang) {
          badge.textContent = displayLang
        }
      }
    } finally {
      observer?.takeRecords()
      isMutating = false
    }
  }

  const requestGrammarLoad = (rawLang: string): void => {
    const normalized = normalizeLang(rawLang)
    if (!normalized || DIAGRAM_LANGS.has(rawLang) || !LOAD_GRAMMAR_MAP[normalized]) return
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
    if (DIAGRAM_LANGS.has(rawLang)) {
      if (
        blockEl.getAttribute('data-code-highlighted') === 'true' ||
        Boolean(blockEl.querySelector(`:scope > .${TOOLBAR_CLASS}`)) ||
        Boolean(blockEl.querySelector(`:scope > .mu-code > .${OVERLAY_CLASS}`))
      ) {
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
    ensureToolbar(blockEl, rawLang)

    const grammar = resolveGrammar(rawLang)
    const codeEl = blockEl.querySelector(':scope > .mu-code') as HTMLElement | null
    const bodyEl = codeEl?.querySelector('[data-code-body="true"], .mu-codeblock-content') as HTMLElement | null
    if (!grammar) {
      requestGrammarLoad(rawLang)
      if (blockEl.getAttribute('data-code-highlighted') === 'true') {
        isMutating = true
        try {
          const existing = blockEl.querySelector(`:scope > .mu-code > .${OVERLAY_CLASS}`)
          if (existing) existing.remove()
          blockEl.removeAttribute('data-code-highlighted')
          signatures.delete(blockEl)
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
          const existing = blockEl.querySelector(`:scope > .mu-code > .${OVERLAY_CLASS}`)
          if (existing) existing.remove()
          blockEl.removeAttribute('data-code-highlighted')
          signatures.delete(blockEl)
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
    // Ignore zero-displacement scroll events (e.g. polling loops dispatching scroll at document bottom)
    // so pending highlight scans are never starved indefinitely.
    if (Math.abs(nextScrollTop - lastScrollTop) <= 0.5) return
    lastScrollTop = nextScrollTop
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
      for (const timer of copiedTimers) clearTimeout(timer)
      copiedTimers.clear()
      container.removeEventListener('scroll', onScroll)
      observer?.disconnect()
      observer = null
      const blocks = container.querySelectorAll(`.mu-fenced-code[data-code-highlighted="true"], .mu-fenced-code:has(> .${TOOLBAR_CLASS})`)
      for (let i = 0; i < blocks.length; i++) {
        clearOverlay(blocks[i] as HTMLElement)
      }
    }
  }
}
