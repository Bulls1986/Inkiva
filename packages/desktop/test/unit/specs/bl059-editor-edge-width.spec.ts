// BL-059 unit coverage for the pure writing-column width logic that backs the
// edge-drag hot zones in `editor.vue`. Everything here is DOM-free by design:
// parsing/clamping/drag math/toggle memory must be verifiable without mounting
// the 5k-line editor component. AC references map to
// `AC-BL059-01` … `AC-BL059-06` in Inkiva-v0.15.0-product-spec.md §3.5.
import { afterEach, describe, expect, it } from 'vitest'
import {
  BL059_CONSTANTS,
  COMFORT_WIDTH_STORAGE_KEY,
  clampWidthPx,
  computeEdgeZoneLayout,
  dragWidthFromPointer,
  formatToggleToast,
  formatWidthPreference,
  formatWidthReadout,
  isEdgeInteractionEnabled,
  parseLineWidth,
  readComfortWidthMemory,
  resolveFullComfortToggle,
  stepWidthPx,
  toggleFullComfortWidth,
  writeComfortWidthMemory
} from '@/util/editorWidth'

afterEach(() => {
  try {
    globalThis.localStorage?.removeItem(COMFORT_WIDTH_STORAGE_KEY)
  } catch {
    // storage may be unavailable in exotic environments; nothing to clean
  }
})

describe('BL-059 constants (spec §3.2)', () => {
  it('pins the agreed safety boundaries', () => {
    expect(BL059_CONSTANTS.MIN_WIDTH_PX).toBe(420)
    expect(BL059_CONSTANTS.DEFAULT_COMFORT_PX).toBe(760)
    expect(BL059_CONSTANTS.NARROW_PANEL_PX).toBe(560)
    expect(BL059_CONSTANTS.FULL_WIDTH_RATIO).toBe(0.96)
    expect(BL059_CONSTANTS.SNAP_TOLERANCE_PX).toBe(8)
    expect(BL059_CONSTANTS.KEYBOARD_STEP_PX).toBe(40)
    expect(BL059_CONSTANTS.HOTZONE_WIDTH_PX).toBeGreaterThanOrEqual(12)
    expect(BL059_CONSTANTS.HOTZONE_WIDTH_PX).toBeLessThanOrEqual(16)
    expect(BL059_CONSTANTS.SCROLLBAR_SAFE_GAP_PX).toBeGreaterThanOrEqual(12)
  })
})

describe('parseLineWidth — compatibility with the existing editorLineWidth regex', () => {
  it('parses px, % and ch values', () => {
    expect(parseLineWidth('760px')).toEqual({ unit: 'px', amount: 760 })
    expect(parseLineWidth('80%')).toEqual({ unit: '%', amount: 80 })
    expect(parseLineWidth('72ch')).toEqual({ unit: 'ch', amount: 72 })
  })

  it('treats empty and malformed values as "no custom width" (never rewrites user intent)', () => {
    expect(parseLineWidth('')).toBeNull()
    expect(parseLineWidth('  ')).toBeNull()
    expect(parseLineWidth('80em')).toBeNull()
    expect(parseLineWidth('abc')).toBeNull()
    expect(parseLineWidth('-40px')).toBeNull()
    expect(parseLineWidth('12.5px')).toBeNull()
  })
})

describe('clampWidthPx — [420px, 100% available] with light magnets (AC-BL059-02)', () => {
  it('clamps to the 420px minimum', () => {
    expect(clampWidthPx(100, 1200)).toBe(420)
    expect(clampWidthPx(0, 1200)).toBe(420)
  })

  it('clamps to the panel available width as the maximum', () => {
    expect(clampWidthPx(5000, 1200)).toBe(1200)
  })

  it('never exceeds a panel narrower than the minimum', () => {
    // Narrow panels disable the hot zones anyway; the clamp must stay sane.
    expect(clampWidthPx(900, 500)).toBe(500)
  })

  it('magnet-snaps to full width at >=96% of the panel', () => {
    expect(clampWidthPx(1200 * 0.96, 1200)).toBe(1200)
    expect(clampWidthPx(1200 * 0.97, 1200)).toBe(1200)
  })

  it('magnet-snaps to the comfort width within ±8px when a snap target is given', () => {
    expect(clampWidthPx(755, 1200, 760)).toBe(760)
    expect(clampWidthPx(766, 1200, 760)).toBe(760)
    expect(clampWidthPx(750, 1200, 760)).toBe(750) // outside tolerance: untouched
    expect(clampWidthPx(700, 1200, 760)).toBe(700)
  })

  it('prefers the full-width magnet over the comfort magnet near both ends', () => {
    // 96% magnet wins even if a comfort target happens to sit nearby.
    expect(clampWidthPx(1160, 1200, 1158)).toBe(1200)
  })
})

describe('dragWidthFromPointer — center-symmetric scaling (AC-BL059-02)', () => {
  it('grows the column by 2*Δx when dragging the right edge to the right', () => {
    expect(dragWidthFromPointer(760, 'right', 40, 1200)).toBe(840)
  })

  it('grows the column by 2*Δx when dragging the left edge to the left', () => {
    // Dragging the left edge leftwards is a negative Δx on the pointer axis.
    expect(dragWidthFromPointer(760, 'left', -40, 1200)).toBe(840)
  })

  it('shrinks symmetrically on the opposite pointer direction', () => {
    expect(dragWidthFromPointer(760, 'right', -40, 1200)).toBe(680)
    expect(dragWidthFromPointer(760, 'left', 40, 1200)).toBe(680)
  })

  it('applies the same clamping and magnets as clampWidthPx', () => {
    expect(dragWidthFromPointer(430, 'right', -100, 1200)).toBe(420) // min floor
    expect(dragWidthFromPointer(1180, 'right', 100, 1200)).toBe(1200) // full magnet
    expect(dragWidthFromPointer(755, 'right', 5, 1200, 760)).toBe(760) // comfort magnet
  })
})

describe('toggleFullComfortWidth — double-click full ↔ comfort (AC-BL059-03)', () => {
  it('switches a comfort width to full width', () => {
    expect(toggleFullComfortWidth(760, null, 1200)).toEqual({
      nextWidthPx: 1200,
      isFullWidth: true
    })
  })

  it('switches a full width back to the remembered comfort width', () => {
    expect(toggleFullComfortWidth(1200, 840, 1200)).toEqual({
      nextWidthPx: 840,
      isFullWidth: false
    })
  })

  it('falls back to the 760px default comfort width when nothing was customized', () => {
    expect(toggleFullComfortWidth(1200, null, 1200)).toEqual({
      nextWidthPx: 760,
      isFullWidth: false
    })
  })

  it('treats >=96% of the panel as "already full"', () => {
    expect(toggleFullComfortWidth(1200 * 0.96, 700, 1200).isFullWidth).toBe(false)
    expect(toggleFullComfortWidth(1100, 700, 1200).isFullWidth).toBe(true)
  })

  it('clamps the restored comfort width into [420px, panel]', () => {
    expect(toggleFullComfortWidth(1200, 300, 1200).nextWidthPx).toBe(420)
    expect(toggleFullComfortWidth(1200, 5000, 1200).nextWidthPx).toBe(1200)
  })
})

describe('resolveFullComfortToggle — unified usable-width basis (regression: 100% double-click)', () => {
  // At `100%` the container spans the whole panel while the text column is
  // `panel − horizontalPadding`. Comparing that measurement against the RAW
  // panel width read it as non-full (900 < 960 for a 1000px panel), so the
  // double-click toggle re-applied full width instead of restoring comfort.
  it('detects a 100% column as full on the usable basis and restores comfort', () => {
    expect(
      resolveFullComfortToggle({
        currentWidthPx: 900,
        panelWidthPx: 1000,
        horizontalPaddingPx: 100,
        comfortMemoryPx: 760
      })
    ).toEqual({ nextWidthPx: 760, isFullWidth: false })
  })

  it('falls back to the 760px default comfort when nothing was customized', () => {
    expect(
      resolveFullComfortToggle({
        currentWidthPx: 900,
        panelWidthPx: 1000,
        horizontalPaddingPx: 100,
        comfortMemoryPx: null
      }).nextWidthPx
    ).toBe(760)
  })

  it('treats a comfort column as non-full and toggles to the usable-basis full width', () => {
    expect(
      resolveFullComfortToggle({
        currentWidthPx: 760,
        panelWidthPx: 1000,
        horizontalPaddingPx: 100,
        comfortMemoryPx: 760
      })
    ).toEqual({ nextWidthPx: 900, isFullWidth: true })
  })

  it('formats the usable-basis full width back to the 100% preference', () => {
    // The toggle's full-width target must serialize to `100%`, not `900px`.
    const result = resolveFullComfortToggle({
      currentWidthPx: 760,
      panelWidthPx: 1000,
      horizontalPaddingPx: 100,
      comfortMemoryPx: 760
    })
    expect(formatWidthPreference(result.nextWidthPx, 900)).toBe('100%')
  })

  it('keeps the raw-basis behaviour when the column has no padding', () => {
    expect(
      resolveFullComfortToggle({
        currentWidthPx: 1200,
        panelWidthPx: 1200,
        horizontalPaddingPx: 0,
        comfortMemoryPx: 840
      })
    ).toEqual({ nextWidthPx: 840, isFullWidth: false })
  })
})

describe('stepWidthPx — keyboard nudging in 40px steps (spec §3.2.6)', () => {
  it('steps by exactly 40px per invocation', () => {
    expect(stepWidthPx(760, 1, 1200)).toBe(800)
    expect(stepWidthPx(760, -1, 1200)).toBe(720)
  })

  it('clamps steps into [420px, panel]', () => {
    expect(stepWidthPx(430, -1, 1200)).toBe(420)
    expect(stepWidthPx(1190, 1, 1200)).toBe(1200)
  })
})

describe('isEdgeInteractionEnabled — narrow panel / slideshow avoidance (AC-BL059-05)', () => {
  it('enables interaction on a normal panel', () => {
    expect(isEdgeInteractionEnabled({ panelWidthPx: 800 })).toBe(true)
  })

  it('disables interaction below the 560px narrow-panel threshold', () => {
    expect(isEdgeInteractionEnabled({ panelWidthPx: 559 })).toBe(false)
    expect(isEdgeInteractionEnabled({ panelWidthPx: 560 })).toBe(true)
  })

  it('disables interaction completely in slideshow mode', () => {
    expect(isEdgeInteractionEnabled({ panelWidthPx: 1200, isSlideshow: true })).toBe(false)
  })
})

describe('computeEdgeZoneLayout — hot zone geometry (AC-BL059-01/05)', () => {
  it('straddles the content column edges on a wide panel', () => {
    // 1200px wrapper, centered 800px column: 200px gap on each side.
    const layout = computeEdgeZoneLayout({
      wrapperWidthPx: 1200,
      contentLeftPx: 200,
      contentRightPx: 1000
    })
    expect(layout.zoneWidthPx).toBe(14)
    expect(layout.leftOffsetPx).toBe(200 - 7)
    expect(layout.rightOffsetPx).toBe(200 - 7)
  })

  it('keeps the right zone ≥12px away from the scrollbar at full width', () => {
    const layout = computeEdgeZoneLayout({
      wrapperWidthPx: 1200,
      contentLeftPx: 0,
      contentRightPx: 1200
    })
    expect(layout.leftOffsetPx).toBe(0)
    expect(layout.rightOffsetPx).toBe(12)
  })

  it('never pushes zone offsets negative when the column hugs an edge', () => {
    const layout = computeEdgeZoneLayout({
      wrapperWidthPx: 1200,
      contentLeftPx: 2,
      contentRightPx: 1198
    })
    expect(layout.leftOffsetPx).toBe(0)
    expect(layout.rightOffsetPx).toBeGreaterThanOrEqual(12)
  })

  it('honours custom zone and gap widths', () => {
    const layout = computeEdgeZoneLayout({
      wrapperWidthPx: 1200,
      contentLeftPx: 300,
      contentRightPx: 900,
      zoneWidthPx: 16,
      scrollbarSafeGapPx: 14
    })
    expect(layout.zoneWidthPx).toBe(16)
    expect(layout.leftOffsetPx).toBe(300 - 8)
    expect(layout.rightOffsetPx).toBe(300 - 8)
    const full = computeEdgeZoneLayout({
      wrapperWidthPx: 1200,
      contentLeftPx: 0,
      contentRightPx: 1200,
      zoneWidthPx: 16,
      scrollbarSafeGapPx: 14
    })
    expect(full.rightOffsetPx).toBe(14)
  })
})

describe('comfort-width memory — localStorage with graceful degradation (AC-BL059-03/04)', () => {
  it('round-trips a written comfort width', () => {
    writeComfortWidthMemory(840)
    expect(readComfortWidthMemory()).toBe(840)
  })

  it('returns null when nothing was ever customized', () => {
    expect(readComfortWidthMemory()).toBeNull()
  })

  it('ignores corrupted or non-positive stored values', () => {
    globalThis.localStorage?.setItem(COMFORT_WIDTH_STORAGE_KEY, 'not-a-number')
    expect(readComfortWidthMemory()).toBeNull()
    globalThis.localStorage?.setItem(COMFORT_WIDTH_STORAGE_KEY, '-5')
    expect(readComfortWidthMemory()).toBeNull()
  })

  it('does not throw when storage access fails', () => {
    const original = Object.getOwnPropertyDescriptor(globalThis, 'localStorage')
    // Simulate a storage implementation that throws on every access.
    Object.defineProperty(globalThis, 'localStorage', {
      configurable: true,
      value: {
        getItem() {
          throw new Error('storage disabled')
        },
        setItem() {
          throw new Error('storage disabled')
        }
      }
    })
    expect(readComfortWidthMemory()).toBeNull()
    expect(() => writeComfortWidthMemory(800)).not.toThrow()
    if (original) Object.defineProperty(globalThis, 'localStorage', original)
  })
})

describe('formatWidthPreference — persists as legal px or 100% only (AC-BL059-04)', () => {
  it('formats ordinary widths as whole px', () => {
    expect(formatWidthPreference(840, 1200)).toBe('840px')
    expect(formatWidthPreference(840.4, 1200)).toBe('840px')
  })

  it('formats near-full or full widths as 100%', () => {
    expect(formatWidthPreference(1200, 1200)).toBe('100%')
    expect(formatWidthPreference(1160, 1200)).toBe('100%') // ≥96%
    expect(formatWidthPreference(1150, 1200)).toBe('1150px') // below threshold
  })

  it('never persists below the 420px minimum', () => {
    expect(formatWidthPreference(100, 1200)).toBe('420px')
  })
})

describe('readout formatters — capsule and toast copy (AC-BL059-02/03)', () => {
  const labels = { fullWidth: 'Full width', comfortWidth: 'Comfort width' }

  it('shows the live px value while dragging', () => {
    expect(formatWidthReadout(840, 1200, labels)).toBe('840 px')
  })

  it('shows the full-width readout at >=96% of the panel', () => {
    expect(formatWidthReadout(1200, 1200, labels)).toBe('Full width (100%)')
    expect(formatWidthReadout(1160, 1200, labels)).toBe('Full width (100%)')
  })

  it('toasts the resulting mode after a double-click toggle', () => {
    expect(formatToggleToast(true, 1200, 1200, labels)).toBe('Full width')
    expect(formatToggleToast(false, 760, 1200, labels)).toBe('Comfort width · 760 px')
  })
})
