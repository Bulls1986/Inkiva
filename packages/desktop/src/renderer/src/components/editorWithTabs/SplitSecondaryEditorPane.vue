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
import { onBeforeUnmount, onMounted, ref, shallowRef, watch } from 'vue'
import { Muya, en, zhCN } from '@muyajs/core'
import type { EditorHostPort } from '@/editor/EditorHostPort'
import { MuyaHostAdapter } from '@/editor/MuyaHostAdapter'
import { createEditorHost, resolveActiveKernel } from '@/editor/kernelSwitch'
import { useEditorStore } from '@/store/editor'
import { usePreferencesStore } from '@/store/preferences'
import type { IFileState } from '@shared/types/files'

const props = defineProps<{
  file: IFileState
  textDirection: string
}>()

const editorStore = useEditorStore()
const preferencesStore = usePreferencesStore()

const editorHostRef = ref<HTMLDivElement | null>(null)
const activeKernel = resolveActiveKernel()
const editorHostPort = shallowRef<EditorHostPort | null>(null)
const muyaInstance = shallowRef<Muya | null>(null)
let applyingExternal = false

const mountEditor = (): void => {
  const host = editorHostRef.value
  if (!host) return
  if (editorHostPort.value) {
    editorHostPort.value.destroy()
    editorHostPort.value = null
    muyaInstance.value = null
  } else if (muyaInstance.value) {
    muyaInstance.value.destroy()
    muyaInstance.value = null
  }
  if (activeKernel === 'inkivaya') {
    const port = createEditorHost('inkivaya')
    port.mount(host, props.file.markdown, {
      readOnly: Boolean(props.file.isReadOnly),
      spellcheckEnabled: false,
      autoPairBracket: preferencesStore.autoPairBracket,
      autoPairMarkdownSyntax: preferencesStore.autoPairMarkdownSyntax,
      autoPairQuote: preferencesStore.autoPairQuote,
      showImageCaption: preferencesStore.showImageCaption,
      fallbackImageCaptionToAlt: preferencesStore.fallbackImageCaptionToAlt
    })
    port.on('content-change', () => {
      if (applyingExternal || props.file.isReadOnly) return
      const nextMarkdown = port.captureSnapshot().toMarkdownString()
      editorStore.LISTEN_FOR_CONTENT_CHANGE({
        id: props.file.id,
        markdown: nextMarkdown,
        preserveTrailingNewlines: true
      })
    })
    editorHostPort.value = port
    return
  }
  const instance = new Muya(host, {
    markdown: props.file.markdown,
    readOnly: Boolean(props.file.isReadOnly),
    spellcheckEnabled: false,
    autoPairBracket: preferencesStore.autoPairBracket,
    autoPairMarkdownSyntax: preferencesStore.autoPairMarkdownSyntax,
    autoPairQuote: preferencesStore.autoPairQuote,
    showImageCaption: preferencesStore.showImageCaption,
    fallbackImageCaptionToAlt: preferencesStore.fallbackImageCaptionToAlt,
    shouldBlockRemoteImage: (src: string) =>
      editorStore.isRemoteImageBlockedForTab(props.file.id, src)
  })
  instance.locale(preferencesStore.language === 'zh-CN' ? zhCN : en)
  instance.init()
  instance.eventCenter.on('remote-image-blocked', (payload: unknown) => {
    const tabId = props.file.id
    if (!tabId || !payload || typeof payload !== 'object') return
    const item = payload as { src?: unknown; alt?: unknown; host?: unknown }
    if (typeof item.src !== 'string' || !item.src) return
    editorStore.recordBlockedRemoteImage(tabId, {
      src: item.src,
      ...(typeof item.alt === 'string' && item.alt ? { alt: item.alt } : {}),
      host: typeof item.host === 'string' && item.host ? item.host : item.src
    })
  })
  instance.on('json-change', () => {
    if (applyingExternal || props.file.isReadOnly) return
    const nextMarkdown = instance.getMarkdown()
    editorStore.LISTEN_FOR_CONTENT_CHANGE({
      id: props.file.id,
      markdown: nextMarkdown,
      preserveTrailingNewlines: true
    })
  })
  muyaInstance.value = instance
  editorHostPort.value = MuyaHostAdapter.adoptMountedInstance(instance, host)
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
    const instance = muyaInstance.value
    if (instance) {
      if (instance.getMarkdown() === nextMarkdown) return
      applyingExternal = true
      try {
        instance.setContent(nextMarkdown)
      } finally {
        applyingExternal = false
      }
      return
    }
    const port = editorHostPort.value
    if (!port) return
    if (port.captureSnapshot().toMarkdownString() === nextMarkdown) return
    applyingExternal = true
    try {
      port.setContent(nextMarkdown)
    } finally {
      applyingExternal = false
    }
  }
)

watch(
  () => Boolean(props.file.isReadOnly),
  (nextReadOnly) => {
    if (muyaInstance.value) {
      muyaInstance.value.setReadOnly(nextReadOnly)
    } else {
      editorHostPort.value?.setOptions({ readOnly: nextReadOnly })
    }
  }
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
    if (
      muyaInstance.value &&
      (blockedPref !== prevBlockedPref || tabAllowed !== prevTabAllowed)
    ) {
      muyaInstance.value.invalidateImageCache()
    }
  }
)

onBeforeUnmount(() => {
  if (editorHostPort.value) {
    editorHostPort.value.destroy()
    editorHostPort.value = null
    muyaInstance.value = null
  } else {
    muyaInstance.value?.destroy()
    muyaInstance.value = null
  }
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
