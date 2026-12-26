import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import path, { resolve } from 'node:path'
import iconv from 'iconv-lite'
import { createPinia, setActivePinia } from 'pinia'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

// `encodeMarkdownBuffer` imports `markdown.ts` which statically pulls `ced`;
// mock `ced` here so headless Linux CI without `ced.node` still loads the spec.
vi.mock('ced', () => ({ default: vi.fn(() => 'UTF-8') }))
import {
  LocalHistoryService,
  StaleLocalHistoryRestoreError
} from 'main_renderer/documentIntelligence/localHistoryService'
import { writeTabMarkdownToDisk } from 'main_renderer/encryption/encryptedSaveHelper'
import { encodeMarkdownBuffer, type MarkdownDocumentOptions } from 'main_renderer/filesystem/markdown'
import { useDocumentIntelligenceStore } from '../../../src/renderer/src/store/documentIntelligence'
import { useEditorStore } from '../../../src/renderer/src/store/editor'

const readDesktop = (relativePath: string): string =>
  readFileSync(resolve(process.cwd(), relativePath), 'utf8').replace(/\r\n/g, '\n')

describe('M2 (BL-031) Top-level Diff Review Dialog, Hunk Navigation & Protected Rollback', () => {
  beforeEach(() => {
    setActivePinia(createPinia())
    ;(window as unknown as Record<string, unknown>).electron = {
      ipcRenderer: {
        on: vi.fn(),
        send: vi.fn(),
        invoke: vi.fn().mockResolvedValue(undefined)
      }
    }
    ;(window as unknown as Record<string, unknown>).fileUtils = {
      isSamePathSync: (a?: string, b?: string) => a === b
    }
    ;(window as unknown as Record<string, unknown>).path = {
      basename: (p: string) => p.split('/').pop() ?? p
    }
  })

  it('lifts HistoryDiffDialog to app.vue and supports hunk navigation & external/dirty review modes', () => {
    const appVue = readDesktop('src/renderer/src/pages/app.vue')
    const diffDialog = readDesktop('src/renderer/src/components/sideBar/HistoryDiffDialog.vue')
    const docIntelVue = readDesktop('src/renderer/src/components/sideBar/documentIntelligence.vue')

    expect(appVue).toContain('HistoryDiffDialog')
    expect(docIntelVue).not.toContain('<HistoryDiffDialog')
    expect(diffDialog).toContain('history-diff-prev-hunk')
    expect(diffDialog).toContain('history-diff-next-hunk')
    expect(diffDialog).toContain('history-diff-hunk-counter')
    expect(diffDialog).toContain('dirty-conflict')
    expect(diffDialog).toContain('external-sync')
    expect(diffDialog).not.toMatch(/[\u4e00-\u9fff]/)
  })

  it('defines external-sync history reason label in both en and zh-CN locales', () => {
    const en = JSON.parse(readDesktop('static/locales/en.json'))
    const zh = JSON.parse(readDesktop('static/locales/zh-CN.json'))

    expect(en.sideBar.documentIntelligence.historyReasons['external-sync']).toBeTruthy()
    expect(zh.sideBar.documentIntelligence.historyReasons['external-sync']).toBeTruthy()
  })

  it('opens external-sync and dirty-conflict diff dialogs via documentIntelligenceStore and preserves readOnly on restore', async() => {
    const restoreSnapshotApi = vi.fn().mockResolvedValue({
      id: 'snap-before',
      filePath: '/tmp/plan.md',
      content: '# Original Plan',
      lineEnding: 'lf'
    })
    const getSnapshotApi = vi.fn().mockResolvedValue({
      id: 'snap-before',
      filePath: '/tmp/plan.md',
      content: '# Original Plan',
      createdAt: 1700000000000,
      reason: 'external-sync',
      size: 15,
      lineEnding: 'lf'
    })
    ;(window as unknown as Record<string, unknown>).documentIntelligence = {
      getSnapshot: getSnapshotApi,
      restoreSnapshot: restoreSnapshotApi,
      listHistory: vi.fn().mockResolvedValue([]),
      getWorkspaceIndex: vi.fn().mockResolvedValue(null),
      getBacklinks: vi.fn().mockResolvedValue([]),
      getBrokenLinks: vi.fn().mockResolvedValue(null),
      createCheckpoint: vi.fn(),
      renameCheckpoint: vi.fn(),
      deleteCheckpoint: vi.fn(),
      indexWorkspace: vi.fn(),
      refreshWorkspaceFile: vi.fn()
    }

    const editorStore = useEditorStore()
    const docIntelStore = useDocumentIntelligenceStore()

    const tab = {
      id: 'tab-ro',
      pathname: '/tmp/plan.md',
      filename: 'plan.md',
      markdown: '# External AI Plan',
      isSaved: true,
      isReadOnly: true,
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

    docIntelStore.START()
    await new Promise((resolve) => setTimeout(resolve, 20))

    const openedExternal = await docIntelStore.OPEN_EXTERNAL_SYNC_DIFF('snap-before')
    expect(openedExternal).toBe(true)
    expect(docIntelStore.diffDialogState?.mode).toBe('external-sync')

    const restored = await docIntelStore.RESTORE_SNAPSHOT('snap-before')
    expect(restored).toBe(true)
    expect(restoreSnapshotApi).toHaveBeenCalledWith({
      id: 'snap-before',
      filePath: '/tmp/plan.md',
      expectedCurrentContent: '# External AI Plan',
      expectedIsBom: false
    })
    expect(tab.markdown).toBe('# Original Plan')
    expect(tab.isReadOnly).toBe(true)

    docIntelStore.OPEN_DIRTY_CONFLICT_DIFF({
      tabId: 'tab-ro',
      filePath: '/tmp/plan.md',
      documentTitle: 'plan.md',
      localMarkdown: '# Local Unsaved',
      diskMarkdown: '# Disk Latest',
      onAdoptDisk: vi.fn(),
      onKeepLocal: vi.fn()
    })
    expect(docIntelStore.diffDialogState?.mode).toBe('dirty-conflict')

    docIntelStore.CLOSE_DIFF_DIALOG()
    expect(docIntelStore.diffDialogState).toBeNull()
  })

  describe('CRLF disk vs LF editor restore contract (store fallback entry)', () => {
    const tempDirs: string[] = []
    const makeTempDir = (): string => {
      const dir = mkdtempSync(path.join(tmpdir(), 'inkiva-di-crlf-store-'))
      tempDirs.push(dir)
      return dir
    }

    afterEach(() => {
      for (const dir of tempDirs.splice(0)) {
        rmSync(dir, { recursive: true, force: true })
      }
    })

    it('restores unedited CRLF file via RESTORE_SNAPSHOT fallback and preserves lossless CRLF rollback', async() => {
      const root = makeTempDir()
      const filePath = path.join(root, 'fallback.md')
      const originalDisk = 'alpha\r\nbeta\r\n'
      const targetDisk = 'restored alpha\r\nrestored beta\r\n'
      writeFileSync(filePath, Buffer.from(originalDisk, 'utf8'))

      const ids = ['snap-target', 'snap-rollback']
      const history = new LocalHistoryService({
        rootPath: path.join(root, 'history'),
        createId: () => ids.shift() ?? 'snap-extra'
      })
      await history.createSnapshot({
        filePath,
        content: targetDisk,
        encoding: 'utf8',
        isBom: false,
        lineEnding: 'crlf'
      })

      ;(window as unknown as Record<string, unknown>).documentIntelligence = {
        restoreSnapshot: (req: { filePath: string; id: string; expectedCurrentContent?: string }) =>
          history.restoreSnapshot(req)
      }

      const editorStore = useEditorStore()
      const docIntelStore = useDocumentIntelligenceStore()
      const tab = {
        id: 'tab-crlf',
        pathname: filePath,
        filename: 'fallback.md',
        markdown: 'alpha\nbeta\n',
        isSaved: true,
        isReadOnly: false,
        notifications: [],
        history: { stack: [], index: -1 },
        encoding: { encoding: 'utf8', isBom: false },
        lineEnding: 'crlf',
        adjustLineEndingOnSave: true,
        trimTrailingNewline: 1,
        cursor: null,
        wordCount: { paragraph: 0, word: 0, character: 0, all: 0 },
        searchMatches: { matches: [], index: -1 },
        scrollTop: 0,
        muyaIndexCursor: null
      }
      editorStore.tabs.push(tab as never)
      editorStore.currentFile = tab as never

      const ok = await docIntelStore.RESTORE_SNAPSHOT('snap-target')
      expect(ok).toBe(true)
      expect(readFileSync(filePath)).toEqual(Buffer.from(targetDisk, 'utf8'))

      const rollback = await history.getSnapshot(filePath, 'snap-rollback')
      expect(rollback).toMatchObject({
        encoding: 'utf8',
        isBom: false,
        lineEnding: 'crlf',
        content: originalDisk
      })
    })

    it.each([
      {
        label: 'CRLF disk converted externally to LF',
        editorLineEnding: 'crlf' as const,
        externalDisk: 'alpha\nbeta\n'
      },
      {
        label: 'LF disk converted externally to CRLF',
        editorLineEnding: 'lf' as const,
        externalDisk: 'alpha\r\nbeta\r\n'
      }
    ])('rejects RESTORE_SNAPSHOT fallback on EOL-only external change: $label', async({ editorLineEnding, externalDisk }) => {
      const root = makeTempDir()
      const filePath = path.join(root, 'fallback-eol.md')
      writeFileSync(filePath, Buffer.from(externalDisk, 'utf8'))

      const history = new LocalHistoryService({
        rootPath: path.join(root, 'history'),
        createId: () => 'snap-target'
      })
      await history.createSnapshot({
        filePath,
        content: 'old\n',
        encoding: 'utf8',
        isBom: false,
        lineEnding: editorLineEnding
      })

      ;(window as unknown as Record<string, unknown>).documentIntelligence = {
        restoreSnapshot: (req: { filePath: string; id: string; expectedCurrentContent?: string }) =>
          history.restoreSnapshot(req)
      }

      const editorStore = useEditorStore()
      const docIntelStore = useDocumentIntelligenceStore()
      const tab = {
        id: 'tab-eol',
        pathname: filePath,
        filename: 'fallback-eol.md',
        markdown: 'alpha\nbeta\n',
        isSaved: true,
        isReadOnly: false,
        notifications: [],
        history: { stack: [], index: -1 },
        encoding: { encoding: 'utf8', isBom: false },
        lineEnding: editorLineEnding,
        adjustLineEndingOnSave: editorLineEnding === 'crlf',
        trimTrailingNewline: 1,
        cursor: null,
        wordCount: { paragraph: 0, word: 0, character: 0, all: 0 },
        searchMatches: { matches: [], index: -1 },
        scrollTop: 0,
        muyaIndexCursor: null
      }
      editorStore.tabs.push(tab as never)
      editorStore.currentFile = tab as never

      await expect(docIntelStore.RESTORE_SNAPSHOT('snap-target')).rejects.toBeInstanceOf(
        StaleLocalHistoryRestoreError
      )
      expect(readFileSync(filePath)).toEqual(Buffer.from(externalDisk, 'utf8'))
    })

    it.each([
      {
        label: 'BOM removed externally (isBom: true -> false)',
        editorIsBom: true,
        diskBytes: Buffer.from('alpha\r\nbeta\r\n', 'utf8'),
        shouldFail: true
      },
      {
        label: 'BOM added externally (isBom: false -> true)',
        editorIsBom: false,
        diskBytes: Buffer.from([0xef, 0xbb, 0xbf, ...Buffer.from('alpha\r\nbeta\r\n', 'utf8')]),
        shouldFail: true
      },
      {
        label: 'unedited UTF-8 BOM file matches (isBom: true)',
        editorIsBom: true,
        diskBytes: Buffer.from([0xef, 0xbb, 0xbf, ...Buffer.from('alpha\r\nbeta\r\n', 'utf8')]),
        shouldFail: false
      }
    ])('handles expectedIsBom via RESTORE_SNAPSHOT fallback: $label', async({ editorIsBom, diskBytes, shouldFail }) => {
      const root = makeTempDir()
      const filePath = path.join(root, 'fallback-bom.md')
      writeFileSync(filePath, diskBytes)

      const history = new LocalHistoryService({
        rootPath: path.join(root, 'history'),
        createId: vi.fn().mockReturnValueOnce('snap-target').mockReturnValueOnce('snap-rollback')
      })
      await history.createSnapshot({
        filePath,
        content: 'restored\r\n',
        encoding: 'utf8',
        isBom: false,
        lineEnding: 'crlf'
      })

      ;(window as unknown as Record<string, unknown>).documentIntelligence = {
        restoreSnapshot: (req: { filePath: string; id: string; expectedCurrentContent?: string; expectedIsBom?: boolean }) =>
          history.restoreSnapshot(req)
      }

      const editorStore = useEditorStore()
      const docIntelStore = useDocumentIntelligenceStore()
      const tab = {
        id: 'tab-bom',
        pathname: filePath,
        filename: 'fallback-bom.md',
        markdown: 'alpha\nbeta\n',
        isSaved: true,
        isReadOnly: false,
        notifications: [],
        history: { stack: [], index: -1 },
        encoding: { encoding: 'utf8', isBom: editorIsBom },
        lineEnding: 'crlf',
        adjustLineEndingOnSave: true,
        trimTrailingNewline: 1,
        cursor: null,
        wordCount: { paragraph: 0, word: 0, character: 0, all: 0 },
        searchMatches: { matches: [], index: -1 },
        scrollTop: 0,
        muyaIndexCursor: null
      }
      editorStore.tabs.push(tab as never)
      editorStore.currentFile = tab as never

      if (shouldFail) {
        await expect(docIntelStore.RESTORE_SNAPSHOT('snap-target')).rejects.toBeInstanceOf(
          StaleLocalHistoryRestoreError
        )
        expect(readFileSync(filePath)).toEqual(diskBytes)
      } else {
        await expect(docIntelStore.RESTORE_SNAPSHOT('snap-target')).resolves.toBe(true)
        expect(readFileSync(filePath)).toEqual(Buffer.from('restored\r\n', 'utf8'))
      }
    })

    it('syncs encoding, BOM, lineEnding, and adjustLineEndingOnSave after restore so re-save preserves exact format', async() => {
      const root = makeTempDir()
      const filePath = path.join(root, 'resave-format.md')
      const originalDisk = 'plain lf\n'
      writeFileSync(filePath, Buffer.from(originalDisk, 'utf8'))

      const gbkText = '恢复后的中文第一行\r\n第二行内容\r\n'
      const gbkBytes = iconv.encode(gbkText, 'gbk', { addBOM: false })

      const history = new LocalHistoryService({
        rootPath: path.join(root, 'history'),
        createId: vi.fn().mockReturnValueOnce('snap-gbk').mockReturnValueOnce('snap-rollback')
      })
      await history.createSnapshot({
        filePath,
        content: gbkText,
        encoding: 'gbk',
        isBom: false,
        lineEnding: 'crlf'
      })

      ;(window as unknown as Record<string, unknown>).documentIntelligence = {
        restoreSnapshot: (req: { filePath: string; id: string; expectedCurrentContent?: string; expectedIsBom?: boolean }) =>
          history.restoreSnapshot(req)
      }

      const editorStore = useEditorStore()
      const docIntelStore = useDocumentIntelligenceStore()
      const tab = {
        id: 'tab-resave',
        pathname: filePath,
        filename: 'resave-format.md',
        markdown: originalDisk,
        isSaved: true,
        isReadOnly: false,
        notifications: [],
        history: { stack: [], index: -1 },
        encoding: { encoding: 'utf8', isBom: false },
        lineEnding: 'lf',
        adjustLineEndingOnSave: false,
        trimTrailingNewline: 1,
        cursor: null,
        wordCount: { paragraph: 0, word: 0, character: 0, all: 0 },
        searchMatches: { matches: [], index: -1 },
        scrollTop: 0,
        muyaIndexCursor: null
      }
      editorStore.tabs.push(tab as never)
      editorStore.currentFile = tab as never

      const ok = await docIntelStore.RESTORE_SNAPSHOT('snap-gbk')
      expect(ok).toBe(true)
      expect(readFileSync(filePath)).toEqual(gbkBytes)
      expect(tab.encoding).toEqual({ encoding: 'gbk', isBom: false })
      expect(tab.lineEnding).toBe('crlf')
      expect(tab.adjustLineEndingOnSave).toBe(true)
      expect(tab.markdown).toBe('恢复后的中文第一行\n第二行内容\n')

      // Re-saving from the restored tab state must preserve GBK + CRLF bytes verbatim.
      const resaved = encodeMarkdownBuffer(tab.markdown, {
        encoding: tab.encoding,
        lineEnding: tab.lineEnding as 'lf' | 'crlf',
        adjustLineEndingOnSave: tab.adjustLineEndingOnSave
      })
      expect(resaved).toEqual(gbkBytes)
    })

    it('does not inherit old tab BOM/CRLF when restoring a snapshot with missing format metadata (A656-04 / C4)', async() => {
      const root = makeTempDir()
      const filePath = path.join(root, 'missing-meta.md')
      const originalDisk = Buffer.from([0xef, 0xbb, 0xbf, ...Buffer.from('old\r\nline\r\n', 'utf8')])
      writeFileSync(filePath, originalDisk)

      const history = new LocalHistoryService({
        rootPath: path.join(root, 'history'),
        createId: vi.fn()
          .mockReturnValueOnce('snap-plain')
          .mockReturnValueOnce('snap-gbk-nobom')
          .mockReturnValueOnce('snap-rollback-1')
          .mockReturnValueOnce('snap-rollback-2')
      })
      // Snapshot intentionally omits encoding, isBom, and lineEnding.
      await history.createSnapshot({ filePath, content: 'a\nb' })
      // Snapshot specifies encoding: gbk with isBom omitted (C4).
      await history.createSnapshot({ filePath, content: '中文\r\n', encoding: 'gbk', lineEnding: 'crlf' })

      ;(window as unknown as Record<string, unknown>).documentIntelligence = {
        restoreSnapshot: (req: { filePath: string; id: string; expectedCurrentContent?: string; expectedIsBom?: boolean }) =>
          history.restoreSnapshot(req)
      }

      const editorStore = useEditorStore()
      const docIntelStore = useDocumentIntelligenceStore()
      const tab = {
        id: 'tab-missing-meta',
        pathname: filePath,
        filename: 'missing-meta.md',
        markdown: 'old\nline\n',
        isSaved: true,
        isReadOnly: false,
        notifications: [],
        history: { stack: [], index: -1 },
        encoding: { encoding: 'utf8', isBom: true },
        lineEnding: 'crlf',
        adjustLineEndingOnSave: true,
        trimTrailingNewline: 1,
        cursor: null,
        wordCount: { paragraph: 0, word: 0, character: 0, all: 0 },
        searchMatches: { matches: [], index: -1 },
        scrollTop: 0,
        muyaIndexCursor: null
      }
      editorStore.tabs.push(tab as never)
      editorStore.currentFile = tab as never

      const ok1 = await docIntelStore.RESTORE_SNAPSHOT('snap-plain')
      expect(ok1).toBe(true)
      const disk1 = readFileSync(filePath)
      expect(disk1).toEqual(Buffer.from('a\nb', 'utf8'))
      expect(tab.encoding).toEqual({ encoding: 'utf8', isBom: false })
      expect(tab.lineEnding).toBe('lf')
      expect(tab.adjustLineEndingOnSave).toBe(false)
      expect(encodeMarkdownBuffer(tab.markdown, {
        encoding: tab.encoding,
        lineEnding: tab.lineEnding as 'lf' | 'crlf',
        adjustLineEndingOnSave: tab.adjustLineEndingOnSave
      })).toEqual(disk1)

      // Reset tab to UTF-8 BOM + CRLF and restore GBK with isBom: undefined (C4)
      writeFileSync(filePath, originalDisk)
      tab.markdown = 'old\nline\n'
      tab.encoding = { encoding: 'utf8', isBom: true }
      tab.lineEnding = 'crlf'
      tab.adjustLineEndingOnSave = true
      tab.isSaved = true

      const ok2 = await docIntelStore.RESTORE_SNAPSHOT('snap-gbk-nobom')
      expect(ok2).toBe(true)
      const disk2 = readFileSync(filePath)
      expect(tab.encoding).toEqual({ encoding: 'gbk', isBom: false })
      expect(encodeMarkdownBuffer(tab.markdown, {
        encoding: tab.encoding,
        lineEnding: tab.lineEnding as 'lf' | 'crlf',
        adjustLineEndingOnSave: tab.adjustLineEndingOnSave
      })).toEqual(disk2)
    })

    it('normalizes mixed-EOL snapshot without inheriting old tab BOM/CRLF', async() => {
      const root = makeTempDir()
      const filePath = path.join(root, 'mixed-eol.md')
      const originalDisk = Buffer.from([0xef, 0xbb, 0xbf, ...Buffer.from('old\r\nline\r\n', 'utf8')])
      writeFileSync(filePath, originalDisk)

      const history = new LocalHistoryService({
        rootPath: path.join(root, 'history'),
        createId: vi.fn().mockReturnValueOnce('snap-mixed').mockReturnValueOnce('snap-rollback')
      })
      await history.createSnapshot({ filePath, content: 'a\r\nb\nc\n' })

      ;(window as unknown as Record<string, unknown>).documentIntelligence = {
        restoreSnapshot: (req: { filePath: string; id: string; expectedCurrentContent?: string; expectedIsBom?: boolean }) =>
          history.restoreSnapshot(req)
      }

      const editorStore = useEditorStore()
      const docIntelStore = useDocumentIntelligenceStore()
      const tab = {
        id: 'tab-mixed-eol',
        pathname: filePath,
        filename: 'mixed-eol.md',
        markdown: 'old\nline\n',
        isSaved: true,
        isReadOnly: false,
        notifications: [],
        history: { stack: [], index: -1 },
        encoding: { encoding: 'utf8', isBom: true },
        lineEnding: 'crlf',
        adjustLineEndingOnSave: true,
        trimTrailingNewline: 1,
        cursor: null,
        wordCount: { paragraph: 0, word: 0, character: 0, all: 0 },
        searchMatches: { matches: [], index: -1 },
        scrollTop: 0,
        muyaIndexCursor: null
      }
      editorStore.tabs.push(tab as never)
      editorStore.currentFile = tab as never

      const ok = await docIntelStore.RESTORE_SNAPSHOT('snap-mixed')
      expect(ok).toBe(true)
      // Must NOT inherit old tab's BOM or CRLF
      expect(tab.encoding).toEqual({ encoding: 'utf8', isBom: false })
      expect(tab.lineEnding).toBe('lf')
      expect(tab.adjustLineEndingOnSave).toBe(false)
      expect(readFileSync(filePath)).toEqual(Buffer.from('a\r\nb\nc\n', 'utf8'))
    })

    it('re-saves restored mixed-EOL snapshot byte-for-byte via FILE_SAVE -> writeTabMarkdownToDisk even with missing format metadata', async() => {
      const root = makeTempDir()
      const filePath = path.join(root, 'mixed-resave.md')
      const originalDisk = Buffer.from([0xef, 0xbb, 0xbf, ...Buffer.from('old\r\nline\r\n', 'utf8')])
      const mixedContent = 'a\r\nb\nc\n'
      const expectedBytes = Buffer.from(mixedContent, 'utf8')
      writeFileSync(filePath, originalDisk)

      const history = new LocalHistoryService({
        rootPath: path.join(root, 'history'),
        createId: vi.fn().mockReturnValueOnce('snap-mixed').mockReturnValueOnce('snap-rollback')
      })
      // Missing encoding, isBom, and lineEnding metadata.
      await history.createSnapshot({ filePath, content: mixedContent })

      ;(window as unknown as Record<string, unknown>).documentIntelligence = {
        restoreSnapshot: (req: { filePath: string; id: string; expectedCurrentContent?: string; expectedIsBom?: boolean }) =>
          history.restoreSnapshot(req)
      }

      const savePromises: Promise<unknown>[] = []
      const sendMock = vi.fn((channel: string, ...args: unknown[]) => {
        if (channel === 'mt::response-file-save') {
          const [id, , pathname, markdown, options, , revision] = args as [
            string,
            string,
            string,
            string,
            MarkdownDocumentOptions,
            string | undefined,
            number | undefined
          ]
          savePromises.push(
            writeTabMarkdownToDisk({
              tabId: id,
              filePath: pathname,
              markdown,
              options,
              revision
            })
          )
        }
      })
      ;(window as unknown as { electron: { ipcRenderer: { send: unknown } } }).electron.ipcRenderer.send = sendMock

      const editorStore = useEditorStore()
      const docIntelStore = useDocumentIntelligenceStore()
      const tab = {
        id: 'tab-mixed-resave',
        pathname: filePath,
        filename: 'mixed-resave.md',
        markdown: 'old\nline\n',
        isSaved: true,
        isReadOnly: false,
        notifications: [],
        history: { stack: [], index: -1 },
        encoding: { encoding: 'utf8', isBom: true },
        lineEnding: 'crlf',
        adjustLineEndingOnSave: true,
        trimTrailingNewline: 1,
        cursor: null,
        wordCount: { paragraph: 0, word: 0, character: 0, all: 0 },
        searchMatches: { matches: [], index: -1 },
        scrollTop: 0,
        muyaIndexCursor: null
      }
      editorStore.tabs.push(tab as never)
      editorStore.currentFile = tab as never
      editorStore.updateTabIdToIndex()

      expect(await docIntelStore.RESTORE_SNAPSHOT('snap-mixed')).toBe(true)
      expect(readFileSync(filePath)).toEqual(expectedBytes)

      editorStore.FILE_SAVE(tab.id)
      await Promise.all(savePromises)

      expect(savePromises).toHaveLength(1)
      expect(readFileSync(filePath)).toEqual(expectedBytes)
      expect(tab.encoding).toEqual({ encoding: 'utf8', isBom: false })
      expect(tab.lineEnding).toBe('lf')
      expect(tab.adjustLineEndingOnSave).toBe(false)
    })

    it('re-saves restored GBK mixed-EOL snapshot byte-for-byte via FILE_SAVE -> writeTabMarkdownToDisk', async() => {
      const root = makeTempDir()
      const filePath = path.join(root, 'mixed-gbk.md')
      writeFileSync(filePath, Buffer.from('old\n', 'utf8'))

      const mixedGbkText = '第一行\r\n第二行\n第三行\r\n'
      const expectedBytes = iconv.encode(mixedGbkText, 'gbk', { addBOM: false })

      const history = new LocalHistoryService({
        rootPath: path.join(root, 'history'),
        createId: vi.fn().mockReturnValueOnce('snap-mixed-gbk').mockReturnValueOnce('snap-rollback')
      })
      await history.createSnapshot({
        filePath,
        content: mixedGbkText,
        encoding: 'gbk',
        isBom: false
      })

      ;(window as unknown as Record<string, unknown>).documentIntelligence = {
        restoreSnapshot: (req: { filePath: string; id: string; expectedCurrentContent?: string; expectedIsBom?: boolean }) =>
          history.restoreSnapshot(req)
      }

      const savePromises: Promise<unknown>[] = []
      ;(window as unknown as { electron: { ipcRenderer: { send: unknown } } }).electron.ipcRenderer.send = vi.fn(
        (channel: string, ...args: unknown[]) => {
          if (channel === 'mt::response-file-save') {
            const [id, , pathname, markdown, options, , revision] = args as [
              string,
              string,
              string,
              string,
              MarkdownDocumentOptions,
              string | undefined,
              number | undefined
            ]
            savePromises.push(
              writeTabMarkdownToDisk({
                tabId: id,
                filePath: pathname,
                markdown,
                options,
                revision
              })
            )
          }
        }
      )

      const editorStore = useEditorStore()
      const docIntelStore = useDocumentIntelligenceStore()
      const tab = {
        id: 'tab-mixed-gbk',
        pathname: filePath,
        filename: 'mixed-gbk.md',
        markdown: 'old\n',
        isSaved: true,
        isReadOnly: false,
        notifications: [],
        history: { stack: [], index: -1 },
        encoding: { encoding: 'utf8', isBom: false },
        lineEnding: 'lf',
        adjustLineEndingOnSave: false,
        trimTrailingNewline: 1,
        cursor: null,
        wordCount: { paragraph: 0, word: 0, character: 0, all: 0 },
        searchMatches: { matches: [], index: -1 },
        scrollTop: 0,
        muyaIndexCursor: null
      }
      editorStore.tabs.push(tab as never)
      editorStore.currentFile = tab as never
      editorStore.updateTabIdToIndex()

      expect(await docIntelStore.RESTORE_SNAPSHOT('snap-mixed-gbk')).toBe(true)
      expect(readFileSync(filePath)).toEqual(expectedBytes)

      editorStore.FILE_SAVE(tab.id)
      await Promise.all(savePromises)

      expect(savePromises).toHaveLength(1)
      expect(readFileSync(filePath)).toEqual(expectedBytes)
    })

    it('never writes back old mixed-EOL content after editing (even if reverted to the same LF text)', async() => {
      const root = makeTempDir()
      const filePath = path.join(root, 'mixed-edited.md')
      const mixedContent = 'a\r\nb\nc\n'
      writeFileSync(filePath, Buffer.from('old\n', 'utf8'))

      const history = new LocalHistoryService({
        rootPath: path.join(root, 'history'),
        createId: vi.fn().mockReturnValueOnce('snap-mixed').mockReturnValueOnce('snap-rollback')
      })
      await history.createSnapshot({ filePath, content: mixedContent })

      ;(window as unknown as Record<string, unknown>).documentIntelligence = {
        restoreSnapshot: (req: { filePath: string; id: string; expectedCurrentContent?: string; expectedIsBom?: boolean }) =>
          history.restoreSnapshot(req)
      }

      const ipcListeners = new Map<string, (...args: unknown[]) => void>()
      const savePromises: Promise<unknown>[] = []
      const electronIpc = (window as unknown as {
        electron: { ipcRenderer: { on: unknown; send: unknown } }
      }).electron.ipcRenderer
      electronIpc.on = vi.fn((channel: string, cb: (...args: unknown[]) => void) => {
        ipcListeners.set(channel, cb)
      })
      electronIpc.send = vi.fn(
        (channel: string, ...args: unknown[]) => {
          if (channel === 'mt::response-file-save') {
            const [id, , pathname, markdown, options, , revision] = args as [
              string,
              string,
              string,
              string,
              MarkdownDocumentOptions,
              string | undefined,
              number | undefined
            ]
            const p = writeTabMarkdownToDisk({
              tabId: id,
              filePath: pathname,
              markdown,
              options,
              revision
            }).then((res) => {
              ipcListeners.get('mt::tab-saved')?.({}, id, revision)
              return res
            })
            savePromises.push(p)
          }
        }
      )

      const editorStore = useEditorStore()
      const docIntelStore = useDocumentIntelligenceStore()
      editorStore.LISTEN_FOR_SET_PATHNAME()
      const tab = {
        id: 'tab-mixed-edited',
        pathname: filePath,
        filename: 'mixed-edited.md',
        markdown: 'old\n',
        isSaved: true,
        isReadOnly: false,
        notifications: [],
        history: { stack: [], index: -1 },
        encoding: { encoding: 'utf8', isBom: false },
        lineEnding: 'lf',
        adjustLineEndingOnSave: false,
        trimTrailingNewline: 1,
        cursor: null,
        wordCount: { paragraph: 0, word: 0, character: 0, all: 0 },
        searchMatches: { matches: [], index: -1 },
        scrollTop: 0,
        muyaIndexCursor: null
      }
      editorStore.tabs.push(tab as never)
      editorStore.currentFile = tab as never
      editorStore.updateTabIdToIndex()

      expect(await docIntelStore.RESTORE_SNAPSHOT('snap-mixed')).toBe(true)

      // 1. User edits content -> must save new edited text, never old mixed-EOL text.
      editorStore.LISTEN_FOR_CONTENT_CHANGE({
        id: tab.id,
        markdown: 'a\nb edited\nc\n',
        preserveTrailingNewlines: true,
        skipAutoSave: true
      })
      editorStore.FILE_SAVE(tab.id)
      await Promise.all(savePromises)
      expect(readFileSync(filePath)).toEqual(Buffer.from('a\nb edited\nc\n', 'utf8'))

      // 2. Even if user edits back to the original LF text, old preserved rawMarkdown must stay cleared.
      savePromises.length = 0
      editorStore.LISTEN_FOR_CONTENT_CHANGE({
        id: tab.id,
        markdown: 'a\nb\nc\n',
        preserveTrailingNewlines: true,
        skipAutoSave: true
      })
      editorStore.FILE_SAVE(tab.id)
      await Promise.all(savePromises)
      expect(readFileSync(filePath)).toEqual(Buffer.from('a\nb\nc\n', 'utf8'))
    })

    it('drops preserved mixed-EOL content when user explicitly changes line ending via SET_LINE_ENDING', async() => {
      const root = makeTempDir()
      const filePath = path.join(root, 'mixed-eol-switch.md')
      writeFileSync(filePath, Buffer.from('old\n', 'utf8'))

      const history = new LocalHistoryService({
        rootPath: path.join(root, 'history'),
        createId: vi.fn().mockReturnValueOnce('snap-mixed').mockReturnValueOnce('snap-rollback')
      })
      await history.createSnapshot({ filePath, content: 'a\r\nb\nc\n' })

      ;(window as unknown as Record<string, unknown>).documentIntelligence = {
        restoreSnapshot: (req: { filePath: string; id: string; expectedCurrentContent?: string; expectedIsBom?: boolean }) =>
          history.restoreSnapshot(req)
      }

      const savePromises: Promise<unknown>[] = []
      ;(window as unknown as { electron: { ipcRenderer: { send: unknown } } }).electron.ipcRenderer.send = vi.fn(
        (channel: string, ...args: unknown[]) => {
          if (channel === 'mt::response-file-save') {
            const [id, , pathname, markdown, options, , revision] = args as [
              string,
              string,
              string,
              string,
              MarkdownDocumentOptions,
              string | undefined,
              number | undefined
            ]
            savePromises.push(
              writeTabMarkdownToDisk({
                tabId: id,
                filePath: pathname,
                markdown,
                options,
                revision
              })
            )
          }
        }
      )

      const editorStore = useEditorStore()
      const docIntelStore = useDocumentIntelligenceStore()
      const tab = {
        id: 'tab-mixed-switch',
        pathname: filePath,
        filename: 'mixed-eol-switch.md',
        markdown: 'old\n',
        isSaved: true,
        isReadOnly: false,
        notifications: [],
        history: { stack: [], index: -1 },
        encoding: { encoding: 'utf8', isBom: false },
        lineEnding: 'lf',
        adjustLineEndingOnSave: false,
        trimTrailingNewline: 1,
        cursor: null,
        wordCount: { paragraph: 0, word: 0, character: 0, all: 0 },
        searchMatches: { matches: [], index: -1 },
        scrollTop: 0,
        muyaIndexCursor: null
      }
      editorStore.tabs.push(tab as never)
      editorStore.currentFile = tab as never
      editorStore.updateTabIdToIndex()

      expect(await docIntelStore.RESTORE_SNAPSHOT('snap-mixed')).toBe(true)

      editorStore.SET_LINE_ENDING('lf')
      editorStore.FILE_SAVE(tab.id)
      await Promise.all(savePromises)
      expect(readFileSync(filePath)).toEqual(Buffer.from('a\nb\nc\n', 'utf8'))
    })
  })
})
