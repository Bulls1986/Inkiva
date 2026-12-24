import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { afterEach, describe, expect, it, vi } from 'vitest'

// Avoid native `ced` binary requirement in headless Linux CI test runners.
vi.mock('ced', () => ({ default: () => 'UTF-8' }))

const tempDirs: string[] = []

const makeTempDir = (): string => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'inkiva-bl065-'))
  tempDirs.push(dir)
  return dir
}

afterEach(() => {
  while (tempDirs.length > 0) {
    const dir = tempDirs.pop()
    if (dir) {
      fs.rmSync(dir, { recursive: true, force: true })
    }
  }
})

describe('BL-065 main extractor, zero-vault scanner & surgical writeback', () => {
  it('extracts nested body tags, frontmatter tags, and tasks while skipping code blocks, URLs, hex colors, and headings', async() => {
    const { extractTagsAndTasksFromMarkdown } = await import(
      'main_renderer/tagsTasks/markdownTagsTasksExtractor'
    )

    const md = [
      '---',
      'title: Roadmap Spec',
      'tags:',
      '  - project/v015',
      '  - "#workflow"',
      '---',
      '# #HeadingNotATag',
      '',
      'Color #fff and #1a2b3c and issue #123 should be ignored.',
      'Visit [docs](https://example.com/guide#anchor) or <https://inkiva.app#hash> or https://foo.bar/a#top.',
      'Inline code `#codeTag` and ``#doubleTickTag`` must be skipped.',
      '<!-- #commented/tag should be skipped -->',
      '',
      'Real nested tags: #研发/核心 and #release/v0.15-rc1 here.',
      '',
      '```ts',
      'const fake = "#fencedTag";',
      '- [ ] Fake task inside fenced block',
      '```',
      '',
      '~~~markdown',
      '#tilde/skip',
      '* [ ] Fake tilde task',
      '~~~',
      '',
      '- [ ] Ship tag scanner #release/next',
      '  * [x] Preserve CRLF bytes',
      '+ [X] Verify escape guard'
    ].join('\n')

    const parsed = extractTagsAndTasksFromMarkdown(md)
    const tagNames = parsed.tags.map((item) => item.tag)

    expect(tagNames).toContain('project/v015')
    expect(tagNames).toContain('workflow')
    expect(tagNames).toContain('研发/核心')
    expect(tagNames).toContain('release/v0.15-rc1')
    expect(tagNames).toContain('release/next')

    expect(tagNames).not.toContain('HeadingNotATag')
    expect(tagNames).not.toContain('fff')
    expect(tagNames).not.toContain('1a2b3c')
    expect(tagNames).not.toContain('123')
    expect(tagNames).not.toContain('anchor')
    expect(tagNames).not.toContain('hash')
    expect(tagNames).not.toContain('top')
    expect(tagNames).not.toContain('codeTag')
    expect(tagNames).not.toContain('doubleTickTag')
    expect(tagNames).not.toContain('commented/tag')
    expect(tagNames).not.toContain('fencedTag')
    expect(tagNames).not.toContain('tilde/skip')

    expect(parsed.tasks).toEqual([
      { line: 26, text: 'Ship tag scanner #release/next', checked: false, marker: '-', indent: '' },
      { line: 27, text: 'Preserve CRLF bytes', checked: true, marker: '*', indent: '  ' },
      { line: 28, text: 'Verify escape guard', checked: true, marker: '+', indent: '' }
    ])
  })

  it('scans workspace in memory with zero vault files, honors .inkivaignore and hard ignores, and enforces 5000 cap', async() => {
    const {
      TAGS_TASKS_MAX_FILES,
      scanWorkspaceTagsAndTasks
    } = await import('main_renderer/tagsTasks/tagsTasksService')

    expect(TAGS_TASKS_MAX_FILES).toBe(5000)

    const workspace = makeTempDir()
    fs.mkdirSync(path.join(workspace, '.git'), { recursive: true })
    fs.mkdirSync(path.join(workspace, 'node_modules', 'pkg'), { recursive: true })
    fs.mkdirSync(path.join(workspace, 'archive', '2024'), { recursive: true })
    fs.mkdirSync(path.join(workspace, 'notes'), { recursive: true })

    fs.writeFileSync(path.join(workspace, '.inkivaignore'), '# Ignore archive\narchive/\n*.draft.md\n')
    fs.writeFileSync(path.join(workspace, '.git', 'ignored.md'), '#gitTag\n- [ ] Hidden\n')
    fs.writeFileSync(path.join(workspace, 'node_modules', 'pkg', 'readme.md'), '#nmTag\n- [ ] Hidden\n')
    fs.writeFileSync(path.join(workspace, 'archive', '2024', 'old.md'), '#oldTag\n- [ ] Old\n')
    fs.writeFileSync(path.join(workspace, 'notes', 'wip.draft.md'), '#draftTag\n')
    fs.writeFileSync(path.join(workspace, 'notes', 'alpha.md'), '---\ntags: [team/inkiva]\n---\n- [ ] Task A\n')
    fs.writeFileSync(path.join(workspace, 'notes', 'beta.md'), 'Use #team/docs\n- [x] Task B\n')
    fs.writeFileSync(path.join(workspace, 'notes', 'gamma.md'), 'More #team/inkiva\n')

    const result = await scanWorkspaceTagsAndTasks({ workspaceRoot: workspace })
    expect(result.scannedFiles).toBe(3)
    expect(result.truncated).toBe(false)
    expect(result.hasInkivaIgnore).toBe(true)

    const tagMap = new Map(result.tags.map((item) => [item.tag, item.count]))
    expect(tagMap.get('team/inkiva')).toBe(2)
    expect(tagMap.get('team/docs')).toBe(1)
    expect(tagMap.has('gitTag')).toBe(false)
    expect(tagMap.has('nmTag')).toBe(false)
    expect(tagMap.has('oldTag')).toBe(false)
    expect(tagMap.has('draftTag')).toBe(false)
    expect(result.tasks.map((item) => item.text)).toEqual(['Task A', 'Task B'])

    // Verify truncation behavior cleanly using custom maxFiles cap
    const capped = await scanWorkspaceTagsAndTasks({ workspaceRoot: workspace }, { maxFiles: 2 })
    expect(capped.scannedFiles).toBe(2)
    expect(capped.truncated).toBe(true)

    // Zero vault / private database files created in workspace
    expect(fs.existsSync(path.join(workspace, '.obsidian'))).toBe(false)
    expect(fs.existsSync(path.join(workspace, 'inkiva.db'))).toBe(false)
  })

  it('toggles single task line byte-exact preserving CRLF/BOM, blocks path escapes, and coordinates dirty tabs', async() => {
    const { toggleTaskInWorkspaceFile } = await import(
      'main_renderer/tagsTasks/tagsTasksService'
    )

    const workspace = makeTempDir()
    const outside = makeTempDir()
    const outsideFile = path.join(outside, 'secret.md')
    fs.writeFileSync(outsideFile, '- [ ] Secret\n')

    const targetFile = path.join(workspace, 'checklist.md')
    const initialBody = '\uFEFF# Checklist\r\n  - Keep spacing intact\r\n- [ ] Toggle target line #v015\r\n  * [x] Untouched second task\r\n'
    fs.writeFileSync(targetFile, initialBody, 'utf8')

    // Symlink escape attempt
    const escapeLink = path.join(workspace, 'escape-link.md')
    fs.symlinkSync(outsideFile, escapeLink)

    const escapePathResult = await toggleTaskInWorkspaceFile({
      workspaceRoot: workspace,
      filePath: path.join(workspace, '..', path.basename(outside), 'secret.md'),
      line: 1,
      expectedChecked: false,
      nextChecked: true
    })
    expect(escapePathResult.ok).toBe(false)
    expect(escapePathResult.reason).toBe('outside-workspace')

    const symlinkEscapeResult = await toggleTaskInWorkspaceFile({
      workspaceRoot: workspace,
      filePath: escapeLink,
      line: 1,
      expectedChecked: false,
      nextChecked: true
    })
    expect(symlinkEscapeResult.ok).toBe(false)
    expect(symlinkEscapeResult.reason).toBe('outside-workspace')

    // Clean disk surgical writeback preserves UTF-8 BOM and CRLF verbatim
    const toggled = await toggleTaskInWorkspaceFile({
      workspaceRoot: workspace,
      filePath: targetFile,
      line: 3,
      expectedChecked: false,
      nextChecked: true
    })
    expect(toggled.ok).toBe(true)
    expect(toggled.checked).toBe(true)

    const rawAfter = fs.readFileSync(targetFile)
    // BOM EF BB BF preserved
    expect(Array.from(rawAfter.subarray(0, 3))).toEqual([0xef, 0xbb, 0xbf])
    const expectedAfter = '\uFEFF# Checklist\r\n  - Keep spacing intact\r\n- [x] Toggle target line #v015\r\n  * [x] Untouched second task\r\n'
    expect(rawAfter.toString('utf8')).toBe(expectedAfter)

    // Dirty open tab in current window is updated in memory only without overwriting disk
    const dirtyContent = '# Checklist\n- [ ] Unsaved draft task\n'
    const dirtyRes = await toggleTaskInWorkspaceFile({
      workspaceRoot: workspace,
      filePath: targetFile,
      line: 2,
      expectedChecked: false,
      nextChecked: true,
      openTabs: [
        {
          tabId: 'tab-1',
          pathname: targetFile,
          markdown: dirtyContent,
          isSaved: false
        }
      ]
    })
    expect(dirtyRes.ok).toBe(true)
    expect(dirtyRes.openTabUpdate).toEqual({
      tabId: 'tab-1',
      pathname: targetFile,
      mode: 'dirty-draft',
      appliedMatchCount: 1,
      expectedMarkdown: dirtyContent,
      nextMarkdown: '# Checklist\n- [x] Unsaved draft task\n'
    })
    // Disk remains untouched by dirty draft toggle
    expect(fs.readFileSync(targetFile, 'utf8')).toBe(expectedAfter)
  })

  it('matches dirOnly .inkivaignore rules only against directories/descendants and avoids sync isMarkdownFile during scan (R5-3-5)', async() => {
    const fsMod = await import('node:fs')
    const {
      parseInkivaIgnore,
      isIgnoredByInkivaIgnore,
      scanWorkspaceTagsAndTasks
    } = await import('main_renderer/tagsTasks/tagsTasksService')

    const rules = parseInkivaIgnore('archive/\n/build/\nnotes.md/\n')
    expect(isIgnoredByInkivaIgnore('archive', false, rules)).toBe(false)
    expect(isIgnoredByInkivaIgnore('archive', true, rules)).toBe(true)
    expect(isIgnoredByInkivaIgnore('archive/old.md', false, rules)).toBe(true)
    expect(isIgnoredByInkivaIgnore('build', false, rules)).toBe(false)
    expect(isIgnoredByInkivaIgnore('build/a.md', false, rules)).toBe(true)

    const workspace = makeTempDir()
    fs.writeFileSync(path.join(workspace, '.inkivaignore'), 'notes.md/\n')
    fs.writeFileSync(path.join(workspace, 'notes.md'), '#kept\n- [ ] Keep file with same name as dirOnly rule\n')
    fs.writeFileSync(path.join(workspace, 'other.md'), '#other\n')

    const statSyncSpy = vi.spyOn(fsMod.default, 'statSync')
    try {
      const res = await scanWorkspaceTagsAndTasks({ workspaceRoot: workspace })
      expect(res.scannedFiles).toBe(2)
      expect(res.tags.map((t) => t.tag)).toContain('kept')
      const scanStatCalls = statSyncSpy.mock.calls.filter(([p]) => String(p).startsWith(fs.realpathSync(workspace)))
      expect(scanStatCalls).toHaveLength(0)
    } finally {
      statSyncSpy.mockRestore()
    }
  })
})
