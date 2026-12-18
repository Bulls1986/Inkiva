import type {
  RichTextCopyPlatform,
  RichTextPlatformPreset,
  RichTextStyledPayload
} from '@shared/types/publishCopy'

const PRESET_MAP: Record<RichTextCopyPlatform, RichTextPlatformPreset> = {
  wechat: {
    id: 'wechat',
    name: 'WeChat Official Account',
    accentColor: '#07c160',
    fontFamily: "-apple-system, BlinkMacSystemFont, 'PingFang SC', 'Hiragino Sans GB', 'Microsoft YaHei', sans-serif",
    containerStyle:
      "font-family: -apple-system, BlinkMacSystemFont, 'PingFang SC', 'Hiragino Sans GB', 'Microsoft YaHei', sans-serif; font-size: 15px; line-height: 1.75; color: #2b2b2b; letter-spacing: 0.02em; word-break: break-word;",
    tagStyles: {
      h1: 'font-size: 22px; font-weight: 700; color: #1a1a1a; margin: 24px 0 12px; padding-bottom: 8px; border-bottom: 2px solid #07c160; line-height: 1.4;',
      h2: 'font-size: 18px; font-weight: 700; color: #1a1a1a; margin: 22px 0 10px; padding-left: 10px; border-left: 4px solid #07c160; line-height: 1.45;',
      h3: 'font-size: 16px; font-weight: 600; color: #1a1a1a; margin: 18px 0 8px; line-height: 1.5;',
      h4: 'font-size: 15px; font-weight: 600; color: #333333; margin: 14px 0 6px;',
      p: 'margin: 0 0 14px; font-size: 15px; line-height: 1.75; color: #2b2b2b;',
      blockquote:
        'margin: 14px 0; padding: 10px 14px; background-color: #f6f8fa; border-left: 3px solid #07c160; color: #555555; font-size: 14px; line-height: 1.7;',
      pre: 'margin: 14px 0; padding: 12px 14px; background-color: #f6f8fa; border-radius: 6px; overflow-x: auto; font-size: 13px; line-height: 1.55;',
      ul: 'margin: 10px 0 14px; padding-left: 22px;',
      ol: 'margin: 10px 0 14px; padding-left: 22px;',
      li: 'margin: 4px 0; line-height: 1.7;',
      a: 'color: #07c160; text-decoration: none; border-bottom: 1px solid #07c160;',
      img: 'max-width: 100%; height: auto; display: block; margin: 14px auto; border-radius: 6px;',
      table: 'width: 100%; border-collapse: collapse; margin: 14px 0; font-size: 14px;',
      th: 'border: 1px solid #dfe2e5; padding: 8px 10px; background-color: #f2f5f7; font-weight: 600; text-align: left;',
      td: 'border: 1px solid #dfe2e5; padding: 8px 10px; text-align: left;',
      hr: 'border: none; border-top: 1px solid #e5e7eb; margin: 20px 0;',
      strong: 'font-weight: 700; color: #111111;',
      em: 'font-style: italic;'
    },
    inlineCodeStyle:
      "font-family: Menlo, Monaco, Consolas, 'Courier New', monospace; font-size: 13px; padding: 2px 5px; margin: 0 2px; border-radius: 3px; background-color: #f3f4f6; color: #d63384;",
    preCodeStyle:
      "font-family: Menlo, Monaco, Consolas, 'Courier New', monospace; font-size: 13px; line-height: 1.55; color: #24292e; white-space: pre;"
  },
  zhihu: {
    id: 'zhihu',
    name: 'Zhihu',
    accentColor: '#056de8',
    fontFamily: "-apple-system, BlinkMacSystemFont, 'Helvetica Neue', 'PingFang SC', 'Microsoft YaHei', sans-serif",
    containerStyle:
      "font-family: -apple-system, BlinkMacSystemFont, 'Helvetica Neue', 'PingFang SC', 'Microsoft YaHei', sans-serif; font-size: 16px; line-height: 1.75; color: #121212;",
    tagStyles: {
      h1: 'font-size: 22px; font-weight: 700; color: #121212; margin: 22px 0 12px; line-height: 1.4;',
      h2: 'font-size: 19px; font-weight: 600; color: #121212; margin: 20px 0 10px; line-height: 1.45;',
      h3: 'font-size: 16px; font-weight: 600; color: #121212; margin: 16px 0 8px;',
      h4: 'font-size: 15px; font-weight: 600; color: #444444; margin: 14px 0 6px;',
      p: 'margin: 0 0 16px; font-size: 16px; line-height: 1.75; color: #121212;',
      blockquote:
        'margin: 14px 0; padding: 8px 14px; border-left: 3px solid #d3d3d3; color: #646464; background-color: #fafafa;',
      pre: 'margin: 14px 0; padding: 12px 14px; background-color: #f6f6f6; border-radius: 4px; overflow-x: auto; font-size: 13px;',
      ul: 'margin: 10px 0 16px; padding-left: 24px;',
      ol: 'margin: 10px 0 16px; padding-left: 24px;',
      li: 'margin: 4px 0; line-height: 1.75;',
      a: 'color: #056de8; text-decoration: none;',
      img: 'max-width: 100%; height: auto; display: block; margin: 14px auto;',
      table: 'width: 100%; border-collapse: collapse; margin: 14px 0; font-size: 14px;',
      th: 'border: 1px solid #ebebeb; padding: 8px 10px; background-color: #f6f6f6; font-weight: 600; text-align: left;',
      td: 'border: 1px solid #ebebeb; padding: 8px 10px; text-align: left;',
      hr: 'border: none; border-top: 1px solid #ebebeb; margin: 20px 0;',
      strong: 'font-weight: 600; color: #121212;',
      em: 'font-style: italic;'
    },
    inlineCodeStyle:
      'font-family: Menlo, Monaco, Consolas, monospace; font-size: 13px; padding: 2px 5px; border-radius: 3px; background-color: #f6f6f6; color: #1f2328;',
    preCodeStyle:
      'font-family: Menlo, Monaco, Consolas, monospace; font-size: 13px; line-height: 1.55; color: #1f2328; white-space: pre;'
  },
  juejin: {
    id: 'juejin',
    name: 'Juejin',
    accentColor: '#1e80ff',
    fontFamily: "-apple-system, BlinkMacSystemFont, 'Segoe UI', 'PingFang SC', 'Hiragino Sans GB', sans-serif",
    containerStyle:
      "font-family: -apple-system, BlinkMacSystemFont, 'Segoe UI', 'PingFang SC', 'Hiragino Sans GB', sans-serif; font-size: 15px; line-height: 1.75; color: #252933;",
    tagStyles: {
      h1: 'font-size: 24px; font-weight: 700; color: #1e80ff; margin: 24px 0 12px; padding-bottom: 6px; border-bottom: 1px solid #e4e6eb;',
      h2: 'font-size: 20px; font-weight: 700; color: #252933; margin: 22px 0 10px; padding-left: 10px; border-left: 4px solid #1e80ff;',
      h3: 'font-size: 17px; font-weight: 600; color: #252933; margin: 18px 0 8px;',
      h4: 'font-size: 15px; font-weight: 600; color: #515767; margin: 14px 0 6px;',
      p: 'margin: 0 0 14px; font-size: 15px; line-height: 1.75; color: #252933;',
      blockquote:
        'margin: 16px 0; padding: 10px 16px; background-color: #f4f5f5; border-left: 4px solid #1e80ff; color: #515767;',
      pre: 'margin: 16px 0; padding: 14px; background-color: #f7f8fa; border-radius: 6px; overflow-x: auto; font-size: 13px;',
      ul: 'margin: 10px 0 14px; padding-left: 24px;',
      ol: 'margin: 10px 0 14px; padding-left: 24px;',
      li: 'margin: 4px 0; line-height: 1.7;',
      a: 'color: #1e80ff; text-decoration: none;',
      img: 'max-width: 100%; height: auto; display: block; margin: 14px auto; border-radius: 4px;',
      table: 'width: 100%; border-collapse: collapse; margin: 14px 0; font-size: 14px;',
      th: 'border: 1px solid #e4e6eb; padding: 8px 12px; background-color: #f2f3f5; font-weight: 600; text-align: left;',
      td: 'border: 1px solid #e4e6eb; padding: 8px 12px; text-align: left;',
      hr: 'border: none; border-top: 1px solid #e4e6eb; margin: 20px 0;',
      strong: 'font-weight: 700; color: #1d2129;',
      em: 'font-style: italic;'
    },
    inlineCodeStyle:
      'font-family: Menlo, Monaco, Consolas, monospace; font-size: 13px; padding: 2px 6px; border-radius: 3px; background-color: #fff5f5; color: #ff502c;',
    preCodeStyle:
      'font-family: Menlo, Monaco, Consolas, monospace; font-size: 13px; line-height: 1.55; color: #252933; white-space: pre;'
  },
  medium: {
    id: 'medium',
    name: 'Medium',
    accentColor: '#1a8917',
    fontFamily: "Georgia, Cambria, 'Times New Roman', Times, serif",
    containerStyle:
      "font-family: Georgia, Cambria, 'Times New Roman', Times, serif; font-size: 18px; line-height: 1.65; color: #242424;",
    tagStyles: {
      h1: "font-family: -apple-system, BlinkMacSystemFont, 'Segoe UI', Roboto, sans-serif; font-size: 28px; font-weight: 700; color: #242424; margin: 28px 0 12px; line-height: 1.25;",
      h2: "font-family: -apple-system, BlinkMacSystemFont, 'Segoe UI', Roboto, sans-serif; font-size: 22px; font-weight: 700; color: #242424; margin: 24px 0 10px; line-height: 1.3;",
      h3: "font-family: -apple-system, BlinkMacSystemFont, 'Segoe UI', Roboto, sans-serif; font-size: 18px; font-weight: 600; color: #242424; margin: 20px 0 8px;",
      h4: 'font-size: 16px; font-weight: 600; color: #444444; margin: 16px 0 6px;',
      p: 'margin: 0 0 18px; font-size: 18px; line-height: 1.65; color: #242424;',
      blockquote:
        'margin: 20px 0; padding-left: 18px; border-left: 3px solid #242424; color: #555555; font-style: italic;',
      pre: 'margin: 20px 0; padding: 16px; background-color: #f9f9f9; border-radius: 4px; overflow-x: auto; font-size: 14px;',
      ul: 'margin: 12px 0 18px; padding-left: 26px;',
      ol: 'margin: 12px 0 18px; padding-left: 26px;',
      li: 'margin: 6px 0; line-height: 1.65;',
      a: 'color: inherit; text-decoration: underline;',
      img: 'max-width: 100%; height: auto; display: block; margin: 20px auto;',
      table: 'width: 100%; border-collapse: collapse; margin: 18px 0; font-size: 15px;',
      th: 'border: 1px solid #e0e0e0; padding: 8px 12px; background-color: #f7f7f7; font-weight: 600; text-align: left;',
      td: 'border: 1px solid #e0e0e0; padding: 8px 12px; text-align: left;',
      hr: 'border: none; border-top: 1px solid #e6e6e6; margin: 28px 0;',
      strong: 'font-weight: 700;',
      em: 'font-style: italic;'
    },
    inlineCodeStyle:
      'font-family: Menlo, Monaco, Consolas, monospace; font-size: 14px; padding: 2px 5px; border-radius: 3px; background-color: #f2f2f2; color: #242424;',
    preCodeStyle:
      'font-family: Menlo, Monaco, Consolas, monospace; font-size: 14px; line-height: 1.5; color: #24292e; white-space: pre;'
  },
  substack: {
    id: 'substack',
    name: 'Substack',
    accentColor: '#ff6719',
    fontFamily: "Georgia, 'Spectral', serif",
    containerStyle:
      "font-family: -apple-system, BlinkMacSystemFont, 'Segoe UI', Roboto, Helvetica, Arial, sans-serif; font-size: 17px; line-height: 1.65; color: #1a1a1a;",
    tagStyles: {
      h1: 'font-size: 26px; font-weight: 700; color: #1a1a1a; margin: 26px 0 12px; line-height: 1.3;',
      h2: 'font-size: 21px; font-weight: 700; color: #1a1a1a; margin: 22px 0 10px; line-height: 1.35;',
      h3: 'font-size: 18px; font-weight: 600; color: #1a1a1a; margin: 18px 0 8px;',
      h4: 'font-size: 16px; font-weight: 600; color: #363737; margin: 14px 0 6px;',
      p: 'margin: 0 0 16px; font-size: 17px; line-height: 1.65; color: #1a1a1a;',
      blockquote:
        'margin: 18px 0; padding: 8px 16px; border-left: 3px solid #ff6719; color: #525252;',
      pre: 'margin: 18px 0; padding: 14px 16px; background-color: #f7f7f7; border: 1px solid #e6e6e6; border-radius: 6px; overflow-x: auto; font-size: 14px;',
      ul: 'margin: 12px 0 16px; padding-left: 24px;',
      ol: 'margin: 12px 0 16px; padding-left: 24px;',
      li: 'margin: 5px 0; line-height: 1.65;',
      a: 'color: #ff6719; text-decoration: underline;',
      img: 'max-width: 100%; height: auto; display: block; margin: 18px auto; border-radius: 6px;',
      table: 'width: 100%; border-collapse: collapse; margin: 16px 0; font-size: 15px;',
      th: 'border: 1px solid #e6e6e6; padding: 8px 12px; background-color: #f8f8f8; font-weight: 600; text-align: left;',
      td: 'border: 1px solid #e6e6e6; padding: 8px 12px; text-align: left;',
      hr: 'border: none; border-top: 1px solid #e6e6e6; margin: 24px 0;',
      strong: 'font-weight: 700; color: #1a1a1a;',
      em: 'font-style: italic;'
    },
    inlineCodeStyle:
      'font-family: Menlo, Monaco, Consolas, monospace; font-size: 14px; padding: 2px 5px; border-radius: 3px; background-color: #f5f5f5; color: #c93b00;',
    preCodeStyle:
      'font-family: Menlo, Monaco, Consolas, monospace; font-size: 14px; line-height: 1.5; color: #1f2328; white-space: pre;'
  }
}

const ALLOWED_TAGS = new Set([
  'article',
  'section',
  'div',
  'p',
  'h1',
  'h2',
  'h3',
  'h4',
  'h5',
  'h6',
  'blockquote',
  'pre',
  'code',
  'ul',
  'ol',
  'li',
  'a',
  'img',
  'strong',
  'b',
  'em',
  'i',
  'u',
  's',
  'del',
  'mark',
  'sub',
  'sup',
  'hr',
  'br',
  'table',
  'thead',
  'tbody',
  'tfoot',
  'tr',
  'th',
  'td',
  'figure',
  'figcaption',
  'span',
  'input'
])

const DROP_WITH_CONTENT_TAGS = new Set([
  'script',
  'style',
  'iframe',
  'object',
  'embed',
  'svg',
  'math',
  'noscript',
  'template'
])

const ALLOWED_ATTRS_BY_TAG: Record<string, ReadonlySet<string>> = {
  a: new Set(['href', 'title', 'target', 'rel']),
  img: new Set(['src', 'alt', 'title', 'width', 'height']),
  input: new Set(['type', 'checked', 'disabled']),
  th: new Set(['align', 'colspan', 'rowspan']),
  td: new Set(['align', 'colspan', 'rowspan'])
}

const SAFE_CSS_PROPERTIES = new Set([
  'color',
  'background',
  'background-color',
  'font-weight',
  'font-style',
  'font-size',
  'font-family',
  'text-decoration',
  'text-align',
  'border',
  'border-top',
  'border-bottom',
  'border-left',
  'border-right',
  'border-radius',
  'padding',
  'padding-left',
  'padding-right',
  'padding-top',
  'padding-bottom',
  'margin',
  'margin-top',
  'margin-bottom',
  'margin-left',
  'margin-right',
  'line-height',
  'letter-spacing',
  'max-width',
  'width',
  'height',
  'display',
  'border-collapse',
  'overflow-x',
  'white-space',
  'word-break'
])

const SAFE_HREF_RE = /^(?:https?:|mailto:|#)/i
const SAFE_IMG_SRC_RE = /^(?:https?:|file:|data:image\/(?:png|jpeg|jpg|gif|webp);base64,)/i

export function listRichTextPlatformPresets(): readonly RichTextPlatformPreset[] {
  return [
    PRESET_MAP.wechat,
    PRESET_MAP.zhihu,
    PRESET_MAP.juejin,
    PRESET_MAP.medium,
    PRESET_MAP.substack
  ]
}

export function getRichTextPlatformPreset(platform: RichTextCopyPlatform): RichTextPlatformPreset {
  return PRESET_MAP[platform] ?? PRESET_MAP.wechat
}

function isSafeUrl(raw: string, attrName: 'href' | 'src'): boolean {
  let cleaned = ''
  for (let i = 0; i < raw.length; i += 1) {
    const code = raw.charCodeAt(i)
    if (code > 0x20 && code !== 0x7f) {
      cleaned += raw[i]
    }
  }
  if (!cleaned) return false
  if (attrName === 'href') {
    return SAFE_HREF_RE.test(cleaned)
  }
  return SAFE_IMG_SRC_RE.test(cleaned)
}

function sanitizeInlineStyleValue(rawStyle: string): string {
  const parts = rawStyle.split(';')
  const kept: string[] = []
  for (const part of parts) {
    const colon = part.indexOf(':')
    if (colon === -1) continue
    const prop = part.slice(0, colon).trim().toLowerCase()
    const val = part.slice(colon + 1).trim()
    if (!prop || !val || !SAFE_CSS_PROPERTIES.has(prop)) continue
    const lowerVal = val.toLowerCase()
    if (
      lowerVal.includes('expression(') ||
      lowerVal.includes('javascript:') ||
      lowerVal.includes('vbscript:') ||
      lowerVal.includes('url(')
    ) {
      continue
    }
    kept.push(`${prop}: ${val}`)
  }
  return kept.join('; ')
}

function mergeInlineStyle(baseStyle: string, existingStyle: string): string {
  const safeBase = baseStyle.trim().replace(/;+\s*$/, '')
  const safeExisting = sanitizeInlineStyleValue(existingStyle)
  if (!safeBase) return safeExisting
  if (!safeExisting) return safeBase
  return `${safeBase}; ${safeExisting}`
}

function sanitizeAndStyleDomTree(
  root: HTMLElement,
  preset: RichTextPlatformPreset,
  doc: Document
): void {
  const walk = (node: Node, parentTag: string): void => {
    const children = Array.from(node.childNodes)
    for (const child of children) {
      if (child.nodeType === 8) {
        // Strip HTML comments
        node.removeChild(child)
        continue
      }
      if (child.nodeType !== 1) {
        continue
      }
      const el = child as HTMLElement
      const tag = el.tagName.toLowerCase()

      if (DROP_WITH_CONTENT_TAGS.has(tag)) {
        node.removeChild(el)
        continue
      }

      if (!ALLOWED_TAGS.has(tag)) {
        // Unwrap unrecognized safe-container tags while keeping sanitized children
        walk(el, parentTag)
        while (el.firstChild) {
          node.insertBefore(el.firstChild, el)
        }
        node.removeChild(el)
        continue
      }

      const allowedForTag = ALLOWED_ATTRS_BY_TAG[tag]
      const rawStyle = el.getAttribute('style') ?? ''
      for (const attr of Array.from(el.attributes)) {
        const name = attr.name.toLowerCase()
        if (name === 'style') continue
        if (name.startsWith('on') || name === 'srcdoc' || name === 'formaction') {
          el.removeAttribute(attr.name)
          continue
        }
        if (name === 'href' && tag === 'a') {
          if (!isSafeUrl(attr.value, 'href')) {
            el.removeAttribute(attr.name)
          }
          continue
        }
        if (name === 'src' && tag === 'img') {
          if (!isSafeUrl(attr.value, 'src')) {
            el.removeAttribute(attr.name)
          }
          continue
        }
        if (!allowedForTag || !allowedForTag.has(name)) {
          el.removeAttribute(attr.name)
        }
      }

      if (tag === 'input' && el.getAttribute('type') !== 'checkbox') {
        node.removeChild(el)
        continue
      }

      let targetStyle = preset.tagStyles[tag] ?? ''
      if (tag === 'code') {
        targetStyle = parentTag === 'pre' ? preset.preCodeStyle : preset.inlineCodeStyle
      }
      const merged = mergeInlineStyle(targetStyle, rawStyle)
      if (merged) {
        el.setAttribute('style', merged)
      } else {
        el.removeAttribute('style')
      }

      walk(el, tag)

      // Strip empty broken images that had dangerous src removed
      if (tag === 'img' && !el.getAttribute('src')) {
        const alt = el.getAttribute('alt')
        if (alt) {
          node.replaceChild(doc.createTextNode(alt), el)
        } else {
          node.removeChild(el)
        }
      }
    }
  }

  walk(root, 'section')
}

function escapeAttr(raw: string): string {
  return raw
    .replace(/&/g, '&amp;')
    .replace(/"/g, '&quot;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
}

/**
 * Fallback pure-string sanitizer for environments without DOMParser.
 */
function sanitizeHtmlFallback(rawHtml: string): string {
  let html = rawHtml.replace(
    /<\s*(script|style|iframe|object|embed|svg|math|noscript|template)\b[^>]*>[\s\S]*?<\s*\/\s*\1\s*>/gi,
    ''
  )
  html = html.replace(/<\s*(script|style|iframe|object|embed|svg|math)\b[^>]*\/?>/gi, '')
  html = html.replace(/\son[a-z]+\s*=\s*(?:"[^"]*"|'[^']*'|[^\s>]+)/gi, '')
  html = html.replace(
    /\s(href|src)\s*=\s*(?:"([^"]*)"|'([^']*)')/gi,
    (_m, attr: string, dq: string, sq: string) => {
      const val = dq ?? sq ?? ''
      const key = attr.toLowerCase() === 'src' ? 'src' : 'href'
      return isSafeUrl(val, key) ? ` ${key}="${escapeAttr(val)}"` : ''
    }
  )
  return html
}

export function extractPlainTextFromHtml(html: string): string {
  if (!html) return ''
  if (typeof document !== 'undefined') {
    const div = document.createElement('div')
    div.innerHTML = html
    return (div.textContent ?? '')
      .replace(/\n{3,}/g, '\n\n')
      .trim()
  }
  return html
    .replace(/<\/(?:p|h[1-6]|li|blockquote|pre|tr|div|section)>/gi, '\n')
    .replace(/<br\s*\/?>/gi, '\n')
    .replace(/<[^>]+>/g, '')
    .replace(/&amp;/g, '&')
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&quot;/g, '"')
    .replace(/&#39;/g, "'")
    .replace(/\n{3,}/g, '\n\n')
    .trim()
}

export function sanitizeRichCopyHtml(rawHtml: string, platform: RichTextCopyPlatform): string {
  return convertHtmlToPlatformRichText(rawHtml, { platform }).html
}

export function convertHtmlToPlatformRichText(
  rawHtml: string,
  options: {
    platform: RichTextCopyPlatform
    title?: string
  }
): RichTextStyledPayload {
  const preset = getRichTextPlatformPreset(options.platform)
  const title = (options.title ?? '').trim() || 'Untitled'

  let styledInnerHtml = ''
  if (typeof DOMParser !== 'undefined' && typeof document !== 'undefined') {
    const parsed = new DOMParser().parseFromString(`<div>${rawHtml}</div>`, 'text/html')
    const wrapper = parsed.body.firstElementChild as HTMLElement | null
    if (wrapper) {
      sanitizeAndStyleDomTree(wrapper, preset, parsed)
      styledInnerHtml = wrapper.innerHTML
    }
  } else {
    styledInnerHtml = sanitizeHtmlFallback(rawHtml)
  }

  const wrappedHtml = `<section data-inkiva-platform="${preset.id}" style="${escapeAttr(preset.containerStyle)}">${styledInnerHtml}</section>`
  const plainText = extractPlainTextFromHtml(styledInnerHtml)

  return {
    platform: preset.id,
    title,
    html: wrappedHtml,
    plainText
  }
}

export function convertMarkdownToPlatformRichText(
  markdown: string,
  options: {
    platform: RichTextCopyPlatform
    title?: string
    renderMarkdown: (markdown: string) => string
  }
): RichTextStyledPayload {
  const rawHtml = options.renderMarkdown(markdown)
  return convertHtmlToPlatformRichText(rawHtml, {
    platform: options.platform,
    title: options.title
  })
}
