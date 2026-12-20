/* eslint-disable @typescript-eslint/ban-ts-comment, @typescript-eslint/no-require-imports */
// @ts-nocheck
'use strict'

const fs = require('fs')
const path = require('path')
const checker = require('license-checker')

// license-checker keys packages as "<name>@<version>", and excludePackages
// matches that string exactly — name-only entries don't match. Build the
// workspace exclusions at runtime from each package's own package.json so
// version bumps stay in sync automatically. @marktext/file-icons stays
// pinned because it's a published third-party dep that license-checker
// fails to detect (MIT).
const repoRoot = path.resolve(__dirname, '..')
const desktopPkg = require(path.join(repoRoot, 'packages/desktop/package.json'))
const muyaPkg = require(path.join(repoRoot, 'packages/muya/package.json'))
const docCorePkg = require(path.join(repoRoot, 'packages/doc-core/package.json'))
const kernelPkg = require(path.join(repoRoot, 'packages/kernel/package.json'))
const inkivayaPkg = require(path.join(repoRoot, 'packages/inkivaya/package.json'))
const exportRendererPkg = require(path.join(repoRoot, 'packages/export-renderer/package.json'))

const devToolNames = new Set([
  '@electron/rebuild',
  '@playwright/test',
  '@vitejs/plugin-vue',
  '@vitest/coverage-v8',
  'cross-env',
  'electron',
  'electron-builder',
  'electron-vite',
  'jsdom',
  'patch-package',
  'playwright',
  'postcss-preset-env',
  'tsx',
  'typescript',
  'vite',
  'vite-svg-loader',
  'vitest',
  'vue-tsc',
  ...Object.keys(muyaPkg.devDependencies ?? {})
])

for (const name of Object.keys(desktopPkg.devDependencies ?? {})) {
  if (name.startsWith('@types/')) {
    devToolNames.add(name)
  }
}

const resolveInstalledPkgId = (name) => {
  for (const base of [
    path.join(repoRoot, 'packages/desktop/node_modules'),
    path.join(repoRoot, 'packages/muya/node_modules'),
    path.join(repoRoot, 'node_modules')
  ]) {
    const pkgPath = path.join(base, name, 'package.json')
    if (fs.existsSync(pkgPath)) {
      const { version } = require(pkgPath)
      return `${name}@${version}`
    }
  }
  return null
}

const devToolExclusions = [...devToolNames]
  .map(resolveInstalledPkgId)
  .filter(Boolean)

const workspaceExclusions = [desktopPkg, muyaPkg, docCorePkg, kernelPkg, inkivayaPkg, exportRendererPkg]
  .map(({ name, version }) => `${name}@${version}`)
  .concat('@marktext/file-icons')
  .concat(devToolExclusions)
  .join(';')

const isExcludedDevTool = (pkgKey) => {
  const atIndex = pkgKey.lastIndexOf('@')
  const name = atIndex > 0 ? pkgKey.slice(0, atIndex) : pkgKey
  return name.startsWith('@types/') || devToolNames.has(name)
}

const getLicenses = (rootDir, callback) => {
  checker.init(
    {
      start: rootDir,
      direct: true,
      excludePackages: workspaceExclusions,
      json: true,
      onlyAllow:
        'Unlicense;WTFPL;ISC;MIT;BSD;Apache-2.0;MIT*;Apache;Apache*;BSD*;CC0-1.0;CC-BY-4.0;CC-BY-3.0;BlueOak-1.0.0'
    },
    function(err, packages) {
      if (err || !packages) {
        callback(err, packages, checker)
        return
      }
      const bundledPackages = Object.fromEntries(
        Object.entries(packages).filter(([key]) => !isExcludedDevTool(key))
      )
      callback(null, bundledPackages, checker)
    }
  )
}

// Check that all production dependencies are allowed.
const validateLicenses = (rootDir) => {
  getLicenses(rootDir, (err, packages, checker) => {
    if (err) {
      console.log(`[ERROR] ${err}`)
      process.exit(1)
    }
    if (!packages || Object.keys(packages).length === 0) {
      console.log('[ERROR] No packages found — check your start path and filters.')
      process.exit(1)
    }
    console.log(checker.asSummary(packages))
  })
}

module.exports = {
  getLicenses,
  validateLicenses
}
