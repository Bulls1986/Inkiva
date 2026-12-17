import {
  Folder as FilesIcon,
  Search as SearchIcon,
  Memo as TocIcon,
  Setting as SettingIcon
} from '@element-plus/icons-vue'
import LinksHistoryIcon from '@/components/icons/LinksHistoryIcon.vue'
import TagsTasksIcon from '@/components/icons/TagsTasksIcon.vue'
import { t } from '@/i18n'

export interface SideBarIconEntry {
  id: string
  name: () => string
  shortName?: () => string
  icon: unknown
}

export const sideBarIcons: SideBarIconEntry[] = [
  {
    id: 'files',
    name: () => t('sideBar.icons.files'),
    icon: FilesIcon
  },
  {
    id: 'search',
    name: () => t('sideBar.icons.search'),
    icon: SearchIcon
  },
  {
    id: 'toc',
    name: () => t('sideBar.icons.toc'),
    icon: TocIcon
  },
  {
    id: 'document-intelligence',
    name: () => t('sideBar.icons.documentIntelligence'),
    shortName: () => t('sideBar.icons.documentIntelligenceShort'),
    icon: LinksHistoryIcon
  },
  {
    id: 'tags-tasks',
    name: () => t('sideBar.icons.tagsTasks'),
    shortName: () => t('sideBar.icons.tagsTasksShort'),
    icon: TagsTasksIcon
  }
]

export const sideBarBottomIcons: SideBarIconEntry[] = [
  {
    id: 'settings',
    name: () => t('sideBar.icons.settings'),
    icon: SettingIcon
  }
]
