<template>
  <aside
    class="agents-lint-panel"
    data-testid="agents-lint-panel"
    :aria-label="t('agentsLint.panelTitle')"
  >
    <header class="agents-lint-header">
      <div class="agents-lint-title-wrap">
        <h2 class="agents-lint-title">
          {{ t('agentsLint.panelTitle') }}
        </h2>
        <span
          v-if="result?.fileName"
          class="agents-lint-filename"
        >
          {{ result.fileName }}
        </span>
      </div>
      <div class="agents-lint-header-actions">
        <button
          type="button"
          class="agents-lint-btn"
          data-testid="agents-lint-refresh"
          :disabled="checkingRoutes"
          @click="store.runLintNow()"
        >
          {{ t('agentsLint.refresh') }}
        </button>
        <button
          type="button"
          class="agents-lint-close"
          data-testid="agents-lint-close"
          :aria-label="t('agentsLint.close')"
          @click="store.closePanel()"
        >
          ×
        </button>
      </div>
    </header>

    <section
      v-if="result"
      class="agents-lint-summary"
      data-testid="agents-lint-summary"
    >
      <div class="agents-lint-metrics">
        <span class="tabular-nums">
          {{ t('agentsLint.metrics', { tokens: result.tokens.toLocaleString(), lines: result.lines }) }}
        </span>
        <span
          v-if="checkingRoutes"
          class="agents-lint-checking"
        >
          {{ t('agentsLint.checkingRoutes') }}
        </span>
      </div>
      <div class="agents-lint-counts">
        <span class="agents-lint-pill is-error tabular-nums">
          {{ t('agentsLint.errorCount', { count: result.errorCount }) }}
        </span>
        <span class="agents-lint-pill is-warning tabular-nums">
          {{ t('agentsLint.warningCount', { count: result.warningCount }) }}
        </span>
        <span class="agents-lint-pill is-info tabular-nums">
          {{ t('agentsLint.infoCount', { count: result.infoCount }) }}
        </span>
      </div>
    </section>

    <div
      v-if="!result || !result.isAgentSpec"
      class="agents-lint-empty"
      data-testid="agents-lint-not-spec"
    >
      {{ t('agentsLint.notAgentSpec') }}
    </div>

    <div
      v-else-if="result.diagnostics.length === 0"
      class="agents-lint-empty is-healthy"
      data-testid="agents-lint-healthy"
    >
      {{ t('agentsLint.allClear') }}
    </div>

    <ul
      v-else
      class="agents-lint-list"
      data-testid="agents-lint-list"
    >
      <li
        v-for="item in result.diagnostics"
        :key="item.id"
        class="agents-lint-item"
      >
        <button
          type="button"
          class="agents-lint-item-btn"
          :data-testid="`agents-lint-item-${item.ruleId}`"
          @click="store.jumpToDiagnostic(item)"
        >
          <span
            class="agents-lint-severity"
            :class="`is-${item.severity}`"
          >
            {{ item.severity.toUpperCase() }}
          </span>
          <span class="agents-lint-item-body">
            <span class="agents-lint-item-msg">{{ formatMessage(item) }}</span>
            <span class="agents-lint-item-meta tabular-nums">
              {{ t('agentsLint.lineNumber', { line: item.line }) }} · {{ item.ruleId }}
            </span>
          </span>
        </button>
      </li>
    </ul>
  </aside>
</template>

<script setup lang="ts">
import { storeToRefs } from 'pinia'
import { useI18n } from 'vue-i18n'
import type { AgentLintDiagnostic } from '@shared/plugins/agentsLint'
import { useAgentsLintStore } from '@/store/agentsLint'

const { t, te } = useI18n()
const store = useAgentsLintStore()
const { result, checkingRoutes } = storeToRefs(store)

function formatMessage (item: AgentLintDiagnostic): string {
  if (te(item.messageKey)) {
    return t(item.messageKey, item.messageParams ?? {})
  }
  return item.defaultMessage
}
</script>

<style scoped>
.agents-lint-panel {
  width: 300px;
  min-width: 260px;
  max-width: 360px;
  height: 100%;
  display: flex;
  flex-direction: column;
  background: var(--surface-elevated, var(--sideBarBgColor));
  border-left: 1px solid var(--border-default, var(--editorColor10));
  color: var(--editorColor);
  font-size: 12px;
  user-select: none;
}

.agents-lint-header {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 8px;
  padding: 10px 12px;
  border-bottom: 1px solid var(--border-default, var(--editorColor10));
}

.agents-lint-title-wrap {
  min-width: 0;
  display: flex;
  flex-direction: column;
  gap: 2px;
}

.agents-lint-title {
  margin: 0;
  font-size: 13px;
  font-weight: 600;
  color: var(--editorColor);
}

.agents-lint-filename {
  font-size: 11px;
  color: var(--editorColor50);
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.agents-lint-header-actions {
  display: flex;
  align-items: center;
  gap: 6px;
}

.agents-lint-btn,
.agents-lint-close {
  border: 1px solid var(--border-default, var(--editorColor10));
  background: transparent;
  color: var(--text-secondary, var(--editorColor60));
  border-radius: var(--radius-sm, 4px);
  padding: 2px 8px;
  font-size: 11px;
  cursor: pointer;
}

.agents-lint-btn:hover,
.agents-lint-close:hover {
  color: var(--text-primary, var(--editorColor));
  background: var(--surface-hover, var(--itemBgColor));
}

.agents-lint-btn:focus-visible,
.agents-lint-close:focus-visible,
.agents-lint-item-btn:focus-visible {
  outline: none;
  box-shadow: var(--focus-ring);
}

.agents-lint-summary {
  padding: 10px 12px;
  border-bottom: 1px solid var(--border-default, var(--editorColor10));
  display: flex;
  flex-direction: column;
  gap: 8px;
}

.agents-lint-metrics {
  display: flex;
  justify-content: space-between;
  color: var(--editorColor60);
  font-size: 11px;
}

.agents-lint-counts {
  display: flex;
  gap: 6px;
  flex-wrap: wrap;
}

.agents-lint-pill {
  padding: 2px 6px;
  border-radius: var(--radius-sm, 4px);
  font-size: 11px;
  font-weight: 500;
}

.agents-lint-pill.is-error {
  color: var(--color-danger-text, #d93025);
  background: var(--color-danger-soft, rgba(217, 48, 37, 0.12));
}

.agents-lint-pill.is-warning {
  color: var(--color-warning-text, #b06000);
  background: var(--color-warning-soft, rgba(242, 153, 0, 0.14));
}

.agents-lint-pill.is-info {
  color: var(--text-secondary, var(--editorColor60));
  background: var(--editorColor10);
}

.agents-lint-empty {
  padding: 20px 14px;
  color: var(--editorColor50);
  line-height: 1.5;
}

.agents-lint-empty.is-healthy {
  color: var(--color-success-text, #188038);
}

.agents-lint-list {
  list-style: none;
  margin: 0;
  padding: 8px;
  overflow-y: auto;
  flex: 1;
  display: flex;
  flex-direction: column;
  gap: 6px;
}

.agents-lint-item-btn {
  width: 100%;
  text-align: left;
  display: flex;
  align-items: flex-start;
  gap: 8px;
  padding: 8px;
  border: 1px solid var(--border-default, var(--editorColor10));
  border-radius: var(--radius-sm, 6px);
  background: transparent;
  color: var(--editorColor);
  cursor: pointer;
}

.agents-lint-item-btn:hover {
  background: var(--surface-hover, var(--itemBgColor));
}

.agents-lint-severity {
  flex-shrink: 0;
  font-size: 10px;
  font-weight: 600;
  padding: 1px 5px;
  border-radius: 3px;
}

.agents-lint-severity.is-error {
  color: var(--color-danger-text, #d93025);
  background: var(--color-danger-soft, rgba(217, 48, 37, 0.12));
}

.agents-lint-severity.is-warning {
  color: var(--color-warning-text, #b06000);
  background: var(--color-warning-soft, rgba(242, 153, 0, 0.14));
}

.agents-lint-severity.is-info {
  color: var(--text-secondary, var(--editorColor60));
  background: var(--editorColor10);
}

.agents-lint-item-body {
  display: flex;
  flex-direction: column;
  gap: 3px;
  min-width: 0;
}

.agents-lint-item-msg {
  line-height: 1.4;
  word-break: break-word;
}

.agents-lint-item-meta {
  font-size: 11px;
  color: var(--editorColor50);
}
</style>
