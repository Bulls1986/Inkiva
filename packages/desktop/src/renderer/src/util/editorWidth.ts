// BL-059 — pure logic behind the edge-drag writing-column width control.
//
// This module is deliberately DOM- and Vue-free so every rule from
// Inkiva-v0.15.0-product-spec.md §3.2 stays unit-testable (see
// test/unit/specs/bl059-editor-edge-width.spec.ts). The editor component only
// measures geometry and forwards it here.
//
// Widths persisted to the `editorLineWidth` preference are always whole `px`
// values or `100%`, keeping them inside the existing schema regex
// `^(?:$|[0-9]+(?:ch|px|%)$)` (main/preferences/schema.json).

export const BL059_CONSTANTS = {
  /** Minimum writing column width in px (spec §3.2.2). */
  MIN_WIDTH_PX: 420,
  /** Default comfort width used before the user ever customizes one (px). */
  DEFAULT_COMFORT_PX: 760,
  /** Panels narrower than this hide the edge hot zones entirely (§3.2.5). */
  NARROW_PANEL_PX: 560,
  /** At/above this share of the panel width the column counts as "full". */
  FULL_WIDTH_RATIO: 0.96,
  /** Magnet tolerance around the comfort width during drags (px). */
  SNAP_TOLERANCE_PX: 8,
  /** Keyboard command step size (px) (§3.2.6). */
  KEYBOARD_STEP_PX: 40,
  /** Edge hot-zone hit width; spec suggests 12–16px (§3.2.1). */
  HOTZONE_WIDTH_PX: 14,
  /** Right hot zone must stay ≥12px from the native scrollbar (§3.4.2). */
  SCROLLBAR_SAFE_GAP_PX: 12
} as const

/** localStorage key remembering the last non-full ("comfort") width. */
export const COMFORT_WIDTH_STORAGE_KEY = 'inkiva.editorWidth.comfortPx'

export type WidthUnit = 'px' | '%' | 'ch'

export interface ParsedLineWidth {
  unit: WidthUnit
  amount: number
}

const LINE_WIDTH_VALUE_PATTERN = /^([0-9]+)(ch|px|%)$/

/**
 * Parses an `editorLineWidth` preference value. Empty or malformed values map
 * to `null` so the editor keeps rendering the user's original value untouched
 * (spec §3.2.4: never rewrite `ch`/`%`/`px` until the user interacts).
 */
export function parseLineWidth(value: string): ParsedLineWidth | null {
  if (typeof value !== 'string') return null
  const match = LINE_WIDTH_VALUE_PATTERN.exec(value.trim())
  if (!match) return null
  return { unit: match[2] as WidthUnit, amount: Number(match[1]) }
}

/**
 * Clamps a target width into `[MIN_WIDTH_PX, panelWidthPx]` with the two light
 * magnets from spec §3.2.2: ≥96% of the panel snaps to full width, and (when a
 * comfort snap target is given) widths within ±8px of it snap onto it.
 */
export function clampWidthPx(
  widthPx: number,
  panelWidthPx: number,
  snapComfortPx?: number | null
): number {
  const panel = Math.max(0, Math.round(panelWidthPx))
  let next = Math.round(widthPx)
  if (next >= panel * BL059_CONSTANTS.FULL_WIDTH_RATIO) {
    next = panel
  } else if (
    snapComfortPx != null &&
    Math.abs(next - snapComfortPx) <= BL059_CONSTANTS.SNAP_TOLERANCE_PX
  ) {
    next = Math.round(snapComfortPx)
  }
  next = Math.max(next, BL059_CONSTANTS.MIN_WIDTH_PX)
  return Math.min(next, panel)
}

/**
 * Center-symmetric drag math (§3.2.2): the column is horizontally centered, so
 * moving either edge by Δx changes the *total* width by 2·Δx. Dragging the
 * right edge rightwards (positive Δx) widens; dragging the left edge leftwards
 * (negative Δx) widens too.
 */
export function dragWidthFromPointer(
  startWidthPx: number,
  edge: 'left' | 'right',
  pointerDeltaPx: number,
  panelWidthPx: number,
  snapComfortPx?: number | null
): number {
  const delta = edge === 'right' ? pointerDeltaPx : -pointerDeltaPx
  return clampWidthPx(startWidthPx + 2 * delta, panelWidthPx, snapComfortPx)
}

export interface FullComfortToggleResult {
  nextWidthPx: number
  /** Whether the column is full width *after* the toggle. */
  isFullWidth: boolean
}

export interface FullComfortToggleInput {
  /** Currently measured writing-column width (content element minus padding). */
  currentWidthPx: number
  /** Raw panel width (`wrapper.clientWidth`). */
  panelWidthPx: number
  /** Horizontal padding of the content column (`.mu-container` left + right). */
  horizontalPaddingPx: number
  comfortMemoryPx: number | null
}

/**
 * Double-click toggle with the *unified usable-width basis* (§3.2.3): at
 * `100%` the measured column is `panelWidthPx − horizontalPaddingPx` (the
 * container spans the panel, the text column does not), so comparing that
 * measurement against the raw panel width missed the full-width state and the
 * toggle could never switch back. Expressing both sides on the usable basis
 * (`panelWidthPx − horizontalPaddingPx`) fixes the misjudgement.
 */
export function resolveFullComfortToggle(input: FullComfortToggleInput): FullComfortToggleResult {
  const usablePanelWidthPx = Math.max(
    0,
    Math.round(input.panelWidthPx) - Math.round(input.horizontalPaddingPx)
  )
  return toggleFullComfortWidth(
    Math.round(input.currentWidthPx),
    input.comfortMemoryPx,
    usablePanelWidthPx
  )
}

/**
 * Double-click toggle (§3.2.3): full ↔ last comfort width. The remembered
 * comfort width falls back to the 760px default when the user never
 * customized one; the restored value is clamped back into safe bounds.
 */
export function toggleFullComfortWidth(
  currentWidthPx: number,
  comfortMemoryPx: number | null,
  panelWidthPx: number
): FullComfortToggleResult {
  const comfort = comfortMemoryPx ?? BL059_CONSTANTS.DEFAULT_COMFORT_PX
  const isCurrentlyFull = currentWidthPx >= panelWidthPx * BL059_CONSTANTS.FULL_WIDTH_RATIO
  if (isCurrentlyFull) {
    return { nextWidthPx: clampWidthPx(comfort, panelWidthPx), isFullWidth: false }
  }
  return { nextWidthPx: Math.round(panelWidthPx), isFullWidth: true }
}

/** Keyboard widening/narrowing in fixed 40px steps, clamped (§3.2.6). */
export function stepWidthPx(
  currentWidthPx: number,
  direction: 1 | -1,
  panelWidthPx: number
): number {
  return clampWidthPx(
    currentWidthPx + direction * BL059_CONSTANTS.KEYBOARD_STEP_PX,
    panelWidthPx,
    null
  )
}

/**
 * Narrow-panel and slideshow avoidance (§3.2.5): panels under 560px hide the
 * hot zones; slideshow mode (BL-049) disables the feature completely.
 */
export function isEdgeInteractionEnabled(input: {
  panelWidthPx: number
  isSlideshow?: boolean
}): boolean {
  if (input.isSlideshow) return false
  return input.panelWidthPx >= BL059_CONSTANTS.NARROW_PANEL_PX
}

export interface EdgeZoneLayoutInput {
  wrapperWidthPx: number
  /** Content column left edge, relative to the wrapper's left edge. */
  contentLeftPx: number
  /** Content column right edge, relative to the wrapper's left edge. */
  contentRightPx: number
  zoneWidthPx?: number
  scrollbarSafeGapPx?: number
}

export interface EdgeZoneLayout {
  /** Distance from the wrapper's left edge to the left zone's outer edge. */
  leftOffsetPx: number
  /** Distance from the wrapper's right edge to the right zone's outer edge. */
  rightOffsetPx: number
  zoneWidthPx: number
}

/**
 * Positions the two edge hot zones so each straddles its content-column edge
 * (half inside, half outside) without ever covering body text or the native
 * scrollbar (§3.4.2). At full width the right zone is pulled fully inside so
 * it keeps the mandated ≥12px gap from the scrollbar.
 */
export function computeEdgeZoneLayout(input: EdgeZoneLayoutInput): EdgeZoneLayout {
  const zoneWidth = input.zoneWidthPx ?? BL059_CONSTANTS.HOTZONE_WIDTH_PX
  const safeGap = input.scrollbarSafeGapPx ?? BL059_CONSTANTS.SCROLLBAR_SAFE_GAP_PX
  const wrapper = Math.max(0, input.wrapperWidthPx)
  const leftOffset = Math.max(0, input.contentLeftPx - zoneWidth / 2)
  const gapToWrapperRight = Math.max(0, wrapper - input.contentRightPx)
  const rightOffset = Math.max(safeGap, gapToWrapperRight - zoneWidth / 2)
  return { leftOffsetPx: leftOffset, rightOffsetPx: rightOffset, zoneWidthPx: zoneWidth }
}

/**
 * Serializes a committed width for the `editorLineWidth` preference: `100%`
 * at/above the full-width threshold, whole `px` otherwise, never below the
 * minimum (§3.2.4 — stays inside the schema regex).
 */
export function formatWidthPreference(widthPx: number, panelWidthPx: number): string {
  if (widthPx >= panelWidthPx * BL059_CONSTANTS.FULL_WIDTH_RATIO) return '100%'
  return `${Math.max(BL059_CONSTANTS.MIN_WIDTH_PX, Math.round(widthPx))}px`
}

/** "Last comfort width" memory in localStorage, with graceful degradation. */
export function readComfortWidthMemory(): number | null {
  try {
    const storage = globalThis.localStorage ?? null
    if (!storage) return null
    const raw = storage.getItem(COMFORT_WIDTH_STORAGE_KEY)
    if (raw == null) return null
    const parsed = Number(raw)
    if (!Number.isFinite(parsed) || parsed <= 0) return null
    return Math.round(parsed)
  } catch {
    return null
  }
}

export function writeComfortWidthMemory(widthPx: number): void {
  try {
    globalThis.localStorage?.setItem(
      COMFORT_WIDTH_STORAGE_KEY,
      String(Math.round(widthPx))
    )
  } catch {
    // Storage disabled/private mode: the toggle simply falls back to 760px.
  }
}

export interface WidthReadoutLabels {
  fullWidth: string
  comfortWidth?: string
}

/** Live drag readout: whole px, or the full-width label at ≥96% (§3.2.2). */
export function formatWidthReadout(
  widthPx: number,
  panelWidthPx: number,
  labels: WidthReadoutLabels
): string {
  if (widthPx >= panelWidthPx * BL059_CONSTANTS.FULL_WIDTH_RATIO) {
    return `${labels.fullWidth} (100%)`
  }
  return `${Math.round(widthPx)} px`
}

/** Transient toast copy after a double-click toggle (§3.2.3). */
export function formatToggleToast(
  isFullWidth: boolean,
  widthPx: number,
  panelWidthPx: number,
  labels: WidthReadoutLabels
): string {
  if (isFullWidth) return labels.fullWidth
  const comfort = Math.min(Math.round(widthPx), Math.round(panelWidthPx))
  return `${labels.comfortWidth ?? labels.fullWidth} · ${comfort} px`
}
