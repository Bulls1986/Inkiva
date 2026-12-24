import { normalizeApplicationTheme, type ApplicationAppearance } from 'common/theme'

export type { ApplicationAppearance }

export interface MermaidThemeVariables {
  readonly darkMode: boolean
  readonly background: string
  readonly mainBkg: string
  readonly primaryColor: string
  readonly primaryBorderColor: string
  readonly primaryTextColor: string
  readonly secondaryColor: string
  readonly secondaryTextColor: string
  readonly tertiaryColor: string
  readonly tertiaryBorderColor: string
  readonly tertiaryTextColor: string
  readonly textColor: string
  readonly lineColor: string
  readonly edgeLabelBackground: string
  readonly actorBkg: string
  readonly actorBorder: string
  readonly actorTextColor: string
  readonly actorLineColor: string
  readonly signalColor: string
  readonly signalTextColor: string
  readonly noteBkgColor: string
  readonly noteBorderColor: string
  readonly noteTextColor: string
  readonly clusterBkg: string
  readonly clusterBorder: string
  readonly gridColor: string
  readonly taskBkgColor: string
  readonly taskBorderColor: string
  readonly taskTextColor: string
  readonly taskTextOutsideColor: string
  readonly activeTaskBkgColor: string
  readonly activeTaskTextColor: string
  readonly doneTaskBkgColor: string
  readonly doneTaskBorderColor: string
  readonly doneTaskTextColor: string
  readonly critBkgColor: string
  readonly critBorderColor: string
}

export interface MermaidThemeConfig {
  readonly theme: 'base'
  readonly darkMode: boolean
  readonly securityLevel: 'strict'
  readonly htmlLabels: false
  readonly flowchart: { readonly htmlLabels: false }
  readonly themeVariables: MermaidThemeVariables
}

/**
 * Pre-mixed solid hex palettes derived from `design-tokens.css`.
 * Mermaid runs color calculations internally, so CSS variables (`var(--*)`)
 * and translucent `rgb(... / a%)` values are intentionally forbidden here.
 */
const MERMAID_THEME_VARIABLES: Readonly<Record<ApplicationAppearance, MermaidThemeVariables>> = {
  light: {
    darkMode: false,
    background: '#FFFFFF',
    edgeLabelBackground: '#FFFFFF',
    mainBkg: '#F4F6F8',
    secondaryColor: '#F4F6F8',
    primaryColor: '#EEF4FD',
    actorBkg: '#EEF4FD',
    primaryBorderColor: '#0B63E5',
    actorBorder: '#0B63E5',
    primaryTextColor: '#1F2329',
    secondaryTextColor: '#1F2329',
    textColor: '#1F2329',
    actorTextColor: '#1F2329',
    signalTextColor: '#1F2329',
    taskTextOutsideColor: '#1F2329',
    tertiaryColor: '#F7F8FA',
    clusterBkg: '#F7F8FA',
    tertiaryBorderColor: '#DADDE3',
    clusterBorder: '#DADDE3',
    gridColor: '#DADDE3',
    tertiaryTextColor: '#59636E',
    lineColor: '#59636E',
    signalColor: '#59636E',
    actorLineColor: '#59636E',
    noteBkgColor: '#FDF6EB',
    noteBorderColor: '#B7791F',
    noteTextColor: '#1F2329',
    taskBkgColor: '#0B63E5',
    taskBorderColor: '#084DB5',
    taskTextColor: '#FFFFFF',
    activeTaskBkgColor: '#22588F',
    activeTaskTextColor: '#FFFFFF',
    doneTaskBkgColor: '#EBF5F0',
    doneTaskBorderColor: '#1F9D62',
    doneTaskTextColor: '#16794B',
    critBkgColor: '#B91C1C',
    critBorderColor: '#991B1B'
  },
  dark: {
    darkMode: true,
    background: '#1B1D21',
    edgeLabelBackground: '#1B1D21',
    mainBkg: '#25282E',
    secondaryColor: '#25282E',
    primaryColor: '#212E42',
    actorBkg: '#212E42',
    primaryBorderColor: '#4C9AFF',
    actorBorder: '#4C9AFF',
    primaryTextColor: '#E8EBF0',
    secondaryTextColor: '#E8EBF0',
    textColor: '#E8EBF0',
    actorTextColor: '#E8EBF0',
    signalTextColor: '#E8EBF0',
    taskTextOutsideColor: '#E8EBF0',
    tertiaryColor: '#202328',
    clusterBkg: '#202328',
    tertiaryBorderColor: '#363A42',
    clusterBorder: '#363A42',
    gridColor: '#363A42',
    tertiaryTextColor: '#AEB6C2',
    lineColor: '#AEB6C2',
    signalColor: '#AEB6C2',
    actorLineColor: '#AEB6C2',
    noteBkgColor: '#322A1E',
    noteBorderColor: '#FBBF24',
    noteTextColor: '#E8EBF0',
    taskBkgColor: '#2563EB',
    taskBorderColor: '#4C9AFF',
    taskTextColor: '#FFFFFF',
    activeTaskBkgColor: '#1D4ED8',
    activeTaskTextColor: '#FFFFFF',
    doneTaskBkgColor: '#1E3129',
    doneTaskBorderColor: '#4ADE80',
    doneTaskTextColor: '#4ADE80',
    critBkgColor: '#B91C1C',
    critBorderColor: '#F87171'
  },
  paper: {
    darkMode: false,
    background: '#F8F8F6',
    edgeLabelBackground: '#F8F8F6',
    mainBkg: '#EFEFE9',
    secondaryColor: '#EFEFE9',
    primaryColor: '#EAEFF5',
    actorBkg: '#EAEFF5',
    primaryBorderColor: '#0B63E5',
    actorBorder: '#0B63E5',
    primaryTextColor: '#303236',
    secondaryTextColor: '#303236',
    textColor: '#303236',
    actorTextColor: '#303236',
    signalTextColor: '#303236',
    taskTextOutsideColor: '#303236',
    tertiaryColor: '#F1F2F0',
    clusterBkg: '#F1F2F0',
    tertiaryBorderColor: '#D3D6D2',
    clusterBorder: '#D3D6D2',
    gridColor: '#D3D6D2',
    tertiaryTextColor: '#666A70',
    lineColor: '#666A70',
    signalColor: '#666A70',
    actorLineColor: '#666A70',
    noteBkgColor: '#F5EFE2',
    noteBorderColor: '#B7791F',
    noteTextColor: '#303236',
    taskBkgColor: '#0B63E5',
    taskBorderColor: '#084DB5',
    taskTextColor: '#FFFFFF',
    activeTaskBkgColor: '#22588F',
    activeTaskTextColor: '#FFFFFF',
    doneTaskBkgColor: '#E6F2EB',
    doneTaskBorderColor: '#167A4B',
    doneTaskTextColor: '#136D43',
    critBkgColor: '#B83232',
    critBorderColor: '#B91C1C'
  }
}

export function buildMermaidThemeConfig(appearance: ApplicationAppearance): MermaidThemeConfig {
  const normalized = normalizeApplicationTheme(appearance)
  const themeVariables = MERMAID_THEME_VARIABLES[normalized]
  return {
    theme: 'base',
    darkMode: normalized === 'dark',
    securityLevel: 'strict',
    htmlLabels: false,
    flowchart: { htmlLabels: false },
    themeVariables: { ...themeVariables }
  }
}

/**
 * Shared serial queue so editor live renders, NodeView renders, and export
 * renders never race on Mermaid's global singleton `initialize()` state.
 */
let sharedMermaidRenderQueue: Promise<unknown> = Promise.resolve()

export function enqueueMermaidRender<T>(task: () => Promise<T>): Promise<T> {
  const next = sharedMermaidRenderQueue.then(task, task)
  sharedMermaidRenderQueue = next.catch(() => {})
  return next
}

export function cleanupMermaidTempNodes(id: string): void {
  if (typeof document === 'undefined') return
  for (const nodeId of [id, `d${id}`, `i${id}`]) {
    document.getElementById(nodeId)?.remove()
  }
}

export interface RenderMermaidSerializedOptions {
  readonly id: string
  readonly appearance: ApplicationAppearance
  readonly layout?: 'dagre'
}

export async function renderMermaidSerialized(
  code: string,
  options: RenderMermaidSerializedOptions
): Promise<string> {
  return enqueueMermaidRender(async() => {
    const mod = await import('mermaid')
    const mermaid = (
      mod as {
        default?: {
          initialize?: (cfg: Record<string, unknown>) => void
          render: (id: string, src: string) => Promise<{ svg: string }>
        }
        initialize?: (cfg: Record<string, unknown>) => void
        render?: (id: string, src: string) => Promise<{ svg: string }>
      }
    ).default ?? (mod as unknown as {
      initialize?: (cfg: Record<string, unknown>) => void
      render?: (id: string, src: string) => Promise<{ svg: string }>
    })
    if (!mermaid || typeof mermaid.render !== 'function') return ''
    const themeConfig = buildMermaidThemeConfig(options.appearance)
    mermaid.initialize?.({
      startOnLoad: false,
      ...themeConfig,
      ...(options.layout ? { layout: options.layout } : {})
    })
    try {
      const res = await mermaid.render(options.id, code)
      return res?.svg ?? ''
    } finally {
      cleanupMermaidTempNodes(options.id)
    }
  })
}
