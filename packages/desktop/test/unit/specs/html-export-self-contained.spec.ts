// @vitest-environment node
import fs from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'
import { pathToFileURL } from 'node:url'
import { afterEach, describe, expect, it, vi } from 'vitest'
import {
  inspectHtmlExportAssets,
  streamFileAsBase64,
  writeSelfContainedHtmlFile
} from '../../../src/main/htmlExport/selfContainedHtml'

const tempDirs: string[] = []

const createTempDir = async(): Promise<string> => {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'inkiva-m1-html-export-'))
  tempDirs.push(dir)
  return dir
}

afterEach(async() => {
  await Promise.all(
    tempDirs.splice(0).map((dir) => fs.rm(dir, { recursive: true, force: true }))
  )
})

describe('BL-016a self-contained HTML main-process asset inspection and streaming export', () => {
  it('embeds local raster and SVG images as data:<mime>;base64 via streaming without altering remote/PlantUML URLs and replaces missing local images with readable placeholders', async() => {
    const dir = await createTempDir()
    const pngBytes = Buffer.from([
      0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0x00, 0x00, 0x00, 0x0d,
      0x49, 0x48, 0x44, 0x52, 0x01, 0x02, 0x03, 0x04
    ])
    const svgText = '<svg xmlns="http://www.w3.org/2000/svg" width="10" height="10"><script>alert(1)</script><rect width="10" height="10"/></svg>'
    const pngPath = path.join(dir, 'diagram.png')
    const svgPath = path.join(dir, 'vector.svg')
    await fs.writeFile(pngPath, pngBytes)
    await fs.writeFile(svgPath, svgText, 'utf8')

    const missingPath = path.join(dir, 'assets', 'deleted-flow.png')
    const pngUrl = pathToFileURL(pngPath).href
    const svgUrl = pathToFileURL(svgPath).href
    const missingUrl = pathToFileURL(missingPath).href
    const remoteUrl = 'https://cdn.example.com/hero.png'
    const plantumlUrl = 'https://www.plantuml.com/plantuml/svg/SyfFKj2rKt3CoKnELR1Io4ZDoSa70000'

    const html = [
      '<!DOCTYPE html><html><head><title>Doc</title></head><body>',
      '<article class="markdown-body">',
      `<p><img src="${pngUrl}" alt="Diagram"></p>`,
      `<p><img src="${svgUrl}" alt="Vector Logo"></p>`,
      `<p><img src="${missingUrl}" alt="Deleted Flow"></p>`,
      `<p><img src="${remoteUrl}" alt="Hero"></p>`,
      `<div class="plantuml"><img src="${plantumlUrl}"></div>`,
      '<div class="mermaid"><svg><rect width="20" height="20"/></svg></div>',
      '</article></body></html>'
    ].join('\n')

    const inspectResult = await inspectHtmlExportAssets({
      baseDir: dir,
      imageSources: [pngUrl, svgUrl, missingUrl, remoteUrl],
      mermaidCount: 1,
      plantumlCount: 1,
      hasMath: true,
      baseHtmlBytes: Buffer.byteLength(html, 'utf8')
    })

    expect(inspectResult.localImageCount).toBe(2)
    expect(inspectResult.anomalies.map((a) => a.kind)).toEqual([
      'missing',
      'remote',
      'plantuml'
    ])
    expect(inspectResult.singleImageOver10Mb).toBe(false)
    expect(inspectResult.totalOver25Mb).toBe(false)

    const outPath = path.join(dir, 'out', 'self-contained.html')
    const writeResult = await writeSelfContainedHtmlFile({
      filePath: outPath,
      html,
      selfContained: true,
      baseDir: dir
    })

    expect(writeResult.embeddedLocalCount).toBe(2)
    expect(writeResult.anomalies.map((a) => a.kind)).toEqual([
      'missing',
      'remote',
      'plantuml'
    ])

    const written = await fs.readFile(outPath, 'utf8')
    expect(written).toContain(`src="data:image/png;base64,${pngBytes.toString('base64')}"`)
    expect(written).toContain(`src="data:image/svg+xml;base64,${Buffer.from(svgText, 'utf8').toString('base64')}"`)
    expect(written).not.toContain(pngUrl)
    expect(written).not.toContain(svgUrl)
    // Missing local image becomes readable placeholder rather than blank <img>
    expect(written).not.toContain(missingUrl)
    expect(written).toContain('inkiva-missing-image')
    expect(written).toContain('Deleted Flow')
    // Remote and PlantUML URLs stay intact (Option B)
    expect(written).toContain(`src="${remoteUrl}"`)
    expect(written).toContain(`src="${plantumlUrl}"`)
    // Inline Mermaid SVG stays intact
    expect(written).toContain('<div class="mermaid"><svg>')
  })

  it('flags single image >10MB and total >25MB non-blockingly at exact boundaries', async() => {
    const dir = await createTempDir()
    const exact10Mb = 10 * 1024 * 1024
    const over10Mb = Math.ceil(10.1 * 1024 * 1024)
    const imgExact = path.join(dir, 'exact-10mb.png')
    const imgOver = path.join(dir, 'over-10mb.png')
    await fs.writeFile(imgExact, Buffer.alloc(exact10Mb, 1))
    await fs.writeFile(imgOver, Buffer.alloc(over10Mb, 2))

    const exactCheck = await inspectHtmlExportAssets({
      baseDir: dir,
      imageSources: [pathToFileURL(imgExact).href],
      mermaidCount: 0,
      plantumlCount: 0,
      hasMath: false,
      baseHtmlBytes: 2048
    })
    expect(exactCheck.singleImageOver10Mb).toBe(false)

    const overCheck = await inspectHtmlExportAssets({
      baseDir: dir,
      imageSources: [pathToFileURL(imgOver).href],
      mermaidCount: 0,
      plantumlCount: 0,
      hasMath: false,
      baseHtmlBytes: 2048
    })
    expect(overCheck.singleImageOver10Mb).toBe(true)

    const totalExact = await inspectHtmlExportAssets({
      baseDir: dir,
      imageSources: [],
      mermaidCount: 0,
      plantumlCount: 0,
      hasMath: false,
      baseHtmlBytes: 25 * 1024 * 1024
    })
    expect(totalExact.totalOver25Mb).toBe(false)

    const totalOver = await inspectHtmlExportAssets({
      baseDir: dir,
      imageSources: [pathToFileURL(imgExact).href, pathToFileURL(imgOver).href],
      mermaidCount: 0,
      plantumlCount: 0,
      hasMath: false,
      baseHtmlBytes: 2048
    })
    expect(totalOver.totalOver25Mb).toBe(true)
  })

  it('carries 0-2 remainder bytes across 4096-byte short reads without emitting mid-stream base64 padding', async() => {
    const payload = Buffer.alloc(4096 * 2 + 100)
    for (let i = 0; i < payload.length; i += 1) {
      payload[i] = (i * 31 + 7) & 0xff
    }

    const shortChunkSizes = [4096, 4096, 100]
    let offset = 0
    let chunkIdx = 0
    const fakeHandle = {
      read: vi.fn(async(target: Buffer, targetOffset: number, length: number) => {
        if (chunkIdx >= shortChunkSizes.length) {
          return { bytesRead: 0, buffer: target }
        }
        const toCopy = Math.min(shortChunkSizes[chunkIdx], length, payload.length - offset)
        chunkIdx += 1
        payload.copy(target, targetOffset, offset, offset + toCopy)
        offset += toCopy
        return { bytesRead: toCopy, buffer: target }
      }),
      close: vi.fn(async() => {})
    }

    const openSpy = vi.spyOn(fs, 'open').mockResolvedValue(fakeHandle as unknown as fs.FileHandle)
    const chunks: string[] = []
    try {
      await streamFileAsBase64('/mock/short-read.bin', async(chunk) => {
        chunks.push(chunk)
      })
    } finally {
      openSpy.mockRestore()
    }

    expect(chunks.length).toBeGreaterThan(1)
    for (const chunk of chunks.slice(0, -1)) {
      expect(chunk).not.toContain('=')
    }
    const combined = chunks.join('')
    expect(combined).toBe(payload.toString('base64'))
    expect(Buffer.from(combined, 'base64').equals(payload)).toBe(true)
  })

  it('decodes percent-encoded file:// URLs containing #, %, and spaces consistently during inspect and embed', async() => {
    const dir = await createTempDir()
    const pngBytes = Buffer.from([
      0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0x00, 0x00, 0x00, 0x0d,
      0x49, 0x48, 0x44, 0x52, 0x01, 0x02, 0x03, 0x04
    ])
    const fileName = 'my #1 100% chart.png'
    const pngPath = path.join(dir, fileName)
    await fs.writeFile(pngPath, pngBytes)
    const encodedUrl = `file://${pngPath.split(path.sep).map((s, i) => (i === 0 && /^[a-zA-Z]:$/.test(s) ? s : encodeURIComponent(s))).join(path.sep)}`
    const html = `<!DOCTYPE html><html><body><article class="markdown-body"><img src="${encodedUrl}" alt="Chart"></article></body></html>`

    const inspectResult = await inspectHtmlExportAssets({
      baseDir: dir,
      imageSources: [encodedUrl],
      mermaidCount: 0,
      plantumlCount: 0,
      hasMath: false,
      baseHtmlBytes: Buffer.byteLength(html, 'utf8')
    })
    expect(inspectResult.localImageCount).toBe(1)
    expect(inspectResult.anomalies).toEqual([])

    const outPath = path.join(dir, 'encoded.html')
    const writeResult = await writeSelfContainedHtmlFile({
      filePath: outPath,
      html,
      selfContained: true,
      baseDir: dir
    })
    expect(writeResult.embeddedLocalCount).toBe(1)
    expect(writeResult.missingCount).toBe(0)
    const written = await fs.readFile(outPath, 'utf8')
    expect(written).toContain(`src="data:image/png;base64,${pngBytes.toString('base64')}"`)
  })

  it('embeds .bmp/.avif/.ico and percent-encoded relative paths while blocking encoded ..%2F traversal', async() => {
    const outerDir = await createTempDir()
    const baseDir = path.join(outerDir, 'doc')
    await fs.mkdir(baseDir, { recursive: true })
    const bytes = Buffer.from([0x42, 0x4d, 0x06, 0x00, 0x00, 0x00])
    await fs.writeFile(path.join(baseDir, 'a.bmp'), bytes)
    await fs.writeFile(path.join(baseDir, 'b.avif'), bytes)
    await fs.writeFile(path.join(baseDir, 'c.ico'), bytes)
    await fs.writeFile(path.join(baseDir, 'my image.png'), bytes)
    await fs.writeFile(path.join(outerDir, 'secret.png'), bytes)

    const html = [
      '<!DOCTYPE html><html><body><article class="markdown-body">',
      '<img src="./a.bmp" alt="bmp">',
      '<img src="./b.avif" alt="avif">',
      '<img src="./c.ico" alt="ico">',
      '<img src="./my%20image.png" alt="space">',
      '<img src="..%2Fsecret.png" alt="escape">',
      '</article></body></html>'
    ].join('\n')

    const outPath = path.join(baseDir, 'out.html')
    const res = await writeSelfContainedHtmlFile({
      filePath: outPath,
      html,
      selfContained: true,
      baseDir
    })
    expect(res.embeddedLocalCount).toBe(4)
    expect(res.missingCount).toBe(1)
    expect(res.anomalies.map((a) => [a.kind, a.rawSrc])).toEqual([['missing', '..%2Fsecret.png']])

    const written = await fs.readFile(outPath, 'utf8')
    const b64 = bytes.toString('base64')
    expect(written).toContain(`src="data:image/bmp;base64,${b64}"`)
    expect(written).toContain(`src="data:image/avif;base64,${b64}"`)
    expect(written).toContain(`src="data:image/x-icon;base64,${b64}"`)
    expect(written).toContain(`src="data:image/png;base64,${b64}"`)
    expect(written).not.toContain('data:image/png;base64,' + b64 + '" alt="escape"')
  })

  it('rejects symlinks inside baseDir that resolve outside baseDir as missing (R5-6-2)', async() => {
    const outerDir = await createTempDir()
    const baseDir = path.join(outerDir, 'doc')
    await fs.mkdir(baseDir, { recursive: true })
    const secretBytes = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0x01])
    const outsidePng = path.join(outerDir, 'outside.png')
    await fs.writeFile(outsidePng, secretBytes)

    const linkPath = path.join(baseDir, 'escape-link.png')
    try {
      await fs.symlink(outsidePng, linkPath)
    } catch {
      return
    }

    const html = '<!DOCTYPE html><html><body><img src="./escape-link.png" alt="sym"></body></html>'
    const outPath = path.join(baseDir, 'out.html')
    const res = await writeSelfContainedHtmlFile({
      filePath: outPath,
      html,
      selfContained: true,
      baseDir
    })
    expect(res.embeddedLocalCount).toBe(0)
    expect(res.missingCount).toBe(1)
    expect(res.anomalies.map((a) => a.kind)).toEqual(['missing'])
    const written = await fs.readFile(outPath, 'utf8')
    expect(written).not.toContain(secretBytes.toString('base64'))
    expect(written).toContain('inkiva-missing-image')
  })
})
