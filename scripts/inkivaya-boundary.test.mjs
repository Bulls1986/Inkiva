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
  assert.equal(
    typeof (desktopPkg.devDependencies ?? {})['@types/prismjs'],
    'string',
    'packages/desktop/package.json must declare @types/prismjs for clean CI typecheck'
  )
})

const stripComments = (source) =>
  source.replace(/\/\*[\s\S]*?\*\//g, '').replace(/(^|[^:])\/\/.*$/gm, '$1')

const collectCodeFiles = (dir) => {
  const results = []
  if (!existsSync(dir)) return results
  for (const entry of readdirSync(dir, { withFileTypes: true })) {
    const full = join(dir, entry.name)
    if (entry.isDirectory()) {
      results.push(...collectCodeFiles(full))
    } else if (entry.isFile() && /\.(?:ts|tsx|js|jsx|mjs|cjs)$/.test(entry.name)) {
      results.push(full)
    }
  }
  return results
}

test('desktop E2E and perf suites contain zero executable path references to retired packages/muya', () => {
  const scanDirs = ['packages/desktop/test/e2e', 'perf']
  const retiredPathPattern = /packages\/muya|\.\.\/muya/
  for (const relDir of scanDirs) {
    for (const file of collectCodeFiles(join(rootDir, relDir))) {
      const codeOnly = stripComments(readFileSync(file, 'utf8'))
      assert.doesNotMatch(
        codeOnly,
        retiredPathPattern,
        `Executable reference to retired packages/muya found in ${file}`
      )
    }
  }
})

test('root package.json defines test:inkivaya and .github/workflows/test.yml gates inkivaya unit tests, boundary check, and typecheck', () => {
  const rootPkg = readJson('package.json')
  const inkivayaTestScript = rootPkg.scripts?.['test:inkivaya']
  assert.equal(typeof inkivayaTestScript, 'string', 'root package.json must define scripts["test:inkivaya"]')
  assert.match(
    inkivayaTestScript,
    /vitest\s+run/,
    'scripts["test:inkivaya"] must invoke vitest run using existing workspace tooling'
  )
  assert.match(
    inkivayaTestScript,
    /\binkivaya\b/,
    'scripts["test:inkivaya"] must target packages/inkivaya tests'
  )
  assert.doesNotMatch(
    inkivayaTestScript,
    /--filter\s+@inkiva\/inkivaya/,
    'scripts["test:inkivaya"] must not rely on @inkiva/inkivaya owning vitest'
  )
  assert.match(
    inkivayaTestScript,
    /--no-file-parallelism\b/,
    'scripts["test:inkivaya"] must disable file parallelism to avoid shared CI CPU contention'
  )
  assert.match(
    inkivayaTestScript,
    /--no-isolate\b/,
    'scripts["test:inkivaya"] must disable per-file worker isolation to avoid spawning 40+ workers'
  )

  const testWorkflowActive = readFileSync(join(rootDir, '.github/workflows/test.yml'), 'utf8')
    .split(/\r?\n/)
    .filter((line) => !line.trimStart().startsWith('#'))
    .join('\n')

  assert.match(
    testWorkflowActive,
    /^\s*run:\s*pnpm\s+(?:run\s+)?test:inkivaya\s*$/m,
    '.github/workflows/test.yml must run pnpm run test:inkivaya'
  )
  assert.match(
    testWorkflowActive,
    /^\s*run:\s*pnpm\s+(?:run\s+)?test:arch:inkivaya\s*$/m,
    '.github/workflows/test.yml must run pnpm run test:arch:inkivaya'
  )
  assert.match(
    testWorkflowActive,
    /^\s*run:\s*(?:pnpm\s+exec\s+)?tsc\s+-p\s+packages\/inkivaya\/tsconfig\.json\s+--noEmit\s*$/m,
    '.github/workflows/test.yml must typecheck packages/inkivaya/tsconfig.json'
  )
})
