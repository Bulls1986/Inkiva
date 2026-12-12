export const VIEW_STATE_CHANNELS = {
  get: 'mt::view-state::get',
  save: 'mt::view-state::save'
} as const

export interface ViewStateRecord {
  scrollTop: number
  anchorHeadingSlug?: string
  line: number
  column: number
  contentSha256: string
  updatedAt: number
}

export interface ViewStateSaveInput {
  scrollTop: number
  anchorHeadingSlug?: string
  line: number
  column: number
  contentSha256: string
}

export interface ViewStateLoadContext {
  currentContentSha256?: string
  maxLine?: number
  maxScrollTop?: number
}
