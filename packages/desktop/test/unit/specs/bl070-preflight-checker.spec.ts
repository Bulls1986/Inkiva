import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { afterEach, describe, expect, it } from 'vitest'

const tempDirs: string[] = []

const makeTempDir = (): string => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'inkiva-bl070-'))
  tempDirs.push(dir)
  return dir
}

afterEach(() => {
  while (tempDirs.length > 0) {
    const dir = tempDirs.pop()
    if (dir) fs.rmSync(dir, { recursive: true, force: true })
  }
})

describe('BL-070 Pre-Publish Preflight Engine & Local Target Checker', () => {
  it('detects missing assets, broken links, unclosed fences/math, heading jumps, empty links, and >512KB Base64 while skipping code blocks', async() => {
    const {
      PREFLIGHT_BASE64_THRESHOLD_BYTES,
      analyzeMarkdownPreflight
    } = await import('@shared/preflight/preflightEngine')

    expect(PREFLIGHT_BASE64_THRESHOLD_BYTES).toBe(512 * 1024)

    const largeBase64Payload = 'A'.repeat(Math.ceil((520 * 1024 * 4) / 3))
    const smallBase64Payload = 'A'.repeat(1024)

    const md = [
      '---',
      'title: Spec',
      '---',
      '# Title',
      '```md',
      '### Heading Inside Code Fence Should Ignore',
      '![missing-in-code](./no-such-code-img.png)',
      '[empty-in-code]()',
      '$$ unclosed in code should ignore',
      '```',
      '',
      'Inline code `[ignored-empty]()` and `### ignored` and ``![nope](missing.png)``.',
      '',
      '### Jumped Subheading',
      'See ![diagram](./assets/missing-flow.png) and ![ok](./assets/ok.png).',
      'Also [broken doc](./docs/missing.md#intro) and [valid](./docs/ok.md).',
      'See [Plugin Docs]() and [Bare](#) and [External](https://example.com).',
      `![huge](data:image/png;base64,${largeBase64Payload})`,
      `![small](data:image/png;base64,${smallBase64Payload})`,
      '',
      '```ts',
      'const unclosed = true',
      '$$'
    ].join('\n')

    const report = analyzeMarkdownPreflight(md, {
      localTargetExists: {
        './assets/missing-flow.png': false,
        './assets/ok.png': true,
        './docs/missing.md': false,
        './docs/ok.md': true
      }
    })

    const errorRules = report.errors.map((i) => i.ruleId)
    const warnRules = report.warnings.map((i) => i.ruleId)

    expect(errorRules).toContain('missing-local-image')
    expect(errorRules).toContain('broken-local-link')
    expect(errorRules).toContain('unclosed-code-fence')
    expect(warnRules).toContain('heading-level-skip')
    expect(warnRules).toContain('empty-link-target')
    expect(warnRules).toContain('oversized-base64-image')

    // Ensure small Base64 image & existing local assets/links/external links do not false-trigger
    expect(report.issues.some((i) => i.target === './assets/ok.png')).toBe(false)
    expect(report.issues.some((i) => i.target === './docs/ok.md')).toBe(false)
    expect(report.issues.some((i) => i.target === 'https://example.com')).toBe(false)
    expect(report.issues.filter((i) => i.ruleId === 'oversized-base64-image')).toHaveLength(1)
    expect(report.issues.filter((i) => i.ruleId === 'heading-level-skip')).toHaveLength(1)
    // Inline code and fenced code examples must be excluded
    expect(report.issues.some((i) => i.target === './no-such-code-img.png')).toBe(false)
    expect(report.issues.some((i) => i.target === 'missing.png')).toBe(false)
  })

  it('detects unclosed $$ math blocks when outside fenced code blocks and applies deterministic quick fixes', async() => {
    const { analyzeMarkdownPreflight, applyPreflightQuickFix } = await import(
      '@shared/preflight/preflightEngine'
    )

    const md = ['# Title', '', '### Deep Heading', '', 'Check [Docs]() here.', '', '$$', 'E = mc^2'].join(
      '\n'
    )

    const report = analyzeMarkdownPreflight(md)
    expect(report.errors.some((i) => i.ruleId === 'unclosed-math-block')).toBe(true)

    const headingIssue = report.warnings.find((i) => i.ruleId === 'heading-level-skip')
    expect(headingIssue?.fixable).toBe(true)
    const fixedHeading = applyPreflightQuickFix(md, headingIssue!)
    expect(fixedHeading).toContain('## Deep Heading')

    const linkIssue = report.warnings.find((i) => i.ruleId === 'empty-link-target')
    expect(linkIssue?.fixable).toBe(true)
    const fixedLink = applyPreflightQuickFix(fixedHeading, linkIssue!)
    expect(fixedLink).toContain('Check Docs here.')
  })

  it('detects BL-079 excessive blank lines (>=3), mixed list markers, and trailing whitespace outside code/math blocks with one-click fixes', async() => {
    const {
      analyzeMarkdownPreflight,
      applyAllPreflightQuickFixes,
      applyPreflightQuickFix
    } = await import('@shared/preflight/preflightEngine')

    const md = [
      '# Lint Target',
      '',
      '',
      '',
      '- item one   ',
      '* item two',
      '  + nested star ok',
      '+ item three',
      '',
      '```md',
      '- in-code-ignored',
      '* in-code-ignored   ',
      '',
      '',
      '',
      '```',
      '',
      '$$',
      'x = 1   ',
      '',
      '',
      '',
      '$$',
      '',
      'Paragraph with trailing tab\t'
    ].join('\n')

    const report = analyzeMarkdownPreflight(md)
    const blankIssues = report.warnings.filter((i) => i.ruleId === 'excessive-blank-lines')
    const listIssues = report.warnings.filter((i) => i.ruleId === 'mixed-list-markers')
    const wsIssues = report.warnings.filter((i) => i.ruleId === 'trailing-whitespace')

    expect(blankIssues).toHaveLength(1)
    expect(listIssues).toHaveLength(2)
    expect(wsIssues).toHaveLength(2)
    expect(wsIssues.every((i) => i.line !== 12 && i.line !== 19)).toBe(true)

    const fixedOneWs = applyPreflightQuickFix(md, wsIssues[0]!)
    expect(fixedOneWs).toContain('- item one\n')

    const fixedAll = applyAllPreflightQuickFixes(md)
    expect(fixedAll).toContain('- item one\n- item two\n  + nested star ok\n- item three')
    expect(fixedAll.endsWith('Paragraph with trailing tab')).toBe(true)
    expect(fixedAll).not.toContain('\t')
    expect(fixedAll).toContain('* in-code-ignored   ')
    expect(fixedAll).toContain('x = 1   ')

    const cleanReport = analyzeMarkdownPreflight(fixedAll)
    expect(cleanReport.warnings.filter((i) =>
      i.ruleId === 'excessive-blank-lines' ||
      i.ruleId === 'mixed-list-markers' ||
      i.ruleId === 'trailing-whitespace'
    )).toHaveLength(0)
  })

  it('checks local images and relative links in main process while guarding against workspace path escapes', async() => {
    const { checkPreflightLocalTargets } = await import(
      'main_renderer/preflight/preflightService'
    )

    const workspace = makeTempDir()
    const outside = makeTempDir()
    fs.mkdirSync(path.join(workspace, 'assets'), { recursive: true })
    fs.mkdirSync(path.join(workspace, 'notes'), { recursive: true })

    const notePath = path.join(workspace, 'notes', 'guide.md')
    fs.writeFileSync(notePath, '# Guide\n')
    fs.writeFileSync(path.join(workspace, 'assets', 'arch.png'), 'png')
    fs.writeFileSync(path.join(workspace, 'notes', 'sibling.md'), '# Sibling\n')
    fs.writeFileSync(path.join(outside, 'secret.md'), '# Secret\n')

    const result = await checkPreflightLocalTargets({
      baseFilePath: notePath,
      workspaceRoot: workspace,
      targets: [
        '../assets/arch.png',
        './sibling.md',
        './missing.png',
        `../../${path.basename(outside)}/secret.md`
      ]
    })

    expect(result['../assets/arch.png']).toBe(true)
    expect(result['./sibling.md']).toBe(true)
    expect(result['./missing.png']).toBe(false)
    expect(result[`../../${path.basename(outside)}/secret.md`]).toBe(false)
  })
})
