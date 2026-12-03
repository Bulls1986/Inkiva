import { describe, expect, it } from 'vitest'
import { extractLocalImagePaths } from '@/components/exportSettings/previewVersions'
import {
  parseSrcsetCandidates,
  rewriteAuthorImageSources
} from '@shared/pdf/authorImageHtml'

describe('Layer 2: S-01 / C-04 srcset & <picture> candidate parsing and local path extraction', () => {
  it('parses srcset preserving commas inside data:image URIs', () => {
    const parsed = parseSrcsetCandidates(
      'data:image/png;base64,AAA,BBB 1x, ./assets/hi-res.png 2x, https://cdn.example.com/p.webp 800w'
    )
    expect(parsed).toEqual([
      { url: 'data:image/png;base64,AAA,BBB', descriptor: '1x' },
      { url: './assets/hi-res.png', descriptor: '2x' },
      { url: 'https://cdn.example.com/p.webp', descriptor: '800w' }
    ])
  })

  it('rewrites relative <source srcset> and <img srcset> paths to document-anchored file:// URLs', () => {
    const input =
      '<picture>' +
      '<source media="print" srcset="./print-1x.png 1x, ./print-2x.png 2x">' +
      '<img src="./fallback.png" srcset="data:image/svg+xml;utf8,<svg></svg> 1x, ../shared/hi.jpg 2x" alt="photo">' +
      '</picture>'

    const out = rewriteAuthorImageSources(input, (src) =>
      src.startsWith('.') ? `file:///E:/docs/${src.replace(/^\.\//, '')}` : src
    )
    expect(out).toContain('srcset="file:///E:/docs/print-1x.png 1x, file:///E:/docs/print-2x.png 2x"')
    expect(out).toContain('src="file:///E:/docs/fallback.png"')
    expect(out).toContain('file:///E:/docs/../shared/hi.jpg 2x')
  })

  it('extractLocalImagePaths collects <source srcset> and <img srcset> local paths while ignoring generated diagrams', () => {
    const html =
      '<div class="mermaid"><svg><img src="file:///E:/docs/diagram-internal.png"></svg></div>' +
      '<picture>' +
      '<source media="print" srcset="file:///E:/docs/print-1x.png 1x, file:///E:/docs/print-2x.png 2x">' +
      '<img src="file:///E:/docs/fallback.png" srcset="file:///E:/docs/alt.webp 400w">' +
      '</picture>'

    expect(extractLocalImagePaths(html)).toEqual([
      'E:/docs/print-1x.png',
      'E:/docs/print-2x.png',
      'E:/docs/fallback.png',
      'E:/docs/alt.webp'
    ])
  })

  it('strips localhost in fileUrlToLocalPath even when URI decoding throws on malformed percent sequences', async() => {
    const { fileUrlToLocalPath } = await import('@shared/pdf/authorImageHtml')
    expect(fileUrlToLocalPath('file://localhost/E:/docs/bad%ZZ.png')).toBe('E:/docs/bad%ZZ.png')
  })
})
