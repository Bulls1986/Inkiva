import { readFileSync } from 'node:fs'
import { dirname, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { describe, expect, it } from 'vitest'
import { DEFAULT_QUIT_BUDGET_MS } from '../../../src/main/pdfPreview/imageDimensionStore'
import {
  buildKnownDimensionsMap,
  computePdfLayoutSignature,
  extractAuthorImageReferencesFromMarkdown,
  matchDecodedEvidenceToRef,
  normalizeSourceIdentityUrl
} from '../../../src/shared/pdf/authorImageDimensions'

const here = dirname(fileURLToPath(import.meta.url))
const desktopRoot = resolve(here, '../../..')

describe('Layer 3/4: Markdown author image extraction, dimension priority & PR-A closeout', () => {
  it('extracts markdown, reference, and html image declarations with deterministic occurrenceKey and context', () => {
    const md = [
      '# Title',
      '',
      'First paragraph before.',
      '',
      '![First pic](images/one.png)',
      '',
      'Between first and second.',
      '',
      '![Ref pic][badge]',
      '',
      'Before html image.',
      '',
      '<img src="images/html.png" alt="HTML box" width="320" height="180">',
      '',
      '[badge]: https://example.com/badge.png'
    ].join('\n')

    const refs = extractAuthorImageReferencesFromMarkdown(md, (raw) =>
      raw.startsWith('http') ? raw : `file:///E:/doc/${raw}`
    )

    expect(refs).toHaveLength(3)
    expect(refs[0]).toMatchObject({
      index: 0,
      occurrenceKey: 'occ-0',
      syntaxKind: 'markdown',
      rawSrc: 'images/one.png',
      sourceIdentity: 'file:///E:/doc/images/one.png',
      prevContext: 'First paragraph before.',
      nextContext: 'Between first and second.'
    })
    expect(refs[1]).toMatchObject({
      index: 1,
      occurrenceKey: 'occ-1',
      syntaxKind: 'reference',
      refLabel: 'badge',
      rawSrc: 'https://example.com/badge.png',
      sourceIdentity: 'https://example.com/badge.png'
    })
    expect(refs[2]).toMatchObject({
      index: 2,
      occurrenceKey: 'occ-2',
      syntaxKind: 'html',
      rawSrc: 'images/html.png',
      declaredWidth: '320',
      declaredHeight: '180'
    })
  })

  it('resolves knownDimensions using PDF frame when layoutSignature matches, and falls back to natural aspect ratio when layout changed', () => {
    const sigA = computePdfLayoutSignature({ pageSize: 'A4', pageMarginLeft: 15, pageMarginRight: 15 })
    const sigB = computePdfLayoutSignature({ pageSize: 'A4', pageMarginLeft: 30, pageMarginRight: 30 })

    const refs = extractAuthorImageReferencesFromMarkdown(
      '![A](a.png)\n\n![B](b.png)\n',
      (r) => `file:///E:/doc/${r}`
    )

    const sameLayout = buildKnownDimensionsMap(
      refs,
      [
        {
          origin: 'pdf',
          naturalWidth: 1600,
          naturalHeight: 800,
          lastBoxWidth: 680,
          lastBoxHeight: 340,
          layoutSignature: sigA
        },
        {
          origin: 'editor',
          naturalWidth: 400,
          naturalHeight: 200
        }
      ],
      sigA
    )
    expect(sameLayout['0']).toEqual({ width: 680, height: 340 })
    expect(sameLayout['1']).toEqual({ width: 400, height: 200 })

    const changedLayout = buildKnownDimensionsMap(
      refs,
      [
        {
          origin: 'pdf',
          naturalWidth: 1600,
          naturalHeight: 800,
          lastBoxWidth: 680,
          lastBoxHeight: 340,
          layoutSignature: sigA
        },
        null
      ],
      sigB
    )
    // Layout changed: must NOT reuse stale 680x340 PDF box, fall back to natural dimensions for recalculation.
    expect(changedLayout['0']).toEqual({ width: 1600, height: 800 })
    expect(changedLayout['1']).toBeUndefined()
  })

  it('PR-A closeout: unifies SHUTDOWN_FLUSH_BUDGET_MS to DEFAULT_QUIT_BUDGET_MS (1500ms)', () => {
    const mainSrc = readFileSync(resolve(desktopRoot, 'src/main/index.ts'), 'utf8')
    const svcSrc = readFileSync(resolve(desktopRoot, 'src/main/pdfPreview/imageDimensionService.ts'), 'utf8')
    expect(DEFAULT_QUIT_BUDGET_MS).toBe(1500)
    expect(mainSrc).toContain('DEFAULT_QUIT_BUDGET_MS')
    expect(svcSrc).toContain('DEFAULT_QUIT_BUDGET_MS')
  })

  it('normalizes file:// URLs across Muya and Windows paths and disambiguates decoded evidence safely', () => {
    expect(normalizeSourceIdentityUrl('file://E:/docs/pic.png')).toBe('file://e:/docs/pic.png')
    expect(normalizeSourceIdentityUrl('file://e:\\docs\\pic.png')).toBe('file://e:/docs/pic.png')
    expect(normalizeSourceIdentityUrl('file:///E:/docs/pic.png')).toBe('file://e:/docs/pic.png')
    expect(normalizeSourceIdentityUrl('file://localhost/E:/docs/pic.png')).toBe('file://e:/docs/pic.png')
    expect(normalizeSourceIdentityUrl('https://Example.COM/a.png')).toBe('https://Example.COM/a.png')

    const md = [
      'Context A ![shared](dup.png)',
      '',
      'Context B ![shared](dup.png)',
      '',
      'Context C ![unique](uniq.png)'
    ].join('\n')
    const refs = extractAuthorImageReferencesFromMarkdown(md, (raw) =>
      normalizeSourceIdentityUrl(`file://E:\\doc\\${raw}`)
    )

    expect(
      matchDecodedEvidenceToRef(
        { rawSrc: 'dup.png', sourceUrl: 'file://E:/doc/dup.png', alt: 'shared' },
        refs
      )
    ).toBeNull()

    expect(
      matchDecodedEvidenceToRef(
        { rawSrc: 'uniq.png', sourceUrl: 'file://E:/doc/uniq.png', alt: 'unique' },
        refs
      )?.occurrenceKey
    ).toBe('occ-2')
  })
})
