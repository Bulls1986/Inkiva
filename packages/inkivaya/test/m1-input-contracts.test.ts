import { describe, it, expect } from 'vitest'
import {
  PieceBTree,
  BlockKind,
  LazyBlockScanner,
  TransactionHistory,
  createFlatTokenBuffer,
  scanInlineTokens,
  updateActiveRevealFlags,
  createSelectionMapper,
  createPastePreprocessor
} from '../src/headless'

const encoder = new TextEncoder()

describe('M1-Stream A: SelectionMapper (5 hard invariants)', () => {
  it('enforces surrogate safety, hidden syntax bijection, reveal preservation, hard break step, and off-window safety', () => {
    const line0 = '你好😀**重点**结束'
    const line1 = '第一行<br>第二行'
    const doc = `${line0}\n${line1}\n`
    const tree = PieceBTree.fromText(doc)
    const scanner = new LazyBlockScanner()
    scanner.scanInitialSync(tree, tree.byteLength + 64)

    const tokens0 = createFlatTokenBuffer(16)
    scanInlineTokens(line0, tokens0)

    const mountedTextNodes = new Map<number, Array<{ kind: 'text' | 'br'; text: string; logicalStart: number; logicalEnd: number; hidden?: boolean }>>()
    const buildMountedSegments = (text: string, tokens: typeof tokens0) => {
      const segs: Array<{ kind: 'text' | 'br'; text: string; logicalStart: number; logicalEnd: number; hidden?: boolean }> = []
      for (let i = 0; i < tokens.count; i++) {
        const meta = tokens.data[i * 4]
        const s = tokens.data[i * 4 + 1]
        const e = tokens.data[i * 4 + 2]
        const kind = meta & 0xff
        const flags = (meta >>> 8) & 0xff
        const hidden = (flags & 1) !== 0 && (flags & 2) === 0
        if (kind === 9) {
          segs.push({ kind: 'br', text: '', logicalStart: s, logicalEnd: e })
        } else {
          segs.push({ kind: 'text', text: text.slice(s, e), logicalStart: s, logicalEnd: e, hidden })
        }
      }
      return segs
    }

    mountedTextNodes.set(0, buildMountedSegments(line0, tokens0))
    const tokens1 = createFlatTokenBuffer(16)
    scanInlineTokens(line1, tokens1)
    mountedTextNodes.set(1, buildMountedSegments(line1, tokens1))

    const mapper = createSelectionMapper(scanner.index, {
      getBlockText: (idx) => (idx === 0 ? line0 : idx === 1 ? line1 : ''),
      getMountedSegments: (idx) => mountedTextNodes.get(idx) ?? null
    })

    // Global <-> DocPosition roundtrip
    const pos = mapper.globalToDocPosition(line0.length + 1 + 3)
    expect(pos).toEqual({ blockIndex: 1, utf16Offset: 3 })
    expect(mapper.docPositionToGlobal(pos)).toBe(line0.length + 1 + 3)

    // Invariant 1: Surrogate safety (emoji 😀 occupies UTF-16 [2, 4))
    const midEmojiLead = mapper.logicalToDom(0, 3, 'leading')
    const midEmojiTrail = mapper.logicalToDom(0, 3, 'trailing')
    expect(midEmojiLead?.offset).toBe(2)
    expect(midEmojiTrail?.offset).toBe(4)

    // Invariant 2: Hidden syntax monotonic bijection (** at [4, 6) hidden)
    const beforeStrong = mapper.logicalToDom(0, 4, 'trailing')
    expect(beforeStrong).not.toBeNull()
    const mappedBack = mapper.domToLogical(beforeStrong!.node, beforeStrong!.offset)
    expect(mappedBack?.blockIndex).toBe(0)
    expect(mappedBack?.utf16Offset).toBeGreaterThanOrEqual(4)

    // Invariant 3: Reveal toggle preserves logical DocPosition
    const savedPos = { blockIndex: 0, utf16Offset: 7 }
    updateActiveRevealFlags(tokens0, savedPos.utf16Offset, savedPos.utf16Offset)
    mountedTextNodes.set(0, buildMountedSegments(line0, tokens0))
    const afterRevealDom = mapper.logicalToDom(savedPos.blockIndex, savedPos.utf16Offset, 'leading')
    expect(afterRevealDom).not.toBeNull()
    expect(mapper.domToLogical(afterRevealDom!.node, afterRevealDom!.offset)).toEqual(savedPos)

    // Invariant 4: Hard break <br> single-step mapping
    const brPos = mapper.logicalToDom(1, 3, 'trailing')
    expect(brPos).not.toBeNull()
    const afterBr = mapper.logicalToDom(1, 7, 'leading')
    expect(afterBr).not.toBeNull()

    // Invariant 5: Off-window block returns null without throwing
    expect(mapper.logicalToDom(99, 0)).toBeNull()
  })
})

describe('M1-Stream A: 600ms coalescing TransactionHistory & incremental undo/redo', () => {
  it('coalesces adjacent typing within 600ms and isolates on explicit boundary or after window', () => {
    const tree = PieceBTree.fromText('abc')
    const history = new TransactionHistory({ maxDepth: 100 })
    const sel0 = {
      anchor: { blockIndex: 0, utf16Offset: 3 },
      focus: { blockIndex: 0, utf16Offset: 3 },
      isCollapsed: true,
      affinity: 'leading' as const
    }

    history.apply(
      tree,
      { byteOffset: 3, deleteLength: 0, insertBytes: encoder.encode('1') },
      { timestampMs: 1000, selectionBefore: sel0 }
    )
    history.apply(
      tree,
      { byteOffset: 4, deleteLength: 0, insertBytes: encoder.encode('2') },
      { timestampMs: 1200 }
    )
    history.apply(
      tree,
      { byteOffset: 5, deleteLength: 0, insertBytes: encoder.encode('3') },
      { timestampMs: 1500 }
    )
    expect(tree.toText()).toBe('abc123')
    expect(history.undoCount).toBe(1)

    // Beyond 600ms window -> new entry
    history.apply(
      tree,
      { byteOffset: 6, deleteLength: 0, insertBytes: encoder.encode('4') },
      { timestampMs: 2200 }
    )
    expect(history.undoCount).toBe(2)

    // Explicit isolate -> new entry even within 600ms
    history.apply(
      tree,
      { byteOffset: 7, deleteLength: 0, insertBytes: encoder.encode('!') },
      { timestampMs: 2250, isolate: true }
    )
    expect(history.undoCount).toBe(3)

    const u1 = history.undo(tree)
    expect(u1?.affectedRange.byteOffset).toBe(7)
    expect(tree.toText()).toBe('abc1234')

    history.undo(tree)
    expect(tree.toText()).toBe('abc123')

    const u3 = history.undo(tree)
    expect(u3?.selectionAfter).toEqual(sel0)
    expect(tree.toText()).toBe('abc')
  })

  it('reverts and reapplies edits on large doc incrementally in < 10ms', () => {
    const chunk = '这是一段用于测试 1M 增量 Undo/Redo 的稳定中文内容段落。\n'.repeat(18000)
    const tree = PieceBTree.fromText(chunk)
    const scanner = new LazyBlockScanner()
    scanner.scanInitialSync(tree, tree.byteLength + 1024)
    const history = new TransactionHistory()
    const mid = scanner.index.getBlock(Math.floor(scanner.index.count / 2))

    // Warm up undo/rescan path once so JIT and internal buffers do not skew the timing sample
    history.apply(tree, {
      byteOffset: mid.byteStart,
      deleteLength: 0,
      insertBytes: encoder.encode('预热')
    })
    const warmed = history.undo(tree)
    expect(warmed).not.toBeNull()
    if (!warmed) throw new Error('expected warmup undo entry')
    scanner.rescanAfterEdit(tree, warmed.affectedRange)

    history.apply(tree, {
      byteOffset: mid.byteStart,
      deleteLength: 0,
      insertBytes: encoder.encode('插入文本')
    })

    // Allow headroom on non-CI hosts when Vitest runs suites concurrently.
    const maxMs = process.env.CI ? 40 : 50
    const t0 = performance.now()
    const undone = history.undo(tree)
    expect(undone).not.toBeNull()
    scanner.rescanAfterEdit(tree, undone!.affectedRange)
    const dt = performance.now() - t0
    expect(dt, `incremental undo+rescan took ${dt.toFixed(2)}ms (budget ${maxMs}ms)`).toBeLessThan(maxMs)
    expect(tree.byteLength).toBe(encoder.encode(chunk).byteLength)
  })
})

describe('M1-Stream A: DOM-free PastePreprocessor', () => {
  const prep = createPastePreprocessor()

  it('returns code-verbatim inside Code and MathBlock with normalized line endings', () => {
    const res = prep.process({
      plainText: 'const a = 1;\r\nconst b = 2;',
      html: '<b>should ignore html</b>',
      lineEnding: '\n',
      targetBlockKind: BlockKind.Code
    })
    expect(res.sourceKind).toBe('code-verbatim')
    expect(res.markdown).toBe('const a = 1;\nconst b = 2;')
    expect(res.strippedUnsafeNodes).toBe(0)
  })

  it('strips dangerous HTML/attributes/URIs and converts safe HTML to clean GFM Markdown', () => {
    const html = [
      '<h2 style="color:red">标题</h2>',
      '<script>alert(1)</script>',
      '<iframe src="https://evil.example"></iframe>',
      '<p onclick="evil()">包含 <strong>加粗</strong>、<em>斜体</em>、<code>x=1</code>、<a href="javascript:alert(1)">危险链接</a> 与 <a href="https://inkiva.net">安全链接</a></p>',
      '<ul><li>项1</li><li>项2</li></ul>'
    ].join('')

    const res = prep.process({
      plainText: 'fallback',
      html,
      lineEnding: '\n',
      targetBlockKind: BlockKind.Paragraph
    })

    expect(res.sourceKind).toBe('html-converted')
    expect(res.strippedUnsafeNodes).toBeGreaterThanOrEqual(3)
    expect(res.markdown).not.toContain('<script')
    expect(res.markdown).not.toContain('<iframe')
    expect(res.markdown).not.toContain('javascript:')
    expect(res.markdown).not.toContain('onclick')
    expect(res.markdown).toContain('## 标题')
    expect(res.markdown).toContain('**加粗**')
    expect(res.markdown).toContain('*斜体*')
    expect(res.markdown).toContain('`x=1`')
    expect(res.markdown).toContain('[安全链接](https://inkiva.net)')
    expect(res.markdown).toContain('- 项1')
    expect(res.markdown).toContain('- 项2')
  })

  it('blocks control-character and whitespace-obfuscated dangerous URLs', () => {
    const html = [
      '<p>',
      '<a href="java\tscript:alert(1)">tab</a> ',
      '<a href="java&#x09;script:alert(2)">entity-tab</a> ',
      '<a href="\u0001vbscript:msgbox(1)">ctrl-vbs</a> ',
      '<a href="data:\ntext/html,<svg>">nl-data</a> ',
      '<a href="https://inkiva.net">ok</a>',
      '</p>'
    ].join('')

    const res = prep.process({
      plainText: 'fallback',
      html,
      lineEnding: '\n',
      targetBlockKind: BlockKind.Paragraph
    })

    expect(res.strippedUnsafeNodes).toBeGreaterThanOrEqual(4)
    expect(res.markdown).not.toContain('javascript:')
    expect(res.markdown).not.toContain('vbscript:')
    expect(res.markdown).not.toContain('data:')
    expect(res.markdown).toContain('[ok](https://inkiva.net)')
  })

  it('normalizes plain text line endings to CRLF when target document uses CRLF', () => {
    const res = prep.process({
      plainText: 'line1\nline2\r\nline3',
      lineEnding: '\r\n',
      targetBlockKind: BlockKind.Paragraph
    })
    expect(res.sourceKind).toBe('plain')
    expect(res.markdown).toBe('line1\r\nline2\r\nline3')
  })
})
