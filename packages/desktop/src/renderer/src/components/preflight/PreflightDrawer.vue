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

    <div class="pf-list">
      <template v-if="errorCount > 0">
        <div class="pf-group-title">
          {{ t('preflight.group.errors') }}
        </div>
        <div
          v-for="issue in report.errors"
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
        </div>
      </template>

      <template v-if="warningCount > 0">
        <div
          class="pf-group-title"
          :class="{ 'has-gap': errorCount > 0 }"
        >
          {{ t('preflight.group.warnings') }}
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
                class="pf-sev-dot is-warning"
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
            v-if="issue.fixable && !isReadOnly"
            class="pf-item-actions"
          >
            <button
              type="button"
              class="pf-fix-btn"
              data-testid="preflight-quick-fix-btn"
              @click.stop="handleQuickFix(issue)"
            >
              ✦ {{ quickFixLabel(issue) }}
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
import { usePreflightStore } from '@/store/preflight'
import { useEditorStore } from '@/store/editor'
import PreflightSecurityHubSection from './PreflightSecurityHubSection.vue'

const { t } = useI18n()
const preflightStore = usePreflightStore()
const editorStore = useEditorStore()

const { checking, report, allPassed, errorCount, warningCount, fixableCount } = storeToRefs(preflightStore)
const isReadOnly = computed(() => Boolean(editorStore.currentFile?.isReadOnly))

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
    case 'unlocalized-remote-image':
      return issue.message || issue.target || 'Unlocalized Remote Image'
    case 'sensitive-secret':
    case 'sensitive-pii':
      return issue.message || 'Sensitive Content Detected'
    case 'glossary-term':
    case 'glossary-cjk-spacing':
      return issue.message || issue.target || 'Glossary Consistency'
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
  preflightStore.applyQuickFix(issue).catch(() => undefined)
}

const handleFixAll = (): void => {
  preflightStore.applyAllQuickFixes().catch(() => undefined)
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
.pf-fix-btn:focus-visible {
  outline: none;
  box-shadow: var(--focus-ring);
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
  font-size: 11px;
  font-weight: 600;
  color: var(--text-tertiary);
  text-transform: uppercase;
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

.pf-item-actions {
  margin-top: 7px;
  display: flex;
  justify-content: flex-end;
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
