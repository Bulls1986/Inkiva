import fs from 'fs'
import os from 'os'
import path from 'path'
import iconv from 'iconv-lite'
import { afterEach, describe, expect, it, vi } from 'vitest'

const { cedMock } = vi.hoisted(() => ({
  cedMock: vi.fn(() => 'GB')
}))

vi.mock('electron', () => ({
  app: { getPath: () => os.tmpdir() }
}))
vi.mock('ced', () => ({ default: cedMock }))

const { loadMarkdownFile, writeMarkdownFile } = await import('main_renderer/filesystem/markdown')

const tempDirs: string[] = []

function makeTempDir(): string {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'inkiva-md-enc-'))
  tempDirs.push(dir)
  return dir
}

afterEach(() => {
  while (tempDirs.length > 0) {
    const dir = tempDirs.pop()!
    fs.rmSync(dir, { recursive: true, force: true })
  }
})

describe('markdown non-UTF-8 encoding roundtrip', () => {
  it.each([
    {
      encoding: 'gb18030',
      cedLabel: 'gb18030',
      isBom: false,
      text: '# 中文标题\n\n测试 GB18030 编码与生僻字：𠮷野家。\n'
    },
    {
      encoding: 'shift_jis',
      cedLabel: 'shift_jis',
      isBom: false,
      text: '# 日本語\n\nShift-JIS ラウンドトリップ確認。\n'
    },
    {
      encoding: 'utf16le',
      cedLabel: 'UTF-16LE',
      isBom: true,
      text: '# UTF-16LE BOM\n\nCafé résumé — αβγ。\n'
    }
  ])('preserves text across writeMarkdownFile and loadMarkdownFile for $encoding', async({ encoding, cedLabel, isBom, text }) => {
    cedMock.mockReturnValue(cedLabel)
    const dir = makeTempDir()
    const filePath = path.join(dir, `sample-${encoding}.md`)

    await writeMarkdownFile(filePath, text, {
      adjustLineEndingOnSave: true,
      lineEnding: 'lf',
      encoding: { encoding, isBom }
    })

    const rawBytes = fs.readFileSync(filePath)
    expect(iconv.decode(rawBytes, encoding)).toBe(text)

    const loaded = await loadMarkdownFile(filePath, 'lf', true, 0, true)
    expect(loaded.markdown).toBe(text)
    if (isBom) {
      expect(loaded.encoding).toEqual({ encoding, isBom: true })
    }
  })
})
