import { describe, expect, it, vi } from 'vitest'
import { PdfPreviewSession, type PdfPreviewSessionDeps, type PdfDocumentLike } from '@/services/pdfPreviewSession'
import { PdfPreviewService, type PdfPreviewServiceDeps } from '../../../src/main/pdfPreview/pdfPreviewService'

// Save-race: the document may change while the native dialog or the resource
// hashing is in flight. Proof at both layers:
//  - session: versions read *after* prepare are forwarded, and a changed document
//    never reaches commit;
//  - service: commit rejects a permit whose live versions differ, and writes
//    nothing; an unchanged document still writes the artifact bytes.

const BYTES = new Uint8Array([0x25, 0x50, 0x44, 0x46])
const KEY = { documentVersion: 'd1', settingsVersion: 's1', resourceVersion: 'r1' }

const doc = (): PdfDocumentLike => ({ numPages: 2, destroy: vi.fn(async() => undefined), renderPage: async() => undefined })

describe('session forwards versions read after prepare', () => {
  const make = (live: { documentVersion: string, settingsVersion: string, resourceVersion: string }) => {
    const commitSave = vi.fn(async() => ({ ok: true as const, status: 'saved' as const, filePath: '/tmp/x.pdf', byteLength: BYTES.length }))
    const deps: PdfPreviewSessionDeps = {
      generate: async() => ({ ok: true, previewId: 'p1', byteLength: BYTES.length }),
      read: async() => BYTES,
      save: vi.fn(),
      prepareSave: vi.fn(async() => ({ ok: true as const, status: 'prepared' as const, token: 't1' })),
      commitSave,
      cancel: () => undefined,
      release: () => undefined,
      openDocument: async() => doc()
    }
    const session = new PdfPreviewSession(deps)
    return { session, commitSave, live }
  }

  it('passes the live versions (not the click-time ones) to commit', async() => {
    const { session, commitSave } = make({ documentVersion: 'd2', settingsVersion: 's1', resourceVersion: 'r1' })
    await session.requestPreview({ html: '<html></html>', versions: KEY })
    const outcome = await session.save({
      defaultPath: '/tmp/x.pdf',
      readCurrentVersions: () => ({ documentVersion: 'd2', settingsVersion: 's1', resourceVersion: 'r1' })
    })
    expect(outcome).toBe('saved')
    expect(commitSave).toHaveBeenCalledWith(expect.objectContaining({
      token: 't1',
      currentDocumentVersion: 'd2'
    }))
  })

  it('a stale commit keeps the preview unsavable', async() => {
    const { session } = make({ documentVersion: 'd2', settingsVersion: 's1', resourceVersion: 'r1' })
    ;(session as unknown as { deps: PdfPreviewSessionDeps }).deps.commitSave = vi.fn(async() => (
      { ok: false as const, code: 'stale' as const, message: 'changed while the dialog was open' }
    ))
    await session.requestPreview({ html: '<html></html>', versions: KEY })
    const outcome = await session.save({
      defaultPath: '/tmp/x.pdf',
      readCurrentVersions: () => ({ documentVersion: 'd2', settingsVersion: 's1', resourceVersion: 'r1' })
    })
    expect(outcome).toBe('failed')
    expect(session.state.status).toBe('stale')
  })
})

describe('service commit permit', () => {
  const make = () => {
    const writes: Array<{ path: string, bytes: number }> = []
    const deps: PdfPreviewServiceDeps = {
      createPrintPage: () => ({
        loadHtml: async() => undefined,
        printToPdf: async() => BYTES,
        destroy: async() => undefined
      }),
      writeFile: async(p, data) => {
        writes.push({ path: p, bytes: data.byteLength })
      },
      showSaveDialog: async() => ({ canceled: false, filePath: '/tmp/out.pdf' })
    }
    return { service: new PdfPreviewService(deps), writes }
  }

  it('rejects a permit when the live document version moved during the dialog', async() => {
    const { service, writes } = make()
    const { previewId } = await service.generate({ ...KEY, html: '<html></html>' })
    const prepared = await service.prepareSave({ ...KEY, previewId, defaultPath: '/tmp/out.pdf' })
    expect(prepared).toMatchObject({ status: 'prepared' })
    const token = (prepared as { token: string }).token
    await expect(service.commitSave({
      ...KEY,
      token,
      previewId,
      currentDocumentVersion: 'd2',
      currentSettingsVersion: 's1'
    })).rejects.toMatchObject({ code: 'stale' })
    expect(writes).toEqual([])
  })

  it('rejects a permit when the live settings version moved during the dialog', async() => {
    const { service, writes } = make()
    const { previewId } = await service.generate({ ...KEY, html: '<html></html>' })
    const prepared = await service.prepareSave({ ...KEY, previewId, defaultPath: '/tmp/out.pdf' })
    expect(prepared).toMatchObject({ status: 'prepared' })
    const token = (prepared as { token: string }).token
    await expect(service.commitSave({
      ...KEY,
      token,
      previewId,
      currentDocumentVersion: 'd1',
      currentSettingsVersion: 's2'
    })).rejects.toMatchObject({ code: 'stale' })
    expect(writes).toEqual([])
  })

  it('writes the artifact bytes when nothing changed, and the permit is single-use', async() => {
    const { service, writes } = make()
    const { previewId } = await service.generate({ ...KEY, html: '<html></html>' })
    const prepared = await service.prepareSave({ ...KEY, previewId, defaultPath: '/tmp/out.pdf' })
    const token = (prepared as { token: string }).token
    const saved = await service.commitSave({
      ...KEY,
      token,
      previewId,
      currentDocumentVersion: 'd1',
      currentSettingsVersion: 's1'
    })
    expect(saved).toMatchObject({ status: 'saved', byteLength: BYTES.length })
    expect(writes).toEqual([{ path: '/tmp/out.pdf', bytes: BYTES.length }])
    await expect(service.commitSave({
      ...KEY, token, previewId, currentDocumentVersion: 'd1', currentSettingsVersion: 's1'
    })).rejects.toMatchObject({ code: 'stale' })
    expect(writes.length).toBe(1)
  })
})

describe('save permit hardening (B3, B4a)', () => {
  const build = (extra: Partial<PdfPreviewServiceDeps> = {}) => {
    const writes: string[] = []
    const deps: PdfPreviewServiceDeps = {
      createPrintPage: () => ({
        loadHtml: async() => undefined,
        printToPdf: async() => BYTES,
        destroy: async() => undefined
      }),
      writeFile: async(filePath) => { writes.push(filePath) },
      showSaveDialog: async() => ({ canceled: false, filePath: '/tmp/out.pdf' }),
      ...extra
    }
    return { service: new PdfPreviewService(deps), writes }
  }

  const permit = async(service: PdfPreviewService) => {
    const { previewId } = await service.generate({ ...KEY, html: '<html></html>' })
    const prepared = await service.prepareSave({ ...KEY, previewId, defaultPath: '/tmp/out.pdf' })
    return { previewId, token: (prepared as { token: string }).token }
  }

  it('refuses a permit when the live versions are missing (no "undefined means unchanged")', async() => {
    const { service, writes } = build()
    const { previewId, token } = await permit(service)
    await expect(service.commitSave({ token, previewId })).rejects.toMatchObject({ code: 'stale' })
    expect(writes).toEqual([])
  })

  it('refuses a permit when the owning window is gone', async() => {
    const { service, writes } = build({ isOwnerAlive: () => false })
    const { previewId, token } = await permit(service)
    await expect(service.commitSave({
      ...KEY, token, previewId, currentDocumentVersion: 'd1', currentSettingsVersion: 's1'
    })).rejects.toMatchObject({ code: 'stale' })
    expect(writes).toEqual([])
  })

  it('revokePending drops a parked permit so the window close cannot write', async() => {
    const { service, writes } = build()
    const { previewId, token } = await permit(service)
    service.revokePending()
    await expect(service.commitSave({
      ...KEY, token, previewId, currentDocumentVersion: 'd1', currentSettingsVersion: 's1'
    })).rejects.toMatchObject({ code: 'stale' })
    expect(writes).toEqual([])
  })

  it('the legacy single-phase save also refuses when the live versions are missing', async() => {
    const { service, writes } = build()
    const { previewId } = await permit(service)
    await expect(service.save({ ...KEY, previewId, defaultPath: '/tmp/out.pdf' }))
      .rejects.toMatchObject({ code: 'stale' })
    expect(writes).toEqual([])
  })
})
