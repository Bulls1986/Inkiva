import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { createPinia, setActivePinia } from 'pinia'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import type { ReadOnlyDecorationPort } from '@shared/types/contracts'

const readDesktop = (rel: string): string =>
  readFileSync(resolve(process.cwd(), rel), 'utf8').replace(/\r\n/g, '\n')

describe('BL-060 ReadOnlyDecorationPort contract & Git Gutter diff/revert', () => {
  beforeEach(() => {
    setActivePinia(createPinia())
  })

  it('supports gutter (git | authorship) and inline-range decorations via ReadOnlyDecorationPort', async() => {
    const { createReadOnlyDecorationRegistry } = await import('@/services/editor/readOnlyDecorations')

    const port: ReadOnlyDecorationPort = createReadOnlyDecorationRegistry()
    expect(port.hasActiveProviders()).toBe(false)

    const disposeGit = port.registerProvider({ id: 'git-gutter', lane: 'git' })
    expect(port.hasActiveProviders()).toBe(true)

    port.setDecorations('git-gutter', 'doc-1', [
      {
        id: 'hunk-0',
        kind: 'gutter',
        lane: 'git',
        changeType: 'mod',
        startLine: 2,
        endLine: 3
      }
    ])

    expect(port.getDecorations('doc-1')).toHaveLength(1)
    expect(port.getDecorations('doc-1')[0]).toMatchObject({
      kind: 'gutter',
      lane: 'git',
      changeType: 'mod',
      startLine: 2,
      endLine: 3
    })

    // Wave 4 inline-range compatibility
    const disposeLint = port.registerProvider({ id: 'languagetool' })
    port.setDecorations('languagetool', 'doc-1', [
      {
        id: 'lt-1',
        kind: 'inline-range',
        startLine: 4,
        endLine: 4,
        startColumn: 1,
        endColumn: 8,
        severity: 'warning',
        message: 'Grammar check'
      }
    ])
    expect(port.getDecorations('doc-1')).toHaveLength(2)

    disposeGit()
    expect(port.getDecorations('doc-1')).toHaveLength(1)
    disposeLint()
    expect(port.hasActiveProviders()).toBe(false)
    expect(port.getDecorations('doc-1')).toHaveLength(0)
  })

  it('maps HEAD vs working markdown into add/mod/del gutter hunks and reverts each hunk cleanly in memory', async() => {
    const { buildGitGutterHunks, revertGitHunk } = await import('@/services/git/gitGutterDiff')

    const headMd = [
      '# Title',
      '',
      'Line one',
      'Line two',
      'Line three',
      'Line four',
      'Line five'
    ].join('\n') + '\n'

    // Modify line 3, delete line 5, add line after Line five
    const workingMd = [
      '# Title',
      '',
      'Line one edited',
      'Line two',
      'Line four',
      'Line five',
      'Line six added'
    ].join('\n') + '\n'

    const summary = buildGitGutterHunks(headMd, workingMd)
    expect(summary.hunks.length).toBe(3)

    const modHunk = summary.hunks[0]!
    expect(modHunk.type).toBe('mod')
    expect(modHunk.newStartLine).toBe(3)
    expect(modHunk.newEndLine).toBe(3)

    const delHunk = summary.hunks[1]!
    expect(delHunk.type).toBe('del')
    expect(delHunk.removedText).toBe('Line three')

    const addHunk = summary.hunks[2]!
    expect(addHunk.type).toBe('add')
    expect(addHunk.addedText).toBe('Line six added')

    // Reverting only the modified hunk keeps the delete & add hunks intact
    const afterRevertMod = revertGitHunk(workingMd, modHunk)
    expect(afterRevertMod).toBe([
      '# Title',
      '',
      'Line one',
      'Line two',
      'Line four',
      'Line five',
      'Line six added'
    ].join('\n') + '\n')

    // Reverting only the delete hunk restores 'Line three' at the anchor
    const afterRevertDel = revertGitHunk(workingMd, delHunk)
    expect(afterRevertDel).toBe(
      [
        '# Title',
        '',
        'Line one edited',
        'Line two',
        'Line three',
        'Line four',
        'Line five',
        'Line six added'
      ].join('\n') + '\n'
    )

    // Reverting only the add hunk removes 'Line six added'
    const afterRevertAdd = revertGitHunk(workingMd, addHunk)
    expect(afterRevertAdd).toBe(
      [
        '# Title',
        '',
        'Line one edited',
        'Line two',
        'Line four',
        'Line five'
      ].join('\n') + '\n'
    )
  })

  it('preserves CRLF line endings when reverting a hunk', async() => {
    const { buildGitGutterHunks, revertGitHunk } = await import('@/services/git/gitGutterDiff')

    const headMd = 'alpha\r\nbeta\r\n'
    const workingMd = 'alpha\r\nbeta changed\r\n'
    const summary = buildGitGutterHunks(headMd, workingMd)

    expect(summary.hunks).toHaveLength(1)
    expect(revertGitHunk(workingMd, summary.hunks[0]!)).toBe(headMd)
  })

  it('maps virtualized .mu-virtual-segment blocks and computes gutter marker geometry', async() => {
    const { collectMountedBlockElements, computeVisibleGutterMarkers } = await import(
      '@/services/git/gitGutterLayout'
    )
    const { buildGitGutterHunks } = await import('@/services/git/gitGutterDiff')
    const { indexTopLevelMarkdownBlocks } = await import('@/util/lineNavigation')

    const container = document.createElement('div')
    container.className = 'mu-container'
    const segment = document.createElement('div')
    segment.className = 'mu-virtual-segment'
    const block0 = document.createElement('h1')
    block0.dataset.virtualBlockIndex = '0'
    const block1 = document.createElement('p')
    block1.dataset.virtualBlockIndex = '1'
    segment.appendChild(block0)
    segment.appendChild(block1)
    container.appendChild(segment)

    const mounted = collectMountedBlockElements(container)
    expect(mounted.get(0)).toBe(block0)
    expect(mounted.get(1)).toBe(block1)

    const headMd = '# Title\n\nOriginal paragraph\n\nDeleted paragraph\n'
    const workingMd = '# Title\n\nEdited paragraph\n'
    const summary = buildGitGutterHunks(headMd, workingMd)
    const { blocks } = indexTopLevelMarkdownBlocks(workingMd)

    const rectByBlockIndex = new Map<number, DOMRect>([
      [0, { left: 100, top: 60, right: 600, bottom: 96, width: 500, height: 36 } as DOMRect],
      [1, { left: 100, top: 110, right: 600, bottom: 140, width: 500, height: 30 } as DOMRect]
    ])

    const markers = computeVisibleGutterMarkers({
      hunks: summary.hunks,
      blocks,
      rectByBlockIndex,
      wrapperRect: { left: 20, top: 10 },
      scrollRect: { top: 10, bottom: 500 }
    })

    expect(markers).toHaveLength(1)
    expect(markers[0]!.leftPx).toBe(80)
    expect(markers[0]!.topPx).toBe(102)
    expect(markers[0]!.heightPx).toBe(26)
  })

  it('defers git probing until editor is editable, exposes M/U badges, reverts hunks in memory, and opens vs HEAD diff', async() => {
    const probeRepo = vi.fn().mockResolvedValue({
      isGitRepo: true,
      repoRoot: '/repo',
      branch: 'main'
    })
    const getStatus = vi.fn().mockResolvedValue({
      isGitRepo: true,
      repoRoot: '/repo',
      branch: 'main',
      files: {
        '/repo/note.md': 'M',
        '/repo/untracked.md': 'U'
      }
    })
    const showHead = vi.fn().mockResolvedValue({
      ok: true,
      status: 'found',
      content: '# Title\n\nOld line\n',
      repoRoot: '/repo',
      relativePath: 'note.md',
      branch: 'main'
    })

    ;(window as unknown as Record<string, unknown>).git = {
      probeRepo,
      getStatus,
      showHead,
      invalidateCache: vi.fn().mockResolvedValue(undefined),
      onHeadChanged: vi.fn(() => () => {})
    }
    ;(window as unknown as Record<string, unknown>).electron = {
      ipcRenderer: {
        on: vi.fn(() => () => {}),
        send: vi.fn(),
        invoke: vi.fn()
      }
    }
    ;(window as unknown as Record<string, unknown>).path = {
      normalize: (p: string) => p,
      dirname: (p: string) => p.split('/').slice(0, -1).join('/') || '/',
      basename: (p: string) => p.split('/').pop() ?? p
    }
    ;(window as unknown as Record<string, unknown>).fileUtils = {
      isSamePathSync: (a?: string, b?: string) => a === b
    }

    const { useEditorStore } = await import('@/store/editor')
    const { useProjectStore } = await import('@/store/project')
    const { useGitStore } = await import('@/store/git')
    const { useDocumentIntelligenceStore } = await import('@/store/documentIntelligence')
    const bus = (await import('@/bus')).default

    const editorStore = useEditorStore()
    const projectStore = useProjectStore()
    const gitStore = useGitStore()
    const docIntelStore = useDocumentIntelligenceStore()

    projectStore.projectTree = {
      pathname: '/repo',
      name: 'repo',
      isDirectory: true,
      isFile: false,
      isMarkdown: false,
      folders: [],
      files: []
    }
    const tab = {
      id: 'tab-git',
      pathname: '/repo/note.md',
      filename: 'note.md',
      markdown: '# Title\n\nNew line\n',
      isSaved: false,
      isReadOnly: false,
      notifications: [],
      history: { stack: [], index: -1 },
      encoding: { encoding: 'utf8', isBom: false },
      lineEnding: 'lf',
      adjustLineEndingOnSave: false,
      trimTrailingNewline: 2,
      cursor: null,
      wordCount: { paragraph: 0, word: 0, character: 0, all: 0 },
      searchMatches: { matches: [], index: -1 },
      scrollTop: 0,
      muyaIndexCursor: null
    }
    editorStore.tabs.push(tab as never)
    editorStore.currentFile = tab as never

    // Starting before editable must NOT invoke git status/showHead (cold-start protection)
    gitStore.START()
    expect(getStatus).not.toHaveBeenCalled()
    expect(showHead).not.toHaveBeenCalled()

    // Once editor becomes editable, git status and HEAD baseline resolve asynchronously
    gitStore.MARK_EDITOR_EDITABLE()
    await new Promise((resolve) => setTimeout(resolve, 30))

    expect(getStatus).toHaveBeenCalledWith('/repo')
    expect(showHead).toHaveBeenCalledWith('/repo/note.md', '/repo')
    expect(gitStore.isGitRepo).toBe(true)
    expect(gitStore.branch).toBe('main')
    expect(gitStore.getFileBadge('/repo/note.md')).toBe('M')
    expect(gitStore.getFileBadge('/repo/untracked.md')).toBe('U')
    expect(gitStore.activeHunks).toHaveLength(1)

    const revertedEvents: Array<{ documentId: string; markdown: string }> = []
    const onRevert = (payload: { documentId: string; markdown: string }): void => {
      revertedEvents.push(payload)
    }
    bus.on('git:revert-hunk-markdown', onRevert)
    const reverted = gitStore.REVERT_HUNK(gitStore.activeHunks[0]!.id)
    bus.off('git:revert-hunk-markdown', onRevert)

    expect(reverted).toBe(true)
    expect(revertedEvents).toEqual([
      { documentId: 'tab-git', markdown: '# Title\n\nOld line\n' }
    ])

    const openedDiff = await gitStore.OPEN_VS_HEAD_DIFF()
    expect(openedDiff).toBe(true)
    expect(docIntelStore.diffDialogState?.mode).toBe('git-head')
    expect(docIntelStore.diffDialogState?.leftMarkdown).toBe('# Title\n\nOld line\n')
    expect(docIntelStore.diffDialogState?.rightMarkdown).toBe('# Title\n\nNew line\n')

    gitStore.STOP()
  })

  it('defines Wave 2 Git Gutter & badge tokens across Light/Dark/Paper and bilingual locales', () => {
    const tokensCss = readDesktop('src/renderer/src/assets/styles/design-tokens.css')
    for (const token of [
      '--git-gutter-add',
      '--git-gutter-mod',
      '--git-gutter-del',
      '--git-badge-m',
      '--git-badge-u'
    ]) {
      expect(tokensCss).toContain(token)
    }

    const overlayVue = readDesktop('src/renderer/src/components/editorWithTabs/EditorGutterOverlay.vue')
    const statusBarVue = readDesktop('src/renderer/src/components/statusBar/EditorStatusBar.vue')
    const treeFileVue = readDesktop('src/renderer/src/components/sideBar/treeFile.vue')
    const treeVirtVue = readDesktop('src/renderer/src/components/sideBar/treeVirtualized.vue')
    for (const sfc of [overlayVue, statusBarVue, treeFileVue, treeVirtVue]) {
      expect(sfc).not.toMatch(/[\u4e00-\u9fff]/)
    }

    const en = JSON.parse(readDesktop('static/locales/en.json'))
    const zh = JSON.parse(readDesktop('static/locales/zh-CN.json'))
    for (const locale of [en, zh]) {
      expect(locale.git.gutter.modified).toBeTruthy()
      expect(locale.git.gutter.added).toBeTruthy()
      expect(locale.git.gutter.deleted).toBeTruthy()
      expect(locale.git.hunk.revert).toBeTruthy()
      expect(locale.git.hunk.fullDiff).toBeTruthy()
      expect(locale.git.diff.compareHead).toBeTruthy()
      expect(locale.git.badge.modified).toBeTruthy()
      expect(locale.git.badge.untracked).toBeTruthy()
    }
  })
})
