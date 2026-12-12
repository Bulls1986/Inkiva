import fs from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'
import { afterEach, describe, expect, it } from 'vitest'
import { Context } from '@inkiva/kernel'
import {
  AGENTS_LINT_SERVICE_NAME,
  AgentsLintService,
  agentsLintPlugin,
  detectAgentSpecKind,
  extractRelativeRouteReferences,
  isAgentSpecFilename,
  lintAgentSpecDocument
} from '@shared/plugins/agentsLint'
import { checkRelativePathsFromDocument } from '../../../src/main/workspaceRead/workspaceReadService'

const tempDirs: string[] = []

afterEach(async() => {
  await Promise.all(
    tempDirs.splice(0).map((dir) => fs.rm(dir, { recursive: true, force: true }))
  )
})

describe('BL-044 Agent Spec Lint (@inkiva/kernel plugin & rules)', () => {
  it('recognizes AGENTS.md, CLAUDE.md, SKILL.md, and .cursorrules only', () => {
    expect(isAgentSpecFilename('/repo/AGENTS.md')).toBe(true)
    expect(detectAgentSpecKind('/repo/AGENTS.md')).toBe('agents')
    expect(detectAgentSpecKind('C:\\repo\\sub\\CLAUDE.md')).toBe('claude')
    expect(detectAgentSpecKind('/repo/.claude/skills/foo/SKILL.md')).toBe('skill')
    expect(detectAgentSpecKind('/repo/.cursorrules')).toBe('cursorrules')
    expect(detectAgentSpecKind('/repo/agents.md')).toBe('agents')

    expect(isAgentSpecFilename('/repo/README.md')).toBe(false)
    expect(isAgentSpecFilename('/repo/docs/guide.md')).toBe(false)
    expect(isAgentSpecFilename('/repo/SKILL.txt')).toBe(false)
    expect(isAgentSpecFilename('')).toBe(false)
    expect(isAgentSpecFilename(null)).toBe(false)
  })

  it('mounts and unmounts cleanly on @inkiva/kernel Context with zero leaks', () => {
    const ctx = new Context()
    const handle = ctx.plugin(agentsLintPlugin)

    expect(ctx.has(AGENTS_LINT_SERVICE_NAME)).toBe(true)
    const service = ctx.get<AgentsLintService>(AGENTS_LINT_SERVICE_NAME)
    expect(service).toBeInstanceOf(AgentsLintService)

    let eventCount = 0
    const off = ctx.on('agentsLint:updated', () => {
      eventCount++
    })

    const result = service!.lint({
      filePathOrName: '/repo/AGENTS.md',
      markdown: '# Role\nYou are an agent.\n\n## Boundaries\nNever push.\n\n## Verification\nRun `pnpm test`.\n'
    })
    expect(result.isAgentSpec).toBe(true)
    expect(result.kind).toBe('agents')
    expect(eventCount).toBe(1)

    // Dispose plugin handle and verify clean teardown
    handle.dispose()
    expect(ctx.has(AGENTS_LINT_SERVICE_NAME)).toBe(false)
    expect(ctx.get(AGENTS_LINT_SERVICE_NAME)).toBeUndefined()

    // Request event after dispose must not trigger lint or throw
    ctx.emit('agentsLint:run', {
      filePathOrName: '/repo/AGENTS.md',
      markdown: '# Role'
    })
    expect(eventCount).toBe(1)

    // Idempotent second dispose
    handle.dispose()
    off()
    ctx.scope.dispose()
  })

  it('enforces SKILL.md YAML frontmatter name and description contract', () => {
    const missingFm = lintAgentSpecDocument({
      filePathOrName: 'SKILL.md',
      markdown: '# My Skill\nDoes things.\n'
    })
    expect(missingFm.diagnostics.some((d) => d.ruleId === 'skill-frontmatter' && d.severity === 'error')).toBe(true)

    const emptyDesc = lintAgentSpecDocument({
      filePathOrName: 'SKILL.md',
      markdown: '---\nname: my-skill\ndescription: ""\n---\n\n# My Skill\n'
    })
    expect(emptyDesc.diagnostics.some((d) => d.ruleId === 'skill-frontmatter' && d.severity === 'error')).toBe(true)

    const validSkill = lintAgentSpecDocument({
      filePathOrName: 'SKILL.md',
      markdown: '---\nname: my-skill\ndescription: "Valid skill description"\n---\n\n# My Skill\n'
    })
    expect(validSkill.diagnostics.some((d) => d.ruleId === 'skill-frontmatter')).toBe(false)
  })

  it('warns above 4000 tokens or 300 lines and errors above 8000 tokens', () => {
    const longLines = Array.from({ length: 305 }, (_, i) => `line ${i + 1}`).join('\n')
    const lineWarning = lintAgentSpecDocument({
      filePathOrName: 'AGENTS.md',
      markdown: `# Role\n## Boundaries\n## Verification\n${longLines}`
    })
    expect(lineWarning.lines).toBeGreaterThan(300)
    expect(lineWarning.diagnostics.some((d) => d.ruleId === 'token-budget' && d.severity === 'warning')).toBe(true)

    const hugeText = 'word '.repeat(7000) // ~8750 tokens
    const tokenError = lintAgentSpecDocument({
      filePathOrName: 'CLAUDE.md',
      markdown: `# Role\n## Boundaries\n## Verification\n${hugeText}`
    })
    expect(tokenError.tokens).toBeGreaterThan(8000)
    expect(tokenError.diagnostics.some((d) => d.ruleId === 'token-budget' && d.severity === 'error')).toBe(true)
  })

  it('extracts relative routes while skipping fenced code blocks and external URLs', () => {
    const markdown = [
      '# Agent Guide',
      'Read [Architecture](docs/arch.md#overview) and `./scripts/verify.ts`.',
      'External [Site](https://example.com/docs) and [Mail](mailto:a@b.com) and [Anchor](#section).',
      '```bash',
      'cat ./ignored/in-code-block.md',
      'node scripts/not-checked.mjs',
      '```',
      '~~~md',
      '[Ignored](docs/also-ignored.md)',
      '~~~',
      'Also check `scripts/check.mjs`.'
    ].join('\n')

    const refs = extractRelativeRouteReferences(markdown)
    const targets = refs.map((r) => r.target)

    expect(targets).toContain('docs/arch.md')
    expect(targets).toContain('./scripts/verify.ts')
    expect(targets).toContain('scripts/check.mjs')
    expect(targets).not.toContain('https://example.com/docs')
    expect(targets).not.toContain('mailto:a@b.com')
    expect(targets).not.toContain('#section')
    expect(targets).not.toContain('./ignored/in-code-block.md')
    expect(targets).not.toContain('scripts/not-checked.mjs')
    expect(targets).not.toContain('docs/also-ignored.md')

    const result = lintAgentSpecDocument({
      filePathOrName: 'AGENTS.md',
      markdown,
      routeExistsMap: {
        'docs/arch.md': true,
        './scripts/verify.ts': false,
        'scripts/check.mjs': false
      }
    })
    const broken = result.diagnostics.filter((d) => d.ruleId === 'broken-relative-route')
    expect(broken.map((d) => d.target)).toEqual(['./scripts/verify.ts', 'scripts/check.mjs'])
  })

  it('detects duplicate H1/H2 headings, conflicting directives, and missing structure sections', () => {
    const markdown = [
      '# Role',
      'Always format output as JSON. Never format output as JSON.',
      '',
      '## Rules',
      'Follow strict checks.',
      '',
      '## Rules',
      'Duplicate section.'
    ].join('\n')

    const result = lintAgentSpecDocument({
      filePathOrName: 'AGENTS.md',
      markdown
    })

    expect(result.diagnostics.some((d) => d.ruleId === 'duplicate-heading' && d.severity === 'warning')).toBe(true)
    expect(result.diagnostics.some((d) => d.ruleId === 'conflicting-directive')).toBe(true)
    expect(result.diagnostics.some((d) => d.ruleId === 'structure-completeness' && d.severity === 'info')).toBe(true)
  })

  it('safely checks relative paths on disk without allowing root escape', async() => {
    const root = await fs.mkdtemp(path.join(os.tmpdir(), 'inkiva-bl044-'))
    const outsideDir = await fs.mkdtemp(path.join(os.tmpdir(), 'inkiva-bl044-out-'))
    tempDirs.push(root, outsideDir)
    const docsDir = path.join(root, 'docs')
    const subDir = path.join(root, 'sub')
    const scriptsDir = path.join(root, 'scripts')
    await fs.mkdir(docsDir, { recursive: true })
    await fs.mkdir(subDir, { recursive: true })
    await fs.mkdir(scriptsDir, { recursive: true })
    await fs.writeFile(path.join(docsDir, 'arch.md'), '# Arch', 'utf8')
    await fs.writeFile(path.join(scriptsDir, 'verify.ts'), 'export {}', 'utf8')
    await fs.writeFile(path.join(outsideDir, 'secret.txt'), 'secret', 'utf8')
    const agentFile = path.join(root, 'AGENTS.md')
    const subAgentFile = path.join(subDir, 'AGENTS.md')
    const readmeFile = path.join(root, 'README.md')
    const outsideAgentFile = path.join(outsideDir, 'AGENTS.md')
    await fs.writeFile(agentFile, '# Agent', 'utf8')
    await fs.writeFile(subAgentFile, '# Sub Agent', 'utf8')
    await fs.writeFile(readmeFile, '# Readme', 'utf8')
    await fs.writeFile(outsideAgentFile, '# Outside Agent', 'utf8')

    // Symlink pointing outside workspaceRoot
    await fs.symlink(path.join(outsideDir, 'secret.txt'), path.join(root, 'escape-link.txt'))

    const res = await checkRelativePathsFromDocument(root, agentFile, [
      'docs/arch.md',
      './docs/arch.md',
      'docs/missing.md',
      '../../etc/passwd',
      '/etc/passwd',
      'escape-link.txt'
    ])

    expect(res['docs/arch.md']).toBe(true)
    expect(res['./docs/arch.md']).toBe(true)
    expect(res['docs/missing.md']).toBe(false)
    expect(res['../../etc/passwd']).toBe(false)
    expect(res['/etc/passwd']).toBe(false)
    expect(res['escape-link.txt']).toBe(false)

    // Repo-root relative fallback for nested AGENTS.md inside workspaceRoot
    const nestedRes = await checkRelativePathsFromDocument(root, subAgentFile, [
      'scripts/verify.ts',
      './scripts/verify.ts'
    ])
    expect(nestedRes['scripts/verify.ts']).toBe(true)
    expect(nestedRes['./scripts/verify.ts']).toBe(false)

    // Rejects non-Agent spec files (e.g. README.md)
    const nonSpecRes = await checkRelativePathsFromDocument(root, readmeFile, ['docs/arch.md'])
    expect(nonSpecRes).toEqual({})

    // Rejects baseFilePath outside workspaceRoot (never falls back to realBaseDir)
    const outsideRes = await checkRelativePathsFromDocument(root, outsideAgentFile, ['secret.txt'])
    expect(outsideRes).toEqual({})
  })
})
