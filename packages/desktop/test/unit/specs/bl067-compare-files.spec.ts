import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { createPinia, setActivePinia } from 'pinia'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

const tempDirs: string[] = []

const makeTempDir = (): string => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'inkiva-bl067-'))
  tempDirs.push(dir)
  return dir
}

afterEach(() => {
  while (tempDirs.length > 0) {
    const dir = tempDirs.pop()!
    fs.rmSync(dir, { recursive: true, force: true })
  }
})

describe('BL-067 compare local markdown files (<= 10 MB guard + read-only dialog)', () => {
  beforeEach(() => {
    setActivePinia(createPinia())
  })

  it('reads two UTF-8 markdown files read-only and strips UTF-8 BOM', async() => {
    const {
      MAX_COMPARE_FILE_BYTES,
      readCompareMarkdownFile,
      readCompareMarkdownPair
    } = await import('main_renderer/filesystem/compareRead')

    expect(MAX_COMPARE_FILE_BYTES).toBe(10 * 1024 * 1024)

    const dir = makeTempDir()
    const leftPath = path.join(dir, 'left.md')
    const rightPath = path.join(dir, 'right.md')
    fs.writeFileSync(leftPath, '\uFEFF# Left\nHello\n', 'utf8')
    fs.writeFileSync(rightPath, '# Right\nWorld\n', 'utf8')

    const single = await readCompareMarkdownFile(leftPath)
    expect(single.ok).toBe(true)
    if (single.ok) {
      expect(single.content).toBe('# Left\nHello\n')
      expect(single.sizeBytes).toBeGreaterThan(0)
    }

    const pair = await readCompareMarkdownPair(leftPath, rightPath)
    expect(pair.ok).toBe(true)
    if (pair.ok) {
      expect(pair.left.content).toBe('# Left\nHello\n')
      expect(pair.right.content).toBe('# Right\nWorld\n')
    }
  })

  it('rejects files larger than 10 MB before loading them into memory', async() => {
    const {
      MAX_COMPARE_FILE_BYTES,
      readCompareMarkdownFile
    } = await import('main_renderer/filesystem/compareRead')

    const dir = makeTempDir()
    const hugePath = path.join(dir, 'huge.md')
    // Sparse file of 10 MB + 1 byte checks stat.size without allocating 10 MB on disk
    const fd = fs.openSync(hugePath, 'w')
    fs.ftruncateSync(fd, MAX_COMPARE_FILE_BYTES + 1)
    fs.closeSync(fd)

    const res = await readCompareMarkdownFile(hugePath)
    expect(res.ok).toBe(false)
    if (!res.ok) {
      expect(res.errorCode).toBe('FILE_TOO_LARGE')
      expect(res.maxBytes).toBe(MAX_COMPARE_FILE_BYTES)
    }
  })

  it('rejects non-file targets and missing files gracefully', async() => {
    const { readCompareMarkdownFile } = await import('main_renderer/filesystem/compareRead')
    const dir = makeTempDir()

    const missing = await readCompareMarkdownFile(path.join(dir, 'missing.md'))
    expect(missing.ok).toBe(false)
    if (!missing.ok) {
      expect(missing.errorCode).toBe('NOT_FOUND')
    }

    const directoryRes = await readCompareMarkdownFile(dir)
    expect(directoryRes.ok).toBe(false)
    if (!directoryRes.ok) {
      expect(directoryRes.errorCode).toBe('NOT_A_FILE')
    }
  })

  it('compares two files read-only via compareDocumentWithPickedFile and notifies on >10MB file', async() => {
    const pickMarkdownFile = vi.fn()
    const readCompareFile = vi.fn()
    ;(window as unknown as Record<string, unknown>).fileUtils = {
      pickMarkdownFile,
      readCompareFile,
      isSamePathSync: (a?: string, b?: string) => a === b
    }
    ;(window as unknown as Record<string, unknown>).path = {
      dirname: (p: string) => path.dirname(p),
      basename: (p: string) => path.basename(p)
    }
    ;(window as unknown as Record<string, unknown>).electron = {
      ipcRenderer: {
        on: vi.fn(() => () => {}),
        send: vi.fn(),
        invoke: vi.fn()
      }
    }

    const { useDocumentIntelligenceStore } = await import('@/store/documentIntelligence')
    const { compareDocumentWithPickedFile } = await import('@/services/compareFiles')
    const notice = (await import('@/services/notification')).default
    const notifySpy = vi.spyOn(notice, 'notify').mockImplementation(() => undefined as never)

    const docIntelStore = useDocumentIntelligenceStore()

    // 1. Canceled file picker returns false cleanly
    pickMarkdownFile.mockResolvedValueOnce(null)
    const canceled = await compareDocumentWithPickedFile({
      pathname: '/docs/a.md',
      filename: 'a.md',
      markdown: '# A'
    })
    expect(canceled).toBe(false)
    expect(docIntelStore.diffDialogState).toBeNull()

    // 2. Oversized file (>10MB) triggers warning notification without opening dialog
    pickMarkdownFile.mockResolvedValueOnce('/docs/huge.md')
    readCompareFile.mockResolvedValueOnce({
      ok: false,
      filePath: '/docs/huge.md',
      errorCode: 'FILE_TOO_LARGE',
      message: 'too large'
    })
    const tooLarge = await compareDocumentWithPickedFile({
      pathname: '/docs/a.md',
      filename: 'a.md',
      markdown: '# A'
    })
    expect(tooLarge).toBe(false)
    expect(notifySpy).toHaveBeenCalledWith(expect.objectContaining({ type: 'warning' }))
    expect(docIntelStore.diffDialogState).toBeNull()

    // 3. Valid comparison opens HistoryDiffDialog in read-only compare-file mode
    pickMarkdownFile.mockResolvedValueOnce('/docs/b.md')
    readCompareFile.mockResolvedValueOnce({
      ok: true,
      filePath: '/docs/b.md',
      content: '# B\nChanged\n',
      sizeBytes: 12
    })
    const opened = await compareDocumentWithPickedFile({
      pathname: '/docs/a.md',
      filename: 'a.md',
      markdown: '# A\nOriginal\n'
    })
    expect(opened).toBe(true)
    expect(docIntelStore.diffDialogState?.mode).toBe('compare-file')
    expect(docIntelStore.diffDialogState?.leftTitle).toBe('/docs/a.md')
    expect(docIntelStore.diffDialogState?.rightTitle).toBe('/docs/b.md')
    expect(docIntelStore.diffDialogState?.leftMarkdown).toBe('# A\nOriginal\n')
    expect(docIntelStore.diffDialogState?.rightMarkdown).toBe('# B\nChanged\n')

    notifySpy.mockRestore()
  })

  it('exposes Compare with File in tab/sidebar context menus, command palette, and read-only HistoryDiffDialog', async() => {
    const diffDialog = fs.readFileSync(
      path.resolve(process.cwd(), 'src/renderer/src/components/sideBar/HistoryDiffDialog.vue'),
      'utf8'
    )
    const docIntelStore = fs.readFileSync(
      path.resolve(process.cwd(), 'src/renderer/src/store/documentIntelligence.ts'),
      'utf8'
    )
    const descriptions = fs.readFileSync(
      path.resolve(process.cwd(), 'src/renderer/src/commands/descriptions.ts'),
      'utf8'
    )
    expect(diffDialog).toContain("'git-head'")
    expect(diffDialog).toContain("'compare-file'")
    expect(diffDialog).toContain("v-else-if=\"mode === 'git-head' || mode === 'compare-file'\"")
    expect(diffDialog).not.toMatch(/[\u4e00-\u9fff]/)
    expect(docIntelStore).toContain('OPEN_COMPARE_DIFF')
    expect(docIntelStore).toContain('OPEN_GIT_HEAD_DIFF')
    expect(descriptions).toContain("'file.compare-with-file'")
    expect(descriptions).toContain("'git.compare-with-head'")

    const en = JSON.parse(
      fs.readFileSync(path.resolve(process.cwd(), 'static/locales/en.json'), 'utf8')
    )
    const zh = JSON.parse(
      fs.readFileSync(path.resolve(process.cwd(), 'static/locales/zh-CN.json'), 'utf8')
    )
    for (const locale of [en, zh]) {
      expect(locale.diff.compareWithFile).toBeTruthy()
      expect(locale.diff.compareWithFileTitle).toBeTruthy()
      expect(locale.diff.compareWithFileCommand).toBeTruthy()
      expect(locale.diff.compareFileTooLarge).toBeTruthy()
      expect(locale.diff.compareFileReadError).toBeTruthy()
      expect(locale.common.close).toBeTruthy()
    }
  })
})
