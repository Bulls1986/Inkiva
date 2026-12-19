// @vitest-environment jsdom
import { readFileSync } from 'node:fs'
import { dirname, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { compileScript, compileTemplate, parse } from 'vue/compiler-sfc'
import { createApp, nextTick } from 'vue'
import type { Component } from 'vue'
import ts from 'typescript'
import { afterEach, describe, expect, it, vi } from 'vitest'
import {
  createLightboxRedactSession,
  isLocalEditableBitmapSrc,
  resolveCanvasMimeFromSrc,
  stripQueryAndFileProtocol
} from '@/components/lightbox/lightboxRedactCanvas'
import {
  LIGHTBOX_MAX_ZOOM,
  LIGHTBOX_MIN_ZOOM,
  LIGHTBOX_STEP_ZOOM,
  LIGHTBOX_WHEEL_STEP,
  applyLightboxZoom,
  createInitialLightboxState
} from '@/components/lightbox/lightboxState'

const here = dirname(fileURLToPath(import.meta.url))
const desktopRoot = resolve(here, '../../..')
const rendererRoot = resolve(desktopRoot, 'src/renderer/src')

const readSrc = (rel: string): string =>
  readFileSync(resolve(rendererRoot, rel), 'utf8').replace(/\r\n/g, '\n')

function compileSfcModule<T = Record<string, unknown>>(
  relPath: string,
  deps: Record<string, unknown>,
  depNames: string[]
): { setup: (props: Record<string, unknown>, ctx: { expose: () => void; emit?: (...a: unknown[]) => void }) => T; render?: unknown } {
  const src = readSrc(relPath)
  const { descriptor } = parse(src)
  const compiled = compileScript(descriptor, { id: relPath })
  const noImports = compiled.content
    .replace(/^\s*import\s+[\s\S]*?\s+from\s+['"][^'"]+['"]\s*;?\s*$/gm, '')
    .replace(/^\s*import\s+['"][^'"]+['"]\s*;?\s*$/gm, '')
  const js = ts.transpileModule(noImports, {
    compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2020 }
  }).outputText

  const tpl = descriptor.template
    ? compileTemplate({
      source: descriptor.template.content,
      filename: relPath,
      id: relPath,
      compilerOptions: { bindingMetadata: compiled.bindings }
    }).code
    : ''
  const tplClean = tpl
    .replace(/^\s*import\s+[\s\S]*?\s+from\s+['"][^'"]+['"]\s*;?\s*$/gm, '')
    .replace(/export function render/, 'function render')

  // eslint-disable-next-line no-new-func
  const factory = new Function(
    '__deps',
    'exports',
    'module',
    `const { ${depNames.join(', ')} } = __deps
    ${js}
    ${tplClean ? `${tplClean}\nmodule.exports.default.render = render;` : ''}
    return module.exports`
  ) as (deps: Record<string, unknown>, exports: object, module: object) => {
    default: {
      setup: (props: Record<string, unknown>, ctx: { expose: () => void; emit?: (...a: unknown[]) => void }) => T
      render?: unknown
    }
  }
  const m = { exports: {} as Record<string, unknown> }
  return factory(deps, m.exports, m).default
}

async function mountImageLightbox(props: Record<string, unknown>) {
  const vueRuntime = await import('vue')
  const vuePrefixed = Object.fromEntries(
    Object.entries(vueRuntime).map(([k, v]) => [`_${k}`, v])
  )
  const useI18n = () => ({ t: (k: string) => k })

  const redactToolbarComp = compileSfcModule(
    'components/lightbox/ImageRedactToolbar.vue',
    {
      ...vueRuntime,
      ...vuePrefixed,
      _defineComponent: (o: unknown) => o,
      useI18n
    },
    [
      '_defineComponent', 'useI18n',
      '_createElementVNode', '_createCommentVNode', '_createElementBlock', '_openBlock',
      '_toDisplayString', '_normalizeClass'
    ]
  )

  const lightboxComp = compileSfcModule(
    'components/lightbox/ImageLightbox.vue',
    {
      ...vueRuntime,
      ...vuePrefixed,
      _defineComponent: (o: unknown) => o,
      useI18n,
      ImageRedactToolbar: redactToolbarComp,
      createLightboxRedactSession,
      isLocalEditableBitmapSrc,
      resolveCanvasMimeFromSrc,
      stripQueryAndFileProtocol,
      LIGHTBOX_MAX_ZOOM,
      LIGHTBOX_MIN_ZOOM,
      LIGHTBOX_STEP_ZOOM,
      LIGHTBOX_WHEEL_STEP,
      applyLightboxZoom,
      createInitialLightboxState
    },
    [
      '_defineComponent', 'computed', 'nextTick', 'onBeforeUnmount', 'ref', 'watch',
      'useI18n', 'ImageRedactToolbar',
      'createLightboxRedactSession', 'isLocalEditableBitmapSrc', 'resolveCanvasMimeFromSrc',
      'stripQueryAndFileProtocol',
      'LIGHTBOX_MAX_ZOOM', 'LIGHTBOX_MIN_ZOOM', 'LIGHTBOX_STEP_ZOOM', 'LIGHTBOX_WHEEL_STEP',
      'applyLightboxZoom', 'createInitialLightboxState',
      '_createElementVNode', '_createCommentVNode', '_createElementBlock', '_openBlock',
      '_createVNode', '_createBlock', '_toDisplayString', '_normalizeClass', '_normalizeStyle',
      '_withCtx', '_withModifiers', '_Teleport', '_Fragment', '_createTextVNode'
    ]
  )

  const host = document.createElement('div')
  document.body.appendChild(host)
  const app = createApp(lightboxComp as Component, props)
  app.mount(host)
  await nextTick()
  await nextTick()

  return {
    cleanup: () => {
      app.unmount()
      host.remove()
    }
  }
}

describe('Mermaid lightbox zoom, single redact toolbar, and scoped styles', () => {
  const cleanups: Array<() => void> = []

  afterEach(() => {
    for (const fn of cleanups.splice(0)) fn()
    document.body.innerHTML = ''
    vi.restoreAllMocks()
  })

  it('renders diagram backdrop and hides redact toolbar, readonly badge, and canvas for Mermaid SVG data URLs', async() => {
    const svgDataUrl = `data:image/svg+xml;charset=utf-8,${encodeURIComponent(
      '<svg xmlns="http://www.w3.org/2000/svg" width="800" height="600" viewBox="0 0 800 600"><rect width="800" height="600"/></svg>'
    )}`

    const mounted = await mountImageLightbox({
      visible: true,
      src: svgDataUrl,
      alt: 'mermaid diagram',
      isReadOnly: true
    })
    cleanups.push(mounted.cleanup)

    const overlay = document.body.querySelector('[data-testid="image-lightbox-overlay"]')
    expect(overlay).not.toBeNull()

    const mediaWrap = overlay?.querySelector('.inkiva-lightbox-media-wrap')
    const img = overlay?.querySelector('[data-testid="image-lightbox-img"]')
    expect(mediaWrap?.classList.contains('is-diagram')).toBe(true)
    expect(img?.classList.contains('is-diagram')).toBe(true)

    expect(overlay?.querySelectorAll('[data-testid="lightbox-redact-toolbar"]')).toHaveLength(0)
    expect(overlay?.querySelector('[data-testid="lightbox-redact-readonly-badge"]')).toBeNull()
    expect(overlay?.querySelector('[data-testid="image-lightbox-redact-canvas"]')).toBeNull()

    const dividers = overlay?.querySelectorAll('.inkiva-lightbox-divider')
    expect(dividers).toHaveLength(2)
  })

  it('treats local .svg file paths as diagrams and suppresses redact toolbar & canvas', async() => {
    const mounted = await mountImageLightbox({
      visible: true,
      src: 'file:///tmp/sequence.svg?t=1',
      alt: 'sequence svg'
    })
    cleanups.push(mounted.cleanup)

    const overlay = document.body.querySelector('[data-testid="image-lightbox-overlay"]')
    expect(overlay?.querySelector('.inkiva-lightbox-media-wrap')?.classList.contains('is-diagram')).toBe(true)
    expect(overlay?.querySelectorAll('[data-testid="lightbox-redact-toolbar"]')).toHaveLength(0)
    expect(overlay?.querySelector('[data-testid="image-lightbox-redact-canvas"]')).toBeNull()
  })

  it('renders exactly one redact toolbar for local editable bitmaps without diagram backdrop', async() => {
    const mounted = await mountImageLightbox({
      visible: true,
      src: '/tmp/screenshot.png',
      alt: 'local png',
      isReadOnly: false
    })
    cleanups.push(mounted.cleanup)

    const overlay = document.body.querySelector('[data-testid="image-lightbox-overlay"]')
    expect(overlay?.querySelector('.inkiva-lightbox-media-wrap')?.classList.contains('is-diagram')).toBe(false)
    expect(overlay?.querySelector('[data-testid="image-lightbox-img"]')?.classList.contains('is-diagram')).toBe(false)
    expect(overlay?.querySelectorAll('[data-testid="lightbox-redact-toolbar"]')).toHaveLength(1)
    expect(overlay?.querySelectorAll('.inkiva-lightbox-divider')).toHaveLength(3)

    const mosaicBtn = overlay?.querySelector('[data-testid="lightbox-redact-mosaic"]') as HTMLButtonElement | null
    expect(mosaicBtn).not.toBeNull()
    mosaicBtn?.click()
    await nextTick()
    expect(overlay?.querySelector('[data-testid="image-lightbox-redact-canvas"]')).not.toBeNull()
  })

  it('shows readonly badge for read-only local editable bitmaps and hides redact toolbar for remote URLs', async() => {
    const readOnlyMounted = await mountImageLightbox({
      visible: true,
      src: '/tmp/screenshot.png',
      alt: 'readonly png',
      isReadOnly: true
    })
    cleanups.push(readOnlyMounted.cleanup)

    const roOverlay = document.body.querySelector('[data-testid="image-lightbox-overlay"]')
    expect(roOverlay?.querySelectorAll('[data-testid="lightbox-redact-toolbar"]')).toHaveLength(1)
    expect(roOverlay?.querySelector('[data-testid="lightbox-redact-readonly-badge"]')).not.toBeNull()

    readOnlyMounted.cleanup()

    const remoteMounted = await mountImageLightbox({
      visible: true,
      src: 'https://example.com/diagram.png',
      alt: 'remote png'
    })
    cleanups.push(remoteMounted.cleanup)

    const remoteOverlay = document.body.querySelector('[data-testid="image-lightbox-overlay"]')
    expect(remoteOverlay?.querySelector('.inkiva-lightbox-media-wrap')?.classList.contains('is-diagram')).toBe(false)
    expect(remoteOverlay?.querySelectorAll('[data-testid="lightbox-redact-toolbar"]')).toHaveLength(0)
    expect(remoteOverlay?.querySelector('[data-testid="image-lightbox-redact-canvas"]')).toBeNull()
  })

  it('defines self-contained button styles in ImageRedactToolbar.vue and 3-theme diagram backdrop in ImageLightbox.vue', () => {
    const lightboxSrc = readSrc('components/lightbox/ImageLightbox.vue')
    const redactSrc = readSrc('components/lightbox/ImageRedactToolbar.vue')

    expect(lightboxSrc).toContain('.inkiva-lightbox-media-wrap.is-diagram')
    expect(lightboxSrc).toContain('var(--surface-editor')
    expect(lightboxSrc).toContain('var(--border-default')
    expect(lightboxSrc).toContain(":global(:root[data-inkiva-appearance='dark']) .inkiva-lightbox-overlay")
    expect(lightboxSrc).toContain('padding: 24px 24px 76px')
    expect(lightboxSrc).toContain('max-width: calc(90vw - 48px)')
    expect(lightboxSrc).toContain('max-height: calc(82vh - 76px)')
    expect(lightboxSrc).toContain('flex-wrap: nowrap')

    expect(redactSrc).toContain('.inkiva-lightbox-btn {')
    expect(redactSrc).toContain('white-space: nowrap')
    expect(redactSrc).toContain('flex-shrink: 0')
    expect(redactSrc).toContain('color: #93c5fd')
    expect(redactSrc).toContain('color: #fbbf24')
  })

  it('enables diagram backdrop and light fallback for explicit isDiagram prop and remote PlantUML /svg/ URLs', async() => {
    const plantumlUrl = 'https://www.plantuml.com/plantuml/svg/SoWkIImgAStDuNBAJrBGjLDmpCbCJbMmKiX8pSd9vt98pKi1IW80'
    const plantumlMounted = await mountImageLightbox({
      visible: true,
      src: plantumlUrl,
      alt: 'PlantUML diagram'
    })
    cleanups.push(plantumlMounted.cleanup)

    const plantumlOverlay = document.body.querySelector('[data-testid="image-lightbox-overlay"]')
    const plantumlWrap = plantumlOverlay?.querySelector('.inkiva-lightbox-media-wrap')
    expect(plantumlWrap?.classList.contains('is-diagram')).toBe(true)
    expect(plantumlWrap?.classList.contains('is-diagram-light-backdrop')).toBe(true)
    expect(plantumlOverlay?.querySelectorAll('[data-testid="lightbox-redact-toolbar"]')).toHaveLength(0)

    plantumlMounted.cleanup()

    const customMounted = await mountImageLightbox({
      visible: true,
      src: 'https://diagram.example.com/render/abc123',
      alt: 'custom diagram',
      isDiagram: true,
      diagramType: 'd2'
    })
    cleanups.push(customMounted.cleanup)

    const customOverlay = document.body.querySelector('[data-testid="image-lightbox-overlay"]')
    const customWrap = customOverlay?.querySelector('.inkiva-lightbox-media-wrap')
    expect(customWrap?.classList.contains('is-diagram')).toBe(true)
    expect(customWrap?.classList.contains('is-diagram-light-backdrop')).toBe(true)
    expect(customOverlay?.querySelectorAll('[data-testid="lightbox-redact-toolbar"]')).toHaveLength(0)
  })

  it('uses adaptive theme backdrop for mermaid/vega-lite and light backdrop for non-adaptive diagram types in dark mode', async() => {
    const svgDataUrl = `data:image/svg+xml;charset=utf-8,${encodeURIComponent(
      '<svg xmlns="http://www.w3.org/2000/svg" width="400" height="200" viewBox="0 0 400 200"><text>hi</text></svg>'
    )}`

    for (const adaptiveType of ['mermaid', 'vega-lite']) {
      const mounted = await mountImageLightbox({
        visible: true,
        src: svgDataUrl,
        alt: `${adaptiveType} diagram`,
        isDiagram: true,
        diagramType: adaptiveType
      })
      const wrap = document.body.querySelector('.inkiva-lightbox-media-wrap')
      expect(wrap?.classList.contains('is-diagram')).toBe(true)
      expect(wrap?.classList.contains('is-diagram-light-backdrop')).toBe(false)
      mounted.cleanup()
    }

    for (const nonAdaptiveType of ['plantuml', 'd2', 'typst', 'flowchart', 'sequence']) {
      const mounted = await mountImageLightbox({
        visible: true,
        src: svgDataUrl,
        alt: `${nonAdaptiveType} diagram`,
        isDiagram: true,
        diagramType: nonAdaptiveType
      })
      const wrap = document.body.querySelector('.inkiva-lightbox-media-wrap')
      expect(wrap?.classList.contains('is-diagram')).toBe(true)
      expect(wrap?.classList.contains('is-diagram-light-backdrop')).toBe(true)
      mounted.cleanup()
    }

    const lightboxSrc = readSrc('components/lightbox/ImageLightbox.vue')
    expect(lightboxSrc).toContain('.inkiva-lightbox-media-wrap.is-diagram-light-backdrop')
    expect(lightboxSrc).toContain('background: #ffffff')

    const editorSrc = readSrc('components/editorWithTabs/editor.vue')
    expect(editorSrc).toContain(':is-diagram="lightboxIsDiagram"')
    expect(editorSrc).toContain(':diagram-type="lightboxDiagramType"')
    expect(editorSrc).toContain("openImageLightbox(payload.src, payload.alt ?? '', true, payload.diagramType ?? '')")
    expect(editorSrc).toContain("openImageLightbox(src, img.getAttribute('alt') ?? '', false, '')")
  })
})
