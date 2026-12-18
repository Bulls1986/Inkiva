<template>
  <div class="ec-pane-scroll">
    <div class="ec-pane-head">
      <div>
        <h3>{{ t('exportCenter.formats.pandoc.name') }}</h3>
        <p>{{ t('exportCenter.pandoc.subtitle') }}</p>
      </div>
    </div>

    <div class="ec-stack">
      <div
        v-if="checked && !available"
        class="ec-cli-guide-card"
        data-testid="ec-pandoc-missing-card"
        role="status"
      >
        <div class="ec-cli-guide-head">
          <span
            class="ec-cli-guide-icon"
            aria-hidden="true"
          >
            !
          </span>
          <div>
            <h4 class="ec-cli-guide-title">
              {{ t('exportCenter.pandoc.missingTitle') }}
            </h4>
            <p class="ec-cli-guide-desc">
              {{ t('exportCenter.pandoc.missingDesc') }}
            </p>
          </div>
        </div>
        <div class="ec-cli-guide-steps">
          <span>{{ installCommand }}</span>
          <button
            type="button"
            class="ec-btn ec-btn--xs"
            data-testid="ec-pandoc-copy-cmd"
            @click="copyInstallCommand"
          >
            {{ copiedCmd ? t('exportCenter.common.copied') : t('exportCenter.common.copyCommand') }}
          </button>
        </div>
        <div class="ec-cli-guide-actions">
          <button
            type="button"
            class="ec-btn ec-btn--sm ec-btn--primary"
            data-testid="ec-pandoc-recheck"
            :disabled="checking"
            @click="checkPandoc"
          >
            {{ checking ? t('diagram.rechecking') : t('diagram.recheck') }}
          </button>
          <button
            type="button"
            class="ec-btn ec-btn--sm"
            data-testid="ec-pandoc-install-guide"
            @click="openInstallGuide"
          >
            {{ t('exportCenter.common.viewInstallGuide') }}
          </button>
        </div>
      </div>

      <div
        v-else-if="checked && available"
        class="ec-cli-ready-bar"
        data-testid="ec-pandoc-ready-bar"
      >
        <span>✓ {{ t('exportCenter.pandoc.readyText', { version: version || 'CLI' }) }}</span>
        <span style="font-size: 11.5px; opacity: 0.85;">{{ t('exportCenter.common.readyNoExtraConfig') }}</span>
      </div>

      <div
        class="ec-stack"
        :class="{ 'ec-muted-block': checked && !available }"
      >
        <div class="ec-field">
          <span class="ec-field-label">{{ t('exportCenter.pandoc.targetFormatLabel') }}</span>
          <div
            class="ec-segmented"
            style="max-width: 380px;"
            role="radiogroup"
            :aria-label="t('exportCenter.pandoc.targetFormatLabel')"
          >
            <button
              type="button"
              role="radio"
              class="ec-seg-btn"
              :class="{ 'is-active': subFormat === 'docx' }"
              :aria-checked="subFormat === 'docx'"
              data-testid="ec-pandoc-docx"
              @click="subFormat = 'docx'"
            >
              Word (.docx)
            </button>
            <button
              type="button"
              role="radio"
              class="ec-seg-btn"
              :class="{ 'is-active': subFormat === 'odt' }"
              :aria-checked="subFormat === 'odt'"
              data-testid="ec-pandoc-odt"
              @click="subFormat = 'odt'"
            >
              OpenDocument (.odt)
            </button>
          </div>
        </div>

        <div class="ec-switch-row">
          <div>
            <div class="ec-switch-title">
              {{ t('exportCenter.pandoc.embedAssetsTitle') }}
            </div>
            <div class="ec-switch-sub">
              {{ t('exportCenter.pandoc.embedAssetsSub') }}
            </div>
          </div>
          <button
            type="button"
            class="ec-switch"
            :class="{ 'is-on': embedMedia }"
            role="switch"
            :aria-checked="embedMedia"
            @click="embedMedia = !embedMedia"
          />
        </div>
      </div>
    </div>
  </div>
</template>

<script setup lang="ts">
import { computed, ref, watch } from 'vue'
import { useI18n } from 'vue-i18n'
import { PANDOC_INSTALL_URL, getDocumentExportController } from '@/services/documentExport'
import type { ExportCenterFooterContext } from '../types'

const props = defineProps<{
  active: boolean
  initialSubFormat?: string
}>()

const emit = defineEmits<{
  'close-modal': []
}>()

const { t } = useI18n()
const subFormat = ref<'docx' | 'odt'>(props.initialSubFormat === 'odt' ? 'odt' : 'docx')
const checked = ref(false)
const checking = ref(false)
const available = ref(false)
const version = ref<string | null>(null)
const copiedCmd = ref(false)
const embedMedia = ref(true)

watch(
  () => props.initialSubFormat,
  (next) => {
    if (next === 'odt' || next === 'docx') {
      subFormat.value = next
    }
  }
)

const installCommand = computed(() => {
  const plat = String(window.inkiva?.platform ?? navigator.platform ?? '').toLowerCase()
  if (plat.includes('win')) return 'winget install JohnMacFarlane.Pandoc'
  if (plat.includes('linux')) return 'sudo apt install pandoc'
  return 'brew install pandoc'
})

const checkPandoc = async (): Promise<void> => {
  if (checking.value) return
  checking.value = true
  try {
    const res = await window.documentExport?.checkPandoc()
    available.value = Boolean(res?.available)
    version.value = res?.version ?? null
  } catch {
    available.value = false
    version.value = null
  } finally {
    checked.value = true
    checking.value = false
  }
}

watch(
  () => props.active,
  (isActive) => {
    if (isActive) checkPandoc().catch(() => {})
  },
  { immediate: true }
)

const copyInstallCommand = async (): Promise<void> => {
  try {
    if (navigator.clipboard?.writeText) {
      await navigator.clipboard.writeText(installCommand.value)
    } else {
      window.electron?.clipboard?.writeText(installCommand.value)
    }
    copiedCmd.value = true
    setTimeout(() => {
      copiedCmd.value = false
    }, 1500)
  } catch {
    // ignore clipboard failures
  }
}

const openInstallGuide = (): void => {
  window.electron?.shell?.openExternal(PANDOC_INSTALL_URL).catch(() => {})
}

const executePrimary = (): void => {
  if (!available.value) return
  const ctrl = getDocumentExportController()
  emit('close-modal')
  ctrl?.exportDocument(subFormat.value).catch(() => {})
}

const footerContext = computed<ExportCenterFooterContext>(() => ({
  statusText:
    checked.value && !available.value
      ? t('exportCenter.pandoc.footerMissing')
      : t('exportCenter.pandoc.footerReady'),
  isWarning: checked.value && !available.value,
  primaryLabel:
    subFormat.value === 'docx'
      ? t('exportCenter.pandoc.actionDocx')
      : t('exportCenter.pandoc.actionOdt'),
  primaryDisabled: !checked.value || !available.value
}))

defineExpose({
  footerContext,
  executePrimary
})
</script>
