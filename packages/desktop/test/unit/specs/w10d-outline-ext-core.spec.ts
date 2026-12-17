import { describe, expect, it } from 'vitest'
import { Context } from '@inkiva/kernel'
import {
  buildBilingualSyncMap,
  extractBilingualSegments,
  mapLeftLineToRight,
  mapRightLineToLeft
} from '@shared/outlineExt/bilingualSync'
import {
  FocusCockpitStateMachine,
  validateAmbientNoiseSettings
} from '@shared/outlineExt/focusCockpit'
import {
  detectDocSiteFramework,
  parseDocSiteCompatPreview
} from '@shared/outlineExt/docSiteCompat'
import {
  createOutlineExtPlugin,
  OUTLINE_EXT_SERVICE_NAME,
  type OutlineExtService
} from '@shared/plugins/outlineExt'

describe('Wave 10D Engine 4 Extended Core (BL-124 + BL-126 + BL-127 + @inkiva/kernel)', () => {
  it('BL-124: extracts bilingual segments skipping frontmatter/fences, aligns left<->right bidirectionally, and detects gaps/stale sources', () => {
    const leftDoc = [
      '---',
      'title: Architecture',
      '---',
      '# Overview',
      'First paragraph in English.',
      '',
      '```ts',
      'const ignoredFence = true',
      '```',
      '',
      '## Security',
      'Zero disk side effects.',
      '',
      'Untranslated closing note.'
    ].join('\n')

    const rightDoc = [
      '---',
      'title: 架构总览',
      '---',
      '# 概览',
      '第一段中文说明。',
      '',
      '```ts',
      'const ignoredFence = true',
      '```',
      '',
      '## 安全模型',
      '零磁盘副作用。'
    ].join('\n')

    const leftSegs = extractBilingualSegments(leftDoc)
    expect(leftSegs.some((s) => s.text.includes('ignoredFence'))).toBe(false)
    expect(leftSegs.some((s) => s.text.includes('title: Architecture'))).toBe(false)

    const syncMap = buildBilingualSyncMap(leftDoc, rightDoc)
    expect(syncMap.alignedCount).toBe(4)
    expect(syncMap.untranslatedCount).toBe(1)
    expect(syncMap.progressPct).toBe(80)

    const mappedRight = mapLeftLineToRight(syncMap, 12)
    expect(mappedRight).toBe(12)

    const mappedLeft = mapRightLineToLeft(syncMap, 5)
    expect(mappedLeft).toBe(5)

    // Detecting source modification against stored left section hashes flags stale translations
    const editedLeft = leftDoc.replace('Zero disk side effects.', 'Updated strict invariant!')
    const staleMap = buildBilingualSyncMap(editedLeft, rightDoc, {
      previousLeftHashes: Object.fromEntries(leftSegs.map((s) => [s.index, s.contentHash]))
    })
    expect(staleMap.staleCount).toBeGreaterThanOrEqual(1)
  })

  it('BL-126: drives Focus Cockpit deterministic state machine (pomodoro/sprint/freeflow), tracks elapsed/netWords, and validates ambient noise', () => {
    expect(validateAmbientNoiseSettings({ preset: 'rain', volume: 1.5 })).toEqual({
      preset: 'rain',
      volume: 1
    })
    expect(() =>
      validateAmbientNoiseSettings({ preset: 'invalid-sound' as 'rain', volume: 0.5 })
    ).toThrow()

    const cockpit = new FocusCockpitStateMachine({
      mode: 'sprint',
      initialWords: 120,
      targetNetWords: 100,
      targetDurationMs: 25 * 60_000,
      ambientNoise: { preset: 'cafe', volume: 0.4 }
    })

    expect(cockpit.getSnapshot().state).toBe('idle')
    cockpit.start(1000)
    expect(cockpit.getSnapshot().state).toBe('running')

    cockpit.tick(61_000, 170)
    expect(cockpit.getSnapshot().elapsedMs).toBe(60_000)
    expect(cockpit.getSnapshot().netWords).toBe(50)
    expect(cockpit.getSnapshot().goalProgress?.displayPct).toBe(50)

    cockpit.pause(61_000)
    cockpit.tick(91_000, 180)
    // Paused time does not inflate elapsedMs
    expect(cockpit.getSnapshot().elapsedMs).toBe(60_000)

    cockpit.resume(100_000)
    cockpit.complete(160_000, 230)
    const done = cockpit.getSnapshot()
    expect(done.state).toBe('completed')
    expect(done.elapsedMs).toBe(120_000)
    expect(done.netWords).toBe(110)
    expect(done.goalProgress?.reached).toBe(true)
  })

  it('BL-127: detects Docusaurus/VitePress/Hugo/Hexo syntax purely read-only with line numbers and XSS sanitization', () => {
    expect(detectDocSiteFramework(['docusaurus.config.ts', 'src/pages/index.tsx'])).toBe('docusaurus')
    expect(detectDocSiteFramework(['docs/.vitepress/config.mts'])).toBe('vitepress')
    expect(detectDocSiteFramework(['hugo.toml', 'content/posts/hello.md'])).toBe('hugo')
    expect(detectDocSiteFramework(['_config.yml', 'source/_posts/a.md'])).toBe('hexo')

    const md = [
      '---',
      'id: quick-start',
      'sidebar_position: 2',
      '---',
      ':::tip Security Note',
      'Keep everything local <script>alert(1)</script> and [safe](javascript:alert(2)).',
      ':::',
      '{{< notice warning >}}Hugo callout <img src=x onerror=alert(3)>{{< /notice >}}',
      '{% note info %}Hexo tag{% endnote %}'
    ].join('\n')

    const snapshot = md
    const result = parseDocSiteCompatPreview(snapshot, {
      configPaths: ['docs/.vitepress/config.mts']
    })

    expect(result.readOnlyVerified).toBe(true)
    expect(md).toBe(snapshot)
    expect(result.framework).toBe('vitepress')
    expect(result.frontmatter).toMatchObject({ id: 'quick-start', sidebar_position: '2' })
    expect(result.directives).toHaveLength(3)
    expect(result.directives[0]).toMatchObject({
      kind: 'container',
      tagName: 'tip',
      title: 'Security Note',
      startLine: 5,
      endLine: 7
    })
    expect(result.directives[0].sanitizedHtml).not.toContain('<script')
    expect(result.directives[0].sanitizedHtml).not.toContain('javascript:')
    expect(result.directives[1].sanitizedHtml).not.toContain('onerror=')
    expect(result.blockedXssCount).toBeGreaterThanOrEqual(3)

    // Attribute-breakout XSS regression without leading whitespace before on*
    const attrEscapeRes = parseDocSiteCompatPreview('{{< note foo"onmouseover="alert(1) >}}x{{< /note >}}')
    expect(attrEscapeRes.directives).toHaveLength(1)
    expect(attrEscapeRes.directives[0].sanitizedHtml).toContain('&quot;')
    expect(attrEscapeRes.directives[0].sanitizedHtml).not.toContain('foo"onmouseover=')
  })

  it('@inkiva/kernel plugin defaults to disabled and disposes cleanly', () => {
    const ctx = new Context()
    const handle = ctx.plugin(createOutlineExtPlugin())
    expect(ctx.has(OUTLINE_EXT_SERVICE_NAME)).toBe(true)
    const svc = ctx.get<OutlineExtService>(OUTLINE_EXT_SERVICE_NAME)
    expect(svc?.isEnabled()).toBe(false)
    svc?.setEnabled(true)
    expect(svc?.isEnabled()).toBe(true)
    handle.dispose()
    expect(ctx.has(OUTLINE_EXT_SERVICE_NAME)).toBe(false)
  })
})
