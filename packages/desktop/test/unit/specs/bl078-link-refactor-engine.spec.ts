import fs from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

// `guessEncoding` depends on native `ced`, which may not be built in unit-test CI.
vi.mock('ced', () => ({ default: () => 'UTF-8' }))

import {
  applyMarkdownLinkRefactorEdits,
  planMarkdownLinkRefactorForContent,
  toPlainLinkRefactorApplyRequest,
  toPlainLinkRefactorInspectRequest
} from '@shared/linkRefactor/linkRefactorEngine'
import type { LocalHistoryReason } from '@shared/types/documentIntelligence'
import { LinkRefactorService } from '../../../src/main/linkRefactor/linkRefactorService'

const tmpDirs: string[] = []

const createTempWorkspace = async(): Promise<string> => {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'inkiva-bl078-'))
  tmpDirs.push(dir)
  return dir
}

describe('BL-078 link refactor engine & main service', () => {
  beforeEach(() => {
    vi.clearAllMocks()
  })

  afterEach(async() => {
    for (const dir of tmpDirs.splice(0, tmpDirs.length)) {
      await fs.rm(dir, { recursive: true, force: true })
    }
  })

  it('rewrites relative markdown links, images, HTML img/a tags, keeps fragments/titles, and skips code/math blocks', () => {
    const content = [
      '# Overview\r\n',
      '\r\n',
      'See [Old Guide](./old-name.md#install "Install Guide") and ![Diagram](./assets/old.png).\r\n',
      'Inline code `[Skip](./old-name.md)` and escaped \\[link](./old-name.md) stay.\r\n',
      '<img src="./old-name.md" alt="weird"> and <a href="./assets/old.png#sec">img</a>\r\n',
      '```markdown\r\n',
      '[Inside Fenced](./old-name.md)\r\n',
      '![Inside Fenced](./assets/old.png)\r\n',
      '```\r\n',
      '$$\r\n',
      '\\text{[Inside Math](./old-name.md)}\r\n',
      '$$\r\n',
      'External https://example.com/old-name.md and #local stay untouched.\r\n'
    ].join('')

    const plan = planMarkdownLinkRefactorForContent({
      docPath: '/ws/docs/index.md',
      content,
      fromPath: '/ws/docs/old-name.md',
      toPath: '/ws/docs/guides/new-name.md',
      pathKind: 'file'
    })

    expect(plan.occurrences).toHaveLength(2)
    expect(plan.occurrences[0]).toMatchObject({
      line: 3,
      kind: 'link',
      rawDestination: './old-name.md#install',
      nextDestination: './guides/new-name.md#install'
    })
    expect(plan.occurrences[1]).toMatchObject({
      line: 5,
      kind: 'html-image',
      rawDestination: './old-name.md',
      nextDestination: './guides/new-name.md'
    })

    const rewritten = applyMarkdownLinkRefactorEdits({
      docPath: '/ws/docs/index.md',
      content,
      fromPath: '/ws/docs/old-name.md',
      toPath: '/ws/docs/guides/new-name.md',
      pathKind: 'file'
    })

    expect(rewritten.updatedCount).toBe(2)
    expect(rewritten.markdown).toContain('[Old Guide](./guides/new-name.md#install "Install Guide")')
    expect(rewritten.markdown).toContain('<img src="./guides/new-name.md" alt="weird">')
    expect(rewritten.markdown).toContain('Inline code `[Skip](./old-name.md)`')
    expect(rewritten.markdown).toContain('[Inside Fenced](./old-name.md)')
    expect(rewritten.markdown).toContain('\\text{[Inside Math](./old-name.md)}')
    expect(rewritten.markdown.endsWith('\r\n')).toBe(true)
    expect(rewritten.markdown.split('\r\n')).toHaveLength(content.split('\r\n').length)
  })

  it('recomputes relative paths across directory rename and image moves', () => {
    const content = [
      '![Hero](../assets/hero%20shot.png "Hero")',
      '[Deep](<./folder/sub/note.md#part-2>)',
      '[Sub](../assets/sub/doc.md)'
    ].join('\n')

    const imgResult = applyMarkdownLinkRefactorEdits({
      docPath: '/ws/notes/entry.md',
      content,
      fromPath: '/ws/assets/hero shot.png',
      toPath: '/ws/media/hero-renamed.png',
      pathKind: 'file'
    })
    expect(imgResult.updatedCount).toBe(1)
    expect(imgResult.markdown).toContain('![Hero](../media/hero-renamed.png "Hero")')

    const dirResult = applyMarkdownLinkRefactorEdits({
      docPath: '/ws/notes/entry.md',
      content,
      fromPath: '/ws/notes/folder',
      toPath: '/ws/archive/folder',
      pathKind: 'directory'
    })
    expect(dirResult.updatedCount).toBe(1)
    expect(dirResult.markdown).toContain('[Deep](<../archive/folder/sub/note.md#part-2>)')
  })

  it('strips Vue proxies into structuredClone-safe plain IPC requests', () => {
    const inspectReq = toPlainLinkRefactorInspectRequest({
      workspaceRoot: '/ws',
      fromPath: '/ws/a.md',
      toPath: '/ws/b.md',
      pathKind: 'file',
      openTabs: [{ id: 't1', pathname: '/ws/index.md', markdown: '# Hi', isSaved: true }]
    })
    expect(() => structuredClone(inspectReq)).not.toThrow()

    const applyReq = toPlainLinkRefactorApplyRequest({
      workspaceRoot: '/ws',
      fromPath: '/ws/a.md',
      toPath: '/ws/b.md',
      pathKind: 'file',
      selectedFilePaths: ['/ws/index.md'],
      openTabs: [{ id: 't1', pathname: '/ws/index.md', markdown: '# Hi', isSaved: false }]
    })
    expect(() => structuredClone(applyReq)).not.toThrow()
  })

  it('scans workspace safely, blocks symlink escapes, saves Local History snapshot before writing, and skips unselected files', async() => {
    const root = await createTempWorkspace()
    const outside = await createTempWorkspace()

    await fs.mkdir(path.join(root, 'guides'), { recursive: true })
    await fs.mkdir(path.join(root, 'ignored-dir'), { recursive: true })
    await fs.writeFile(path.join(root, '.inkivaignore'), 'ignored-dir/\n', 'utf8')

    const docA = path.join(root, 'index.md')
    const docB = path.join(root, 'notes.md')
    const ignoredDoc = path.join(root, 'ignored-dir', 'skip.md')
    const externalDoc = path.join(outside, 'secret.md')

    const initialA = 'Link to [Moved](./old.md#top).\r\n'
    const initialB = 'Second [Moved](./old.md).\n'
    await fs.writeFile(docA, initialA, 'utf8')
    await fs.writeFile(docB, initialB, 'utf8')
    await fs.writeFile(ignoredDoc, 'Ignored [Moved](../old.md).\n', 'utf8')
    await fs.writeFile(externalDoc, 'Outside [Moved](./old.md).\n', 'utf8')

    // Attempt symlink escape inside workspace pointing outside
    try {
      await fs.symlink(externalDoc, path.join(root, 'escape.md'))
    } catch {
      // Symlinks might be restricted in some environments; realpath containment test below still covers path traversal.
    }

    const callOrder: string[] = []
    const createSnapshot = vi.fn(
      async(input: {
        filePath: string
        content: string
        reason?: LocalHistoryReason
      }) => {
        callOrder.push(`snapshot:${input.filePath}`)
        return {
          id: 'snap-1',
          filePath: input.filePath,
          createdAt: Date.now(),
          reason: input.reason ?? ('before-external-change' as const),
          size: Buffer.byteLength(input.content, 'utf8')
        }
      }
    )
    const writeFileSpy = vi.fn(async(filePath: string, content: string) => {
      callOrder.push(`write:${filePath}`)
      await fs.writeFile(filePath, content, 'utf8')
    })

    const service = new LinkRefactorService({
      createSnapshot,
      writeMarkdownFile: writeFileSpy
    })

    const inspectResult = await service.inspect({
      workspaceRoot: root,
      fromPath: path.join(root, 'old.md'),
      toPath: path.join(root, 'guides', 'new.md'),
      pathKind: 'file'
    })

    expect(inspectResult.totalFiles).toBe(2)
    expect(inspectResult.totalLinks).toBe(2)
    expect(inspectResult.files.map((f) => f.relativePath).sort()).toEqual(['index.md', 'notes.md'])

    // Only select docA; docB stays unselected and untouched
    const applyResult = await service.apply({
      workspaceRoot: root,
      fromPath: path.join(root, 'old.md'),
      toPath: path.join(root, 'guides', 'new.md'),
      pathKind: 'file',
      selectedFilePaths: [docA, path.join(root, '..', path.basename(outside), 'secret.md')]
    })

    expect(applyResult.totalUpdatedFiles).toBe(1)
    expect(applyResult.totalUpdatedLinks).toBe(1)
    expect(applyResult.snapshotCount).toBe(1)
    expect(createSnapshot).toHaveBeenCalledTimes(1)
    expect(createSnapshot).toHaveBeenCalledWith(
      expect.objectContaining({
        filePath: await fs.realpath(docA),
        content: initialA,
        reason: 'before-external-change'
      })
    )
    expect(callOrder[0]).toBe(`snapshot:${await fs.realpath(docA)}`)
    expect(callOrder[1]).toBe(`write:${await fs.realpath(docA)}`)

    expect(await fs.readFile(docA, 'utf8')).toBe('Link to [Moved](./guides/new.md#top).\r\n')
    expect(await fs.readFile(docB, 'utf8')).toBe(initialB)
    expect(await fs.readFile(externalDoc, 'utf8')).toBe('Outside [Moved](./old.md).\n')
  })

  it('aborts disk write if Local History snapshot creation fails', async() => {
    const root = await createTempWorkspace()
    const docA = path.join(root, 'index.md')
    await fs.writeFile(docA, '[Target](./a.md)\n', 'utf8')

    const writeFileSpy = vi.fn()
    const service = new LinkRefactorService({
      createSnapshot: vi.fn().mockRejectedValue(new Error('disk full')),
      writeMarkdownFile: writeFileSpy
    })

    const res = await service.apply({
      workspaceRoot: root,
      fromPath: path.join(root, 'a.md'),
      toPath: path.join(root, 'b.md'),
      pathKind: 'file',
      selectedFilePaths: [docA]
    })

    expect(writeFileSpy).not.toHaveBeenCalled()
    expect(res.totalUpdatedFiles).toBe(0)
    expect(res.skippedFiles).toHaveLength(1)
    expect(await fs.readFile(docA, 'utf8')).toBe('[Target](./a.md)\n')
  })
})
