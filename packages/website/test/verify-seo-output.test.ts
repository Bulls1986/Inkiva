import assert from 'node:assert/strict'
import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { resolve } from 'node:path'
import test from 'node:test'

import { verifyStaticHtmlAndSitemapTargets } from '../scripts/seo-static-audit'

async function withTempOutDir(run: (outDir: string) => Promise<void>) {
  const dir = await mkdtemp(resolve(tmpdir(), 'inkiva-seo-audit-'))
  try {
    await run(dir)
  } finally {
    await rm(dir, { recursive: true, force: true })
  }
}

test('verifyStaticHtmlAndSitemapTargets passes when every html href/src and sitemap loc exists', async () => {
  await withTempOutDir(async (outDir) => {
    await mkdir(resolve(outDir, 'docs/intro'), { recursive: true })
    await mkdir(resolve(outDir, '_next/static'), { recursive: true })
    await writeFile(resolve(outDir, '_next/static/app.js'), 'console.log(1)', 'utf8')
    await writeFile(resolve(outDir, 'logo.svg'), '<svg />', 'utf8')
    await writeFile(
      resolve(outDir, 'index.html'),
      '<html><body><img src="/logo.svg" /><script src="/_next/static/app.js"></script><a href="/docs/intro/#top">Docs</a></body></html>',
      'utf8'
    )
    await writeFile(resolve(outDir, 'docs/intro/index.html'), '<html><body><a href="/">Home</a></body></html>', 'utf8')
    await writeFile(
      resolve(outDir, 'sitemap.xml'),
      '<urlset><url><loc>https://www.inkiva.net/</loc></url><url><loc>https://www.inkiva.net/docs/intro/</loc></url></urlset>',
      'utf8'
    )

    const result = await verifyStaticHtmlAndSitemapTargets(outDir)
    assert.equal(result.htmlFilesScanned, 2)
    assert.equal(result.sitemapUrlsChecked, 2)
    assert.equal(result.assetReferencesChecked, 4)
  })
})

test('verifyStaticHtmlAndSitemapTargets fails on missing src/href in nested html', async () => {
  await withTempOutDir(async (outDir) => {
    await mkdir(resolve(outDir, 'zh-CN/compare/typora'), { recursive: true })
    await writeFile(resolve(outDir, 'index.html'), '<html></html>', 'utf8')
    await writeFile(
      resolve(outDir, 'zh-CN/compare/typora/index.html'),
      '<html><body><img src="/images/missing-shot.png" /></body></html>',
      'utf8'
    )
    await writeFile(resolve(outDir, 'sitemap.xml'), '<urlset><url><loc>https://www.inkiva.net/</loc></url></urlset>', 'utf8')

    await assert.rejects(
      () => verifyStaticHtmlAndSitemapTargets(outDir),
      /broken static reference "\/images\/missing-shot\.png"/
    )
  })
})

test('verifyStaticHtmlAndSitemapTargets fails when a sitemap <loc> route does not exist in out/', async () => {
  await withTempOutDir(async (outDir) => {
    await writeFile(resolve(outDir, 'index.html'), '<html></html>', 'utf8')
    await writeFile(
      resolve(outDir, 'sitemap.xml'),
      '<urlset><url><loc>https://www.inkiva.net/compare/missing/</loc></url></urlset>',
      'utf8'
    )

    await assert.rejects(
      () => verifyStaticHtmlAndSitemapTargets(outDir),
      /broken static reference "\/compare\/missing\/" found in sitemap\.xml/
    )
  })
})
