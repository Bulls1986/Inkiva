import fs from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'
import { afterEach, describe, expect, it } from 'vitest'

import {
  EMBED_DEFAULT_MAX_DEPTH,
  expandMarkdownEmbedsPure,
  extractMarkdownEmbedDirectives,
  toPlainEmbedResolveRequest
} from '@shared/embed/markdownEmbedEngine'
import { EmbedService } from '../../../src/main/embed/embedService'
import { mergeBookChapters } from '../../../src/main/bookExport/bookMergeService'

const tmpDirs: string[] = []

const makeTempDir = async(): Promise<string> => {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'inkiva-bl074-'))
  tmpDirs.push(dir)
  return dir
}

describe('BL-074 markdown cross-file embed engine & service', () => {
  afterEach(async() => {
    for (const dir of tmpDirs.splice(0, tmpDirs.length)) {
      await fs.rm(dir, { recursive: true, force: true })
    }
  })

  it('recognizes standard standalone relative embeds, rejects non-standard ![[...]], ignores images and code/math blocks', () => {
    const md = [
      '---',
      'title: Host',
      '---',
      '',
      '![[nonstandard/wiki.md]]',
      '![Normal Image](./assets/diagram.png)',
      '![External](https://example.com/sub.md)',
      'Inline ![inline](./sub.md) text around it stays a normal image/paragraph.',
      '![Intro](./chapters/intro.md#overview)',
      '![Snippet](./src/sample.ts#L2-L3)',
      '```markdown',
      '![Fenced](./chapters/fenced.md)',
      '```',
      '$$',
      '![Math](./chapters/math.md)',
      '$$'
    ].join('\n')

    const directives = extractMarkdownEmbedDirectives(md)
    expect(directives).toHaveLength(2)
    expect(directives[0]).toMatchObject({
      title: 'Intro',
      rawDestination: './chapters/intro.md#overview',
      targetPath: './chapters/intro.md',
      fragment: 'overview'
    })
    expect(directives[1]).toMatchObject({
      title: 'Snippet',
      rawDestination: './src/sample.ts#L2-L3',
      targetPath: './src/sample.ts',
      fragment: 'L2-L3'
    })
  })

  it('expands #heading sections, code line slices, enforces maxDepth <= 5, and blocks cycles cleanly', async() => {
    const files: Record<string, string> = {
      '/ws/root.md': '![Intro](./chapters/intro.md#overview)\n\n![Cycle](./a.md)\n\n![Deep](./d1.md)',
      '/ws/chapters/intro.md': '# Top\nPreamble\n\n## Overview\nBody line 1\nBody line 2\n\n## Next\nOther',
      '/ws/a.md': '# A\nFrom A\n\n![B](./b.md)',
      '/ws/b.md': '# B\nFrom B\n\n![A](./a.md)',
      '/ws/d1.md': 'D1\n\n![d2](./d2.md)',
      '/ws/d2.md': 'D2\n\n![d3](./d3.md)',
      '/ws/d3.md': 'D3\n\n![d4](./d4.md)',
      '/ws/d4.md': 'D4\n\n![d5](./d5.md)',
      '/ws/d5.md': 'D5\n\n![d6](./d6.md)',
      '/ws/d6.md': 'D6 should hit max depth'
    }

    const result = await expandMarkdownEmbedsPure({
      docPath: '/ws/root.md',
      markdown: files['/ws/root.md'],
      maxDepth: EMBED_DEFAULT_MAX_DEPTH,
      readTarget: async(fromDocPath, rawTargetPath) => {
        const baseDir = path.posix.dirname(fromDocPath)
        const resolved = path.posix.resolve(baseDir, rawTargetPath)
        const content = files[resolved]
        if (content === undefined) {
          return { status: 'missing', displayLabel: path.posix.relative('/ws', resolved) }
        }
        return {
          status: 'ok',
          canonicalPath: resolved,
          displayLabel: path.posix.basename(resolved),
          content,
          isCodeFile: false,
          ext: '.md'
        }
      }
    })

    expect(result.blocks).toHaveLength(3)
    expect(result.blocks[0].status).toBe('ok')
    expect(result.blocks[0].expandedMarkdown).toContain('## Overview')
    expect(result.blocks[0].expandedMarkdown).toContain('Body line 2')
    expect(result.blocks[0].expandedMarkdown).not.toContain('## Next')

    expect(result.blocks[1].status).toBe('cycle')
    expect(result.blocks[1].cycleChain).toEqual(['root.md', 'a.md', 'b.md', 'a.md'])

    expect(result.blocks[2].status).toBe('max-depth')
    expect(EMBED_DEFAULT_MAX_DEPTH).toBe(5)
  })

  it('blocks ../ parent escape and symlink escapes outside workspace via fs.realpath in EmbedService', async() => {
    const ws = await makeTempDir()
    const outside = await makeTempDir()

    await fs.mkdir(path.join(ws, 'chapters'), { recursive: true })
    await fs.writeFile(path.join(ws, 'chapters', 'sub.md'), '# Sub\nHello embed\n', 'utf8')
    await fs.writeFile(path.join(outside, 'secret.md'), '# Secret\nDo not leak\n', 'utf8')

    let hasSymlink: boolean
    try {
      await fs.symlink(path.join(outside, 'secret.md'), path.join(ws, 'link-secret.md'))
      hasSymlink = true
    } catch {
      hasSymlink = false
    }

    const service = new EmbedService()
    const docPath = path.join(ws, 'main.md')
    const markdown = [
      '![Sub](./chapters/sub.md)',
      `![Escape](../${path.basename(outside)}/secret.md)`,
      ...(hasSymlink ? ['![Symlink](./link-secret.md)'] : []),
      '![Missing](./missing.md)'
    ].join('\n')

    const res = await service.resolve({
      sourcePath: docPath,
      workspaceRoot: ws,
      markdown
    })

    const byTarget = new Map(res.blocks.map((b) => [b.targetPath, b]))
    expect(byTarget.get('./chapters/sub.md')?.status).toBe('ok')
    expect(byTarget.get('./chapters/sub.md')?.expandedMarkdown).toContain('Hello embed')
    expect(byTarget.get(`../${path.basename(outside)}/secret.md`)?.status).toBe('outside-workspace')
    if (hasSymlink) {
      expect(byTarget.get('./link-secret.md')?.status).toBe('outside-workspace')
    }
    expect(byTarget.get('./missing.md')?.status).toBe('missing')

    const plain = toPlainEmbedResolveRequest({
      sourcePath: docPath,
      workspaceRoot: ws,
      markdown,
      openTabs: [{ id: '1', pathname: docPath, markdown, isSaved: false }]
    })
    expect(() => structuredClone(plain)).not.toThrow()
  })

  it('expands BL-074 embeds recursively when BL-064 merges book chapters', async() => {
    const ws = await makeTempDir()
    const ch1 = path.join(ws, 'chapter1.md')
    const partial = path.join(ws, 'partial.md')

    await fs.writeFile(partial, '## Embedded Section\nShared paragraph content.\n', 'utf8')
    await fs.writeFile(ch1, '# Chapter One\n\n![Partial](./partial.md#embedded-section)\n', 'utf8')

    const merged = await mergeBookChapters({
      chapters: [ch1],
      baseDir: ws,
      title: 'Test Book',
      includeCover: false,
      includeToc: true,
      pageBreakBetweenChapters: false
    })

    expect(merged.mergedMarkdown).toContain('Shared paragraph content.')
    expect(merged.chapters[0].headings.some((h) => h.text === 'Embedded Section')).toBe(true)
  })

  it('blocks encrypted embed targets and skips expansion for encrypted source documents (R5-6-1)', async() => {
    const ws = await makeTempDir()
    const sourcePath = path.join(ws, 'host.md')
    const secretPath = path.join(ws, 'secret.md')
    const encEnvelope = [
      '-----BEGIN INKIVA ENCRYPTED DOCUMENT-----',
      'Version: INKIVA-ENC-v1',
      'Cipher: aes-256-gcm',
      'Payload: AAAA',
      '-----END INKIVA ENCRYPTED DOCUMENT-----'
    ].join('\n')

    await fs.writeFile(secretPath, encEnvelope, 'utf8')
    const hostMd = '# Host\n\n![Secret](./secret.md)\n'
    await fs.writeFile(sourcePath, hostMd, 'utf8')

    const svc = new EmbedService()
    const resolved = await svc.resolve({
      sourcePath,
      workspaceRoot: ws,
      markdown: hostMd,
      openTabs: []
    })
    expect(resolved.blocks).toHaveLength(1)
    expect(resolved.blocks[0].status).toBe('encrypted-blocked')
    expect(resolved.blocks[0].expandedMarkdown).toBe('')

    const encSource = `${encEnvelope}\n![Leak](./secret.md)\n`
    const expanded = await svc.expandDocumentForExport({
      docPath: sourcePath,
      allowedRoot: ws,
      markdown: encSource
    })
    expect(expanded).toBe(encSource)
  })
})
