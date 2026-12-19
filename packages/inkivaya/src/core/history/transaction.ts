import { type PieceBTree } from '../buffer/pieceTree'

export interface BytePatch {
  readonly byteOffset: number
  readonly deleteLength: number
  readonly insertBytes: Uint8Array
}

export interface TransactionResult {
  readonly forward: readonly BytePatch[]
  readonly inverse: readonly BytePatch[]
  readonly versionBefore: number
  readonly versionAfter: number
}

export interface TransactionHistoryOptions {
  readonly maxDepth?: number
}

const DEFAULT_MAX_DEPTH = 1000

export class TransactionHistory {
  private readonly maxDepth: number
  private readonly undoStack: TransactionResult[] = []
  private readonly redoStack: TransactionResult[] = []

  constructor(options?: TransactionHistoryOptions) {
    this.maxDepth = options?.maxDepth ?? DEFAULT_MAX_DEPTH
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

  apply(tree: PieceBTree, patches: BytePatch | readonly BytePatch[]): TransactionResult {
    const list = Array.isArray(patches) ? patches : [patches as BytePatch]
    const versionBefore = tree.version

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

    const result: TransactionResult = {
      forward: list,
      inverse,
      versionBefore,
      versionAfter: tree.version
    }

    this.undoStack.push(result)
    if (this.undoStack.length > this.maxDepth) {
      this.undoStack.shift()
    }
    this.redoStack.length = 0
    return result
  }

  undo(tree: PieceBTree): TransactionResult | null {
    const entry = this.undoStack.pop()
    if (!entry) return null

    const versionBefore = tree.version
    // Replay inverse patches from lowest offset to highest so shifted offsets restore in exact reverse
    for (let i = 0; i < entry.inverse.length; i++) {
      const p = entry.inverse[i]
      tree.replaceBytes(p.byteOffset, p.deleteLength, p.insertBytes)
    }

    this.redoStack.push(entry)
    return {
      forward: entry.inverse,
      inverse: entry.forward,
      versionBefore,
      versionAfter: tree.version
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
      versionBefore,
      versionAfter: tree.version
    }
  }

  clear(): void {
    this.undoStack.length = 0
    this.redoStack.length = 0
  }
}
