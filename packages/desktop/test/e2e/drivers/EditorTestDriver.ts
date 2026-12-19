/**
 * Engine-agnostic semantic E2E test driver for Inkiva (Muya & Inkivaya).
 *
 * Contract source of truth:
 *   /Users/bulls/workspace/shared/Inkiva/inkivaya-m0/M0-ARCH-CONTRACT.md (§3.1 & §3.2)
 *
 * Iron rule: ZERO private `.mu-*` class selectors inside this driver.
 * All queries bind strictly to the minimal semantic `data-*` attribute contract.
 */

export type InkivaKernelKind = 'muya' | 'inkivaya';

export type SemanticBlockKind =
  | 'paragraph'
  | 'heading'
  | 'code'
  | 'blockquote'
  | 'list-item'
  | 'table'
  | 'thematic-break'
  | 'math-block';

export const SEMANTIC_SELECTORS = {
  editorRoot: '[data-inkiva-editor-root="true"]',
  editorRootByKernel: (kernel: InkivaKernelKind) =>
    `[data-inkiva-editor-root="true"][data-inkiva-kernel="${kernel}"]`,
  block: '[data-block-id]',
  blockById: (blockId: string | number) => `[data-block-id="${blockId}"]`,
  blockByIndex: (blockIndex: number) => `[data-block-index="${blockIndex}"]`,
  blockByKind: (kind: SemanticBlockKind) => `[data-block-kind="${kind}"]`,
  headingByLevel: (level: 1 | 2 | 3 | 4 | 5 | 6) =>
    `[data-block-kind="heading"][data-heading-level="${level}"]`,
  virtualWindow: '[data-virtual-window]',
  composingRoot: '[data-inkiva-editor-root="true"][data-composing="true"]',
  idleRoot: '[data-inkiva-editor-root="true"][data-composing="false"]',
} as const;

export interface VirtualWindowState {
  readonly mounted: number;
  readonly total: number;
  readonly mountedRatio: number;
}

export function parseVirtualWindowAttr(attrValue: string | null | undefined): VirtualWindowState | null {
  if (!attrValue) return null;
  const match = /^mounted=(\d+),total=(\d+)$/.exec(attrValue.trim());
  if (!match) return null;
  const mounted = Number.parseInt(match[1], 10);
  const total = Number.parseInt(match[2], 10);
  if (!Number.isFinite(mounted) || !Number.isFinite(total) || total < 0 || mounted < 0) {
    return null;
  }
  return {
    mounted,
    total,
    mountedRatio: total === 0 ? 0 : mounted / total,
  };
}

/**
 * Static audit helper used by CI/tests to enforce zero private `.mu-*` selector leakage
 * inside semantic driver & newly migrated E2E specs.
 */
export function findPrivateMuSelectors(sourceCode: string): string[] {
  const re = /\.mu-[a-zA-Z0-9_-]+/g;
  return sourceCode.match(re) ?? [];
}

/**
 * Core engine-agnostic driver interface aligned with M0-ARCH-CONTRACT.md §3.2.
 */
export interface EditorTestDriver {
  readonly kernel: InkivaKernelKind;
  waitForEditable(operationId?: string): Promise<{ firstScreenMs: number; editableMs: number }>;
  focusBlock(blockIndex: number, offset?: number): Promise<void>;
  typeAndMeasure(
    text: string,
    opts?: { samples?: number; intervalMs?: number },
  ): Promise<{
    p50Ms: number;
    p95Ms: number;
    p99Ms: number;
    maxMs: number;
    over32MsCount: number;
  }>;
  /** Real CJK IME composition + commit via CDP Input.imeSetComposition + Input.insertText. */
  composeCjkAndCommit(
    preedits: readonly string[],
    commitText: string,
  ): Promise<{ committedText: string; caretUtf16Offset: number; latencyMs: number }>;
  switchTabAndMeasure(tabIndex: number): Promise<{ switchMs: number; domCreatedDelta: number }>;
  triggerSaveSnapshotAndMeasure(): Promise<{ mainThreadMs: number; byteDriftCount: number }>;
  searchInDocumentAndMeasure(query: string): Promise<{ firstHitMs: number; totalHits: number }>;
  scrollSweepAndMeasure(steps: number): Promise<{
    minFps: number;
    blankFrameCount: number;
    outlineDriftCount: number;
  }>;
  sampleRendererHeap(): Promise<{ usedJsHeapBytes: number; domNodeCount: number }>;
}

/**
 * First-round migration helper: checks a DOM-like root locator metadata snapshot
 * against the minimum semantic contract required by both MuyaHostAdapter and Inkivaya.
 */
export interface SemanticContractProbe {
  readonly hasEditorRoot: boolean;
  readonly kernel: string | null;
  readonly blockCount: number;
  readonly blocksWithKind: number;
  readonly blocksWithIndex: number;
  readonly virtualWindowAttr: string | null;
  readonly composingAttr: string | null;
}

export function validateSemanticContractProbe(probe: SemanticContractProbe): {
  ok: boolean;
  errors: string[];
} {
  const errors: string[] = [];
  if (!probe.hasEditorRoot) {
    errors.push('Missing [data-inkiva-editor-root="true"]');
  }
  if (probe.kernel !== 'muya' && probe.kernel !== 'inkivaya') {
    errors.push(`Invalid data-inkiva-kernel: ${String(probe.kernel)}`);
  }
  if (probe.blockCount > 0 && probe.blocksWithKind !== probe.blockCount) {
    errors.push(`data-block-kind coverage incomplete: ${probe.blocksWithKind}/${probe.blockCount}`);
  }
  if (probe.blockCount > 0 && probe.blocksWithIndex !== probe.blockCount) {
    errors.push(`data-block-index coverage incomplete: ${probe.blocksWithIndex}/${probe.blockCount}`);
  }
  if (!parseVirtualWindowAttr(probe.virtualWindowAttr)) {
    errors.push(`Invalid or missing data-virtual-window: ${String(probe.virtualWindowAttr)}`);
  }
  if (probe.composingAttr !== 'true' && probe.composingAttr !== 'false') {
    errors.push(`Invalid data-composing: ${String(probe.composingAttr)}`);
  }
  return { ok: errors.length === 0, errors };
}
