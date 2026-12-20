export const INKIVA_BENCH_CHANNELS = {
  readFixture: 'mt::inkiva-bench::read-fixture'
} as const

export interface InkivaBenchIpcBridge {
  readFixture(absPath: string): Promise<string>
}

export interface InkivaBenchHook {
  /** G2a / G3: read fixture file validated against INKIVA_BENCH_FIXTURES_DIR. */
  readFixture(absPath: string): Promise<string>

  /** G2a: open markdown and return cold-open Editable latency in ms. */
  openAndMeasureEditable(
    markdown: string,
    opts?: { operationId?: string }
  ): Promise<{ editableMs: number; firstScreenMs?: number }>

  /** G1 / G6: focus target block and optional UTF-16 offset. */
  focusBlock(
    blockIndex: number,
    utf16Offset?: number
  ): Promise<{ focused: boolean; blockId?: string; actualOffset?: number }>

  /** G1: insert text at active caret and return renderer commit latency (no vsync wait). */
  measureTypingKeystroke(
    text: string
  ): Promise<{ inputToCommitMs: number; frameMs?: number; totalMs?: number }>

  /** G6: read active block text and caret offset for IME integrity verification. */
  getActiveBlockSnapshot(): Promise<{
    blockId?: string
    text: string
    caretUtf16Offset: number
    composing?: boolean
    domText?: string
    domCaretUtf16Offset?: number | null
    modelDomTextSynced?: boolean
    activeElementIsEditorRoot?: boolean
  } | null>

  /** G2b: switch to tabIndex (preloading fixturePath outside timer if uncached). */
  switchTabAndMeasure(
    tabIndex: number,
    fixturePath?: string
  ): Promise<{ switchMs: number }>

  /** G3: capture save snapshot and report main-thread blocking time in ms. */
  triggerSaveSnapshotAndMeasure(): Promise<{
    mainThreadMs: number
    savedMarkdown?: string
    byteDriftCount?: number
  }>

  /** G7: run full-text search and report first-screen hit latency in ms. */
  searchInDocumentAndMeasure(
    query: string
  ): Promise<{ firstHitMs: number; matchCount?: number }>

  /** G4: run scroll sweep and collect FPS / blank frame metrics. */
  scrollSweepAndMeasure(samples: number): Promise<{
    fpsSamples?: number[]
    window2Fps?: number[]
    window4Fps?: number[]
    minFps?: number
    rawMinFps?: number
    avgFps?: number
    rawFpsSamples?: number[]
    consecutiveSlowFramePairs?: number
    hardSpikeFrameCount?: number
    blankFrameCount?: number
    outlineDriftCount?: number
  }>

  /** G5: sample JS heap delta and cold-tab estimated memory in MB. */
  sampleMemoryMb(): Promise<{
    heapDelta500kMb: number
    coldTabMb: number
  }>
}
