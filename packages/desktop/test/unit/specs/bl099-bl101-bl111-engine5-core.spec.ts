import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { createPinia, setActivePinia } from 'pinia'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import {
  PREFLIGHT_CHANNELS,
  toPlainPreflightLoadGlossaryRequest
} from '@shared/types/preflight'
import type { IpcInvokeChannels } from '@shared/types/ipc'
import {
  applySensitiveRedaction,
  maskSensitiveSnippet,
  scanSensitiveContent
} from '@shared/preflight/sensitiveScanner'
import {
  applyGlossaryReplacements,
  parseGlossaryJson,
  scanGlossaryIssues
} from '@shared/preflight/glossaryGuard'
import { optimizeMarkdownTokenDiet } from '@shared/preflight/tokenDiet'
import {
  createCorePreflightChecker,
  createGlossaryChecker,
  createRemoteImageChecker,
  createSensitiveScanChecker,
  createStyleLinterSlotChecker,
  PreflightPipeline
} from '@shared/preflight/preflightPipeline'
import { loadProjectGlossary } from '../../../src/main/preflight/preflightService'

describe('Engine 5 Core (BL-099 / BL-101 / BL-111): Unified Preflight, Glossary, Token-Diet', () => {
  const tempDirs: string[] = []

  beforeEach(() => {
    setActivePinia(createPinia())
  })

  afterEach(() => {
    vi.restoreAllMocks()
    for (const dir of tempDirs.splice(0)) {
      fs.rmSync(dir, { recursive: true, force: true })
    }
  })

  it('BL-099: scans secrets/PII with safe placeholder filtering, masks previews, and applies encrypted/read-only guards', () => {
    const awsKey = 'AKIA1234567890ABCDEF'
    const openaiKey = 'sk-proj-abc123def456ghi789jkl012'
    const githubToken = 'ghp_AbCdEf1234567890GhIjKlMnOpQr'
    const pemBlock = [
      '-----BEGIN RSA PRIVATE KEY-----',
      'MIIBOgIBAAJBALeFakeKeyMaterialLineForUnitTest',
      '-----END RSA PRIVATE KEY-----'
    ].join('\n')

    const markdown = [
      '# Release Notes',
      '',
      `AWS: ${awsKey}`,
      `OpenAI: ${openaiKey}`,
      `GitHub: ${githubToken}`,
      'Email: security@inkiva.dev',
      'Phone: +86 13912345678',
      '',
      pemBlock,
      '',
      'Safe placeholders:',
      'AWS doc example: AKIAIOSFODNN7EXAMPLE',
      'Example email: developer@example.com',
      'Masked token: [REDACTED:OPENAI_KEY] and YOUR_API_KEY_HERE'
    ].join('\n')

    const issues = scanSensitiveContent(markdown)
    expect(issues.length).toBeGreaterThanOrEqual(6)

    const serialized = JSON.stringify(issues)
    expect(serialized).not.toContain(awsKey)
    expect(serialized).not.toContain(openaiKey)
    expect(serialized).not.toContain(githubToken)
    expect(serialized).not.toContain('MIIBOgIBAAJBALeFakeKeyMaterialLineForUnitTest')
    expect(serialized).not.toContain('security@inkiva.dev')
    expect(serialized).not.toContain('13912345678')
    expect(serialized).not.toContain('AKIAIOSFODNN7EXAMPLE')
    expect(serialized).not.toContain('example.com')

    expect(maskSensitiveSnippet(awsKey)).not.toBe(awsKey)
    expect(maskSensitiveSnippet(awsKey)).toContain('***')

    // Read-only guard (BL-058)
    const roResult = applySensitiveRedaction(markdown, undefined, { isReadOnly: true })
    expect(roResult.ok).toBe(false)
    expect(roResult.reason).toBe('read-only')
    expect(roResult.replacedCount).toBe(0)
    expect(roResult.markdown).toBe(markdown)

    // Encrypted document guard (BL-075): must skip plaintext history snapshot and temp files
    const encSnapshotSpy = vi.fn()
    const encResult = applySensitiveRedaction(
      markdown,
      undefined,
      { isEncryptedDocument: true },
      encSnapshotSpy
    )
    expect(encResult.ok).toBe(true)
    expect(encResult.skipPlaintextSnapshot).toBe(true)
    expect(encResult.forbidTempFiles).toBe(true)
    expect(encResult.snapshotCreated).toBe(false)
    expect(encSnapshotSpy).not.toHaveBeenCalled()
    expect(encResult.markdown).not.toContain(awsKey)
    expect(encResult.markdown).not.toContain(openaiKey)
    expect(encResult.markdown).not.toContain(githubToken)
    expect(encResult.markdown).toContain('AKIAIOSFODNN7EXAMPLE')
    expect(encResult.markdown).toContain('developer@example.com')

    // Standard document: creates history snapshot before redacting
    const plainSnapshotSpy = vi.fn()
    const plainResult = applySensitiveRedaction(
      markdown,
      undefined,
      { isEncryptedDocument: false, isReadOnly: false },
      plainSnapshotSpy
    )
    expect(plainResult.ok).toBe(true)
    expect(plainResult.skipPlaintextSnapshot).toBe(false)
    expect(plainResult.snapshotCreated).toBe(true)
    expect(plainSnapshotSpy).toHaveBeenCalledTimes(1)
    expect(plainSnapshotSpy).toHaveBeenCalledWith(markdown)
  })

  it('BL-099: runs unified PreflightPipeline with <=1000ms timeout guard, plugin slot (BL-076), and remote image checks', async() => {
    const pipeline = new PreflightPipeline({ defaultTimeoutMs: 1000 })
    pipeline.register(createCorePreflightChecker())
    pipeline.register(createRemoteImageChecker())
    pipeline.register(createSensitiveScanChecker())
    pipeline.register(
      createStyleLinterSlotChecker((_md) => [
        {
          id: 'style-1',
          severity: 'warning',
          ruleId: 'style-ai-ism' as never,
          category: 'style',
          source: 'style-linter',
          line: 2,
          fixable: false,
          message: 'AI filler detected'
        }
      ])
    )
    pipeline.register({
      id: 'slow-checker',
      run: async() => {
        await new Promise((resolve) => setTimeout(resolve, 250))
        return [
          {
            id: 'late-1',
            severity: 'warning',
            ruleId: 'trailing-whitespace',
            line: 1,
            fixable: false
          }
        ]
      }
    })
    pipeline.register({
      id: 'crashing-checker',
      run: () => {
        throw new Error('simulated fault')
      }
    })

    const report = await pipeline.run(
      {
        markdown: '# Title\n\n### Skipped\n\n![Pic](https://cdn.example.com/banner.png)\n\nKey: ghp_AbCdEf1234567890GhIjKlMnOpQr',
        localTargetExists: {}
      },
      { timeoutMs: 40 }
    )

    expect(report.timedOut).toBe(true)
    expect(report.timedOutCheckers).toContain('slow-checker')
    const slowStatus = report.checkerResults.find((c) => c.checkerId === 'slow-checker')
    expect(slowStatus?.status).toBe('skipped-timeout')
    const crashStatus = report.checkerResults.find((c) => c.checkerId === 'crashing-checker')
    expect(crashStatus?.status).toBe('error')

    expect(report.issues.some((i) => i.ruleId === 'unlocalized-remote-image')).toBe(true)
    expect(report.issues.some((i) => i.ruleId === 'sensitive-secret')).toBe(true)
    expect(report.issues.some((i) => i.ruleId === 'heading-level-skip')).toBe(true)
    expect(report.issues.some((i) => i.source === 'style-linter')).toBe(true)
  })

  it('BL-101: loads glossary safely within workspace root, skips code/URLs, and deterministically fixes casing + CJK spacing', async() => {
    const tmpRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'inkiva-glossary-'))
    tempDirs.push(tmpRoot)
    const wsDir = path.join(tmpRoot, 'ws')
    const outsideDir = path.join(tmpRoot, 'outside')
    fs.mkdirSync(wsDir, { recursive: true })
    fs.mkdirSync(outsideDir, { recursive: true })
    fs.writeFileSync(
      path.join(wsDir, '.inkiva-glossary.json'),
      JSON.stringify({
        enforceCjkSpacing: true,
        entries: [
          { term: 'Inkiva', aliases: ['inkiva', 'INKIVA'] },
          { term: 'TypeScript', aliases: ['typescript', 'ts'] }
        ]
      }),
      'utf8'
    )
    fs.writeFileSync(
      path.join(outsideDir, '.inkiva-glossary.json'),
      JSON.stringify({ entries: [{ term: 'SecretBrand' }] }),
      'utf8'
    )

    const loaded = await loadProjectGlossary({
      workspaceRoot: wsDir,
      baseFilePath: path.join(wsDir, 'doc.md')
    })
    expect(loaded.found).toBe(true)
    expect(loaded.config.entries).toHaveLength(2)

    const escapeLoaded = await loadProjectGlossary({
      workspaceRoot: wsDir,
      baseFilePath: path.join(outsideDir, 'doc.md')
    })
    expect(escapeLoaded.config.entries.some((e) => e.term === 'SecretBrand')).toBe(false)

    // Symlink inside clean workspace pointing outside must be blocked
    const symlinkWs = path.join(tmpRoot, 'ws-symlink')
    fs.mkdirSync(symlinkWs, { recursive: true })
    fs.symlinkSync(
      path.join(outsideDir, '.inkiva-glossary.json'),
      path.join(symlinkWs, '.inkiva-glossary.json')
    )
    const symlinkLoaded = await loadProjectGlossary({
      workspaceRoot: symlinkWs,
      baseFilePath: path.join(symlinkWs, 'doc.md')
    })
    expect(symlinkLoaded.found).toBe(false)

    const md = [
      '---',
      'title: inkiva guide',
      '---',
      '',
      '使用inkiva和typescript编写文档。',
      '',
      'Check [docs](https://inkiva.app/typescript) and `inkiva` inline code.',
      '',
      '```ts',
      'const app = "inkiva typescript"',
      '```'
    ].join('\n')

    const parsed = parseGlossaryJson(
      JSON.stringify({
        enforceCjkSpacing: true,
        entries: [
          { term: 'Inkiva', aliases: ['inkiva'] },
          { term: 'TypeScript', aliases: ['typescript'] }
        ]
      })
    )
    const issues = scanGlossaryIssues(md, parsed)
    expect(issues.some((i) => i.ruleId === 'glossary-term')).toBe(true)

    const fixed = applyGlossaryReplacements(md, parsed)
    expect(fixed.ok).toBe(true)
    expect(fixed.replacedCount).toBeGreaterThanOrEqual(2)
    expect(fixed.markdown).toContain('使用 Inkiva 和 TypeScript 编写文档。')
    // Frontmatter, URL, inline code, and fenced code stay untouched
    expect(fixed.markdown).toContain('title: inkiva guide')
    expect(fixed.markdown).toContain('https://inkiva.app/typescript')
    expect(fixed.markdown).toContain('`inkiva`')
    expect(fixed.markdown).toContain('const app = "inkiva typescript"')

    const glossaryChecker = createGlossaryChecker()
    const checkerIssues = await glossaryChecker.run({ markdown: md, glossaryConfig: parsed })
    expect(checkerIssues.length).toBeGreaterThan(0)
  })

  it('BL-111: strips base64 images, redundant HTML style tags & comments while computing BL-037 token savings', () => {
    const bigBase64 = 'A'.repeat(2400)
    const md = [
      '# Architecture Spec',
      '',
      '<!-- internal draft comment to strip -->',
      '<div class="wrapper"><span style="color: red;">Important note</span></div>',
      '',
      `![Diagram](data:image/png;base64,${bigBase64})`,
      '',
      `<img src="data:image/jpeg;base64,${bigBase64}" alt="Photo" />`,
      '',
      '```html',
      '<!-- keep code comment -->',
      '<span style="color: blue;">keep inside code</span>',
      '```'
    ].join('\n')

    const res = optimizeMarkdownTokenDiet(md)
    expect(res.beforeTokens).toBeGreaterThan(res.afterTokens)
    expect(res.savedTokens).toBe(res.beforeTokens - res.afterTokens)
    expect(res.savedPercent).toBeGreaterThan(50)
    expect(res.strippedBase64Count).toBe(2)
    expect(res.strippedCommentCount).toBe(1)
    expect(res.strippedHtmlTagCount).toBeGreaterThanOrEqual(2)

    expect(res.optimizedMarkdown).toContain('Important note')
    expect(res.optimizedMarkdown).toContain('<!-- image omitted:')
    expect(res.optimizedMarkdown).not.toContain(bigBase64)
    expect(res.optimizedMarkdown).not.toContain('internal draft comment to strip')
    expect(res.optimizedMarkdown).toContain('<!-- keep code comment -->')
    expect(res.optimizedMarkdown).toContain('<span style="color: blue;">keep inside code</span>')
  })

  it('integrates IPC contracts, structuredClone sanitization, Pinia store actions, and trusted IPC window root', async() => {
    expect(PREFLIGHT_CHANNELS.loadGlossary).toBe('preflight:load-glossary')
    type LoadGlossaryArgs = IpcInvokeChannels['preflight:load-glossary']['args']
    const reqArgs: LoadGlossaryArgs = [
      toPlainPreflightLoadGlossaryRequest({
        baseFilePath: '/ws/doc.md',
        workspaceRoot: '/ws'
      })
    ]
    expect(() => structuredClone(reqArgs)).not.toThrow()

    // Test trusted IPC handler ignores forged workspaceRoot
    vi.resetModules()
    const handlers = new Map<string, (event: unknown, req: unknown) => Promise<unknown>>()
    const loadProjectGlossaryMock = vi.fn().mockResolvedValue({
      found: false,
      path: null,
      config: { entries: [] }
    })
    const resolveWindowWorkspaceRootMock = vi.fn().mockReturnValue('/trusted-ws')

    vi.doMock('electron', () => ({
      ipcMain: {
        handle: (channel: string, listener: (event: unknown, req: unknown) => Promise<unknown>) => {
          handlers.set(channel, listener)
        }
      }
    }))
    vi.doMock('../../../src/main/ipc/workspaceRead', () => ({
      resolveWindowWorkspaceRoot: resolveWindowWorkspaceRootMock
    }))
    vi.doMock('../../../src/main/preflight/preflightService', () => ({
      checkPreflightLocalTargets: vi.fn(),
      loadProjectGlossary: loadProjectGlossaryMock
    }))

    try {
      const { registerPreflightHandlers } = await import('../../../src/main/ipc/preflight')
      registerPreflightHandlers()
      const glossaryHandler = handlers.get(PREFLIGHT_CHANNELS.loadGlossary)
      expect(glossaryHandler).toBeTypeOf('function')
      await glossaryHandler?.({ sender: { id: 1 } }, {
        baseFilePath: '/trusted-ws/doc.md',
        workspaceRoot: '/etc/forged'
      })
      expect(loadProjectGlossaryMock).toHaveBeenCalledWith(
        expect.objectContaining({
          baseFilePath: '/trusted-ws/doc.md',
          workspaceRoot: '/trusted-ws'
        })
      )
    } finally {
      vi.doUnmock('electron')
      vi.doUnmock('../../../src/main/ipc/workspaceRead')
      vi.doUnmock('../../../src/main/preflight/preflightService')
      vi.resetModules()
    }

    // Store unified actions
    const { useEditorStore } = await import('@/store/editor')
    const { useProjectStore } = await import('@/store/project')
    const { usePreflightStore } = await import('@/store/preflight')
    ;(window as unknown as Record<string, unknown>).preflight = {
      checkLocalTargets: vi.fn().mockResolvedValue({}),
      loadGlossary: vi.fn().mockResolvedValue({
        found: true,
        path: '/ws/.inkiva-glossary.json',
        config: {
          enforceCjkSpacing: false,
          entries: [{ term: 'Inkiva', aliases: ['inkiva'] }]
        }
      })
    }

    const editorStore = useEditorStore()
    const projectStore = useProjectStore()
    const preflightStore = usePreflightStore()

    projectStore.projectTree = {
      pathname: '/ws',
      name: 'ws',
      isDirectory: true,
      isFile: false,
      isMarkdown: false,
      folders: [],
      files: []
    }
    editorStore.currentFile = {
      id: 'tab-e5',
      pathname: '/ws/spec.md',
      filename: 'spec.md',
      markdown: 'Use inkiva with ghp_AbCdEf1234567890GhIjKlMnOpQr',
      isEncrypted: false,
      isReadOnly: false
    } as never

    const unified = await preflightStore.runUnifiedCheck()
    expect(unified.issues.some((i) => i.ruleId === 'sensitive-secret')).toBe(true)
    expect(unified.issues.some((i) => i.ruleId === 'glossary-term')).toBe(true)

    const diet = preflightStore.runTokenDiet('<!-- c -->\n<span style="x">hello</span>')
    expect(diet.strippedCommentCount).toBe(1)
    expect(preflightStore.lastTokenDiet?.savedTokens).toBeGreaterThan(0)
  })
})
