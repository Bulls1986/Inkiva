import fs from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'
import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { afterEach, describe, expect, it, vi } from 'vitest'
import {
  executeBatchRefactor,
  rollbackBatchRefactor
} from '../../../src/main/workspaceExt/batchRefactorService'
import { WHATS_NEW_RELEASE_HIGHLIGHTS } from '@shared/onboardingDiscovery/whatsNewState'

const repoRoot = resolve(__dirname, '../../../../..')
const rendererRoot = resolve(__dirname, '../../../src/renderer/src')
const localesDir = resolve(__dirname, '../../../static/locales')
const docsRoot = resolve(repoRoot, 'packages/website/content/docs')

const readRenderer = (relPath: string): string =>
  readFileSync(resolve(rendererRoot, relPath), 'utf8').replace(/\r\n/g, '\n')

const readDoc = (relPath: string): string =>
  readFileSync(resolve(docsRoot, relPath), 'utf8').replace(/\r\n/g, '\n')

const flattenKeys = (obj: Record<string, unknown>, prefix = '', out: Record<string, unknown> = {}): Record<string, unknown> => {
  for (const [k, v] of Object.entries(obj)) {
    const key = prefix ? `${prefix}.${k}` : k
    if (v && typeof v === 'object' && !Array.isArray(v)) {
      flattenKeys(v as Record<string, unknown>, key, out)
    } else {
      out[key] = v
    }
  }
  return out
}

const tempDirs: string[] = []

const makeTempWorkspace = async(): Promise<{ root: string; snapDir: string }> => {
  const base = await fs.mkdtemp(path.join(os.tmpdir(), 'inkiva-v017-stream-c-'))
  tempDirs.push(base)
  const root = path.join(base, 'ws')
  const snapDir = path.join(base, 'snaps')
  await fs.mkdir(root, { recursive: true })
  await fs.mkdir(snapDir, { recursive: true })
  return { root, snapDir }
}

describe('v0.17.0 Hardening Stream C (TDD Red -> Green)', () => {
  afterEach(async() => {
    for (const dir of tempDirs.splice(0)) {
      await fs.rm(dir, { recursive: true, force: true }).catch(() => undefined)
    }
  })

  it('P0 #5: does not overwrite existing .inkivaignore or symlink files when stripping Notion hex IDs', async() => {
    const { root, snapDir } = await makeTempWorkspace()
    await fs.writeFile(path.join(root, '.inkivaignore'), 'Note.md\n', 'utf8')
    const ignoredOriginal = '# Protected Ignored Note\n'
    await fs.writeFile(path.join(root, 'Note.md'), ignoredOriginal, 'utf8')
    const hexFile = path.join(root, 'Note 0123456789abcdef0123456789abcdef.md')
    await fs.writeFile(hexFile, '# Notion Exported Note\n', 'utf8')

    // Also test symlink collision
    const targetOutside = path.join(path.dirname(root), 'outside.md')
    await fs.writeFile(targetOutside, '# Outside\n', 'utf8')
    const linkPath = path.join(root, 'Doc.md')
    await fs.symlink(targetOutside, linkPath)
    const hexDoc = path.join(root, 'Doc abcdef0123456789abcdef0123456789.md')
    await fs.writeFile(hexDoc, '# Notion Doc\n', 'utf8')

    const res = await executeBatchRefactor({
      workspaceRoot: root,
      rules: [{ kind: 'notion-strip-hex-id' }],
      snapshotBaseDir: snapDir
    })

    expect(res.ok).toBe(true)
    // Ignored Note.md and symlink Doc.md must remain untouched with original contents
    expect(await fs.readFile(path.join(root, 'Note.md'), 'utf8')).toBe(ignoredOriginal)
    expect((await fs.lstat(linkPath)).isSymbolicLink()).toBe(true)
    expect(await fs.readFile(targetOutside, 'utf8')).toBe('# Outside\n')
    // Stripped files should receive suffixed names instead of overwriting
    expect(await fs.access(path.join(root, 'Note (2).md')).then(() => true, () => false)).toBe(true)
    expect(await fs.access(path.join(root, 'Doc (2).md')).then(() => true, () => false)).toBe(true)
  })

  it('BL-138 backend: blocks renaming parent dir containing encrypted/read-only/symlink files', async() => {
    const { root, snapDir } = await makeTempWorkspace()
    const subDir = path.join(root, 'Folder 0123456789abcdef0123456789abcdef')
    await fs.mkdir(subDir, { recursive: true })
    const roFile = path.join(subDir, 'locked.md')
    await fs.writeFile(roFile, '# Locked\n', 'utf8')

    const res = await executeBatchRefactor({
      workspaceRoot: root,
      rules: [{ kind: 'notion-strip-hex-id' }],
      readOnlyPaths: [roFile],
      snapshotBaseDir: snapDir
    })

    expect(res.ok).toBe(true)
    expect(await fs.access(subDir).then(() => true, () => false)).toBe(true)
    expect((res.renamedPaths ?? []).some((r) => r.kind === 'directory' && r.fromPath === subDir)).toBe(false)
  })

  it('BL-138 backend: abandons ambiguous image link repair when exactMatches.length > 1 and preserves double-backtick inline code', async() => {
    const { root, snapDir } = await makeTempWorkspace()
    const aDir = path.join(root, 'a')
    const bDir = path.join(root, 'b')
    await fs.mkdir(aDir, { recursive: true })
    await fs.mkdir(bDir, { recursive: true })
    await fs.writeFile(path.join(aDir, 'shot.png'), 'a')
    await fs.writeFile(path.join(bDir, 'shot.png'), 'b')
    // A unique stripped match exists, which must NOT be picked when exactMatches.length > 1
    await fs.writeFile(path.join(root, 'shot 0123456789abcdef0123456789abcdef.png'), 'c')

    const docPath = path.join(root, 'index.md')
    const original = '![missing](missing/shot.png)\n\n``![code](missing/shot.png)``\n'
    await fs.writeFile(docPath, original, 'utf8')

    const res = await executeBatchRefactor({
      workspaceRoot: root,
      rules: [{ kind: 'repair-broken-image-links' }],
      snapshotBaseDir: snapDir
    })

    expect(res.ok).toBe(true)
    expect(await fs.readFile(docPath, 'utf8')).toBe(original)
    expect(res.brokenImageLinks?.length).toBeGreaterThan(0)
  })

  it('BL-138 backend: rollback rejects backupRelPath traversal, fromPath collision, and missing toPath silently skipped', async() => {
    const { root, snapDir } = await makeTempWorkspace()
    const badSnap = 'snap_test_bad'
    const badSnapDir = path.join(snapDir, badSnap)
    await fs.mkdir(badSnapDir, { recursive: true })
    await fs.writeFile(path.join(snapDir, 'outside.bak'), 'tampered', 'utf8')
    const doc = path.join(root, 'a.md')
    await fs.writeFile(doc, 'orig', 'utf8')
    await fs.writeFile(
      path.join(badSnapDir, 'manifest.json'),
      JSON.stringify({
        snapshotId: badSnap,
        workspaceRoot: root,
        createdAt: Date.now(),
        files: [{ filePath: doc, backupRelPath: '../outside.bak', mode: 0o644 }]
      }),
      'utf8'
    )
    const travRes = await rollbackBatchRefactor({
      workspaceRoot: root,
      snapshotId: badSnap,
      snapshotBaseDir: snapDir
    })
    expect(travRes.ok).toBe(false)
    expect(travRes.errorCode).toBe('OUTSIDE_WORKSPACE')

    // Missing toPath must return error instead of silently succeeding
    const missSnap = 'snap_test_miss'
    const missSnapDir = path.join(snapDir, missSnap)
    await fs.mkdir(missSnapDir, { recursive: true })
    await fs.writeFile(
      path.join(missSnapDir, 'manifest.json'),
      JSON.stringify({
        snapshotId: missSnap,
        workspaceRoot: root,
        createdAt: Date.now(),
        files: [],
        renames: [
          {
            fromPath: path.join(root, 'old.md'),
            toPath: path.join(root, 'missing.md'),
            kind: 'file'
          }
        ]
      }),
      'utf8'
    )
    const missRes = await rollbackBatchRefactor({
      workspaceRoot: root,
      snapshotId: missSnap,
      snapshotBaseDir: snapDir
    })
    expect(missRes.ok).toBe(false)

    // Existing fromPath collision must refuse overwriting
    const colSnap = 'snap_test_col'
    const colSnapDir = path.join(snapDir, colSnap)
    await fs.mkdir(colSnapDir, { recursive: true })
    const fromP = path.join(root, 'col-old.md')
    const toP = path.join(root, 'col-new.md')
    await fs.writeFile(fromP, 'existing-content', 'utf8')
    await fs.writeFile(toP, 'renamed-content', 'utf8')
    await fs.writeFile(
      path.join(colSnapDir, 'manifest.json'),
      JSON.stringify({
        snapshotId: colSnap,
        workspaceRoot: root,
        createdAt: Date.now(),
        files: [],
        renames: [{ fromPath: fromP, toPath: toP, kind: 'file' }]
      }),
      'utf8'
    )
    const colRes = await rollbackBatchRefactor({
      workspaceRoot: root,
      snapshotId: colSnap,
      snapshotBaseDir: snapDir
    })
    expect(colRes.ok).toBe(false)
    expect(await fs.readFile(fromP, 'utf8')).toBe('existing-content')
  })

  it('BL-138 backend: mid-flight rename IO_ERROR reconciles manifest.renames so rollback restores modified files and preceding renames', async() => {
    const { root, snapDir } = await makeTempWorkspace()
    const realRoot = await fs.realpath(root)
    const idA = '0123456789abcdef0123456789abcdef'
    const idB = 'fedcba9876543210fedcba9876543210'
    const alphaOld = path.join(realRoot, `Alpha ${idA}.md`)
    const betaOld = path.join(realRoot, `Beta ${idB}.md`)
    const alphaNew = path.join(realRoot, 'Alpha.md')
    const betaNew = path.join(realRoot, 'Beta.md')

    const alphaOrig = `# Alpha\n\nSee [Beta](./Beta%20${idB}.md).\n`
    const betaOrig = `# Beta\n\nSee [Alpha](./Alpha%20${idA}.md).\n`
    await fs.writeFile(alphaOld, alphaOrig, 'utf8')
    await fs.writeFile(betaOld, betaOrig, 'utf8')

    // Simulate a TOCTOU destination appearing immediately after the first workspace rename succeeds.
    const realRename = fs.rename.bind(fs)
    let workspaceRenameCount = 0
    const renameSpy = vi.spyOn(fs, 'rename').mockImplementation(async(oldPath, newPath) => {
      await realRename(oldPath, newPath)
      const oldStr = String(oldPath)
      if (!oldStr.endsWith('.tmp')) {
        workspaceRenameCount += 1
        if (workspaceRenameCount === 1) {
          const conflictingDest = String(newPath) === betaNew ? alphaNew : betaNew
          await fs.writeFile(conflictingDest, '# Unexpected TOCTOU file\n', 'utf8')
        }
      }
    })

    let execRes
    try {
      execRes = await executeBatchRefactor({
        workspaceRoot: root,
        rules: [{ kind: 'notion-strip-hex-id' }],
        snapshotBaseDir: snapDir
      })
    } finally {
      renameSpy.mockRestore()
    }

    expect(execRes.ok).toBe(false)
    expect(execRes.errorCode).toBe('IO_ERROR')
    expect(execRes.snapshotId).toBeTruthy()
    expect(execRes.renamedPaths).toHaveLength(1)
    const snapshotId = execRes.snapshotId ?? ''
    const completedRename = execRes.renamedPaths?.[0]
    if (!completedRename) throw new Error('Expected one completed rename')

    const manifestPath = path.join(snapDir, snapshotId, 'manifest.json')
    const manifest = JSON.parse(await fs.readFile(manifestPath, 'utf8')) as {
      renames?: Array<{ fromPath: string; toPath: string; kind: 'file' | 'directory' }>
    }
    expect(manifest.renames).toEqual(execRes.renamedPaths)

    const rbRes = await rollbackBatchRefactor({
      workspaceRoot: root,
      snapshotId,
      snapshotBaseDir: snapDir
    })
    expect(rbRes.ok).toBe(true)

    const conflictingDest = completedRename.toPath === betaNew ? alphaNew : betaNew

    expect(await fs.readFile(alphaOld, 'utf8')).toBe(alphaOrig)
    expect(await fs.readFile(betaOld, 'utf8')).toBe(betaOrig)
    expect(await fs.access(completedRename.toPath).then(() => true, () => false)).toBe(false)
    expect(await fs.readFile(conflictingDest, 'utf8')).toBe('# Unexpected TOCTOU file\n')
  })

  it('BL-138 backend: mid-flight rename EACCES (missing toPath) reconciles manifest so rollback does not hit missing-target error', async() => {
    const { root, snapDir } = await makeTempWorkspace()
    const realRoot = await fs.realpath(root)
    const idA = '0123456789abcdef0123456789abcdef'
    const idB = 'fedcba9876543210fedcba9876543210'
    const alphaOld = path.join(realRoot, `Alpha ${idA}.md`)
    const betaOld = path.join(realRoot, `Beta ${idB}.md`)

    const alphaOrig = `# Alpha\n\nSee [Beta](./Beta%20${idB}.md).\n`
    const betaOrig = `# Beta\n\nSee [Alpha](./Alpha%20${idA}.md).\n`
    await fs.writeFile(alphaOld, alphaOrig, 'utf8')
    await fs.writeFile(betaOld, betaOrig, 'utf8')

    const realRename = fs.rename.bind(fs)
    let workspaceRenameCount = 0
    const renameSpy = vi.spyOn(fs, 'rename').mockImplementation(async(oldPath, newPath) => {
      const oldStr = String(oldPath)
      if (!oldStr.endsWith('.tmp')) {
        workspaceRenameCount += 1
        if (workspaceRenameCount === 2) {
          const eacces = new Error('EACCES: permission denied') as NodeJS.ErrnoException
          eacces.code = 'EACCES'
          throw eacces
        }
      }
      await realRename(oldPath, newPath)
    })

    let execRes
    try {
      execRes = await executeBatchRefactor({
        workspaceRoot: root,
        rules: [{ kind: 'notion-strip-hex-id' }],
        snapshotBaseDir: snapDir
      })
    } finally {
      renameSpy.mockRestore()
    }

    expect(execRes.ok).toBe(false)
    expect(execRes.errorCode).toBe('IO_ERROR')
    expect(execRes.snapshotId).toBeTruthy()
    expect(execRes.renamedPaths).toHaveLength(1)
    const snapshotId = execRes.snapshotId ?? ''
    const completedRename = execRes.renamedPaths?.[0]
    if (!completedRename) throw new Error('Expected one completed rename')

    const rbRes = await rollbackBatchRefactor({
      workspaceRoot: root,
      snapshotId,
      snapshotBaseDir: snapDir
    })
    expect(rbRes.ok).toBe(true)
    expect(await fs.readFile(alphaOld, 'utf8')).toBe(alphaOrig)
    expect(await fs.readFile(betaOld, 'utf8')).toBe(betaOrig)
    expect(await fs.access(completedRename.toPath).then(() => true, () => false)).toBe(false)
  })

  it('UI contrast, danger solid tokens, z-index layering, mono font reuse, and onboarding token cleanup', () => {
    const tokens = readRenderer('assets/styles/design-tokens.css')
    expect(tokens).toContain('--color-danger-solid: #B91C1C;')
    expect(tokens).toContain('--color-danger-solid-hover:')

    const floatTools = readRenderer('assets/styles/inkivayaFloatTools.css')
    expect(floatTools).not.toMatch(/z-index:\s*(?:9990|10000|10002)\b/)
    expect(floatTools).toMatch(/\.mu-float-btn-primary\s*\{[^}]*background:\s*var\(--color-accent-solid/)

    const blockSyntax = readRenderer('assets/styles/blockSyntax.css')
    expect(blockSyntax).not.toMatch(/mu-diagram-preview\s*\{[^}]*z-index:\s*10000\b/)

    const toast = readRenderer('components/exportCenter/ExportBackgroundToast.vue')
    expect(toast).not.toMatch(/z-index:\s*400\b/)

    for (const rel of [
      'components/encryption/DocumentEncryptionModal.vue',
      'components/preflight/PreflightDrawer.vue',
      'components/editorWithTabs/index.vue'
    ]) {
      const src = readRenderer(rel)
      expect(src, rel).toContain('var(--color-danger-solid)')
    }

    for (const rel of [
      'prefComponents/editor/SnippetManagerSection.vue',
      'components/liveLinks/LiveWhiteboardModal.vue',
      'components/liveLinks/PromptRunnerDrawer.vue',
      'components/ocr/OcrCaptureCapsule.vue',
      'components/outlineStudio/DeliveryHubModal.vue',
      'components/outlineStudio/MultiChapterReadBar.vue',
      'components/outlineStudio/OutlineIntelligenceDrawer.vue',
      'components/preflight/HookConfirmDialog.vue',
      'components/publishCopy/BlogDraftConfirmDialog.vue',
      'components/publishCopy/PublishCopyDialog.vue',
      'components/statusBar/WordGoalPopover.vue',
      'components/viewMorph/BatchRefactorDialog.vue',
      'components/viewMorph/PortableBundleDialog.vue',
      'components/viewMorph/ViewMorphGantt.vue',
      'components/viewMorph/ViewMorphJsonCanvas.vue',
      'components/viewMorph/ViewMorphStickyBar.vue',
      'components/viewMorph/ViewMorphTable.vue'
    ]) {
      const src = readRenderer(rel)
      expect(src, `${rel} should use --text-on-accent`).not.toContain('--capsule-text')
    }

    const onboardingCss = readRenderer('components/onboarding/onboarding.css')
    expect(onboardingCss).not.toMatch(/color:\s*#ffffff/i)
    expect(onboardingCss).not.toMatch(/rgb\(15 23 42 \/ 35%\)/)

    expect(readRenderer('components/editorWithTabs/CodeBlockRunOverlay.vue')).toContain('var(--font-family-mono)')
    expect(readRenderer('components/editorWithTabs/EditorInlineDiagnosticsOverlay.vue')).toContain('var(--font-family-mono)')
  })

  it('TD-019 modal/drawer hardening: focus trap, scroll lock, single close binding, IME Enter guard, WebClipper unmount, prefs', () => {
    const focusTrap = readRenderer('composables/useFocusTrap.ts')
    expect(focusTrap).toContain('document.addEventListener(\'keydown\', handleKeydown')
    expect(focusTrap).toMatch(/if\s*\(event\.key === 'Escape'\)\s*\{[\s\S]{0,240}event\.stopPropagation\(\)/)

    const inkModal = readRenderer('components/common/InkModal.vue')
    expect(inkModal).toContain('overflow')
    expect(inkModal).toContain('is-empty-header')

    for (const rel of [
      'components/exportCenter/ExportCenterModal.vue',
      'components/exportCenter/ExportBackgroundToast.vue',
      'components/about/index.vue',
      'components/import/index.vue',
      'components/rename/index.vue',
      'components/webClipper/WebClipperDialog.vue'
    ]) {
      const src = readRenderer(rel)
      expect(src, `${rel} should not bind both @update:open and @close`).not.toMatch(/@update:open=[\s\S]{0,200}@close=/)
    }

    expect(readRenderer('components/contextBundle/ContextBundleDrawer.vue')).not.toContain('handleWindowKeydown')
    expect(readRenderer('components/preflight/PreflightDrawer.vue')).not.toContain('window.addEventListener(\'keydown\'')

    for (const rel of [
      'components/rename/index.vue',
      'components/rename/ImageRenamePromptDialog.vue',
      'components/webClipper/WebClipperDialog.vue'
    ]) {
      const src = readRenderer(rel)
      expect(src, `${rel} needs IME guard`).toMatch(/isComposing|229/)
    }

    const clipper = readRenderer('components/webClipper/WebClipperDialog.vue')
    expect(clipper).toMatch(/onBeforeUnmount\(\(\)\s*=>\s*\{[\s\S]{0,120}activeClipNonce\s*\+=\s*1/)

    const refactorDialog = readRenderer('components/viewMorph/BatchRefactorDialog.vue')
    expect(refactorDialog).toContain('<InkModal')
    expect(refactorDialog).not.toContain('isCurrentFileReadOnly')
    expect(refactorDialog).toContain('lastBatchRefactorSnapshotId')

    const prefEditor = readRenderer('prefComponents/editor/index.vue')
    expect(prefEditor).toContain('maxlength="64"')
    expect(prefEditor).toContain(':aria-label=')

    const prefGeneral = readRenderer('prefComponents/general/index.vue')
    expect(prefGeneral).toContain('hotExitScratchErrors')

    const contextDrawer = readRenderer('components/contextBundle/ContextBundleDrawer.vue')
    expect(contextDrawer).toContain(':aria-label="t(\'contextBundle.searchPlaceholder\')"')
  })

  it('WhatsNew, 10 locales, and v0.17.0 docs accuracy', () => {
    const ids = WHATS_NEW_RELEASE_HIGHLIGHTS.map((h) => h.id)
    expect(ids.some((id) => id.includes('hot-exit'))).toBe(true)
    expect(ids.some((id) => id.includes('auto-replace'))).toBe(true)

    const en = flattenKeys(JSON.parse(readFileSync(resolve(localesDir, 'en.json'), 'utf8')) as Record<string, unknown>)
    const v017Keys = [
      'sideBar.toc.promoteAllHeadings',
      'sideBar.toc.demoteAllHeadings',
      'import.cleanNotionExport',
      'preferences.general.autoSave.hotExitEnabled',
      'preferences.general.autoSave.hotExitScratchErrors.empty',
      'preferences.general.autoSave.hotExitScratchErrors.relative',
      'preferences.general.autoSave.hotExitScratchErrors.not-found',
      'preferences.general.autoSave.hotExitScratchErrors.not-directory',
      'preferences.general.autoSave.hotExitScratchErrors.not-writable',
      'preferences.editor.writingBehavior.autoReplaceErrors.replacement-too-long',
      'viewMorph.batchRefactor.presetNotion'
    ]
    for (const k of v017Keys) {
      expect(en, `en.json missing ${k}`).toHaveProperty(k)
    }
    for (const file of ['zh-CN.json', 'de.json', 'es.json', 'fr.json', 'ja.json', 'ko.json', 'pt.json', 'tr.json', 'zh-TW.json']) {
      const loc = flattenKeys(JSON.parse(readFileSync(resolve(localesDir, file), 'utf8')) as Record<string, unknown>)
      for (const k of v017Keys) {
        expect(loc, `${file} missing ${k}`).toHaveProperty(k)
      }
    }

    expect(readDoc('end-user/EDITING.md')).toContain('Quick Open')
    expect(readDoc('end-user/EXPORT.md')).toMatch(/workspace folder|folder/i)
    expect(readDoc('end-user/EDITING.md')).toMatch(/space/i)
    expect(readDoc('end-user/EDITING.md')).toMatch(/WYSIWYG/i)
    expect(readDoc('zh-CN/editing.md')).toContain('快速打开')
    expect(readDoc('zh-CN/editing.md')).toContain('空格')
    expect(readDoc('zh-CN/editing.md')).toContain('所见即所得')
  })
})
