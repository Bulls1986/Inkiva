<template>
  <aside
    class="preflight-drawer"
    data-testid="preflight-drawer"
    role="complementary"
    :aria-label="t('preflight.title')"
  >
    <header class="pf-head">
      <div class="pf-title-wrap">
        <strong class="pf-title">{{ t('preflight.title') }}</strong>
        <div class="pf-badges">
          <span
            v-if="errorCount > 0"
            class="pf-badge-err"
          >
            {{ t('preflight.badgeErrors', { count: errorCount }) }}
          </span>
          <span
            v-if="warningCount > 0"
            class="pf-badge-warn"
          >
            {{ t('preflight.badgeWarnings', { count: warningCount }) }}
          </span>
          <span
            v-if="allPassed"
            class="pf-badge-ok"
          >
            ✓ {{ t('preflight.badgeReady') }}
          </span>
        </div>
      </div>

      <div class="pf-head-actions">
        <button
          v-if="fixableCount > 0 && !isReadOnly"
          type="button"
          class="pf-fix-all-btn"
          data-testid="preflight-fix-all-btn"
          @click="handleFixAll"
        >
          ✦ {{ t('preflight.fixAll', { count: fixableCount }) }}
        </button>
        <button
          type="button"
          class="pf-icon-btn"
          data-testid="preflight-refresh-btn"
          :disabled="checking"
          :title="t('preflight.recheck')"
          :aria-label="t('preflight.recheck')"
          @click="handleRefresh"
        >
          ↻
        </button>
        <button
          type="button"
          class="pf-icon-btn"
          data-testid="preflight-close-btn"
          :title="t('preflight.close')"
          :aria-label="t('preflight.close')"
          @click="preflightStore.closeDrawer()"
        >
          ×
        </button>
      </div>
    </header>

    <div
      class="pf-style-bar"
      data-testid="preflight-style-bar"
    >
      <div class="pf-style-row">
        <div class="pf-style-meta">
          <span class="pf-style-label">{{ t('styleLinter.title') }}</span>
          <span class="pf-offline-pill">{{ t('styleLinter.offlineBadge') }}</span>
        </div>
        <button
          type="button"
          class="pf-toggle-btn"
          :class="{ 'is-enabled': styleEnabled }"
          data-testid="preflight-style-toggle-btn"
          :aria-pressed="styleEnabled"
          @click="handleToggleStyleLinter"
        >
          {{ styleEnabled ? t('styleLinter.disableBtn') : t('styleLinter.enableBtn') }}
        </button>
      </div>

      <div
        v-if="styleEnabled"
        class="pf-style-filters"
        role="tablist"
        :aria-label="t('styleLinter.title')"
      >
        <button
          v-for="tab in styleCategoryTabs"
          :key="tab.value"
          type="button"
          role="tab"
          class="pf-filter-chip"
          :class="{ 'is-active': styleFilterCategory === tab.value }"
          :aria-selected="styleFilterCategory === tab.value"
          @click="styleLinterStore.setFilterCategory(tab.value)"
        >
          {{ tab.label }}
        </button>
      </div>

      <div
        v-if="isReadOnly"
        class="pf-readonly-hint"
        data-testid="preflight-readonly-hint"
      >
        {{ t('preflight.readOnlyHint') }}
      </div>
    </div>

    <div class="pf-list">
      <template v-if="errorCount > 0">
        <div class="pf-group-title">
          <span>{{ t('preflight.group.errors') }}</span>
          <span class="pf-badge-err tabular-nums">{{ errorCount }}</span>
        </div>
        <div
          v-for="issue in report.errors"
          :key="issue.id"
          class="pf-item is-error"
          data-testid="preflight-issue-item"
          role="button"
          tabindex="0"
          @click="preflightStore.jumpToIssue(issue)"
          @keydown.enter="preflightStore.jumpToIssue(issue)"
        >
          <div class="pf-item-top">
            <span class="pf-item-title">
              <span
                class="pf-sev-dot is-error"
                aria-hidden="true"
              />
              <span>{{ issueTitle(issue) }}</span>
            </span>
            <span class="pf-item-line tabular-nums">L{{ issue.line }}</span>
          </div>
          <div class="pf-item-desc">
            {{ issueDescription(issue) }}
          </div>
          <div
            v-if="issue.maskedPreview"
            class="pf-item-preview tabular-nums"
          >
            {{ issue.maskedPreview }}
          </div>
          <div
            v-if="(issue.ruleId === 'sensitive-secret' || issue.ruleId === 'sensitive-pii') && !isReadOnly"
            class="pf-item-actions"
          >
            <button
              type="button"
              class="pf-danger-btn"
              data-testid="preflight-redact-btn"
              @click.stop="handleRedactOne(issue)"
            >
              {{ t('preflight.redactOne') }}
            </button>
          </div>
        </div>
      </template>

      <template v-if="warningCount > 0">
        <div
          class="pf-group-title"
          :class="{ 'has-gap': errorCount > 0 }"
        >
          <span>{{ t('preflight.group.warnings') }}</span>
          <span class="pf-badge-warn tabular-nums">{{ warningCount }}</span>
        </div>
        <div
          v-for="issue in report.warnings"
          :key="issue.id"
          class="pf-item"
          data-testid="preflight-issue-item"
          role="button"
          tabindex="0"
          @click="preflightStore.jumpToIssue(issue)"
          @keydown.enter="preflightStore.jumpToIssue(issue)"
        >
          <div class="pf-item-top">
            <span class="pf-item-title">
              <span
                class="pf-sev-dot"
                :class="styleDotClass(issue)"
                aria-hidden="true"
              />
              <span>{{ issueTitle(issue) }}</span>
            </span>
            <span class="pf-item-line tabular-nums">L{{ issue.line }}</span>
          </div>
          <div class="pf-item-desc">
            {{ issueDescription(issue) }}
          </div>
          <div
            v-if="isStyleIssue(issue) && issue.suggestion"
            class="pf-item-suggestion"
          >
            {{ issue.suggestion }}
          </div>
          <div
            v-if="(issue.fixable && !isReadOnly) || (isStyleIssue(issue) && issue.ignoreKey)"
            class="pf-item-actions"
          >
            <button
              v-if="issue.fixable && !isReadOnly"
              type="button"
              class="pf-fix-btn"
              data-testid="preflight-quick-fix-btn"
              @click.stop="handleQuickFix(issue)"
            >
              ✦ {{ quickFixLabel(issue) }}
            </button>
            <button
              v-if="isStyleIssue(issue) && issue.ignoreKey"
              type="button"
              class="pf-ignore-btn"
              data-testid="preflight-style-ignore-btn"
              @click.stop="handleIgnoreStyle(issue)"
            >
              {{ t('styleLinter.ignoreItem') }}
            </button>
          </div>
        </div>
      </template>

      <div
        v-if="allPassed"
        class="pf-all-pass"
        data-testid="preflight-all-passed"
      >
        <div
          class="pf-pass-icon"
          aria-hidden="true"
        >
          ✓
        </div>
        <strong class="pf-pass-title">{{ t('preflight.allPassed') }}</strong>
        <p class="pf-pass-desc">
          {{ t('preflight.allPassedDesc') }}
        </p>
      </div>

      <PreflightSecurityHubSection />
    </div>
  </aside>
</template>

<script setup lang="ts">
import { computed, onBeforeUnmount, onMounted } from 'vue'
import { storeToRefs } from 'pinia'
import { useI18n } from 'vue-i18n'
import type { PreflightIssue } from '@shared/types/preflight'
import type { StyleLintCategory } from '@shared/types/styleLinter'
import { usePreflightStore } from '@/store/preflight'
import { useStyleLinterStore } from '@/store/styleLinter'
import { useEditorStore } from '@/store/editor'
import PreflightSecurityHubSection from './PreflightSecurityHubSection.vue'

const { t } = useI18n()
const preflightStore = usePreflightStore()
const styleLinterStore = useStyleLinterStore()
const editorStore = useEditorStore()

const { checking, report, allPassed, errorCount, warningCount, fixableCount } = storeToRefs(preflightStore)
const {
  enabled: styleEnabled,
  filterCategory: styleFilterCategory,
  stats: styleStats
} = storeToRefs(styleLinterStore)
const isReadOnly = computed(() => Boolean(editorStore.currentFile?.isReadOnly))

const styleCategoryTabs = computed<Array<{ value: 'all' | StyleLintCategory; label: string }>>(() => [
  { value: 'all', label: `${t('styleLinter.all')} (${styleStats.value.total})` },
  { value: 'long-sentence', label: `${t('styleLinter.categories.longSentence')} (${styleStats.value.longSentence})` },
  { value: 'repetition', label: `${t('styleLinter.categories.repetition')} (${styleStats.value.repetition})` },
  { value: 'ai-ism', label: `${t('styleLinter.categories.aiIsm')} (${styleStats.value.aiIsm})` }
])

const isStyleIssue = (issue: PreflightIssue): boolean =>
  issue.ruleId === 'style-long-sentence' ||
  issue.ruleId === 'style-repetition' ||
  issue.ruleId === 'style-ai-ism'

const styleDotClass = (issue: PreflightIssue): string => {
  if (issue.ruleId === 'style-long-sentence') return 'is-info'
  if (issue.ruleId === 'style-ai-ism') return 'is-important'
  return 'is-warning'
}

const issueTitle = (issue: PreflightIssue): string => {
  switch (issue.ruleId) {
    case 'missing-local-image':
      return t('preflight.rules.missingLocalImageTitle')
    case 'broken-local-link':
      return t('preflight.rules.brokenLocalLinkTitle')
    case 'unclosed-code-fence':
      return t('preflight.rules.unclosedCodeFenceTitle')
    case 'unclosed-math-block':
      return t('preflight.rules.unclosedMathBlockTitle')
    case 'heading-level-skip':
      return t('preflight.rules.headingLevelSkipTitle', {
        prev: issue.fixMeta?.prevLevel ?? 1,
        curr: issue.fixMeta?.currentLevel ?? 3
      })
    case 'empty-link-target':
      return t('preflight.rules.emptyLinkTargetTitle')
    case 'oversized-base64-image':
      return t('preflight.rules.oversizedBase64Title', { sizeKb: issue.sizeKb ?? 512 })
    case 'excessive-blank-lines':
      return t('preflight.rules.excessiveBlankLinesTitle', { count: issue.blankLineCount ?? 3 })
    case 'mixed-list-markers':
      return t('preflight.rules.mixedListMarkersTitle')
    case 'trailing-whitespace':
      return t('preflight.rules.trailingWhitespaceTitle')
    case 'style-long-sentence':
      return t('styleLinter.categories.longSentence')
    case 'style-repetition':
      return t('styleLinter.categories.repetition')
    case 'style-ai-ism':
      return t('styleLinter.categories.aiIsm')
    case 'unlocalized-remote-image':
      return t('preflight.rules.unlocalizedRemoteImageTitle')
    case 'sensitive-secret':
      return t('preflight.rules.sensitiveSecretTitle')
    case 'sensitive-pii':
      return t('preflight.rules.sensitivePiiTitle')
    case 'glossary-term':
      return t('preflight.rules.glossaryTermTitle')
    case 'glossary-cjk-spacing':
      return t('preflight.rules.glossaryCjkTitle')
  }
}

const issueDescription = (issue: PreflightIssue): string => {
  switch (issue.ruleId) {
    case 'missing-local-image':
      return t('preflight.rules.missingLocalImageDesc', { target: issue.target ?? '' })
    case 'broken-local-link':
      return t('preflight.rules.brokenLocalLinkDesc', { target: issue.target ?? '' })
    case 'unclosed-code-fence':
      return t('preflight.rules.unclosedCodeFenceDesc')
    case 'unclosed-math-block':
      return t('preflight.rules.unclosedMathBlockDesc')
    case 'heading-level-skip':
      return t('preflight.rules.headingLevelSkipDesc', {
        suggested: '#'.repeat(issue.fixMeta?.suggestedLevel ?? 2)
      })
    case 'empty-link-target':
      return t('preflight.rules.emptyLinkTargetDesc', { text: issue.linkText ?? '' })
    case 'oversized-base64-image':
      return t('preflight.rules.oversizedBase64Desc', { sizeKb: issue.sizeKb ?? 512 })
    case 'excessive-blank-lines':
      return t('preflight.rules.excessiveBlankLinesDesc', { count: issue.blankLineCount ?? 3 })
    case 'mixed-list-markers':
      return t('preflight.rules.mixedListMarkersDesc', {
        actual: issue.listFixMeta?.actualMarker ?? '*',
        expected: issue.listFixMeta?.expectedMarker ?? '-'
      })
    case 'trailing-whitespace':
      return t('preflight.rules.trailingWhitespaceDesc')
    case 'style-long-sentence':
    case 'style-repetition':
    case 'style-ai-ism':
      return issue.message || issue.suggestion || ''
    case 'unlocalized-remote-image':
    case 'sensitive-secret':
    case 'sensitive-pii':
    case 'glossary-term':
    case 'glossary-cjk-spacing':
      return issue.message || issue.target || ''
  }
}

const quickFixLabel = (issue: PreflightIssue): string => {
  if (issue.ruleId === 'heading-level-skip' && issue.fixMeta) {
    return t('preflight.quickFixHeading', {
      hashes: '#'.repeat(issue.fixMeta.suggestedLevel)
    })
  }
  return t('preflight.quickFix')
}

const handleRefresh = (): void => {
  preflightStore.runCheck().catch(() => undefined)
}

const handleQuickFix = (issue: PreflightIssue): void => {
  if (isReadOnly.value) return
  preflightStore.applyQuickFix(issue).catch(() => undefined)
}

const handleFixAll = (): void => {
  if (isReadOnly.value) return
  preflightStore.applyAllQuickFixes().catch(() => undefined)
}

const handleRedactOne = (issue: PreflightIssue): void => {
  if (isReadOnly.value) return
  preflightStore.applySensitiveRedactionAction([issue.id]).catch(() => undefined)
}

const handleToggleStyleLinter = (): void => {
  styleLinterStore.toggleEnabled().catch(() => undefined)
}

const handleIgnoreStyle = (issue: PreflightIssue): void => {
  preflightStore.ignoreStyleIssue(issue).catch(() => undefined)
}

const handleKeydown = (event: KeyboardEvent): void => {
  if (event.key === 'Escape') {
    preflightStore.closeDrawer()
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
.preflight-drawer {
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

.pf-head {
  padding: 12px 14px;
  border-bottom: 1px solid var(--border-subtle);
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 8px;
}

.pf-title-wrap {
  display: flex;
  align-items: center;
  gap: 8px;
  min-width: 0;
  flex-wrap: wrap;
}

.pf-title {
  font-size: 12.5px;
  font-weight: 600;
  color: var(--text-primary);
}

.pf-badges {
  display: flex;
  gap: 6px;
  font-size: 11px;
  font-weight: 600;
  font-variant-numeric: tabular-nums;
}

.pf-badge-err {
  padding: 1px 7px;
  border-radius: 999px;
  background: var(--color-danger-soft);
  color: var(--color-danger-text);
}

.pf-badge-warn {
  padding: 1px 7px;
  border-radius: 999px;
  background: var(--color-warning-soft);
  color: var(--color-warning-text);
}

.pf-badge-ok {
  padding: 1px 7px;
  border-radius: 999px;
  background: var(--color-success-soft);
  color: var(--color-success-text);
}

.pf-head-actions {
  display: flex;
  align-items: center;
  gap: 4px;
  flex-shrink: 0;
}

.pf-fix-all-btn {
  height: 22px;
  padding: 0 8px;
  border-radius: var(--radius-sm);
  border: 1px solid var(--border-default);
  background: var(--color-accent-soft);
  color: var(--color-accent-text);
  font-size: 11px;
  font-weight: 500;
  cursor: pointer;
}

.pf-fix-all-btn:hover {
  background: var(--surface-hover);
}

.pf-icon-btn {
  appearance: none;
  width: 24px;
  height: 24px;
  border: 0;
  border-radius: var(--radius-sm);
  background: transparent;
  color: var(--text-secondary);
  font: inherit;
  font-size: 15px;
  line-height: 1;
  cursor: pointer;
}

.pf-icon-btn:hover:not(:disabled) {
  background: var(--surface-hover);
  color: var(--text-primary);
}

.pf-icon-btn:focus-visible,
.pf-item:focus-visible,
.pf-fix-btn:focus-visible,
.pf-ignore-btn:focus-visible,
.pf-toggle-btn:focus-visible,
.pf-danger-btn:focus-visible,
.pf-filter-chip:focus-visible {
  outline: none;
  box-shadow: var(--focus-ring);
}

.pf-style-bar {
  padding: 8px 12px;
  border-bottom: 1px solid var(--border-subtle);
  background: var(--surface-elevated);
  display: flex;
  flex-direction: column;
  gap: 7px;
}

.pf-style-row {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 8px;
}

.pf-style-meta {
  display: flex;
  align-items: center;
  gap: 6px;
  min-width: 0;
  flex-wrap: wrap;
}

.pf-style-label {
  font-size: 11.5px;
  font-weight: 600;
  color: var(--text-primary);
}

.pf-offline-pill {
  font-size: 10px;
  font-weight: 600;
  padding: 1px 6px;
  border-radius: 999px;
  background: var(--color-success-soft);
  color: var(--color-success-text);
}

.pf-toggle-btn {
  appearance: none;
  height: 22px;
  padding: 0 8px;
  border-radius: var(--radius-sm);
  border: 1px solid var(--border-default);
  background: transparent;
  color: var(--text-secondary);
  font: inherit;
  font-size: 11px;
  font-weight: 500;
  cursor: pointer;
  flex-shrink: 0;
}

.pf-toggle-btn.is-enabled {
  background: var(--color-accent-soft);
  border-color: var(--color-accent-focus);
  color: var(--color-accent-text);
}

.pf-style-filters {
  display: flex;
  flex-wrap: wrap;
  gap: 4px;
}

.pf-filter-chip {
  appearance: none;
  height: 20px;
  padding: 0 7px;
  border-radius: 999px;
  border: 1px solid var(--border-subtle);
  background: transparent;
  color: var(--text-secondary);
  font: inherit;
  font-size: 10.5px;
  cursor: pointer;
}

.pf-filter-chip.is-active {
  background: var(--color-accent-soft);
  border-color: var(--color-accent-focus);
  color: var(--color-accent-text);
  font-weight: 600;
}

.pf-readonly-hint {
  font-size: 11px;
  color: var(--color-warning-text);
  background: var(--color-warning-soft);
  border-radius: var(--radius-sm);
  padding: 4px 8px;
}

.pf-list {
  flex: 1;
  overflow-y: auto;
  padding: 10px;
  display: flex;
  flex-direction: column;
  gap: 8px;
}

.pf-group-title {
  display: flex;
  align-items: center;
  justify-content: space-between;
  font-size: 11px;
  font-weight: 600;
  color: var(--text-tertiary);
  padding: 2px 4px;
}

.pf-group-title.has-gap {
  margin-top: 4px;
}

.pf-item {
  padding: 9px 10px;
  background: var(--surface-elevated);
  border: 1px solid var(--border-subtle);
  border-radius: var(--radius-md);
  cursor: pointer;
  transition:
    background-color var(--motion-fast) ease,
    border-color var(--motion-fast) ease;
}

.pf-item.is-error {
  border-left: 3px solid var(--color-danger);
}

.pf-item:hover {
  background: var(--surface-hover);
  border-color: var(--border-default);
}

.pf-item-top {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 8px;
}

.pf-item-title {
  display: inline-flex;
  align-items: center;
  gap: 6px;
  font-weight: 600;
  font-size: 12px;
  color: var(--text-primary);
  min-width: 0;
}

.pf-sev-dot {
  width: 7px;
  height: 7px;
  border-radius: 50%;
  flex-shrink: 0;
}

.pf-sev-dot.is-error {
  background: var(--color-danger);
}

.pf-sev-dot.is-warning {
  background: var(--color-warning);
}

.pf-sev-dot.is-info {
  background: var(--color-info);
}

.pf-sev-dot.is-important {
  background: var(--color-important);
}

.pf-item-line {
  font-family: var(--font-family-mono, monospace);
  font-size: 11px;
  color: var(--text-tertiary);
  flex-shrink: 0;
}

.pf-item-desc {
  margin-top: 4px;
  font-size: 11.5px;
  line-height: 1.45;
  color: var(--text-secondary);
  word-break: break-word;
}

.pf-item-suggestion {
  margin-top: 4px;
  font-size: 11px;
  line-height: 1.45;
  color: var(--text-tertiary);
}

.pf-item-preview {
  margin-top: 4px;
  font-family: var(--font-family-mono, monospace);
  font-size: 11px;
  color: var(--text-secondary);
}

.pf-item-actions {
  margin-top: 7px;
  display: flex;
  justify-content: flex-end;
  gap: 6px;
}

.pf-fix-btn {
  appearance: none;
  height: 24px;
  padding: 0 9px;
  border: 1px solid var(--border-default);
  border-radius: var(--radius-sm);
  background: var(--color-accent-soft);
  border-color: var(--color-accent-focus);
  color: var(--color-accent-text);
  font: inherit;
  font-size: 11px;
  font-weight: 600;
  cursor: pointer;
}

.pf-fix-btn:hover {
  background: var(--surface-selected);
}

.pf-danger-btn {
  appearance: none;
  height: 22px;
  padding: 0 8px;
  border: 1px solid transparent;
  border-radius: var(--radius-sm);
  background: var(--color-danger);
  color: var(--capsule-text);
  font: inherit;
  font-size: 11px;
  font-weight: 600;
  cursor: pointer;
}

.pf-ignore-btn {
  appearance: none;
  height: 22px;
  padding: 0 8px;
  border: 1px solid var(--border-subtle);
  border-radius: var(--radius-sm);
  background: transparent;
  color: var(--text-secondary);
  font: inherit;
  font-size: 11px;
  cursor: pointer;
}

.pf-ignore-btn:hover {
  background: var(--surface-hover);
  color: var(--text-primary);
}

.pf-all-pass {
  margin-top: 24px;
  padding: 20px 14px;
  text-align: center;
  border-radius: var(--radius-lg);
  background: var(--color-success-soft);
  border: 1px solid var(--border-subtle);
  color: var(--color-success-text);
}

.pf-pass-icon {
  font-size: 20px;
  line-height: 1.2;
  margin-bottom: 6px;
}

.pf-pass-title {
  display: block;
  font-size: 13px;
}

.pf-pass-desc {
  margin: 6px 0 0;
  font-size: 11.5px;
  line-height: 1.5;
  opacity: 0.9;
}
</style>
