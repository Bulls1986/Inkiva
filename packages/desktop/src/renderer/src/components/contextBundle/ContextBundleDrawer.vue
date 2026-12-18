<template>
  <aside
    v-if="visible"
    class="context-bundle-drawer"
    data-testid="context-bundle-drawer"
    role="dialog"
    tabindex="-1"
    :aria-label="t('contextBundle.title')"
    @keydown.esc="emit('close')"
  >
    <header class="context-bundle-drawer__header">
      <div class="context-bundle-drawer__title-group">
        <h2 class="context-bundle-drawer__title">
          {{ t('contextBundle.title') }}
        </h2>
        <span class="context-bundle-drawer__subtitle">{{ t('contextBundle.subtitle') }}</span>
      </div>
      <button
        type="button"
        class="context-bundle-drawer__close"
        data-testid="context-bundle-close"
        :aria-label="t('contextBundle.close')"
        @click="$emit('close')"
      >
        ×
      </button>
    </header>

    <section class="context-bundle-drawer__budget">
      <div class="context-bundle-drawer__budget-row">
        <span
          class="context-bundle-drawer__budget-text"
          data-testid="context-bundle-budget-text"
        >
          {{ t('contextBundle.budgetSummary', { selected: bundleResult.totalTokens.toLocaleString(), budget: maxTokenBudget.toLocaleString() }) }}
        </span>
        <div class="context-bundle-drawer__presets">
          <button
            v-for="preset in BUDGET_PRESETS"
            :key="preset.value"
            type="button"
            class="context-bundle-drawer__pill"
            :class="{ 'is-active': maxTokenBudget === preset.value }"
            :data-testid="`budget-preset-${preset.label}`"
            @click="setBudgetPreset(preset.value)"
          >
            {{ preset.label }}
          </button>
        </div>
      </div>

      <div class="context-bundle-drawer__progress-track">
        <div
          class="context-bundle-drawer__progress-fill"
          :class="budgetSeverityClass"
          :style="{ width: `${progressPercent}%` }"
          data-testid="context-bundle-progress-fill"
        />
      </div>

      <p
        v-if="bundleResult.overBudget"
        class="context-bundle-drawer__over-budget"
        data-testid="context-bundle-over-budget"
      >
        {{ t('contextBundle.overBudgetWarning', { over: (bundleResult.totalTokens - maxTokenBudget).toLocaleString() }) }}
      </p>

      <div class="context-bundle-drawer__breakdown">
        <button
          type="button"
          class="context-bundle-drawer__breakdown-toggle"
          @click="showBreakdown = !showBreakdown"
        >
          {{ showBreakdown ? '▾' : '▸' }} {{ t('contextBundle.fileBreakdown', { count: bundleResult.files.length }) }}
        </button>
        <ul
          v-if="showBreakdown && bundleResult.files.length > 0"
          class="context-bundle-drawer__breakdown-list"
        >
          <li
            v-for="file in bundleResult.files"
            :key="file.relativePath"
            class="context-bundle-drawer__breakdown-item"
          >
            <span class="context-bundle-drawer__breakdown-path">{{ file.relativePath }}</span>
            <span class="context-bundle-drawer__breakdown-meta">
              ~{{ file.tokens.toLocaleString() }} tok ({{ Math.round(file.share * 100) }}%)
            </span>
          </li>
        </ul>
      </div>
    </section>

    <section class="context-bundle-drawer__controls">
      <input
        v-model="searchQuery"
        type="search"
        class="context-bundle-drawer__search"
        data-testid="context-bundle-search"
        :placeholder="t('contextBundle.searchPlaceholder')"
      >
      <div class="context-bundle-drawer__quick-actions">
        <button
          type="button"
          class="context-bundle-drawer__action-btn"
          data-testid="context-bundle-select-current"
          :disabled="!activeRelativePath"
          @click="selectCurrentFileOnly"
        >
          {{ t('contextBundle.selectCurrent') }}
        </button>
        <button
          type="button"
          class="context-bundle-drawer__action-btn"
          data-testid="context-bundle-select-all"
          :disabled="filteredFiles.length === 0"
          @click="selectAllFiltered"
        >
          {{ t('contextBundle.selectAll') }}
        </button>
        <button
          type="button"
          class="context-bundle-drawer__action-btn"
          data-testid="context-bundle-clear"
          :disabled="selectedCount === 0"
          @click="clearSelection"
        >
          {{ t('contextBundle.clear') }}
        </button>
      </div>
    </section>

    <section class="context-bundle-drawer__tree">
      <div
        v-if="loadingFiles"
        class="context-bundle-drawer__empty"
      >
        {{ t('contextBundle.loading') }}
      </div>
      <div
        v-else-if="loadError"
        class="context-bundle-drawer__error"
      >
        {{ loadError }}
      </div>
      <div
        v-else-if="filteredFiles.length === 0"
        class="context-bundle-drawer__empty"
      >
        {{ t('contextBundle.empty') }}
      </div>

      <div
        v-for="entry in filteredFiles"
        :key="entry.relativePath"
        class="context-bundle-drawer__file-group"
      >
        <div class="context-bundle-drawer__file-row">
          <button
            type="button"
            class="context-bundle-drawer__expand-btn"
            :aria-expanded="expandedPaths.has(entry.relativePath)"
            :data-testid="`expand-file-${entry.relativePath}`"
            @click="toggleExpandFile(entry.relativePath)"
          >
            {{ expandedPaths.has(entry.relativePath) ? '▾' : '▸' }}
          </button>
          <input
            type="checkbox"
            class="context-bundle-drawer__checkbox"
            :checked="isFileChecked(entry.relativePath)"
            :indeterminate.prop="isFileIndeterminate(entry.relativePath)"
            :data-testid="`check-file-${entry.relativePath}`"
            @change="toggleFileSelection(entry.relativePath)"
          >
          <span
            class="context-bundle-drawer__file-path"
            @click="toggleExpandFile(entry.relativePath)"
          >
            {{ entry.relativePath }}
          </span>
        </div>

        <ul
          v-if="expandedPaths.has(entry.relativePath)"
          class="context-bundle-drawer__section-list"
        >
          <li
            v-if="loadingOutlinePaths.has(entry.relativePath)"
            class="context-bundle-drawer__section-empty"
          >
            {{ t('contextBundle.loadingSections') }}
          </li>
          <li
            v-else-if="(outlinesByPath[entry.relativePath] ?? []).length === 0"
            class="context-bundle-drawer__section-empty"
          >
            {{ t('contextBundle.noHeadings') }}
          </li>
          <li
            v-for="sec in outlinesByPath[entry.relativePath] ?? []"
            :key="sec.id"
            class="context-bundle-drawer__section-row"
          >
            <input
              type="checkbox"
              class="context-bundle-drawer__checkbox"
              :checked="isSectionChecked(entry.relativePath, sec.id)"
              :data-testid="`check-section-${entry.relativePath}-${sec.id}`"
              @change="toggleSectionSelection(entry.relativePath, sec.id)"
            >
            <span class="context-bundle-drawer__section-title">{{ sec.title }}</span>
            <span class="context-bundle-drawer__section-meta">
              L{{ sec.startLine }}–L{{ sec.endLine }} · ~{{ sec.tokenEstimate }} tok
            </span>
          </li>
        </ul>
      </div>
    </section>

    <section
      v-if="showDirectoryPreview"
      class="context-bundle-drawer__dir-preview"
      data-testid="context-bundle-dir-preview"
    >
      <div class="context-bundle-drawer__dir-preview-header">
        <span>{{ t('contextBundle.directoryPreviewTitle') }}</span>
        <button
          type="button"
          @click="showDirectoryPreview = false"
        >
          ×
        </button>
      </div>
      <pre class="context-bundle-drawer__dir-preview-code">{{ directoryTreePreview }}</pre>
    </section>

    <footer class="context-bundle-drawer__footer">
      <div class="context-bundle-drawer__options">
        <label class="context-bundle-drawer__option">
          <input
            v-model="stripFrontmatter"
            type="checkbox"
          >
          <span>{{ t('contextBundle.stripFrontmatter') }}</span>
        </label>
        <label class="context-bundle-drawer__option">
          <input
            v-model="stripHtmlComments"
            type="checkbox"
          >
          <span>{{ t('contextBundle.stripComments') }}</span>
        </label>
        <div class="context-bundle-drawer__format-pills">
          <button
            type="button"
            class="context-bundle-drawer__pill"
            :class="{ 'is-active': outputFormat === 'xml' }"
            data-testid="format-xml"
            @click="outputFormat = 'xml'"
          >
            XML
          </button>
          <button
            type="button"
            class="context-bundle-drawer__pill"
            :class="{ 'is-active': outputFormat === 'markdown' }"
            data-testid="format-markdown"
            @click="outputFormat = 'markdown'"
          >
            Markdown
          </button>
        </div>
      </div>

      <div class="context-bundle-drawer__footer-actions">
        <button
          type="button"
          class="context-bundle-drawer__secondary-btn"
          data-testid="context-bundle-preview-tree"
          :disabled="filteredFiles.length === 0"
          @click="showDirectoryPreview = !showDirectoryPreview"
        >
          {{ t('contextBundle.previewDirectory') }}
        </button>
        <button
          type="button"
          class="context-bundle-drawer__primary-btn"
          data-testid="context-bundle-copy"
          :disabled="selectedCount === 0"
          @click="copyContextBundle"
        >
          {{ copiedToast ? t('contextBundle.copiedToast') : t('contextBundle.copyBundle') }}
        </button>
      </div>
    </footer>
  </aside>
</template>

<script setup lang="ts">
import { computed, onBeforeUnmount, reactive, ref, watch } from 'vue'
import { useI18n } from 'vue-i18n'
import {
  buildContextBundle,
  parseOutlineWithLines,
  type ContextBundleFileInput,
  type ContextBundleResult,
  type OutlineSection
} from '@inkiva/doc-core'
import type { CapabilityBridge, WorkspaceMarkdownFileEntry } from '@shared/types/contracts'
import { createWorkspaceCapabilityBridge } from '@/services/contracts/workspaceCapabilityAdapter'

const BUDGET_PRESETS = [
  { label: '8k', value: 8192 },
  { label: '32k', value: 32768 },
  { label: '128k', value: 131072 }
] as const

const props = withDefaults(
  defineProps<{
    visible: boolean
    activeRelativePath?: string | null
    preselectedPaths?: string[]
    bridge?: CapabilityBridge
  }>(),
  {
    activeRelativePath: null,
    preselectedPaths: undefined,
    bridge: undefined
  }
)

const emit = defineEmits<{
  (e: 'close'): void
}>()

const { t } = useI18n()
const resolvedBridge = computed(() => props.bridge ?? createWorkspaceCapabilityBridge())

const files = ref<WorkspaceMarkdownFileEntry[]>([])
const loadingFiles = ref(false)
const loadError = ref<string | null>(null)
const searchQuery = ref('')
const debouncedSearch = ref('')

const expandedPaths = reactive(new Set<string>())
const loadingOutlinePaths = reactive(new Set<string>())
const contentsByPath = reactive<Record<string, string>>({})
const outlinesByPath = reactive<Record<string, OutlineSection[]>>({})

/**
 * Selection state per relativePath:
 * - `'all'`: whole file selected
 * - `Set<string>`: specific section IDs selected
 */
const selectionByPath = reactive<Record<string, 'all' | string[]>>({})

const maxTokenBudget = ref<number>(32768)
const stripFrontmatter = ref(true)
const stripHtmlComments = ref(true)
const outputFormat = ref<'xml' | 'markdown'>('xml')
const showBreakdown = ref(false)
const showDirectoryPreview = ref(false)
const copiedToast = ref(false)

const bundleResult = ref<ContextBundleResult>({
  output: '',
  totalTokens: 0,
  overBudget: false,
  files: []
})

let searchTimer: ReturnType<typeof setTimeout> | null = null
let bundleTimer: ReturnType<typeof setTimeout> | null = null
let toastTimer: ReturnType<typeof setTimeout> | null = null

const filteredFiles = computed(() => {
  const q = debouncedSearch.value.trim().toLowerCase()
  if (!q) return files.value
  return files.value.filter((entry) => entry.relativePath.toLowerCase().includes(q))
})

const selectedCount = computed(() => Object.keys(selectionByPath).length)

const progressPercent = computed(() => {
  if (maxTokenBudget.value <= 0) return 0
  return Math.min(100, Math.round((bundleResult.value.totalTokens / maxTokenBudget.value) * 100))
})

const budgetSeverityClass = computed(() => {
  const ratio = maxTokenBudget.value > 0 ? bundleResult.value.totalTokens / maxTokenBudget.value : 0
  if (ratio > 0.95) return 'is-danger'
  if (ratio >= 0.75) return 'is-warning'
  return 'is-normal'
})

const directoryTreePreview = computed(() => {
  const paths =
    selectedCount.value > 0
      ? Object.keys(selectionByPath).sort()
      : filteredFiles.value.map((f) => f.relativePath)
  return paths.map((p) => `- ${p}`).join('\n')
})

async function ensureFileLoaded (relativePath: string): Promise<void> {
  if (contentsByPath[relativePath] !== undefined) return
  loadingOutlinePaths.add(relativePath)
  try {
    const res = await resolvedBridge.value.readWorkspaceFile(relativePath)
    contentsByPath[relativePath] = res.content
    outlinesByPath[relativePath] = parseOutlineWithLines(res.content)
  } finally {
    loadingOutlinePaths.delete(relativePath)
  }
}

async function rebuildBundleNow (): Promise<void> {
  const entries = Object.entries(selectionByPath)
  if (entries.length === 0) {
    bundleResult.value = {
      output: '',
      totalTokens: 0,
      overBudget: false,
      files: []
    }
    return
  }

  const inputs: ContextBundleFileInput[] = []
  for (const [relativePath, sel] of entries) {
    if (contentsByPath[relativePath] === undefined) {
      await ensureFileLoaded(relativePath)
    }
    const content = contentsByPath[relativePath] ?? ''
    if (sel === 'all') {
      inputs.push({ relativePath, content })
    } else if (sel.length > 0) {
      inputs.push({ relativePath, content, sectionIds: sel })
    }
  }

  bundleResult.value = buildContextBundle(inputs, {
    format: outputFormat.value,
    includeDirectoryTree: true,
    stripFrontmatter: stripFrontmatter.value,
    stripHtmlComments: stripHtmlComments.value,
    includeSubsections: true,
    maxTokenBudget: maxTokenBudget.value
  })
}

function scheduleBundleRebuild (): void {
  if (bundleTimer) clearTimeout(bundleTimer)
  bundleTimer = setTimeout(() => {
    rebuildBundleNow().catch(() => undefined)
  }, 300)
}

async function loadWorkspaceFiles (): Promise<void> {
  loadingFiles.value = true
  loadError.value = null
  try {
    files.value = await resolvedBridge.value.listWorkspaceMarkdownFiles()
  } catch (err) {
    loadError.value = err instanceof Error ? err.message : String(err)
    files.value = []
  } finally {
    loadingFiles.value = false
  }
}

function isFileChecked (relativePath: string): boolean {
  return selectionByPath[relativePath] === 'all'
}

function isFileIndeterminate (relativePath: string): boolean {
  const sel = selectionByPath[relativePath]
  return Array.isArray(sel) && sel.length > 0
}

function isSectionChecked (relativePath: string, sectionId: string): boolean {
  const sel = selectionByPath[relativePath]
  if (sel === 'all') return true
  return Array.isArray(sel) && sel.includes(sectionId)
}

async function toggleExpandFile (relativePath: string): Promise<void> {
  if (expandedPaths.has(relativePath)) {
    expandedPaths.delete(relativePath)
    return
  }
  expandedPaths.add(relativePath)
  await ensureFileLoaded(relativePath)
}

function toggleFileSelection (relativePath: string): void {
  if (selectionByPath[relativePath]) {
    delete selectionByPath[relativePath]
  } else {
    selectionByPath[relativePath] = 'all'
  }
  scheduleBundleRebuild()
}

function toggleSectionSelection (relativePath: string, sectionId: string): void {
  const sections = outlinesByPath[relativePath] ?? []
  const current = selectionByPath[relativePath]

  let nextIds: string[]
  if (current === 'all') {
    nextIds = sections.map((s) => s.id).filter((id) => id !== sectionId)
  } else if (Array.isArray(current)) {
    if (current.includes(sectionId)) {
      nextIds = current.filter((id) => id !== sectionId)
    } else {
      nextIds = [...current, sectionId]
    }
  } else {
    nextIds = [sectionId]
  }

  if (nextIds.length === 0) {
    delete selectionByPath[relativePath]
  } else if (sections.length > 0 && nextIds.length === sections.length) {
    selectionByPath[relativePath] = 'all'
  } else {
    selectionByPath[relativePath] = nextIds
  }
  scheduleBundleRebuild()
}

function selectCurrentFileOnly (): void {
  if (!props.activeRelativePath) return
  for (const key of Object.keys(selectionByPath)) {
    delete selectionByPath[key]
  }
  selectionByPath[props.activeRelativePath] = 'all'
  scheduleBundleRebuild()
}

function selectAllFiltered (): void {
  for (const entry of filteredFiles.value) {
    selectionByPath[entry.relativePath] = 'all'
  }
  scheduleBundleRebuild()
}

function clearSelection (): void {
  for (const key of Object.keys(selectionByPath)) {
    delete selectionByPath[key]
  }
  scheduleBundleRebuild()
}

function setBudgetPreset (value: number): void {
  maxTokenBudget.value = value
  scheduleBundleRebuild()
}

async function copyContextBundle (): Promise<void> {
  if (selectedCount.value === 0) return
  await rebuildBundleNow()
  const electronClipboard = window.electron?.clipboard
  if (typeof electronClipboard?.writeText === 'function') {
    electronClipboard.writeText(bundleResult.value.output)
  } else if (typeof navigator !== 'undefined' && navigator.clipboard?.writeText) {
    await navigator.clipboard.writeText(bundleResult.value.output)
  }
  copiedToast.value = true
  if (toastTimer) clearTimeout(toastTimer)
  toastTimer = setTimeout(() => {
    copiedToast.value = false
  }, 2000)
}

function handleWindowKeydown (event: KeyboardEvent): void {
  if (props.visible && event.key === 'Escape') {
    event.preventDefault()
    emit('close')
  }
}

watch(
  () => props.visible,
  (visible) => {
    if (typeof window !== 'undefined') {
      if (visible) {
        window.addEventListener('keydown', handleWindowKeydown)
      } else {
        window.removeEventListener('keydown', handleWindowKeydown)
      }
    }
    if (visible) {
      if (Array.isArray(props.preselectedPaths) && props.preselectedPaths.length > 0) {
        for (const key of Object.keys(selectionByPath)) {
          delete selectionByPath[key]
        }
        for (const rel of props.preselectedPaths) {
          if (typeof rel === 'string' && rel.trim()) {
            selectionByPath[rel] = 'all'
          }
        }
      }
      loadWorkspaceFiles().then(() => {
        if (Array.isArray(props.preselectedPaths) && props.preselectedPaths.length > 0) {
          scheduleBundleRebuild()
        }
      }).catch(() => undefined)
    }
  },
  { immediate: true }
)

watch(searchQuery, (next) => {
  if (searchTimer) clearTimeout(searchTimer)
  searchTimer = setTimeout(() => {
    debouncedSearch.value = next
  }, 300)
})

watch([stripFrontmatter, stripHtmlComments, outputFormat], () => {
  scheduleBundleRebuild()
})

onBeforeUnmount(() => {
  if (typeof window !== 'undefined') {
    window.removeEventListener('keydown', handleWindowKeydown)
  }
  if (searchTimer) clearTimeout(searchTimer)
  if (bundleTimer) clearTimeout(bundleTimer)
  if (toastTimer) clearTimeout(toastTimer)
})
</script>

<style scoped>
.context-bundle-drawer {
  position: fixed;
  top: 0;
  right: 0;
  bottom: 0;
  width: 400px;
  display: flex;
  flex-direction: column;
  background: var(--surface-elevated, #ffffff);
  color: var(--text-primary, #1f2329);
  border-left: 1px solid var(--border-subtle, #e7e9ed);
  box-shadow: var(--elevation-floating, -8px 0 24px rgba(0, 0, 0, 0.14));
  z-index: var(--z-modal, 1000);
}

.context-bundle-drawer button:focus-visible,
.context-bundle-drawer input:focus-visible {
  outline: none;
  box-shadow: var(--focus-ring);
}

@media (max-width: 720px) {
  .context-bundle-drawer {
    width: min(420px, 92vw);
  }
}

.context-bundle-drawer__header {
  display: flex;
  align-items: flex-start;
  justify-content: space-between;
  padding: 14px 16px 10px;
  border-bottom: 1px solid var(--border-subtle, #e7e9ed);
}

.context-bundle-drawer__title {
  margin: 0;
  font-size: 14px;
  font-weight: 600;
}

.context-bundle-drawer__subtitle {
  display: block;
  margin-top: 2px;
  font-size: 11px;
  color: var(--text-secondary, #59636e);
}

.context-bundle-drawer__close {
  border: none;
  background: transparent;
  color: inherit;
  font-size: 18px;
  line-height: 1;
  cursor: pointer;
  padding: 2px 6px;
}

.context-bundle-drawer__budget {
  padding: 10px 16px;
  border-bottom: 1px solid var(--border-subtle, #e7e9ed);
}

.context-bundle-drawer__budget-row {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 8px;
  margin-bottom: 6px;
}

.context-bundle-drawer__budget-text {
  font-size: 12px;
  font-weight: 600;
  font-variant-numeric: tabular-nums;
}

.context-bundle-drawer__presets,
.context-bundle-drawer__format-pills {
  display: flex;
  gap: 4px;
}

.context-bundle-drawer__pill {
  padding: 2px 8px;
  font-size: 11px;
  border-radius: 999px;
  border: 1px solid var(--border-default, #dadde3);
  background: transparent;
  color: inherit;
  cursor: pointer;
}

.context-bundle-drawer__pill.is-active {
  background: var(--color-accent-solid, #2563eb);
  border-color: var(--color-accent-solid, #2563eb);
  color: #ffffff;
}

.context-bundle-drawer__progress-track {
  height: 6px;
  border-radius: 999px;
  background: var(--border-subtle);
  overflow: hidden;
}

.context-bundle-drawer__progress-fill {
  height: 100%;
  transition: width 150ms ease;
}

.context-bundle-drawer__progress-fill.is-normal {
  background: var(--color-accent, #3b82f6);
}

.context-bundle-drawer__progress-fill.is-warning {
  background: var(--color-warning, #f59e0b);
}

.context-bundle-drawer__progress-fill.is-danger {
  background: var(--color-danger, #ef4444);
}

.context-bundle-drawer__over-budget {
  margin: 6px 0 0;
  font-size: 11px;
  color: var(--color-danger-text, #b91c1c);
}

.context-bundle-drawer__breakdown {
  margin-top: 6px;
}

.context-bundle-drawer__breakdown-toggle {
  border: none;
  background: transparent;
  padding: 0;
  font-size: 11px;
  color: var(--text-secondary, #59636e);
  cursor: pointer;
}

.context-bundle-drawer__breakdown-list {
  margin: 6px 0 0;
  padding: 0;
  list-style: none;
  max-height: 96px;
  overflow-y: auto;
}

.context-bundle-drawer__breakdown-item {
  display: flex;
  justify-content: space-between;
  gap: 8px;
  font-size: 11px;
  padding: 2px 0;
}

.context-bundle-drawer__breakdown-path {
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.context-bundle-drawer__breakdown-meta {
  flex-shrink: 0;
  font-variant-numeric: tabular-nums;
  color: var(--text-secondary, #59636e);
}

.context-bundle-drawer__controls {
  padding: 10px 16px;
  border-bottom: 1px solid var(--border-subtle, #e7e9ed);
}

.context-bundle-drawer__search {
  width: 100%;
  box-sizing: border-box;
  padding: 6px 10px;
  font-size: 12px;
  border-radius: 6px;
  border: 1px solid var(--border-default, #dadde3);
  background: transparent;
  color: inherit;
}

.context-bundle-drawer__quick-actions {
  display: flex;
  gap: 6px;
  margin-top: 8px;
}

.context-bundle-drawer__action-btn {
  padding: 3px 8px;
  font-size: 11px;
  border-radius: 4px;
  border: 1px solid var(--border-default, #dadde3);
  background: transparent;
  color: inherit;
  cursor: pointer;
}

.context-bundle-drawer__action-btn:disabled {
  opacity: 0.45;
  cursor: not-allowed;
}

.context-bundle-drawer__tree {
  flex: 1;
  overflow-y: auto;
  padding: 8px 12px;
}

.context-bundle-drawer__empty,
.context-bundle-drawer__error {
  padding: 16px 8px;
  font-size: 12px;
  color: var(--text-secondary, #59636e);
  text-align: center;
}

.context-bundle-drawer__error {
  color: var(--color-danger-text, #b91c1c);
}

.context-bundle-drawer__file-row {
  display: flex;
  align-items: center;
  gap: 6px;
  padding: 4px 2px;
  font-size: 12px;
}

.context-bundle-drawer__expand-btn {
  border: none;
  background: transparent;
  color: inherit;
  width: 18px;
  cursor: pointer;
  padding: 0;
}

.context-bundle-drawer__file-path {
  flex: 1;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
  cursor: pointer;
}

.context-bundle-drawer__section-list {
  margin: 0 0 4px 24px;
  padding: 0;
  list-style: none;
}

.context-bundle-drawer__section-row {
  display: flex;
  align-items: center;
  gap: 6px;
  padding: 3px 0;
  font-size: 11px;
}

.context-bundle-drawer__section-title {
  flex: 1;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.context-bundle-drawer__section-meta {
  flex-shrink: 0;
  color: var(--text-secondary, #59636e);
  font-variant-numeric: tabular-nums;
}

.context-bundle-drawer__section-empty {
  font-size: 11px;
  color: var(--text-secondary, #59636e);
  padding: 2px 0;
}

.context-bundle-drawer__dir-preview {
  max-height: 140px;
  overflow: auto;
  border-top: 1px solid var(--border-subtle, #e7e9ed);
  padding: 8px 16px;
  font-size: 11px;
}

.context-bundle-drawer__dir-preview-header {
  display: flex;
  justify-content: space-between;
  margin-bottom: 4px;
  font-weight: 600;
}

.context-bundle-drawer__dir-preview-code {
  margin: 0;
  white-space: pre-wrap;
  font-family: monospace;
}

.context-bundle-drawer__footer {
  padding: 10px 16px 14px;
  border-top: 1px solid var(--border-subtle, #e7e9ed);
}

.context-bundle-drawer__options {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: 10px;
  margin-bottom: 10px;
  font-size: 11px;
}

.context-bundle-drawer__option {
  display: inline-flex;
  align-items: center;
  gap: 4px;
  cursor: pointer;
}

.context-bundle-drawer__footer-actions {
  display: flex;
  gap: 8px;
}

.context-bundle-drawer__secondary-btn {
  padding: 7px 10px;
  font-size: 12px;
  border-radius: 6px;
  border: 1px solid var(--border-default, #dadde3);
  background: transparent;
  color: inherit;
  cursor: pointer;
}

.context-bundle-drawer__primary-btn {
  flex: 1;
  padding: 7px 12px;
  font-size: 12px;
  font-weight: 600;
  border-radius: 6px;
  border: none;
  background: var(--color-accent-solid, #2563eb);
  color: #ffffff;
  cursor: pointer;
}

.context-bundle-drawer__primary-btn:hover:not(:disabled) {
  background: var(--color-accent-solid-hover, #0959d0);
}

.context-bundle-drawer__primary-btn:disabled,
.context-bundle-drawer__secondary-btn:disabled {
  opacity: 0.45;
  cursor: not-allowed;
}
</style>
