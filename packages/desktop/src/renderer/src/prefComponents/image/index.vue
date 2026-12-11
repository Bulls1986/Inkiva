<template>
  <div class="pref-image">
    <h4>{{ t('preferences.image.title') }}</h4>
    <section class="image-ctrl">
      <div>{{ t('preferences.image.defaultBehavior') }}</div>
      <CurSelect
        :value="imageInsertAction"
        :options="imageActions"
        :on-change="(value) => onSelectChange('imageInsertAction', value)"
      />
    </section>
    <Separator />
    <FolderSetting v-if="imageInsertAction === 'folder' || imageInsertAction === 'path'" />
    <section
      v-if="imageInsertAction === 'folder' || imageInsertAction === 'path'"
      class="image-naming-card"
      data-testid="image-naming-settings"
    >
      <div class="image-naming-header">
        <h5>{{ t('preferences.image.naming.title') }}</h5>
      </div>

      <div class="image-naming-field">
        <label class="image-naming-label" for="image-naming-preset-select">
          {{ t('preferences.image.naming.presetLabel') }}
        </label>
        <CurSelect
          id="image-naming-preset-select"
          :value="imageNamingPreset"
          :options="namingPresetOptions"
          :on-change="onNamingPresetChange"
          data-testid="image-naming-preset-select"
        />
      </div>

      <label class="image-naming-prompt-row">
        <input
          type="checkbox"
          :checked="imagePromptRenameOnPaste"
          data-testid="image-naming-prompt-toggle"
          @change="onPromptToggleChange"
        >
        <span>{{ t('preferences.image.naming.promptToggle') }}</span>
      </label>

      <div class="image-naming-field">
        <label class="image-naming-label" for="image-naming-template-input">
          {{ t('preferences.image.naming.templateLabel') }}
        </label>
        <input
          id="image-naming-template-input"
          :value="imageNamingTemplate"
          type="text"
          class="image-naming-input"
          :placeholder="t('preferences.image.naming.templatePlaceholder')"
          data-testid="image-naming-template-input"
          @input="onTemplateInput"
        >
      </div>

      <div class="image-naming-chips-row">
        <span class="image-naming-chips-label">
          {{ t('preferences.image.naming.variablesLabel') }}
        </span>
        <div class="image-naming-chips">
          <button
            v-for="chip in variableChips"
            :key="chip"
            type="button"
            class="image-naming-chip"
            :data-testid="`image-naming-chip-${chip}`"
            @click="appendVariableChip(chip)"
          >
            {{ chip }}
          </button>
        </div>
      </div>

      <div class="image-naming-preview-box">
        <span class="image-naming-preview-label">
          {{ t('preferences.image.naming.previewLabel') }}
        </span>
        <code class="image-naming-preview-code" data-testid="image-naming-live-preview">
          {{ liveNamingPreview }}
        </code>
      </div>

      <p class="image-naming-hint">
        {{ t('preferences.image.naming.sanitizationHint') }}
      </p>
    </section>
    <Uploader v-if="imageInsertAction === 'upload'" />
    <Separator />
    <section
      class="image-caption-card"
      data-testid="image-caption-settings"
    >
      <h5>{{ t('preferences.image.caption.title') }}</h5>
      <Bool
        :description="t('preferences.image.caption.showCaption')"
        :notes="t('preferences.image.caption.showCaptionNotes')"
        :bool="showImageCaption"
        :on-change="(value) => onSelectChange('showImageCaption', value)"
      />
      <Bool
        :description="t('preferences.image.caption.fallbackToAlt')"
        :notes="t('preferences.image.caption.fallbackToAltNotes')"
        :bool="fallbackImageCaptionToAlt"
        :on-change="(value) => onSelectChange('fallbackImageCaptionToAlt', value)"
      />
    </section>
  </div>
</template>

<script setup lang="ts">
import { computed } from 'vue'
import { storeToRefs } from 'pinia'
import { useI18n } from 'vue-i18n'
import {
  buildFormattedImageFilename,
  DEFAULT_IMAGE_NAMING_TEMPLATE,
  FILENAME_IMAGE_NAMING_TEMPLATE,
  IMAGE_NAMING_TOKENS,
  type ImageNamingPreset
} from '@shared/imageNaming'
import { usePreferencesStore } from '@/store/preferences'
import type { PreferencesState } from '@/store/preferences'
import Separator from '../common/separator/index.vue'
import Bool from '../common/bool/index.vue'
import Uploader from './components/uploader/index.vue'
import CurSelect from '../common/select/index.vue'
import FolderSetting from './components/folderSetting/index.vue'
import { getImageActions } from './config'

const { t } = useI18n()

const preferenceStore = usePreferencesStore()

const {
  imageInsertAction,
  imageNamingPreset,
  imageNamingTemplate,
  imagePromptRenameOnPaste,
  showImageCaption,
  fallbackImageCaptionToAlt
} = storeToRefs(preferenceStore)

const imageActions = getImageActions()

const namingPresetOptions = computed(() => [
  {
    value: 'timestamp',
    label: t('preferences.image.naming.presets.timestamp')
  },
  {
    value: 'filename-timestamp',
    label: t('preferences.image.naming.presets.filenameTimestamp')
  },
  {
    value: 'prompt',
    label: t('preferences.image.naming.presets.prompt')
  }
])

const variableChips = [
  IMAGE_NAMING_TOKENS.filename,
  IMAGE_NAMING_TOKENS.date,
  IMAGE_NAMING_TOKENS.timestamp,
  IMAGE_NAMING_TOKENS.hash8
] as const

const liveNamingPreview = computed(() => {
  const built = buildFormattedImageFilename({
    template: imageNamingTemplate.value,
    docFilename: 'architecture-guide.md',
    hash8: 'a4f9c21e',
    ext: '.png'
  })
  return built.fileName
})

const onSelectChange = (type: keyof PreferencesState, value: unknown) =>
  preferenceStore.SET_SINGLE_PREFERENCE({ type, value })

const onNamingPresetChange = (value: unknown) => {
  const preset = value as ImageNamingPreset
  preferenceStore.SET_SINGLE_PREFERENCE({ type: 'imageNamingPreset', value: preset })
  if (preset === 'timestamp') {
    preferenceStore.SET_SINGLE_PREFERENCE({
      type: 'imageNamingTemplate',
      value: DEFAULT_IMAGE_NAMING_TEMPLATE
    })
    preferenceStore.SET_SINGLE_PREFERENCE({ type: 'imagePromptRenameOnPaste', value: false })
  } else if (preset === 'filename-timestamp') {
    preferenceStore.SET_SINGLE_PREFERENCE({
      type: 'imageNamingTemplate',
      value: FILENAME_IMAGE_NAMING_TEMPLATE
    })
    preferenceStore.SET_SINGLE_PREFERENCE({ type: 'imagePromptRenameOnPaste', value: false })
  } else if (preset === 'prompt') {
    preferenceStore.SET_SINGLE_PREFERENCE({ type: 'imagePromptRenameOnPaste', value: true })
  }
}

const onPromptToggleChange = (event: Event) => {
  const checked = (event.target as HTMLInputElement).checked
  preferenceStore.SET_SINGLE_PREFERENCE({ type: 'imagePromptRenameOnPaste', value: checked })
  if (checked && imageNamingPreset.value !== 'prompt') {
    preferenceStore.SET_SINGLE_PREFERENCE({ type: 'imageNamingPreset', value: 'prompt' })
  } else if (!checked && imageNamingPreset.value === 'prompt') {
    const inferredPreset =
      imageNamingTemplate.value === FILENAME_IMAGE_NAMING_TEMPLATE
        ? 'filename-timestamp'
        : 'timestamp'
    preferenceStore.SET_SINGLE_PREFERENCE({ type: 'imageNamingPreset', value: inferredPreset })
  }
}

const onTemplateInput = (event: Event) => {
  const value = (event.target as HTMLInputElement).value
  preferenceStore.SET_SINGLE_PREFERENCE({ type: 'imageNamingTemplate', value })
}

const appendVariableChip = (chip: string) => {
  const current = imageNamingTemplate.value || ''
  const next = current && !current.endsWith('-') && !current.endsWith('_')
    ? `${current}-${chip}`
    : `${current}${chip}`
  preferenceStore.SET_SINGLE_PREFERENCE({ type: 'imageNamingTemplate', value: next })
}
</script>

<style>
.pref-image {
  & .image-ctrl {
    font-size: 14px;
    margin: 20px 0;
    color: var(--text-secondary);
    & label {
      display: block;
      margin: 20px 0;
    }
  }
}

.image-naming-card {
  margin-top: 20px;
  padding: 16px;
  border-radius: 8px;
  border: 1px solid var(--border-subtle, var(--floatBorderColor));
  background: var(--surface-chrome, var(--editorBgColor));
}

.image-naming-header h5 {
  margin: 0 0 12px;
  font-size: 14px;
  font-weight: 600;
  color: var(--text-primary, var(--editorColor));
}

.image-naming-field {
  margin-bottom: 12px;
}

.image-naming-label {
  display: block;
  margin-bottom: 6px;
  font-size: 13px;
  color: var(--text-secondary, var(--sideBarColor));
}

.image-naming-prompt-row {
  display: flex;
  align-items: center;
  gap: 8px;
  margin: 12px 0;
  font-size: 13px;
  color: var(--text-primary, var(--editorColor));
  cursor: pointer;
}

.image-naming-prompt-row input {
  accent-color: var(--color-accent-solid, var(--themeColor));
}

.image-naming-input {
  width: 100%;
  box-sizing: border-box;
  height: 32px;
  padding: 0 10px;
  border-radius: 6px;
  border: 1px solid var(--border-subtle, var(--floatBorderColor));
  background: var(--surface-elevated, var(--editorBgColor));
  color: var(--text-primary, var(--editorColor));
  font-family: var(--font-mono, monospace);
  font-size: 12px;
}

.image-naming-chips-row {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: 8px;
  margin-bottom: 12px;
}

.image-naming-chips-label {
  font-size: 12px;
  color: var(--text-secondary, var(--sideBarColor));
}

.image-naming-chips {
  display: flex;
  flex-wrap: wrap;
  gap: 6px;
}

.image-naming-chip {
  height: 24px;
  padding: 0 8px;
  border-radius: 999px;
  border: 1px solid var(--border-subtle, var(--floatBorderColor));
  background: transparent;
  color: var(--text-primary, var(--editorColor));
  font-family: var(--font-mono, monospace);
  font-size: 11px;
  cursor: pointer;
}

.image-naming-chip:hover {
  border-color: var(--color-accent, var(--themeColor));
  color: var(--color-accent-text, var(--themeColor));
}

.image-naming-input:focus-visible,
.image-naming-chip:focus-visible,
.image-naming-prompt-row input:focus-visible {
  outline: 2px solid var(--color-accent-solid, var(--themeColor));
  outline-offset: 2px;
}

.image-naming-preview-box {
  display: flex;
  align-items: center;
  gap: 8px;
  padding: 8px 10px;
  border-radius: 6px;
  background: var(--surface-elevated, rgba(128, 128, 128, 0.08));
  font-size: 12px;
}

.image-naming-preview-label {
  color: var(--text-secondary, var(--sideBarColor));
  flex-shrink: 0;
}

.image-naming-preview-code {
  font-family: var(--font-mono, monospace);
  font-variant-numeric: tabular-nums;
  color: var(--color-accent-text, var(--themeColor));
}

.image-naming-hint {
  margin: 10px 0 0;
  font-size: 12px;
  line-height: 1.45;
  color: var(--text-secondary, var(--sideBarColor));
}
</style>
