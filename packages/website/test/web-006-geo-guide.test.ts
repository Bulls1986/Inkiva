import assert from 'node:assert/strict'
import { readFile } from 'node:fs/promises'
import path from 'node:path'
import test from 'node:test'

import { buildSitemapEntries } from '../src/app/sitemap'
import { findPageBySlug } from '../src/lib/docs-nav'

const WEBSITE_ROOT = path.resolve(import.meta.dirname, '..')
const GUIDE_SLUG = ['editing-repo-markdown-without-breaking-git-diffs']

test('WEB-006 GEO guide is registered, included in sitemap and llms.txt, and avoids lossless/zero-diff overclaims', async () => {
  const page = findPageBySlug(GUIDE_SLUG)
  assert.ok(page, 'WEB-006 guide must be registered in docs-nav')
  assert.equal(page.href, '/docs/editing-repo-markdown-without-breaking-git-diffs/')

  const sitemapUrls = buildSitemapEntries(new Date('2026-12-12T00:00:00Z')).map((e) => String(e.url))
  assert.ok(sitemapUrls.includes(`https://www.inkiva.net${page.href}`))

  const [llmsTxt, guideBody, zhGuideBody] = await Promise.all([
    readFile(path.join(WEBSITE_ROOT, 'public/llms.txt'), 'utf8'),
    readFile(path.join(WEBSITE_ROOT, 'content/docs/end-user/GIT_DIFF_GUIDE.md'), 'utf8'),
    readFile(path.join(WEBSITE_ROOT, 'content/docs/zh-CN/git-diff-guide.md'), 'utf8')
  ])

  assert.match(llmsTxt, /editing-repo-markdown-without-breaking-git-diffs/)
  assert.doesNotMatch(guideBody, /\blossless\b|zero\s*(?:git\s*)?diff/i)
  assert.doesNotMatch(zhGuideBody, /绝对零\s*Diff|无损零\s*Diff|zero\s*(?:git\s*)?diff/i)
  assert.match(guideBody, /CLAUDE\.md/)
  assert.match(guideBody, /AGENTS\.md/)
  assert.match(guideBody, /specs\/\*\.md/)
})
