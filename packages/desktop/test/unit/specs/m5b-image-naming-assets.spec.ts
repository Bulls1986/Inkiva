import { existsSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, writeFileSync } from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { createPinia, setActivePinia } from 'pinia'

const desktopRoot = path.resolve(__dirname, '../../..')
const readDesktop = (rel: string): string => readFileSync(path.join(desktopRoot, rel), 'utf8')

describe('M5b: Paste image naming rules & .assets rename linkage guard (BL-020 / BL-004b)', () => {
  const tempDirs: string[] = []

  const trackDir = (): string => {
    const dir = mkdtempSync(path.join(os.tmpdir(), 'inkiva-m5b-test-'))
    tempDirs.push(dir)
    return dir
  }

  afterEach(() => {
    for (const dir of tempDirs.splice(0)) {
      try {
        rmSync(dir, { recursive: true, force: true })
      } catch {
        // Best-effort cleanup
      }
    }
  })

  it('sanitizes templates, traversal inputs, Windows reserved names, and illegal characters (fuzz)', async() => {
    const namingMod = await import('@shared/imageNaming')
    const fixedDate = new Date(2026, 11, 7, 15, 30, 45)

    // Presets: timestamp & filename-timestamp
    const tsName = namingMod.buildFormattedImageFilename({
      template: namingMod.DEFAULT_IMAGE_NAMING_TEMPLATE,
      docFilename: 'architecture-guide.md',
      date: fixedDate,
      ext: '.png'
    })
    expect(tsName.fileName).toBe('image-20261207-153045.png')

    const fnName = namingMod.buildFormattedImageFilename({
      template: namingMod.FILENAME_IMAGE_NAMING_TEMPLATE,
      docFilename: 'release-guide.md',
      date: fixedDate,
      ext: '.webp'
    })
    expect(fnName.fileName).toBe('release-guide-20261207-153045.webp')

    // Fuzz malicious path traversal, illegal chars & Windows reserved device names
    const fuzzInputs = [
      '../../../etc/passwd',
      '..\\..\\Windows\\System32\\CON',
      'CON',
      'PRN',
      'AUX',
      'NUL',
      'COM1',
      'LPT9',
      'bad<name>:with*"pipe?|chars\x00\n',
      'trailing.dots...   ',
      '...',
      ''
    ]
    for (const raw of fuzzInputs) {
      const built = namingMod.buildFormattedImageFilename({
        template: namingMod.IMAGE_NAMING_TOKENS.filename,
        customName: raw,
        docFilename: raw || 'guide.md',
        date: fixedDate,
        hash8: 'a4f9c21e',
        ext: '.png'
      })
      expect(built.fileName).not.toContain('..')
      expect(built.fileName).not.toContain('/')
      expect(built.fileName).not.toContain('\\')
      expect(built.fileName).toMatch(/\.png$/)
      expect(path.basename(built.fileName)).toBe(built.fileName)
      expect(built.sanitizedBase).not.toMatch(/^(?:CON|PRN|AUX|NUL|COM[1-9]|LPT[1-9])$/i)
      expect(built.sanitizedBase).not.toMatch(/[<>:"/\\|?*]/)
      expect(Array.from(built.sanitizedBase).some((ch) => ch.charCodeAt(0) <= 0x1f)).toBe(false)
    }
  })

  it('writes pasted images exclusively (wx) inside outputDir with -2/-3 collision suffixes & POSIX forward slashes', async() => {
    const fsHelpers = await import('main_renderer/ipc/imageFileOperations')
    const root = trackDir()
    const outDir = path.join(root, 'guide.assets')

    const r1 = await fsHelpers.saveImageUniqueToDir({
      outputDir: outDir,
      baseName: 'shot-20261207',
      ext: '.png',
      data: Uint8Array.from([1, 2, 3])
    })
    const r2 = await fsHelpers.saveImageUniqueToDir({
      outputDir: outDir,
      baseName: 'shot-20261207',
      ext: '.png',
      data: Uint8Array.from([4, 5, 6])
    })
    const r3 = await fsHelpers.saveImageUniqueToDir({
      outputDir: outDir,
      baseName: 'shot-20261207',
      ext: '.png',
      data: Uint8Array.from([7, 8, 9])
    })

    expect(r1.fileName).toBe('shot-20261207.png')
    expect(r2.fileName).toBe('shot-20261207-2.png')
    expect(r3.fileName).toBe('shot-20261207-3.png')
    expect(existsSync(r1.filePath)).toBe(true)
    expect(existsSync(r2.filePath)).toBe(true)
    expect(existsSync(r3.filePath)).toBe(true)

    // Path traversal attempt must still stay strictly bounded inside outDir
    const safeEscaped = await fsHelpers.saveImageUniqueToDir({
      outputDir: outDir,
      baseName: '../../outside-escape',
      ext: '.png',
      data: Uint8Array.from([9, 9])
    })
    expect(realpathSync(path.dirname(path.resolve(safeEscaped.filePath)))).toBe(
      realpathSync(path.resolve(outDir))
    )
    expect(safeEscaped.fileName).not.toContain('..')
  })

  it('CE-05 exclusive .assets rename: renames directory BEFORE .md, updates relative paths, and aborts zero-change on directory rename failure', async() => {
    const { AssetsRenameService } = await import('main_renderer/assetsRename/assetsRenameService')
    const root = trackDir()
    const docBefore = path.join(root, 'guide.md')
    const docAfter = path.join(root, 'release-guide.md')
    const assetsBefore = path.join(root, 'guide.assets')
    const assetsAfter = path.join(root, 'release-guide.assets')
    mkdirSync(assetsBefore, { recursive: true })
    writeFileSync(path.join(assetsBefore, 'shot.png'), Buffer.from([1, 2]))
    writeFileSync(
      docBefore,
      [
        '---',
        'cover: ./guide.assets/shot.png',
        '---',
        '',
        '# Guide',
        '',
        '![shot](./guide.assets/shot.png?w=200#center)',
        '<img src="guide.assets/shot.png" alt="html">'
      ].join('\n'),
      'utf8'
    )

    const inspection = await new AssetsRenameService().inspect({
      fromPath: docBefore,
      toPath: docAfter,
      rootPath: root
    })
    expect(inspection.hasAssetsDir).toBe(true)
    expect(inspection.isShared).toBe(false)
    expect(inspection.imageCount).toBe(1)
    expect(inspection.referenceCountInSourceDoc).toBeGreaterThanOrEqual(2)

    // Simulate locked .assets dir rename failure -> doc & markdown must suffer ZERO changes
    const failOrder: string[] = []
    const failingService = new AssetsRenameService({
      renamePath: async(src, dest) => {
        failOrder.push(`${src}->${dest}`)
        if (src === assetsBefore) {
          throw Object.assign(new Error('EBUSY: resource busy or locked'), { code: 'EBUSY' })
        }
      }
    })
    const failedExec = await failingService.execute({
      fromPath: docBefore,
      toPath: docAfter,
      rootPath: root,
      renameAssetsDir: true
    })
    expect(failedExec.ok).toBe(false)
    expect(existsSync(docBefore)).toBe(true)
    expect(existsSync(assetsBefore)).toBe(true)
    expect(failOrder.length).toBe(1)
    expect(failOrder[0]).toContain('guide.assets')

    // Real execution order check: assetsBefore->assetsAfter strictly before docBefore->docAfter
    const opsOrder: string[] = []
    const { rename } = await import('node:fs/promises')
    const trackingService = new AssetsRenameService({
      renamePath: async(src, dest) => {
        opsOrder.push(`${path.basename(src)}->${path.basename(dest)}`)
        await rename(src, dest)
      }
    })
    const okExec = await trackingService.execute({
      fromPath: docBefore,
      toPath: docAfter,
      rootPath: root,
      renameAssetsDir: true
    })
    expect(okExec.ok).toBe(true)
    expect(okExec.assetsRenamed).toBe(true)
    expect(opsOrder).toEqual(['guide.assets->release-guide.assets', 'guide.md->release-guide.md'])
    expect(existsSync(assetsAfter)).toBe(true)
    expect(existsSync(docAfter)).toBe(true)
    const updatedMd = readFileSync(docAfter, 'utf8')
    expect(updatedMd).toContain('./release-guide.assets/shot.png?w=200#center')
    expect(updatedMd).toContain('cover: ./release-guide.assets/shot.png')
    expect(updatedMd).toContain('<img src="release-guide.assets/shot.png"')
    expect(updatedMd).not.toMatch(/(?:^|[\s("./'])\.?\/?guide\.assets\//m)
  })

  it('uses two-step temp intermediary for case-only .assets & .md rename on case-insensitive volume (Guide -> guide)', async() => {
    const { AssetsRenameService } = await import('main_renderer/assetsRename/assetsRenameService')
    const root = trackDir()
    const docBefore = path.join(root, 'Guide.md')
    const docAfter = path.join(root, 'guide.md')
    const assetsBefore = path.join(root, 'Guide.assets')
    mkdirSync(assetsBefore, { recursive: true })
    writeFileSync(path.join(assetsBefore, 'hero.png'), Buffer.from([1]))
    writeFileSync(docBefore, '![hero](./Guide.assets/hero.png)\n', 'utf8')

    const calls: Array<[string, string]> = []
    const { rename } = await import('node:fs/promises')
    const service = new AssetsRenameService({
      isCaseInsensitive: () => true,
      renamePath: async(src, dest) => {
        calls.push([path.basename(src), path.basename(dest)])
        await rename(src, dest)
      }
    })
    const res = await service.execute({
      fromPath: docBefore,
      toPath: docAfter,
      rootPath: root,
      renameAssetsDir: true
    })
    expect(res.ok).toBe(true)
    // Case-only rename on case-insensitive volume must step through an intermediary temp name for .assets first
    expect(calls.length).toBeGreaterThanOrEqual(3)
    expect(calls[0][0]).toBe('Guide.assets')
    expect(calls[1][1]).toBe('guide.assets')
    const content = readFileSync(docAfter, 'utf8')
    expect(content).toContain('./guide.assets/hero.png')
  })

  it('uses direct single-step rename and blocks existing case-variant target on case-sensitive volume', async() => {
    const { AssetsRenameService } = await import('main_renderer/assetsRename/assetsRenameService')
    const root = trackDir()
    const docBefore = path.join(root, 'Guide.md')
    const docAfter = path.join(root, 'guide.md')
    const assetsBefore = path.join(root, 'Guide.assets')
    mkdirSync(assetsBefore, { recursive: true })
    writeFileSync(path.join(assetsBefore, 'hero.png'), Buffer.from([1]))
    writeFileSync(docBefore, '![hero](./Guide.assets/hero.png)\n', 'utf8')

    const calls: Array<[string, string]> = []
    const { rename } = await import('node:fs/promises')
    const service = new AssetsRenameService({
      isCaseInsensitive: () => false,
      pathExists: async() => false,
      renamePath: async(src, dest) => {
        calls.push([path.basename(src), path.basename(dest)])
        await rename(src, dest)
      }
    })
    const okRes = await service.execute({
      fromPath: docBefore,
      toPath: docAfter,
      rootPath: root,
      renameAssetsDir: true
    })
    expect(okRes.ok).toBe(true)
    expect(calls).toEqual([
      ['Guide.assets', 'guide.assets'],
      ['Guide.md', 'guide.md']
    ])
    expect(existsSync(docAfter)).toBe(true)
    expect(readFileSync(docAfter, 'utf8')).toContain('./guide.assets/hero.png')

    const collidingService = new AssetsRenameService({
      isCaseInsensitive: () => false,
      pathExists: async(targetPath) => path.basename(targetPath) === 'guide.md',
      renamePath: async() => undefined
    })
    const blockedRes = await collidingService.execute({
      fromPath: docBefore,
      toPath: docAfter,
      rootPath: root,
      renameAssetsDir: true
    })
    expect(blockedRes.ok).toBe(false)
    expect(blockedRes.error).toContain('Target document already exists')
  })

  it('blocks renaming shared .assets directory when referenced by another .md file or dirty tab buffer', async() => {
    const { AssetsRenameService } = await import('main_renderer/assetsRename/assetsRenameService')
    const root = trackDir()
    const docA = path.join(root, 'guide.md')
    const docB = path.join(root, 'index.md')
    const assetsBefore = path.join(root, 'guide.assets')
    mkdirSync(assetsBefore, { recursive: true })
    writeFileSync(path.join(assetsBefore, 'shared.png'), Buffer.from([1]))
    writeFileSync(docA, '![shared](./guide.assets/shared.png)\n', 'utf8')
    writeFileSync(docB, '![also-used](./guide.assets/shared.png)\n', 'utf8')

    const service = new AssetsRenameService()
    const inspection = await service.inspect({
      fromPath: docA,
      toPath: path.join(root, 'renamed-guide.md'),
      rootPath: root
    })
    expect(inspection.hasAssetsDir).toBe(true)
    expect(inspection.isShared).toBe(true)
    expect(inspection.sharedByDocuments).toContain('index.md')

    // Even if caller passes renameAssetsDir: true, TOCTOU guard keeps shared guide.assets intact
    const execRes = await service.execute({
      fromPath: docA,
      toPath: path.join(root, 'renamed-guide.md'),
      rootPath: root,
      renameAssetsDir: true
    })
    expect(execRes.ok).toBe(true)
    expect(execRes.assetsRenamed).toBe(false)
    expect(existsSync(assetsBefore)).toBe(true)
    expect(existsSync(path.join(root, 'renamed-guide.md'))).toBe(true)
  })

  it('Fail-Closed marks .assets as shared when open-window probe fails or dirty buffer in another window references it', async() => {
    const { AssetsRenameService } = await import('main_renderer/assetsRename/assetsRenameService')
    const root = trackDir()
    const docA = path.join(root, 'guide.md')
    const docB = path.join(root, 'outside-draft.md')
    const assetsDir = path.join(root, 'guide.assets')
    mkdirSync(assetsDir, { recursive: true })
    writeFileSync(path.join(assetsDir, 'img.png'), Buffer.from([1]))
    writeFileSync(docA, '![a](./guide.assets/img.png)\n', 'utf8')
    writeFileSync(docB, '# Clean disk content without image ref\n', 'utf8')

    // Case 1: Cross-window probe failure must fail-closed to shared
    const failProbeService = new AssetsRenameService({
      probeOpenTabs: async() => ({
        ok: false,
        tabs: [],
        reason: 'Window 2 open-tabs probe timed out'
      })
    })
    const failClosedResult = await failProbeService.inspect({
      fromPath: docA,
      toPath: path.join(root, 'new-guide.md'),
      rootPath: root
    })
    expect(failClosedResult.isShared).toBe(true)
    expect(failClosedResult.isFailClosedShared).toBe(true)

    // Case 2: Unsaved dirty tab in another window references ./guide.assets/img.png in memory only
    const dirtyTabService = new AssetsRenameService({
      probeOpenTabs: async() => ({
        ok: true,
        tabs: [
          {
            tabId: 'win2-tab1',
            pathname: docB,
            markdown: '![unsaved](./guide.assets/img.png)\n',
            isSaved: false
          }
        ]
      })
    })
    const dirtySharedResult = await dirtyTabService.inspect({
      fromPath: docA,
      toPath: path.join(root, 'new-guide.md'),
      rootPath: root
    })
    expect(dirtySharedResult.isShared).toBe(true)
    expect(dirtySharedResult.sharedByDocuments).toContain('outside-draft.md')

    // Case 3: Multi-window duplicate path where a clean tab in window 2 must NOT mask dirty tab in window 1
    const multiWindowService = new AssetsRenameService({
      probeOpenTabs: async() => ({
        ok: true,
        tabs: [
          {
            tabId: 'win1-dirty',
            pathname: docB,
            markdown: '![win1](./guide.assets/img.png)\n',
            isSaved: false
          },
          {
            tabId: 'win2-clean',
            pathname: docB,
            markdown: '# Clean saved content\n',
            isSaved: true
          }
        ]
      })
    })
    const multiRes = await multiWindowService.inspect({
      fromPath: docA,
      toPath: path.join(root, 'new-guide.md'),
      rootPath: root
    })
    expect(multiRes.isShared).toBe(true)
    expect(multiRes.sharedByDocuments).toContain('outside-draft.md')
  })

  it('normalizes NFC/NFD Unicode destinations and preserves BOM + CRLF via rewriteDiskFile', async() => {
    const { AssetsRenameService, rewriteDocumentAssetLinks } = await import(
      'main_renderer/assetsRename/assetsRenameService'
    )
    const root = trackDir()
    // Simulate NFC path on disk vs NFD encoded URI inside markdown
    const docBefore = path.join(root, 'caf\u00e9.md')
    const docAfter = path.join(root, 'bistro.md')
    const assetsBefore = path.join(root, 'caf\u00e9.assets')
    mkdirSync(assetsBefore, { recursive: true })
    writeFileSync(path.join(assetsBefore, 'shot.png'), Buffer.from([1]))
    const nfdUri = encodeURIComponent('cafe\u0301.assets')
    const initialBody = `# Cafe\r\n\r\n![cup](./${nfdUri}/shot.png)\r\n`
    writeFileSync(docBefore, `\uFEFF${initialBody}`, 'utf8')

    const previewRewrite = rewriteDocumentAssetLinks({
      markdown: initialBody,
      fromDocPath: docBefore,
      toDocPath: docAfter,
      oldAssetsDir: assetsBefore,
      targetAssetsDir: path.join(root, 'bistro.assets')
    })
    expect(previewRewrite.rewrittenCount).toBe(1)
    expect(previewRewrite.markdown).toContain('bistro.assets/shot.png')

    const bomCrlfService = new AssetsRenameService({
      rewriteDiskFile: async(filePath, transform) => {
        const raw = readFileSync(filePath, 'utf8')
        const hasBom = raw.startsWith('\uFEFF')
        const normalized = (hasBom ? raw.slice(1) : raw).replace(/\r\n/g, '\n')
        const res = transform(normalized)
        if (res.rewrittenCount > 0) {
          const restored = (hasBom ? '\uFEFF' : '') + res.markdown.replace(/\n/g, '\r\n')
          writeFileSync(filePath, restored, 'utf8')
        }
        return res
      }
    })
    const execRes = await bomCrlfService.execute({
      fromPath: docBefore,
      toPath: docAfter,
      rootPath: root,
      renameAssetsDir: true
    })
    expect(execRes.ok).toBe(true)
    expect(execRes.rewrittenCount).toBe(1)
    const finalBytes = readFileSync(docAfter)
    expect(finalBytes.subarray(0, 3).equals(Buffer.from([0xef, 0xbb, 0xbf]))).toBe(true)
    const finalText = finalBytes.subarray(3).toString('utf8')
    expect(finalText).toContain('\r\n')
    expect(finalText).toContain('./bistro.assets/shot.png')
  })

  it('wires M5b naming preferences, schema, FolderSetting UI, and AssetsRenameDialog contract', async() => {
    setActivePinia(createPinia())
    const { usePreferencesStore } = await import('@/store/preferences')
    const prefStore = usePreferencesStore()
    expect((prefStore as unknown as Record<string, unknown>).imageNamingPreset).toBe('timestamp')
    expect((prefStore as unknown as Record<string, unknown>).imageNamingTemplate).toBe(
      'image-$' + '{timestamp}'
    )

    const schema = JSON.parse(readDesktop('src/main/preferences/schema.json')) as Record<
      string,
      unknown
    >
    const staticPref = JSON.parse(readDesktop('static/preference.json')) as Record<string, unknown>
    expect(schema.imageNamingPreset).toBeDefined()
    expect(schema.imageNamingTemplate).toBeDefined()
    expect(staticPref.imageNamingPreset).toBe('timestamp')
    expect(staticPref.imageNamingTemplate).toBe('image-$' + '{timestamp}')

    const imgPref = readDesktop('src/renderer/src/prefComponents/image/index.vue')
    const assetsDialog = readDesktop('src/renderer/src/components/rename/AssetsRenameDialog.vue')
    expect(imgPref).toContain('imageNamingTemplate')
    expect(assetsDialog).toContain('<InkModal')
    expect(assetsDialog).toContain('assets-rename-dialog')
  })
})
