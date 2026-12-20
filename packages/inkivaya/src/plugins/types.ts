import { type BlockKind } from '../core/index/blockTree'
import { type DocSelectionRange } from '../core/selection/selectionMapper'
import { type DomElementLike, type DomFactoryLike } from '../view/domPool'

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
  readonly id: string // e.g. 'inkiva.table.insertRowBelow'
  readonly when?: (ctx: CommandContext) => boolean
  execute(ctx: CommandContext, args?: unknown): boolean | void
}

export interface KeymapBindingSpec {
  /** Normalized key expression, e.g. 'Mod-B', 'Tab', 'Shift-Tab', 'Mod-Enter' */
  readonly key: string
  readonly commandId: string
  readonly priority?: number // Higher value matches first; default 0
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
  /** Update in place when content/props change; return false to request unmount & rebuild */
  update(next: Pick<NodeViewMountContext, 'blockIndex' | 'rawText'>): boolean
  /** Release all DOM listeners and child resources on viewport eviction or plugin unload */
  unmount(): void
}

export interface NodeViewProvider {
  readonly id: string
  readonly blockKinds: readonly BlockKind[]
  readonly priority?: number
  /** Return null to fall back to default plain-text slot rendering */
  mount(ctx: NodeViewMountContext): NodeViewInstance | null
}

export interface HighlightDecorationRange {
  readonly blockIndex: number
  readonly utf16Start: number
  readonly utf16End: number
}

export interface HighlightDecorationProvider {
  /** Enforced namespace prefix: `plugin:<pluginId>:<slot>`; built-in `inkivaya-*` is forbidden */
  readonly highlightName: `plugin:${string}`
  collectForWindow(
    firstBlock: number,
    lastBlock: number,
    readBlockText: (blockIndex: number) => string
  ): readonly HighlightDecorationRange[]
}

export interface BlockExtensionHook {
  readonly id: string
  readonly priority?: number
  /** Optionally attach semantic data-* attributes to a block element */
  decorateBlockElement?: (el: DomElementLike, blockIndex: number, kind: BlockKind) => void
}

export interface InkivayaExtensionHost {
  registerCommand(spec: EditorCommandSpec): ExtensionDisposer
  registerKeymap(spec: KeymapBindingSpec): ExtensionDisposer
  registerNodeView(provider: NodeViewProvider): ExtensionDisposer
  registerHighlightProvider(provider: HighlightDecorationProvider): ExtensionDisposer
  registerBlockExtension(hook: BlockExtensionHook): ExtensionDisposer
  executeCommand(commandId: string, args?: unknown): boolean
}

export interface ExtensionRegistryStats {
  readonly commands: number
  readonly keymaps: number
  readonly nodeViews: number
  readonly highlightProviders: number
  readonly blockExtensions: number
}
