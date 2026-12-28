import { mkdtempSync, mkdirSync, readFileSync, writeFileSync, existsSync, symlinkSync, rmSync, utimesSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { afterEach, describe, expect, it, vi } from 'vitest'

const desktopRoot = resolve(__dirname, '../../..')
const localesDir = resolve(desktopRoot, 'static/locales')
const SUPPORTED_LOCALES = ['de', 'en', 'es', 'fr', 'ja', 'ko', 'pt', 'tr', 'zh-CN', 'zh-TW'] as const

const tempDirs: string[] = []
const makeTempDir = (prefix: string): string => {
  const dir = mkdtempSync(join(tmpdir(), prefix))
  tempDirs.push(dir)
  return dir
}

afterEach(() => {
  for (const dir of tempDirs.splice(0)) {
    rmSync(dir, { recursive: true, force: true })
  }
})

describe('BL-149: Portable images, missing-image repair, and export feedback loop', () => {
  describe('1. First-time image storage guide (3 strategies, preview, collision, remember, Esc cancel)', () => {
    it('builds live preview for assets/global/keep strategies and resolves filename collision', async() => {
      const { buildImagePreview } = await import('@/services/imageInsertionCoordinator')

      const assetsPreview = buildImagePreview({
        strategy: 'assets',
        fileName: 'system-overview.png',
        alt: 'system-overview',
        documentPath: '/Users/demo/docs/guide.md',
        relativeDirName: 'assets',
        globalImageDir: '/Users/demo/InkivaImages',
        sourcePath: '/Users/demo/Downloads/system-overview.png',
        existingFileNames: ['system-overview.png'],
        collisionMode: 'rename'
      })
      expect(assetsPreview.finalFileName).toBe('system-overview-2.png')
      expect(assetsPreview.hasCollision).toBe(true)
      expect(assetsPreview.savedToLabel).toBe('./assets/system-overview-2.png')
      expect(assetsPreview.markdownSnippet).toBe('![system-overview](./assets/system-overview-2.png)')

      const overwritePreview = buildImagePreview({
        strategy: 'assets',
        fileName: 'system-overview.png',
        alt: 'system-overview',
        documentPath: '/Users/demo/docs/guide.md',
        relativeDirName: 'assets',
        globalImageDir: '/Users/demo/InkivaImages',
        sourcePath: '/Users/demo/Downloads/system-overview.png',
        existingFileNames: ['system-overview.png'],
        collisionMode: 'overwrite'
      })
      expect(overwritePreview.finalFileName).toBe('system-overview.png')
      expect(overwritePreview.willOverwrite).toBe(true)

      const globalPreview = buildImagePreview({
        strategy: 'global',
        fileName: 'shot.png',
        alt: 'shot',
        documentPath: '/Users/demo/docs/guide.md',
        relativeDirName: 'assets',
        globalImageDir: '/Users/demo/InkivaImages',
        sourcePath: '/Users/demo/Downloads/shot.png',
        existingFileNames: [],
        collisionMode: 'rename'
      })
      expect(globalPreview.savedToLabel).toBe('/Users/demo/InkivaImages/shot.png')
      expect(globalPreview.markdownSnippet).toBe('![shot](/Users/demo/InkivaImages/shot.png)')

      const keepPreview = buildImagePreview({
        strategy: 'keep',
        fileName: 'orig.png',
        alt: 'orig',
        documentPath: '/Users/demo/docs/guide.md',
        relativeDirName: 'assets',
        globalImageDir: '/Users/demo/InkivaImages',
        sourcePath: '/Users/demo/Photos/orig.png',
        existingFileNames: [],
        collisionMode: 'rename'
      })
      expect(keepPreview.savedToLabel).toBe('/Users/demo/Photos/orig.png')
      expect(keepPreview.markdownSnippet).toBe('![orig](/Users/demo/Photos/orig.png)')
    })

    it('defaults to assets strategy, persists remember choice, and cancels cleanly on Esc/cancel', async() => {
      const { createImageInsertionCoordinator } = await import('@/services/imageInsertionCoordinator')
      const setPref = vi.fn()
      const coordinator = createImageInsertionCoordinator({
        getGuideCompleted: () => false,
        getCurrentStrategy: () => 'assets',
        setPreferences: setPref
      })

      const cancelPromise = coordinator.requestStorageGuide({
        fileName: 'a.png',
        alt: 'a',
        documentPath: '/docs/note.md',
        relativeDirName: 'assets',
        globalImageDir: '/global',
        sourcePath: '/src/a.png',
        existingFileNames: []
      })
      expect(coordinator.state.guideModal.visible).toBe(true)
      expect(coordinator.state.guideModal.selectedStrategy).toBe('assets')
      coordinator.cancelGuideModal()
      expect(await cancelPromise).toBeNull()
      expect(setPref).not.toHaveBeenCalled()

      const confirmPromise = coordinator.requestStorageGuide({
        fileName: 'b.png',
        alt: 'b',
        documentPath: '/docs/note.md',
        relativeDirName: 'assets',
        globalImageDir: '/global',
        sourcePath: '/src/b.png',
        existingFileNames: []
      })
      coordinator.state.guideModal.rememberChoice = true
      coordinator.state.guideModal.selectedStrategy = 'assets'
      coordinator.confirmGuideModal()
      const choice = await confirmPromise
      expect(choice?.strategy).toBe('assets')
      expect(choice?.remember).toBe(true)
      expect(setPref).toHaveBeenCalledWith(expect.objectContaining({
        imageStorageGuideCompleted: true,
        imageInsertAction: 'folder',
        imagePreferRelativeDirectory: true
      }))
    })
  })

  describe('2. Undo delete safety iron law (never delete original, overwritten, symlink, or multi-referenced files)', () => {
    it('tracks only newly created copies and blocks undo deletion when still referenced', async() => {
      const { SessionCreatedAssetRegistry } = await import('@/services/sessionCreatedAssets')
      const registry = new SessionCreatedAssetRegistry()

      registry.registerCreatedAsset({
        filePath: '/docs/assets/created.png',
        allowedRootDir: '/docs/assets',
        tabId: 'tab-1',
        markdownSrc: './assets/created.png'
      })

      // Unregistered original / overwritten file must never be eligible for deletion
      expect(registry.canSafelyDelete('/photos/original.png', 'no refs', '/docs/note.md')).toEqual({
        allowed: false,
        reason: 'not-created-by-session'
      })

      // Registered file still referenced in markdown must NOT be deleted
      expect(registry.canSafelyDelete(
        '/docs/assets/created.png',
        '![a](./assets/created.png)\n![b](./assets/created.png)',
        '/docs/note.md'
      )).toEqual({
        allowed: false,
        reason: 'still-referenced'
      })

      // Once all references are removed, undo deletion is allowed
      expect(registry.canSafelyDelete(
        '/docs/assets/created.png',
        'Plain text only',
        '/docs/note.md'
      )).toEqual({
        allowed: true
      })
    })

    it('main process deleteCreatedCopy rejects symlinks, traversal paths, and multi-referenced files', async() => {
      const { deleteCreatedAssetCopy } = await import('../../../src/main/ipc/imageAssets')
      const root = makeTempDir('bl149-safe-del-')
      const assetsDir = join(root, 'assets')
      const outsideDir = join(root, 'outside')
      mkdirSync(assetsDir, { recursive: true })
      mkdirSync(outsideDir, { recursive: true })

      const realAsset = join(assetsDir, 'copy.png')
      const outsideSecret = join(outsideDir, 'original.png')
      const symlinkInAssets = join(assetsDir, 'link.png')
      writeFileSync(realAsset, 'png-bytes')
      writeFileSync(outsideSecret, 'user-original')
      symlinkSync(outsideSecret, symlinkInAssets)

      // Reject when not createdByInkiva
      const notCreated = await deleteCreatedAssetCopy({
        filePath: realAsset,
        allowedRootDir: assetsDir,
        createdByInkiva: false,
        otherReferenceCount: 0
      })
      expect(notCreated.deleted).toBe(false)
      expect(existsSync(realAsset)).toBe(true)

      // Reject symlink
      const symRes = await deleteCreatedAssetCopy({
        filePath: symlinkInAssets,
        allowedRootDir: assetsDir,
        createdByInkiva: true,
        otherReferenceCount: 0
      })
      expect(symRes.deleted).toBe(false)
      expect(existsSync(outsideSecret)).toBe(true)

      // Reject path outside allowedRootDir
      const outsideRes = await deleteCreatedAssetCopy({
        filePath: outsideSecret,
        allowedRootDir: assetsDir,
        createdByInkiva: true,
        otherReferenceCount: 0
      })
      expect(outsideRes.deleted).toBe(false)
      expect(existsSync(outsideSecret)).toBe(true)

      // Reject when other references exist
      const refRes = await deleteCreatedAssetCopy({
        filePath: realAsset,
        allowedRootDir: assetsDir,
        createdByInkiva: true,
        otherReferenceCount: 1
      })
      expect(refRes.deleted).toBe(false)
      expect(existsSync(realAsset)).toBe(true)

      // Allow safe deletion of genuine created copy with zero remaining references
      const okRes = await deleteCreatedAssetCopy({
        filePath: realAsset,
        allowedRootDir: assetsDir,
        createdByInkiva: true,
        otherReferenceCount: 0
      })
      expect(okRes.ok).toBe(true)
      expect(okRes.deleted).toBe(true)
      expect(existsSync(realAsset)).toBe(false)
      expect(existsSync(outsideSecret)).toBe(true)
    })
  })

  describe('3. Untitled document temp-images staging, first-save migration, and cleanup', () => {
    it('stages images under temp-images/<tabId>/, migrates on first save, cleans on discard, and prunes only stale orphans', async() => {
      const {
        saveImageToTempDir,
        migrateTempImagesToTarget,
        cleanupTempImagesDir,
        cleanupStaleTempImageDirs
      } = await import('../../../src/main/ipc/imageAssets')

      const userDataDir = makeTempDir('bl149-userdata-')
      const docDir = makeTempDir('bl149-doc-')
      const docPath = join(docDir, 'report.md')
      const sourceImg = join(docDir, 'source-chart.png')
      writeFileSync(sourceImg, Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]))

      // Save to temp
      const saved = await saveImageToTempDir(
        { tabInstanceId: 'tab_untitled_1', srcPath: sourceImg, baseName: 'chart', ext: '.png' },
        { userDataPath: userDataDir, globalImageFolder: join(userDataDir, 'images') }
      )
      expect(saved.ok).toBe(true)
      if (!saved.ok) throw new Error('expected ok')
      expect(saved.filePath).toContain(join('temp-images', 'tab_untitled_1'))
      expect(existsSync(saved.filePath)).toBe(true)

      // Migrate to ./assets on first save
      const migrated = await migrateTempImagesToTarget(
        {
          tabInstanceId: 'tab_untitled_1',
          strategy: 'assets',
          documentPath: docPath,
          relativeDirName: 'assets',
          filePaths: [saved.filePath]
        },
        { userDataPath: userDataDir, globalImageFolder: join(userDataDir, 'images') }
      )
      expect(migrated.ok).toBe(true)
      if (!migrated.ok) throw new Error('expected ok')
      expect(migrated.migrated).toHaveLength(1)
      expect(migrated.migrated[0].markdownSrc).toMatch(/^\.\/assets\/chart.*\.png$/)
      expect(existsSync(migrated.migrated[0].newPath)).toBe(true)
      expect(existsSync(join(userDataDir, 'temp-images', 'tab_untitled_1'))).toBe(false)

      // Discard cleanup
      const discardSaved = await saveImageToTempDir(
        { tabInstanceId: 'tab_discard', srcPath: sourceImg, baseName: 'tmp', ext: '.png' },
        { userDataPath: userDataDir, globalImageFolder: join(userDataDir, 'images') }
      )
      expect(discardSaved.ok).toBe(true)
      const cleaned = await cleanupTempImagesDir(
        { tabInstanceId: 'tab_discard' },
        { userDataPath: userDataDir, globalImageFolder: join(userDataDir, 'images') }
      )
      expect(cleaned.ok).toBe(true)
      expect(existsSync(join(userDataDir, 'temp-images', 'tab_discard'))).toBe(false)

      // Stale orphan cleanup keeps retained draft and fresh dir, removes old orphan
      const tempRoot = join(userDataDir, 'temp-images')
      const retainedDir = join(tempRoot, 'tab_retained')
      const oldOrphanDir = join(tempRoot, 'tab_orphan_old')
      mkdirSync(retainedDir, { recursive: true })
      mkdirSync(oldOrphanDir, { recursive: true })
      const twoDaysAgo = new Date(Date.now() - 48 * 60 * 60 * 1000)
      utimesSync(retainedDir, twoDaysAgo, twoDaysAgo)
      utimesSync(oldOrphanDir, twoDaysAgo, twoDaysAgo)

      const pruneRes = await cleanupStaleTempImageDirs(
        { retainedTabIds: ['tab_retained'], maxAgeMs: 24 * 60 * 60 * 1000 },
        { userDataPath: userDataDir, globalImageFolder: join(userDataDir, 'images') }
      )
      expect(pruneRes.removed).toContain('tab_orphan_old')
      expect(existsSync(retainedDir)).toBe(true)
      expect(existsSync(oldOrphanDir)).toBe(false)
    })

    it('rejects path traversal in tabInstanceId', async() => {
      const { cleanupTempImagesDir } = await import('../../../src/main/ipc/imageAssets')
      const userDataDir = makeTempDir('bl149-trav-')
      const res = await cleanupTempImagesDir(
        { tabInstanceId: '../outside' },
        { userDataPath: userDataDir, globalImageFolder: join(userDataDir, 'images') }
      )
      expect(res.ok).toBe(false)
    })

    it('rejects symlink tabDir on save and blocks cross-tab temp file migration (P3 hardening)', async() => {
      const { saveImageToTempDir, migrateTempImagesToTarget } = await import('../../../src/main/ipc/imageAssets')
      const userDataDir = makeTempDir('bl149-p3-')
      const outsideDir = makeTempDir('bl149-p3-out-')
      const tempRoot = join(userDataDir, 'temp-images')
      mkdirSync(tempRoot, { recursive: true })
      symlinkSync(outsideDir, join(tempRoot, 'tab_sym'))

      const symSave = await saveImageToTempDir(
        { tabInstanceId: 'tab_sym', data: Buffer.from('png'), baseName: 'a', ext: '.png' },
        { userDataPath: userDataDir, globalImageFolder: join(userDataDir, 'images') }
      )
      expect(symSave.ok).toBe(false)

      const srcImg = join(outsideDir, 'pic.png')
      writeFileSync(srcImg, Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]))
      const tabASaved = await saveImageToTempDir(
        { tabInstanceId: 'tab_owner_a', srcPath: srcImg, baseName: 'pic', ext: '.png' },
        { userDataPath: userDataDir, globalImageFolder: join(userDataDir, 'images') }
      )
      expect(tabASaved.ok).toBe(true)
      if (!tabASaved.ok) throw new Error('expected ok')

      const crossMig = await migrateTempImagesToTarget(
        {
          tabInstanceId: 'tab_other_b',
          strategy: 'assets',
          documentPath: join(outsideDir, 'doc.md'),
          relativeDirName: 'assets',
          filePaths: [tabASaved.filePath]
        },
        { userDataPath: userDataDir, globalImageFolder: join(userDataDir, 'images') }
      )
      expect(crossMig.ok).toBe(false)
      expect(crossMig.migrated).toHaveLength(0)
    })
  })

  describe('Round 2 P1 regressions: undo fresh-markdown/cross-tab check and preview-matched file persistence', () => {
    it('reads updated markdown AFTER undo runs and blocks deletion if another open tab references the copy', async() => {
      const { createImageInsertionCoordinator } = await import('@/services/imageInsertionCoordinator')
      const deleteCreatedCopy = vi.fn().mockResolvedValue({ ok: true, deleted: true })
      const prevImageAssets = (window as unknown as { imageAssets?: unknown }).imageAssets
      ;(window as unknown as { imageAssets?: unknown }).imageAssets = { deleteCreatedCopy }

      try {
        const coordinator = createImageInsertionCoordinator()
        const filePath = '/docs/assets/fresh.png'
        const allowedRootDir = '/docs/assets'
        const markdownSrc = './assets/fresh.png'

        coordinator.createdAssets.registerCreatedAsset({
          filePath,
          allowedRootDir,
          tabId: 'tab-1',
          markdownSrc
        })

        // Case A: undo removes the only reference AFTER cb() executes -> must delete!
        let liveMarkdown = '![fresh](./assets/fresh.png)'
        coordinator.showUndoToast(
          {
            savedLabel: markdownSrc,
            filePath,
            allowedRootDir,
            markdownSrc,
            tabId: 'tab-1',
            createdNewCopy: true
          },
          () => {
            // Simulate async/deferred editor undo mutating liveMarkdown
            liveMarkdown = 'Text only after undo'
          }
        )
        const deletedA = await coordinator.triggerUndoLastInsertion({
          getCurrentMarkdown: () => liveMarkdown,
          getDocumentPath: () => '/docs/note.md',
          getOtherDocs: () => []
        })
        expect(deletedA).toBe(true)
        expect(deleteCreatedCopy).toHaveBeenCalledTimes(1)
        expect(deleteCreatedCopy).toHaveBeenCalledWith({
          filePath,
          allowedRootDir,
          createdByInkiva: true,
          otherReferenceCount: 0
        })

        // Case B: current tab undo removes reference, BUT another open tab still references it -> must NOT delete!
        deleteCreatedCopy.mockClear()
        coordinator.createdAssets.registerCreatedAsset({
          filePath,
          allowedRootDir,
          tabId: 'tab-1',
          markdownSrc
        })
        liveMarkdown = '![fresh](./assets/fresh.png)'
        coordinator.showUndoToast(
          {
            savedLabel: markdownSrc,
            filePath,
            allowedRootDir,
            markdownSrc,
            tabId: 'tab-1',
            createdNewCopy: true
          },
          () => {
            liveMarkdown = ''
          }
        )
        const deletedB = await coordinator.triggerUndoLastInsertion({
          getCurrentMarkdown: () => liveMarkdown,
          getDocumentPath: () => '/docs/note.md',
          getOtherDocs: () => [{ markdown: 'See ![again](./assets/fresh.png)', documentPath: '/docs/other.md' }]
        })
        expect(deletedB).toBe(false)
        expect(deleteCreatedCopy).not.toHaveBeenCalled()
      } finally {
        ;(window as unknown as { imageAssets?: unknown }).imageAssets = prevImageAssets
      }
    })

    it('persists guided assets image using exact previewed filename and collision mode (never random UUID)', async() => {
      const { persistGuidedLocalImage, buildImagePreview } = await import('@/services/imageInsertionCoordinator')
      const copyMatchedImage = vi.fn().mockResolvedValue({
        ok: true,
        filePath: '/docs/assets/photo-2.png',
        fileName: 'photo-2.png',
        markdownSrc: './assets/photo-2.png',
        allowedRootDir: '/docs/assets',
        createdNewCopy: true
      })
      const saveImageUnique = vi.fn().mockResolvedValue({
        filePath: '/docs/assets/clip-2.png',
        fileName: 'clip-2.png'
      })
      const writeFile = vi.fn().mockResolvedValue(undefined)
      const ensureDir = vi.fn().mockResolvedValue(undefined)

      const preview = buildImagePreview({
        strategy: 'assets',
        fileName: 'photo.png',
        alt: 'photo',
        documentPath: '/docs/guide.md',
        relativeDirName: 'assets',
        globalImageDir: '/global',
        sourcePath: '/downloads/photo.png',
        existingFileNames: ['photo.png'],
        collisionMode: 'rename'
      })

      const pathRes = await persistGuidedLocalImage({
        strategy: 'assets',
        collisionMode: 'rename',
        finalFileName: preview.finalFileName,
        preparedImage: '/downloads/photo.png',
        documentPath: '/docs/guide.md',
        targetDir: '/docs/assets',
        relativeDirName: 'assets',
        deps: { copyMatchedImage, saveImageUnique, writeFile, ensureDir }
      })
      expect(pathRes.markdownSrc).toBe(preview.markdownSrc)
      expect(pathRes.createdNewCopy).toBe(true)
      expect(copyMatchedImage).toHaveBeenCalledWith({
        srcPath: '/downloads/photo.png',
        documentPath: '/docs/guide.md',
        relativeDirName: 'assets',
        overwrite: false
      })

      // Overwrite mode must return createdNewCopy: false so undo never deletes the existing file
      copyMatchedImage.mockResolvedValueOnce({
        ok: true,
        filePath: '/docs/assets/photo.png',
        fileName: 'photo.png',
        markdownSrc: './assets/photo.png',
        allowedRootDir: '/docs/assets',
        createdNewCopy: false
      })
      const overwriteRes = await persistGuidedLocalImage({
        strategy: 'assets',
        collisionMode: 'overwrite',
        finalFileName: 'photo.png',
        preparedImage: '/downloads/photo.png',
        documentPath: '/docs/guide.md',
        targetDir: '/docs/assets',
        relativeDirName: 'assets',
        deps: { copyMatchedImage, saveImageUnique, writeFile, ensureDir }
      })
      expect(overwriteRes.markdownSrc).toBe('./assets/photo.png')
      expect(overwriteRes.createdNewCopy).toBe(false)
      expect(copyMatchedImage).toHaveBeenLastCalledWith(expect.objectContaining({ overwrite: true }))

      // Binary File input in rename mode must use deterministic baseName (clip), NOT random UUID
      const binaryFile = new File([new Uint8Array([1, 2, 3])], 'clip.png', { type: 'image/png' })
      const fileRes = await persistGuidedLocalImage({
        strategy: 'assets',
        collisionMode: 'rename',
        finalFileName: 'clip-2.png',
        preparedImage: binaryFile,
        documentPath: '/docs/guide.md',
        targetDir: '/docs/assets',
        relativeDirName: 'assets',
        deps: { copyMatchedImage, saveImageUnique, writeFile, ensureDir }
      })
      expect(saveImageUnique).toHaveBeenCalledWith(expect.objectContaining({
        outputDir: '/docs/assets',
        baseName: 'clip-2',
        ext: '.png'
      }))
      expect(fileRes.markdownSrc).toBe('./assets/clip-2.png')
    })
  })

  describe('4. Missing-image repair cards, remote-image exclusion, and batch folder matching', () => {
    it('classifies only local missing images and never flags http(s) or data URLs as missing', async() => {
      const { detectMissingLocalImages } = await import('@/services/imageInsertionCoordinator')
      const md = [
        '![Remote](https://example.com/photo.png)',
        '![Inline](data:image/png;base64,iVBORw0KGgo=)',
        '![Exists](./assets/ok.png)',
        '![Missing](./assets/arch.png)',
        '![Old](/Users/old/Desktop/fig1.png)'
      ].join('\n\n')

      const missing = await detectMissingLocalImages(
        md,
        '/Users/demo/docs/spec.md',
        async(candidatePath) => candidatePath.endsWith('/assets/ok.png')
      )
      expect(missing.map((m) => m.rawSrc)).toEqual([
        './assets/arch.png',
        '/Users/old/Desktop/fig1.png'
      ])
    })

    it('scans a folder to match missing filenames and rewrites markdown paths cleanly', async() => {
      const { scanFolderForMissingImages } = await import('../../../src/main/ipc/imageAssets')
      const { applyBatchImageFixes } = await import('@/services/imageInsertionCoordinator')
      const root = makeTempDir('bl149-batch-')
      const backupDir = join(root, 'backup')
      mkdirSync(backupDir, { recursive: true })
      writeFileSync(join(backupDir, 'arch.png'), 'png')

      const res = await scanFolderForMissingImages({
        folderPath: backupDir,
        missingItems: [
          { rawSrc: './assets/arch.png', fileName: 'arch.png' },
          { rawSrc: './assets/missing-2.png', fileName: 'missing-2.png' }
        ],
        documentPath: join(root, 'doc.md'),
        copyToAssets: true,
        relativeDirName: 'assets'
      })
      expect(res.ok).toBe(true)
      expect(res.matches).toEqual([
        expect.objectContaining({
          rawSrc: './assets/arch.png',
          fileName: 'arch.png',
          status: 'found',
          newMarkdownSrc: './assets/arch.png'
        }),
        expect.objectContaining({
          rawSrc: './assets/missing-2.png',
          fileName: 'missing-2.png',
          status: 'not-found'
        })
      ])

      const updatedMd = applyBatchImageFixes(
        '![A](./old/arch.png)\n![B](./old/missing-2.png)',
        [{ rawSrc: './old/arch.png', newSrc: './assets/arch.png' }]
      )
      expect(updatedMd).toBe('![A](./assets/arch.png)\n![B](./old/missing-2.png)')
    })

    it('renders compact missing-image card CSS (no 104px min-height bloat) keeping all repair controls', async() => {
      const { getImageToolsStyleText } = await import('@/editor/inkivayaImageOverlays')
      const css = getImageToolsStyleText()
      const cardRule = css.match(/\.img-missing-card\s*\{[^}]*\}/)?.[0] ?? ''
      expect(cardRule).toContain('min-height: 0')
      expect(cardRule).not.toContain('min-height: 104px')
      expect(css).toContain('.img-missing-card__head')
      expect(css).toContain('.img-missing-card__subrow')
    })
  })

  describe('5. Export preflight missing-image guard, success/failure feedback, and 10-locale keys', () => {
    it('intercepts export when missing images exist, allows continue, and supports openFile/retry', async() => {
      const { createDocumentExportController } = await import('@/services/documentExport')
      const runExport = vi.fn().mockResolvedValue({
        ok: true,
        filePath: '/Users/demo/out/report.pdf'
      })
      const openPath = vi.fn().mockResolvedValue('')
      const onLocateFirstMissing = vi.fn()

      const controller = createDocumentExportController({
        getCurrentFile: () => ({
          id: 'tab-1',
          pathname: '/Users/demo/docs/report.md',
          filename: 'report.md',
          markdown: '![Broken](./assets/missing.png)'
        }),
        readLatestMarkdown: (_tabId, fallback) => fallback,
        flushActiveEditor: vi.fn(),
        runExport,
        checkPandoc: vi.fn().mockResolvedValue({ available: true }),
        showItemInFolder: vi.fn(),
        openPath,
        openExternal: vi.fn(),
        writeClipboard: vi.fn(),
        checkMissingImages: async() => [
          {
            rawSrc: './assets/missing.png',
            fileName: 'missing.png',
            alt: 'Broken'
          }
        ],
        onLocateFirstMissing
      })

      await controller.exportDocument('docx')
      expect(runExport).not.toHaveBeenCalled()
      expect(controller.state.preflightModal.visible).toBe(true)
      expect(controller.state.preflightModal.missingImages).toHaveLength(1)

      controller.fixMissingBeforeExport()
      expect(controller.state.preflightModal.visible).toBe(false)
      expect(onLocateFirstMissing).toHaveBeenCalledTimes(1)

      await controller.exportDocument('docx')
      expect(controller.state.preflightModal.visible).toBe(true)
      await controller.continueExportIgnoringMissing()
      expect(runExport).toHaveBeenCalledTimes(1)
      expect(controller.state.toast?.kind).toBe('success')

      await controller.openExportedFile()
      expect(openPath).toHaveBeenCalledWith('/Users/demo/out/report.pdf')

      // Failure retry path
      runExport.mockResolvedValueOnce({
        ok: false,
        errorCode: 'permission',
        message: 'EACCES'
      })
      await controller.exportDocument('docx', { skipMissingCheck: true })
      expect(controller.state.failureModal.visible).toBe(true)

      runExport.mockResolvedValueOnce({
        ok: true,
        filePath: '/Users/demo/out/report-retry.pdf'
      })
      await controller.retryExport()
      expect(controller.state.failureModal.visible).toBe(false)
      expect(controller.state.toast?.filePath).toBe('/Users/demo/out/report-retry.pdf')
    })

    it('ships aligned imageGuide, missingImage, and exportFeedback keys across all 10 locales without internal codes', () => {
      const codeLeakRe = /\b(?:B1|B6|A4-\d+|BL-\d+|TD-\d+)\b/
      const readLocale = (name: string) =>
        JSON.parse(readFileSync(resolve(localesDir, `${name}.json`), 'utf8')) as Record<string, unknown>
      const en = readLocale('en')
      for (const ns of ['imageGuide', 'missingImage', 'exportFeedback']) {
        expect(en[ns], `en.json missing ${ns}`).toBeTruthy()
      }
      for (const loc of SUPPORTED_LOCALES) {
        const data = readLocale(loc)
        for (const ns of ['imageGuide', 'missingImage', 'exportFeedback']) {
          expect(data[ns], `${loc}.json missing ${ns}`).toBeTruthy()
          const serialized = JSON.stringify(data[ns])
          expect(serialized, `${loc}.json ${ns} contains internal code`).not.toMatch(codeLeakRe)
        }
      }
    })
  })
})
