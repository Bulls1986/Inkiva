import { type MenuItemConstructorOptions } from 'electron'
import edit from './edit'
import prefEdit from './prefEdit'
import file from './file'
import help from './help'
import inkiva from './inkiva'
import view from './view'
import window from './window'
import paragraph from './paragraph'
import format from './format'
import theme from './theme'
import type Keybindings from '../../keyboard/shortcutHandler'
import type Preference from '../../preferences'
import type { UpdateStatus } from '../../update/types'

export { createDockMenu, buildDockMenuTemplate } from './dock'

/**
 * Create the setting window menu.
 *
 * @param keybindings The keybindings instance
 */
export const configSettingMenu = (
  keybindings: Keybindings,
  updateStatus: UpdateStatus | null = null
): MenuItemConstructorOptions[] => {
  return [
    ...(process.platform === 'darwin' ? [inkiva(keybindings)] : []),
    prefEdit(keybindings),
    help(updateStatus)
  ]
}

/**
 * Create the application menu for the editor window.
 *
 * @param keybindings The keybindings instance.
 * @param preferences The preference instance.
 * @param recentlyUsedFiles The recently used files.
 * @param updateStatus Current auto-update status for dynamic help menu label.
 */
export default function(
  keybindings: Keybindings,
  preferences: Preference,
  recentlyUsedFiles: string[] = [],
  updateStatus: UpdateStatus | null = null
): MenuItemConstructorOptions[] {
  return [
    ...(process.platform === 'darwin' ? [inkiva(keybindings)] : []),
    file(keybindings, preferences, recentlyUsedFiles),
    edit(keybindings),
    paragraph(keybindings),
    format(keybindings),
    view(keybindings),
    theme(preferences),
    window(keybindings),
    help(updateStatus)
  ]
}
