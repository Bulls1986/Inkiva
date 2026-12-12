import assert from 'node:assert/strict'
import { access, readFile } from 'node:fs/promises'
import { resolve } from 'node:path'

import { VERIFIED_AT_DISPLAY, VERIFIED_AT_ISO } from '../src/lib/comparisons'
import { ALL_PAGES } from '../src/lib/docs-nav'
import { verifyStaticHtmlAndSitemapTargets } from './seo-static-audit'
import {
  MARKTEXT_COMPARISON_DESCRIPTION,
  MARKTEXT_COMPARISON_TITLE,
  SITEMAP_URL,
  SOCIAL_IMAGE,
  TYPO_COMPARISON_DESCRIPTION,
  TYPO_COMPARISON_TITLE,
  absoluteUrl
} from '../src/lib/seo'

const ROOT = resolve(import.meta.dirname, '..')
const OUT = resolve(ROOT, 'out')

async function readOutput(path: string): Promise<string> {
  return readFile(resolve(OUT, path), 'utf8')
}

function decodeHtmlEntities(value: string): string {
  return value
    .replace(/&amp;/g, '&')
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&quot;/g, '"')
    .replace(/&#x27;|&#39;/g, "'")
}

function metadataValue(html: string, pattern: RegExp, label: string): string {
  const match = html.match(pattern)
  assert.ok(match?.[1], `missing ${label}`)
  return decodeHtmlEntities(match[1])
}

async function verifyRoute(
  route: string,
  expected: { title: string; url: string; description?: string; lang?: 'en' | 'zh-CN'; exactTitle?: boolean }
) {
  const html = await readOutput(route)
  const expectedLang = expected.lang ?? 'en'
  assert.match(
    html,
    new RegExp(`<html\\b[^>]*\\blang="${expectedLang}"`, 'i'),
    `${route} must declare <html lang="${expectedLang}">`
  )
  const canonical = metadataValue(
    html,
    /<link rel="canonical" href="([^"]+)"\/>/,
    `${route} canonical`
  )
  const openGraphUrl = metadataValue(
    html,
    /<meta property="og:url" content="([^"]+)"\/>/,
    `${route} og:url`
  )
  const openGraphImage = metadataValue(
    html,
    /<meta property="og:image" content="([^"]+)"\/>/,
    `${route} og:image`
  )
  const title = metadataValue(html, /<title>([^<]+)<\/title>/, `${route} title`)
  if (expected.description) {
    const description = metadataValue(
      html,
      /<meta name="description" content="([^"]+)"\/>/,
      `${route} description`
    )
    assert.equal(description, expected.description, `${route} description must match its search intent`)
  }

  assert.equal(canonical, expected.url, `${route} canonical must be its final URL`)
  assert.equal(openGraphUrl, expected.url, `${route} og:url must match canonical`)
  assert.equal(openGraphImage, SOCIAL_IMAGE.url, `${route} must use the social card`)
  if (expected.exactTitle) {
    assert.equal(title, expected.title, `${route} title must not append duplicate suffixes`)
  } else {
    assert.match(title, new RegExp(expected.title.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')))
  }
  assert.doesNotMatch(html.slice(0, html.indexOf('</head>')), /bulls1986\.github\.io/i)
  assert.doesNotMatch(html, /\/docs\/key-bindings-linux/)
  assert.doesNotMatch(html, /proprietary workspace/i)
  assert.doesNotMatch(html, /not assessed here|本次不作结论/i)
  assert.doesNotMatch(html, /zero\s+git\s+diff|零\s*git\s*diff/i)

  for (const [, href] of html.matchAll(/<a\b[^>]*href="(\/docs[^"]*)"/g)) {
    const routePath = href.split('#', 1)[0]
    if (!/\.[a-z0-9]+$/i.test(routePath)) {
      assert.ok(routePath.endsWith('/'), `${route} contains non-canonical link ${href}`)
    }
  }
}

await access(resolve(OUT, 'index.html'))
await verifyRoute('index.html', { title: 'Inkiva', url: absoluteUrl('/') })
await verifyRoute('zh-CN/index.html', {
  title: 'Inkiva',
  url: absoluteUrl('/zh-CN/'),
  lang: 'zh-CN'
})
await verifyRoute('docs/index.html', {
  title: 'Documentation',
  url: absoluteUrl('/docs/')
})
await verifyRoute('compare/typora/index.html', {
  title: TYPO_COMPARISON_TITLE,
  url: absoluteUrl('/compare/typora/'),
  description: TYPO_COMPARISON_DESCRIPTION,
  exactTitle: true
})
await verifyRoute('zh-CN/compare/typora/index.html', {
  title: 'Typora、MarkText 与 Inkiva 对比 (2026)：免费 Markdown 编辑器',
  url: absoluteUrl('/zh-CN/compare/typora/'),
  lang: 'zh-CN',
  exactTitle: true
})
await verifyRoute('compare/marktext/index.html', {
  title: MARKTEXT_COMPARISON_TITLE,
  url: absoluteUrl('/compare/marktext/'),
  description: MARKTEXT_COMPARISON_DESCRIPTION,
  exactTitle: true
})
await verifyRoute('zh-CN/compare/marktext/index.html', {
  title: 'Inkiva vs MarkText 对比 (2026)：协议、平台与工作流差异',
  url: absoluteUrl('/zh-CN/compare/marktext/'),
  lang: 'zh-CN',
  exactTitle: true
})
await verifyRoute('docs/installation/index.html', {
  title: 'Download Inkiva Markdown Editor for Windows and macOS',
  url: absoluteUrl('/docs/installation/'),
  description:
    'Download the free Inkiva WYSIWYG Markdown editor for Windows 10/11 x64 and macOS Intel/Apple silicon. Choose an installer, portable ZIP or DMG.'
})

for (const route of [
  'compare/typora/index.html',
  'zh-CN/compare/typora/index.html',
  'compare/marktext/index.html',
  'zh-CN/compare/marktext/index.html'
]) {
  const html = await readOutput(route)
  assert.ok(html.includes('"@type":"TechArticle"'), `${route} missing TechArticle JSON-LD`)
  assert.ok(html.includes('"@type":"FAQPage"'), `${route} missing FAQPage JSON-LD`)
  assert.ok(html.includes(VERIFIED_AT_ISO) || html.includes(VERIFIED_AT_DISPLAY['zh-CN']), `${route} missing verified date`)
}

const comparisonHtml = await readOutput('compare/typora/index.html')
const installationHtml = await readOutput('docs/installation/index.html')
assert.ok(comparisonHtml.includes('Typora vs MarkText vs Inkiva (2026)'))
assert.ok(comparisonHtml.includes('href="/docs/installation/"'))
assert.ok(comparisonHtml.includes('href="/compare/marktext/"'))
assert.ok(installationHtml.includes('href="/compare/typora/"'))
assert.ok(installationHtml.includes('href="/compare/marktext/"'))

for (const page of ALL_PAGES) {
  await verifyRoute(`docs/${page.slug.join('/')}/index.html`, {
    title: page.seoTitle ?? page.title,
    url: absoluteUrl(page.href),
    lang: page.tab === 'zh' ? 'zh-CN' : 'en'
  })
}

let staleLinuxDocsExists = true
try {
  await access(resolve(OUT, 'docs/key-bindings-linux/index.html'))
} catch {
  staleLinuxDocsExists = false
}
assert.equal(staleLinuxDocsExists, false, 'Removed /docs/key-bindings-linux/ must not be emitted')

const robots = await readOutput('robots.txt')
assert.match(robots, new RegExp(`Sitemap: ${SITEMAP_URL.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}`))

const llms = await readOutput('llms.txt')
assert.ok(llms.includes('Inkiva (墨映) is a free, open-source'))
assert.ok(llms.includes('https://www.inkiva.net/compare/typora/'))
assert.ok(llms.includes('https://www.inkiva.net/zh-CN/compare/typora/'))
assert.ok(llms.includes('https://www.inkiva.net/compare/marktext/'))
assert.ok(llms.includes('https://www.inkiva.net/zh-CN/compare/marktext/'))
assert.ok(llms.includes('Linux is not a current Inkiva release target'))
assert.ok(llms.includes('MarkText upstream project'))

const sitemap = await readOutput('sitemap.xml')
const sitemapUrls = [...sitemap.matchAll(/<loc>([^<]+)<\/loc>/g)].map((match) => match[1])
assert.ok(sitemapUrls.length > 0, 'sitemap must contain at least one URL')
assert.equal(new Set(sitemapUrls).size, sitemapUrls.length, 'sitemap URLs must be unique')
for (const url of sitemapUrls) {
  assert.match(url, /^https:\/\/www\.inkiva\.net\//)
  assert.ok(url === absoluteUrl('/') || url.endsWith('/'), `${url} must be a final slash URL`)
  assert.notEqual(url, 'https://www.inkiva.net/docs')
  assert.notEqual(url, 'https://www.inkiva.net/docs/key-bindings-linux/')
}

const staticAudit = await verifyStaticHtmlAndSitemapTargets(OUT)
assert.ok(staticAudit.htmlFilesScanned >= ALL_PAGES.length + 7, 'expected all built HTML files to be scanned')
assert.equal(staticAudit.sitemapUrlsChecked, sitemapUrls.length)

console.log(
  `[seo] verified ${sitemapUrls.length} sitemap URLs, ${staticAudit.htmlFilesScanned} HTML files, and ${staticAudit.assetReferencesChecked} static href/src references`
)
