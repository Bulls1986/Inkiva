export type TemplateVariableName = 'date' | 'time' | 'datetime' | 'title'

const TEMPLATE_VAR_RE = /\{\{\s*(date|time|datetime|title)\s*\}\}/g

export const extractTemplateVariables = (content: string): TemplateVariableName[] => {
  const seen = new Set<TemplateVariableName>()
  for (const match of content.matchAll(TEMPLATE_VAR_RE)) {
    seen.add(match[1] as TemplateVariableName)
  }
  return Array.from(seen)
}

export const expandTemplateVariables = (
  content: string,
  context?: { title?: string; now?: Date }
): string => {
  const now = context?.now ?? new Date()
  const pad = (n: number): string => String(n).padStart(2, '0')
  const dateStr = `${now.getFullYear()}-${pad(now.getMonth() + 1)}-${pad(now.getDate())}`
  const timeStr = `${pad(now.getHours())}:${pad(now.getMinutes())}`
  const dateTimeStr = `${dateStr} ${timeStr}`
  const titleStr = context?.title?.trim() || 'Untitled'

  return content.replace(TEMPLATE_VAR_RE, (_full, name: TemplateVariableName) => {
    switch (name) {
      case 'date':
        return dateStr
      case 'time':
        return timeStr
      case 'datetime':
        return dateTimeStr
      case 'title':
        return titleStr
    }
  })
}
