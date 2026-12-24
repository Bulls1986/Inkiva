import { describe, expect, it } from 'vitest'
import {
  DEFAULT_FUZZY_SEARCH_CHUNK_SIZE,
  fuzzySearchPaths,
  rankMultiTokenCandidates,
  scoreMultiTokenMatch,
  tokenizeSearchQuery
} from '../../../src/renderer/src/node/workspaceSearch'
import {
  collectHeadingAnchors,
  lookupInlineLinkCandidates
} from '../../../src/renderer/src/services/inlineLinkAutocomplete'

describe('BL-140 multi-token unordered fuzzy matching', () => {
  it('tokenizes whitespace queries and intersects tokens in any order with basename boost', () => {
    expect(tokenizeSearchQuery('  meeting   2026  ')).toEqual(['meeting', '2026'])
    expect(DEFAULT_FUZZY_SEARCH_CHUNK_SIZE).toBe(2048)

    const target = 'docs/2026-Q4-meeting-notes.md'
    const buried = '2026/archive/unrelated/meeting-summary-long-path.md'
    const targetScore = scoreMultiTokenMatch(target, ['meeting', '2026'])
    const buriedScore = scoreMultiTokenMatch(buried, ['meeting', '2026'])
    expect(targetScore).not.toBeNull()
    expect(buriedScore).not.toBeNull()
    expect((targetScore as number)).toBeGreaterThan(buriedScore as number)

    // Missing any token rejects the candidate
    expect(scoreMultiTokenMatch('docs/2025-meeting-notes.md', ['meeting', '2026'])).toBeNull()
  })

  it('matches unordered multi-token queries in Quick Open fuzzySearchPaths while preserving chunking and cancellation', async() => {
    const candidates = [
      '/ws/2025-Q4-meeting-notes.md',
      '/ws/2026/archive/notes/random-meeting.md',
      '/ws/docs/2026-Q4-meeting-notes.md',
      '/ws/docs/unrelated.md'
    ]
    const results = await fuzzySearchPaths(candidates, 'meeting 2026', {
      rootPath: '/ws',
      chunkSize: 2
    })
    expect(results).toEqual([
      '/ws/docs/2026-Q4-meeting-notes.md',
      '/ws/2026/archive/notes/random-meeting.md'
    ])

    const pending = fuzzySearchPaths(
      Array.from({ length: 4096 }, (_, i) => `/ws/dir-${i}/2026-meeting-${i}.md`),
      'meeting 2026',
      { rootPath: '/ws', chunkSize: 1 }
    )
    pending.cancel()
    await expect(pending).rejects.toMatchObject({ name: 'AbortError' })
  })

  it('shares the same unordered multi-token ranking across file, image, and heading link autocomplete', async() => {
    const ranked = rankMultiTokenCandidates(
      [
        { path: '2026/archive/notes/meeting-log.md', name: 'meeting-log.md' },
        { path: 'docs/2026-Q4-meeting-notes.md', name: '2026-Q4-meeting-notes.md' },
        { path: 'docs/2025-meeting-notes.md', name: '2025-meeting-notes.md' }
      ],
      'meeting 2026',
      (item) => item.path,
      { getBasename: (item) => item.name }
    )
    expect(ranked.map((item) => item.name)).toEqual(['2026-Q4-meeting-notes.md', 'meeting-log.md'])

    const fileMatches = await lookupInlineLinkCandidates(
      {
        mode: 'file',
        query: 'meeting 2026',
        sourcePath: '/ws/docs/index.md'
      },
      {
        listWorkspaceMarkdown: async() => ({
          workspaceRoot: '/ws',
          files: [
            { relativePath: 'docs/index.md' },
            { relativePath: 'docs/2025-meeting.md' },
            { relativePath: '2026/archive/notes/meeting-log.md' },
            { relativePath: 'docs/2026-Q4-meeting-notes.md' }
          ]
        })
      }
    )
    expect(fileMatches.map((c) => c.insertText)).toEqual([
      './2026-Q4-meeting-notes.md',
      '../2026/archive/notes/meeting-log.md'
    ])

    const imageMatches = await lookupInlineLinkCandidates(
      {
        mode: 'image',
        query: 'arch 2026',
        sourcePath: '/ws/docs/index.md'
      },
      {
        readdir: async(dir) => {
          if (dir === '/ws/docs/assets') return ['2026-arch-diagram.png', 'old-2025-arch.png']
          return []
        }
      }
    )
    expect(imageMatches.map((c) => c.insertText)).toEqual(['./assets/2026-arch-diagram.png'])

    const md = [
      '# 2026 Release Architecture',
      '## Release Notes 2025',
      '## Architecture Deep Dive 2026'
    ].join('\n')
    const headings = collectHeadingAnchors(md, 'arch 2026')
    expect(headings.map((h) => h.label)).toEqual([
      'Architecture Deep Dive 2026',
      '2026 Release Architecture'
    ])
  })
})
