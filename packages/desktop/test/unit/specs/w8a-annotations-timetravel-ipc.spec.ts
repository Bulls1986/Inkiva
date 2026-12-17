import fs from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { createPinia, setActivePinia } from 'pinia'

import type { ReviewAnnotation } from '@shared/types/reviewAnnotation'
import type { IpcInvokeChannels } from '@shared/types/ipc'
import { type INLINE_REVIEW_CHANNELS } from '@shared/types/inlineReview'
import { formatEncryptedEnvelope } from '@shared/encryption/documentEncryptionFormat'
import {
  batchResolveAnnotatedCandidates,
  verifyAnnotationsAfterExternalReload
} from '@shared/inlineReview/annotationVerification'
import {
  computeSectionHistoryTimeline,
  extractSectionSlice,
  restoreSectionFromSnapshot
} from '@shared/inlineReview/sectionTimeTravel'
import { createInlineReviewSidecarStore } from 'main_renderer/documentState/inlineReviewSidecarStore'
import { useInlineReviewStore } from '@/store/inlineReview'

const makeAnnotation = (
  id: string,
  quote: string,
  startLine: number,
  endLine: number,
  extra: Partial<ReviewAnnotation['anchor']> = {}
): ReviewAnnotation => ({
  id,
  comment: `[修改] Fix ${id}`,
  status: 'open',
  anchorState: 'exact',
  anchor: {
    startLine,
    endLine,
    quote,
    ...extra
  },
  lastKnownStartLine: startLine,
  lastKnownEndLine: endLine,
  createdAt: 1000,
  updatedAt: 1000
})

describe('Wave 8A Engine 1: BL-083 Annotation Auto-Verification, BL-084 Section Time-Travel, Sidecar & IPC Contracts', () => {
  const tempDirs: string[] = []

  afterEach(async() => {
    vi.restoreAllMocks()
    while (tempDirs.length > 0) {
      const dir = tempDirs.pop()!
      await fs.rm(dir, { recursive: true, force: true })
    }
  })

  it('BL-083: classifies edited anchored text as resolved-candidate, shifted verbatim quotes as unresolved, and missing quotes as orphaned, supporting batch resolution', () => {
    const before = [
      '# Plan',
      'Opening context.',
      '## Goals',
      'Before prefix sentence.',
      'Old broken metric 10x slower.',
      'After suffix sentence.',
      '## Notes',
      'Keep this verbatim paragraph.',
      '## Appendix',
      'Removed entire section without trace.'
    ].join('\n')

    const after = [
      '# Plan',
      'Opening context.',
      'Extra line inserted cleanly.',
      '## Goals',
      'Before prefix sentence.',
      'New verified latency under 12ms.',
      'After suffix sentence.',
      '## Notes',
      'Keep this verbatim paragraph.'
    ].join('\n')

    const annotations: ReviewAnnotation[] = [
      makeAnnotation('ann-fixed', 'Old broken metric 10x slower.', 5, 5, {
        prefixContext: 'Before prefix sentence.',
        suffixContext: 'After suffix sentence.',
        headingPath: ['Plan', 'Goals']
      }),
      makeAnnotation('ann-untouched', 'Keep this verbatim paragraph.', 8, 8, {
        prefixContext: '## Notes',
        headingPath: ['Plan', 'Notes']
      }),
      makeAnnotation('ann-gone', 'Removed entire section without trace.', 10, 10, {
        headingPath: ['Plan', 'Appendix']
      })
    ]

    const report = verifyAnnotationsAfterExternalReload(annotations, before, after)
    expect(report.resolvedCandidateIds).toEqual(['ann-fixed'])
    expect(report.unresolvedIds).toEqual(['ann-untouched'])
    expect(report.orphanedIds).toEqual(['ann-gone'])

    const shifted = report.items.find((item) => item.annotationId === 'ann-untouched')
    expect(shifted).toMatchObject({
      status: 'unresolved',
      reanchoredStartLine: 9,
      reanchoredEndLine: 9
    })

    const resolvedBatch = batchResolveAnnotatedCandidates(annotations, report.resolvedCandidateIds, 9999)
    expect(resolvedBatch.resolvedCount).toBe(1)
    expect(resolvedBatch.skippedCount).toBe(2)
    expect(resolvedBatch.nextAnnotations.find((a) => a.id === 'ann-fixed')?.status).toBe('resolved')
    expect(resolvedBatch.nextAnnotations.find((a) => a.id === 'ann-fixed')?.updatedAt).toBe(9999)
    expect(resolvedBatch.nextAnnotations.find((a) => a.id === 'ann-untouched')?.status).toBe('open')
  })

  it('BL-084: extracts section slices, computes snapshot diffs, restores only the target section preserving CRLF, and guards encrypted/readonly documents', () => {
    const v1 = [
      '# Title',
      'Top lead.',
      '',
      '## Design',
      'Initial design paragraph line 1.',
      'Initial design paragraph line 2.',
      '',
      '## Rollout',
      'Keep rollout edits untouched.'
    ].join('\r\n')

    const v2 = [
      '# Title',
      'Top lead.',
      '',
      '## Design',
      'Expanded design v2 line 1.',
      'New bullet in design.',
      '',
      '## Rollout',
      'Latest rollout plan must survive!'
    ].join('\r\n')

    const slice = extractSectionSlice(v2, { headingText: 'Design' })
    expect(slice.ok).toBe(true)
    if (!slice.ok) throw new Error('Expected slice ok')
    expect(slice.sectionTitle).toBe('Design')
    expect(slice.bodyOnly).toContain('Expanded design v2 line 1.')
    expect(slice.text).not.toContain('Rollout')

    const timeline = computeSectionHistoryTimeline(
      [{ id: 'snap-1', createdAt: 5000, label: 'Auto Save 1', content: v1 }],
      v2,
      { headingText: 'Design' }
    )
    expect(timeline).toHaveLength(1)
    expect(timeline[0]?.found).toBe(true)
    expect(timeline[0]?.removedLines).toBeGreaterThan(0)
    expect(timeline[0]?.addedLines).toBeGreaterThan(0)

    const restored = restoreSectionFromSnapshot(v2, v1, { headingText: 'Design' })
    expect(restored.ok).toBe(true)
    if (!restored.ok) throw new Error('Expected restore ok')
    expect(restored.undoable).toBe(true)
    expect(restored.nextMarkdown).toContain('Initial design paragraph line 1.\r\nInitial design paragraph line 2.')
    expect(restored.nextMarkdown).toContain('Latest rollout plan must survive!')

    // Guards: BL-075 encrypted envelope/flag and BL-058 readonly
    const fakeEncrypted = formatEncryptedEnvelope({
      salt: Buffer.alloc(16, 1),
      iv: Buffer.alloc(12, 2),
      tag: Buffer.alloc(16, 3),
      ciphertext: Buffer.from('cipher')
    })
    const encGuard = restoreSectionFromSnapshot(fakeEncrypted, v1, { headingText: 'Design' })
    expect(encGuard.ok).toBe(false)
    if (!encGuard.ok) expect(encGuard.code).toBe('ENCRYPTED_GUARD')

    const roGuard = restoreSectionFromSnapshot(v2, v1, { headingText: 'Design' }, { isReadOnly: true })
    expect(roGuard.ok).toBe(false)
    if (!roGuard.ok) expect(roGuard.code).toBe('READONLY_GUARD')
  })

  it('persists Sidecar state strictly outside workspace (userData) with zero .md pollution, blocks locked encrypted docs, and closes IPC/Pinia contracts', async() => {
    const tmpRoot = await fs.mkdtemp(path.join(os.tmpdir(), 'inkiva-w8a-sidecar-'))
    tempDirs.push(tmpRoot)

    const userDataDir = path.join(tmpRoot, 'userdata')
    const docsDir = path.join(tmpRoot, 'docs')
    await fs.mkdir(userDataDir, { recursive: true })
    await fs.mkdir(docsDir, { recursive: true })

    const mdFile = path.join(docsDir, 'notes.md')
    await fs.writeFile(mdFile, '# Notes\nhello\n', 'utf8')

    let locked = false
    const store = createInlineReviewSidecarStore({
      filePath: path.join(userDataDir, 'inline-review.json'),
      isEncryptedAndLocked: () => locked
    })

    const saved = await store.save(mdFile, {
      storageMode: 'sidecar',
      baselineSource: 'pre-ai',
      baselineLabel: 'Before AI rewrite',
      baselineText: '# Notes\nbase\n',
      hunks: [],
      lockedRegions: [],
      currentMarkdown: '# Notes\nhello\n'
    })
    expect(saved.ok).toBe(true)

    const loaded = await store.load(mdFile)
    expect(loaded?.baselineSource).toBe('pre-ai')
    expect(loaded?.storageMode).toBe('sidecar')

    // Zero .md / workspace directory pollution
    const dirEntries = await fs.readdir(docsDir)
    expect(dirEntries).toEqual(['notes.md'])

    // Encrypted & locked document cannot save sidecar state
    locked = true
    const blocked = await store.save(mdFile, {
      storageMode: 'sidecar',
      baselineSource: 'pre-ai',
      baselineLabel: 'Before AI rewrite',
      baselineText: '# Notes\nbase\n',
      hunks: [],
      lockedRegions: []
    })
    expect(blocked.ok).toBe(false)
    expect(blocked.code).toBe('ENCRYPTED_GUARD')

    // IPC typed contract closure
    type LoadArgs = IpcInvokeChannels[typeof INLINE_REVIEW_CHANNELS.loadState]['args']
    const argsSample: LoadArgs = [mdFile]
    expect(argsSample[0]).toBe(mdFile)

    // Pinia store sanity + structuredClone preload sanitizer + paragraph index time travel
    const { toPlainInlineReviewSidecarSaveInput } = await import('@shared/types/inlineReview')
    setActivePinia(createPinia())
    const reviewStore = useInlineReviewStore()
    reviewStore.setBaseline('pre-ai', 'Before AI', '# A\nold paragraph\n\nsecond paragraph\n')
    expect(reviewStore.baselineSource).toBe('pre-ai')
    expect(reviewStore.localSummary('# A\nold\n', '# A\nnew\n').addedLines).toBe(1)

    const paraRestore = reviewStore.restoreSectionVersion(
      '# A\n\nedited second paragraph\n\n# B\nkeep B\n',
      '# A\n\nrestored second paragraph\n\n# B\nold B\n',
      { paragraphIndex: 1 }
    )
    expect(paraRestore.ok).toBe(true)
    if (paraRestore.ok) {
      expect(paraRestore.nextMarkdown).toContain('restored second paragraph')
      expect(paraRestore.nextMarkdown).toContain('keep B')
    }

    const plainPayload = toPlainInlineReviewSidecarSaveInput({
      storageMode: reviewStore.storageMode,
      baselineSource: reviewStore.baselineSource,
      baselineLabel: reviewStore.baselineLabel,
      baselineText: reviewStore.baselineText,
      hunks: reviewStore.recomputeHunks('# A\nnew paragraph\n\nsecond paragraph\n'),
      lockedRegions: reviewStore.parseLocks('# A\nnew paragraph\n'),
      currentMarkdown: '# A\nnew paragraph\n'
    })
    expect(() => structuredClone(plainPayload)).not.toThrow()
  })
})
