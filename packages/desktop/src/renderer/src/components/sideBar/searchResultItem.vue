<template>
  <div
    class="search-result-item sb-nav-result-group"
    :class="{ active: active }"
  >
    <div
      class="search-result sb-nav-result-header"
      :title="searchResult.filePath"
      role="button"
      tabindex="0"
      :aria-label="searchResult.filePath"
      :aria-expanded="showSearchMatches"
      @click.stop="toggleSearchMatches()"
      @keydown="handleSearchResultKeydown"
    >
      <span
        class="sb-nav-chevron-box"
        aria-hidden="true"
      >
        <el-icon
          class="icon-arrow"
          :class="{ fold: !showSearchMatches }"
          :size="12"
        >
          <ArrowRight />
        </el-icon>
      </span>
      <div class="file-info">
        <div class="title">
          <span class="filename">
            <span class="name sb-nav-filename">{{ filename }}</span><span class="extension">{{ extension }}</span>
          </span>
          <span class="match-count sb-nav-count-badge">{{ matchCount }}</span>
        </div>
        <div
          v-if="relativeDirDisplay"
          class="folder-path sb-nav-rel-path"
          :title="relativeDirFull"
        >
          <span>{{ relativeDirDisplay }}</span>
        </div>
      </div>
    </div>
    <div
      v-if="showSearchMatches"
      class="matches"
    >
      <ul>
        <li
          v-for="(searchMatch, index) of getMatches"
          :key="index"
          class="text-overflow sb-nav-match-row"
          :class="{ 'is-selected': activeMatchIndex === index }"
          :title="searchMatch.lineText"
          role="button"
          tabindex="0"
          :aria-selected="activeMatchIndex === index ? 'true' : undefined"
          data-testid="search-match-row"
          @click="handleSearchResultClick(searchMatch)"
          @keydown="handleSearchMatchKeydown($event, searchMatch)"
        >
          <span class="sb-nav-line-num">{{ searchMatch.range[0][0] + 1 }}</span>
          <span class="sb-nav-snippet">
            <span>{{
              ellipsisText(searchMatch.lineText.substring(0, searchMatch.range[0][1]))
            }}</span><span class="highlight sb-nav-mark">{{
              searchMatch.lineText.substring(searchMatch.range[0][1], searchMatch.range[1][1])
            }}</span><span>{{ searchMatch.lineText.substring(searchMatch.range[1][1]) }}</span>
          </span>
        </li>
      </ul>
      <div v-if="!allMatchesShown">
        <button
          type="button"
          class="button tiny sb-nav-show-more"
          @click="handleShowMoreMatches"
        >
          {{ t('sideBar.search.showMoreMatches') }}
        </button>
      </div>
    </div>
  </div>
</template>

<script setup lang="ts">
import { ref, computed, watch } from 'vue'
import { useEditorStore } from '@/store/editor'
import { buildNavigationAnchor, useNavigationHistoryStore } from '@/store/navigationHistory'
import { activeEditorHost } from '@/editor/activeEditorHost'
import { isImeComposing } from '@/components/common/inputGuards'
import { formatRelativeSearchPath, middleTruncatePath } from './searchState'
import { storeToRefs } from 'pinia'
import bus from '../../bus'
import { useI18n } from 'vue-i18n'
import { ArrowRight } from '@element-plus/icons-vue'
import type { SearchResult, SearchMatch } from './types'

const { t } = useI18n()

const props = withDefaults(
  defineProps<{
    searchResult: SearchResult
    rootPath?: string
    allExpanded?: boolean | null
    activeMatchIndex?: number | null
    active?: boolean
  }>(),
  {
    rootPath: '',
    allExpanded: null,
    activeMatchIndex: null,
    active: false
  }
)

const editorStore = useEditorStore()
const navStore = useNavigationHistoryStore()

const showSearchMatches = ref(props.searchResult.matches.length <= 20)
const allMatchesShown = ref(props.searchResult.matches.length <= 10)
const shownMatches = ref(10)

watch(
  () => props.allExpanded,
  (val) => {
    if (typeof val === 'boolean') {
      showSearchMatches.value = val
    }
  }
)

const { tabs, currentFile } = storeToRefs(editorStore)

const getMatches = computed<SearchMatch[]>(() => {
  if (props.searchResult.matches.length === 0 || allMatchesShown.value) {
    return props.searchResult.matches
  }
  return props.searchResult.matches.slice(0, shownMatches.value)
})

const filename = computed<string>(() => {
  return window.path.basename(
    props.searchResult.filePath,
    window.path.extname(props.searchResult.filePath)
  )
})

const matchCount = computed<number>(() => {
  return props.searchResult.matches.length
})

const extension = computed<string>(() => {
  return window.path.extname(props.searchResult.filePath)
})

const relativeDirFull = computed<string>(() =>
  props.rootPath ? formatRelativeSearchPath(props.searchResult.filePath, props.rootPath) : ''
)

const relativeDirDisplay = computed<string>(() =>
  relativeDirFull.value ? middleTruncatePath(relativeDirFull.value, 32) : ''
)

const toggleSearchMatches = (): void => {
  showSearchMatches.value = !showSearchMatches.value
}

const handleSearchResultKeydown = (event: KeyboardEvent): void => {
  if (isImeComposing(event)) return
  if (event.target !== event.currentTarget) return
  if (event.key === 'ArrowLeft' && showSearchMatches.value) {
    event.preventDefault()
    showSearchMatches.value = false
    return
  }
  if (event.key === 'ArrowRight' && !showSearchMatches.value) {
    event.preventDefault()
    showSearchMatches.value = true
    return
  }
  if (event.key !== 'Enter' && event.key !== ' ') return
  event.preventDefault()
  toggleSearchMatches()
}

const handleSearchMatchKeydown = (event: KeyboardEvent, searchMatch: SearchMatch): void => {
  if (isImeComposing(event)) return
  if (event.target !== event.currentTarget) return
  if (event.key !== 'Enter' && event.key !== ' ') return
  event.preventDefault()
  handleSearchResultClick(searchMatch)
}

const handleShowMoreMatches = (event: MouseEvent): void => {
  shownMatches.value += 15
  if (event.ctrlKey || event.metaKey || shownMatches.value >= props.searchResult.matches.length) {
    allMatchesShown.value = true
  }
}

const ellipsisText = (text: string): string => {
  const len = text.length
  const MAX_PRETEXT_LEN = 10
  return len > MAX_PRETEXT_LEN ? `...${text.substring(len - MAX_PRETEXT_LEN)}` : text
}

const handleSearchResultClick = (searchMatch: SearchMatch): void => {
  const { range } = searchMatch
  const { filePath } = props.searchResult
  const targetLine = range[0][0] + 1
  const targetLabel = `${filename.value}${extension.value} · ${targetLine}`

  const sourceAnchor = buildNavigationAnchor(currentFile.value, {
    headingSlug: editorStore.activeTocSlug ?? null
  })
  const openedTab = tabs.value.find((file) =>
    window.fileUtils.isSamePathSync(file.pathname, filePath)
  )
  const cursor = {
    isCollapsed: range[0][0] === range[1][0] && range[0][1] === range[1][1],
    anchor: {
      line: range[0][0],
      ch: range[0][1]
    },
    focus: {
      line: range[1][0],
      ch: range[1][1]
    }
  }

  if (sourceAnchor) {
    navStore.recordJump(sourceAnchor, targetLabel, {
      tabId: openedTab?.id ?? '',
      pathname: filePath,
      blockIndex: range[0][0],
      headingSlug: null,
      line: targetLine
    })
  }

  if (openedTab) {
    openedTab.cursor = cursor
    if (currentFile.value !== openedTab) {
      editorStore.UPDATE_CURRENT_FILE(openedTab)
    } else {
      const revealed = activeEditorHost.value?.surface?.revealBlock(range[0][0], {
        viewportOffset: 24
      })
      if (!revealed) {
        const { id, markdown, history } = currentFile.value
        bus.emit('file-changed', {
          id,
          markdown,
          cursor: currentFile.value.cursor,
          renderCursor: true,
          history
        })
      }
    }
  } else {
    window.electron.ipcRenderer.send('mt::open-file', filePath, {
      cursor
    })
  }
}
</script>

<style scoped>
.search-result-item {
  position: relative;
  user-select: none;
  padding: 0 10px 8px 10px;
  margin-inline: 6px;
  border-radius: var(--radius-sm);
  color: var(--text-secondary);
  font-size: 14px;
}
.search-result-item > .search-result {
  display: flex;
  align-items: center;
  border-radius: var(--radius-sm);
}

.search-result-item > .search-result:focus-visible {
  outline: none;
  box-shadow: var(--focus-ring);
}
.search-result-item > .search-result > svg:first-child {
  margin-right: 3px;
}
.search-result-item > .search-result > .file-info {
  flex: 1;
  overflow: hidden;
}
.search-result-item .title .filename {
  font-size: 12px;
  text-overflow: ellipsis;
  overflow: hidden;
  white-space: nowrap;
  padding-right: 8px;
}
.search-result-item .matches ul {
  padding-left: 0;
  list-style-type: none;
}
.search-result-item .matches ul li {
  position: relative;
  display: flex;
  align-items: baseline;
  gap: 6px;
  min-height: 24px;
  padding: 2px 8px 2px 14px;
  cursor: pointer;
  border-radius: var(--radius-sm);
  font-size: 12.5px;
}

.search-result-item .matches ul li:focus-visible {
  outline: none;
  box-shadow: var(--focus-ring);
}
.search-result-item .matches ul li .highlight {
  background: var(--color-warning-soft);
  color: var(--text-primary);
  font-weight: 600;
  line-height: 1.35;
  padding: 0 2px;
  border-radius: 3px;
}
.search-result-item .matches ul li:hover {
  background: var(--surface-hover);
}
.search-result-item .matches ul li.is-selected {
  background: var(--color-accent-selected);
  color: var(--text-primary);
}
.search-result-item .matches ul li.is-selected::before {
  content: '';
  position: absolute;
  left: 0;
  top: 3px;
  bottom: 3px;
  width: 3px;
  border-radius: 2px;
  background: var(--color-accent);
}
.search-result-item .matches ul li span {
  font-size: 12.5px;
  white-space: pre;
}
.sb-nav-chevron-box {
  width: 24px;
  height: 24px;
  flex: 0 0 24px;
  display: inline-flex;
  align-items: center;
  justify-content: center;
}
.sb-nav-filename {
  font-weight: 600;
  color: var(--text-primary);
}
.sb-nav-rel-path {
  font-size: 11px;
  color: var(--text-secondary);
  margin-top: 1px;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}
.sb-nav-line-num {
  flex: 0 0 auto;
  min-width: 24px;
  text-align: right;
  font-family: var(--font-family-mono);
  font-size: 11px !important;
  color: var(--text-secondary);
  font-variant-numeric: tabular-nums;
}
.sb-nav-snippet {
  flex: 1;
  min-width: 0;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}
.sb-nav-count-badge {
  font-variant-numeric: tabular-nums;
}
.sb-nav-show-more {
  min-height: 24px;
  padding: 2px 8px;
  cursor: pointer;
  color: var(--color-accent-text);
}
.search-result-item .matches .button {
  width: 130px;
  margin: 0 auto;
  text-align: center;
}

.search-result-item .matches button.button {
  appearance: none;
  border: 0;
  font: inherit;
}
.search-result-item.active {
  font-weight: 600;
}
.search-result-item.active .title {
  color: var(--text-primary);
}
.search-result-item.active {
  background: var(--color-accent-soft);
}
.title {
  display: flex;
  align-items: center;
  color: var(--text-secondary);
}
.title .filename {
  flex: 1;
}
.title .filename .extension {
  color: var(--text-tertiary);
  font-size: 12px;
}
.title .match-count {
  display: inline-block;
  font-size: 10px;
  line-height: 16px;
  text-align: center;
  min-width: 16px;
  height: 16px;
  padding: 0 5px;
  border-radius: var(--radius-sm);
  flex-shrink: 0;
  background: var(--surface-hover);
  color: var(--text-secondary);
}

.folder-path {
  font-size: 12px;
}

.folder-path > span,
.matches {
  width: 100%;
  margin-top: 5px;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
  color: var(--text-tertiary);
}

.icon-arrow {
  transition: transform var(--motion-normal);
  transform: rotate(90deg);
  color: var(--icon-secondary);
  cursor: pointer;
}
.icon-arrow.fold {
  transform: rotate(0);
}
</style>
