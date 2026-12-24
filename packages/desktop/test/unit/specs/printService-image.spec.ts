import { describe, it, expect, vi } from 'vitest'

// `resolveLocalImageSrc` reads `window.DIRNAME` + `window.path.resolve` for the
// relative-resolve branch. Stub those preload surfaces before the hoisted
// import runs (copied from exportHtml.spec.ts). The function is otherwise a
// pure string transform — no Muya/engine needed.
vi.hoisted(() => {
  const w = globalThis as unknown as {
    window?: {
      path?: {
        sep: string
        join?: (...parts: string[]) => string
        resolve?: (...parts: string[]) => string
      }
      DIRNAME?: string
    }
  }
  w.window ??= {}
  w.window.path ??= {
    sep: '/',
    join: (...parts: string[]) => parts.join('/'),
    resolve: (...parts: string[]) =>
      parts.join('/').replace(/\/\.\//g, '/').replace(/\/{2,}/g, '/')
  }
  w.window.DIRNAME = '/docs'
})

import { resolveLocalImageSrc } from '@/util/resolveImageSrc'
import { resolveLocalLinkHref } from '@/util/resolveLinkHref'
import { fileUrlToLocalPath } from '@shared/pdf/authorImageHtml'

// Branch coverage the exportHtml.spec.ts wrapper does NOT exercise (it only
// covers the relative-resolve and http-untouched paths). Driving the exported
// fn directly here pins the absolute / drive / UNC / data: / extensionless /
// already-file:// / https branches (issue 230 / GH#678).
describe('resolveLocalImageSrc — branch coverage', () => {
  it('(a) POSIX absolute image path → file:// (no double slash)', () => {
    expect(resolveLocalImageSrc('/tmp/b.png')).toBe('file:///tmp/b.png')
  })

  it('(b) Windows drive image path → file:// preserving backslashes', () => {
    expect(resolveLocalImageSrc('C:\\pics\\b.png')).toBe('file://C:\\pics\\b.png')
  })

  it('(c) UNC image path → file:// preserving the \\\\host prefix', () => {
    expect(resolveLocalImageSrc('\\\\host\\share\\c.png')).toBe(
      'file://\\\\host\\share\\c.png'
    )
  })

  it('(d) data: URI is left untouched (no file:// prefix)', () => {
    const src = 'data:image/png;base64,iVBORw0KGgo='
    expect(resolveLocalImageSrc(src)).toBe(src)
  })

  it('(e) extensionless absolute server path is NOT rewritten to file://', () => {
    // No recognised image extension before `?`/end → IMAGE_EXT_REG gate fails,
    // so `/api/image?id=1` must NOT become `file:///api/image…`.
    expect(resolveLocalImageSrc('/api/image?id=1')).toBe('/api/image?id=1')
  })

  it('(f) already-file:// src is left untouched (no file://file://…)', () => {
    expect(resolveLocalImageSrc('file:///docs/a.png')).toBe('file:///docs/a.png')
  })

  it('(g) https URL is left untouched', () => {
    expect(resolveLocalImageSrc('https://example.com/a.png')).toBe(
      'https://example.com/a.png'
    )
  })

  it('absolute path with a query keeps its extension recognised (POSIX → file://)', () => {
    // `.png` immediately followed by `?` still matches IMAGE_EXT_REG.
    expect(resolveLocalImageSrc('/tmp/b.png?v=2')).toBe('file:///tmp/b.png?v=2')
  })

  it('empty / falsy src is returned as-is', () => {
    expect(resolveLocalImageSrc('')).toBe('')
  })

  it('percent-encodes #, ?, %, and spaces in file:// image URLs without double-encoding or losing separators/drive letters', () => {
    expect(resolveLocalImageSrc('/tmp/a#1.png')).toBe('file:///tmp/a%231.png')
    expect(resolveLocalImageSrc('/tmp/a?1.png')).toBe('file:///tmp/a%3F1.png')
    expect(resolveLocalImageSrc('/tmp/100% done.png')).toBe('file:///tmp/100%25%20done.png')
    expect(resolveLocalImageSrc('/tmp/my%20img%231.png')).toBe('file:///tmp/my%20img%231.png')
    expect(resolveLocalImageSrc('/tmp/a?1.png?v=2')).toBe('file:///tmp/a%3F1.png?v=2')
    expect(resolveLocalImageSrc('C:\\pics\\my img#1.png')).toBe('file://C:\\pics\\my%20img%231.png')
    expect(resolveLocalImageSrc('\\\\host\\share\\100% c.png')).toBe('file://\\\\host\\share\\100%25%20c.png')

    // Round-trip consistency with downstream main-process decoding (fileUrlToLocalPath)
    expect(fileUrlToLocalPath(resolveLocalImageSrc('/tmp/a#1.png'))).toBe('/tmp/a#1.png')
    expect(fileUrlToLocalPath(resolveLocalImageSrc('/tmp/a?1.png'))).toBe('/tmp/a?1.png')
    expect(fileUrlToLocalPath(resolveLocalImageSrc('/tmp/100% done.png'))).toBe('/tmp/100% done.png')
    expect(fileUrlToLocalPath(resolveLocalImageSrc('/tmp/a?1.png?v=2'))).toBe('/tmp/a?1.png')
    expect(fileUrlToLocalPath(resolveLocalImageSrc('C:\\pics\\my img#1.png'))).toBe('C:\\pics\\my img#1.png')
  })

  it('recognises avif, bmp, tiff, tif, and ico local image extensions (P2-6)', () => {
    expect(resolveLocalImageSrc('/tmp/hero.avif')).toBe('file:///tmp/hero.avif')
    expect(resolveLocalImageSrc('/tmp/hero.AVIF?v=1')).toBe('file:///tmp/hero.AVIF?v=1')
    expect(resolveLocalImageSrc('./logo.bmp')).toBe('file:///docs/logo.bmp')
    expect(resolveLocalImageSrc('/tmp/scan.tiff')).toBe('file:///tmp/scan.tiff')
    expect(resolveLocalImageSrc('/tmp/scan.tif')).toBe('file:///tmp/scan.tif')
    expect(resolveLocalImageSrc('./favicon.ico')).toBe('file:///docs/favicon.ico')
  })

  it('R5-5-3: preserves #fragment on local image paths and leaves blob:/custom URL schemes untouched', () => {
    expect(resolveLocalImageSrc('diagram.svg#dark', '/docs')).toBe('file:///docs/diagram.svg#dark')
    expect(resolveLocalImageSrc('photo.png#zoom=2', '/docs')).toBe('file:///docs/photo.png#zoom=2')
    expect(resolveLocalImageSrc('/tmp/b.png?v=2#top')).toBe('file:///tmp/b.png?v=2#top')
    expect(resolveLocalImageSrc('blob:https://example.com/1234.png', '/docs')).toBe(
      'blob:https://example.com/1234.png'
    )
    expect(resolveLocalImageSrc('custom-asset://local/a.png', '/docs')).toBe(
      'custom-asset://local/a.png'
    )
    // Windows drive paths are NOT treated as URL schemes.
    expect(resolveLocalImageSrc('C:\\pics\\b.png')).toBe('file://C:\\pics\\b.png')
  })
})

describe('resolveLocalLinkHref — URL encoding', () => {
  it('encodes #, ?, %, and spaces per segment while preserving drive letters, schemes, and fragments', () => {
    expect(resolveLocalLinkHref('#heading')).toBe('#heading')
    expect(resolveLocalLinkHref('https://example.com/a#b')).toBe('https://example.com/a#b')
    expect(resolveLocalLinkHref('./what?.md')).toBe('file:///docs/what%3F.md')
    expect(resolveLocalLinkHref('./a#1.md')).toBe('file:///docs/a%231.md')
    expect(resolveLocalLinkHref('./100% doc.pdf')).toBe('file:///docs/100%25%20doc.pdf')
    expect(resolveLocalLinkHref('./already%20encoded.pdf')).toBe('file:///docs/already%20encoded.pdf')
    expect(resolveLocalLinkHref('C:\\docs\\what?.md')).toBe('file://C:\\docs\\what%3F.md')
    expect(resolveLocalLinkHref('\\\\server\\share\\a#1.pdf')).toBe('file://\\\\server\\share\\a%231.pdf')
  })
})
