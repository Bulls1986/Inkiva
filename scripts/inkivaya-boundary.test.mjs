import assert from 'node:assert/strict'
import { existsSync, readdirSync, readFileSync } from 'node:fs'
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

test('packages/inkivaya remains zero-dependency, GPL-3.0, zero-innerHTML, and DOM-free in core', () => {
  const pkg = readJson('packages/inkivaya/package.json')
  assert.equal(pkg.name, '@inkiva/inkivaya')
  assert.equal(pkg.license, 'GPL-3.0')
  assert.deepEqual(pkg.dependencies ?? {}, {})
  assert.deepEqual(pkg.devDependencies ?? {}, {})

  const srcDir = join(rootDir, 'packages/inkivaya/src')
  const allFiles = collectTsFiles(srcDir)
  assert.ok(allFiles.length > 0, 'packages/inkivaya/src must contain TypeScript sources')

  const forbiddenEverywhere = [
    /@muyajs\/core/,
    /\bvue\b/i,
    /\belectron\b/i,
    /\bmarked\b/i,
    /\bsnabbdom\b/i,
    /\binnerHTML\b/
  ]
  for (const file of allFiles) {
    const content = readFileSync(file, 'utf8')
    for (const pattern of forbiddenEverywhere) {
      assert.doesNotMatch(content, pattern, `Forbidden pattern ${pattern} found in ${file}`)
    }
  }

  const coreDir = join(srcDir, 'core')
  const coreFiles = collectTsFiles(coreDir)
  assert.ok(coreFiles.length > 0, 'packages/inkivaya/src/core must contain TypeScript sources')

  const forbiddenInCore = [/\bwindow\./, /\bdocument\./, /\bHTMLElement\b/]
  for (const file of coreFiles) {
    const content = readFileSync(file, 'utf8')
    for (const pattern of forbiddenInCore) {
      assert.doesNotMatch(content, pattern, `DOM pattern ${pattern} found in core file ${file}`)
    }
  }
})

test('packages/export-renderer stays headless, GPL-3.0, zero-innerHTML, and decoupled from @muyajs/core/vue/electron', () => {
  const pkg = readJson('packages/export-renderer/package.json')
  assert.equal(pkg.name, '@inkiva/export-renderer')
  assert.equal(pkg.license, 'GPL-3.0')
  assert.equal(pkg.private, true)
  const deps = pkg.dependencies ?? {}
  assert.deepEqual(Object.keys(deps), ['@inkiva/inkivaya'])
  assert.equal(deps['@inkiva/inkivaya'], 'workspace:*')
  assert.deepEqual(pkg.devDependencies ?? {}, {})

  const srcDir = join(rootDir, 'packages/export-renderer/src')
  const allFiles = collectTsFiles(srcDir)
  assert.ok(allFiles.length > 0, 'packages/export-renderer/src must contain TypeScript sources')

  const forbidden = [
    /@muyajs\/core/,
    /\bvue\b/i,
    /\belectron\b/i,
    /\bmarked\b/i,
    /\bsnabbdom\b/i,
    /\binnerHTML\b/,
    /\bwindow\./,
    /\bdocument\./,
    /\bHTMLElement\b/
  ]
  for (const file of allFiles) {
    const content = readFileSync(file, 'utf8')
    for (const pattern of forbidden) {
      assert.doesNotMatch(content, pattern, `Forbidden pattern ${pattern} found in ${file}`)
    }
  }
})

test('legacy @muyajs/core package, workflows, boundary script, and host adapter are retired (M4 Task #6 Phase 2)', () => {
  const retiredPaths = [
    'packages/muya',
    'packages/desktop/src/renderer/src/editor/MuyaHostAdapter.ts',
    'scripts/muya-public-type-boundary.test.mjs',
    '.github/workflows/muya-build.yml',
    '.github/workflows/muya-circular.yml',
    '.github/workflows/muya-e2e.yml',
    '.github/workflows/muya-lint.yml',
    '.github/workflows/muya-spec.yml',
    '.github/workflows/muya-test.yml'
  ]
  for (const rel of retiredPaths) {
    assert.equal(existsSync(join(rootDir, rel)), false, `Retired Muya artifact must not exist: ${rel}`)
  }

  const workspaceYaml = readFileSync(join(rootDir, 'pnpm-workspace.yaml'), 'utf8')
  assert.doesNotMatch(workspaceYaml, /packages\/muya/, 'pnpm-workspace.yaml must not list packages/muya')

  const rootPkgText = readFileSync(join(rootDir, 'package.json'), 'utf8')
  assert.doesNotMatch(rootPkgText, /@muyajs\/core/, 'root package.json must not reference @muyajs/core')
  assert.doesNotMatch(
    rootPkgText,
    /muya-public-type-boundary/,
    'root package.json must not reference retired muya-public-type-boundary.test.mjs'
  )

  const desktopPkg = readJson('packages/desktop/package.json')
  const allDesktopDeps = [
    ...Object.keys(desktopPkg.dependencies ?? {}),
    ...Object.keys(desktopPkg.devDependencies ?? {}),
    ...Object.keys(desktopPkg.optionalDependencies ?? {}),
    ...Object.keys(desktopPkg.peerDependencies ?? {})
  ]
  assert.equal(
    allDesktopDeps.includes('@muyajs/core'),
    false,
    'packages/desktop/package.json must not declare @muyajs/core'
  )
})
