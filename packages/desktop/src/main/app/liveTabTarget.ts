import path from 'node:path'
import { canonicalPathKey } from '../session/pathCanonicalizer'

export interface LiveTabLookupWindowLike {
  readonly id?: number | null
  readonly browserWindow?: {
    isDestroyed(): boolean
    readonly webContents: {
      readonly id: number
      isDestroyed(): boolean
      send(channel: string, payload: unknown): void
      once(event: 'destroyed', listener: () => void): unknown
      removeListener(event: 'destroyed', listener: () => void): unknown
    }
  } | null
  readonly _openedFiles?: readonly string[] | null
  readonly _openingFiles?: ReadonlySet<string>
  readonly _initialFilePaths?: ReadonlySet<string>
}

export interface LiveTabLookupManagerLike {
  findEditorWindowWithPath(filePath: string): unknown
  getWindowsByType(type: string): readonly { readonly id: number; readonly win: unknown }[]
}

const DEFAULT_EDITOR_WINDOW_TYPE = 'editor'

function normalizeLiveTabPathKey(pathname: string): string {
  return canonicalPathKey(pathname) ?? path.normalize(pathname)
}

function extractLiveTabTarget(editor: LiveTabLookupWindowLike | undefined) {
  if (!editor || editor.id == null) return undefined
  const win = editor.browserWindow
  if (!win || win.isDestroyed() || win.webContents.isDestroyed()) return undefined
  return { windowId: editor.id, webContents: win.webContents }
}

/**
 * Resolves a live `EditorWindow` target for `fileReal`, falling back to
 * `realpath`-normalized comparison (`canonicalPathKey`, falling back to lexical
 * path when `realpath` fails) so symlinked paths hit the open tab reliably.
 */
export function resolveLiveTabTargetFromWindows(
  windowManager: LiveTabLookupManagerLike,
  fileReal: string,
  editorWindowType: string = DEFAULT_EDITOR_WINDOW_TYPE
) {
  const direct = extractLiveTabTarget(
    windowManager.findEditorWindowWithPath(fileReal) as LiveTabLookupWindowLike | undefined
  )
  if (direct) return direct

  const targetKey = normalizeLiveTabPathKey(fileReal)
  if (!targetKey) return undefined

  for (const { win } of windowManager.getWindowsByType(editorWindowType)) {
    const editor = win as LiveTabLookupWindowLike
    const cachedPaths: string[] = []
    if (Array.isArray(editor._openedFiles)) {
      cachedPaths.push(...editor._openedFiles)
    }
    if (editor._openingFiles) {
      for (const p of editor._openingFiles) cachedPaths.push(p)
    }
    if (editor._initialFilePaths) {
      for (const p of editor._initialFilePaths) cachedPaths.push(p)
    }
    if (cachedPaths.some((candidate) => normalizeLiveTabPathKey(candidate) === targetKey)) {
      const target = extractLiveTabTarget(editor)
      if (target) return target
    }
  }
  return undefined
}
