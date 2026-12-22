import type { EditorHostPort } from './EditorHostPort'

export interface InkivayaFloatToolsOptions {
  readonly container: HTMLElement
  readonly host: EditorHostPort
  readonly isReadOnly: () => boolean
  readonly onJumpClick?: (linkInfo: { href: string | null }) => void
}

export interface InkivayaFloatToolsHandle {
  readonly dispose: () => void
}

const SVG_NS = 'http://www.w3.org/2000/svg'
const FOOTNOTE_PREVIEW_MAX_LEN = 240
const SAFE_SCHEME_RE = /^(?:https?:|mailto:|tel:|file:)/i

const createSvgIcon = (pathD: string, size = 14): SVGSVGElement => {
  const svg = document.createElementNS(SVG_NS, 'svg')
  svg.setAttribute('viewBox', '0 0 16 16')
  svg.setAttribute('width', String(size))
  svg.setAttribute('height', String(size))
  svg.setAttribute('aria-hidden', 'true')
  svg.style.display = 'block'
  svg.style.fill = 'currentColor'
  const path = document.createElementNS(SVG_NS, 'path')
  path.setAttribute('d', pathD)
  svg.appendChild(path)
  return svg
}

const isSafeHref = (rawHref: string | null): boolean => {
  if (!rawHref) return false
  const trimmed = rawHref.trim()
  if (!trimmed) return false
  if (trimmed.startsWith('#')) return true
  if (SAFE_SCHEME_RE.test(trimmed)) return true
  // Reject any explicit unknown/dangerous scheme such as javascript:, data:, vbscript:.
  if (/^[a-z][a-z\d+.-]*:/i.test(trimmed)) return false
  return true
}

const escapeRegExp = (value: string): string => value.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')

const lookupFootnoteDefinition = (
  host: EditorHostPort,
  identifier: string
): { found: boolean; text: string; line: number | null } => {
  const snap = host.captureSnapshot()
  let markdown: string
  try {
    markdown = snap.toMarkdownString()
  } finally {
    snap.release()
  }
  const lines = markdown.split(/\r?\n/)
  const defRe = new RegExp(`^[ \\t]{0,3}\\[\\^${escapeRegExp(identifier)}\\]:[ \\t]*(.*)$`)
  for (let i = 0; i < lines.length; i++) {
    const match = defRe.exec(lines[i])
    if (match) {
      const collected: string[] = [match[1].trim()]
      for (let j = i + 1; j < lines.length; j++) {
        const next = lines[j]
        if (/^(?: {2,}|\t)/.test(next)) {
          collected.push(next.trim())
        } else {
          break
        }
      }
      const joined = collected.filter(Boolean).join(' ')
      const preview =
        joined.length > FOOTNOTE_PREVIEW_MAX_LEN
          ? `${joined.slice(0, FOOTNOTE_PREVIEW_MAX_LEN)}…`
          : joined
      return {
        found: true,
        text: preview || 'Input the footnote definition...',
        line: i + 1
      }
    }
  }
  return {
    found: false,
    text: `Can't find footnote with syntax [^${identifier}]:`,
    line: null
  }
}

const positionPopover = (popover: HTMLElement, anchor: HTMLElement): void => {
  const margin = 12
  const rect = anchor.getBoundingClientRect()
  const vw = window.innerWidth || 1280
  const vh = window.innerHeight || 720
  const popRect = typeof popover.getBoundingClientRect === 'function'
    ? popover.getBoundingClientRect()
    : null
  const fallbackWidth = popover.classList.contains('mu-footnote-tool-container')
    ? Math.min(340, Math.max(180, vw - margin * 2))
    : 220
  const measuredWidth = popRect?.width || popover.offsetWidth || 0
  const width = measuredWidth > 0 ? measuredWidth : fallbackWidth
  const measuredHeight = popRect?.height || popover.offsetHeight || 0
  const height = measuredHeight > 0 ? measuredHeight : 80
  const maxLeft = Math.max(margin, vw - width - margin)
  const maxTop = Math.max(margin, vh - height - margin)
  const top = Math.min(Math.max(margin, rect.bottom + 4), maxTop)
  const left = Math.min(Math.max(margin, rect.left), maxLeft)
  popover.style.top = `${Math.round(top)}px`
  popover.style.left = `${Math.round(left)}px`
}

const applyFloatWrapperStyle = (el: HTMLDivElement): void => {
  el.style.position = 'fixed'
  el.style.zIndex = '10000'
  el.style.opacity = '1'
  el.style.pointerEvents = 'auto'
  el.style.background = 'var(--float-bg-color, var(--surface-elevated, #ffffff))'
  el.style.border = '1px solid var(--float-border-color, rgba(128, 128, 128, 0.25))'
  el.style.borderRadius = '6px'
  el.style.boxShadow = '0 6px 18px rgba(0, 0, 0, 0.14)'
  el.style.overflow = 'visible'
}

export function attachInkivayaFloatTools(
  options: InkivayaFloatToolsOptions
): InkivayaFloatToolsHandle {
  const { container, host, isReadOnly, onJumpClick } = options
  const doc = container.ownerDocument
  let disposed = false

  let footnoteWrapper: HTMLDivElement | null = null
  let footnoteHideTimer: ReturnType<typeof setTimeout> | null = null
  let linkWrapper: HTMLDivElement | null = null
  let linkHideTimer: ReturnType<typeof setTimeout> | null = null
  let activeLinkInfo: { href: string | null; label: string } | null = null
  let quickInsertWrapper: HTMLDivElement | null = null
  let quickInsertBlock: HTMLElement | null = null
  let quickInsertBlockIndex: number | null = null

  const hideQuickInsert = (): void => {
    quickInsertWrapper?.remove()
    quickInsertWrapper = null
    quickInsertBlock = null
    quickInsertBlockIndex = null
  }

  const QUICK_INSERT_ITEMS: Array<{ label: string; title: string; prefix: string }> = [
    { label: 'atx-heading 1', title: 'Header 1', prefix: '# ' },
    { label: 'atx-heading 2', title: 'Header 2', prefix: '## ' },
    { label: 'atx-heading 3', title: 'Header 3', prefix: '### ' },
    { label: 'atx-heading 4', title: 'Header 4', prefix: '#### ' },
    { label: 'paragraph', title: 'Paragraph', prefix: '' },
    { label: 'bullet-list', title: 'Bullet List', prefix: '- ' },
    { label: 'order-list', title: 'Ordered List', prefix: '1. ' },
    { label: 'task-list', title: 'Task List', prefix: '- [ ] ' },
    { label: 'block-quote', title: 'Quote', prefix: '> ' },
    { label: 'pre', title: 'Code Block', prefix: '```\n\n```' },
    { label: 'hr', title: 'Horizontal Line', prefix: '---' }
  ]

  const applyQuickInsert = (prefix: string): void => {
    const targetBlock = quickInsertBlock
    const targetBlockIndex = quickInsertBlockIndex
    hideQuickInsert()
    if (isReadOnly()) return
    const hostWithBlockReplace = host as {
      replaceBlockText?: (blockIndex: number, text: string, caretOffset?: number) => boolean
    }
    const rawIdx = targetBlock?.getAttribute('data-block-index')
    const parsedIdx = rawIdx !== null && rawIdx !== undefined ? Number.parseInt(rawIdx, 10) : -1
    const blockIdx =
      targetBlockIndex !== null && targetBlockIndex >= 0
        ? targetBlockIndex
        : (Number.isInteger(parsedIdx) && parsedIdx >= 0 ? parsedIdx : -1)
    if (blockIdx >= 0 && typeof hostWithBlockReplace.replaceBlockText === 'function') {
      const caretOffset = prefix === '```\n\n```' ? 4 : prefix.length
      if (hostWithBlockReplace.replaceBlockText(blockIdx, prefix, caretOffset)) {
        return
      }
    }
    const snap = host.captureSnapshot()
    let markdown: string
    try {
      markdown = snap.toMarkdownString()
    } finally {
      snap.release()
    }
    const lines = markdown.replace(/\r\n/g, '\n').split('\n')
    const eol = markdown.includes('\r\n') ? '\r\n' : '\n'
    let replaced = false
    if (blockIdx >= 0 && blockIdx < lines.length && lines[blockIdx].trim() === '/') {
      lines[blockIdx] = prefix
      replaced = true
    } else {
      const slashIdx = lines.findIndex((line) => line.trim() === '/')
      if (slashIdx >= 0) {
        lines[slashIdx] = prefix
        replaced = true
      }
    }
    if (replaced) {
      host.replaceContent(lines.join(eol))
    }
  }

  const showQuickInsert = (anchor: HTMLElement, blockIndex: number | null = null): void => {
    if (disposed || isReadOnly()) return
    hideQuickInsert()
    const wrapper = doc.createElement('div')
    wrapper.className = 'mu-float-wrapper'
    applyFloatWrapperStyle(wrapper)
    wrapper.style.minWidth = '180px'
    wrapper.style.padding = '4px'

    const menu = doc.createElement('div')
    menu.className = 'mu-quick-insert'
    menu.setAttribute('role', 'listbox')

    for (const item of QUICK_INSERT_ITEMS) {
      const btn = doc.createElement('button')
      btn.type = 'button'
      btn.setAttribute('role', 'option')
      btn.setAttribute('data-label', item.label)
      btn.textContent = item.title
      btn.style.display = 'block'
      btn.style.width = '100%'
      btn.style.textAlign = 'left'
      btn.style.padding = '6px 10px'
      btn.style.border = 'none'
      btn.style.background = 'transparent'
      btn.style.borderRadius = '4px'
      btn.style.cursor = 'pointer'
      btn.style.color = 'var(--el-text-color-primary, inherit)'
      btn.addEventListener('mousedown', (ev) => ev.preventDefault())
      btn.addEventListener('click', (ev) => {
        ev.stopPropagation()
        applyQuickInsert(item.prefix)
      })
      menu.appendChild(btn)
    }

    wrapper.appendChild(menu)
    doc.body.appendChild(wrapper)
    positionPopover(wrapper, anchor)
    quickInsertWrapper = wrapper
    quickInsertBlock = anchor
    const attrIdx = anchor.getAttribute('data-block-index')
    const parsedAttrIdx = attrIdx !== null ? Number.parseInt(attrIdx, 10) : Number.NaN
    quickInsertBlockIndex =
      blockIndex !== null && Number.isInteger(blockIndex) && blockIndex >= 0
        ? blockIndex
        : (Number.isInteger(parsedAttrIdx) && parsedAttrIdx >= 0 ? parsedAttrIdx : null)
  }

  const clearTimer = (kind: 'footnote' | 'link'): void => {
    if (kind === 'footnote' && footnoteHideTimer !== null) {
      clearTimeout(footnoteHideTimer)
      footnoteHideTimer = null
    }
    if (kind === 'link' && linkHideTimer !== null) {
      clearTimeout(linkHideTimer)
      linkHideTimer = null
    }
  }

  const hideFootnote = (): void => {
    clearTimer('footnote')
    footnoteWrapper?.remove()
    footnoteWrapper = null
  }

  const hideLink = (): void => {
    clearTimer('link')
    linkWrapper?.remove()
    linkWrapper = null
    activeLinkInfo = null
  }

  const scheduleHide = (kind: 'footnote' | 'link', delayMs = 600): void => {
    clearTimer(kind)
    const timer = setTimeout(() => {
      if (kind === 'footnote') hideFootnote()
      else hideLink()
    }, delayMs)
    if (kind === 'footnote') footnoteHideTimer = timer
    else linkHideTimer = timer
  }

  const findMountedFootnoteDef = (identifier: string, fallbackText: string): HTMLElement | null => {
    const defs = container.querySelectorAll('figure.mu-footnote')
    for (let i = 0; i < defs.length; i++) {
      const def = defs[i] as HTMLElement
      const idAttr = def.getAttribute('data-footnote-id') ?? def.getAttribute('id') ?? ''
      if (
        idAttr === identifier ||
        idAttr === `fn-${identifier}` ||
        (fallbackText && def.textContent?.includes(fallbackText.slice(0, 40)))
      ) {
        return def
      }
    }
    return null
  }

  const jumpToFootnoteDefinition = (
    identifier: string,
    fallbackText: string,
    line: number | null
  ): void => {
    const mountedDef = findMountedFootnoteDef(identifier, fallbackText)
    if (mountedDef) {
      mountedDef.scrollIntoView?.({ block: 'center' })
      return
    }
    if (line !== null && line >= 1) {
      const targetLine = line - 1
      const hostWithCursor = host as {
        setCursor?: (cursor: {
          anchor: { line: number; ch: number }
          focus: { line: number; ch: number }
        }) => boolean
      }
      if (typeof hostWithCursor.setCursor === 'function') {
        hostWithCursor.setCursor({
          anchor: { line: targetLine, ch: 0 },
          focus: { line: targetLine, ch: 0 }
        })
      } else {
        host.surface?.revealBlock(targetLine, { viewportOffset: 120 })
      }
      const revealedDef = findMountedFootnoteDef(identifier, fallbackText)
      revealedDef?.scrollIntoView?.({ block: 'center' })
    }
  }

  const showFootnoteCard = (anchor: HTMLElement, identifier: string): void => {
    if (disposed || !identifier) return
    clearTimer('footnote')
    const info = lookupFootnoteDefinition(host, identifier)

    if (!footnoteWrapper) {
      const wrapper = doc.createElement('div')
      wrapper.className = 'mu-float-wrapper mu-footnote-tool-container'
      applyFloatWrapperStyle(wrapper)
      wrapper.addEventListener('mouseenter', () => clearTimer('footnote'))
      wrapper.addEventListener('mouseover', () => clearTimer('footnote'))
      wrapper.addEventListener('mouseleave', () => scheduleHide('footnote', 400))
      doc.body.appendChild(wrapper)
      footnoteWrapper = wrapper
    }

    footnoteWrapper.replaceChildren()
    const tool = doc.createElement('div')
    tool.className = 'mu-footnote-tool'
    const inner = doc.createElement('div')
    inner.style.display = 'flex'
    inner.style.flexDirection = 'column'
    inner.style.gap = '6px'
    inner.style.padding = '10px 12px'
    inner.style.width = 'min(340px, calc(100vw - 24px))'
    inner.style.fontSize = '12px'
    inner.style.color = 'var(--editor-color, inherit)'

    const head = doc.createElement('div')
    head.className = 'mu-footnote-tool-head'
    const title = doc.createElement('span')
    title.className = 'mu-footnote-tool-title'
    title.textContent = info.line !== null
      ? `Footnote [^${identifier}] · Line ${info.line}`
      : `Footnote [^${identifier}]`
    head.appendChild(title)

    const textEl = doc.createElement('div')
    textEl.className = 'text'
    textEl.textContent = info.text

    const foot = doc.createElement('div')
    foot.className = 'mu-footnote-tool-foot'
    const btn = doc.createElement('a')
    btn.className = 'btn'
    btn.setAttribute('role', 'button')
    btn.setAttribute('tabindex', '0')
    btn.textContent = info.found ? 'Go to' : 'Close'
    btn.style.cursor = 'pointer'
    btn.addEventListener('click', (event) => {
      event.preventDefault()
      event.stopPropagation()
      if (info.found) {
        jumpToFootnoteDefinition(identifier, info.text, info.line)
      }
      hideFootnote()
    })
    foot.appendChild(btn)

    inner.append(head, textEl, foot)
    tool.appendChild(inner)
    footnoteWrapper.appendChild(tool)
    positionPopover(footnoteWrapper, anchor)
  }

  const createLinkToolButton = (
    itemClass: 'jump' | 'copy' | 'unlink',
    titleText: string,
    iconPath: string,
    onClick: () => void
  ): HTMLLIElement => {
    const li = doc.createElement('li')
    li.className = `item ${itemClass}`
    li.setAttribute('role', 'button')
    li.setAttribute('aria-label', titleText)
    li.setAttribute('title', titleText)
    li.style.display = 'flex'
    li.style.alignItems = 'center'
    li.style.justifyContent = 'center'
    li.style.width = '28px'
    li.style.height = '28px'
    li.style.cursor = 'pointer'
    li.style.listStyle = 'none'
    const iconWrapper = doc.createElement('div')
    iconWrapper.className = 'icon-wrapper'
    iconWrapper.appendChild(createSvgIcon(iconPath))
    li.appendChild(iconWrapper)
    li.addEventListener('click', (event) => {
      event.preventDefault()
      event.stopPropagation()
      onClick()
    })
    return li
  }

  const showLinkPopover = (anchor: HTMLAnchorElement): void => {
    if (disposed) return
    clearTimer('link')
    const rawHrefAttr = anchor.getAttribute('href')
    const rawHref = rawHrefAttr ?? anchor.getAttribute('data-raw-href')
    const safe = isSafeHref(rawHrefAttr) ? rawHrefAttr : null
    const label = anchor.textContent ?? ''
    activeLinkInfo = { href: safe, label }

    if (!linkWrapper) {
      const wrapper = doc.createElement('div')
      wrapper.className = 'mu-float-wrapper mu-link-tools-container'
      applyFloatWrapperStyle(wrapper)
      wrapper.addEventListener('mouseenter', () => clearTimer('link'))
      wrapper.addEventListener('mouseover', () => clearTimer('link'))
      wrapper.addEventListener('mouseleave', () => scheduleHide('link', 400))
      doc.body.appendChild(wrapper)
      linkWrapper = wrapper
    }

    linkWrapper.replaceChildren()
    const tool = doc.createElement('div')
    tool.className = 'mu-link-tools'
    const list = doc.createElement('ul')
    list.style.display = 'flex'
    list.style.alignItems = 'center'
    list.style.gap = '4px'
    list.style.margin = '0'
    list.style.padding = '3px 6px'

    if (safe) {
      list.appendChild(
        createLinkToolButton(
          'jump',
          'Open link',
          'M3.75 2h3.5a.75.75 0 0 1 0 1.5h-3.5a.25.25 0 0 0-.25.25v8.5c0 .138.112.25.25.25h8.5a.25.25 0 0 0 .25-.25v-3.5a.75.75 0 0 1 1.5 0v3.5A1.75 1.75 0 0 1 12.25 14h-8.5A1.75 1.75 0 0 1 2 12.25v-8.5C2 2.784 2.784 2 3.75 2Zm6.854-1h4.146a.25.25 0 0 1 .25.25v4.146a.25.25 0 0 1-.427.177L13.03 4.03 9.28 7.78a.751.751 0 0 1-1.042-.018.751.751 0 0 1-.018-1.042l3.75-3.75-1.543-1.543A.25.25 0 0 1 10.604 1Z',
          () => {
            const href = activeLinkInfo?.href ?? null
            if (href && isSafeHref(href)) {
              onJumpClick?.({ href })
            }
            hideLink()
          }
        )
      )
      list.appendChild(
        createLinkToolButton(
          'copy',
          'Copy link',
          'M0 6.75C0 5.784.784 5 1.75 5h1.5a.75.75 0 0 1 0 1.5h-1.5a.25.25 0 0 0-.25.25v7.5c0 .138.112.25.25.25h7.5a.25.25 0 0 0 .25-.25v-1.5a.75.75 0 0 1 1.5 0v1.5A1.75 1.75 0 0 1 9.25 16h-7.5A1.75 1.75 0 0 1 0 14.25ZM5 1.75C5 .784 5.784 0 6.75 0h7.5C15.216 0 16 .784 16 1.75v7.5A1.75 1.75 0 0 1 14.25 11h-7.5A1.75 1.75 0 0 1 5 9.25Zm1.75-.25a.25.25 0 0 0-.25.25v7.5c0 .138.112.25.25.25h7.5a.25.25 0 0 0 .25-.25v-7.5a.25.25 0 0 0-.25-.25Z',
          () => {
            if (activeLinkInfo?.href) {
              navigator.clipboard?.writeText?.(activeLinkInfo.href)?.catch?.(() => {})
            }
            hideLink()
          }
        )
      )
    }

    if (!isReadOnly()) {
      list.appendChild(
        createLinkToolButton(
          'unlink',
          'Remove link',
          'M7.775 3.275a.75.75 0 0 0 1.06 1.06l1.25-1.25a2 2 0 1 1 2.83 2.83l-2.5 2.5a2 2 0 0 1-2.83 0 .75.75 0 0 0-1.06 1.06 3.5 3.5 0 0 0 4.95 0l2.5-2.5a3.5 3.5 0 0 0-4.95-4.95l-1.25 1.25Zm-4.69 9.64a2 2 0 0 1 0-2.83l2.5-2.5a2 2 0 0 1 2.83 0 .75.75 0 0 0 1.06-1.06 3.5 3.5 0 0 0-4.95 0l-2.5 2.5a3.5 3.5 0 0 0 4.95 4.95l1.25-1.25a.75.75 0 0 0-1.06-1.06l-1.25 1.25a2 2 0 0 1-2.83 0Z',
          () => {
            const info = activeLinkInfo
            if (info && rawHref !== null) {
              host.unlinkAtText?.(info.label, rawHref)
            }
            hideLink()
          }
        )
      )
    }

    if (list.children.length === 0) {
      hideLink()
      return
    }
    tool.appendChild(list)
    linkWrapper.appendChild(tool)
    positionPopover(linkWrapper, anchor)
  }

  const onTargetInteract = (event: Event): void => {
    const target = event.target as HTMLElement | null
    if (!target || typeof target.closest !== 'function') return
    const fnRef = target.closest('sup.mu-inline-footnote-identifier') as HTMLElement | null
    if (fnRef && container.contains(fnRef)) {
      const id = fnRef.getAttribute('data-footnote-id') ?? fnRef.textContent?.trim() ?? ''
      if (id) showFootnoteCard(fnRef, id)
      return
    }
    const linkEl = target.closest('a.mu-link') as HTMLAnchorElement | null
    if (linkEl && container.contains(linkEl)) {
      showLinkPopover(linkEl)
    }
  }

  const onMouseOut = (event: Event): void => {
    const target = event.target as HTMLElement | null
    if (!target || typeof target.closest !== 'function') return
    if (target.closest('sup.mu-inline-footnote-identifier')) {
      scheduleHide('footnote', 600)
    } else if (target.closest('a.mu-link')) {
      scheduleHide('link', 500)
    }
  }

  const onScroll = (): void => {
    hideFootnote()
    hideLink()
    hideQuickInsert()
  }

  const onKeyDown = (event: KeyboardEvent): void => {
    if (event.key === 'Escape') {
      hideFootnote()
      hideLink()
      hideQuickInsert()
    }
  }

  const resolveActiveParagraphForQuickInsert = (): {
    block: HTMLElement
    blockIndex: number | null
    text: string
  } | null => {
    // 1. Prefer kernel selection so EditContext mode works even when DOM Selection is stale/empty
    const hostWithEngine = host as {
      getInkivayaEditor?: () => {
        getSelection?: () => { focus: { blockIndex: number } } | null
        getBlockText?: (idx: number) => { text: string } | null
      } | null
      getSelectionBlockRange?: () => readonly [number, number] | null
    }
    const engine = hostWithEngine.getInkivayaEditor?.() ?? null
    const kernelBlockIdx =
      engine?.getSelection?.()?.focus.blockIndex ??
      hostWithEngine.getSelectionBlockRange?.()?.[0] ??
      null
    if (engine && kernelBlockIdx !== null && kernelBlockIdx >= 0) {
      const kernelText = engine.getBlockText?.(kernelBlockIdx)?.text ?? null
      const kernelEl = container.querySelector(`[data-block-index="${kernelBlockIdx}"]`) as HTMLElement | null
      const isParagraphEl =
        kernelEl !== null &&
        (kernelEl.matches?.('p.mu-paragraph, [data-block-kind="paragraph"]') ||
          kernelEl.tagName === 'P')
      if (kernelText !== null && (isParagraphEl || !kernelEl)) {
        return {
          block: kernelEl ?? container,
          blockIndex: kernelBlockIdx,
          text: kernelText
        }
      }
      if (kernelEl && !isParagraphEl) {
        return null
      }
    }

    // 2. Fallback to DOM selection for mock hosts or non-EditContext environments
    const sel = doc.getSelection?.()
    const anchorNode = sel?.anchorNode ?? null
    const el = anchorNode
      ? ((anchorNode.nodeType === 1 ? anchorNode : anchorNode.parentElement) as HTMLElement | null)
      : null
    const block = el?.closest?.('p.mu-paragraph, [data-block-kind="paragraph"]') as HTMLElement | null
    if (!block || !container.contains(block)) return null
    const attrIdx = block.getAttribute('data-block-index')
    const parsedIdx = attrIdx !== null ? Number.parseInt(attrIdx, 10) : Number.NaN
    return {
      block,
      blockIndex: Number.isInteger(parsedIdx) && parsedIdx >= 0 ? parsedIdx : null,
      text: block.textContent ?? ''
    }
  }

  const onKeyUp = (event: KeyboardEvent): void => {
    if (disposed || isReadOnly()) return
    if (event.key === 'Escape') {
      hideQuickInsert()
      return
    }
    const active = resolveActiveParagraphForQuickInsert()
    if (!active) {
      hideQuickInsert()
      return
    }
    if (active.text.replace(/\u200b/g, '') === '/') {
      showQuickInsert(active.block, active.blockIndex)
    } else if (quickInsertWrapper) {
      hideQuickInsert()
    }
  }

  const onLinkClick = (event: MouseEvent): void => {
    const target = event.target as HTMLElement | null
    if (!target || typeof target.closest !== 'function') return
    const linkEl = target.closest('a.mu-link') as HTMLAnchorElement | null
    if (!linkEl || !container.contains(linkEl)) return
    // Always suppress native Electron/Chromium navigation on WYSIWYG links.
    event.preventDefault()
    if (event.metaKey || event.ctrlKey) {
      const href = linkEl.getAttribute('href')
      if (href && isSafeHref(href)) {
        event.stopPropagation()
        onJumpClick?.({ href })
      }
    }
  }

  container.addEventListener('mouseover', onTargetInteract)
  container.addEventListener('focusin', onTargetInteract)
  container.addEventListener('mouseout', onMouseOut)
  container.addEventListener('click', onLinkClick)
  container.addEventListener('keyup', onKeyUp)
  container.addEventListener('scroll', onScroll, { passive: true })
  doc.addEventListener('keydown', onKeyDown)

  return {
    dispose: () => {
      if (disposed) return
      disposed = true
      container.removeEventListener('mouseover', onTargetInteract)
      container.removeEventListener('focusin', onTargetInteract)
      container.removeEventListener('mouseout', onMouseOut)
      container.removeEventListener('click', onLinkClick)
      container.removeEventListener('keyup', onKeyUp)
      container.removeEventListener('scroll', onScroll)
      doc.removeEventListener('keydown', onKeyDown)
      hideFootnote()
      hideLink()
      hideQuickInsert()
    }
  }
}
