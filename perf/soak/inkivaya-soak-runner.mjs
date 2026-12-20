#!/usr/bin/env node
/**
 * Inkivaya Parameterized Soak Runner (default 30 min; supports --duration-min 1 smoke).
 *
 * Uses Playwright `_electron.launch` (zero TCP/HTTP, zero private `.mu-*` selectors,
 * zero external dependencies) and emits `soak-report.json` + `soak-report.md`.
 *
 * Usage:
 *   env -u ELECTRON_RUN_AS_NODE node perf/soak/inkivaya-soak-runner.mjs \
 *     --repo . --duration-min 30 --kernel inkivaya --out-dir /tmp/inkivaya-soak
 */

import { existsSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { createRequire } from 'node:module'
import os from 'node:os'
import { join, resolve } from 'node:path'
import { pathToFileURL } from 'node:url'

const SEMANTIC = Object.freeze({
  editorRoot: '[data-inkiva-editor-root="true"]',
  editorRootByKernel: (kernel) => `[data-inkiva-editor-root="true"][data-inkiva-kernel="${kernel}"]`,
  block: '[data-block-id]',
  virtualWindow: '[data-virtual-window]',
  tabItem: '[role="tab"], .tabs-container > li',
  sidebarFilesBtn: '.side-bar .tree-view button'
})

const DEFAULT_DURATION_MIN = 30
const DEFAULT_MAX_HEAP_SLOPE_MB_PER_MIN = 2.0
const DEFAULT_DOC_BYTES = 500_000

export function parseArgs (argv) {
  const opts = {
    help: false,
    repo: process.cwd(),
    app: null,
    durationMin: DEFAULT_DURATION_MIN,
    kernel: 'inkivaya',
    outDir: resolve(process.cwd(), 'tmp-inkivaya-soak'),
    cyclePauseMs: 400,
    maxHeapSlopeMbPerMin: DEFAULT_MAX_HEAP_SLOPE_MB_PER_MIN,
    docBytes: DEFAULT_DOC_BYTES,
    hangTimeoutMs: 10_000,
    searchQuery: 'architecture'
  }

  for (let i = 0; i < argv.length; i++) {
    const arg = argv[i]
    switch (arg) {
      case '--help':
      case '-h':
        opts.help = true
        break
      case '--repo':
        opts.repo = resolve(argv[++i])
        break
      case '--app':
        opts.app = resolve(argv[++i])
        break
      case '--duration-min':
        opts.durationMin = Number.parseFloat(argv[++i])
        break
      case '--kernel':
        opts.kernel = argv[++i]
        break
      case '--out-dir':
        opts.outDir = resolve(argv[++i])
        break
      case '--cycle-pause-ms':
        opts.cyclePauseMs = Number.parseInt(argv[++i], 10)
        break
      case '--max-heap-slope':
        opts.maxHeapSlopeMbPerMin = Number.parseFloat(argv[++i])
        break
      case '--doc-bytes':
        opts.docBytes = Number.parseInt(argv[++i], 10)
        break
      case '--hang-timeout-ms':
        opts.hangTimeoutMs = Number.parseInt(argv[++i], 10)
        break
      case '--search-query':
        opts.searchQuery = argv[++i]
        break
      default:
        throw new Error(`Unknown option: ${arg}`)
    }
  }

  if (opts.kernel !== 'inkivaya' && opts.kernel !== 'muya') {
    throw new Error(`Invalid --kernel "${opts.kernel}". Expected "inkivaya" or "muya".`)
  }
  if (!Number.isFinite(opts.durationMin) || opts.durationMin <= 0) {
    throw new Error(`Invalid --duration-min "${opts.durationMin}". Expected > 0.`)
  }
  if (!Number.isFinite(opts.maxHeapSlopeMbPerMin) || opts.maxHeapSlopeMbPerMin <= 0) {
    throw new Error(`Invalid --max-heap-slope "${opts.maxHeapSlopeMbPerMin}". Expected > 0.`)
  }
  return opts
}

export function percentile (sorted, p) {
  if (sorted.length === 0) return 0
  const idx = Math.min(sorted.length - 1, Math.max(0, Math.ceil((p / 100) * sorted.length) - 1))
  return Number(sorted[idx].toFixed(3))
}

export function summarizeLatency (values) {
  if (!values || values.length === 0) {
    return { count: 0, p50: 0, p95: 0, p99: 0, max: 0 }
  }
  const sorted = [...values].sort((a, b) => a - b)
  return {
    count: sorted.length,
    p50: percentile(sorted, 50),
    p95: percentile(sorted, 95),
    p99: percentile(sorted, 99),
    max: Number(sorted[sorted.length - 1].toFixed(3))
  }
}

/**
 * Ordinary least-squares (OLS) slope of `jsHeapMb` over `elapsedMin`.
 */
export function computeLinearSlopeMbPerMin (samples) {
  if (!samples || samples.length < 2) return 0
  let sumX = 0
  let sumY = 0
  for (let i = 0; i < samples.length; i++) {
    sumX += samples[i].elapsedMin
    sumY += samples[i].jsHeapMb
  }
  const meanX = sumX / samples.length
  const meanY = sumY / samples.length
  let num = 0
  let den = 0
  for (let i = 0; i < samples.length; i++) {
    const dx = samples[i].elapsedMin - meanX
    num += dx * (samples[i].jsHeapMb - meanY)
    den += dx * dx
  }
  if (den <= 0) return 0
  return Number((num / den).toFixed(4))
}

export function evaluateSoakGate ({
  sampleCount,
  crashCount,
  oomCount,
  hangCount,
  heapLinearGrowthMbPerMin,
  maxHeapSlopeMbPerMin
}) {
  const failures = []
  if (!sampleCount || sampleCount < 1) {
    failures.push('sampleCount must be >= 1')
  }
  if (crashCount !== 0) {
    failures.push(`crashCount expected 0, got ${crashCount}`)
  }
  if (oomCount !== 0) {
    failures.push(`oomCount expected 0, got ${oomCount}`)
  }
  if (hangCount !== 0) {
    failures.push(`hangCount expected 0, got ${hangCount}`)
  }
  if (heapLinearGrowthMbPerMin > maxHeapSlopeMbPerMin) {
    failures.push(
      `heapLinearGrowthMbPerMin ${heapLinearGrowthMbPerMin} exceeds limit ${maxHeapSlopeMbPerMin}`
    )
  }
  return { passed: failures.length === 0, failures }
}

export function renderSoakMarkdownReport (report) {
  const verdict = report.gate.passed ? 'PASS' : 'FAIL'
  const lines = [
    `# Inkivaya Soak Report (${verdict})`,
    '',
    `- Kernel: \`${report.kernel}\``,
    `- Target Duration: ${report.durationMin} min (elapsed: ${report.elapsedMin.toFixed(2)} min)`,
    `- Cycles Completed: ${report.cyclesCompleted}`,
    `- Stability: \`crashCount=${report.crashCount}\`, \`oomCount=${report.oomCount}\`, \`hangCount=${report.hangCount}\``,
    `- Memory Slope: \`heapLinearGrowthMbPerMin=${report.heapLinearGrowthMbPerMin}\` MB/min (limit: \`<= ${report.maxHeapSlopeMbPerMin}\` MB/min)`,
    '',
    '## Operation Latency Summary (ms)',
    '',
    '| Operation | n | p50 | p95 | p99 | max |',
    '| --- | ---: | ---: | ---: | ---: | ---: |'
  ]
  for (const [name, s] of Object.entries(report.latency)) {
    lines.push(`| ${name} | ${s.count} | ${s.p50} | ${s.p95} | ${s.p99} | ${s.max} |`)
  }
  if (report.gate.failures.length > 0) {
    lines.push('', '## Gate Failures', '')
    for (const f of report.gate.failures) {
      lines.push(`- ${f}`)
    }
  }
  lines.push('')
  return lines.join('\n')
}

function buildRichSoakDocument (targetBytes) {
  const sectionTemplate = (idx) =>
    [
      `## Section ${idx} — Architecture & Throughput`,
      '',
      `This paragraph exercises **bold**, *italic*, \`inline_code_${idx}\`, and architecture search terms for soak testing.`,
      '',
      `- Item ${idx}.1 with stable Markdown syntax`,
      `- Item ${idx}.2 verifying incremental scrolling and memory reuse`,
      '',
      `> Note ${idx}: long-running stability probe without memory growth.`,
      '',
      '```ts',
      `export const probe_${idx} = (x: number): number => x + ${idx}`,
      '```',
      ''
    ].join('\n')

  const chunks = ['# Inkivaya 500K Soak Fixture\n\n']
  let size = Buffer.byteLength(chunks[0], 'utf8')
  let idx = 1
  while (size < targetBytes) {
    const block = sectionTemplate(idx++)
    chunks.push(block)
    size += Buffer.byteLength(block, 'utf8')
  }
  return chunks.join('')
}

function sleep (ms) {
  return new Promise((resolve) => setTimeout(resolve, ms))
}

async function withTimeout (promise, ms, label) {
  let timer
  try {
    return await Promise.race([
      promise,
      new Promise((_resolve, reject) => {
        timer = setTimeout(() => reject(new Error(`Timeout (${ms}ms): ${label}`)), ms)
      })
    ])
  } finally {
    if (timer) clearTimeout(timer)
  }
}

async function closeElectronGracefully (app, timeoutMs = 5_000) {
  let timedOut = false
  let timer
  try {
    await Promise.race([
      app.close(),
      new Promise((resolve) => {
        timer = setTimeout(() => {
          timedOut = true
          resolve()
        }, timeoutMs)
      })
    ])
  } catch {
    timedOut = true
  } finally {
    if (timer) clearTimeout(timer)
  }
  if (timedOut) {
    const child = app.process?.()
    if (child && typeof child.pid === 'number') {
      try {
        process.kill(child.pid, 'SIGKILL')
      } catch {
        // already exited
      }
    }
  }
}

async function runSoak (opts) {
  const appPath = opts.app ?? join(opts.repo, 'packages/desktop')
  const mainEntry = join(appPath, 'out/main/index.js')
  if (!existsSync(mainEntry)) {
    throw new Error(`Desktop build artifact missing: ${mainEntry}. Run pnpm --filter inkiva build first.`)
  }

  const req = createRequire(join(appPath, 'package.json'))
  const { _electron: electron } = req('playwright')

  const workspaceDir = mkdtempSync(join(os.tmpdir(), 'inkiva-soak-ws-'))
  const userDataDir = mkdtempSync(join(os.tmpdir(), 'inkiva-soak-ud-'))
  const docA = join(workspaceDir, 'soak-500k.md')
  const docB = join(workspaceDir, 'soak-secondary.md')
  writeFileSync(docA, buildRichSoakDocument(opts.docBytes), 'utf8')
  writeFileSync(docB, '# Secondary Tab\n\nLightweight switch target document.\n', 'utf8')

  const env = {
    ...process.env,
    INKIVA_KERNEL: opts.kernel,
    INKIVA_SUPPRESS_ERROR_DIALOG: '1'
  }
  delete env.ELECTRON_RUN_AS_NODE

  let app = null
  const samples = []
  const latencies = {
    typing: [],
    scroll: [],
    tabSwitch: [],
    search: [],
    save: []
  }
  let crashCount = 0
  let oomCount = 0
  let hangCount = 0
  let cyclesCompleted = 0

  const startMs = Date.now()
  const deadlineMs = startMs + opts.durationMin * 60_000
  const modKey = process.platform === 'darwin' ? 'Meta' : 'Control'

  try {
    app = await electron.launch({
      args: [
        mainEntry,
        '--js-flags=--expose-gc',
        `--user-data-dir=${userDataDir}`,
        docA
      ],
      cwd: appPath,
      env
    })

    const page = await app.firstWindow({ timeout: 30_000 })
    page.on('crash', () => {
      crashCount += 1
    })

    await page.waitForSelector(SEMANTIC.editorRootByKernel(opts.kernel), { timeout: 30_000 })
    await page.evaluate(
      (target) => window.electron.ipcRenderer.send('mt::open-file', target),
      docB
    )
    await sleep(600)
    await app.evaluate(({ BrowserWindow }) => {
      BrowserWindow.getAllWindows()[0]?.webContents.send('mt::switch-tab-by-index', 0)
    })
    await sleep(500)

    const sampleMemory = async (cycle) => {
      const crashed = await app.evaluate(({ BrowserWindow }) => {
        const win = BrowserWindow.getAllWindows()[0]
        return win ? win.webContents.isCrashed() : true
      })
      if (crashed) {
        crashCount += 1
        return
      }
      const rendererMem = await withTimeout(
        page.evaluate(() => {
          const g = globalThis
          if (typeof g.gc === 'function') g.gc()
          const mem = performance?.memory
          return {
            jsHeapMb: mem?.usedJSHeapSize ? mem.usedJSHeapSize / (1024 * 1024) : 0,
            domNodes: document.querySelectorAll('*').length
          }
        }),
        opts.hangTimeoutMs,
        'sampleMemory'
      )
      const mainRssMb = await app.evaluate(() => process.memoryUsage().rss / (1024 * 1024))
      samples.push({
        cycle,
        elapsedMin: Number(((Date.now() - startMs) / 60_000).toFixed(4)),
        jsHeapMb: Number(rendererMem.jsHeapMb.toFixed(3)),
        mainRssMb: Number(mainRssMb.toFixed(3)),
        domNodes: rendererMem.domNodes
      })
    }

    await sampleMemory(0)

    let cycle = 1
    while (Date.now() < deadlineMs) {
      try {
        // 1. Typing latency
        const tType = performance.now()
        const root = page.locator(SEMANTIC.editorRootByKernel(opts.kernel)).first()
        await withTimeout(root.click({ position: { x: 80, y: 80 } }), opts.hangTimeoutMs, 'focusEditor')
        await withTimeout(page.keyboard.type(` s${cycle}`), opts.hangTimeoutMs, 'typing')
        latencies.typing.push(Number((performance.now() - tType).toFixed(3)))

        // 2. Scroll sweep
        const tScroll = performance.now()
        await withTimeout(
          page.evaluate(async (selector) => {
            const el = document.querySelector(selector)
            const target = el?.parentElement ?? el
            if (target) {
              target.scrollTop = Math.min(target.scrollHeight, 6000)
              await new Promise((resolve) => {
                globalThis.requestAnimationFrame(() => globalThis.requestAnimationFrame(resolve))
              })
              target.scrollTop = 0
              await new Promise((resolve) => {
                globalThis.requestAnimationFrame(() => globalThis.requestAnimationFrame(resolve))
              })
            }
          }, SEMANTIC.editorRootByKernel(opts.kernel)),
          opts.hangTimeoutMs,
          'scroll'
        )
        latencies.scroll.push(Number((performance.now() - tScroll).toFixed(3)))

        // 3. Multi-tab switch (0 -> 1 -> 0)
        const tSwitch = performance.now()
        await withTimeout(
          app.evaluate(({ BrowserWindow }) => {
            BrowserWindow.getAllWindows()[0]?.webContents.send('mt::switch-tab-by-index', 1)
          }),
          opts.hangTimeoutMs,
          'switchTab1'
        )
        await sleep(120)
        await withTimeout(
          app.evaluate(({ BrowserWindow }) => {
            BrowserWindow.getAllWindows()[0]?.webContents.send('mt::switch-tab-by-index', 0)
          }),
          opts.hangTimeoutMs,
          'switchTab0'
        )
        await sleep(120)
        latencies.tabSwitch.push(Number((performance.now() - tSwitch).toFixed(3)))

        // 4. Find / search & dismiss
        const tSearch = performance.now()
        await withTimeout(
          (async () => {
            await page.keyboard.press(`${modKey}+f`)
            await page.keyboard.type(opts.searchQuery)
            await sleep(80)
            await page.keyboard.press('Escape')
          })(),
          opts.hangTimeoutMs,
          'search'
        )
        latencies.search.push(Number((performance.now() - tSearch).toFixed(3)))

        // 5. Save
        const tSave = performance.now()
        await withTimeout(
          (async () => {
            await page.keyboard.press(`${modKey}+s`)
            await sleep(100)
          })(),
          opts.hangTimeoutMs,
          'save'
        )
        latencies.save.push(Number((performance.now() - tSave).toFixed(3)))

        await sampleMemory(cycle)
        cyclesCompleted += 1
        if (cycle === 1 || cycle % 10 === 0) {
          const latest = samples[samples.length - 1]
          console.log(
            `[SOAK_CYCLE] cycle=${cycle} elapsedMin=${latest?.elapsedMin ?? 0} ` +
              `jsHeapMb=${latest?.jsHeapMb ?? 0} mainRssMb=${latest?.mainRssMb ?? 0}`
          )
        }
      } catch (err) {
        const msg = err instanceof Error ? err.message : String(err)
        if (/oom|out of memory|allocation failed/i.test(msg)) {
          oomCount += 1
        } else if (/timeout/i.test(msg)) {
          hangCount += 1
        } else {
          crashCount += 1
        }
        break
      }
      cycle += 1
      if (Date.now() < deadlineMs && opts.cyclePauseMs > 0) {
        await sleep(opts.cyclePauseMs)
      }
    }
  } finally {
    if (app) {
      await closeElectronGracefully(app, 5_000)
    }
    rmSync(workspaceDir, { recursive: true, force: true })
    rmSync(userDataDir, { recursive: true, force: true })
  }

  const elapsedMin = Number(((Date.now() - startMs) / 60_000).toFixed(3))
  const heapLinearGrowthMbPerMin = computeLinearSlopeMbPerMin(samples)
  const gate = evaluateSoakGate({
    sampleCount: samples.length,
    crashCount,
    oomCount,
    hangCount,
    heapLinearGrowthMbPerMin,
    maxHeapSlopeMbPerMin: opts.maxHeapSlopeMbPerMin
  })

  const report = {
    schemaVersion: 1,
    generatedAt: new Date().toISOString(),
    kernel: opts.kernel,
    durationMin: opts.durationMin,
    elapsedMin,
    docBytes: opts.docBytes,
    cyclesCompleted,
    crashCount,
    oomCount,
    hangCount,
    heapLinearGrowthMbPerMin,
    maxHeapSlopeMbPerMin: opts.maxHeapSlopeMbPerMin,
    latency: {
      typing: summarizeLatency(latencies.typing),
      scroll: summarizeLatency(latencies.scroll),
      tabSwitch: summarizeLatency(latencies.tabSwitch),
      search: summarizeLatency(latencies.search),
      save: summarizeLatency(latencies.save)
    },
    gate,
    samples
  }

  mkdirSync(opts.outDir, { recursive: true })
  writeFileSync(join(opts.outDir, 'soak-report.json'), `${JSON.stringify(report, null, 2)}\n`, 'utf8')
  writeFileSync(join(opts.outDir, 'soak-report.md'), renderSoakMarkdownReport(report), 'utf8')

  console.log(
    `[SOAK_SUMMARY] kernel=${report.kernel} verdict=${gate.passed ? 'PASS' : 'FAIL'} ` +
      `cycles=${cyclesCompleted} samples=${samples.length} elapsedMin=${elapsedMin} ` +
      `heapSlope=${heapLinearGrowthMbPerMin}MB/min crash=${crashCount} oom=${oomCount} hang=${hangCount}`
  )
  if (!gate.passed) {
    process.exitCode = 1
  }
}

const isMain =
  typeof process.argv[1] === 'string' &&
  import.meta.url === pathToFileURL(resolve(process.argv[1])).href

if (isMain) {
  const opts = parseArgs(process.argv.slice(2))
  if (opts.help) {
    console.log(
      'Usage: env -u ELECTRON_RUN_AS_NODE node perf/soak/inkivaya-soak-runner.mjs [--repo <path>] [--duration-min <N>] [--kernel <inkivaya|muya>] [--out-dir <path>] [--max-heap-slope <mb/min>]'
    )
  } else {
    runSoak(opts).catch((err) => {
      console.error(err)
      process.exitCode = 1
    })
  }
}
