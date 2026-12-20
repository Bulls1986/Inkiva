import type { EditorHostPort, EditorTocItem } from './EditorHostPort'

export interface LegacyEditorActionsLike {
  undo?: () => void
  redo?: () => void
  hasFocus?: () => boolean
  selectAll?: () => void
  getTOC?: () => EditorTocItem[]
  replaceContent?: (markdown: string) => void
  setContent?: (markdown: string) => void
}

export function runHostUndo(
  host: EditorHostPort | null | undefined,
  legacy: LegacyEditorActionsLike | null | undefined
): boolean {
  if (legacy?.undo) {
    legacy.undo()
    return true
  }
  if (host) {
    host.undo()
    return true
  }
  return false
}

export function runHostRedo(
  host: EditorHostPort | null | undefined,
  legacy: LegacyEditorActionsLike | null | undefined
): boolean {
  if (legacy?.redo) {
    legacy.redo()
    return true
  }
  if (host) {
    host.redo()
    return true
  }
  return false
}

export function runHostSelectAll(
  host: EditorHostPort | null | undefined,
  legacy: LegacyEditorActionsLike | null | undefined
): boolean {
  if (legacy?.hasFocus && legacy.selectAll) {
    if (!legacy.hasFocus()) return false
    legacy.selectAll()
    return true
  }
  if (host && host.hasFocus()) {
    host.selectAll()
    return true
  }
  return false
}

export type HostTocItem = EditorTocItem & {
  githubSlug: string
  [key: string]: unknown
}

export function getHostToc(
  host: EditorHostPort | null | undefined,
  legacy: LegacyEditorActionsLike | null | undefined
): HostTocItem[] {
  const raw = legacy?.getTOC ? legacy.getTOC() : (host?.getTOC() ?? [])
  return raw.map((item) => {
    const githubSlug = (item as { githubSlug?: unknown }).githubSlug
    return {
      ...item,
      githubSlug: typeof githubSlug === 'string' ? githubSlug : item.slug
    }
  })
}

export function applyHostMarkdown(
  host: EditorHostPort | null | undefined,
  legacy: LegacyEditorActionsLike | null | undefined,
  markdown: string
): boolean {
  if (legacy) {
    if (typeof legacy.replaceContent === 'function') {
      legacy.replaceContent(markdown)
      return true
    }
    if (typeof legacy.setContent === 'function') {
      legacy.setContent(markdown)
      return true
    }
  }
  if (host) {
    host.replaceContent(markdown)
    return true
  }
  return false
}
