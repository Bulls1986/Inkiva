import { promises as fs } from 'node:fs'
import path from 'node:path'
import { describe, expect, it } from 'vitest'
import {
  collectHeadingAnchors,
  computePosixRelativePath,
  detectInlineLinkContext,
  lookupInlineLinkCandidates
} from '../../../src/renderer/src/services/inlineLinkAutocomplete'

describe('BL-048 zero-vault standard Markdown inline link autocomplete', () => {
  it('detects standard Markdown link, image, and heading anchor contexts and rejects [[wikilink]]', () => {
    expect(detectInlineLinkContext('See [guide](./do')).toEqual({
      mode: 'file',
      query: './do',
      replaceStartOffset: 12
    })
    expect(detectInlineLinkContext('Image ![alt](assets/im')).toEqual({
      mode: 'image',
      query: 'assets/im',
      replaceStartOffset: 13
    })
    expect(detectInlineLinkContext('Jump [here](#arch')).toEqual({
      mode: 'heading',
      query: 'arch',
      replaceStartOffset: 12
    })

    // Explicitly reject non-standard [[wikilink]] syntax
    expect(detectInlineLinkContext('Link [[wiki')).toBeNull()
    expect(detectInlineLinkContext('Link [[wiki]]')).toBeNull()
    expect(detectInlineLinkContext('[closed](done.md) text')).toBeNull()
  })

  it('collects heading anchors and computes standard POSIX relative paths', () => {
    const md = [
      '# Overview',
      '```bash',
      '# not a heading inside code fence',
      '```',
      '~~~python',
      '# also not a heading',
      '~~~',
      '## Setup Guide',
      '### Setup Guide',
      '## API Reference'
    ].join('\n')

    expect(collectHeadingAnchors(md, 'not a heading')).toEqual([])
    const anchors = collectHeadingAnchors(md, 'setup')
    expect(anchors.map((a) => a.insertText)).toEqual(['#setup-guide', '#setup-guide-1'])
    for (const item of anchors) {
      expect(item.insertText).not.toContain('[[')
    }

    expect(computePosixRelativePath('/repo/docs/sub', '/repo/docs/readme.md')).toBe('../readme.md')
    expect(computePosixRelativePath('/repo/docs', '/repo/docs/assets/pic.png')).toBe(
      './assets/pic.png'
    )
  })

  it('looks up relative markdown files and images on demand without wikilinks', async() => {
    const fileCandidates = await lookupInlineLinkCandidates(
      {
        mode: 'file',
        query: 'guide',
        sourcePath: '/ws/docs/intro.md'
      },
      {
        listWorkspaceMarkdown: async() => ({
          workspaceRoot: '/ws',
          files: [
            { relativePath: 'docs/intro.md' },
            { relativePath: 'docs/user-guide.md' },
            { relativePath: 'notes/other.md' }
          ]
        })
      }
    )
    expect(fileCandidates).toHaveLength(1)
    expect(fileCandidates[0].insertText).toBe('./user-guide.md')
    expect(fileCandidates[0].insertText).not.toContain('[[')

    const imageCandidates = await lookupInlineLinkCandidates(
      {
        mode: 'image',
        query: 'diagram',
        sourcePath: '/ws/docs/intro.md'
      },
      {
        readdir: async(dir) => {
          if (dir === '/ws/docs/assets') return ['diagram.png', 'readme.txt']
          return []
        }
      }
    )
    expect(imageCandidates).toHaveLength(1)
    expect(imageCandidates[0].insertText).toBe('./assets/diagram.png')
    expect(imageCandidates[0].insertText).not.toContain('[[')
  })

  it('enforces UI visual tokens and readOnly guard in InlineLinkAutocomplete.vue and editor.vue', async() => {
    const popupPath = path.resolve(
      __dirname,
      '../../../src/renderer/src/components/editorWithTabs/InlineLinkAutocomplete.vue'
    )
    const editorPath = path.resolve(
      __dirname,
      '../../../src/renderer/src/components/editorWithTabs/editor.vue'
    )

    const [popupSrc, editorSrc] = await Promise.all([
      fs.readFile(popupPath, 'utf8'),
      fs.readFile(editorPath, 'utf8')
    ])

    expect(popupSrc).toContain('width: 340px;')
    expect(popupSrc).toContain('max-height: 260px;')
    expect(popupSrc).toContain('height: 32px;')
    expect(popupSrc).toContain('padding: 0 10px;')
    expect(popupSrc).toContain('gap: 8px;')
    expect(popupSrc).toContain('var(--surface-elevated)')
    expect(popupSrc).toContain('var(--border-default)')
    expect(popupSrc).toContain('var(--radius-md)')
    expect(popupSrc).toContain('var(--elevation-floating)')
    expect(popupSrc).toContain('var(--z-floating)')
    expect(popupSrc).toContain('var(--surface-selected)')
    expect(popupSrc).toContain('scrollIntoView')

    expect(editorSrc).toContain('if (currentFile.value?.isReadOnly || sourceCode.value)')
    expect(editorSrc).toContain('lastAppliedKatexMacrosKey')
    expect(editorSrc).toContain('scheduleInlineLinkAutocomplete')
    expect(editorSrc).not.toContain('[[wikilink]]')
  })
})
