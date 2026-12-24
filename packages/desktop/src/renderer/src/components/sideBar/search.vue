<template>
  <div class="side-bar-search">
    <div class="search-controls-stack">
      <div class="search-input-row">
        <button
          v-if="hasOpenedFolder"
          type="button"
          class="replace-expand-btn"
          :class="{ expanded: isReplaceExpanded }"
          :title="t('sideBar.search.replaceToggle')"
          :aria-label="t('sideBar.search.replaceToggle')"
          :aria-expanded="isReplaceExpanded"
          data-testid="batch-replace-toggle-btn"
          @click="toggleReplaceMode"
        >
          <svg
            viewBox="0 0 16 16"
            width="12"
            height="12"
            fill="none"
            stroke="currentColor"
            stroke-width="1.8"
            stroke-linecap="round"
            stroke-linejoin="round"
            aria-hidden="true"
          >
            <path d="M6 4l4 4-4 4" />
          </svg>
        </button>

        <div class="search-inputs-col">
          <div
            class="search-wrapper"
            :class="{ 'has-error': Boolean(patternErrorText) }"
          >
            <input
              ref="searchEl"
              v-model="keyword"
              type="text"
              class="search-input"
              :placeholder="t('sideBar.search.searchInFolder')"
              :aria-label="t('sideBar.search.searchInFolder')"
              data-testid="sidebar-search-input"
              @input="handleSearchInput"
            >
            <div class="controls">
              <button
                type="button"
                :title="t('search.caseSensitive')"
                :aria-label="t('search.caseSensitive')"
                :aria-pressed="isCaseSensitive"
                class="is-case-sensitive"
                :class="{ active: isCaseSensitive }"
                @click.stop="caseSensitiveClicked()"
              >
                <FindCaseIcon aria-hidden="true" />
              </button>
              <button
                type="button"
                :title="t('search.wholeWord')"
                :aria-label="t('search.wholeWord')"
                :aria-pressed="isWholeWord"
                class="is-whole-word"
                :class="{ active: isWholeWord }"
                @click.stop="wholeWordClicked()"
              >
                <FindWordIcon aria-hidden="true" />
              </button>
              <button
                type="button"
                :title="t('search.useRegex')"
                :aria-label="t('search.useRegex')"
                :aria-pressed="isRegexp"
                class="is-regex"
                :class="{ active: isRegexp }"
                @click.stop="regexpClicked()"
              >
                <FindRegexIcon aria-hidden="true" />
              </button>
            </div>
          </div>

          <div
            v-if="isReplaceExpanded && hasOpenedFolder"
            class="replace-input-wrap"
          >
            <input
              v-model="replacementText"
              type="text"
              class="replace-input"
              :placeholder="t('sideBar.search.replacePlaceholder')"
              :aria-label="t('sideBar.search.replacePlaceholder')"
              data-testid="batch-replace-input"
              @input="handleReplaceInput"
            >
          </div>
        </div>
      </div>

      <div
        v-if="isReplaceExpanded && patternErrorText"
        class="batch-replace-error-inline"
        role="alert"
        data-testid="batch-replace-error"
      >
        {{ patternErrorText }}
      </div>

      <div
        v-if="isReplaceExpanded && hasOpenedFolder"
        class="batch-replace-scope-bar tabular-nums"
        data-testid="batch-replace-scope-bar"
      >
        <span class="scope-copy">{{ t('sideBar.search.replaceScopeNotice') }}</span>
        <span
          v-if="previewResult"
          class="scope-counts"
          data-testid="batch-replace-summary"
        >
          {{
            t('sideBar.search.replaceMatchSummary', {
              fileCount: selectedSummary.fileCount,
              matchCount: selectedSummary.matchCount
            })
          }}
        </span>
      </div>

      <div
        v-if="outcomeSummary && outcomeSummary.hasIssues"
        class="batch-replace-outcome-banner"
        role="status"
        data-testid="batch-replace-outcome-banner"
      >
        <div class="outcome-copy">
          <strong>
            {{
              t('sideBar.search.replacePartialSummaryTitle', {
                completed: outcomeSummary.completedFileCount,
                total: outcomeSummary.totalTargetFiles
              })
            }}
          </strong>
          <ul class="outcome-list">
            <li
              v-for="item in outcomeSummary.issueOutcomes"
              :key="item.filePath"
            >
              {{
                t('sideBar.search.replaceOutcomeReason', {
                  file: item.relativePath,
                  reason: item.reason ?? item.status
                })
              }}
            </li>
          </ul>
        </div>
        <button
          type="button"
          class="outcome-dismiss-btn"
          data-testid="batch-replace-outcome-dismiss"
          @click="dismissOutcomeSummary"
        >
          {{ t('sideBar.search.cancel') }}
        </button>
      </div>
    </div>

    <template v-if="isReplaceExpanded && hasOpenedFolder">
      <div
        v-if="previewRunning"
        class="search-message-section"
      >
        {{ t('sideBar.search.replaceApplying') }}
      </div>
      <div
        v-else-if="previewResult && previewResult.files.length > 0"
        class="batch-replace-results"
        data-testid="batch-replace-results"
      >
        <div
          v-for="file in previewResult.files"
          :key="file.filePath"
          class="batch-replace-file-card"
          :data-testid="`batch-replace-file-${file.relativePath}`"
        >
          <div class="batch-replace-file-head">
            <label class="batch-replace-file-label">
              <input
                type="checkbox"
                :checked="getFileSelectionState(selectionMap, file).checked"
                :indeterminate.prop="getFileSelectionState(selectionMap, file).indeterminate"
                :data-testid="`batch-replace-file-checkbox-${file.relativePath}`"
                @change="onToggleFile(file, $event)"
              >
              <span
                class="batch-replace-file-path"
                :title="file.filePath"
              >{{ file.relativePath }}</span>
            </label>
            <span
              v-if="file.targetKind === 'dirty-current-window'"
              class="tag-chip tag-warn"
              data-testid="batch-replace-dirty-badge"
            >
              {{ t('sideBar.search.replaceDirtyDraftBadge') }}
            </span>
            <span
              v-else-if="file.targetKind === 'dirty-other-window'"
              class="tag-chip tag-warn"
            >
              {{ t('sideBar.search.replaceDirtyOtherWindowBadge') }}
            </span>
            <span
              v-else
              class="tag-chip tag-info tabular-nums"
            >
              {{
                t('sideBar.search.replaceFileMatchCount', {
                  count: getFileSelectionState(selectionMap, file).selectedCount
                })
              }}
            </span>
          </div>

          <div
            v-for="match in file.matches"
            :key="match.id"
            class="batch-replace-match-row"
            :data-testid="`batch-replace-match-${match.id}`"
          >
            <input
              type="checkbox"
              :checked="isMatchSelected(file.filePath, match.id)"
              :aria-label="`${file.relativePath}:${match.line}`"
              @change="onToggleMatch(file.filePath, match.id, $event)"
            >
            <span class="batch-replace-line-num tabular-nums">{{ match.line }}</span>
            <button
              type="button"
              class="batch-replace-diff-btn"
              @click="openBatchMatchLocation(file.filePath, match)"
            >
              <span>{{ buildMatchDiffParts(match).prefix }}</span>
              <span class="diff-del">{{ buildMatchDiffParts(match).matchText }}</span>
              <span>{{ ' ' }}</span>
              <span class="diff-add">{{ buildMatchDiffParts(match).replacementText }}</span>
              <span>{{ buildMatchDiffParts(match).suffix }}</span>
            </button>
          </div>
        </div>

        <button
          type="button"
          class="batch-replace-apply-btn tabular-nums"
          :disabled="!canApplyBatchReplace"
          data-testid="batch-replace-apply-btn"
          @click="handleOpenConfirmReplace"
        >
          {{
            applyingReplace
              ? t('sideBar.search.replaceApplying')
              : t('sideBar.search.replaceAction', {
                fileCount: selectedSummary.fileCount,
                matchCount: selectedSummary.matchCount
              })
          }}
        </button>
      </div>
      <div
        v-else-if="patternErrorText"
        class="batch-replace-results"
      >
        <button
          type="button"
          class="batch-replace-apply-btn tabular-nums"
          disabled
          data-testid="batch-replace-apply-btn"
        >
          {{
            t('sideBar.search.replaceAction', {
              fileCount: 0,
              matchCount: 0
            })
          }}
        </button>
      </div>
      <div
        v-else-if="keyword.trim() && !patternErrorText"
        class="search-message-section"
      >
        {{ t('sideBar.search.noResultsFound') }}
      </div>
      <div
        v-else-if="!keyword.trim()"
        class="empty"
      >
        <div class="no-data">
          <p class="empty-state-copy">
            {{ t('sideBar.search.replaceEmptyPattern') }}
          </p>
        </div>
      </div>
    </template>

    <template v-else>
      <div
        v-if="showNoResultFoundMessage"
        class="search-message-section"
      >
        {{ t('sideBar.search.noResultsFound') }}
      </div>
      <div
        v-if="searchErrorString"
        class="search-message-section"
      >
        {{ searchErrorString }}
      </div>

      <div
        v-show="showSearchCancelArea"
        class="cancel-area"
      >
        <el-button
          type="primary"
          size="mini"
          @click="cancelSearcher"
        >
          {{ t('sideBar.search.cancel') }} <VideoPause />
        </el-button>
      </div>
      <div
        v-if="searchResult.length"
        class="search-result-info"
        :class="{ 'search-result-deferred-hidden': !showSearchResultTree }"
        :aria-hidden="!showSearchResultTree"
      >
        {{ searchResultInfo }}
      </div>
      <div
        v-if="searchResult.length"
        class="search-result"
        :class="{ 'search-result-deferred-hidden': !showSearchResultTree }"
        :aria-hidden="!showSearchResultTree"
      >
        <search-result-item
          v-for="(item, index) of renderedSearchResult"
          :key="index"
          :search-result="item"
        />
      </div>
      <div
        v-else
        class="empty"
      >
        <div
          v-if="showNoFolderOpenedMessage"
          class="no-data"
        >
          <svg
            class="empty-state-icon"
            viewBox="0 0 32 32"
            width="32"
            height="32"
            fill="none"
            stroke="currentColor"
            stroke-width="1.5"
            stroke-linecap="round"
            stroke-linejoin="round"
            aria-hidden="true"
          >
            <circle
              cx="14"
              cy="14"
              r="7.5"
            />
            <path d="M19.8 19.8L26.5 26.5" />
          </svg>
          <div class="empty-state-title">
            {{ t('sideBar.search.noFolderOpen') }}
          </div>
          <p class="empty-state-copy">
            {{ t('sideBar.search.noFolderDescription') }}
          </p>
          <el-button
            text
            bg
            type="primary"
            @click="openFolder"
          >
            {{ t('sideBar.search.openFolder') }}
          </el-button>
        </div>
        <div
          v-else-if="!showNoResultFoundMessage && !searchErrorString && !keyword"
          class="no-data"
        >
          <svg
            class="empty-state-icon"
            viewBox="0 0 32 32"
            width="32"
            height="32"
            fill="none"
            stroke="currentColor"
            stroke-width="1.5"
            stroke-linecap="round"
            stroke-linejoin="round"
            aria-hidden="true"
          >
            <circle
              cx="14"
              cy="14"
              r="7.5"
            />
            <path d="M19.8 19.8L26.5 26.5" />
          </svg>
          <p class="empty-state-copy">
            {{ t('sideBar.search.emptyPrompt') }}
          </p>
        </div>
      </div>
    </template>
  </div>
</template>

<script setup lang="ts">
import { ref, computed, watch, onMounted, onBeforeUnmount, nextTick } from 'vue'
import { useLayoutStore } from '@/store/layout'
import { useProjectStore } from '@/store/project'
import { useEditorStore } from '@/store/editor'
import { usePreferencesStore } from '@/store/preferences'
import { useDocumentIntelligenceStore } from '@/store/documentIntelligence'
import { storeToRefs } from 'pinia'
import bus from '../../bus'
import log from 'electron-log'
import notice from '@/services/notification'
import { openBatchReplaceConfirmDialog } from '@/services/batchReplaceDialog'
import SearchResultItem from './searchResultItem.vue'
import RipgrepDirectorySearcher from '../../node/ripgrepSearcher'
import FindCaseIcon from '@/assets/icons/searchIcons/iconCase.svg'
import FindWordIcon from '@/assets/icons/searchIcons/iconWord.svg'
import FindRegexIcon from '@/assets/icons/searchIcons/iconRegex.svg'
import { VideoPause } from '@element-plus/icons-vue'
import { useI18n } from 'vue-i18n'
import type { SearchResult } from './types'
import type {
  BatchReplaceFileSummary,
  BatchReplaceMatch,
  BatchReplacePreviewResult
} from '@shared/types/batchReplace'
import {
  buildBatchReplaceSelections,
  buildMatchDiffParts,
  countSelectedBatchReplace,
  getFileSelectionState,
  initializeBatchReplaceSelection,
  summarizeBatchReplaceOutcomes,
  toggleBatchReplaceFileSelection,
  toggleBatchReplaceMatchSelection,
  type BatchReplaceOutcomeSummary,
  type BatchReplaceSelectionMap
} from './batchReplaceState'
import { limitSearchResults } from '@/util/searchResultLimit'
import { getEditorScrollInteractionRevision } from '@/services/editorInteraction'
import {
  createIdleDeferredTask,
  FOLDER_SEARCH_DEBOUNCE_MS
} from './searchTiming'

const { t } = useI18n()
const layoutStore = useLayoutStore()
const projectStore = useProjectStore()
const editorStore = useEditorStore()
const preferencesStore = usePreferencesStore()
const documentIntelligenceStore = useDocumentIntelligenceStore()

let searcherCancelCallback: (() => void) | null = null
const ripgrepDirectorySearcher = new RipgrepDirectorySearcher()
let searchTimer: ReturnType<typeof setTimeout> | null = null
let searchGeneration = 0
let previewTimer: ReturnType<typeof setTimeout> | null = null
let previewGeneration = 0

const keyword = ref('')
const replacementText = ref('')
const isReplaceExpanded = ref(false)
const patternValid = ref(true)
const patternErrorText = ref('')
const previewResult = ref<BatchReplacePreviewResult | null>(null)
const previewPending = ref(false)
const previewRunning = ref(false)
const applyingReplace = ref(false)
const selectionMap = ref<BatchReplaceSelectionMap>({})
const outcomeSummary = ref<BatchReplaceOutcomeSummary | null>(null)

const searchResult = ref<SearchResult[]>([])
const showSearchResultTree = ref(false)
const searcherRunning = ref(false)
const showSearchCancelArea = ref(false)
const searchErrorString = ref('')
const isCaseSensitive = ref(false)
const isWholeWord = ref(false)
const isRegexp = ref(false)
const searchEl = ref<HTMLInputElement | null>(null)
const searchNeedsRefresh = ref(false)

const { rightColumn, showSideBar } = storeToRefs(layoutStore)
const isSearchPanelActive = computed(
  () => showSideBar.value && rightColumn.value === 'search'
)
const { currentFile, tabs } = storeToRefs(editorStore)
const { projectTree } = storeToRefs(projectStore)
const hasOpenedFolder = computed(() => Boolean(projectTree.value?.pathname))

const selectedSummary = computed(() =>
  countSelectedBatchReplace(selectionMap.value, previewResult.value?.files ?? [])
)

const canApplyBatchReplace = computed(() => {
  return (
    isReplaceExpanded.value &&
    hasOpenedFolder.value &&
    !applyingReplace.value &&
    !previewPending.value &&
    !previewRunning.value &&
    patternValid.value &&
    !patternErrorText.value &&
    keyword.value.length > 0 &&
    selectedSummary.value.matchCount > 0
  )
})
const {
  searchExclusions,
  searchMaxFileSize,
  searchIncludeHidden,
  searchNoIgnore,
  searchFollowSymlinks
} = storeToRefs(preferencesStore)

const searchMatches = computed(() => currentFile.value?.searchMatches)

const searchRootPath = computed(() => {
  if (projectTree.value?.pathname) return projectTree.value.pathname
  const currentPath = currentFile.value?.pathname
  return currentPath ? window.path.dirname(currentPath) : ''
})

const renderedSearchResult = computed(() => limitSearchResults(searchResult.value))

const searchResultInfo = computed(() => {
  const fileCount = searchResult.value.length
  const matchCount = searchResult.value.reduce((acc, item) => {
    return acc + item.matches.length
  }, 0)

  return t('search.searchResultInfo', { matchCount, fileCount })
})

const showNoFolderOpenedMessage = computed(() => {
  return !searchRootPath.value
})

const showNoResultFoundMessage = computed(() => {
  return (
    searchResult.value.length === 0 && searcherRunning.value === false && keyword.value.length > 0
  )
})

const clearSearchTimer = (): void => {
  if (searchTimer) {
    clearTimeout(searchTimer)
    searchTimer = null
  }
}

const searchResultDisposal = createIdleDeferredTask(
  () => {
    searchResult.value = []
  },
  window,
  getEditorScrollInteractionRevision
)

const cancelSearchResultDisposal = (): void => {
  searchResultDisposal.cancel()
}

const scheduleSearchResultDisposal = (): void => {
  showSearchResultTree.value = false
  searchResultDisposal.schedule()
}

const cancelActiveSearch = (): void => {
  if (searcherCancelCallback) {
    searcherCancelCallback()
    searcherCancelCallback = null
  }
  searcherRunning.value = false
  stopShowSearchCancelAreaTimer()
}

const finishSearch = (generation: number, resultMap: Map<string, SearchResult>): void => {
  if (generation !== searchGeneration) return
  cancelSearchResultDisposal()
  searchResult.value = Array.from(resultMap.values())
  showSearchResultTree.value = searchResult.value.length > 0
  searcherRunning.value = false
  searcherCancelCallback = null
  stopShowSearchCancelAreaTimer()
}

const performSearch = (generation: number): void => {
  searchTimer = null
  if (generation !== searchGeneration) return

  const rootDirectoryPath = searchRootPath.value
  if (!rootDirectoryPath || !keyword.value.trim()) {
    searcherRunning.value = false
    return
  }

  let canceled = false
  const resultMap = new Map<string, SearchResult>()
  searcherRunning.value = true
  startShowSearchCancelAreaTimer()

  const appendResult = (raw: unknown): void => {
    if (!raw || typeof raw !== 'object') return
    const result = raw as Partial<SearchResult>
    if (typeof result.filePath !== 'string' || !Array.isArray(result.matches)) return
    const existing = resultMap.get(result.filePath)
    if (existing) {
      existing.matches.push(...result.matches)
    } else {
      resultMap.set(result.filePath, {
        filePath: result.filePath,
        matches: [...result.matches]
      })
    }
  }

  const cancellable = ripgrepDirectorySearcher.search([rootDirectoryPath], keyword.value, {
    didMatch: (res: unknown) => {
      if (canceled || generation !== searchGeneration) return
      appendResult(res)
    },
    didSearchPaths: (numPathsFound: unknown) => {
      if (
        !canceled &&
        generation === searchGeneration &&
        typeof numPathsFound === 'number' &&
        numPathsFound > 100
      ) {
        canceled = true
        searchErrorString.value = t('search.searchLimited', { count: 100 })
        cancellable.cancel()
        finishSearch(generation, resultMap)
      }
    },

    isCaseSensitive: isCaseSensitive.value,
    isWholeWord: isWholeWord.value,
    isRegexp: isRegexp.value,
    exclusions: searchExclusions.value,
    maxFileSize: searchMaxFileSize.value || undefined,
    includeHidden: searchIncludeHidden.value,
    noIgnore: searchNoIgnore.value,
    followSymlinks: searchFollowSymlinks.value,
    inclusions: window.fileUtils.MARKDOWN_INCLUSIONS
  })

  cancellable
    .then(() => {
      if (canceled) return
      finishSearch(generation, resultMap)
    })
    .catch((err) => {
      if (generation !== searchGeneration || canceled) return
      log.error('Error while searching in directory:', err)
      searchResult.value = []
      showSearchResultTree.value = false
      searcherRunning.value = false
      searcherCancelCallback = null
      stopShowSearchCancelAreaTimer()
    })

  searcherCancelCallback = () => {
    canceled = true
    cancellable.cancel()
  }
}

const scheduleSearch = (immediate = false): void => {
  searchGeneration++
  const generation = searchGeneration
  clearSearchTimer()
  cancelActiveSearch()
  cancelSearchResultDisposal()
  searchErrorString.value = ''
  showSearchResultTree.value = false

  if (!keyword.value.trim() || !searchRootPath.value) {
    scheduleSearchResultDisposal()
    return
  }

  searcherRunning.value = true
  if (immediate) {
    performSearch(generation)
  } else {
    searchTimer = setTimeout(() => performSearch(generation), FOLDER_SEARCH_DEBOUNCE_MS)
  }
}

const clearPreviewTimer = (): void => {
  if (previewTimer) {
    clearTimeout(previewTimer)
    previewTimer = null
  }
}

const cancelActivePreviewPlan = (): void => {
  const existingPlanId = previewResult.value?.planId
  if (existingPlanId && typeof window.batchReplace?.cancel === 'function') {
    window.batchReplace.cancel(existingPlanId).catch(() => undefined)
  }
}

const clearBatchReplacePreview = (): void => {
  previewGeneration++
  clearPreviewTimer()
  cancelActivePreviewPlan()
  previewPending.value = false
  previewRunning.value = false
  previewResult.value = null
  selectionMap.value = {}
  patternValid.value = true
  patternErrorText.value = ''
}

const validateAndPreviewReplace = async (generation: number): Promise<void> => {
  if (generation !== previewGeneration) return
  if (!isReplaceExpanded.value || !hasOpenedFolder.value) {
    previewPending.value = false
    previewRunning.value = false
    return
  }
  const rootPath = projectTree.value?.pathname
  if (!rootPath || !keyword.value) {
    cancelActivePreviewPlan()
    previewResult.value = null
    selectionMap.value = {}
    patternValid.value = true
    patternErrorText.value = ''
    previewPending.value = false
    previewRunning.value = false
    return
  }

  const batchApi = window.batchReplace
  if (!batchApi) {
    previewPending.value = false
    previewRunning.value = false
    return
  }

  const options = {
    query: String(keyword.value),
    replacement: String(replacementText.value),
    isCaseSensitive: Boolean(isCaseSensitive.value),
    isWholeWord: Boolean(isWholeWord.value),
    isRegexp: Boolean(isRegexp.value),
    includeHidden: Boolean(searchIncludeHidden.value),
    exclusions: Array.isArray(searchExclusions.value) ? [...searchExclusions.value] : []
  }

  try {
    const validation = await batchApi.validatePattern(options)
    if (generation !== previewGeneration) return
    if (!validation.valid) {
      cancelActivePreviewPlan()
      previewResult.value = null
      selectionMap.value = {}
      patternValid.value = false
      patternErrorText.value = validation.error
      previewPending.value = false
      previewRunning.value = false
      return
    }

    patternValid.value = true
    patternErrorText.value = ''
    previewRunning.value = true

    cancelActivePreviewPlan()
    const result = await batchApi.preview({
      rootPath,
      options,
      openTabs: editorStore.GET_OPEN_TABS_FOR_BATCH_REPLACE()
    })
    if (generation !== previewGeneration) {
      if (result.planId) {
        batchApi.cancel(result.planId).catch(() => undefined)
      }
      return
    }
    if (!result.patternValid) {
      previewResult.value = null
      selectionMap.value = {}
      patternValid.value = false
      patternErrorText.value = result.patternError ?? ''
      previewPending.value = false
      previewRunning.value = false
      return
    }

    previewResult.value = result
    selectionMap.value = initializeBatchReplaceSelection(result.files)
  } catch (err) {
    if (generation !== previewGeneration) return
    log.error('Error while previewing batch replace:', err)
    patternValid.value = false
    patternErrorText.value = err instanceof Error ? err.message : String(err)
  } finally {
    if (generation === previewGeneration) {
      previewPending.value = false
      previewRunning.value = false
    }
  }
}

const scheduleBatchReplacePreview = (immediate = false): void => {
  previewGeneration++
  const generation = previewGeneration
  clearPreviewTimer()
  if (!isReplaceExpanded.value || !hasOpenedFolder.value) {
    previewPending.value = false
    return
  }
  previewPending.value = true
  if (!keyword.value) {
    validateAndPreviewReplace(generation).catch(() => undefined)
    return
  }
  if (immediate) {
    validateAndPreviewReplace(generation).catch(() => undefined)
  } else {
    previewTimer = setTimeout(() => {
      validateAndPreviewReplace(generation).catch(() => undefined)
    }, FOLDER_SEARCH_DEBOUNCE_MS)
  }
}

const toggleReplaceMode = (): void => {
  if (!hasOpenedFolder.value) return
  isReplaceExpanded.value = !isReplaceExpanded.value
  if (isReplaceExpanded.value) {
    cancelActiveSearch()
    scheduleBatchReplacePreview(true)
  } else {
    clearBatchReplacePreview()
    scheduleSearch(true)
  }
}

const handleReplaceInput = (): void => {
  scheduleBatchReplacePreview()
}

const isMatchSelected = (filePath: string, matchId: string): boolean => {
  return (selectionMap.value[filePath] ?? []).includes(matchId)
}

const onToggleFile = (file: BatchReplaceFileSummary, event: Event): void => {
  const checked = (event.target as HTMLInputElement).checked
  selectionMap.value = toggleBatchReplaceFileSelection(selectionMap.value, file, checked)
}

const onToggleMatch = (filePath: string, matchId: string, event: Event): void => {
  const checked = (event.target as HTMLInputElement).checked
  selectionMap.value = toggleBatchReplaceMatchSelection(
    selectionMap.value,
    filePath,
    matchId,
    checked
  )
}

const openBatchMatchLocation = (filePath: string, match: BatchReplaceMatch): void => {
  const lineIndex = Math.max(0, match.line - 1)
  const colIndex = Math.max(0, match.column - 1)
  const matchLen = match.matchText.split(/\r?\n/)[0]?.length ?? 0
  const openedTab = tabs.value.find((file) =>
    window.fileUtils.isSamePathSync(file.pathname, filePath)
  )
  const cursor = {
    isCollapsed: false,
    anchor: { line: lineIndex, ch: colIndex },
    focus: { line: lineIndex, ch: colIndex + matchLen }
  }
  if (openedTab) {
    openedTab.cursor = cursor
    if (currentFile.value !== openedTab) {
      editorStore.UPDATE_CURRENT_FILE(openedTab)
    } else {
      bus.emit('file-changed', {
        id: openedTab.id,
        markdown: openedTab.markdown,
        cursor: openedTab.cursor,
        renderCursor: true,
        history: openedTab.history
      })
    }
  } else {
    window.electron.ipcRenderer.send('mt::open-file', filePath, { cursor })
  }
}

const dismissOutcomeSummary = (): void => {
  outcomeSummary.value = null
}

const handleOpenConfirmReplace = async (): Promise<void> => {
  const activePreview = previewResult.value
  const scheduledGeneration = previewGeneration
  const batchApi = window.batchReplace
  if (!activePreview || !batchApi || !canApplyBatchReplace.value) return

  const summary = selectedSummary.value
  const decision = await openBatchReplaceConfirmDialog({
    query: keyword.value,
    replacement: replacementText.value,
    fileCount: summary.fileCount,
    matchCount: summary.matchCount,
    dirtyFiles: summary.dirtyFiles,
    dirtyOtherWindowFiles: summary.dirtyOtherWindowFiles,
    diskAndCleanFileCount: summary.cleanOpenFiles.length + summary.unopenedFiles.length
  })

  if (!decision.confirmed) return

  if (
    scheduledGeneration !== previewGeneration ||
    previewResult.value?.planId !== activePreview.planId
  ) {
    if (activePreview.planId) {
      batchApi.cancel(activePreview.planId).catch(() => undefined)
    }
    scheduleBatchReplacePreview(true)
    return
  }

  applyingReplace.value = true
  try {
    const selections = buildBatchReplaceSelections(selectionMap.value, activePreview.files)
    const protectedTabIds = Array.from(
      new Set([
        ...summary.cleanOpenFiles
          .map((file) => file.tabId)
          .filter((tabId): tabId is string => typeof tabId === 'string' && tabId.length > 0),
        ...tabs.value
          .filter(
            (tab) =>
              tab.isSaved &&
              selections.some((sel) =>
                window.fileUtils.isSamePathSync(tab.pathname, sel.filePath)
              )
          )
          .map((tab) => tab.id)
      ])
    )
    let applyResult
    editorStore.BEGIN_BATCH_REPLACE_PROTECTION(protectedTabIds)
    try {
      applyResult = await batchApi.apply({
        planId: activePreview.planId,
        selections,
        createProtectionSnapshots: decision.createProtectionSnapshots,
        snapshotLabel: decision.snapshotLabel,
        currentOpenTabs: editorStore.GET_OPEN_TABS_FOR_BATCH_REPLACE()
      })

      if (applyResult.openTabUpdates.length > 0) {
        editorStore.APPLY_BATCH_REPLACE_UPDATES(applyResult.openTabUpdates)
      }
    } finally {
      editorStore.END_BATCH_REPLACE_PROTECTION(protectedTabIds)
    }

    const rootPath = projectTree.value?.pathname ?? null
    if (rootPath && typeof window.documentIntelligence?.indexWorkspace === 'function') {
      await window.documentIntelligence.indexWorkspace(rootPath).catch(() => undefined)
    }
    await documentIntelligenceStore.REFRESH().catch(() => undefined)

    const outcome = summarizeBatchReplaceOutcomes(applyResult)
    if (outcome.hasIssues) {
      outcomeSummary.value = outcome
    } else {
      outcomeSummary.value = null
      notice.notify({
        title: t('sideBar.search.replaceConfirmTitle'),
        message: t('sideBar.search.replaceCompletedNotice', {
          files: applyResult.updatedDiskCount + applyResult.updatedTabCount,
          matches: applyResult.totalAppliedMatches
        }),
        type: 'info'
      })
    }

    previewResult.value = null
    selectionMap.value = {}
    scheduleBatchReplacePreview(true)
  } catch (err) {
    log.error('Error while applying batch replace:', err)
    notice.notify({
      title: t('sideBar.search.replaceConfirmTitle'),
      message: err instanceof Error ? err.message : String(err),
      type: 'error'
    })
  } finally {
    applyingReplace.value = false
  }
}

const search = (): void => {
  if (isReplaceExpanded.value) {
    scheduleBatchReplacePreview(true)
    return
  }
  scheduleSearch(true)
}

const handleSearchInput = (): void => {
  if (isReplaceExpanded.value) {
    scheduleBatchReplacePreview()
    return
  }
  scheduleSearch()
}

const refreshSearchOrDefer = (): void => {
  if (!keyword.value.trim()) return
  if (isSearchPanelActive.value) {
    searchNeedsRefresh.value = false
    scheduleSearch()
  } else {
    searchNeedsRefresh.value = true
  }
}

const markSearchRefreshIfPending = (): void => {
  if (searcherRunning.value || searchTimer) {
    searchNeedsRefresh.value = true
  }
}

const handleFindInFolder = (
  executeSearch: boolean | unknown = true,
  useSelectedText = true
): void => {
  nextTick(() => {
    if (searchEl.value) {
      searchEl.value.focus()
      // `searchMatches.value` may carry a `selectedText` populated elsewhere
      // (legacy contract from CodeMirror / find-in-page). Narrow defensively.
      const selectedText = (searchMatches.value as { selectedText?: string } | undefined)
        ?.selectedText
      if (useSelectedText && selectedText) {
        keyword.value = selectedText
        if (executeSearch) {
          search()
        }
      }
    }
  })
}

const openFolder = (): void => {
  projectStore.ASK_FOR_OPEN_PROJECT()
}

const caseSensitiveClicked = (): void => {
  isCaseSensitive.value = !isCaseSensitive.value
  search()
}

const wholeWordClicked = (): void => {
  isWholeWord.value = !isWholeWord.value
  search()
}

const regexpClicked = (): void => {
  isRegexp.value = !isRegexp.value
  search()
}

let searchCancelTimer: ReturnType<typeof setTimeout> | null = null
const startShowSearchCancelAreaTimer = (): void => {
  if (searchCancelTimer) {
    clearTimeout(searchCancelTimer)
    searchCancelTimer = null
  }
  searchCancelTimer = setTimeout(() => {
    showSearchCancelArea.value = true
  }, 500)
}

const stopShowSearchCancelAreaTimer = (): void => {
  if (searchCancelTimer) {
    clearTimeout(searchCancelTimer)
    searchCancelTimer = null
  }
  showSearchCancelArea.value = false
}

const cancelSearcher = (): void => {
  searchGeneration++
  clearSearchTimer()
  cancelActiveSearch()
}

watch(showSideBar, (value, oldValue) => {
  if (rightColumn.value === 'search') {
    if (value && !oldValue) {
      handleFindInFolder(false, false)
      if (searchNeedsRefresh.value) refreshSearchOrDefer()
    } else if (!value && oldValue) {
      markSearchRefreshIfPending()
      cancelSearcher()
      bus.emit('search-blur')
    }
  }
})

watch(rightColumn, (value, oldValue) => {
  if (value === 'search' && showSideBar.value) {
    handleFindInFolder(false, false)
    if (searchNeedsRefresh.value) refreshSearchOrDefer()
  } else if (oldValue === 'search' && value !== 'search') {
    markSearchRefreshIfPending()
    cancelSearcher()
    bus.emit('search-blur')
  }
})

watch(hasOpenedFolder, (opened) => {
  if (!opened) {
    isReplaceExpanded.value = false
    clearBatchReplacePreview()
  }
})

watch(searchRootPath, refreshSearchOrDefer)

const handleProjectTreeChanged = (payload: unknown): void => {
  const type =
    payload && typeof payload === 'object' && 'type' in payload
      ? String((payload as { type?: unknown }).type)
      : ''
  if (
    (type === 'add' || type === 'unlink' || type === 'addDir' || type === 'unlinkDir') &&
    keyword.value.trim()
  ) {
    refreshSearchOrDefer()
  }
}

onMounted(() => {
  if (showSideBar.value && rightColumn.value === 'search') {
    handleFindInFolder()
  }
  bus.on('findInFolder', handleFindInFolder)
  bus.on('project-tree-changed', handleProjectTreeChanged)
  if (keyword.value.length > 0 && searcherRunning.value === false) {
    search()
  }
})

onBeforeUnmount(() => {
  searchGeneration++
  clearSearchTimer()
  cancelActiveSearch()
  clearBatchReplacePreview()
  bus.off('findInFolder', handleFindInFolder)
  cancelSearchResultDisposal()
  bus.off('project-tree-changed', handleProjectTreeChanged)
})
</script>

<style scoped>
.side-bar-search {
  display: flex;
  flex-direction: column;
  height: 100%;
}
.search-controls-stack {
  display: flex;
  flex-direction: column;
  gap: 8px;
  padding: 14px 12px 10px;
}
.search-input-row {
  display: flex;
  align-items: flex-start;
  gap: 6px;
}
.replace-expand-btn {
  appearance: none;
  flex: 0 0 24px;
  width: 24px;
  height: var(--control-height-md);
  display: inline-flex;
  align-items: center;
  justify-content: center;
  border: 1px solid var(--border-subtle);
  border-radius: var(--radius-md);
  background: var(--surface-editor);
  color: var(--text-secondary);
  cursor: pointer;
  padding: 0;
  transition:
    background-color var(--motion-fast),
    color var(--motion-fast),
    transform var(--motion-fast);
}
.replace-expand-btn svg {
  transition: transform var(--motion-fast);
}
.replace-expand-btn.expanded svg {
  transform: rotate(90deg);
}
.replace-expand-btn:hover {
  background: var(--surface-hover);
  color: var(--text-primary);
}
.replace-expand-btn:focus-visible {
  outline: none;
  box-shadow: var(--focus-ring);
}
.search-inputs-col {
  flex: 1;
  min-width: 0;
  display: flex;
  flex-direction: column;
  gap: 6px;
}
.search-wrapper {
  display: flex;
  margin: 0;
  padding: 0 8px;
  border-radius: var(--radius-md);
  height: var(--control-height-md);
  border: 1px solid var(--border-default);
  background: var(--surface-editor);
  box-sizing: border-box;
  align-items: center;
  transition:
    border-color var(--motion-fast),
    background-color var(--motion-fast),
    box-shadow var(--motion-fast);
  &:focus-within {
    border-color: var(--border-focus);
    box-shadow: 0 0 0 1px var(--border-focus) inset;
  }
  &.has-error {
    border-color: var(--color-danger);
    background: var(--color-danger-soft);
  }
  & > input {
    color: var(--text-primary);
    background: transparent;
    height: 100%;
    flex: 1;
    min-width: 0;
    border: none;
    outline: none;
    padding: 0;
    font-size: 13px;
    width: auto;
  }
  & > .controls {
    display: flex;
    flex-shrink: 0;
    margin-top: 0;
    & > button {
      appearance: none;
      cursor: pointer;
      width: var(--hit-target-sm);
      height: var(--hit-target-sm);
      margin-left: 0;
      margin-right: 0;
      padding: 0;
      display: flex;
      align-items: center;
      justify-content: center;
      color: inherit;
      background: transparent;
      border: 0;
      border-radius: var(--radius-sm);
      &:focus-visible {
        outline: none;
        box-shadow: var(--focus-ring);
      }
      &:hover {
        color: var(--icon-primary);
      }
      & > svg {
        width: 14px;
        height: 14px;
        fill: var(--icon-secondary);
        &:hover {
          fill: var(--color-accent);
        }
      }
      &.active svg {
        fill: var(--color-accent);
      }
    }
  }

  & > svg {
    cursor: pointer;
    flex-shrink: 0;
    width: 20px;
    height: 20px;
    margin-right: 10px;
    &:hover {
      color: var(--icon-primary);
    }
  }
}
.cancel-area {
  text-align: center;
  margin-bottom: 16px;
}
.search-message-section {
  overflow-wrap: break-word;
}
.search-result-info,
.search-message-section {
  padding-left: 15px;
  margin-bottom: 5px;
  font-size: 12px;
  color: var(--text-secondary);
}

.search-result-info,
.search-result {
  contain: paint;
  will-change: opacity;
}

.search-result-deferred-hidden {
  opacity: 0;
  pointer-events: none;
}
.empty,
.search-result {
  flex: 1;
  overflow-y: auto;
  overflow-x: hidden;
  &::-webkit-scrollbar:vertical {
    width: 8px;
  }
}
.empty {
  font-size: 13px;
  text-align: center;
  display: flex;
  flex-direction: column;
  justify-content: center;
  padding: 32px 16px;
  & .no-data {
    display: flex;
    align-items: center;
    flex-direction: column;
    max-width: 240px;
    margin: 0 auto;
  }
  & .empty-state-icon {
    color: var(--icon-disabled);
    opacity: 0.85;
    flex-shrink: 0;
  }
  & .empty-state-title {
    margin-top: 10px;
    font-size: 13px;
    font-weight: 600;
    color: var(--text-primary);
  }
  & .empty-state-copy {
    margin: 6px 0 14px;
    font-size: 13px;
    line-height: 1.55;
    color: var(--text-secondary);
  }
  & .no-data .el-button {
    height: 30px;
    padding: 0 14px;
    border-radius: var(--radius-md);
    font-size: 12px;
  }
  & .no-data .el-button.is-text.is-has-bg {
    background-color: var(--color-accent-solid);
    color: var(--text-on-accent);
    border-color: transparent;
    box-shadow: none;
    transition:
      background-color var(--motion-fast),
      color var(--motion-fast);
  }
  & .no-data .el-button.is-text.is-has-bg:hover,
  & .no-data .el-button.is-text.is-has-bg:focus-visible {
    background-color: var(--color-accent-solid-hover);
    color: var(--text-on-accent);
  }
  & .no-data .el-button.is-text.is-has-bg:active {
    background-color: var(--color-accent-solid-active);
    color: var(--text-on-accent);
  }
}

.replace-input-wrap {
  display: flex;
  align-items: center;
  height: var(--control-height-md);
  padding: 0 8px;
  border: 1px solid var(--border-default);
  border-radius: var(--radius-md);
  background: var(--surface-editor);
  box-sizing: border-box;
}
.replace-input-wrap:focus-within {
  border-color: var(--border-focus);
  box-shadow: 0 0 0 1px var(--border-focus) inset;
}
.replace-input {
  width: 100%;
  min-width: 0;
  height: 100%;
  border: none;
  outline: none;
  background: transparent;
  color: var(--text-primary);
  font-size: 13px;
}

.batch-replace-error-inline {
  padding: 6px 8px;
  border-radius: var(--radius-sm);
  border: 1px solid color-mix(in srgb, var(--color-danger) 35%, transparent);
  background: var(--color-danger-soft);
  color: var(--color-danger-text);
  font-size: 11.5px;
  line-height: 1.4;
  word-break: break-word;
}

.batch-replace-scope-bar {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 8px;
  font-size: 11px;
  color: var(--text-tertiary);
}
.scope-copy {
  min-width: 0;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}
.scope-counts {
  flex: 0 0 auto;
  color: var(--text-secondary);
}

.batch-replace-outcome-banner {
  display: flex;
  align-items: flex-start;
  justify-content: space-between;
  gap: 8px;
  padding: 8px 10px;
  border-radius: var(--radius-md);
  border: 1px solid color-mix(in srgb, var(--color-danger) 35%, transparent);
  background: var(--color-danger-soft);
  color: var(--color-danger-text);
  font-size: 11.5px;
  line-height: 1.4;
}
.outcome-copy {
  min-width: 0;
}
.outcome-list {
  margin: 4px 0 0;
  padding-left: 16px;
}
.outcome-dismiss-btn {
  appearance: none;
  flex: 0 0 auto;
  height: 24px;
  padding: 0 8px;
  border: 1px solid var(--border-default);
  border-radius: var(--radius-sm);
  background: var(--surface-editor);
  color: var(--text-primary);
  font-size: 11px;
  cursor: pointer;
}
.outcome-dismiss-btn:focus-visible {
  outline: none;
  box-shadow: var(--focus-ring);
}

.batch-replace-results {
  flex: 1;
  overflow-y: auto;
  overflow-x: hidden;
  padding: 0 12px 14px;
  display: flex;
  flex-direction: column;
  gap: 8px;
}
.batch-replace-file-card {
  border: 1px solid var(--border-subtle);
  border-radius: var(--radius-md);
  background: var(--surface-editor);
  overflow: hidden;
}
.batch-replace-file-head {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 6px;
  padding: 6px 8px;
  background: var(--surface-chrome);
  border-bottom: 1px solid var(--border-subtle);
}
.batch-replace-file-label {
  display: flex;
  align-items: center;
  gap: 6px;
  min-width: 0;
  cursor: pointer;
}
.batch-replace-file-label input,
.batch-replace-match-row input {
  accent-color: var(--color-accent-solid);
  flex: 0 0 auto;
}
.batch-replace-file-path {
  font-size: 11.5px;
  font-weight: 600;
  color: var(--text-primary);
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}
.tag-chip {
  flex: 0 0 auto;
  padding: 2px 6px;
  border-radius: var(--radius-sm);
  font-size: 10.5px;
  font-weight: 600;
  white-space: nowrap;
}
.tag-info {
  background: var(--color-accent-soft);
  color: var(--color-accent-text);
}
.tag-warn {
  background: var(--color-warning-soft);
  color: var(--color-warning-text);
}

.batch-replace-match-row {
  display: flex;
  align-items: flex-start;
  gap: 6px;
  padding: 6px 8px;
  border-bottom: 1px solid var(--border-subtle);
  font-size: 11.5px;
}
.batch-replace-match-row:last-child {
  border-bottom: none;
}
.batch-replace-line-num {
  flex: 0 0 24px;
  text-align: right;
  font-size: 10.5px;
  color: var(--text-tertiary);
}
.batch-replace-diff-btn {
  appearance: none;
  flex: 1;
  min-width: 0;
  padding: 0;
  border: 0;
  background: transparent;
  color: var(--text-secondary);
  text-align: left;
  font: inherit;
  line-height: 1.4;
  cursor: pointer;
  word-break: break-word;
}
.batch-replace-diff-btn:focus-visible {
  outline: none;
  box-shadow: var(--focus-ring);
  border-radius: var(--radius-sm);
}
.diff-del {
  padding: 0 3px;
  border-radius: 3px;
  background: var(--diff-del-bg);
  color: var(--diff-del-accent);
  text-decoration: line-through;
}
.diff-add {
  padding: 0 3px;
  border-radius: 3px;
  background: var(--diff-add-bg);
  color: var(--diff-add-accent);
  font-weight: 600;
}

.batch-replace-apply-btn {
  appearance: none;
  width: 100%;
  min-height: 30px;
  padding: 6px 12px;
  border: 0;
  border-radius: var(--radius-md);
  background: var(--color-accent-solid);
  color: var(--text-on-accent);
  font-size: 12px;
  font-weight: 600;
  cursor: pointer;
  transition: background-color var(--motion-fast);
}
.batch-replace-apply-btn:hover:not(:disabled) {
  background: var(--color-accent-solid-hover);
}
.batch-replace-apply-btn:disabled {
  opacity: 0.45;
  cursor: not-allowed;
}
.batch-replace-apply-btn:focus-visible {
  outline: none;
  box-shadow: var(--focus-ring);
}
.tabular-nums {
  font-variant-numeric: tabular-nums;
}
</style>
