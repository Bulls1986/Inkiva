export const SIDEBAR_STATE_CHANNELS = {
  load: 'mt::sidebar-state::load',
  save: 'mt::sidebar-state::save',
  saveSync: 'mt::sidebar-state::save-sync',
  clear: 'mt::sidebar-state::clear'
} as const

export interface SidebarWorkspaceStateEntry {
  favorites: string[]
  collapsedFolders: string[]
  expandedFolders: string[]
  updatedAt: number
}

export interface SidebarWorkspaceStateSaveInput {
  favorites: string[]
  collapsedFolders: string[]
  expandedFolders?: string[]
}
