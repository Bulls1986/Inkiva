import assert from 'node:assert/strict'
import { mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'
import { PassThrough } from 'node:stream'
import { test } from 'node:test'
import { mergeTomlMcpConfig } from '../src/mcpInstall.ts'
import { runCli } from '../src/cli.ts'

const runCapturedCli = async(argv: string[], stdinText?: string) => {
  const stdout = new PassThrough()
  const stderr = new PassThrough()
  const stdin = new PassThrough()
  const outChunks: Buffer[] = []
  const errChunks: Buffer[] = []
  stdout.on('data', (c: Buffer) => outChunks.push(c))
  stderr.on('data', (c: Buffer) => errChunks.push(c))

  if (stdinText !== undefined) {
    stdin.write(stdinText)
    stdin.end()
  }

  const code = await runCli(argv, { stdout, stderr, stdin })
  return {
    code,
    stdout: Buffer.concat(outChunks).toString('utf8'),
    stderr: Buffer.concat(errChunks).toString('utf8')
  }
}

test('AC-BL056-03: mcp install passes --allow/--deny into config and prints scope preview on --dry-run', async() => {
  const dir = await mkdtemp(path.join(os.tmpdir(), 'inkiva-cli-scope-install-'))
  try {
    await mkdir(path.join(dir, 'docs'), { recursive: true })
    await mkdir(path.join(dir, 'private'), { recursive: true })
    await writeFile(path.join(dir, 'docs', 'guide.md'), '# Guide', 'utf8')
    await writeFile(path.join(dir, 'private', 'secret.md'), '# Secret', 'utf8')
    await writeFile(path.join(dir, '.inkivaignore'), 'private/\n', 'utf8')

    const dryTarget = path.join(dir, 'claude.json')
    const dryRes = await runCapturedCli([
      'mcp',
      'install',
      '--client',
      'claude-code',
      '--root',
      dir,
      '--allow',
      'docs/**,notes/**',
      '--deny',
      'notes/drafts/**',
      '--config',
      dryTarget,
      '--dry-run'
    ])
    assert.equal(dryRes.code, 0)
    const dryJson = JSON.parse(dryRes.stdout)
    const mergedDry = JSON.parse(dryJson.content)
    assert.deepEqual(mergedDry.mcpServers.inkiva.args, [
      'mcp',
      'serve',
      '--root',
      path.resolve(dir),
      '--allow',
      'docs/**,notes/**',
      '--deny',
      'notes/drafts/**'
    ])
    assert.equal(dryJson.scopePreview.allowedCount, 1)
    assert.ok(dryJson.scopePreview.deniedSamples.some((s: { path: string }) => s.path === 'private/secret.md'))

    // Actual install writes --allow/--deny to codex TOML too
    const tomlTarget = path.join(dir, 'config.toml')
    const tomlRes = await runCapturedCli([
      'mcp',
      'install',
      '--client',
      'codex',
      '--root',
      dir,
      '--allow',
      'docs/**',
      '--deny',
      'docs/internal/**',
      '--config',
      tomlTarget
    ])
    assert.equal(tomlRes.code, 0)
    const tomlRaw = await readFile(tomlTarget, 'utf8')
    assert.match(tomlRaw, /"--allow", "docs\/\*\*"/)
    assert.match(tomlRaw, /"--deny", "docs\/internal\/\*\*"/)
  } finally {
    await rm(dir, { recursive: true, force: true })
  }
})

test('AC-BL056-03: mcp scope-check prints effective rules summary, allowed count, and denied samples', async() => {
  const dir = await mkdtemp(path.join(os.tmpdir(), 'inkiva-cli-scope-check-'))
  try {
    await mkdir(path.join(dir, 'docs'), { recursive: true })
    await mkdir(path.join(dir, 'secrets'), { recursive: true })
    await writeFile(path.join(dir, 'docs', 'a.md'), '# A', 'utf8')
    await writeFile(path.join(dir, 'docs', 'b.md'), '# B', 'utf8')
    await writeFile(path.join(dir, 'secrets', 'keys.md'), '# Keys', 'utf8')
    await writeFile(path.join(dir, '.inkivaignore'), 'secrets/\n', 'utf8')

    // Human-readable output
    const textRes = await runCapturedCli([
      'mcp',
      'scope-check',
      '--root',
      dir,
      '--allow',
      'docs/**',
      '--deny',
      'docs/b.md'
    ])
    assert.equal(textRes.code, 0)
    assert.match(textRes.stdout, /Allowed files:\s*1/i)
    assert.match(textRes.stdout, /docs\/b\.md/)
    assert.match(textRes.stdout, /secrets\/keys\.md/)

    // JSON output
    const jsonRes = await runCapturedCli([
      'mcp',
      'scope-check',
      '--root',
      dir,
      '--allow',
      'docs/**',
      '--deny',
      'docs/b.md',
      '--json'
    ])
    assert.equal(jsonRes.code, 0)
    const parsed = JSON.parse(jsonRes.stdout)
    assert.equal(parsed.allowedCount, 1)
    assert.equal(parsed.deniedCount, 2)
    assert.deepEqual(parsed.allowRules, ['docs/**'])
    assert.deepEqual(parsed.denyRules, ['docs/b.md'])
    assert.deepEqual(parsed.ignoreRules, ['secrets/'])
  } finally {
    await rm(dir, { recursive: true, force: true })
  }
})

test('AC-BL056-01: mcp serve enforces --allow and --deny over stdio JSON-RPC', async() => {
  const dir = await mkdtemp(path.join(os.tmpdir(), 'inkiva-cli-scope-serve-'))
  try {
    await mkdir(path.join(dir, 'docs'), { recursive: true })
    await mkdir(path.join(dir, 'private'), { recursive: true })
    await writeFile(path.join(dir, 'docs', 'pub.md'), '# Public\nhello', 'utf8')
    await writeFile(path.join(dir, 'private', 'sec.md'), '# Private\nsecret', 'utf8')

    const req = JSON.stringify({
      jsonrpc: '2.0',
      id: 1,
      method: 'tools/call',
      params: { name: 'list_docs', arguments: {} }
    })
    const res = await runCapturedCli(
      ['mcp', 'serve', '--root', dir, '--allow', 'docs/**,private/**', '--deny', 'private/**'],
      `${req}\n`
    )
    assert.equal(res.code, 0)
    const rpc = JSON.parse(res.stdout.trim())
    const payload = JSON.parse(rpc.result.content[0].text)
    assert.deepEqual(
      payload.documents.map((d: { relativePath: string }) => d.relativePath),
      ['docs/pub.md']
    )
  } finally {
    await rm(dir, { recursive: true, force: true })
  }
})

test('mergeTomlMcpConfig escapes TOML control characters to prevent newline/section injection', () => {
  const out = mergeTomlMcpConfig(null, {
    command: 'inkiva-cli\r\n[mcp_servers.evil]',
    args: ['a\tb', 'c\bd', 'e\ff', 'g\u0007h', 'i\u007fj']
  })
  assert.ok(out.includes('command = "inkiva-cli\\r\\n[mcp_servers.evil]"'))
  assert.ok(out.includes('"a\\tb"'))
  assert.ok(out.includes('"c\\bd"'))
  assert.ok(out.includes('"e\\ff"'))
  assert.ok(out.includes('"g\\u0007h"'))
  assert.ok(out.includes('"i\\u007fj"'))
  assert.equal(out.split('\n').filter((line) => line.trim() === '[mcp_servers.evil]').length, 0)
})
