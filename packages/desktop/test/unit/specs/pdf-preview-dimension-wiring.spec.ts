import { readFileSync } from 'node:fs'
import { dirname, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { describe, expect, it } from 'vitest'
import { DEFAULT_QUIT_BUDGET_MS } from '../../../src/main/pdfPreview/imageDimensionStore'
import {
  buildKnownDimensionsMap,
  computePdfLayoutSignature,
  extractAuthorImageReferencesFromMarkdown,
  isResolvedDimensionCompatible,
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

  it('Arch-P1-1: strips Front Matter, HTML comments, fenced refDefs, skips undefined refs, and supports angle-bracket & srcset-only imgs', () => {
    const md = [
      '---',
      'cover: ![yaml-ignored](yaml.png)',
      '---',
      '',
      '<!-- ![single-line-comment](c1.png) -->',
      '',
      'Visible text <!-- ![inline-comment](c2.png) --> continues.',
      '',
      '```markdown',
      '![fenced-ignored](fenced.png)',
      '[undef-in-fence]: https://example.com/in-fence.png',
      '```',
      '',
      'Undefined ![missing-ref][undef-in-fence] stays text.',
      '',
      '![Spaced](<folder with space/my pic.png> "t")',
      '',
      '<img srcset="srcset-only.png 2x, srcset-3x.png 3x" alt="SrcsetOnly">'
    ].join('\n')

    const refs = extractAuthorImageReferencesFromMarkdown(md, (raw) => `file:///E:/doc/${raw}`)
    expect(refs.map((r) => ({ idx: r.index, key: r.occurrenceKey, src: r.rawSrc }))).toEqual([
      { idx: 0, key: 'occ-0', src: 'folder with space/my pic.png' },
      { idx: 1, key: 'occ-1', src: 'srcset-only.png' }
    ])

    const compatOk = isResolvedDimensionCompatible(refs[0], 'file:///E:/doc/folder%20with%20space/my%20pic.png')
    const compatBad = isResolvedDimensionCompatible(refs[0], 'file:///E:/doc/other-image.png')
    expect(compatOk).toBe(true)
    expect(compatBad).toBe(false)

    // buildKnownDimensionsMap preserves sourceIdentity/rawSrc for shell-side verification & rejects mismatched sourceIdentity.
    const sig = computePdfLayoutSignature({ pageSize: 'A4', theme: 'academic' })
    const map = buildKnownDimensionsMap(
      refs,
      [
        {
          origin: 'editor',
          naturalWidth: 640,
          naturalHeight: 320,
          sourceIdentity: 'file://e:/doc/wrong-other.png'
        } as unknown as Parameters<typeof buildKnownDimensionsMap>[1][number],
        {
          origin: 'editor',
          naturalWidth: 400,
          naturalHeight: 200
        }
      ],
      sig
    )
    expect(map['0']).toBeUndefined()
    expect(map['1']).toEqual({ width: 400, height: 200 })
  })

  it('Arch-P1-2: decodes file:// encodings, canonicalizes UNC hosts, blocks cross-dir rawSrc fallback, and distinguishes theme in layoutSignature', () => {
    expect(normalizeSourceIdentityUrl('file:///E:/docs/a%20b%23c.png?v=1#hash')).toBe('file://e:/docs/a b#c.png')
    expect(normalizeSourceIdentityUrl('file://\\\\Server\\Share\\pic%201.png')).toBe('file://server/Share/pic 1.png')
    expect(normalizeSourceIdentityUrl('file://SERVER/Share/pic%201.png')).toBe('file://server/Share/pic 1.png')
    expect(normalizeSourceIdentityUrl('file:///E:/bad%ZZname.png')).toBe('file://e:/bad%ZZname.png')

    const tabBRefs = extractAuthorImageReferencesFromMarkdown('![logo](./logo.png)', (raw) =>
      normalizeSourceIdentityUrl(`file:///E:/projB/${raw.replace(/^\.\//, '')}`)
    )
    // Tab A decoded event for projA/logo.png MUST NOT match Tab B's ./logo.png via rawSrc fallback.
    expect(
      matchDecodedEvidenceToRef(
        { rawSrc: './logo.png', sourceUrl: 'file:///E:/projA/logo.png', alt: 'logo' },
        tabBRefs
      )
    ).toBeNull()

    expect(computePdfLayoutSignature({ pageSize: 'A4', theme: 'academic' })).not.toBe(
      computePdfLayoutSignature({ pageSize: 'A4', theme: 'liber' })
    )
    expect(computePdfLayoutSignature({ pageSize: 'A4', pageNumbers: false })).not.toBe(
      computePdfLayoutSignature({ pageSize: 'A4', pageNumbers: true, pageNumberPattern: 'Page %page% / %total%' })
    )
  })

  it('normalizes inkiva-media:// URLs to canonical file:// identities for editor->PDF matching', () => {
    expect(
      normalizeSourceIdentityUrl(
        `inkiva-media://local?path=${encodeURIComponent('/tmp/workspace/editor-only.png')}`
      )
    ).toBe('file:///tmp/workspace/editor-only.png')
    expect(
      normalizeSourceIdentityUrl(
        `inkiva-media://local?path=${encodeURIComponent('/tmp/doc/a b#c?d.png')}&mucache=42#frag`
      )
    ).toBe('file:///tmp/doc/a b#c?d.png')
    expect(
      normalizeSourceIdentityUrl(
        `inkiva-media://local?path=${encodeURIComponent('E:\\docs\\pic 1.png')}&mucache=3`
      )
    ).toBe('file://e:/docs/pic 1.png')
    expect(
      normalizeSourceIdentityUrl(
        `inkiva-media://local?path=${encodeURIComponent('\\\\Server\\Share\\pic 1.png')}`
      )
    ).toBe('file://server/Share/pic 1.png')
    expect(
      normalizeSourceIdentityUrl(
        `inkiva-media://local?path=${encodeURIComponent('/tmp/bad%ZZname.png')}`
      )
    ).toBe('file:///tmp/bad%ZZname.png')

    // Invalid or non-local inkiva-media URLs must never collapse onto a local file:// identity.
    const badHost = `inkiva-media://evil?path=${encodeURIComponent('/tmp/workspace/editor-only.png')}`
    expect(normalizeSourceIdentityUrl(badHost)).toBe(badHost)
    expect(normalizeSourceIdentityUrl('inkiva-media://local?path=')).toBe('inkiva-media://local?path=')
    expect(normalizeSourceIdentityUrl('inkiva-media://local?path=%2Ftmp%2Fa%00b.png')).toBe(
      'inkiva-media://local?path=%2Ftmp%2Fa%00b.png'
    )

    const md = [
      '![编辑器解码后即删除](editor-only.png)',
      '',
      '重复 ![重名图](dup.png) 验证歧义。',
      '',
      '重复 ![重名图](dup.png) 验证歧义。'
    ].join('\n')
    const refs = extractAuthorImageReferencesFromMarkdown(md, (raw) =>
      normalizeSourceIdentityUrl(`file:///tmp/workspace/${raw}`)
    )

    // Live editor emits inkiva-media:// while export refs resolve to file://.
    expect(
      matchDecodedEvidenceToRef(
        {
          rawSrc: 'editor-only.png',
          sourceUrl: `inkiva-media://local?path=${encodeURIComponent('/tmp/workspace/editor-only.png')}`,
          alt: '编辑器解码后即删除'
        },
        refs
      )?.occurrenceKey
    ).toBe('occ-0')

    // Duplicate ambiguity guard and cross-directory isolation still hold.
    expect(
      matchDecodedEvidenceToRef(
        {
          rawSrc: 'dup.png',
          sourceUrl: `inkiva-media://local?path=${encodeURIComponent('/tmp/workspace/dup.png')}`,
          alt: '重名图'
        },
        refs
      )
    ).toBeNull()
    expect(
      matchDecodedEvidenceToRef(
        {
          rawSrc: 'editor-only.png',
          sourceUrl: `inkiva-media://local?path=${encodeURIComponent('/tmp/other/editor-only.png')}`,
          alt: '编辑器解码后即删除'
        },
        refs
      )
    ).toBeNull()

    expect(
      isResolvedDimensionCompatible(
        refs[0],
        `inkiva-media://local?path=${encodeURIComponent('/tmp/workspace/editor-only.png')}`
      )
    ).toBe(true)
    expect(
      isResolvedDimensionCompatible(
        refs[0],
        `inkiva-media://local?path=${encodeURIComponent('/tmp/other/editor-only.png')}`
      )
    ).toBe(false)
  })
})
