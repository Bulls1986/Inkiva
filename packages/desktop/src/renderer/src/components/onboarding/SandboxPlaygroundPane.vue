<template>
  <section
    v-if="session && activeStage"
    class="sb-pane"
    data-testid="sandbox-playground-pane"
    :aria-label="t('onboarding.sandbox.title')"
  >
    <div
      v-if="session.allCompleted"
      class="sb-done"
      data-testid="sandbox-complete-capsule"
      role="status"
    >
      <span>{{ t('onboarding.sandbox.completedBanner') }}</span>
      <button
        type="button"
        class="sb-cta"
        data-testid="sandbox-open-folder-btn"
        @click="openFolderFromSandbox"
      >
        {{ t('recent.openFolder') }}
      </button>
    </div>
    <div class="sb-grid">
      <nav
        class="sb-rail"
        :aria-label="t('onboarding.sandbox.stagesLabel')"
      >
        <button
          v-for="s in session.stages"
          :key="s.id"
          type="button"
          class="sb-tab"
          :class="{ 'is-active': s.id === session.activeStageId, 'is-done': s.completed }"
          :data-testid="`sandbox-rail-${s.id}`"
          @click="store.selectSandboxStage(s.id)"
        >
          <span class="sb-eng">E{{ s.engine }}</span>
          <span class="sb-lbl">{{ s.title }}</span>
          <span
            v-if="s.completed"
            class="sb-ok"
            aria-hidden="true"
          >✓</span>
        </button>
      </nav>
      <div class="sb-card">
        <div class="sb-head">
          <div>
            <h2>{{ activeStage.title }}</h2>
            <p>{{ activeStage.instruction }}</p>
          </div>
          <code class="sb-path">{{ activeStage.targetVirtualPath }}</code>
        </div>
        <div
          v-if="activeStage.id === 'stage-1'"
          class="sb-box"
        >
          <div class="sb-doc">
            <div class="sb-del">
              - {{ t('onboarding.sandbox.stage1Old') }}
            </div>
            <div class="sb-add">
              + {{ t('onboarding.sandbox.stage1New') }}
            </div>
            <div class="sb-lock">
              🔒 {{ t('onboarding.sandbox.stage1Lock') }}
            </div>
          </div>
          <div class="sb-row">
            <button
              type="button"
              class="sb-cta"
              data-testid="sandbox-stage1-accept"
              @click="finishStage1('accepted')"
            >
              {{ t('onboarding.sandbox.stage1Accept') }}
            </button>
            <button
              type="button"
              class="sb-sec"
              data-testid="sandbox-stage1-reject"
              @click="finishStage1('rejected')"
            >
              {{ t('onboarding.sandbox.stage1Reject') }}
            </button>
          </div>
        </div>
        <div
          v-else-if="activeStage.id === 'stage-2'"
          class="sb-box"
        >
          <div class="sb-row">
            <label class="sb-fld">
              <span>{{ t('onboarding.sandbox.stage2Q1Label') }}</span>
              <input
                v-model.number="q1Value"
                type="number"
                min="10"
                max="999"
                class="sb-num"
                data-testid="sandbox-stage2-input"
                @input="handleFormulaChange"
              >
            </label>
            <div class="sb-sum">
              <span>=SUM(Q1, Q2)</span>
              <strong
                class="tabular-nums"
                data-testid="sandbox-stage2-sum"
              >{{ q1Value + 180 }}</strong>
            </div>
          </div>
          <div
            class="sb-bars"
            aria-hidden="true"
          >
            <i
              v-for="(h, i) in [q1Value / 6, 30, (q1Value + 180) / 10]"
              :key="i"
              :style="{ height: `${Math.min(54, Math.round(h))}px` }"
            />
          </div>
        </div>
        <div
          v-else-if="activeStage.id === 'stage-3'"
          class="sb-box"
        >
          <div class="sb-row">
            <button
              type="button"
              class="sb-sec"
              data-testid="sandbox-stage3-morph-kanban"
              @click="kanbanMorphed = true"
            >
              {{ kanbanMorphed ? t('onboarding.sandbox.stage3KanbanOn') : t('onboarding.sandbox.stage3SwitchKanban') }}
            </button>
            <button
              type="button"
              class="sb-cta"
              data-testid="sandbox-stage3-move-card"
              @click="moveKanbanCard"
            >
              {{ t('onboarding.sandbox.stage3MoveCard') }}
            </button>
          </div>
          <div class="sb-row">
            <div
              v-for="col in (['todo', 'doing'] as const)"
              :key="col"
              class="sb-col"
            >
              <strong>{{ col === 'todo' ? 'Todo' : 'Doing' }}</strong>
              <span
                v-if="cardColumn === col"
                class="sb-chip"
              >{{ t('onboarding.sandbox.stage3CardTitle') }}</span>
            </div>
          </div>
        </div>
        <div
          v-else-if="activeStage.id === 'stage-4'"
          class="sb-box"
        >
          <ul class="sb-ul">
            <li
              v-for="h in outlineItems"
              :key="h"
              class="sb-chip"
            >
              {{ h }}
            </li>
          </ul>
          <div class="sb-row">
            <button
              type="button"
              class="sb-cta"
              data-testid="sandbox-stage4-reorder"
              @click="reorderOutline"
            >
              {{ t('onboarding.sandbox.stage4ReorderBtn') }}
            </button>
          </div>
        </div>
        <div
          v-else
          class="sb-box"
        >
          <pre
            class="sb-doc"
            data-testid="sandbox-stage5-preview"
          >{{ activeFileContent }}</pre>
          <div class="sb-row">
            <button
              type="button"
              class="sb-cta"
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
import './onboarding.css'

const { t } = useI18n()
const store = useOnboardingDiscoveryStore()
const { sandboxSession: session, activeStage } = storeToRefs(store)
const defaultOutline = (): string[] => [t('onboarding.sandbox.stage4Chapter1'), t('onboarding.sandbox.stage4Chapter2')]
const q1Value = ref(120)
const kanbanMorphed = ref(false)
const cardColumn = ref<'todo' | 'doing'>('todo')
const outlineItems = ref<string[]>(defaultOutline())
const activeFileContent = computed(() => session.value?.files.find((f) => f.virtualPath === activeStage.value?.targetVirtualPath)?.content ?? '')

watch(() => [session.value?.completedCount, session.value?.locale] as const, ([count]) => {
  if (count === 0) {
    q1Value.value = 120
    kanbanMorphed.value = false
    cardColumn.value = 'todo'
    outlineItems.value = defaultOutline()
  }
})

function finishStage1 (decision: 'accepted' | 'rejected'): void {
  if (!activeStage.value) return
  store.updateSandboxFile(activeStage.value.targetVirtualPath, `# Proposal\nCache TTL: ${decision === 'accepted' ? '300s' : '60s'}\n`)
  store.completeSandboxStage('stage-1')
}
function handleFormulaChange (): void {
  if (!activeStage.value) return
  store.updateSandboxFile(activeStage.value.targetVirtualPath, `| Core | ${q1Value.value} | 180 |`)
  if (q1Value.value !== 120) store.completeSandboxStage('stage-2')
}
function moveKanbanCard (): void {
  if (!activeStage.value) return
  kanbanMorphed.value = true
  cardColumn.value = cardColumn.value === 'todo' ? 'doing' : 'todo'
  store.updateSandboxFile(activeStage.value.targetVirtualPath, `---\nstatus: ${cardColumn.value}\n---`)
  store.completeSandboxStage('stage-3')
}
function reorderOutline (): void {
  if (!activeStage.value) return
  outlineItems.value = [...outlineItems.value].reverse()
  store.updateSandboxFile(activeStage.value.targetVirtualPath, outlineItems.value.join('\n'))
  store.completeSandboxStage('stage-4')
}
function redactMockSecret (): void {
  if (!activeStage.value) return
  store.updateSandboxFile(activeStage.value.targetVirtualPath, activeFileContent.value.replace(/sk-sandbox-[a-zA-Z0-9]+/g, 'sk-sandbox-***[REDACTED]'))
  store.completeSandboxStage('stage-5')
}
function openFolderFromSandbox (): void {
  store.exitSandbox({ restoreSuspended: false })
  window.electron.commands.openFolderDialog()
}
</script>
