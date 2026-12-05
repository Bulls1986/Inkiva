<template>
  <div class="side-bar-search">
    <div class="search-wrapper">
      <input
        ref="searchEl"
        v-model="keyword"
        type="text"
        class="search-input"
        :placeholder="t('sideBar.search.searchInFolder')"
        :aria-label="t('sideBar.search.searchInFolder')"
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
  </div>
</template>

<script setup lang="ts">
import { ref, computed, watch, onMounted, onBeforeUnmount, nextTick } from 'vue'
import { useLayoutStore } from '@/store/layout'
import { useProjectStore } from '@/store/project'
import { useEditorStore } from '@/store/editor'
import { usePreferencesStore } from '@/store/preferences'
import { storeToRefs } from 'pinia'
import bus from '../../bus'
import log from 'electron-log'
import SearchResultItem from './searchResultItem.vue'
import RipgrepDirectorySearcher from '../../node/ripgrepSearcher'
import FindCaseIcon from '@/assets/icons/searchIcons/iconCase.svg'
import FindWordIcon from '@/assets/icons/searchIcons/iconWord.svg'
import FindRegexIcon from '@/assets/icons/searchIcons/iconRegex.svg'
import { VideoPause } from '@element-plus/icons-vue'
import { useI18n } from 'vue-i18n'
import type { SearchResult } from './types'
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

let searcherCancelCallback: (() => void) | null = null
const ripgrepDirectorySearcher = new RipgrepDirectorySearcher()
let searchTimer: ReturnType<typeof setTimeout> | null = null
let searchGeneration = 0

const keyword = ref('')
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
const { currentFile } = storeToRefs(editorStore)
const { projectTree } = storeToRefs(projectStore)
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

const search = (): void => {
  scheduleSearch(true)
}

const handleSearchInput = (): void => {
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
.search-wrapper {
  display: flex;
  margin: 16px 12px 12px;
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
  & > input {
    color: var(--text-primary);
    background: transparent;
    height: 100%;
    flex: 1;
    border: none;
    outline: none;
    padding: 0;
    font-size: 13px;
    width: auto;
    outline: none;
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
    color: #ffffff;
    border-color: transparent;
    box-shadow: none;
    transition:
      background-color var(--motion-fast),
      color var(--motion-fast);
  }
  & .no-data .el-button.is-text.is-has-bg:hover,
  & .no-data .el-button.is-text.is-has-bg:focus-visible {
    background-color: var(--color-accent-solid-hover);
    color: #ffffff;
  }
  & .no-data .el-button.is-text.is-has-bg:active {
    background-color: var(--color-accent-solid-active);
    color: #ffffff;
  }
}
</style>
