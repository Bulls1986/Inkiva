import { promises as fs } from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { performance } from 'node:perf_hooks'
import { describe, expect, it, vi } from 'vitest'
import type {
  ReviewAnnotation,
  ReviewAnnotationDocumentRecord
} from '../../../src/shared/types/reviewAnnotation'
import { fileIdentity } from '../../../src/main/documentState/collapseStateStore'
import { reanchorReviewAnnotations } from '../../../src/main/documentState/reviewAnnotationReanchor'
import {
  isReviewAnnotationDocumentRecord,
  ReviewAnnotationStore
} from '../../../src/main/documentState/reviewAnnotationStore'
import { buildReviewPrompt } from '../../../src/main/documentState/reviewPromptBuilder'
import {
  createAtomicUserDataSidecarStore,
  SidecarMetadataStore
} from '../../../src/main/documentState/sidecarMetadataStore'

vi.mock('electron', () => ({
  app: {
    getPath: () => os.tmpdir()
  }
}))

const makeAnnotation = (overrides: Partial<ReviewAnnotation> = {}): ReviewAnnotation => ({
  id: overrides.id ?? 'ann-1',
  comment: overrides.comment ?? 'Clarify this section',
  status: overrides.status ?? 'open',
  anchorState: overrides.anchorState ?? 'exact',
  anchor: {
    startLine: 2,
    endLine: 2,
    quote: 'Alpha target line',
    prefixContext: 'Intro line',
    suffixContext: 'Outro line',
    headingPath: ['Overview'],
    ...overrides.anchor
  },
  lastKnownStartLine: overrides.lastKnownStartLine ?? overrides.anchor?.startLine ?? 2,
  lastKnownEndLine: overrides.lastKnownEndLine ?? overrides.anchor?.endLine ?? 2,
  createdAt: overrides.createdAt ?? 1000,
  updatedAt: overrides.updatedAt ?? 1000
})

describe('BL-038 SidecarMetadataStore, ReviewAnnotationStore, Reanchor & PromptBuilder', () => {
  it('SidecarMetadataStore handles corrupted JSON, concurrent writes, LRU eviction, and saveSync', async() => {
    const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'inkiva-sidecar-'))
    const storeFile = path.join(dir, 'sidecar-test.json')

    try {
      await fs.writeFile(storeFile, '{corrupted json!!!', 'utf8')
      let tick = 100
      const store = createAtomicUserDataSidecarStore<{ updatedAt: number; label: string }>({
        filePath: storeFile,
        maxEntries: 3,
        now: () => ++tick
      })

      expect(await store.get('missing')).toBeNull()

      await Promise.all([
        store.set('k1', { updatedAt: 10, label: 'first' }),
        store.set('k2', { updatedAt: 20, label: 'second' }),
        store.set('k3', { updatedAt: 30, label: 'third' }),
        store.set('k4', { updatedAt: 40, label: 'fourth' })
      ])

      // k1 (oldest updatedAt=10) must be evicted by maxEntries=3 LRU cap.
      expect(await store.get('k1')).toBeNull()
      expect((await store.get('k2'))?.label).toBe('second')
      expect((await store.get('k4'))?.label).toBe('fourth')

      expect(store.saveSync('k5', { updatedAt: 50, label: 'fifth' })).toBe(true)
      expect((await store.get('k5'))?.label).toBe('fifth')
      expect(await store.get('k2')).toBeNull()
    } finally {
      await fs.rm(dir, { recursive: true, force: true })
    }
  })

  it('persists annotations with zero workspace pollution, supports rekey and external realpath fallback', async() => {
    const workspaceDir = await fs.mkdtemp(path.join(os.tmpdir(), 'inkiva-ws-'))
    const sidecarDir = await fs.mkdtemp(path.join(os.tmpdir(), 'inkiva-ud-'))
    const mdPath = path.join(workspaceDir, 'plan.md')
    const sidecarPath = path.join(sidecarDir, 'review-annotations-v1.json')

    try {
      const initialContent = ['# Plan', 'Target requirement line', 'Footer'].join('\n')
      await fs.writeFile(mdPath, initialContent, 'utf8')
      const beforeStat = await fs.stat(mdPath)
      const beforeDirEntries = await fs.readdir(workspaceDir)

      const sidecar = createAtomicUserDataSidecarStore<ReviewAnnotationDocumentRecord>({
        filePath: sidecarPath,
        validateEntry: isReviewAnnotationDocumentRecord
      })
      const store = new ReviewAnnotationStore({
        store: sidecar,
        identity: fileIdentity,
        realpath: (target) => fs.realpath(target),
        readFile: (target) => fs.readFile(target, 'utf8')
      })

      const saved = await store.save(mdPath, [
        makeAnnotation({
          id: 'a1',
          anchor: {
            startLine: 2,
            endLine: 2,
            quote: 'Target requirement line'
          }
        })
      ])
      expect(saved).not.toBeNull()

      // Zero workspace pollution: target file bytes, mtime, and directory listing unchanged.
      const afterStat = await fs.stat(mdPath)
      const afterDirEntries = await fs.readdir(workspaceDir)
      expect(await fs.readFile(mdPath, 'utf8')).toBe(initialContent)
      expect(afterStat.mtimeMs).toBe(beforeStat.mtimeMs)
      expect(afterDirEntries).toEqual(beforeDirEntries)

      // Simulate app-initiated atomic save rekey.
      const oldIdentity = saved!.identity
      const syntheticNextIdentity = `${oldIdentity}-rekeyed`
      expect(await store.rekey(oldIdentity, syntheticNextIdentity)).toBe(true)
      const rekeyedEntry = await sidecar.get(syntheticNextIdentity)
      expect(rekeyedEntry?.identity).toBe(syntheticNextIdentity)

      // Simulate external tool tmp -> rename replacing inode and shifting line numbers.
      const tmpExternal = path.join(workspaceDir, 'plan.md.tmp')
      const shiftedContent = [
        '# Plan',
        'Inserted line 1',
        'Inserted line 2',
        'Target requirement line',
        'Footer'
      ].join('\n')
      await fs.writeFile(tmpExternal, shiftedContent, 'utf8')
      await fs.rename(tmpExternal, mdPath)

      const loaded = await store.load(mdPath)
      expect(loaded).not.toBeNull()
      expect(loaded?.annotations).toHaveLength(1)
      expect(loaded?.annotations[0].anchorState).toBe('reanchored')
      expect(loaded?.annotations[0].anchor.startLine).toBe(4)
      expect(loaded?.annotations[0].anchor.endLine).toBe(4)
    } finally {
      await fs.rm(workspaceDir, { recursive: true, force: true })
      await fs.rm(sidecarDir, { recursive: true, force: true })
    }
  })

  it('reanchors across L1-L5 tiers safely without RegExp injection and meets <10ms on 50K lines', () => {
    // L1 exact
    const docL1 = ['# Overview', 'Alpha target line', 'Outro line'].join('\n')
    const resL1 = reanchorReviewAnnotations([makeAnnotation()], docL1)
    expect(resL1[0].anchorState).toBe('exact')
    expect(resL1[0].anchor.startLine).toBe(2)

    // L2 +/-80 sliding window with duplicate quote disambiguated by heading & context
    const docL2 = [
      '# Section A',
      'Duplicate line',
      'Different suffix',
      '',
      '# Overview',
      'Intro line',
      'Duplicate line',
      'Outro line'
    ].join('\n')
    const resL2 = reanchorReviewAnnotations(
      [
        makeAnnotation({
          anchor: {
            startLine: 4,
            endLine: 4,
            quote: 'Duplicate line',
            prefixContext: 'Intro line',
            suffixContext: 'Outro line',
            headingPath: ['Overview']
          }
        })
      ],
      docL2
    )
    expect(resL2[0].anchorState).toBe('reanchored')
    expect(resL2[0].anchor.startLine).toBe(7)

    // L3 full-document exact fallback with RegExp metacharacters (quote >= 8 chars)
    const regexQuote = 'Match [this].*(value)+?$ literally'
    const filler = Array.from({ length: 140 }, (_, i) => `filler line ${i}`).join('\n')
    const docL3 = `${filler}\n${regexQuote}\nend`
    const resL3 = reanchorReviewAnnotations(
      [
        makeAnnotation({
          anchor: { startLine: 2, endLine: 2, quote: regexQuote }
        })
      ],
      docL3
    )
    expect(resL3[0].anchorState).toBe('reanchored')
    expect(resL3[0].anchor.startLine).toBe(141)

    // L4 whitespace-normalized fuzzy match within +/-80 window
    const docL4 = ['# Overview', 'line 1', 'Alpha    target\t  line', 'Outro'].join('\n')
    const resL4 = reanchorReviewAnnotations([makeAnnotation()], docL4)
    expect(resL4[0].anchorState).toBe('fuzzy-reanchored')
    expect(resL4[0].anchor.startLine).toBe(3)

    // L5 orphaned fallback preserves annotation and lastKnown* lines
    const resL5 = reanchorReviewAnnotations(
      [
        makeAnnotation({
          id: 'ann-orphan',
          anchor: { startLine: 12, endLine: 18, quote: 'Deleted paragraph content' },
          lastKnownStartLine: 12,
          lastKnownEndLine: 18
        })
      ],
      '# Totally new document\nNothing matches here.'
    )
    expect(resL5[0].anchorState).toBe('orphaned')
    expect(resL5[0].comment).toBe('Clarify this section')
    expect(resL5[0].lastKnownStartLine).toBe(12)
    expect(resL5[0].lastKnownEndLine).toBe(18)

    // Multi-line partial-line selections (< 8 chars and >= 8 chars) in L1 and L2 + trailing newline
    const partialDoc = ['# Title', 'Before foo', 'bar After', 'Tail'].join('\n')
    const partialL1Short = reanchorReviewAnnotations(
      [
        makeAnnotation({
          id: 'partial-l1-short',
          anchor: { startLine: 2, endLine: 3, quote: 'foo\nbar' }
        })
      ],
      partialDoc
    )
    expect(partialL1Short[0].anchorState).toBe('exact')
    expect(partialL1Short[0].anchor.startLine).toBe(2)
    expect(partialL1Short[0].anchor.endLine).toBe(3)

    const partialShiftedDoc = ['# Title', 'Inserted 1', 'Inserted 2', 'Before foo', 'bar After', 'Tail'].join('\n')
    const partialL2Short = reanchorReviewAnnotations(
      [
        makeAnnotation({
          id: 'partial-l2-short',
          anchor: { startLine: 2, endLine: 3, quote: 'foo\nbar' }
        })
      ],
      partialShiftedDoc
    )
    expect(partialL2Short[0].anchorState).toBe('reanchored')
    expect(partialL2Short[0].anchor.startLine).toBe(4)
    expect(partialL2Short[0].anchor.endLine).toBe(5)

    const partialL2Long = reanchorReviewAnnotations(
      [
        makeAnnotation({
          id: 'partial-l2-long',
          anchor: { startLine: 2, endLine: 3, quote: 'Before foo\nbar After' }
        })
      ],
      partialShiftedDoc
    )
    expect(partialL2Long[0].anchorState).toBe('reanchored')
    expect(partialL2Long[0].anchor.startLine).toBe(4)
    expect(partialL2Long[0].anchor.endLine).toBe(5)

    const trailingNewlineRes = reanchorReviewAnnotations(
      [
        makeAnnotation({
          id: 'trailing-nl',
          anchor: { startLine: 2, endLine: 2, quote: 'Before foo\n' }
        })
      ],
      partialShiftedDoc
    )
    expect(trailingNewlineRes[0].anchorState).toBe('reanchored')
    expect(trailingNewlineRes[0].anchor.startLine).toBe(4)
    expect(trailingNewlineRes[0].anchor.endLine).toBe(4)

    // Performance: 50,000 lines, 50 annotations < 10ms
    const fiftyKLines = Array.from({ length: 50000 }, (_, i) => `Line ${i + 1}: benchmark content`).join('\n')
    const fiftyAnnotations = Array.from({ length: 50 }, (_, i) => {
      const targetLine = (i + 1) * 900
      return makeAnnotation({
        id: `perf-${i}`,
        anchor: {
          startLine: targetLine + 10,
          endLine: targetLine + 10,
          quote: `Line ${targetLine}: benchmark content`
        }
      })
    })
    // Warm up JIT twice before measuring the 50K-line x 50-annotation hot path.
    for (let w = 0; w < 2; w += 1) {
      reanchorReviewAnnotations(fiftyAnnotations, fiftyKLines)
    }

    let minElapsedMs = Infinity
    let perfResult: ReturnType<typeof reanchorReviewAnnotations> = []
    for (let r = 0; r < 3; r += 1) {
      const t0 = performance.now()
      perfResult = reanchorReviewAnnotations(fiftyAnnotations, fiftyKLines)
      minElapsedMs = Math.min(minElapsedMs, performance.now() - t0)
    }
    expect(perfResult.every((item) => item.anchorState === 'reanchored')).toBe(true)
    expect(minElapsedMs).toBeLessThan(process.env.CI ? 35 : 10)
  })

  it('builds Markdown and XML review prompts in EN/ZH with dynamic fences, ordering, and path privacy', () => {
    const annotations: ReviewAnnotation[] = [
      makeAnnotation({
        id: 'resolved-1',
        status: 'resolved',
        anchor: { startLine: 2, endLine: 2, quote: 'Resolved line' }
      }),
      makeAnnotation({
        id: 'orphan-1',
        anchorState: 'orphaned',
        anchor: { startLine: 12, endLine: 18, quote: 'Removed block' },
        lastKnownStartLine: 12,
        lastKnownEndLine: 18,
        comment: 'Check removal'
      }),
      makeAnnotation({
        id: 'multi-1',
        anchor: {
          startLine: 10,
          endLine: 12,
          quote: '```ts\nconst x = 1\n```'
        },
        comment: 'Use const assertion'
      }),
      makeAnnotation({
        id: 'single-1',
        anchor: { startLine: 5, endLine: 5, quote: 'Single line quote' },
        comment: 'Tighten wording'
      })
    ]

    const mdZh = buildReviewPrompt(annotations, {
      filePath: '/Users/secret/project/docs/plan.md',
      relativePath: 'docs/plan.md',
      format: 'markdown',
      language: 'zh-CN'
    })
    expect(mdZh.skippedResolvedCount).toBe(1)
    expect(mdZh.includedCount).toBe(3)
    expect(mdZh.orphanedCount).toBe(1)
    expect(mdZh.prompt).not.toContain('/Users/secret')
    expect(mdZh.prompt).toContain('docs/plan.md:L5')
    expect(mdZh.prompt).toContain('docs/plan.md:L10-L12')
    expect(mdZh.prompt).toContain('````markdown')
    expect(mdZh.prompt).toContain('[orphaned · previously L12-L18]')
    expect(mdZh.prompt.indexOf('docs/plan.md:L5')).toBeLessThan(
      mdZh.prompt.indexOf('docs/plan.md:L10-L12')
    )
    expect(mdZh.prompt.indexOf('docs/plan.md:L10-L12')).toBeLessThan(
      mdZh.prompt.indexOf('[orphaned · previously L12-L18]')
    )

    const xmlEn = buildReviewPrompt(annotations, {
      filePath: '/Users/secret/project/docs/plan.md',
      format: 'xml',
      language: 'en'
    })
    expect(xmlEn.prompt).toContain('<review_annotations file="plan.md" language="en">')
    expect(xmlEn.prompt).not.toContain('/Users/secret')
    expect(xmlEn.prompt).toContain('ref="plan.md:L5"')
    expect(xmlEn.prompt).toContain('orphaned_label="[orphaned · previously L12-L18]"')

    const emptyResult = buildReviewPrompt([annotations[0]], { format: 'markdown', language: 'en' })
    expect(emptyResult.prompt).toBe('')
    expect(emptyResult.includedCount).toBe(0)
    expect(emptyResult.skippedResolvedCount).toBe(1)

    const traversalPrompt = buildReviewPrompt([annotations[3]], {
      relativePath: '../../Users/secret/plan.md',
      format: 'markdown',
      language: 'en'
    })
    expect(traversalPrompt.prompt).not.toContain('..')
    expect(traversalPrompt.prompt).not.toContain('/Users/secret')
    expect(traversalPrompt.prompt).toContain('plan.md:L5')

    const dotSegmentPrompt = buildReviewPrompt([annotations[3]], {
      relativePath: 'docs/./plan.md',
      filePath: '/Users/secret/project/docs/plan.md',
      format: 'xml',
      language: 'en'
    })
    expect(dotSegmentPrompt.prompt).not.toContain('docs/./plan.md')
    expect(dotSegmentPrompt.prompt).toContain('file="plan.md"')
  })
})
