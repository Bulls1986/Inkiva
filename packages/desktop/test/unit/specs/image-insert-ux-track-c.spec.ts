import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import {
  attachInkivayaImageTools,
  parseInlineImageSegments,
  type InkivayaImageToolsHandle
} from '@/editor/inkivayaImageTools'
import type { EditorHostPort } from '@/editor/EditorHostPort'
import { toLocalMediaUrl } from '@shared/media/localMediaUrl'

const mocks = vi.hoisted(() => ({
  handlers: new Map<string, (...args: unknown[]) => unknown>(),
  showOpenDialog: vi.fn(),
  fromWebContents: vi.fn(),
  userDataPath: ''
}))

vi.mock('electron', () => ({
  app: {
    getPath: vi.fn((name: string) => (name === 'userData' ? mocks.userDataPath || os.tmpdir() : os.tmpdir())),
    on: vi.fn(),
    isReady: vi.fn(() => true)
  },
  BrowserWindow: {
    fromWebContents: mocks.fromWebContents,
    getAllWindows: vi.fn(() => [])
  },
  dialog: {
    showOpenDialog: mocks.showOpenDialog
  },
  ipcMain: {
    handle: (channel: string, listener: (...args: unknown[]) => unknown) => {
      mocks.handlers.set(channel, listener)
    },
    on: vi.fn(),
    emit: vi.fn()
  },
  protocol: {
    handle: vi.fn(),
    registerSchemesAsPrivileged: vi.fn()
  }
}))

vi.mock('electron-log', () => ({ default: { error: vi.fn(), info: vi.fn() } }))
vi.mock('common/filesystem', () => ({ ensureDirSync: vi.fn() }))
vi.mock('electron-store', () => ({
  default: class {
    private data: Record<string, unknown> = {}
    get(key: string) {
      return this.data[key]
    }

    set(key: string | Record<string, unknown>, value?: unknown) {
      if (typeof key === 'string') this.data[key] = value
      else Object.assign(this.data, key)
    }

    get store() {
      return this.data
    }
  }
}))

const createStubHost = (
  markdown = '',
  cursor: { anchor: { line: number; ch: number }; focus: { line: number; ch: number } } | null = null
) => {
  let doc = markdown
  const replaceContent = vi.fn((next: string) => {
    doc = next
  })
  const host = {
    kernel: 'inkivaya',
    surface: {
      revealBlock: () => false,
      getBlockOffset: () => null,
      isWindowed: () => false,
      prepareForNavigation: () => {}
    },
    mount: () => {},
    attachTab: () => {},
    detachTab: () => ({ tabId: 't', kernel: 'inkivaya', estimatedBytes: 0, dispose: () => {} }),
    destroy: () => {},
    captureSnapshot: () => ({
      toMarkdownString: () => doc,
      release: () => {}
    }),
    setContent: (next: string) => {
      doc = next
    },
    replaceContent,
    setOptions: () => {},
    undo: () => {},
    redo: () => {},
    focus: () => {},
    blur: () => {},
    hasFocus: () => true,
    selectAll: () => {},
    search: () => ({ total: 0, jumpTo: () => false, clear: () => {} }),
    getTOC: () => [],
    getCursorOffset: () => cursor,
    getSelectionBlockRange: () => [0, 0] as const,
    on: () => () => {}
  } as unknown as EditorHostPort
  return { host, getMarkdown: () => doc, replaceContent }
}

const tempDirs: string[] = []
const makeTmp = (prefix: string): string => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), prefix))
  tempDirs.push(dir)
  return dir
}

describe('Track C (#8): image insert UX & single-file local media whitelist', () => {
  let handle: InkivayaImageToolsHandle | null = null

  beforeEach(() => {
    mocks.handlers.clear()
    mocks.showOpenDialog.mockReset()
    mocks.fromWebContents.mockReset()
    mocks.fromWebContents.mockReturnValue({ id: 1 })
    document.body.innerHTML = ''
  })

  afterEach(async() => {
    handle?.dispose()
    handle = null
    document.body.innerHTML = ''
    try {
      const boundary = await import('main_renderer/security/localPathBoundary')
      if ('clearUserSelectedMediaFiles' in boundary && typeof boundary.clearUserSelectedMediaFiles === 'function') {
        boundary.clearUserSelectedMediaFiles()
      }
    } catch {
      /* ignore */
    }
    while (tempDirs.length > 0) {
      const dir = tempDirs.pop()
      if (dir) fs.rmSync(dir, { recursive: true, force: true })
    }
  })

  it('Path A: openImageEditTool({ isNew: true }) does not insert ![]() prematurely and leaves doc clean on cancel', () => {
    const container = document.createElement('div')
    document.body.appendChild(container)
    const { host, getMarkdown, replaceContent } = createStubHost('Before\nAfter\n', {
      anchor: { line: 0, ch: 6 },
      focus: { line: 0, ch: 6 }
    })

    handle = attachInkivayaImageTools({
      container,
      host,
      isReadOnly: () => false,
      getDirname: () => '/tmp/doc',
      isRemoteImageBlocked: () => false
    })

    expect(handle.openImageEditTool({ isNew: true })).toBe(true)
    expect(replaceContent).not.toHaveBeenCalled()
    expect(getMarkdown()).toBe('Before\nAfter\n')

    const cancelBtn = document.querySelector('.mu-image-selector button.role-button:not(.primary)') as HTMLButtonElement
    cancelBtn.click()
    expect(replaceContent).not.toHaveBeenCalled()
    expect(getMarkdown()).toBe('Before\nAfter\n')
    expect(document.querySelector('.mu-float-wrapper')).toBeNull()
  })

  it('Path A: clicking inside ImageStorageGuideModal during resolvePickedImagePath keeps floatWrapper alive and writes final path before notifying', async() => {
    const container = document.createElement('div')
    document.body.appendChild(container)
    const events: string[] = []

    let resolveGuide!: (val: string) => void
    const resolvePickedImagePath = vi.fn(
      () => new Promise<string>((resolve) => {
        resolveGuide = resolve
      })
    )
    const onImageCommitted = vi.fn((payload: { src: string; alt: string; isNew: boolean; committed: boolean }) => {
      events.push(`committed:${payload.committed}:${payload.src}:${getMarkdown().includes('<./assets/my photo (1).png>')}`)
    })

    const { host, getMarkdown, replaceContent } = createStubHost('Before\nAfter\n', {
      anchor: { line: 1, ch: 0 },
      focus: { line: 1, ch: 0 }
    })
    replaceContent.mockImplementation((next: string) => {
      events.push(`write:${next.includes('<./assets/my photo (1).png>')}`)
      // Also mirror real host writing markdown into paragraph node for render check
      const p = document.createElement('p')
      p.className = 'mu-paragraph'
      p.textContent = next.split('\n')[1] || ''
      container.replaceChildren(p)
      // Update closure doc via host.setContent
      host.setContent(next)
    })

    handle = attachInkivayaImageTools({
      container,
      host,
      isReadOnly: () => false,
      getDirname: () => '/tmp/doc',
      isRemoteImageBlocked: () => false,
      pickLocalImage: vi.fn().mockResolvedValue('/abs/my photo (1).png'),
      resolvePickedImagePath,
      onImageCommitted
    } as Parameters<typeof attachInkivayaImageTools>[0])

    expect(handle.openImageEditTool({ isNew: true })).toBe(true)
    const pickBtn = document.querySelector('.mu-image-selector [data-action="pick-local"]') as HTMLButtonElement
    pickBtn.click()

    await vi.waitFor(() => {
      expect(resolvePickedImagePath).toHaveBeenCalledWith('/abs/my photo (1).png')
    })

    // Simulate ImageStorageGuideModal mounted in body (teleported InkModal)
    const backdrop = document.createElement('div')
    backdrop.className = 'ink-modal-backdrop'
    const modal = document.createElement('section')
    modal.setAttribute('data-testid', 'image-storage-guide-modal')
    const confirmGuideBtn = document.createElement('button')
    confirmGuideBtn.setAttribute('data-testid', 'img-guide-confirm')
    confirmGuideBtn.textContent = '确认插入'
    modal.appendChild(confirmGuideBtn)
    backdrop.appendChild(modal)
    document.body.appendChild(backdrop)

    // Click inside modal (bubbles to document onDocClick)
    confirmGuideBtn.dispatchEvent(new MouseEvent('click', { bubbles: true }))

    // floatWrapper MUST NOT be closed while guide modal is active
    expect(document.querySelector('.mu-float-wrapper')).not.toBeNull()

    // Modal finishes copying image and resolves relative path
    backdrop.remove()
    resolveGuide('./assets/my photo (1).png')

    const srcInput = document.querySelector('.mu-image-selector input.src') as HTMLInputElement
    const altInput = document.querySelector('.mu-image-selector input.alt') as HTMLInputElement
    await vi.waitFor(() => {
      expect(srcInput.value).toBe('./assets/my photo (1).png')
    })

    altInput.value = 'My Photo'
    const okBtn = document.querySelector('.mu-image-selector button.role-button.primary') as HTMLButtonElement
    okBtn.click()

    expect(getMarkdown()).toBe('Before\n![My Photo](<./assets/my photo (1).png>)After\n')
    expect(getMarkdown()).not.toContain('![]()')
    expect(events).toEqual([
      'write:true',
      'committed:true:./assets/my photo (1).png:true'
    ])
    expect(onImageCommitted).toHaveBeenCalledTimes(1)
  })

  it('Path A: confirming empty src in isNew mode does not pollute document with ![]()', () => {
    const container = document.createElement('div')
    document.body.appendChild(container)
    const { host, getMarkdown, replaceContent } = createStubHost('Hello\n')
    const onImageCommitted = vi.fn()

    handle = attachInkivayaImageTools({
      container,
      host,
      isReadOnly: () => false,
      getDirname: () => '/tmp/doc',
      isRemoteImageBlocked: () => false,
      onImageCommitted
    } as Parameters<typeof attachInkivayaImageTools>[0])

    expect(handle.openImageEditTool({ isNew: true })).toBe(true)
    const okBtn = document.querySelector('.mu-image-selector button.role-button.primary') as HTMLButtonElement
    okBtn.click()

    expect(replaceContent).not.toHaveBeenCalled()
    expect(getMarkdown()).toBe('Hello\n')
    expect(onImageCommitted).toHaveBeenCalledWith(expect.objectContaining({ committed: false }))
  })

  it('Path B: localMediaProtocol allows session-whitelisted single file (200) while keeping sibling, unauthorized, and sensitive paths 403', async() => {
    const boundary = await import('main_renderer/security/localPathBoundary')
    const { createLocalMediaProtocolHandler } = await import('main_renderer/protocol/localMediaProtocol')

    expect(typeof (boundary as Record<string, unknown>).allowUserSelectedMediaFile).toBe('function')
    const allowUserSelectedMediaFile = (boundary as { allowUserSelectedMediaFile: (p: string) => boolean }).allowUserSelectedMediaFile

    const allowedRoot = makeTmp('inkiva-trackc-root-')
    const outsideDir = makeTmp('inkiva-trackc-outside-')
    const selectedPng = path.join(outsideDir, 'selected.png')
    const siblingPng = path.join(outsideDir, 'sibling.png')
    const pngBytes = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a])
    fs.writeFileSync(selectedPng, pngBytes)
    fs.writeFileSync(siblingPng, pngBytes)

    const sshDir = path.join(outsideDir, '.ssh')
    fs.mkdirSync(sshDir, { recursive: true })
    const sshPng = path.join(sshDir, 'id.png')
    fs.writeFileSync(sshPng, pngBytes)

    const symlinkToSsh = path.join(outsideDir, 'link-to-ssh.png')
    fs.symlinkSync(sshPng, symlinkToSsh)

    const handler = createLocalMediaProtocolHandler({
      getAllowedRoots: () => [allowedRoot]
    })

    // Before registration: outside file is 403
    expect((await handler(new Request(toLocalMediaUrl(selectedPng)))).status).toBe(403)

    // Register ONLY selectedPng
    expect(allowUserSelectedMediaFile(selectedPng)).toBe(true)
    const allowedRes = await handler(new Request(toLocalMediaUrl(selectedPng)))
    expect(allowedRes.status).toBe(200)
    expect(allowedRes.headers.get('content-type')).toBe('image/png')
    expect(allowedRes.headers.get('x-content-type-options')).toBe('nosniff')
    expect(Buffer.from(await allowedRes.arrayBuffer())).toEqual(pngBytes)

    // Sibling in same outsideDir MUST remain 403 (single-file granularity)
    expect((await handler(new Request(toLocalMediaUrl(siblingPng)))).status).toBe(403)

    // Sensitive paths, root paths, relative paths, and symlink to sensitive path MUST be rejected
    expect(allowUserSelectedMediaFile(sshPng)).toBe(false)
    expect(allowUserSelectedMediaFile(symlinkToSsh)).toBe(false)
    expect(allowUserSelectedMediaFile('/')).toBe(false)
    expect(allowUserSelectedMediaFile('relative/a.png')).toBe(false)
    expect((await handler(new Request(toLocalMediaUrl(sshPng)))).status).toBe(403)
    expect((await handler(new Request(toLocalMediaUrl(symlinkToSsh)))).status).toBe(403)
  })

  it('Path B: mt::ask-for-image-path registers selected file in single-file whitelist', async() => {
    const { default: DataCenter } = await import('main_renderer/dataCenter')
    const boundary = await import('main_renderer/security/localPathBoundary')
    const outsideDir = makeTmp('inkiva-trackc-ipc-')
    const pickedPng = path.join(outsideDir, 'picked.png')
    fs.writeFileSync(pickedPng, Buffer.from([0x89, 0x50, 0x4e, 0x47]))

    // eslint-disable-next-line no-new
    new DataCenter({ dataCenterPath: '/tmp/mt-dc-c', userDataPath: '/tmp/mt-ud-c' })
    const ipcHandler = mocks.handlers.get('mt::ask-for-image-path')
    expect(ipcHandler).toBeDefined()

    mocks.showOpenDialog.mockResolvedValue({ filePaths: [pickedPng], canceled: false })
    if (!ipcHandler) throw new Error('mt::ask-for-image-path handler missing')
    const result = await ipcHandler({ sender: {} })
    expect(result).toBe(pickedPng)

    const isUserSelectedMediaFile = (boundary as { isUserSelectedMediaFile?: (p: string) => boolean }).isUserSelectedMediaFile
    expect(typeof isUserSelectedMediaFile).toBe('function')
    expect(isUserSelectedMediaFile?.(pickedPng)).toBe(true)

    // Canceling dialog must not register anything
    const canceledPng = path.join(outsideDir, 'canceled.png')
    fs.writeFileSync(canceledPng, Buffer.from([0x89, 0x50, 0x4e, 0x47]))
    mocks.showOpenDialog.mockResolvedValue({ filePaths: [], canceled: true })
    const canceledResult = await ipcHandler({ sender: {} })
    expect(canceledResult).toBe('')
    expect(isUserSelectedMediaFile?.(canceledPng)).toBe(false)
  })

  it('Path A: canceling edit popup after resolvePickedImagePath notifies committed=false so deferred toast is dropped', async() => {
    const container = document.createElement('div')
    document.body.appendChild(container)
    const { host, getMarkdown, replaceContent } = createStubHost('Start\n')
    const onImageCommitted = vi.fn()

    handle = attachInkivayaImageTools({
      container,
      host,
      isReadOnly: () => false,
      getDirname: () => '/tmp/doc',
      isRemoteImageBlocked: () => false,
      pickLocalImage: vi.fn().mockResolvedValue('/abs/pic.png'),
      resolvePickedImagePath: vi.fn().mockResolvedValue('./assets/pic.png'),
      onImageCommitted
    } as Parameters<typeof attachInkivayaImageTools>[0])

    expect(handle.openImageEditTool({ isNew: true })).toBe(true)
    const pickBtn = document.querySelector('.mu-image-selector [data-action="pick-local"]') as HTMLButtonElement
    pickBtn.click()

    const srcInput = document.querySelector('.mu-image-selector input.src') as HTMLInputElement
    await vi.waitFor(() => {
      expect(srcInput.value).toBe('./assets/pic.png')
    })

    const cancelBtn = document.querySelector('.mu-image-selector button.role-button:not(.primary)') as HTMLButtonElement
    cancelBtn.click()

    expect(replaceContent).not.toHaveBeenCalled()
    expect(getMarkdown()).toBe('Start\n')
    expect(onImageCommitted).toHaveBeenCalledWith(expect.objectContaining({ committed: false, isNew: true }))
  })

  it('Path B: onRelocateMissingImage clears stale missing card and re-decorates updated image source', async() => {
    const container = document.createElement('div')
    const p = document.createElement('p')
    p.className = 'mu-paragraph'
    p.textContent = '![Broken](./missing.png)'
    container.appendChild(p)
    document.body.appendChild(container)

    const { host, getMarkdown, replaceContent } = createStubHost('![Broken](./missing.png)\n')
    const missingChanges: Array<Array<{ rawSrc: string }>> = []

    handle = attachInkivayaImageTools({
      container,
      host,
      isReadOnly: () => false,
      getDirname: () => '/tmp/doc',
      isRemoteImageBlocked: () => false,
      onMissingImagesChange: (items) => missingChanges.push(items.map((it) => ({ rawSrc: it.rawSrc }))),
      onRelocateMissingImage: async(item) => {
        const nextMd = getMarkdown().replace(item.rawSrc, '/Users/demo/Pictures/fixed.png')
        replaceContent(nextMd)
        const freshP = document.createElement('p')
        freshP.className = 'mu-paragraph'
        freshP.textContent = '![Broken](/Users/demo/Pictures/fixed.png)'
        container.replaceChildren(freshP)
        handle?.invalidateImageCache()
      }
    })

    const initialImg = container.querySelector('img') as HTMLImageElement
    expect(initialImg).not.toBeNull()
    initialImg.dispatchEvent(new Event('error'))

    const relocateBtn = container.querySelector('[data-missing-action="relocate"]') as HTMLButtonElement
    expect(relocateBtn).not.toBeNull()
    relocateBtn.click()

    await vi.waitFor(() => {
      expect(getMarkdown()).toBe('![Broken](/Users/demo/Pictures/fixed.png)\n')
      expect(container.querySelector('[data-testid="missing-image-card"]')).toBeNull()
      const updatedImg = container.querySelector('img') as HTMLImageElement | null
      expect(updatedImg?.getAttribute('src')).toContain(encodeURIComponent('/Users/demo/Pictures/fixed.png'))
    })
    expect(missingChanges[missingChanges.length - 1]).toEqual([])
  })

  it('Path B (P2): relocateSingleImage and buildImagePreview wrap parentheses/angle-bracket paths in <...> without breaking HTML <img>', async() => {
    const { relocateSingleImage, buildImagePreview } = await import('@/services/imageInsertionCoordinator')

    const relocated = relocateSingleImage(
      '![Broken](./missing.png)\n',
      './missing.png',
      '/Users/demo/Pictures/photo(1).png'
    )
    expect(relocated).toBe('![Broken](</Users/demo/Pictures/photo(1).png>)\n')
    const segments = parseInlineImageSegments(relocated.trim())
    expect(segments).toEqual([
      expect.objectContaining({
        kind: 'image',
        alt: 'Broken',
        src: '/Users/demo/Pictures/photo(1).png'
      })
    ])

    const relocatedHtml = relocateSingleImage(
      '<img src="./missing.png" alt="Broken">\n',
      './missing.png',
      '/Users/demo/Pictures/photo(1).png'
    )
    expect(relocatedHtml).toBe('<img src="/Users/demo/Pictures/photo(1).png" alt="Broken">\n')

    const preview = buildImagePreview({
      strategy: 'keep',
      fileName: 'photo(1).png',
      alt: 'photo(1)',
      documentPath: '/Users/demo/docs/guide.md',
      relativeDirName: 'assets',
      globalImageDir: '/Users/demo/InkivaImages',
      sourcePath: '/Users/demo/Pictures/photo(1).png',
      existingFileNames: [],
      collisionMode: 'rename'
    })
    expect(preview.markdownSnippet).toBe('![photo(1)](</Users/demo/Pictures/photo(1).png>)')
  })

  it('copyImageUniqueToDir appends -2 and -3 on filename collision without overwriting existing file', async() => {
    const { copyImageUniqueToDir } = await import('main_renderer/ipc/imageFileOperations')
    const srcDir = makeTmp('inkiva-img-src-')
    const outDir = makeTmp('inkiva-img-out-')
    const existingBytes = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x01, 0x02, 0x03, 0x04])
    const incomingBytes = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0a, 0x0b, 0x0c, 0x0d])
    const srcFile = path.join(srcDir, 'photo.png')
    const existingFile = path.join(outDir, 'photo.png')
    fs.writeFileSync(srcFile, incomingBytes)
    fs.writeFileSync(existingFile, existingBytes)

    const second = await copyImageUniqueToDir({
      outputDir: outDir,
      baseName: 'photo',
      ext: '.png',
      srcPath: srcFile
    })
    const third = await copyImageUniqueToDir({
      outputDir: outDir,
      baseName: 'photo',
      ext: '.png',
      srcPath: srcFile
    })

    expect(second.fileName).toBe('photo-2.png')
    expect(third.fileName).toBe('photo-3.png')
    expect(fs.readFileSync(existingFile)).toEqual(existingBytes)
    expect(fs.readFileSync(second.filePath)).toEqual(incomingBytes)
    expect(fs.readFileSync(third.filePath)).toEqual(incomingBytes)
  })
})
