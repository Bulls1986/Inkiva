import { describe, expect, it } from 'vitest'
import {
  PieceBTree,
  StepMap,
  StepMapping,
  TransactionHistory,
  InkivayaEditor,
  type DomElementLike,
  type DomFactoryLike,
  type DomTextLike
} from '../src/index'

function createSimpleDom(): DomFactoryLike {
  const createText = (data: string): DomTextLike => {
    const node: DomTextLike = {
      data,
      get length() {
        return node.data.length
      },
      replaceData(offset, count, next) {
        node.data = node.data.slice(0, offset) + next + node.data.slice(offset + count)
      }
    }
    return node
  }

  const createEl = (tag: string): DomElementLike => {
    const attrs = new Map<string, string>()
    const children: Array<DomTextLike | DomElementLike> = []
    const el: DomElementLike = {
      tagName: tag.toUpperCase(),
      get textContent() {
        return children.map((c) => ('data' in c ? c.data : c.textContent ?? '')).join('')
      },
      set textContent(val) {
        children.length = 0
        if (val) children.push(createText(val))
      },
      get firstChild() {
        return children[0] ?? null
      },
      get childNodes() {
        return children
      },
      setAttribute(name, value) {
        attrs.set(name, value)
      },
      getAttribute(name) {
        return attrs.get(name) ?? null
      },
      removeAttribute(name) {
        attrs.delete(name)
      },
      appendChild(child) {
        const idx = children.indexOf(child)
        if (idx !== -1) children.splice(idx, 1)
        children.push(child)
        return child
      },
      insertBefore(node, ref) {
        const prev = children.indexOf(node)
        if (prev !== -1) children.splice(prev, 1)
        if (!ref) children.push(node)
        else {
          const idx = children.indexOf(ref)
          if (idx === -1) children.push(node)
          else children.splice(idx, 0, node)
        }
        return node
      },
      removeChild(child) {
        const idx = children.indexOf(child)
        if (idx !== -1) children.splice(idx, 1)
        return child
      }
    }
    return el
  }

  return { createElement: createEl, createTextNode: createText }
}

describe('M4 Task #6: StepMap and StepMapping (zero-dependency)', () => {
  it('maps non-overlapping positions and spans through insertions, deletions, and composition', () => {
    // Insert 5 bytes at offset 0 -> shifts [10, 20) to [15, 25)
    const insertBefore = StepMap.fromRange(0, 0, 5)
    expect(insertBefore.map(0, 1)).toBe(5)
    expect(insertBefore.map(0, -1)).toBe(0)
    expect(insertBefore.map(10, 1)).toBe(15)
    expect(insertBefore.overlaps(10, 20)).toBe(false)

    // Delete 3 bytes at offset 2 -> shifts [15, 25) to [12, 22)
    const deleteBefore = StepMap.fromRange(2, 3, 0)
    const mapping = new StepMapping([insertBefore, deleteBefore])
    expect(mapping.mapSpan(10, 20)).toEqual({ start: 12, end: 22, overlapped: false })

    // Insert right at start boundary (10) shifts span; insert right at end boundary (20) does not stretch
    const atStart = StepMap.fromRange(10, 0, 4)
    expect(atStart.mapSpan(10, 20)).toEqual({ start: 14, end: 24, overlapped: false })
    const atEnd = StepMap.fromRange(20, 0, 4)
    expect(atEnd.mapSpan(10, 20)).toEqual({ start: 10, end: 20, overlapped: false })

    // Replacement strictly after span does not shift or overlap
    const after = StepMap.fromRange(25, 4, 12)
    expect(after.mapSpan(10, 20)).toEqual({ start: 10, end: 20, overlapped: false })

    // Invert reverses cumulative offset deltas accurately
    const inverted = mapping.invert()
    expect(inverted.mapSpan(12, 22)).toEqual({ start: 10, end: 20, overlapped: false })
  })

  it('detects overlap when edits insert inside or intersect target span and supports deleted flag', () => {
    const insideInsert = StepMap.fromRange(15, 0, 3)
    expect(insideInsert.overlaps(10, 20)).toBe(true)
    expect(insideInsert.mapSpan(10, 20).overlapped).toBe(true)

    const partialDelete = StepMap.fromRange(8, 5, 0)
    expect(partialDelete.overlaps(10, 20)).toBe(true)
    expect(partialDelete.mapResult(11)).toEqual({ pos: 8, deleted: true })
    expect(partialDelete.mapResult(20)).toEqual({ pos: 15, deleted: false })

    const emptySpanInsert = StepMap.fromRange(10, 0, 2)
    expect(emptySpanInsert.overlaps(10, 10)).toBe(true)
  })

  it('attaches StepMap to TransactionResult and handles multi-patch edits', () => {
    const tree = PieceBTree.fromText('alpha\nbeta\ngamma\n')
    const history = new TransactionHistory()
    const enc = new TextEncoder()
    const tx = history.apply(tree, [
      { byteOffset: 0, deleteLength: 5, insertBytes: enc.encode('ALPHA_ONE') },
      { byteOffset: 11, deleteLength: 5, insertBytes: enc.encode('GAMMA') }
    ])
    expect(tx.stepMap).toBeInstanceOf(StepMap)
    // 'beta' starts at 6, ends at 10; first patch adds +4 bytes before 'beta'
    expect(tx.stepMap.mapSpan(6, 10)).toEqual({ start: 10, end: 14, overlapped: false })
  })

  it('produces an exact inverted StepMap on undo() for multi-patch length-changing transactions', () => {
    const tree = PieceBTree.fromText('alpha\nbeta\ngamma\n')
    const history = new TransactionHistory()
    const enc = new TextEncoder()
    const tx = history.apply(tree, [
      { byteOffset: 0, deleteLength: 5, insertBytes: enc.encode('ALPHA_ONE') },
      { byteOffset: 11, deleteLength: 5, insertBytes: enc.encode('GAMMA_TWO') }
    ])
    expect(tree.toText()).toBe('ALPHA_ONE\nbeta\nGAMMA_TWO\n')
    // 'beta' moved from [6, 10) to [10, 14) after +4 at offset 0
    expect(tx.stepMap.mapSpan(6, 10)).toEqual({ start: 10, end: 14, overlapped: false })

    const undone = history.undo(tree)
    expect(undone).not.toBeNull()
    expect(tree.toText()).toBe('alpha\nbeta\ngamma\n')
    // Second range in post-forward coords must start at 15 (11 + 4), NOT 11
    expect(undone?.stepMap.ranges).toEqual([
      { from: 0, oldSize: 9, newSize: 5 },
      { from: 15, oldSize: 9, newSize: 5 }
    ])
    // Mapping 'beta' back from [10, 14) must yield [6, 10) with overlapped: false
    expect(undone?.stepMap.mapSpan(10, 14)).toEqual({ start: 6, end: 10, overlapped: false })
    // Mapping trailing newline at 24 back must yield 16 with overlapped: false
    expect(undone?.stepMap.mapResult(24)).toEqual({ pos: 16, deleted: false })
  })
})

describe('M4 Task #7: InkivayaEditor undo metadata forwarding & user-input timestamp guard', () => {
  it('forwards origin, undoGroupId, undoLabel to TransactionHistory without clobbering lastUserInputAt', () => {
    const dom = createSimpleDom()
    const container = dom.createElement('div')
    const editor = new InkivayaEditor()
    editor.mount(container, '# Title\n\nBody\n', { factory: dom, viewportHeight: 600 })

    // Simulate a prior human edit timestamp
    editor.insertTextInBlock(2, 0, 'X')
    const humanInputAt = editor.getLastUserInputAt()
    expect(humanInputAt).toBeGreaterThan(0)

    editor.selectAll()
    editor.insertTextAtSelection('# Title\n\nAI replaced\n', {
      isolate: true,
      origin: 'ai-bridge',
      undoGroupId: 'ai:req-42',
      undoLabel: 'AI: replace_section',
      timestampMs: humanInputAt + 99_999
    })

    expect(editor.getLastUndoMetadata()).toEqual({
      origin: 'ai-bridge',
      undoGroupId: 'ai:req-42',
      undoLabel: 'AI: replace_section',
      isolated: true
    })
    // Non-user origin must NOT overwrite lastUserInputAt
    expect(editor.getLastUserInputAt()).toBe(humanInputAt)

    editor.destroy()
  })
})
