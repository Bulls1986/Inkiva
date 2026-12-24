// Resolve an <img>'s src for export / static print (GH#678): a relative local
// path is resolved to an absolute `file://` URL against the current document
// directory; URLs, `data:` URIs, and already-absolute / `file://` srcs are left
// untouched. Ported from the legacy muyajs `getImageInfo(src)` so a saved
// styled-HTML / PDF document keeps rendering its images after it is moved out of
// the source folder.
import { encodeFilePathSegments } from '@shared/pdf/authorImageHtml'

const IMAGE_EXT_REG = /\.(?:jpeg|jpg|png|gif|svg|webp|avif|bmp|tiff|tif|ico)(?=[?#]|$)/i

const toEncodedImageFileUrl = (localPath: string): string => {
  const match = IMAGE_EXT_REG.exec(localPath)
  const splitIdx = match ? match.index + match[0].length : localPath.length
  const pathPart = localPath.slice(0, splitIdx)
  const queryPart = localPath.slice(splitIdx)
  return `file://${encodeFilePathSegments(pathPart)}${queryPart}`
}

export function resolveLocalImageSrc(src: string, baseDir?: string): string {
  if (!src) return src
  // Already a URL scheme (https:, http:, file:, data:, blob:, etc.) — leave as-is,
  // while keeping Windows drive paths (`C:\…` / `C:/…`) eligible for file:// rewriting.
  if (!/^[a-zA-Z]:[\\/]/.test(src) && /^[a-z][a-z\d+.-]*:/i.test(src)) return src
  // Only rewrite recognised local image paths (mirrors muyajs's IMAGE_EXT_REG
  // gate) — leave anything else untouched, e.g. an extensionless absolute
  // server path `/api/image?id=…` must not become `file:///api/image…`.
  if (!IMAGE_EXT_REG.test(src)) return src
  // Absolute local image path (POSIX / UNC / Windows drive) → file://.
  if (/^(?:\/|\\\\|[a-zA-Z]:[\\/])/.test(src)) return toEncodedImageFileUrl(src)
  // Relative local image path — resolve against the document directory.
  const dir = baseDir || window.DIRNAME
  if (dir) return toEncodedImageFileUrl(window.path.resolve(dir, src))
  return src
}
