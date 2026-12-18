<template>
  <div
    class="live-links-shell"
    data-testid="live-links-shell"
  >
    <!-- Ultra-light top-right capsules matching §10.1 / §10.2 budget -->
    <div class="ll-floating-triggers">
      <button
        v-if="hasPromptVariables"
        type="button"
        class="ll-capsule-btn is-accent"
        data-testid="live-links-prompt-pill"
        @click="liveStore.togglePromptRunner()"
      >
        <span class="ll-mono">{x}</span>
        <span>{{ t('liveLinks.triggers.promptVars', { count: promptVariables.length }) }}</span>
      </button>

      <button
        v-if="hasEngine2Targets || livePanelOpen"
        type="button"
        class="ll-capsule-btn"
        :class="{ 'is-active': livePanelOpen }"
        data-testid="live-links-panel-toggle"
        @click="liveStore.toggleLivePanel()"
      >
        <span class="ll-dot" aria-hidden="true" />
        <span>{{ t('liveLinks.triggers.liveCards') }}</span>
      </button>
    </div>

    <section
      v-if="livePanelOpen"
      class="ll-workbench"
      data-testid="live-links-workbench"
      :aria-label="t('liveLinks.workbench.title')"
    >
      <header class="ll-wb-head">
        <div class="ll-wb-title-row">
          <strong>{{ t('liveLinks.workbench.title') }}</strong>
          <button
            type="button"
            class="ll-mini-btn"
            data-testid="live-whiteboard-open-btn"
            @click="liveStore.openWhiteboard()"
          >
            + {{ t('liveLinks.whiteboard.openEditor') }}
          </button>
          <button
            type="button"
            class="ll-mini-btn"
            :class="{ 'is-active': aiChunksVisible }"
            data-testid="live-ai-chunks-toggle"
            @click="liveStore.setAiChunksVisible(!aiChunksVisible)"
          >
            {{ t('liveLinks.aiChunks.toggle') }}
          </button>
        </div>
        <button
          type="button"
          class="ll-icon-btn"
          data-testid="live-workbench-close-btn"
          :aria-label="t('liveLinks.common.close')"
          @click="liveStore.closeLivePanel()"
        >
          ×
        </button>
      </header>

      <div class="ll-wb-body">
        <!-- BL-104 Live Metric Pills -->
        <div
          v-if="inventory.metricLinks.length > 0"
          class="live-card"
          data-testid="live-card-metrics"
        >
          <div class="live-head">
            <div class="live-head-left">
              <span class="ll-mono">{{ t('liveLinks.metrics.title') }}</span>
              <span class="ll-badge">{{ inventory.metricLinks.length }}</span>
            </div>
            <div class="live-head-right">
              <button
                type="button"
                class="ll-mini-btn"
                data-testid="live-metrics-refresh-btn"
                @click="refreshMetrics"
              >
                {{ t('liveLinks.common.refresh') }}
              </button>
            </div>
          </div>
          <div class="live-body ll-pill-wrap">
            <span
              v-for="m in inventory.metricLinks"
              :key="metricKey(m)"
              class="metric-pill"
              :class="{ 'is-warn': metricPills[metricKey(m)]?.result && !metricPills[metricKey(m)]?.result?.ok }"
              :title="metricTooltip(m)"
              data-testid="live-metric-pill"
            >
              <span class="metric-dot" aria-hidden="true" />
              <span>{{ metricDisplayValue(m) }}</span>
            </span>
          </div>
        </div>

        <!-- BL-086 PDF #page=N & Media Split Links -->
        <div
          v-if="inventory.mediaLinks.length > 0"
          class="live-card"
          data-testid="live-card-media"
        >
          <div class="live-head">
            <div class="live-head-left">
              <span>{{ t('liveLinks.pdfSplit.linksHeader') }}</span>
            </div>
          </div>
          <div class="live-body ll-pill-wrap">
            <button
              v-for="item in inventory.mediaLinks"
              :key="item.id"
              type="button"
              class="ll-mini-btn"
              :class="{ 'is-warn': !item.parsed.ok }"
              data-testid="live-media-open-btn"
              @click="liveStore.openMediaLink(item.rawHref, item.label)"
            >
              {{ item.label }} ({{ item.rawHref }})
            </button>
          </div>
        </div>

        <!-- BL-085 + BL-116 Inline Tables with Formula Eval, Summary Footer & SVG Chart Switch -->
        <div
          v-for="tbl in evaluatedInlineTables"
          :key="tbl.id"
          class="live-card"
          :data-testid="`live-card-table-${tbl.id}`"
        >
          <div class="live-head">
            <div class="live-head-left">
              <span>{{ t('liveLinks.table.inlineTitle', { line: tbl.line }) }}</span>
              <span
                v-if="tbl.formulaEval.hasErrors"
                class="ll-badge is-warn"
              >
                {{ t('liveLinks.table.formulaErrors', { count: tbl.formulaEval.errorCount }) }}
              </span>
            </div>
            <div class="live-head-right">
              <button
                type="button"
                class="ll-mini-btn"
                data-testid="live-table-summary-toggle"
                @click="liveStore.toggleTableSummary(tbl.id)"
              >
                {{ t('liveLinks.table.summaryToggle') }}
              </button>
              <button
                v-for="mode in chartModes"
                :key="mode"
                type="button"
                class="ll-mini-btn"
                :class="{ 'is-active': liveStore.getTableViewMode(tbl.id) === mode }"
                :data-testid="`live-table-mode-${mode}`"
                @click="liveStore.setTableViewMode(tbl.id, mode)"
              >
                {{ t(`liveLinks.table.modes.${mode}`) }}
              </button>
              <button
                v-if="liveStore.getTableViewMode(tbl.id) !== 'table'"
                type="button"
                class="ll-mini-btn"
                data-testid="live-table-copy-svg-btn"
                @click="copyChartSvg(tbl.headers, tbl.displayRows, liveStore.getTableViewMode(tbl.id), tbl.label)"
              >
                {{ t('liveLinks.table.copySvg') }}
              </button>
            </div>
          </div>
          <div class="live-body">
            <table
              v-if="liveStore.getTableViewMode(tbl.id) === 'table'"
              class="data-table"
            >
              <thead>
                <tr>
                  <th v-for="(h, hi) in tbl.headers" :key="hi">{{ h }}</th>
                </tr>
              </thead>
              <tbody>
                <tr v-for="(row, ri) in tbl.displayRows" :key="ri">
                  <td v-for="(cell, ci) in row" :key="ci">{{ cell }}</td>
                </tr>
              </tbody>
              <tfoot v-if="liveStore.tableSummaryEnabled[tbl.id] ?? true">
                <tr>
                  <td v-for="agg in tbl.aggregations" :key="agg.colIndex">
                    <span v-if="agg.numericCount > 0" class="tabular-nums">
                      Σ {{ formatNum(agg.sum) }} · μ {{ formatNum(agg.avg) }} (#{{ agg.count }})
                    </span>
                    <span v-else-if="agg.colIndex === 0">{{ t('liveLinks.table.summaryRowLabel') }}</span>
                    <span v-else>—</span>
                  </td>
                </tr>
              </tfoot>
            </table>
            <div
              v-else
              class="ll-svg-host"
              data-testid="live-table-svg-preview"
              v-html="renderSafeChartSvg(tbl.headers, tbl.displayRows, liveStore.getTableViewMode(tbl.id), tbl.label)"
            />
          </div>
        </div>

        <!-- BL-085 Linked CSV Cards -->
        <div
          v-for="csv in inventory.csvLinks"
          :key="csv.id"
          class="live-card"
          data-testid="live-card-csv"
        >
          <div class="live-head">
            <div class="live-head-left">
              <span class="ll-mono">{{ csv.relativePath }}</span>
              <span class="ll-badge">{{ t('liveLinks.triggers.liveBadge') }}</span>
            </div>
            <div class="live-head-right">
              <button
                type="button"
                class="ll-mini-btn"
                data-testid="live-csv-load-btn"
                @click="liveStore.loadCsvCard(csv.id, csv.relativePath)"
              >
                {{ t('liveLinks.common.refresh') }}
              </button>
              <button
                v-for="mode in chartModes"
                :key="mode"
                type="button"
                class="ll-mini-btn"
                :class="{ 'is-active': liveStore.getTableViewMode(csv.id) === mode }"
                @click="liveStore.setTableViewMode(csv.id, mode)"
              >
                {{ t(`liveLinks.table.modes.${mode}`) }}
              </button>
            </div>
          </div>
          <div class="live-body">
            <div
              v-if="csvCards[csv.id]?.error"
              class="ll-warn-line"
            >
              {{ csvCards[csv.id]?.error }}
            </div>
            <template v-else-if="csvCards[csv.id]?.table">
              <table
                v-if="liveStore.getTableViewMode(csv.id) === 'table'"
                class="data-table"
              >
                <thead>
                  <tr>
                    <th v-for="(h, hi) in csvCards[csv.id]!.table!.headers" :key="hi">{{ h }}</th>
                  </tr>
                </thead>
                <tbody>
                  <tr v-for="(row, ri) in csvCards[csv.id]!.table!.rows" :key="ri">
                    <td v-for="(cell, ci) in row" :key="ci">{{ cell }}</td>
                  </tr>
                </tbody>
              </table>
              <div
                v-else
                class="ll-svg-host"
                v-html="
                  renderSafeChartSvg(
                    csvCards[csv.id]!.table!.headers,
                    csvCards[csv.id]!.table!.rows,
                    liveStore.getTableViewMode(csv.id),
                    csv.relativePath
                  )
                "
              />
            </template>
          </div>
        </div>

        <!-- BL-087 Source Line Dynamic Cards -->
        <div
          v-for="src in inventory.sourceLinks"
          :key="srcKey(src)"
          class="live-card"
          data-testid="live-card-source"
        >
          <div class="live-head">
            <div class="live-head-left">
              <span class="ll-mono">{{ src.relativePath }}</span>
              <span class="ll-badge tabular-nums">L{{ src.startLine }}–L{{ src.endLine }}</span>
            </div>
            <div class="live-head-right">
              <button
                type="button"
                class="ll-mini-btn"
                data-testid="live-source-refresh-btn"
                @click="liveStore.loadSourceSnippet(srcKey(src), src.relativePath, src.startLine, src.endLine)"
              >
                {{ t('liveLinks.common.refresh') }}
              </button>
              <button
                type="button"
                class="ll-mini-btn"
                data-testid="live-source-open-btn"
                @click="liveStore.openSourceSnippetTarget(src.relativePath, src.startLine)"
              >
                {{ t('liveLinks.source.openFile') }}
              </button>
            </div>
          </div>
          <div class="live-body">
            <div
              v-if="getSourceErrorReason(src)"
              class="ll-warn-line"
            >
              {{ getSourceErrorReason(src) }}
            </div>
            <div
              v-else-if="getSourceLines(src).length > 0"
              class="code-pre"
            >
              <div
                v-for="ln in getSourceLines(src)"
                :key="ln.lineNumber"
                class="code-line"
              >
                <span class="code-ln">{{ ln.lineNumber }}</span>
                <span>{{ ln.text }}</span>
              </div>
            </div>
          </div>
        </div>

        <!-- BL-089 Enhanced Code Fences + BL-118 Interactive HTTP + BL-105 Custom CLI -->
        <div
          v-for="fence in inventory.codeFences"
          :key="fence.id"
          class="live-card"
          :data-testid="`live-card-fence-${fence.language || 'text'}`"
        >
          <div class="live-head">
            <div class="live-head-left">
              <span class="ll-mono">{{ fence.meta.title || fence.language || 'code' }}</span>
              <span
                v-if="fence.language"
                class="ll-badge"
              >{{ fence.language }}</span>
            </div>
            <div class="live-head-right">
              <button
                v-if="fence.language === 'http'"
                type="button"
                class="ll-mini-btn is-accent"
                :disabled="!httpPluginEnabled || isOfflineMode || isEncrypted"
                data-testid="live-http-send-btn"
                @click="handleSendHttp(fence.id, fence.code)"
              >
                ▶ {{ t('liveLinks.http.send') }}
              </button>
              <button
                v-else-if="isCustomCliLanguage(fence.language)"
                type="button"
                class="ll-mini-btn is-accent"
                :disabled="!customCliPluginEnabled || isReadOnly || isEncrypted"
                data-testid="live-cli-run-btn"
                @click="liveStore.runCustomCliBlock(fence.id, fence.language, fence.code)"
              >
                ▶ {{ t('liveLinks.cli.run') }}
              </button>
              <button
                type="button"
                class="ll-mini-btn"
                data-testid="live-fence-copy-btn"
                @click="copyFenceCode(fence.code)"
              >
                {{ t('liveLinks.common.copy') }}
              </button>
            </div>
          </div>
          <div class="live-body">
            <div
              v-if="fence.language === 'http' && isOfflineMode"
              class="ll-warn-line"
              data-testid="live-http-offline-guard"
            >
              {{ t('liveLinks.guards.offlineHttpBlocked') }}
            </div>
            <div class="code-pre">
              <div
                v-for="ann in liveStore.annotateCodeBlock(fence.code, fence.infoString)"
                :key="ann.lineNumber"
                class="code-line"
                :class="{
                  'is-hl': ann.highlighted,
                  'is-add': ann.diffKind === 'add',
                  'is-del': ann.diffKind === 'del'
                }"
              >
                <span class="code-ln">{{ ann.lineNumber }}</span>
                <span>{{ ann.text }}</span>
              </div>
            </div>

            <!-- BL-118 Response Panel -->
            <div
              v-if="httpBlockResults[fence.id]"
              class="ll-http-result"
              data-testid="live-http-response"
            >
              <template v-if="getHttpSuccessStatus(fence.id) !== null">
                <div class="ll-http-meta">
                  <span class="ll-badge tabular-nums">
                    HTTP {{ getHttpSuccessStatus(fence.id) }}
                  </span>
                  <button
                    type="button"
                    class="ll-mini-btn"
                    :disabled="isReadOnly || isEncrypted"
                    data-testid="live-http-insert-response-btn"
                    @click="handleInsertHttpResponse(fence.endLine, httpBlockResults[fence.id]!)"
                  >
                    {{ t('liveLinks.http.insertExample') }}
                  </button>
                </div>
                <pre class="ll-pre-out">{{ getHttpSuccessBody(fence.id) }}</pre>
              </template>
              <div
                v-else
                class="ll-warn-line"
              >
                {{ getHttpError(fence.id) }}
              </div>
            </div>

            <!-- BL-105 Custom CLI Result Panel -->
            <div
              v-if="customCliResults[fence.id]"
              class="ll-http-result"
              data-testid="live-cli-result"
            >
              <pre class="ll-pre-out">{{ customCliResults[fence.id]?.output }}</pre>
            </div>
          </div>
        </div>

        <!-- BL-117 Whiteboard Links -->
        <div
          v-if="inventory.whiteboardLinks.length > 0"
          class="live-card"
          data-testid="live-card-whiteboard"
        >
          <div class="live-head">
            <div class="live-head-left">
              <span>{{ t('liveLinks.whiteboard.title') }}</span>
            </div>
          </div>
          <div class="live-body ll-pill-wrap">
            <button
              v-for="wb in inventory.whiteboardLinks"
              :key="wb.id"
              type="button"
              class="ll-mini-btn"
              data-testid="live-whiteboard-link-btn"
              @click="openWhiteboardLink(wb.relativePath)"
            >
              {{ wb.label }} ({{ wb.relativePath }})
            </button>
          </div>
        </div>

        <!-- BL-119 AI Chunk Perspective & llms.txt -->
        <div
          v-if="aiChunksVisible"
          class="live-card"
          data-testid="live-card-ai-chunks"
        >
          <div class="live-head">
            <div class="live-head-left">
              <span>{{ t('liveLinks.aiChunks.title') }}</span>
              <span
                v-if="aiChunksResult?.ok"
                class="ll-badge tabular-nums"
              >
                {{ t('liveLinks.aiChunks.totalTokens', { tokens: aiChunksResult.totalTokens }) }}
              </span>
            </div>
            <div class="live-head-right">
              <button
                v-for="budget in chunkBudgets"
                :key="budget"
                type="button"
                class="ll-mini-btn"
                :class="{ 'is-active': aiChunkBudget === budget }"
                @click="liveStore.setAiChunkBudget(budget)"
              >
                {{ budget }}
              </button>
              <button
                type="button"
                class="ll-mini-btn is-accent"
                :disabled="isEncrypted"
                data-testid="live-llms-generate-btn"
                @click="handleGenerateLlmsTxt"
              >
                {{ t('liveLinks.aiChunks.generateLlmsTxt') }}
              </button>
            </div>
          </div>
          <div class="live-body">
            <div
              v-if="aiChunksResult && !aiChunksResult.ok"
              class="ll-warn-line"
            >
              {{ aiChunksResult.reason }}
            </div>
            <div
              v-else-if="aiChunksResult?.ok"
              class="ll-chunk-list"
            >
              <div
                v-for="chunk in aiChunksResult.chunks"
                :key="chunk.index"
                class="ll-chunk-item"
                :class="{ 'is-warn': chunk.overBudget }"
              >
                <span>#{{ chunk.index + 1 }} {{ chunk.headingTitle || 'Body' }} (L{{ chunk.startLine }}–L{{ chunk.endLine }})</span>
                <span class="tabular-nums">{{ chunk.estimatedTokens }} tok</span>
              </div>
            </div>
          </div>
        </div>
      </div>
    </section>
  </div>
</template>

<script setup lang="ts">
import { computed } from 'vue'
import { storeToRefs } from 'pinia'
import { useI18n } from 'vue-i18n'
import { useLiveLinksStore, type TableViewMode } from '@/store/liveLinks'
import { sanitizeSvgMarkup } from '@shared/whiteboardHttp/svgWhiteboard'
import type { MetricPointerReference, SourceLineReference, SvgChartKind } from '@shared/types/liveLinks'
import type { HttpLiveBlockExecuteResult } from '@shared/types/whiteboardHttp'

const { t } = useI18n()
const liveStore = useLiveLinksStore()
const {
  livePanelOpen,
  isReadOnly,
  isEncrypted,
  isOfflineMode,
  documentInventory: inventory,
  promptVariables,
  hasPromptVariables,
  hasEngine2Targets,
  metricPills,
  csvCards,
  sourceSnippets,
  httpPluginEnabled,
  customCliPluginEnabled,
  customCliRules,
  httpBlockResults,
  customCliResults,
  aiChunksVisible,
  aiChunkBudget,
  aiChunksResult,
  currentMarkdown,
  currentDocId,
  currentPathname
} = storeToRefs(liveStore)

const chartModes: readonly TableViewMode[] = ['table', 'bar', 'line', 'pie']
const chunkBudgets: readonly (512 | 1024 | 2048)[] = [512, 1024, 2048]

const evaluatedInlineTables = computed(() =>
  inventory.value.inlineTables.map((tbl) => {
    const res = liveStore.evaluateInlineTable(tbl.headers, tbl.rows)
    return {
      ...tbl,
      label: t('liveLinks.table.inlineTitle', { line: tbl.line }),
      ...res
    }
  })
)

const metricKey = (m: MetricPointerReference): string => `${m.kind}:${m.relativePath}#${m.pointer}`
const srcKey = (s: SourceLineReference): string => `${s.relativePath}#L${s.startLine}-L${s.endLine}`

const getSourceErrorReason = (s: SourceLineReference): string => {
  const res = sourceSnippets.value[srcKey(s)]?.result
  return res && !res.ok ? res.reason : ''
}

const getSourceLines = (s: SourceLineReference): Array<{ lineNumber: number; text: string }> => {
  const res = sourceSnippets.value[srcKey(s)]?.result
  return res && res.ok ? res.lines : []
}

const getHttpSuccessStatus = (fenceId: string): number | null => {
  const res = httpBlockResults.value[fenceId]
  return res && res.ok ? res.response.status : null
}

const getHttpSuccessBody = (fenceId: string): string => {
  const res = httpBlockResults.value[fenceId]
  return res && res.ok ? res.response.body : ''
}

const getHttpError = (fenceId: string): string => {
  const res = httpBlockResults.value[fenceId]
  return res && !res.ok ? res.error : ''
}

const metricTooltip = (m: MetricPointerReference): string => {
  const hit = metricPills.value[metricKey(m)]?.result
  if (hit && !hit.ok) return hit.reason
  return `${m.relativePath}#${m.pointer}`
}

const metricDisplayValue = (m: MetricPointerReference): string => {
  const hit = metricPills.value[metricKey(m)]?.result
  if (!hit) return `${m.relativePath}#${m.pointer}`
  if (!hit.ok) return `⚠ ${m.relativePath}`
  return hit.formattedValue
}

const formatNum = (val: number): string =>
  Number.isInteger(val) ? String(val) : val.toFixed(2)

const renderSafeChartSvg = (
  headers: readonly string[],
  rows: readonly (readonly string[])[],
  mode: TableViewMode,
  title: string
): string => {
  const kind: SvgChartKind = mode === 'bar' || mode === 'line' || mode === 'pie' ? mode : 'bar'
  const rawSvg = liveStore.buildTableSvgChart(headers, rows, kind, title)
  return sanitizeSvgMarkup(rawSvg).sanitizedSvg
}

const copyChartSvg = async (
  headers: readonly string[],
  rows: readonly (readonly string[])[],
  mode: TableViewMode,
  title: string
): Promise<void> => {
  const kind: SvgChartKind = mode === 'bar' || mode === 'line' || mode === 'pie' ? mode : 'bar'
  const svg = liveStore.buildTableSvgChart(headers, rows, kind, title)
  await copyText(svg)
}

const copyText = async (text: string): Promise<void> => {
  if (window.electron?.clipboard?.writeText) {
    window.electron.clipboard.writeText(text)
    return
  }
  if (navigator.clipboard?.writeText) {
    await navigator.clipboard.writeText(text)
  }
}

const copyFenceCode = async (code: string): Promise<void> => {
  await copyText(code)
}

const refreshMetrics = async (): Promise<void> => {
  await Promise.all(
    inventory.value.metricLinks.map((m) =>
      liveStore.loadMetricPill(metricKey(m), m.kind, m.relativePath, m.pointer)
    )
  )
}

const isCustomCliLanguage = (lang: string): boolean =>
  customCliRules.value.some((r) => r.language === lang.toLowerCase())

const handleSendHttp = async (blockId: string, source: string): Promise<void> => {
  await liveStore.executeHttpBlock(blockId, source)
}

const handleInsertHttpResponse = (afterLine: number, result: HttpLiveBlockExecuteResult): void => {
  if (!result.ok) return
  liveStore.insertHttpResponseExample(
    currentDocId.value,
    currentMarkdown.value,
    afterLine,
    result.response
  )
}

const openWhiteboardLink = async (relativePath: string): Promise<void> => {
  const read = await liveStore.readRelativeTarget(relativePath)
  if (read.ok) {
    liveStore.openWhiteboard({ svgSource: read.content, targetPath: relativePath })
  } else {
    liveStore.openWhiteboard({ targetPath: relativePath })
  }
}

const handleGenerateLlmsTxt = async (): Promise<void> => {
  const rel = currentPathname.value?.split(/[/\\]/).pop() ?? 'README.md'
  const result = liveStore.buildLlmsTxt('Documentation', '', [
    {
      relativePath: rel,
      content: currentMarkdown.value,
      isEncrypted: isEncrypted.value
    }
  ])
  await copyText(result.content)
}
</script>

<style scoped>
.live-links-shell {
  position: relative;
  pointer-events: none;
}

.ll-floating-triggers {
  position: fixed;
  top: 40px;
  right: 16px;
  z-index: var(--z-floating);
  display: flex;
  align-items: center;
  gap: 6px;
  pointer-events: auto;
}

.ll-capsule-btn {
  display: inline-flex;
  align-items: center;
  gap: 5px;
  height: 24px;
  padding: 0 9px;
  border: 1px solid var(--border-subtle);
  border-radius: var(--radius-md);
  background: var(--surface-chrome);
  color: var(--text-primary);
  font-size: 11px;
  cursor: pointer;
  box-shadow: var(--elevation-floating);
}

.ll-capsule-btn.is-active,
.ll-capsule-btn.is-accent {
  border-color: var(--color-accent);
  color: var(--color-accent-text);
  background: var(--color-accent-soft);
}

.ll-dot {
  width: 6px;
  height: 6px;
  border-radius: 50%;
  background: var(--color-accent);
}

.ll-workbench {
  position: fixed;
  right: 16px;
  bottom: 36px;
  width: min(640px, calc(100vw - 32px));
  max-height: 68vh;
  z-index: var(--z-floating);
  display: flex;
  flex-direction: column;
  background: var(--surface-chrome);
  border: 1px solid var(--border-subtle);
  border-radius: var(--radius-lg);
  box-shadow: var(--elevation-floating);
  color: var(--text-primary);
  font-size: 12px;
  pointer-events: auto;
  overflow: hidden;
}

.ll-wb-head {
  height: 36px;
  padding: 0 12px;
  border-bottom: 1px solid var(--border-subtle);
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 8px;
}

.ll-wb-title-row {
  display: flex;
  align-items: center;
  gap: 8px;
  flex-wrap: wrap;
}

.ll-icon-btn {
  width: 22px;
  height: 22px;
  border: none;
  border-radius: var(--radius-sm);
  background: transparent;
  color: var(--text-secondary);
  cursor: pointer;
  font-size: 15px;
}

.ll-wb-body {
  padding: 10px 12px;
  overflow-y: auto;
  display: flex;
  flex-direction: column;
  gap: 10px;
}

.live-card {
  border: 1px solid var(--border-subtle);
  border-left: 3px solid var(--color-accent);
  border-radius: var(--radius-md);
  background: var(--surface-editor);
  overflow: hidden;
}

.live-head {
  min-height: 28px;
  padding: 2px 10px;
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 8px;
  background: var(--surface-chrome);
  border-bottom: 1px solid var(--border-subtle);
  font-size: 11px;
}

.live-head-left,
.live-head-right {
  display: flex;
  align-items: center;
  gap: 6px;
  flex-wrap: wrap;
}

.live-body {
  padding: 8px 10px;
  overflow-x: auto;
}

.ll-pill-wrap {
  display: flex;
  flex-wrap: wrap;
  gap: 6px;
}

.metric-pill {
  display: inline-flex;
  align-items: center;
  gap: 4px;
  height: 21px;
  padding: 0 7px;
  border-radius: var(--radius-sm);
  background: var(--surface-chrome);
  border: 1px solid var(--border-subtle);
  font-size: 12px;
  font-variant-numeric: tabular-nums;
}

.metric-pill.is-warn {
  background: var(--color-warning-soft);
  border-color: var(--color-warning);
  color: var(--color-warning-text);
}

.metric-dot {
  width: 5px;
  height: 5px;
  border-radius: 50%;
  background: var(--color-accent);
}

.ll-mono {
  font-family: var(--font-family-mono);
}

.ll-badge {
  padding: 1px 5px;
  border-radius: var(--radius-sm);
  background: var(--surface-elevated);
  border: 1px solid var(--border-subtle);
  font-size: 10px;
}

.ll-badge.is-warn {
  background: var(--color-warning-soft);
  border-color: var(--color-warning);
  color: var(--color-warning-text);
}

.ll-mini-btn {
  height: 22px;
  padding: 0 7px;
  border: 1px solid var(--border-default);
  border-radius: var(--radius-sm);
  background: var(--surface-editor);
  color: var(--text-primary);
  font-size: 11px;
  cursor: pointer;
}

.ll-mini-btn.is-active,
.ll-mini-btn.is-accent {
  background: var(--color-accent-soft);
  border-color: var(--color-accent);
  color: var(--color-accent-text);
}

.ll-mini-btn.is-warn {
  background: var(--color-warning-soft);
  border-color: var(--color-warning);
  color: var(--color-warning-text);
}

.ll-mini-btn:disabled {
  opacity: 0.45;
  cursor: not-allowed;
}

.data-table {
  width: 100%;
  border-collapse: collapse;
  font-size: 12px;
  font-variant-numeric: tabular-nums;
}

.data-table th,
.data-table td {
  padding: 5px 8px;
  border-bottom: 1px solid var(--border-subtle);
  text-align: left;
}

.data-table th,
.data-table tfoot td {
  background: var(--surface-chrome);
  font-weight: 600;
}

.code-pre {
  font-family: var(--font-family-mono);
  font-size: 11.5px;
  line-height: 1.55;
}

.code-line {
  display: flex;
  gap: 10px;
  padding: 0 6px;
}

.code-ln {
  width: 24px;
  text-align: right;
  color: var(--text-tertiary);
  user-select: none;
  flex-shrink: 0;
}

.code-line.is-hl {
  background: var(--color-accent-soft);
  border-left: 2px solid var(--color-accent);
  padding-left: 4px;
}

.code-line.is-add {
  background: var(--color-success-soft);
}

.code-line.is-del {
  background: var(--color-danger-soft);
}

.ll-warn-line {
  padding: 6px 8px;
  border-radius: var(--radius-sm);
  background: var(--color-warning-soft);
  color: var(--color-warning-text);
  font-size: 11px;
}

.ll-http-result {
  margin-top: 8px;
  padding-top: 8px;
  border-top: 1px solid var(--border-subtle);
}

.ll-http-meta {
  display: flex;
  align-items: center;
  justify-content: space-between;
  margin-bottom: 6px;
}

.ll-pre-out {
  margin: 0;
  padding: 6px 8px;
  border-radius: var(--radius-sm);
  background: var(--surface-chrome);
  font-family: var(--font-family-mono);
  font-size: 11px;
  overflow: auto;
  max-height: 160px;
}

.ll-svg-host :deep(svg) {
  max-width: 100%;
  height: auto;
  display: block;
}

.ll-chunk-list {
  display: flex;
  flex-direction: column;
  gap: 4px;
}

.ll-chunk-item {
  display: flex;
  justify-content: space-between;
  padding: 4px 8px;
  border-radius: var(--radius-sm);
  background: var(--surface-chrome);
  font-size: 11px;
}

.ll-chunk-item.is-warn {
  background: var(--color-warning-soft);
  color: var(--color-warning-text);
}
</style>
