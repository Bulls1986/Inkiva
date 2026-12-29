import path from 'node:path'

export interface UpdateFileEntry {
  url: string
  sha512: string
  size?: number
}

export interface UpdateMetadata {
  version: string
  files: UpdateFileEntry[]
  path?: string
  sha512?: string
}

const scalar = (value: string): string => value.trim().replace(/^['"]|['"]$/g, '')

const isSafeArtifactFilename = (filename: string): boolean => {
  if (!filename || filename.includes('\\') || filename.includes('\0')) return false
  return path.posix.basename(filename) === filename && path.basename(filename) === filename
}

export const parseUpdateMetadata = (filename: string, source: string): UpdateMetadata => {
  const versionMatch = source.match(/^version:\s*(.+?)\s*$/m)
  if (!versionMatch) {
    throw Object.assign(new Error(`${filename} is missing a version`), {
      code: 'ERR_UPDATER_INVALID_UPDATE_INFO'
    })
  }

  const lines = source.split(/\r?\n/)
  const files: UpdateFileEntry[] = []
  for (let index = 0; index < lines.length; index += 1) {
    const urlMatch = lines[index].match(/^\s*-\s+url:\s*(.+?)\s*$/)
    if (!urlMatch) continue

    let sha512: string | undefined
    let size: number | undefined
    for (let next = index + 1; next < lines.length; next += 1) {
      if (/^\s*-\s+url:\s*/.test(lines[next])) break
      const shaMatch = lines[next].match(/^\s+sha512:\s*(.+?)\s*$/)
      if (shaMatch) sha512 = scalar(shaMatch[1])
      const sizeMatch = lines[next].match(/^\s+size:\s*(\d+)\s*$/)
      if (sizeMatch) size = Number(sizeMatch[1])
    }
    if (!sha512) {
      throw Object.assign(new Error(`${filename} has a file entry without sha512 metadata`), {
        code: 'ERR_UPDATER_INVALID_UPDATE_INFO'
      })
    }
    const url = scalar(urlMatch[1])
    if (!isSafeArtifactFilename(url)) {
      throw Object.assign(new Error(`${filename} contains an unsafe artifact path: ${url}`), {
        code: 'ERR_UPDATER_INVALID_UPDATE_INFO'
      })
    }
    files.push({ url, sha512, ...(size === undefined ? {} : { size }) })
  }

  const pathMatch = source.match(/^path:\s*(.+?)\s*$/m)
  const sha512Match = source.match(/^sha512:\s*(.+?)\s*$/m)
  const topLevelPath = pathMatch ? scalar(pathMatch[1]) : undefined
  if (topLevelPath && !isSafeArtifactFilename(topLevelPath)) {
    throw Object.assign(new Error(`${filename} contains an unsafe top-level path: ${topLevelPath}`), {
      code: 'ERR_UPDATER_INVALID_UPDATE_INFO'
    })
  }

  return {
    version: scalar(versionMatch[1]),
    files,
    ...(topLevelPath ? { path: topLevelPath } : {}),
    ...(sha512Match ? { sha512: scalar(sha512Match[1]) } : {})
  }
}

export const findMacZipEntryForArch = (
  metadata: UpdateMetadata,
  arch: string
): UpdateFileEntry | null => {
  const normalizedArch = arch === 'arm64' ? 'arm64' : 'x64'
  const expectedName = `inkiva-mac-${normalizedArch}-${metadata.version}.zip`
  return metadata.files.find((entry) => entry.url === expectedName) ?? null
}
