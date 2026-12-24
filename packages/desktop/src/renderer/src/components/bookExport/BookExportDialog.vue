<template>
  <el-dialog
    v-model="visible"
    width="820px"
    :close-on-click-modal="!running"
    :close-on-press-escape="!running"
    :show-close="!running"
    class="book-export-dialog"
    @closed="handleClosed"
  >
    <template #header>
      <div class="book-export-header">
        <span class="book-export-title">{{ t('export.book.title') }}</span>
        <span class="book-export-summary book-export-tabular">
          {{ t('export.book.summary', { chapters: selectedCount, words: totalSelectedWords.toLocaleString() }) }}
        </span>
      </div>
    </template>

    <div class="book-export-body">
      <div class="book-export-columns">
        <!-- Left column: Reorderable chapter selection -->
        <div class="book-export-left">
          <div class="book-export-section-head">
            <span class="book-export-label">{{ t('export.book.chaptersLabel') }}</span>
            <div class="book-export-toolbar">
              <button
                type="button"
                class="book-export-btn"
                :disabled="running || scanning"
                @click="handlePickFolder"
              >
                {{ t('export.book.chooseFolder') }}
              </button>
              <button
                type="button"
                class="book-export-btn"
                :disabled="running"
                @click="handlePickFiles"
              >
                {{ t('export.book.addFiles') }}
              </button>
              <button
                type="button"
                class="book-export-btn"
                :disabled="running || chapters.length === 0"
                @click="selectAll"
              >
                {{ t('export.book.selectAll') }}
              </button>
              <button
                type="button"
                class="book-export-btn"
                :disabled="running || chapters.length === 0"
                @click="invertSelection"
              >
                {{ t('export.book.invertSelection') }}
              </button>
            </div>
          </div>

          <div v-if="scanning" class="book-export-empty">
            {{ t('export.book.scanning') }}
          </div>
          <div v-else-if="chapters.length === 0" class="book-export-empty">
            {{ t('export.book.emptyChapters') }}
          </div>
          <ul v-else class="book-export-chapter-list">
            <li
              v-for="(ch, idx) in chapters"
              :key="ch.path"
              class="book-export-chapter-row"
              :class="{ 'is-unchecked': !ch.checked, 'is-drag-over': dragOverIndex === idx }"
              :draggable="!running"
              @dragstart="onDragStart(idx)"
              @dragover.prevent="onDragOver(idx)"
              @dragleave="onDragLeave(idx)"
              @drop.prevent="onDrop(idx)"
              @dragend="onDragEnd"
            >
              <span class="book-export-drag-grip" aria-hidden="true">⋮⋮</span>
              <input
                type="checkbox"
                class="book-export-checkbox"
                :checked="ch.checked"
                :disabled="running"
                :aria-label="ch.filename"
                @change="toggleChapter(idx)"
              />
              <span class="book-export-chapter-name" :title="ch.path">{{ ch.filename }}</span>
              <span class="book-export-chapter-words book-export-tabular">
                {{ ch.wordCount.toLocaleString() }} w
              </span>
              <span class="book-export-order-actions">
                <button
                  type="button"
                  class="book-export-icon-btn"
                  :disabled="running || idx === 0"
                  :title="t('export.book.moveUp')"
                  :aria-label="t('export.book.moveUp')"
                  @click="moveChapter(idx, -1)"
                >
                  ↑
                </button>
                <button
                  type="button"
                  class="book-export-icon-btn"
                  :disabled="running || idx === chapters.length - 1"
                  :title="t('export.book.moveDown')"
                  :aria-label="t('export.book.moveDown')"
                  @click="moveChapter(idx, 1)"
                >
                  ↓
                </button>
                <button
                  type="button"
                  class="book-export-icon-btn"
                  :disabled="running"
                  :title="t('export.book.removeChapter')"
                  :aria-label="t('export.book.removeChapter')"
                  @click="removeChapter(idx)"
                >
                  ×
                </button>
              </span>
            </li>
          </ul>
        </div>

        <!-- Right column: Format, metadata, toggles, Pandoc notice -->
        <div class="book-export-right">
          <div class="book-export-field">
            <label class="book-export-label">{{ t('export.book.formatLabel') }}</label>
            <div class="book-export-seg" role="radiogroup">
              <button
                type="button"
                role="radio"
                :aria-checked="format === 'pdf'"
                class="book-export-seg-btn"
                :class="{ 'is-active': format === 'pdf' }"
                :disabled="running"
                @click="format = 'pdf'"
              >
                PDF
              </button>
              <button
                type="button"
                role="radio"
                :aria-checked="format === 'epub'"
                class="book-export-seg-btn"
                :class="{ 'is-active': format === 'epub' }"
                :disabled="running"
                @click="format = 'epub'"
              >
                EPUB 3
              </button>
            </div>
          </div>

          <div class="book-export-field">
            <label class="book-export-label" for="book-export-title-input">
              {{ t('export.book.bookTitleLabel') }}
            </label>
            <input
              id="book-export-title-input"
              v-model="bookTitle"
              type="text"
              class="book-export-input"
              :disabled="running"
              :placeholder="t('export.book.bookTitlePlaceholder')"
            />
          </div>

          <div class="book-export-field-row">
            <div class="book-export-field">
              <label class="book-export-label" for="book-export-author-input">
                {{ t('export.book.authorLabel') }}
              </label>
              <input
                id="book-export-author-input"
                v-model="bookAuthor"
                type="text"
                class="book-export-input"
                :disabled="running"
                :placeholder="t('export.book.authorPlaceholder')"
              />
            </div>
            <div class="book-export-field book-export-lang-field">
              <label class="book-export-label" for="book-export-lang-input">
                {{ t('export.book.languageLabel') }}
              </label>
              <input
                id="book-export-lang-input"
                v-model="bookLanguage"
                type="text"
                class="book-export-input"
                :disabled="running"
                placeholder="en"
              />
            </div>
          </div>

          <div class="book-export-options-card">
            <label class="book-export-switch-row">
              <span class="book-export-switch-label">{{ t('export.book.coverOption') }}</span>
              <input
                v-model="includeCover"
                type="checkbox"
                class="book-export-switch-input"
                :aria-label="t('export.book.coverOption')"
                :disabled="running"
              />
            </label>
            <label class="book-export-switch-row">
              <span class="book-export-switch-label">{{ t('export.book.toc') }}</span>
              <input
                v-model="includeToc"
                type="checkbox"
                class="book-export-switch-input"
                :aria-label="t('export.book.toc')"
                :disabled="running"
              />
            </label>
            <label class="book-export-switch-row">
              <span class="book-export-switch-label">{{ t('export.book.pageBreak') }}</span>
              <input
                v-model="pageBreakBetweenChapters"
                type="checkbox"
                class="book-export-switch-input"
                :aria-label="t('export.book.pageBreak')"
                :disabled="running"
              />
            </label>
          </div>

          <!-- BL-014a aligned notice when EPUB is chosen without local Pandoc -->
          <div
            v-if="format === 'epub' && pandocChecked && !pandocAvailable"
            class="book-export-pandoc-guide"
          >
            <strong class="book-export-pandoc-title">{{ t('export.book.pandocMissingTitle') }}</strong>
            <p class="book-export-pandoc-body">{{ t('export.book.pandocMissingBody') }}</p>
            <div class="book-export-pandoc-actions">
              <button
                type="button"
                class="book-export-btn is-primary"
                @click="handleInstallPandoc"
              >
                {{ t('export.book.installPandoc') }} ↗
              </button>
              <button
                type="button"
                class="book-export-btn"
                :disabled="checkingPandoc"
                @click="checkPandoc"
              >
                {{ checkingPandoc ? t('export.book.checkingPandoc') : t('export.book.recheckPandoc') }}
              </button>
            </div>
          </div>

          <div v-if="progress" class="book-export-progress">
            <div class="book-export-progress-head">
              <span>{{ progressLabel }}</span>
              <span class="book-export-tabular">{{ progressPercent }}%</span>
            </div>
            <div class="book-export-progress-track">
              <div class="book-export-progress-fill" :style="{ width: `${progressPercent}%` }" />
            </div>
          </div>

          <div
            v-if="result"
            class="book-export-result"
            :class="result.ok ? 'is-success' : 'is-error'"
          >
            <template v-if="result.ok">
              <div class="book-export-result-title">{{ t('export.book.exportSuccess') }}</div>
              <div class="book-export-result-meta" :title="result.filePath">
                {{ result.filePath }}
              </div>
              <button
                v-if="result.filePath"
                type="button"
                class="book-export-btn"
                @click="handleShowInFolder"
              >
                {{ t('export.book.showInFolder') }}
              </button>
            </template>
            <template v-else>
              <div class="book-export-result-title">{{ t('export.book.exportFailed') }}</div>
              <div class="book-export-result-meta">{{ result.message || result.errorCode }}</div>
            </template>
          </div>
        </div>
      </div>
    </div>

    <template #footer>
      <div class="book-export-footer">
        <span class="book-export-footer-hint">{{ t('export.book.footerHint') }}</span>
        <div class="book-export-footer-actions">
          <button
            v-if="running"
            type="button"
            class="book-export-btn is-danger"
            @click="handleCancel"
          >
            {{ t('export.book.cancel') }}
          </button>
          <template v-else>
            <button
              type="button"
              class="book-export-btn"
              @click="visible = false"
            >
              {{ t('export.book.close') }}
            </button>
            <button
              type="button"
              class="book-export-btn is-primary"
              :disabled="selectedCount === 0"
              @click="handleStartExport"
            >
              {{ t('export.book.exportButton') }}
            </button>
          </template>
        </div>
      </div>
    </template>
  </el-dialog>
</template>

<script setup lang="ts">
import { computed, onBeforeUnmount, onMounted, ref, watch } from 'vue'
import { useI18n } from 'vue-i18n'
import type {
  BookExportFileEntry,
  BookExportFormat,
  BookExportProgress,
  BookExportRenderRequest,
  BookExportResult
} from '@shared/types/bookExport'
import bus from '@/bus'
import { escapeHtmlText } from '@/util/bookExportHtml'
import { useEditorStore } from '@/store/editor'
import { usePreferencesStore } from '@/store/preferences'
import { useProjectStore } from '@/store/project'
import { exportStyledHTML } from '@/util/exportHtml'
import { getCssForOptions, type PdfCssOptions } from '@/util/pdf'
import { PANDOC_INSTALL_URL } from '@/services/documentExport'

interface ChapterItem extends BookExportFileEntry {
  checked: boolean
}

const BOOK_EXPORT_CSS = `
.book-cover {
  text-align: center;
  padding: 64px 24px 48px;
}
.book-cover-title {
  font-size: 28px;
  font-weight: 700;
  margin-bottom: 12px;
}
.book-cover-author {
  font-size: 16px;
  color: #59636e;
}
.book-toc {
  margin: 16px 0 24px;
  padding: 16px 20px;
  border: 1px solid #e7e9ed;
  border-radius: 6px;
}
.book-toc-list {
  list-style: none;
  margin: 0;
  padding: 0;
}
.book-toc-item {
  margin: 4px 0;
}
.book-toc-level-2 { padding-left: 16px; }
.book-toc-level-3 { padding-left: 32px; }
.book-toc-level-4 { padding-left: 48px; }
`

const { t, locale } = useI18n()
const projectStore = useProjectStore()
const editorStore = useEditorStore()
const preferencesStore = usePreferencesStore()

const visible = ref(false)
const scanning = ref(false)
const running = ref(false)
const format = ref<BookExportFormat>('pdf')
const sourceDir = ref('')
const chapters = ref<ChapterItem[]>([])
const bookTitle = ref('')
const bookAuthor = ref('')
const bookLanguage = ref('en')
const includeCover = ref(true)
const includeToc = ref(true)
const pageBreakBetweenChapters = ref(true)
const pandocAvailable = ref(false)
const pandocChecked = ref(false)
const checkingPandoc = ref(false)
const progress = ref<BookExportProgress | null>(null)
const result = ref<BookExportResult | null>(null)
const activeJobId = ref<string | null>(null)
const dragFromIndex = ref<number | null>(null)
const dragOverIndex = ref<number | null>(null)

const selectedChapters = computed(() => chapters.value.filter((c) => c.checked))
const selectedCount = computed(() => selectedChapters.value.length)
const totalSelectedWords = computed(() =>
  selectedChapters.value.reduce((sum, ch) => sum + ch.wordCount, 0)
)
const progressPercent = computed(() => {
  if (!progress.value) return 0
  if (progress.value.stage === 'done') return 100
  if (progress.value.stage === 'packaging') return 80
  if (progress.value.stage === 'rendering') return 50
  return 20
})
const progressLabel = computed(() => {
  if (!progress.value) return ''
  if (progress.value.stage === 'done') return t('export.book.stageDone')
  if (progress.value.stage === 'cancelled') return t('export.book.stageCancelled')
  if (progress.value.stage === 'packaging') return t('export.book.stagePackaging')
  if (progress.value.stage === 'rendering') return t('export.book.stageRendering')
  return t('export.book.stagePreparing')
})

let disposeProgress: (() => void) | null = null
let disposeRenderRequest: (() => void) | null = null

const checkPandoc = async (): Promise<void> => {
  if (checkingPandoc.value || !window.documentExport?.checkPandoc) return
  checkingPandoc.value = true
  try {
    const status = await window.documentExport.checkPandoc()
    pandocAvailable.value = Boolean(status?.available)
  } catch {
    pandocAvailable.value = false
  } finally {
    pandocChecked.value = true
    checkingPandoc.value = false
  }
}

watch(format, (next) => {
  if (next === 'epub' && !pandocChecked.value) {
    checkPandoc().catch(() => {})
  }
})

const scanDirectory = async (dirPath: string): Promise<void> => {
  if (!dirPath) return
  scanning.value = true
  result.value = null
  progress.value = null
  try {
    const scanned = await window.bookExport.scan(dirPath)
    sourceDir.value = scanned.dirPath
    chapters.value = scanned.files.map((f) => ({ ...f, checked: true }))
    if (!bookTitle.value.trim()) {
      bookTitle.value = window.path.basename(scanned.dirPath) || 'Untitled Book'
    }
  } finally {
    scanning.value = false
  }
}

const open = async (payload?: { dirPath?: string }): Promise<void> => {
  visible.value = true
  result.value = null
  progress.value = null
  bookLanguage.value = String(locale.value || 'en')
  const targetDir = payload?.dirPath || projectStore.projectTree?.pathname || ''
  if (targetDir) {
    bookTitle.value = window.path.basename(targetDir) || 'Untitled Book'
    await scanDirectory(targetDir)
  } else {
    sourceDir.value = ''
    chapters.value = []
    if (!bookTitle.value.trim()) {
      bookTitle.value = 'Untitled Book'
    }
  }
  if (format.value === 'epub' && !pandocChecked.value) {
    checkPandoc().catch(() => {})
  }
}

const handlePickFolder = async (): Promise<void> => {
  const picked = await window.bookExport.pickFolder()
  if (picked) {
    bookTitle.value = window.path.basename(picked) || bookTitle.value
    await scanDirectory(picked)
  }
}

const handlePickFiles = async (): Promise<void> => {
  const picked = await window.bookExport.pickFiles()
  if (!picked || picked.length === 0) return
  const existing = new Set(chapters.value.map((c) => c.path))
  for (const item of picked) {
    if (!existing.has(item.path)) {
      chapters.value.push({ ...item, checked: true })
      existing.add(item.path)
    }
  }
}

const toggleChapter = (index: number): void => {
  const target = chapters.value[index]
  if (target) target.checked = !target.checked
}

const moveChapter = (index: number, delta: -1 | 1): void => {
  const nextIndex = index + delta
  if (nextIndex < 0 || nextIndex >= chapters.value.length) return
  const list = [...chapters.value]
  const [moved] = list.splice(index, 1)
  list.splice(nextIndex, 0, moved)
  chapters.value = list
}

const removeChapter = (index: number): void => {
  chapters.value = chapters.value.filter((_, idx) => idx !== index)
}

const selectAll = (): void => {
  chapters.value = chapters.value.map((c) => ({ ...c, checked: true }))
}

const invertSelection = (): void => {
  chapters.value = chapters.value.map((c) => ({ ...c, checked: !c.checked }))
}

const onDragStart = (index: number): void => {
  dragFromIndex.value = index
}

const onDragOver = (index: number): void => {
  dragOverIndex.value = index
}

const onDragLeave = (index: number): void => {
  if (dragOverIndex.value === index) {
    dragOverIndex.value = null
  }
}

const onDrop = (targetIndex: number): void => {
  const fromIndex = dragFromIndex.value
  dragFromIndex.value = null
  dragOverIndex.value = null
  if (fromIndex === null || fromIndex === targetIndex) return
  const list = [...chapters.value]
  const [moved] = list.splice(fromIndex, 1)
  list.splice(targetIndex, 0, moved)
  chapters.value = list
}

const onDragEnd = (): void => {
  dragFromIndex.value = null
  dragOverIndex.value = null
}

const handleInstallPandoc = (): void => {
  window.electron.shell.openExternal(PANDOC_INSTALL_URL).catch(() => {})
}

const handleShowInFolder = async (): Promise<void> => {
  if (result.value?.filePath) {
    await window.bookExport.showItemInFolder(result.value.filePath)
  }
}

const handleRenderRequest = async (req: BookExportRenderRequest): Promise<void> => {
  try {
    const pdfCss = await getCssForOptions({
      type: 'pdf',
      theme: 'default'
    } as PdfCssOptions)
    let html = await exportStyledHTML(undefined, req.markdown, {
      title: req.title,
      printOptimization: true,
      extraCss: `${pdfCss}\n${BOOK_EXPORT_CSS}`,
      toc: req.tocHtml,
      baseDir: req.baseDir ?? undefined,
      strictDoubleTildeStrikethrough: preferencesStore.strictDoubleTildeStrikethrough,
      appearance: 'light'
    })

    if (includeCover.value) {
      const safeTitle = escapeHtmlText(req.title || bookTitle.value || 'Untitled Book')
      const safeAuthor = bookAuthor.value.trim()
        ? `<p class="book-cover-author">${escapeHtmlText(bookAuthor.value.trim())}</p>`
        : ''
      const coverSection = `<header class="book-cover"><div class="book-cover-title">${safeTitle}</div>${safeAuthor}</header><div class="mu-page-break" data-page-break="true"></div>`
      html = html.replace('<article class="markdown-body">', `<article class="markdown-body">${coverSection}`)
    }

    window.bookExport.respondRender({
      requestId: req.requestId,
      html
    })
  } catch (err) {
    window.bookExport.respondRender({
      requestId: req.requestId,
      error: err instanceof Error ? err.message : String(err)
    })
  }
}

const handleStartExport = async (): Promise<void> => {
  const chosenPaths = selectedChapters.value.map((c) => c.path)
  if (chosenPaths.length === 0) return

  const safeTitle = (bookTitle.value.trim() || 'Untitled Book').replace(/[\\/:*?"<>|]/g, '_')
  const ext = format.value === 'epub' ? '.epub' : '.pdf'
  const baseFolder = sourceDir.value || window.path.dirname(chosenPaths[0])
  const defaultPath = window.path.join(baseFolder, `${safeTitle}${ext}`)

  const targetPath = await window.bookExport.pickSaveTarget({
    format: format.value,
    defaultPath
  })
  if (!targetPath) return

  running.value = true
  result.value = null
  const jobId = `book-${Date.now()}`
  activeJobId.value = jobId

  const currentTabId = editorStore.currentFile?.id
  const blockRemoteImages =
    editorStore.isRemoteImageBlockingActiveForTab(currentTabId) ||
    Boolean(preferencesStore.blockRemoteImages)

  try {
    result.value = await window.bookExport.start({
      jobId,
      chapters: chosenPaths,
      baseDir: sourceDir.value || null,
      targetPath,
      format: format.value,
      title: bookTitle.value.trim() || 'Untitled Book',
      author: bookAuthor.value.trim(),
      language: bookLanguage.value.trim() || 'en',
      includeCover: includeCover.value,
      includeToc: includeToc.value,
      pageBreakBetweenChapters: pageBreakBetweenChapters.value,
      blockRemoteImages,
      epubEngine: 'auto'
    })
  } finally {
    running.value = false
    activeJobId.value = null
  }
}

const handleCancel = async (): Promise<void> => {
  if (activeJobId.value) {
    await window.bookExport.cancel(activeJobId.value)
  }
}

const handleClosed = (): void => {
  if (!running.value) {
    result.value = null
    progress.value = null
  }
}

onMounted(() => {
  bus.on('open-book-export', open)
  disposeProgress = window.bookExport?.onProgress((p) => {
    progress.value = p
  }) ?? null
  disposeRenderRequest = window.bookExport?.onRenderRequest((req) => {
    handleRenderRequest(req).catch(() => {})
  }) ?? null
})

onBeforeUnmount(() => {
  bus.off('open-book-export', open)
  disposeProgress?.()
  disposeRenderRequest?.()
})
</script>

<style scoped>
.book-export-header {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 12px;
  padding-right: 24px;
}

.book-export-title {
  font-size: 14px;
  font-weight: 600;
  color: var(--text-primary);
}

.book-export-summary {
  font-size: 12px;
  color: var(--text-tertiary);
}

.book-export-tabular {
  font-variant-numeric: tabular-nums;
}

.book-export-body {
  color: var(--text-primary);
}

.book-export-columns {
  display: grid;
  grid-template-columns: minmax(0, 1.25fr) minmax(270px, 1fr);
  gap: 18px;
}

.book-export-left,
.book-export-right {
  display: flex;
  flex-direction: column;
  gap: 10px;
  min-width: 0;
}

.book-export-section-head {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 8px;
  flex-wrap: wrap;
}

.book-export-toolbar {
  display: flex;
  align-items: center;
  gap: 6px;
  flex-wrap: wrap;
}

.book-export-label {
  font-size: 12px;
  font-weight: 600;
  color: var(--text-secondary);
}

.book-export-btn {
  min-height: 26px;
  padding: 4px 10px;
  font-size: 12px;
  font-weight: 500;
  border-radius: var(--radius-sm);
  border: 1px solid var(--border-default);
  background: var(--surface-elevated);
  color: var(--text-primary);
  cursor: pointer;
  transition: background-color var(--motion-fast), border-color var(--motion-fast);
}

.book-export-btn:hover:not(:disabled) {
  background: var(--surface-hover);
}

.book-export-btn:focus-visible {
  outline: 2px solid var(--color-accent);
  outline-offset: 1px;
}

.book-export-btn:disabled {
  opacity: 0.48;
  cursor: not-allowed;
}

.book-export-btn.is-primary {
  background: var(--color-accent-solid);
  border-color: var(--color-accent-solid);
  color: var(--text-on-accent);
}

.book-export-btn.is-primary:hover:not(:disabled) {
  background: var(--color-accent-solid-hover);
  border-color: var(--color-accent-solid-hover);
}

.book-export-btn.is-danger {
  background: var(--color-danger-solid, #B91C1C);
  border-color: var(--color-danger-solid, #B91C1C);
  color: var(--text-on-accent);
}

.book-export-chapter-list {
  list-style: none;
  margin: 0;
  padding: 0;
  border: 1px solid var(--border-subtle);
  border-radius: var(--radius-md);
  max-height: 320px;
  overflow-y: auto;
  background: var(--surface-editor);
}

.book-export-chapter-row {
  display: flex;
  align-items: center;
  gap: 8px;
  padding: 7px 10px;
  border-bottom: 1px solid var(--border-subtle);
  font-size: 13px;
  transition: opacity var(--motion-fast), background-color var(--motion-fast);
}

.book-export-chapter-row:last-child {
  border-bottom: none;
}

.book-export-chapter-row.is-unchecked {
  opacity: 0.5;
}

.book-export-chapter-row.is-drag-over {
  background: var(--surface-selected);
}

.book-export-drag-grip {
  cursor: grab;
  color: var(--text-tertiary);
  user-select: none;
  font-size: 12px;
}

.book-export-checkbox {
  cursor: pointer;
}

.book-export-chapter-name {
  flex: 1;
  min-width: 0;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
  color: var(--text-primary);
}

.book-export-chapter-words {
  font-size: 12px;
  color: var(--text-tertiary);
}

.book-export-order-actions {
  display: inline-flex;
  align-items: center;
  gap: 2px;
}

.book-export-icon-btn {
  width: 22px;
  height: 22px;
  display: inline-flex;
  align-items: center;
  justify-content: center;
  border-radius: var(--radius-sm);
  border: 1px solid transparent;
  background: transparent;
  color: var(--text-secondary);
  cursor: pointer;
  font-size: 12px;
}

.book-export-icon-btn:hover:not(:disabled) {
  background: var(--surface-hover);
  border-color: var(--border-subtle);
  color: var(--text-primary);
}

.book-export-icon-btn:disabled {
  opacity: 0.35;
  cursor: not-allowed;
}

.book-export-empty {
  padding: 32px 16px;
  text-align: center;
  font-size: 13px;
  color: var(--text-tertiary);
  border: 1px dashed var(--border-default);
  border-radius: var(--radius-md);
}

.book-export-field {
  display: flex;
  flex-direction: column;
  gap: 5px;
}

.book-export-field-row {
  display: flex;
  gap: 8px;
}

.book-export-field-row .book-export-field:first-child {
  flex: 1;
}

.book-export-lang-field {
  width: 82px;
}

.book-export-input {
  height: 30px;
  padding: 4px 10px;
  font-size: 13px;
  color: var(--text-primary);
  background: var(--surface-editor);
  border: 1px solid var(--border-default);
  border-radius: var(--radius-sm);
}

.book-export-input:focus-visible {
  outline: 2px solid var(--color-accent-focus);
  border-color: var(--border-focus);
}

.book-export-seg {
  display: flex;
  border: 1px solid var(--border-default);
  border-radius: var(--radius-sm);
  overflow: hidden;
  background: var(--surface-chrome);
}

.book-export-seg-btn {
  flex: 1;
  min-height: 28px;
  border: none;
  background: transparent;
  color: var(--text-secondary);
  font-size: 12px;
  font-weight: 500;
  cursor: pointer;
  padding: 4px 8px;
}

.book-export-seg-btn.is-active {
  background: var(--color-accent-solid);
  color: var(--text-on-accent);
}

.book-export-options-card {
  display: flex;
  flex-direction: column;
  gap: 8px;
  padding: 10px 12px;
  border: 1px solid var(--border-subtle);
  border-radius: var(--radius-md);
  background: var(--surface-chrome);
}

.book-export-switch-row {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 8px;
  cursor: pointer;
  font-size: 12px;
  color: var(--text-primary);
}

.book-export-switch-input {
  accent-color: var(--color-accent-solid);
  cursor: pointer;
}

.book-export-pandoc-guide {
  padding: 10px 12px;
  border-radius: var(--radius-md);
  border: 1px solid var(--color-warning);
  background: var(--color-warning-soft);
  color: var(--text-primary);
  font-size: 12px;
}

.book-export-pandoc-title {
  display: block;
  color: var(--color-warning-text);
  margin-bottom: 4px;
}

.book-export-pandoc-body {
  margin: 0 0 8px;
  line-height: 1.45;
  color: var(--text-secondary);
}

.book-export-pandoc-actions {
  display: flex;
  gap: 6px;
}

.book-export-progress {
  display: flex;
  flex-direction: column;
  gap: 6px;
}

.book-export-progress-head {
  display: flex;
  justify-content: space-between;
  font-size: 12px;
  color: var(--text-secondary);
}

.book-export-progress-track {
  height: 6px;
  border-radius: 999px;
  background: var(--surface-chrome);
  overflow: hidden;
}

.book-export-progress-fill {
  height: 100%;
  background: var(--color-accent-solid);
  transition: width var(--motion-normal);
}

.book-export-result {
  padding: 10px 12px;
  border-radius: var(--radius-md);
  font-size: 12px;
  display: flex;
  flex-direction: column;
  gap: 6px;
}

.book-export-result.is-success {
  background: var(--color-success-soft);
  border: 1px solid var(--color-success);
}

.book-export-result.is-error {
  background: var(--color-danger-soft);
  border: 1px solid var(--color-danger);
}

.book-export-result-title {
  font-weight: 600;
}

.book-export-result-meta {
  color: var(--text-secondary);
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.book-export-footer {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 12px;
}

.book-export-footer-hint {
  font-size: 11px;
  color: var(--text-tertiary);
}

.book-export-footer-actions {
  display: flex;
  align-items: center;
  gap: 8px;
}
</style>
