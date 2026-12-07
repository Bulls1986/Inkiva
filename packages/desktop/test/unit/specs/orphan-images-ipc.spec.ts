import { describe, expect, it, vi } from 'vitest'
import path from 'node:path'

vi.mock('ced', () => ({ default: () => 'UTF-8' }))

describe('OrphanImages IPC contract and runtime payload validation (ARCH-02)', () => {
  it('registers strongly typed orphan-images channels in shared IPC types', async() => {
    const mod = await import('@shared/types/orphanImages')
    expect(mod.ORPHAN_IMAGES_CHANNELS).toEqual({
      scan: 'mt::orphan-images::scan',
      trash: 'mt::orphan-images::trash'
    })
  })

  it('validates scan and trash IPC payloads at runtime before reaching OrphanImageService', async() => {
    const ipcMod = await import('main_renderer/orphanImages/ipcHandlers')
    const service = {
      scan: vi.fn(async() => ({
        scanId: 'scan-1',
        mode: 'folder' as const,
        rootPath: path.resolve('docs'),
        documentPath: path.resolve('docs', 'guide.md'),
        scannedDirectories: ['./guide.assets/'],
        checkedDocumentCount: 1,
        dirtyBufferCount: 0,
        unreadableFiles: [],
        orphans: [],
        skippedReferenced: [],
        warnings: []
      })),
      trash: vi.fn(async() => ({
        trashedCount: 0,
        skippedCount: 0,
        failedCount: 0,
        outcomes: []
      }))
    }

    const handlers = ipcMod.createOrphanImageHandlers(service, 7)
    await expect(handlers.scan(null)).rejects.toThrow(TypeError)
    await expect(handlers.scan({ rootPath: 'relative/path', currentFilePath: null })).rejects.toThrow(TypeError)
    await expect(handlers.trash({ rootPath: null, currentFilePath: null, filePaths: ['relative.png'] })).rejects.toThrow(TypeError)

    const rootPath = path.resolve('docs')
    const docPath = path.resolve('docs', 'guide.md')
    await handlers.scan({ rootPath, currentFilePath: docPath })
    expect(service.scan).toHaveBeenCalledWith(
      expect.objectContaining({ rootPath, currentFilePath: docPath }),
      7
    )
  })
})
