import assert from 'node:assert/strict'
import { spawn } from 'node:child_process'
import { existsSync } from 'node:fs'
import { mkdir, mkdtemp, readFile, rm, symlink, writeFile } from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'
import { PassThrough } from 'node:stream'
import { test } from 'node:test'
import { fileURLToPath } from 'node:url'
import { installMcpConfig, runCli } from '../src/cli.ts'

const pkgDir = fileURLToPath(new URL('..', import.meta.url))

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

test('CLI supports outline, section, search, tokens, bundle, and mcp serve', async() => {
  const root = await mkdtemp(path.join(os.tmpdir(), 'inkiva-cli-test-'))
  const outside = await mkdtemp(path.join(os.tmpdir(), 'inkiva-cli-out-'))
  try {
    await mkdir(path.join(root, '.git'), { recursive: true })
    await writeFile(path.join(root, '.git', 'leak.md'), 'needle', 'utf8')
    await writeFile(path.join(outside, 'secret.md'), 'needle', 'utf8')
    await symlink(path.join(outside, 'secret.md'), path.join(root, 'escape.md'))

    const docPath = path.join(root, 'spec.md')
    await writeFile(
      docPath,
      [
        '---',
        'author: inkiva',
        '---',
        '<!-- hidden comment -->',
        '# Title',
        'needle in title',
        '## Details',
        'Detail body line'
      ].join('\n'),
      'utf8'
    )

    // outline --json
    const outlineRes = await runCapturedCli(['outline', docPath, '--json'])
    assert.equal(outlineRes.code, 0)
    const outlineJson = JSON.parse(outlineRes.stdout)
    assert.equal(outlineJson.sections.length, 2)

    // section
    const secRes = await runCapturedCli(['section', docPath, 'details'])
    assert.equal(secRes.code, 0)
    assert.match(secRes.stdout, /Detail body line/)

    // search --json (ignores .git & escaping symlink)
    const searchRes = await runCapturedCli(['search', 'needle', '--root', root, '--json'])
    assert.equal(searchRes.code, 0)
    const searchJson = JSON.parse(searchRes.stdout)
    assert.equal(searchJson.matches.length, 1)
    assert.equal(searchJson.matches[0].path, 'spec.md')

    // tokens
    const tokensRes = await runCapturedCli(['tokens', docPath])
    assert.equal(tokensRes.code, 0)
    assert.ok(Number.parseInt(tokensRes.stdout.trim(), 10) > 0)

    // bundle with strip flags
    const bundleRes = await runCapturedCli([
      'bundle',
      docPath,
      '--strip-frontmatter',
      '--strip-comments'
    ])
    assert.equal(bundleRes.code, 0)
    assert.doesNotMatch(bundleRes.stdout, /author: inkiva/)
    assert.doesNotMatch(bundleRes.stdout, /hidden comment/)
    assert.match(bundleRes.stdout, /Detail body line/)

    // mcp serve stdio handshake
    const mcpRes = await runCapturedCli(
      ['mcp', 'serve', '--root', root],
      `${JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'tools/list' })}\n`
    )
    assert.equal(mcpRes.code, 0)
    assert.match(mcpRes.stdout, /"list_docs"/)
  } finally {
    await rm(root, { recursive: true, force: true })
    await rm(outside, { recursive: true, force: true })
  }
})

test('CLI mcp install merges idempotently with .bak backup, preserves other servers, and supports --dry-run', async() => {
  const dir = await mkdtemp(path.join(os.tmpdir(), 'inkiva-mcp-install-'))
  try {
    // 1) --dry-run does not touch disk
    const dryTarget = path.join(dir, 'dry-cursor.json')
    const dryRes = await runCapturedCli([
      'mcp',
      'install',
      '--client',
      'cursor',
      '--root',
      dir,
      '--config',
      dryTarget,
      '--dry-run'
    ])
    assert.equal(dryRes.code, 0)
    assert.equal(existsSync(dryTarget), false)

    // 2) JSON merge preserves existing servers + creates .bak + is idempotent
    const jsonTarget = path.join(dir, 'claude.json')
    await writeFile(
      jsonTarget,
      JSON.stringify(
        {
          theme: 'dark',
          mcpServers: {
            otherTool: { command: 'other-mcp', args: ['--flag'] }
          }
        },
        null,
        2
      ),
      'utf8'
    )

    const first = await installMcpConfig({
      client: 'claude-code',
      rootDir: dir,
      configPath: jsonTarget
    })
    assert.equal(first.backupPath, `${jsonTarget}.bak`)
    assert.equal(existsSync(`${jsonTarget}.bak`), true)

    const merged = JSON.parse(await readFile(jsonTarget, 'utf8'))
    assert.equal(merged.theme, 'dark')
    assert.deepEqual(merged.mcpServers.otherTool, { command: 'other-mcp', args: ['--flag'] })
    assert.deepEqual(merged.mcpServers.inkiva, {
      command: 'inkiva-cli',
      args: ['mcp', 'serve', '--root', path.resolve(dir)]
    })

    // Idempotent second run
    await installMcpConfig({
      client: 'claude-code',
      rootDir: dir,
      configPath: jsonTarget
    })
    const secondMerged = JSON.parse(await readFile(jsonTarget, 'utf8'))
    assert.deepEqual(secondMerged, merged)

    // 3) Codex TOML merge preserves other sections and updates [mcp_servers.inkiva] idempotently
    const tomlTarget = path.join(dir, 'config.toml')
    await writeFile(
      tomlTarget,
      'model = "gpt-5"\n\n[mcp_servers.existing]\ncommand = "keep-me"\n',
      'utf8'
    )
    await installMcpConfig({
      client: 'codex',
      rootDir: dir,
      configPath: tomlTarget
    })
    await installMcpConfig({
      client: 'codex',
      rootDir: dir,
      configPath: tomlTarget
    })
    const tomlContent = await readFile(tomlTarget, 'utf8')
    assert.match(tomlContent, /\[mcp_servers\.existing\]/)
    assert.equal(tomlContent.match(/\[mcp_servers\.inkiva\]/g)?.length, 1)

    // 4) Codex TOML with trailing # comments on both target and subsequent section headers
    const tomlCommentTarget = path.join(dir, 'config-comments.toml')
    await writeFile(
      tomlCommentTarget,
      [
        '[mcp_servers.inkiva] # managed by inkiva',
        'command = "old-inkiva"',
        'args = ["old"]',
        '',
        '[mcp_servers.other] # trailing comment must survive',
        'command = "other-cmd"',
        'args = ["--keep"]'
      ].join('\n'),
      'utf8'
    )
    await installMcpConfig({
      client: 'codex',
      rootDir: dir,
      configPath: tomlCommentTarget
    })
    await installMcpConfig({
      client: 'codex',
      rootDir: dir,
      configPath: tomlCommentTarget
    })
    const commentMerged = await readFile(tomlCommentTarget, 'utf8')
    assert.equal(commentMerged.match(/\[mcp_servers\.inkiva\]/g)?.length, 1)
    assert.doesNotMatch(commentMerged, /old-inkiva/)
    assert.match(commentMerged, /\[mcp_servers\.other\] # trailing comment must survive/)
    assert.match(commentMerged, /command = "other-cmd"/)
  } finally {
    await rm(dir, { recursive: true, force: true })
  }
})

test('built dist/cli.mjs executes directly and via symlink without MCP bin hijacking', async() => {
  const dir = await mkdtemp(path.join(os.tmpdir(), 'inkiva-cli-dist-'))
  const spawnCli = (binPath: string, args: string[]) =>
    new Promise<{ code: number | null; stdout: string; stderr: string }>((resolve) => {
      const child = spawn(process.execPath, [binPath, ...args], {
        cwd: dir,
        stdio: ['ignore', 'pipe', 'pipe']
      })
      const out: Buffer[] = []
      const err: Buffer[] = []
      child.stdout.on('data', (c: Buffer) => out.push(c))
      child.stderr.on('data', (c: Buffer) => err.push(c))
      child.once('close', (code) =>
        resolve({
          code,
          stdout: Buffer.concat(out).toString('utf8'),
          stderr: Buffer.concat(err).toString('utf8')
        })
      )
    })

  try {
    const distBin = path.join(pkgDir, 'dist', 'cli.mjs')
    const docPath = path.join(dir, 'note.md')
    await writeFile(docPath, '# Heading One\nBody line\n', 'utf8')

    // 1) --help
    const helpRes = await spawnCli(distBin, ['--help'])
    assert.equal(helpRes.code, 0, helpRes.stderr)
    assert.match(helpRes.stdout, /Usage: inkiva-cli/)

    // 2) outline --json
    const outlineRes = await spawnCli(distBin, ['outline', docPath, '--json'])
    assert.equal(outlineRes.code, 0, outlineRes.stderr)
    assert.equal(JSON.parse(outlineRes.stdout).sections.length, 1)

    // 3) mcp install --dry-run + real idempotent merge
    const cfgPath = path.join(dir, 'cursor.json')
    const dryRes = await spawnCli(distBin, [
      'mcp',
      'install',
      '--client',
      'cursor',
      '--root',
      dir,
      '--config',
      cfgPath,
      '--dry-run'
    ])
    assert.equal(dryRes.code, 0, dryRes.stderr)
    assert.equal(existsSync(cfgPath), false)

    const install1 = await spawnCli(distBin, [
      'mcp',
      'install',
      '--client',
      'cursor',
      '--root',
      dir,
      '--config',
      cfgPath
    ])
    assert.equal(install1.code, 0, install1.stderr)
    const install2 = await spawnCli(distBin, [
      'mcp',
      'install',
      '--client',
      'cursor',
      '--root',
      dir,
      '--config',
      cfgPath
    ])
    assert.equal(install2.code, 0, install2.stderr)
    const parsedCfg = JSON.parse(await readFile(cfgPath, 'utf8'))
    assert.equal(parsedCfg.mcpServers.inkiva.command, 'inkiva-cli')

    // 4) Symlink invocation
    const linkBin = path.join(dir, 'inkiva-cli-link')
    await symlink(distBin, linkBin)
    const linkHelp = await spawnCli(linkBin, ['--help'])
    assert.equal(linkHelp.code, 0, linkHelp.stderr)
    assert.match(linkHelp.stdout, /Usage: inkiva-cli/)
  } finally {
    await rm(dir, { recursive: true, force: true })
  }
})

test('CLI skips encrypted envelopes in search/dir tokens and rejects explicit encrypted file reads (P1-5)', async() => {
  const dir = await mkdtemp(path.join(os.tmpdir(), 'inkiva-cli-enc-'))
  try {
    const envelope = [
      '-----BEGIN INKIVA ENCRYPTED DOCUMENT-----',
      'Version: INKIVA-ENC-v1',
      'KDF: scrypt;N=16384;r=8;p=1;dkLen=32',
      'Cipher: aes-256-gcm',
      'Salt: AAAA',
      'IV: BBBB',
      'Tag: CCCC',
      '',
      'SECRET_BASE64_CIPHERTEXT_INKIVA',
      '-----END INKIVA ENCRYPTED DOCUMENT-----'
    ].join('\n')
    const plainPath = path.join(dir, 'plain.md')
    const secretPath = path.join(dir, 'secret.md')
    await writeFile(plainPath, '# Public\nINKIVA visible line\n', 'utf8')
    await writeFile(secretPath, envelope, 'utf8')

    const search = await runCapturedCli(['search', 'INKIVA', '--root', dir, '--json'])
    assert.equal(search.code, 0)
    const parsedSearch = JSON.parse(search.stdout) as { matches: Array<{ path: string }> }
    assert.deepEqual(parsedSearch.matches.map((m) => m.path), ['plain.md'])

    const dirTokens = await runCapturedCli(['tokens', dir, '--json'])
    assert.equal(dirTokens.code, 0)
    const plainTokens = await runCapturedCli(['tokens', plainPath, '--json'])
    assert.equal(plainTokens.code, 0)
    assert.equal(
      JSON.parse(dirTokens.stdout).tokens,
      JSON.parse(plainTokens.stdout).tokens
    )

    for (const args of [
      ['outline', secretPath],
      ['section', secretPath, 'Public'],
      ['tokens', secretPath],
      ['bundle', secretPath]
    ]) {
      const res = await runCapturedCli(args)
      assert.notEqual(res.code, 0, `${args.join(' ')} must reject encrypted envelope`)
      assert.match(res.stderr, /encrypted/i)
      assert.doesNotMatch(res.stdout + res.stderr, /SECRET_BASE64_CIPHERTEXT/)
    }
  } finally {
    await rm(dir, { recursive: true, force: true })
  }
})

test('CLI rejects oversized files (> 10 MiB) on outline, section, tokens, and bundle (R5-6-4)', async() => {
  const dir = await mkdtemp(path.join(os.tmpdir(), 'inkiva-cli-size-'))
  try {
    const bigFile = path.join(dir, 'huge.md')
    await writeFile(bigFile, Buffer.alloc(10 * 1024 * 1024 + 1, 0x61))

    for (const args of [
      ['outline', bigFile],
      ['section', bigFile, 'Top'],
      ['tokens', bigFile],
      ['bundle', bigFile]
    ]) {
      const res = await runCapturedCli(args)
      assert.notEqual(res.code, 0, `${args.join(' ')} must reject oversized file`)
      assert.match(res.stderr, /maximum readable size|exceeds/i)
    }
  } finally {
    await rm(dir, { recursive: true, force: true })
  }
})
