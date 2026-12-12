<template>
  <div
    ref="editorHostRef"
    class="split-secondary-muya-host"
    data-testid="split-secondary-muya-pane"
    :dir="textDirection"
  />
</template>

<script setup lang="ts">
import { onBeforeUnmount, onMounted, ref, shallowRef, watch } from 'vue'
import { Muya, en, zhCN } from '@muyajs/core'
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
const muyaInstance = shallowRef<Muya | null>(null)
let applyingExternal = false

const mountEditor = (): void => {
  const host = editorHostRef.value
  if (!host) return
  if (muyaInstance.value) {
    muyaInstance.value.destroy()
    muyaInstance.value = null
  }
  const instance = new Muya(host, {
    markdown: props.file.markdown,
    readOnly: Boolean(props.file.isReadOnly),
    spellcheckEnabled: false,
    autoPairBracket: preferencesStore.autoPairBracket,
    autoPairMarkdownSyntax: preferencesStore.autoPairMarkdownSyntax,
    autoPairQuote: preferencesStore.autoPairQuote,
    showImageCaption: preferencesStore.showImageCaption,
    fallbackImageCaptionToAlt: preferencesStore.fallbackImageCaptionToAlt
  })
  instance.locale(preferencesStore.language === 'zh-CN' ? zhCN : en)
  instance.init()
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
    if (!instance) return
    if (instance.getMarkdown() === nextMarkdown) return
    applyingExternal = true
    try {
      instance.setContent(nextMarkdown)
    } finally {
      applyingExternal = false
    }
  }
)

watch(
  () => Boolean(props.file.isReadOnly),
  (nextReadOnly) => {
    muyaInstance.value?.setReadOnly(nextReadOnly)
  }
)

onBeforeUnmount(() => {
  muyaInstance.value?.destroy()
  muyaInstance.value = null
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
