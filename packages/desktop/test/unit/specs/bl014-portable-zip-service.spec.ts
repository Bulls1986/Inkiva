import { afterEach, describe, expect, it } from 'vitest'
import fs from 'node:fs/promises'
import { randomBytes } from 'node:crypto'
import os from 'node:os'
import path from 'node:path'
import {
  exportPortableZip,
  PORTABLE_ZIP_MAX_IMAGE_BYTES,
  PORTABLE_ZIP_MAX_TOTAL_BYTES
} from '../../../src/main/export/portableZipService'
import { parseZipBuffer } from '../miniZipTestUtils'

const createdDirs: string[] = []

const makeTmpDir = async(prefix: string): Promise<string> => {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), prefix))
  createdDirs.push(dir)
  return dir
}

const writeImage = async(file: string, content = 'PNGDATA'): Promise<void> => {
  await fs.mkdir(path.dirname(file), { recursive: true })
  await fs.writeFile(file, content, 'utf8')
}

const unzipEntries = (zipPath: string) => {
  return fs.readFile(zipPath).then((buf) => parseZipBuffer(buf).entries)
}

afterEach(async() => {
  await Promise.all(
    createdDirs.splice(0).map((dir) => fs.rm(dir, { recursive: true, force: true }))
  )
})

describe('BL-014b: portableZipService', () => {
  it('packages markdown plus a local relative image and rewrites references', async() => {
    const dir = await makeTmpDir('inkiva-bl014-zip-ok-')
    await writeImage(path.join(dir, 'img', 'pic.png'))
    const markdown = '# Title\n\n![pic](img/pic.png)\n\n<img src="img/pic.png" alt="q">\n'
    const targetPath = path.join(dir, 'out.zip')

    const result = await exportPortableZip({
      markdown,
      targetPath,
      baseDir: dir
    })

    expect(result.ok).toBe(true)
    expect(result.errorCode).toBeUndefined()
    expect(result.imageCount).toBe(1)
    expect(result.skippedRemote).toEqual([])
    expect(result.missingImages).toEqual([])

    const entries = await unzipEntries(targetPath)
    expect(entries.map((entry) => entry.name).sort()).toEqual(['assets/pic.png', 'out.md'])
    const md = entries.find((entry) => entry.name === 'out.md')!
    expect(md.data.toString('utf8')).toContain('./assets/pic.png')
    expect(md.data.toString('utf8')).not.toContain('img/pic.png')
    const image = entries.find((entry) => entry.name === 'assets/pic.png')!
    expect(image.data.toString('utf8')).toBe('PNGDATA')
    // Images are STOREd, markdown DEFLATEd
    expect(image.method).toBe(0)
    expect(md.method).toBe(8)
  })

  it('honors a custom markdown entry name with Chinese characters', async() => {
    const dir = await makeTmpDir('inkiva-bl014-zip-cn-')
    const markdown = '# 无图文档\n'
    const targetPath = path.join(dir, 'out.zip')
    const result = await exportPortableZip({
      markdown,
      targetPath,
      baseDir: dir,
      markdownEntryName: '文档说明.md'
    })
    expect(result.ok).toBe(true)
    const entries = await unzipEntries(targetPath)
    expect(entries.map((entry) => entry.name)).toEqual(['文档说明.md'])
    expect(entries[0]!.flags & 0x0800).toBeTruthy()
  })

  it('disambiguates duplicate basenames, skips remote images and lists missing ones', async() => {
    const dir = await makeTmpDir('inkiva-bl014-zip-dup-')
    await writeImage(path.join(dir, 'a', '图片.png'), 'AAA')
    await writeImage(path.join(dir, 'b', '图片.png'), 'BBB')
    const markdown = [
      '# Dup',
      '',
      '![one](a/图片.png)',
      '',
      '![two](b/图片.png)',
      '',
      '![remote](https://cdn.example.com/x.png)',
      '',
      '![gone](nope.png)'
    ].join('\n')
    const targetPath = path.join(dir, 'out.zip')

    const result = await exportPortableZip({ markdown, targetPath, baseDir: dir })

    expect(result.ok).toBe(true)
    expect(result.imageCount).toBe(2)
    expect(result.skippedRemote).toEqual(['https://cdn.example.com/x.png'])
    expect(result.missingImages).toEqual(['nope.png'])

    const entries = await unzipEntries(targetPath)
    const assetNames = entries
      .map((entry) => entry.name)
      .filter((name) => name.startsWith('assets/'))
    expect(assetNames).toHaveLength(2)
    expect(new Set(assetNames).size).toBe(2)
    for (const name of assetNames) {
      expect(name).toMatch(/^assets\/图片(-[0-9a-f]{8})?\.png$/)
    }
    const contents = assetNames
      .map((name) => entries.find((entry) => entry.name === name)!.data.toString('utf8'))
      .sort()
    expect(contents).toEqual(['AAA', 'BBB'])

    const md = entries.find((entry) => entry.name === 'out.md')!.data.toString('utf8')
    expect(md).not.toContain('a/图片.png')
    expect(md).not.toContain('b/图片.png')
    // Remote image is preserved untouched; missing image untouched too
    expect(md).toContain('https://cdn.example.com/x.png')
    expect(md).toContain('nope.png')
    // Both local references rewritten to their unique asset entries
    expect(md.match(/\.\/assets\/图片[^)]*\.png/g)).toHaveLength(2)
  })

  it('never emits traversal entry names for ../ references and keeps them portable', async() => {
    const dir = await makeTmpDir('inkiva-bl014-zip-slip-')
    const subDir = path.join(dir, 'sub')
    await fs.mkdir(subDir)
    await writeImage(path.join(dir, 'outside.png'), 'OUT')
    const markdown = '![out](../outside.png)\n'
    const targetPath = path.join(subDir, 'out.zip')

    const result = await exportPortableZip({ markdown, targetPath, baseDir: subDir })

    expect(result.ok).toBe(true)
    expect(result.imageCount).toBe(1)
    const entries = await unzipEntries(targetPath)
    expect(entries.map((entry) => entry.name)).toEqual(['out.md', 'assets/outside.png'])
    for (const entry of entries) {
      expect(entry.name).not.toContain('..')
      expect(path.isAbsolute(entry.name)).toBe(false)
    }
  })

  it('skips data URIs and non-image destinations without treating them as missing', async() => {
    const dir = await makeTmpDir('inkiva-bl014-zip-mixed-')
    const markdown = [
      '![inline](data:image/png;base64,AAAA)',
      '',
      '[a link](notes.txt)',
      '',
      '![real](real.png)'
    ].join('\n')
    await writeImage(path.join(dir, 'real.png'), 'R')
    const targetPath = path.join(dir, 'out.zip')

    const result = await exportPortableZip({ markdown, targetPath, baseDir: dir })

    expect(result.ok).toBe(true)
    expect(result.imageCount).toBe(1)
    expect(result.missingImages).toEqual([])
    const entries = await unzipEntries(targetPath)
    expect(entries.map((entry) => entry.name).sort()).toEqual(['assets/real.png', 'out.md'])
  })

  it('degrades relative references to missing when no base directory is known', async() => {
    const dir = await makeTmpDir('inkiva-bl014-zip-nodir-')
    const result = await exportPortableZip({
      markdown: '![x](somewhere.png)\n',
      targetPath: path.join(dir, 'out.zip'),
      baseDir: null
    })
    expect(result.ok).toBe(true)
    expect(result.imageCount).toBe(0)
    expect(result.missingImages).toEqual(['somewhere.png'])
  })

  it('enforces the single-image size limit', async() => {
    const dir = await makeTmpDir('inkiva-bl014-zip-imglimit-')
    await writeImage(path.join(dir, 'big.png'), 'X'.repeat(64))
    const result = await exportPortableZip({
      markdown: '![big](big.png)\n',
      targetPath: path.join(dir, 'out.zip'),
      baseDir: dir,
      maxImageBytes: 10
    })
    expect(result.ok).toBe(false)
    expect(result.errorCode).toBe('limit-exceeded')
    expect(PORTABLE_ZIP_MAX_IMAGE_BYTES).toBe(50 * 1024 * 1024)
  })

  it('enforces the total archive size limit', async() => {
    const dir = await makeTmpDir('inkiva-bl014-zip-totallimit-')
    await writeImage(path.join(dir, 'a.png'), 'A'.repeat(64))
    await writeImage(path.join(dir, 'b.png'), 'B'.repeat(64))
    const result = await exportPortableZip({
      markdown: '![a](a.png)\n![b](b.png)\n',
      targetPath: path.join(dir, 'out.zip'),
      baseDir: dir,
      maxTotalBytes: 100
    })
    expect(result.ok).toBe(false)
    expect(result.errorCode).toBe('limit-exceeded')
    expect(PORTABLE_ZIP_MAX_TOTAL_BYTES).toBe(200 * 1024 * 1024)
    expect(await fs.stat(path.join(dir, 'out.zip')).catch(() => null)).toBe(null)
  })

  it('writes atomically: replaces an existing target and leaves no temp files', async() => {
    const dir = await makeTmpDir('inkiva-bl014-zip-atomic-')
    const targetPath = path.join(dir, 'out.zip')
    await fs.writeFile(targetPath, 'STALE', 'utf8')

    const result = await exportPortableZip({
      markdown: '# Fresh\n',
      targetPath,
      baseDir: dir
    })

    expect(result.ok).toBe(true)
    const files = await fs.readdir(dir)
    expect(files).toEqual(['out.zip'])
    const buf = await fs.readFile(targetPath)
    expect(parseZipBuffer(buf).entries).toHaveLength(1)
  })

  it('strips query strings and hash fragments before deriving asset basenames', async() => {
    const dir = await makeTmpDir('inkiva-bl014-zip-query-')
    await writeImage(path.join(dir, 'img', 'pic.png'), 'QDATA')
    const markdown = '![pic](img/pic.png?v=1#section)\n'
    const targetPath = path.join(dir, 'out.zip')

    const result = await exportPortableZip({ markdown, targetPath, baseDir: dir })

    expect(result.ok).toBe(true)
    expect(result.imageCount).toBe(1)
    const entries = await unzipEntries(targetPath)
    const assetNames = entries.map((e) => e.name).filter((n) => n.startsWith('assets/'))
    // Extension must survive intact — no `_v=1` suffix corruption
    expect(assetNames).toEqual(['assets/pic.png'])
    const md = entries.find((e) => e.name === 'out.md')!.data.toString('utf8')
    expect(md).toContain('./assets/pic.png')
    expect(md).not.toContain('?v=1')
    expect(md).not.toContain('#section')
  })

  it('deduplicates the same physical file referenced via different relative paths', async() => {
    const dir = await makeTmpDir('inkiva-bl014-zip-dedup-')
    await writeImage(path.join(dir, 'pic.png'), 'SAME')
    // Three references to the same physical file via different path forms
    const markdown = [
      '![a](pic.png)',
      '![b](./pic.png)',
      '![c](sub/../pic.png)'
    ].join('\n')
    const targetPath = path.join(dir, 'out.zip')

    const result = await exportPortableZip({ markdown, targetPath, baseDir: dir })

    expect(result.ok).toBe(true)
    // Only one image entry despite three references
    expect(result.imageCount).toBe(1)
    const entries = await unzipEntries(targetPath)
    const assetNames = entries.map((e) => e.name).filter((n) => n.startsWith('assets/'))
    expect(assetNames).toEqual(['assets/pic.png'])
    const md = entries.find((e) => e.name === 'out.md')!.data.toString('utf8')
    // All three references rewritten to the same asset
    expect(md.match(/\.\/assets\/pic\.png/g)).toHaveLength(3)
  })

  it('preserves file extensions through multiple basename collisions', async() => {
    const dir = await makeTmpDir('inkiva-bl014-zip-multicoll-')
    await writeImage(path.join(dir, 'a', '图片.png'), 'AAA')
    await writeImage(path.join(dir, 'b', '图片.png'), 'BBB')
    await writeImage(path.join(dir, 'c', '图片.png'), 'CCC')
    const markdown = [
      '![one](a/图片.png)',
      '![two](b/图片.png)',
      '![three](c/图片.png)'
    ].join('\n')
    const targetPath = path.join(dir, 'out.zip')

    const result = await exportPortableZip({ markdown, targetPath, baseDir: dir })

    expect(result.ok).toBe(true)
    expect(result.imageCount).toBe(3)
    const entries = await unzipEntries(targetPath)
    const assetNames = entries.map((e) => e.name).filter((n) => n.startsWith('assets/'))
    expect(assetNames).toHaveLength(3)
    expect(new Set(assetNames).size).toBe(3)
    // Every entry must retain the .png extension
    for (const name of assetNames) {
      expect(path.extname(name)).toBe('.png')
    }
  })

  it('does not corrupt paths when image filenames contain $ special characters', async() => {
    const dir = await makeTmpDir('inkiva-bl014-zip-dollar-')
    await writeImage(path.join(dir, 'price$1.png'), 'DOLLAR')
    const markdown = '![img](price$1.png)\n'
    const targetPath = path.join(dir, 'out.zip')

    const result = await exportPortableZip({ markdown, targetPath, baseDir: dir })

    expect(result.ok).toBe(true)
    const entries = await unzipEntries(targetPath)
    const md = entries.find((e) => e.name === 'out.md')!.data.toString('utf8')
    // The literal `$1` in the file name must survive the replacement verbatim
    // (string-template replacement would expand `$1` to the regex prefix group)
    expect(md).toContain('./assets/price$1.png')
    const image = entries.find((e) => e.name === 'assets/price$1.png')!
    expect(image.data.toString('utf8')).toBe('DOLLAR')
  })

  it('does not rewrite image paths inside fenced code blocks, inline code or indented code', async() => {
    const dir = await makeTmpDir('inkiva-bl014-zip-codeblock-')
    await writeImage(path.join(dir, 'real.png'), 'REAL')
    const markdown = [
      '![real](real.png)',
      '',
      '```markdown',
      '![example](real.png)',
      '```',
      '',
      '    ![indented](real.png)',
      '',
      'Inline `real.png` stays untouched.',
      ''
    ].join('\n')
    const targetPath = path.join(dir, 'out.zip')

    const result = await exportPortableZip({ markdown, targetPath, baseDir: dir })

    expect(result.ok).toBe(true)
    const entries = await unzipEntries(targetPath)
    const md = entries.find((e) => e.name === 'out.md')!.data.toString('utf8')
    // The real reference is rewritten
    expect(md).toContain('./assets/real.png')
    // Code block, indented code and inline code references are preserved verbatim
    expect(md).toContain('![example](real.png)')
    expect(md).toContain('![indented](real.png)')
    expect(md).toContain('`real.png`')
  })

  it('converges a zip-build overflow into a structured limit-exceeded result', async() => {
    const dir = await makeTmpDir('inkiva-bl014-zip-overflow-')
    // Incompressible payload so the built archive exceeds maxTotalBytes + overhead
    const payload = randomBytes(1_500_000).toString('base64')
    const result = await exportPortableZip({
      markdown: payload,
      targetPath: path.join(dir, 'out.zip'),
      baseDir: dir,
      maxTotalBytes: 10
    })
    expect(result.ok).toBe(false)
    expect(result.errorCode).toBe('limit-exceeded')
    // No temp file left behind
    const files = await fs.readdir(dir)
    expect(files.filter((f) => f.includes('.tmp'))).toEqual([])
  })

  it('handles edge-case markdown entry names (. and ..) without throwing', async() => {
    const dir = await makeTmpDir('inkiva-bl014-zip-dotdot-')
    const targetPath = path.join(dir, 'out.zip')
    const result = await exportPortableZip({
      markdown: '# Hi\n',
      targetPath,
      baseDir: dir,
      markdownEntryName: '..'
    })
    expect(result.ok).toBe(true)
    const entries = await unzipEntries(targetPath)
    // The entry name must be sanitized, not '..'
    expect(entries[0]!.name).not.toBe('..')
    expect(entries[0]!.name).not.toBe('.')
  })

  it('decodes percent-encoded relative image paths and blocks encoded ..%2F escapes when strict', async() => {
    const outer = await makeTmpDir('inkiva-bl014-zip-pct-')
    const baseDir = path.join(outer, 'note')
    await writeImage(path.join(baseDir, 'my pic.png'), 'SPACE')
    await writeImage(path.join(baseDir, '中文 图.png'), 'CJK')
    await writeImage(path.join(outer, 'outside.png'), 'SECRET')

    const zipPath = path.join(baseDir, 'out.zip')
    const res = await exportPortableZip({
      markdown: '![s](./my%20pic.png)\n\n![c](./%E4%B8%AD%E6%96%87%20%E5%9B%BE.png)\n',
      targetPath: zipPath,
      baseDir
    })
    expect(res.ok).toBe(true)
    expect(res.imageCount).toBe(2)
    expect(res.missingImages).toEqual([])

    const { packageMarkdownAssets } = await import('../../../src/main/export/markdownAssetPackager')
    const strictRes = await packageMarkdownAssets({
      markdown: '![esc](..%2Foutside.png)\n',
      baseDir,
      requireRelativeWithinBaseDir: true
    })
    expect(strictRes.skippedOutOfBounds).toEqual(['..%2Foutside.png'])
    expect(strictRes.imageEntries).toEqual([])
  })
})
