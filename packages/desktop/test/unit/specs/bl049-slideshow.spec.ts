import { readFileSync } from 'node:fs'
import { dirname, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { describe, expect, it, vi } from 'vitest'
import { Context } from '@inkiva/kernel'
import {
  clampSlideIndex,
  splitMarkdownSlides
} from '@/services/slideshow/slideshowSplitter'
import {
  SLIDESHOW_SERVICE_NAME,
  createSlideshowPlugin,
  type SlideshowServiceApi
} from '@/services/slideshow/slideshowPlugin'

describe('BL-049 slideshow splitter & @inkiva/kernel plugin', () => {
  it('skips closed YAML frontmatter and --- inside fenced code blocks', () => {
    const md = [
      '---',
      'title: Deck',
      'author: Inkiva',
      '---',
      '# Intro',
      '',
      '```markdown',
      '---',
      'not a separator',
      '```',
      '',
      '---',
      '',
      '## Second Slide',
      '~~~yaml',
      '---',
      'also fenced',
      '~~~'
    ].join('\n')

    const result = splitMarkdownSlides(md)
    expect(result.slides).toHaveLength(2)
    expect(result.slides[0].title).toBe('Intro')
    expect(result.slides[0].markdown).toContain('```markdown\n---\nnot a separator\n```')
    expect(result.slides[1].title).toBe('Second Slide')
    expect(result.slides[1].markdown).toContain('~~~yaml\n---\nalso fenced\n~~~')
  })

  it('does not swallow document when opening --- has no closing frontmatter', () => {
    const md = ['---', '# Still Slide 1', 'line 2'].join('\n')
    const result = splitMarkdownSlides(md)
    expect(result.slides.some((s) => s.markdown.includes('# Still Slide 1'))).toBe(true)
  })

  it('maps cursorLine to the corresponding starting slide index', () => {
    const md = [
      '# One',
      'line 2',
      '---',
      '# Two',
      'line 5',
      '---',
      '# Three',
      'line 8'
    ].join('\n')

    expect(splitMarkdownSlides(md, 1).initialSlideIndex).toBe(0)
    expect(splitMarkdownSlides(md, 4).initialSlideIndex).toBe(1)
    expect(splitMarkdownSlides(md, 8).initialSlideIndex).toBe(2)
    expect(splitMarkdownSlides(md, 999).initialSlideIndex).toBe(2)
  })

  it('falls back safely on empty documents and clamps slide indices', () => {
    const empty = splitMarkdownSlides('')
    expect(empty.slides).toHaveLength(1)
    expect(empty.slides[0].markdown).toBe('')
    expect(empty.initialSlideIndex).toBe(0)

    expect(clampSlideIndex(-5, 4)).toBe(0)
    expect(clampSlideIndex(10, 4)).toBe(3)
    expect(clampSlideIndex(2, 4)).toBe(2)
    expect(clampSlideIndex(1, 0)).toBe(0)
  })

  it('registers and disposes cleanly via @inkiva/kernel Context and ctx.effect()', () => {
    const ctx = new Context()
    const onStart = vi.fn()
    const onStop = vi.fn()
    const disposeListener = vi.fn()

    const handle = ctx.plugin(
      createSlideshowPlugin({
        onStart,
        onStop,
        subscribe: () => disposeListener
      })
    )

    const svc = ctx.get<SlideshowServiceApi>(SLIDESHOW_SERVICE_NAME)
    expect(svc).toBeDefined()
    svc!.startFromBeginning()
    expect(onStart).toHaveBeenCalledWith({ fromCursor: false })
    svc!.startFromCursor()
    expect(onStart).toHaveBeenCalledWith({ fromCursor: true })
    svc!.stop()
    expect(onStop).toHaveBeenCalledTimes(1)

    handle.dispose()
    expect(disposeListener).toHaveBeenCalledTimes(1)
    expect(ctx.get(SLIDESHOW_SERVICE_NAME)).toBeUndefined()
  })

  it('SlideshowOverlay reuses resolveLocalImageSrc and sanitizes slideHtml via EXPORT_DOMPURIFY_CONFIG', () => {
    const specDir = dirname(fileURLToPath(import.meta.url))
    const vueSrc = readFileSync(
      resolve(specDir, '../../../src/renderer/src/components/slideshow/SlideshowOverlay.vue'),
      'utf8'
    )
    expect(vueSrc).toContain("from '@/util/resolveImageSrc'")
    expect(vueSrc).toContain('resolveLocalImageSrc(src, dirname)')
    const rawFilePrefix = 'file://' + '$' + '{window.path.resolve(dirname, src)}'
    expect(vueSrc).not.toContain(rawFilePrefix)
    expect(vueSrc).toContain("from '@/util/dompurify'")
    expect(vueSrc).toMatch(/slideHtml\.value\s*=\s*sanitize\(\s*rewriteLocalImages\(rendered,\s*props\.pathname\),\s*EXPORT_DOMPURIFY_CONFIG\s*\)/)
  })
})
