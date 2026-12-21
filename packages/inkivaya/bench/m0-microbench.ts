import { resolve } from 'node:path'
import { pathToFileURL } from 'node:url'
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
  type DomTextLike,
  type ImmutableDocumentSnapshot
} from '../src/index'

export interface RawMetricSamples {
  readonly series: Readonly<Record<string, readonly number[]>>
}

export interface MicrobenchOptions {
  readonly silent?: boolean
}

const encoder = new TextEncoder()
const WARMUP_ROUNDS = 5
const COLD_TAB_LIMIT_BYTES = 2 * 1024 * 1024
const TABLE_COUNT = 75

function percentile(sorted: number[], p: number): number {
  if (sorted.length === 0) return 0
  const idx = Math.min(sorted.length - 1, Math.max(0, Math.ceil((p / 100) * sorted.length) - 1))
  return sorted[idx]
}

function summarize(label: string, samples: number[], target: string | undefined, silent: boolean): void {
  if (silent) return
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

function buildDeterministicFixture(targetBytes: number): {
  bytes: Uint8Array
  text: string
  richPara: string
  richParaStart: number
  topQuery: string
  tailQuery: string
} {
  const header = '# Inkivaya 大文档基准\n\n'
  const unit =
    '这是一段用于极限性能压测的 **加粗重点** 与 *斜体强调* 以及 `const x = 42` 还有 [Inkiva 官网](https://www.inkiva.net) 与公式 $E=mc^2$ 的中文混排内容，含未闭合 * 与 ` 测试零回溯。'
  let richPara = ''
  while (richPara.length < 4000) richPara += unit
  richPara = richPara.slice(0, 4000)

  const parts: string[] = [header, richPara, '\n\n']
  let size = encoder.encode(parts.join('')).byteLength

  // Deterministic Markdown tables to mirror rich 500K/1M CJK workloads without host fixtures
  for (let t = 0; t < TABLE_COUNT; t++) {
    const tableBlock =
      `### 基准表格 #${t + 1}\n\n` +
      '| 指标 | 基线 | 目标 | 说明 |\n' +
      '| --- | --- | --- | --- |\n' +
      `| 延迟-${t + 1} | 48.0ms | <=1.5ms | 中文混排段落局部增量更新与零回溯扫描 |\n\n`
    parts.push(tableBlock)
    size += encoder.encode(tableBlock).byteLength
  }

  let paraIndex = 0
  const tailAnchor = '\n\n## 末尾检索锚点\n唯一检索关键字_INKIVAYA_NEEDLE_TARGET。\n'
  const tailBytes = encoder.encode(tailAnchor).byteLength
  while (size < targetBytes - tailBytes) {
    const para =
      `第 ${paraIndex + 1} 段日常 Markdown 正文，包含中英文混排、列表、引用与代码块示例内容用于模拟真实知识库文档。\n\n`
    parts.push(para)
    size += encoder.encode(para).byteLength
    paraIndex++
  }

  parts.push(tailAnchor)
  const text = parts.join('')
  return {
    bytes: encoder.encode(text),
    text,
    richPara,
    richParaStart: header.length,
    topQuery: '加粗重点',
    tailQuery: 'INKIVAYA_NEEDLE_TARGET'
  }
}

interface MockDomStats {
  readonly createElementCalls: number
  readonly createTextNodeCalls: number
}

function createBenchMockDom(): {
  factory: DomFactoryLike
  getStats: () => MockDomStats
} {
  let createElementCalls = 0
  let createTextNodeCalls = 0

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
    factory: {
      createElement: (tag) => {
        createElementCalls++
        return new E(tag)
      },
      createTextNode: (t) => {
        createTextNodeCalls++
        return new T(t)
      }
    },
    getStats: () => ({ createElementCalls, createTextNodeCalls })
  }
}

function readSnapshotBytes(snap: ImmutableDocumentSnapshot): Uint8Array {
  const out = new Uint8Array(snap.byteLength)
  let offset = 0
  for (const chunk of snap.iterateChunks()) {
    out.set(chunk, offset)
    offset += chunk.byteLength
  }
  return out
}

function splitByteParagraphs(bytes: Uint8Array): Array<{ start: number; end: number; slice: Uint8Array }> {
  const paragraphs: Array<{ start: number; end: number; slice: Uint8Array }> = []
  let start = 0
  let i = 0
  while (i < bytes.length - 1) {
    if (bytes[i] === 0x0a && bytes[i + 1] === 0x0a) {
      paragraphs.push({ start, end: i, slice: bytes.subarray(start, i) })
      i += 2
      start = i
    } else {
      i++
    }
  }
  paragraphs.push({ start, end: bytes.length, slice: bytes.subarray(start, bytes.length) })
  return paragraphs
}

function bytesEqual(a: Uint8Array, b: Uint8Array): boolean {
  if (a.byteLength !== b.byteLength) return false
  for (let i = 0; i < a.byteLength; i++) {
    if (a[i] !== b[i]) return false
  }
  return true
}

function measureSaveByteDrift(bytes: Uint8Array): number {
  const driftTree = PieceBTree.fromBytes(bytes)
  const beforeSnap = captureSnapshot(driftTree)
  const beforeBytes = readSnapshotBytes(beforeSnap)
  beforeSnap.release()

  const beforeParagraphs = splitByteParagraphs(beforeBytes)
  const targetIdx = Math.min(Math.floor(beforeParagraphs.length / 2), beforeParagraphs.length - 1)
  const target = beforeParagraphs[targetIdx]
  // Insert ASCII marker at paragraph end (guaranteed UTF-8 boundary, preserves surrounding \n\n)
  driftTree.insertBytes(target.end, encoder.encode(' [L0-DRIFT-CHECK]'))

  const afterSnap = captureSnapshot(driftTree)
  const afterBytes = readSnapshotBytes(afterSnap)
  afterSnap.release()

  const afterParagraphs = splitByteParagraphs(afterBytes)
  let driftCount = Math.abs(beforeParagraphs.length - afterParagraphs.length)
  const sharedLen = Math.min(beforeParagraphs.length, afterParagraphs.length)
  for (let i = 0; i < sharedLen; i++) {
    if (i === targetIdx) {
      // Sanity check: the edited paragraph must actually reflect the edit
      if (bytesEqual(beforeParagraphs[i].slice, afterParagraphs[i].slice)) {
        driftCount += 1
      }
      continue
    }
    if (!bytesEqual(beforeParagraphs[i].slice, afterParagraphs[i].slice)) {
      driftCount += 1
    }
  }
  return driftCount
}

interface FixtureBenchResult {
  coldSamples: number[]
  typingSamples: number[]
  snapSamples: number[]
  searchSamples: number[]
  switchSamples: number[]
  byteDriftCount: number
  coldTabBytes: number
  fullDomRebuildCount: number
}

function runFixtureBench(label: string, targetBytes: number, silent: boolean): FixtureBenchResult {
  const { bytes, richPara, richParaStart, topQuery, tailQuery } = buildDeterministicFixture(targetBytes)

  if (!silent) {
    console.log(
      `\n=== ${label} [SYNTHETIC DETERMINISTIC] (${(bytes.byteLength / 1024).toFixed(1)} KB, maxPara=${richPara.length} chars) ===`
    )
  }

  // Warmup (5 rounds to stabilize JIT before timed sampling)
  for (let w = 0; w < WARMUP_ROUNDS; w++) {
    const wt = PieceBTree.fromBytes(bytes)
    const ws = new LazyBlockScanner()
    ws.scanInitialSync(wt, DEFAULT_INITIAL_SCAN_BYTES)
    captureSnapshot(wt).release()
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
  summarize('G2a Cold open (fromBytes + 48KB)', coldSamples, 'p95 <= 20ms, max <= 35ms', silent)
  summarize('    48KB sync scan only', scanOnlySamples, undefined, silent)

  // Build steady-state tree & complete index
  const tree = PieceBTree.fromBytes(bytes)
  const scanner = new LazyBlockScanner()
  scanner.scanInitialSync(tree, DEFAULT_INITIAL_SCAN_BYTES)
  while (!scanner.progress.complete) {
    scanner.scanTailSlice(tree, 50, 256 * 1024)
  }
  const idxSnap = scanner.index.snapshot(tree.version, scanner.progress.scannedBytes, true)
  const coldTabBytes = idxSnap.estimatedBytes
  if (!silent) {
    console.log(
      `    Full index: ${idxSnap.count} blocks, cold index snapshot = ${(coldTabBytes / 1024).toFixed(1)} KB (target < ${COLD_TAB_LIMIT_BYTES / 1024} KB)`
    )
  }

  // 2. Single-char sequential typing (assert zero new DOM elements created)
  const mockDom = createBenchMockDom()
  const dom = mockDom.factory
  const pool = createViewportDomPool(dom)
  const typingSlot = pool.acquire('paragraph', 1, 0)
  let currentLine = '这是一行普通中文编辑正文。'
  patchPlainTextInPlace(typingSlot, '', currentLine, dom)
  const typePosBase = tree.utf16Length
  const plainElementsBefore = mockDom.getStats().createElementCalls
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
  const plainCreatedElements = mockDom.getStats().createElementCalls - plainElementsBefore
  summarize('G1 Single-char typing (seq)', typeSamples, 'p50<=0.5, p95<=1.5, p99<=2.5ms', silent)

  // 3. Longest rich CJK paragraph local edit (assert zero slot.rootEl replacements)
  const richSlot = pool.acquire('paragraph', 2, 1)
  const initialRichRootEl = richSlot.rootEl
  const prevTokens = scanInlineTokens(richPara, createFlatTokenBuffer(512))
  const emptyTokens = createFlatTokenBuffer(4)
  patchBlockTokens(richSlot, '', richPara, emptyTokens, prevTokens, dom)
  const nextTokens = { data: prevTokens.data.slice(), count: prevTokens.count }
  let prevRich = richPara
  let richRootReplacements = 0
  const richEditSamples: number[] = []
  const midPos = Math.floor(richPara.length / 2)
  for (let i = 0; i < 120; i++) {
    const ins = '新'
    const nextRich = prevRich.slice(0, midPos + i) + ins + prevRich.slice(midPos + i)
    const savedPrev = { data: nextTokens.data.slice(), count: nextTokens.count }
    const t0 = performance.now()
    tree.insertText(Math.min(richParaStart + midPos + i, tree.utf16Length), ins)
    rescanInlineRegion(prevRich, nextRich, midPos + i, midPos + i, midPos + i + 1, nextTokens)
    patchBlockTokens(richSlot, prevRich, nextRich, savedPrev, nextTokens, dom)
    const t1 = performance.now()
    richEditSamples.push(t1 - t0)
    if (richSlot.rootEl !== initialRichRootEl) {
      richRootReplacements += 1
    }
    prevRich = nextRich
  }
  const fullDomRebuildCount = plainCreatedElements + richRootReplacements
  if (!silent) {
    console.log(
      `    Incremental DOM check: plainNewEls=${plainCreatedElements}, richRootReplaced=${richRootReplacements} (target = 0)`
    )
  }
  summarize(`G1 ${richPara.length}-char rich CJK edit`, richEditSamples, 'p50<=0.5, p95<=1.5, p99<=2.5ms', silent)

  // 3b. Delimiter fallback worst case (full linear O(N) scan)
  const delimSamples: number[] = []
  const delimBuf = createFlatTokenBuffer(512)
  for (let i = 0; i < 60; i++) {
    const ins = i % 2 === 0 ? '*' : 'x'
    const nextDelim = richPara.slice(0, midPos) + ins + richPara.slice(midPos)
    const t0 = performance.now()
    rescanInlineRegion(richPara, nextDelim, midPos, midPos, midPos + 1, delimBuf)
    const t1 = performance.now()
    delimSamples.push(t1 - t0)
  }
  summarize(`G1 ${richPara.length}-char delim fallback`, delimSamples, 'p95 <= 1.5ms', silent)

  // 3c. Non-coalescing random-offset single-char inserts (64KB chunked + shorter-half split)
  const randTree = PieceBTree.fromBytes(bytes)
  const randInsertSamples: number[] = []
  let seed = 0x9e3779b9
  for (let i = 0; i < 120; i++) {
    seed = (seed * 1664525 + 1013904223) >>> 0
    const off = seed % randTree.byteLength
    const bufByte = bytes[Math.min(off, bytes.byteLength - 1)]
    const safeOff = (bufByte & 0xc0) === 0x80 ? Math.max(0, off - 2) : off
    const ch = encoder.encode('a')
    const t0 = performance.now()
    randTree.insertBytes(safeOff, ch)
    const t1 = performance.now()
    randInsertSamples.push(t1 - t0)
  }
  summarize('G1 Random-offset insertBytes', randInsertSamples, 'p95 <= 1.5ms', silent)

  // 4. O(1) snapshot handoff + byte-by-byte unchanged-paragraph drift check
  const snapSamples: number[] = []
  for (let i = 0; i < 100; i++) {
    const t0 = performance.now()
    const snap = captureSnapshot(tree)
    const t1 = performance.now()
    snapSamples.push(t1 - t0)
    snap.release()
  }
  const byteDriftCount = measureSaveByteDrift(bytes)
  summarize('G3 O(1) snapshot handoff', snapSamples, 'p95 <= 2ms', silent)
  if (!silent) {
    console.log(`    G3-save-git-drift: byteDriftCount=${byteDriftCount} (target === 0)`)
  }

  // 5. Contiguous buffer search
  const searchEngine = new ContiguousBufferSearch()
  const sSnap = captureSnapshot(tree)
  const searchTopSamples: number[] = []
  const searchTailSamples: number[] = []
  const searchMissSamples: number[] = []
  for (let i = 0; i < 40; i++) {
    const t0 = performance.now()
    const hitsTop = searchEngine.searchImmediate(sSnap, { query: topQuery, maxHits: 1 })
    const t1 = performance.now()
    if (hitsTop.length === 0) throw new Error(`Expected top hit for "${topQuery}"`)
    searchTopSamples.push(t1 - t0)

    const t2 = performance.now()
    const hitsTail = searchEngine.searchImmediate(sSnap, { query: tailQuery, maxHits: 1 })
    const t3 = performance.now()
    if (hitsTail.length === 0) throw new Error(`Expected tail hit for "${tailQuery}"`)
    searchTailSamples.push(t3 - t2)

    const t4 = performance.now()
    const hitsMiss = searchEngine.searchImmediate(sSnap, { query: '__NO_HIT_INKIVAYA_WORST_CASE__', maxHits: 1 })
    const t5 = performance.now()
    if (hitsMiss.length !== 0) throw new Error('Expected zero hits for miss sentinel')
    searchMissSamples.push(t5 - t4)
  }
  sSnap.release()
  summarize(`G7 Buffer search (top: "${topQuery.slice(0, 6)}")`, searchTopSamples, 'p95 <= 8ms', silent)
  summarize(`G7 Buffer search (tail: "${tailQuery.slice(0, 6)}")`, searchTailSamples, 'p95 <= 8ms', silent)
  summarize('G7 Buffer search (100% miss full-scan)', searchMissSamples, 'p95 <= 8ms', silent)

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
  summarize('G2b Tab switch (pool 25 blocks)', switchSamples, 'p95 <= 16ms', silent)

  return {
    coldSamples,
    typingSamples: [...typeSamples, ...richEditSamples, ...delimSamples, ...randInsertSamples],
    snapSamples,
    searchSamples: [...searchTopSamples, ...searchTailSamples, ...searchMissSamples],
    switchSamples,
    byteDriftCount,
    coldTabBytes,
    fullDomRebuildCount
  }
}

export function runInkivayaMicrobench(options: MicrobenchOptions = {}): RawMetricSamples {
  const silent = options.silent ?? false
  const runs = [
    runFixtureBench('500K Rich CJK (75 tables)', 500 * 1024, silent),
    runFixtureBench('1M Rich CJK (75 tables)', 1024 * 1024, silent)
  ]

  const typingSamples = runs.flatMap((r) => r.typingSamples)
  const coldSamples = runs.flatMap((r) => r.coldSamples)
  const switchSamples = runs.flatMap((r) => r.switchSamples)
  const snapSamples = runs.flatMap((r) => r.snapSamples)
  const searchSamples = runs.flatMap((r) => r.searchSamples)
  const byteDriftCounts = runs.map((r) => r.byteDriftCount)
  const coldTabMb = runs.map((r) => r.coldTabBytes / (1024 * 1024))
  const fullDomRebuildCounts = runs.map((r) => r.fullDomRebuildCount)

  return {
    series: {
      'G1-typing-p50': typingSamples,
      'G1-typing-p95': typingSamples,
      'G1-typing-p99': typingSamples,
      'G1-typing-max': typingSamples,
      'G1-typing-over32ms': typingSamples,
      'G2a-editable-p95': coldSamples,
      'G2a-editable-max': coldSamples,
      'G2b-mixed-8tab-p95': switchSamples,
      'G3-save-main-p95': snapSamples,
      'G3-save-git-drift': byteDriftCounts,
      'G7-search-p95': searchSamples,
      'G5-cold-tab-mb': coldTabMb,
      'L0-incremental-full-dom-rebuild': fullDomRebuildCounts
    }
  }
}

const isDirectExecution =
  typeof process.argv[1] === 'string' &&
  import.meta.url === pathToFileURL(resolve(process.argv[1])).href

if (isDirectExecution) {
  runInkivayaMicrobench({ silent: false })
}
