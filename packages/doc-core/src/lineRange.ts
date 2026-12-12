export function formatPathLineRef(relativePath: string, startLine: number, endLine?: number): string {
  const posixPath = relativePath.replace(/\\/g, '/').replace(/^\.\//, '')
  const start = Math.max(1, Math.floor(startLine))
  if (endLine === undefined || endLine <= start) {
    return `${posixPath}:L${start}`
  }
  return `${posixPath}:L${start}-L${Math.floor(endLine)}`
}
