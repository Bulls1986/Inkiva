import { mkdtempSync, readFileSync, rmSync, writeFileSync, mkdirSync } from 'node:fs'
import os from 'node:os'
import path, { resolve } from 'node:path'
import { afterEach, describe, expect, it, vi } from 'vitest'

vi.mock('electron', () => ({
  app: { getPath: () => os.tmpdir() },
  BrowserWindow: { fromWebContents: () => null },
  ipcMain: { handle: vi.fn(), on: vi.fn(), emit: vi.fn() }
}))
vi.mock('ced', () => ({ default: vi.fn(() => 'UTF-8') }))

import { resolveBatchOutputPath, BatchExportService } from '../../../src/main/batchExport/batchExportService'
import { validateBatchReplacePattern } from '../../../src/main/batchReplace/batchReplaceEngine'
import { renderChapterMarkdownToXhtml } from '../../../src/main/bookExport/bookEpubService'
import { isSameOrWithinTrustedRoot as isAssetsRootAllowed } from '../../../src/main/ipc/assetsRename'
import { isSameOrWithinTrustedRoot as isLinkRefactorRootAllowed } from '../../../src/main/ipc/linkRefactor'
import { isIgnoredByInkivaIgnore, parseInkivaIgnore } from '../../../src/main/tagsTasks/inkivaIgnore'
import { isTemplatePathWithinRoot } from '../../../src/main/templates/templatesService'
import {
  getBuiltInQuickInsertItems,
  getInlineFormatItems,
  filterEmojiItems
} from '@/editor/inkivayaFloatToolsData'
import { buildImageToolbarElement } from '@/editor/inkivayaImageOverlays'

const repoRoot = resolve(__dirname, '../../../../..')
const readSrc = (rel: string): string => readFileSync(resolve(repoRoot, rel), 'utf-8')

describe('v0.17.0 R3 Batch 1 Stream B: Group 1 (cross-platform/export/regex/ripgrep)', () => {
  const tempDirs: string[] = []
  const makeTmp = (prefix: string): string => {
    const dir = mkdtempSync(path.join(os.tmpdir(), prefix))
    tempDirs.push(dir)
    return dir
  }

  afterEach(() => {
    for (const d of tempDirs.splice(0)) rmSync(d, { recursive: true, force: true })
  })

  it('R3-01: templatesService uses case-insensitive root containment helper', () => {
    expect(isTemplatePathWithinRoot('/Users/Foo/templates', '/users/foo/templates/note.md', 'darwin')).toBe(true)
    expect(isTemplatePathWithinRoot('/Users/Foo/templates', '/users/foo/templates/note.md', 'win32')).toBe(true)
    expect(isTemplatePathWithinRoot('/Users/Foo/templates', '/users/foo/templates/note.md', 'linux')).toBe(false)
    expect(isTemplatePathWithinRoot('/Users/Foo/templates', '/users/foo/templates', 'darwin')).toBe(false)
    expect(isTemplatePathWithinRoot('/Users/Foo/templates', '/Users/Foo/other/note.md', 'darwin')).toBe(false)
  })

  it('R3-05: sanitizeOutputStem guards Windows reserved device names and trailing dots/spaces', () => {
    const outDir = makeTmp('inkiva-r3-out-')
    const used = new Set<string>()
    const conPath = resolveBatchOutputPath(outDir, path.join(outDir, 'CON.md'), 'styledHtml', used)
    expect(path.basename(conPath).toUpperCase()).not.toBe('CON.HTML')

    const trailingPath = resolveBatchOutputPath(outDir, path.join(outDir, 'report. .md'), 'styledHtml', used)
    expect(path.basename(trailingPath)).not.toMatch(/[ .]\.html$/i)
  })

  it('R3-06: resolveBatchOutputPath deduplicates case-insensitively on darwin/win32', () => {
    const outDir = makeTmp('inkiva-r3-case-')
    const used = new Set<string>()
    const first = resolveBatchOutputPath(outDir, path.join(outDir, 'Note.md'), 'styledHtml', used)
    const second = resolveBatchOutputPath(outDir, path.join(outDir, 'note.md'), 'styledHtml', used)
    if (process.platform === 'darwin' || process.platform === 'win32') {
      expect(second.toLowerCase()).not.toBe(first.toLowerCase())
    }
  })

  it('R3-07: BatchExportService.cancel() aborts active PdfPrintPage immediately', async() => {
    const dir = makeTmp('inkiva-r3-src-')
    const outDir = makeTmp('inkiva-r3-pdf-')
    const mdFile = path.join(dir, 'a.md')
    writeFileSync(mdFile, '# hello')
    const destroySpy = vi.fn().mockResolvedValue(undefined)
    let resolveLoad!: () => void
    const loadPromise = new Promise<void>((resolve) => { resolveLoad = resolve })

    const svc = new BatchExportService({
      renderMarkdownToHtml: async() => '<h1>hello</h1>',
      createPrintPage: () => ({
        loadHtml: () => loadPromise,
        printToPdf: async() => new Uint8Array([1, 2, 3]),
        destroy: destroySpy
      }),
      writePdfFile: async() => {}
    })

    const runPromise = svc.start({
      jobId: 'job-cancel-1',
      dirPath: dir,
      outputDir: outDir,
      format: 'pdf',
      files: [mdFile],
      blockRemoteImages: false
    })

    await new Promise((resolve) => setTimeout(resolve, 15))
    expect(svc.cancel('job-cancel-1')).toBe(true)
    expect(destroySpy).toHaveBeenCalled()
    resolveLoad()
    await runPromise
  })

  it('R3-09: validateBatchReplacePattern uses linear stack scanner without backtracking hangs', () => {
    const started = Date.now()
    for (const unsafe of ['(a+)+$', '(a|aa)+', '(a|AA)+', '((a)+)+', '([a-z]+)+', '(a+|b+)+']) {
      expect(validateBatchReplacePattern({
        query: unsafe,
        replacement: 'x',
        isCaseSensitive: false,
        isWholeWord: false,
        isRegexp: true
      }).valid).toBe(false)
    }

    for (const safe of [
      '(a|b|c|d|e|f|g|h|i|j|k|l|m|n|o|p|q|r|s|t|u|v|w|x|y|z)',
      '(foo|bar)+',
      'Inkiva (v0\\.\\d+)',
      '(\\d{1,3}\\.){3}\\d{1,3}'
    ]) {
      expect(validateBatchReplacePattern({
        query: safe,
        replacement: 'x',
        isCaseSensitive: false,
        isWholeWord: false,
        isRegexp: true
      })).toEqual({ valid: true })
    }
    expect(Date.now() - started).toBeLessThan(200)
  })

  it('R3-10 / A3-16: ripgrep.ts isolates searches per sender, splits sep safely, and caps stderr buffer', () => {
    const src = readSrc('packages/desktop/src/main/ipc/ripgrep.ts')
    expect(src).toContain('split(sep || path.sep)')
    expect(src).toMatch(/\$\{.*sender\.id.*\}:\$\{searchId\}/)
    expect(src).toMatch(/64\s*\*\s*1024/)
  })

  it('R3-11 (epub): renderChapterMarkdownToXhtml supports parenthesized/spaced local paths', () => {
    const xhtml = renderChapterMarkdownToXhtml(
      '![pic](Photo (1).png) and [doc](Guide (v2).md)',
      [],
      (raw) => `images/${raw}`
    )
    expect(xhtml).toContain('src="images/Photo (1).png"')
    expect(xhtml).toContain('href="Guide (v2).md"')
  })

  it('R3-22: isIgnoredByInkivaIgnore normalizes Windows backslashes', () => {
    const rules = parseInkivaIgnore('build/\n*.tmp\n')
    expect(isIgnoredByInkivaIgnore('build\\out.md', false, rules)).toBe(true)
    expect(isIgnoredByInkivaIgnore('notes\\a.tmp', false, rules)).toBe(true)
  })
})

describe('v0.17.0 R3 Batch 1 Stream B: Group 2 (stability/hot-exit/keyboard/leaks)', () => {
  it('A3-11: macOS screen capture uses execFile and guards destroyed webContents', () => {
    const src = readSrc('packages/desktop/src/main/app/index.ts')
    const idx = src.indexOf("onInternalChannel('screen-capture'")
    const block = src.slice(idx, idx + 1200)
    expect(block).toContain("execFile('screencapture'")
    expect(block).toContain('isDestroyed()')
  })

  it('A3-13: citation IPC deduplicates destroyed listeners and caps .bib size at 5 MB', () => {
    const src = readSrc('packages/desktop/src/main/ipc/citation.ts')
    expect(src).toContain('5 * 1024 * 1024')
    expect(src).toContain('Set<number>')
  })

  it('A3-17: orphanImages and batchReplace IPC clear handlersBySender on set*Context', () => {
    for (const rel of [
      'packages/desktop/src/main/ipc/orphanImages.ts',
      'packages/desktop/src/main/ipc/batchReplace.ts'
    ]) {
      const src = readSrc(rel)
      expect(src).toContain('handlersBySender.clear()')
    }
  })

  it('A3-18: assetsRename and linkRefactor IPC enforce resolveWindowWorkspaceRoot and allow root === workspaceRoot', () => {
    for (const rel of [
      'packages/desktop/src/main/ipc/assetsRename.ts',
      'packages/desktop/src/main/ipc/linkRefactor.ts'
    ]) {
      const src = readSrc(rel)
      expect(src).toContain('resolveWindowWorkspaceRoot')
    }

    const rootDir = path.join(os.tmpdir(), 'inkiva-trusted-root-check')
    expect(isAssetsRootAllowed(rootDir, rootDir)).toBe(true)
    expect(isAssetsRootAllowed(rootDir, path.join(rootDir, 'sub'))).toBe(true)
    expect(isAssetsRootAllowed(rootDir, path.join(os.tmpdir(), 'inkiva-other-root'))).toBe(false)
    expect(isAssetsRootAllowed('/Users/Foo/ws', '/users/foo/ws', 'darwin')).toBe(true)

    expect(isLinkRefactorRootAllowed(rootDir, rootDir)).toBe(true)
    expect(isLinkRefactorRootAllowed(rootDir, path.join(rootDir, 'sub'))).toBe(true)
    expect(isLinkRefactorRootAllowed(rootDir, path.join(os.tmpdir(), 'inkiva-other-root'))).toBe(false)
    expect(isLinkRefactorRootAllowed('/Users/Foo/ws', '/users/foo/ws', 'darwin')).toBe(true)
  })

  it('R3-11/12/13 (bufferStore): tracks bufferStoresScanned, keeps synchronous handleClose cleanup, and caps file size', () => {
    const src = readSrc('packages/desktop/src/main/editorBufferStore/index.ts')
    expect(src).toContain('bufferStoresScanned')
    expect(src).toContain('50 * 1024 * 1024')
    expect(src).not.toContain('_cleanupBufferStoreAsync')
  })

  it('R3-14/15/16 (shortcutHandler): wraps openConfig, per-accelerator register, and JSON parse warning', () => {
    const src = readSrc('packages/desktop/src/main/keyboard/shortcutHandler.ts')
    expect(src).toContain("code !== 'ENOENT'")
    const openIdx = src.indexOf('openConfigInFileManager()')
    expect(src.slice(openIdx, openIdx + 400)).toContain('mkdirSync')
    const regIdx = src.indexOf('registerEditorKeyHandlers(')
    expect(src.slice(regIdx, regIdx + 450)).toContain('try {')
  })
})

describe('v0.17.0 R3 Batch 1 Stream B: Group 3 (prefs/leak/deps)', () => {
  it('PM #13: static/preference.json aligns with schema.json defaults and includes katexMacros', () => {
    const pref = JSON.parse(readSrc('packages/desktop/static/preference.json'))
    const schema = JSON.parse(readSrc('packages/desktop/src/main/preferences/schema.json'))
    expect(pref.codeBlockLineNumbers).toBe(schema.codeBlockLineNumbers.default)
    expect(pref.wrapCodeBlocks).toBe(schema.wrapCodeBlocks.default)
    expect(pref.fileSortBy).toBe(schema.fileSortBy.default)
    expect(pref).toHaveProperty('katexMacros')
  })

  it('PM #14: preferences/index.ts returns structured errorCode on validation failures', () => {
    const src = readSrc('packages/desktop/src/main/preferences/index.ts')
    expect(src).toContain('errorCode:')
  })

  it('A3-12: prefComponents/sideBar/config.ts removes 1000ms polling setInterval and wires Vue watch', () => {
    const src = readSrc('packages/desktop/src/renderer/src/prefComponents/sideBar/config.ts')
    expect(src).not.toContain('setInterval(')
    expect(src).toContain('watch(g.locale')
    expect(src).toContain('handleLanguageChange()')
  })

  it('A3-21: removes retired snabbdom dependencies and shim', () => {
    const pkg = JSON.parse(readSrc('packages/desktop/package.json'))
    expect(pkg.dependencies?.snabbdom).toBeUndefined()
    expect(pkg.dependencies?.['snabbdom-to-html']).toBeUndefined()
    expect(readSrc('packages/desktop/src/types/shims.d.ts')).not.toContain('snabbdom-to-html')
  })
})

describe('v0.17.0 R3 Batch 1 Stream B: Group 4 (editor float overlays i18n)', () => {
  it('PM #15: InkivayaHostAdapter initializes emptyHint from locale and honors hideQuickInsertHint', () => {
    const src = readSrc('packages/desktop/src/renderer/src/editor/InkivayaHostAdapter.ts')
    expect(src).toContain('hideQuickInsertHint')
    expect(src).toContain('Type / to insert...')
  })

  it('PM #03/04/07: float toolbar wires getInlineFormatItems & filterEmojiItems locale dynamically', () => {
    const enItems = getBuiltInQuickInsertItems([], 'en')
    const h1 = enItems.find((i) => i.label === 'atx-heading 1')
    expect(h1?.title).toBe('Heading 1')
    const table = enItems.find((i) => i.label === 'table')
    expect(table?.prefix).toContain('Col 1')

    const enFmt = getInlineFormatItems('en', 'win32')
    expect(enFmt[0]?.label).toBe('Bold')
    expect(enFmt[0]?.tip).toBe('Bold Ctrl+B')
    const zhFmt = getInlineFormatItems('zh-CN', 'darwin')
    expect(zhFmt[0]?.label).toBe('加粗')
    expect(zhFmt[0]?.tip).toBe('加粗 ⌘B')

    const enEmojis = filterEmojiItems('launch', 'en')
    expect(enEmojis.length).toBeGreaterThan(0)
    expect(enEmojis[0]?.desc).toBe('rocket')

    const floatSrc = readSrc('packages/desktop/src/renderer/src/editor/inkivayaFloatTools.ts')
    expect(floatSrc).toContain('getInlineFormatItems(resolveLocale())')
    expect(floatSrc).toContain('filterEmojiItems(match.query, resolveLocale())')
    expect(floatSrc).not.toContain('EN_INLINE_FORMAT_LABELS')
    expect(floatSrc).not.toContain('INLINE_FORMAT_ITEMS')
  })

  it('PM #05: image toolbar localizes labels in English', () => {
    const bar = buildImageToolbarElement(
      document,
      { rawSrc: 'a.png', align: 'center', hasCustomWidth: false, sourceKind: 'local' },
      {
        onEdit: () => {},
        onAlign: () => {},
        onResetWidth: () => {},
        onLocalize: () => {},
        onToBase64: () => {},
        onDelete: () => {},
        onCopyUrl: () => {},
        onPreview: () => {}
      } as unknown as Parameters<typeof buildImageToolbarElement>[2],
      'en'
    )
    expect(bar.getAttribute('aria-label')).toBe('Image toolbar')
    expect(bar.textContent).not.toContain('编辑')
  })

  it('PM #06/07: diagram export toasts and code language picker localize dynamically', () => {
    const diagSrc = readSrc('packages/desktop/src/renderer/src/editor/inkivayaDiagramTools.ts')
    expect(diagSrc).toContain('Exported ')
    const pickerSrc = readSrc('packages/desktop/src/renderer/src/editor/inkivayaCodeLanguagePicker.ts')
    expect(pickerSrc).toContain('Clear language')
    const catalogSrc = readSrc('packages/desktop/src/renderer/src/editor/codeLanguageCatalog.ts')
    expect(catalogSrc).toContain('Plain Text')
  })
})
