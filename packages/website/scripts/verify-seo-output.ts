import assert from 'node:assert/strict'
import { access, readFile } from 'node:fs/promises'
import { resolve } from 'node:path'

import { VERIFIED_AT_DISPLAY, VERIFIED_AT_ISO } from '../src/lib/comparisons'
import { ALL_PAGES } from '../src/lib/docs-nav'
import { verifyStaticHtmlAndSitemapTargets } from './seo-static-audit'
import {
  BENCHMARKS_DESCRIPTION,
  BENCHMARKS_TITLE,
  BENCHMARKS_ZH_DESCRIPTION,
  BENCHMARKS_ZH_TITLE,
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
await verifyRoute('index.html', {
  title: 'Inkiva · 墨映 — Free Open-Source WYSIWYG Markdown Editor',
  url: absoluteUrl('/'),
  description:
    'Free, open-source WYSIWYG Markdown editor for Windows & macOS: editable split view, zero-vault table/kanban/canvas, sidecar Track Changes, Typst/DOCX/PDF & CLI/MCP.',
  exactTitle: true
})
await verifyRoute('zh-CN/index.html', {
  title: 'Inkiva（墨映）— 免费开源所见即所得 Markdown 编辑器',
  url: absoluteUrl('/zh-CN/'),
  description:
    'Windows 与 macOS 免费开源 Markdown 编辑器（GPL-3.0）：所见+源码可编辑真双栏、Typora 主题导入、--- 幻灯片演示、本地历史 Diff、JSON/YAML 快开与纯本地 CLI/MCP，文件零锁定。',
  lang: 'zh-CN',
  exactTitle: true
})
await verifyRoute('docs/index.html', {
  title: 'Documentation',
  url: absoluteUrl('/docs/')
})
await verifyRoute('benchmarks/index.html', {
  title: BENCHMARKS_TITLE,
  url: absoluteUrl('/benchmarks/'),
  description: BENCHMARKS_DESCRIPTION,
  exactTitle: true
})
await verifyRoute('zh-CN/benchmarks/index.html', {
  title: BENCHMARKS_ZH_TITLE,
  url: absoluteUrl('/zh-CN/benchmarks/'),
  description: BENCHMARKS_ZH_DESCRIPTION,
  lang: 'zh-CN',
  exactTitle: true
})
await verifyRoute('compare/typora/index.html', {
  title: TYPO_COMPARISON_TITLE,
  url: absoluteUrl('/compare/typora/'),
  description: TYPO_COMPARISON_DESCRIPTION,
  exactTitle: true
})
await verifyRoute('zh-CN/compare/typora/index.html', {
  title: 'Typora vs MarkText vs Inkiva 对比 (2026)：免费开源替代方案',
  url: absoluteUrl('/zh-CN/compare/typora/'),
  description:
    '实测对比 Typora（14.99 美元）、MarkText（MIT）与 Inkiva（免费开源）：可编辑真双栏、Typora 主题导入、本地历史 Diff、--- 幻灯片、零 Vault 链接补全与本地 CLI/MCP。',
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
  title: 'Inkiva vs MarkText 对比 (2026)：协议差异与功能演进',
  url: absoluteUrl('/zh-CN/compare/marktext/'),
  description:
    '致谢上游 MarkText（v0.24.0+，MIT）：对比 Inkiva（GPL-3.0）新增的可编辑双栏同步、CodeMirror 6、本地历史 Diff、链接补全、--- 演示与本地 CLI/MCP。',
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
assert.ok(llms.includes('https://www.inkiva.net/benchmarks/'))
assert.ok(llms.includes('https://www.inkiva.net/zh-CN/benchmarks/'))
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
assert.ok(staticAudit.htmlFilesScanned >= ALL_PAGES.length + 9, 'expected all built HTML files to be scanned')
assert.equal(staticAudit.sitemapUrlsChecked, sitemapUrls.length)

console.log(
  `[seo] verified ${sitemapUrls.length} sitemap URLs, ${staticAudit.htmlFilesScanned} HTML files, and ${staticAudit.assetReferencesChecked} static href/src references`
)
