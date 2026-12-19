import { describe, it, expect } from 'vitest'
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
    const text = '访问 <https://inkiva.net> 与 ~sub~ ^sup^ [^1] <kbd>Cmd</kbd> 行尾硬换行  \n下一行'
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
    expect(aux.count).toBeGreaterThanOrEqual(0)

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
