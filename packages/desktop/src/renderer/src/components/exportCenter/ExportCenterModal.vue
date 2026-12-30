<template>
  <InkModal
    :open="open"
    :hidden="hiddenForNativeSave"
    size="2xl"
    :flush-body="true"
    :close-on-backdrop="canClose"
    :close-on-esc="canClose"
    :show-close="canClose"
    :close-aria-label="t('dialog.close')"
    data-testid="export-center-modal"
    @close="handleRequestClose"
  >
    <template #header="{ titleId }">
      <div class="ec-header-row">
        <div class="ec-header-left">
          <h2
            :id="titleId"
            class="ec-header-title"
          >
            {{ t('exportCenter.title') }}
          </h2>
          <span
            v-if="docPillText"
            class="ec-doc-pill"
            data-testid="export-center-doc-badge"
          >
            {{ docPillText }}
          </span>
        </div>

        <div class="ec-scope-wrap">
          <span class="ec-scope-label">
            {{ t('exportCenter.scopes.label') }}
          </span>
          <div
            class="ec-scope-seg"
            role="tablist"
            :aria-label="t('exportCenter.scopes.label')"
            data-testid="ec-scope-seg"
          >
            <button
              v-for="scopeItem in EXPORT_SCOPES"
              :key="scopeItem"
              type="button"
              role="tab"
              class="ec-scope-btn"
              :class="{
                'is-active': activeScope === scopeItem,
                'is-disabled': !isScopeAllowed(activeFormat, scopeItem)
              }"
              :aria-selected="activeScope === scopeItem"
              :aria-disabled="!isScopeAllowed(activeFormat, scopeItem)"
              :data-tooltip="getScopeTooltip(scopeItem)"
              :data-testid="`ec-scope-${scopeItem}`"
              @click="selectScope(scopeItem)"
            >
              <span class="ec-scope-btn-label">{{ t(`exportCenter.scopes.${scopeItem}`) }}</span>
            </button>
          </div>
        </div>
      </div>
    </template>

    <div class="ec-shell-body">
      <nav
        class="ec-nav"
        :aria-label="t('exportCenter.navAriaLabel')"
      >
        <template
          v-for="(item, idx) in formatAdapters"
          :key="item.id"
        >
          <div
            v-if="idx === 3"
            class="ec-nav-divider"
            role="separator"
          />
          <button
            type="button"
            class="ec-nav-item"
            :class="{ 'is-active': activeFormat === item.id }"
            :aria-current="activeFormat === item.id ? 'page' : undefined"
            :data-testid="`ec-nav-${item.id}`"
            @click="selectFormat(item.id)"
          >
            <span
              class="ec-nav-icon"
              aria-hidden="true"
            >
              <svg
                v-if="item.id === 'pdf'"
                width="16"
                height="16"
                viewBox="0 0 16 16"
                fill="none"
                stroke="currentColor"
                stroke-width="1.4"
              >
                <path d="M3.5 2h6l3 3v9a1 1 0 0 1-1 1h-8a1 1 0 0 1-1-1V3a1 1 0 0 1 1-1z" />
                <path d="M9.5 2v3h3" />
              </svg>
              <svg
                v-else-if="item.id === 'html'"
                width="16"
                height="16"
                viewBox="0 0 16 16"
                fill="none"
                stroke="currentColor"
                stroke-width="1.4"
              >
                <circle cx="8" cy="8" r="6" />
                <path d="M2.5 8h11M8 2a9 9 0 0 1 0 12M8 2a9 9 0 0 0 0 12" />
              </svg>
              <svg
                v-else-if="item.id === 'png'"
                width="16"
                height="16"
                viewBox="0 0 16 16"
                fill="none"
                stroke="currentColor"
                stroke-width="1.4"
              >
                <rect x="2" y="2.5" width="12" height="11" rx="1.5" />
                <circle cx="5.5" cy="6" r="1.1" />
                <path d="M2.5 11.5l3-3 2.5 2.5 2.5-3 3 3.5" />
              </svg>
              <svg
                v-else-if="item.id === 'epub'"
                width="16"
                height="16"
                viewBox="0 0 16 16"
                fill="none"
                stroke="currentColor"
                stroke-width="1.4"
              >
                <path d="M3 2.5h4.5a2 2 0 0 1 2 2v9a1.5 1.5 0 0 0-1.5-1.5H3v-9.5z" />
                <path d="M13 2.5H8.5a2 2 0 0 0-2 2v9a1.5 1.5 0 0 1 1.5-1.5H13v-9.5z" />
              </svg>
              <svg
                v-else-if="item.id === 'pandoc'"
                width="16"
                height="16"
                viewBox="0 0 16 16"
                fill="none"
                stroke="currentColor"
                stroke-width="1.4"
              >
                <path d="M3 2.5h10v11H3z" />
                <path d="M5.5 6h5M5.5 8.5h5M5.5 11h3" />
              </svg>
              <svg
                v-else
                width="16"
                height="16"
                viewBox="0 0 16 16"
                fill="none"
                stroke="currentColor"
                stroke-width="1.4"
              >
                <rect x="2" y="3" width="12" height="3" rx="0.8" />
                <path d="M3 6v6.5a1 1 0 0 0 1 1h8a1 1 0 0 0 1-1V6M6.5 9h3" />
              </svg>
            </span>
            <span class="ec-nav-text">
              <span class="ec-nav-name">{{ t(item.nameKey) }}</span>
              <span class="ec-nav-ext">{{ item.extLabel }}</span>
            </span>
          </button>
        </template>
      </nav>

      <div class="ec-stage">
        <div
          v-if="currentMissingImagesCount > 0 && activeScope === 'current'"
          class="ec-missing-preflight-bar"
          role="status"
          data-testid="ec-missing-preflight-bar"
        >
          <span>{{ t('exportFeedback.preflight.title', { count: currentMissingImagesCount }) }}</span>
          <button
            type="button"
            class="ec-btn ec-btn--xs ec-btn--primary"
            data-testid="ec-missing-preflight-fix"
            @click="handleJumpToMissingImage"
          >
            {{ t('exportFeedback.preflight.fixFirstBtn') }}
          </button>
        </div>
        <div
          v-if="activeFormat === 'pdf' && activeScope === 'current'"
          class="ec-engine-bar"
          data-testid="ec-pdf-engine-bar"
        >
          <div
            class="ec-engine-seg"
            role="tablist"
            :aria-label="t('exportCenter.engines.ariaLabel')"
          >
            <button
              type="button"
              role="tab"
              class="ec-engine-btn"
              :class="{ 'is-active': activePdfEngine === 'standard' }"
              :aria-selected="activePdfEngine === 'standard'"
              data-testid="ec-pdf-engine-standard"
              @click="selectPdfEngine('standard')"
            >
              <span class="ec-engine-btn-label">{{ t('exportCenter.engines.standard') }}</span>
            </button>
            <button
              type="button"
              role="tab"
              class="ec-engine-btn"
              :class="{ 'is-active': activePdfEngine === 'typst' }"
              :aria-selected="activePdfEngine === 'typst'"
              data-testid="ec-pdf-engine-typst"
              @click="selectPdfEngine('typst')"
            >
              <span class="ec-engine-btn-label">{{ t('exportCenter.engines.typst') }}</span>
              <span class="ec-tag">{{ t('exportCenter.engines.academicTag') }}</span>
            </button>
          </div>
          <span class="ec-inline-note">
            {{
              activePdfEngine === 'standard'
                ? t('exportCenter.engines.standardHint')
                : t('exportCenter.engines.typstHint')
            }}
          </span>
        </div>

        <PdfExportPane
          v-show="isPdfStandardShown"
          ref="pdfPaneRef"
          :modal-open="open"
          :active="isPdfStandardActive"
          :hidden-for-native-save="hiddenForNativeSave"
          :repeat-export="repeatExport"
          :initial-page-numbers="initialPageNumbers"
          @update:hidden-for-native-save="hiddenForNativeSave = $event"
          @close-modal="closeWithoutCancel"
        />
        <TypstExportPane
          v-if="activeFormat === 'pdf' && activeScope === 'current' && activePdfEngine === 'typst'"
          :key="`typst-${paneRetryKeys.typst || 0}`"
          ref="typstPaneRef"
          :active="open && activeFormat === 'pdf' && activeScope === 'current' && activePdfEngine === 'typst'"
          @close-modal="closeWithoutCancel"
        />
        <HtmlExportPane
          v-if="activeFormat === 'html' && activeScope === 'current'"
          ref="htmlPaneRef"
          :active="open && activeFormat === 'html' && activeScope === 'current'"
          @close-modal="closeWithoutCancel"
        />
        <LongPngExportPane
          v-if="activeFormat === 'png' && activeScope === 'current'"
          ref="pngPaneRef"
          :active="open && activeFormat === 'png' && activeScope === 'current'"
          @close-modal="closeWithoutCancel"
        />
        <BatchExportPane
          v-show="activeScope === 'batch'"
          :key="`batch-${paneRetryKeys.batch || 0}`"
          ref="batchPaneRef"
          :active="open && activeScope === 'batch'"
          :target-format="batchTargetFormat"
        />
        <BookExportPane
          v-show="activeScope === 'book'"
          :key="`book-${paneRetryKeys.book || 0}`"
          ref="bookPaneRef"
          :active="open && activeScope === 'book'"
          :target-format="bookTargetFormat"
          :dir-path="bookDirPath"
          :preselect-current-doc="preselectCurrentDoc"
        />
        <PandocExportPane
          v-if="activeFormat === 'pandoc' && activeScope === 'current'"
          :key="`pandoc-${paneRetryKeys.pandoc || 0}`"
          ref="pandocPaneRef"
          :active="open && activeFormat === 'pandoc' && activeScope === 'current'"
          :initial-sub-format="activeSubFormat"
          @close-modal="closeWithoutCancel"
        />
        <ArchiveExportPane
          v-if="activeFormat === 'archive' && activeScope === 'current'"
          :key="`archive-${paneRetryKeys.archive || 0}`"
          ref="archivePaneRef"
          :active="open && activeFormat === 'archive' && activeScope === 'current'"
          :initial-sub-format="activeSubFormat"
          @close-modal="closeWithoutCancel"
        />
      </div>
    </div>

    <template #footer>
      <div class="ec-footer-row">
        <div
          class="ec-footer-hint"
          :class="footerHintClasses"
          role="status"
          aria-live="polite"
        >
          <span
            class="ec-status-dot"
            :class="{ 'is-stale': footerContext.isWarning }"
            aria-hidden="true"
          />
          <span>{{ footerContext.statusText }}</span>
        </div>
        <div class="ec-footer-actions">
          <button
            type="button"
            class="ec-btn"
            data-testid="export-center-cancel"
            :disabled="!canClose"
            @click="handleRequestClose"
          >
            {{ t('dialog.cancel') }}
          </button>
          <button
            type="button"
            class="ec-btn ec-btn--primary"
            data-testid="export-center-primary"
            :disabled="footerContext.primaryDisabled"
            @click="handleExecutePrimary"
          >
            {{ footerContext.primaryLabel }}
          </button>
        </div>
      </div>
    </template>
  </InkModal>
</template>

<script setup lang="ts">
import { computed, defineAsyncComponent, defineComponent, h, nextTick, reactive, ref, watch, type Component } from 'vue'
import { useI18n } from 'vue-i18n'
import InkModal from '@/components/common/InkModal.vue'
import { useEditorStore } from '@/store/editor'
import { useProjectStore } from '@/store/project'
import { imageInsertionCoordinator } from '@/services/imageInsertionCoordinator'
import { EXPORT_FORMAT_ADAPTERS, getExportFormatAdapter } from './exportFormatRegistry'
import {
  EXPORT_SCOPES,
  getDisabledReasonKey,
  isScopeAllowed,
  resolveFormatTransition,
  resolveInitialPayload,
  resolveScopeTransition
} from './exportMatrix'
import type {
  ExportCenterFooterContext,
  ExportCenterOpenPayload,
  ExportScope,
  ExportTargetFormat,
  PdfEngine
} from './types'
import PdfExportPane from './panes/PdfExportPane.vue'
import HtmlExportPane from './panes/HtmlExportPane.vue'
import LongPngExportPane from './panes/LongPngExportPane.vue'
import './exportCenter.css'

type AsyncPaneKey = 'batch' | 'book' | 'pandoc' | 'typst' | 'archive'
const paneRetryKeys = reactive<Record<AsyncPaneKey, number>>({
  batch: 0,
  book: 0,
  pandoc: 0,
  typst: 0,
  archive: 0
})

const createExportPaneAsync = (key: AsyncPaneKey, loader: () => Promise<{ default: Component }>): Component => {
  const LoadingView = defineComponent({
    name: `ExportPaneLoading_${key}`,
    setup () {
      const i18n = useI18n()
      const isZh = () => String(i18n.locale?.value || '').toLowerCase().startsWith('zh')
      return () => h(
        'div',
        {
          class: 'ec-pane-state ec-pane-state--loading',
          role: 'status',
          'aria-live': 'polite',
          'data-testid': 'ec-pane-loading'
        },
        isZh() ? '正在加载导出选项…' : 'Loading export options…'
      )
    }
  })

  const ErrorView = defineComponent({
    name: `ExportPaneError_${key}`,
    setup () {
      const i18n = useI18n()
      const isZh = () => String(i18n.locale?.value || '').toLowerCase().startsWith('zh')
      return () => h(
        'div',
        {
          class: 'ec-pane-state ec-pane-state--error',
          role: 'alert',
          'data-testid': 'ec-pane-error'
        },
        [
          h(
            'p',
            { class: 'ec-pane-state__title' },
            isZh() ? '当前导出面板加载失败，请点击重试。' : 'Failed to load this export panel. Please retry.'
          ),
          h(
            'button',
            {
              type: 'button',
              class: 'ec-btn',
              'data-testid': 'ec-pane-retry',
              onClick: () => {
                paneRetryKeys[key] += 1
              }
            },
            isZh() ? '重试' : 'Retry'
          )
        ]
      )
    }
  })

  return defineAsyncComponent({
    loader,
    delay: 120,
    loadingComponent: LoadingView,
    errorComponent: ErrorView,
    onError (_error, _retry, fail) {
      fail()
    }
  })
}

const BatchExportPane = createExportPaneAsync('batch', () => import('./panes/BatchExportPane.vue'))
const BookExportPane = createExportPaneAsync('book', () => import('./panes/BookExportPane.vue'))
const PandocExportPane = createExportPaneAsync('pandoc', () => import('./panes/PandocExportPane.vue'))
const TypstExportPane = createExportPaneAsync('typst', () => import('./panes/TypstExportPane.vue'))
const ArchiveExportPane = createExportPaneAsync('archive', () => import('./panes/ArchiveExportPane.vue'))

const props = defineProps<{
  open: boolean
  initialPayload?: ExportCenterOpenPayload | null
}>()

const emit = defineEmits<{
  'update:open': [open: boolean]
}>()

const { t } = useI18n()
const editorStore = useEditorStore()
const projectStore = useProjectStore()
const formatAdapters = EXPORT_FORMAT_ADAPTERS

const activeFormat = ref<ExportTargetFormat>('pdf')
const activeScope = ref<ExportScope>('current')
const activePdfEngine = ref<PdfEngine>('standard')
const activeSubFormat = ref<string | undefined>(undefined)
const repeatExport = ref(false)
const initialPageNumbers = ref(false)
const bookDirPath = ref<string | undefined>(undefined)
const preselectCurrentDoc = ref(false)
const hiddenForNativeSave = ref(false)
const autoNotice = ref<{ kind: 'notice' | 'warn'; text: string } | null>(null)

interface PaneHandle {
  footerContext?: ExportCenterFooterContext
  executePrimary?: () => void | Promise<void>
}
interface PdfPaneHandle extends PaneHandle {
  prepareOnModalOpen?: () => void
  onTabActivated?: () => void
  onTabDeactivated?: () => void
  onModalClosed?: () => void
  onCancelAndClose?: () => void
}

const pdfPaneRef = ref<PdfPaneHandle | null>(null)
const htmlPaneRef = ref<PaneHandle | null>(null)
const pngPaneRef = ref<PaneHandle | null>(null)
const batchPaneRef = ref<PaneHandle | null>(null)
const bookPaneRef = ref<PaneHandle | null>(null)
const pandocPaneRef = ref<PaneHandle | null>(null)
const typstPaneRef = ref<PaneHandle | null>(null)
const archivePaneRef = ref<PaneHandle | null>(null)

const isPdfStandardShown = computed(
  () =>
    activeFormat.value === 'pdf' &&
    activeScope.value === 'current' &&
    activePdfEngine.value === 'standard'
)
const isPdfStandardActive = computed(() => props.open && isPdfStandardShown.value)

const batchTargetFormat = computed<'pdf' | 'styledHtml'>(() =>
  activeFormat.value === 'html' ? 'styledHtml' : 'pdf'
)
const bookTargetFormat = computed<'pdf' | 'epub'>(() =>
  activeFormat.value === 'epub' ? 'epub' : 'pdf'
)

const currentDocName = computed(() => editorStore.currentFile?.filename || '')
const currentFolderName = computed(() => projectStore.projectTree?.name || '')
const currentMissingImagesCount = computed(
  () => imageInsertionCoordinator.getMissingImagesForTab(editorStore.currentFile?.id).length
)

const handleJumpToMissingImage = (): void => {
  handleRequestClose()
  const card = document.querySelector<HTMLElement>('[data-testid="missing-image-card"]')
  card?.scrollIntoView({ behavior: 'smooth', block: 'center' })
  card?.querySelector<HTMLButtonElement>('[data-missing-action="relocate"]')?.focus()
}

const docPillText = computed(() => {
  if (activeScope.value === 'current') return currentDocName.value
  if (activeScope.value === 'batch') {
    return currentFolderName.value
      ? t('exportCenter.docPill.batch', { name: currentFolderName.value })
      : t('exportCenter.scopes.batch')
  }
  return currentFolderName.value
    ? t('exportCenter.docPill.book', { name: currentFolderName.value })
    : t('exportCenter.scopes.book')
})

const getScopeTooltip = (scope: ExportScope): string | undefined => {
  const reasonKey = getDisabledReasonKey(activeFormat.value, scope)
  return reasonKey ? t(reasonKey) : undefined
}

const activePaneHandle = computed<PaneHandle | null>(() => {
  if (activeScope.value === 'batch') return batchPaneRef.value
  if (activeScope.value === 'book') return bookPaneRef.value
  switch (activeFormat.value) {
    case 'pdf':
      return activePdfEngine.value === 'typst' ? typstPaneRef.value : pdfPaneRef.value
    case 'html':
      return htmlPaneRef.value
    case 'png':
      return pngPaneRef.value
    case 'pandoc':
      return pandocPaneRef.value
    case 'archive':
      return archivePaneRef.value
    default:
      return null
  }
})

const footerContext = computed<ExportCenterFooterContext>(() => {
  const adapter = getExportFormatAdapter(activeFormat.value)
  const paneHandle = activePaneHandle.value
  const paneCtx = paneHandle?.footerContext
  const base: ExportCenterFooterContext = {
    statusText: paneCtx?.statusText ?? t('exportCenter.defaultFooterHint'),
    isWarning: paneCtx?.isWarning ?? false,
    isNotice: paneCtx?.isNotice ?? false,
    primaryLabel: paneCtx?.primaryLabel ?? t(adapter.primaryActionKey),
    primaryDisabled: !paneHandle || Boolean(paneCtx?.primaryDisabled),
    primaryBusy: paneCtx?.primaryBusy ?? false
  }
  if (autoNotice.value) {
    return {
      ...base,
      statusText: autoNotice.value.text,
      isNotice: autoNotice.value.kind === 'notice',
      isWarning: autoNotice.value.kind === 'warn'
    }
  }
  return base
})

const footerHintClasses = computed(() => ({
  'is-notice': Boolean(footerContext.value.isNotice),
  'is-warn': Boolean(footerContext.value.isWarning)
}))

const canClose = computed(() => !hiddenForNativeSave.value && !footerContext.value.primaryBusy)

const syncPdfLifecycleAfterTransition = (wasPdfStandard: boolean, nowPdfStandard: boolean): void => {
  if (wasPdfStandard && !nowPdfStandard) {
    pdfPaneRef.value?.onTabDeactivated?.()
  }
  if (!wasPdfStandard && nowPdfStandard) {
    nextTick(() => {
      if (isPdfStandardActive.value) {
        pdfPaneRef.value?.onTabActivated?.()
      }
    }).catch(() => {})
  }
}

const selectFormat = (nextFormat: ExportTargetFormat): void => {
  const wasPdfStandard = isPdfStandardShown.value
  const transition = resolveFormatTransition(nextFormat, activeScope.value)
  if (
    nextFormat === activeFormat.value &&
    transition.scope === activeScope.value &&
    !transition.autoFallback
  ) {
    return
  }

  activeFormat.value = transition.format
  activeScope.value = transition.scope
  preselectCurrentDoc.value = transition.preselectCurrentDoc

  if (transition.noticeKind && transition.noticeKey) {
    const scopeLabel = t(`exportCenter.scopes.${transition.scope}`)
    const reasonText = transition.reasonKey ? t(transition.reasonKey) : ''
    autoNotice.value = {
      kind: transition.noticeKind,
      text: t(transition.noticeKey, { scope: scopeLabel, reason: reasonText })
    }
  } else {
    autoNotice.value = null
  }

  syncPdfLifecycleAfterTransition(wasPdfStandard, isPdfStandardShown.value)
}

const selectScope = (nextScope: ExportScope): void => {
  const check = resolveScopeTransition(activeFormat.value, nextScope)
  if (!check.allowed || !check.scope) {
    autoNotice.value = {
      kind: 'warn',
      text: check.reasonKey ? t(check.reasonKey) : t('exportCenter.defaultFooterHint')
    }
    return
  }
  if (check.scope === activeScope.value) {
    autoNotice.value = null
    return
  }

  const wasPdfStandard = isPdfStandardShown.value
  activeScope.value = check.scope
  autoNotice.value = null
  syncPdfLifecycleAfterTransition(wasPdfStandard, isPdfStandardShown.value)
}

const selectPdfEngine = (nextEngine: PdfEngine): void => {
  if (nextEngine === activePdfEngine.value) return
  const wasPdfStandard = isPdfStandardShown.value
  activePdfEngine.value = nextEngine
  autoNotice.value = null
  syncPdfLifecycleAfterTransition(wasPdfStandard, isPdfStandardShown.value)
}

watch(
  () => props.open,
  (isOpen) => {
    if (!isOpen) {
      pdfPaneRef.value?.onModalClosed?.()
    }
  }
)

watch(
  () => [props.open, props.initialPayload] as const,
  ([isOpen, payload]) => {
    if (!isOpen) {
      pdfPaneRef.value?.onModalClosed?.()
      return
    }
    const wasPdfStandard = isPdfStandardShown.value
    const normalized = resolveInitialPayload(payload)
    activeSubFormat.value = payload?.subFormat
    repeatExport.value = Boolean(payload?.reuseLastPath)
    initialPageNumbers.value = Boolean(payload?.pageNumbers)
    bookDirPath.value = payload?.dirPath
    activeFormat.value = normalized.format
    activeScope.value = normalized.scope
    activePdfEngine.value = normalized.pdfEngine
    preselectCurrentDoc.value = normalized.preselectCurrentDoc
    autoNotice.value = null

    const nowPdfStandard = isPdfStandardShown.value
    if (wasPdfStandard && !nowPdfStandard) {
      pdfPaneRef.value?.onTabDeactivated?.()
    }
    if (nowPdfStandard) {
      nextTick(() => {
        if (isPdfStandardActive.value) {
          pdfPaneRef.value?.prepareOnModalOpen?.()
        }
      }).catch(() => {})
    }
  },
  { immediate: true, flush: 'post' }
)

const closeWithoutCancel = (): void => {
  emit('update:open', false)
}

const handleRequestClose = (): void => {
  if (!canClose.value) return
  pdfPaneRef.value?.onCancelAndClose?.()
  emit('update:open', false)
}

const handleExecutePrimary = (): void => {
  activePaneHandle.value?.executePrimary?.()
}
</script>

<style scoped>
.ec-header-row {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 16px;
  width: 100%;
  min-width: 0;
}

.ec-header-left {
  display: flex;
  align-items: center;
  gap: 10px;
  min-width: 0;
  max-width: 100%;
}

.ec-header-title {
  margin: 0;
  font-size: 15px;
  font-weight: 600;
  line-height: 1.35;
  color: var(--text-primary);
  white-space: nowrap;
  flex-shrink: 0;
}

.ec-doc-pill {
  display: inline-flex;
  align-items: center;
  padding: 2px 9px;
  border-radius: 99px;
  font-size: 11.5px;
  font-weight: 500;
  background: var(--color-accent-soft);
  color: var(--color-accent-text);
  min-width: 0;
  flex: 0 1 auto;
  max-width: 260px;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.ec-shell-body {
  display: flex;
  flex: 1 1 auto;
  min-width: 0;
  min-height: 0;
  width: 100%;
  overflow: hidden;
}

.ec-nav {
  width: 204px;
  flex: 0 0 204px;
  box-sizing: border-box;
  background: var(--surface-chrome);
  border-right: 1px solid var(--border-subtle);
  padding: 12px 10px;
  overflow-y: auto;
  display: flex;
  flex-direction: column;
  gap: 3px;
}

.ec-nav-divider {
  height: 1px;
  background: var(--border-subtle);
  margin: 8px 8px;
  flex-shrink: 0;
}

.ec-nav-item {
  width: 100%;
  display: flex;
  align-items: center;
  gap: 10px;
  padding: 9px 10px;
  border: 0;
  border-radius: var(--radius-md);
  background: transparent;
  color: var(--text-secondary);
  text-align: left;
  font-family: inherit;
  cursor: pointer;
  position: relative;
  transition: background-color var(--motion-fast), color var(--motion-fast);
}

.ec-nav-item:hover {
  background: var(--surface-hover);
  color: var(--text-primary);
}

.ec-nav-item:focus-visible {
  outline: none;
  box-shadow: var(--focus-ring);
}

.ec-nav-item.is-active {
  background: var(--color-accent-selected);
  color: var(--color-accent-text);
}

.ec-nav-item.is-active::before {
  content: '';
  position: absolute;
  left: 0;
  top: 8px;
  bottom: 8px;
  width: 2.5px;
  border-radius: 2px;
  background: var(--color-accent);
}

.ec-nav-icon {
  width: 18px;
  height: 18px;
  flex: 0 0 18px;
  display: inline-flex;
  align-items: center;
  justify-content: center;
  opacity: 0.88;
}

.ec-nav-text {
  min-width: 0;
  flex: 1;
}

.ec-nav-name {
  display: block;
  font-size: 13px;
  font-weight: 500;
  line-height: 1.25;
}

.ec-nav-ext {
  display: block;
  font-size: 11px;
  color: var(--text-tertiary);
  margin-top: 2px;
  font-family: var(--font-family-mono);
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.ec-nav-item.is-active .ec-nav-ext {
  color: var(--color-accent-text);
  opacity: 0.76;
}

.ec-stage {
  flex: 1 1 auto;
  min-width: 0;
  min-height: 0;
  display: flex;
  flex-direction: column;
  background: var(--surface-elevated);
  overflow: hidden;
}

.ec-missing-preflight-bar {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 10px;
  padding: 8px 14px;
  border-bottom: 1px solid var(--color-warning);
  background: var(--color-warning-soft);
  color: var(--text-primary);
  font-size: 12px;
}

.ec-pane-state {
  flex: 1 1 auto;
  display: flex;
  flex-direction: column;
  align-items: center;
  justify-content: center;
  gap: 12px;
  padding: 24px;
  color: var(--text-secondary);
  font-size: 13px;
  text-align: center;
}

.ec-pane-state--error {
  color: var(--color-danger-text);
}

.ec-pane-state__title {
  margin: 0;
  font-size: 13px;
}

.ec-footer-row {
  width: 100%;
  min-width: 0;
  box-sizing: border-box;
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 12px;
}

.ec-footer-hint {
  font-size: 12px;
  color: var(--text-secondary);
  display: flex;
  align-items: center;
  gap: 7px;
  min-width: 0;
  max-width: 100%;
  box-sizing: border-box;
  padding: 4px 8px;
  border-radius: var(--radius-md);
}

.ec-footer-hint span:last-child {
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.ec-status-dot {
  width: 7px;
  height: 7px;
  border-radius: 50%;
  flex: 0 0 7px;
  background: var(--color-success);
}

.ec-footer-hint.is-notice {
  background: var(--color-info-soft);
  color: var(--color-info-text);
}

.ec-footer-hint.is-notice .ec-status-dot {
  background: var(--color-info);
}

.ec-footer-hint.is-warn {
  background: var(--color-warning-soft);
  color: var(--color-warning-text);
}

.ec-footer-hint.is-warn .ec-status-dot,
.ec-status-dot.is-stale {
  background: var(--color-warning);
}

.ec-footer-actions {
  display: flex;
  align-items: center;
  gap: 8px;
  flex-shrink: 0;
}

@media (max-width: 760px) {
  .ec-header-row {
    flex-wrap: wrap;
    gap: 8px;
  }

  .ec-shell-body {
    flex-direction: column;
  }

  .ec-nav {
    width: 100%;
    min-width: 0;
    max-width: 100%;
    flex: 0 0 auto;
    flex-direction: row;
    overflow-x: auto;
    overflow-y: hidden;
    border-right: 0;
    border-bottom: 1px solid var(--border-subtle);
    padding: 8px 10px;
    gap: 4px;
  }

  .ec-nav-divider {
    width: 1px;
    height: auto;
    margin: 4px 6px;
  }

  .ec-nav-item {
    flex: 0 0 auto;
    width: auto;
    padding: 6px 10px;
    white-space: nowrap;
  }

  .ec-nav-ext {
    display: none;
  }
}
</style>
