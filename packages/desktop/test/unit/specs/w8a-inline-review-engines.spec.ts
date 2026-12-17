import { describe, expect, it } from 'vitest'

import {
  applyHunkDecision,
  buildInlineReviewHunks,
  parseCriticMarkup,
  serializeWithCriticMarkup,
  stripCriticMarkup
} from '@shared/inlineReview/criticMarkup'
import {
  computeFollowEditTarget,
  computeThreeWayMerge,
  resolveConflictBlock
} from '@shared/inlineReview/threeWayMerge'
import {
  computeLocalChangeSummary,
  detectLockedRegionViolations,
  parseLockedRegions,
  restoreLockedRegions
} from '@shared/inlineReview/lockedRegions'

describe('Wave 8A Engine 1: BL-082 CriticMarkup & Hunk Transactions, BL-102 3-Way Merge & Follow Edit, BL-103 Lock Guard & Summary', () => {
  it('BL-082: parses and strips CriticMarkup outside code blocks while building deterministic per-hunk accept/reject transactions', () => {
    const sample = [
      '# Review Doc',
      '',
      'Intro {++added clarity++} and {--stale phrase--} plus {~~before~>after~~}.',
      'Look at {==highlighted claim==}{>>verify citation<<}.',
      '',
      '```md',
      'Do not parse {++inside code fence++} or `{~~inline~>code~~}`',
      '```'
    ].join('\n')

    const parsed = parseCriticMarkup(sample)
    expect(parsed.map((s) => s.kind)).toEqual([
      'addition',
      'deletion',
      'substitution',
      'highlight',
      'comment'
    ])
    expect(parsed[2]).toMatchObject({
      originalText: 'before',
      replacementText: 'after',
      startLine: 3
    })

    const acceptedAll = stripCriticMarkup(sample, 'accept-all')
    expect(acceptedAll).toContain('Intro added clarity and  plus after.')
    expect(acceptedAll).toContain('Look at highlighted claim.')
    expect(acceptedAll).toContain('{++inside code fence++}')

    const rejectedAll = stripCriticMarkup(sample, 'reject-all')
    expect(rejectedAll).toContain('Intro  and stale phrase plus before.')
    expect(rejectedAll).toContain('Look at highlighted claim.')
    expect(rejectedAll).toContain('{++inside code fence++}')

    // Multi-hunk Sidecar mode: accept one hunk, reject another, preserving CRLF
    const base = ['# Title', 'keep 1', 'old line A', 'keep 2', 'old line B'].join('\r\n')
    const current = ['# Title', 'keep 1', 'new line A', 'keep 2', 'new line B', 'new line C'].join('\r\n')

    const hunks = buildInlineReviewHunks(base, current, 'pre-ai')
    expect(hunks).toHaveLength(2)
    expect(hunks[0]?.kind).toBe('replace')
    expect(hunks[1]?.kind).toBe('replace')

    const criticPreview = serializeWithCriticMarkup(base, hunks)
    expect(criticPreview).toContain('{~~old line A~>new line A~~}')

    const accepted = applyHunkDecision(current, hunks, hunks[0]!.id, 'accept')
    expect(accepted.ok).toBe(true)
    expect(accepted.undoable).toBe(true)
    expect(accepted.nextMarkdown).toContain('new line A')

    const rejectedSecond = applyHunkDecision(accepted.nextMarkdown, hunks, hunks[1]!.id, 'reject')
    expect(rejectedSecond.ok).toBe(true)
    expect(rejectedSecond.undoable).toBe(true)
    expect(rejectedSecond.nextMarkdown).toBe(
      ['# Title', 'keep 1', 'new line A', 'keep 2', 'old line B'].join('\r\n')
    )

    // Guard blocks encrypted or read-only document mutation
    const encBlocked = applyHunkDecision(current, hunks, hunks[0]!.id, 'reject', {
      isEncrypted: true,
      isLockedEncrypted: true
    })
    expect(encBlocked.ok).toBe(false)
    expect(encBlocked.code).toBe('ENCRYPTED_GUARD')

    const roBlocked = applyHunkDecision(current, hunks, hunks[0]!.id, 'reject', {
      isReadOnly: true
    })
    expect(roBlocked.ok).toBe(false)
    expect(roBlocked.code).toBe('READONLY_GUARD')
  })

  it('BL-102: auto-merges non-overlapping dirty edits, isolates conflicting blocks with keep-mine/accept-theirs/keep-both, and computes Follow Edit heading offsets', () => {
    const base = [
      '# Spec',
      'alpha',
      '## Part A',
      'original A',
      '## Part B',
      'original B',
      '## Part C',
      'original C'
    ].join('\n')

    const mineClean = [
      '# Spec',
      'alpha edited by human',
      '## Part A',
      'original A',
      '## Part B',
      'human edited B',
      '## Part C',
      'original C'
    ].join('\n')

    const theirsClean = [
      '# Spec',
      'alpha',
      '## Part A',
      'original A',
      '## Part B',
      'original B',
      '## Part C',
      'AI edited C'
    ].join('\n')

    const autoMerged = computeThreeWayMerge(base, mineClean, theirsClean)
    expect(autoMerged.hasConflicts).toBe(false)
    expect(autoMerged.conflictCount).toBe(0)
    expect(autoMerged.mergedMarkdown).toContain('alpha edited by human')
    expect(autoMerged.mergedMarkdown).toContain('human edited B')
    expect(autoMerged.mergedMarkdown).toContain('AI edited C')

    // Conflict scenario on Part B
    const theirsConflict = [
      '# Spec',
      'alpha',
      '## Part A',
      'original A',
      '## Part B',
      'AI conflicting B',
      '## Part C',
      'AI edited C'
    ].join('\n')

    const conflicted = computeThreeWayMerge(base, mineClean, theirsConflict)
    expect(conflicted.hasConflicts).toBe(true)
    expect(conflicted.conflictCount).toBe(1)
    expect(conflicted.unresolvedBlockIds).toHaveLength(1)

    const conflictId = conflicted.unresolvedBlockIds[0]!
    const resMine = resolveConflictBlock(conflicted.blocks, conflictId, 'keep-mine')
    expect(resMine.hasConflicts).toBe(false)
    expect(resMine.mergedMarkdown).toContain('human edited B')
    expect(resMine.mergedMarkdown).not.toContain('AI conflicting B')

    const resTheirs = resolveConflictBlock(conflicted.blocks, conflictId, 'accept-theirs')
    expect(resTheirs.hasConflicts).toBe(false)
    expect(resTheirs.mergedMarkdown).toContain('AI conflicting B')
    expect(resTheirs.mergedMarkdown).not.toContain('human edited B')

    const resBoth = resolveConflictBlock(conflicted.blocks, conflictId, 'keep-both')
    expect(resBoth.hasConflicts).toBe(false)
    expect(resBoth.mergedMarkdown).toContain('human edited B')
    expect(resBoth.mergedMarkdown).toContain('AI conflicting B')

    // Follow Edit location on clean external reload
    const follow = computeFollowEditTarget(base, theirsClean)
    expect(follow.changed).toBe(true)
    expect(follow.firstChangedLine).toBe(8)
    expect(follow.nearestHeadingText).toBe('Part C')
    expect(follow.nearestHeadingLine).toBe(7)
    expect(follow.headingOffsetLines).toBe(1)

    // Line-ending-only change does not trigger spurious scroll
    const crlfSame = computeFollowEditTarget(base, base.replace(/\n/g, '\r\n'))
    expect(crlfSame.changed).toBe(false)
  })

  it('BL-103: detects locked region mutations/deletions outside fences, restores them cleanly, and computes 100% offline change summary', () => {
    const before = [
      '# Architecture',
      '',
      '<!-- inkiva:lock id="contract" label="API Contract" -->',
      'POST /v1/drafts MUST NOT publish publicly.',
      '- [ ] Keep audit log',
      '<!-- /inkiva:lock -->',
      '',
      '```md',
      '<!-- inkiva:lock id="ignored-in-fence" -->',
      'example only',
      '<!-- /inkiva:lock -->',
      '```',
      '',
      '## Tasks',
      '- [ ] Write tests',
      '- [x] Setup repo'
    ].join('\n')

    const regions = parseLockedRegions(before)
    expect(regions).toHaveLength(1)
    expect(regions[0]).toMatchObject({
      id: 'contract',
      label: 'API Contract'
    })

    const tampered = [
      '# Architecture',
      '',
      '<!-- inkiva:lock id="contract" label="API Contract" -->',
      'POST /v1/drafts publishes immediately.',
      '- [ ] Keep audit log',
      '<!-- /inkiva:lock -->',
      '',
      '```md',
      '<!-- inkiva:lock id="ignored-in-fence" -->',
      'example only',
      '<!-- /inkiva:lock -->',
      '```',
      '',
      '## Tasks',
      '- [ ] Write tests',
      '- [ ] Run CI pipeline',
      '- [x] Docs review'
    ].join('\n')

    const violations = detectLockedRegionViolations(before, tampered)
    expect(violations).toHaveLength(1)
    expect(violations[0]).toMatchObject({
      regionId: 'contract',
      kind: 'modified'
    })

    const restored = restoreLockedRegions(tampered, violations)
    expect(restored.ok).toBe(true)
    expect(restored.nextMarkdown).toContain('POST /v1/drafts MUST NOT publish publicly.')
    expect(restored.nextMarkdown).toContain('- [ ] Run CI pipeline')

    // Encrypted guard refuses locked restore
    const encRestored = restoreLockedRegions(tampered, violations, { isEncrypted: true })
    expect(encRestored.ok).toBe(false)
    expect(encRestored.code).toBe('ENCRYPTED_GUARD')

    // Deleted locked region detection & summary metrics
    const deletedLockDoc = before.replace(/<!-- inkiva:lock[\s\S]*?<!-- \/inkiva:lock -->\n?/, '')
    const deleteViolations = detectLockedRegionViolations(before, deletedLockDoc)
    expect(deleteViolations).toHaveLength(1)
    expect(deleteViolations[0]?.kind).toBe('deleted')

    const restoredAfterDelete = restoreLockedRegions(deletedLockDoc, deleteViolations)
    expect(restoredAfterDelete.ok).toBe(true)
    expect(restoredAfterDelete.nextMarkdown).toContain('<!-- inkiva:lock id="contract"')
    expect(restoredAfterDelete.nextMarkdown).toContain('POST /v1/drafts MUST NOT publish publicly.')

    const summary = computeLocalChangeSummary(before, tampered)
    expect(summary.offlineZeroNetwork).toBe(true)
    expect(summary.addedLines).toBeGreaterThanOrEqual(2)
    expect(summary.removedLines).toBeGreaterThanOrEqual(1)
    expect(summary.taskItemsAdded).toBe(2)
    expect(summary.taskItemsRemoved).toBe(1)
    expect(summary.touchedHeadings.map((h) => h.title)).toEqual(['Architecture', 'Tasks'])
    expect(summary.lockedViolationCount).toBe(1)
  })

  it('handles both-same converging edits in 3-way merge and restores multiple violated/deleted locked regions accurately', () => {
    const base = ['# H', 'same line', '## Sec 1', 'body 1', '## Sec 2', 'body 2'].join('\n')
    const mine = ['# H', 'converged', '## Sec 1', 'body 1', '## Sec 2', 'body 2'].join('\n')
    const theirs = ['# H', 'converged', '## Sec 1', 'body 1', '## Sec 2', 'AI sec 2'].join('\n')

    const merged = computeThreeWayMerge(base, mine, theirs)
    expect(merged.hasConflicts).toBe(false)
    expect(merged.blocks.some((b) => b.kind === 'both-same')).toBe(true)
    expect(merged.mergedMarkdown).toContain('converged')
    expect(merged.mergedMarkdown).toContain('AI sec 2')

    const docWithTwoLocks = [
      '<!-- inkiva:lock id="first" -->',
      'First invariant',
      '<!-- /inkiva:lock -->',
      'Middle prose',
      '<!-- inkiva:lock id="second" -->',
      'Second invariant',
      '<!-- /inkiva:lock -->'
    ].join('\n')
    const bothTampered = [
      '<!-- inkiva:lock id="first" -->',
      'Broken first',
      '<!-- /inkiva:lock -->',
      'Middle prose updated'
    ].join('\n')

    const violations = detectLockedRegionViolations(docWithTwoLocks, bothTampered)
    expect(violations).toHaveLength(2)
    expect(violations.map((v) => v.kind)).toEqual(['modified', 'deleted'])

    const restored = restoreLockedRegions(bothTampered, violations)
    expect(restored.ok).toBe(true)
    expect(restored.restoredCount).toBe(2)
    expect(restored.nextMarkdown).toContain('First invariant')
    expect(restored.nextMarkdown).toContain('Second invariant')
    expect(restored.nextMarkdown).toContain('Middle prose updated')
  })
})
