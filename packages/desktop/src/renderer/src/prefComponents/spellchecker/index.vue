<template>
  <div class="pref-spellchecker">
    <h4>{{ t('preferences.spellchecker.title') }}</h4>
    <compound>
      <template #head>
        <bool
          :description="t('preferences.spellchecker.enableSpellChecking')"
          :bool="spellcheckerEnabled"
          :notes="t('preferences.spellchecker.offlineDescription')"
          :on-change="handleSpellcheckerEnabled"
        />
      </template>
      <template #children>
        <bool
          :description="t('preferences.spellchecker.hideMarksForErrors')"
          :bool="spellcheckerNoUnderline"
          :disable="!spellcheckerEnabled"
          :on-change="(value) => onSelectChange('spellcheckerNoUnderline', value)"
        />
        <bool
          v-show="isOsx"
          :description="t('preferences.spellchecker.autoDetectLanguage')"
          :bool="true"
          :disable="true"
          :on-change="noop"
        />
      </template>
    </compound>

    <div
      v-if="isOsx && spellcheckerEnabled"
      class="spellchecker-info-box"
      data-testid="pref-spellchecker-macos-notice"
    >
      <div>{{ t('preferences.spellchecker.autoDetectDescription') }}</div>
      <div class="spellchecker-info-sub">
        {{ t('preferences.spellchecker.macSystemNote') }}
      </div>
    </div>

    <section
      v-if="!isOsx && spellcheckerEnabled"
      class="pref-spellchecker-languages"
      data-testid="pref-spellchecker-windows-langs"
    >
      <div class="pref-spellchecker-languages__header">
        <span>{{ t('preferences.spellchecker.multiLanguageTitle') }}</span>
        <span class="spellchecker-chip spellchecker-chip--info">
          {{ t('preferences.spellchecker.multiLanguageBadge') }}
        </span>
      </div>

      <div
        v-if="downloadErrorMessage"
        class="spellchecker-offline-alert"
        role="alert"
        data-testid="pref-spellchecker-download-error"
      >
        {{ downloadErrorMessage }}
      </div>

      <div class="pref-spellchecker-lang-grid">
        <label
          v-for="item in dictionaryOptions"
          :key="item.value"
          class="pref-spellchecker-lang-item"
          :data-testid="`pref-spellchecker-lang-${item.value}`"
        >
          <span class="pref-spellchecker-lang-left">
            <input
              type="checkbox"
              :checked="selectedLangSet.has(item.value)"
              :disabled="isLastSelectedLanguage(item.value)"
              @change="toggleSpellcheckerLanguage(item.value)"
            >
            <span>{{ item.label }}</span>
          </span>
          <span
            class="spellchecker-chip"
            :class="item.cached ? 'spellchecker-chip--ok' : 'spellchecker-chip--warn'"
          >
            {{
              item.cached
                ? t('statusBar.spellcheck.cachedBadge')
                : t('statusBar.spellcheck.downloadBadge')
            }}
          </span>
        </label>
      </div>

      <p class="spellchecker-info-box">
        {{ t('preferences.spellchecker.offlineNotice') }}
      </p>
    </section>

    <div v-if="!isOsx && spellcheckerEnabled">
      <h6 class="title">
        {{ t('preferences.spellchecker.customDictionary.title') }}
      </h6>
      <div class="description">
        {{ t('preferences.spellchecker.customDictionary.description') }}
      </div>
      <el-table
        :data="wordsInCustomDictionary"
        :empty-text="t('preferences.spellchecker.customDictionary.noWordsAvailable')"
        style="width: 100%"
      >
        <el-table-column
          prop="word"
          :label="t('preferences.spellchecker.customDictionary.word')"
        />

        <el-table-column
          fixed="right"
          :label="t('preferences.spellchecker.customDictionary.options')"
          width="90"
        >
          <template #default="scope">
            <el-button
              type="text"
              size="small"
              :title="t('preferences.spellchecker.customDictionary.delete')"
              @click="handleDeleteClick(scope.row)"
            >
              <Delete
                width="16"
                height="16"
              />
            </el-button>
          </template>
        </el-table-column>
      </el-table>
    </div>
  </div>
</template>

<script setup lang="ts">
import log from 'electron-log'
import { usePreferencesStore } from '@/store/preferences'
import type { PreferencesState } from '@/store/preferences'
import { ref, computed, onMounted, onBeforeUnmount } from 'vue'
import { storeToRefs } from 'pinia'
import Compound from '../common/compound/index.vue'
import Bool from '../common/bool/index.vue'
import { isOsx as checkIsOsx } from '@/util'
import { SpellChecker } from '@/spellchecker'
import { getLanguageName } from '@/spellchecker/languageMap'
import notice from '@/services/notification'
import { useI18n } from 'vue-i18n'
import { Delete } from '@element-plus/icons-vue'
import type { SpellcheckerDictionaryEventPayload } from '@shared/types/ipc'

interface CustomDictionaryWord {
  word: string
}

interface DictionaryOption {
  value: string
  label: string
  cached: boolean
}

const { t } = useI18n()
const isOsx = checkIsOsx
const availableCodes = ref<string[]>(['en-US'])
const cachedCodeSet = ref<Set<string>>(new Set())
const downloadErrorMessage = ref<string | null>(null)
const wordsInCustomDictionary = ref<CustomDictionaryWord[]>([])

const preferenceStore = usePreferencesStore()

const { spellcheckerEnabled, spellcheckerNoUnderline, spellcheckerLanguage, spellcheckerLanguages } =
  storeToRefs(preferenceStore)

const effectiveSelectedLanguages = computed<string[]>(() => {
  if (Array.isArray(spellcheckerLanguages.value) && spellcheckerLanguages.value.length > 0) {
    return spellcheckerLanguages.value
  }
  return spellcheckerLanguage.value ? [spellcheckerLanguage.value] : ['en-US']
})

const selectedLangSet = computed(() => new Set(effectiveSelectedLanguages.value))

const dictionaryOptions = computed<DictionaryOption[]>(() => {
  const merged = new Set<string>(availableCodes.value)
  for (const code of effectiveSelectedLanguages.value) {
    merged.add(code)
  }
  return [...merged]
    .filter((code) => !/^(?:zh|ja|ko)(?:-|$)/i.test(code))
    .map((code) => ({
      value: code,
      label: getLanguageName(code) ?? code,
      cached: cachedCodeSet.value.has(code.toLowerCase())
    }))
})

const isLastSelectedLanguage = (code: string): boolean =>
  selectedLangSet.value.has(code) && effectiveSelectedLanguages.value.length <= 1

let disposeDictionaryListener: (() => void) | null = null

onMounted(async () => {
  if (isOsx) {
    return
  }

  try {
    const status = await SpellChecker.getDictionaryStatus()
    if (status.availableLanguages.length > 0) {
      availableCodes.value = status.availableLanguages
    }
    cachedCodeSet.value = new Set(status.cachedLanguages.map((code) => code.toLowerCase()))
  } catch {
    const dictionaries = await SpellChecker.getAvailableDictionaries()
    if (dictionaries.length > 0) {
      availableCodes.value = dictionaries
    }
  }

  disposeDictionaryListener = window.electron.ipcRenderer.on(
    'mt::spellchecker-dictionary-event',
    (_event, payload: SpellcheckerDictionaryEventPayload) => {
      if (payload.type === 'download-success') {
        cachedCodeSet.value = new Set([...cachedCodeSet.value, payload.languageCode.toLowerCase()])
        downloadErrorMessage.value = null
      } else if (payload.type === 'download-failure') {
        downloadErrorMessage.value = t('statusBar.spellcheck.downloadFailed', {
          lang: getLanguageName(payload.languageCode) ?? payload.languageCode
        })
        if (Array.isArray(payload.revertedTo) && payload.revertedTo.length > 0) {
          preferenceStore.SET_SINGLE_PREFERENCE({
            type: 'spellcheckerLanguages',
            value: payload.revertedTo
          }).catch(() => {})
        }
      }
    }
  )

  window.electron.ipcRenderer
    .invoke('mt::spellchecker-get-custom-dictionary-words')
    .then((words) => {
      wordsInCustomDictionary.value = words.map((word) => {
        return { word }
      })
    })
})

onBeforeUnmount(() => {
  disposeDictionaryListener?.()
  disposeDictionaryListener = null
})

const toggleSpellcheckerLanguage = async (languageCode: string): Promise<void> => {
  const current = [...effectiveSelectedLanguages.value]
  const next = selectedLangSet.value.has(languageCode)
    ? current.filter((item) => item !== languageCode)
    : [...current, languageCode]
  if (next.length === 0) return

  downloadErrorMessage.value = null
  await preferenceStore.SET_SINGLE_PREFERENCE({
    type: 'spellcheckerLanguages',
    value: next
  })
}

const handleSpellcheckerEnabled = (isEnabled: boolean): void => {
  onSelectChange('spellcheckerEnabled', isEnabled)
}

const onSelectChange = (type: keyof PreferencesState, value: unknown) =>
  preferenceStore.SET_SINGLE_PREFERENCE({ type, value })

// No-op handler for the disabled "auto-detect language" toggle. The control
// is permanently disabled, so the callback is never invoked, but the typed
// bool component requires `onChange` to be present.
const noop = (): void => {}

const handleDeleteClick = (selectedItem: CustomDictionaryWord): void => {
  if (selectedItem && typeof selectedItem.word === 'string') {
    window.electron.ipcRenderer
      .invoke('mt::spellchecker-remove-word', selectedItem.word)
      .then((result) => {
        // The IPC contract types `ret` as void, but the main handler returns
        // a boolean indicating success. Coerce to boolean for the branch.
        const success = result as unknown as boolean
        if (success) {
          wordsInCustomDictionary.value = wordsInCustomDictionary.value.filter(
            (item) => item.word !== selectedItem.word
          )
        } else {
          notice.notify({
            title: t('spellchecker.failedToRemoveWord'),
            type: 'error',
            message: t('spellchecker.unexpectedError')
          })
        }
      })
      .catch((error) => log.error(error))
  }
}
</script>

<style scoped>
.pref-spellchecker {
  & div.description {
    margin-top: 10px;
    margin-bottom: 2px;
    color: var(--text-secondary);
    font-size: 14px;
  }
}

.pref-spellchecker-languages {
  margin-top: 16px;
  padding: 12px 14px;
  border-radius: 8px;
  border: 1px solid var(--border-subtle);
  background: var(--surface-chrome);
  display: flex;
  flex-direction: column;
  gap: 10px;
}

.pref-spellchecker-languages__header {
  display: flex;
  align-items: center;
  justify-content: space-between;
  font-size: 13px;
  font-weight: 600;
  color: var(--text-primary);
}

.pref-spellchecker-lang-grid {
  display: grid;
  grid-template-columns: repeat(auto-fill, minmax(220px, 1fr));
  gap: 6px 12px;
  max-height: 220px;
  overflow-y: auto;
}

.pref-spellchecker-lang-item {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 8px;
  padding: 5px 8px;
  border-radius: 6px;
  background: var(--surface-editor);
  border: 1px solid var(--border-subtle);
  font-size: 12.5px;
  color: var(--text-primary);
  cursor: pointer;
}

.pref-spellchecker-lang-left {
  display: inline-flex;
  align-items: center;
  gap: 7px;
  min-width: 0;
}

.pref-spellchecker-lang-left input[type='checkbox'] {
  accent-color: var(--color-accent-solid);
}

.spellchecker-chip {
  font-size: 11px;
  font-weight: 600;
  padding: 2px 7px;
  border-radius: 4px;
  flex-shrink: 0;
}

.spellchecker-chip--info {
  background: var(--color-accent-soft);
  color: var(--color-accent-text);
}

.spellchecker-chip--ok {
  background: var(--color-success-soft);
  color: var(--color-success-text);
}

.spellchecker-chip--warn {
  background: var(--color-warning-soft);
  color: var(--color-warning-text);
}

.spellchecker-offline-alert {
  padding: 8px 10px;
  border-radius: 6px;
  background: var(--color-warning-soft);
  color: var(--color-warning-text);
  font-size: 12.5px;
}

.spellchecker-info-box {
  margin: 0;
  padding: 9px 11px;
  border-radius: 6px;
  background: var(--surface-editor);
  border: 1px solid var(--border-subtle);
  color: var(--text-secondary);
  font-size: 12.5px;
  line-height: 1.5;
}

.spellchecker-info-sub {
  margin-top: 4px;
  color: var(--text-tertiary);
}
.el-table,
.el-table__expanded-cell {
  background: var(--surface-editor);
}
.el-table button {
  padding: 1px 2px;
  margin: 5px 10px;
  color: var(--color-accent);
  background: none;
  border: none;
}
.el-table button:hover,
.el-table button:active {
  opacity: 0.9;
  background: none;
  border: none;
}
</style>
<style>
.pref-spellchecker .el-table table {
  margin: 0;
  border: none;
}
.pref-spellchecker .el-table th,
.pref-spellchecker .el-table tr {
  background: var(--surface-editor);
}
/* Element Plus colours table cells with its own grey --el-text-color-regular,
   which the app never themes, so the custom-dictionary words rendered as
   low-contrast grey on every theme. Use the theme's editor text colour. */
.pref-spellchecker .el-table,
.pref-spellchecker .el-table th.el-table__cell,
.pref-spellchecker .el-table td.el-table__cell {
  color: var(--text-secondary);
}
.pref-spellchecker .el-table th.el-table__cell.is-leaf,
.pref-spellchecker .el-table th,
.pref-spellchecker .el-table td {
  border: none;
}
.pref-spellchecker .el-table th.el-table__cell.is-leaf:last-child,
.pref-spellchecker .el-table th:last-child,
.pref-spellchecker .el-table td:last-child {
  border-right: 1px solid var(--border-subtle);
}
.pref-spellchecker .el-table--border::after,
.pref-spellchecker .el-table--group::after,
.pref-spellchecker .el-table::before,
.pref-spellchecker .el-table__fixed-right::before,
.pref-spellchecker .el-table__fixed::before {
  background: var(--border-subtle);
}
/* Theme Element Plus's table colour variables so the active theme is honoured
   instead of EP's light defaults: the hovered row (--el-fill-color-light, a
   near-white bar that hides the text) and the header background
   (--el-fill-color-blank / white, which left the fixed "Options" column header
   a white block on dark themes). */
.pref-spellchecker .el-table {
  --el-table-row-hover-bg-color: var(--surface-selected);
  --el-table-header-bg-color: var(--surface-editor);
}
.pref-spellchecker .el-table .el-table__cell {
  padding: 2px 0;
  margin: 4px 6px;
}

.pref-spellchecker li.el-select-dropdown__item {
  color: var(--text-secondary);
  height: 30px;
}
.pref-spellchecker li.el-select-dropdown__item.hover,
li.el-select-dropdown__item:hover {
  background: var(--surface-hover);
}
.pref-spellchecker div.el-select-dropdown {
  background: var(--surface-elevated);
  border-color: var(--border-subtle);
  & .popper__arrow {
    display: none;
  }
}
.pref-spellchecker input.el-input__inner {
  height: 30px;
  background: transparent;
  color: var(--text-primary);
  border-color: var(--border-default);
}
.pref-spellchecker .el-input__icon,
.pref-spellchecker .el-input__inner {
  line-height: 30px;
}
</style>
