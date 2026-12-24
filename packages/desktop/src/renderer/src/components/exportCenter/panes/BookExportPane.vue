<template>
  <div class="ec-pane-scroll">
    <div class="ec-pane-head">
      <div>
        <h3>{{ format === 'epub' ? t('exportCenter.book.titleEpub') : t('exportCenter.book.titlePdf') }}</h3>
        <p>{{ format === 'epub' ? t('exportCenter.book.subtitleEpub') : t('exportCenter.book.subtitlePdf') }}</p>
      </div>
      <span class="ec-pill ec-pill--info ec-tabular">
        {{ t('export.book.summary', { chapters: selectedCount, words: totalSelectedWords.toLocaleString() }) }}
      </span>
    </div>

    <div class="ec-two-col">
      <div class="ec-field">
        <div class="ec-field-label">
          <span>{{ t('export.book.chaptersLabel') }}</span>
          <div class="ec-book-toolbar">
            <button
              type="button"
              class="ec-btn ec-btn--xs"
              :disabled="running || scanning"
              @click="handlePickFolder"
            >
              {{ t('export.book.chooseFolder') }}
            </button>
            <button
              type="button"
              class="ec-btn ec-btn--xs"
              :disabled="running"
              @click="handlePickFiles"
            >
              {{ t('export.book.addFiles') }}
            </button>
            <button
              type="button"
              class="ec-btn ec-btn--xs"
              :disabled="running || chapters.length === 0"
              @click="selectAll"
            >
              {{ t('export.book.selectAll') }}
            </button>
            <button
              type="button"
              class="ec-btn ec-btn--xs"
              :disabled="running || chapters.length === 0"
              @click="invertSelection"
            >
              {{ t('export.book.invertSelection') }}
            </button>
          </div>
        </div>

        <div
          v-if="scanning"
          class="ec-empty-box"
        >
          {{ t('export.book.scanning') }}
        </div>
        <div
          v-else-if="chapters.length === 0"
          class="ec-empty-box"
        >
          {{ t('export.book.emptyChapters') }}
        </div>
        <div
          v-else
          class="ec-list-box"
        >
          <div
            v-for="(ch, idx) in chapters"
            :key="ch.path"
            class="ec-list-row"
            :class="{ 'is-unchecked': !ch.checked, 'is-drag-over': dragOverIndex === idx }"
            :draggable="!running"
            @dragstart="dragFromIndex = idx"
            @dragover.prevent="dragOverIndex = idx"
            @dragleave="dragOverIndex = dragOverIndex === idx ? null : dragOverIndex"
            @drop.prevent="onDrop(idx)"
            @dragend="dragFromIndex = null; dragOverIndex = null"
          >
            <span
              class="ec-drag-grip"
              aria-hidden="true"
            >
              ⋮⋮
            </span>
            <input
              type="checkbox"
              :checked="ch.checked"
              :disabled="running"
              :aria-label="ch.filename"
              @change="toggleChapter(idx)"
            >
            <span
              class="ec-row-name"
              :title="ch.path"
            >
              {{ ch.filename }}
              <span
                v-if="currentDocPathname && ch.path === currentDocPathname"
                class="ec-tag"
                style="margin-left: 6px;"
              >
                {{ t('exportCenter.book.currentDocTag') }}
              </span>
            </span>
            <span class="ec-row-meta ec-tabular">
              {{ ch.wordCount.toLocaleString() }}
            </span>
            <button
              type="button"
              class="ec-icon-mini-btn"
              :disabled="running || idx === 0"
              :title="t('export.book.moveUp')"
              :aria-label="t('export.book.moveUp')"
              @click="moveChapter(idx, -1)"
            >
              ↑
            </button>
            <button
              type="button"
              class="ec-icon-mini-btn"
              :disabled="running || idx === chapters.length - 1"
              :title="t('export.book.moveDown')"
              :aria-label="t('export.book.moveDown')"
              @click="moveChapter(idx, 1)"
            >
              ↓
            </button>
            <button
              type="button"
              class="ec-icon-mini-btn"
              :disabled="running"
              :title="t('export.book.removeChapter')"
              :aria-label="t('export.book.removeChapter')"
              @click="removeChapter(idx)"
            >
              ×
            </button>
          </div>
        </div>
      </div>

      <div class="ec-stack">
        <div
          v-if="chapters.length === 0 && hasUnsavedCurrentDoc"
          class="ec-warn-banner"
        >
          {{ t('exportCenter.book.unsavedDocHint') }}
        </div>

        <div class="ec-field">
          <label
            class="ec-field-label"
            for="ec-book-title"
          >
            {{ t('export.book.bookTitleLabel') }}
          </label>
          <input
            id="ec-book-title"
            v-model="bookTitle"
            type="text"
            class="ec-input"
            :disabled="running"
            :placeholder="t('export.book.bookTitlePlaceholder')"
          >
        </div>

        <div class="ec-two-col-equal">
          <div class="ec-field">
            <label
              class="ec-field-label"
              for="ec-book-author"
            >
              {{ t('export.book.authorLabel') }}
            </label>
            <input
              id="ec-book-author"
              v-model="bookAuthor"
              type="text"
              class="ec-input"
              :disabled="running"
              :placeholder="t('export.book.authorPlaceholder')"
            >
          </div>
          <div class="ec-field">
            <label
              class="ec-field-label"
              for="ec-book-lang"
            >
              {{ t('export.book.languageLabel') }}
            </label>
            <input
              id="ec-book-lang"
              v-model="bookLanguage"
              type="text"
              class="ec-input"
              :disabled="running"
              placeholder="zh-CN"
            >
          </div>
        </div>

        <div class="ec-switch-row">
          <div class="ec-switch-title">
            {{ t('export.book.coverOption') }}
          </div>
          <button
            type="button"
            class="ec-switch"
            :class="{ 'is-on': includeCover }"
            role="switch"
            :aria-checked="includeCover"
            :disabled="running"
            @click="includeCover = !includeCover"
          />
        </div>

        <div class="ec-switch-row">
          <div class="ec-switch-title">
            {{ t('export.book.toc') }}
          </div>
          <button
            type="button"
            class="ec-switch"
            :class="{ 'is-on': includeToc }"
            role="switch"
            :aria-checked="includeToc"
            :disabled="running"
            @click="includeToc = !includeToc"
          />
        </div>

        <div class="ec-switch-row">
          <div class="ec-switch-title">
            {{ t('export.book.pageBreak') }}
          </div>
          <button
            type="button"
            class="ec-switch"
            :class="{ 'is-on': pageBreakBetweenChapters }"
            role="switch"
            :aria-checked="pageBreakBetweenChapters"
            :disabled="running"
            @click="pageBreakBetweenChapters = !pageBreakBetweenChapters"
          />
        </div>

        <div
          v-if="format === 'epub' && pandocChecked && !pandocAvailable"
          class="ec-warn-banner"
        >
          <strong>{{ t('export.book.pandocMissingTitle') }}</strong>
          <p style="margin: 4px 0 8px;">
            {{ t('export.book.pandocMissingBody') }}
          </p>
          <div class="ec-book-toolbar">
            <button
              type="button"
              class="ec-btn ec-btn--xs ec-btn--primary"
              @click="handleInstallPandoc"
            >
              {{ t('export.book.installPandoc') }} ↗
            </button>
            <button
              type="button"
              class="ec-btn ec-btn--xs"
              :disabled="checkingPandoc"
              @click="checkPandoc"
            >
              {{ checkingPandoc ? t('export.book.checkingPandoc') : t('export.book.recheckPandoc') }}
            </button>
          </div>
        </div>

        <div
          v-if="progress"
          class="ec-meter-card"
        >
          <div class="ec-book-progress-head">
            <span>{{ progressLabel }}</span>
            <span class="ec-tabular">{{ progressPercent }}%</span>
          </div>
          <div class="ec-meter-track">
            <div
              class="ec-meter-fill"
              :style="{ width: `${progressPercent}%` }"
            />
          </div>
          <button
            v-if="running"
            type="button"
            class="ec-btn ec-btn--xs ec-btn--danger"
            style="align-self: flex-end;"
            @click="handleCancel"
          >
            {{ t('export.book.cancel') }}
          </button>
        </div>

        <div
          v-if="result && !result.ok"
          class="ec-warn-banner"
          role="alert"
        >
          <strong>{{ t('export.book.exportFailed') }}</strong>
          <div>{{ result.message || result.errorCode }}</div>
        </div>
      </div>
    </div>
  </div>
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
import { escapeHtmlText } from '@/util/bookExportHtml'
import { useEditorStore } from '@/store/editor'
import { usePreferencesStore } from '@/store/preferences'
import { useProjectStore } from '@/store/project'
import { exportStyledHTML } from '@/util/exportHtml'
import { getCssForOptions, type PdfCssOptions } from '@/util/pdf'
import { PANDOC_INSTALL_URL } from '@/services/documentExport'
import type { ExportCenterFooterContext } from '../types'
import { showExportProgressToast, showExportSuccessToast } from '../useExportBackgroundToast'

interface ChapterItem extends BookExportFileEntry {
  checked: boolean
}

const BOOK_EXPORT_CSS = `
.book-cover { text-align: center; padding: 64px 24px 48px; }
.book-cover-title { font-size: 28px; font-weight: 700; margin-bottom: 12px; }
.book-cover-author { font-size: 16px; color: #59636e; }
.book-toc { margin: 16px 0 24px; padding: 16px 20px; border: 1px solid #e7e9ed; border-radius: 6px; }
.book-toc-list { list-style: none; margin: 0; padding: 0; }
.book-toc-item { margin: 4px 0; }
.book-toc-level-2 { padding-left: 16px; }
.book-toc-level-3 { padding-left: 32px; }
.book-toc-level-4 { padding-left: 48px; }
`

const props = withDefaults(
  defineProps<{
    active: boolean
    targetFormat?: BookExportFormat
    dirPath?: string
    preselectCurrentDoc?: boolean
  }>(),
  {
    targetFormat: 'epub',
    dirPath: undefined,
    preselectCurrentDoc: false
  }
)

const { t, locale } = useI18n()
const projectStore = useProjectStore()
const editorStore = useEditorStore()
const preferencesStore = usePreferencesStore()

const scanning = ref(false)
const running = ref(false)
const format = computed<BookExportFormat>(() => props.targetFormat ?? 'epub')
const currentDocPathname = computed(() => editorStore.currentFile?.pathname ?? '')
const hasUnsavedCurrentDoc = computed(
  () => Boolean(editorStore.currentFile && !editorStore.currentFile.pathname)
)
const sourceDir = ref('')
const chapters = ref<ChapterItem[]>([])
const bookTitle = ref('')
const bookAuthor = ref('')
const bookLanguage = ref(String(locale.value || 'en'))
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
let initializedOnce = false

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

watch(
  () => [props.active, format.value] as const,
  ([isActive, next]) => {
    if (isActive && next === 'epub' && !pandocChecked.value) {
      checkPandoc().catch(() => {})
    }
  },
  { immediate: true }
)

const countDocumentWords = (markdown: string): number => {
  const trimmed = markdown.trim()
  if (!trimmed) return 0
  const cjkCount = (trimmed.match(/[\u4e00-\u9fff]/g) ?? []).length
  const latinWords = trimmed
    .replace(/[\u4e00-\u9fff]/g, ' ')
    .trim()
    .split(/\s+/)
    .filter(Boolean).length
  return cjkCount + latinWords
}

const ensureCurrentDocChapter = (): void => {
  const file = editorStore.currentFile
  if (!file?.pathname) return
  const existing = chapters.value.find((c) => c.path === file.pathname)
  if (existing) {
    if (props.preselectCurrentDoc) {
      existing.checked = true
    }
    return
  }
  if (chapters.value.length === 0 || props.preselectCurrentDoc) {
    const filename = file.filename || window.path.basename(file.pathname)
    const entry: ChapterItem = {
      path: file.pathname,
      filename,
      sizeBytes: file.markdown?.length ?? 0,
      wordCount: countDocumentWords(file.markdown ?? ''),
      mtimeMs: Date.now(),
      checked: true
    }
    chapters.value = [entry, ...chapters.value]
    if (!bookTitle.value.trim()) {
      bookTitle.value = filename.replace(/\.[^.]+$/, '') || 'Untitled Book'
    }
  }
}

const scanDirectory = async (dirPath: string): Promise<void> => {
  if (!dirPath || !window.bookExport?.scan) return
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
    ensureCurrentDocChapter()
  } finally {
    scanning.value = false
  }
}

watch(
  () => [props.active, props.dirPath, props.preselectCurrentDoc] as const,
  ([isActive, target]) => {
    if (!isActive) return
    const dir = target || projectStore.projectTree?.pathname || ''
    if (!initializedOnce || (target && target !== sourceDir.value)) {
      initializedOnce = true
      bookLanguage.value = String(locale.value || 'en')
      if (dir) {
        bookTitle.value = window.path.basename(dir) || 'Untitled Book'
        scanDirectory(dir).catch(() => {})
      } else {
        ensureCurrentDocChapter()
      }
      return
    }
    ensureCurrentDocChapter()
  },
  { immediate: true }
)

const handlePickFolder = async (): Promise<void> => {
  const picked = await window.bookExport?.pickFolder()
  if (picked) {
    bookTitle.value = window.path.basename(picked) || bookTitle.value
    await scanDirectory(picked)
  }
}

const handlePickFiles = async (): Promise<void> => {
  const picked = await window.bookExport?.pickFiles()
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
  if (moved) list.splice(nextIndex, 0, moved)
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

const onDrop = (targetIndex: number): void => {
  const fromIndex = dragFromIndex.value
  dragFromIndex.value = null
  dragOverIndex.value = null
  if (fromIndex === null || fromIndex === targetIndex) return
  const list = [...chapters.value]
  const [moved] = list.splice(fromIndex, 1)
  if (moved) list.splice(targetIndex, 0, moved)
  chapters.value = list
}

const handleInstallPandoc = (): void => {
  window.electron.shell.openExternal(PANDOC_INSTALL_URL).catch(() => {})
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

const executePrimary = async (): Promise<void> => {
  const chosenPaths = selectedChapters.value.map((c) => c.path)
  if (running.value || chosenPaths.length === 0) return

  const safeTitle = (bookTitle.value.trim() || 'Untitled Book').replace(/[\\/:*?"<>|]/g, '_')
  const ext = format.value === 'epub' ? '.epub' : '.pdf'
  const baseFolder = sourceDir.value || window.path.dirname(chosenPaths[0]!)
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

  showExportProgressToast({
    formatLabel: format.value === 'pdf' ? t('exportCenter.book.pdfLabel') : 'EPUB 3',
    description: safeTitle + ext,
    progressPercent: 20
  })

  try {
    const res = await window.bookExport.start({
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
    result.value = res
    if (res.ok && res.filePath) {
      showExportSuccessToast({
        formatLabel: format.value === 'pdf' ? t('exportCenter.book.pdfLabel') : 'EPUB 3',
        description: res.filePath,
        filePath: res.filePath
      })
    }
  } finally {
    running.value = false
    activeJobId.value = null
  }
}

const handleCancel = async (): Promise<void> => {
  if (activeJobId.value) {
    await window.bookExport?.cancel(activeJobId.value)
  }
}

onMounted(() => {
  disposeProgress =
    window.bookExport?.onProgress((p) => {
      progress.value = p
      if (running.value && p.stage !== 'done' && p.stage !== 'cancelled') {
        showExportProgressToast({
          formatLabel: format.value === 'pdf' ? t('exportCenter.book.pdfLabel') : 'EPUB 3',
          description: progressLabel.value,
          progressPercent: progressPercent.value
        })
      }
    }) ?? null
  disposeRenderRequest =
    window.bookExport?.onRenderRequest((req) => {
      handleRenderRequest(req).catch(() => {})
    }) ?? null
})

onBeforeUnmount(() => {
  disposeProgress?.()
  disposeRenderRequest?.()
})

const footerContext = computed<ExportCenterFooterContext>(() => ({
  statusText: t('export.book.summary', {
    chapters: selectedCount.value,
    words: totalSelectedWords.value.toLocaleString()
  }),
  isWarning: chapters.value.length > 0 && selectedCount.value === 0,
  primaryLabel:
    format.value === 'pdf'
      ? t('exportCenter.book.actionPdf')
      : t('exportCenter.book.actionEpub'),
  primaryDisabled: running.value || selectedCount.value === 0,
  primaryBusy: running.value
}))

defineExpose({
  footerContext,
  executePrimary
})
</script>

<style scoped>
.ec-book-toolbar {
  display: flex;
  flex-wrap: wrap;
  gap: 6px;
}

.ec-empty-box {
  padding: 20px;
  text-align: center;
  font-size: 12.5px;
  color: var(--text-tertiary);
  background: var(--surface-chrome);
  border: 1px solid var(--border-subtle);
  border-radius: var(--radius-md);
}

.ec-drag-grip {
  color: var(--text-tertiary);
  font-size: 12px;
  cursor: grab;
  user-select: none;
}

.ec-list-row.is-drag-over {
  outline: 1.5px dashed var(--color-accent);
}

.ec-book-progress-head {
  display: flex;
  justify-content: space-between;
  font-size: 12px;
  color: var(--text-secondary);
}
</style>
