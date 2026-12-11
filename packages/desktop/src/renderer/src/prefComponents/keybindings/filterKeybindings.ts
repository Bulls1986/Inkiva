import type { UiKeybinding } from './KeybindingConfigurator'

export interface KeybindingSearchItem extends UiKeybinding {
  englishDescription?: string
}

export function filterKeybindings<T extends KeybindingSearchItem>(
  items: readonly T[],
  query: string
): T[] {
  const normalized = query.trim().toLowerCase()
  if (!normalized) return [...items]

  const tokens = normalized.split(/\s+/).filter(Boolean)
  return items.filter((item) => {
    const haystack = [item.description, item.englishDescription, item.id, item.accelerator]
      .filter(Boolean)
      .join(' ')
      .toLowerCase()
    return tokens.every((token) => haystack.includes(token))
  })
}
