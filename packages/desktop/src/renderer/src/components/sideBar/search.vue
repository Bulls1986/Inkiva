<template>
  <div
    ref="searchRootRef"
    class="side-bar-search sb-nav-search"
    @keydown="handlePanelKeydown"
  >
    <div class="search-controls-stack">
      <div class="sb-nav-header-row">
        <span class="sb-nav-panel-title">{{ t('sidebarSearch.title') }}</span>
        <div
          class="sb-nav-segmented"
          role="group"
          :aria-label="t('sidebarSearch.scopeLabel')"
          data-testid="search-scope-switch"
        >
          <button
            type="button"
            class="sb-nav-seg-btn"
            :class="{ 'is-active': searchScope === 'currentDocument' }"
            :aria-pressed="searchScope === 'currentDocument'"
            data-testid="search-scope-document"
            @click="setSearchScope('currentDocument')"
          >
            {{ t('sidebarSearch.scopeDocument') }}
          </button>
          <button
            type="button"
            class="sb-nav-seg-btn"
            :class="{ 'is-active': searchScope === 'currentFolder' }"
            :aria-pressed="searchScope === 'currentFolder'"
            data-testid="search-scope-folder"
            @click="setSearchScope('currentFolder')"
          >
            {{ t('sidebarSearch.scopeFolder') }}
          </button>
        </div>
      </div>

      <div class="search-input-row">
        <button
          v-if="hasOpenedFolder && searchScope === 'currentFolder'"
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
            :class="{ 'has-error': Boolean(patternErrorText || currentDocErrorText) }"
          >
            <input
              ref="searchEl"
              v-model="keyword"
              type="text"
              class="search-input"
              :placeholder="dynamicPlaceholder"
              :aria-label="dynamicPlaceholder"
              data-testid="sidebar-search-input"
              @input="handleSearchInput"
              @keydown="handleSearchInputKeydown"
            >
            <button
              v-if="keyword"
              type="button"
              class="sb-nav-clear-btn"
              :title="t('sidebarSearch.clearKeyword')"
              :aria-label="t('sidebarSearch.clearKeyword')"
              data-testid="sidebar-search-clear"
              @click.stop="clearKeyword"
            >
              ×
            </button>
            <div class="controls">
              <button
                type="button"
                :title="t('sidebarSearch.caseSensitive')"
                :aria-label="t('sidebarSearch.caseSensitive')"
                :aria-pressed="isCaseSensitive"
                class="is-case-sensitive"
                :class="{ active: isCaseSensitive }"
                @click.stop="caseSensitiveClicked()"
              >
                <FindCaseIcon aria-hidden="true" />
              </button>
              <button
                type="button"
                :title="t('sidebarSearch.wholeWord')"
                :aria-label="t('sidebarSearch.wholeWord')"
                :aria-pressed="isWholeWord"
                class="is-whole-word"
                :class="{ active: isWholeWord }"
                @click.stop="wholeWordClicked()"
              >
                <FindWordIcon aria-hidden="true" />
              </button>
              <button
                type="button"
                :title="t('sidebarSearch.useRegex')"
                :aria-label="t('sidebarSearch.useRegex')"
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
            v-if="isReplaceExpanded && hasOpenedFolder && searchScope === 'currentFolder'"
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
        v-if="currentDocErrorText && !isReplaceExpanded"
        class="batch-replace-error-inline"
        role="alert"
      >
        {{ currentDocErrorText }}
      </div>

      <div
        v-if="isReplaceExpanded && hasOpenedFolder && searchScope === 'currentFolder'"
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

    <template v-if="isReplaceExpanded && hasOpenedFolder && searchScope === 'currentFolder'">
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
        v-if="pathSyncNoticeVisible"
        class="sb-nav-sync-banner"
        role="status"
        aria-live="polite"
        data-testid="search-path-sync-banner"
      >
        {{ t('sidebarSearch.pathSyncedNotice') }}
      </div>

      <!-- State 1: No folder opened guide when user switches to Current Folder -->
      <div
        v-if="showNoFolderOpenedMessage"
        class="empty"
        data-testid="search-no-folder-guide"
      >
        <div class="no-data">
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
            {{ t('sidebarSearch.noFolderTitle') }}
          </div>
          <p class="empty-state-copy">
            {{ t('sidebarSearch.noFolderDescription') }}
          </p>
          <div class="sb-nav-empty-actions">
            <el-button
              text
              bg
              type="primary"
              data-testid="search-open-folder-btn"
              @click="openFolder"
            >
              {{ t('sidebarSearch.openFolder') }}
            </el-button>
            <button
              type="button"
              class="sb-nav-secondary-btn"
              data-testid="search-fallback-doc-btn"
              @click="setSearchScope('currentDocument')"
            >
              {{ t('sidebarSearch.searchCurrentDoc') }}
            </button>
          </div>
        </div>
      </div>

      <template v-else>
        <!-- State 3: Indexing progress + cancel -->
        <div
          v-if="searcherRunning && searchScope === 'currentFolder'"
          class="sb-nav-progress-bar"
          role="status"
          data-testid="search-indexing-bar"
        >
          <span class="sb-nav-progress-text tabular-nums">
            {{
              t('sidebarSearch.indexingProgress', {
                folder: activeFolderName,
                scanned: scannedFilesCount
              })
            }}
          </span>
          <button
            type="button"
            class="sb-nav-inline-action"
            data-testid="search-cancel-index-btn"
            @click="cancelSearcher"
          >
            {{ t('sidebarSearch.cancelIndexing') }}
          </button>
        </div>

        <div
          v-else-if="searchCancelledPartial && searchScope === 'currentFolder'"
          class="sb-nav-partial-bar"
          role="status"
          data-testid="search-partial-banner"
        >
          <span class="sb-nav-progress-text">{{ t('sidebarSearch.cancelledPartialNotice') }}</span>
          <button
            type="button"
            class="sb-nav-inline-action"
            data-testid="search-reindex-btn"
            @click="search"
          >
            {{ t('sidebarSearch.reindexAction') }}
          </button>
        </div>

        <div
          v-if="searchErrorString"
          class="search-message-section"
        >
          {{ searchErrorString }}
        </div>

        <!-- Summary & controls bar -->
        <div
          v-if="searchScope === 'currentDocument' && currentDocResult.matches.length > 0"
          class="sb-nav-summary-bar tabular-nums"
          data-testid="search-doc-summary"
        >
          <span class="sb-nav-summary-text">
            {{
              t('sidebarSearch.docMatchPosition', {
                current: activeDocMatchIndex + 1,
                total: currentDocResult.matches.length
              })
            }}
          </span>
          <div class="sb-nav-summary-actions">
            <button
              type="button"
              class="sb-nav-micro-arrow"
              :title="t('sidebarSearch.prevMatch')"
              :aria-label="t('sidebarSearch.prevMatch')"
              data-testid="search-doc-prev-btn"
              @click="stepCurrentDocMatch(-1)"
            >
              ↑
            </button>
            <button
              type="button"
              class="sb-nav-micro-arrow"
              :title="t('sidebarSearch.nextMatch')"
              :aria-label="t('sidebarSearch.nextMatch')"
              data-testid="search-doc-next-btn"
              @click="stepCurrentDocMatch(1)"
            >
              ↓
            </button>
            <button
              type="button"
              class="sb-nav-text-link"
              @click="clearKeyword"
            >
              {{ t('sidebarSearch.clearShort') }}
            </button>
          </div>
        </div>

        <div
          v-else-if="searchScope === 'currentFolder' && searchResult.length > 0"
          class="sb-nav-summary-bar tabular-nums"
          data-testid="search-folder-summary"
        >
          <span class="sb-nav-summary-text">
            {{
              t('sidebarSearch.folderMatchSummary', {
                matchCount: totalFolderMatches,
                fileCount: searchResult.length
              })
            }}
          </span>
          <div class="sb-nav-summary-actions">
            <button
              type="button"
              class="sb-nav-micro-arrow"
              :title="allGroupsExpanded ? t('sidebarSearch.collapseAll') : t('sidebarSearch.expandAll')"
              :aria-label="allGroupsExpanded ? t('sidebarSearch.collapseAll') : t('sidebarSearch.expandAll')"
              data-testid="search-toggle-expand-btn"
              @click="toggleExpandAllGroups"
            >
              {{ allGroupsExpanded ? '−' : '+' }}
            </button>
            <button
              type="button"
              class="sb-nav-text-link"
              @click="clearSearchAndFilters"
            >
              {{ t('sidebarSearch.clearFilters') }}
            </button>
          </div>
        </div>

        <!-- .inkivaignore exclusion bar (only when rules exist and hits were skipped) -->
        <div
          v-if="showIgnoreBanner"
          class="sb-nav-ignore-bar"
          role="status"
          data-testid="search-ignore-banner"
        >
          <span class="sb-nav-ignore-text">
            {{ t('sidebarSearch.excludedByIgnore', { count: excludedCount }) }}
          </span>
          <button
            type="button"
            class="sb-nav-text-link"
            data-testid="search-view-ignore-rules-btn"
            @click="openIgnoreRulesFile"
          >
            {{ t('sidebarSearch.viewRules') }}
          </button>
        </div>

        <!-- State 4: Results -->
        <div
          v-if="activeResultGroups.length"
          ref="resultListRef"
          class="search-result"
          :class="{ 'search-result-deferred-hidden': !showSearchResultTree }"
          :aria-hidden="!showSearchResultTree"
        >
          <search-result-item
            v-for="item of renderedSearchResult"
            :key="item.filePath"
            :search-result="item"
            :root-path="searchScope === 'currentFolder' ? searchRootPath : ''"
            :all-expanded="searchScope === 'currentDocument' ? true : allGroupsExpanded"
            :active-match-index="searchScope === 'currentDocument' ? activeDocMatchIndex : null"
          />
          <div
            v-if="isResultsTruncated"
            class="sb-nav-truncated-bar"
            role="status"
            data-testid="search-truncated-notice"
          >
            {{ t('sidebarSearch.truncatedNotice', { max: MAX_DISPLAY_MATCHES }) }}
          </div>
        </div>

        <!-- State 5: No match empty state -->
        <div
          v-else-if="showNoResultFoundMessage"
          class="empty"
          data-testid="search-no-match-state"
        >
          <div class="no-data">
            <div class="empty-state-title">
              {{ t('sidebarSearch.noMatchTitle', { keyword }) }}
            </div>
            <p class="empty-state-copy">
              {{ activeFilterSummary }}
            </p>
            <div class="sb-nav-empty-actions">
              <button
                type="button"
                class="sb-nav-primary-btn"
                data-testid="search-clear-all-btn"
                @click="clearSearchAndFilters"
              >
                {{ t('sidebarSearch.clearSearchAndFilters') }}
              </button>
              <button
                v-if="searchScope === 'currentDocument' && hasOpenedFolder"
                type="button"
                class="sb-nav-secondary-btn"
                data-testid="search-switch-to-folder-btn"
                @click="switchToFolderAndSearch"
              >
                {{ t('sidebarSearch.searchInFolderInstead') }}
              </button>
            </div>
          </div>
        </div>

        <!-- State 2: Idle + recent 5 searches -->
        <div
          v-else-if="!keyword.trim() && !searchErrorString"
          class="empty"
          data-testid="search-idle-state"
        >
          <div class="no-data">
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
              {{ idlePromptText }}
            </p>
            <div
              v-if="recentSearches.length"
              class="sb-nav-recent-wrap"
              data-testid="search-recent-list"
            >
              <div class="sb-nav-recent-head">
                <span>{{ t('sidebarSearch.recentTitle') }}</span>
                <button
                  type="button"
                  class="sb-nav-text-link"
                  @click="clearRecentSearches"
                >
                  {{ t('sidebarSearch.clearRecent') }}
                </button>
              </div>
              <div class="sb-nav-recent-chips">
                <button
                  v-for="item in recentSearches"
                  :key="item"
                  type="button"
                  class="sb-nav-recent-chip"
                  @click="applyRecentSearch(item)"
                >
                  {{ item }}
                </button>
              </div>
            </div>
          </div>
        </div>
      </template>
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
import { buildNavigationAnchor, useNavigationHistoryStore } from '@/store/navigationHistory'
import { activeEditorHost } from '@/editor/activeEditorHost'
import { isImeComposing } from '@/components/common/inputGuards'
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
import { useI18n } from 'vue-i18n'
import type { SearchResult } from './types'
import {
  loadLastSearchScope,
  loadRecentSearches,
  MAX_DISPLAY_MATCHES,
  pushRecentSearch,
  remapSearchResultsForPathChange,
  resolveDefaultSearchScope,
  saveLastSearchScope,
  saveRecentSearches,
  searchBufferText,
  toSearchMatchesFromCurrentDoc,
  truncateSearchResultsToMatchCap,
  type CurrentDocSearchResult,
  type PathRenameEvent,
  type SearchScope
} from './searchState'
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
const navStore = useNavigationHistoryStore()
const preferencesStore = usePreferencesStore()
const documentIntelligenceStore = useDocumentIntelligenceStore()

let searcherCancelCallback: (() => void) | null = null
const ripgrepDirectorySearcher = new RipgrepDirectorySearcher()
let searchTimer: ReturnType<typeof setTimeout> | null = null
let searchGeneration = 0
let previewTimer: ReturnType<typeof setTimeout> | null = null
let previewGeneration = 0
let pathSyncTimer: ReturnType<typeof setTimeout> | null = null

const searchRootRef = ref<HTMLElement | null>(null)
const resultListRef = ref<HTMLElement | null>(null)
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

const scannedFilesCount = ref(0)
const excludedCount = ref(0)
const hasInkivaIgnore = ref(false)
const folderTruncated = ref(false)
const searchCancelledPartial = ref(false)
const allGroupsExpanded = ref(true)
const pathSyncNoticeVisible = ref(false)
const recentSearches = ref<string[]>(loadRecentSearches())
const activeDocMatchIndex = ref(0)
const currentDocResult = ref<CurrentDocSearchResult>({ total: 0, truncated: false, matches: [] })

const { rightColumn, showSideBar } = storeToRefs(layoutStore)
const isSearchPanelActive = computed(
  () => showSideBar.value && rightColumn.value === 'search'
)
const { currentFile, tabs } = storeToRefs(editorStore)
const { projectTree } = storeToRefs(projectStore)
const hasOpenedFolder = computed(() => Boolean(projectTree.value?.pathname))

const searchScope = ref<SearchScope>(
  resolveDefaultSearchScope(Boolean(projectTree.value?.pathname), loadLastSearchScope())
)

const activeFolderName = computed(() => {
  if (projectTree.value?.name) return projectTree.value.name
  if (projectTree.value?.pathname) return window.path.basename(projectTree.value.pathname)
  return ''
})

const activeDocumentName = computed(() => {
  if (currentFile.value?.filename) return currentFile.value.filename
  if (currentFile.value?.pathname) return window.path.basename(currentFile.value.pathname)
  return t('sidebarSearch.untitledDoc')
})

const dynamicPlaceholder = computed(() =>
  searchScope.value === 'currentDocument'
    ? t('sidebarSearch.placeholderDoc', { name: activeDocumentName.value })
    : t('sidebarSearch.placeholderFolder', { name: activeFolderName.value || t('sidebarSearch.folderFallback') })
)

const idlePromptText = computed(() =>
  searchScope.value === 'currentDocument'
    ? t('sidebarSearch.idleDocPrompt', { name: activeDocumentName.value })
    : t('sidebarSearch.idleFolderPrompt', { name: activeFolderName.value || t('sidebarSearch.folderFallback') })
)

const currentDocErrorText = computed(() => {
  if (searchScope.value !== 'currentDocument' || !currentDocResult.value.regexError) return ''
  return t('sidebarSearch.invalidRegex')
})

const totalFolderMatches = computed(() =>
  searchResult.value.reduce((acc, item) => acc + item.matches.length, 0)
)

const activeResultGroups = computed<SearchResult[]>(() => {
  if (searchScope.value === 'currentDocument') {
    if (currentDocResult.value.matches.length === 0) return []
    const filePath = currentFile.value?.pathname || activeDocumentName.value
    return [
      {
        filePath,
        matches: toSearchMatchesFromCurrentDoc(currentDocResult.value.matches)
      }
    ]
  }
  return searchResult.value
})

const isResultsTruncated = computed(() =>
  searchScope.value === 'currentDocument'
    ? currentDocResult.value.truncated
    : folderTruncated.value
)

const showIgnoreBanner = computed(
  () => searchScope.value === 'currentFolder' && hasInkivaIgnore.value && excludedCount.value > 0
)

const activeFilterSummary = computed(() => {
  const scopeLabel =
    searchScope.value === 'currentDocument'
      ? t('sidebarSearch.scopeDocument')
      : t('sidebarSearch.scopeFolder')
  const flags: string[] = []
  if (isCaseSensitive.value) flags.push(t('sidebarSearch.caseSensitive'))
  if (isWholeWord.value) flags.push(t('sidebarSearch.wholeWord'))
  if (isRegexp.value) flags.push(t('sidebarSearch.useRegex'))
  const base =
    flags.length > 0
      ? t('sidebarSearch.noMatchScopeWithFlags', { scope: scopeLabel, flags: flags.join(' · ') })
      : t('sidebarSearch.noMatchScopeOnly', { scope: scopeLabel })
  if (searchScope.value === 'currentFolder' && hasInkivaIgnore.value && excludedCount.value > 0) {
    return `${base} · ${t('sidebarSearch.noMatchIgnoreHint')}`
  }
  return base
})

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
  return ''
})

const renderedSearchResult = computed(() => limitSearchResults(activeResultGroups.value))

const showNoFolderOpenedMessage = computed(() => {
  return searchScope.value === 'currentFolder' && !hasOpenedFolder.value
})

const showNoResultFoundMessage = computed(() => {
  if (showNoFolderOpenedMessage.value) return false
  if (!keyword.value.trim()) return false
  if (searchScope.value === 'currentDocument') {
    return currentDocResult.value.matches.length === 0 && !currentDocResult.value.regexError
  }
  return searchResult.value.length === 0 && searcherRunning.value === false && !searchCancelledPartial.value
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

const recordRecentQuery = (raw: string): void => {
  const trimmed = raw.trim()
  if (!trimmed) return
  recentSearches.value = pushRecentSearch(recentSearches.value, trimmed)
  saveRecentSearches(recentSearches.value)
}

const runCurrentDocumentSearch = (): void => {
  const text = currentFile.value?.markdown ?? ''
  if (!keyword.value.trim()) {
    currentDocResult.value = { total: 0, truncated: false, matches: [] }
    activeDocMatchIndex.value = 0
    showSearchResultTree.value = false
    return
  }
  const result = searchBufferText(text, keyword.value, {
    isCaseSensitive: isCaseSensitive.value,
    isWholeWord: isWholeWord.value,
    isRegexp: isRegexp.value,
    maxHits: MAX_DISPLAY_MATCHES
  })
  currentDocResult.value = result
  activeDocMatchIndex.value = 0
  showSearchResultTree.value = result.matches.length > 0
  searcherRunning.value = false
}

const performSearch = (generation: number): void => {
  searchTimer = null
  if (generation !== searchGeneration) return

  if (!keyword.value.trim()) {
    searcherRunning.value = false
    currentDocResult.value = { total: 0, truncated: false, matches: [] }
    return
  }

  recordRecentQuery(keyword.value)

  if (searchScope.value === 'currentDocument') {
    runCurrentDocumentSearch()
    return
  }

  const rootDirectoryPath = searchRootPath.value
  if (!rootDirectoryPath) {
    searcherRunning.value = false
    return
  }

  let canceled = false
  let matchTotal = 0
  const resultMap = new Map<string, SearchResult>()
  searcherRunning.value = true
  searchCancelledPartial.value = false
  scannedFilesCount.value = 0
  excludedCount.value = 0
  hasInkivaIgnore.value = false
  folderTruncated.value = false
  searchResult.value = []
  showSearchResultTree.value = false
  startShowSearchCancelAreaTimer()

  const syncPartialResults = (): void => {
    if (generation !== searchGeneration) return
    const capped = truncateSearchResultsToMatchCap(Array.from(resultMap.values()), MAX_DISPLAY_MATCHES)
    searchResult.value = capped.results
    if (capped.truncated) folderTruncated.value = true
    showSearchResultTree.value = searchResult.value.length > 0
  }

  const appendResult = (raw: unknown): void => {
    if (!raw || typeof raw !== 'object') return
    const result = raw as Partial<SearchResult>
    if (typeof result.filePath !== 'string' || !Array.isArray(result.matches)) return
    const remaining = MAX_DISPLAY_MATCHES - matchTotal
    if (remaining <= 0) {
      folderTruncated.value = true
      return
    }
    const slice = result.matches.length > remaining ? result.matches.slice(0, remaining) : result.matches
    if (result.matches.length > remaining) {
      folderTruncated.value = true
    }
    matchTotal += slice.length
    const existing = resultMap.get(result.filePath)
    if (existing) {
      existing.matches.push(...slice)
    } else {
      resultMap.set(result.filePath, {
        filePath: result.filePath,
        matches: [...slice]
      })
    }
    syncPartialResults()
  }

  const cancellable = ripgrepDirectorySearcher.search([rootDirectoryPath], keyword.value, {
    didMatch: (res: unknown) => {
      if (canceled || generation !== searchGeneration) return
      appendResult(res)
    },
    didProgressDetail: (detail) => {
      if (canceled || generation !== searchGeneration) return
      scannedFilesCount.value = detail.scannedFiles
      excludedCount.value = detail.excludedCount
      hasInkivaIgnore.value = detail.hasInkivaIgnore
      if (detail.truncated) folderTruncated.value = true
    },
    didDone: (detail) => {
      if (canceled || generation !== searchGeneration) return
      excludedCount.value = detail.excludedCount
      hasInkivaIgnore.value = detail.hasInkivaIgnore
      if (detail.truncated) folderTruncated.value = true
    },

    isCaseSensitive: isCaseSensitive.value,
    isWholeWord: isWholeWord.value,
    isRegexp: isRegexp.value,
    exclusions: searchExclusions.value,
    maxFileSize: searchMaxFileSize.value || undefined,
    includeHidden: searchIncludeHidden.value,
    noIgnore: searchNoIgnore.value,
    followSymlinks: searchFollowSymlinks.value,
    inclusions: window.fileUtils.MARKDOWN_INCLUSIONS,
    maxMatches: MAX_DISPLAY_MATCHES
  })

  cancellable
    .then(() => {
      if (canceled || generation !== searchGeneration) return
      syncPartialResults()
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
  searchCancelledPartial.value = false

  if (!keyword.value.trim()) {
    currentDocResult.value = { total: 0, truncated: false, matches: [] }
    activeDocMatchIndex.value = 0
    showSearchResultTree.value = false
    scheduleSearchResultDisposal()
    return
  }

  if (searchScope.value === 'currentDocument') {
    if (immediate) {
      performSearch(generation)
    } else {
      searchTimer = setTimeout(() => performSearch(generation), FOLDER_SEARCH_DEBOUNCE_MS)
    }
    return
  }

  if (!searchRootPath.value) {
    showSearchResultTree.value = false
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
  const hadPartial = searchResult.value.length > 0 || scannedFilesCount.value > 0
  cancelActiveSearch()
  if (hadPartial && searchScope.value === 'currentFolder') {
    searchCancelledPartial.value = true
    showSearchResultTree.value = searchResult.value.length > 0
  }
}

const setSearchScope = (scope: SearchScope): void => {
  if (searchScope.value === scope) return
  searchScope.value = scope
  if (hasOpenedFolder.value) {
    saveLastSearchScope(scope)
  }
  if (scope === 'currentDocument') {
    isReplaceExpanded.value = false
    clearBatchReplacePreview()
    cancelSearcher()
    searchCancelledPartial.value = false
  }
  if (keyword.value.trim()) {
    scheduleSearch(true)
  } else {
    showSearchResultTree.value = false
  }
}

const clearKeyword = (): void => {
  keyword.value = ''
  currentDocResult.value = { total: 0, truncated: false, matches: [] }
  activeDocMatchIndex.value = 0
  searchCancelledPartial.value = false
  scheduleSearch(true)
  nextTick(() => searchEl.value?.focus())
}

const clearSearchAndFilters = (): void => {
  isCaseSensitive.value = false
  isWholeWord.value = false
  isRegexp.value = false
  clearKeyword()
}

const switchToFolderAndSearch = (): void => {
  if (!hasOpenedFolder.value) return
  setSearchScope('currentFolder')
}

const toggleExpandAllGroups = (): void => {
  allGroupsExpanded.value = !allGroupsExpanded.value
}

const applyRecentSearch = (query: string): void => {
  keyword.value = query
  search()
}

const clearRecentSearches = (): void => {
  recentSearches.value = []
  saveRecentSearches([])
}

const openIgnoreRulesFile = (): void => {
  const root = projectTree.value?.pathname
  if (!root) return
  const ignorePath = window.path.join(root, '.inkivaignore')
  window.electron.ipcRenderer.send('mt::open-file', ignorePath, {})
}

const stepCurrentDocMatch = (delta: 1 | -1): void => {
  const matches = currentDocResult.value.matches
  if (matches.length === 0) return
  const nextIndex = (activeDocMatchIndex.value + delta + matches.length) % matches.length
  activeDocMatchIndex.value = nextIndex
  const match = matches[nextIndex]
  const file = currentFile.value
  if (!match || !file) return

  const sourceAnchor = buildNavigationAnchor(file, {
    headingSlug: editorStore.activeTocSlug ?? null
  })
  if (sourceAnchor) {
    navStore.recordJump(sourceAnchor, `${activeDocumentName.value} · ${match.line}`, {
      tabId: file.id,
      pathname: file.pathname ?? '',
      blockIndex: match.blockIndex,
      headingSlug: null,
      line: match.line
    })
  }

  file.cursor = {
    isCollapsed: match.chStart === match.chEnd,
    anchor: { line: match.lineIndex, ch: match.chStart },
    focus: { line: match.lineIndex, ch: match.chEnd }
  }
  const revealed = activeEditorHost.value?.surface?.revealBlock(match.blockIndex, {
    viewportOffset: 24
  })
  if (!revealed) {
    bus.emit('file-changed', {
      id: file.id,
      markdown: file.markdown,
      cursor: file.cursor,
      renderCursor: true,
      history: file.history
    })
  }
}

const getFocusableResultItems = (): HTMLElement[] => {
  const root = resultListRef.value
  if (!root) return []
  return Array.from(root.querySelectorAll<HTMLElement>('[role="button"][tabindex="0"]'))
}

const handleSearchInputKeydown = (event: KeyboardEvent): void => {
  if (isImeComposing(event)) return
  if (event.key === 'ArrowDown') {
    const items = getFocusableResultItems()
    if (items.length > 0) {
      event.preventDefault()
      items[0]?.focus()
    }
    return
  }
  if (event.key === 'Escape') {
    event.preventDefault()
    event.stopPropagation()
    if (keyword.value) {
      clearKeyword()
    } else {
      activeEditorHost.value?.focus?.()
      bus.emit('editor-focus')
    }
  }
}

const handlePanelKeydown = (event: KeyboardEvent): void => {
  if (isImeComposing(event)) return
  const target = event.target as HTMLElement | null
  if (!target || target === searchEl.value) return
  if (event.key === 'ArrowDown' || event.key === 'ArrowUp') {
    const items = getFocusableResultItems()
    const idx = items.indexOf(target)
    if (idx < 0) return
    event.preventDefault()
    const nextIdx = event.key === 'ArrowDown'
      ? Math.min(idx + 1, items.length - 1)
      : Math.max(idx - 1, -1)
    if (nextIdx === -1) {
      searchEl.value?.focus()
    } else {
      items[nextIdx]?.focus()
    }
    return
  }
  if (event.key === 'Escape') {
    event.preventDefault()
    event.stopPropagation()
    searchEl.value?.focus()
  }
}

const handleProjectPathRenamed = (payload: PathRenameEvent): void => {
  if (!searchResult.value.length) return
  const remapped = remapSearchResultsForPathChange(
    searchResult.value,
    payload,
    searchRootPath.value
  )
  if (!remapped.changed) return
  searchResult.value = remapped.results
  pathSyncNoticeVisible.value = true
  if (pathSyncTimer) clearTimeout(pathSyncTimer)
  pathSyncTimer = setTimeout(() => {
    pathSyncTimer = null
    pathSyncNoticeVisible.value = false
  }, 3000)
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
    searchScope.value = 'currentDocument'
  }
})

watch(
  () => currentFile.value?.markdown,
  () => {
    if (searchScope.value === 'currentDocument' && keyword.value.trim()) {
      runCurrentDocumentSearch()
    }
  }
)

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
  bus.on('project-path-renamed', handleProjectPathRenamed)
  if (keyword.value.length > 0 && searcherRunning.value === false) {
    search()
  }
})

onBeforeUnmount(() => {
  searchGeneration++
  clearSearchTimer()
  if (pathSyncTimer) {
    clearTimeout(pathSyncTimer)
    pathSyncTimer = null
  }
  cancelActiveSearch()
  clearBatchReplacePreview()
  bus.off('findInFolder', handleFindInFolder)
  cancelSearchResultDisposal()
  bus.off('project-tree-changed', handleProjectTreeChanged)
  bus.off('project-path-renamed', handleProjectPathRenamed)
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

.sb-nav-header-row {
  display: flex;
  flex-direction: column;
  gap: 8px;
}

.sb-nav-panel-title {
  font-size: 13px;
  font-weight: 600;
  color: var(--text-primary);
}

.sb-nav-segmented {
  display: grid;
  grid-template-columns: 1fr 1fr;
  gap: 2px;
  padding: 2px;
  border-radius: var(--radius-md);
  border: 1px solid var(--border-default);
  background: var(--surface-subtle);
}

.sb-nav-seg-btn {
  appearance: none;
  min-height: 26px;
  padding: 3px 8px;
  border: 1px solid transparent;
  border-radius: var(--radius-sm);
  background: transparent;
  color: var(--text-secondary);
  font-size: 12px;
  font-weight: 500;
  cursor: pointer;
  white-space: nowrap;
  overflow: hidden;
  text-overflow: ellipsis;
  transition: background-color var(--motion-fast), color var(--motion-fast), border-color var(--motion-fast);
}

.sb-nav-seg-btn:hover {
  color: var(--text-primary);
  background: var(--surface-hover);
}

.sb-nav-seg-btn.is-active {
  background: var(--surface-elevated);
  border-color: var(--border-focus);
  color: var(--color-accent-text);
  font-weight: 600;
}

.sb-nav-seg-btn:focus-visible,
.sb-nav-clear-btn:focus-visible,
.sb-nav-micro-arrow:focus-visible,
.sb-nav-inline-action:focus-visible,
.sb-nav-text-link:focus-visible,
.sb-nav-primary-btn:focus-visible,
.sb-nav-secondary-btn:focus-visible,
.sb-nav-recent-chip:focus-visible {
  outline: none;
  box-shadow: var(--focus-ring);
}

.sb-nav-clear-btn {
  appearance: none;
  width: 24px;
  height: 24px;
  flex: 0 0 24px;
  display: inline-flex;
  align-items: center;
  justify-content: center;
  border: 0;
  border-radius: var(--radius-sm);
  background: transparent;
  color: var(--icon-secondary);
  font-size: 15px;
  line-height: 1;
  cursor: pointer;
}

.sb-nav-clear-btn:hover {
  background: var(--surface-hover);
  color: var(--text-primary);
}

.sb-nav-sync-banner,
.sb-nav-progress-bar,
.sb-nav-partial-bar,
.sb-nav-ignore-bar,
.sb-nav-truncated-bar {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 8px;
  margin: 0 12px 6px;
  padding: 6px 10px;
  border-radius: var(--radius-md);
  border: 1px solid var(--border-subtle);
  background: var(--surface-subtle);
  color: var(--text-secondary);
  font-size: 11.5px;
  line-height: 1.4;
}

.sb-nav-sync-banner {
  background: var(--color-info-soft);
  color: var(--color-info-text);
}

.sb-nav-partial-bar,
.sb-nav-truncated-bar {
  background: var(--color-warning-soft);
  color: var(--color-warning-text);
}

.sb-nav-progress-text,
.sb-nav-ignore-text {
  min-width: 0;
  flex: 1;
}

.sb-nav-summary-bar {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 8px;
  padding: 2px 12px 6px;
  font-size: 12px;
  color: var(--text-secondary);
}

.sb-nav-summary-text {
  min-width: 0;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.sb-nav-summary-actions {
  display: inline-flex;
  align-items: center;
  gap: 4px;
  flex: 0 0 auto;
}

.sb-nav-micro-arrow {
  appearance: none;
  width: 24px;
  height: 24px;
  display: inline-flex;
  align-items: center;
  justify-content: center;
  border: 1px solid var(--border-subtle);
  border-radius: var(--radius-sm);
  background: var(--surface-editor);
  color: var(--text-primary);
  font-size: 12px;
  cursor: pointer;
}

.sb-nav-micro-arrow:hover {
  background: var(--surface-hover);
}

.sb-nav-inline-action,
.sb-nav-text-link {
  appearance: none;
  min-height: 24px;
  padding: 0 6px;
  border: 0;
  border-radius: var(--radius-sm);
  background: transparent;
  color: var(--color-accent-text);
  font-size: 11.5px;
  font-weight: 500;
  cursor: pointer;
  white-space: nowrap;
}

.sb-nav-inline-action:hover,
.sb-nav-text-link:hover {
  background: var(--color-accent-soft);
}

.sb-nav-empty-actions {
  display: flex;
  flex-wrap: wrap;
  justify-content: center;
  gap: 8px;
  margin-top: 4px;
}

.sb-nav-primary-btn,
.sb-nav-secondary-btn {
  appearance: none;
  min-height: 30px;
  padding: 0 12px;
  border-radius: var(--radius-md);
  font-size: 12px;
  font-weight: 500;
  cursor: pointer;
}

.sb-nav-primary-btn {
  border: 1px solid var(--color-accent-solid);
  background: var(--color-accent-solid);
  color: var(--text-on-accent);
}

.sb-nav-secondary-btn {
  border: 1px solid var(--border-default);
  background: var(--surface-editor);
  color: var(--text-primary);
}

.sb-nav-secondary-btn:hover {
  background: var(--surface-hover);
}

.sb-nav-recent-wrap {
  width: 100%;
  margin-top: 12px;
  text-align: left;
}

.sb-nav-recent-head {
  display: flex;
  align-items: center;
  justify-content: space-between;
  margin-bottom: 6px;
  font-size: 11.5px;
  font-weight: 600;
  color: var(--text-secondary);
}

.sb-nav-recent-chips {
  display: flex;
  flex-wrap: wrap;
  gap: 6px;
}

.sb-nav-recent-chip {
  appearance: none;
  min-height: 24px;
  max-width: 100%;
  padding: 2px 9px;
  border: 1px solid var(--border-default);
  border-radius: 999px;
  background: var(--surface-editor);
  color: var(--text-primary);
  font-size: 12px;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
  cursor: pointer;
}

.sb-nav-recent-chip:hover {
  background: var(--surface-hover);
}
</style>
