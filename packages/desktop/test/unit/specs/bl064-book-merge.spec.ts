import fs from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'
import zlib from 'node:zlib'
import { EventEmitter } from 'node:events'
import type { spawn } from 'node:child_process'
import { afterEach, describe, expect, it, vi } from 'vitest'
import {
  countBookWords,
  generateGithubSlug,
  mergeBookChapters,
  scanBookMarkdownFiles,
  stripYamlFrontmatter
} from '../../../src/main/bookExport/bookMergeService'
import {
  buildEpub3Archive,
  renderChapterMarkdownToXhtml
} from '../../../src/main/bookExport/bookEpubService'
import {
  BookExportService
} from '../../../src/main/bookExport/bookExportService'

interface ParsedZipEntry {
  name: string
  method: number
  data: Buffer
}

const parseZipEntries = (buf: Buffer): ParsedZipEntry[] => {
  const entries: ParsedZipEntry[] = []
  let offset = 0
  while (offset + 4 <= buf.length && buf.readUInt32LE(offset) === 0x04034b50) {
    const method = buf.readUInt16LE(offset + 8)
    const compressedSize = buf.readUInt32LE(offset + 18)
    const nameLen = buf.readUInt16LE(offset + 26)
    const extraLen = buf.readUInt16LE(offset + 28)
    const nameStart = offset + 30
    const dataStart = nameStart + nameLen + extraLen
    const name = buf.subarray(nameStart, nameStart + nameLen).toString('utf8')
    const rawData = buf.subarray(dataStart, dataStart + compressedSize)
    const data = method === 0 ? rawData : zlib.inflateRawSync(rawData)
    entries.push({ name, method, data })
    offset = dataStart + compressedSize
  }
  return entries
}

const tempDirs: string[] = []

const makeTempDir = async(): Promise<string> => {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'inkiva-bl064-'))
  tempDirs.push(dir)
  return dir
}

afterEach(async() => {
  while (tempDirs.length > 0) {
    const dir = tempDirs.pop()
    if (dir) {
      await fs.rm(dir, { recursive: true, force: true })
    }
  }
})

describe('BL-064 Book Merge core transforms', () => {
  it('strips leading YAML frontmatter cleanly while preserving mid-document thematic breaks', () => {
    const md = '\uFEFF---\ntitle: Chapter One\nauthor: Alice\n---\n\n# Intro\n\nFirst para\n\n---\n\nSecond para\n'
    const stripped = stripYamlFrontmatter(md)
    expect(stripped.title).toBe('Chapter One')
    expect(stripped.body).toBe('# Intro\n\nFirst para\n\n---\n\nSecond para\n')
  })

  it('scans markdown files and counts CJK + Latin words without mutating source files', async() => {
    const dir = await makeTempDir()
    const ch1 = path.join(dir, '01-intro.md')
    const ch2 = path.join(dir, '02-arch.markdown')
    await fs.writeFile(ch1, '---\ntitle: A\n---\n# 简介\nHello world 你好世界\n', 'utf8')
    await fs.writeFile(ch2, '# Architecture\nOne two three\n', 'utf8')
    await fs.writeFile(path.join(dir, 'notes.txt'), 'ignored', 'utf8')

    const scan = await scanBookMarkdownFiles(dir)
    expect(scan.files.map((f) => f.filename)).toEqual(['01-intro.md', '02-arch.markdown'])
    expect(scan.files[0].wordCount).toBe(countBookWords('---\ntitle: A\n---\n# 简介\nHello world 你好世界\n'))
    expect(scan.files[0].wordCount).toBeGreaterThanOrEqual(8)
  })

  it('merges chapters read-only, deduplicates colliding heading anchors, rewrites relative images, blocks escapes, and keeps source bytes unchanged', async() => {
    const root = await makeTempDir()
    const ch1Dir = path.join(root, 'part1')
    const ch2Dir = path.join(root, 'part2')
    const imgDir1 = path.join(ch1Dir, 'assets')
    const sharedImgDir = path.join(root, 'images')
    await fs.mkdir(imgDir1, { recursive: true })
    await fs.mkdir(ch2Dir, { recursive: true })
    await fs.mkdir(sharedImgDir, { recursive: true })

    const pngHeader = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a])
    await fs.writeFile(path.join(imgDir1, 'fig1.png'), pngHeader)
    await fs.writeFile(path.join(sharedImgDir, 'arch.png'), pngHeader)

    const outsideSecret = path.join(os.tmpdir(), 'inkiva-secret-outside.png')
    await fs.writeFile(outsideSecret, pngHeader)

    const ch1Path = path.join(ch1Dir, '01.md')
    const ch2Path = path.join(ch2Dir, '02.md')
    const ch1Raw = [
      '---',
      'title: Chapter 1',
      '---',
      '# Getting Started',
      '',
      '## Overview',
      '',
      '![Fig 1](assets/fig1.png)',
      '',
      'Jump to [Overview](#overview).',
      '',
      '```md',
      '![ignored-in-code](assets/not-touched.png)',
      '```'
    ].join('\n')
    const ch2Raw = [
      '---',
      'title: Chapter 2',
      '---',
      '# Deep Dive',
      '',
      '## Overview',
      '',
      '<img src="../images/arch.png" alt="Arch" />',
      '![Escape](../../../inkiva-secret-outside.png)',
      '![Remote](https://example.com/banner.png)',
      '',
      'See [Overview](#overview).'
    ].join('\n')

    await fs.writeFile(ch1Path, ch1Raw, 'utf8')
    await fs.writeFile(ch2Path, ch2Raw, 'utf8')

    const merged = await mergeBookChapters({
      chapters: [ch1Path, ch2Path],
      baseDir: root,
      title: 'Inkiva Guide',
      author: 'Inkiva Team',
      language: 'en',
      includeCover: true,
      includeToc: true,
      pageBreakBetweenChapters: true
    })

    // Frontmatter stripped
    expect(merged.mergedMarkdown).not.toContain('title: Chapter 1')
    expect(merged.mergedMarkdown).not.toContain('title: Chapter 2')

    // Page break inserted between chapters
    expect(merged.mergedMarkdown).toContain('<!-- pagebreak -->')

    // Deduplicated anchors across chapters
    const ch1Overview = merged.chapters[0].headings.find((h) => h.text === 'Overview')
    const ch2Overview = merged.chapters[1].headings.find((h) => h.text === 'Overview')
    expect(ch1Overview?.id).toBe(generateGithubSlug('Overview'))
    expect(ch2Overview?.id).toBe(`${generateGithubSlug('Overview')}-1`)
    expect(ch1Overview?.id).not.toBe(ch2Overview?.id)

    // Master TOC includes both unique links
    expect(merged.tocHtml).toContain(`href="#${ch1Overview?.id}"`)
    expect(merged.tocHtml).toContain(`href="#${ch2Overview?.id}"`)

    // Local relative images rewritten; code block & remote left untouched; escape blocked
    expect(merged.chapters[0].localImages.length).toBe(1)
    expect(merged.chapters[1].localImages.length).toBe(1)
    expect(merged.escapedImages.some((p) => p.includes('inkiva-secret-outside.png'))).toBe(true)
    expect(merged.skippedRemote).toContain('https://example.com/banner.png')
    expect(merged.mergedMarkdown).toContain('![ignored-in-code](assets/not-touched.png)')
    expect(merged.chapters[1].normalizedMarkdown).toContain(`(#${ch2Overview?.id})`)

    // Source files stay strictly read-only
    expect(await fs.readFile(ch1Path, 'utf8')).toBe(ch1Raw)
    expect(await fs.readFile(ch2Path, 'utf8')).toBe(ch2Raw)
    await fs.rm(outsideSecret, { force: true })
  })
})

describe('BL-064 EPUB 3 lightweight container builder', () => {
  it('writes mimetype first and uncompressed, plus container.xml, content.opf, nav.xhtml, chapters, and bundled images', async() => {
    const dir = await makeTempDir()
    const imgPath = path.join(dir, 'diagram.png')
    const pngBytes = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0x00])
    await fs.writeFile(imgPath, pngBytes)

    const ch1Path = path.join(dir, '01.md')
    const ch2Path = path.join(dir, '02.md')
    await fs.writeFile(ch1Path, '# Chapter One\n\n## Intro\n\n![Dia](diagram.png)\n', 'utf8')
    await fs.writeFile(ch2Path, '# Chapter Two\n\n## Intro\n\nBody **bold** `code`.\n', 'utf8')

    const merged = await mergeBookChapters({
      chapters: [ch1Path, ch2Path],
      baseDir: dir,
      title: 'My <Book> & More',
      author: 'Jane Doe',
      language: 'zh-CN',
      includeCover: true,
      includeToc: true,
      pageBreakBetweenChapters: true
    })

    const epubBuffer = await buildEpub3Archive(merged)
    const entries = parseZipEntries(epubBuffer)

    // Spec rule: mimetype MUST be first entry and stored uncompressed (method === 0)
    expect(entries.length).toBeGreaterThanOrEqual(6)
    expect(entries[0].name).toBe('mimetype')
    expect(entries[0].method).toBe(0)
    expect(entries[0].data.toString('utf8')).toBe('application/epub+zip')

    const byName = new Map(entries.map((e) => [e.name, e]))
    expect(byName.has('META-INF/container.xml')).toBe(true)
    expect(byName.get('META-INF/container.xml')?.data.toString('utf8')).toContain('OEBPS/content.opf')

    const opf = byName.get('OEBPS/content.opf')?.data.toString('utf8') ?? ''
    expect(opf).toContain('My &lt;Book&gt; &amp; More')
    expect(opf).toContain('Jane Doe')
    expect(opf).toContain('zh-CN')
    expect(opf).toContain('properties="nav"')
    expect(opf).toContain('href="images/diagram.png"')
    expect(opf).toContain('chapter-001.xhtml')
    expect(opf).toContain('chapter-002.xhtml')

    const nav = byName.get('OEBPS/nav.xhtml')?.data.toString('utf8') ?? ''
    expect(nav).toContain('epub:type="toc"')
    expect(nav).toContain('chapter-001.xhtml#intro')
    expect(nav).toContain('chapter-002.xhtml#intro-1')

    const ch1Xhtml = byName.get('OEBPS/chapter-001.xhtml')?.data.toString('utf8') ?? ''
    expect(ch1Xhtml).toContain('id="intro"')
    expect(ch1Xhtml).toMatch(/src="images\/diagram(?:-[a-f0-9]+)?\.png"/)

    const imageEntry = entries.find((e) => e.name.startsWith('OEBPS/images/'))
    expect(imageEntry).toBeDefined()
    expect(imageEntry?.data.equals(pngBytes)).toBe(true)
  })

  it('escapes XHTML special characters safely inside chapter rendering', () => {
    const xhtml = renderChapterMarkdownToXhtml('# Title <script>\n\nParagraph with & and "quotes".', [
      { level: 1, text: 'Title <script>', baseSlug: 'title-script', id: 'title-script' }
    ], () => null)
    expect(xhtml).not.toContain('<script>')
    expect(xhtml).toContain('&lt;script&gt;')
    expect(xhtml).toContain('id="title-script"')
  })
})

describe('BL-064 BookExportService PDF & Pandoc EPUB orchestration', () => {
  it('merges chapters into isolated print page PDF and destroys page cleanly', async() => {
    const dir = await makeTempDir()
    const ch1 = path.join(dir, 'a.md')
    await fs.writeFile(ch1, '# Alpha\n\nHello\n', 'utf8')
    const outPdf = path.join(dir, 'book.pdf')

    const destroyMock = vi.fn(async() => {})
    const loadHtmlMock = vi.fn(async() => {})
    const printToPdfMock = vi.fn(async() => new Uint8Array([0x25, 0x50, 0x44, 0x46]))

    const service = new BookExportService({
      renderBookToHtml: vi.fn(async(req) => `<html><body>${req.tocHtml}<article>${req.markdown}</article></body></html>`),
      createPrintPage: () => ({
        loadHtml: loadHtmlMock,
        printToPdf: printToPdfMock,
        destroy: destroyMock
      }),
      checkPandoc: async() => ({ available: false })
    })

    const res = await service.exportBook({
      chapters: [ch1],
      baseDir: dir,
      targetPath: outPdf,
      format: 'pdf',
      title: 'Alpha Book',
      includeCover: false,
      includeToc: true,
      pageBreakBetweenChapters: true,
      blockRemoteImages: true
    })

    expect(res.ok).toBe(true)
    expect(res.filePath).toBe(outPdf)
    expect(loadHtmlMock).toHaveBeenCalledWith(expect.any(String), { blockRemoteImages: true })
    expect(destroyMock).toHaveBeenCalledTimes(1)
    expect((await fs.readFile(outPdf)).subarray(0, 4).toString('utf8')).toBe('%PDF')
  })

  it('invokes Pandoc with shell: false when available and falls back to built-in EPUB 3 when unavailable', async() => {
    const dir = await makeTempDir()
    const ch1 = path.join(dir, 'a.md')
    await fs.writeFile(ch1, '# Chapter A\n\nText\n', 'utf8')

    // 1. Built-in fallback when pandoc is unavailable
    const outBuiltin = path.join(dir, 'builtin.epub')
    const builtinService = new BookExportService({
      renderBookToHtml: async() => '',
      checkPandoc: async() => ({ available: false })
    })
    const builtinRes = await builtinService.exportBook({
      chapters: [ch1],
      baseDir: dir,
      targetPath: outBuiltin,
      format: 'epub',
      title: 'Fallback Book',
      includeCover: true,
      includeToc: true,
      pageBreakBetweenChapters: true,
      blockRemoteImages: true,
      epubEngine: 'auto'
    })
    expect(builtinRes.ok).toBe(true)
    expect(builtinRes.epubEngineUsed).toBe('builtin')
    const builtinEntries = parseZipEntries(await fs.readFile(outBuiltin))
    expect(builtinEntries[0].name).toBe('mimetype')

    // 2. Pandoc path verifies shell: false & epub3 arguments
    const spawnCalls: Array<{ cmd: string; args: string[]; shell: unknown }> = []
    const outPandoc = path.join(dir, 'pandoc.epub')
    const pandocService = new BookExportService({
      renderBookToHtml: async() => '',
      checkPandoc: async() => ({ available: true, version: '3.2' }),
      spawnPandoc: (cmd, args, opts) => {
        spawnCalls.push({ cmd, args, shell: opts.shell })
        const child = new EventEmitter() as EventEmitter & {
          stdin: EventEmitter & { end: (content: string) => void }
          stderr: EventEmitter
          kill: () => boolean
        }
        const outIdx = args.indexOf('-o')
        const tmpFile = outIdx !== -1 ? args[outIdx + 1] : ''
        child.stdin = Object.assign(new EventEmitter(), {
          end: () => {
            void fs.writeFile(tmpFile, Buffer.from('PK_FAKE_EPUB')).then(() => {
              child.emit('close', 0, null)
            })
          }
        })
        child.stderr = new EventEmitter()
        child.kill = () => true
        return child as unknown as ReturnType<typeof spawn>
      }
    })

    const pandocRes = await pandocService.exportBook({
      chapters: [ch1],
      baseDir: dir,
      targetPath: outPandoc,
      format: 'epub',
      title: 'Pandoc Book',
      author: 'Author',
      language: 'en',
      includeCover: true,
      includeToc: true,
      pageBreakBetweenChapters: true,
      blockRemoteImages: true,
      epubEngine: 'auto'
    })

    expect(pandocRes.ok).toBe(true)
    expect(pandocRes.epubEngineUsed).toBe('pandoc')
    expect(spawnCalls).toHaveLength(1)
    expect(spawnCalls[0].shell).toBe(false)
    expect(spawnCalls[0].args).toContain('epub3')
    expect(spawnCalls[0].args).toContain('--toc')
    expect(spawnCalls[0].args.some((a) => a.startsWith('--resource-path='))).toBe(true)
  })

  it('sanitizes EPUB chapter links with a strict protocol allowlist', async() => {
    const { renderChapterMarkdownToXhtml } = await import('../../../src/main/bookExport/bookEpubService')
    const markdown = [
      '[data-html](data:text/html,<b>hi</b>)',
      '[data-html-enc](data:text/html,<script>alert%281%29</script>)',
      '[data-svg](data:image/svg+xml;base64,PHN2Zz4=)',
      '[data-xhtml](data:application/xhtml+xml,<html/>)',
      '[js](javascript:alert%281%29)',
      '[vbs](vbscript:msgbox%281%29)',
      '[file](file:///etc/passwd)',
      '[entity](&#106;avascript:alert%281%29)',
      '[http](http://example.com/a)',
      '[https](https://example.com/b)',
      '[mail](mailto:test@example.com)',
      '[tel](tel:+1234567890)',
      '[hash](#section-1)',
      '[rel](./chapter-2.md)',
      '[sub](docs/guide.html)'
    ].join('\n\n')

    const xhtml = renderChapterMarkdownToXhtml(markdown, [], () => null)

    expect(xhtml).toContain('<a href="#">data-html</a>')
    expect(xhtml).toContain('<a href="#">data-html-enc</a>')
    expect(xhtml).toContain('<a href="#">data-svg</a>')
    expect(xhtml).toContain('<a href="#">data-xhtml</a>')
    expect(xhtml).toContain('<a href="#">js</a>')
    expect(xhtml).toContain('<a href="#">vbs</a>')
    expect(xhtml).toContain('<a href="#">file</a>')
    expect(xhtml).toContain('<a href="#">entity</a>')
    expect(xhtml).toContain('<a href="http://example.com/a">http</a>')
    expect(xhtml).toContain('<a href="https://example.com/b">https</a>')
    expect(xhtml).toContain('<a href="mailto:test@example.com">mail</a>')
    expect(xhtml).toContain('<a href="tel:+1234567890">tel</a>')
    expect(xhtml).toContain('<a href="#section-1">hash</a>')
    expect(xhtml).toContain('<a href="./chapter-2.md">rel</a>')
    expect(xhtml).toContain('<a href="docs/guide.html">sub</a>')
  })
})
