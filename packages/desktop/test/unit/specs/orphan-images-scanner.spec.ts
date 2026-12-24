import { existsSync, mkdirSync, mkdtempSync, rmSync, symlinkSync, writeFileSync } from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { afterEach, describe, expect, it, vi } from 'vitest'

const makeTempDir = (): string =>
  mkdtempSync(path.join(os.tmpdir(), 'inkiva-m5a-test-'))

describe('M5a Fail-Closed Asset Reference Scanner & OrphanImageService (BL-020)', () => {
  const tempDirs: string[] = []

  const trackDir = (): string => {
    const dir = makeTempDir()
    tempDirs.push(dir)
    return dir
  }

  afterEach(() => {
    for (const dir of tempDirs.splice(0)) {
      try {
        rmSync(dir, { recursive: true, force: true })
      } catch {
        // Best-effort temp cleanup
      }
    }
  })

  it('extracts inline, reference-style, HTML img/source src/srcset, and frontmatter image refs while ignoring code blocks', async() => {
    const mod = await import('main_renderer/orphanImages/assetReferenceScanner')
    const md = [
      '---',
      'cover: ./guide.assets/fm-cover.png',
      'gallery:',
      '  - "./guide.assets/fm-gallery.webp"',
      '---',
      '',
      '# Title',
      '',
      'Inline: ![alt](./guide.assets/inline%20photo.png?width=400#center)',
      'Ref: ![diag][arch-ref]',
      'HTML: <img src="./guide.assets/html-img.jpg" alt="x"> <picture><source srcset="./guide.assets/src-1x.png 1x, ./guide.assets/src-2x.png 2x"></picture>',
      '',
      '```markdown',
      '![ignored-in-fence](./guide.assets/code-fence.png)',
      '<img src="./guide.assets/code-fence-html.png">',
      '```',
      '',
      'Inline code `![ignored](./guide.assets/inline-code.png)` is ignored.',
      '',
      '[arch-ref]: ./guide.assets/ref-target.svg "Architecture"'
    ].join('\n')

    const extracted = mod.extractMarkdownAssetReferences(md)
    expect(extracted.staticDestinations).toEqual(
      expect.arrayContaining([
        './guide.assets/fm-cover.png',
        './guide.assets/fm-gallery.webp',
        './guide.assets/inline%20photo.png?width=400#center',
        './guide.assets/ref-target.svg',
        './guide.assets/html-img.jpg',
        './guide.assets/src-1x.png',
        './guide.assets/src-2x.png'
      ])
    )
    expect(extracted.staticDestinations).not.toContain('./guide.assets/code-fence.png')
    expect(extracted.staticDestinations).not.toContain('./guide.assets/code-fence-html.png')
    expect(extracted.staticDestinations).not.toContain('./guide.assets/inline-code.png')
  })

  it('protects images referenced via URI encoding, NFC unicode, case-aliases, dirty cross-window buffers, or symlinks (CE-04)', async() => {
    const { OrphanImageService } = await import('main_renderer/orphanImages/orphanImageService')
    const root = trackDir()
    const docA = path.join(root, 'guide.md')
    const docB = path.join(root, 'other.md')
    const assetsDir = path.join(root, 'guide.assets')
    mkdirSync(assetsDir, { recursive: true })

    // NFC vs NFD accented filename + percent-encoded space
    const usedInline = path.join(assetsDir, 'caf\u00e9 shot.png')
    const usedDirtyOtherWin = path.join(assetsDir, 'draft-dirty.png')
    const usedBySymlinkTarget = path.join(assetsDir, 'shared-real.png')
    const orphanImg = path.join(assetsDir, 'unused-old.png')
    const bytes = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a])
    writeFileSync(usedInline, bytes)
    writeFileSync(usedDirtyOtherWin, bytes)
    writeFileSync(usedBySymlinkTarget, bytes)
    writeFileSync(orphanImg, bytes)

    // docA references NFD URL-encoded filename and alias link
    const nfdEncoded = encodeURI('./guide.assets/cafe\u0301 shot.png')
    writeFileSync(docA, `![cafe](${nfdEncoded})\n`, 'utf8')
    writeFileSync(docB, 'No disk link yet\n', 'utf8')

    let symlinkCreated = false
    const symlinkAlias = path.join(root, 'alias.assets-link.png')
    try {
      symlinkSync(usedBySymlinkTarget, symlinkAlias)
      writeFileSync(docB, '![alias](./alias.assets-link.png)\n', 'utf8')
      symlinkCreated = true
    } catch {
      // Windows Developer Mode may be off; fallback to case-variant relative reference
      writeFileSync(docB, '![case](./GUIDE.ASSETS/SHARED-REAL.PNG)\n', 'utf8')
    }

    const service = new OrphanImageService({
      getOtherWindowOpenTabs: async() => [
        {
          windowId: 2,
          tabId: 'other-tab',
          pathname: docB,
          markdown: `${symlinkCreated ? '![alias](./alias.assets-link.png)' : '![case](./GUIDE.ASSETS/SHARED-REAL.PNG)'}\n![unsaved](./guide.assets/draft-dirty.png)\n`,
          isSaved: false
        }
      ]
    })

    const scan = await service.scan({
      rootPath: root,
      currentFilePath: docA,
      openTabs: []
    })

    expect(scan.mode).toBe('folder')
    expect(scan.checkedDocumentCount).toBe(2)
    expect(scan.dirtyBufferCount).toBe(1)
    expect(scan.orphans.map((o) => o.fileName)).toEqual(['unused-old.png'])
    expect(scan.skippedReferenced.map((s) => s.fileName).sort()).toEqual([
      'caf\u00e9 shot.png',
      'draft-dirty.png',
      'shared-real.png'
    ])
  })

  it('fails closed when any markdown file is unreadable or has a dynamic asset expression', async() => {
    const { OrphanImageService } = await import('main_renderer/orphanImages/orphanImageService')
    const root = trackDir()
    const docA = path.join(root, 'guide.md')
    const brokenMd = path.join(root, 'unreadable.md')
    const assetsDir = path.join(root, 'guide.assets')
    mkdirSync(assetsDir, { recursive: true })

    const img = path.join(assetsDir, 'maybe-used.png')
    writeFileSync(img, Buffer.from([1, 2, 3]))
    writeFileSync(docA, '# Empty\n', 'utf8')
    writeFileSync(brokenMd, '# Secret\n', 'utf8')

    const service = new OrphanImageService({
      readTextFile: async(filePath) => {
        if (path.basename(filePath) === 'unreadable.md') {
          throw Object.assign(new Error('EACCES: permission denied'), { code: 'EACCES' })
        }
        return '# Empty\n'
      }
    })

    const scan = await service.scan({
      rootPath: root,
      currentFilePath: docA
    })

    expect(scan.unreadableFiles.length).toBe(1)
    expect(scan.orphans).toEqual([])
    expect(scan.skippedReferenced[0]).toMatchObject({
      fileName: 'maybe-used.png',
      reason: 'unreadable-document'
    })
  })

  it('re-verifies references before shell.trashItem (TOCTOU guard) and skips trash errors without unlinking', async() => {
    const { OrphanImageService } = await import('main_renderer/orphanImages/orphanImageService')
    const root = trackDir()
    const docA = path.join(root, 'guide.md')
    const docB = path.join(root, 'other.md')
    const assetsDir = path.join(root, 'guide.assets')
    mkdirSync(assetsDir, { recursive: true })

    const newlyReferenced = path.join(assetsDir, 'saved-at-last-second.png')
    const networkLocked = path.join(assetsDir, 'network-share.png')
    const safeOrphan = path.join(assetsDir, 'trash-me.png')
    writeFileSync(newlyReferenced, Buffer.from([1, 2, 3]))
    writeFileSync(networkLocked, Buffer.from([4, 5, 6]))
    writeFileSync(safeOrphan, Buffer.from([7, 8, 9]))
    writeFileSync(docA, '# Guide\n', 'utf8')
    writeFileSync(docB, '# Other\n', 'utf8')

    const trashedCalls: string[] = []
    const service = new OrphanImageService({
      trashItem: async(filePath) => {
        if (path.basename(filePath) === 'network-share.png') {
          throw new Error('Trash not supported on network volume')
        }
        trashedCalls.push(filePath)
      }
    })

    const scan = await service.scan({ rootPath: root, currentFilePath: docA })
    expect(scan.orphans.map((o) => o.fileName).sort()).toEqual([
      'network-share.png',
      'saved-at-last-second.png',
      'trash-me.png'
    ])

    // Simulate user editing docB in another buffer before confirming "Move to Trash"
    writeFileSync(docB, '![added](./guide.assets/saved-at-last-second.png)\n', 'utf8')

    const trashRes = await service.trash({
      rootPath: root,
      currentFilePath: docA,
      filePaths: [newlyReferenced, networkLocked, safeOrphan]
    })

    expect(trashedCalls).toEqual([safeOrphan])
    expect(trashRes.trashedCount).toBe(1)
    expect(trashRes.skippedCount).toBe(1)
    expect(trashRes.failedCount).toBe(1)

    // Crucial: networkLocked must STILL exist on disk (no fs.unlink fallback!)
    expect(existsSync(newlyReferenced)).toBe(true)
    expect(existsSync(networkLocked)).toBe(true)

    const toctouOutcome = trashRes.outcomes.find((o) => o.fileName === 'saved-at-last-second.png')
    expect(toctouOutcome).toMatchObject({ status: 'skipped-newly-referenced' })
    const failedOutcome = trashRes.outcomes.find((o) => o.fileName === 'network-share.png')
    expect(failedOutcome).toMatchObject({ status: 'failed-skipped' })
    expect(vi.isMockFunction(vi.fn())).toBe(true)
  })

  it('handles single-file mode (no folder open) and 0-orphan empty state cleanly', async() => {
    const { OrphanImageService } = await import('main_renderer/orphanImages/orphanImageService')
    const root = trackDir()
    const docA = path.join(root, 'guide.md')
    const assetsDir = path.join(root, 'guide.assets')
    mkdirSync(assetsDir, { recursive: true })
    writeFileSync(docA, '![used](./guide.assets/used.png)\n', 'utf8')
    writeFileSync(path.join(assetsDir, 'used.png'), Buffer.from([1]))

    const service = new OrphanImageService()
    const emptySingleScan = await service.scan({
      rootPath: null,
      currentFilePath: docA
    })

    expect(emptySingleScan.mode).toBe('single-file')
    expect(emptySingleScan.checkedDocumentCount).toBe(1)
    expect(emptySingleScan.orphans).toEqual([])
    expect(emptySingleScan.skippedReferenced.map((s) => s.fileName)).toEqual(['used.png'])

    // Folder mode with no active file tab yet still scans workspace assets & .md docs
    const assetsSubdir = path.join(root, 'assets')
    mkdirSync(assetsSubdir, { recursive: true })
    writeFileSync(docA, '![used](./assets/kept.png)\n', 'utf8')
    writeFileSync(path.join(assetsSubdir, 'kept.png'), Buffer.from([1]))
    writeFileSync(path.join(assetsSubdir, 'stale.png'), Buffer.from([2]))

    const folderOnlyScan = await service.scan({
      rootPath: root,
      currentFilePath: null,
      imageRelativeDirectoryName: 'assets',
      imageRelativeDirectoryBase: 'folder'
    })
    expect(folderOnlyScan.mode).toBe('folder')
    expect(folderOnlyScan.documentPath).toBeNull()
    expect(folderOnlyScan.orphans.map((o) => o.fileName)).toEqual(['stale.png'])
    expect(folderOnlyScan.skippedReferenced.map((s) => s.fileName)).toEqual(['kept.png'])
  })

  it('P1-328-01: pulls dirty tabs from other windows in single-file mode and fails closed if any window preflight fails', async() => {
    const { OrphanImageService } = await import('main_renderer/orphanImages/orphanImageService')
    const root = trackDir()
    const docA = path.join(root, 'guide.md')
    const assetsDir = path.join(root, 'guide.assets')
    mkdirSync(assetsDir, { recursive: true })
    writeFileSync(docA, '# Guide saved clean\n', 'utf8')
    writeFileSync(path.join(assetsDir, 'other-win-dirty.png'), Buffer.from([1]))

    const singleFileWithOtherWin = new OrphanImageService({
      getOtherWindowOpenTabs: async() => [
        {
          windowId: 2,
          tabId: 'tab-2',
          pathname: docA,
          markdown: '![other](./guide.assets/other-win-dirty.png)\n',
          isSaved: false
        }
      ]
    })

    const singleRes = await singleFileWithOtherWin.scan({
      rootPath: null,
      currentFilePath: docA,
      openTabs: [{ windowId: 1, tabId: 'tab-1', pathname: docA, markdown: '# Guide saved clean\n', isSaved: true }]
    })
    expect(singleRes.mode).toBe('single-file')
    expect(singleRes.orphans).toEqual([])
    expect(singleRes.skippedReferenced.map((s) => s.fileName)).toEqual(['other-win-dirty.png'])

    const failingOtherWin = new OrphanImageService({
      getOtherWindowOpenTabs: async() => {
        throw new Error('preflight request timed out for window 9')
      }
    })
    const failRes = await failingOtherWin.scan({
      rootPath: null,
      currentFilePath: docA
    })
    expect(failRes.unreadableFiles.length).toBeGreaterThan(0)
    expect(failRes.orphans).toEqual([])
    expect(failRes.skippedReferenced[0]).toMatchObject({
      fileName: 'other-win-dirty.png',
      reason: 'unreadable-document'
    })

    const { collectOtherWindowOpenTabs } = await import(
      'main_renderer/orphanImages/orphanImageService'
    )
    const collected = await collectOtherWindowOpenTabs(
      [
        { id: 10, win: { browserWindow: { isDestroyed: () => false, webContents: { id: 10 } } } },
        { id: 11, win: { browserWindow: { isDestroyed: () => false, webContents: { id: 11 } } } }
      ],
      async(bw) => {
        if (bw.webContents.id === 11) {
          throw new Error('Request timeout')
        }
        return [{ id: 't1', pathname: docA, markdown: '# Clean\n' }]
      }
    )
    expect(collected.unreadableSources).toEqual(['editor-window:11'])
    expect(collected.tabs.length).toBe(1)

    const partialErrorService = new OrphanImageService({
      getOtherWindowOpenTabs: async() => collected
    })
    const partialRes = await partialErrorService.scan({
      rootPath: null,
      currentFilePath: docA
    })
    expect(partialRes.unreadableFiles).toContain('editor-window:11')
    expect(partialRes.orphans).toEqual([])
  })

  it('P1-328-02: fails closed when subdirectory readdir fails (EACCES) or scan limits truncate enumeration', async() => {
    const { readdir } = await import('node:fs/promises')
    const { OrphanImageService } = await import('main_renderer/orphanImages/orphanImageService')
    const root = trackDir()
    const docA = path.join(root, 'guide.md')
    const restrictedSub = path.join(root, 'restricted-notes')
    const subB = path.join(root, 'sub-b')
    const assetsDir = path.join(root, 'guide.assets')
    mkdirSync(restrictedSub, { recursive: true })
    mkdirSync(subB, { recursive: true })
    mkdirSync(assetsDir, { recursive: true })
    writeFileSync(docA, '# Guide\n', 'utf8')
    writeFileSync(path.join(subB, 'extra.md'), '# Extra\n', 'utf8')
    writeFileSync(path.join(assetsDir, 'maybe-referenced.png'), Buffer.from([1]))

    const eaccesService = new OrphanImageService({
      readDirectory: (async(targetDir: string, opts?: unknown) => {
        if (path.resolve(targetDir) === path.resolve(restrictedSub)) {
          throw Object.assign(new Error('EACCES: permission denied'), { code: 'EACCES' })
        }
        return readdir(targetDir, opts as never)
      }) as never
    })

    const eaccesRes = await eaccesService.scan({
      rootPath: root,
      currentFilePath: docA
    })
    expect(eaccesRes.unreadableFiles.length).toBeGreaterThan(0)
    expect(eaccesRes.orphans).toEqual([])
    expect(eaccesRes.skippedReferenced[0]).toMatchObject({
      fileName: 'maybe-referenced.png',
      reason: 'unreadable-document'
    })

    const truncatedService = new OrphanImageService({
      maxScanDirectories: 1,
      maxScanMarkdownFiles: 1
    })
    const truncatedRes = await truncatedService.scan({
      rootPath: root,
      currentFilePath: docA
    })
    expect(truncatedRes.unreadableFiles.length).toBeGreaterThan(0)
    expect(truncatedRes.orphans).toEqual([])
  })

  it('UI-P1-328-01 & UI-P2-328-01/02: OrphanImagesDialog enforces modal z-index, contrast-safe danger button, and focus rings', async() => {
    const { readFileSync } = await import('node:fs')
    const dialogSrc = readFileSync(
      path.resolve(
        __dirname,
        '../../../src/renderer/src/components/orphanImages/OrphanImagesDialog.vue'
      ),
      'utf8'
    )
    expect(dialogSrc).toContain('z-index: var(--z-modal)')
    expect(dialogSrc).not.toContain('z-index: 120;')
    expect(dialogSrc).toContain('#C81E1E')
    expect(dialogSrc).toContain('#B91C1C')
    expect(dialogSrc).toMatch(/\.orphan-close-btn:focus-visible[\s\S]*box-shadow:\s*var\(--focus-ring\)/)
    expect(dialogSrc).toMatch(/\.orphan-btn:focus-visible[\s\S]*box-shadow:\s*var\(--focus-ring\)/)
    expect(dialogSrc).toMatch(/\.orphan-skipped-summary:focus-visible[\s\S]*box-shadow:\s*var\(--focus-ring\)/)
  })

  it('R5-3-4: replaces filename placeholder literally when document stem contains $ replacement tokens', async() => {
    const { OrphanImageService } = await import('main_renderer/orphanImages/orphanImageService')
    const root = trackDir()
    const docStem = 'price-$$-&-$&'
    const docPath = path.join(root, `${docStem}.md`)
    const assetsDir = path.join(root, `${docStem}.assets`)
    const templateName = 'assets-$' + '{filename}'
    mkdirSync(assetsDir, { recursive: true })
    writeFileSync(docPath, '# Pricing\n', 'utf8')
    writeFileSync(path.join(assetsDir, 'unused.png'), Buffer.from([0x89, 0x50, 0x4e, 0x47]))

    const literalDir = path.join(root, `assets-${docStem}`)
    mkdirSync(literalDir, { recursive: true })
    writeFileSync(path.join(literalDir, 'literal.png'), Buffer.from([0x89, 0x50, 0x4e, 0x47]))

    const service = new OrphanImageService()
    const res = await service.scan({
      rootPath: root,
      currentFilePath: docPath,
      imageRelativeDirectoryName: templateName
    })
    expect(res.mode).toBe('folder')
    expect(res.scannedDirectories).toContain(`./assets-${docStem}/`)
    expect(res.orphans.map((o) => o.fileName)).toContain('literal.png')
  })
})
