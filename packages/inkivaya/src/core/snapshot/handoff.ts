import { type PieceBTree, type ImmutableDocumentSnapshot } from '../buffer/pieceTree'

export type { ImmutableDocumentSnapshot }

export function captureSnapshot(tree: PieceBTree): ImmutableDocumentSnapshot {
  return tree.captureSnapshot()
}
