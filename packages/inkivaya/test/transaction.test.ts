import { describe, it, expect } from 'vitest'
import { PieceBTree, TransactionHistory } from '../src/index'

const encoder = new TextEncoder()

describe('TransactionHistory (reversible pure-byte undo/redo)', () => {
  it('reverts single and multi-op byte patches bit-for-bit including CRLF and CJK', () => {
    const original = '头部\r\n中间😀内容\r\n尾部\r\n'
    const origBytes = encoder.encode(original)
    const tree = PieceBTree.fromBytes(origBytes)
    const history = new TransactionHistory({ maxDepth: 100 })

    const p1 = encoder.encode('头部\r\n').byteLength
    const delLen = encoder.encode('中间😀').byteLength
    const res1 = history.apply(tree, {
      byteOffset: p1,
      deleteLength: delLen,
      insertBytes: encoder.encode('替换🚀')
    })

    expect(history.canUndo).toBe(true)
    expect(history.canRedo).toBe(false)
    expect(res1.inverse[0].insertBytes).toEqual(encoder.encode('中间😀'))
    expect(tree.toText()).toBe('头部\r\n替换🚀内容\r\n尾部\r\n')

    // Multi-op atomic patch (in ascending order)
    history.apply(tree, [
      { byteOffset: 0, deleteLength: encoder.encode('头部').byteLength, insertBytes: encoder.encode('H') },
      { byteOffset: tree.byteLength - 2, deleteLength: 2, insertBytes: encoder.encode('\n!') }
    ])
    expect(tree.toText()).toBe('H\r\n替换🚀内容\r\n尾部\n!')

    // Undo multi-op
    history.undo(tree)
    expect(tree.toText()).toBe('头部\r\n替换🚀内容\r\n尾部\r\n')

    // Undo first patch -> bit-for-bit equal to original bytes
    history.undo(tree)
    expect(tree.toBytes()).toEqual(origBytes)
    expect(history.canUndo).toBe(false)
    expect(history.canRedo).toBe(true)

    // Redo both
    history.redo(tree)
    expect(tree.toText()).toBe('头部\r\n替换🚀内容\r\n尾部\r\n')
    history.redo(tree)
    expect(tree.toText()).toBe('H\r\n替换🚀内容\r\n尾部\n!')
    expect(history.canRedo).toBe(false)
  })

  it('clears redo stack on new branch edit and respects maxDepth', () => {
    const tree = PieceBTree.fromText('0')
    const history = new TransactionHistory({ maxDepth: 3 })

    for (let i = 1; i <= 5; i++) {
      history.apply(tree, {
        byteOffset: tree.byteLength,
        deleteLength: 0,
        insertBytes: encoder.encode(String(i))
      })
    }
    expect(tree.toText()).toBe('012345')
    expect(history.undoCount).toBe(3)

    history.undo(tree)
    expect(tree.toText()).toBe('01234')
    expect(history.canRedo).toBe(true)

    history.apply(tree, {
      byteOffset: tree.byteLength,
      deleteLength: 0,
      insertBytes: encoder.encode('X')
    })
    expect(history.canRedo).toBe(false)
    expect(tree.toText()).toBe('01234X')
  })
})
