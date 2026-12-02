import { describe, expect, it } from 'vitest'
import {
  DEFAULT_PAGE_NUMBER_PATTERN,
  PAGE_NUMBER_FOOTER_FONT_PX,
  getPageNumberPrintOptions
} from '../../../src/main/pdfPreview/pageNumberTemplate'
import {
  PdfPreviewService,
  type PdfPreviewServiceDeps
} from '../../../src/main/pdfPreview/pdfPreviewService'

// P5 page numbers ride in Chromium's own header/footer band. Measured on
// Windows x64 (Electron 42.1.0, see the v0.7.0 P5 spike): the band sits inside
// the CSS @page margin, so the body and the existing CSS footer are not
// reflowed, and the number is drawn on every page with the real total.

describe('getPageNumberPrintOptions', () => {
  it('adds nothing at all when page numbers are off', () => {
    expect(getPageNumberPrintOptions(undefined, '第 %page% / %total% 页')).toEqual({})
    expect(getPageNumberPrintOptions(false, '第 %page% / %total% 页')).toEqual({})
  })

  it('enables the footer band with an empty header', () => {
    const options = getPageNumberPrintOptions(true, '第 %page% / %total% 页') as {
      displayHeaderFooter: boolean
      headerTemplate: string
      footerTemplate: string
    }
    expect(options.displayHeaderFooter).toBe(true)
    // Chromium prints its default title/date header unless a template is given.
    expect(options.headerTemplate).toBeDefined()
    expect(options.headerTemplate).not.toMatch(/pageNumber|totalPages|Date|Title/)
    expect(options.footerTemplate).toContain('pageNumber')
    expect(options.footerTemplate).toContain('totalPages')
    expect(options.footerTemplate).not.toContain('%page%')
    expect(options.footerTemplate).not.toContain('%total%')
  })

  it('sizes the band explicitly and uses a CJK-capable font stack', () => {
    const options = getPageNumberPrintOptions(true, '第 %page% / %total% 页') as {
      footerTemplate: string
    }
    expect(options.footerTemplate).toContain('font-size:' + PAGE_NUMBER_FOOTER_FONT_PX + 'px')
    expect(options.footerTemplate.toLowerCase()).toMatch(/font-family:[^;]*yahei/)
  })

  it('renders the localized text and escapes every literal character', () => {
    const german = getPageNumberPrintOptions(true, 'Seite %page% von %total%') as {
      footerTemplate: string
    }
    expect(german.footerTemplate).toContain('Seite ')
    expect(german.footerTemplate).toContain(' von')

    const hostile = getPageNumberPrintOptions(true, '<img src=x onerror=alert(1)> %page%') as {
      footerTemplate: string
    }
    expect(hostile.footerTemplate).not.toContain('<img')
    expect(hostile.footerTemplate).toContain('&lt;img')
    expect(hostile.footerTemplate).toContain('class="pageNumber"')
  })

  it('falls back to a neutral pattern when no label is supplied', () => {
    const options = getPageNumberPrintOptions(true, '') as { footerTemplate: string }
    const prefix = DEFAULT_PAGE_NUMBER_PATTERN.split('%page%')[0]
    expect(options.footerTemplate).toContain(prefix)
    expect(options.footerTemplate).toContain('class="pageNumber"')
    expect(options.footerTemplate).toContain('class="totalPages"')
  })
})

describe('page numbers reach the print job', () => {
  const KEY = { documentVersion: 'd1', settingsVersion: 's1', resourceVersion: 'r1' }

  const generateWith = async(pageOptions: Record<string, unknown> | undefined) => {
    const captured: Record<string, unknown>[] = []
    const deps: PdfPreviewServiceDeps = {
      createPrintPage: () => ({
        loadHtml: async() => undefined,
        printToPdf: async(printOptions: Record<string, unknown>) => {
          captured.push(printOptions)
          return new Uint8Array([0x25, 0x50, 0x44, 0x46])
        },
        destroy: async() => undefined
      }),
      writeFile: async() => undefined,
      showSaveDialog: async() => ({ canceled: true })
    }
    await new PdfPreviewService(deps).generate({
      ...KEY,
      html: '<html><body><p>正文</p></body></html>',
      pageOptions: pageOptions as never
    })
    return captured[0] as Record<string, unknown>
  }

  it('turns the footer band on for a page-numbered preview', async() => {
    const options = await generateWith({
      pageSize: 'A4',
      pageNumbers: true,
      pageNumberPattern: '第 %page% / %total% 页'
    })
    expect(options.displayHeaderFooter).toBe(true)
    expect(String(options.footerTemplate)).toContain('class="pageNumber"')
    // Existing artifact guarantees must survive: tagged PDF + outlines + paint.
    expect(options.printBackground).toBe(true)
    expect(options.generateTaggedPDF).toBe(true)
    expect(options.generateDocumentOutline).toBe(true)
    expect(options.pageSize).toBe('A4')
  })

  it('refuses to write a numbered artifact the renderer never measured', async() => {
    const writes: string[] = []
    const deps: PdfPreviewServiceDeps = {
      createPrintPage: () => ({
        loadHtml: async() => undefined,
        printToPdf: async() => new Uint8Array([0x25, 0x50, 0x44, 0x46]),
        destroy: async() => undefined
      }),
      writeFile: async(filePath: string) => {
        writes.push(filePath)
      },
      showSaveDialog: async() => ({ canceled: false, filePath: '/tmp/out.pdf' })
    }
    const service = new PdfPreviewService(deps)
    const { previewId } = await service.generate({
      ...KEY,
      html: '<html></html>',
      pageOptions: { pageNumbers: true, pageNumberPattern: '第 %page% / %total% 页' }
    })

    await expect(
      service.save({
        ...KEY,
        previewId,
        defaultPath: '/tmp/out.pdf',
        currentDocumentVersion: KEY.documentVersion,
        currentSettingsVersion: KEY.settingsVersion
      })
    ).rejects.toMatchObject({ code: 'layout-unverified' })
    await expect(
      service.prepareSave({
        ...KEY,
        previewId,
        defaultPath: '/tmp/out.pdf'
      })
    ).rejects.toMatchObject({ code: 'layout-unverified' })
    expect(writes).toEqual([])

    const saved = await service.save({
      ...KEY,
      previewId,
      defaultPath: '/tmp/out.pdf',
      currentDocumentVersion: KEY.documentVersion,
      currentSettingsVersion: KEY.settingsVersion,
      layoutChecked: true
    })
    expect(saved).toMatchObject({ status: 'saved' })
    expect(writes).toEqual(['/tmp/out.pdf'])
  })

  it('does not require the flag when page numbers are off', async() => {
    const writes: string[] = []
    const service = new PdfPreviewService({
      createPrintPage: () => ({
        loadHtml: async() => undefined,
        printToPdf: async() => new Uint8Array([0x25, 0x50, 0x44, 0x46]),
        destroy: async() => undefined
      }),
      writeFile: async(filePath: string) => {
        writes.push(filePath)
      },
      showSaveDialog: async() => ({ canceled: false, filePath: '/tmp/plain.pdf' })
    })
    const { previewId } = await service.generate({ ...KEY, html: '<html></html>' })
    const saved = await service.save({
      ...KEY,
      previewId,
      defaultPath: '/tmp/plain.pdf',
      currentDocumentVersion: KEY.documentVersion,
      currentSettingsVersion: KEY.settingsVersion
    })
    expect(saved).toMatchObject({ status: 'saved' })
    expect(writes).toEqual(['/tmp/plain.pdf'])
  })

  it('leaves the print job untouched when page numbers stay off', async() => {
    const options = await generateWith({ pageSize: 'A4' })
    expect(options.displayHeaderFooter).toBeUndefined()
    expect(options.footerTemplate).toBeUndefined()
    expect(options.headerTemplate).toBeUndefined()
  })
})
