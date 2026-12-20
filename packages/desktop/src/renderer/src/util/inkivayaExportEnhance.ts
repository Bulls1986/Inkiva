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
      const openFence = /^[ \t]{0,3}(`{3,}|~{3,})/.exec(line)
      if (openFence) {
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
      const trimmed = line.trim()
      if (
        trimmed.length >= activeFenceLen &&
        [...trimmed].every((ch) => ch === activeFenceChar)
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
