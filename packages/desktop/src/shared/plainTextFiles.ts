export const PLAIN_TEXT_EXTENSIONS: readonly string[] = Object.freeze([
  'json',
  'yaml',
  'yml',
  'toml',
  'txt'
])

export type SourceLanguageMode =
  | 'markdown'
  | 'markdown-math'
  | 'json'
  | 'yaml'
  | 'toml'
  | 'text'

const extractLowerExtension = (pathname?: string | null): string => {
  if (!pathname || typeof pathname !== 'string') return ''
  const base = pathname.split(/[\\/]/).pop() ?? ''
  const dot = base.lastIndexOf('.')
  if (dot <= 0 || dot === base.length - 1) return ''
  return base.slice(dot + 1).toLowerCase()
}

export const isPlainTextDocumentPath = (pathname?: string | null): boolean => {
  const ext = extractLowerExtension(pathname)
  return !!ext && PLAIN_TEXT_EXTENSIONS.includes(ext)
}

export const resolveSourceLanguageMode = (pathname?: string | null): SourceLanguageMode => {
  const ext = extractLowerExtension(pathname)
  if (ext === 'json') return 'json'
  if (ext === 'yaml' || ext === 'yml') return 'yaml'
  if (ext === 'toml') return 'toml'
  if (ext === 'txt') return 'text'
  return 'markdown-math'
}
