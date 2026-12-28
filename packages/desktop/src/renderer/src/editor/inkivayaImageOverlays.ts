import {
  classifyImageSource,
  computeAnchoredToolbarPosition,
  computeResizeWidth,
  formatResizeBadgeText,
  type ImageAlignment,
  type ImageSourceKind
} from './inkivayaImageToolsModel'

const SVG_NS = 'http://www.w3.org/2000/svg'

export type ImageProcessOp = 'localize' | 'toBase64' | 'extractLocal'

export interface ImageToolbarState {
  readonly rawSrc: string
  readonly align: ImageAlignment
  readonly hasCustomWidth: boolean
  readonly sourceKind: ImageSourceKind
}

export interface ImageToolbarCallbacks {
  readonly onEdit: () => void
  readonly onAlign: (align: ImageAlignment) => void
  readonly onResetWidth: () => void
  readonly onProcess: (op: ImageProcessOp) => void
  readonly onDelete: () => void
  readonly onDropdownToggle?: (open: boolean) => void
}

const createSvg = (
  doc: Document,
  children: ReadonlyArray<{
    tag: 'path' | 'rect' | 'circle'
    attrs: Record<string, string>
  }>,
  size = 15,
  strokeWidth = '1.5'
): SVGSVGElement => {
  const svg = doc.createElementNS(SVG_NS, 'svg')
  svg.setAttribute('viewBox', '0 0 16 16')
  svg.setAttribute('width', String(size))
  svg.setAttribute('height', String(size))
  svg.setAttribute('fill', 'none')
  svg.setAttribute('stroke', 'currentColor')
  svg.setAttribute('stroke-width', strokeWidth)
  svg.setAttribute('stroke-linecap', 'round')
  svg.setAttribute('stroke-linejoin', 'round')
  svg.setAttribute('aria-hidden', 'true')
  for (const item of children) {
    const el = doc.createElementNS(SVG_NS, item.tag)
    for (const [k, v] of Object.entries(item.attrs)) {
      el.setAttribute(k, v)
    }
    svg.appendChild(el)
  }
  return svg
}

const markChrome = (el: HTMLElement): void => {
  el.setAttribute('data-inkiva-ui-chrome', 'true')
  el.setAttribute('data-inkiva-print-hide', 'true')
}

export const getImageToolsStyleText = (): string => [
  '.editor-component[data-inkiva-kernel="inkivaya"] .mu-inline-image {',
  '  display: inline-block;',
  '  position: relative;',
  '  vertical-align: middle;',
  '  max-width: 100%;',
  '}',
  '.editor-component[data-inkiva-kernel="inkivaya"] .mu-inline-image.mu-standalone-image {',
  '  display: block;',
  '  text-align: center;',
  '}',
  '.editor-component[data-inkiva-kernel="inkivaya"] .mu-inline-image.mu-image-align-inline {',
  '  display: inline-block;',
  '  text-align: left;',
  '  vertical-align: middle;',
  '  margin: 0 4px;',
  '}',
  '.editor-component[data-inkiva-kernel="inkivaya"] .mu-inline-image.mu-image-align-left {',
  '  display: block;',
  '  text-align: left;',
  '}',
  '.editor-component[data-inkiva-kernel="inkivaya"] .mu-inline-image.mu-image-align-center {',
  '  display: block;',
  '  text-align: center;',
  '}',
  '.editor-component[data-inkiva-kernel="inkivaya"] .mu-inline-image.mu-image-align-right {',
  '  display: block;',
  '  text-align: right;',
  '}',
  '.editor-component[data-inkiva-kernel="inkivaya"] .mu-inline-image .mu-image-container {',
  '  display: inline-block;',
  '  position: relative;',
  '  max-width: 100%;',
  '}',
  '.editor-component[data-inkiva-kernel="inkivaya"] .mu-inline-image .mu-image-container img {',
  '  max-width: 100%;',
  '  height: auto;',
  '  vertical-align: middle;',
  '  cursor: pointer;',
  '}',
  '.editor-component[data-inkiva-kernel="inkivaya"] .mu-inline-image.mu-image-selected .mu-image-container img {',
  '  outline: 2px solid var(--image-outline-color, var(--color-accent, #0B63E5));',
  '  outline-offset: 2px;',
  '  border-radius: var(--radius-sm, 4px);',
  '}',
  '.editor-component[data-inkiva-kernel="inkivaya"] .mu-inline-image .mu-image-caption {',
  '  display: block;',
  '  margin-top: 8px;',
  '  font-size: 13px;',
  '  line-height: 1.5;',
  '  color: var(--figure-caption-text, #59636e);',
  '  cursor: pointer;',
  '}',
  '.editor-component[data-inkiva-kernel="inkivaya"] .mu-inline-image[data-image-lazy="pending"] {',
  '  min-width: 1px;',
  '  min-height: 1px;',
  '}',
  '.editor-component[data-inkiva-kernel="inkivaya"] .mu-inline-image.mu-image-fail {',
  '  height: auto;',
  '  min-height: 0;',
  '  background: transparent;',
  '}',
  '.editor-component[data-inkiva-kernel="inkivaya"] .mu-inline-image.mu-image-fail::before {',
  '  content: none;',
  '}',
  '.editor-component[data-inkiva-kernel="inkivaya"] .mu-inline-image.mu-image-fail .mu-image-container img {',
  '  display: none;',
  '}',
  '.editor-component[data-inkiva-kernel="inkivaya"] .mu-inline-image .mu-image-fail-text {',
  '  display: inline-flex;',
  '  align-items: center;',
  '  gap: 6px;',
  '  padding: 8px 12px;',
  '  border: 1px dashed var(--border-default, rgba(128, 128, 128, 0.35));',
  '  border-radius: var(--radius-md, 6px);',
  '  font-size: 13px;',
  '  line-height: 1.4;',
  '  color: var(--text-secondary, #59636e);',
  '  background: var(--surface-elevated, rgba(128, 128, 128, 0.06));',
  '  cursor: pointer;',
  '  user-select: none;',
  '}',
  '.editor-component[data-inkiva-kernel="inkivaya"] .mu-inline-image .mu-image-fail-text:hover {',
  '  border-color: var(--color-danger, #d64545);',
  '  color: var(--text-primary, inherit);',
  '}',
  '.editor-component[data-inkiva-kernel="inkivaya"] .mu-inline-image .mu-image-fail-icon {',
  '  flex-shrink: 0;',
  '  color: var(--color-danger, #d64545);',
  '}',
  '.editor-component[data-inkiva-kernel="inkivaya"] .mu-inline-image .mu-image-fail-text.img-missing-card,',
  '.editor-component[data-inkiva-kernel="inkivaya"] .img-missing-card {',
  '  display: flex;',
  '  align-items: center;',
  '  gap: 10px;',
  '  width: 100%;',
  '  max-width: 720px;',
  '  min-height: 0;',
  '  padding: 6px 10px;',
  '  border: 1px dashed var(--color-warning, #b7791f);',
  '  border-radius: var(--radius-lg, 8px);',
  '  background: var(--color-warning-soft, rgba(183, 121, 31, 0.08));',
  '  color: var(--text-primary);',
  '  text-align: left;',
  '  line-height: 1.3;',
  '  box-sizing: border-box;',
  '}',
  '.editor-component[data-inkiva-kernel="inkivaya"] .img-missing-card__icon {',
  '  flex: 0 0 28px;',
  '  width: 28px;',
  '  height: 28px;',
  '  border-radius: var(--radius-md, 6px);',
  '  background: var(--surface-elevated);',
  '  border: 1px solid var(--border-default);',
  '  color: var(--color-warning-text, #9a4d0c);',
  '  display: flex;',
  '  align-items: center;',
  '  justify-content: center;',
  '}',
  '.editor-component[data-inkiva-kernel="inkivaya"] .img-missing-card__body {',
  '  flex: 1;',
  '  min-width: 0;',
  '  display: flex;',
  '  flex-direction: column;',
  '  gap: 3px;',
  '}',
  '.editor-component[data-inkiva-kernel="inkivaya"] .img-missing-card__head {',
  '  display: flex;',
  '  align-items: center;',
  '  flex-wrap: wrap;',
  '  gap: 6px;',
  '  min-width: 0;',
  '}',
  '.editor-component[data-inkiva-kernel="inkivaya"] .img-missing-card__subrow {',
  '  display: flex;',
  '  align-items: center;',
  '  flex-wrap: wrap;',
  '  justify-content: space-between;',
  '  gap: 6px;',
  '  min-width: 0;',
  '}',
  '.editor-component[data-inkiva-kernel="inkivaya"] .img-missing-card__title {',
  '  font-size: 12.5px;',
  '  font-weight: 600;',
  '  color: var(--text-primary);',
  '  white-space: nowrap;',
  '}',
  '.editor-component[data-inkiva-kernel="inkivaya"] .img-missing-card__alt {',
  '  font-size: 11.5px;',
  '  color: var(--text-secondary);',
  '  overflow: hidden;',
  '  text-overflow: ellipsis;',
  '  white-space: nowrap;',
  '  max-width: 240px;',
  '}',
  '.editor-component[data-inkiva-kernel="inkivaya"] .img-missing-card__desc {',
  '  font-size: 11.5px;',
  '  color: var(--text-secondary);',
  '  line-height: 1.3;',
  '  overflow: hidden;',
  '  text-overflow: ellipsis;',
  '  white-space: nowrap;',
  '  min-width: 0;',
  '  flex: 1 1 160px;',
  '}',
  '.editor-component[data-inkiva-kernel="inkivaya"] .img-missing-card__path-row {',
  '  display: inline-flex;',
  '  align-items: center;',
  '  gap: 4px;',
  '  min-width: 0;',
  '  max-width: 100%;',
  '}',
  '.editor-component[data-inkiva-kernel="inkivaya"] .img-missing-card__path {',
  '  font-family: var(--font-family-mono);',
  '  font-size: 11px;',
  '  color: var(--text-secondary);',
  '  background: var(--surface-elevated);',
  '  border: 1px solid var(--border-subtle);',
  '  border-radius: var(--radius-sm, 4px);',
  '  padding: 1px 5px;',
  '  overflow: hidden;',
  '  text-overflow: ellipsis;',
  '  white-space: nowrap;',
  '  max-width: 240px;',
  '}',
  '.editor-component[data-inkiva-kernel="inkivaya"] .img-missing-card__copy {',
  '  min-width: 24px;',
  '  min-height: 24px;',
  '  padding: 0 4px;',
  '  border: 1px solid var(--border-default);',
  '  border-radius: var(--radius-sm, 4px);',
  '  background: var(--surface-elevated);',
  '  color: var(--text-secondary);',
  '  cursor: pointer;',
  '  flex-shrink: 0;',
  '}',
  '.editor-component[data-inkiva-kernel="inkivaya"] .img-missing-card__actions {',
  '  display: inline-flex;',
  '  flex-wrap: wrap;',
  '  align-items: center;',
  '  gap: 4px;',
  '  flex-shrink: 0;',
  '}',
  '.editor-component[data-inkiva-kernel="inkivaya"] .img-missing-card__btn {',
  '  min-height: 24px;',
  '  padding: 2px 8px;',
  '  border-radius: var(--radius-md, 6px);',
  '  border: 1px solid var(--border-default);',
  '  background: var(--surface-elevated);',
  '  color: var(--text-primary);',
  '  font-size: 11.5px;',
  '  font-weight: 500;',
  '  line-height: 1.2;',
  '  cursor: pointer;',
  '  white-space: nowrap;',
  '}',
  '.editor-component[data-inkiva-kernel="inkivaya"] .img-missing-card__btn--primary {',
  '  background: var(--color-accent-solid, #0b63e5);',
  '  border-color: transparent;',
  '  color: var(--text-on-accent, #ffffff);',
  '}',
  '.editor-component[data-inkiva-kernel="inkivaya"] .img-missing-card__btn--ghost {',
  '  background: transparent;',
  '  border-color: transparent;',
  '  color: var(--text-secondary);',
  '}',
  '.editor-component[data-inkiva-kernel="inkivaya"] .img-missing-card__btn:focus-visible,',
  '.editor-component[data-inkiva-kernel="inkivaya"] .img-missing-card__copy:focus-visible {',
  '  outline: none;',
  '  box-shadow: var(--focus-ring);',
  '}',
  '.editor-component[data-inkiva-kernel="inkivaya"] .mu-remote-image-placeholder {',
  '  display: inline-flex;',
  '  align-items: center;',
  '  gap: 6px;',
  '  padding: 6px 10px;',
  '  border: 1px dashed var(--border-default, rgba(128, 128, 128, 0.45));',
  '  border-radius: var(--radius-md, 6px);',
  '  font-size: 13px;',
  '  line-height: 1.4;',
  '  color: var(--text-secondary, #59636e);',
  '  background: var(--surface-subtle, rgba(128, 128, 128, 0.08));',
  '  user-select: none;',
  '}',
  /* Floating Image Toolbar (P0) */
  '.mu-image-toolbar {',
  '  position: fixed;',
  '  z-index: var(--z-floating, 100);',
  '  display: inline-flex;',
  '  align-items: center;',
  '  gap: 2px;',
  '  height: var(--image-toolbar-height, 36px);',
  '  padding: 4px;',
  '  background: var(--surface-elevated);',
  '  border: 1px solid var(--border-default);',
  '  border-radius: var(--radius-lg, 8px);',
  '  box-shadow: var(--elevation-floating);',
  '  font-family: var(--font-ui);',
  '  user-select: none;',
  '  box-sizing: border-box;',
  '}',
  '.mu-image-toolbar .mu-tb-divider {',
  '  width: 1px;',
  '  height: 16px;',
  '  margin: 0 3px;',
  '  background: var(--border-subtle);',
  '  flex-shrink: 0;',
  '}',
  '.mu-image-toolbar .mu-tb-btn {',
  '  position: relative;',
  '  display: inline-flex;',
  '  align-items: center;',
  '  justify-content: center;',
  '  gap: 4px;',
  '  min-width: 28px;',
  '  height: 28px;',
  '  padding: 0 6px;',
  '  border: 0;',
  '  border-radius: var(--radius-sm, 4px);',
  '  background: transparent;',
  '  color: var(--icon-primary);',
  '  font-family: var(--font-ui);',
  '  font-size: 12.5px;',
  '  font-weight: 500;',
  '  line-height: 1;',
  '  white-space: nowrap;',
  '  cursor: pointer;',
  '  transition: background var(--motion-fast, 120ms) ease, color var(--motion-fast, 120ms) ease;',
  '}',
  '.mu-image-toolbar .mu-tb-btn:hover {',
  '  background: var(--surface-hover);',
  '  color: var(--text-primary);',
  '}',
  '.mu-image-toolbar .mu-tb-btn:focus-visible {',
  '  outline: none;',
  '  box-shadow: var(--focus-ring);',
  '}',
  '.mu-image-toolbar .mu-tb-btn.is-active {',
  '  background: var(--color-accent-soft);',
  '  color: var(--color-accent-text);',
  '}',
  '.mu-image-toolbar .mu-tb-btn.is-danger:hover {',
  '  background: var(--color-danger-soft);',
  '  color: var(--color-danger-text);',
  '}',
  '.mu-image-more-wrap {',
  '  position: relative;',
  '  display: inline-flex;',
  '  align-items: center;',
  '}',
  '.mu-image-dropdown {',
  '  position: absolute;',
  '  top: calc(100% + 6px);',
  '  right: 0;',
  '  min-width: 196px;',
  '  padding: 4px;',
  '  background: var(--surface-elevated);',
  '  border: 1px solid var(--border-default);',
  '  border-radius: var(--radius-lg, 8px);',
  '  box-shadow: var(--elevation-floating);',
  '  display: none;',
  '  flex-direction: column;',
  '  gap: 2px;',
  '  z-index: calc(var(--z-floating, 100) + 10);',
  '}',
  '.mu-image-dropdown.is-open { display: flex; }',
  '.mu-image-dropdown .mu-image-dd-item {',
  '  display: flex;',
  '  align-items: center;',
  '  justify-content: space-between;',
  '  gap: 8px;',
  '  width: 100%;',
  '  padding: 7px 10px;',
  '  border: 0;',
  '  border-radius: var(--radius-sm, 4px);',
  '  background: transparent;',
  '  color: var(--text-primary);',
  '  font-family: var(--font-ui);',
  '  font-size: 12.5px;',
  '  text-align: left;',
  '  cursor: pointer;',
  '}',
  '.mu-image-dropdown .mu-image-dd-item:hover { background: var(--surface-hover); }',
  '.mu-image-dropdown .mu-image-dd-item:focus-visible { outline: none; box-shadow: var(--focus-ring); }',
  '.mu-image-dropdown .mu-image-dd-sub { font-size: 11px; color: var(--text-tertiary); }',
  /* Resize Handles & Badge (P1) */
  '.mu-image-resize-bar {',
  '  position: absolute;',
  '  top: 0;',
  '  bottom: 0;',
  '  width: 12px;',
  '  cursor: ew-resize;',
  '  display: flex;',
  '  align-items: center;',
  '  justify-content: center;',
  '  z-index: 4;',
  '  touch-action: none;',
  '  user-select: none;',
  '}',
  '.mu-image-resize-bar.is-left { left: -6px; }',
  '.mu-image-resize-bar.is-right { right: -6px; }',
  '.mu-image-resize-pill {',
  '  width: 4px;',
  '  height: 44px;',
  '  border-radius: 999px;',
  '  background: var(--image-resize-pill-bg, var(--color-accent));',
  '  box-shadow: 0 0 0 1.5px var(--image-resize-pill-border, var(--surface-editor));',
  '  transition: transform var(--motion-fast, 120ms) ease;',
  '  pointer-events: none;',
  '}',
  '.mu-image-resize-bar:hover .mu-image-resize-pill,',
  '.mu-image-resize-bar.is-dragging .mu-image-resize-pill {',
  '  transform: scaleY(1.16);',
  '}',
  '.mu-image-resize-badge {',
  '  position: absolute;',
  '  right: 8px;',
  '  bottom: 8px;',
  '  padding: 2px 8px;',
  '  border-radius: 999px;',
  '  background: var(--capsule-bg);',
  '  color: var(--capsule-text);',
  '  font-family: var(--font-mono);',
  '  font-size: 11px;',
  '  font-variant-numeric: tabular-nums;',
  '  line-height: 1.5;',
  '  opacity: 0.92;',
  '  pointer-events: none;',
  '  z-index: 5;',
  '  white-space: nowrap;',
  '}',
  /* Enhanced Image Edit Tool (P1) */
  '.mu-image-selector {',
  '  font-family: var(--font-ui);',
  '  color: var(--text-primary);',
  '  min-width: 360px;',
  '  max-width: min(460px, calc(100vw - 24px));',
  '}',
  '.mu-image-selector .mu-image-field-label {',
  '  font-size: 11.5px;',
  '  font-weight: 500;',
  '  color: var(--text-secondary);',
  '}',
  '.mu-image-selector .mu-image-src-row {',
  '  display: flex;',
  '  align-items: center;',
  '  gap: 6px;',
  '}',
  '.mu-image-selector .mu-image-src-row input.src {',
  '  flex: 1;',
  '  min-width: 0;',
  '  font-family: var(--font-mono);',
  '  font-size: 12px;',
  '}',
  '.mu-image-selector input[type="text"]:focus,',
  '.mu-image-selector input[type="text"]:focus-visible {',
  '  outline: none;',
  '  border-color: var(--border-focus, var(--color-accent));',
  '  box-shadow: var(--focus-ring, 0 0 0 2px rgb(11 99 229 / 22%));',
  '}',
  '.mu-image-selector .mu-image-uploader-hint:focus-visible,',
  '.mu-image-selector .image-edit-actions .role-button:focus-visible {',
  '  outline: none;',
  '  box-shadow: var(--focus-ring, 0 0 0 2px rgb(11 99 229 / 22%));',
  '}',
  '.mu-image-selector .mu-image-edit-btn {',
  '  display: inline-flex;',
  '  align-items: center;',
  '  justify-content: center;',
  '  gap: 4px;',
  '  height: 30px;',
  '  padding: 0 9px;',
  '  border: 1px solid var(--border-default);',
  '  border-radius: var(--radius-sm, 4px);',
  '  background: var(--surface-editor);',
  '  color: var(--text-secondary);',
  '  font-family: var(--font-ui);',
  '  font-size: 12px;',
  '  white-space: nowrap;',
  '  cursor: pointer;',
  '  transition: background var(--motion-fast, 120ms) ease, color var(--motion-fast, 120ms) ease;',
  '}',
  '.mu-image-selector .mu-image-edit-btn:hover:not(:disabled) {',
  '  background: var(--surface-hover);',
  '  color: var(--text-primary);',
  '}',
  '.mu-image-selector .mu-image-edit-btn:disabled {',
  '  opacity: 0.48;',
  '  cursor: not-allowed;',
  '}',
  '.mu-image-selector .mu-image-edit-btn:focus-visible {',
  '  outline: none;',
  '  box-shadow: var(--focus-ring);',
  '}',
  '.mu-image-selector .mu-image-preview-box {',
  '  margin-top: 2px;',
  '  padding: 6px;',
  '  border: 1px solid var(--border-subtle);',
  '  border-radius: var(--radius-md, 6px);',
  '  background: var(--surface-chrome);',
  '  display: flex;',
  '  align-items: center;',
  '  justify-content: center;',
  '  min-height: 52px;',
  '  max-height: 120px;',
  '  overflow: hidden;',
  '}',
  '.mu-image-selector .mu-image-preview-box img {',
  '  max-width: 100%;',
  '  max-height: 108px;',
  '  border-radius: var(--radius-sm, 4px);',
  '  object-fit: contain;',
  '}',
  '.mu-image-selector .mu-image-uploader-hint {',
  '  font-size: 11.5px;',
  '  color: var(--color-warning-text);',
  '  background: var(--color-warning-soft);',
  '  padding: 4px 8px;',
  '  border-radius: var(--radius-sm, 4px);',
  '  cursor: pointer;',
  '}',
  '.mu-image-selector .mu-image-edit-error {',
  '  font-size: 11.5px;',
  '  color: var(--color-danger-text);',
  '  background: var(--color-danger-soft);',
  '  padding: 4px 8px;',
  '  border-radius: var(--radius-sm, 4px);',
  '}',
  '.mu-image-spin {',
  '  animation: inkiva-img-spin 0.9s linear infinite;',
  '}',
  '@keyframes inkiva-img-spin { to { transform: rotate(360deg); } }',
  '.mu-image-selector .image-edit-actions .role-button {',
  '  height: 28px;',
  '  padding: 0 11px;',
  '  border: 1px solid var(--border-default);',
  '  border-radius: var(--radius-sm, 4px);',
  '  background: transparent;',
  '  color: var(--text-secondary);',
  '  font-family: var(--font-ui);',
  '  font-size: 12px;',
  '  cursor: pointer;',
  '}',
  '.mu-image-selector .image-edit-actions .role-button:hover {',
  '  background: var(--surface-hover);',
  '  color: var(--text-primary);',
  '}',
  '.mu-image-selector .image-edit-actions .role-button.primary {',
  '  border: 0;',
  '  background: var(--color-accent);',
  '  color: var(--text-on-accent, #ffffff);',
  '  font-weight: 500;',
  '}',
  '.mu-image-selector .image-edit-actions .role-button.primary:hover {',
  '  background: var(--color-accent-hover);',
  '}',
  /* Lightweight inline toast fallback */
  '.mu-image-toast {',
  '  position: fixed;',
  '  right: 24px;',
  '  bottom: 24px;',
  '  z-index: calc(var(--z-modal, 200) + 10);',
  '  padding: 8px 14px;',
  '  border-radius: var(--radius-md, 6px);',
  '  background: var(--capsule-bg);',
  '  color: var(--capsule-text);',
  '  font-family: var(--font-ui);',
  '  font-size: 12.5px;',
  '  box-shadow: var(--elevation-floating);',
  '  pointer-events: none;',
  '}'
].join('\n')

export const buildImageToolbarElement = (
  doc: Document,
  state: ImageToolbarState,
  callbacks: ImageToolbarCallbacks,
  locale?: string
): HTMLDivElement => {
  const isZh = (locale ?? doc.documentElement?.lang ?? 'zh-CN').trim().toLowerCase().startsWith('zh')
  const bar = doc.createElement('div')
  bar.className = 'mu-image-toolbar mu-float-bar'
  bar.setAttribute('role', 'toolbar')
  bar.setAttribute('aria-label', isZh ? '图片操作工具栏' : 'Image toolbar')
  markChrome(bar)

  const makeDivider = (): HTMLSpanElement => {
    const div = doc.createElement('span')
    div.className = 'mu-tb-divider'
    div.setAttribute('aria-hidden', 'true')
    return div
  }

  // Edit button
  const editBtn = doc.createElement('button')
  editBtn.type = 'button'
  editBtn.className = 'mu-tb-btn'
  editBtn.setAttribute('data-action', 'edit')
  editBtn.setAttribute('aria-label', isZh ? '编辑图片属性' : 'Edit image properties')
  editBtn.setAttribute('title', isZh ? '编辑图片路径 / Alt / Title' : 'Edit image path / Alt / Title')
  editBtn.appendChild(
    createSvg(doc, [
      { tag: 'path', attrs: { d: 'M11.2 2.8a1.6 1.6 0 0 1 2.2 2.2l-7.2 7.2-3 .8.8-3z' } }
    ])
  )
  const editLabel = doc.createElement('span')
  editLabel.textContent = isZh ? '编辑' : 'Edit'
  editBtn.appendChild(editLabel)
  editBtn.addEventListener('click', (ev) => {
    ev.stopPropagation()
    callbacks.onEdit()
  })
  bar.append(editBtn, makeDivider())

  // 4-state alignment radio group
  const alignments: ReadonlyArray<{
    value: ImageAlignment
    label: string
    shapes: ReadonlyArray<{ tag: 'path' | 'rect'; attrs: Record<string, string> }>
  }> = [
    {
      value: 'inline',
      label: isZh ? '行内嵌入' : 'Inline',
      shapes: [
        { tag: 'path', attrs: { d: 'M2.5 4h11M2.5 12h11' } },
        { tag: 'rect', attrs: { x: '5', y: '6.3', width: '6', height: '3.4', rx: '0.8' } }
      ]
    },
    {
      value: 'left',
      label: isZh ? '左对齐' : 'Align left',
      shapes: [
        { tag: 'path', attrs: { d: 'M2.5 3.5h11M2.5 12.5h11' } },
        { tag: 'rect', attrs: { x: '2.5', y: '6', width: '6.5', height: '4', rx: '0.8' } }
      ]
    },
    {
      value: 'center',
      label: isZh ? '居中对齐' : 'Align center',
      shapes: [
        { tag: 'path', attrs: { d: 'M2.5 3.5h11M2.5 12.5h11' } },
        { tag: 'rect', attrs: { x: '4.8', y: '6', width: '6.4', height: '4', rx: '0.8' } }
      ]
    },
    {
      value: 'right',
      label: isZh ? '右对齐' : 'Align right',
      shapes: [
        { tag: 'path', attrs: { d: 'M2.5 3.5h11M2.5 12.5h11' } },
        { tag: 'rect', attrs: { x: '7', y: '6', width: '6.5', height: '4', rx: '0.8' } }
      ]
    }
  ]

  for (const item of alignments) {
    const active = state.align === item.value
    const btn = doc.createElement('button')
    btn.type = 'button'
    btn.className = active ? 'mu-tb-btn is-active' : 'mu-tb-btn'
    btn.setAttribute('data-align', item.value)
    btn.setAttribute('aria-pressed', String(active))
    btn.setAttribute('aria-label', item.label)
    btn.setAttribute('title', item.label)
    btn.appendChild(createSvg(doc, item.shapes))
    btn.addEventListener('click', (ev) => {
      ev.stopPropagation()
      callbacks.onAlign(item.value)
    })
    bar.appendChild(btn)
  }

  bar.appendChild(makeDivider())

  // Reset width (ONLY visible when custom width is set)
  if (state.hasCustomWidth) {
    const resetBtn = doc.createElement('button')
    resetBtn.type = 'button'
    resetBtn.className = 'mu-tb-btn'
    resetBtn.setAttribute('data-action', 'reset-width')
    resetBtn.setAttribute('aria-label', '重置为自适应宽度')
    resetBtn.setAttribute('title', '重置为自适应宽度')
    resetBtn.appendChild(
      createSvg(doc, [
        { tag: 'path', attrs: { d: 'M3.2 8a4.8 4.8 0 1 0 1.4-3.4L3 6.2' } },
        { tag: 'path', attrs: { d: 'M3 3.2v3h3' } }
      ])
    )
    resetBtn.addEventListener('click', (ev) => {
      ev.stopPropagation()
      callbacks.onResetWidth()
    })
    bar.appendChild(resetBtn)
  }

  // Processing dropdown — ONLY real applicable action for the image type
  const opItem: { op: ImageProcessOp; label: string; sub: string } | null =
    state.sourceKind === 'remote'
      ? { op: 'localize', label: '下载到本地', sub: '保存本地' }
      : state.sourceKind === 'local'
        ? { op: 'toBase64', label: '转为 Base64 内嵌', sub: '便携单文件' }
        : state.sourceKind === 'base64'
          ? { op: 'extractLocal', label: '提取为本地文件', sub: '瘦身文档' }
          : null

  if (opItem) {
    const moreWrap = doc.createElement('div')
    moreWrap.className = 'mu-image-more-wrap'

    const moreBtn = doc.createElement('button')
    moreBtn.type = 'button'
    moreBtn.className = 'mu-tb-btn'
    moreBtn.setAttribute('data-action', 'more')
    moreBtn.setAttribute('aria-expanded', 'false')
    moreBtn.setAttribute('aria-haspopup', 'menu')
    moreBtn.setAttribute('aria-label', '图片资源处理')
    moreBtn.setAttribute('title', '图片资源处理')
    const moreLabel = doc.createElement('span')
    moreLabel.textContent = '处理'
    moreBtn.append(
      moreLabel,
      createSvg(doc, [{ tag: 'path', attrs: { d: 'm4.5 6.5 3.5 3.5 3.5-3.5' } }], 12, '1.6')
    )

    const menu = doc.createElement('div')
    menu.className = 'mu-image-dropdown'
    menu.setAttribute('role', 'menu')
    markChrome(menu)

    const ddBtn = doc.createElement('button')
    ddBtn.type = 'button'
    ddBtn.className = 'mu-image-dd-item'
    ddBtn.setAttribute('role', 'menuitem')
    ddBtn.setAttribute('data-op', opItem.op)
    const ddLabel = doc.createElement('span')
    ddLabel.textContent = opItem.label
    const ddSub = doc.createElement('span')
    ddSub.className = 'mu-image-dd-sub'
    ddSub.textContent = opItem.sub
    ddBtn.append(ddLabel, ddSub)
    ddBtn.addEventListener('click', (ev) => {
      ev.stopPropagation()
      menu.classList.remove('is-open')
      moreBtn.setAttribute('aria-expanded', 'false')
      callbacks.onDropdownToggle?.(false)
      callbacks.onProcess(opItem.op)
    })
    menu.appendChild(ddBtn)

    moreBtn.addEventListener('click', (ev) => {
      ev.stopPropagation()
      const open = !menu.classList.contains('is-open')
      menu.classList.toggle('is-open', open)
      moreBtn.setAttribute('aria-expanded', String(open))
      callbacks.onDropdownToggle?.(open)
    })

    moreWrap.append(moreBtn, menu)
    bar.appendChild(moreWrap)
  }

  bar.appendChild(makeDivider())

  // Delete button (danger hover state)
  const delBtn = doc.createElement('button')
  delBtn.type = 'button'
  delBtn.className = 'mu-tb-btn is-danger'
  delBtn.setAttribute('data-action', 'delete')
  delBtn.setAttribute('aria-label', '删除图片')
  delBtn.setAttribute('title', '删除图片')
  delBtn.appendChild(
    createSvg(doc, [
      {
        tag: 'path',
        attrs: {
          d: 'M3.2 4.5h9.6M6.2 4.5V3.3a.8.8 0 0 1 .8-.8h2a.8.8 0 0 1 .8.8v1.2M4.8 4.5l.6 8.2a1 1 0 0 0 1 .9h3.2a1 1 0 0 0 1-.9l.6-8.2'
        }
      }
    ])
  )
  delBtn.addEventListener('click', (ev) => {
    ev.stopPropagation()
    callbacks.onDelete()
  })
  bar.appendChild(delBtn)

  bar.addEventListener('click', (ev) => ev.stopPropagation())
  return bar
}

export const positionImageToolbarElement = (
  doc: Document,
  toolbar: HTMLElement,
  anchorEl: HTMLElement
): void => {
  const vw = doc.defaultView?.innerWidth || 1280
  const vh = doc.defaultView?.innerHeight || 720
  const rect = anchorEl.getBoundingClientRect()
  const tbRect = typeof toolbar.getBoundingClientRect === 'function' ? toolbar.getBoundingClientRect() : null
  const width = (tbRect?.width || toolbar.offsetWidth || 0) > 0 ? (tbRect?.width || toolbar.offsetWidth) : 290
  const height = (tbRect?.height || toolbar.offsetHeight || 0) > 0 ? (tbRect?.height || toolbar.offsetHeight) : 36
  const pos = computeAnchoredToolbarPosition(
    {
      top: rect.top,
      bottom: rect.bottom,
      left: rect.left,
      right: rect.right,
      width: rect.width,
      height: rect.height
    },
    { width, height },
    { width: vw, height: vh },
    undefined,
    undefined,
    { preferInside: true, insideInsetTop: 8 }
  )
  toolbar.style.top = `${pos.top}px`
  toolbar.style.left = `${pos.left}px`
  toolbar.setAttribute('data-placement', pos.placement)
}

export interface ResizeHandlesOptions {
  readonly doc: Document
  readonly wrapper: HTMLElement
  readonly getContainerWidth: () => number
  readonly onDragStart: () => void
  readonly onDragEnd: (committedWidthPx: number | null) => void
  readonly onResetWidth: () => void
}

export interface ResizeHandlesHandle {
  readonly dispose: () => void
}

export const mountImageResizeHandles = (options: ResizeHandlesOptions): ResizeHandlesHandle => {
  const { doc, wrapper, getContainerWidth, onDragStart, onDragEnd, onResetWidth } = options
  const win = doc.defaultView ?? window
  const img = wrapper.querySelector('img') as HTMLImageElement | null
  const targetBox = (wrapper.querySelector('.mu-image-container') as HTMLElement | null) ?? wrapper

  const created: HTMLElement[] = []
  let activeCleanup: (() => void) | null = null
  let badge: HTMLSpanElement | null = null

  const removeBadge = (): void => {
    if (badge) {
      badge.remove()
      badge = null
    }
  }

  const showBadge = (widthPx: number, percent: number): void => {
    if (!badge) {
      badge = doc.createElement('span')
      badge.className = 'mu-image-resize-badge'
      markChrome(badge)
      targetBox.appendChild(badge)
    }
    badge.textContent = formatResizeBadgeText(widthPx, percent)
  }

  const makeHandle = (dir: -1 | 1): HTMLDivElement => {
    const hit = doc.createElement('div')
    hit.className = dir === -1 ? 'mu-image-resize-bar is-left' : 'mu-image-resize-bar is-right'
    hit.setAttribute('data-resize-dir', String(dir))
    hit.setAttribute('role', 'separator')
    hit.setAttribute('aria-orientation', 'vertical')
    hit.setAttribute('aria-label', dir === -1 ? '向左拖拽调整图片宽度' : '向右拖拽调整图片宽度')
    hit.setAttribute('title', '拖拽调整宽度（双击重置）')
    markChrome(hit)

    const pill = doc.createElement('span')
    pill.className = 'mu-image-resize-pill'
    pill.setAttribute('aria-hidden', 'true')
    hit.appendChild(pill)

    hit.addEventListener('click', (ev) => ev.stopPropagation())
    hit.addEventListener('dblclick', (ev) => {
      ev.preventDefault()
      ev.stopPropagation()
      onResetWidth()
    })

    const onDown = (ev: Event): void => {
      const pe = ev as MouseEvent
      if (pe.button !== undefined && pe.button !== 0) return
      pe.preventDefault()
      pe.stopPropagation()
      activeCleanup?.()

      const startX = pe.clientX
      const rawRectW = targetBox.getBoundingClientRect?.().width || wrapper.getBoundingClientRect?.().width || 0
      const startW = rawRectW > 0 ? rawRectW : (img?.getBoundingClientRect?.().width || 320)
      const containerW = Math.max(48, getContainerWidth() || 800)
      let latestWidthPx: number | null = null
      hit.classList.add('is-dragging')
      onDragStart()

      const onMove = (moveEv: Event): void => {
        const me = moveEv as MouseEvent
        const { widthPx, percent } = computeResizeWidth(
          startW,
          me.clientX - startX,
          dir,
          containerW
        )
        latestWidthPx = widthPx
        wrapper.style.width = `${widthPx}px`
        if (img) {
          img.style.width = `${widthPx}px`
          img.style.height = 'auto'
        }
        showBadge(widthPx, percent)
      }

      const finish = (): void => {
        hit.classList.remove('is-dragging')
        win.removeEventListener('pointermove', onMove)
        win.removeEventListener('pointerup', finish)
        win.removeEventListener('pointercancel', finish)
        win.removeEventListener('mousemove', onMove)
        win.removeEventListener('mouseup', finish)
        activeCleanup = null
        removeBadge()
        onDragEnd(latestWidthPx)
      }

      activeCleanup = () => {
        hit.classList.remove('is-dragging')
        win.removeEventListener('pointermove', onMove)
        win.removeEventListener('pointerup', finish)
        win.removeEventListener('pointercancel', finish)
        win.removeEventListener('mousemove', onMove)
        win.removeEventListener('mouseup', finish)
        activeCleanup = null
        removeBadge()
      }

      win.addEventListener('pointermove', onMove)
      win.addEventListener('pointerup', finish)
      win.addEventListener('pointercancel', finish)
      win.addEventListener('mousemove', onMove)
      win.addEventListener('mouseup', finish)
    }

    hit.addEventListener('pointerdown', onDown)
    targetBox.appendChild(hit)
    created.push(hit)
    return hit
  }

  makeHandle(-1)
  makeHandle(1)

  return {
    dispose: () => {
      activeCleanup?.()
      removeBadge()
      for (const el of created) el.remove()
    }
  }
}

export const createSpinnerIcon = (doc: Document): SVGSVGElement => {
  const svg = createSvg(
    doc,
    [{ tag: 'path', attrs: { d: 'M14 8a6 6 0 1 1-1.8-4.3' } }],
    12,
    '2'
  )
  svg.classList.add('mu-image-spin')
  return svg
}

export const createPickerIcon = (doc: Document): SVGSVGElement =>
  createSvg(
    doc,
    [
      { tag: 'path', attrs: { d: 'M2 4.5a1 1 0 0 1 1-1h3l1.3 1.5H13a1 1 0 0 1 1 1v6.2a1 1 0 0 1-1 1H3a1 1 0 0 1-1-1z' } }
    ],
    13,
    '1.5'
  )

export const createUploadIcon = (doc: Document): SVGSVGElement =>
  createSvg(
    doc,
    [
      { tag: 'path', attrs: { d: 'M8 10.5V3.5M5 6.5l3-3 3 3' } },
      { tag: 'path', attrs: { d: 'M3 10.5v2a1 1 0 0 0 1 1h8a1 1 0 0 0 1-1v-2' } }
    ],
    13,
    '1.5'
  )

export const isLocalOrEmptyForUpload = (src: string): boolean => {
  const kind = classifyImageSource(src)
  return kind === 'local'
}
