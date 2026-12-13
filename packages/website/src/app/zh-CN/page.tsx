import type { Metadata } from 'next'
import QuietHomePage from '@/components/QuietHomePage'
import { createPageMetadata, LANGUAGE_ALTERNATES } from '@/lib/seo'

const TITLE = 'Inkiva（墨映）— 免费开源所见即所得 Markdown 编辑器'
const DESCRIPTION =
  'Windows 与 macOS 免费开源 Markdown 编辑器（GPL-3.0）：所见+源码可编辑真双栏、Typora 主题导入、--- 幻灯片演示、本地历史 Diff、JSON/YAML 快开与纯本地 CLI/MCP，文件零锁定。'

export const metadata: Metadata = {
  ...createPageMetadata({
    title: TITLE,
    description: DESCRIPTION,
    path: '/zh-CN/',
    locale: 'zh_CN',
    languages: LANGUAGE_ALTERNATES,
    openGraphTitle: TITLE,
    absoluteTitle: true
  })
}

export default function ChineseHome() {
  return <QuietHomePage locale="zh-CN" />
}
