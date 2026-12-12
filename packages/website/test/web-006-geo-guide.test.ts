import assert from 'node:assert/strict'
import { readFile } from 'node:fs/promises'
import path from 'node:path'
import test from 'node:test'

import { buildSitemapEntries } from '../src/app/sitemap'
import { M3_AST_WHITELIST_BOUNDARIES } from '../src/lib/comparisons'
import { findPageBySlug } from '../src/lib/docs-nav'

const WEBSITE_ROOT = path.resolve(import.meta.dirname, '..')
const GUIDE_SLUG = ['editing-repo-markdown-without-breaking-git-diffs']

test('WEB-006 GEO guide is registered, included in sitemap and llms.txt, and avoids lossless/zero-diff overclaims', async () => {
  const page = findPageBySlug(GUIDE_SLUG)
  assert.ok(page, 'WEB-006 guide must be registered in docs-nav')
  assert.equal(page.href, '/docs/editing-repo-markdown-without-breaking-git-diffs/')

  const sitemapUrls = buildSitemapEntries(new Date('2026-12-12T00:00:00Z')).map((e) => String(e.url))
  assert.ok(sitemapUrls.includes(`https://www.inkiva.net${page.href}`))

  const [llmsTxt, guideBody, zhGuideBody, faqBody, zhFaqBody] = await Promise.all([
    readFile(path.join(WEBSITE_ROOT, 'public/llms.txt'), 'utf8'),
    readFile(path.join(WEBSITE_ROOT, 'content/docs/end-user/GIT_DIFF_GUIDE.md'), 'utf8'),
    readFile(path.join(WEBSITE_ROOT, 'content/docs/zh-CN/git-diff-guide.md'), 'utf8'),
    readFile(path.join(WEBSITE_ROOT, 'content/docs/end-user/FAQ.md'), 'utf8'),
    readFile(path.join(WEBSITE_ROOT, 'content/docs/zh-CN/faq.md'), 'utf8')
  ])

  assert.match(llmsTxt, /editing-repo-markdown-without-breaking-git-diffs/)
  assert.doesNotMatch(guideBody, /\blossless\b|zero\s*(?:git\s*)?diff/i)
  assert.doesNotMatch(zhGuideBody, /绝对零\s*Diff|无损零\s*Diff|zero\s*(?:git\s*)?diff/i)
  assert.match(guideBody, /CLAUDE\.md/)
  assert.match(guideBody, /AGENTS\.md/)
  assert.match(guideBody, /specs\/\*\.md/)

  // P1 alignment: FAQ cross-links and authoritative 5 AST boundaries
  assert.doesNotMatch(faqBody, /WEB-006|upcoming/i)
  assert.doesNotMatch(zhFaqBody, /WEB-006|即将上线/)
  assert.match(faqBody, /\[Editing Repo Markdown & Specs Without Breaking Git Diffs\]\(GIT_DIFF_GUIDE\.md\)/)
  assert.match(zhFaqBody, /\[Git 友好的仓库 Markdown 写作\]\(\.\/git-diff-guide\.md\)/)

  assert.equal(M3_AST_WHITELIST_BOUNDARIES.length, 5)
  assert.doesNotMatch(guideBody, /Reference-style link definitions|Hard line-break markers/i)
  assert.doesNotMatch(zhGuideBody, /引用式链接定义：|硬换行标记/)
  assert.match(guideBody, /ATX heading/i)
  assert.match(guideBody, /blockquote/i)
  assert.match(zhGuideBody, /ATX 标题/)
  assert.match(zhGuideBody, /引用块/)
})
