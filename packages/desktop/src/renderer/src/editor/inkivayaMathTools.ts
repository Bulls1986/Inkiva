export interface InkivayaMathRenderOptions {
  readonly displayMode: boolean
  readonly throwOnError: boolean
  readonly trust: boolean
  readonly macros?: Record<string, string>
}

export type InkivayaMathRenderFn = (
  targetEl: HTMLElement,
  tex: string,
  options: InkivayaMathRenderOptions
) => Promise<void> | void

export interface InkivayaMathToolsOptions {
  readonly container: HTMLElement
  readonly getMacros?: () => Record<string, string> | undefined
  readonly renderMath?: InkivayaMathRenderFn
}

export interface InkivayaMathToolsHandle {
  readonly refresh: () => void
  readonly dispose: () => void
}

type KatexRenderMethod = (
  tex: string,
  el: HTMLElement,
  options: InkivayaMathRenderOptions
) => void

let cachedKatexRender: KatexRenderMethod | null = null
let katexLoadPromise: Promise<KatexRenderMethod | null> | null = null

const loadKatexRender = (): Promise<KatexRenderMethod | null> => {
  if (cachedKatexRender) return Promise.resolve(cachedKatexRender)
  if (!katexLoadPromise) {
    katexLoadPromise = import('katex')
      .then((mod) => {
        const candidate = mod as {
          default?: { render?: KatexRenderMethod }
          render?: KatexRenderMethod
        }
        const fn = candidate.default?.render ?? candidate.render ?? null
        cachedKatexRender = typeof fn === 'function' ? fn : null
        return cachedKatexRender
      })
      .catch(() => null)
  }
  return katexLoadPromise
}

function getMacrosKey(macros: Record<string, string> | undefined): string {
  if (!macros) return ''
  const keys = Object.keys(macros).sort()
  if (keys.length === 0) return ''
  return keys.map((k) => `${k}=${macros[k]}`).join('\u0000')
}

function extractBlockTexFallback(el: HTMLElement): string {
  const source = el.querySelector('.mu-math-source')
  const raw = (source?.textContent ?? el.textContent ?? '').replace(/\r\n/g, '\n').trim()
  if (!raw.startsWith('$$')) return raw
  const afterOpen = raw.slice(2)
  return (afterOpen.endsWith('$$') && afterOpen.length >= 2 ? afterOpen.slice(0, -2) : afterOpen).trim()
}

function extractTex(el: HTMLElement, displayMode: boolean): string {
  const attr = el.getAttribute('data-math-tex')
  if (attr !== null) return attr.trim()
  if (displayMode) return extractBlockTexFallback(el)
  const source = el.querySelector('.mu-math-source')
  return (source?.textContent ?? '').trim()
}

function isInsideTableCell(el: HTMLElement): boolean {
  return Boolean(el.closest?.('table.mu-table, .mu-table-cell-content'))
}

function findMathHosts(root: HTMLElement): HTMLElement[] {
  const hosts: HTMLElement[] = []
  if (root.matches('.mu-math, .mu-math-block') && !isInsideTableCell(root)) {
    hosts.push(root)
  }
  const found = root.querySelectorAll('.mu-math, .mu-math-block')
  for (let i = 0; i < found.length; i++) {
    const el = found[i] as HTMLElement
    if (!isInsideTableCell(el)) {
      hosts.push(el)
    }
  }
  return hosts
}

/**
 * Lazily renders Inkivaya inline (`.mu-math`) and block (`.mu-math-block`) formulas with KaTeX.
 * Never imports KaTeX at module evaluation time so documents without math incur zero load cost.
 */
export function attachInkivayaMathTools(options: InkivayaMathToolsOptions): InkivayaMathToolsHandle {
  const { container, getMacros, renderMath } = options
  const doc = container.ownerDocument ?? document
  let disposed = false
  let isMutating = false
  let generation = 0
  let scheduledTimer: ReturnType<typeof setTimeout> | null = null
  let observer: MutationObserver | null = null

  const renderHost = async(
    host: HTMLElement,
    force: boolean,
    runGeneration: number,
    activeRender: InkivayaMathRenderFn
  ): Promise<void> => {
    if (disposed || runGeneration !== generation || !host.isConnected) return
    const displayMode = host.classList.contains('mu-math-block')
    const tex = extractTex(host, displayMode)
    const renderClass = displayMode ? 'mu-math-preview' : 'mu-math-render'
    const existing = host.querySelector(`.${renderClass}`) as HTMLElement | null
    const macros = getMacros?.()
    const macrosKey = getMacrosKey(macros)

    if (!tex) {
      if (existing) {
        isMutating = true
        try {
          existing.remove()
          host.removeAttribute('data-math-rendered')
        } finally {
          observer?.takeRecords()
          isMutating = false
        }
      }
      return
    }

    if (
      !force &&
      existing &&
      existing.getAttribute('data-math-rendered-tex') === tex &&
      existing.getAttribute('data-math-macros-key') === macrosKey &&
      host.getAttribute('data-math-rendered') === 'true'
    ) {
      return
    }

    const scratch = doc.createElement(displayMode ? 'div' : 'span')
    try {
      await activeRender(scratch, tex, {
        displayMode,
        throwOnError: false,
        trust: false,
        ...(macros ? { macros: { ...macros } } : {})
      })
    } catch {
      return
    }

    if (disposed || runGeneration !== generation || !host.isConnected) return
    if (extractTex(host, displayMode) !== tex) return

    isMutating = true
    try {
      // Re-query after await so concurrent non-force scans update in place instead of appending duplicates.
      const liveExisting = host.querySelector(`.${renderClass}`) as HTMLElement | null
      const target = liveExisting ?? doc.createElement(displayMode ? 'div' : 'span')
      target.className = renderClass
      target.setAttribute('contenteditable', 'false')
      if (!displayMode) {
        target.setAttribute('aria-hidden', 'true')
      }
      target.setAttribute('data-math-rendered-tex', tex)
      target.setAttribute('data-math-macros-key', macrosKey)
      target.replaceChildren(...Array.from(scratch.childNodes))
      if (!target.parentElement) {
        host.appendChild(target)
      }
      host.setAttribute('data-math-rendered', 'true')
    } finally {
      observer?.takeRecords()
      isMutating = false
    }
  }

  const scan = async(force: boolean): Promise<void> => {
    if (disposed) return
    const hosts = findMathHosts(container)
    if (hosts.length === 0) return

    const runGeneration = generation
    let activeRender: InkivayaMathRenderFn | null = renderMath ?? null
    if (!activeRender) {
      const katexRender = await loadKatexRender()
      if (!katexRender || disposed || runGeneration !== generation) return
      activeRender = (targetEl, tex, opts) => {
        katexRender(tex, targetEl, opts)
      }
    }

    for (let i = 0; i < hosts.length; i++) {
      await renderHost(hosts[i], force, runGeneration, activeRender)
      if (disposed || runGeneration !== generation) return
    }
  }

  const scheduleScan = (force = false): void => {
    if (disposed) return
    if (scheduledTimer !== null) {
      clearTimeout(scheduledTimer)
    }
    scheduledTimer = setTimeout(() => {
      scheduledTimer = null
      void scan(force)
    }, 0)
  }

  const refresh = (): void => {
    if (disposed) return
    generation += 1
    scheduleScan(true)
  }

  if (typeof MutationObserver !== 'undefined') {
    observer = new MutationObserver((records) => {
      if (isMutating || disposed) return
      for (let i = 0; i < records.length; i++) {
        const record = records[i]
        if (record.type === 'attributes') {
          const t = record.target
          if (t instanceof HTMLElement && t.matches('.mu-math, .mu-math-block') && !isInsideTableCell(t)) {
            scheduleScan(false)
            return
          }
          continue
        }
        const added = record.addedNodes
        for (let j = 0; j < added.length; j++) {
          const node = added[j]
          if (node instanceof HTMLElement) {
            if (
              (node.matches('.mu-math, .mu-math-block') && !isInsideTableCell(node)) ||
              findMathHosts(node).length > 0
            ) {
              scheduleScan(false)
              return
            }
          }
        }
      }
    })
    observer.observe(container, {
      childList: true,
      subtree: true,
      attributes: true,
      attributeFilter: ['data-math-tex']
    })
  }

  void scan(false)

  return {
    refresh,
    dispose: () => {
      if (disposed) return
      disposed = true
      generation += 1
      if (scheduledTimer !== null) {
        clearTimeout(scheduledTimer)
        scheduledTimer = null
      }
      observer?.disconnect()
      observer = null
    }
  }
}
