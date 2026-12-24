<template>
  <div class="pref-general">
    <h4>{{ t('preferences.general.title') }}</h4>
    <compound>
      <template #head>
        <h6 class="title">
          {{ t('preferences.general.autoSave.title') }}
        </h6>
      </template>
      <template #children>
        <bool
          :description="t('preferences.general.autoSave.description')"
          :bool="autoSave"
          :on-change="(value) => onSelectChange('autoSave', value)"
        />
        <range
          :description="t('preferences.general.autoSave.delayDescription')"
          :value="autoSaveDelay"
          :min="1000"
          :max="10000"
          unit="ms"
          :step="100"
          :on-change="(value) => onSelectChange('autoSaveDelay', value)"
        />
        <p class="autosave-protection-note">
          {{ t('preferences.general.autoSave.protectionNote') }}
        </p>
        <bool
          :description="t('preferences.general.autoSave.autoReloadOnExternalChange')"
          :notes="t('preferences.general.autoSave.autoReloadOnExternalChangeNotes')"
          :bool="autoReloadOnExternalChange"
          :on-change="(value) => onSelectChange('autoReloadOnExternalChange', value)"
        />
        <bool
          :description="t('preferences.general.autoSave.openFilesReadOnlyByDefault')"
          :notes="t('preferences.general.autoSave.openFilesReadOnlyByDefaultNotes')"
          :bool="openFilesReadOnlyByDefault"
          :on-change="(value) => onSelectChange('openFilesReadOnlyByDefault', value)"
        />
        <bool
          :description="t('preferences.general.autoSave.hotExitEnabled')"
          :notes="t('preferences.general.autoSave.hotExitEnabledNotes')"
          :bool="hotExitEnabled"
          data-testid="pref-hot-exit-toggle"
          :on-change="(value) => onSelectChange('hotExitEnabled', value)"
        />
        <div
          v-if="hotExitEnabled"
          class="hot-exit-scratch-row"
        >
          <div class="hot-exit-scratch-label">
            <span>{{ t('preferences.general.autoSave.hotExitScratchDirectory') }}</span>
            <p class="autosave-protection-note">
              {{ t('preferences.general.autoSave.hotExitScratchDirectoryNotes') }}
            </p>
          </div>
          <div class="hot-exit-scratch-controls">
            <span
              class="hot-exit-scratch-path"
              data-testid="pref-hot-exit-scratch-dir"
            >
              {{ hotExitScratchDirectory || t('preferences.general.autoSave.hotExitScratchUnset') }}
            </span>
            <el-button
              size="small"
              data-testid="pref-hot-exit-scratch-select"
              @click="selectHotExitScratchDirectory"
            >
              {{ t('preferences.general.autoSave.hotExitScratchChoose') }}
            </el-button>
            <el-button
              v-if="hotExitScratchDirectory"
              size="small"
              data-testid="pref-hot-exit-scratch-clear"
              @click="clearHotExitScratchDirectory"
            >
              {{ t('preferences.general.autoSave.hotExitScratchClear') }}
            </el-button>
          </div>
          <p
            v-if="hotExitScratchError"
            class="hot-exit-scratch-error"
            role="alert"
          >
            {{ hotExitScratchError }}
          </p>
        </div>
      </template>
    </compound>

    <compound>
      <template #head>
        <h6 class="title">
          {{ t('preferences.general.window.title') }}
        </h6>
      </template>
      <template #children>
        <cur-select
          v-if="!isOsx"
          :description="t('preferences.general.window.titleBarStyle.title')"
          :value="titleBarStyle"
          :options="getTitleBarStyleOptions()"
          effect-timing="app-restart"
          :on-change="(value) => onSelectChange('titleBarStyle', value)"
        />
        <bool
          :description="t('preferences.general.window.hideScrollbars')"
          :bool="hideScrollbar"
          :on-change="(value) => onSelectChange('hideScrollbar', value)"
        />
        <cur-select
          :description="t('preferences.general.window.sidebarOpenMode')"
          :value="sidebarOpenMode"
          :options="sidebarOpenModeOptions"
          :on-change="(value) => onSelectChange('sidebarOpenMode', value)"
        />
        <p class="autosave-protection-note">
          {{ t('preferences.general.window.sidebarOpenModeProtectionNote') }}
        </p>
        <cur-select
          :description="t('preferences.general.window.externalOpenMode')"
          :value="externalOpenMode"
          :options="externalOpenModeOptions"
          :on-change="onExternalOpenModeChange"
        />
        <cur-select
          :description="t('preferences.general.window.newTabPosition')"
          :value="newTabPosition"
          :options="newTabPositionOptions"
          :on-change="(value) => onSelectChange('newTabPosition', value)"
        />
        <bool
          :description="t('preferences.general.window.openFoldersInNewWindow')"
          :bool="openFolderInNewWindow"
          :on-change="(value) => onSelectChange('openFolderInNewWindow', value)"
        />
        <cur-select
          :description="t('preferences.general.window.zoom')"
          :value="zoom"
          :options="zoomOptions"
          :on-change="(value) => onSelectChange('zoom', value)"
        />
      </template>
    </compound>

    <compound>
      <template #head>
        <h6 class="title">
          {{ t('preferences.general.sidebar.title') }}
        </h6>
      </template>
      <template #children>
        <bool
          :description="t('preferences.general.sidebar.wrapTextInToc')"
          :bool="wordWrapInToc"
          :on-change="(value) => onSelectChange('wordWrapInToc', value)"
        />
        <bool
          :description="t('preferences.general.sidebar.showOpenedFiles')"
          :bool="openedFilesInSidebar"
          :on-change="(value) => onSelectChange('openedFilesInSidebar', value)"
        />
        <bool
          :description="t('preferences.general.sidebar.showHiddenFiles')"
          :notes="t('preferences.general.sidebar.showHiddenFilesNotes')"
          :bool="treeShowHiddenFiles"
          :on-change="(value) => onSelectChange('treeShowHiddenFiles', value)"
        />
        <bool
          :description="t('preferences.general.sidebar.searchIncludeHidden')"
          :notes="t('preferences.general.sidebar.searchIncludeHiddenNotes')"
          :bool="searchIncludeHidden"
          :on-change="(value) => onSelectChange('searchIncludeHidden', value)"
        />

        <text-box
          :description="t('preferences.general.sidebar.excludePatterns')"
          :notes="t('preferences.general.sidebar.excludePatternsNotes')"
          :input="projectPaths.join(',')"
          :on-change="(value) => onSelectChange('treePathExcludePatterns', value.split(','))"
          :more="minimatchDocUrl"
        />

        <cur-select
          :description="t('preferences.general.sidebar.fileSortBy.title')"
          :value="fileSortBy"
          :options="getFileSortByOptions()"
          :on-change="(value) => onSelectChange('fileSortBy', value)"
        />
        <cur-select
          :description="t('preferences.general.sidebar.fileSortOrder.title')"
          :value="fileSortOrder"
          :options="getFileSortOrderOptions(String(fileSortBy))"
          :on-change="(value) => onSelectChange('fileSortOrder', value)"
        />
      </template>
    </compound>

    <compound>
      <template #head>
        <h6 class="title">
          {{ t('preferences.general.startup.title') }}
        </h6>
      </template>
      <template #children>
        <h6>{{ t('preferences.general.startup.layoutOptions') }}</h6>
        <preference-status timing="app-restart" />
        <section>
          <el-radio-group
            v-model="restoreLayoutState"
            class="startup-action-ctrl"
          >
            <el-radio :label="true">
              {{ t('preferences.general.startup.restorePreviousState') }}
            </el-radio>
            <el-radio :label="false">
              {{ t('preferences.general.startup.openBlankState') }}
            </el-radio>
          </el-radio-group>
        </section>
        <h6>{{ t('preferences.general.startup.startupFilesFolders') }}</h6>
        <preference-status timing="app-restart" />
        <section>
          <el-radio-group
            v-model="startUpAction"
            class="startup-action-ctrl"
          >
            <!--
              Hide "lastState" for now (#2064).
            <el-radio class="ag-underdevelop" label="lastState">Restore last editor session</el-radio>
            -->
            <el-radio label="restoreAll">
              {{ t('preferences.general.startup.restoreAll') }}
            </el-radio>
            <el-radio label="openLastFolder">
              {{ t('preferences.general.startup.openLastFolder') }}
            </el-radio>
            <div>
              <el-radio label="folder">
                {{ t('preferences.general.startup.openDefaultDirectory')
                }}<span>: {{ defaultDirectoryToOpen }}</span>
              </el-radio>
              <el-button
                size="small"
                @click="selectDefaultDirectoryToOpen"
              >
                {{ t('preferences.general.startup.selectFolder') }}
              </el-button>
            </div>
            <div>
              <el-radio label="blank">
                {{ t('preferences.general.startup.openBlankPage') }}
              </el-radio>
            </div>
          </el-radio-group>
        </section>
      </template>
    </compound>

    <compound>
      <template #head>
        <h6 class="title">
          {{ t('preferences.general.privacy.title') }}
        </h6>
      </template>
      <template #children>
        <bool
          :description="t('preferences.general.privacy.blockRemoteImages')"
          :notes="t('preferences.general.privacy.blockRemoteImagesNotes')"
          :bool="blockRemoteImages"
          data-testid="pref-block-remote-images-toggle"
          :on-change="(value) => onSelectChange('blockRemoteImages', value)"
        />
      </template>
    </compound>

    <compound>
      <template #head>
        <h6 class="title">
          {{ t('preferences.general.misc.title') }}
        </h6>
      </template>
      <template #children>
        <cur-select
          :description="t('preferences.general.misc.language.title')"
          :value="language"
          :options="getLanguageOptions()"
          :on-change="(value) => onSelectChange('language', value)"
        />
      </template>
    </compound>
    <cli-path-section v-if="!isLinux" />
    <compound data-testid="pref-onboarding-section">
      <template #head>
        <h6 class="title">
          {{ t('onboarding.prefs.title') }}
        </h6>
      </template>
      <template #children>
        <div class="onboarding-pref-reset-row">
          <el-button
            size="small"
            data-testid="pref-reset-onboarding-btn"
            @click="onboardingStore.resetAllOnboardingGuides()"
          >
            {{ t('onboarding.prefs.resetAll') }}
          </el-button>
        </div>
      </template>
    </compound>
  </div>
</template>

<script setup lang="ts">
import { computed, ref } from 'vue'
import { storeToRefs } from 'pinia'
import { useI18n } from 'vue-i18n'
import { usePreferencesStore } from '@/store/preferences'
import { useOnboardingDiscoveryStore } from '@/store/onboardingDiscovery'
import type { PreferencesState } from '@/store/preferences'
import Compound from '../common/compound/index.vue'
import Range from '../common/range/index.vue'
import CurSelect from '../common/select/index.vue'
import Bool from '../common/bool/index.vue'
import textBox from '../common/textBox/index.vue'
import PreferenceStatus from '../common/preferenceStatus.vue'
import CliPathSection from './CliPathSection.vue'
import { isLinux, isOsx } from '@/util'

import {
  getTitleBarStyleOptions,
  zoomOptions,
  getFileSortByOptions,
  getFileSortOrderOptions,
  getLanguageOptions
} from './config'

const { t } = useI18n()
const minimatchDocUrl = 'https://github.com/isaacs/minimatch'
const preferenceStore = usePreferencesStore()
const onboardingStore = useOnboardingDiscoveryStore()

const {
  autoSave,
  autoSaveDelay,
  autoReloadOnExternalChange,
  openFilesReadOnlyByDefault,
  hotExitEnabled,
  hotExitScratchDirectory,
  blockRemoteImages,
  titleBarStyle,
  defaultDirectoryToOpen,
  sidebarOpenMode,
  externalOpenMode,
  newTabPosition,
  openFolderInNewWindow,
  treePathExcludePatterns: projectPaths,
  zoom,
  hideScrollbar,
  wordWrapInToc,
  fileSortBy,
  fileSortOrder,
  language,
  openedFilesInSidebar,
  treeShowHiddenFiles,
  searchIncludeHidden
} = storeToRefs(preferenceStore)

const startUpAction = computed<string>({
  get: () => preferenceStore.startUpAction,
  set: (value: string) => {
    const type = 'startUpAction'
    preferenceStore.SET_SINGLE_PREFERENCE({ type, value })
  }
})

const restoreLayoutState = computed<boolean>({
  get: () => preferenceStore.restoreLayoutState,
  set: (value: boolean) => {
    const type = 'restoreLayoutState'
    preferenceStore.SET_SINGLE_PREFERENCE({ type, value })
  }
})

const onSelectChange = (type: keyof PreferencesState, value: unknown) =>
  preferenceStore.SET_SINGLE_PREFERENCE({ type, value })

const sidebarOpenModeOptions = computed(() => [
  { label: t('preferences.general.window.sidebarOpenModeNewTab'), value: 'newTab' },
  { label: t('preferences.general.window.sidebarOpenModeReplaceCurrent'), value: 'replaceCurrent' }
])

const externalOpenModeOptions = computed(() => [
  { label: t('preferences.general.window.externalOpenModeCurrentWindowTab'), value: 'currentWindowTab' },
  { label: t('preferences.general.window.externalOpenModeNewWindow'), value: 'newWindow' }
])

const newTabPositionOptions = computed(() => [
  { label: t('preferences.general.window.newTabPositionRightOfCurrent'), value: 'rightOfCurrent' },
  { label: t('preferences.general.window.newTabPositionEnd'), value: 'end' }
])

const onExternalOpenModeChange = (value: unknown) => {
  preferenceStore.SET_SINGLE_PREFERENCE({ type: 'externalOpenMode', value })
  preferenceStore.SET_SINGLE_PREFERENCE({
    type: 'openFilesInNewWindow',
    value: value === 'newWindow'
  })
}

const selectDefaultDirectoryToOpen = (): void => {
  preferenceStore.SELECT_DEFAULT_DIRECTORY_TO_OPEN()
}

const hotExitScratchError = ref('')

const SCRATCH_DIR_ERROR_CODES = new Set([
  'empty',
  'relative',
  'not-found',
  'not-directory',
  'not-writable'
])

const selectHotExitScratchDirectory = async (): Promise<void> => {
  hotExitScratchError.value = ''
  const result = (await window.electron.ipcRenderer.invoke(
    'mt::select-hot-exit-scratch-directory'
  )) as { ok: boolean; path?: string; canceled?: boolean; reason?: string } | null
  if (!result || result.canceled) return
  if (!result.ok) {
    const code = result.reason && SCRATCH_DIR_ERROR_CODES.has(result.reason)
      ? result.reason
      : 'not-writable'
    hotExitScratchError.value = t(`preferences.general.autoSave.hotExitScratchErrors.${code}`)
    return
  }
  if (result.path) {
    preferenceStore.SET_USER_PREFERENCE({ hotExitScratchDirectory: result.path })
  }
}

const clearHotExitScratchDirectory = (): void => {
  hotExitScratchError.value = ''
  preferenceStore.SET_SINGLE_PREFERENCE({ type: 'hotExitScratchDirectory', value: '' })
}
</script>

<style scoped>
.pref-general .startup-action-ctrl div {
  display: flex;
  align-items: center;
}
.pref-general .startup-action-ctrl {
  font-size: 14px;
  user-select: none;
  color: var(--text-secondary);
  display: flex;
  flex-direction: column;
  align-items: flex-start;
}

.pref-general .startup-action-ctrl .el-button--small {
  margin-left: 10px;
}

.pref-general .startup-action-ctrl label {
  margin: 5px 0;
}
.autosave-protection-note {
  margin: 4px 0 0;
  color: var(--text-secondary);
  font-size: var(--font-size-secondary);
  line-height: 1.5;
}
.hot-exit-scratch-row {
  margin-top: 8px;
  padding-left: 12px;
  border-left: 2px solid var(--border-subtle);
}
.hot-exit-scratch-label {
  font-size: var(--font-size-secondary);
  color: var(--text-primary);
}
.hot-exit-scratch-controls {
  display: flex;
  align-items: center;
  flex-wrap: wrap;
  gap: 8px;
  margin-top: 6px;
}
.hot-exit-scratch-path {
  font-size: 12px;
  color: var(--text-secondary);
  word-break: break-all;
}
.hot-exit-scratch-error {
  margin: 4px 0 0;
  font-size: 12px;
  color: var(--color-danger-text);
}
</style>
