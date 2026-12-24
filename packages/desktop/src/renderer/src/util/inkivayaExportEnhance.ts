import { normalizeApplicationTheme, type ApplicationAppearance } from 'common/theme'
import { sanitize } from './dompurify'
import { renderMermaidSerialized } from './mermaidTheme'

type AlertKind = 'note' | 'tip' | 'important' | 'warning' | 'caution'

const ALERT_LABELS: Readonly<Record<AlertKind, string>> = {
  note: 'Note',
  tip: 'Tip',
  important: 'Important',
  warning: 'Warning',
  caution: 'Caution'
}

const ALERT_ICON_PATHS: Readonly<Record<AlertKind, string>> = {
  note: 'M0 8a8 8 0 1 1 16 0A8 8 0 0 1 0 8Zm8-6.5a6.5 6.5 0 1 0 0 13 6.5 6.5 0 0 0 0-13ZM6.5 7.75A.75.75 0 0 1 7.25 7h1a.75.75 0 0 1 .75.75v2.75h.25a.75.75 0 0 1 0 1.5h-2a.75.75 0 0 1 0-1.5h.25v-2h-.25a.75.75 0 0 1-.75-.75ZM8 6a1 1 0 1 1 0-2 1 1 0 0 1 0 2Z',
  tip: 'M8 1.5c-2.363 0-4 1.69-4 3.75 0 .984.424 1.625.984 2.304l.214.253c.223.264.47.556.673.848.284.411.537.896.621 1.49a.75.75 0 0 1-1.484.211c-.04-.282-.163-.547-.37-.847a8.456 8.456 0 0 0-.542-.68c-.084-.1-.173-.205-.268-.32C3.201 7.75 2.5 6.766 2.5 5.25 2.5 2.31 4.863 0 8 0s5.5 2.31 5.5 5.25c0 1.516-.701 2.5-1.328 3.259-.095.115-.184.22-.268.319-.207.245-.383.453-.541.681-.208.3-.33.565-.37.847a.751.751 0 0 1-1.485-.212c.084-.593.337-1.078.621-1.489.203-.292.45-.584.673-.848.075-.088.147-.173.213-.253.561-.679.985-1.32.985-2.304 0-2.06-1.637-3.75-4-3.75ZM5.75 12h4.5a.75.75 0 0 1 0 1.5h-4.5a.75.75 0 0 1 0-1.5ZM6 15.25a.75.75 0 0 1 .75-.75h2.5a.75.75 0 0 1 0 1.5h-2.5a.75.75 0 0 1-.75-.75Z',
  important: 'M0 1.75C0 .784.784 0 1.75 0h12.5C15.216 0 16 .784 16 1.75v9.5A1.75 1.75 0 0 1 14.25 13H8.06l-2.573 2.573A1.458 1.458 0 0 1 3 14.543V13H1.75A1.75 1.75 0 0 1 0 11.25Zm1.75-.25a.25.25 0 0 0-.25.25v9.5c0 .138.112.25.25.25h2a.75.75 0 0 1 .75.75v2.19l2.72-2.72a.749.749 0 0 1 .53-.22h6.5a.25.25 0 0 0 .25-.25v-9.5a.25.25 0 0 0-.25-.25Zm7 2.25v2.5a.75.75 0 0 1-1.5 0v-2.5a.75.75 0 0 1 1.5 0ZM9 9a1 1 0 1 1-2 0 1 1 0 0 1 2 0Z',
  warning: 'M6.457 1.047c.659-1.234 2.427-1.234 3.086 0l6.082 11.378A1.75 1.75 0 0 1 14.082 15H1.918a1.75 1.75 0 0 1-1.543-2.575Zm1.763.707a.25.25 0 0 0-.44 0L1.698 13.132a.25.25 0 0 0 .22.368h12.164a.25.25 0 0 0 .22-.368Zm.53 3.996v2.5a.75.75 0 0 1-1.5 0v-2.5a.75.75 0 0 1 1.5 0ZM9 11a1 1 0 1 1-2 0 1 1 0 0 1 2 0Z',
  caution: 'M4.47.22A.749.749 0 0 1 5 0h6c.199 0 .389.079.53.22l4.25 4.25c.141.14.22.331.22.53v6a.749.749 0 0 1-.22.53l-4.25 4.25A.749.749 0 0 1 11 16H5a.749.749 0 0 1-.53-.22L.22 11.53A.749.749 0 0 1 0 11V5c0-.199.079-.389.22-.53Zm.84 1.28L1.5 5.31v5.38l3.81 3.81h5.38l3.81-3.81V5.31L10.69 1.5ZM8 4a.75.75 0 0 1 .75.75v3.5a.75.75 0 0 1-1.5 0v-3.5A.75.75 0 0 1 8 4Zm0 8a1 1 0 1 1 0-2 1 1 0 0 1 0 2Z'
}

const ALERT_HEADER_RE = /^\[!(NOTE|TIP|IMPORTANT|WARNING|CAUTION)\]([+-])?(?:[ \t]+(.+))?[ \t]*$/i

export const INKIVAYA_ALERT_CALLOUT_CSS = `
:root {
  --color-important: #6B46C1;
}
.markdown-body .markdown-alert {
  break-inside: avoid;
  page-break-inside: avoid;
}
.markdown-body .markdown-alert-important {
  border-left-color: var(--color-important);
}
.markdown-body .markdown-alert-title {
  display: flex;
  align-items: center;
  gap: 0.45em;
}
.markdown-body .markdown-alert-icon {
  fill: currentColor;
  flex-shrink: 0;
}
.markdown-body details.markdown-callout > summary {
  cursor: pointer;
  list-style: none;
}
.markdown-body details.markdown-callout > summary::-webkit-details-marker {
  display: none;
}
`

const escapeHtml = (raw: string): string =>
  raw
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;')

const renderAlertIconSvg = (kind: AlertKind): string =>
  `<svg class="markdown-alert-icon" viewBox="0 0 16 16" width="16" height="16" aria-hidden="true"><path d="${ALERT_ICON_PATHS[kind]}"></path></svg>`

const findClosedFrontmatterEnd = (lines: readonly string[]): number => {
  if (lines.length < 3 || lines[0].trim() !== '---') return -1
  for (let i = 1; i < lines.length; i++) {
    const trimmed = lines[i].trim()
    if (trimmed === '---' || trimmed === '...') return i
  }
  return -1
}

type Segment =
  | { kind: 'plain'; text: string }
  | {
    kind: 'alert'
    alertType: AlertKind
    fold: 'open' | 'collapsed' | null
    title: string
    body: string
  }

const splitMarkdownForAlerts = (markdown: string): Segment[] => {
  const lines = markdown.split(/\r?\n/)
  const fmEnd = findClosedFrontmatterEnd(lines)
  const segments: Segment[] = []
  let plainBuf: string[] = []
  let activeFenceChar: '`' | '~' | null = null
  let activeFenceLen = 0

  const flushPlain = (): void => {
    if (plainBuf.length > 0) {
      segments.push({ kind: 'plain', text: plainBuf.join('\n') })
      plainBuf = []
    }
  }

  let i = 0
  while (i < lines.length) {
    const line = lines[i]
    if (fmEnd !== -1 && i <= fmEnd) {
      plainBuf.push(line)
      i++
      continue
    }
    if (!activeFenceChar) {
      const openFence = /^ {0,3}(`{3,}|~{3,})(.*)$/.exec(line)
      if (openFence && !(openFence[1][0] === '`' && openFence[2].includes('`'))) {
        activeFenceChar = openFence[1][0] === '~' ? '~' : '`'
        activeFenceLen = openFence[1].length
        plainBuf.push(line)
        i++
        continue
      }
      if (/^ {0,3}>/.test(line)) {
        const quoteStart = i
        const quoteLines: string[] = []
        while (i < lines.length && /^ {0,3}>/.test(lines[i])) {
          quoteLines.push(lines[i].replace(/^ {0,3}> ?/, ''))
          i++
        }
        const match = ALERT_HEADER_RE.exec((quoteLines[0] ?? '').trim())
        if (match) {
          flushPlain()
          const alertType = match[1].toLowerCase() as AlertKind
          const marker = match[2]
          const fold: 'open' | 'collapsed' | null =
            marker === '+' ? 'open' : marker === '-' ? 'collapsed' : null
          const customTitle = (match[3] ?? '').trim()
          segments.push({
            kind: 'alert',
            alertType,
            fold,
            title: customTitle || ALERT_LABELS[alertType],
            body: quoteLines.slice(1).join('\n')
          })
          continue
        }
        plainBuf.push(...lines.slice(quoteStart, i))
        continue
      }
      plainBuf.push(line)
      i++
    } else {
      plainBuf.push(line)
      const closeFence = /^ {0,3}(`{3,}|~{3,})[ \t]*$/.exec(line)
      if (
        closeFence &&
        closeFence[1][0] === activeFenceChar &&
        closeFence[1].length >= activeFenceLen
      ) {
        activeFenceChar = null
        activeFenceLen = 0
      }
      i++
    }
  }
  flushPlain()
  return segments
}

export async function renderEnhancedInkivayaFragment(
  markdown: string,
  renderPlainFragment: (md: string) => Promise<string>,
  options: { forceOpenCallouts?: boolean } = {}
): Promise<string> {
  const segments = splitMarkdownForAlerts(markdown)
  const hasAlert = segments.some((s) => s.kind === 'alert')
  if (!hasAlert) {
    return renderPlainFragment(markdown)
  }
  const parts: string[] = []
  for (const seg of segments) {
    if (seg.kind === 'plain') {
      if (seg.text.trim().length > 0) {
        parts.push(await renderPlainFragment(seg.text))
      }
      continue
    }
    const innerHtml = seg.body.trim().length > 0 ? await renderPlainFragment(seg.body) : ''
    const iconSvg = renderAlertIconSvg(seg.alertType)
    const safeTitle = escapeHtml(seg.title)
    if (seg.fold) {
      const openAttr = seg.fold === 'open' || options.forceOpenCallouts ? ' open' : ''
      parts.push(
        `<details class="markdown-alert markdown-alert-${seg.alertType} markdown-callout" data-callout="${seg.alertType}" data-callout-fold="${seg.fold}"${openAttr}><summary class="markdown-alert-title">${iconSvg}<span>${safeTitle}</span></summary>${innerHtml}</details>`
      )
    } else {
      parts.push(
        `<blockquote class="markdown-alert markdown-alert-${seg.alertType}" data-callout="${seg.alertType}"><p class="markdown-alert-title">${iconSvg}<span>${safeTitle}</span></p>${innerHtml}</blockquote>`
      )
    }
  }
  return parts.join('\n')
}

export function injectInkivayaAlertStyles(fullDocumentHtml: string): string {
  if (fullDocumentHtml.includes('--color-important')) {
    return fullDocumentHtml
  }
  if (fullDocumentHtml.includes('</style>')) {
    return fullDocumentHtml.replace('</style>', `${INKIVAYA_ALERT_CALLOUT_CSS}\n</style>`)
  }
  if (fullDocumentHtml.includes('</head>')) {
    return fullDocumentHtml.replace(
      '</head>',
      `<style>${INKIVAYA_ALERT_CALLOUT_CSS}</style>\n</head>`
    )
  }
  return fullDocumentHtml
}

const unescapeHtmlEntities = (raw: string): string =>
  raw
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&quot;/g, '"')
    .replace(/&#39;/g, "'")
    .replace(/&amp;/g, '&')

const PLANTUML_ALPHABET = '0123456789ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz-_'
const DEFAULT_PLANTUML_SERVER = 'https://www.plantuml.com/plantuml'

const encodePlantUml6bit = (bytes: Uint8Array): string => {
  let out = ''
  for (let i = 0; i < bytes.length; i += 3) {
    const b1 = bytes[i] ?? 0
    const b2 = bytes[i + 1] ?? 0
    const b3 = bytes[i + 2] ?? 0
    const c1 = b1 >> 2
    const c2 = ((b1 & 0x3) << 4) | (b2 >> 4)
    const c3 = ((b2 & 0xf) << 2) | (b3 >> 6)
    const c4 = b3 & 0x3f
    out +=
      PLANTUML_ALPHABET[c1 & 0x3f] +
      PLANTUML_ALPHABET[c2 & 0x3f] +
      PLANTUML_ALPHABET[c3 & 0x3f] +
      PLANTUML_ALPHABET[c4 & 0x3f]
  }
  return out
}

export async function encodePlantUmlSource(source: string): Promise<string> {
  if (typeof CompressionStream === 'undefined') {
    throw new Error('CompressionStream is unavailable')
  }
  const input = new TextEncoder().encode(source)
  const stream = new CompressionStream('deflate-raw')
  const writer = stream.writable.getWriter()
  const writePromise = writer.write(input).then(() => writer.close())
  const compressed = new Uint8Array(await new Response(stream.readable).arrayBuffer())
  await writePromise
  return encodePlantUml6bit(compressed)
}

let mermaidRenderSeq = 0

async function defaultRenderMermaid(
  code: string,
  appearance: ApplicationAppearance = 'light'
): Promise<string | null> {
  if (typeof document === 'undefined') return null
  const id = `inkiva-export-mermaid-${++mermaidRenderSeq}`
  try {
    const svg = await renderMermaidSerialized(code, {
      id,
      appearance: normalizeApplicationTheme(appearance),
      layout: 'dagre'
    })
    return svg || null
  } catch {
    return null
  }
}

const MATH_BLOCK_RE =
  /<(div|span) class="(mu-math-block|mu-math-inline)" data-math-display="(true|false)"><code>([\s\S]*?)<\/code><\/\1>/g
const DIAGRAM_FIGURE_RE =
  /<figure class="mu-diagram-block" data-diagram-lang="(mermaid|plantuml)"><pre class="mu-diagram-source"><code class="language-\1">([\s\S]*?)<\/code><\/pre><\/figure>/g

export interface EnhanceExportHtmlOptions {
  appearance?: ApplicationAppearance
  renderMermaid?: (code: string, appearance: ApplicationAppearance) => Promise<string | null>
  plantUmlServer?: string
}

const MERMAID_SVG_DOMPURIFY_CONFIG = Object.freeze({
  USE_PROFILES: { svg: true, svgFilters: true, html: true },
  FORBID_TAGS: ['script', 'iframe', 'object', 'embed'],
  FORBID_ATTR: ['contenteditable'],
  ADD_TAGS: ['foreignObject', 'style'],
  ADD_ATTR: ['marker-start', 'marker-mid', 'marker-end', 'dominant-baseline', 'text-anchor', 'xlink:href'],
  RETURN_TRUSTED_TYPE: false
})

const scopeMermaidSvgIds = (svg: string, instanceSeq: number): string => {
  const ids = new Set<string>()
  const idRe = /\bid="([^"]+)"/g
  let m: RegExpExecArray | null
  while ((m = idRe.exec(svg)) !== null) {
    if (m[1]) ids.add(m[1])
  }
  if (ids.size === 0) return svg
  const suffix = `-i${instanceSeq}`
  let next = svg
  for (const oldId of ids) {
    const newId = `${oldId}${suffix}`
    const escaped = oldId.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
    next = next
      .replace(new RegExp(`\\bid="${escaped}"`, 'g'), `id="${newId}"`)
      .replace(new RegExp(`url\\(#${escaped}\\)`, 'g'), `url(#${newId})`)
      .replace(new RegExp(`href="#${escaped}"`, 'g'), `href="#${newId}"`)
      .replace(new RegExp(`#(${escaped})(?=[\\s{,:;>])`, 'g'), `#${newId}`)
  }
  return next
}

const sanitizeMermaidSvg = (rawSvg: string, instanceSeq: number): string => {
  const scoped = scopeMermaidSvgIds(rawSvg, instanceSeq)
  if (typeof window === 'undefined' || typeof DOMParser === 'undefined') {
    return scoped.replace(/<script[\s\S]*?<\/script>/gi, '').replace(/\son\w+\s*=\s*"[^"]*"/gi, '')
  }
  return sanitize(scoped, MERMAID_SVG_DOMPURIFY_CONFIG)
}

export async function enhanceInkivayaExportHtml(
  html: string,
  options: EnhanceExportHtmlOptions = {}
): Promise<string> {
  let out = html

  if (out.includes('mu-math-block') || out.includes('mu-math-inline')) {
    try {
      const katexMod = await import('katex')
      const katex = katexMod.default ?? katexMod
      out = out.replace(
        MATH_BLOCK_RE,
        (full, tag: string, cls: string, displayFlag: string, encodedTex: string) => {
          const displayMode = displayFlag === 'true'
          const tex = unescapeHtmlEntities(encodedTex)
          try {
            const rendered = katex.renderToString(tex, {
              displayMode,
              throwOnError: false,
              strict: false,
              trust: false
            })
            return `<${tag} class="${cls}" data-math-display="${displayFlag}">${rendered}</${tag}>`
          } catch {
            return full
          }
        }
      )
    } catch {
      // Keep escaped TeX fallback if KaTeX is unavailable.
    }
  }

  if (out.includes('data-diagram-lang="mermaid"') || out.includes('data-diagram-lang="plantuml"')) {
    const matches = [...out.matchAll(DIAGRAM_FIGURE_RE)]
    if (matches.length > 0) {
      const renderMermaid = options.renderMermaid ?? defaultRenderMermaid
      const appearance = normalizeApplicationTheme(options.appearance)
      const serverBase = (options.plantUmlServer ?? DEFAULT_PLANTUML_SERVER).replace(/\/+$/, '')
      const sourceSvgCache = new Map<string, string>()
      const plantUmlCache = new Map<string, string>()
      const perOccurrenceReplacements: string[] = []

      for (const m of matches) {
        const full = m[0]
        const lang = m[1]
        const source = unescapeHtmlEntities(m[2])
        if (lang === 'plantuml') {
          let replacement = plantUmlCache.get(source)
          if (!replacement) {
            try {
              const encoded = await encodePlantUmlSource(source)
              const src = `${serverBase}/svg/${encoded}`
              replacement = `<figure class="mu-diagram-block" data-diagram-lang="plantuml"><img src="${escapeHtml(src)}" alt="PlantUML diagram" /></figure>`
              plantUmlCache.set(source, replacement)
            } catch {
              replacement = full
            }
          }
          perOccurrenceReplacements.push(replacement)
        } else if (lang === 'mermaid') {
          let rawSvg = sourceSvgCache.get(source)
          if (!rawSvg) {
            const rendered = await renderMermaid(source, appearance)
            if (rendered && rendered.includes('<svg')) {
              rawSvg = rendered
              sourceSvgCache.set(source, rendered)
            }
          }
          if (rawSvg) {
            const safeSvg = sanitizeMermaidSvg(rawSvg, ++mermaidRenderSeq)
            perOccurrenceReplacements.push(`<div class="mermaid">${safeSvg}</div>`)
          } else {
            perOccurrenceReplacements.push(full)
          }
        } else {
          perOccurrenceReplacements.push(full)
        }
      }

      if (perOccurrenceReplacements.length > 0) {
        let idx = 0
        out = out.replace(DIAGRAM_FIGURE_RE, () => perOccurrenceReplacements[idx++] ?? '')
      }
    }
  }

  return out
}

const FONT_FACE_BLOCK_RE = /@font-face\s*\{[^}]*\}/g
const FAMILY_RE = /font-family\s*:\s*([^;}]+)/
const WEIGHT_RE = /font-weight\s*:\s*([^;}]+)/
const STYLE_RE = /font-style\s*:\s*([^;}]+)/
const SRC_RE = /src\s*:[^;}]*/
const QUOTE_RE = /^["']|["']$/g

const normalizeFontWeight = (raw: string): string => {
  const w = raw.trim().toLowerCase()
  if (w === '400') return 'normal'
  if (w === '700') return 'bold'
  return w
}

export function embedKatexFontFaces(css: string, faces: Readonly<Record<string, string>>): string {
  return css.replace(FONT_FACE_BLOCK_RE, (block) => {
    const family = block.match(FAMILY_RE)?.[1]?.trim().replace(QUOTE_RE, '') ?? ''
    if (!family) return block
    const weight = normalizeFontWeight(block.match(WEIGHT_RE)?.[1] ?? 'normal')
    const style = (block.match(STYLE_RE)?.[1] ?? 'normal').trim().toLowerCase()
    const dataUri = faces[`${family}|${weight}|${style}`]
    if (!dataUri) return block
    return block.replace(SRC_RE, `src: url(${dataUri}) format("woff2")`)
  })
}

let cachedEmbeddedKatexCss: string | null = null

async function loadEmbeddedKatexCss(): Promise<string> {
  if (cachedEmbeddedKatexCss !== null) return cachedEmbeddedKatexCss
  const [
    cssMod,
    amsRegular,
    caligraphicBold,
    caligraphicRegular,
    frakturBold,
    frakturRegular,
    mainBold,
    mainBoldItalic,
    mainItalic,
    mainRegular,
    mathBoldItalic,
    mathItalic,
    sansSerifBold,
    sansSerifItalic,
    sansSerifRegular,
    scriptRegular,
    size1Regular,
    size2Regular,
    size3Regular,
    size4Regular,
    typewriterRegular
  ] = await Promise.all([
    import('katex/dist/katex.min.css?raw'),
    import('katex/dist/fonts/KaTeX_AMS-Regular.woff2?inline'),
    import('katex/dist/fonts/KaTeX_Caligraphic-Bold.woff2?inline'),
    import('katex/dist/fonts/KaTeX_Caligraphic-Regular.woff2?inline'),
    import('katex/dist/fonts/KaTeX_Fraktur-Bold.woff2?inline'),
    import('katex/dist/fonts/KaTeX_Fraktur-Regular.woff2?inline'),
    import('katex/dist/fonts/KaTeX_Main-Bold.woff2?inline'),
    import('katex/dist/fonts/KaTeX_Main-BoldItalic.woff2?inline'),
    import('katex/dist/fonts/KaTeX_Main-Italic.woff2?inline'),
    import('katex/dist/fonts/KaTeX_Main-Regular.woff2?inline'),
    import('katex/dist/fonts/KaTeX_Math-BoldItalic.woff2?inline'),
    import('katex/dist/fonts/KaTeX_Math-Italic.woff2?inline'),
    import('katex/dist/fonts/KaTeX_SansSerif-Bold.woff2?inline'),
    import('katex/dist/fonts/KaTeX_SansSerif-Italic.woff2?inline'),
    import('katex/dist/fonts/KaTeX_SansSerif-Regular.woff2?inline'),
    import('katex/dist/fonts/KaTeX_Script-Regular.woff2?inline'),
    import('katex/dist/fonts/KaTeX_Size1-Regular.woff2?inline'),
    import('katex/dist/fonts/KaTeX_Size2-Regular.woff2?inline'),
    import('katex/dist/fonts/KaTeX_Size3-Regular.woff2?inline'),
    import('katex/dist/fonts/KaTeX_Size4-Regular.woff2?inline'),
    import('katex/dist/fonts/KaTeX_Typewriter-Regular.woff2?inline')
  ])

  const faces: Record<string, string> = {
    'KaTeX_AMS|normal|normal': amsRegular.default,
    'KaTeX_Caligraphic|bold|normal': caligraphicBold.default,
    'KaTeX_Caligraphic|normal|normal': caligraphicRegular.default,
    'KaTeX_Fraktur|bold|normal': frakturBold.default,
    'KaTeX_Fraktur|normal|normal': frakturRegular.default,
    'KaTeX_Main|bold|normal': mainBold.default,
    'KaTeX_Main|bold|italic': mainBoldItalic.default,
    'KaTeX_Main|normal|italic': mainItalic.default,
    'KaTeX_Main|normal|normal': mainRegular.default,
    'KaTeX_Math|bold|italic': mathBoldItalic.default,
    'KaTeX_Math|normal|italic': mathItalic.default,
    'KaTeX_SansSerif|bold|normal': sansSerifBold.default,
    'KaTeX_SansSerif|normal|italic': sansSerifItalic.default,
    'KaTeX_SansSerif|normal|normal': sansSerifRegular.default,
    'KaTeX_Script|normal|normal': scriptRegular.default,
    'KaTeX_Size1|normal|normal': size1Regular.default,
    'KaTeX_Size2|normal|normal': size2Regular.default,
    'KaTeX_Size3|normal|normal': size3Regular.default,
    'KaTeX_Size4|normal|normal': size4Regular.default,
    'KaTeX_Typewriter|normal|normal': typewriterRegular.default
  }

  cachedEmbeddedKatexCss = embedKatexFontFaces(cssMod.default, faces)
  return cachedEmbeddedKatexCss
}

export async function injectInkivayaKatexStyles(fullDocumentHtml: string): Promise<string> {
  if (
    !fullDocumentHtml.includes('class="katex"') ||
    fullDocumentHtml.includes('data-inkiva-katex="true"')
  ) {
    return fullDocumentHtml
  }
  const katexCss = await loadEmbeddedKatexCss()
  const styleTag = `<style data-inkiva-katex="true">${katexCss}</style>`
  if (fullDocumentHtml.includes('</head>')) {
    return fullDocumentHtml.replace('</head>', () => `${styleTag}\n</head>`)
  }
  return fullDocumentHtml
}

let cachedGithubMarkdownLightCss: string | null = null
let cachedGithubMarkdownDarkCss: string | null = null

const EXPORT_APPEARANCE_BODY_CSS: Record<ApplicationAppearance, string> = {
  light: 'html[data-inkiva-appearance="light"], html[data-inkiva-appearance="light"] body { background: #ffffff; color: #1f2329; } .markdown-body { background: #ffffff; color: #1f2329; }',
  dark: 'html[data-inkiva-appearance="dark"], html[data-inkiva-appearance="dark"] body { background: #1b1d21; color: #e8ebf0; } .markdown-body { background: #1b1d21; color: #e8ebf0; }',
  paper: 'html[data-inkiva-appearance="paper"], html[data-inkiva-appearance="paper"] body { background: #f8f8f6; color: #303236; } .markdown-body { background: #f8f8f6; color: #303236; }'
}

export async function injectGithubMarkdownExportStyles(
  fullDocumentHtml: string,
  appearance: ApplicationAppearance = 'light'
): Promise<string> {
  const resolved = normalizeApplicationTheme(appearance)
  let next = fullDocumentHtml
  if (resolved !== 'light' && /<html\b[^>]*>/i.test(next) && !/data-inkiva-appearance=/.test(next)) {
    next = next.replace(/<html(\b[^>]*)>/i, (_m, attrs: string) => `<html${attrs} data-inkiva-appearance="${resolved}">`)
  }
  if (next.includes('data-inkiva-gfm-css="true"')) {
    return next
  }
  let gfmCss: string
  if (resolved === 'dark') {
    if (cachedGithubMarkdownDarkCss === null) {
      const mod = await import('github-markdown-css/github-markdown-dark.css?raw')
      cachedGithubMarkdownDarkCss = mod.default
    }
    gfmCss = cachedGithubMarkdownDarkCss
  } else {
    if (cachedGithubMarkdownLightCss === null) {
      const mod = await import('github-markdown-css/github-markdown-light.css?raw')
      cachedGithubMarkdownLightCss = mod.default
    }
    gfmCss = cachedGithubMarkdownLightCss
  }
  const styleTag = `<style data-inkiva-gfm-css="true">${gfmCss}\n${EXPORT_APPEARANCE_BODY_CSS[resolved]}</style>`
  if (next.includes('</head>')) {
    return next.replace('</head>', () => `${styleTag}\n</head>`)
  }
  return next
}
