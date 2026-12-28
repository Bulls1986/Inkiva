<template>
  <footer
    class="editor-statusbar"
    data-testid="editor-statusbar"
    role="contentinfo"
  >
    <div class="statusbar-left">
      <span
        v-if="currentFile?.recoveredCopy"
        class="statusbar-recovered-copy-badge"
        :title="t('editor.recoveredCopy.unlinked')"
      >
        {{ t('editor.recoveredCopy.unlinked') }}
      </span>
      <button
        v-if="currentFile && (isReadOnly || isOsReadOnlyInMemory)"
        type="button"
        class="statusbar-pill statusbar-readonly-pill"
        :class="{
          'is-readonly': isReadOnly,
          'is-user-readonly': isReadOnly && !isOsReadOnly,
          'is-os-readonly': isOsReadOnly,
          'is-os-readonly-memory': isOsReadOnlyInMemory
        }"
        data-testid="statusbar-readonly-toggle"
        :disabled="!currentFile.pathname"
        :aria-pressed="isReadOnly"
        :title="readOnlyTooltip"
        @click="toggleReadOnly"
      >
        <el-icon :size="12">
          <Lock v-if="isReadOnly" />
          <Unlock v-else />
        </el-icon>
        <span>{{ readOnlyBadgeLabel }}</span>
      </button>
      <button
        v-if="showReadOnlyBlockedHint && !isOsReadOnly"
        type="button"
        class="statusbar-pill statusbar-readonly-hint"
        data-testid="statusbar-readonly-hint"
        @click="unlockReadOnly"
      >
        <span>{{ t('statusBar.readOnlyBlockedHint') }}</span>
      </button>
      <button
        v-if="currentFile && !currentSaveFailure"
        ref="saveStatusBtnRef"
        type="button"
        class="statusbar-pill statusbar-save-status-pill"
        :class="`is-${currentSaveStatus.kind}`"
        data-testid="statusbar-save-status"
        :aria-expanded="saveStatusPopoverOpen"
        :aria-haspopup="true"
        @click="toggleSaveStatusPopover"
      >
        <span aria-hidden="true">{{ saveStatusGlyph }}</span>
        <span>{{ saveStatusLabel }}</span>
      </button>
      <button
        v-if="currentSaveFailure"
        type="button"
        class="statusbar-pill statusbar-save-error-pill is-save-error"
        data-testid="statusbar-save-error-pill"
        :title="currentSaveFailure.summary"
        @click="editorStore.OPEN_SAVE_FAILURE_MODAL(currentSaveFailure.tabId)"
      >
        <span aria-hidden="true">⚠</span>
        <span>{{ t('saveStatus.error') }}</span>
      </button>
      <button
        v-if="showBlockedRemoteImagesPill"
        type="button"
        class="statusbar-pill statusbar-remote-image-pill tabular-nums"
        data-testid="statusbar-remote-image-pill"
        :title="t('statusBar.remoteImagesBlockedTooltip')"
        @click="reopenRemoteImagesBanner"
      >
        <span>{{ t('statusBar.remoteImagesBlockedPill', { count: blockedRemoteImagesCount }) }}</span>
      </button>
      <div
        v-if="showExternalSyncNotice"
        class="statusbar-pill statusbar-external-sync"
        data-testid="statusbar-external-sync-notice"
        role="status"
      >
        <span>{{ t('statusBar.externalSyncNotice') }}</span>
        <button
          type="button"
          class="statusbar-sync-link"
          data-testid="statusbar-external-sync-diff"
          @click="openExternalSyncDiff"
        >
          {{ t('statusBar.viewDiff') }}
        </button>
        <button
          type="button"
          class="statusbar-sync-link"
          data-testid="statusbar-external-sync-restore"
          @click="restoreExternalSync"
        >
          {{ t('saveStatus.restorePrevious') }}
        </button>
        <button
          type="button"
          class="statusbar-sync-dismiss"
          :aria-label="t('statusBar.dismiss')"
          @click="dismissExternalSyncNotice"
        >
          ×
        </button>
      </div>
      <button
        v-if="isPlainTextDocument"
        type="button"
        class="statusbar-pill statusbar-source-exit"
        data-testid="statusbar-source-exit"
        :disabled="isPlainTextDocument"
        :title="t('statusBar.plainTextTooltip')"
        @click="exitSourceMode"
      >
        <span
          class="statusbar-source-dot"
          aria-hidden="true"
        />
        <span>{{ t('statusBar.plainTextMode') }}</span>
      </button>
      <button
        v-if="showGitStatusPill"
        type="button"
        class="statusbar-pill statusbar-git-pill tabular-nums"
        data-testid="statusbar-git-diff-pill"
        :title="t('git.diff.compareHead')"
        @click="openGitHeadDiff"
      >
        <span>{{ gitStatusPillLabel }}</span>
      </button>
      <span
        v-if="transformFeedbackText"
        class="statusbar-pill statusbar-transform-feedback"
        data-testid="statusbar-transform-feedback"
        role="status"
      >
        {{ transformFeedbackText }}
      </span>
    </div>

    <div class="statusbar-right">
      <button
        v-if="showAuthorshipPill"
        type="button"
        class="statusbar-pill statusbar-authorship-pill tabular-nums"
        :class="{ 'is-active': authorshipDrawerOpen }"
        data-testid="statusbar-authorship-pill"
        :aria-pressed="authorshipDrawerOpen"
        :title="t('authorship.capsuleTooltip')"
        @click="toggleAuthorshipDrawer"
      >
        <span class="statusbar-authorship-text">{{ authorshipCapsuleLabel }}</span>
      </button>

      <button
        v-if="agentsLintBadgeVisible"
        type="button"
        class="statusbar-pill statusbar-agents-lint-pill tabular-nums"
        :class="agentsLintBadgeClass"
        data-testid="statusbar-agents-lint-badge"
        :aria-pressed="agentsLintPanelOpen"
        :title="t('agentsLint.badgeTooltip')"
        @click="toggleAgentsLintPanel"
      >
        <span>{{ agentsLintBadgeLabel }}</span>
      </button>

      <button
        v-if="showEncryptionPill"
        type="button"
        class="statusbar-pill statusbar-encryption-pill"
        data-testid="statusbar-encryption-pill"
        :title="t('encryption.statusTooltip')"
        :aria-label="t('encryption.statusTooltip')"
        @click="lockEncryptedDocument"
      >
        <el-icon :size="12">
          <Lock />
        </el-icon>
        <span class="statusbar-encryption-label">{{ t('encryption.statusPill') }}</span>
      </button>

      <button
        v-if="currentFile && (preflightErrorCount > 0 || preflightWarningCount > 0 || preflightDrawerOpen)"
        type="button"
        class="statusbar-pill statusbar-preflight-pill tabular-nums"
        :class="[preflightHealthClass, { 'is-active': preflightDrawerOpen }]"
        data-testid="statusbar-preflight-pill"
        :aria-pressed="preflightDrawerOpen"
        :title="preflightBadgeTooltip"
        :aria-label="preflightBadgeTooltip"
        @click="togglePreflightDrawer"
      >
        <span
          class="preflight-health-dot"
          aria-hidden="true"
        />
        <span class="statusbar-preflight-label">{{ preflightBadgeLabel }}</span>
      </button>

      <update-status-bar :inline="true" />

      <button
        v-if="wordCount"
        type="button"
        class="statusbar-item statusbar-word-count tabular-nums"
        data-testid="statusbar-word-count"
        :aria-expanded="wordGoalPopoverOpen"
        :aria-haspopup="true"
        :title="wordCountTooltip"
        @click="toggleWordGoalPopover"
        @contextmenu.prevent="openWordGoalPopover"
      >
        <span class="word-count-full">{{ formattedWordCount }}</span>
        <span class="word-count-compact">{{ formattedCompactWordCount }}</span>
      </button>

      <button
        v-if="wordGoalProgress"
        type="button"
        class="statusbar-item statusbar-word-goal-pill tabular-nums"
        :class="{ 'is-reached': wordGoalProgress.reached }"
        data-testid="statusbar-word-goal-ring"
        :aria-label="wordGoalTooltip"
        :aria-expanded="wordGoalPopoverOpen"
        :title="wordGoalTooltip"
        @click="toggleWordGoalPopover"
      >
        <svg
          class="word-goal-svg"
          width="14"
          height="14"
          viewBox="0 0 14 14"
          aria-hidden="true"
        >
          <circle
            class="word-goal-track"
            cx="7"
            cy="7"
            r="5"
          />
          <circle
            class="word-goal-arc"
            cx="7"
            cy="7"
            r="5"
            :stroke-dasharray="wordGoalProgress.strokeDasharray"
            :stroke-dashoffset="wordGoalProgress.strokeDashoffset"
          />
        </svg>
        <span class="word-goal-pct">{{ wordGoalProgress.displayPct }}%</span>
        <span class="word-goal-detail">
          ({{ wordGoalProgress.current.toLocaleString() }}/{{ wordGoalProgress.target.toLocaleString() }})
        </span>
      </button>

      <div
        class="statusbar-modes"
        role="group"
        :aria-label="t('menu.view.view')"
      >
        <button
          type="button"
          class="statusbar-mode-pill"
          :class="{ 'is-active': sourceCode || isPlainTextDocument }"
          data-testid="statusbar-mode-source"
          :disabled="isPlainTextDocument"
          :aria-pressed="sourceCode || isPlainTextDocument"
          :title="isPlainTextDocument ? t('statusBar.plainTextTooltip') : t('statusBar.sourceTooltip')"
          @click="toggleViewMode('sourceCode')"
        >
          {{ t('statusBar.sourceLabel') }}
        </button>
        <button
          type="button"
          class="statusbar-mode-pill"
          :class="{ 'is-active': focus }"
          data-testid="statusbar-mode-focus"
          :disabled="sourceCode"
          :aria-pressed="focus"
          :title="t('statusBar.focusTooltip')"
          @click="toggleViewMode('focus')"
        >
          {{ t('statusBar.focusLabel') }}
        </button>
        <button
          type="button"
          class="statusbar-mode-pill"
          :class="{ 'is-active': typewriter }"
          data-testid="statusbar-mode-typewriter"
          :disabled="sourceCode"
          :aria-pressed="typewriter"
          :title="t('statusBar.typewriterTooltip')"
          @click="toggleViewMode('typewriter')"
        >
          {{ t('statusBar.typewriterLabel') }}
        </button>
      </div>

      <div
        v-if="spellcheckerEnabled || spellPopoverOpen"
        ref="spellWrapRef"
        class="statusbar-spellcheck-wrap"
      >
        <button
          type="button"
          class="statusbar-mode-pill statusbar-spellcheck-pill"
          :class="{ 'is-active': spellcheckerEnabled }"
          data-testid="statusbar-spellcheck-pill"
          :aria-expanded="spellPopoverOpen"
          :aria-haspopup="true"
          :title="t('statusBar.spellcheck.pillTooltip')"
          @click="toggleSpellPopover"
          @contextmenu.prevent="toggleSpellcheckerEnabled"
        >
          <span
            class="statusbar-spellcheck-dot"
            :class="{ 'is-enabled': spellcheckerEnabled }"
            aria-hidden="true"
          />
          <span>ABC</span>
        </button>

        <section
          v-if="spellPopoverOpen"
          class="spellcheck-popover"
          data-testid="statusbar-spellcheck-popover"
          role="dialog"
          :aria-label="t('statusBar.spellcheck.title')"
        >
          <header class="spellcheck-popover__head">
            <span class="spellcheck-popover__title">{{ t('statusBar.spellcheck.title') }}</span>
            <button
              type="button"
              role="switch"
              class="spellcheck-switch"
              :class="{ 'is-on': spellcheckerEnabled }"
              :aria-checked="spellcheckerEnabled"
              :aria-label="t('statusBar.spellcheck.title')"
              data-testid="spellcheck-popover-toggle"
              @click="toggleSpellcheckerEnabled"
            >
              <span class="spellcheck-switch__knob" />
            </button>
          </header>

          <div
            v-if="isOsx"
            class="spellcheck-popover__mac"
            data-testid="spellcheck-popover-macos"
          >
            <p class="spellcheck-info-box">
              {{ t('statusBar.spellcheck.macNotice') }}
            </p>
          </div>

          <div
            v-else
            class="spellcheck-popover__win"
            data-testid="spellcheck-popover-windows"
          >
            <div class="spellcheck-popover__hint">
              {{ t('statusBar.spellcheck.winHint') }}
            </div>

            <div
              v-if="downloadErrorMessage"
              class="spellcheck-popover__error"
              role="alert"
              data-testid="spellcheck-download-error"
            >
              {{ downloadErrorMessage }}
            </div>

            <div class="spellcheck-lang-list">
              <label
                v-for="item in dictionaryItems"
                :key="item.code"
                class="spellcheck-lang-row"
                :data-testid="`spellcheck-lang-${item.code}`"
              >
                <span class="spellcheck-lang-row__left">
                  <input
                    type="checkbox"
                    :checked="selectedLangSet.has(item.code)"
                    :disabled="isLastSelected(item.code)"
                    :aria-label="item.label"
                    @change="toggleDictionaryLanguage(item.code)"
                  >
                  <span class="spellcheck-lang-row__name">{{ item.label }}</span>
                </span>
                <span
                  class="spellcheck-lang-badge"
                  :class="item.cached ? 'is-cached' : 'is-remote'"
                >
                  {{
                    item.cached
                      ? t('statusBar.spellcheck.cachedBadge')
                      : t('statusBar.spellcheck.downloadBadge')
                  }}
                </span>
              </label>
            </div>
          </div>
        </section>
      </div>
    </div>

    <WordGoalPopover
      v-if="wordGoalPopoverOpen"
      :current-goal="activeWordGoal"
      :word-count="wordCount ?? null"
      :token-label="currentFile ? formattedTokenCount : ''"
      :line-ending="currentFile ? lineEndingLabel : ''"
      :copied-path-ref="copiedPathRef"
      @save="handleSaveWordGoal"
      @clear="handleClearWordGoal"
      @copy-token-ref="copyPathLineRef"
      @toggle-eol="toggleLineEnding"
      @close="wordGoalStore.closePopover()"
    />
    <SaveStatusPopover
      v-if="saveStatusPopoverOpen && currentFile"
      :open="saveStatusPopoverOpen"
      :status="currentSaveStatus"
      :pathname="currentFile.pathname || ''"
      :filename="currentFile.filename"
      :auto-save-enabled="Boolean(preferencesStore.autoSave)"
      :is-mac="isOsx"
      @close="closeSaveStatusPopover"
      @recover="currentSaveFailure && (closeSaveStatusPopover(), editorStore.OPEN_SAVE_FAILURE_MODAL(currentSaveFailure.tabId))"
      @save-now="currentFile && (closeSaveStatusPopover(), editorStore.FILE_SAVE(currentFile.id))"
      @save-as="currentFile && (closeSaveStatusPopover(), editorStore.FILE_SAVE_AS(currentFile.id))"
      @reveal="revealCurrentFile"
      @copy-content="copyCurrentContent"
      @open-settings="openSaveSettings"
      @view-reload-diff="() => { closeSaveStatusPopover(); openExternalSyncDiff() }"
      @restore-reload="() => { closeSaveStatusPopover(); restoreExternalSync() }"
    />
  </footer>
</template>

<script setup lang="ts">
import { computed, defineAsyncComponent, nextTick, onBeforeUnmount, onMounted, ref, watch } from 'vue'
import { useI18n } from 'vue-i18n'
import { storeToRefs } from 'pinia'
import { estimateTokensHeuristic, formatPathLineRef } from '@inkiva/doc-core'
import type { SpellcheckerDictionaryEventPayload } from '@shared/types/ipc'
import { isPlainTextDocumentPath } from '@shared/plainTextFiles'
import bus from '@/bus'
import { Lock, Unlock } from '@element-plus/icons-vue'
import { useEditorStore } from '@/store/editor'
import { useDocumentIntelligenceStore } from '@/store/documentIntelligence'
import { useGitStore } from '@/store/git'
import { useAuthorshipStore } from '@/store/authorship'
import { usePreferencesStore } from '@/store/preferences'
import { useProjectStore } from '@/store/project'
import { useAgentsLintStore } from '@/store/agentsLint'
import { usePreflightStore } from '@/store/preflight'
import { useWordGoalStore } from '@/store/wordGoal'
import { computeWordGoalProgress } from '@shared/wordGoal/wordGoalEngine'
import type { WordGoalSaveInput } from '@shared/types/wordGoal'
import { isOsx as checkIsOsx } from '@/util'
import { SpellChecker } from '@/spellchecker'
import { getLanguageName } from '@/spellchecker/languageMap'
import UpdateStatusBar from '@/components/updater/UpdateStatusBar.vue'

const WordGoalPopover = defineAsyncComponent(() => import('./WordGoalPopover.vue'))
const SaveStatusPopover = defineAsyncComponent(() => import('./SaveStatusPopover.vue'))

interface DictionaryItem {
  code: string
  label: string
  cached: boolean
}

const { t } = useI18n()
const isOsx = checkIsOsx
const editorStore = useEditorStore()
const documentIntelligenceStore = useDocumentIntelligenceStore()
const gitStore = useGitStore()
const authorshipStore = useAuthorshipStore()
const preferencesStore = usePreferencesStore()
const projectStore = useProjectStore()
const agentsLintStore = useAgentsLintStore()
const preflightStore = usePreflightStore()
const wordGoalStore = useWordGoalStore()
const {
  drawerOpen: preflightDrawerOpen,
  errorCount: preflightErrorCount,
  warningCount: preflightWarningCount
} = storeToRefs(preflightStore)

const preflightHealthClass = computed(() => {
  if (preflightErrorCount.value > 0) return 'is-error'
  if (preflightWarningCount.value > 0) return 'is-warning'
  return 'is-healthy'
})

const preflightBadgeLabel = computed(() => {
  if (preflightErrorCount.value > 0) {
    return t('preflight.badgeErrors', { count: preflightErrorCount.value })
  }
  if (preflightWarningCount.value > 0) {
    return t('preflight.badgeWarnings', { count: preflightWarningCount.value })
  }
  return t('preflight.statusReady')
})

const preflightBadgeTooltip = computed(() => {
  const base = t('preflight.statusTooltip')
  if (preflightErrorCount.value > 0) {
    return `${base} · ${t('preflight.badgeErrors', { count: preflightErrorCount.value })}`
  }
  if (preflightWarningCount.value > 0) {
    return `${base} · ${t('preflight.badgeWarnings', { count: preflightWarningCount.value })}`
  }
  return `${base} · ${t('preflight.statusReady')}`
})

const togglePreflightDrawer = (): void => {
  if (preflightDrawerOpen.value) {
    preflightStore.closeDrawer()
  } else {
    preflightStore.openAndRun().catch(() => undefined)
  }
}
const { popoverOpen: wordGoalPopoverOpen } = storeToRefs(wordGoalStore)
const {
  badgeVisible: agentsLintBadgeVisible,
  panelOpen: agentsLintPanelOpen,
  result: agentsLintResult
} = storeToRefs(agentsLintStore)

const agentsLintBadgeClass = computed(() => {
  const res = agentsLintResult.value
  if (!res || !res.isAgentSpec) return ''
  if (res.errorCount > 0) return 'is-error'
  if (res.warningCount > 0) return 'is-warning'
  return 'is-healthy'
})

const agentsLintBadgeLabel = computed(() => {
  const res = agentsLintResult.value
  if (!res || !res.isAgentSpec) return t('agentsLint.badgeIdle')
  if (res.errorCount > 0 || res.warningCount > 0) {
    return t('agentsLint.badgeIssues', {
      errors: res.errorCount,
      warnings: res.warningCount
    })
  }
  return t('agentsLint.badgeOk')
})

const toggleAgentsLintPanel = (): void => {
  agentsLintStore.togglePanel()
}

const showEncryptionPill = computed(() =>
  Boolean(currentFile.value?.isEncrypted && !currentFile.value?.isLocked)
)

const lockEncryptedDocument = (): void => {
  if (!currentFile.value?.id) return
  editorStore.LOCK_ENCRYPTED_TAB(currentFile.value.id).catch(() => undefined)
}

const {
  currentFile,
  readOnlyBlockedHintTabId,
  saveFailureByTabId,
  externalSyncNotice,
  blockedRemoteImagesByTab,
  temporarilyAllowedRemoteImageTabs,
  dismissedRemoteImageBannerByTab
} = storeToRefs(editorStore)
const {
  sourceCode,
  focus,
  typewriter,
  spellcheckerEnabled,
  spellcheckerLanguage,
  spellcheckerLanguages,
  blockRemoteImages
} = storeToRefs(preferencesStore)

const spellWrapRef = ref<HTMLElement | null>(null)
const spellPopoverOpen = ref(false)
const availableLangs = ref<string[]>(['en-US'])
const cachedLangSet = ref<Set<string>>(new Set())
const downloadErrorMessage = ref<string | null>(null)

const effectiveSelectedLanguages = computed<string[]>(() => {
  if (Array.isArray(spellcheckerLanguages.value) && spellcheckerLanguages.value.length > 0) {
    return spellcheckerLanguages.value
  }
  return spellcheckerLanguage.value ? [spellcheckerLanguage.value] : ['en-US']
})

const selectedLangSet = computed(() => new Set(effectiveSelectedLanguages.value))

const dictionaryItems = computed<DictionaryItem[]>(() => {
  const merged = new Set<string>(availableLangs.value)
  for (const lang of effectiveSelectedLanguages.value) {
    merged.add(lang)
  }
  return [...merged]
    .filter((code) => !/^(?:zh|ja|ko)(?:-|$)/i.test(code))
    .map((code) => ({
      code,
      label: getLanguageName(code) ?? code,
      cached: cachedLangSet.value.has(code.toLowerCase())
    }))
})

const isLastSelected = (code: string): boolean =>
  selectedLangSet.value.has(code) && effectiveSelectedLanguages.value.length <= 1

const refreshDictionaryStatus = async (): Promise<void> => {
  if (isOsx) return
  try {
    const status = await SpellChecker.getDictionaryStatus()
    if (status.availableLanguages.length > 0) {
      availableLangs.value = status.availableLanguages
    }
    cachedLangSet.value = new Set(status.cachedLanguages.map((code) => code.toLowerCase()))
  } catch {
    // Keep existing fallback dictionary list when main status lookup is mocked or unavailable.
  }
}

const toggleSpellPopover = (): void => {
  spellPopoverOpen.value = !spellPopoverOpen.value
  if (spellPopoverOpen.value) {
    downloadErrorMessage.value = null
    refreshDictionaryStatus().catch(() => {})
  }
}

const toggleSpellcheckerEnabled = (): void => {
  preferencesStore.SET_SINGLE_PREFERENCE({
    type: 'spellcheckerEnabled',
    value: !spellcheckerEnabled.value
  }).catch(() => {})
}

const toggleDictionaryLanguage = async (code: string): Promise<void> => {
  const current = [...effectiveSelectedLanguages.value]
  const next = selectedLangSet.value.has(code)
    ? current.filter((item) => item !== code)
    : [...current, code]
  if (next.length === 0) return

  downloadErrorMessage.value = null
  await preferencesStore.SET_SINGLE_PREFERENCE({
    type: 'spellcheckerLanguages',
    value: next
  })
  if (!spellcheckerEnabled.value) {
    await preferencesStore.SET_SINGLE_PREFERENCE({
      type: 'spellcheckerEnabled',
      value: true
    })
  }
}

const handleDocumentPointerDown = (event: PointerEvent): void => {
  if (!spellPopoverOpen.value) return
  const target = event.target as Node | null
  if (target && spellWrapRef.value?.contains(target)) return
  spellPopoverOpen.value = false
}

const handleDocumentKeyDown = (event: KeyboardEvent): void => {
  if (spellPopoverOpen.value && event.key === 'Escape') {
    event.preventDefault()
    spellPopoverOpen.value = false
  }
}

let disposeDictListener: (() => void) | null = null
const transformFeedbackText = ref('')
let transformFeedbackTimer: ReturnType<typeof setTimeout> | null = null

const handleTransformFeedback = (payload: { label: string } | null): void => {
  if (transformFeedbackTimer) {
    clearTimeout(transformFeedbackTimer)
    transformFeedbackTimer = null
  }
  if (!payload?.label) {
    transformFeedbackText.value = ''
    return
  }
  transformFeedbackText.value = payload.label
  transformFeedbackTimer = setTimeout(() => {
    transformFeedbackTimer = null
    transformFeedbackText.value = ''
  }, 1200)
}

onMounted(() => {
  bus.on('editor:transform-text-feedback', handleTransformFeedback)
  document.addEventListener('pointerdown', handleDocumentPointerDown, false)
  document.addEventListener('keydown', handleDocumentKeyDown, false)
  disposeDictListener = window.electron.ipcRenderer.on(
    'mt::spellchecker-dictionary-event',
    (_event, payload: SpellcheckerDictionaryEventPayload) => {
      if (payload.type === 'download-success') {
        cachedLangSet.value = new Set([...cachedLangSet.value, payload.languageCode.toLowerCase()])
        downloadErrorMessage.value = null
      } else if (payload.type === 'download-failure') {
        downloadErrorMessage.value = t('statusBar.spellcheck.downloadFailed', {
          lang: getLanguageName(payload.languageCode) ?? payload.languageCode
        })
        if (Array.isArray(payload.revertedTo) && payload.revertedTo.length > 0) {
          preferencesStore.SET_SINGLE_PREFERENCE({
            type: 'spellcheckerLanguages',
            value: payload.revertedTo
          }).catch(() => {})
        }
      }
    }
  )
})

onBeforeUnmount(() => {
  isUnmounted = true
  bus.off('editor:transform-text-feedback', handleTransformFeedback)
  if (transformFeedbackTimer) {
    clearTimeout(transformFeedbackTimer)
    transformFeedbackTimer = null
  }
  document.removeEventListener('pointerdown', handleDocumentPointerDown, false)
  document.removeEventListener('keydown', handleDocumentKeyDown, false)
  disposeDictListener?.()
  disposeDictListener = null
  clearScheduledTokenEstimate()
  tokenEstimateCache.clear()
  if (copiedPathRefTimer) {
    clearTimeout(copiedPathRefTimer)
    copiedPathRefTimer = null
  }
})

const TOKEN_CACHE_MAX_ENTRIES = 16
const TOKEN_ESTIMATE_DEBOUNCE_MS = 600
const MAX_IDLE_DEFERS = 8

const estimatedTokens = ref(0)
const copiedPathRef = ref(false)
const tokenEstimateCache = new Map<string, { fingerprint: string; tokens: number }>()
let isUnmounted = false
let tokenEstimateTimer: ReturnType<typeof setTimeout> | null = null
let tokenEstimateIdleId: number | null = null
let tokenEstimateFallbackTimer: ReturnType<typeof setTimeout> | null = null
let copiedPathRefTimer: ReturnType<typeof setTimeout> | null = null

const getMarkdownFingerprint = (markdown: string): string => {
  const len = markdown.length
  const sampleWindow = 32
  let h1 = 0x811c9dc5
  let h2 = 0x9e3779b9

  const feedRange = (start: number, end: number): void => {
    for (let i = start; i < end; i += 1) {
      const code = markdown.charCodeAt(i)
      h1 = Math.imul(h1 ^ code, 0x01000193)
      h2 = Math.imul(h2 ^ (code + i), 0x01000193)
    }
  }

  feedRange(0, Math.min(sampleWindow, len))
  if (len > sampleWindow) {
    const midStart = Math.max(0, (len >> 1) - (sampleWindow >> 1))
    feedRange(midStart, Math.min(len, midStart + sampleWindow))
    feedRange(Math.max(0, len - sampleWindow), len)
  }

  return `${len}:${h1 >>> 0}:${h2 >>> 0}`
}

const clearScheduledTokenEstimate = (): void => {
  if (tokenEstimateTimer !== null) {
    clearTimeout(tokenEstimateTimer)
    tokenEstimateTimer = null
  }
  if (tokenEstimateIdleId !== null) {
    if (typeof window !== 'undefined' && typeof window.cancelIdleCallback === 'function') {
      window.cancelIdleCallback(tokenEstimateIdleId)
    }
    tokenEstimateIdleId = null
  }
  if (tokenEstimateFallbackTimer !== null) {
    clearTimeout(tokenEstimateFallbackTimer)
    tokenEstimateFallbackTimer = null
  }
}

const setTokenEstimateCache = (tabId: string, fingerprint: string, tokens: number): void => {
  if (tokenEstimateCache.has(tabId)) {
    tokenEstimateCache.delete(tabId)
  } else if (tokenEstimateCache.size >= TOKEN_CACHE_MAX_ENTRIES) {
    const oldestKey = tokenEstimateCache.keys().next().value
    if (oldestKey !== undefined) {
      tokenEstimateCache.delete(oldestKey)
    }
  }
  tokenEstimateCache.set(tabId, { fingerprint, tokens })
}

watch(
  [
    () => currentFile.value?.id ?? '__default__',
    () => currentFile.value?.markdown ?? ''
  ],
  ([tabId, markdown]) => {
    if (isUnmounted) return
    clearScheduledTokenEstimate()
    const fingerprint = getMarkdownFingerprint(markdown)
    const cached = tokenEstimateCache.get(tabId)
    if (cached && cached.fingerprint === fingerprint) {
      tokenEstimateCache.delete(tabId)
      tokenEstimateCache.set(tabId, cached)
      estimatedTokens.value = cached.tokens
      return
    }
    tokenEstimateTimer = setTimeout(() => {
      tokenEstimateTimer = null
      if (isUnmounted) return
      let idleDefers = 0
      const runEstimate = (): void => {
        tokenEstimateIdleId = null
        tokenEstimateFallbackTimer = null
        if (isUnmounted) return
        const tokens = estimateTokensHeuristic(markdown).tokens
        setTokenEstimateCache(tabId, fingerprint, tokens)
        const activeTabId = currentFile.value?.id ?? '__default__'
        const activeMarkdown = currentFile.value?.markdown ?? ''
        if (activeTabId === tabId && getMarkdownFingerprint(activeMarkdown) === fingerprint) {
          estimatedTokens.value = tokens
        }
      }
      const scheduleIdleEstimate = (): void => {
        if (isUnmounted) return
        if (typeof window !== 'undefined' && typeof window.requestIdleCallback === 'function') {
          tokenEstimateIdleId = window.requestIdleCallback((deadline) => {
            if (isUnmounted) return
            if (!deadline.didTimeout && deadline.timeRemaining() < 6 && idleDefers < MAX_IDLE_DEFERS) {
              idleDefers += 1
              scheduleIdleEstimate()
              return
            }
            runEstimate()
          })
        } else {
          tokenEstimateFallbackTimer = setTimeout(runEstimate, 0)
        }
      }
      scheduleIdleEstimate()
    }, TOKEN_ESTIMATE_DEBOUNCE_MS)
  },
  { immediate: true, flush: 'post' }
)

const formattedTokenCount = computed(() => {
  const n = estimatedTokens.value
  if (n >= 1000) {
    return `~${(n / 1000).toFixed(1)}k tok`
  }
  return `~${n} tok`
})

const resolveRelativeFilePath = (): string => {
  const pathname = currentFile.value?.pathname
  if (!pathname) return 'untitled.md'
  const normFile = pathname.replace(/\\/g, '/')
  const root = projectStore.projectTree?.pathname
  if (root) {
    const normRoot = root.replace(/\\/g, '/').replace(/\/+$/, '')
    if (normFile.startsWith(`${normRoot}/`)) {
      return normFile.slice(normRoot.length + 1)
    }
  }
  const idx = normFile.lastIndexOf('/')
  return idx >= 0 ? normFile.slice(idx + 1) : normFile
}

const copyPathLineRef = async (): Promise<void> => {
  const relPath = resolveRelativeFilePath()
  const cursor = currentFile.value?.cursor as { anchor?: { line?: number } } | undefined
  const line = cursor?.anchor?.line
  const refStr = formatPathLineRef(relPath, typeof line === 'number' && line >= 1 ? line : 1)
  if (typeof window !== 'undefined' && window.electron?.clipboard?.writeText) {
    window.electron.clipboard.writeText(refStr)
  } else if (typeof navigator !== 'undefined' && navigator.clipboard?.writeText) {
    await navigator.clipboard.writeText(refStr)
  }
  copiedPathRef.value = true
  if (copiedPathRefTimer) clearTimeout(copiedPathRefTimer)
  copiedPathRefTimer = setTimeout(() => {
    copiedPathRef.value = false
  }, 1500)
}

const wordCount = computed(() => currentFile.value?.wordCount)

const lineEndingLabel = computed(() =>
  currentFile.value?.lineEnding === 'crlf' ? 'CRLF' : 'LF'
)

const formattedWordCount = computed(() => {
  const counts = wordCount.value
  if (!counts) return ''
  if (counts.word === 0) {
    return `${counts.character} ${t('menu.counter.characters')}`
  }
  return t('statusBar.wordCountSummary', {
    words: counts.word,
    chars: counts.character
  })
})

const formattedCompactWordCount = computed(() => {
  const counts = wordCount.value
  if (!counts) return ''
  if (counts.word === 0) {
    return `${counts.character} ${t('menu.counter.characters')}`
  }
  return `${counts.word} ${t('menu.counter.words')}`
})

const wordCountTooltip = computed(() => {
  const counts = wordCount.value
  if (!counts) return ''
  return `${t('menu.counter.words')}: ${counts.word} · ${t('menu.counter.characters')}: ${counts.character} · ${t('menu.counter.paragraphs')}: ${counts.paragraph}`
})

const toggleLineEnding = (): void => {
  const nextEnding = currentFile.value?.lineEnding === 'crlf' ? 'lf' : 'crlf'
  bus.emit('mt::set-line-ending', nextEnding)
}

const isPlainTextDocument = computed(() => isPlainTextDocumentPath(currentFile.value?.pathname))

const toggleViewMode = (mode: 'sourceCode' | 'focus' | 'typewriter'): void => {
  if (mode === 'sourceCode' && isPlainTextDocument.value) return
  if (mode !== 'sourceCode' && (sourceCode.value || isPlainTextDocument.value)) return
  bus.emit('view:toggle-view-entry', mode)
}

const isReadOnly = computed(() => Boolean(currentFile.value?.isReadOnly))

const isOsReadOnly = computed(
  () => Boolean(currentFile.value?.isReadOnly && currentFile.value?.readOnlySource === 'os-readonly')
)
const isOsReadOnlyInMemory = computed(
  () => Boolean(!currentFile.value?.isReadOnly && currentFile.value?.readOnlySource === 'os-readonly')
)
const currentSaveFailure = computed(() => {
  const f = currentFile.value
  return f && !f.isSaved ? saveFailureByTabId.value[f.id] ?? null : null
})
const readOnlyBadgeLabel = computed(() =>
  t(
    isOsReadOnly.value
      ? 'statusBar.osReadOnlyBadge'
      : isReadOnly.value
        ? 'statusBar.readOnlyBadge'
        : isOsReadOnlyInMemory.value
          ? 'statusBar.osReadOnlyInMemoryBadge'
          : 'statusBar.editableBadge'
  )
)
const readOnlyTooltip = computed(() =>
  t(
    !currentFile.value?.pathname
      ? 'statusBar.readOnlyUnavailableTooltip'
      : isOsReadOnly.value
        ? 'statusBar.osReadOnlyTooltip'
        : isReadOnly.value
          ? 'statusBar.readOnlyTooltip'
          : isOsReadOnlyInMemory.value
            ? 'statusBar.osReadOnlyInMemoryTooltip'
            : 'statusBar.editableTooltip'
  )
)

const showReadOnlyBlockedHint = computed(
  () => Boolean(currentFile.value?.id && readOnlyBlockedHintTabId.value === currentFile.value.id && isReadOnly.value)
)

const showExternalSyncNotice = computed(
  () => Boolean(currentFile.value?.id && externalSyncNotice.value?.tabId === currentFile.value.id)
)

const blockedRemoteImagesCount = computed(() => {
  const id = currentFile.value?.id
  if (!id || !blockRemoteImages.value || temporarilyAllowedRemoteImageTabs.value[id]) {
    return 0
  }
  return blockedRemoteImagesByTab.value[id]?.length ?? 0
})

const showBlockedRemoteImagesPill = computed(() => {
  const id = currentFile.value?.id
  return Boolean(
    id &&
      blockedRemoteImagesCount.value > 0 &&
      dismissedRemoteImageBannerByTab.value[id]
  )
})

const reopenRemoteImagesBanner = (): void => {
  const id = currentFile.value?.id
  if (!id) return
  editorStore.reopenRemoteImageBanner(id)
}

const toggleReadOnly = (): void => {
  if (!currentFile.value?.pathname) return
  editorStore.TOGGLE_ACTIVE_TAB_READ_ONLY()
}

const unlockReadOnly = (): void => {
  if (!currentFile.value?.id) return
  editorStore.SET_TAB_READ_ONLY(currentFile.value.id, false)
}

const saveStatusBtnRef = ref<HTMLButtonElement | null>(null)
const saveStatusPopoverOpen = ref(false)
const saveStatusNowTick = ref(Date.now())
let justSavedTimer: ReturnType<typeof setTimeout> | null = null

const currentSaveStatus = computed(() => {
  void saveStatusNowTick.value
  return editorStore.GET_TAB_SAVE_STATUS(currentFile.value?.id)
})

watch(
  () => [currentSaveStatus.value.lastSavedAt, currentSaveStatus.value.kind] as const,
  ([lastSavedAt, kind]) => {
    if (justSavedTimer) {
      clearTimeout(justSavedTimer)
      justSavedTimer = null
    }
    if (kind !== 'saved' || typeof lastSavedAt !== 'number') return
    const remaining = 2000 - (Date.now() - lastSavedAt)
    if (remaining > 0) {
      justSavedTimer = setTimeout(() => {
        justSavedTimer = null
        saveStatusNowTick.value = Date.now()
      }, remaining + 20)
    }
  },
  { immediate: true }
)

const saveStatusGlyph = computed(() => {
  const s = currentSaveStatus.value
  if (s.kind === 'error') return '⚠'
  if (s.kind === 'saving') return '↻'
  if (s.kind === 'untitled' || s.recoveredCopy) return '○'
  if (s.unlinked || s.kind === 'dirty') return '●'
  return '✓'
})

const saveStatusLabel = computed(() => {
  const s = currentSaveStatus.value
  if (s.recoveredCopy) return t('saveStatus.recoveredCopy')
  if (s.unlinked) return t('saveStatus.dirtyUnlinked')
  if (s.kind === 'error') return t('saveStatus.error')
  if (s.kind === 'saving') return t('saveStatus.saving')
  if (s.kind === 'untitled') return t('saveStatus.untitled')
  if (s.kind === 'dirty') return t('saveStatus.dirty')
  if (s.justSaved) return t('saveStatus.justSaved')
  if (s.lastSavedAt) {
    const time = new Date(s.lastSavedAt).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })
    return t('saveStatus.savedAt', { time })
  }
  return t('saveStatus.saved')
})

const toggleSaveStatusPopover = (): void => {
  saveStatusPopoverOpen.value = !saveStatusPopoverOpen.value
}

const closeSaveStatusPopover = (): void => {
  saveStatusPopoverOpen.value = false
  nextTick(() => {
    saveStatusBtnRef.value?.focus()
  }).catch(() => undefined)
}

const revealCurrentFile = (): void => {
  const pathname = currentFile.value?.pathname
  if (!pathname) return
  window.electron.shell.showItemInFolder(pathname)
  closeSaveStatusPopover()
}

const copyCurrentContent = async (): Promise<void> => {
  const text = currentFile.value?.markdown ?? ''
  if (typeof navigator !== 'undefined' && navigator.clipboard?.writeText) {
    await navigator.clipboard.writeText(text).catch(() => undefined)
  } else {
    window.electron.clipboard.writeText(text)
  }
  closeSaveStatusPopover()
}

const openSaveSettings = (): void => {
  window.electron.ipcRenderer.send('mt::open-setting-window', 'general')
  closeSaveStatusPopover()
}

const openExternalSyncDiff = async (): Promise<void> => {
  const opened = await editorStore.OPEN_EXTERNAL_RELOAD_DIFF()
  if (opened) return
  const noticePayload = externalSyncNotice.value
  if (!noticePayload?.snapshotId) {
    documentIntelligenceStore.OPEN_LOCAL_HISTORY()
    editorStore.DISMISS_EXTERNAL_SYNC_NOTICE()
    return
  }
  await documentIntelligenceStore.OPEN_EXTERNAL_SYNC_DIFF(noticePayload.snapshotId)
  editorStore.DISMISS_EXTERNAL_SYNC_NOTICE()
}

const restoreExternalSync = (): void => {
  editorStore.RESTORE_EXTERNAL_RELOAD()
}

const dismissExternalSyncNotice = (): void => {
  editorStore.DISMISS_EXTERNAL_SYNC_NOTICE()
}

const exitSourceMode = (): void => {
  if (!sourceCode.value || isPlainTextDocument.value) return
  bus.emit('view:toggle-view-entry', 'sourceCode')
}

const showGitStatusPill = computed(
  () =>
    gitStore.isGitRepo &&
    Boolean(currentFile.value?.pathname) &&
    gitStore.hasActiveHeadBaseline
)

const gitStatusPillLabel = computed(() => {
  const branchText = gitStore.branch || 'HEAD'
  const summary = gitStore.activeSummary
  if (summary.hunks.length === 0) {
    return `⎇ ${branchText}`
  }
  return `⎇ ${branchText} · +${summary.addedHunks} ~${summary.modifiedHunks} -${summary.deletedHunks}`
})

const openGitHeadDiff = (): void => {
  gitStore.OPEN_VS_HEAD_DIFF().catch(() => undefined)
}

const {
  reviewDrawerOpen: authorshipDrawerOpen,
  activeSummary: authorshipSummary
} = storeToRefs(authorshipStore)

const showAuthorshipPill = computed(
  () =>
    Boolean(currentFile.value) &&
    !currentFile.value?.isEncrypted &&
    (authorshipSummary.value.aiPct > 0 ||
      authorshipSummary.value.pastePct > 0 ||
      authorshipDrawerOpen.value)
)

const authorshipCapsuleLabel = computed(() =>
  t('authorship.capsuleRatio', {
    human: authorshipSummary.value.humanPct,
    ai: authorshipSummary.value.aiPct
  })
)

const toggleAuthorshipDrawer = (): void => {
  authorshipStore.toggleReviewDrawer()
}

const activeWordGoal = computed(() =>
  wordGoalStore.getGoal(currentFile.value?.pathname, currentFile.value?.id)
)

const wordGoalProgress = computed(() => {
  const goal = activeWordGoal.value
  const counts = wordCount.value
  if (!goal || !counts) return null
  return computeWordGoalProgress({
    currentWords: counts.word ?? 0,
    currentChars: counts.character ?? 0,
    target: goal.target,
    unit: goal.unit
  })
})

const wordGoalTooltip = computed(() => {
  const p = wordGoalProgress.value
  if (!p) return t('wordGoal.title')
  if (p.reached) {
    return t('wordGoal.reached', { pct: p.displayPct })
  }
  return `${p.current.toLocaleString()} / ${p.target.toLocaleString()} (${p.displayPct}%)`
})

const openWordGoalPopover = (): void => {
  if (!currentFile.value) return
  wordGoalStore.openPopover()
}

const toggleWordGoalPopover = (): void => {
  if (!currentFile.value) return
  wordGoalStore.togglePopover()
}

const handleSaveWordGoal = async (payload: WordGoalSaveInput): Promise<void> => {
  const file = currentFile.value
  if (!file) return
  await wordGoalStore.saveGoal(file.pathname ?? null, payload, file.id)
  wordGoalStore.closePopover()
}

const handleClearWordGoal = async (): Promise<void> => {
  const file = currentFile.value
  if (!file) return
  await wordGoalStore.clearGoal(file.pathname ?? null, file.id)
  wordGoalStore.closePopover()
}

watch(
  () => currentFile.value?.pathname ?? null,
  (nextPathname) => {
    if (nextPathname) {
      wordGoalStore.ensureLoaded(nextPathname).catch(() => undefined)
    }
  },
  { immediate: true }
)

const handleBusOpenWordGoal = (): void => {
  openWordGoalPopover()
}

onMounted(() => {
  bus.on('word-goal:open', handleBusOpenWordGoal)
})

onBeforeUnmount(() => {
  if (justSavedTimer) {
    clearTimeout(justSavedTimer)
    justSavedTimer = null
  }
  bus.off('word-goal:open', handleBusOpenWordGoal)
})
</script>

<style scoped>
.editor-statusbar {
  width: 100%;
  max-width: 100%;
  height: var(--status-bar-height);
  flex: 0 0 var(--status-bar-height);
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 8px;
  padding: 0 12px;
  overflow: hidden;
  background: var(--surface-chrome);
  border-top: 1px solid var(--border-subtle);
  color: var(--text-secondary);
  font-family: var(--font-family-ui);
  font-size: 12px;
  line-height: 1;
  box-sizing: border-box;
  user-select: none;
  z-index: var(--z-chrome);
  position: relative;
}

.statusbar-left,
.statusbar-right {
  display: flex;
  align-items: center;
  gap: 6px;
  min-width: 0;
}

.statusbar-right {
  margin-left: auto;
}

.statusbar-readonly-pill {
  display: inline-flex;
  align-items: center;
  flex: 0 0 auto;
  gap: 4px;
  padding: 3px 8px;
  border-radius: var(--radius-sm);
  border: 1px solid var(--border-subtle);
  background: transparent;
  color: var(--text-secondary);
  font-size: 11px;
  white-space: nowrap;
  cursor: pointer;
}

.statusbar-readonly-pill.is-user-readonly {
  color: var(--color-accent-text);
  border-color: rgb(11 99 229 / 18%);
  background: var(--color-accent-soft);
}

.statusbar-readonly-pill.is-os-readonly {
  color: var(--color-warning-text);
  border-color: rgb(183 121 31 / 28%);
  background: var(--color-warning-soft);
  font-weight: 600;
}

.statusbar-readonly-pill.is-os-readonly-memory {
  color: var(--color-warning-text);
  border-color: rgb(183 121 31 / 28%);
  background: transparent;
}

.statusbar-readonly-pill:disabled {
  opacity: 0.5;
  cursor: not-allowed;
}

.statusbar-save-error-pill { border-color: rgb(214 69 69 / 28%); background: var(--color-danger-soft); color: var(--color-danger-text); font-weight: 600; }
.statusbar-save-error-pill:hover { filter: brightness(0.94); }
.statusbar-save-error-pill:focus-visible { outline: none; box-shadow: var(--focus-ring); }

.statusbar-readonly-hint {
  display: inline-flex;
  align-items: center;
  min-width: 0;
  max-width: 240px;
  padding: 3px 8px;
  border-radius: var(--radius-sm);
  border: 1px solid var(--color-warning-text);
  background: var(--color-warning-soft);
  color: var(--text-primary);
  font-size: 11px;
  white-space: nowrap;
  overflow: hidden;
  cursor: pointer;
}

.statusbar-readonly-hint > span {
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.statusbar-remote-image-pill {
  border: 0;
  background: var(--color-info-soft, rgb(57 120 184 / 10%));
  color: var(--color-info-text, #22588f);
  font-size: 11px;
  font-weight: 500;
  cursor: pointer;
}

.statusbar-remote-image-pill:hover {
  filter: brightness(0.96);
}

.statusbar-remote-image-pill:focus-visible {
  outline: none;
  box-shadow: var(--focus-ring);
}

.statusbar-transform-feedback {
  background: var(--color-accent-soft);
  color: var(--color-accent-text);
  font-size: 11px;
  font-weight: 500;
  max-width: 180px;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.statusbar-external-sync {
  display: inline-flex;
  align-items: center;
  gap: 6px;
  min-width: 0;
  padding: 3px 8px;
  border-radius: var(--radius-sm);
  font-size: 11px;
  white-space: nowrap;
  overflow: hidden;
  max-width: 280px;
  border: 1px solid var(--color-accent);
  background: var(--color-info-soft);
  color: var(--text-primary);
}

.statusbar-external-sync > span {
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
  min-width: 0;
}

.statusbar-sync-link {
  flex: 0 0 auto;
  border: 0;
  background: transparent;
  padding: 0;
  color: var(--color-accent-text);
  font-weight: 600;
  font-size: 11px;
  white-space: nowrap;
  cursor: pointer;
  text-decoration: underline;
}

.statusbar-sync-dismiss {
  border: 0;
  background: transparent;
  padding: 0 2px;
  color: var(--text-tertiary);
  font-size: 13px;
  line-height: 1;
  cursor: pointer;
}

.statusbar-modes {
  display: inline-flex;
  align-items: center;
  gap: 4px;
}

.statusbar-item,
.statusbar-mode-pill,
.statusbar-pill {
  appearance: none;
  display: inline-flex;
  align-items: center;
  justify-content: center;
  height: 20px;
  padding: 0 7px;
  border: 1px solid transparent;
  border-radius: var(--radius-sm);
  background: transparent;
  color: var(--text-secondary);
  font: inherit;
  font-size: 11.5px;
  font-weight: var(--font-weight-medium);
  line-height: 1;
  white-space: nowrap;
  cursor: pointer;
  transition:
    background-color var(--motion-fast) ease,
    border-color var(--motion-fast) ease,
    color var(--motion-fast) ease;
}

.statusbar-item:hover:not(:disabled),
.statusbar-mode-pill:hover:not(:disabled),
.statusbar-git-pill:hover:not(:disabled) {
  background: var(--surface-hover);
  color: var(--text-primary);
}

.statusbar-git-pill {
  cursor: pointer;
}

.statusbar-recovered-copy-badge {
  display: inline-block;
  max-width: 220px;
  height: 20px;
  padding: 0 7px;
  border: 1px solid var(--border-subtle);
  border-radius: var(--radius-sm);
  background: var(--color-info-soft, var(--surface-hover));
  color: var(--color-accent);
  font-size: 11.5px;
  font-weight: var(--font-weight-medium);
  line-height: 18px;
  white-space: nowrap;
  overflow: hidden;
  text-overflow: ellipsis;
  cursor: default;
}

@media (max-width: 600px) {
  .statusbar-recovered-copy-badge {
    max-width: 140px;
  }
}

.statusbar-item:focus-visible,
.statusbar-mode-pill:focus-visible,
.statusbar-pill:focus-visible,
.spellcheck-switch:focus-visible {
  outline: none;
  box-shadow: var(--focus-ring);
}

.statusbar-mode-pill.is-active {
  background: var(--color-accent-soft);
  color: var(--color-accent-text);
  border-color: var(--color-accent-focus);
}

.statusbar-mode-pill:disabled {
  color: var(--text-disabled);
  cursor: default;
}

.statusbar-spellcheck-wrap {
  position: relative;
  display: inline-flex;
  align-items: center;
}

.statusbar-spellcheck-pill {
  gap: 5px;
  font-weight: 600;
}

.statusbar-spellcheck-dot {
  width: 6px;
  height: 6px;
  border-radius: 50%;
  flex-shrink: 0;
  background: var(--text-disabled);
}

.statusbar-spellcheck-dot.is-enabled {
  background: var(--color-success);
}

.spellcheck-popover {
  position: fixed;
  right: 12px;
  bottom: calc(var(--status-bar-height) + 6px);
  z-index: var(--z-floating);
  width: min(268px, calc(100vw - 24px));
  max-height: min(320px, calc(100vh - 64px));
  overflow-y: auto;
  background: var(--surface-elevated);
  border: 1px solid var(--border-default);
  border-radius: 8px;
  box-shadow: var(--elevation-floating);
  padding: 11px 12px;
  display: flex;
  flex-direction: column;
  gap: 9px;
  color: var(--text-primary);
}

.spellcheck-popover__head {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 8px;
}

.spellcheck-popover__title {
  font-size: 12px;
  font-weight: 650;
}

.spellcheck-switch {
  appearance: none;
  position: relative;
  width: 34px;
  height: 19px;
  border: 0;
  border-radius: 999px;
  background: var(--switch-off-bg, #c2c6c1);
  cursor: pointer;
  flex-shrink: 0;
  transition: background-color var(--motion-fast) ease;
}

.spellcheck-switch.is-on {
  background: var(--color-accent-solid);
}

.spellcheck-switch__knob {
  position: absolute;
  top: 2.5px;
  left: 2.5px;
  width: 14px;
  height: 14px;
  border-radius: 50%;
  background: #ffffff;
  transition: transform var(--motion-fast) ease;
}

.spellcheck-switch.is-on .spellcheck-switch__knob {
  transform: translateX(15px);
}

.spellcheck-popover__hint {
  font-size: 11px;
  color: var(--text-tertiary);
  line-height: 1.4;
}

.spellcheck-popover__error {
  padding: 7px 9px;
  border-radius: 6px;
  background: var(--color-warning-soft);
  color: var(--color-warning-text);
  font-size: 11.5px;
  line-height: 1.4;
}

.spellcheck-lang-list {
  display: flex;
  flex-direction: column;
  gap: 3px;
  max-height: 184px;
  overflow-y: auto;
}

.spellcheck-lang-row {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 8px;
  padding: 5px 6px;
  border-radius: 5px;
  font-size: 12px;
  cursor: pointer;
}

.spellcheck-lang-row:hover {
  background: var(--surface-hover);
}

.spellcheck-lang-row__left {
  display: inline-flex;
  align-items: center;
  gap: 7px;
  min-width: 0;
}

.spellcheck-lang-row__left input[type='checkbox'] {
  accent-color: var(--color-accent-solid);
}

.spellcheck-lang-row__name {
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.spellcheck-lang-badge {
  flex-shrink: 0;
  font-size: 10.5px;
  padding: 2px 6px;
  border-radius: 4px;
  font-weight: 550;
}

.spellcheck-lang-badge.is-cached {
  background: var(--color-success-soft);
  color: var(--color-success-text);
}

.spellcheck-lang-badge.is-remote {
  background: var(--color-warning-soft);
  color: var(--color-warning-text);
}

.spellcheck-info-box {
  margin: 0;
  padding: 9px 11px;
  border-radius: 6px;
  background: var(--surface-chrome);
  border: 1px solid var(--border-subtle);
  font-size: 12px;
  line-height: 1.5;
  color: var(--text-secondary);
}

.statusbar-source-exit {
  gap: 6px;
  border-radius: 99px;
  padding: 0 9px;
  background: var(--color-accent-soft);
  color: var(--color-accent-text);
  border-color: var(--color-accent-focus);
}

.statusbar-source-dot {
  width: 6px;
  height: 6px;
  flex-shrink: 0;
  border-radius: 50%;
  background: var(--color-accent);
}

.statusbar-source-exit:hover {
  background: var(--color-accent-solid);
  border-color: var(--color-accent-solid);
  color: #ffffff;
}

.statusbar-source-exit:hover .statusbar-source-dot {
  background: #ffffff;
}

.tabular-nums {
  font-variant-numeric: tabular-nums;
}

.statusbar-agents-lint-pill.is-error {
  color: var(--color-danger-text, #d93025);
  background: var(--color-danger-soft, rgba(217, 48, 37, 0.12));
}

.statusbar-agents-lint-pill.is-warning {
  color: var(--color-warning-text, #b06000);
  background: var(--color-warning-soft, rgba(242, 153, 0, 0.14));
}

.statusbar-agents-lint-pill.is-healthy {
  color: var(--color-success-text, #188038);
}

.statusbar-authorship-pill {
  gap: 6px;
  font-size: 11px;
}

.statusbar-authorship-pill:hover:not(:disabled) {
  background: var(--surface-hover);
  color: var(--text-primary);
}

.statusbar-authorship-pill.is-active {
  background: var(--color-accent-soft);
  color: var(--color-accent-text);
  border-color: var(--color-accent-focus);
}

.authorship-mini-bar {
  display: inline-flex;
  width: 36px;
  height: 4px;
  border-radius: 999px;
  overflow: hidden;
  background: var(--border-subtle);
  flex-shrink: 0;
}

.authorship-mini-seg {
  height: 100%;
}

.authorship-mini-seg.is-human {
  background: var(--authorship-human);
}

.authorship-mini-seg.is-ai {
  background: var(--authorship-ai);
}

.authorship-mini-seg.is-paste {
  background: var(--authorship-agent);
}

@media (max-width: 640px) {
  .statusbar-authorship-text {
    display: none;
  }

  .authorship-mini-bar {
    width: 24px;
  }
}

.statusbar-encryption-pill {
  height: 20px;
  padding: 0 6px;
  gap: 4px;
  border-radius: var(--radius-sm);
  border: 1px solid transparent;
  background: var(--color-important-soft);
  color: var(--color-important-text);
  font-size: 11px;
  font-weight: 500;
}

.statusbar-encryption-pill:hover {
  border-color: var(--color-important-text);
}

@media (max-width: 550px) {
  .statusbar-encryption-label {
    display: none;
  }
}

.word-count-compact {
  display: none;
}

@media (max-width: 900px) {
  .word-count-full {
    display: none;
  }

  .word-count-compact {
    display: inline;
  }
}

@media (max-width: 600px) {
  .editor-statusbar {
    padding: 0 8px;
    gap: 4px;
  }

  .statusbar-left,
  .statusbar-right {
    gap: 4px;
  }

  .statusbar-left > *:nth-child(n + 2) {
    display: none;
  }

  .statusbar-item,
  .statusbar-mode-pill,
  .statusbar-pill {
    padding: 0 5px;
  }

  .statusbar-mode-focus,
  .statusbar-mode-typewriter {
    display: none;
  }
}

@media (max-width: 590px) {
  .statusbar-spellcheck-wrap {
    display: none;
  }
}

@media (max-width: 760px) {
  .spellcheck-popover {
    right: 8px;
    width: min(268px, calc(100vw - 16px));
  }
}

.statusbar-word-goal-pill {
  gap: 5px;
  padding: 0 6px;
}

.word-goal-svg {
  transform: rotate(-90deg);
  flex-shrink: 0;
}

.word-goal-track {
  fill: none;
  stroke: var(--border-default);
  stroke-width: 2;
}

.word-goal-arc {
  fill: none;
  stroke: var(--color-accent);
  stroke-width: 2;
  stroke-linecap: round;
  transition: stroke-dashoffset var(--motion-normal) ease, stroke var(--motion-fast) ease;
}

.statusbar-word-goal-pill.is-reached .word-goal-arc {
  stroke: var(--color-success);
}

.word-goal-pct {
  font-size: 11px;
}

.word-goal-detail {
  font-size: 11px;
  color: var(--text-tertiary);
}

@media (max-width: 680px) {
  .word-goal-detail {
    display: none;
  }
}

@media (max-width: 550px) {
  .word-goal-pct {
    display: none;
  }
}

.statusbar-preflight-pill {
  gap: 5px;
  font-size: 11px;
}

.statusbar-preflight-pill:hover:not(:disabled) {
  background: var(--surface-hover);
  color: var(--text-primary);
}

.statusbar-preflight-pill.is-active {
  background: var(--color-accent-soft);
  color: var(--color-accent-text);
  border-color: var(--color-accent-focus);
}

.preflight-health-dot {
  width: 6px;
  height: 6px;
  border-radius: 50%;
  flex-shrink: 0;
  background: var(--color-success);
}

.statusbar-preflight-pill.is-warning .preflight-health-dot {
  background: var(--color-warning);
}

.statusbar-preflight-pill.is-error .preflight-health-dot {
  background: var(--color-danger);
}

.statusbar-save-status-pill {
  gap: 5px;
}

.statusbar-save-status-pill.is-dirty {
  color: var(--color-warning-text);
  background: var(--color-warning-soft);
}

.statusbar-save-status-pill.is-saved {
  color: var(--color-success-text);
}

.statusbar-save-status-pill.is-saving {
  color: var(--text-secondary);
}

.statusbar-save-status-pill.is-untitled {
  color: var(--text-secondary);
}

@media (max-width: 680px) {
  .statusbar-preflight-label {
    display: none;
  }
}
</style>
