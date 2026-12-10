<script setup lang="ts">
import { computed, onMounted, ref } from 'vue'
const props = defineProps<{
  name: string
}>()

interface FileIconsLike {
  matchName(name: string): { getClass(colourMode?: number, asObject?: boolean): string } | null
}

// The ~260 KB icon dataset (plus its stylesheet) loads as a lazy chunk: tabs
// render without an icon until it resolves, then swap in the real class.
const fileIcons = ref<FileIconsLike | null>(null)

onMounted(async () => {
  const [icons] = await Promise.all([
    import('@marktext/file-icons'),
    import('@marktext/file-icons/build/index.css')
  ])
  fileIcons.value = icons.default
})

const getClassByName = (name: string): string | null => {
  const icons = fileIcons.value
  if (!icons) {
    return null
  }
  const icon = icons.matchName(name)
  return icon ? icon.getClass(0, false) : null
}

const className = computed<string[]>(() => {
  let classNames: string | null | undefined = getClassByName(
    props.name ? props.name : 'mock.md'
  )

  if (!classNames) {
    // Use fallback icon when the icon is unknown.
    classNames = getClassByName('mock.md')
  }
  return (classNames ?? '').split(/\s/)
})
</script>

<template>
  <span
    :class="className"
    class="file-icon"
  />
</template>

<style scoped>
.file-icon {
  flex-shrink: 0;
  width: var(--icon-size-md);
  height: var(--icon-size-md);
  margin-right: 5px;
  font-size: var(--icon-size-md);
}
</style>
