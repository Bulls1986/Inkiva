import fs from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { buildContextBundle, parseOutlineWithLines } from '@inkiva/doc-core'
import {
  MAX_WORKSPACE_FILE_BYTES,
  MAX_WORKSPACE_FILES,
  listWorkspaceMarkdownFiles,
  readWorkspaceMarkdownFile
} from '../../../src/main/workspaceRead/workspaceReadService'
import { createWorkspaceCapabilityBridge } from '@/services/contracts/workspaceCapabilityAdapter'

const tempDirs: string[] = []

async function createTempDir(prefix: string): Promise<string> {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), prefix))
  tempDirs.push(dir)
  return dir
}

afterEach(async() => {
  while (tempDirs.length > 0) {
    const dir = tempDirs.pop()!
    await fs.rm(dir, { recursive: true, force: true })
  }
})

describe('BL-043: main workspaceReadService & CapabilityBridge security', () => {
  it('rejects .., ., empty segments, null bytes, absolute paths, and Windows drive letters', async() => {
    const root = await createTempDir('inkiva-ws-lex-')
    await fs.writeFile(path.join(root, 'note.md'), '# Note\n', 'utf8')

    const badPaths = [
      '../secret.md',
      'sub/../../secret.md',
      './note.md',
      'sub//note.md',
      '/etc/passwd',
      'C:\\Users\\test\\note.md',
      'D:/secret.md',
      'note\0.md',
      ''
    ]

    for (const candidate of badPaths) {
      await expect(readWorkspaceMarkdownFile(root, candidate)).rejects.toThrow()
    }
  })

  it('blocks symlink escapes outside workspaceRoot in both list and read', async() => {
    const root = await createTempDir('inkiva-ws-root-')
    const outside = await createTempDir('inkiva-ws-outside-')

    await fs.writeFile(path.join(root, 'inside.md'), '# Inside\nhello\n', 'utf8')
    await fs.writeFile(path.join(outside, 'secret.md'), '# Secret\ntop secret\n', 'utf8')
    await fs.mkdir(path.join(outside, 'nested-dir'))
    await fs.writeFile(path.join(outside, 'nested-dir', 'leak.md'), '# Leak\n', 'utf8')

    await fs.symlink(path.join(outside, 'secret.md'), path.join(root, 'escape-file.md'))
    await fs.symlink(path.join(outside, 'nested-dir'), path.join(root, 'escape-dir'))

    const files = await listWorkspaceMarkdownFiles(root)
    expect(files.map((f) => f.relativePath)).toEqual(['inside.md'])

    await expect(readWorkspaceMarkdownFile(root, 'escape-file.md')).rejects.toThrow(
      /Symlink escape/i
    )
    await expect(readWorkspaceMarkdownFile(root, 'escape-dir/leak.md')).rejects.toThrow(
      /Symlink escape/i
    )
  })

  it('skips .git and node_modules directories and excludes/rejects files > 10 MB before reading', async() => {
    const root = await createTempDir('inkiva-ws-filter-')
    await fs.mkdir(path.join(root, '.git', 'hooks'), { recursive: true })
    await fs.mkdir(path.join(root, 'node_modules', 'pkg'), { recursive: true })
    await fs.mkdir(path.join(root, 'docs'), { recursive: true })

    await fs.writeFile(path.join(root, '.git', 'COMMIT_EDITMSG.md'), '# ignored\n', 'utf8')
    await fs.writeFile(path.join(root, 'node_modules', 'pkg', 'README.md'), '# ignored\n', 'utf8')
    await fs.writeFile(path.join(root, 'docs', 'spec.md'), '# Spec\nValid doc\n', 'utf8')
    await fs.writeFile(path.join(root, 'docs', 'image.png'), 'binary', 'utf8')

    // Create a >10 MB sparse file using truncate
    const hugePath = path.join(root, 'huge.md')
    const handle = await fs.open(hugePath, 'w')
    await handle.truncate(MAX_WORKSPACE_FILE_BYTES + 1024)
    await handle.close()

    const files = await listWorkspaceMarkdownFiles(root)
    expect(files.map((f) => f.relativePath)).toEqual(['docs/spec.md'])

    const readSpy = vi.spyOn(fs, 'readFile')
    await expect(readWorkspaceMarkdownFile(root, 'huge.md')).rejects.toThrow(/exceeds/i)
    expect(readSpy).not.toHaveBeenCalled()
    readSpy.mockRestore()
  })

  it('rejects non-Markdown files, ignored directory segments (.git/node_modules), and intra-workspace .md -> .env symlinks', async() => {
    const root = await createTempDir('inkiva-ws-allowlist-')
    await fs.mkdir(path.join(root, '.git'), { recursive: true })
    await fs.mkdir(path.join(root, 'node_modules', 'pkg'), { recursive: true })
    await fs.writeFile(path.join(root, '.env'), 'SECRET_KEY=top-secret\n', 'utf8')
    await fs.writeFile(path.join(root, '.git', 'config'), '[core]\n', 'utf8')
    await fs.writeFile(path.join(root, '.git', 'COMMIT_EDITMSG.md'), '# ignored\n', 'utf8')
    await fs.writeFile(path.join(root, 'node_modules', 'pkg', 'README.md'), '# ignored\n', 'utf8')
    await fs.symlink(path.join(root, '.env'), path.join(root, 'alias.md'))
    await fs.symlink(path.join(root, '.git', 'COMMIT_EDITMSG.md'), path.join(root, 'git-note.md'))

    await expect(readWorkspaceMarkdownFile(root, '.env')).rejects.toThrow(/Only Markdown/i)
    await expect(readWorkspaceMarkdownFile(root, '.git/config')).rejects.toThrow(/ignored directory/i)
    await expect(readWorkspaceMarkdownFile(root, '.git/COMMIT_EDITMSG.md')).rejects.toThrow(
      /ignored directory/i
    )
    await expect(readWorkspaceMarkdownFile(root, 'node_modules/pkg/README.md')).rejects.toThrow(
      /ignored directory/i
    )
    await expect(readWorkspaceMarkdownFile(root, 'alias.md')).rejects.toThrow(/Only Markdown/i)
    await expect(readWorkspaceMarkdownFile(root, 'git-note.md')).rejects.toThrow(
      /ignored directory/i
    )
  })

  it('enforces the 2000-file hard cap during recursive enumeration', async() => {
    const root = await createTempDir('inkiva-ws-cap-')
    const batchDir = path.join(root, 'many')
    await fs.mkdir(batchDir, { recursive: true })

    const totalToCreate = MAX_WORKSPACE_FILES + 25
    await Promise.all(
      Array.from({ length: totalToCreate }, (_, idx) =>
        fs.writeFile(path.join(batchDir, `doc-${String(idx).padStart(4, '0')}.md`), `# ${idx}\n`, 'utf8')
      )
    )

    const files = await listWorkspaceMarkdownFiles(root)
    expect(files.length).toBe(MAX_WORKSPACE_FILES)
  })
})

describe('BL-043: CapabilityBridge adapter, section slicing & ContextBundleDrawer contract', () => {
  it('routes workspace read through CapabilityBridge and bundles selected sections with budget tracking', async() => {
    const sampleDoc = [
      '---',
      'title: Architecture',
      '---',
      '',
      '<!-- internal note -->',
      '',
      '# Overview',
      'System overview paragraph.',
      '',
      '## Security',
      'Symlink containment and 10MB stat cap.',
      '',
      '## Performance',
      'Keep cold start fast.'
    ].join('\n')

    const mockApi = {
      listMarkdown: vi.fn().mockResolvedValue({
        workspaceRoot: '/workspace/demo',
        files: [{ relativePath: 'docs/arch.md', sizeBytes: sampleDoc.length, mtimeMs: 1000 }]
      }),
      readFile: vi.fn().mockResolvedValue({
        relativePath: 'docs/arch.md',
        content: sampleDoc
      })
    }

    const bridge = createWorkspaceCapabilityBridge(mockApi)
    expect(await bridge.getWorkspaceRoot()).toBe('/workspace/demo')

    const listed = await bridge.listWorkspaceMarkdownFiles()
    expect(listed).toHaveLength(1)

    const loaded = await bridge.readWorkspaceFile('docs/arch.md')
    const outline = parseOutlineWithLines(loaded.content)
    const securitySection = outline.find((s) => s.title === 'Security')
    expect(securitySection).toBeDefined()

    const bundle = buildContextBundle(
      [
        {
          relativePath: loaded.relativePath,
          content: loaded.content,
          sectionIds: [securitySection!.id]
        }
      ],
      {
        format: 'xml',
        includeDirectoryTree: true,
        stripFrontmatter: true,
        stripHtmlComments: true,
        maxTokenBudget: 10
      }
    )

    expect(bundle.output).toContain('Symlink containment')
    expect(bundle.output).not.toContain('internal note')
    expect(bundle.output).not.toContain('Keep cold start fast')
    expect(bundle.totalTokens).toBeGreaterThan(10)
    expect(bundle.overBudget).toBe(true)

    await expect(bridge.readWorkspaceFile('../escape.md')).rejects.toThrow()
  })

  it('ContextBundleDrawer.vue enforces lazy loading, debounced estimation, budget presets, and zero AI chat/network', async() => {
    const drawerPath = path.resolve(
      import.meta.dirname,
      '../../../src/renderer/src/components/contextBundle/ContextBundleDrawer.vue'
    )
    const source = await fs.readFile(drawerPath, 'utf8')

    expect(source).toContain('createWorkspaceCapabilityBridge')
    expect(source).toContain('parseOutlineWithLines')
    expect(source).toContain('buildContextBundle')
    expect(source).toContain('300')
    expect(source).toContain('8192')
    expect(source).toContain('32768')
    expect(source).toContain('131072')
    expect(source).toContain('indeterminate.prop')
    expect(source).not.toMatch(/fetch\(|axios|XMLHttpRequest|chat/i)
  })

  it('places contextBundle at the root level of en.json and zh-CN.json locales', async() => {
    for (const locale of ['en.json', 'zh-CN.json']) {
      const localePath = path.resolve(import.meta.dirname, `../../../static/locales/${locale}`)
      const parsed = JSON.parse(await fs.readFile(localePath, 'utf8')) as Record<string, unknown>
      expect(parsed.contextBundle).toBeDefined()
      expect((parsed.editor as Record<string, unknown> | undefined)?.contextBundle).toBeUndefined()
    }
  })
})
