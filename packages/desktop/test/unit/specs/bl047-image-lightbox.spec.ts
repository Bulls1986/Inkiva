import fs from 'node:fs'
import path from 'node:path'
import { describe, expect, it } from 'vitest'
import {
  LIGHTBOX_MAX_ZOOM,
  LIGHTBOX_MIN_ZOOM,
  applyLightboxZoom,
  clampLightboxZoom,
  createInitialLightboxState,
  formatLightboxZoomPercent,
  panLightbox,
  stepLightboxZoom
} from '@/components/lightbox/lightboxState'

describe('BL-047 image lightbox state & wiring', () => {
  it('clamps zoom strictly within 25% to 400%', () => {
    expect(clampLightboxZoom(0.05)).toBe(LIGHTBOX_MIN_ZOOM)
    expect(clampLightboxZoom(10)).toBe(LIGHTBOX_MAX_ZOOM)
    expect(formatLightboxZoomPercent(LIGHTBOX_MIN_ZOOM)).toBe('25%')
    expect(formatLightboxZoomPercent(LIGHTBOX_MAX_ZOOM)).toBe('400%')
  })

  it('allows panning only when zoomed > 100% and resets pan when zooming back <= 100%', () => {
    const initial = createInitialLightboxState()
    expect(panLightbox(initial, 40, -20)).toEqual(initial)

    const zoomed = stepLightboxZoom(initial, 0.5)
    expect(zoomed.scale).toBe(1.5)
    const panned = panLightbox(zoomed, 40, -20)
    expect(panned).toEqual({ scale: 1.5, panX: 40, panY: -20 })

    const zoomedBack = applyLightboxZoom(panned, 1)
    expect(zoomedBack).toEqual({ scale: 1, panX: 0, panY: 0 })
  })

  it('wires double-click lightbox in editor.vue without gating on readOnly', () => {
    const editorPath = path.resolve(
      import.meta.dirname,
      '../../../src/renderer/src/components/editorWithTabs/editor.vue'
    )
    const source = fs.readFileSync(editorPath, 'utf8')
    expect(source).toContain('@dblclick="handleEditorDblClick"')
    expect(source).toContain('<ImageLightbox')
    expect(source).toContain('editor.value?.focus()')

    const fnStart = source.indexOf('const handleEditorDblClick')
    const fnSlice = source.slice(fnStart, fnStart + 400)
    expect(fnSlice).toContain("target?.closest('img')")
    expect(fnSlice).not.toContain('readOnly')
  })
})
