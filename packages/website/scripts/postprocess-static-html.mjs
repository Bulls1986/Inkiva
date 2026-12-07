import fs from 'node:fs/promises'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

async function collectHtmlFiles(dir) {
  let entries
  try {
    entries = await fs.readdir(dir, { withFileTypes: true })
  } catch (error) {
    if (error && error.code === 'ENOENT') return []
    throw error
  }

  const files = []
  for (const entry of entries) {
    const full = path.join(dir, entry.name)
    if (entry.isDirectory()) {
      files.push(...(await collectHtmlFiles(full)))
    } else if (entry.isFile() && entry.name.endsWith('.html')) {
      files.push(full)
    }
  }
  return files
}

/**
 * Fix Next.js App Router static export root `<html lang="en">` on Chinese routes
 * (`/zh-CN/**` and `/docs/zh-CN/**`) so crawlers and screen readers see `lang="zh-CN"`
 * directly in the static HTML document (#265).
 */
export async function postprocessStaticHtml(outDir) {
  const roots = [path.join(outDir, 'zh-CN'), path.join(outDir, 'docs', 'zh-CN')]
  const targets = (await Promise.all(roots.map((dir) => collectHtmlFiles(dir)))).flat()

  if (targets.length === 0) {
    throw new Error(`No Chinese static HTML files found under ${outDir}`)
  }

  let updated = 0
  for (const filePath of targets) {
    const raw = await fs.readFile(filePath, 'utf8')
    const rewritten = raw.replace(/<html\b([^>]*?)\blang="en"/i, '<html$1lang="zh-CN"')
    if (rewritten !== raw) {
      await fs.writeFile(filePath, rewritten, 'utf8')
      updated += 1
    } else if (!/<html\b[^>]*\blang="zh-CN"/i.test(raw)) {
      throw new Error(`Unable to ensure lang="zh-CN" in ${filePath}`)
    }
  }
  return updated
}

async function main() {
  const scriptDir = path.dirname(fileURLToPath(import.meta.url))
  const outDir = path.resolve(scriptDir, '..', 'out')
  const updated = await postprocessStaticHtml(outDir)
  console.log(`[postprocess] verified lang="zh-CN" across Chinese static HTML (${updated} updated)`)
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  void main()
}
