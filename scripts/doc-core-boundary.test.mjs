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

test('packages/doc-core remains zero-dependency, GPL-3.0, pure Node/TS, and under 15 KB', () => {
  const docCorePkg = readJson('packages/doc-core/package.json')
  assert.equal(docCorePkg.license, 'GPL-3.0')
  assert.deepEqual(docCorePkg.dependencies ?? {}, {})
  assert.deepEqual(docCorePkg.devDependencies ?? {}, {})

  const srcDir = join(rootDir, 'packages/doc-core/src')
  const files = collectTsFiles(srcDir)
  assert.ok(files.length > 0, 'packages/doc-core/src must contain TypeScript sources')

  const forbiddenPatterns = [
    /\belectron\b/i,
    /\bnode:fs\b/,
    /\bfs-extra\b/,
    /\btiktoken\b/i,
    /\bgpt-tokenizer\b/i,
    /\bjs-tiktoken\b/i,
    /\.wasm\b/i,
    /\bWebAssembly\b/,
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
    totalBytes < 15 * 1024,
    `packages/doc-core/src total bytes must be < 15360, got ${totalBytes}`
  )
})

test('packages/desktop runtime dependencies exclude @inkiva/doc-core, tiktoken, and wasm', () => {
  const desktopPkg = readJson('packages/desktop/package.json')
  const runtimeDeps = Object.keys(desktopPkg.dependencies ?? {})

  assert.equal(
    runtimeDeps.includes('@inkiva/doc-core'),
    false,
    '@inkiva/doc-core must be in devDependencies so it is bundled cleanly'
  )
  for (const dep of runtimeDeps) {
    assert.doesNotMatch(dep, /tiktoken|wasm/i, `Forbidden runtime dependency: ${dep}`)
  }
})
