import { ref } from 'vue'
import { defineStore } from 'pinia'
import type { WordGoalRecord, WordGoalSaveInput } from '@shared/types/wordGoal'
import {
  normalizeWordGoalTarget,
  normalizeWordGoalUnit,
  toPlainWordGoalSaveInput
} from '@shared/wordGoal/wordGoalEngine'

const buildDocKey = (pathname?: string | null, docId?: string | null): string => {
  if (pathname && pathname.trim().length > 0) return `path:${pathname}`
  if (docId && docId.trim().length > 0) return `id:${docId}`
  return ''
}

export const useWordGoalStore = defineStore('wordGoal', () => {
  const goalsByDocKey = ref<Record<string, WordGoalRecord>>({})
  const popoverOpen = ref(false)
  const loadedPathSet = new Set<string>()

  const getGoal = (pathname?: string | null, docId?: string | null): WordGoalRecord | null => {
    const key = buildDocKey(pathname, docId)
    if (!key) return null
    return goalsByDocKey.value[key] ?? null
  }

  async function ensureLoaded(pathname?: string | null): Promise<WordGoalRecord | null> {
    if (!pathname) return null
    const key = buildDocKey(pathname)
    if (loadedPathSet.has(key)) {
      return goalsByDocKey.value[key] ?? null
    }
    const api = window.wordGoal
    if (!api?.load) return goalsByDocKey.value[key] ?? null
    const loaded = await api.load(pathname)
    loadedPathSet.add(key)
    if (loaded) {
      goalsByDocKey.value = {
        ...goalsByDocKey.value,
        [key]: loaded
      }
      return loaded
    }
    return null
  }

  async function saveGoal(
    pathname: string | null | undefined,
    input: WordGoalSaveInput,
    docId?: string | null
  ): Promise<WordGoalRecord | null> {
    const target = normalizeWordGoalTarget(input.target)
    if (target === null) return null
    const unit = normalizeWordGoalUnit(input.unit)
    const key = buildDocKey(pathname, docId)
    if (!key) return null

    const plain = toPlainWordGoalSaveInput({ target, unit })
    const localRecord: WordGoalRecord = {
      target: plain.target,
      unit: plain.unit,
      updatedAt: Date.now()
    }
    goalsByDocKey.value = {
      ...goalsByDocKey.value,
      [key]: localRecord
    }

    if (pathname && window.wordGoal?.save) {
      const saved = await window.wordGoal.save(pathname, plain)
      loadedPathSet.add(key)
      if (saved) {
        goalsByDocKey.value = {
          ...goalsByDocKey.value,
          [key]: saved
        }
        return saved
      }
    }
    return localRecord
  }

  async function clearGoal(
    pathname?: string | null,
    docId?: string | null
  ): Promise<boolean> {
    const key = buildDocKey(pathname, docId)
    if (!key) return false
    const next = { ...goalsByDocKey.value }
    delete next[key]
    goalsByDocKey.value = next

    if (pathname && window.wordGoal?.clear) {
      loadedPathSet.add(key)
      return window.wordGoal.clear(pathname)
    }
    return true
  }

  function openPopover(): void {
    popoverOpen.value = true
  }

  function closePopover(): void {
    popoverOpen.value = false
  }

  function togglePopover(): void {
    popoverOpen.value = !popoverOpen.value
  }

  return {
    goalsByDocKey,
    popoverOpen,
    getGoal,
    ensureLoaded,
    saveGoal,
    clearGoal,
    openPopover,
    closePopover,
    togglePopover
  }
})
