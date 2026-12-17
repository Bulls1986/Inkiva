import type { CitationLibrarySnapshot } from '@shared/citation/types'

export interface CitationLoadRequest {
  markdown: string
  documentPath?: string | null
  globalBibPath?: string | null
  globalCslPath?: string | null
}

export interface CitationPickFileRequest {
  kind: 'bib' | 'csl'
}

export interface CitationOpenDoiRequest {
  doi: string
}

export const CITATION_CHANNELS = {
  loadLibrary: 'mt::citation::load-library',
  unwatch: 'mt::citation::unwatch',
  pickFile: 'mt::citation::pick-file',
  openDoi: 'mt::citation::open-doi',
  libraryUpdated: 'mt::citation::library-updated'
} as const

export type { CitationLibrarySnapshot }
