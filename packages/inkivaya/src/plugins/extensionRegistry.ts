import { type BlockKind } from '../core/index/blockTree'
import { type DomElementLike } from '../view/domPool'
import {
  type BlockExtensionHook,
  type CommandContext,
  type EditorCommandSpec,
  type ExtensionDisposer,
  type ExtensionRegistryStats,
  type HighlightDecorationProvider,
  type KeymapBindingSpec,
  type NodeViewProvider
} from './types'

export const PLUGIN_HIGHLIGHT_PREFIX = 'plugin:'

/**
 * Fail-closed validator ensuring plugin highlight providers stay isolated
 * inside the `plugin:<pluginId>:<slot>` namespace and never collide with
 * built-in `inkivaya-*` highlights.
 */
export function assertPluginHighlightName(name: string): asserts name is `plugin:${string}` {
  if (
    typeof name !== 'string' ||
    !name.startsWith(PLUGIN_HIGHLIGHT_PREFIX) ||
    name.length <= PLUGIN_HIGHLIGHT_PREFIX.length ||
    /\s/.test(name)
  ) {
    throw new Error(
      `Invalid plugin highlight name "${String(name)}": must start with "${PLUGIN_HIGHLIGHT_PREFIX}" and include a non-empty slot identifier without whitespace.`
    )
  }
}

export interface KeyEventLike {
  readonly key: string
  readonly metaKey?: boolean
  readonly ctrlKey?: boolean
  readonly shiftKey?: boolean
  readonly altKey?: boolean
}

function normalizeKeyToken(rawKey: string): string {
  const trimmed = rawKey.trim()
  if (trimmed.length === 1) {
    return trimmed === ' ' ? 'Space' : trimmed.toUpperCase()
  }
  const lower = trimmed.toLowerCase()
  switch (lower) {
    case 'esc':
    case 'escape':
      return 'Escape'
    case 'enter':
    case 'return':
      return 'Enter'
    case 'tab':
      return 'Tab'
    case 'space':
    case 'spacebar':
      return 'Space'
    case 'backspace':
      return 'Backspace'
    case 'delete':
    case 'del':
      return 'Delete'
    case 'arrowup':
    case 'up':
      return 'ArrowUp'
    case 'arrowdown':
    case 'down':
      return 'ArrowDown'
    case 'arrowleft':
    case 'left':
      return 'ArrowLeft'
    case 'arrowright':
    case 'right':
      return 'ArrowRight'
    case 'home':
      return 'Home'
    case 'end':
      return 'End'
    case 'pageup':
      return 'PageUp'
    case 'pagedown':
      return 'PageDown'
    default:
      return trimmed
  }
}

export function normalizeKeyBinding(binding: string): string {
  const parts = binding
    .split('-')
    .map((p) => p.trim())
    .filter(Boolean)
  if (parts.length === 0) {
    throw new Error(`Invalid keymap binding "${binding}": key expression must not be empty.`)
  }
  let hasMod = false
  let hasAlt = false
  let hasShift = false
  const mainKey = parts[parts.length - 1]
  for (let i = 0; i < parts.length - 1; i++) {
    const mod = parts[i].toLowerCase()
    if (mod === 'mod' || mod === 'cmdorctrl' || mod === 'ctrl' || mod === 'meta' || mod === 'cmd') {
      hasMod = true
    } else if (mod === 'alt' || mod === 'option') {
      hasAlt = true
    } else if (mod === 'shift') {
      hasShift = true
    } else {
      throw new Error(`Invalid modifier "${parts[i]}" in keymap binding "${binding}".`)
    }
  }
  const normalized: string[] = []
  if (hasMod) normalized.push('Mod')
  if (hasAlt) normalized.push('Alt')
  if (hasShift) normalized.push('Shift')
  normalized.push(normalizeKeyToken(mainKey))
  return normalized.join('-')
}

export function normalizeKeyEvent(ev: KeyEventLike): string | null {
  if (!ev || typeof ev.key !== 'string' || ev.key.length === 0) return null
  const normalized: string[] = []
  if (ev.metaKey || ev.ctrlKey) normalized.push('Mod')
  if (ev.altKey) normalized.push('Alt')
  if (ev.shiftKey) normalized.push('Shift')
  normalized.push(normalizeKeyToken(ev.key))
  return normalized.join('-')
}

interface CommandEntry {
  readonly spec: EditorCommandSpec
  readonly seq: number
}

interface KeymapEntry {
  readonly normalizedKey: string
  readonly spec: KeymapBindingSpec
  readonly priority: number
  readonly seq: number
  readonly kindSet: ReadonlySet<BlockKind> | null
}

interface NodeViewEntry {
  readonly provider: NodeViewProvider
  readonly priority: number
  readonly seq: number
}

interface HighlightEntry {
  readonly provider: HighlightDecorationProvider
  readonly seq: number
}

interface BlockExtensionEntry {
  readonly hook: BlockExtensionHook
  readonly priority: number
  readonly seq: number
}

export interface ExtensionRegistryEvents {
  onNodeViewAdded?: (provider: NodeViewProvider) => void
  onNodeViewRemoved?: (provider: NodeViewProvider) => void
  onHighlightChanged?: (removedHighlightName?: string) => void
  onBlockExtensionAdded?: (hook: BlockExtensionHook) => void
}

function makeIdempotentDisposer(fn: () => void): ExtensionDisposer {
  let active = true
  return () => {
    if (!active) return
    active = false
    fn()
  }
}

/**
 * Zero-dependency, DOM-free extension point registry for `InkivayaEditor`.
 * Every registration returns an idempotent `ExtensionDisposer` suitable for
 * binding into `@inkiva/kernel`'s `EffectScope`.
 */
export class ExtensionRegistry {
  private _seq = 0
  private readonly _commands = new Map<string, CommandEntry[]>()
  private readonly _keymaps: KeymapEntry[] = []
  private readonly _nodeViews: NodeViewEntry[] = []
  private readonly _nodeViewsByKind = new Map<BlockKind, NodeViewEntry[]>()
  private readonly _highlights = new Map<string, HighlightEntry[]>()
  private readonly _blockExtensions: BlockExtensionEntry[] = []
  private readonly _events: ExtensionRegistryEvents

  constructor(events: ExtensionRegistryEvents = {}) {
    this._events = events
  }

  get blockExtensionCount(): number {
    return this._blockExtensions.length
  }

  get highlightProviderCount(): number {
    let count = 0
    for (const stack of this._highlights.values()) count += stack.length
    return count
  }

  registerCommand(spec: EditorCommandSpec): ExtensionDisposer {
    if (!spec.id || typeof spec.id !== 'string') {
      throw new Error('Command spec requires a non-empty string id.')
    }
    const entry: CommandEntry = { spec, seq: ++this._seq }
    let stack = this._commands.get(spec.id)
    if (!stack) {
      stack = []
      this._commands.set(spec.id, stack)
    }
    stack.push(entry)

    return makeIdempotentDisposer(() => {
      const current = this._commands.get(spec.id)
      if (!current) return
      const idx = current.indexOf(entry)
      if (idx !== -1) current.splice(idx, 1)
      if (current.length === 0) {
        this._commands.delete(spec.id)
      }
    })
  }

  executeCommand(commandId: string, ctx: CommandContext, args?: unknown): boolean {
    const stack = this._commands.get(commandId)
    if (!stack || stack.length === 0) return false
    const top = stack[stack.length - 1].spec
    if (top.when && !top.when(ctx)) return false
    const res = top.execute(ctx, args)
    return res !== false
  }

  registerKeymap(spec: KeymapBindingSpec): ExtensionDisposer {
    if (!spec.commandId || typeof spec.commandId !== 'string') {
      throw new Error('Keymap binding requires a non-empty commandId.')
    }
    const normalizedKey = normalizeKeyBinding(spec.key)
    const entry: KeymapEntry = {
      normalizedKey,
      spec,
      priority: spec.priority ?? 0,
      seq: ++this._seq,
      kindSet: spec.whenBlockKind && spec.whenBlockKind.length > 0
        ? new Set(spec.whenBlockKind)
        : null
    }
    this._keymaps.push(entry)
    this._keymaps.sort((a, b) => b.priority - a.priority || b.seq - a.seq)

    return makeIdempotentDisposer(() => {
      const idx = this._keymaps.indexOf(entry)
      if (idx !== -1) this._keymaps.splice(idx, 1)
    })
  }

  resolveKeymaps(ev: KeyEventLike, blockKind: BlockKind | null): string[] {
    if (this._keymaps.length === 0) return []
    const normalized = normalizeKeyEvent(ev)
    if (!normalized) return []
    const matches: string[] = []
    for (let i = 0; i < this._keymaps.length; i++) {
      const entry = this._keymaps[i]
      if (entry.normalizedKey !== normalized) continue
      if (entry.kindSet && (blockKind === null || !entry.kindSet.has(blockKind))) continue
      matches.push(entry.spec.commandId)
    }
    return matches
  }

  registerNodeView(provider: NodeViewProvider): ExtensionDisposer {
    if (!provider.id || typeof provider.id !== 'string') {
      throw new Error('NodeViewProvider requires a non-empty string id.')
    }
    if (!Array.isArray(provider.blockKinds) || provider.blockKinds.length === 0) {
      throw new Error(`NodeViewProvider "${provider.id}" must declare at least one blockKind.`)
    }
    const entry: NodeViewEntry = {
      provider,
      priority: provider.priority ?? 0,
      seq: ++this._seq
    }
    this._nodeViews.push(entry)
    for (const kind of provider.blockKinds) {
      let bucket = this._nodeViewsByKind.get(kind)
      if (!bucket) {
        bucket = []
        this._nodeViewsByKind.set(kind, bucket)
      }
      bucket.push(entry)
      bucket.sort((a, b) => b.priority - a.priority || b.seq - a.seq)
    }
    this._events.onNodeViewAdded?.(provider)

    return makeIdempotentDisposer(() => {
      const globalIdx = this._nodeViews.indexOf(entry)
      if (globalIdx !== -1) this._nodeViews.splice(globalIdx, 1)
      for (const kind of provider.blockKinds) {
        const bucket = this._nodeViewsByKind.get(kind)
        if (!bucket) continue
        const idx = bucket.indexOf(entry)
        if (idx !== -1) bucket.splice(idx, 1)
        if (bucket.length === 0) this._nodeViewsByKind.delete(kind)
      }
      this._events.onNodeViewRemoved?.(provider)
    })
  }

  getNodeViewProviders(kind: BlockKind): readonly NodeViewProvider[] {
    const bucket = this._nodeViewsByKind.get(kind)
    if (!bucket || bucket.length === 0) return []
    const out: NodeViewProvider[] = []
    for (let i = 0; i < bucket.length; i++) {
      out.push(bucket[i].provider)
    }
    return out
  }

  hasNodeViewProviders(kind: BlockKind): boolean {
    const bucket = this._nodeViewsByKind.get(kind)
    return bucket !== undefined && bucket.length > 0
  }

  registerHighlightProvider(provider: HighlightDecorationProvider): ExtensionDisposer {
    assertPluginHighlightName(provider.highlightName)
    const name = provider.highlightName
    const entry: HighlightEntry = { provider, seq: ++this._seq }
    let stack = this._highlights.get(name)
    if (!stack) {
      stack = []
      this._highlights.set(name, stack)
    }
    stack.push(entry)
    this._events.onHighlightChanged?.()

    return makeIdempotentDisposer(() => {
      const current = this._highlights.get(name)
      if (!current) return
      const idx = current.indexOf(entry)
      if (idx !== -1) current.splice(idx, 1)
      let removedName: string | undefined
      if (current.length === 0) {
        this._highlights.delete(name)
        removedName = name
      }
      this._events.onHighlightChanged?.(removedName)
    })
  }

  getActiveHighlightProviders(): readonly HighlightDecorationProvider[] {
    if (this._highlights.size === 0) return []
    const active: HighlightDecorationProvider[] = []
    for (const stack of this._highlights.values()) {
      if (stack.length > 0) {
        active.push(stack[stack.length - 1].provider)
      }
    }
    return active
  }

  registerBlockExtension(hook: BlockExtensionHook): ExtensionDisposer {
    if (!hook.id || typeof hook.id !== 'string') {
      throw new Error('BlockExtensionHook requires a non-empty string id.')
    }
    const entry: BlockExtensionEntry = {
      hook,
      priority: hook.priority ?? 0,
      seq: ++this._seq
    }
    this._blockExtensions.push(entry)
    // Ascending priority so higher-priority hooks run last and can override attributes
    this._blockExtensions.sort((a, b) => a.priority - b.priority || a.seq - b.seq)
    this._events.onBlockExtensionAdded?.(hook)

    return makeIdempotentDisposer(() => {
      const idx = this._blockExtensions.indexOf(entry)
      if (idx !== -1) this._blockExtensions.splice(idx, 1)
    })
  }

  decorateBlockElement(el: DomElementLike, blockIndex: number, kind: BlockKind): void {
    if (this._blockExtensions.length === 0) return
    for (let i = 0; i < this._blockExtensions.length; i++) {
      this._blockExtensions[i].hook.decorateBlockElement?.(el, blockIndex, kind)
    }
  }

  stats(): ExtensionRegistryStats {
    let commands = 0
    for (const stack of this._commands.values()) commands += stack.length
    let highlightProviders = 0
    for (const stack of this._highlights.values()) highlightProviders += stack.length
    return {
      commands,
      keymaps: this._keymaps.length,
      nodeViews: this._nodeViews.length,
      highlightProviders,
      blockExtensions: this._blockExtensions.length
    }
  }

  clear(): void {
    this._commands.clear()
    this._keymaps.length = 0
    this._nodeViews.length = 0
    this._nodeViewsByKind.clear()
    this._highlights.clear()
    this._blockExtensions.length = 0
  }
}
