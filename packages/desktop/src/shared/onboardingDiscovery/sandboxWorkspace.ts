import type {
  OnboardingLocale,
  SandboxSessionState,
  SandboxStageId,
  SandboxStageState,
  SandboxVirtualFile
} from '../types/onboardingDiscovery'

/**
 * Guaranteed zero disk write: all sandbox documents and stage state live
 * strictly in renderer/shared JS memory and never touch node:fs.
 */
export const SANDBOX_ZERO_DISK_WRITE_VERIFIED = true as const

interface StageTemplate {
  id: SandboxStageId
  engine: 1 | 2 | 3 | 4 | 5
  virtualPath: string
  titleZh: string
  titleEn: string
  fileTitleZh: string
  fileTitleEn: string
  instructionZh: string
  instructionEn: string
  actionHintZh: string
  actionHintEn: string
  contentZh: string
  contentEn: string
}

const SANDBOX_TEMPLATES: readonly StageTemplate[] = [
  {
    id: 'stage-1',
    engine: 1,
    virtualPath: 'virtual://sandbox/01-inline-review.md',
    titleZh: '1. 内联审阅 AI 改动',
    titleEn: '1. Inline Review AI Edits',
    fileTitleZh: '01-AI协同审阅示例.md',
    fileTitleEn: '01-ai-inline-review.md',
    instructionZh: '点击审阅条，接受或拒绝一段模拟 Agent 改写。',
    instructionEn: 'Click the review bar to accept or reject a simulated Agent hunk.',
    actionHintZh: '接受/拒绝 AI 改动块',
    actionHintEn: 'Accept/Reject AI hunk',
    contentZh: '# 项目提案\n\n> AI 建议修改：将缓存 TTL 从 60s 调整为 300s。\n\n<!-- inkiva:lock -->核心安全约束保持不变。<!-- /inkiva:lock -->\n',
    contentEn: '# Proposal\n\n> AI Suggestion: Increase cache TTL from 60s to 300s.\n\n<!-- inkiva:lock -->Core security constraint remains unchanged.<!-- /inkiva:lock -->\n'
  },
  {
    id: 'stage-2',
    engine: 2,
    virtualPath: 'virtual://sandbox/02-live-formula.md',
    titleZh: '2. 表格公式与实时图表',
    titleEn: '2. Live Table Formula & Chart',
    fileTitleZh: '02-表格公式示例.md',
    fileTitleEn: '02-live-formula.md',
    instructionZh: '把表格里的一项数值改大，观察总计公式与 SVG 图表联动刷新。',
    instructionEn: 'Increase a table number and watch formula totals + SVG chart update live.',
    actionHintZh: '触发 =SUM 公式重算',
    actionHintEn: 'Trigger =SUM recalculation',
    contentZh: '# 季度营收预测\n\n| 模块 | Q1 | Q2 |\n| --- | --- | --- |\n| 核心版 | 120 | 180 |\n| 合计 | =SUM(B2:B2) | =SUM(C2:C2) |\n',
    contentEn: '# Quarterly Forecast\n\n| Module | Q1 | Q2 |\n| --- | --- | --- |\n| Core | 120 | 180 |\n| Total | =SUM(B2:B2) | =SUM(C2:C2) |\n'
  },
  {
    id: 'stage-3',
    engine: 3,
    virtualPath: 'virtual://sandbox/03-filter-views.md',
    titleZh: '3. 万能过滤条秒切看板',
    titleEn: '3. Filter-to-View Kanban',
    fileTitleZh: '03-视图变形示例.md',
    fileTitleEn: '03-filter-to-view.md',
    instructionZh: '在过滤条右侧把示例笔记切换为看板并拖动一张卡片。',
    instructionEn: 'Switch from tree to Kanban via the filter bar and move a card.',
    actionHintZh: '树 -> 看板并移卡',
    actionHintEn: 'Switch to Kanban & move card',
    contentZh: '---\nstatus: todo\ntags: [sandbox, engine3]\n---\n\n# 沙盒看板示例卡片\n',
    contentEn: '---\nstatus: todo\ntags: [sandbox, engine3]\n---\n\n# Sandbox Kanban Card\n'
  },
  {
    id: 'stage-4',
    engine: 4,
    virtualPath: 'virtual://sandbox/04-outline-studio.md',
    titleZh: '4. 大纲重排与交付中心',
    titleEn: '4. Outline Studio Reorder',
    fileTitleZh: '04-大纲操纵台示例.md',
    fileTitleEn: '04-outline-studio.md',
    instructionZh: '在大纲区上下重排一节，或打开交付中心预览双栏效果。',
    instructionEn: 'Reorder a heading in Outline Studio or preview Delivery Center.',
    actionHintZh: '重排大纲章节',
    actionHintEn: 'Reorder outline section',
    contentZh: '# 第一章 背景\n\n概览段落。\n\n## 第二章 方案细节\n\n具体实现说明。\n',
    contentEn: '# Chapter 1 Context\n\nOverview paragraph.\n\n## Chapter 2 Details\n\nImplementation notes.\n'
  },
  {
    id: 'stage-5',
    engine: 5,
    virtualPath: 'virtual://sandbox/05-hygiene-gate.md',
    titleZh: '5. 安全闸一键脱敏',
    titleEn: '5. Preflight Secret Redaction',
    fileTitleZh: '05-出口洁癖安全闸.md',
    fileTitleEn: '05-hygiene-gate.md',
    instructionZh: '触发导出安全闸，对测试密钥样例执行一键脱敏。',
    instructionEn: 'Run the preflight safety gate to redact a mock secret key.',
    actionHintZh: '脱敏模拟密钥',
    actionHintEn: 'Redact mock secret',
    contentZh: '# 发布草稿\n\nMock Key: sk-sandbox-1234567890abcdef123456\n',
    contentEn: '# Release Draft\n\nMock Key: sk-sandbox-1234567890abcdef123456\n'
  }
]

function buildTemplateFiles(locale: OnboardingLocale): SandboxVirtualFile[] {
  return SANDBOX_TEMPLATES.map((tpl) => {
    const content = locale === 'zh-CN' ? tpl.contentZh : tpl.contentEn
    return {
      virtualPath: tpl.virtualPath,
      title: locale === 'zh-CN' ? tpl.fileTitleZh : tpl.fileTitleEn,
      content,
      initialContent: content,
      engine: tpl.engine,
      dirty: false
    }
  })
}

function buildTemplateStages(locale: OnboardingLocale): SandboxStageState[] {
  return SANDBOX_TEMPLATES.map((tpl) => ({
    id: tpl.id,
    engine: tpl.engine,
    title: locale === 'zh-CN' ? tpl.titleZh : tpl.titleEn,
    instruction: locale === 'zh-CN' ? tpl.instructionZh : tpl.instructionEn,
    targetVirtualPath: tpl.virtualPath,
    actionHint: locale === 'zh-CN' ? tpl.actionHintZh : tpl.actionHintEn,
    completed: false,
    completedAtMs: null
  }))
}

export function createSandboxSession(
  locale: OnboardingLocale = 'zh-CN',
  sessionId = 'sandbox-default'
): SandboxSessionState {
  const normalizedLocale: OnboardingLocale = locale === 'en' ? 'en' : 'zh-CN'
  return {
    sessionId,
    locale: normalizedLocale,
    active: true,
    zeroDiskWriteVerified: SANDBOX_ZERO_DISK_WRITE_VERIFIED,
    files: buildTemplateFiles(normalizedLocale),
    stages: buildTemplateStages(normalizedLocale),
    completedCount: 0,
    allCompleted: false,
    activeStageId: 'stage-1'
  }
}

export function updateSandboxVirtualFile(
  session: SandboxSessionState,
  virtualPath: string,
  nextContent: string
): SandboxSessionState {
  if (!session.active) return session
  const files = session.files.map((file) =>
    file.virtualPath === virtualPath
      ? {
        ...file,
        content: nextContent,
        dirty: nextContent !== file.initialContent
      }
      : { ...file }
  )
  return {
    ...session,
    files
  }
}

export function completeSandboxStage(
  session: SandboxSessionState,
  stageId: SandboxStageId,
  nowMs = Date.now()
): SandboxSessionState {
  if (!session.active) return session
  const stages = session.stages.map((stage) =>
    stage.id === stageId
      ? {
        ...stage,
        completed: true,
        completedAtMs: stage.completedAtMs ?? nowMs
      }
      : { ...stage }
  )
  const completedCount = stages.filter((s) => s.completed).length
  const nextIncomplete = stages.find((s) => !s.completed)
  return {
    ...session,
    stages,
    completedCount,
    allCompleted: completedCount === stages.length,
    activeStageId: nextIncomplete?.id ?? stageId
  }
}

export function resetSandboxStage(
  session: SandboxSessionState,
  stageId: SandboxStageId
): SandboxSessionState {
  if (!session.active) return session
  const targetTemplate = SANDBOX_TEMPLATES.find((t) => t.id === stageId)
  const stages = session.stages.map((stage) =>
    stage.id === stageId
      ? {
        ...stage,
        completed: false,
        completedAtMs: null
      }
      : { ...stage }
  )
  const files = session.files.map((file) =>
    targetTemplate && file.virtualPath === targetTemplate.virtualPath
      ? {
        ...file,
        content: file.initialContent,
        dirty: false
      }
      : { ...file }
  )
  const completedCount = stages.filter((s) => s.completed).length
  return {
    ...session,
    files,
    stages,
    completedCount,
    allCompleted: false,
    activeStageId: stageId
  }
}

export function resetSandboxSession(session: SandboxSessionState): SandboxSessionState {
  return createSandboxSession(session.locale, session.sessionId)
}

export function exitSandboxSession(session: SandboxSessionState): SandboxSessionState {
  return {
    ...session,
    active: false,
    files: [],
    stages: [],
    completedCount: 0,
    allCompleted: false
  }
}
