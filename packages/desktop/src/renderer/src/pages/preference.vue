<template>
  <div class="pref-container">
    <title-bar v-if="showCustomTitleBar" />
    <side-bar />
    <div
      class="pref-content"
      :class="{ frameless: titleBarStyle === 'custom' || isOsx }"
    >
      <div
        v-if="!showCustomTitleBar"
        class="title-bar"
      />
      <div
        v-if="showPageSearch"
        class="pref-page-search"
      >
        <el-input
          v-model="pageSearchQuery"
          clearable
          :placeholder="t('preferences.search.filterPagePlaceholder')"
          data-testid="pref-page-search-input"
        >
          <template #prefix>
            <Search
              width="15"
              height="15"
            />
          </template>
        </el-input>
      </div>
      <router-view class="pref-setting" />
      <div
        v-if="showPageSearch && pageSearchQuery.trim() && noPageMatches"
        class="pref-page-search-empty"
        data-testid="pref-page-search-empty"
      >
        <span>{{ t('preferences.search.noMatches') }}</span>
        <el-button
          size="small"
          text
          type="primary"
          data-testid="pref-page-search-clear"
          @click="pageSearchQuery = ''"
        >
          {{ t('preferences.search.clearSearch') }}
        </el-button>
      </div>
    </div>
  </div>
</template>

<script setup lang="ts">
import { computed, ref, watch, onMounted, nextTick } from 'vue'
import { useRoute } from 'vue-router'
import { useI18n } from 'vue-i18n'
import { Search } from '@element-plus/icons-vue'
import { usePreferencesStore } from '@/store/preferences'
import { storeToRefs } from 'pinia'
import TitleBar from '@/prefComponents/common/titlebar.vue'
import SideBar from '@/prefComponents/sideBar/index.vue'
import { getTranslatedSearchContent } from '@/prefComponents/sideBar/config'
import { matchesPreferenceQuery } from '@/prefComponents/common/filterPreferences'
import { addThemeStyle } from '@/util/theme'
import { DEFAULT_STYLE } from '@/config'
import { isOsx } from '@/util'

const { t } = useI18n()
const route = useRoute()

// Store
const preferencesStore = usePreferencesStore()
const pageSearchQuery = ref('')
const noPageMatches = ref(false)
const showPageSearch = computed(() => route.name !== 'keybindings')

const applyPageFilter = async (): Promise<void> => {
  await nextTick()
  const root = document.querySelector<HTMLElement>('.pref-setting')
  if (!root) return

  const query = pageSearchQuery.value.trim()
  const compounds = Array.from(root.querySelectorAll<HTMLElement>('.compound'))
  if (!query) {
    noPageMatches.value = false
    for (const compound of compounds) {
      compound.style.display = ''
      for (const item of Array.from(compound.querySelectorAll<HTMLElement>('.contents > *'))) {
        item.style.display = ''
      }
    }
    return
  }

  const translatedEntries = getTranslatedSearchContent()
  let visibleCompounds = 0
  for (const compound of compounds) {
    const headText = compound.querySelector<HTMLElement>('.title-container, .title')?.textContent ?? ''
    const children = Array.from(compound.querySelectorAll<HTMLElement>('.contents > *'))
    let visibleChildren = 0
    for (const child of children) {
      const text = `${headText} ${child.textContent ?? ''}`
      const matchedEntry = translatedEntries.find(
        (entry) => entry.preference && text.toLowerCase().includes(entry.preference.toLowerCase())
      )
      const matched = matchesPreferenceQuery(
        {
          text,
          englishText: matchedEntry
            ? `${matchedEntry.categoryEn} ${matchedEntry.preferenceEn}`
            : undefined
        },
        query
      )
      child.style.display = matched ? '' : 'none'
      if (matched) visibleChildren += 1
    }
    compound.style.display = visibleChildren > 0 ? '' : 'none'
    if (visibleChildren > 0) visibleCompounds += 1
  }
  noPageMatches.value = visibleCompounds === 0
}

watch(pageSearchQuery, () => {
  applyPageFilter().catch(() => {})
})

watch(
  () => route.path,
  () => {
    pageSearchQuery.value = ''
    noPageMatches.value = false
  }
)

// Computed properties
const { theme, titleBarStyle } = storeToRefs(preferencesStore)

const showCustomTitleBar = computed<boolean>(() => {
  // Always show the custom title bar on macOS to provide a close button
  if (isOsx) {
    return true
  }
  return titleBarStyle.value === 'custom'
})

// Watchers
watch(theme, (newValue, oldValue) => {
  if (newValue !== oldValue) {
    addThemeStyle(newValue)
  }
})

// Lifecycle
onMounted(() => {
  nextTick(() => {
    const state = window.inkiva?.initialState ?? DEFAULT_STYLE
    addThemeStyle(state.theme ?? DEFAULT_STYLE.theme)

    preferencesStore.ASK_FOR_USER_PREFERENCE()
  })
})
</script>

<style>
.pref-container {
  --prefSideBarWidth: 220px;

  width: 100vw;
  height: 100vh;
  max-width: 100vw;
  max-height: 100vh;
  position: fixed;
  top: 0;
  left: 0;
  display: flex;
  color: var(--text-primary);
  background: var(--surface-editor);
  transition: background-color var(--motion-slow), color var(--motion-normal);

  & h1,
  & h2,
  & h3,
  & h4,
  & h5,
  & h6 {
    color: var(--text-primary);
    font-weight: 500;
    line-height: 1.4;
  }

  & h4 {
    margin: 0;
    font-size: var(--font-size-section);
  }

  & h5 {
    font-size: var(--font-size-ui);
  }

  & h6 {
    font-size: var(--font-size-ui);
  }

  & .notes {
    display: block;
    margin: 8px 0 0;
    font-style: normal;
    font-size: var(--font-size-shortcut);
    line-height: 1.5;
    color: var(--text-tertiary);
  }

  & .pref-content {
    position: relative;
    flex: 1;
    display: flex;
    flex-direction: column;
    max-width: calc(100vw - var(--prefSideBarWidth));
    & .title-bar {
      width: 100%;
      height: var(--titleBarHeight);
      position: fixed;
      top: 0;
      right: 0;
      -webkit-app-region: drag;
    }
    & .pref-setting {
      padding: 48px 48px;
      padding-top: var(--titleBarHeight);
      flex: 1;
      height: calc(100vh - var(--titleBarHeight));
      overflow: auto;
      color: var(--text-primary);
      background: var(--surface-editor);
    }
    & span,
    & div,
    & h1,
    & h2,
    & h3,
    & h4,
    & h5,
    & h6 {
      user-select: none;
    }
  }
  & .pref-content.frameless .pref-setting {
    /* Move the scrollbar below the titlebar */
    margin-top: var(--titleBarHeight);
    padding-top: 0;
  }

  & .pref-page-search {
    padding: 12px 48px 0;
    background: var(--surface-editor);
    & .el-input {
      max-width: 420px;
    }
  }

  & .pref-content.frameless .pref-page-search {
    margin-top: var(--titleBarHeight);
  }

  & .pref-content.frameless .pref-page-search + .pref-setting {
    margin-top: 0;
    padding-top: 16px;
  }

  & .pref-page-search-empty {
    display: flex;
    flex-direction: column;
    align-items: center;
    gap: 8px;
    padding: 24px 48px;
    color: var(--text-tertiary);
    font-size: var(--font-size-ui);
    text-align: center;
  }

  & .pref-search-target {
    border-radius: var(--radius-md);
    outline: none;
    box-shadow: 0 0 0 2px var(--border-focus);
    transition: box-shadow var(--motion-normal);
  }

  & .pref-setting > h4 {
    margin: 0 0 var(--space-6);
    color: var(--text-primary);
    font-size: var(--font-size-title);
    font-weight: var(--font-weight-emphasis);
    line-height: 1.4;
  }
}
</style>
