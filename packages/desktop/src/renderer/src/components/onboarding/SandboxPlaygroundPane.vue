<template>
  <section
    v-if="session && activeStage"
    class="sandbox-playground"
    data-testid="sandbox-playground-pane"
    :aria-label="t('onboarding.sandbox.title')"
  >
    <div
      v-if="session.allCompleted"
      class="sb-complete-capsule"
      data-testid="sandbox-complete-capsule"
      role="status"
    >
      <span>{{ t('onboarding.sandbox.completedBanner') }}</span>
      <button
        type="button"
        class="sb-cta-btn"
        data-testid="sandbox-open-folder-btn"
        @click="openFolderFromSandbox"
      >
        {{ t('recent.openFolder') }}
      </button>
    </div>

    <div class="sb-layout">
      <nav
        class="sb-rail"
        :aria-label="t('onboarding.sandbox.stagesLabel')"
      >
        <button
          v-for="stage in session.stages"
          :key="stage.id"
          type="button"
          class="sb-rail-item"
          :class="{ 'is-active': stage.id === session.activeStageId, 'is-done': stage.completed }"
          :data-testid="`sandbox-rail-${stage.id}`"
          @click="store.selectSandboxStage(stage.id)"
        >
          <span class="sb-rail-engine">E{{ stage.engine }}</span>
          <span class="sb-rail-label">{{ stage.title }}</span>
          <span
            v-if="stage.completed"
            class="sb-rail-check"
            aria-hidden="true"
          >✓</span>
        </button>
      </nav>

      <div class="sb-stage-card">
        <div class="sb-stage-header">
          <div>
            <h2>{{ activeStage.title }}</h2>
            <p>{{ activeStage.instruction }}</p>
          </div>
          <code class="sb-virtual-path">{{ activeStage.targetVirtualPath }}</code>
        </div>

        <!-- Stage 1: Engine 1 Inline Review -->
        <div
          v-if="activeStage.id === 'stage-1'"
          class="sb-demo-box"
        >
          <div class="sb-diff-block">
            <div class="sb-diff-del">
              - {{ t('onboarding.sandbox.stage1Old') }}
            </div>
            <div class="sb-diff-add">
              + {{ t('onboarding.sandbox.stage1New') }}
            </div>
            <div class="sb-lock-span">
              🔒 {{ t('onboarding.sandbox.stage1Lock') }}
            </div>
          </div>
          <div class="sb-demo-actions">
            <button
              type="button"
              class="sb-cta-btn"
              data-testid="sandbox-stage1-accept"
              @click="finishStage1('accepted')"
            >
              {{ t('onboarding.sandbox.stage1Accept') }}
            </button>
            <button
              type="button"
              class="sb-sec-btn"
              data-testid="sandbox-stage1-reject"
              @click="finishStage1('rejected')"
            >
              {{ t('onboarding.sandbox.stage1Reject') }}
            </button>
          </div>
        </div>

        <!-- Stage 2: Engine 2 Live Table Formula & SVG Chart -->
        <div
          v-else-if="activeStage.id === 'stage-2'"
          class="sb-demo-box"
        >
          <div class="sb-table-grid">
            <label class="sb-field">
              <span>{{ t('onboarding.sandbox.stage2Q1Label') }}</span>
              <input
                v-model.number="q1Value"
                type="number"
                min="10"
                max="999"
                class="sb-num-input"
                data-testid="sandbox-stage2-input"
                @input="handleFormulaChange"
              >
            </label>
            <div class="sb-sum-box">
              <span>=SUM(Q1, Q2)</span>
              <strong
                class="tabular-nums"
                data-testid="sandbox-stage2-sum"
              >{{ q1Value + 180 }}</strong>
            </div>
          </div>
          <svg
            width="240"
            height="64"
            viewBox="0 0 240 64"
            class="sb-mini-svg"
            aria-hidden="true"
          >
            <rect
              x="16"
              :y="60 - Math.min(52, Math.round(q1Value / 6))"
              width="48"
              :height="Math.min(52, Math.round(q1Value / 6))"
              rx="4"
              fill="var(--color-accent)"
            />
            <rect
              x="92"
              y="30"
              width="48"
              height="30"
              rx="4"
              fill="var(--color-info)"
            />
            <rect
              x="168"
              :y="60 - Math.min(56, Math.round((q1Value + 180) / 10))"
              width="48"
              :height="Math.min(56, Math.round((q1Value + 180) / 10))"
              rx="4"
              fill="var(--color-success)"
            />
          </svg>
        </div>

        <!-- Stage 3: Engine 3 Filter-to-View Kanban -->
        <div
          v-else-if="activeStage.id === 'stage-3'"
          class="sb-demo-box"
        >
          <div class="sb-demo-actions">
            <button
              type="button"
              class="sb-sec-btn"
              data-testid="sandbox-stage3-morph-kanban"
              @click="kanbanMorphed = true"
            >
              {{ kanbanMorphed ? t('onboarding.sandbox.stage3KanbanOn') : t('onboarding.sandbox.stage3SwitchKanban') }}
            </button>
            <button
              type="button"
              class="sb-cta-btn"
              data-testid="sandbox-stage3-move-card"
              @click="moveKanbanCard"
            >
              {{ t('onboarding.sandbox.stage3MoveCard') }}
            </button>
          </div>
          <div class="sb-kanban-cols">
            <div class="sb-kanban-col">
              <strong>Todo</strong>
              <span
                v-if="cardColumn === 'todo'"
                class="sb-kanban-card"
              >{{ t('onboarding.sandbox.stage3CardTitle') }}</span>
            </div>
            <div class="sb-kanban-col">
              <strong>Doing</strong>
              <span
                v-if="cardColumn === 'doing'"
                class="sb-kanban-card"
              >{{ t('onboarding.sandbox.stage3CardTitle') }}</span>
            </div>
          </div>
        </div>

        <!-- Stage 4: Engine 4 Outline Reorder & Delivery Preview -->
        <div
          v-else-if="activeStage.id === 'stage-4'"
          class="sb-demo-box"
        >
          <ul class="sb-outline-list">
            <li
              v-for="heading in outlineItems"
              :key="heading"
              class="sb-outline-item"
            >
              {{ heading }}
            </li>
          </ul>
          <div class="sb-demo-actions">
            <button
              type="button"
              class="sb-cta-btn"
              data-testid="sandbox-stage4-reorder"
              @click="reorderOutline"
            >
              {{ t('onboarding.sandbox.stage4ReorderBtn') }}
            </button>
          </div>
        </div>

        <!-- Stage 5: Engine 5 Preflight Safety Gate Redaction -->
        <div
          v-else
          class="sb-demo-box"
        >
          <pre
            class="sb-virtual-doc"
            data-testid="sandbox-stage5-preview"
          >{{ activeFileContent }}</pre>
          <div class="sb-demo-actions">
            <button
              type="button"
              class="sb-cta-btn"
              data-testid="sandbox-stage5-redact"
              @click="redactMockSecret"
            >
              {{ t('onboarding.sandbox.stage5RedactBtn') }}
            </button>
          </div>
        </div>
      </div>
    </div>
  </section>
</template>

<script setup lang="ts">
import { computed, ref, watch } from 'vue'
import { storeToRefs } from 'pinia'
import { useI18n } from 'vue-i18n'
import { useOnboardingDiscoveryStore } from '@/store/onboardingDiscovery'

const { t } = useI18n()
const store = useOnboardingDiscoveryStore()
const { sandboxSession: session, activeStage } = storeToRefs(store)

const q1Value = ref(120)
const kanbanMorphed = ref(false)
const cardColumn = ref<'todo' | 'doing'>('todo')
const outlineItems = ref<string[]>(['# Chapter 1 Context', '## Chapter 2 Details'])

const activeFileContent = computed(() => {
  const path = activeStage.value?.targetVirtualPath
  return session.value?.files.find((f) => f.virtualPath === path)?.content ?? ''
})

watch(
  () => session.value?.completedCount,
  (count) => {
    if (count === 0) {
      q1Value.value = 120
      kanbanMorphed.value = false
      cardColumn.value = 'todo'
      outlineItems.value = ['# Chapter 1 Context', '## Chapter 2 Details']
    }
  }
)

function finishStage1 (decision: 'accepted' | 'rejected'): void {
  if (!activeStage.value) return
  store.updateSandboxFile(
    activeStage.value.targetVirtualPath,
    decision === 'accepted'
      ? '# Proposal\n\nCache TTL updated to 300s.\n<!-- inkiva:lock -->Core security constraint<!-- /inkiva:lock -->\n'
      : '# Proposal\n\nCache TTL kept at 60s.\n<!-- inkiva:lock -->Core security constraint<!-- /inkiva:lock -->\n'
  )
  store.completeSandboxStage('stage-1')
}

function handleFormulaChange (): void {
  if (!activeStage.value) return
  store.updateSandboxFile(
    activeStage.value.targetVirtualPath,
    `| Core | ${q1Value.value} | 180 |\n| Total | =SUM(${q1Value.value}, 180) |\n`
  )
  if (q1Value.value !== 120) store.completeSandboxStage('stage-2')
}

function moveKanbanCard (): void {
  if (!activeStage.value) return
  kanbanMorphed.value = true
  cardColumn.value = cardColumn.value === 'todo' ? 'doing' : 'todo'
  store.updateSandboxFile(
    activeStage.value.targetVirtualPath,
    `---\nstatus: ${cardColumn.value}\n---\n# Sandbox Kanban Card\n`
  )
  store.completeSandboxStage('stage-3')
}

function reorderOutline (): void {
  if (!activeStage.value) return
  outlineItems.value = [...outlineItems.value].reverse()
  store.updateSandboxFile(activeStage.value.targetVirtualPath, outlineItems.value.join('\n\n'))
  store.completeSandboxStage('stage-4')
}

function redactMockSecret (): void {
  if (!activeStage.value) return
  const next = activeFileContent.value.replace(/sk-sandbox-[a-zA-Z0-9]+/g, 'sk-sandbox-***[REDACTED]')
  store.updateSandboxFile(activeStage.value.targetVirtualPath, next)
  store.completeSandboxStage('stage-5')
}

function openFolderFromSandbox (): void {
  store.exitSandbox()
  window.electron.commands.openFolderDialog()
}
</script>

<style scoped>
.sandbox-playground {
  flex: 1;
  min-width: 0;
  min-height: 0;
  overflow: auto;
  padding: 16px 20px;
  background: var(--surface-editor);
  color: var(--text-primary);
}
.sb-complete-capsule {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 12px;
  margin-bottom: 12px;
  padding: 8px 12px;
  border-radius: var(--radius-md);
  background: var(--color-success-soft);
  color: var(--color-success-text);
  font-size: 13px;
}
.sb-layout {
  display: grid;
  grid-template-columns: 220px minmax(0, 1fr);
  gap: 16px;
}
.sb-rail {
  display: flex;
  flex-direction: column;
  gap: 6px;
}
.sb-rail-item {
  display: flex;
  align-items: center;
  gap: 8px;
  padding: 8px 10px;
  border: 1px solid var(--border-default);
  border-radius: var(--radius-md);
  background: var(--surface-chrome);
  color: var(--text-secondary);
  font-size: 12px;
  text-align: left;
  cursor: pointer;
}
.sb-rail-item.is-active {
  border-color: var(--color-accent);
  color: var(--text-primary);
  background: var(--color-accent-soft);
}
.sb-rail-engine {
  font-weight: var(--font-weight-semibold);
  color: var(--color-accent-text);
}
.sb-rail-label {
  flex: 1;
  min-width: 0;
}
.sb-rail-check {
  color: var(--color-success-text);
  font-weight: 700;
}
.sb-stage-card {
  padding: 16px;
  border: 1px solid var(--border-default);
  border-radius: var(--radius-md);
  background: var(--surface-chrome);
}
.sb-stage-header {
  display: flex;
  justify-content: space-between;
  align-items: flex-start;
  gap: 12px;
  margin-bottom: 14px;
}
.sb-stage-header h2 {
  margin: 0 0 4px;
  font-size: 16px;
}
.sb-stage-header p {
  margin: 0;
  font-size: 13px;
  color: var(--text-secondary);
}
.sb-virtual-path {
  font-size: 11px;
  color: var(--text-tertiary);
}
.sb-demo-box {
  display: flex;
  flex-direction: column;
  gap: 12px;
}
.sb-diff-block,
.sb-virtual-doc {
  padding: 10px 12px;
  border-radius: var(--radius-sm);
  background: var(--surface-editor);
  border: 1px solid var(--border-subtle);
  font-size: 12px;
  margin: 0;
}
.sb-diff-del {
  color: var(--color-danger-text);
}
.sb-diff-add {
  color: var(--color-success-text);
}
.sb-lock-span {
  margin-top: 6px;
  color: var(--text-tertiary);
}
.sb-demo-actions,
.sb-table-grid,
.sb-kanban-cols {
  display: flex;
  gap: 10px;
  align-items: center;
}
.sb-kanban-col {
  flex: 1;
  padding: 10px;
  border-radius: var(--radius-sm);
  border: 1px solid var(--border-subtle);
  background: var(--surface-editor);
  display: flex;
  flex-direction: column;
  gap: 6px;
  font-size: 12px;
}
.sb-kanban-card,
.sb-outline-item {
  padding: 6px 8px;
  border-radius: var(--radius-sm);
  background: var(--color-accent-soft);
  color: var(--text-primary);
  font-size: 12px;
}
.sb-outline-list {
  list-style: none;
  margin: 0;
  padding: 0;
  display: flex;
  flex-direction: column;
  gap: 6px;
}
.sb-field {
  display: flex;
  align-items: center;
  gap: 8px;
  font-size: 13px;
}
.sb-num-input {
  width: 88px;
  padding: 4px 8px;
  border: 1px solid var(--border-default);
  border-radius: var(--radius-sm);
  background: var(--surface-editor);
  color: var(--text-primary);
}
.sb-sum-box {
  display: flex;
  align-items: center;
  gap: 8px;
  padding: 6px 10px;
  border-radius: var(--radius-sm);
  background: var(--surface-editor);
  font-size: 13px;
}
.sb-cta-btn {
  padding: 6px 12px;
  border: none;
  border-radius: var(--radius-sm);
  background: var(--color-accent-solid);
  color: #ffffff;
  font-size: 12px;
  cursor: pointer;
}
.sb-sec-btn {
  padding: 6px 12px;
  border: 1px solid var(--border-default);
  border-radius: var(--radius-sm);
  background: var(--surface-editor);
  color: var(--text-primary);
  font-size: 12px;
  cursor: pointer;
}
@media (max-width: 720px) {
  .sb-layout {
    grid-template-columns: 1fr;
  }
}
</style>
