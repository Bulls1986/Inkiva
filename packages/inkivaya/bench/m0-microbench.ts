import {
  PieceBTree,
  LazyBlockScanner,
  DEFAULT_INITIAL_SCAN_BYTES,
  ContiguousBufferSearch,
  captureSnapshot,
  createFlatTokenBuffer,
  scanInlineTokens,
  rescanInlineRegion,
  createViewportDomPool,
  patchPlainTextInPlace,
  patchBlockTokens,
  type DomElementLike,
  type DomFactoryLike,
  type DomTextLike
} from '../src/index'

const encoder = new TextEncoder()

function percentile(sorted: number[], p: number): number {
  if (sorted.length === 0) return 0
  const idx = Math.min(sorted.length - 1, Math.max(0, Math.ceil((p / 100) * sorted.length) - 1))
  return sorted[idx]
}

function summarize(label: string, samples: number[], target?: string): void {
  const s = [...samples].sort((a, b) => a - b)
  const p50 = percentile(s, 50)
  const p95 = percentile(s, 95)
  const p99 = percentile(s, 99)
  const max = s[s.length - 1]
  console.log(
    `${label.padEnd(40)} p50=${p50.toFixed(4)}ms  p95=${p95.toFixed(4)}ms  p99=${p99.toFixed(4)}ms  max=${max.toFixed(4)}ms` +
      (target ? `  | target: ${target}` : '')
  )
}

function makeRichCjkParagraph(targetChars = 4000): string {
  const unit =
    '这是一段用于极限性能压测的 **加粗重点** 与 *斜体强调* 以及 `const x = 42` 还有 [Inkiva 官网](https://www.inkiva.net) 与公式 $E=mc^2$ 的中文混排内容，含未闭合 * 与 ` 测试零回溯。'
  let out = ''
  while (out.length < targetChars) out += unit
  return out.slice(0, targetChars)
}

function buildFixture(targetBytes: number): { bytes: Uint8Array; text: string; richPara: string } {
  const richPara = makeRichCjkParagraph(4000)
  const parts: string[] = ['# Inkivaya 大文档基准\n\n', richPara, '\n\n']
  let size = encoder.encode(parts.join('')).byteLength
  let sec = 1
  const para = '日常 Markdown 正文段落，包含中英文混排、列表、引用与代码块示例内容用于模拟真实知识库文档。\n\n'
  const paraBytes = encoder.encode(para).byteLength
  while (size < targetBytes - 200) {
    if (sec % 8 === 0) {
      const h = `## 第 ${sec} 节 性能与架构\n\n`
      parts.push(h)
      size += encoder.encode(h).byteLength
    }
    if (sec % 15 === 0) {
      const code = '```ts\nexport function tick(v: number): number { return v + 1 }\n```\n\n'
      parts.push(code)
      size += encoder.encode(code).byteLength
    }
    parts.push(para)
    size += paraBytes
    sec++
  }
  const needle = '\n## 末尾检索锚点\n唯一检索关键字_INKIVAYA_NEEDLE_TARGET。\n'
  parts.push(needle)
  const text = parts.join('')
  return { bytes: encoder.encode(text), text, richPara }
}

function createBenchMockDom(): DomFactoryLike {
  class T implements DomTextLike {
    data: string
    constructor(t: string) {
      this.data = t
    }

    get length() {
      return this.data.length
    }

    replaceData(offset: number, count: number, data: string) {
      this.data = this.data.slice(0, offset) + data + this.data.slice(offset + count)
    }
  }
  class E implements DomElementLike {
    readonly tagName: string
    private children: Array<DomTextLike | DomElementLike> = []
    private attrs = new Map<string, string>()
    constructor(tag: string) {
      this.tagName = tag
    }

    get textContent() {
      return this.children.map((c) => ('data' in c ? c.data : (c.textContent ?? ''))).join('')
    }

    set textContent(v: string | null) {
      this.children = v ? [new T(v)] : []
    }

    get firstChild() {
      return this.children[0] ?? null
    }

    get childNodes() {
      return this.children
    }

    setAttribute(k: string, v: string) {
      this.attrs.set(k, v)
    }

    getAttribute(k: string) {
      return this.attrs.get(k) ?? null
    }

    removeAttribute(k: string) {
      this.attrs.delete(k)
    }

    appendChild<X extends DomTextLike | DomElementLike>(c: X): X {
      this.children.push(c)
      return c
    }

    insertBefore<X extends DomTextLike | DomElementLike>(n: X, ref: DomTextLike | DomElementLike | null): X {
      const i = ref ? this.children.indexOf(ref) : -1
      if (i >= 0) this.children.splice(i, 0, n)
      else this.children.push(n)
      return n
    }

    removeChild<X extends DomTextLike | DomElementLike>(c: X): X {
      const i = this.children.indexOf(c)
      if (i >= 0) this.children.splice(i, 1)
      return c
    }
  }
  return {
    createElement: (tag) => new E(tag),
    createTextNode: (t) => new T(t)
  }
}

function runBench(label: string, targetBytes: number): void {
  const { bytes, richPara } = buildFixture(targetBytes)
  console.log(`\n=== ${label} (actual ${(bytes.byteLength / 1024).toFixed(1)} KB) ===`)

  // Warmup
  for (let w = 0; w < 5; w++) {
    const wt = PieceBTree.fromBytes(bytes)
    const ws = new LazyBlockScanner()
    ws.scanInitialSync(wt, DEFAULT_INITIAL_SCAN_BYTES)
    const wsnap = captureSnapshot(wt)
    wsnap.release()
  }

  // 1. Cold open: fromBytes + 48KB sync scan
  const coldSamples: number[] = []
  const scanOnlySamples: number[] = []
  for (let i = 0; i < 40; i++) {
    const t0 = performance.now()
    const t = PieceBTree.fromBytes(bytes)
    const t1 = performance.now()
    const scanner = new LazyBlockScanner()
    scanner.scanInitialSync(t, DEFAULT_INITIAL_SCAN_BYTES)
    const t2 = performance.now()
    coldSamples.push(t2 - t0)
    scanOnlySamples.push(t2 - t1)
  }
  summarize('G2a Cold open (fromBytes + 48KB)', coldSamples, 'p95 <= 20ms, max <= 35ms')
  summarize('    48KB sync scan only', scanOnlySamples)

  // Build steady-state tree & complete index for memory/search/switch tests
  const tree = PieceBTree.fromBytes(bytes)
  const scanner = new LazyBlockScanner()
  scanner.scanInitialSync(tree, DEFAULT_INITIAL_SCAN_BYTES)
  while (!scanner.progress.complete) {
    scanner.scanTailSlice(tree, 50, 256 * 1024)
  }
  const idxSnap = scanner.index.snapshot(tree.version, scanner.progress.scannedBytes, true)
  console.log(
    `    Full index: ${idxSnap.count} blocks, cold index snapshot = ${(idxSnap.estimatedBytes / 1024).toFixed(1)} KB (target < 2048 KB)`
  )

  // 2. Single-char sequential typing (coalesced PieceBTree + O(1) BlockIndex delta + Text.replaceData)
  const dom = createBenchMockDom()
  const pool = createViewportDomPool(dom)
  const typingSlot = pool.acquire('paragraph', 1, 0)
  let currentLine = '这是一行普通中文编辑正文。'
  patchPlainTextInPlace(typingSlot, '', currentLine, dom)
  const typePosBase = tree.utf16Length
  const typeSamples: number[] = []
  for (let i = 0; i < 200; i++) {
    const ch = i % 2 === 0 ? '字' : 'a'
    const nextLine = currentLine + ch
    const t0 = performance.now()
    tree.insertText(typePosBase + i, ch)
    scanner.index.applyEditDelta(idxSnap.count - 1, ch === '字' ? 3 : 1, 1)
    patchPlainTextInPlace(typingSlot, currentLine, nextLine, dom)
    const t1 = performance.now()
    typeSamples.push(t1 - t0)
    currentLine = nextLine
  }
  summarize('G1 Single-char typing (seq)', typeSamples, 'p50<=0.5, p95<=1.5, p99<=2.5ms')

  // 3. 4,000-char rich CJK paragraph local edit (PieceBTree + rescanInlineRegion + patchBlockTokens)
  const richSlot = pool.acquire('paragraph', 2, 1)
  const prevTokens = scanInlineTokens(richPara, createFlatTokenBuffer(512))
  const emptyTokens = createFlatTokenBuffer(4)
  patchBlockTokens(richSlot, '', richPara, emptyTokens, prevTokens, dom)
  const nextTokens = { data: prevTokens.data.slice(), count: prevTokens.count }
  let prevRich = richPara
  const richEditSamples: number[] = []
  const richEditPos = 2000 // middle of 4,000-char rich CJK paragraph
  for (let i = 0; i < 120; i++) {
    const ins = '新'
    const nextRich = prevRich.slice(0, richEditPos + i) + ins + prevRich.slice(richEditPos + i)
    const savedPrev = { data: nextTokens.data.slice(), count: nextTokens.count }
    const t0 = performance.now()
    tree.insertText(20 + richEditPos + i, ins)
    rescanInlineRegion(prevRich, nextRich, richEditPos + i, richEditPos + i, richEditPos + i + 1, nextTokens)
    patchBlockTokens(richSlot, prevRich, nextRich, savedPrev, nextTokens, dom)
    const t1 = performance.now()
    richEditSamples.push(t1 - t0)
    prevRich = nextRich
  }
  summarize('G1 4K rich CJK local edit', richEditSamples, 'p50<=0.5, p95<=1.5, p99<=2.5ms')

  // 3b. 4,000-char rich CJK paragraph WORST-CASE delimiter edit (forces full O(N) linear rescan)
  const delimSamples: number[] = []
  const delimBuf = createFlatTokenBuffer(512)
  for (let i = 0; i < 60; i++) {
    const ins = i % 2 === 0 ? '*' : 'x'
    const nextDelim = richPara.slice(0, 2000) + ins + richPara.slice(2000)
    const t0 = performance.now()
    rescanInlineRegion(richPara, nextDelim, 2000, 2000, 2001, delimBuf)
    const t1 = performance.now()
    delimSamples.push(t1 - t0)
  }
  summarize('G1 4K rich CJK delim fallback', delimSamples, 'p95 <= 1.5ms')

  // 3c. Non-coalescing random-offset single-char inserts (true B-tree path split/copy)
  const randTree = PieceBTree.fromBytes(bytes)
  const randInsertSamples: number[] = []
  let seed = 0x9e3779b9
  for (let i = 0; i < 120; i++) {
    seed = (seed * 1664525 + 1013904223) >>> 0
    const off = seed % randTree.byteLength
    // Ensure valid UTF-8 boundary
    const bufByte = bytes[Math.min(off, bytes.byteLength - 1)]
    const safeOff = (bufByte & 0xc0) === 0x80 ? Math.max(0, off - 2) : off
    const ch = encoder.encode('a')
    const t0 = performance.now()
    randTree.insertBytes(safeOff, ch)
    const t1 = performance.now()
    randInsertSamples.push(t1 - t0)
  }
  summarize('G1 Random-offset insertBytes', randInsertSamples, 'p95 <= 1.5ms')

  // 4. O(1) snapshot handoff
  const snapSamples: number[] = []
  for (let i = 0; i < 100; i++) {
    const t0 = performance.now()
    const snap = captureSnapshot(tree)
    const t1 = performance.now()
    snapSamples.push(t1 - t0)
    snap.release()
  }
  summarize('G3 O(1) snapshot handoff', snapSamples, 'p95 <= 2ms')

  // 5. Contiguous buffer search (first hit near top + tail worst-case)
  const searchEngine = new ContiguousBufferSearch()
  const sSnap = captureSnapshot(tree)
  const searchTopSamples: number[] = []
  const searchTailSamples: number[] = []
  for (let i = 0; i < 40; i++) {
    const t0 = performance.now()
    const hitsTop = searchEngine.searchImmediate(sSnap, { query: '加粗重点', maxHits: 1 })
    const t1 = performance.now()
    if (hitsTop.length === 0) throw new Error('Expected top hit')
    searchTopSamples.push(t1 - t0)

    const t2 = performance.now()
    const hitsTail = searchEngine.searchImmediate(sSnap, { query: 'INKIVAYA_NEEDLE_TARGET', maxHits: 1 })
    const t3 = performance.now()
    if (hitsTail.length === 0) throw new Error('Expected tail hit')
    searchTailSamples.push(t3 - t2)
  }
  sSnap.release()
  summarize('G7 Buffer search (first-screen)', searchTopSamples, 'p95 <= 8ms')
  summarize('G7 Buffer search (full-doc tail)', searchTailSamples, 'p95 <= 8ms')

  // 6. Cold-switch 8-Tab viewport pool reuse (25 visible blocks)
  const switchSamples: number[] = []
  for (let i = 0; i < 40; i++) {
    const t0 = performance.now()
    pool.releaseAll()
    const firstVisible = scanner.index.findBlockAtY(i * 120)
    for (let k = 0; k < 25; k++) {
      const slot = pool.acquire('paragraph', 5000 + k, firstVisible + k)
      slot.rootEl.setAttribute('data-block-index', String(firstVisible + k))
    }
    const t1 = performance.now()
    switchSamples.push(t1 - t0)
  }
  summarize('G2b Tab switch (pool 25 blocks)', switchSamples, 'p95 <= 16ms')
}

runBench('500K Rich CJK Markdown', 500 * 1024)
runBench('1M Rich CJK Markdown', 1024 * 1024)
