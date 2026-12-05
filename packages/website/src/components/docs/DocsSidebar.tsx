'use client'

import Link from 'next/link'
import { useEffect, useRef, useState, useSyncExternalStore } from 'react'
import type { DocTab, DocTabId } from '@/lib/docs-nav'
import { DOC_TABS } from '@/lib/docs-nav'
import { DOWNLOAD } from '@/lib/downloads'
import { GitHubIcon } from '@/components/Icons'
import { useSidebar } from './sidebar-context'

const STORAGE_KEY = 'inkiva-doc-groups'
const EMPTY_COLLAPSED: Record<string, boolean> = {}
const groupListeners = new Set<() => void>()
let cachedRaw: string | null = null
let cachedCollapsed: Record<string, boolean> = EMPTY_COLLAPSED

function subscribeCollapsed(listener: () => void): () => void {
  groupListeners.add(listener)
  const onStorage = (event: StorageEvent) => {
    if (event.key === null || event.key === STORAGE_KEY) listener()
  }
  window.addEventListener('storage', onStorage)
  return () => {
    groupListeners.delete(listener)
    window.removeEventListener('storage', onStorage)
  }
}

function getCollapsedSnapshot(): Record<string, boolean> {
  try {
    const raw = localStorage.getItem(STORAGE_KEY)
    if (raw === cachedRaw) return cachedCollapsed
    cachedRaw = raw
    cachedCollapsed = raw ? (JSON.parse(raw) as Record<string, boolean>) : EMPTY_COLLAPSED
    return cachedCollapsed
  } catch {
    return EMPTY_COLLAPSED
  }
}

function getServerCollapsedSnapshot(): Record<string, boolean> {
  return EMPTY_COLLAPSED
}

type Props = {
  activeTab: DocTabId
  activeHref: string
}

export default function DocsSidebar({ activeTab, activeHref }: Props) {
  const tab = DOC_TABS.find((t) => t.id === activeTab) ?? DOC_TABS[0]
  const { open, setOpen } = useSidebar()
  const collapsed = useSyncExternalStore(
    subscribeCollapsed,
    getCollapsedSnapshot,
    getServerCollapsedSnapshot
  )

  function toggleGroup(key: string) {
    const current = getCollapsedSnapshot()
    const next = { ...current, [key]: !current[key] }
    try {
      const serialized = JSON.stringify(next)
      localStorage.setItem(STORAGE_KEY, serialized)
      cachedRaw = serialized
      cachedCollapsed = next
    } catch {
      /* ignore */
    }
    groupListeners.forEach((listener) => listener())
  }

  const alternateHref = activeTab === 'zh'
    ? activeHref.replace('/docs/zh-CN/', '/docs/')
    : activeTab === 'user'
      ? activeHref.replace('/docs/', '/docs/zh-CN/')
      : '/docs/zh-CN/introduction/'

  return (
    <aside className={'doc-side' + (open ? ' open' : '')}>
      <TabPane
        tab={tab}
        collapsed={collapsed}
        toggleGroup={toggleGroup}
        activeHref={activeHref}
        onNavigate={() => setOpen(false)}
      />
      <div className="side-foot">
        <Link href={alternateHref}>
          {activeTab === 'zh' ? 'English documentation' : '简体中文使用手册'}
        </Link>
        <a
          href={DOWNLOAD.repo + '/tree/develop/packages/website/content/docs'}
          target="_blank"
          rel="noopener noreferrer"
        >
          <GitHubIcon aria-hidden />
          {activeTab === 'zh' ? 'GitHub 文档源码' : 'Docs on GitHub'}
        </a>
        <a href={DOWNLOAD.issues} target="_blank" rel="noopener noreferrer">
          <svg
            viewBox="0 0 24 24"
            fill="none"
            stroke="currentColor"
            strokeWidth="2"
            strokeLinecap="round"
            strokeLinejoin="round"
            aria-hidden
          >
            <circle cx="12" cy="12" r="9" />
            <path d="M12 8v4M12 16h.01" />
          </svg>
          {activeTab === 'zh' ? '反馈问题' : 'Report an issue'}
        </a>
      </div>
    </aside>
  )
}

function TabPane({
  tab,
  collapsed,
  toggleGroup,
  activeHref,
  onNavigate
}: {
  tab: DocTab
  collapsed: Record<string, boolean>
  toggleGroup: (k: string) => void
  activeHref: string
  onNavigate: () => void
}) {
  return (
    <div className="tab-pane">
      {tab.groups.map((group) => {
        const key = `${tab.id}::${group.label}`
        const isCollapsed = !!collapsed[key]
        return (
          <SideGroup
            key={key}
            label={group.label}
            collapsed={isCollapsed}
            onToggle={() => toggleGroup(key)}
          >
            {group.pages.map((page) => {
              const href = '/docs/' + page.slug.join('/') + '/'
              const active = href === activeHref
              return (
                <Link
                  key={href}
                  href={href}
                  className={'side-link' + (active ? ' active' : '')}
                  onClick={onNavigate}
                >
                  {page.title}
                </Link>
              )
            })}
          </SideGroup>
        )
      })}
    </div>
  )
}

function SideGroup({
  label,
  collapsed,
  onToggle,
  children
}: {
  label: string
  collapsed: boolean
  onToggle: () => void
  children: React.ReactNode
}) {
  const listRef = useRef<HTMLDivElement | null>(null)
  const [maxHeight, setMaxHeight] = useState<string | undefined>(undefined)

  useEffect(() => {
    const el = listRef.current
    if (!el) return
    if (collapsed) {
      setMaxHeight(el.scrollHeight + 'px')
      requestAnimationFrame(() => setMaxHeight('0px'))
    } else {
      setMaxHeight(el.scrollHeight + 'px')
      const timer = window.setTimeout(() => setMaxHeight(undefined), 320)
      return () => window.clearTimeout(timer)
    }
  }, [collapsed])

  return (
    <div className={'side-group' + (collapsed ? ' collapsed' : '')}>
      <button type="button" className="side-label" onClick={onToggle}>
        {label}
        <svg
          className="chev"
          viewBox="0 0 24 24"
          fill="none"
          stroke="currentColor"
          strokeWidth="2.4"
          strokeLinecap="round"
          strokeLinejoin="round"
          aria-hidden
        >
          <path d="m6 9 6 6 6-6" />
        </svg>
      </button>
      <div
        className="side-list"
        ref={listRef}
        style={maxHeight !== undefined ? { maxHeight } : undefined}
      >
        {children}
      </div>
    </div>
  )
}
