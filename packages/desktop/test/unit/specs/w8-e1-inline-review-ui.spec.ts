import fs from 'node:fs'
import path from 'node:path'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { createPinia, setActivePinia } from 'pinia'
import { formatEncryptedEnvelope } from '@shared/encryption/documentEncryptionFormat'

const DESKTOP_ROOT = path.resolve(__dirname, '../../..')
const readDesktop = (rel: string): string =>
  fs.readFileSync(path.join(DESKTOP_ROOT, rel), 'utf8').replace(/\r\n/g, '\n')

describe('Wave 8 Engine 1 UI & Store Integration (BL-082..084 / BL-102..103 / BL-112..115)', () => {
  beforeEach(() => {
    setActivePinia(createPinia())
    vi.clearAllMocks()
  })

  it('defaults sticky bar closed (0px resting), enforces right-drawer single-slot exclusivity, and executes BL-082/102/103/112/113/115', async() => {
    const { useInlineReviewStore } = await import('@/store/inlineReview')
    const { useReviewAnnotationsStore } = await import('@/store/reviewAnnotations')
    const { usePreflightStore } = await import('@/store/preflight')
    const bus = (await import('@/bus')).default

    const inlineStore = useInlineReviewStore()
    const reviewStore = useReviewAnnotationsStore()
    const preflightStore = usePreflightStore()

    expect(inlineStore.reviewBarOpen).toBe(false)
    expect(reviewStore.panelOpen).toBe(false)
    expect(preflightStore.drawerOpen).toBe(false)

    // Strict right-drawer single-slot mutual exclusion (§10.1)
    reviewStore.openPanel()
    expect(reviewStore.panelOpen).toBe(true)
    await preflightStore.openAndRun()
    expect(preflightStore.drawerOpen).toBe(true)
    expect(reviewStore.panelOpen).toBe(false)
    reviewStore.openPanel()
    expect(reviewStore.panelOpen).toBe(true)
    expect(preflightStore.drawerOpen).toBe(false)

    // Open Engine 1 sticky bar against baseline and check BL-112 semantic diff + BL-082 hunk decision
    const oldMd = '# Intro\nShared overview invariant.\nSecond overview line.\n\n## Details\nMoved paragraph text.\n'
    const newMd = '# Guide\nShared overview invariant.\nSecond overview line.\n\n## Details\nMoved paragraph text.\n'
    inlineStore.openReviewBar({
      source: 'pre-ai',
      baselineLabel: 'Before AI Rewrite',
      baselineText: oldMd,
      currentMarkdown: newMd
    })
    expect(inlineStore.reviewBarOpen).toBe(true)
    expect(inlineStore.hunks.length).toBeGreaterThanOrEqual(1)

    const sem = inlineStore.computeSemanticDiff(oldMd, newMd)
    expect(sem.renamedHeadingCount).toBe(1)

    // BL-058 Read-only guard blocks hunk mutation
    const firstHunk = inlineStore.hunks[0]
    expect(firstHunk).toBeTruthy()
    const emitted: string[] = []
    const onApply = (p: { markdown: string }) => emitted.push(p.markdown)
    bus.on('preflight-apply-markdown', onApply)

    const roRes = inlineStore.decideAndApplyHunk('tab-1', newMd, firstHunk.id, 'accept', {
      isReadOnly: true
    })
    expect(roRes.ok).toBe(false)
    expect(roRes.code).toBe('READONLY_GUARD')
    expect(emitted).toHaveLength(0)

    const okRes = inlineStore.decideAndApplyHunk('tab-1', newMd, firstHunk.id, 'reject', {
      isReadOnly: false
    })
    expect(okRes.ok).toBe(true)
    expect(emitted).toHaveLength(1)
    expect(emitted[0]).toContain('# Intro')
    bus.off('preflight-apply-markdown', onApply)

    // BL-113 review bundle round-trip + BL-075 encryption refusal
    const encDoc = formatEncryptedEnvelope({
      salt: Buffer.alloc(16, 1),
      iv: Buffer.alloc(12, 2),
      tag: Buffer.alloc(16, 3),
      ciphertext: Buffer.from('cipher')
    })
    const encBundle = inlineStore.exportReviewBundleJson({
      documentPath: 'secret.md',
      documentMarkdown: encDoc,
      isEncrypted: true
    })
    expect(encBundle.ok).toBe(false)
    if (!encBundle.ok) expect(encBundle.code).toBe('ENCRYPTED_BLOCKED')

    // BL-115 signoff seal & verify + BL-075 encrypted refusal
    const sealRes = inlineStore.issueSignoffSealAndClear({
      markdown: newMd,
      reviewer: 'TechLead',
      note: 'Verified all hunks'
    })
    expect(sealRes.ok).toBe(true)
    expect(inlineStore.verifyCurrentSignoff(newMd)).toMatchObject({
      ok: true,
      status: 'signed-valid'
    })
    expect(
      inlineStore.issueSignoffSealAndClear({
        markdown: encDoc,
        reviewer: 'TechLead',
        isEncrypted: true
      })
    ).toMatchObject({ ok: false, code: 'ENCRYPTED_BLOCKED' })

    bus.off('preflight-apply-markdown', onApply)
  })

  it('mounts InlineReviewBar via v-if inside app.vue, aligns ReviewAnnotationPanel to 330px, avoids raw CJK/hex tokens, and passes 10-locale completeness', () => {
    const appVue = readDesktop('src/renderer/src/pages/app.vue')
    const barVue = readDesktop('src/renderer/src/components/inlineReview/InlineReviewBar.vue')
    const panelVue = readDesktop('src/renderer/src/components/reviewAnnotations/ReviewAnnotationPanel.vue')
    const tokensCss = readDesktop('src/renderer/src/assets/styles/design-tokens.css')
    const commandsIndex = readDesktop('src/renderer/src/commands/index.ts')

    expect(appVue).toContain('<inline-review-bar')
    expect(appVue).toContain('inlineReviewBarOpen')
    expect(commandsIndex).toContain('view.inline-review')

    expect(barVue).toContain('inline-review-bar')
    expect(barVue).toContain('inline-review-baseline-select')
    expect(barVue).toContain('inline-review-signoff-pill')
    expect(barVue).not.toMatch(/[\u4e00-\u9fff]/)
    expect(barVue).not.toMatch(/#[0-9a-fA-F]{3,8}\b/)

    expect(panelVue).toContain('width: 330px;')
    expect(panelVue).toContain('review-batch-verify-btn')
    expect(panelVue).toContain('review-export-bundle-btn')
    expect(tokensCss).not.toContain('--inline-review-')

    const localesDir = path.join(DESKTOP_ROOT, 'static/locales')
    const files = fs.readdirSync(localesDir).filter((f) => f.endsWith('.json'))
    expect(files.length).toBeGreaterThanOrEqual(10)
    for (const file of files) {
      const locale = JSON.parse(fs.readFileSync(path.join(localesDir, file), 'utf8')) as {
        inlineReview?: { title?: string; signoff?: { sealBtn?: string } }
      }
      expect(locale.inlineReview?.title).toBeTruthy()
      expect(locale.inlineReview?.signoff?.sealBtn).toBeTruthy()
    }
  })
})
