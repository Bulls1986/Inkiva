import type { BrowserWindow } from 'electron'
import { COMMANDS, type CommandManager, type CommandCallback } from './index'

const openQuickOpenDialog = (win: BrowserWindow | null | undefined): void => {
  if (win && win.webContents) {
    win.webContents.send('mt::execute-command-by-id', 'file.quick-open')
  }
}

const openCleanUnusedImagesDialog = (win: BrowserWindow | null | undefined): void => {
  if (win && win.webContents) {
    win.webContents.send('mt::execute-command-by-id', 'file.clean-unused-images')
  }
}

const openWorkspaceSwitcherDialog = (win: BrowserWindow | null | undefined): void => {
  if (win && win.webContents) {
    win.webContents.send('mt::execute-command-by-id', 'view.workspace-switcher')
  }
}

export const loadFileCommands = (commandManager: CommandManager): void => {
  commandManager.add(COMMANDS.FILE_QUICK_OPEN, openQuickOpenDialog as CommandCallback)
  commandManager.add(
    COMMANDS.FILE_CLEAN_UNUSED_IMAGES,
    openCleanUnusedImagesDialog as CommandCallback
  )
  commandManager.add(
    COMMANDS.VIEW_WORKSPACE_SWITCHER,
    openWorkspaceSwitcherDialog as CommandCallback
  )
}
