import assert from 'node:assert/strict'
import test from 'node:test'

import { ALL_PAGES, findPageBySlug } from '../src/lib/docs-nav'
import { buildSitemapEntries } from '../src/app/sitemap'
import {
  absoluteUrl,
  createSiteJsonLd,
  DEFAULT_DESCRIPTION,
  DEFAULT_TITLE,
  MARKTEXT_COMPARISON_DESCRIPTION,
  MARKTEXT_COMPARISON_TITLE,
  TYPO_COMPARISON_DESCRIPTION,
  TYPO_COMPARISON_TITLE
} from '../src/lib/seo'

test('canonical URL helpers use the final www host and trailing slash', () => {
  assert.equal(absoluteUrl('/'), 'https://www.inkiva.net/')
  assert.equal(absoluteUrl('/docs'), 'https://www.inkiva.net/docs/')
  assert.equal(absoluteUrl('docs/installation/'), 'https://www.inkiva.net/docs/installation/')
})

test('sitemap contains unique final URLs for every indexable route', () => {
  const entries = buildSitemapEntries(new Date('2026-12-07T00:00:00.000Z'))
  const urls = entries.map((entry) => String(entry.url))

  assert.equal(urls.length, ALL_PAGES.length + 9)
  assert.equal(new Set(urls).size, urls.length)
  assert.ok(urls.every((url) => url.startsWith('https://www.inkiva.net/')))
  assert.ok(urls.every((url) => url === 'https://www.inkiva.net/' || url.endsWith('/')))
  assert.ok(urls.includes('https://www.inkiva.net/benchmarks/'))
  assert.ok(urls.includes('https://www.inkiva.net/zh-CN/benchmarks/'))
  assert.ok(urls.includes('https://www.inkiva.net/compare/marktext/'))
  assert.ok(urls.includes('https://www.inkiva.net/zh-CN/compare/marktext/'))
  assert.ok(!urls.includes('https://www.inkiva.net/docs'))
  assert.ok(!urls.includes('https://www.inkiva.net/docs/key-bindings-linux/'))
})

test('Typora and MarkText comparison metadata match search intent without duplicate brand suffix', () => {
  assert.equal(
    TYPO_COMPARISON_TITLE,
    'Typora vs MarkText vs Inkiva (2026): Free Open-Source Editor'
  )
  assert.doesNotMatch(TYPO_COMPARISON_TITLE, /Free Markdown Editors/i)
  assert.doesNotMatch(TYPO_COMPARISON_TITLE, /\|\s*Inkiva$/)
  assert.ok(TYPO_COMPARISON_DESCRIPTION.length <= 165)
  assert.match(TYPO_COMPARISON_DESCRIPTION, /\$14\.99/)
  assert.match(TYPO_COMPARISON_DESCRIPTION, /GPL-3\.0/)
  assert.equal(
    MARKTEXT_COMPARISON_TITLE,
    'Inkiva vs MarkText (2026): Free Alternative (GPL-3.0 vs MIT)'
  )
  assert.ok(MARKTEXT_COMPARISON_DESCRIPTION.length <= 165)
})

test('Installation metadata identifies Inkiva and the actual supported desktop platforms', () => {
  const installation = findPageBySlug(['installation']) as {
    seoTitle?: string
    seoDescription?: string
  } | null

  assert.equal(installation?.seoTitle, 'Download Inkiva Markdown Editor for Windows and macOS')
  assert.equal(
    installation?.seoDescription,
    'Download the free Inkiva WYSIWYG Markdown editor for Windows 10/11 x64 and macOS Intel/Apple silicon. Choose an installer, portable ZIP or DMG.'
  )
})

test('site identity metadata describes the Inkiva Markdown editor consistently', () => {
  assert.match(DEFAULT_TITLE, /WYSIWYG Markdown Editor/)
  assert.match(DEFAULT_DESCRIPTION, /WYSIWYG Markdown editor/)
  assert.match(DEFAULT_DESCRIPTION, /Windows & macOS/)

  const jsonLd = JSON.stringify(createSiteJsonLd('0.16.0'))
  assert.match(jsonLd, /Inkiva Markdown Editor/)
  assert.match(jsonLd, /Inkiva · 墨映/)
  assert.match(jsonLd, /墨映 Markdown 编辑器/)
  assert.match(jsonLd, /Local history/)
  assert.match(jsonLd, /GitHub Alerts/)
  assert.match(jsonLd, /Base64 HTML export/)
  assert.match(jsonLd, /@inkiva\/cli/)
  assert.match(jsonLd, /@inkiva\/mcp/)
  assert.match(jsonLd, /Windows 10 or 11 x64, macOS Intel, macOS Apple silicon/)
  assert.doesNotMatch(jsonLd, /Linux/)
})
