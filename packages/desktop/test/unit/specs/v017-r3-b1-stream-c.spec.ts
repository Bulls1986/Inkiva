import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { describe, expect, it } from 'vitest'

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
    expect(searchVue).toMatch(/const docKeyup = \(event: KeyboardEvent\) => \{\s*if \(!showSearch\.value\) return\s*if \(event\.isComposing \|\| event\.keyCode === 229\) return/)
    expect(searchVue).toMatch(/document\.querySelector\('\[aria-modal="true"\]'\)/)
    expect(searchVue).toMatch(/const handleEnterKey = \(event: KeyboardEvent\) => \{\s*if \(event\.isComposing \|\| event\.keyCode === 229\) return/)
    expect(searchVue).toMatch(/isCaseSensitive\.value|flags/)
    expect(searchVue).toMatch(/searchValue\.value\.length\s*>\s*\d+/)

    for (const rel of [
      'components/commandPalette/index.vue',
      'components/editorWithTabs/GotoLineDialog.vue',
      'components/linkRefactor/LinkRefactorDialog.vue',
      'components/preflight/HookConfirmDialog.vue',
      'components/statusBar/WordGoalPopover.vue',
      'components/viewMorph/PortableBundleDialog.vue',
      'components/viewMorph/WorkspaceSwitcherDialog.vue',
      'components/viewMorph/UniversalFilterBar.vue',
      'components/sideBar/documentIntelligence.vue',
      'components/editorWithTabs/EditorGutterOverlay.vue'
    ]) {
      expect(readRenderer(rel), rel).toMatch(/isComposing.*229|229.*isComposing/)
    }
  })

  it('R3-04: sourceCode image upload regex escapes id and uses non-greedy [^)]* to avoid swallowing sibling images', () => {
    const src = readRenderer('components/editorWithTabs/sourceCode.vue')
    expect(src).toContain('[^)]*')
    expect(src).not.toContain('new RegExp(`!\\\\[' + '$' + '{id}' + '\\\\]\\\\(.*\\\\)`)')
    expect(src).toMatch(/escapeRegExp|replace\(\/\[\.\*\+\?\^\$\{\}\(\)\|\\\[\]\\\\\]\/g/)
  })

  it('PM #16 & PM #17: shows hot-exit notice in DocumentEncryptionModal and open-folder CTA in BatchRefactorDialog', () => {
    const enc = readRenderer('components/encryption/DocumentEncryptionModal.vue')
    expect(enc).toContain('hotExitEnabled')
    expect(enc).toContain('加密文档不参与热退出自动保留')

    const refactor = readRenderer('components/viewMorph/BatchRefactorDialog.vue')
    expect(refactor).toContain('openFolderDialog')
    expect(refactor).toContain('batch-refactor-open-folder-btn')
  })
})
