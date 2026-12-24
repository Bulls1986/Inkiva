import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { describe, expect, it } from 'vitest'
import { createHostSearchState, runHostReplace, runHostSearch } from '@/editor/editorHostActions'
import { InkivayaHostAdapter } from '@/editor/InkivayaHostAdapter'

const readMarkdown = (adapter: InkivayaHostAdapter): string => {
  const snap = adapter.captureSnapshot()
  try {
    return snap.toMarkdownString()
  } finally {
    snap.release()
  }
}

describe('B-4: collectHostMatches aligns zero-width regex and emoji surrogate pairs with kernel', () => {
  it('skips zero-width matches for ^ and a* so host match count matches kernel search handle', () => {
    const adapter = new InkivayaHostAdapter()
    const container = document.createElement('div')
    document.body.appendChild(container)
    try {
      adapter.mount(container, '😀bbb\nccc', { readOnly: false })
      const state = createHostSearchState()

      const res1 = runHostSearch(adapter, '^', { isRegexp: true }, state)
      expect(res1.matches).toEqual([])
      expect(state.handle?.total ?? 0).toBe(0)

      const res2 = runHostSearch(adapter, 'a*', { isRegexp: true }, state)
      expect(res2.matches).toEqual([])
      expect(state.handle?.total ?? 0).toBe(0)

      const res3 = runHostSearch(adapter, 'b+', { isRegexp: true }, state)
      expect(res3.matches.map((m) => m.match)).toEqual(['bbb'])
      expect(state.handle?.total).toBe(1)

      const rep = runHostReplace(adapter, 'X', { isRegexp: true, isSingle: true }, state)
      expect(readMarkdown(adapter)).toBe('😀X\nccc')
      expect(rep.matches).toEqual([])
    } finally {
      adapter.destroy()
      container.remove()
    }
  })
})

describe('B-5: read-only tab system reload/batch replace sync', () => {
  it('blocks normal user setContent/replaceContent on readOnly tabs, but updates view when allowReadOnly is true', () => {
    const adapter = new InkivayaHostAdapter()
    const container = document.createElement('div')
    document.body.appendChild(container)
    try {
      adapter.mount(container, 'initial read-only content', { readOnly: true })

      // Normal calls stay blocked
      adapter.replaceContent('user attempt')
      expect(readMarkdown(adapter)).toBe('initial read-only content')
      adapter.setContent('user setContent attempt')
      expect(readMarkdown(adapter)).toBe('initial read-only content')

      // System sync calls refresh view while keeping tab readOnly afterward
      adapter.replaceContent('reloaded from disk', { allowReadOnly: true })
      expect(readMarkdown(adapter)).toBe('reloaded from disk')
      adapter.replaceContent('blocked again')
      expect(readMarkdown(adapter)).toBe('reloaded from disk')

      adapter.setContent('setContent reloaded', { allowReadOnly: true })
      expect(readMarkdown(adapter)).toBe('setContent reloaded')
      adapter.setContent('blocked setContent again')
      expect(readMarkdown(adapter)).toBe('setContent reloaded')
    } finally {
      adapter.destroy()
      container.remove()
    }
  })
})

describe('D-2: IPC payloads drop unused currentFile and redundant deepClone of unsavedFiles', () => {
  it('does not include currentFile in mt::ask-for-image-auto-path or mt::rename payloads and avoids deepClone(unsavedFiles)', () => {
    const editorStoreSrc = readFileSync(
      resolve(__dirname, '../../../src/renderer/src/store/editor.ts'),
      'utf8'
    )
    const ipcTypesSrc = readFileSync(
      resolve(__dirname, '../../../src/shared/types/ipc.ts'),
      'utf8'
    )
    const askImageMatch = /ipcRenderer\.send\('mt::ask-for-image-auto-path',\s*\{([\s\S]*?)\}\)/.exec(editorStoreSrc)
    expect(askImageMatch?.[1]).toBeDefined()
    expect(askImageMatch?.[1]).not.toContain('currentFile')

    const renameMatch = /ipcRenderer\.send\('mt::rename',\s*\{([\s\S]*?)\}\)/.exec(editorStoreSrc)
    expect(renameMatch?.[1]).toBeDefined()
    expect(renameMatch?.[1]).not.toContain('currentFile')

    expect(editorStoreSrc).not.toContain('deepClone(this.GET_UNSAVED_FILES())')
    expect(editorStoreSrc).not.toContain('deepClone(unsavedFiles)')

    const renameTypeLine = /'mt::rename':\s*\[([\s\S]*?)\]/.exec(ipcTypesSrc)
    expect(renameTypeLine?.[1]).toBeDefined()
    expect(renameTypeLine?.[1]).not.toContain('currentFile')
  })
})
