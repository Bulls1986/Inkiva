import assert from 'node:assert/strict'
import { readdirSync, readFileSync, statSync } from 'node:fs'
import { join } from 'node:path'
import { test } from 'node:test'
import { fileURLToPath } from 'node:url'

const rootDir = fileURLToPath(new URL('..', import.meta.url))
const readJson = (rel) => JSON.parse(readFileSync(join(rootDir, rel), 'utf8'))

const collectTsFiles = (dir) => {
  const results = []
  for (const entry of readdirSync(dir, { withFileTypes: true })) {
    const full = join(dir, entry.name)
    if (entry.isDirectory()) {
      results.push(...collectTsFiles(full))
    } else if (entry.isFile() && entry.name.endsWith('.ts')) {
      results.push(full)
    }
  }
  return results
}

test('packages/kernel remains zero-dependency, GPL-3.0, free of Electron/Vue/Muya/Cordis, and lightweight', () => {
  const pkg = readJson('packages/kernel/package.json')
  assert.equal(pkg.name, '@inkiva/kernel')
  assert.equal(pkg.license, 'GPL-3.0')
  assert.deepEqual(pkg.dependencies ?? {}, {})
  assert.deepEqual(pkg.devDependencies ?? {}, {})

  const srcDir = join(rootDir, 'packages/kernel/src')
  const files = collectTsFiles(srcDir)
  assert.ok(files.length > 0, 'packages/kernel/src must contain TypeScript sources')

  const forbiddenPatterns = [
    /\belectron\b/i,
    /\bvue\b/i,
    /@muyajs\/core/,
    /\bcordis\b/i,
    /\brxjs\b/i,
    /\bnode:fs\b/,
    /\bwindow\./,
    /\bdocument\./
  ]

  let totalBytes = 0
  for (const file of files) {
    totalBytes += statSync(file).size
    const content = readFileSync(file, 'utf8')
    for (const pattern of forbiddenPatterns) {
      assert.doesNotMatch(content, pattern, `Forbidden pattern ${pattern} found in ${file}`)
    }
  }

  assert.ok(
    totalBytes < 16 * 1024,
    `packages/kernel/src total bytes must be < 16384, got ${totalBytes}`
  )
})
