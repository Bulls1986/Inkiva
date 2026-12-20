import { shallowRef } from 'vue'
import type { EditorHostPort } from './EditorHostPort'

/**
 * Non-proxied reactive reference to the active Inkivaya `EditorHostPort` so
 * sidebar and right-pinned `<toc>` instances can bind without wrapping the
 * engine in Pinia reactivity. Remains `null` on the legacy Muya path.
 */
export const activeEditorHost = shallowRef<EditorHostPort | null>(null)
