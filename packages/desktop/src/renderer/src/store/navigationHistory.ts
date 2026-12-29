import { computed, ref } from 'vue'
import { defineStore } from 'pinia'
import { isImeComposing, type ImeLikeEvent } from '@/components/common/inputGuards'
import type { EditorHostPort } from '@/editor/EditorHostPort'

export const MAX_NAVIGATION_STACK_SIZE = 50
export const PILL_AUTO_COLLAPSE_MS = 4000
export const JUMP_HIGHLIGHT_MS = 1500

export interface NavigationAnchor {
  tabId: string
  pathname: string
  blockIndex: number
  headingSlug: string | null
  line: number
  utf16Offset: number
  scrollTopFallback: number
  label: string
}

export interface NavigationHighlightTarget {
  tabId: string
  pathname: string
  blockIndex: number
  headingSlug: string | null
  line: number
  seq: number
}

export interface NavigationShortcutEvent extends ImeLikeEvent {
  altKey?: boolean
  ctrlKey?: boolean
  metaKey?: boolean
  shiftKey?: boolean
  key?: string
}

const normalizePosix = (p: string): string => p.replace(/\\/g, '/').replace(/\/+$/, '')

const isSameAnchor = (a: NavigationAnchor, b: NavigationAnchor): boolean =>
  a.tabId === b.tabId &&
  normalizePosix(a.pathname) === normalizePosix(b.pathname) &&
  a.blockIndex === b.blockIndex &&
  a.headingSlug === b.headingSlug &&
  a.line === b.line &&
  a.utf16Offset === b.utf16Offset

const normalizeAnchor = (anchor: NavigationAnchor): NavigationAnchor => ({
  tabId: anchor.tabId,
  pathname: anchor.pathname ?? '',
  blockIndex: Number.isInteger(anchor.blockIndex) && anchor.blockIndex >= 0 ? anchor.blockIndex : 0,
  headingSlug: anchor.headingSlug ?? null,
  line: Math.max(1, Math.trunc(Number.isFinite(anchor.line) ? anchor.line : 1)),
  utf16Offset: Math.max(0, Math.trunc(Number.isFinite(anchor.utf16Offset) ? anchor.utf16Offset : 0)),
  scrollTopFallback: Math.max(0, Number.isFinite(anchor.scrollTopFallback) ? anchor.scrollTopFallback : 0),
  label: anchor.label ?? ''
})

const pushCapped = (stack: NavigationAnchor[], anchor: NavigationAnchor): NavigationAnchor[] => {
  const normalized = normalizeAnchor(anchor)
  const top = stack[stack.length - 1]
  if (top && isSameAnchor(top, normalized)) {
    return stack
  }
  const next = [...stack, normalized]
  if (next.length > MAX_NAVIGATION_STACK_SIZE) {
    return next.slice(next.length - MAX_NAVIGATION_STACK_SIZE)
  }
  return next
}

const basenameFromPath = (pathname: string): string => {
  const norm = normalizePosix(pathname)
  const idx = norm.lastIndexOf('/')
  return idx >= 0 ? norm.slice(idx + 1) : norm
}

export interface AnchorSourceFile {
  id?: string | null
  pathname?: string | null
  filename?: string | null
  scrollTop?: number | null
  cursor?: unknown
}

/**
 * Builds a logical navigation anchor from the currently active tab without
 * storing DOM references or relying on bare scrollTop.
 */
export function buildNavigationAnchor(
  file: AnchorSourceFile | null | undefined,
  options: {
    headingSlug?: string | null
    blockIndex?: number | null
    line?: number | null
    utf16Offset?: number | null
    scrollTopFallback?: number | null
    label?: string
  } = {}
): NavigationAnchor | null {
  if (!file?.id) return null
  const cursor = file.cursor as
    | { anchor?: { line?: number; ch?: number }; line?: number; ch?: number }
    | undefined
  const rawLine = options.line ?? cursor?.anchor?.line ?? cursor?.line
  const line =
    typeof rawLine === 'number' && Number.isFinite(rawLine)
      ? Math.max(1, Math.trunc(rawLine) + (options.line === undefined && cursor?.anchor?.line !== undefined ? 1 : 0))
      : 1
  const rawCh = options.utf16Offset ?? cursor?.anchor?.ch ?? cursor?.ch ?? 0
  const utf16Offset =
    typeof rawCh === 'number' && Number.isFinite(rawCh) ? Math.max(0, Math.trunc(rawCh)) : 0
  const blockIndex =
    typeof options.blockIndex === 'number' && Number.isInteger(options.blockIndex) && options.blockIndex >= 0
      ? options.blockIndex
      : Math.max(0, line - 1)
  const pathname = typeof file.pathname === 'string' ? file.pathname : ''
  const displayName =
    (typeof file.filename === 'string' && file.filename) ||
    (pathname ? basenameFromPath(pathname) : '') ||
    'Untitled'
  const fallbackScroll =
    typeof options.scrollTopFallback === 'number' && Number.isFinite(options.scrollTopFallback)
      ? Math.max(0, options.scrollTopFallback)
      : Math.max(0, typeof file.scrollTop === 'number' ? file.scrollTop : 0)

  return {
    tabId: String(file.id),
    pathname,
    blockIndex,
    headingSlug: options.headingSlug ?? null,
    line,
    utf16Offset,
    scrollTopFallback: fallbackScroll,
    label: options.label || `${displayName} · L${line}`
  }
}

/**
 * Independent back/forward navigation store for outline & search jumps.
 * Stores logical document anchors (never bare DOM nodes or scrollTop-only keys)
 * and keeps `editor.ts` untouched.
 */
export const useNavigationHistoryStore = defineStore('navigationHistory', () => {
  const backStack = ref<NavigationAnchor[]>([])
  const forwardStack = ref<NavigationAnchor[]>([])
  const pillVisible = ref(false)
  const pillTargetLabel = ref('')
  const highlightTarget = ref<NavigationHighlightTarget | null>(null)

  let pillTimer: ReturnType<typeof setTimeout> | null = null
  let highlightTimer: ReturnType<typeof setTimeout> | null = null
  let highlightSeq = 0

  const canGoBack = computed(() => backStack.value.length > 0)
  const canGoForward = computed(() => forwardStack.value.length > 0)
  const backTarget = computed<NavigationAnchor | null>(() =>
    backStack.value.length > 0 ? backStack.value[backStack.value.length - 1] : null
  )
  const forwardTarget = computed<NavigationAnchor | null>(() =>
    forwardStack.value.length > 0 ? forwardStack.value[forwardStack.value.length - 1] : null
  )

  const clearPillTimer = (): void => {
    if (pillTimer) {
      clearTimeout(pillTimer)
      pillTimer = null
    }
  }

  const clearHighlightTimer = (): void => {
    if (highlightTimer) {
      clearTimeout(highlightTimer)
      highlightTimer = null
    }
  }

  const dismissPill = (): void => {
    clearPillTimer()
    pillVisible.value = false
  }

  const clearHighlight = (): void => {
    clearHighlightTimer()
    highlightTarget.value = null
  }

  const triggerHighlight = (target: {
    tabId: string
    pathname: string
    blockIndex: number
    headingSlug: string | null
    line: number
  }): void => {
    clearHighlightTimer()
    highlightTarget.value = {
      ...target,
      seq: ++highlightSeq
    }
    highlightTimer = setTimeout(() => {
      highlightTimer = null
      highlightTarget.value = null
    }, JUMP_HIGHLIGHT_MS)
  }

  function recordJump(
    sourceAnchor: NavigationAnchor,
    targetLabel: string,
    destination?: {
      tabId: string
      pathname: string
      blockIndex: number
      headingSlug: string | null
      line: number
    }
  ): void {
    backStack.value = pushCapped(backStack.value, sourceAnchor)
    forwardStack.value = []

    pillTargetLabel.value = targetLabel
    pillVisible.value = true
    clearPillTimer()
    pillTimer = setTimeout(() => {
      pillTimer = null
      pillVisible.value = false
    }, PILL_AUTO_COLLAPSE_MS)

    if (destination) {
      triggerHighlight(destination)
    } else {
      triggerHighlight({
        tabId: sourceAnchor.tabId,
        pathname: sourceAnchor.pathname,
        blockIndex: sourceAnchor.blockIndex,
        headingSlug: sourceAnchor.headingSlug,
        line: sourceAnchor.line
      })
    }
  }

  function goBack(currentAnchor?: NavigationAnchor | null): NavigationAnchor | null {
    const nextBack = [...backStack.value]
    const target = nextBack.pop()
    if (!target) return null
    backStack.value = nextBack

    if (currentAnchor) {
      forwardStack.value = pushCapped(forwardStack.value, currentAnchor)
    }
    dismissPill()
    triggerHighlight({
      tabId: target.tabId,
      pathname: target.pathname,
      blockIndex: target.blockIndex,
      headingSlug: target.headingSlug,
      line: target.line
    })
    return { ...target }
  }

  function goForward(currentAnchor?: NavigationAnchor | null): NavigationAnchor | null {
    const nextForward = [...forwardStack.value]
    const target = nextForward.pop()
    if (!target) return null
    forwardStack.value = nextForward

    if (currentAnchor) {
      backStack.value = pushCapped(backStack.value, currentAnchor)
    }
    dismissPill()
    triggerHighlight({
      tabId: target.tabId,
      pathname: target.pathname,
      blockIndex: target.blockIndex,
      headingSlug: target.headingSlug,
      line: target.line
    })
    return { ...target }
  }

  /**
   * Materializes a target block inside virtualized long documents using
   * `EditorHostPort.surface.revealBlock` as the primary path.
   */
  function revealAnchor(
    anchor: NavigationAnchor,
    host: Pick<EditorHostPort, 'surface'> | null | undefined,
    viewportOffset = 24
  ): boolean {
    if (!host?.surface) return false
    if (!Number.isInteger(anchor.blockIndex) || anchor.blockIndex < 0) return false
    host.surface.prepareForNavigation?.()
    return Boolean(host.surface.revealBlock(anchor.blockIndex, { viewportOffset }))
  }

  function handlePathRenamed(payload: {
    src: string
    dest: string
    pathKind: 'file' | 'directory'
  }): void {
    const normSrc = normalizePosix(payload.src)
    const normDest = normalizePosix(payload.dest)
    const oldBase = basenameFromPath(payload.src)

    const remap = (entry: NavigationAnchor): NavigationAnchor => {
      const normPath = normalizePosix(entry.pathname)
      let nextPath: string
      if (normPath === normSrc) {
        nextPath = payload.dest
      } else if (payload.pathKind === 'directory' && normPath.startsWith(`${normSrc}/`)) {
        const rel = entry.pathname.replace(/\\/g, '/').slice(normSrc.length)
        nextPath = `${normDest}${rel}`
      } else {
        return entry
      }
      const nextBase = basenameFromPath(nextPath)
      const nextLabel = oldBase && entry.label.startsWith(oldBase)
        ? `${nextBase}${entry.label.slice(oldBase.length)}`
        : entry.label
      return { ...entry, pathname: nextPath, label: nextLabel }
    }

    backStack.value = backStack.value.map(remap)
    forwardStack.value = forwardStack.value.map(remap)
    if (highlightTarget.value) {
      const normPath = normalizePosix(highlightTarget.value.pathname)
      if (normPath === normSrc) {
        highlightTarget.value = { ...highlightTarget.value, pathname: payload.dest }
      } else if (payload.pathKind === 'directory' && normPath.startsWith(`${normSrc}/`)) {
        const rel = highlightTarget.value.pathname.replace(/\\/g, '/').slice(normSrc.length)
        highlightTarget.value = { ...highlightTarget.value, pathname: `${normDest}${rel}` }
      }
    }
  }

  /**
   * Resolves Alt+Left/Right (and macOS Cmd+Opt+Left/Right) while blocking IME
   * composition sessions (`isComposing` / `keyCode === 229`).
   */
  function shouldHandleNavigationShortcut(
    event: NavigationShortcutEvent | null | undefined
  ): 'back' | 'forward' | null {
    if (!event || isImeComposing(event)) return null
    if (!event.altKey || event.ctrlKey || event.shiftKey) return null
    if (event.key === 'ArrowLeft') return 'back'
    if (event.key === 'ArrowRight') return 'forward'
    return null
  }

  function clear(): void {
    clearPillTimer()
    clearHighlightTimer()
    backStack.value = []
    forwardStack.value = []
    pillVisible.value = false
    pillTargetLabel.value = ''
    highlightTarget.value = null
  }

  return {
    backStack,
    forwardStack,
    canGoBack,
    canGoForward,
    backTarget,
    forwardTarget,
    pillVisible,
    pillTargetLabel,
    highlightTarget,
    recordJump,
    goBack,
    goForward,
    revealAnchor,
    handlePathRenamed,
    shouldHandleNavigationShortcut,
    dismissPill,
    clearHighlight,
    clear
  }
})
