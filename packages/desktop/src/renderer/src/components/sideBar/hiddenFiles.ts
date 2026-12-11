const normalizePath = (value: string): string => value.replace(/\\/g, '/').replace(/\/+$/, '')

/**
 * Determine whether a tree node should be rendered with hidden-item styling.
 * Checks path segments relative to the opened root folder so a dot-named root
 * folder does not dim every normal file inside it.
 */
export const isHiddenTreeItem = (pathnameOrName: string, rootPathname?: string): boolean => {
  if (!pathnameOrName) return false

  const normalizedTarget = normalizePath(pathnameOrName)
  if (rootPathname) {
    const normalizedRoot = normalizePath(rootPathname)
    if (normalizedTarget === normalizedRoot) {
      return false
    }
    const prefix = `${normalizedRoot}/`
    const relative = normalizedTarget.startsWith(prefix)
      ? normalizedTarget.slice(prefix.length)
      : normalizedTarget
    return relative.split('/').some((segment) => segment.startsWith('.') && segment !== '.' && segment !== '..')
  }

  return normalizedTarget.split('/').some((segment) => segment.startsWith('.') && segment !== '.' && segment !== '..')
}
