import assert from 'node:assert/strict'
import { readdirSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import { test } from 'node:test'
import { fileURLToPath } from 'node:url'

const rootDir = fileURLToPath(new URL('..', import.meta.url))
const readJson = (rel) => JSON.parse(readFileSync(join(rootDir, rel), 'utf8'))

const collectSourceFiles = (dir) => {
  const results = []
  for (const entry of readdirSync(dir, { withFileTypes: true })) {
    if (entry.name === 'node_modules' || entry.name === 'dist') continue
    const full = join(dir, entry.name)
    if (entry.isDirectory()) {
      results.push(...collectSourceFiles(full))
    } else if (entry.isFile() && /\.(ts|tsx|js|mjs|vue)$/.test(entry.name)) {
      results.push(full)
    }
  }
  return results
}

test('desktop and muya never depend on or import @inkiva/cli or @inkiva/mcp', () => {
  const desktopPkg = readJson('packages/desktop/package.json')
  const allDesktopDeps = [
    ...Object.keys(desktopPkg.dependencies ?? {}),
    ...Object.keys(desktopPkg.devDependencies ?? {})
  ]
  assert.equal(allDesktopDeps.includes('@inkiva/cli'), false)
  assert.equal(allDesktopDeps.includes('@inkiva/mcp'), false)

  for (const dir of ['packages/desktop/src', 'packages/muya/src']) {
    for (const file of collectSourceFiles(join(rootDir, dir))) {
      const content = readFileSync(file, 'utf8')
      assert.doesNotMatch(
        content,
        /@inkiva\/(cli|mcp)/,
        `Forbidden @inkiva/cli or @inkiva/mcp reference in ${file}`
      )
    }
  }
})

test('@inkiva/cli and @inkiva/mcp are GPL-3.0, stdio-only, and free of Electron/Vue/HTTP/socket imports', () => {
  const localIpcClientAllowlist = new Set([
    join(rootDir, 'packages/mcp/src/bridgeClient.ts')
  ])

  for (const pkgName of ['cli', 'mcp']) {
    const pkg = readJson(`packages/${pkgName}/package.json`)
    assert.equal(pkg.license, 'GPL-3.0')

    const baseForbiddenImports = [
      /(?:from|require\()\s*['"](?:electron|vue|@muyajs\/core|ws)['"]/,
      /(?:from|require\()\s*['"](?:node:)?(?:http|https|http2|dgram)['"]/
    ]
    const netForbiddenImport = /(?:from|require\()\s*['"](?:node:)?net['"]/
    const forbiddenTcpOrServerPatterns = [
      /\bcreateServer\b/,
      /\.listen\s*\(/,
      /127\.0\.0\.1/,
      /0\.0\.0\.0/,
      /\blocalhost\b/,
      /\bport\s*:/,
      /\bhost\s*:/,
      /\bcreateConnection\s*\(\s*\d/
    ]

    for (const file of collectSourceFiles(join(rootDir, `packages/${pkgName}/src`))) {
      const content = readFileSync(file, 'utf8')
      for (const pattern of baseForbiddenImports) {
        assert.doesNotMatch(content, pattern, `Forbidden import ${pattern} found in ${file}`)
      }
      if (localIpcClientAllowlist.has(file)) {
        // Only the UDS/Named Pipe bridge client may import node:net, strictly without TCP/HTTP/server usage.
        for (const pattern of forbiddenTcpOrServerPatterns) {
          assert.doesNotMatch(content, pattern, `Forbidden TCP/HTTP/server usage ${pattern} found in ${file}`)
        }
      } else {
        assert.doesNotMatch(content, netForbiddenImport, `Forbidden import ${netForbiddenImport} found in ${file}`)
      }
    }
  }
})
