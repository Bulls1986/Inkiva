import { mkdtempSync, mkdirSync, realpathSync, rmSync, writeFileSync } from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { afterEach, describe, expect, it, vi } from 'vitest'

vi.mock('ced', () => ({ default: () => 'UTF-8' }))

import { MarkdownLinkIndex } from '../../../src/main/documentIntelligence/markdownLinkIndex'
import { DocumentIntelligenceService } from '../../../src/main/documentIntelligence/documentIntelligenceService'
import { createRenameRepairPlan } from '../../../src/main/documentIntelligence/renameRepair'
import { BatchReplaceEngine } from '../../../src/main/batchReplace/batchReplaceEngine'
import { LocalHistoryService } from '../../../src/main/documentIntelligence/localHistoryService'
import { OrphanImageService } from '../../../src/main/orphanImages/orphanImageService'
import { DocumentWriteQueue } from '../../../src/main/filesystem/writeQueue'
import { canonicalPathKey } from '../../../src/main/session/pathCanonicalizer'
import { isCaseOnlyRenameOnVolume, isPathCaseInsensitive } from '../../../src/main/filesystem/pathCaseSensitivity'

const rawCaseSensitiveBase =
  process.env.INKIVA_TEST_CASE_SENSITIVE_DIR ||
  (process.platform === 'linux' ? os.tmpdir() : undefined)
const caseSensitiveBase = rawCaseSensitiveBase ? realpathSync(rawCaseSensitiveBase) : undefined
const describeCaseSensitive = caseSensitiveBase ? describe : describe.skip

describe('Issue #229: per-volume case sensitivity & path casing preservation', () => {
  const tempDirs: string[] = []

  const makeTempDir = (baseDir = os.tmpdir()): string => {
    const dir = mkdtempSync(path.join(baseDir, 'inkiva-issue229-'))
    tempDirs.push(dir)
    return dir
  }

  afterEach(() => {
    for (const dir of tempDirs.splice(0)) {
      rmSync(dir, { recursive: true, force: true })
    }
  })

  it('preserves original sourcePath and candidate pathname casing in MarkdownLinkIndex on default volume', () => {
    const workspace = makeTempDir()
    const docsDir = path.join(workspace, 'MyDocs')
    mkdirSync(docsDir, { recursive: true })
    const sourceFile = path.join(docsDir, 'IndexNote.md')
    const targetFile = path.join(docsDir, 'TargetNote.md')
    writeFileSync(sourceFile, '[Target](./TargetNote.md)\n', 'utf8')
    writeFileSync(targetFile, '# Target\n', 'utf8')

    const index = new MarkdownLinkIndex()
    index.updateDocument(sourceFile, '[Target](./TargetNote.md)\n')

    const backlinks = index.getBacklinks(targetFile)
    expect(backlinks).toHaveLength(1)
    expect(backlinks[0]?.sourcePath).toBe(sourceFile)

    const candidates = index.getLinkCandidates(sourceFile, [sourceFile, targetFile])
    expect(candidates.map((c) => c.pathname)).toEqual([sourceFile, targetFile])
    expect(candidates.map((c) => c.relativePath)).toEqual(['./IndexNote.md', './TargetNote.md'])
  })

  it('preserves original pathname casing in createRenameRepairPlan', () => {
    const workspace = makeTempDir()
    const sourceFile = path.join(workspace, 'Guide.md')
    const oldTarget = path.join(workspace, 'OldName.md')
    const newTarget = path.join(workspace, 'NewName.md')

    const plan = createRenameRepairPlan({
      fromPath: oldTarget,
      toPath: newTarget,
      documents: [
        { pathname: sourceFile, markdown: '[Link](./OldName.md)\n' },
        { pathname: oldTarget, markdown: '# Old\n' }
      ]
    })

    expect(plan.fromPath).toBe(oldTarget)
    expect(plan.toPath).toBe(newTarget)
    expect(plan.changes).toHaveLength(1)
    expect(plan.changes[0]?.sourcePath).toBe(sourceFile)
    expect(plan.changes[0]?.after).toBe('[Link](./NewName.md)\n')
  })

  if (process.platform === 'darwin') {
    it('keeps case-insensitive folding on default macOS APFS volume', async() => {
      const workspace = makeTempDir()
      const noteUpper = path.join(workspace, 'Note.md')
      const noteLower = path.join(workspace, 'note.md')
      writeFileSync(noteUpper, '# Upper\n', 'utf8')

      const index = new MarkdownLinkIndex()
      index.updateDocument(noteUpper, '[Ref](./Target.md)\n')
      expect(index.getBacklinks(path.join(workspace, 'target.md'))).toHaveLength(1)

      const service = new DocumentIntelligenceService({
        historyRootPath: makeTempDir()
      })
      service.indexDocument(noteUpper, '[Ref](./Target.md)\n')
      expect(service.getBacklinks(noteLower)).toHaveLength(0)
      expect(service.getBacklinks(path.join(workspace, 'target.md'))).toHaveLength(1)
    })
  }

  describeCaseSensitive('on a real case-sensitive volume (APFSX / Linux)', () => {
    it('keeps Note.md and note.md distinct in MarkdownLinkIndex and DocumentIntelligenceService', async() => {
      const workspace = makeTempDir(caseSensitiveBase)
      const noteUpper = path.join(workspace, 'Note.md')
      const noteLower = path.join(workspace, 'note.md')
      const callerUpper = path.join(workspace, 'CallerUpper.md')
      const callerLower = path.join(workspace, 'CallerLower.md')

      writeFileSync(noteUpper, '# Upper\n', 'utf8')
      writeFileSync(noteLower, '# Lower\n', 'utf8')
      writeFileSync(callerUpper, '[Upper](./Note.md)\n', 'utf8')
      writeFileSync(callerLower, '[Lower](./note.md)\n', 'utf8')

      const index = new MarkdownLinkIndex()
      index.updateDocument(callerUpper, '[Upper](./Note.md)\n')
      index.updateDocument(callerLower, '[Lower](./note.md)\n')
      index.updateDocument(noteUpper, '# Upper\n')
      index.updateDocument(noteLower, '# Lower\n')

      expect(index.getBacklinks(noteUpper).map((b) => b.sourcePath)).toEqual([callerUpper])
      expect(index.getBacklinks(noteLower).map((b) => b.sourcePath)).toEqual([callerLower])

      const service = new DocumentIntelligenceService({
        historyRootPath: makeTempDir(caseSensitiveBase)
      })
      const scanResult = await service.indexWorkspace(workspace)
      expect(scanResult.indexedFiles).toBe(4)
      expect(service.getBacklinks(noteUpper).map((b) => b.sourcePath)).toEqual([callerUpper])
      expect(service.getBacklinks(noteLower).map((b) => b.sourcePath)).toEqual([callerLower])

      const broken = await service.getBrokenMarkdownLinks()
      expect(broken.findings).toEqual([])
    })

    it('repairs only links targeting the renamed case variant in createRenameRepairPlan', () => {
      const workspace = makeTempDir(caseSensitiveBase)
      const noteUpper = path.join(workspace, 'Note.md')
      const noteLower = path.join(workspace, 'note.md')
      const renamedUpper = path.join(workspace, 'RenamedNote.md')
      const callerUpper = path.join(workspace, 'CallerUpper.md')
      const callerLower = path.join(workspace, 'CallerLower.md')

      writeFileSync(noteUpper, '# Upper\n', 'utf8')
      writeFileSync(noteLower, '# Lower\n', 'utf8')
      writeFileSync(callerUpper, '[Upper](./Note.md)\n', 'utf8')
      writeFileSync(callerLower, '[Lower](./note.md)\n', 'utf8')

      const plan = createRenameRepairPlan({
        fromPath: noteUpper,
        toPath: renamedUpper,
        documents: [
          { pathname: callerUpper, markdown: '[Upper](./Note.md)\n' },
          { pathname: callerLower, markdown: '[Lower](./note.md)\n' },
          { pathname: noteUpper, markdown: '# Upper\n' },
          { pathname: noteLower, markdown: '# Lower\n' }
        ]
      })

      expect(plan.changes).toHaveLength(1)
      expect(plan.changes[0]?.sourcePath).toBe(callerUpper)
      expect(plan.changes[0]?.after).toBe('[Upper](./RenamedNote.md)\n')
    })

    it('distinguishes Note.md and note.md in BatchReplaceEngine', async() => {
      const workspace = makeTempDir(caseSensitiveBase)
      const noteUpper = path.join(workspace, 'Note.md')
      const noteLower = path.join(workspace, 'note.md')
      writeFileSync(noteUpper, 'hello upper\n', 'utf8')
      writeFileSync(noteLower, 'hello lower\n', 'utf8')

      const engine = new BatchReplaceEngine({
        localHistory: new LocalHistoryService({ rootPath: makeTempDir(caseSensitiveBase) })
      })
      const preview = await engine.preview({
        rootPath: workspace,
        options: { query: 'hello', replacement: 'hi', isRegexp: false },
        openTabs: [
          {
            tabId: 'tab-upper',
            windowId: 1,
            pathname: noteUpper,
            markdown: 'dirty upper\n',
            isSaved: false
          },
          {
            tabId: 'tab-lower',
            windowId: 1,
            pathname: noteLower,
            markdown: 'hello lower\n',
            isSaved: true
          }
        ]
      })

      expect(preview.files).toHaveLength(1)
      expect(preview.files[0]?.filePath).toBe(noteLower)
      expect(preview.files[0]?.targetKind).toBe('clean-current-window')
    })

    it('distinguishes Image.png and image.png in OrphanImageService', async() => {
      const workspace = makeTempDir(caseSensitiveBase)
      const assetsDir = path.join(workspace, 'Doc.assets')
      mkdirSync(assetsDir, { recursive: true })
      const imgUpper = path.join(assetsDir, 'Image.png')
      const imgLower = path.join(assetsDir, 'image.png')
      const docPath = path.join(workspace, 'Doc.md')
      writeFileSync(imgUpper, Buffer.from([1, 2, 3, 4]))
      writeFileSync(imgLower, Buffer.from([5, 6, 7, 8]))
      writeFileSync(docPath, '![Upper](./Doc.assets/Image.png)\n', 'utf8')

      const orphanService = new OrphanImageService()
      const scan = await orphanService.scan({ rootPath: workspace, currentFilePath: docPath })
      expect(scan.orphans.map((o) => o.filePath)).toEqual([imgLower])
    })

    it('keeps Note.md and note.md separate in DocumentWriteQueue and LocalHistoryService', async() => {
      const workspace = makeTempDir(caseSensitiveBase)
      const noteUpper = path.join(workspace, 'Note.md')
      const noteLower = path.join(workspace, 'note.md')
      writeFileSync(noteUpper, 'upper', 'utf8')
      writeFileSync(noteLower, 'lower', 'utf8')

      const queue = new DocumentWriteQueue()
      const [resUpper, resLower] = await Promise.all([
        queue.enqueue({ pathname: noteUpper, revision: 1, write: async() => undefined }),
        queue.enqueue({ pathname: noteLower, revision: 1, write: async() => undefined })
      ])
      expect(resUpper.written).toBe(true)
      expect(resLower.written).toBe(true)

      const history = new LocalHistoryService({
        rootPath: makeTempDir(caseSensitiveBase)
      })
      await history.createSnapshot({ filePath: noteUpper, content: 'upper-v1', reason: 'manual' })
      await history.createSnapshot({ filePath: noteLower, content: 'lower-v1', reason: 'manual' })

      const upperList = await history.listSnapshots(noteUpper)
      const lowerList = await history.listSnapshots(noteLower)
      expect(upperList).toHaveLength(1)
      expect(lowerList).toHaveLength(1)
      expect(upperList[0]?.id).not.toBe(lowerList[0]?.id)
    })

    it('keeps Note.md and note.md distinct in canonicalPathKey and disables case-only rename exemption', () => {
      const workspace = makeTempDir(caseSensitiveBase)
      const noteUpper = path.join(workspace, 'Note.md')
      const noteLower = path.join(workspace, 'note.md')
      writeFileSync(noteUpper, 'upper', 'utf8')
      writeFileSync(noteLower, 'lower', 'utf8')

      expect(isPathCaseInsensitive(workspace)).toBe(false)
      expect(canonicalPathKey(noteUpper)).not.toBe(canonicalPathKey(noteLower))
      expect(isCaseOnlyRenameOnVolume(noteUpper, noteLower)).toBe(false)
    })

    it('detects case-sensitivity even inside nested non-ASCII directories', () => {
      const workspace = makeTempDir(caseSensitiveBase)
      const nestedNonAscii = path.join(workspace, '笔记', '2026')
      mkdirSync(nestedNonAscii, { recursive: true })
      const probeFile = path.join(nestedNonAscii, '12345')
      writeFileSync(probeFile, 'test', 'utf8')

      expect(isPathCaseInsensitive(probeFile)).toBe(false)
    })
  })
})
