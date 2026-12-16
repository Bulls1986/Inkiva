import { describe, expect, it, vi } from 'vitest'
import fs from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'
import {
  BatchExportService,
  resolveBatchOutputPath,
  scanDirectoryMarkdownFiles
} from '../../../src/main/batchExport/batchExportService'

describe('BL-028a: single-directory non-recursive batch export', () => {
  it('scans only top-level .md/.markdown files and ignores subdirectories and non-markdown files', async() => {
    const tmpDir = await fs.mkdtemp(path.join(os.tmpdir(), 'inkiva-bl028a-scan-'))
    try {
      await fs.writeFile(path.join(tmpDir, 'b-second.md'), '# B')
      await fs.writeFile(path.join(tmpDir, 'a-first.markdown'), '# A')
      await fs.writeFile(path.join(tmpDir, 'notes.txt'), 'ignore me')
      await fs.writeFile(path.join(tmpDir, 'cover.png'), 'png')
      const subDir = path.join(tmpDir, 'nested')
      await fs.mkdir(subDir)
      await fs.writeFile(path.join(subDir, 'deep.md'), '# Deep')

      const result = await scanDirectoryMarkdownFiles(tmpDir)
      expect(result.dirPath).toBe(path.resolve(tmpDir))
      expect(result.files.map((f) => f.filename)).toEqual(['a-first.markdown', 'b-second.md'])
      expect(result.files.every((f) => path.dirname(f.path) === path.resolve(tmpDir))).toBe(true)
    } finally {
      await fs.rm(tmpDir, { recursive: true, force: true })
    }
  })

  it('rejects relative directory paths and non-directory targets', async() => {
    await expect(scanDirectoryMarkdownFiles('relative/dir')).rejects.toThrow()
    const tmpFile = path.join(os.tmpdir(), `inkiva-bl028a-file-${Date.now()}.md`)
    await fs.writeFile(tmpFile, '# Hi')
    try {
      await expect(scanDirectoryMarkdownFiles(tmpFile)).rejects.toThrow()
    } finally {
      await fs.rm(tmpFile, { force: true })
    }
  })

  it('resolves output paths safely within outputDir and deduplicates stem collisions', () => {
    const outputDir = path.resolve('/tmp/inkiva-out')
    const used = new Set<string>()

    const p1 = resolveBatchOutputPath(outputDir, '/docs/readme.md', 'pdf', used)
    const p2 = resolveBatchOutputPath(outputDir, '/docs/readme.markdown', 'pdf', used)
    const p3 = resolveBatchOutputPath(outputDir, '/docs/guide.md', 'styledHtml', used)

    expect(p1).toBe(path.join(outputDir, 'readme.pdf'))
    expect(p2).toBe(path.join(outputDir, 'readme (1).pdf'))
    expect(p3).toBe(path.join(outputDir, 'guide.html'))
    expect(() => resolveBatchOutputPath('relative/out', '/docs/a.md', 'pdf', used)).toThrow()
  })

  it('enforces strict serial concurrency=1 for PDF export and propagates blockRemoteImages', async() => {
    const tmpDir = await fs.mkdtemp(path.join(os.tmpdir(), 'inkiva-bl028a-serial-'))
    const outDir = path.join(tmpDir, 'out')
    await fs.mkdir(outDir)
    const f1 = path.join(tmpDir, '01.md')
    const f2 = path.join(tmpDir, '02.md')
    const f3 = path.join(tmpDir, '03.md')
    await fs.writeFile(f1, '# 1')
    await fs.writeFile(f2, '# 2')
    await fs.writeFile(f3, '# 3')

    let active = 0
    let maxActive = 0
    const order: string[] = []
    const loadHtmlCalls: Array<{ blockRemoteImages?: boolean }> = []
    const destroyMock = vi.fn(async() => {})

    const service = new BatchExportService({
      renderMarkdownToHtml: async({ sourcePath }) => {
        active += 1
        maxActive = Math.max(maxActive, active)
        order.push(`render:${path.basename(sourcePath)}`)
        await new Promise((resolve) => setTimeout(resolve, 10))
        active -= 1
        return `<html><body>${path.basename(sourcePath)}</body></html>`
      },
      createPrintPage: () => ({
        loadHtml: async(_html, opts) => {
          active += 1
          maxActive = Math.max(maxActive, active)
          loadHtmlCalls.push({ blockRemoteImages: opts?.blockRemoteImages })
          await new Promise((resolve) => setTimeout(resolve, 10))
          active -= 1
        },
        printToPdf: async() => new Uint8Array([37, 80, 68, 70]),
        destroy: destroyMock
      }),
      writePdfFile: async(filePath, data) => {
        await fs.writeFile(filePath, data)
      }
    })

    const progressEvents: number[] = []
    try {
      const result = await service.start(
        {
          jobId: 'job-serial',
          dirPath: tmpDir,
          files: [f1, f2, f3],
          outputDir: outDir,
          format: 'pdf',
          blockRemoteImages: true
        },
        (p) => progressEvents.push(p.completed)
      )

      expect(maxActive).toBe(1)
      expect(order).toEqual(['render:01.md', 'render:02.md', 'render:03.md'])
      expect(destroyMock).toHaveBeenCalledTimes(3)
      expect(loadHtmlCalls).toEqual([
        { blockRemoteImages: true },
        { blockRemoteImages: true },
        { blockRemoteImages: true }
      ])
      expect(result.succeededCount).toBe(3)
      expect(result.failedCount).toBe(0)
      expect(result.cancelled).toBe(false)
      expect(progressEvents).toEqual([0, 1, 2, 3])
    } finally {
      await fs.rm(tmpDir, { recursive: true, force: true })
    }
  })

  it('continues remaining items on single-file failure and reports failure reasons in summary', async() => {
    const tmpDir = await fs.mkdtemp(path.join(os.tmpdir(), 'inkiva-bl028a-fail-'))
    const outDir = path.join(tmpDir, 'out')
    await fs.mkdir(outDir)
    const f1 = path.join(tmpDir, 'ok1.md')
    const f2 = path.join(tmpDir, 'bad.md')
    const f3 = path.join(tmpDir, 'ok2.md')
    await fs.writeFile(f1, '# OK 1')
    await fs.writeFile(f2, '# Bad')
    await fs.writeFile(f3, '# OK 2')

    const writeSelfContainedHtml = vi.fn(async({ filePath, html }: { filePath: string; html: string }) => {
      await fs.writeFile(filePath, html)
      return { filePath, missingCount: 0, embeddedLocalCount: 0, anomalies: [] }
    })

    const service = new BatchExportService({
      renderMarkdownToHtml: async({ sourcePath }) => {
        if (sourcePath === f2) {
          throw new Error('Mermaid syntax failure')
        }
        return `<html><body>${path.basename(sourcePath)}</body></html>`
      },
      writeSelfContainedHtml
    })

    try {
      const result = await service.start({
        jobId: 'job-fail',
        dirPath: tmpDir,
        files: [f1, f2, f3],
        outputDir: outDir,
        format: 'styledHtml',
        blockRemoteImages: false
      })

      expect(result.total).toBe(3)
      expect(result.succeededCount).toBe(2)
      expect(result.failedCount).toBe(1)
      expect(result.cancelled).toBe(false)
      expect(result.items[0]).toMatchObject({ filename: 'ok1.md', status: 'succeeded' })
      expect(result.items[1]).toMatchObject({
        filename: 'bad.md',
        status: 'failed',
        error: 'Mermaid syntax failure'
      })
      expect(result.items[2]).toMatchObject({ filename: 'ok2.md', status: 'succeeded' })
      expect(writeSelfContainedHtml).toHaveBeenCalledTimes(2)
      expect(writeSelfContainedHtml).toHaveBeenCalledWith(
        expect.objectContaining({
          selfContained: true,
          baseDir: path.resolve(tmpDir),
          blockRemoteImages: false
        })
      )
    } finally {
      await fs.rm(tmpDir, { recursive: true, force: true })
    }
  })

  it('stops remaining queue after current item finishes when cancelled', async() => {
    const tmpDir = await fs.mkdtemp(path.join(os.tmpdir(), 'inkiva-bl028a-cancel-'))
    const outDir = path.join(tmpDir, 'out')
    await fs.mkdir(outDir)
    const f1 = path.join(tmpDir, '01.md')
    const f2 = path.join(tmpDir, '02.md')
    const f3 = path.join(tmpDir, '03.md')
    await fs.writeFile(f1, '# 1')
    await fs.writeFile(f2, '# 2')
    await fs.writeFile(f3, '# 3')

    const rendered: string[] = []
    const service = new BatchExportService({
      renderMarkdownToHtml: async({ sourcePath }) => {
        rendered.push(path.basename(sourcePath))
        if (sourcePath === f1) {
          service.cancel('job-cancel')
        }
        return '<html><body>ok</body></html>'
      },
      writeSelfContainedHtml: async({ filePath, html }) => {
        await fs.writeFile(filePath, html)
        return { filePath, missingCount: 0, embeddedLocalCount: 0, anomalies: [] }
      }
    })

    try {
      const result = await service.start({
        jobId: 'job-cancel',
        dirPath: tmpDir,
        files: [f1, f2, f3],
        outputDir: outDir,
        format: 'styledHtml',
        blockRemoteImages: true
      })

      expect(rendered).toEqual(['01.md'])
      expect(result.cancelled).toBe(true)
      expect(result.succeededCount).toBe(1)
      expect(result.failedCount).toBe(0)
      expect(result.items.map((i) => i.status)).toEqual(['succeeded', 'cancelled', 'cancelled'])
    } finally {
      await fs.rm(tmpDir, { recursive: true, force: true })
    }
  })
})
