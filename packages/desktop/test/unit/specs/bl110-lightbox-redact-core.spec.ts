import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { afterEach, describe, expect, it, vi } from 'vitest'
import {
  createLightboxRedactState,
  LightboxRedactController,
  pixelizeRgbaRegion,
  renderRedactCommandsToCanvas,
  resolveBitmapFormatFromPath,
  type Canvas2DLike
} from '@shared/lightboxRedact'
import {
  LIGHTBOX_REDACT_CHANNELS,
  toPlainLightboxRedactClearTabRequest,
  toPlainLightboxRedactOverwriteRequest,
  toPlainLightboxRedactRevertRequest
} from '@shared/types/lightboxRedact'
import type { IpcInvokeChannels } from '@shared/types/ipc'
import { LightboxRedactService } from '../../../src/main/lightboxRedact/lightboxRedactService'
import { documentEncryptionSessions } from '../../../src/main/encryption/encryptionSessionStore'

describe('BL-110 Track A: Canvas redaction state machine & atomic main-process writeback', () => {
  const tempDirs: string[] = []

  afterEach(() => {
    vi.restoreAllMocks()
    documentEncryptionSessions.clearAll()
    for (const dir of tempDirs.splice(0)) {
      fs.rmSync(dir, { recursive: true, force: true })
    }
  })

  it('supports deterministic mosaic, rect, and arrow commands with Undo/Redo and degenerate filtering', () => {
    const controller = new LightboxRedactController()
    expect(controller.getCommands()).toEqual([])
    expect(controller.canUndo()).toBe(false)
    expect(controller.canRedo()).toBe(false)

    // Degenerate zero-size rect is rejected without polluting history
    expect(
      controller.apply({
        id: 'empty-rect',
        tool: 'rect',
        x: 10,
        y: 10,
        width: 0,
        height: 0
      })
    ).toBe(false)
    expect(controller.canUndo()).toBe(false)

    expect(
      controller.apply({
        id: 'm1',
        tool: 'mosaic',
        x: 10,
        y: 12,
        width: 40,
        height: 24,
        blockSize: 8
      })
    ).toBe(true)
    expect(
      controller.apply({
        id: 'r1',
        tool: 'rect',
        x: 5,
        y: 6,
        width: 80,
        height: 30,
        color: '#D64545',
        lineWidth: 3
      })
    ).toBe(true)
    expect(
      controller.apply({
        id: 'a1',
        tool: 'arrow',
        x1: 20,
        y1: 20,
        x2: 90,
        y2: 60
      })
    ).toBe(true)

    expect(controller.getCommands().map((c) => c.id)).toEqual(['m1', 'r1', 'a1'])
    expect(controller.canUndo()).toBe(true)

    controller.undo()
    expect(controller.getCommands().map((c) => c.id)).toEqual(['m1', 'r1'])
    expect(controller.canRedo()).toBe(true)

    controller.redo()
    expect(controller.getCommands().map((c) => c.id)).toEqual(['m1', 'r1', 'a1'])

    // New mutation after undo clears redo stack
    controller.undo()
    expect(
      controller.remove('m1')
    ).toBe(true)
    expect(controller.getCommands().map((c) => c.id)).toEqual(['r1'])
    expect(controller.canRedo()).toBe(false)

    // Functional state transitions stay pure
    const s0 = createLightboxRedactState()
    expect(s0.commands).toEqual([])
  })

  it('pixelizes RGBA blocks deterministically and renders mosaic/rect/arrow to Canvas 2D', () => {
    // 2x2 pixels in RGBA: top-left (200,0,0,255), others (0,0,0,255) -> avg R = 50
    const rgba = new Uint8ClampedArray([
      200, 0, 0, 255,
      0, 0, 0, 255,
      0, 0, 0, 255,
      0, 0, 0, 255
    ])
    pixelizeRgbaRegion(rgba, 2, 2, { x: 0, y: 0, width: 2, height: 2, blockSize: 4 })
    expect(Array.from(rgba)).toEqual([
      50, 0, 0, 255,
      50, 0, 0, 255,
      50, 0, 0, 255,
      50, 0, 0, 255
    ])

    const fakeImageData = {
      width: 4,
      height: 4,
      data: new Uint8ClampedArray(4 * 4 * 4).fill(120)
    }
    const ctx: Canvas2DLike = {
      strokeStyle: '',
      fillStyle: '',
      lineWidth: 1,
      lineCap: 'butt',
      lineJoin: 'miter',
      save: vi.fn(),
      restore: vi.fn(),
      beginPath: vi.fn(),
      moveTo: vi.fn(),
      lineTo: vi.fn(),
      closePath: vi.fn(),
      stroke: vi.fn(),
      fill: vi.fn(),
      strokeRect: vi.fn(),
      getImageData: vi.fn(() => fakeImageData),
      putImageData: vi.fn()
    }

    renderRedactCommandsToCanvas(ctx, 100, 80, [
      { id: 'm', tool: 'mosaic', x: 2, y: 2, width: 4, height: 4, blockSize: 4 },
      { id: 'r', tool: 'rect', x: 10, y: 12, width: 20, height: 15, color: '#D64545', lineWidth: 3 },
      { id: 'a', tool: 'arrow', x1: 10, y1: 10, x2: 50, y2: 10, color: '#D64545', lineWidth: 3 }
    ])

    expect(ctx.getImageData).toHaveBeenCalledTimes(1)
    expect(ctx.putImageData).toHaveBeenCalledTimes(1)
    expect(ctx.strokeRect).toHaveBeenCalledWith(10, 12, 20, 15)
    expect(ctx.moveTo).toHaveBeenCalled()
    expect(ctx.lineTo).toHaveBeenCalled()
    expect(ctx.fill).toHaveBeenCalled()
  })

  it('allows only PNG/JPEG/WEBP and rejects GIF/SVG formats', () => {
    expect(resolveBitmapFormatFromPath('/ws/.assets/shot.png')).toBe('image/png')
    expect(resolveBitmapFormatFromPath('/ws/.assets/shot.JPG')).toBe('image/jpeg')
    expect(resolveBitmapFormatFromPath('/ws/.assets/shot.jpeg')).toBe('image/jpeg')
    expect(resolveBitmapFormatFromPath('/ws/.assets/shot.webp')).toBe('image/webp')
    expect(resolveBitmapFormatFromPath('/ws/.assets/anim.gif')).toBeNull()
    expect(resolveBitmapFormatFromPath('/ws/.assets/diagram.svg')).toBeNull()
    expect(resolveBitmapFormatFromPath('/ws/note.md')).toBeNull()
  })

  it('blocks path traversal, symlink escape, GIF/SVG, and BL-075 encrypted contexts in main process', async() => {
    const tmpRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'inkiva-bl110-sec-'))
    tempDirs.push(tmpRoot)
    const workspaceDir = path.join(tmpRoot, 'ws')
    const assetsDir = path.join(workspaceDir, '.assets')
    const outsideDir = path.join(tmpRoot, 'outside')
    const backupDir = path.join(tmpRoot, 'backups')
    fs.mkdirSync(assetsDir, { recursive: true })
    fs.mkdirSync(outsideDir, { recursive: true })

    const outsideImg = path.join(outsideDir, 'secret.png')
    const gifImg = path.join(assetsDir, 'anim.gif')
    const svgImg = path.join(assetsDir, 'vec.svg')
    const validImg = path.join(assetsDir, 'shot.png')
    const symlinkEscape = path.join(assetsDir, 'escape-link.png')
    fs.writeFileSync(outsideImg, Buffer.from([1, 2, 3]))
    fs.writeFileSync(gifImg, Buffer.from([4, 5, 6]))
    fs.writeFileSync(svgImg, '<svg/>')
    fs.writeFileSync(validImg, Buffer.from([7, 8, 9]))
    fs.symlinkSync(outsideImg, symlinkEscape)

    const service = new LightboxRedactService({ backupRootDir: backupDir })

    // 1. GIF & SVG blocked
    const gifRes = await service.overwriteBitmap({
      tabId: 'tab-1',
      workspaceRoot: workspaceDir,
      imagePath: '.assets/anim.gif',
      data: Buffer.from([9, 9])
    })
    expect(gifRes.ok).toBe(false)
    expect(gifRes.errorCode).toBe('unsupported-format')

    const svgRes = await service.overwriteBitmap({
      tabId: 'tab-1',
      workspaceRoot: workspaceDir,
      imagePath: '.assets/vec.svg',
      data: Buffer.from([9, 9])
    })
    expect(svgRes.ok).toBe(false)
    expect(svgRes.errorCode).toBe('unsupported-format')

    // 2. Relative ../ traversal blocked
    const traversalRes = await service.overwriteBitmap({
      tabId: 'tab-1',
      workspaceRoot: workspaceDir,
      imagePath: '../outside/secret.png',
      data: Buffer.from([9, 9])
    })
    expect(traversalRes.ok).toBe(false)
    expect(traversalRes.errorCode).toBe('path-escape')
    expect(fs.readFileSync(outsideImg)).toEqual(Buffer.from([1, 2, 3]))

    // 3. Symlink pointing outside workspace blocked via realpath
    const symlinkRes = await service.overwriteBitmap({
      tabId: 'tab-1',
      workspaceRoot: workspaceDir,
      imagePath: '.assets/escape-link.png',
      data: Buffer.from([9, 9])
    })
    expect(symlinkRes.ok).toBe(false)
    expect(symlinkRes.errorCode).toBe('symlink-escape')
    expect(fs.readFileSync(outsideImg)).toEqual(Buffer.from([1, 2, 3]))

    // 4. BL-075 encrypted document context blocked (both explicit flag and session store)
    const encFlagRes = await service.overwriteBitmap({
      tabId: 'tab-enc',
      workspaceRoot: workspaceDir,
      documentPath: path.join(workspaceDir, 'secret.md'),
      imagePath: '.assets/shot.png',
      data: Buffer.from([9, 9]),
      isEncryptedDocument: true
    })
    expect(encFlagRes.ok).toBe(false)
    expect(encFlagRes.errorCode).toBe('encrypted-blocked')

    documentEncryptionSessions.markEncryptedPath(path.join(workspaceDir, 'locked.md'))
    const encStoreRes = await service.overwriteBitmap({
      tabId: 'tab-2',
      workspaceRoot: workspaceDir,
      documentPath: path.join(workspaceDir, 'locked.md'),
      imagePath: '.assets/shot.png',
      data: Buffer.from([9, 9])
    })
    expect(encStoreRes.ok).toBe(false)
    expect(encStoreRes.errorCode).toBe('encrypted-blocked')
    expect(fs.readFileSync(validImg)).toEqual(Buffer.from([7, 8, 9]))
  })

  it('performs atomic .tmp->rename overwrite with session backup, revert restoration, and auto-cleanup', async() => {
    const tmpRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'inkiva-bl110-atomic-'))
    tempDirs.push(tmpRoot)
    const workspaceDir = path.join(tmpRoot, 'ws')
    const assetsDir = path.join(workspaceDir, 'doc.assets')
    const backupDir = path.join(tmpRoot, 'backups')
    fs.mkdirSync(assetsDir, { recursive: true })

    const docPath = path.join(workspaceDir, 'doc.md')
    const imgPath = path.join(assetsDir, 'capture.png')
    const originalBytes = Buffer.from([137, 80, 78, 71, 1, 2, 3, 4])
    const redactedBytes = Buffer.from([137, 80, 78, 71, 99, 98, 97, 96])
    fs.writeFileSync(docPath, '# Demo\n![](doc.assets/capture.png)\n')
    fs.writeFileSync(imgPath, originalBytes)

    const service = new LightboxRedactService({ backupRootDir: backupDir })
    const overwriteRes = await service.overwriteBitmap({
      tabId: 'tab-ok',
      windowId: 7,
      documentPath: docPath,
      imagePath: 'doc.assets/capture.png',
      data: redactedBytes
    })

    expect(overwriteRes.ok).toBe(true)
    expect(overwriteRes.mimeType).toBe('image/png')
    expect(overwriteRes.backupToken).toBeTruthy()
    expect(overwriteRes.canRevert).toBe(true)
    expect(fs.readFileSync(imgPath)).toEqual(redactedBytes)
    // No lingering .tmp artifacts in target dir
    expect(fs.readdirSync(assetsDir)).toEqual(['capture.png'])

    // Backup exists in session slot
    const backupToken = overwriteRes.backupToken ?? ''
    expect(fs.readdirSync(backupDir).length).toBeGreaterThanOrEqual(1)

    // Revert restores exact original bytes and clears consumed backup
    const revertRes = await service.revertBitmap({
      tabId: 'tab-ok',
      backupToken
    })
    expect(revertRes.ok).toBe(true)
    expect(revertRes.restoredBytes).toBe(originalBytes.length)
    expect(fs.readFileSync(imgPath)).toEqual(originalBytes)

    // Second overwrite + clearTab removes unconsumed temporary backup file
    const secondRes = await service.overwriteBitmap({
      tabId: 'tab-ok',
      windowId: 7,
      workspaceRoot: workspaceDir,
      imagePath: imgPath,
      data: redactedBytes
    })
    expect(secondRes.ok).toBe(true)
    expect(service.getBackupCountForTab('tab-ok')).toBe(1)

    await service.clearTabBackups('tab-ok')
    expect(service.getBackupCountForTab('tab-ok')).toBe(0)
    expect(fs.readdirSync(backupDir)).toEqual([])

    // Window close backup cleanup removes orphaned window backups
    const thirdRes = await service.overwriteBitmap({
      tabId: 'tab-win',
      windowId: 19,
      workspaceRoot: workspaceDir,
      imagePath: imgPath,
      data: redactedBytes
    })
    expect(thirdRes.ok).toBe(true)
    expect(fs.readdirSync(backupDir).length).toBe(1)
    await service.clearWindowBackups(19)
    expect(service.getBackupCountForTab('tab-win')).toBe(0)
    expect(fs.readdirSync(backupDir)).toEqual([])

    // Read-only image files are rejected cleanly without corrupting backups or file
    if (process.getuid?.() !== 0) {
      fs.chmodSync(imgPath, 0o444)
      try {
        const roRes = await service.overwriteBitmap({
          tabId: 'tab-ro',
          workspaceRoot: workspaceDir,
          imagePath: imgPath,
          data: originalBytes
        })
        expect(roRes.ok).toBe(false)
        expect(roRes.errorCode).toBe('read-only')
        expect(service.getBackupCountForTab('tab-ro')).toBe(0)
      } finally {
        fs.chmodSync(imgPath, 0o644)
      }
    }
  })

  it('closes IPC contracts and structuredClone-safe payload sanitizers without touching UI lightbox shells', () => {
    expect(LIGHTBOX_REDACT_CHANNELS.overwrite).toBe('mt::lightbox-redact::overwrite')
    expect(LIGHTBOX_REDACT_CHANNELS.revert).toBe('mt::lightbox-redact::revert')
    expect(LIGHTBOX_REDACT_CHANNELS.clearTab).toBe('mt::lightbox-redact::clear-tab')

    type OverwriteArgs = IpcInvokeChannels['mt::lightbox-redact::overwrite']['args']
    type RevertArgs = IpcInvokeChannels['mt::lightbox-redact::revert']['args']
    type ClearArgs = IpcInvokeChannels['mt::lightbox-redact::clear-tab']['args']

    const sourceBytes = new Uint8Array([1, 2, 3])
    const overwriteReq: OverwriteArgs = [
      toPlainLightboxRedactOverwriteRequest({
        tabId: 'tab-1',
        documentPath: '/ws/doc.md',
        workspaceRoot: '/ws',
        imagePath: '.assets/a.png',
        data: sourceBytes,
        isEncryptedDocument: false
      })
    ]
    sourceBytes[0] = 99
    expect(overwriteReq[0].data).toBeInstanceOf(Uint8Array)
    expect(Array.isArray(overwriteReq[0].data)).toBe(false)
    expect(overwriteReq[0].data).toEqual(new Uint8Array([1, 2, 3]))

    const fromArrayReq = toPlainLightboxRedactOverwriteRequest({
      tabId: 'tab-1',
      imagePath: '.assets/b.png',
      data: [10, 260, -1]
    })
    expect(fromArrayReq.data).toBeInstanceOf(Uint8Array)
    expect(fromArrayReq.data).toEqual(new Uint8Array([10, 4, 255]))

    const fromInvalidReq = toPlainLightboxRedactOverwriteRequest({
      tabId: 'tab-1',
      imagePath: '.assets/c.png',
      data: null as unknown as Uint8Array
    })
    expect(fromInvalidReq.data).toBeInstanceOf(Uint8Array)
    expect(fromInvalidReq.data).toEqual(new Uint8Array(0))

    const revertReq: RevertArgs = [
      toPlainLightboxRedactRevertRequest({
        tabId: 'tab-1',
        backupToken: 'tok-1'
      })
    ]
    const clearReq: ClearArgs = [
      toPlainLightboxRedactClearTabRequest({
        tabId: 'tab-1'
      })
    ]

    expect(() => structuredClone(overwriteReq)).not.toThrow()
    expect(() => structuredClone(revertReq)).not.toThrow()
    expect(() => structuredClone(clearReq)).not.toThrow()
  })

  it('ignores forged renderer workspaceRoot in IPC overwrite handler and uses window root', async() => {
    vi.resetModules()
    const handlers = new Map<string, (event: unknown, req: unknown) => Promise<unknown>>()
    const overwriteBitmapMock = vi.fn().mockResolvedValue({
      ok: true,
      targetPath: '/trusted-root/.assets/pic.png',
      mimeType: 'image/png',
      backupToken: 'tok-trusted',
      canRevert: true
    })
    const clearWindowBackupsMock = vi.fn().mockResolvedValue(0)
    const resolveWindowWorkspaceRootMock = vi.fn().mockReturnValue('/trusted-root')

    vi.doMock('electron', () => ({
      ipcMain: {
        handle: (channel: string, listener: (event: unknown, req: unknown) => Promise<unknown>) => {
          handlers.set(channel, listener)
        }
      },
      BrowserWindow: {
        fromWebContents: vi.fn().mockReturnValue({ id: 42 })
      }
    }))
    vi.doMock('../../../src/main/ipc/workspaceRead', () => ({
      resolveWindowWorkspaceRoot: resolveWindowWorkspaceRootMock
    }))
    vi.doMock('../../../src/main/lightboxRedact/lightboxRedactService', () => ({
      sharedLightboxRedactService: {
        overwriteBitmap: overwriteBitmapMock,
        revertBitmap: vi.fn(),
        clearTabBackups: vi.fn(),
        clearWindowBackups: clearWindowBackupsMock
      }
    }))

    try {
      const { registerLightboxRedactHandlers } = await import('../../../src/main/ipc/lightboxRedact')
      registerLightboxRedactHandlers()

      const handler = handlers.get(LIGHTBOX_REDACT_CHANNELS.overwrite)
      expect(handler).toBeTypeOf('function')

      const event = {
        sender: {
          id: 7,
          once: vi.fn()
        }
      }
      await handler?.(event, {
        tabId: 'tab-1',
        workspaceRoot: '/etc/forged-root',
        imagePath: '.assets/pic.png',
        data: new Uint8Array([1, 2, 3])
      })

      expect(resolveWindowWorkspaceRootMock).toHaveBeenCalledWith(event)
      expect(overwriteBitmapMock).toHaveBeenCalledWith(
        expect.objectContaining({
          windowId: 42,
          workspaceRoot: '/trusted-root',
          imagePath: '.assets/pic.png'
        })
      )
      expect(overwriteBitmapMock.mock.calls[0]?.[0]?.workspaceRoot).not.toBe('/etc/forged-root')
    } finally {
      vi.doUnmock('electron')
      vi.doUnmock('../../../src/main/ipc/workspaceRead')
      vi.doUnmock('../../../src/main/lightboxRedact/lightboxRedactService')
      vi.resetModules()
    }
  })
})
