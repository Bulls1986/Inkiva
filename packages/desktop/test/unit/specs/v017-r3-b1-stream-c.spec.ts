import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { describe, expect, it } from 'vitest'
import {
  hasVisibleModalDialog,
  isImeComposing,
  replaceSourceImageById,
  SEARCH_REGEX_MAX_LENGTH,
  validateSearchRegex
} from '@/components/common/inputGuards'

const rendererRoot = resolve(__dirname, '../../../src/renderer/src')

const readRenderer = (relPath: string): string =>
  readFileSync(resolve(rendererRoot, relPath), 'utf8').replace(/\r\n/g, '\n')

describe('v0.17.0 Round 3 Batch 1 Stream C (UI contrast, A11y, Motion, IME, Regex, UX)', () => {
  it('UI-01..03, UI-10..13, UI-18: uses semantic tokens for AiReviewOverlay, preferenceStatus, overlays, solid buttons, titleBar close, and editor.vue', () => {
    const aiOverlay = readRenderer('components/aiReview/AiReviewOverlay.vue')
    expect(aiOverlay).toContain('var(--color-warning-soft)')
    expect(aiOverlay).toContain('var(--color-warning-text)')
    expect(aiOverlay).toContain('var(--color-danger-soft)')
    expect(aiOverlay).toContain('var(--color-danger-text)')
    expect(aiOverlay).toContain('var(--color-accent-soft)')
    expect(aiOverlay).toContain('var(--color-accent-text)')
    expect(aiOverlay).toContain('useI18n')
    expect(aiOverlay).not.toContain('rgba(217, 119, 6, 0.12)')
    expect(aiOverlay).not.toContain('#b45309')

    const aiState = readRenderer('components/aiReview/useAiReviewState.ts')
    expect(aiState).not.toMatch(/\$\{res\.error\?\.code \?\? 'REJECTED'\}:/)

    const reviewStore = readRenderer('store/reviewAnnotations.ts')
    expect(reviewStore).toContain('export const DEFAULT_ANNOTATION_KIND_PREFIX_MAP')

    const prefStatus = readRenderer('prefComponents/common/preferenceStatus.vue')
    expect(prefStatus).toContain('var(--color-info-text)')
    expect(prefStatus).toContain('var(--color-danger-text)')
    expect(prefStatus).not.toContain('#2563A8')
    expect(prefStatus).not.toContain('#C23030')
    expect(prefStatus).not.toContain('#7CB7FF')

    for (const rel of [
      'components/orphanImages/OrphanImagesDialog.vue',
      'components/sideBar/HistoryDiffDialog.vue',
      'components/typstExport/TypstExportDialog.vue',
      'components/linkRefactor/LinkRefactorDialog.vue'
    ]) {
      const src = readRenderer(rel)
      expect(src, rel).toContain('var(--overlay-backdrop)')
    }

    for (const [rel, pattern] of [
      ['components/sideBar/search.vue', /\.no-data \.el-button\.is-text\.is-has-bg\s*\{[^}]*color:\s*var\(--text-on-accent\)/],
      ['components/sideBar/tree.vue', /\.empty-project \.el-button\.is-text\.is-has-bg\s*\{[^}]*color:\s*var\(--text-on-accent\)/],
      ['components/reviewAnnotations/ReviewAnnotationPanel.vue', /\.review-primary-btn\s*\{[^}]*color:\s*var\(--text-on-accent\)/],
      ['components/editorWithTabs/AiPasteCleanToast.vue', /\.ai-paste-toast__primary\s*\{[^}]*color:\s*var\(--text-on-accent/],
      ['components/editorWithTabs/GotoLineDialog.vue', /\.goto-line-dialog__btn\s*\{[^}]*color:\s*var\(--text-on-accent/],
      ['components/encryption/LockedDocumentPlaceholder.vue', /\.locked-doc-unlock-btn\s*\{[^}]*color:\s*var\(--text-on-accent\)/],
      ['components/updater/UpdateCard.vue', /\.uc-btn-primary\s*\{[^}]*color:\s*var\(--text-on-accent\)/],
      ['components/batchExport/BatchExportDialog.vue', /\.batch-export-btn\.is-primary\s*\{[^}]*color:\s*var\(--text-on-accent\)/],
      ['components/sideBar/documentIntelligence.vue', /\.restore-button--primary\s*\{[^}]*color:\s*var\(--text-on-accent\)/]
    ] as const) {
      expect(readRenderer(rel), rel).toMatch(pattern)
    }

    expect(readRenderer('components/titleBar/index.vue')).toMatch(
      /\.frameless-titlebar-close:hover\s*\{[^}]*background-color:\s*var\(--color-danger-solid\)/
    )

    const editorVue = readRenderer('components/editorWithTabs/editor.vue')
    expect(editorVue).toMatch(/<button[^>]*type="button"[^>]*class="icon-close"[^>]*:aria-label=/s)
    expect(editorVue).toMatch(/& \.icon-close\s*\{[^}]*z-index:\s*1;/)
    expect(editorVue).toContain('editorHostPort.value?.setOptions({ hideQuickInsertHint: value })')
  })

  it('UI-04..09, UI-14..17, UI-19..21: satisfies WCAG 2.2 semantics, labels, reduced-motion, and keyboard reachability', () => {
    const searchVue = readRenderer('components/search/index.vue')
    expect(searchVue).toMatch(/<button[^>]*class="left-arrow"[^>]*:aria-label=/s)
    expect(searchVue).toMatch(/<button[^>]*:aria-pressed="isCaseSensitive"[^>]*class="is-case-sensitive"/s)
    expect(searchVue).toMatch(/<button[^>]*:aria-pressed="isWholeWord"[^>]*class="is-whole-word"/s)
    expect(searchVue).toMatch(/<button[^>]*:aria-pressed="isRegexp"[^>]*class="is-regex"/s)
    expect(searchVue).toMatch(/ref="search"[\s\S]{0,180}:aria-label=/s)
    expect(searchVue).toMatch(/v-model="replaceValue"[\s\S]{0,180}:aria-label=/s)

    const notifications = readRenderer('components/editorWithTabs/notifications.vue')
    expect(notifications).not.toMatch(/<span[^>]*class="inline-button"/)
    expect(notifications).toMatch(/<button[^>]*class="inline-button"[^>]*:aria-label=/s)

    for (const rel of [
      'components/editorWithTabs/AuthorshipReviewDrawer.vue',
      'components/liveLinks/PdfSplitPaneDrawer.vue',
      'components/liveLinks/PromptRunnerDrawer.vue',
      'components/outlineStudio/OutlineIntelligenceDrawer.vue'
    ]) {
      expect(readRenderer(rel), rel).toContain('role="dialog"')
    }
    expect(readRenderer('components/editorWithTabs/GotoLineDialog.vue')).toContain('aria-modal="true"')

    const slideshow = readRenderer('components/slideshow/SlideshowOverlay.vue')
    expect(slideshow).toMatch(/class="slideshow-btn"[^>]*:aria-label=/s)

    const pdfDrawer = readRenderer('components/liveLinks/PdfSplitPaneDrawer.vue')
    expect(pdfDrawer).toMatch(/data-testid="pdf-split-prev-page"[^>]*:aria-label=/s)
    expect(pdfDrawer).toMatch(/data-testid="pdf-split-next-page"[^>]*:aria-label=/s)

    const corkboard = readRenderer('components/outlineStudio/OutlineCorkboardModal.vue')
    expect(corkboard).toMatch(/data-testid="corkboard-move-up-btn"[^>]*:aria-label=/s)
    expect(corkboard).toMatch(/data-testid="corkboard-move-down-btn"[^>]*:aria-label=/s)
    expect(corkboard).toMatch(/data-testid="corkboard-promote-btn"[^>]*:aria-label=/s)
    expect(corkboard).toMatch(/data-testid="corkboard-demote-btn"[^>]*:aria-label=/s)

    const uploader = readRenderer('prefComponents/image/components/uploader/index.vue')
    expect(uploader).toMatch(/class="initial-button"[^>]*:aria-label=/s)
    expect(uploader).toMatch(/class="status-indicator"[^>]*:aria-label=/s)
    expect(uploader).toMatch(/class="refresh-button"[^>]*:aria-label=/s)
    expect(uploader).toMatch(/class="link"[^>]*role="button"/s)
    expect(uploader).toContain('prefers-reduced-motion: reduce')

    expect(readRenderer('components/editorWithTabs/GotoLineDialog.vue')).toMatch(/:aria-label=[\s\S]{0,160}data-testid="goto-line-input"|data-testid="goto-line-input"[\s\S]{0,160}:aria-label=/s)
    expect(readRenderer('components/statusBar/WordGoalPopover.vue')).toMatch(/:aria-label=[\s\S]{0,160}data-testid="word-goal-target-input"/s)
    expect(readRenderer('components/commandPalette/index.vue')).toMatch(/role="combobox"[\s\S]{0,220}:aria-label=/s)

    expect(readRenderer('components/bookExport/BookExportDialog.vue')).toMatch(/v-model="includeCover"[\s\S]{0,140}:aria-label=/s)
    expect(readRenderer('components/bookExport/BookExportDialog.vue')).toMatch(/v-model="pageBreakBetweenChapters"[\s\S]{0,140}:aria-label=/s)
    expect(readRenderer('components/exportCenter/panes/BatchExportPane.vue')).toMatch(/:aria-label="file\.filename"[\s\S]{0,120}toggleFile\(file\.path\)"/s)
    expect(readRenderer('components/linkRefactor/LinkRefactorDialog.vue')).toMatch(/:aria-label="file\.relativePath"[\s\S]{0,160}link-refactor-checkbox-/s)
    expect(readRenderer('components/orphanImages/OrphanImagesDialog.vue')).toMatch(/:aria-label="item\.fileName \|\| item\.filePath"[\s\S]{0,160}orphan-images-item-checkbox"/s)
    expect(readRenderer('components/statusBar/EditorStatusBar.vue')).toMatch(/:aria-label="item\.label"[\s\S]{0,160}toggleDictionaryLanguage\(item\.code\)"/s)

    for (const rel of [
      'components/webClipper/WebClipperDialog.vue',
      'components/documentExport/DocumentExportOverlay.vue',
      'components/exportCenter/ExportBackgroundToast.vue',
      'assets/styles/editorBase.css'
    ]) {
      expect(readRenderer(rel), rel).toContain('prefers-reduced-motion: reduce')
    }

    expect(readRenderer('components/titleBar/index.vue')).toMatch(/class="filename"[\s\S]{0,140}role="button"/s)
    expect(readRenderer('components/viewMorph/WorkspaceSwitcherDialog.vue')).toMatch(/class="vm-switcher-row"[\s\S]{0,200}role="button"/s)
    expect(readRenderer('components/contextBundle/ContextBundleDrawer.vue')).toMatch(/class="context-bundle-drawer__file-path"[\s\S]{0,160}role="button"/s)
  })

  it('R3-02..03 & R3-12..21: guards IME composition in search bar and all 10 dialogs/popovers, and hardens regex checks', () => {
    const searchVue = readRenderer('components/search/index.vue')
    expect(searchVue).toMatch(/const docKeyup = \(event: KeyboardEvent\) => \{\s*if \(!showSearch\.value\) return\s*if \(isImeComposing\(event\)\) return/)
    expect(searchVue).toContain('if (hasVisibleModalDialog()) return')
    expect(searchVue).not.toContain("document.querySelector('[aria-modal=\"true\"]')")
    expect(searchVue).toMatch(/const handleEnterKey = \(event: KeyboardEvent\) => \{\s*if \(isImeComposing\(event\)\) return/)
    expect(searchVue).toContain('validateSearchRegex(')

    for (const rel of [
      'components/commandPalette/index.vue',
      'components/editorWithTabs/GotoLineDialog.vue',
      'components/linkRefactor/LinkRefactorDialog.vue',
      'components/preflight/HookConfirmDialog.vue',
      'components/statusBar/WordGoalPopover.vue',
      'components/viewMorph/PortableBundleDialog.vue',
      'components/viewMorph/UniversalFilterBar.vue',
      'components/sideBar/documentIntelligence.vue',
      'components/editorWithTabs/EditorGutterOverlay.vue'
    ]) {
      expect(readRenderer(rel), rel).toMatch(/isComposing.*229|229.*isComposing/)
    }
    const switcher = readRenderer('components/viewMorph/WorkspaceSwitcherDialog.vue')
    expect(switcher).toContain('isImeComposing($event)')
    expect(switcher).toMatch(/switchToWorkspace\(ws\.realPath, false\)/)
  })

  it('R3-04: sourceCode image upload uses replaceSourceImageById helper and never swallows sibling images', () => {
    const src = readRenderer('components/editorWithTabs/sourceCode.vue')
    expect(src).toContain('replaceSourceImageById(')
    expect(src).not.toContain('new RegExp(`!\\\\[' + '$' + '{id}' + '\\\\]\\\\(.*\\\\)`)')
  })

  it('Rework P1/P2: DocumentEncryptionModal i18n/fallback & styles, BatchRefactorDialog flex banner, AiReviewOverlay AA buttons, notifications & residual tokens', () => {
    const enc = readRenderer('components/encryption/DocumentEncryptionModal.vue')
    expect(enc).toContain('hotExitEnabled')
    expect(enc).toContain("t('encryption.hotExitNotice')")
    expect(enc).toContain('Encrypted documents are excluded from Hot Exit')
    expect(enc).toMatch(/\.enc-modal__hot-exit-note\s*\{[^}]*color:\s*var\(--text-secondary\)/)

    const refactor = readRenderer('components/viewMorph/BatchRefactorDialog.vue')
    expect(refactor).toContain('openFolderDialog')
    expect(refactor).toContain('batch-refactor-open-folder-btn')
    expect(refactor).toMatch(/\.vm-warn-banner\s*\{[^}]*display:\s*flex[^}]*justify-content:\s*space-between/)
    expect(refactor).toMatch(/\.vm-warn-banner \.vm-modal-btn\s*\{[^}]*flex-shrink:\s*0/)

    const aiOverlay = readRenderer('components/aiReview/AiReviewOverlay.vue')
    expect(aiOverlay).toMatch(/\.ai-review-btn\.is-accept\s*\{[^}]*color:\s*var\(--color-success-text\)/)
    expect(aiOverlay).toMatch(/\.ai-review-btn\.is-danger\s*\{[^}]*color:\s*var\(--color-danger-text\)/)
    expect(aiOverlay).not.toContain('#059669')
    expect(aiOverlay).not.toContain('#dc2626')

    const notifications = readRenderer('components/editorWithTabs/notifications.vue')
    expect(notifications).toMatch(/& \.inline-button\s*\{[^}]*padding:\s*0;[^}]*background:\s*transparent;/)

    expect(readRenderer('components/sideBar/search.vue')).toMatch(/\.batch-replace-apply-btn\s*\{[^}]*color:\s*var\(--text-on-accent\)/)
    expect(readRenderer('components/sideBar/tree.vue')).toMatch(/\.empty-project \.el-button\.is-text\.is-has-bg:active\s*\{[^}]*color:\s*var\(--text-on-accent\)/)
    expect(readRenderer('components/batchExport/BatchExportDialog.vue')).not.toMatch(/color:\s*#ffffff/i)
    expect(readRenderer('components/orphanImages/OrphanImagesDialog.vue')).not.toContain('rgb(15 23 42')
  })

  it('runtime behavior: isImeComposing, validateSearchRegex (ReDoS/length/flags), and replaceSourceImageById (sibling image preservation)', () => {
    // IME composition guard
    expect(isImeComposing({ isComposing: true, keyCode: 13 })).toBe(true)
    expect(isImeComposing({ isComposing: false, keyCode: 229 })).toBe(true)
    expect(isImeComposing({ isComposing: false, keyCode: 13 })).toBe(false)
    expect(isImeComposing(null)).toBe(false)

    // Regex length & nested-quantifier ReDoS guards + flags
    expect(validateSearchRegex('a'.repeat(SEARCH_REGEX_MAX_LENGTH + 1))).toEqual({ ok: false, error: 'too-long' })
    expect(validateSearchRegex('(a+)+')).toEqual({ ok: false, error: 'nested-quantifier' })
    expect(validateSearchRegex('([a-z]+)*')).toEqual({ ok: false, error: 'nested-quantifier' })
    expect(validateSearchRegex('[unclosed')).toEqual({ ok: false, error: 'invalid' })
    expect(validateSearchRegex('a*')).toEqual({ ok: false, error: 'empty-match' })

    const ci = validateSearchRegex('foo', { isCaseSensitive: false, isWholeWord: true })
    expect(ci.ok).toBe(true)
    expect(ci.regex?.test('FOO')).toBe(true)
    expect(ci.regex?.test('foobar')).toBe(false)

    const cs = validateSearchRegex('foo', { isCaseSensitive: true, isWholeWord: true })
    expect(cs.ok).toBe(true)
    expect(cs.regex?.test('FOO')).toBe(false)
    expect(cs.regex?.test('a foo b')).toBe(true)

    // Source image upload regex: special chars in id + sibling image on same line
    const line = 'Before ![img[1].a+b](blob:local-1) and ![other](https://example.com/2.png) after'
    const replaced = replaceSourceImageById(line, 'img[1].a+b', 'diagram', 'https://cdn.example.com/1.png')
    expect(replaced.nextLine).toBe(
      'Before ![diagram](https://cdn.example.com/1.png) and ![other](https://example.com/2.png) after'
    )
    expect(replaced.match?.[0]).toBe('![img[1].a+b](blob:local-1)')
  })

  it('runtime behavior: hasVisibleModalDialog ignores hidden Element Plus overlays and detects visible modals', () => {
    const container = document.createElement('div')
    document.body.appendChild(container)
    try {
      // Closed <el-dialog>: .el-overlay has display:none while inner dialog keeps aria-modal="true"
      const hiddenOverlay = document.createElement('div')
      hiddenOverlay.className = 'el-overlay'
      hiddenOverlay.style.display = 'none'
      const hiddenElDialog = document.createElement('div')
      hiddenElDialog.setAttribute('role', 'dialog')
      hiddenElDialog.setAttribute('aria-modal', 'true')
      hiddenOverlay.appendChild(hiddenElDialog)
      container.appendChild(hiddenOverlay)
      expect(hasVisibleModalDialog(container)).toBe(false)

      // Hidden by visibility:hidden
      const visibilityHidden = document.createElement('div')
      visibilityHidden.setAttribute('aria-modal', 'true')
      visibilityHidden.style.visibility = 'hidden'
      container.appendChild(visibilityHidden)
      expect(hasVisibleModalDialog(container)).toBe(false)

      // Hidden by HTML hidden attribute
      const attrHidden = document.createElement('div')
      attrHidden.setAttribute('aria-modal', 'true')
      attrHidden.hidden = true
      container.appendChild(attrHidden)
      expect(hasVisibleModalDialog(container)).toBe(false)

      // Visible modal blocks Escape
      const visibleOverlay = document.createElement('div')
      visibleOverlay.style.display = 'block'
      const visibleDialog = document.createElement('div')
      visibleDialog.setAttribute('role', 'dialog')
      visibleDialog.setAttribute('aria-modal', 'true')
      visibleOverlay.appendChild(visibleDialog)
      container.appendChild(visibleOverlay)
      expect(hasVisibleModalDialog(container)).toBe(true)

      expect(hasVisibleModalDialog(null)).toBe(false)
    } finally {
      container.remove()
    }
  })
})
