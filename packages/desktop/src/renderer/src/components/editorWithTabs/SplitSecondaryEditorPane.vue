<template>
  <div
    ref="editorHostRef"
    class="split-secondary-muya-host"
    data-testid="split-secondary-muya-pane"
    data-inkiva-editor-root="true"
    :data-inkiva-kernel="activeKernel"
    data-composing="false"
    :dir="textDirection"
  />
</template>

<script setup lang="ts">
import { onBeforeUnmount, onMounted, ref, watch } from 'vue'
import { resolveActiveKernel } from '@/editor/kernelSwitch'
import { useEditorStore } from '@/store/editor'
import { usePreferencesStore } from '@/store/preferences'
import type { IFileState } from '@shared/types/files'
import { createSplitSecondaryPaneController } from './splitSecondaryPaneController'

const props = defineProps<{
  file: IFileState
  textDirection: string
}>()

const editorStore = useEditorStore()
const preferencesStore = usePreferencesStore()

const editorHostRef = ref<HTMLDivElement | null>(null)
const activeKernel = resolveActiveKernel()

const controller = createSplitSecondaryPaneController({
  kernel: activeKernel,
  getFile: () => props.file,
  getLanguage: () => preferencesStore.language,
  getMountOptions: () => ({
    readOnly: Boolean(props.file.isReadOnly),
    spellcheckEnabled: false,
    autoPairBracket: preferencesStore.autoPairBracket,
    autoPairMarkdownSyntax: preferencesStore.autoPairMarkdownSyntax,
    autoPairQuote: preferencesStore.autoPairQuote,
    strictDoubleTildeStrikethrough: preferencesStore.strictDoubleTildeStrikethrough,
    autoReplaceEnabled: preferencesStore.autoReplaceEnabled,
    autoReplaceEnabledPresets: preferencesStore.autoReplaceEnabledPresets,
    customAutoReplaceRules: preferencesStore.customAutoReplaceRules,
    showImageCaption: preferencesStore.showImageCaption,
    fallbackImageCaptionToAlt: preferencesStore.fallbackImageCaptionToAlt
  }),
  onContentChange: (payload) => editorStore.LISTEN_FOR_CONTENT_CHANGE(payload),
  isRemoteImageBlockedForTab: (tabId, src) => editorStore.isRemoteImageBlockedForTab(tabId, src),
  onRemoteImageBlocked: (tabId, item) => editorStore.recordBlockedRemoteImage(tabId, item)
})

const mountEditor = (): void => {
  const host = editorHostRef.value
  if (!host) return
  controller.mount(host).catch(() => {})
}

onMounted(() => {
  mountEditor()
})

watch(
  () => props.file.id,
  () => {
    mountEditor()
  }
)

watch(
  () => props.file.markdown,
  (nextMarkdown) => {
    controller.syncMarkdown(nextMarkdown)
  }
)

watch(
  () => Boolean(props.file.isReadOnly),
  (nextReadOnly) => {
    controller.syncReadOnly(nextReadOnly)
  }
)

watch(
  [
    () => preferencesStore.strictDoubleTildeStrikethrough,
    () => preferencesStore.autoReplaceEnabled,
    () => preferencesStore.autoReplaceEnabledPresets,
    () => preferencesStore.customAutoReplaceRules
  ],
  ([strictDoubleTilde, enabled, presets, customRules]) => {
    controller.setOptions({
      strictDoubleTildeStrikethrough: strictDoubleTilde,
      autoReplaceEnabled: enabled,
      autoReplaceEnabledPresets: presets,
      customAutoReplaceRules: customRules
    })
  },
  { deep: true }
)

watch(
  [
    () => preferencesStore.blockRemoteImages,
    () => Boolean(editorStore.temporarilyAllowedRemoteImageTabs[props.file.id])
  ],
  ([blockedPref, tabAllowed], [prevBlockedPref, prevTabAllowed]) => {
    if (!blockedPref || tabAllowed) {
      editorStore.clearBlockedRemoteImages(props.file.id)
    }
    if (blockedPref !== prevBlockedPref || tabAllowed !== prevTabAllowed) {
      controller.invalidateImageCache()
    }
  }
)

onBeforeUnmount(() => {
  controller.destroy()
})
</script>

<style scoped>
.split-secondary-muya-host {
  flex: 1 1 auto;
  min-width: 0;
  min-height: 0;
  overflow: auto;
  padding: var(--space-4, 16px) var(--space-6, 24px);
  background: var(--editorBgColor);
  color: var(--editorColor);
}
</style>
