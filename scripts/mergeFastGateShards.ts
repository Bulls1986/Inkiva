import { mkdirSync, readFileSync, readdirSync, writeFileSync } from 'node:fs'
import { dirname, join, resolve } from 'node:path'

import { getFastGateShards, mergeFastGateShardReports } from '../perf/soak/fast-shards.js'

const readValue = (args: string[], flag: string): string => {
  const index = args.indexOf(flag)
  const value = args[index + 1]
  if (index < 0 || value === undefined || value.trim() === '') {
    throw new Error('missing ' + flag)
  }
  return value
}

const main = (): void => {
  const args = process.argv.slice(2)
  const inputRoot = resolve(readValue(args, '--input-root'))
  const outputPath = resolve(readValue(args, '--output'))

  if (readdirSync(inputRoot).length === 0) {
    throw new Error('fast-gate shard artifact root is empty')
  }

  const reports = getFastGateShards().map((shard) => {
    const artifact = 'desktop-performance-fast-shard-' + shard
    const filePath = join(inputRoot, artifact, 'fast.raw.json')
    try {
      return JSON.parse(readFileSync(filePath, 'utf8')) as unknown
    } catch (error) {
      throw new Error(
        'required fast-gate shard artifact is missing or invalid: ' +
          artifact +
          ' (' +
          (error instanceof Error ? error.message : String(error)) +
          ')',
        { cause: error }
      )
    }
  })

  const merged = mergeFastGateShardReports(reports)
  mkdirSync(dirname(outputPath), { recursive: true })
  writeFileSync(outputPath, JSON.stringify(merged, null, 2) + '\n', 'utf8')
}

try {
  main()
} catch (error) {
  console.error(error instanceof Error ? error.message : String(error))
  process.exitCode = 1
}
