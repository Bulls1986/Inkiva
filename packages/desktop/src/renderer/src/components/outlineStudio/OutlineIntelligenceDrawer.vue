<template>
  <aside
    class="outline-intel-drawer"
    data-testid="outline-intelligence-drawer"
    role="dialog"
    :aria-label="t('outlineStudio.intelligence.title')"
  >
    <header class="oi-head">
      <strong class="oi-title">{{ t('outlineStudio.intelligence.title') }}</strong>
      <div class="oi-head-actions">
        <button
          type="button"
          class="oi-btn"
          data-testid="oi-delivery-hub-btn"
          @click="studioStore.openDeliveryHub('article')"
        >
          {{ t('outlineStudio.delivery.openBtn') }}
        </button>
        <button
          type="button"
          class="oi-icon-btn"
          data-testid="oi-close-btn"
          :aria-label="t('outlineStudio.common.close')"
          @click="studioStore.closeIntelligenceDrawer()"
        >
          ×
        </button>
      </div>
    </header>

    <div class="oi-body">
      <!-- BL-108 Conditional Audience Selector -->
      <section class="oi-section">
        <div class="oi-sec-head">
          <span>{{ t('outlineStudio.audience.label') }}</span>
          <select
            class="oi-select"
            :value="audienceMode"
            :aria-label="t('outlineStudio.audience.label')"
            data-testid="oi-audience-select"
            @change="onAudienceChange"
          >
            <option value="all">{{ t('outlineStudio.audience.all') }}</option>
            <option value="internal">{{ t('outlineStudio.audience.internal') }}</option>
            <option value="external">{{ t('outlineStudio.audience.external') }}</option>
          </select>
        </div>
        <div
          v-if="hiddenAudienceSections.length > 0"
          class="oi-notice"
          data-testid="oi-audience-hidden-notice"
        >
          {{ t('outlineStudio.audience.hiddenCount', { count: hiddenAudienceSections.length }) }}
        </div>
      </section>

      <!-- Structural Diagnostics -->
      <section class="oi-section">
        <div class="oi-sec-head">
          <span>{{ t('outlineStudio.diagnostics.title') }}</span>
          <span class="oi-badge tabular-nums">{{ diagnostics.length }}</span>
        </div>
        <div
          v-if="diagnostics.length === 0"
          class="oi-muted"
        >
          {{ t('outlineStudio.diagnostics.clean') }}
        </div>
        <button
          v-for="diag in diagnostics"
          :key="diag.id"
          type="button"
          class="oi-item"
          data-testid="oi-diagnostic-item"
          @click="studioStore.jumpToLine(diag.line)"
        >
          <span>{{ diag.title }}</span>
          <span class="tabular-nums">L{{ diag.line }}</span>
        </button>
      </section>

      <!-- Backlinks Hover Preview & Lightweight SVG Graph -->
      <section class="oi-section">
        <div class="oi-sec-head">
          <span>{{ t('outlineStudio.backlinks.title') }}</span>
          <span class="oi-badge tabular-nums">{{ backlinks.length }}</span>
        </div>
        <div
          v-if="backlinks.length > 0"
          class="oi-graph-host"
          data-testid="oi-citation-graph"
        >
          <!-- eslint-disable-next-line vue/no-v-html -->
          <div v-html="citationGraphSvg" />
        </div>
        <div
          v-for="link in backlinks"
          :key="`${link.sourcePath}:${link.line}`"
          class="oi-item"
          data-testid="oi-backlink-item"
          @mouseenter="studioStore.setHoveredBacklink(link.sourcePath)"
          @mouseleave="studioStore.setHoveredBacklink(null)"
        >
          <span>{{ link.label || link.sourcePath }}</span>
          <span class="tabular-nums">L{{ link.line }}</span>
        </div>
        <div
          v-if="hoveredBacklink"
          class="oi-hover-card"
          data-testid="oi-backlink-hover-card"
        >
          <div class="oi-hover-path">{{ hoveredBacklink.sourcePath }}</div>
          <div class="oi-hover-excerpt">{{ hoveredBacklink.destination }} (L{{ hoveredBacklink.line }})</div>
        </div>
      </section>

      <!-- BL-125 Offline OS Native TTS -->
      <section class="oi-section">
        <div class="oi-sec-head">
          <span>{{ t('outlineStudio.tts.title') }}</span>
          <span class="oi-badge tabular-nums">{{ ttsRateWpm }} WPM</span>
        </div>
        <div
          v-if="isEncrypted"
          class="oi-notice"
          data-testid="oi-tts-encrypted-guard"
        >
          {{ t('outlineStudio.guards.encryptedBlocked') }}
        </div>
        <template v-else>
          <input
            type="range"
            min="80"
            max="400"
            step="10"
            :value="ttsRateWpm"
            :aria-label="t('outlineStudio.tts.rateLabel')"
            class="oi-slider"
            data-testid="oi-tts-rate-slider"
            @input="onTtsRateInput"
          >
          <div class="oi-row-actions">
            <button
              type="button"
              class="oi-btn is-primary"
              :disabled="ttsSpeaking"
              data-testid="oi-tts-speak-btn"
              @click="studioStore.speakCurrentDocument()"
            >
              {{ t('outlineStudio.tts.speak') }}
            </button>
            <button
              type="button"
              class="oi-btn"
              data-testid="oi-tts-stop-btn"
              @click="studioStore.stopSpeaking()"
            >
              {{ t('outlineStudio.tts.stop') }}
            </button>
          </div>
        </template>
      </section>

      <!-- BL-126 Focus Cockpit & 12-Week Heatmap -->
      <section class="oi-section">
        <div class="oi-sec-head">
          <span>{{ t('outlineStudio.focus.title') }}</span>
          <span class="oi-badge">{{ focusSnapshot.state }}</span>
        </div>
        <div class="oi-row-actions">
          <button
            type="button"
            class="oi-btn"
            data-testid="oi-focus-start-btn"
            @click="studioStore.startFocusSession()"
          >
            {{ t('outlineStudio.focus.start') }}
          </button>
          <button
            type="button"
            class="oi-btn"
            data-testid="oi-focus-pause-btn"
            @click="studioStore.pauseFocusSession()"
          >
            {{ t('outlineStudio.focus.pause') }}
          </button>
          <span class="oi-muted tabular-nums">
            {{ t('outlineStudio.focus.streak', { days: heatmapMatrix.streakDays }) }}
          </span>
        </div>
      </section>

      <!-- BL-124 Bilingual Sync + BL-127 Docs Site Compat -->
      <section class="oi-section">
        <div class="oi-sec-head">
          <span>{{ t('outlineStudio.bilingual.title') }}</span>
          <span class="oi-badge">{{ docSiteCompat.framework }}</span>
        </div>
        <select
          class="oi-select"
          :value="bilingualTargetTabId"
          :aria-label="t('outlineStudio.bilingual.title')"
          data-testid="oi-bilingual-select"
          @change="onBilingualTabChange"
        >
          <option value="">{{ t('outlineStudio.bilingual.selectTarget') }}</option>
          <option
            v-for="tab in otherTabs"
            :key="tab.id"
            :value="tab.id"
          >
            {{ tab.title }}
          </option>
        </select>
        <div
          v-if="bilingualMap"
          class="oi-notice tabular-nums"
          data-testid="oi-bilingual-stats"
        >
          {{
            t('outlineStudio.bilingual.progress', {
              aligned: bilingualMap.alignedCount,
              pct: bilingualMap.progressPct
            })
          }}
        </div>
        <div
          v-if="docSiteCompat.directives.length > 0"
          class="oi-muted tabular-nums"
          data-testid="oi-docsite-directives"
        >
          {{
            t('outlineStudio.docSite.directivesCount', {
              framework: docSiteCompat.framework,
              count: docSiteCompat.directives.length
            })
          }}
        </div>
      </section>
    </div>
  </aside>
</template>

<script setup lang="ts">
import { computed, onBeforeUnmount, onMounted } from 'vue'
import { storeToRefs } from 'pinia'
import { useI18n } from 'vue-i18n'
import { useOutlineStudioStore, type AudienceViewMode } from '@/store/outlineStudio'

const { t } = useI18n()
const studioStore = useOutlineStudioStore()
const {
  audienceMode,
  hiddenAudienceSections,
  diagnostics,
  backlinks,
  hoveredBacklink,
  citationGraphSvg,
  ttsRateWpm,
  ttsSpeaking,
  isEncrypted,
  focusSnapshot,
  heatmapMatrix,
  bilingualTargetTabId,
  bilingualMap,
  docSiteCompat,
  multiChapterEntries,
  currentDocId
} = storeToRefs(studioStore)

const otherTabs = computed(() =>
  multiChapterEntries.value.filter((entry) => entry.id !== currentDocId.value)
)

const onAudienceChange = (event: Event): void => {
  const target = event.target as HTMLSelectElement | null
  const val = (target?.value ?? 'all') as AudienceViewMode
  studioStore.setAudienceMode(val)
}

const onTtsRateInput = (event: Event): void => {
  const target = event.target as HTMLInputElement | null
  const num = Number.parseInt(target?.value ?? '180', 10)
  if (Number.isFinite(num)) {
    studioStore.setTtsRateWpm(num)
  }
}

const onBilingualTabChange = (event: Event): void => {
  const target = event.target as HTMLSelectElement | null
  studioStore.setBilingualTargetTab(target?.value ?? '')
}

const handleKeydown = (event: KeyboardEvent): void => {
  if (event.key === 'Escape') {
    studioStore.closeIntelligenceDrawer()
  }
}

onMounted(() => {
  window.addEventListener('keydown', handleKeydown, false)
})

onBeforeUnmount(() => {
  window.removeEventListener('keydown', handleKeydown, false)
})
</script>

<style scoped>
.outline-intel-drawer {
  position: fixed;
  top: var(--title-bar-height, 32px);
  right: 0;
  bottom: var(--status-bar-height, 26px);
  z-index: var(--z-floating);
  width: min(330px, calc(100vw - 24px));
  background: var(--surface-chrome);
  border-left: 1px solid var(--border-subtle);
  box-shadow: var(--elevation-floating);
  display: flex;
  flex-direction: column;
  color: var(--text-primary);
  font-size: 12px;
}

.oi-head {
  padding: 10px 12px;
  border-bottom: 1px solid var(--border-subtle);
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 8px;
}

.oi-title {
  font-size: 12.5px;
  font-weight: 600;
}

.oi-head-actions {
  display: flex;
  align-items: center;
  gap: 6px;
}

.oi-icon-btn {
  width: 22px;
  height: 22px;
  border: none;
  border-radius: var(--radius-sm);
  background: transparent;
  color: var(--text-secondary);
  cursor: pointer;
  font-size: 15px;
}

.oi-body {
  flex: 1;
  overflow-y: auto;
  padding: 10px 12px;
  display: flex;
  flex-direction: column;
  gap: 12px;
}

.oi-section {
  display: flex;
  flex-direction: column;
  gap: 6px;
  padding-bottom: 10px;
  border-bottom: 1px solid var(--border-subtle);
}

.oi-sec-head {
  display: flex;
  align-items: center;
  justify-content: space-between;
  font-weight: 600;
  font-size: 11.5px;
}

.oi-badge {
  padding: 1px 6px;
  border-radius: var(--radius-sm);
  background: var(--surface-elevated);
  border: 1px solid var(--border-subtle);
  font-size: 10.5px;
}

.oi-select {
  height: 24px;
  padding: 0 6px;
  border: 1px solid var(--border-default);
  border-radius: var(--radius-sm);
  background: var(--surface-editor);
  color: var(--text-primary);
  font-size: 11px;
}

.oi-item {
  width: 100%;
  padding: 5px 8px;
  border: 1px solid var(--border-subtle);
  border-radius: var(--radius-sm);
  background: var(--surface-editor);
  color: var(--text-primary);
  font-size: 11px;
  display: flex;
  justify-content: space-between;
  cursor: pointer;
  text-align: left;
}

.oi-item:hover {
  background: var(--surface-hover);
}

.oi-hover-card {
  padding: 6px 8px;
  border: 1px solid var(--border-default);
  border-radius: var(--radius-sm);
  background: var(--surface-elevated);
  font-size: 11px;
}

.oi-hover-path {
  font-family: var(--font-family-mono);
  color: var(--color-accent-text);
  margin-bottom: 2px;
}

.oi-hover-excerpt {
  color: var(--text-secondary);
}

.oi-notice {
  padding: 5px 8px;
  border-radius: var(--radius-sm);
  background: var(--color-warning-soft);
  color: var(--color-warning-text);
  font-size: 11px;
}

.oi-muted {
  font-size: 11px;
  color: var(--text-tertiary);
}

.oi-slider {
  width: 100%;
  accent-color: var(--color-accent);
}

.oi-row-actions {
  display: flex;
  align-items: center;
  gap: 6px;
}

.oi-btn {
  height: 24px;
  padding: 0 8px;
  border: 1px solid var(--border-default);
  border-radius: var(--radius-sm);
  background: var(--surface-editor);
  color: var(--text-primary);
  font-size: 11px;
  cursor: pointer;
}

.oi-btn.is-primary {
  background: var(--color-accent-solid);
  border-color: var(--color-accent-solid);
  color: var(--text-on-accent);
}

.oi-graph-host :deep(svg) {
  width: 100%;
  height: auto;
  display: block;
  color: var(--text-primary);
}
</style>
