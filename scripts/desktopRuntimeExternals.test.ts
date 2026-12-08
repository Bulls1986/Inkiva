import assert from 'node:assert/strict'
import { existsSync, readdirSync, readFileSync } from 'node:fs'
import { isBuiltin } from 'node:module'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import test from 'node:test'

const repositoryRoot = fileURLToPath(new URL('../', import.meta.url))
const desktopRoot = path.join(repositoryRoot, 'packages/desktop')
const outDir = path.join(desktopRoot, 'out')
const packageJson = JSON.parse(
  readFileSync(path.join(desktopRoot, 'package.json'), 'utf8')
) as { dependencies?: Record<string, string> }
const buildConfig = readFileSync(path.join(desktopRoot, 'electron.vite.config.ts'), 'utf8')

const declaredDependencies = Object.keys(packageJson.dependencies ?? {})

const packageNameFromSpecifier = (specifier: string): string =>
  specifier.startsWith('@') ? specifier.split('/').slice(0, 2).join('/') : specifier.split('/')[0]

const collectRequireSpecifiers = (filePath: string): string[] => {
  const source = readFileSync(filePath, 'utf8')
  const specifiers = new Set<string>()
  const requirePattern = /(?<!`)\brequire\(\s*(['"])([^'"]+)\1\s*\)/g

  for (const match of source.matchAll(requirePattern)) {
    const specifier = match[2]
    if (!specifier.startsWith('./') && !specifier.startsWith('../')) specifiers.add(specifier)
  }

  return [...specifiers]
}

const externalizedConfigPackages = (): string[] => {
  const mainSection = buildConfig.slice(
    buildConfig.indexOf('main: {'),
    buildConfig.indexOf('preload: {')
  )
  const includeMatch = mainSection.match(/externalizeDeps:\s*\{[\s\S]*?include:\s*\[([\s\S]*?)\]/)
  assert.ok(includeMatch, 'expected the main process externalizeDeps include list')

  return [...includeMatch[1].matchAll(/['"]([^'"]+)['"]/g)].map(match => match[1])
}

const assertSubsetOfDependencies = (packages: string[], description: string): void => {
  const undeclared = packages.filter(name => !declaredDependencies.includes(name))
  assert.deepEqual(undeclared, [], `${description} declares packages outside desktop dependencies`)
}

test('externalizes only runtime dependencies that the desktop package declares', () => {
  assertSubsetOfDependencies(
    externalizedConfigPackages(),
    'electron.vite.config.ts main externalizeDeps'
  )
})

test('main and preload bundles only require builtins or declared runtime dependencies', () => {
  if (!existsSync(outDir)) return
  assert.ok(existsSync(path.join(outDir, 'main')), 'desktop out/main is missing')
  assert.ok(existsSync(path.join(outDir, 'preload')), 'desktop out/preload is missing')

  const bundles = [
    path.join(outDir, 'main/index.js'),
    ...readdirSync(path.join(outDir, 'preload'))
      .filter(name => name.endsWith('.js'))
      .map(name => path.join(outDir, 'preload', name))
  ]
  assert.ok(bundles.length > 1, 'expected the main bundle and at least one preload bundle')

  for (const bundlePath of bundles) {
    const undeclared = collectRequireSpecifiers(bundlePath)
      .filter(specifier => specifier !== 'electron' && !isBuiltin(specifier))
      .map(packageNameFromSpecifier)
      .filter(name => !declaredDependencies.includes(name))

    assert.deepEqual(
      undeclared,
      [],
      `${path.relative(repositoryRoot, bundlePath)} has undeclared external requires`
    )
  }
})
