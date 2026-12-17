<template>
  <div class="pref-plugins" data-testid="pref-plugins-page">
    <div class="plugins-header">
      <h4>{{ t('preferences.plugins.title') }}</h4>
      <span class="kernel-badge">@inkiva/kernel</span>
    </div>

    <section class="plugin-card" data-testid="bibtex-plugin-card">
      <div class="plugin-row">
        <div class="plugin-meta">
          <div class="plugin-title">
            {{ t('preferences.plugins.citation.enableTitle') }}
          </div>
          <div class="plugin-subtitle">
            {{ t('preferences.plugins.citation.enableSubtitle') }}
          </div>
        </div>
        <el-switch
          :model-value="bibtexPluginEnabled"
          data-testid="bibtex-plugin-toggle"
          @change="onToggleEnabled"
        />
      </div>

      <div
        class="plugin-fields"
        :class="{ 'is-disabled': !bibtexPluginEnabled }"
        data-testid="bibtex-plugin-fields"
      >
        <div class="form-field">
          <div class="field-label-row">
            <label for="bibtex-library-input">
              {{ t('preferences.plugins.citation.bibPathLabel') }}
            </label>
            <span
              v-if="bibtexPluginEnabled && citationStatusText"
              class="library-count-pill"
              :class="{ 'is-error': Boolean(citationStore.snapshot.error) }"
              data-testid="bibtex-library-status"
            >
              {{ citationStatusText }}
            </span>
          </div>
          <div class="input-row">
            <el-input
              id="bibtex-library-input"
              v-model="bibPathDraft"
              class="mono-input"
              size="mini"
              :disabled="!bibtexPluginEnabled"
              :placeholder="t('preferences.plugins.citation.bibPathPlaceholder')"
              data-testid="bibtex-library-input"
              @change="commitBibPath"
              @blur="commitBibPath"
            />
            <el-button
              size="mini"
              :disabled="!bibtexPluginEnabled"
              data-testid="bibtex-library-browse-btn"
              @click="pickBibFile"
            >
              {{ t('preferences.plugins.citation.browse') }}
            </el-button>
          </div>
        </div>

        <div class="form-field">
          <label for="bibtex-csl-input">
            {{ t('preferences.plugins.citation.cslPathLabel') }}
          </label>
          <div class="input-row">
            <el-input
              id="bibtex-csl-input"
              v-model="cslPathDraft"
              class="mono-input"
              size="mini"
              :disabled="!bibtexPluginEnabled"
              :placeholder="t('preferences.plugins.citation.cslPathPlaceholder')"
              data-testid="bibtex-csl-input"
              @change="commitCslPath"
              @blur="commitCslPath"
            />
            <el-button
              size="mini"
              :disabled="!bibtexPluginEnabled"
              data-testid="bibtex-csl-browse-btn"
              @click="pickCslFile"
            >
              {{ t('preferences.plugins.citation.browse') }}
            </el-button>
          </div>
        </div>

        <div class="export-linkage-hint" data-testid="bibtex-export-hint">
          {{ t('preferences.plugins.citation.exportLinkageHint') }}
        </div>
      </div>
    </section>
  </div>
</template>

<script setup lang="ts">
import { computed, ref, watch } from 'vue'
import { storeToRefs } from 'pinia'
import { useI18n } from 'vue-i18n'
import { useCitationStore } from '@/store/citation'
import { usePreferencesStore } from '@/store/preferences'

const { t } = useI18n()
const preferenceStore = usePreferencesStore()
const citationStore = useCitationStore()

const {
  bibtexPluginEnabled,
  bibtexLibraryPath,
  bibtexCslPath
} = storeToRefs(preferenceStore)

const bibPathDraft = ref(bibtexLibraryPath.value ?? '')
const cslPathDraft = ref(bibtexCslPath.value ?? '')

watch(bibtexLibraryPath, (value) => {
  bibPathDraft.value = value ?? ''
})

watch(bibtexCslPath, (value) => {
  cslPathDraft.value = value ?? ''
})

const citationStatusText = computed(() => {
  const snap = citationStore.snapshot
  if (citationStore.loading) return t('preferences.plugins.citation.loading')
  if (snap.error) return snap.error
  if (!snap.sourcePath) return ''
  return t('preferences.plugins.citation.entryCount', { count: snap.entries.length })
})

const onToggleEnabled = (value: string | number | boolean): void => {
  preferenceStore.SET_SINGLE_PREFERENCE({
    type: 'bibtexPluginEnabled',
    value: Boolean(value)
  }).catch(() => undefined)
}

const commitBibPath = (): void => {
  const trimmed = bibPathDraft.value.trim()
  bibPathDraft.value = trimmed
  preferenceStore.SET_SINGLE_PREFERENCE({
    type: 'bibtexLibraryPath',
    value: trimmed
  }).catch(() => undefined)
}

const commitCslPath = (): void => {
  const trimmed = cslPathDraft.value.trim()
  cslPathDraft.value = trimmed
  preferenceStore.SET_SINGLE_PREFERENCE({
    type: 'bibtexCslPath',
    value: trimmed
  }).catch(() => undefined)
}

const pickBibFile = async (): Promise<void> => {
  if (!bibtexPluginEnabled.value || !window.citation?.pickFile) return
  const selected = await window.citation.pickFile({ kind: 'bib' })
  if (!selected) return
  bibPathDraft.value = selected
  commitBibPath()
}

const pickCslFile = async (): Promise<void> => {
  if (!bibtexPluginEnabled.value || !window.citation?.pickFile) return
  const selected = await window.citation.pickFile({ kind: 'csl' })
  if (!selected) return
  cslPathDraft.value = selected
  commitCslPath()
}
</script>

<style scoped>
.pref-plugins {
  color: var(--text-secondary);
  font-size: 14px;
}

.plugins-header {
  display: flex;
  align-items: center;
  gap: 10px;
  margin-bottom: 18px;
}

.plugins-header h4 {
  margin: 0;
  color: var(--text-primary);
}

.kernel-badge {
  padding: 2px 8px;
  border-radius: 999px;
  background: var(--color-success-soft);
  color: var(--color-success-text);
  font-family: ui-monospace, SFMono-Regular, Menlo, Monaco, Consolas, monospace;
  font-size: 11px;
  font-weight: 600;
}

.plugin-card {
  padding: 16px;
  background: var(--surface-chrome);
  border: 1px solid var(--border-subtle);
  border-radius: var(--radius-lg);
}

.plugin-row {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 16px;
}

.plugin-meta {
  min-width: 0;
}

.plugin-title {
  font-size: 14px;
  font-weight: 600;
  color: var(--text-primary);
}

.plugin-subtitle {
  margin-top: 3px;
  font-size: 12px;
  color: var(--text-tertiary);
}

.plugin-fields {
  margin-top: 14px;
  padding-top: 14px;
  border-top: 1px solid var(--border-subtle);
  transition: opacity var(--motion-fast);
}

.plugin-fields.is-disabled {
  opacity: 0.42;
  pointer-events: none;
}

.form-field {
  margin-bottom: 14px;
}

.field-label-row {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 8px;
}

.form-field label {
  display: block;
  margin-bottom: 6px;
  font-size: 12px;
  font-weight: 500;
  color: var(--text-secondary);
}

.library-count-pill {
  font-size: 11px;
  font-family: ui-monospace, SFMono-Regular, Menlo, Monaco, Consolas, monospace;
  color: var(--color-success-text);
}

.library-count-pill.is-error {
  color: var(--color-danger-text);
}

.input-row {
  display: flex;
  align-items: center;
  gap: 8px;
}

.mono-input {
  flex: 1;
  min-width: 0;
}

.mono-input :deep(.el-input__inner) {
  font-family: ui-monospace, SFMono-Regular, Menlo, Monaco, Consolas, monospace;
}

.export-linkage-hint {
  margin-top: 6px;
  padding: 10px 12px;
  border-radius: var(--radius-md);
  border: 1px solid var(--border-subtle);
  background: var(--surface-editor);
  font-size: 12px;
  line-height: 1.5;
  color: var(--text-secondary);
}
</style>
