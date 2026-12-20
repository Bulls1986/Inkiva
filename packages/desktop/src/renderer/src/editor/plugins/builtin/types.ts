import type {
  BlockKind,
  DocSelectionRange,
  DomElementLike,
  DomFactoryLike
} from '@inkiva/inkivaya'

export type ExtensionDisposer = () => void

export interface CommandContext {
  readonly docVersion: number
  readonly selection: DocSelectionRange | null
  replaceBlockText(blockIndex: number, nextText: string): void
  applyBytePatch(patch: {
    byteOffset: number
    deleteLength: number
    insertText: string
    isolate?: boolean
  }): void
  revealBlock(index: number, options?: { viewportOffset?: number }): boolean
}

export interface EditorCommandSpec {
  readonly id: string
  readonly when?: (ctx: CommandContext) => boolean
  execute(ctx: CommandContext, args?: unknown): boolean | void
}

export interface KeymapBindingSpec {
  readonly key: string
  readonly commandId: string
  readonly priority?: number
  readonly whenBlockKind?: readonly BlockKind[]
}

export interface NodeViewMountContext {
  readonly blockIndex: number
  readonly blockId: number
  readonly blockKind: BlockKind
  readonly rawText: string
  readonly container: DomElementLike
  readonly factory: DomFactoryLike
  readonly dispatchCommand: (commandId: string, args?: unknown) => boolean
  readonly commitBlockText: (nextText: string) => void
}

export interface NodeViewInstance {
  /** In-place update when block content changes; return false to trigger unmount & recreate. */
  update(next: Pick<NodeViewMountContext, 'blockIndex' | 'rawText'>): boolean
  /** Release all DOM listeners, timers, and child nodes when evicted or disposed. */
  unmount(): void
}

export interface NodeViewProvider {
  readonly id: string
  readonly blockKinds: readonly BlockKind[]
  readonly priority?: number
  /** Return null to fall back to the default plain-text slot renderer. */
  mount(ctx: NodeViewMountContext): NodeViewInstance | null
}

/**
 * Structural subset of Stream A's `InkivayaExtensionHost` (M2-ARCH-CONTRACT §2.1).
 * Keeps Stream B plugins decoupled until Stream A lands for thin host wiring.
 */
export interface BuiltinPluginHostLike {
  registerNodeView(provider: NodeViewProvider): ExtensionDisposer
  registerCommand(spec: EditorCommandSpec): ExtensionDisposer
  registerKeymap(spec: KeymapBindingSpec): ExtensionDisposer
}

export interface BuiltinNodeViewStats {
  totalMounts: number
  totalUnmounts: number
  activeMounts: number
  firstScreenSyncRender: number
  asyncRenderCount: number
}

export function clearChildren(el: DomElementLike): void {
  while (el.firstChild) {
    el.removeChild(el.firstChild)
  }
}

export function addDomListener(
  el: DomElementLike,
  type: string,
  handler: EventListenerOrEventListenerObject
): () => void {
  const target = el as unknown as Partial<EventTarget>
  if (typeof target.addEventListener !== 'function' || typeof target.removeEventListener !== 'function') {
    return () => {}
  }
  target.addEventListener(type, handler)
  return () => {
    target.removeEventListener?.(type, handler)
  }
}
