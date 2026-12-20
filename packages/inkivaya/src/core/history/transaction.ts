import { type PieceBTree } from '../buffer/pieceTree'
import { type DocSelectionRange } from '../selection/selectionMapper'
import { StepMap } from './stepMap'

export interface BytePatch {
  readonly byteOffset: number
  readonly deleteLength: number
  readonly insertBytes: Uint8Array
}

export interface AffectedByteRange {
  readonly byteOffset: number
  readonly oldLength: number
  readonly newLength: number
}

export type TransactionOrigin = 'user' | 'ai-bridge' | 'plugin'

export interface UndoMetadata {
  readonly origin: TransactionOrigin
  readonly undoGroupId?: string
  readonly undoLabel?: string
  readonly isolated: boolean
}

export interface TransactionRecordOptions {
  /** Default 600ms; consecutive adjacent inserts/deletes inside the window coalesce into 1 Undo step */
  readonly coalesceWindowMs?: number
  /** Force a new undo boundary (paste, newline, IME commit boundary, formatting hotkey, savepoint) */
  readonly isolate?: boolean
  readonly timestampMs?: number
  readonly selectionBefore?: DocSelectionRange
  readonly selectionAfter?: DocSelectionRange
  /** Source actor origin; only consecutive 'user' edits may coalesce */
  readonly origin?: TransactionOrigin
  readonly undoGroupId?: string
  readonly undoLabel?: string
}

export interface TransactionResult {
  readonly forward: readonly BytePatch[]
  readonly inverse: readonly BytePatch[]
  readonly stepMap: StepMap
  readonly versionBefore: number
  readonly versionAfter: number
  readonly affectedRange: AffectedByteRange
  readonly selectionBefore?: DocSelectionRange
  readonly selectionAfter?: DocSelectionRange
  readonly coalesced?: boolean
  readonly origin?: TransactionOrigin
  readonly undoGroupId?: string
  readonly undoLabel?: string
}

export interface TransactionHistoryOptions {
  readonly maxDepth?: number
  readonly defaultCoalesceWindowMs?: number
}

interface StoredTransaction {
  forward: BytePatch[]
  inverse: BytePatch[]
  versionBefore: number
  versionAfter: number
  timestampMs: number
  isolated: boolean
  origin: TransactionOrigin
  undoGroupId?: string
  undoLabel?: string
  selectionBefore?: DocSelectionRange
  selectionAfter?: DocSelectionRange
}

const DEFAULT_MAX_DEPTH = 1000
const DEFAULT_COALESCE_WINDOW_MS = 600

function concatBytes(a: Uint8Array, b: Uint8Array): Uint8Array {
  const out = new Uint8Array(a.byteLength + b.byteLength)
  out.set(a, 0)
  out.set(b, a.byteLength)
  return out
}

function computeAffectedRange(patches: readonly BytePatch[]): AffectedByteRange {
  if (patches.length === 0) return { byteOffset: 0, oldLength: 0, newLength: 0 }
  let minStart = patches[0].byteOffset
  let maxOldEnd = patches[0].byteOffset + patches[0].deleteLength
  let byteDelta = patches[0].insertBytes.byteLength - patches[0].deleteLength
  for (let i = 1; i < patches.length; i++) {
    const p = patches[i]
    if (p.byteOffset < minStart) minStart = p.byteOffset
    const end = p.byteOffset + p.deleteLength
    if (end > maxOldEnd) maxOldEnd = end
    byteDelta += p.insertBytes.byteLength - p.deleteLength
  }
  const oldLength = Math.max(0, maxOldEnd - minStart)
  return {
    byteOffset: minStart,
    oldLength,
    newLength: Math.max(0, oldLength + byteDelta)
  }
}

export class TransactionHistory {
  private readonly maxDepth: number
  private readonly defaultCoalesceWindowMs: number
  private readonly undoStack: StoredTransaction[] = []
  private readonly redoStack: StoredTransaction[] = []

  constructor(options?: TransactionHistoryOptions) {
    this.maxDepth = options?.maxDepth ?? DEFAULT_MAX_DEPTH
    this.defaultCoalesceWindowMs = options?.defaultCoalesceWindowMs ?? 0
  }

  get canUndo(): boolean {
    return this.undoStack.length > 0
  }

  get canRedo(): boolean {
    return this.redoStack.length > 0
  }

  get undoCount(): number {
    return this.undoStack.length
  }

  get redoCount(): number {
    return this.redoStack.length
  }

  peekLastUndoMetadata(): UndoMetadata | null {
    if (this.undoStack.length === 0) return null
    const top = this.undoStack[this.undoStack.length - 1]
    return {
      origin: top.origin,
      ...(top.undoGroupId !== undefined ? { undoGroupId: top.undoGroupId } : {}),
      ...(top.undoLabel !== undefined ? { undoLabel: top.undoLabel } : {}),
      isolated: top.isolated
    }
  }

  apply(
    tree: PieceBTree,
    patches: BytePatch | readonly BytePatch[],
    options?: TransactionRecordOptions
  ): TransactionResult {
    const list: BytePatch[] = Array.isArray(patches) ? [...patches] : [patches as BytePatch]
    const versionBefore = tree.version
    const nowMs = options?.timestampMs ?? performance.now()
    const coalesceWindowMs = options
      ? (options.coalesceWindowMs ?? (this.defaultCoalesceWindowMs > 0 ? this.defaultCoalesceWindowMs : DEFAULT_COALESCE_WINDOW_MS))
      : this.defaultCoalesceWindowMs
    const isolate = options?.isolate ?? false
    const origin: TransactionOrigin = options?.origin ?? 'user'
    const undoGroupId = options?.undoGroupId
    const undoLabel = options?.undoLabel

    // Apply in descending byteOffset order so earlier patch offsets remain valid
    const sorted = list.length > 1
      ? [...list].sort((a, b) => b.byteOffset - a.byteOffset)
      : list

    const inverse: BytePatch[] = new Array(sorted.length)
    for (let i = 0; i < sorted.length; i++) {
      const p = sorted[i]
      const deleted = tree.replaceBytes(p.byteOffset, p.deleteLength, p.insertBytes)
      // Store inverse in reverse order so undoing replays ascending -> descending safely
      inverse[sorted.length - 1 - i] = {
        byteOffset: p.byteOffset,
        deleteLength: p.insertBytes.byteLength,
        insertBytes: deleted
      }
    }

    const versionAfter = tree.version
    const affectedRange = computeAffectedRange(list)
    let coalesced = false

    // Coalesce adjacent single-patch edits within the time window when not explicitly isolated
    if (
      !isolate &&
      coalesceWindowMs > 0 &&
      list.length === 1 &&
      this.undoStack.length > 0 &&
      this.redoStack.length === 0
    ) {
      const prev = this.undoStack[this.undoStack.length - 1]
      if (
        !prev.isolated &&
        prev.origin === 'user' &&
        origin === 'user' &&
        prev.forward.length === 1 &&
        prev.inverse.length === 1 &&
        nowMs >= prev.timestampMs &&
        nowMs - prev.timestampMs <= coalesceWindowMs
      ) {
        const pf = prev.forward[0]
        const pi = prev.inverse[0]
        const cf = list[0]
        const ci = inverse[0]

        // Case A: consecutive forward insertion (`abc` + `1` then `2`)
        if (
          pf.deleteLength === 0 &&
          cf.deleteLength === 0 &&
          cf.byteOffset === pf.byteOffset + pf.insertBytes.byteLength
        ) {
          prev.forward = [
            {
              byteOffset: pf.byteOffset,
              deleteLength: 0,
              insertBytes: concatBytes(pf.insertBytes, cf.insertBytes)
            }
          ]
          prev.inverse = [
            {
              byteOffset: pi.byteOffset,
              deleteLength: pi.deleteLength + ci.deleteLength,
              insertBytes: pi.insertBytes
            }
          ]
          prev.versionAfter = versionAfter
          prev.timestampMs = nowMs
          if (options?.selectionAfter) prev.selectionAfter = options.selectionAfter
          coalesced = true
        } else if (
          // Case B: consecutive backward deletion (Backspace)
          pf.insertBytes.byteLength === 0 &&
          cf.insertBytes.byteLength === 0 &&
          cf.byteOffset + cf.deleteLength === pf.byteOffset
        ) {
          prev.forward = [
            {
              byteOffset: cf.byteOffset,
              deleteLength: cf.deleteLength + pf.deleteLength,
              insertBytes: pf.insertBytes
            }
          ]
          prev.inverse = [
            {
              byteOffset: cf.byteOffset,
              deleteLength: 0,
              insertBytes: concatBytes(ci.insertBytes, pi.insertBytes)
            }
          ]
          prev.versionAfter = versionAfter
          prev.timestampMs = nowMs
          if (options?.selectionAfter) prev.selectionAfter = options.selectionAfter
          coalesced = true
        }
      }
    }

    if (!coalesced) {
      const entry: StoredTransaction = {
        forward: list,
        inverse,
        versionBefore,
        versionAfter,
        timestampMs: nowMs,
        isolated: isolate,
        origin,
        undoGroupId,
        undoLabel,
        selectionBefore: options?.selectionBefore,
        selectionAfter: options?.selectionAfter
      }
      this.undoStack.push(entry)
      if (this.undoStack.length > this.maxDepth) {
        this.undoStack.shift()
      }
    }
    this.redoStack.length = 0

    return {
      forward: list,
      inverse,
      stepMap: StepMap.fromPatches(list),
      versionBefore,
      versionAfter,
      affectedRange,
      selectionBefore: options?.selectionBefore,
      selectionAfter: options?.selectionAfter,
      coalesced,
      origin,
      undoGroupId,
      undoLabel
    }
  }

  undo(tree: PieceBTree): TransactionResult | null {
    const entry = this.undoStack.pop()
    if (!entry) return null

    const versionBefore = tree.version
    for (let i = 0; i < entry.inverse.length; i++) {
      const p = entry.inverse[i]
      tree.replaceBytes(p.byteOffset, p.deleteLength, p.insertBytes)
    }

    this.redoStack.push(entry)
    return {
      forward: entry.inverse,
      inverse: entry.forward,
      stepMap: StepMap.fromPatches(entry.forward).invert(),
      versionBefore,
      versionAfter: tree.version,
      affectedRange: computeAffectedRange(entry.inverse),
      selectionBefore: entry.selectionAfter,
      selectionAfter: entry.selectionBefore,
      origin: entry.origin,
      undoGroupId: entry.undoGroupId,
      undoLabel: entry.undoLabel
    }
  }

  redo(tree: PieceBTree): TransactionResult | null {
    const entry = this.redoStack.pop()
    if (!entry) return null

    const versionBefore = tree.version
    const sorted = entry.forward.length > 1
      ? [...entry.forward].sort((a, b) => b.byteOffset - a.byteOffset)
      : entry.forward

    for (let i = 0; i < sorted.length; i++) {
      const p = sorted[i]
      tree.replaceBytes(p.byteOffset, p.deleteLength, p.insertBytes)
    }

    this.undoStack.push(entry)
    return {
      forward: entry.forward,
      inverse: entry.inverse,
      stepMap: StepMap.fromPatches(entry.forward),
      versionBefore,
      versionAfter: tree.version,
      affectedRange: computeAffectedRange(entry.forward),
      selectionBefore: entry.selectionBefore,
      selectionAfter: entry.selectionAfter,
      origin: entry.origin,
      undoGroupId: entry.undoGroupId,
      undoLabel: entry.undoLabel
    }
  }

  clear(): void {
    this.undoStack.length = 0
    this.redoStack.length = 0
  }
}
