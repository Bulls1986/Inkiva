import { createHash } from 'node:crypto'
import fs from 'node:fs'
import { createRequire } from 'node:module'
import path from 'node:path'
import { fileURLToPath, pathToFileURL } from 'node:url'

type BlockMapData = {
  size: number
  sha512: string
}

export type BlockMapBuilder = (
  inFile: string,
  compressionFormat: 'gzip' | 'deflate',
  outFile?: string
) => Promise<BlockMapData>

type ArtifactDigest = {
  sha512: string
  size: number
}

const scalar = (value: string): string => value.trim().replace(/^['"]|['"]$/g, '')

export const computeFileDigest = (filePath: string): ArtifactDigest => {
  const content = fs.readFileSync(filePath)
  return {
    sha512: createHash('sha512').update(content).digest('base64'),
    size: content.length
  }
}

export const resolveBlockMapBuilder = async(repoRoot: string): Promise<BlockMapBuilder> => {
  const desktopPackageJson = path.join(repoRoot, 'packages/desktop/package.json')
  const desktopRequire = createRequire(desktopPackageJson)
  const electronBuilderEntry = desktopRequire.resolve('electron-builder')
  const builderRequire = createRequire(electronBuilderEntry)
  const appBuilderLibEntry = builderRequire.resolve('app-builder-lib')
  const blockmapModulePath = path.join(
    path.dirname(appBuilderLibEntry),
    'targets/blockmap/blockmap.js'
  )
  const mod = (await import(pathToFileURL(blockmapModulePath).href)) as {
    buildBlockMap?: BlockMapBuilder
  }
  if (typeof mod.buildBlockMap !== 'function') {
    throw new Error(`Unable to load buildBlockMap from ${blockmapModulePath}`)
  }
  return mod.buildBlockMap
}

export const refreshLatestYamlContent = (
  source: string,
  digestsByUrl: ReadonlyMap<string, ArtifactDigest>
): string => {
  const lines = source.split(/\r?\n/)
  const output: string[] = []
  let currentUrl: string | undefined
  let currentUrlIndent = ''
  let sawSha512ForCurrent = false
  let sawSizeForCurrent = false
  let topLevelPath: string | undefined

  const flushMissingFields = (): void => {
    if (!currentUrl) return
    const digest = digestsByUrl.get(currentUrl)
    if (!digest) return
    const propIndent = `${currentUrlIndent}  `
    if (!sawSha512ForCurrent) output.push(`${propIndent}sha512: ${digest.sha512}`)
    if (!sawSizeForCurrent) output.push(`${propIndent}size: ${digest.size}`)
  }

  for (const line of lines) {
    const urlMatch = line.match(/^(\s*)-\s+url:\s*(.+?)\s*$/)
    if (urlMatch) {
      flushMissingFields()
      currentUrlIndent = urlMatch[1]
      currentUrl = scalar(urlMatch[2])
      sawSha512ForCurrent = false
      sawSizeForCurrent = false
      output.push(line)
      continue
    }

    if (currentUrl !== undefined) {
      if (/^\S/.test(line) && line.trim() !== '') {
        flushMissingFields()
        currentUrl = undefined
      } else {
        const shaMatch = line.match(/^(\s+)sha512:\s*.+?\s*$/)
        if (shaMatch) {
          const digest = digestsByUrl.get(currentUrl)
          output.push(digest ? `${shaMatch[1]}sha512: ${digest.sha512}` : line)
          sawSha512ForCurrent = true
          continue
        }
        const sizeMatch = line.match(/^(\s+)size:\s*\d+\s*$/)
        if (sizeMatch) {
          const digest = digestsByUrl.get(currentUrl)
          output.push(digest ? `${sizeMatch[1]}size: ${digest.size}` : line)
          sawSizeForCurrent = true
          continue
        }
        output.push(line)
        continue
      }
    }

    const pathMatch = line.match(/^path:\s*(.+?)\s*$/)
    if (pathMatch) {
      topLevelPath = scalar(pathMatch[1])
      output.push(line)
      continue
    }

    const topShaMatch = line.match(/^sha512:\s*.+?\s*$/)
    if (topShaMatch && topLevelPath) {
      const digest = digestsByUrl.get(topLevelPath)
      output.push(digest ? `sha512: ${digest.sha512}` : line)
      continue
    }

    output.push(line)
  }

  flushMissingFields()
  return output.join('\n')
}

export type RefreshMetadataOptions = {
  distDir: string
  repoRoot?: string
  blockMapBuilder?: BlockMapBuilder
}

export const refreshWindowsUpdateMetadata = async({
  distDir,
  repoRoot = process.cwd(),
  blockMapBuilder
}: RefreshMetadataOptions): Promise<{
  setupExe: string
  blockmapFile: string
  updatedFiles: string[]
}> => {
  const resolvedDist = path.resolve(distDir)
  if (!fs.existsSync(resolvedDist)) {
    throw new Error(`Windows dist directory not found: ${resolvedDist}`)
  }

  const latestYmlPath = path.join(resolvedDist, 'latest.yml')
  if (!fs.existsSync(latestYmlPath)) {
    throw new Error(`Windows updater metadata not found: ${latestYmlPath}`)
  }

  const setupFiles = fs
    .readdirSync(resolvedDist)
    .filter((name) => name.endsWith('-setup.exe'))
    .sort()
  if (setupFiles.length !== 1) {
    throw new Error(
      `Expected exactly 1 Windows setup installer (*-setup.exe) in ${resolvedDist}, found ${setupFiles.length}`
    )
  }

  const setupFilename = setupFiles[0]
  const setupExePath = path.join(resolvedDist, setupFilename)
  const blockmapPath = `${setupExePath}.blockmap`

  const buildBlockMap = blockMapBuilder ?? (await resolveBlockMapBuilder(repoRoot))
  await buildBlockMap(setupExePath, 'gzip', blockmapPath)

  const digestsByUrl = new Map<string, ArtifactDigest>()
  const updatedFiles: string[] = []
  for (const filename of fs.readdirSync(resolvedDist)) {
    if (filename.endsWith('-setup.exe') || (filename.startsWith('inkiva-win-') && filename.endsWith('.zip'))) {
      const fullPath = path.join(resolvedDist, filename)
      digestsByUrl.set(filename, computeFileDigest(fullPath))
      updatedFiles.push(filename)
    }
  }

  const originalLatest = fs.readFileSync(latestYmlPath, 'utf8')
  const refreshedLatest = refreshLatestYamlContent(originalLatest, digestsByUrl)
  fs.writeFileSync(latestYmlPath, refreshedLatest)

  return {
    setupExe: setupExePath,
    blockmapFile: blockmapPath,
    updatedFiles: updatedFiles.sort()
  }
}

export const isMainEntrypoint = (
  moduleUrl: string,
  argv1: string | undefined = process.argv[1],
  windowsMode = process.platform === 'win32'
): boolean => {
  if (!argv1) return false
  const pathImpl = windowsMode ? path.win32 : path
  return pathImpl.resolve(argv1) === pathImpl.resolve(fileURLToPath(moduleUrl, { windows: windowsMode }))
}

if (isMainEntrypoint(import.meta.url)) {
  const distDir = process.argv[2] ?? 'dist'
  refreshWindowsUpdateMetadata({ distDir })
    .then((result) => {
      console.log(
        `Refreshed Windows blockmap (${path.basename(result.blockmapFile)}) and latest.yml for: ${result.updatedFiles.join(', ')}`
      )
    })
    .catch((error) => {
      console.error(error instanceof Error ? error.message : String(error))
      process.exit(1)
    })
}
