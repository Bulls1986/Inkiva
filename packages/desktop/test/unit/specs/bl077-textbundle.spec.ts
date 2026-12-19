import { randomUUID } from 'node:crypto'
import fsPromises from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'
import type { MenuItemConstructorOptions } from 'electron'
import { afterEach, describe, expect, it, vi } from 'vitest'
import type { DocumentExportProgress } from '@shared/types/documentExport'
import { buildMiniZip, crc32 } from '../../../src/main/export/miniZipWriter'
import { parseMiniZip } from '../../../src/main/export/miniZipReader'
import {
  exportTextBundle,
  exportTextPack,
  importTextBundleOrTextPack,
  TEXTBUNDLE_TYPE_MARKDOWN,
  TEXTBUNDLE_VERSION
} from '../../../src/main/export/textBundleService'
import { runDocumentExport } from '../../../src/main/ipc/documentExport'
import { runTextBundleImport } from '../../../src/main/ipc/textBundle'

vi.mock('ced', () => ({ default: () => 'UTF-8' }))

vi.mock('electron', () => ({
  app: {
    getPath: vi.fn(() => os.tmpdir()),
    quit: vi.fn()
  },
  BrowserWindow: {
    fromWebContents: vi.fn(() => null)
  },
  dialog: {
    showOpenDialog: vi.fn(),
    showSaveDialog: vi.fn(),
    showMessageBox: vi.fn()
  },
  ipcMain: {
    on: vi.fn(),
    handle: vi.fn(),
    emit: vi.fn()
  },
  shell: {
    openExternal: vi.fn(),
    openPath: vi.fn(),
    showItemInFolder: vi.fn()
  }
}))

const createdDirs: string[] = []

const makeTempDir = async(prefix: string): Promise<string> => {
  const dir = await fsPromises.mkdtemp(path.join(os.tmpdir(), prefix))
  createdDirs.push(dir)
  return dir
}

const buildRawZipWithCustomCentralEntry = (
  entryName: string,
  payload: Buffer,
  options: { unixMode?: number } = {}
): Buffer => {
  const nameBytes = Buffer.from(entryName, 'utf8')
  const crc = crc32(payload)

  const localHeader = Buffer.alloc(30 + nameBytes.length)
  localHeader.writeUInt32LE(0x04034b50, 0)
  localHeader.writeUInt16LE(20, 4)
  localHeader.writeUInt16LE(0x0800, 6)
  localHeader.writeUInt16LE(0, 8)
  localHeader.writeUInt16LE(0, 10)
  localHeader.writeUInt16LE(0x5421, 12)
  localHeader.writeUInt32LE(crc >>> 0, 14)
  localHeader.writeUInt32LE(payload.length, 18)
  localHeader.writeUInt32LE(payload.length, 22)
  localHeader.writeUInt16LE(nameBytes.length, 26)
  localHeader.writeUInt16LE(0, 28)
  nameBytes.copy(localHeader, 30)

  const centralHeader = Buffer.alloc(46 + nameBytes.length)
  centralHeader.writeUInt32LE(0x02014b50, 0)
  centralHeader.writeUInt16LE((3 << 8) | 20, 4) // UNIX host
  centralHeader.writeUInt16LE(20, 6)
  centralHeader.writeUInt16LE(0x0800, 8)
  centralHeader.writeUInt16LE(0, 10)
  centralHeader.writeUInt16LE(0, 12)
  centralHeader.writeUInt16LE(0x5421, 14)
  centralHeader.writeUInt32LE(crc >>> 0, 16)
  centralHeader.writeUInt32LE(payload.length, 20)
  centralHeader.writeUInt32LE(payload.length, 24)
  centralHeader.writeUInt16LE(nameBytes.length, 28)
  centralHeader.writeUInt16LE(0, 30)
  centralHeader.writeUInt16LE(0, 32)
  centralHeader.writeUInt16LE(0, 34)
  centralHeader.writeUInt16LE(0, 36)
  centralHeader.writeUInt32LE(((options.unixMode ?? 0o100644) << 16) >>> 0, 38)
  centralHeader.writeUInt32LE(0, 42)
  nameBytes.copy(centralHeader, 46)

  const centralOffset = localHeader.length + payload.length
  const eocd = Buffer.alloc(22)
  eocd.writeUInt32LE(0x06054b50, 0)
  eocd.writeUInt16LE(0, 4)
  eocd.writeUInt16LE(0, 6)
  eocd.writeUInt16LE(1, 8)
  eocd.writeUInt16LE(1, 10)
  eocd.writeUInt32LE(centralHeader.length, 12)
  eocd.writeUInt32LE(centralOffset, 16)
  eocd.writeUInt16LE(0, 20)

  return Buffer.concat([localHeader, payload, centralHeader, eocd])
}

afterEach(async() => {
  while (createdDirs.length > 0) {
    const dir = createdDirs.pop()!
    await fsPromises.rm(dir, { recursive: true, force: true }).catch(() => undefined)
  }
})

describe('BL-077: TextBundle v2 & TextPack open standard import/export', () => {
  it('exports a spec-compliant TextBundle v2 directory and skips remote and escaping image paths', async() => {
    const root = await makeTempDir('inkiva-bl077-export-tb-')
    const docDir = path.join(root, 'workspace')
    const outsideDir = path.join(root, 'outside')
    await fsPromises.mkdir(path.join(docDir, 'images'), { recursive: true })
    await fsPromises.mkdir(outsideDir, { recursive: true })

    const localBytes = Buffer.from([0x89, 0x50, 0x4e, 0x47, 1, 2, 3, 4])
    await fsPromises.writeFile(path.join(docDir, 'images', 'diagram.png'), localBytes)
    await fsPromises.writeFile(path.join(outsideDir, 'secret.png'), Buffer.from('SECRET'))

    const markdown = [
      '# Sample Bundle',
      '',
      '![local](images/diagram.png)',
      '![remote](https://example.com/remote.png)',
      '![escape](../outside/secret.png)',
      '![abs](/etc/hosts.png)',
      '',
      '```md',
      '![example-in-code](images/diagram.png)',
      '```'
    ].join('\n')

    const targetBundle = path.join(root, 'Sample.textbundle')
    const result = await exportTextBundle({
      markdown,
      targetPath: targetBundle,
      baseDir: docDir
    })

    expect(result.ok).toBe(true)
    expect(result.imageCount).toBe(1)
    expect(result.skippedRemote).toEqual(['https://example.com/remote.png'])
    expect(result.skippedOutOfBounds).toEqual(['../outside/secret.png', '/etc/hosts.png'])

    const infoRaw = await fsPromises.readFile(path.join(targetBundle, 'info.json'), 'utf8')
    const info = JSON.parse(infoRaw) as Record<string, unknown>
    expect(info.version).toBe(TEXTBUNDLE_VERSION)
    expect(info.type).toBe(TEXTBUNDLE_TYPE_MARKDOWN)
    expect(info.transient).toBe(false)

    const textMd = await fsPromises.readFile(path.join(targetBundle, 'text.markdown'), 'utf8')
    expect(textMd).toContain('![local](assets/diagram.png)')
    expect(textMd).toContain('![remote](https://example.com/remote.png)')
    expect(textMd).toContain('![example-in-code](images/diagram.png)')

    const packagedImg = await fsPromises.readFile(path.join(targetBundle, 'assets', 'diagram.png'))
    expect(packagedImg.equals(localBytes)).toBe(true)
    const assetsList = await fsPromises.readdir(path.join(targetBundle, 'assets'))
    expect(assetsList).toEqual(['diagram.png'])
  })

  it('exports TextPack (.textpack) and imports losslessly back into .md + assets/', async() => {
    const root = await makeTempDir('inkiva-bl077-roundtrip-')
    const docDir = path.join(root, 'src')
    await fsPromises.mkdir(path.join(docDir, 'media'), { recursive: true })

    const imgBytes = Buffer.from([0x89, 0x50, 0x4e, 0x47, 9, 8, 7, 6])
    await fsPromises.writeFile(path.join(docDir, 'media', 'cover.png'), imgBytes)

    const markdown = '# Round Trip\n\n![Cover](./media/cover.png)\n'
    const textPackPath = path.join(root, 'Article.textpack')

    const exportRes = await exportTextPack({
      markdown,
      targetPath: textPackPath,
      baseDir: docDir
    })
    expect(exportRes.ok).toBe(true)
    expect(exportRes.imageCount).toBe(1)

    const zipBytes = await fsPromises.readFile(textPackPath)
    const zipEntries = parseMiniZip(zipBytes)
    expect(zipEntries.map((entry) => entry.name).sort()).toEqual([
      'assets/cover.png',
      'info.json',
      'text.markdown'
    ])

    const importParent = path.join(root, 'imported')
    const importRes = await importTextBundleOrTextPack({
      sourcePath: textPackPath,
      outputParentDir: importParent
    })
    expect(importRes.ok).toBe(true)
    expect(importRes.imageCount).toBe(1)
    expect(importRes.markdownPath).toBe(path.join(importParent, 'Article', 'Article.md'))
    expect(() => structuredClone(importRes)).not.toThrow()

    const restoredMd = await fsPromises.readFile(importRes.markdownPath!, 'utf8')
    expect(restoredMd).toBe('# Round Trip\n\n![Cover](assets/cover.png)\n')
    const restoredImg = await fsPromises.readFile(path.join(importRes.outputDir!, 'assets', 'cover.png'))
    expect(restoredImg.equals(imgBytes)).toBe(true)
  })

  it('supports .textpack archives wrapped inside a single root .textbundle folder', async() => {
    const root = await makeTempDir('inkiva-bl077-wrapped-')
    const packPath = path.join(root, 'Wrapped.textpack')
    const zip = buildMiniZip([
      {
        name: 'Wrapped.textbundle/info.json',
        data: Buffer.from(JSON.stringify({ version: 2, type: 'net.daringfireball.markdown' }), 'utf8')
      },
      {
        name: 'Wrapped.textbundle/text.markdown',
        data: Buffer.from('Hello\n![p](assets/pic.png)\n', 'utf8')
      },
      {
        name: 'Wrapped.textbundle/assets/pic.png',
        data: Buffer.from('IMG', 'utf8'),
        method: 'store'
      }
    ])
    await fsPromises.writeFile(packPath, zip.buffer)

    const outParent = path.join(root, 'out')
    const res = await importTextBundleOrTextPack({
      sourcePath: packPath,
      outputParentDir: outParent
    })
    expect(res.ok).toBe(true)
    expect(res.imageCount).toBe(1)
    expect(await fsPromises.readFile(res.markdownPath!, 'utf8')).toContain('Hello')
    expect(await fsPromises.readFile(path.join(res.outputDir!, 'assets', 'pic.png'), 'utf8')).toBe('IMG')
  })

  it('blocks Zip Slip traversal entries and symlinks in .textpack without writing any output', async() => {
    const root = await makeTempDir('inkiva-bl077-zipslip-')
    const outParent = path.join(root, 'out')
    await fsPromises.mkdir(outParent, { recursive: true })

    for (const evilName of ['../../escape.txt', 'assets/../../evil.sh', '/etc/passwd', 'assets\\..\\bad.png']) {
      const evilZip = buildRawZipWithCustomCentralEntry(evilName, Buffer.from('PWNED'))
      const packPath = path.join(root, `evil-${randomUUID()}.textpack`)
      await fsPromises.writeFile(packPath, evilZip)

      const res = await importTextBundleOrTextPack({
        sourcePath: packPath,
        outputParentDir: outParent
      })
      expect(res.ok).toBe(false)
      expect(res.errorCode).toBe('unsafe-path')
    }

    const symlinkZip = buildRawZipWithCustomCentralEntry(
      'assets/link.png',
      Buffer.from('/etc/passwd'),
      { unixMode: 0o120777 }
    )
    const symPackPath = path.join(root, 'symlink.textpack')
    await fsPromises.writeFile(symPackPath, symlinkZip)
    const symRes = await importTextBundleOrTextPack({
      sourcePath: symPackPath,
      outputParentDir: outParent
    })
    expect(symRes.ok).toBe(false)
    expect(symRes.errorCode).toBe('symlink-blocked')
    expect(await fsPromises.readdir(outParent)).toEqual([])
  })

  it('blocks symlinks inside .textbundle directories before extracting anything', async() => {
    const root = await makeTempDir('inkiva-bl077-dirsym-')
    const bundleDir = path.join(root, 'Unsafe.textbundle')
    const outParent = path.join(root, 'out')
    const outsideFile = path.join(root, 'outside-secret.txt')
    await fsPromises.mkdir(path.join(bundleDir, 'assets'), { recursive: true })
    await fsPromises.mkdir(outParent, { recursive: true })
    await fsPromises.writeFile(outsideFile, 'TOP_SECRET')
    await fsPromises.writeFile(
      path.join(bundleDir, 'info.json'),
      JSON.stringify({ version: 2, type: 'net.daringfireball.markdown' })
    )
    await fsPromises.writeFile(path.join(bundleDir, 'text.markdown'), '# Unsafe')
    await fsPromises.symlink(outsideFile, path.join(bundleDir, 'assets', 'leak.txt'))

    const res = await importTextBundleOrTextPack({
      sourcePath: bundleDir,
      outputParentDir: outParent
    })
    expect(res.ok).toBe(false)
    expect(res.errorCode).toBe('symlink-blocked')
    expect(await fsPromises.readdir(outParent)).toEqual([])
  })

  it('rejects oversized entries and corrupted info.json with structured error codes', async() => {
    const root = await makeTempDir('inkiva-bl077-invalid-')
    const badInfoPack = path.join(root, 'bad-info.textpack')
    await fsPromises.writeFile(
      badInfoPack,
      buildMiniZip([
        { name: 'info.json', data: Buffer.from('{"version": 99}', 'utf8') },
        { name: 'text.markdown', data: Buffer.from('# Hi', 'utf8') }
      ]).buffer
    )
    const badRes = await importTextBundleOrTextPack({ sourcePath: badInfoPack })
    expect(badRes.ok).toBe(false)
    expect(badRes.errorCode).toBe('invalid-bundle')

    const largePack = path.join(root, 'large.textpack')
    await fsPromises.writeFile(
      largePack,
      buildMiniZip([
        { name: 'info.json', data: Buffer.from('{"version":2}', 'utf8') },
        { name: 'text.markdown', data: Buffer.from('A'.repeat(2048), 'utf8') }
      ]).buffer
    )
    const limitRes = await importTextBundleOrTextPack({
      sourcePath: largePack,
      maxEntryBytes: 512
    })
    expect(limitRes.ok).toBe(false)
    expect(limitRes.errorCode).toBe('limit-exceeded')
  })

  it('integrates TextBundle / TextPack into File menu, Command Palette, documentExport IPC, and all 10 locales', async() => {
    const { default: buildFileMenu } = await import('main_renderer/menu/templates/file')
    const keybindings = { getAccelerator: () => null }
    const userPreference = { getAll: () => ({ autoSave: false }) }
    const fileMenu = buildFileMenu(keybindings as never, userPreference as never, [])
    const fileSub = (fileMenu.submenu as MenuItemConstructorOptions[]) ?? []

    const importEntry = fileSub.find((item) => item.id === 'importMenuItem')
    const importSub = (importEntry?.submenu as MenuItemConstructorOptions[]) ?? []
    expect(importSub.some((item) => item.id === 'importTextBundleMenuItem')).toBe(true)

    const exportEntry = fileSub.find(
      (item) => Array.isArray(item.submenu) && item.submenu.some((sub) => sub.id === 'exportAgainMenuItem')
    )
    const exportSub = (exportEntry?.submenu as MenuItemConstructorOptions[]) ?? []
    expect(exportSub.some((item) => item.id === 'exportCenterMenuItem')).toBe(true)
    expect(exportSub.some((item) => item.id === 'exportTextBundleMenuItem')).toBe(false)
    expect(exportSub.some((item) => item.id === 'exportTextPackMenuItem')).toBe(false)

    const { default: commands, getAllExecutableCommandsWithDescriptions } = await import('@/commands')
    const allCommands = await getAllExecutableCommandsWithDescriptions()
    expect(allCommands.some((c) => c.id === 'file.import-textbundle')).toBe(true)
    const exportCmd = commands.find((c) => c.id === 'file.export-file')
    const subIds = exportCmd?.subcommands?.map((s) => s.id) ?? []
    expect(subIds).toContain('file.export-file-textbundle')
    expect(subIds).toContain('file.export-file-textpack')

    const progressEvents: DocumentExportProgress[] = []
    const lastTargets = new Map<object, { type: string; filePath: string }>()
    const fakeWin = {
      isDestroyed: () => false,
      webContents: { isDestroyed: () => false, send: vi.fn() }
    }
    const expRes = await runDocumentExport(
      fakeWin,
      { tabId: 't1', format: 'textpack', markdown: '# Hello', pathname: '/tmp/hello.md' },
      {
        checkPandoc: vi.fn(),
        showSaveDialog: async() => ({ canceled: false, filePath: '/tmp/hello.textpack' }),
        exportPandoc: vi.fn(),
        exportZip: vi.fn(),
        exportTextPack: async() => ({
          ok: true,
          filePath: '/tmp/hello.textpack',
          sizeBytes: 320,
          imageCount: 2,
          skippedRemote: [],
          missingImages: [],
          skippedOutOfBounds: []
        }),
        notifyProgress: (p) => progressEvents.push(p),
        getLastTarget: (w) => lastTargets.get(w),
        setLastTarget: (w, t) => { lastTargets.set(w, t) },
        getDocumentsDir: () => '/tmp'
      }
    )
    expect(expRes.ok).toBe(true)
    expect(expRes.format).toBe('textpack')
    expect(expRes.imageCount).toBe(2)

    const openedPaths: string[] = []
    const notified: unknown[] = []
    const importOutcome = await runTextBundleImport(
      fakeWin as never,
      '/tmp/sample.textpack',
      {
        importBundle: async() => ({
          ok: true,
          sourcePath: '/tmp/sample.textpack',
          outputDir: '/tmp/sample',
          markdownPath: '/tmp/sample/sample.md',
          imageCount: 1
        }),
        openImportedMarkdown: (_win, mdPath) => openedPaths.push(mdPath),
        notifyResult: (_win, res) => notified.push(res)
      }
    )
    expect(importOutcome.ok).toBe(true)
    expect(() => structuredClone(importOutcome)).not.toThrow()
    expect(openedPaths).toEqual(['/tmp/sample/sample.md'])
    expect(notified).toHaveLength(1)

    const locales = ['de', 'en', 'es', 'fr', 'ja', 'ko', 'pt', 'tr', 'zh-CN', 'zh-TW']
    for (const loc of locales) {
      const jsonPath = path.resolve(__dirname, '../../../static/locales', `${loc}.json`)
      const json = JSON.parse(await fsPromises.readFile(jsonPath, 'utf8'))
      expect(json.menu.file.importTextBundle).toBeTruthy()
      expect(json.menu.file.exportTextBundle).toBeTruthy()
      expect(json.menu.file.exportTextPack).toBeTruthy()
      expect(json.commands.file.importTextBundle).toBeTruthy()
      expect(json.commands.file.exportFileTextBundle).toBeTruthy()
      expect(json.commands.file.exportFileTextPack).toBeTruthy()
      expect(json.documentExport.formats.textbundle).toBeTruthy()
      expect(json.documentExport.formats.textpack).toBeTruthy()
      expect(json.import.textBundleButton).toBeTruthy()
      expect(json.textBundle.importSuccessTitle).toBeTruthy()
      expect(json.textBundle.importSuccessMessage).toBeTruthy()
      expect(json.textBundle.importFailureTitle).toBeTruthy()
      expect(json.textBundle.importFailureMessage).toBeTruthy()
    }
  })
})
