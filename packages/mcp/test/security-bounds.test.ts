import assert from 'node:assert/strict'
import fs from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'
import { afterEach, describe, it } from 'node:test'
import { listSafeMarkdownFilesBounded } from '../src/security'

const tmpDirs: string[] = []
const makeTmp = async(): Promise<string> => {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'inkiva-mcp-bounds-'))
  tmpDirs.push(dir)
  return dir
}

afterEach(async() => {
  while (tmpDirs.length > 0) {
    await fs.rm(tmpDirs.pop()!, { recursive: true, force: true })
  }
})

describe('listSafeMarkdownFilesBounded (A3-19)', () => {
  it('caps recursion depth and marks truncated', async() => {
    const root = await makeTmp()
    let cur = root
    for (let i = 0; i < 40; i += 1) {
      cur = path.join(cur, `d${i}`)
      await fs.mkdir(cur)
      await fs.writeFile(path.join(cur, `n${i}.md`), `# ${i}`, 'utf8')
    }

    const res = await listSafeMarkdownFilesBounded(root, undefined, { maxDepth: 5 })
    assert.equal(res.truncated, true)
    assert.ok(res.files.length < 10)
  })

  it('caps total files and marks truncated', async() => {
    const root = await makeTmp()
    for (let i = 0; i < 15; i += 1) {
      await fs.writeFile(path.join(root, `doc-${i}.md`), `# ${i}`, 'utf8')
    }

    const res = await listSafeMarkdownFilesBounded(root, undefined, { maxFiles: 5 })
    assert.equal(res.truncated, true)
    assert.equal(res.files.length, 5)
  })
})
