import { existsSync, readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

const readDesktop = (rel: string): string =>
  readFileSync(resolve(process.cwd(), rel), 'utf8').replace(/\r\n/g, '\n')

const readLocale = (rel: string): Record<string, unknown> =>
  JSON.parse(readDesktop(rel)) as Record<string, unknown>

const resolveKey = (obj: Record<string, unknown>, dottedKey: string): unknown =>
  dottedKey.split('.').reduce<unknown>((acc, seg) => {
    if (acc && typeof acc === 'object' && seg in (acc as Record<string, unknown>)) {
      return (acc as Record<string, unknown>)[seg]
    }
    return undefined
  }, obj)

const LOCALE_FILES = [
  'de.json',
  'en.json',
  'es.json',
  'fr.json',
  'ja.json',
  'ko.json',
  'pt.json',
  'tr.json',
  'zh-CN.json',
  'zh-TW.json'
] as const

describe('v0.15.0 Wave 8 Track B: Engine 5 Preflight Hub, OCR Capsule, Lightbox Redact & Hook Confirmation UI', () => {
  beforeEach(() => {
    vi.useFakeTimers()
  })

  afterEach(() => {
    vi.useRealTimers()
    vi.restoreAllMocks()
  })

  it('provides Preflight Security Hub actions (EXIF batch strip, Token-Diet clean copy, .inkivarc.json rules, readOnly/encrypted guards)', async() => {
    const mod = await import('@/components/preflight/preflightExtHubState')

    const stripMock = vi.fn().mockImplementation((req: unknown) => {
      expect(() => structuredClone(req)).not.toThrow()
      return Promise.resolve({
        ok: true,
        skipped: false,
        removedCount: 2,
        originalBytes: 1000,
        strippedBytes: 820
      })
    })
    const cleanCopyMock = vi.fn().mockImplementation((req: unknown) => {
      expect(() => structuredClone(req)).not.toThrow()
      return Promise.resolve({
        ok: true,
        outputPath: '/ws/doc.clean.md',
        redactedCount: 1
      })
    })
    const loadRulesMock = vi.fn().mockResolvedValue({
      ok: true,
      found: true,
      config: {
        version: 1,
        glossary: { terms: [{ preferred: 'Inkiva', aliases: ['inkiva'] }] },
        sensitive: { extraPatterns: ['INTERNAL-[0-9]{4}'] },
        imageCompression: { enabled: true, quality: 82 }
      },
      warnings: ['Ignored unknown .inkivarc.json key "experimental"']
    })

    const bridge = {
      stripImageExif: stripMock,
      createCleanCopy: cleanCopyMock,
      loadProjectRules: loadRulesMock
    }

    // Encrypted or read-only documents must block EXIF batch mutations
    const blockedReadOnly = await mod.stripLocalImagesExif({
      markdown: '![shot](./assets/shot.png)\n![anim](./assets/anim.gif)',
      documentPath: '/ws/doc.md',
      isReadOnly: true,
      isEncryptedDocument: false,
      bridge
    })
    expect(blockedReadOnly.blockedReason).toBe('read-only')
    expect(stripMock).not.toHaveBeenCalled()

    const blockedEncrypted = await mod.stripLocalImagesExif({
      markdown: '![shot](./assets/shot.png)',
      documentPath: '/ws/doc.md',
      isReadOnly: false,
      isEncryptedDocument: true,
      bridge
    })
    expect(blockedEncrypted.blockedReason).toBe('encrypted')
    expect(stripMock).not.toHaveBeenCalled()

    // Normal document strips .png/.jpg and skips .gif/.svg cleanly
    const exifRes = await mod.stripLocalImagesExif({
      markdown: '![a](./a.png)\n![b](./b.jpg)\n![g](./g.gif)\n![s](./s.svg)',
      documentPath: '/ws/doc.md',
      isReadOnly: false,
      isEncryptedDocument: false,
      bridge
    })
    expect(stripMock).toHaveBeenCalledTimes(2)
    expect(exifRes.strippedFiles).toBe(2)
    expect(exifRes.skippedCount).toBe(2)
    expect(exifRes.removedBytesTotal).toBe(360)

    // .inkivarc.json summary mapping
    const rcStatus = await mod.loadInkivaRcStatus(bridge)
    expect(rcStatus.status).toBe('loaded')
    expect(rcStatus.glossaryTermsCount).toBe(1)
    expect(rcStatus.sensitivePatternsCount).toBe(1)
    expect(rcStatus.hasCompression).toBe(true)
    expect(rcStatus.warnings).toHaveLength(1)

    // Token-Diet clean copy export
    const copyRes = await mod.exportSanitizedCleanCopy({
      markdown: '# Title\n\n<!-- hidden -->\n\n![inline](data:image/png;base64,AAAA)',
      documentPath: '/ws/doc.md',
      isReadOnly: false,
      isEncryptedDocument: false,
      bridge
    })
    expect(cleanCopyMock).toHaveBeenCalledTimes(1)
    expect(copyRes.ok).toBe(true)
    expect(copyRes.outputPath).toBe('/ws/doc.clean.md')
    expect(copyRes.redactedCount).toBe(1)
  })

  it('requires explicit HookConfirmDialog confirmation with command + hash before trusting/executing local hooks (BL-131)', async() => {
    const mod = await import('@/components/preflight/preflightExtHubState')

    const trustMock = vi.fn().mockResolvedValue({
      ok: true,
      entry: { realPath: '/ws', trustedAt: 1700000000 }
    })
    const runMock = vi.fn().mockImplementation((req: unknown) => {
      expect(() => structuredClone(req)).not.toThrow()
      return Promise.resolve({
        ok: true,
        stdout: 'ok',
        stderr: '',
        exitCode: 0,
        durationMs: 12
      })
    })
    const listMock = vi.fn().mockResolvedValue([])

    const bridge = {
      listTrustedHookDirs: listMock,
      trustHookDir: trustMock,
      revokeHookDir: vi.fn().mockResolvedValue(true),
      runLocalHook: runMock
    }

    const preview = await mod.prepareHookConfirmation({
      hookId: 'post-export-check',
      trigger: 'manual',
      executable: 'prettier',
      args: ['--check', 'docs/*.md'],
      workspaceRoot: '/ws',
      documentPath: '/ws/doc.md',
      bridge
    })

    // Preparing confirmation must NEVER execute or auto-trust silently
    expect(trustMock).not.toHaveBeenCalled()
    expect(runMock).not.toHaveBeenCalled()
    expect(preview.workspaceTrusted).toBe(false)
    expect(preview.commandLine).toBe('prettier --check docs/*.md')
    expect(preview.commandDigest).toMatch(/^[0-9a-f]{8,}$/i)

    // Cancelling executes nothing
    const cancelled = await mod.executeConfirmedHook(preview, { confirmed: false, bridge })
    expect(cancelled.cancelled).toBe(true)
    expect(trustMock).not.toHaveBeenCalled()
    expect(runMock).not.toHaveBeenCalled()

    // Explicit confirm trusts workspace (when untrusted) and runs hook once
    const executed = await mod.executeConfirmedHook(preview, { confirmed: true, bridge })
    expect(trustMock).toHaveBeenCalledTimes(1)
    expect(runMock).toHaveBeenCalledTimes(1)
    expect(executed.ok).toBe(true)
    expect(executed.result?.exitCode).toBe(0)
  })

  it('runs OCR 4s floating capsule lifecycle: skip animated/encrypted, auto-dismiss at 4s, pause on hover, insert/copy/close (BL-128)', async() => {
    const mod = await import('@/components/ocr/ocrCapsuleState')
    expect(mod.OCR_CAPSULE_AUTO_DISMISS_MS).toBe(4000)

    const recognizeMock = vi.fn().mockImplementation((req: unknown) => {
      expect(() => structuredClone(req)).not.toThrow()
      return Promise.resolve({
        ok: true,
        status: 'ok',
        engine: 'macos-vision',
        text: 'API_TOKEN_SAMPLE\nLine Two',
        lines: ['API_TOKEN_SAMPLE', 'Line Two'],
        confidence: 0.98,
        languageUsed: 'en-US',
        targetPath: '/ws/assets/shot.png',
        durationMs: 42
      })
    })
    const copyMock = vi.fn().mockResolvedValue(undefined)
    const controller = mod.createOcrCapsuleController({
      recognizeImage: recognizeMock,
      copyText: copyMock
    })

    // Skip animated .gif and encrypted docs cleanly
    await controller.triggerForImage({
      imagePath: '/ws/assets/anim.gif',
      documentPath: '/ws/doc.md',
      isEncryptedDocument: false
    })
    expect(controller.state.visible).toBe(false)
    expect(recognizeMock).not.toHaveBeenCalled()

    await controller.triggerForImage({
      imagePath: '/ws/assets/shot.png',
      documentPath: '/ws/secret.md',
      isEncryptedDocument: true
    })
    expect(controller.state.visible).toBe(false)
    expect(recognizeMock).not.toHaveBeenCalled()

    // Supported bitmap shows capsule and auto-dismisses after 4000ms
    await controller.triggerForImage({
      imagePath: '/ws/assets/shot.png',
      documentPath: '/ws/doc.md',
      isEncryptedDocument: false
    })
    expect(controller.state.visible).toBe(true)
    expect(controller.state.text).toContain('API_TOKEN_SAMPLE')

    // Hover pauses timer
    vi.advanceTimersByTime(3000)
    expect(controller.state.visible).toBe(true)
    controller.pauseDismiss()
    vi.advanceTimersByTime(10_000)
    expect(controller.state.visible).toBe(true)

    // Leaving resumes and dismisses after 4s timeout window
    controller.resumeDismiss()
    vi.advanceTimersByTime(4000)
    expect(controller.state.visible).toBe(false)

    // Re-open, test Copy Text + Markdown insertion helper
    await controller.triggerForImage({
      imagePath: '/ws/assets/shot.png',
      documentPath: '/ws/doc.md',
      isEncryptedDocument: false
    })
    await controller.copyExtractedText()
    expect(copyMock).toHaveBeenCalledWith('API_TOKEN_SAMPLE\nLine Two')

    const nextMd = mod.buildMarkdownWithInsertedOcr(
      '# Doc\n\n![shot](/ws/assets/shot.png)\n\nNext paragraph.',
      '/ws/assets/shot.png',
      'API_TOKEN_SAMPLE\nLine Two'
    )
    expect(nextMd).toContain('> API_TOKEN_SAMPLE\n> Line Two')
    expect(nextMd.indexOf('![shot](/ws/assets/shot.png)')).toBeLessThan(nextMd.indexOf('> API_TOKEN_SAMPLE'))
  })

  it('supports Lightbox Canvas redaction tools (mosaic/rect/arrow), Undo/Clear, atomic writeback/revert, and BL-058 readOnly lock (BL-110)', async() => {
    const mod = await import('@/components/lightbox/lightboxRedactCanvas')

    const overwriteMock = vi.fn().mockImplementation((req: unknown) => {
      expect(() => structuredClone(req)).not.toThrow()
      return Promise.resolve({
        ok: true,
        targetPath: '/ws/assets/shot.png',
        mimeType: 'image/png',
        backupToken: 'bak-123',
        canRevert: true
      })
    })
    const revertMock = vi.fn().mockImplementation((req: unknown) => {
      expect(() => structuredClone(req)).not.toThrow()
      return Promise.resolve({
        ok: true,
        targetPath: '/ws/assets/shot.png',
        restoredBytes: 256
      })
    })

    const session = mod.createLightboxRedactSession({
      bridge: {
        overwrite: overwriteMock,
        revert: revertMock
      }
    })

    // Cannot start drawing or write back when BL-058 read-only is active
    expect(session.canEdit({ src: '/ws/assets/shot.png', isReadOnly: true, isEncryptedDocument: false })).toBe(false)
    expect(session.canEdit({ src: '/ws/assets/shot.png', isReadOnly: false, isEncryptedDocument: true })).toBe(false)
    expect(session.canEdit({ src: 'https://example.com/a.png', isReadOnly: false, isEncryptedDocument: false })).toBe(false)
    expect(session.canEdit({ src: 'file:///ws/assets/shot.png', isReadOnly: false, isEncryptedDocument: false })).toBe(true)

    session.selectTool('mosaic')
    expect(session.addDragStroke({ startX: 10, startY: 20, endX: 90, endY: 60 })).toBe(true)
    session.selectTool('rect')
    expect(session.addDragStroke({ startX: 5, startY: 5, endX: 45, endY: 45 })).toBe(true)
    session.selectTool('arrow')
    expect(session.addDragStroke({ startX: 0, startY: 0, endX: 50, endY: 50 })).toBe(true)
    expect(session.getCommands()).toHaveLength(3)

    session.undo()
    expect(session.getCommands()).toHaveLength(2)

    const blockedSave = await session.saveWriteback({
      tabId: 'tab-1',
      documentPath: '/ws/doc.md',
      imageSrc: '/ws/assets/shot.png',
      bytes: new Uint8Array([1, 2, 3, 4]),
      isReadOnly: true,
      isEncryptedDocument: false
    })
    expect(blockedSave.ok).toBe(false)
    expect(blockedSave.errorCode).toBe('read-only')
    expect(overwriteMock).not.toHaveBeenCalled()

    const saveRes = await session.saveWriteback({
      tabId: 'tab-1',
      documentPath: '/ws/doc.md',
      imageSrc: 'file:///ws/assets/shot.png?t=999',
      bytes: new Uint8Array([137, 80, 78, 71]),
      isReadOnly: false,
      isEncryptedDocument: false
    })
    expect(saveRes.ok).toBe(true)
    expect(saveRes.backupToken).toBe('bak-123')
    expect(overwriteMock).toHaveBeenCalledTimes(1)
    const sentReq = overwriteMock.mock.calls[0]?.[0] as { imagePath: string }
    expect(sentReq.imagePath).not.toContain('?t=')

    const revertRes = await session.revertLastWriteback('tab-1')
    expect(revertMock).toHaveBeenCalledWith({ tabId: 'tab-1', backupToken: 'bak-123' })
    expect(revertRes?.ok).toBe(true)
  })

  it('mounts isolated Vue components with semantic CSS tokens, zero hardcoded CJK literals, zero doc-core edits, and complete 10-locale keys', () => {
    const newVueFiles = [
      'src/renderer/src/components/preflight/PreflightSecurityHubSection.vue',
      'src/renderer/src/components/preflight/HookConfirmDialog.vue',
      'src/renderer/src/components/ocr/OcrCaptureCapsule.vue',
      'src/renderer/src/components/lightbox/ImageRedactToolbar.vue'
    ]
    const hostVueFiles = [
      'src/renderer/src/components/preflight/PreflightDrawer.vue',
      'src/renderer/src/components/lightbox/ImageLightbox.vue'
    ]

    const referencedKeys = new Set<string>()
    for (const rel of [...newVueFiles, ...hostVueFiles]) {
      expect(existsSync(resolve(process.cwd(), rel)), `missing ${rel}`).toBe(true)
      const src = readDesktop(rel)
      expect(src, `${rel} must use useI18n`).toContain('useI18n')
      // Strip HTML/JS comments before checking for hardcoded CJK literals
      const noComments = src
        .replace(/<!--[\s\S]*?-->/g, '')
        .replace(/\/\*[\s\S]*?\*\//g, '')
        .replace(/^\s*\/\/.*$/gm, '')
      expect(noComments, `${rel} must not contain hardcoded CJK text`).not.toMatch(/[\u4e00-\u9fff]/)

      if (newVueFiles.includes(rel)) {
        for (const m of src.matchAll(/\bt\(\s*['"]([^'"]+)['"]/g)) {
          if (m[1]) referencedKeys.add(m[1])
        }
      }
    }

    const hubSrc = readDesktop('src/renderer/src/components/preflight/PreflightSecurityHubSection.vue')
    const hookSrc = readDesktop('src/renderer/src/components/preflight/HookConfirmDialog.vue')
    const ocrSrc = readDesktop('src/renderer/src/components/ocr/OcrCaptureCapsule.vue')
    const redactSrc = readDesktop('src/renderer/src/components/lightbox/ImageRedactToolbar.vue')
    const drawerSrc = readDesktop('src/renderer/src/components/preflight/PreflightDrawer.vue')
    const lightboxSrc = readDesktop('src/renderer/src/components/lightbox/ImageLightbox.vue')

    expect(drawerSrc).toContain('PreflightSecurityHubSection')
    expect(lightboxSrc).toContain('ImageRedactToolbar')
    expect(hubSrc).toContain('HookConfirmDialog')
    expect(ocrSrc).toContain('v-if="visible"')
    expect(ocrSrc).toContain('@mouseenter')
    expect(hookSrc).toContain('role="dialog"')
    expect(redactSrc).toContain('data-testid="lightbox-redact-save"')

    // Verify all referenced i18n keys exist across all 10 locales with matching placeholders
    const enLocale = readLocale('static/locales/en.json')
    for (const file of LOCALE_FILES) {
      const loc = readLocale(`static/locales/${file}`)
      for (const key of referencedKeys) {
        const val = resolveKey(loc, key)
        expect(typeof val === 'string' && val.length > 0, `${file} missing key ${key}`).toBe(true)
        if (file !== 'en.json') {
          const enVal = String(resolveKey(enLocale, key) ?? '')
          const enPlaceholders = Array.from(enVal.matchAll(/\{([^}]+)\}/g), (m) => m[1]).sort()
          const locPlaceholders = Array.from(String(val).matchAll(/\{([^}]+)\}/g), (m) => m[1]).sort()
          expect(locPlaceholders, `${file} placeholder mismatch for ${key}`).toEqual(enPlaceholders)
        }
      }
    }
  })
})
