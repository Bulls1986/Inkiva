#!/usr/bin/env node
import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

const __filename = fileURLToPath(import.meta.url)
const __dirname = path.dirname(__filename)
const defaultLocalesDir = path.resolve(__dirname, '..', 'packages', 'desktop', 'static', 'locales')

function parseArgs (argv) {
  let check = false
  let localesDir = defaultLocalesDir

  for (let i = 0; i < argv.length; i += 1) {
    const arg = argv[i]
    if (arg === '--check') {
      check = true
    } else if (arg === '--dir') {
      const next = argv[i + 1]
      if (!next) {
        console.error('Error: --dir requires a directory path')
        process.exit(1)
      }
      localesDir = path.resolve(next)
      i += 1
    } else if (arg.startsWith('--dir=')) {
      localesDir = path.resolve(arg.slice('--dir='.length))
    } else {
      console.error(`Error: Unknown argument: ${arg}`)
      process.exit(1)
    }
  }

  return { check, localesDir }
}

function main () {
  const { check, localesDir } = parseArgs(process.argv.slice(2))

  if (!fs.existsSync(localesDir)) {
    console.error(`Error: Locales directory does not exist: ${localesDir}`)
    process.exit(1)
  }

  const sourceFiles = fs
    .readdirSync(localesDir)
    .filter((file) => file.endsWith('.json') && !file.endsWith('.min.json'))
    .sort()

  if (sourceFiles.length === 0) {
    console.error(`Error: No locale source *.json files found in ${localesDir}`)
    process.exit(1)
  }

  const mismatches = []

  for (const file of sourceFiles) {
    const baseName = file.slice(0, -'.json'.length)
    const srcPath = path.join(localesDir, file)
    const minPath = path.join(localesDir, `${baseName}.min.json`)

    const srcContent = fs.readFileSync(srcPath, 'utf8')
    let parsed
    try {
      parsed = JSON.parse(srcContent)
    } catch (err) {
      mismatches.push(`${file}: invalid JSON (${err.message})`)
      continue
    }

    const expectedMin = JSON.stringify(parsed)

    if (check) {
      if (!fs.existsSync(minPath)) {
        mismatches.push(`${baseName}.min.json: missing`)
        continue
      }
      const actualMin = fs.readFileSync(minPath, 'utf8')
      if (actualMin !== expectedMin) {
        mismatches.push(`${baseName}.min.json: out of sync with ${file}`)
      }
    } else {
      fs.writeFileSync(minPath, expectedMin, 'utf8')
    }
  }

  if (check) {
    if (mismatches.length > 0) {
      console.error('Locale minification check FAILED:')
      for (const line of mismatches) {
        console.error(`  - ${line}`)
      }
      process.exit(1)
    }
    console.log(`OK: ${sourceFiles.length} minified locale files match their source JSON.`)
  } else {
    console.log(`OK: Generated ${sourceFiles.length} minified locale files in ${localesDir}.`)
  }
}

main()
