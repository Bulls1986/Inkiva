import { describe, it, expect, vi } from 'vitest'
import {
  PieceBTree,
  BlockIndexTree,
  BlockKind,
  BlockFlag,
  LazyBlockScanner,
  TOKEN_STRIDE,
  TokenKind,
  TokenFlag,
  createFlatTokenBuffer,
  createBlockAuxTable,
  FlatTokenSlabPool,
  unpackTokenKind,
  unpackTokenFlags,
  scanInlineTokens,
  scanCodeLineTokens,
  updateActiveRevealFlags,
  LinkRefRegistry,
  FootnoteRegistry
} from '../src/headless'

describe('M1-Stream A: Extended BlockKind / BlockFlag & incremental rescan', () => {
  it('classifies all M1 block kinds including Setext, TaskList, Callout, Frontmatter, FootnoteDef, HtmlBlock, MathBlock, IndentedCode', () => {
    const doc = [
      '---',
      'title: Inkivaya M1',
      '---',
      '',
      'Setext 标题',
      '===========',
      '',
      '- [x] 已完成任务',
      '- [ ] 未完成任务',
      '1. 有序列表项',
      '',
      '> [!WARNING]',
      '> 注意风险',
      '',
      '> > 二级嵌套引用',
      '',
      '$$',
      'E = mc^2',
      '$$',
      '',
      '    indented code()',
      '',
      '[^fn1]: 脚注说明内容',
      '',
      '<div class="raw">html block</div>',
      ''
    ].join('\n')

    const tree = PieceBTree.fromText(doc)
    const scanner = new LazyBlockScanner()
    const progress = scanner.scanInitialSync(tree, doc.length * 4)
    expect(progress.complete).toBe(true)

    const blocks = []
    for (let i = 0; i < scanner.index.count; i++) {
      blocks.push(scanner.index.getBlock(i))
    }

    expect(blocks.some((b) => b.kind === BlockKind.Frontmatter)).toBe(true)
    expect(blocks.some((b) => b.kind === BlockKind.Heading && (b.flags & BlockFlag.SetextHeading) !== 0)).toBe(true)
    expect(
      blocks.some(
        (b) =>
          b.kind === BlockKind.ListItem &&
          (b.flags & BlockFlag.TaskList) !== 0 &&
          (b.flags & BlockFlag.TaskChecked) !== 0
      )
    ).toBe(true)
    expect(
      blocks.some(
        (b) =>
          b.kind === BlockKind.ListItem &&
          (b.flags & BlockFlag.TaskList) !== 0 &&
          (b.flags & BlockFlag.TaskChecked) === 0
      )
    ).toBe(true)
    expect(blocks.some((b) => b.kind === BlockKind.ListItem && (b.flags & BlockFlag.OrderedList) !== 0)).toBe(true)
    expect(blocks.some((b) => b.kind === BlockKind.Callout)).toBe(true)
    expect(blocks.some((b) => b.kind === BlockKind.BlockQuote && b.quoteDepth >= 2)).toBe(true)
    expect(blocks.some((b) => b.kind === BlockKind.MathBlock)).toBe(true)
    expect(blocks.some((b) => b.kind === BlockKind.Code && (b.flags & BlockFlag.IndentedCode) !== 0)).toBe(true)
    expect(blocks.some((b) => b.kind === BlockKind.FootnoteDef)).toBe(true)
    expect(blocks.some((b) => b.kind === BlockKind.HtmlBlock)).toBe(true)
  })

  it('stops incremental rescan early on state convergence and keeps untouched bytes identical (0 Git drift)', () => {
    const lines: string[] = []
    for (let i = 0; i < 400; i++) {
      lines.push(`第 ${i} 行普通中文段落内容，保持稳定不变。`)
    }
    const original = lines.join('\n') + '\n'
    const tree = PieceBTree.fromText(original)
    const scanner = new LazyBlockScanner()
    scanner.scanInitialSync(tree, tree.byteLength + 1024)
    expect(scanner.index.count).toBeGreaterThanOrEqual(400)

    const targetIdx = 200
    const target = scanner.index.getBlock(targetIdx)
    const insertBytes = new TextEncoder().encode('插入')
    const beforeSlice = tree.readSlice(0, target.byteStart)
    const afterSliceBeforeEdit = tree.readSlice(target.byteEnd, tree.byteLength)

    tree.replaceBytes(target.byteStart, 0, insertBytes)
    const stats = scanner.rescanAfterEdit(tree, {
      byteOffset: target.byteStart,
      deleteLength: 0,
      insertBytes
    })

    expect(stats.rescannedBlocks).toBeLessThanOrEqual(4)
    expect(stats.convergedEarly).toBe(true)
    // Untouched prefix and suffix bytes remain bit-for-bit identical (0 Git drift)
    expect(tree.readSlice(0, target.byteStart)).toEqual(beforeSlice)
    expect(tree.readSlice(target.byteEnd + insertBytes.byteLength, tree.byteLength)).toEqual(afterSliceBeforeEdit)
  })

  it('keeps O(1) lazy gap and avoids _entryStates reallocation on consecutive 1-to-1 same-block edits', () => {
    const lines: string[] = []
    for (let i = 0; i < 2000; i++) {
      lines.push(`第 ${i} 行稳定段落内容，用于验证 1-to-1 热路径延迟偏移。`)
    }
    const doc = lines.join('\n') + '\n'
    const tree = PieceBTree.fromText(doc)
    const scanner = new LazyBlockScanner()
    scanner.scanInitialSync(tree, tree.byteLength + 1024)
    expect(scanner.index.count).toBeGreaterThanOrEqual(2000)

    const targetIdx = 1000
    const initialBlock = scanner.index.getBlock(targetIdx)
    const initialTail = scanner.index.getBlock(1999)
    const flushSpy = vi.spyOn(scanner.index, 'flushGap')
    const statesRefBefore = (scanner as unknown as { _entryStates: Uint32Array })._entryStates

    let cursorByte = initialBlock.byteStart
    const chBytes = new TextEncoder().encode('字')
    const edits = 50
    for (let e = 0; e < edits; e++) {
      tree.replaceBytes(cursorByte, 0, chBytes)
      const stats = scanner.rescanAfterEdit(tree, {
        byteOffset: cursorByte,
        deleteLength: 0,
        insertBytes: chBytes
      })
      expect(stats.rescannedBlocks).toBe(1)
      expect(stats.convergedEarly).toBe(true)
      cursorByte += chBytes.byteLength
    }

    // Must never flush tail gap or reallocate _entryStates during consecutive 1-to-1 same-block edits
    expect(flushSpy).not.toHaveBeenCalled()
    expect((scanner as unknown as { _entryStates: Uint32Array })._entryStates).toBe(statesRefBefore)

    // Effective tail offsets remain exact through the lazy gap
    const tailAfter = scanner.index.getBlock(1999)
    expect(tailAfter.byteStart).toBe(initialTail.byteStart + edits * chBytes.byteLength)
    expect(tailAfter.utf16Start).toBe(initialTail.utf16Start + edits)

    // Switching to another block flushes once and preserves exact offsets
    const otherBlock = scanner.index.getBlock(100)
    tree.replaceBytes(otherBlock.byteStart, 0, chBytes)
    const otherStats = scanner.rescanAfterEdit(tree, {
      byteOffset: otherBlock.byteStart,
      deleteLength: 0,
      insertBytes: chBytes
    })
    expect(otherStats.rescannedBlocks).toBe(1)
    expect(otherStats.convergedEarly).toBe(true)
    expect(flushSpy).toHaveBeenCalledTimes(1)
    const tailFinal = scanner.index.getBlock(1999)
    expect(tailFinal.byteStart).toBe(initialTail.byteStart + (edits + 1) * chBytes.byteLength)
    expect(tailFinal.utf16Start).toBe(initialTail.utf16Start + edits + 1)
  })

  it('collects LinkRefRegistry and FootnoteRegistry lazily without mutating source bytes', () => {
    const doc = [
      '请参考 [文档][doc] 与脚注[^a]。',
      '',
      '[doc]: https://www.inkiva.net "Inkiva Docs"',
      '[^a]: 这是脚注定义。'
    ].join('\n')
    const tree = PieceBTree.fromText(doc)
    const linkRefs = new LinkRefRegistry()
    const footnotes = new FootnoteRegistry()
    const scanner = new LazyBlockScanner(new BlockIndexTree(32), { linkRefs, footnotes })
    scanner.scanInitialSync(tree, tree.byteLength + 128)

    expect(linkRefs.get('DOC')?.url).toBe('https://www.inkiva.net')
    expect(linkRefs.get('doc')?.title).toBe('Inkiva Docs')
    expect(footnotes.has('a')).toBe(true)
    expect(tree.toText()).toBe(doc)
  })
})

describe('M1-Stream A: Extended FlatTokens, BlockAuxTable, SlabPool, ActiveReveal', () => {
  it('supports extended inline token kinds, aux spans, slab reuse, and code line lexical highlighting', () => {
    const text = '访问 <https://inkiva.net> 与 [Inkiva](https://inkiva.net "Docs") 以及 ~sub~ ^sup^ [^1] <kbd>Cmd</kbd> 行尾硬换行  \n下一行'
    const pool = new FlatTokenSlabPool(4)
    const buf = pool.acquire(1)
    const aux = createBlockAuxTable(8)
    scanInlineTokens(text, buf, { aux })

    const kinds: TokenKind[] = []
    for (let i = 0; i < buf.count; i++) {
      kinds.push(unpackTokenKind(buf.data[i * TOKEN_STRIDE]))
    }
    expect(kinds).toContain(TokenKind.Autolink)
    expect(kinds).toContain(TokenKind.Sub)
    expect(kinds).toContain(TokenKind.Sup)
    expect(kinds).toContain(TokenKind.FootnoteRef)
    expect(kinds).toContain(TokenKind.HtmlInline)
    expect(kinds).toContain(TokenKind.HardBreak)
    expect(kinds).toContain(TokenKind.Link)
    expect(aux.count).toBe(1)
    expect(text.slice(aux.spans[0], aux.spans[1])).toBe('https://inkiva.net')
    expect(text.slice(aux.spans[2], aux.spans[3])).toBe('Docs')

    const bufAgain = pool.acquire(1)
    expect(bufAgain).toBe(buf)
    pool.release(1)

    const codeBuf = createFlatTokenBuffer(16)
    scanCodeLineTokens('const x = 42 // comment "str"', 'ts', codeBuf)
    const codeKinds: TokenKind[] = []
    for (let i = 0; i < codeBuf.count; i++) {
      codeKinds.push(unpackTokenKind(codeBuf.data[i * TOKEN_STRIDE]))
    }
    expect(codeKinds).toContain(TokenKind.HighlightToken)
    expect(codeBuf.count).toBeGreaterThanOrEqual(4)
  })

  it('scans 4,000-char pathological unclosed *, _, `, ~~, and [ inputs linearly in < 2ms', () => {
    const cases: Array<{ name: string; text: string }> = [
      { name: 'unclosed ****', text: '**** '.repeat(800).slice(0, 4000) },
      { name: 'unclosed ____', text: '____ '.repeat(800).slice(0, 4000) },
      { name: 'unclosed ~~~', text: '~~~ '.repeat(1000).slice(0, 4000) },
      {
        name: 'unclosed distinct backtick runs',
        text: (() => {
          let s = ''
          let k = 1
          while (s.length + k + 1 <= 4000) {
            s += '`'.repeat(k) + ' '
            k++
          }
          return s.padEnd(4000, 'a')
        })()
      },
      { name: 'unclosed [ with failed link dest', text: '[a'.repeat(1000) + '](' + 'x'.repeat(1998) }
    ]

    const buf = createFlatTokenBuffer(512)
    // Warm up JIT and grow reusable buffer across all pathological paths before timing
    for (const c of cases) {
      scanInlineTokens(c.text, buf)
    }

    const maxMs = process.env.CI ? 15 : 2
    for (const c of cases) {
      expect(c.text.length).toBe(4000)
      const t0 = performance.now()
      scanInlineTokens(c.text, buf)
      const dt = performance.now() - t0
      expect(dt, `${c.name} took ${dt.toFixed(2)}ms (budget ${maxMs}ms)`).toBeLessThan(maxMs)
      expect(buf.count).toBeGreaterThan(0)
    }
  })

  it('flips TokenFlag.ActiveReveal in-place when cursor enters/leaves inline syntax scope', () => {
    const text = '普通 **加粗文本** 结尾'
    const buf = createFlatTokenBuffer(16)
    scanInlineTokens(text, buf)

    // Cursor inside bold text (offset 6)
    const changed1 = updateActiveRevealFlags(buf, 6, 6)
    expect(changed1).toBe(true)

    const revealedMarks: boolean[] = []
    for (let i = 0; i < buf.count; i++) {
      const meta = buf.data[i * TOKEN_STRIDE]
      if (unpackTokenKind(meta) === TokenKind.SyntaxMark) {
        revealedMarks.push((unpackTokenFlags(meta) & TokenFlag.ActiveReveal) !== 0)
      }
    }
    expect(revealedMarks).toEqual([true, true])

    // Same cursor position -> no change (skip DOM patch)
    expect(updateActiveRevealFlags(buf, 6, 6)).toBe(false)

    // Cursor outside bold text (offset 0) -> hides again
    expect(updateActiveRevealFlags(buf, 0, 0)).toBe(true)
    for (let i = 0; i < buf.count; i++) {
      const meta = buf.data[i * TOKEN_STRIDE]
      if (unpackTokenKind(meta) === TokenKind.SyntaxMark) {
        expect((unpackTokenFlags(meta) & TokenFlag.ActiveReveal) !== 0).toBe(false)
      }
    }
  })
})
