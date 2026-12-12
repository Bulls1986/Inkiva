export const LIGHTBOX_MIN_ZOOM = 0.25
export const LIGHTBOX_MAX_ZOOM = 4
export const LIGHTBOX_STEP_ZOOM = 0.25
export const LIGHTBOX_WHEEL_STEP = 0.15

export interface LightboxViewState {
  scale: number
  panX: number
  panY: number
}

export function createInitialLightboxState(): LightboxViewState {
  return { scale: 1, panX: 0, panY: 0 }
}

export function clampLightboxZoom(value: number): number {
  const clamped = Math.min(LIGHTBOX_MAX_ZOOM, Math.max(LIGHTBOX_MIN_ZOOM, value))
  return Math.round(clamped * 100) / 100
}

export function applyLightboxZoom(
  state: LightboxViewState,
  nextScale: number
): LightboxViewState {
  const scale = clampLightboxZoom(nextScale)
  if (scale <= 1) {
    return { scale, panX: 0, panY: 0 }
  }
  return { scale, panX: state.panX, panY: state.panY }
}

export function stepLightboxZoom(
  state: LightboxViewState,
  delta: number
): LightboxViewState {
  return applyLightboxZoom(state, state.scale + delta)
}

export function panLightbox(
  state: LightboxViewState,
  dx: number,
  dy: number
): LightboxViewState {
  if (state.scale <= 1) {
    return state
  }
  return {
    scale: state.scale,
    panX: state.panX + dx,
    panY: state.panY + dy
  }
}

export function formatLightboxZoomPercent(scale: number): string {
  return `${Math.round(scale * 100)}%`
}
