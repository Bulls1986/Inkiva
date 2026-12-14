import { existsSync, readdirSync, readFileSync, statSync } from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

const MIB = 1024 * 1024

export interface BundleBudgetsConfig {
  schemaVersion: number
  renderer: {
    totalMaxMiB: number
    appEntryMaxMiB: number
    chunkMaxMiB: number
  }
  installers: Record<
    string,
    {
      pattern: string
      maxMiB: number
    }
  >
}

export interface RendererBudgetResult {
  passed: boolean
  totalBytes: number
  appEntryFiles: Array<{ file: string; bytes: number }>
  oversizedChunks: Array<{ file: string; bytes: number }>
  violations: string[]
}

export interface InstallerBudgetResult {
  passed: boolean
  matched: Array<{ key: string; file: string; bytes: number; maxBytes: number }>
  violations: string[]
}

const formatMiB = (bytes: number): string => `${(bytes / MIB).toFixed(2)} MiB`

const sumDirectoryBytes = (dir: string): number => {
  let total = 0
  for (const entry of readdirSync(dir, { withFileTypes: true })) {
    const fullPath = path.join(dir, entry.name)
    if (entry.isDirectory()) {
      total += sumDirectoryBytes(fullPath)
    } else if (entry.isFile()) {
      total += statSync(fullPath).size
    }
  }
  return total
}

export const loadBundleBudgets = (
  budgetsPath = fileURLToPath(new URL('./bundle-budgets.json', import.meta.url))
): BundleBudgetsConfig => JSON.parse(readFileSync(budgetsPath, 'utf8')) as BundleBudgetsConfig

export const verifyRendererBudgets = (
  rendererDir: string,
  budgets: BundleBudgetsConfig
): RendererBudgetResult => {
  const violations: string[] = []
  if (!existsSync(rendererDir) || !statSync(rendererDir).isDirectory()) {
    return {
      passed: false,
      totalBytes: 0,
      appEntryFiles: [],
      oversizedChunks: [],
      violations: [`renderer output directory is missing: ${rendererDir}`]
    }
  }

  const totalBytes = sumDirectoryBytes(rendererDir)
  const totalMaxBytes = Math.floor(budgets.renderer.totalMaxMiB * MIB)
  if (totalBytes > totalMaxBytes) {
    violations.push(
      `out/renderer total ${formatMiB(totalBytes)} exceeds budget ${budgets.renderer.totalMaxMiB.toFixed(2)} MiB`
    )
  }

  const assetsDir = path.join(rendererDir, 'assets')
  if (!existsSync(assetsDir) || !statSync(assetsDir).isDirectory()) {
    violations.push(`renderer assets directory is missing: ${assetsDir}`)
    return { passed: false, totalBytes, appEntryFiles: [], oversizedChunks: [], violations }
  }

  const assetEntries = readdirSync(assetsDir, { withFileTypes: true })
    .filter((entry) => entry.isFile() && /\.(?:js|mjs)$/.test(entry.name))
    .map((entry) => ({
      file: entry.name,
      bytes: statSync(path.join(assetsDir, entry.name)).size
    }))

  const appEntryFiles = assetEntries.filter((entry) => /^appEntry-[^/]*\.js$/.test(entry.file))
  if (appEntryFiles.length === 0) {
    violations.push(`assets/appEntry-*.js is missing in ${assetsDir}`)
  }

  const appEntryMaxBytes = Math.floor(budgets.renderer.appEntryMaxMiB * MIB)
  for (const entry of appEntryFiles) {
    if (entry.bytes > appEntryMaxBytes) {
      violations.push(
        `assets/${entry.file} (${formatMiB(entry.bytes)}) exceeds budget ${budgets.renderer.appEntryMaxMiB.toFixed(2)} MiB`
      )
    }
  }

  const chunkMaxBytes = Math.floor(budgets.renderer.chunkMaxMiB * MIB)
  const oversizedChunks = assetEntries.filter(
    (entry) => !/^appEntry-[^/]*\.js$/.test(entry.file) && entry.bytes > chunkMaxBytes
  )
  for (const chunk of oversizedChunks) {
    violations.push(
      `assets/${chunk.file} (${formatMiB(chunk.bytes)}) exceeds chunk budget ${budgets.renderer.chunkMaxMiB.toFixed(2)} MiB`
    )
  }

  return {
    passed: violations.length === 0,
    totalBytes,
    appEntryFiles,
    oversizedChunks,
    violations
  }
}

export const verifyInstallerBudgets = (
  distDir: string,
  budgets: BundleBudgetsConfig
): InstallerBudgetResult => {
  const violations: string[] = []
  const matched: InstallerBudgetResult['matched'] = []
  if (!existsSync(distDir) || !statSync(distDir).isDirectory()) {
    return {
      passed: false,
      matched,
      violations: [`installer dist directory is missing: ${distDir}`]
    }
  }

  const files = readdirSync(distDir, { withFileTypes: true })
    .filter((entry) => entry.isFile())
    .map((entry) => entry.name)

  for (const [key, rule] of Object.entries(budgets.installers)) {
    const regex = new RegExp(rule.pattern)
    const hits = files.filter((file) => regex.test(file))
    if (hits.length === 0) {
      violations.push(`installer budget "${key}" matched no artifacts in ${distDir} (pattern: ${rule.pattern})`)
      continue
    }

    const maxBytes = Math.floor(rule.maxMiB * MIB)
    for (const file of hits) {
      const bytes = statSync(path.join(distDir, file)).size
      matched.push({ key, file, bytes, maxBytes })
      if (bytes > maxBytes) {
        violations.push(
          `installer "${key}" (${file}: ${formatMiB(bytes)}) exceeds budget ${rule.maxMiB.toFixed(2)} MiB`
        )
      }
    }
  }

  return {
    passed: violations.length === 0,
    matched,
    violations
  }
}

type Mode = 'renderer' | 'installers'

const parseCliArgs = (
  args: string[]
): { mode: Mode; dir?: string; budgetsPath?: string } => {
  let mode: Mode | undefined
  let dir: string | undefined
  let budgetsPath: string | undefined

  for (let index = 0; index < args.length; index += 1) {
    const flag = args[index]
    const value = args[index + 1]
    if (flag === '--mode' && (value === 'renderer' || value === 'installers')) {
      mode = value
    } else if (flag === '--dir' && value) {
      dir = value
    } else if (flag === '--budgets' && value) {
      budgetsPath = value
    } else {
      throw new Error(`unknown or incomplete argument: ${flag ?? ''}`)
    }
    index += 1
  }

  if (!mode) {
    throw new Error(
      'usage: verifyBundleBudgets.ts --mode <renderer|installers> [--dir <path>] [--budgets <path>]'
    )
  }
  return { mode, dir, budgetsPath }
}

const main = (): void => {
  const { mode, dir, budgetsPath } = parseCliArgs(process.argv.slice(2))
  const budgets = loadBundleBudgets(budgetsPath ? path.resolve(budgetsPath) : undefined)
  const targetDir = path.resolve(
    dir ?? (mode === 'renderer' ? 'packages/desktop/out/renderer' : 'dist')
  )

  const result =
    mode === 'renderer'
      ? verifyRendererBudgets(targetDir, budgets)
      : verifyInstallerBudgets(targetDir, budgets)

  if (mode === 'renderer') {
    const r = result as RendererBudgetResult
    console.log(
      `[bundle-budget:renderer] total=${formatMiB(r.totalBytes)} (limit ${budgets.renderer.totalMaxMiB.toFixed(2)} MiB), appEntry=${r.appEntryFiles.map((f) => `${f.file}:${formatMiB(f.bytes)}`).join(',') || 'missing'}`
    )
  } else {
    const r = result as InstallerBudgetResult
    for (const item of r.matched) {
      console.log(
        `[bundle-budget:installers] ${item.key} (${item.file}): ${formatMiB(item.bytes)} / ${formatMiB(item.maxBytes)}`
      )
    }
  }

  if (!result.passed) {
    for (const violation of result.violations) {
      console.error(`::error title=Bundle budget exceeded::${violation}`)
    }
    process.exitCode = 1
  }
}

const isMainModule =
  process.argv[1] !== undefined && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)

if (isMainModule) {
  try {
    main()
  } catch (error) {
    console.error(error instanceof Error ? error.message : String(error))
    process.exitCode = 1
  }
}
