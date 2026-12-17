import { app, type BrowserWindow, type MenuItemConstructorOptions } from 'electron'
import * as actions from '../actions/file'
import { userSetting } from '../actions/inkiva'
import { isOsx } from '../../config'
import { t } from '../../i18n'
import type Keybindings from '../../keyboard/shortcutHandler'
import type Preference from '../../preferences'

export default function(
  keybindings: Keybindings,
  userPreference: Preference,
  recentlyUsedFiles: string[]
): MenuItemConstructorOptions {
  const { autoSave } = userPreference.getAll() as { autoSave?: boolean }
  const submenu: MenuItemConstructorOptions[] = [
    {
      label: t('menu.file.newTab'),
      accelerator: keybindings.getAccelerator('file.new-tab') ?? undefined,
      click(_menuItem, browserWindow) {
        actions.newBlankTab(browserWindow as BrowserWindow | undefined)
      }
    },
    {
      label: t('menu.file.newFromTemplate'),
      click(_menuItem, browserWindow) {
        actions.newFromTemplate(browserWindow as BrowserWindow | undefined)
      }
    },
    {
      label: t('menu.file.newWindow'),
      accelerator: keybindings.getAccelerator('file.new-window') ?? undefined,
      click() {
        actions.newEditorWindow()
      }
    },
    {
      type: 'separator'
    },
    {
      label: t('menu.file.openFile'),
      accelerator: keybindings.getAccelerator('file.open-file') ?? undefined,
      click(_menuItem, browserWindow) {
        actions.openFile((browserWindow as BrowserWindow | undefined) ?? null)
      }
    },
    {
      label: t('menu.file.openFolder'),
      accelerator: keybindings.getAccelerator('file.open-folder') ?? undefined,
      click(_menuItem, browserWindow) {
        actions.openFolder((browserWindow as BrowserWindow | undefined) ?? null)
      }
    }
  ]

  const fileMenu: MenuItemConstructorOptions = {
    id: 'fileMenu',
    label: t('menu.file.file'),
    submenu
  }

  if (!isOsx) {
    const recentlyUsedSubmenu: MenuItemConstructorOptions[] = []
    const recentlyUsedMenu: MenuItemConstructorOptions = {
      label: t('menu.file.openRecent'),
      submenu: recentlyUsedSubmenu
    }

    for (const item of recentlyUsedFiles) {
      recentlyUsedSubmenu.push({
        label: item,
        click(menuItem, browserWindow) {
          if (browserWindow) {
            actions.openFileOrFolder(browserWindow as BrowserWindow, menuItem.label)
          }
        }
      })
    }

    recentlyUsedSubmenu.push(
      {
        type: 'separator',
        visible: recentlyUsedFiles.length > 0
      },
      {
        label: t('menu.file.clearRecentlyUsed'),
        enabled: recentlyUsedFiles.length > 0,
        click() {
          actions.clearRecentlyUsed()
        }
      }
    )
    submenu.push(recentlyUsedMenu)
  } else {
    submenu.push({
      // Electron accepts these MenuItem roles. The types stub camelCase
      // ('recentDocuments' / 'clearRecentDocuments') in recent versions; the JS
      // original used lowercase. Cast to satisfy strict role typing while
      // preserving the original runtime string.
      role: 'recentdocuments' as unknown as MenuItemConstructorOptions['role'],
      submenu: [
        {
          role: 'clearrecentdocuments' as unknown as MenuItemConstructorOptions['role']
        }
      ]
    })
  }

  submenu.push({
    label: t('menu.file.recoveryContents'),
    click(_menuItem, browserWindow) {
      actions.openRecoveryCenter(browserWindow as BrowserWindow | undefined)
    }
  }, {
    label: t('menu.file.localHistory'),
    click(_menuItem, browserWindow) {
      actions.openLocalHistory(browserWindow as BrowserWindow | undefined)
    }
  }, {
    id: 'cleanUnusedImagesMenuItem',
    label: t('menu.file.cleanUnusedImages'),
    click(_menuItem, browserWindow) {
      actions.openOrphanImageCleaner(browserWindow as BrowserWindow | undefined)
    }
  })

  submenu.push(
    {
      type: 'separator'
    },
    {
      label: t('menu.file.save'),
      accelerator: keybindings.getAccelerator('file.save') ?? undefined,
      click(_menuItem, browserWindow) {
        actions.save(browserWindow as BrowserWindow | undefined)
      }
    },
    {
      label: t('menu.file.saveAs'),
      accelerator: keybindings.getAccelerator('file.save-as') ?? undefined,
      click(_menuItem, browserWindow) {
        actions.saveAs(browserWindow as BrowserWindow | undefined)
      }
    },
    {
      id: 'reloadFromDiskMenuItem',
      label: t('menu.file.reloadFromDisk'),
      accelerator: keybindings.getAccelerator('file.reload-from-disk') ?? undefined,
      click(_menuItem, browserWindow) {
        actions.reloadFromDisk(browserWindow as BrowserWindow | undefined)
      }
    },
    {
      label: t('menu.file.autoSave'),
      type: 'checkbox',
      checked: !!autoSave,
      id: 'autoSaveMenuItem',
      click(menuItem, browserWindow) {
        actions.autoSave(menuItem, browserWindow as BrowserWindow | undefined)
      }
    },
    {
      type: 'separator'
    },
    {
      id: 'encryptDocumentMenuItem',
      label: t('menu.file.encryptDocument'),
      visible: true,
      click(_menuItem, browserWindow) {
        actions.encryptDocument(browserWindow as BrowserWindow | undefined)
      }
    },
    {
      id: 'lockDocumentMenuItem',
      label: t('menu.file.lockDocument'),
      visible: false,
      click(_menuItem, browserWindow) {
        actions.lockDocument(browserWindow as BrowserWindow | undefined)
      }
    },
    {
      id: 'changePasswordMenuItem',
      label: t('menu.file.changePassword'),
      visible: false,
      click(_menuItem, browserWindow) {
        actions.changeDocumentPassword(browserWindow as BrowserWindow | undefined)
      }
    },
    {
      id: 'removeEncryptionMenuItem',
      label: t('menu.file.removeEncryption'),
      visible: false,
      click(_menuItem, browserWindow) {
        actions.removeDocumentEncryption(browserWindow as BrowserWindow | undefined)
      }
    },
    {
      type: 'separator'
    },
    {
      label: t('menu.file.moveTo'),
      accelerator: keybindings.getAccelerator('file.move-file') ?? undefined,
      click(_menuItem, browserWindow) {
        actions.moveTo(browserWindow as BrowserWindow | undefined)
      }
    },
    {
      label: t('menu.file.rename'),
      accelerator: keybindings.getAccelerator('file.rename-file') ?? undefined,
      click(_menuItem, browserWindow) {
        actions.rename(browserWindow as BrowserWindow | undefined)
      }
    },
    {
      type: 'separator'
    },
    {
      label: t('menu.file.import'),
      click(_menuItem, browserWindow) {
        actions.importFile((browserWindow as BrowserWindow | undefined) ?? null)
      }
    },
    {
      id: 'importTextBundleMenuItem',
      label: t('menu.file.importTextBundle'),
      click(_menuItem, browserWindow) {
        void actions.importTextBundle((browserWindow as BrowserWindow | undefined) ?? null)
      }
    },
    {
      id: 'clipWebPageMenuItem',
      label: t('menu.file.clipWebPage'),
      click(_menuItem, browserWindow) {
        actions.openWebClipper(browserWindow as BrowserWindow | undefined)
      }
    },
    {
      label: t('menu.file.export'),
      submenu: [
        {
          label: t('menu.file.exportHtml'),
          click(_menuItem, browserWindow) {
            actions.exportFile(browserWindow as BrowserWindow | undefined, 'styledHtml')
          }
        },
        {
          label: t('menu.file.exportPdf'),
          accelerator: keybindings.getAccelerator('file.export-file.pdf') ?? undefined,
          click(_menuItem, browserWindow) {
            actions.exportFile(browserWindow as BrowserWindow | undefined, 'pdf')
          }
        },
        {
          id: 'exportTypstPdfMenuItem',
          label: t('menu.file.exportTypstPdf'),
          click(_menuItem, browserWindow) {
            actions.exportFile(browserWindow as BrowserWindow | undefined, 'typstPdf')
          }
        },
        {
          label: t('menu.file.exportLongPng'),
          click(_menuItem, browserWindow) {
            actions.exportFile(browserWindow as BrowserWindow | undefined, 'longPng')
          }
        },
        {
          id: 'quickExportPdfMenuItem',
          label: t('menu.file.quickExportPdf'),
          click(_menuItem, browserWindow) {
            actions.quickExportPdf(browserWindow as BrowserWindow | undefined)
          }
        },
        {
          id: 'batchExportMenuItem',
          label: t('menu.file.batchExport'),
          click(_menuItem, browserWindow) {
            actions.openBatchExport(browserWindow as BrowserWindow | undefined)
          }
        },
        {
          id: 'bookExportMenuItem',
          label: t('menu.file.bookExport'),
          click(_menuItem, browserWindow) {
            actions.openBookExport(browserWindow as BrowserWindow | undefined)
          }
        },
        {
          type: 'separator'
        },
        {
          id: 'exportDocxMenuItem',
          label: t('menu.file.exportDocx'),
          click(_menuItem, browserWindow) {
            actions.exportFile(browserWindow as BrowserWindow | undefined, 'docx')
          }
        },
        {
          id: 'exportOdtMenuItem',
          label: t('menu.file.exportOdt'),
          click(_menuItem, browserWindow) {
            actions.exportFile(browserWindow as BrowserWindow | undefined, 'odt')
          }
        },
        {
          id: 'exportPortableZipMenuItem',
          label: t('menu.file.exportPortableZip'),
          click(_menuItem, browserWindow) {
            actions.exportFile(browserWindow as BrowserWindow | undefined, 'portableZip')
          }
        },
        {
          id: 'exportTextBundleMenuItem',
          label: t('menu.file.exportTextBundle'),
          click(_menuItem, browserWindow) {
            actions.exportFile(browserWindow as BrowserWindow | undefined, 'textbundle')
          }
        },
        {
          id: 'exportTextPackMenuItem',
          label: t('menu.file.exportTextPack'),
          click(_menuItem, browserWindow) {
            actions.exportFile(browserWindow as BrowserWindow | undefined, 'textpack')
          }
        },
        {
          type: 'separator'
        },
        {
          id: 'preflightCheckMenuItem',
          label: t('menu.file.preflightCheck'),
          click(_menuItem, browserWindow) {
            actions.openPreflightCheck(browserWindow as BrowserWindow | undefined)
          }
        },
        {
          id: 'publishCopyMenuItem',
          label: t('menu.file.publishCopyHub'),
          click(_menuItem, browserWindow) {
            actions.openPublishCopy(browserWindow as BrowserWindow | undefined)
          }
        },
        {
          id: 'exportAgainMenuItem',
          label: t('menu.file.exportAgain'),
          click(_menuItem, browserWindow) {
            actions.exportFileAgain(browserWindow as BrowserWindow | undefined)
          }
        }
      ]
    },
    {
      label: t('menu.file.print'),
      accelerator: keybindings.getAccelerator('file.print') ?? undefined,
      click(_menuItem, browserWindow) {
        actions.printDocument(browserWindow as BrowserWindow | undefined)
      }
    },
    {
      type: 'separator',
      visible: !isOsx
    },
    {
      label: t('menu.file.preferences'),
      accelerator: keybindings.getAccelerator('file.preferences') ?? undefined,
      visible: !isOsx,
      click() {
        userSetting()
      }
    },
    {
      type: 'separator'
    },
    {
      label: t('menu.file.closeTab'),
      accelerator: keybindings.getAccelerator('file.close-tab') ?? undefined,
      click(_menuItem, browserWindow) {
        actions.closeTab(browserWindow as BrowserWindow | undefined)
      }
    },
    {
      id: 'reopenClosedTabMenuItem',
      label: t('menu.file.reopenClosedTab'),
      accelerator: keybindings.getAccelerator('file.reopen-closed-tab') ?? undefined,
      enabled: false,
      click(_menuItem, browserWindow) {
        actions.reopenClosedTab(browserWindow as BrowserWindow | undefined)
      }
    },
    {
      label: t('menu.file.closeWindow'),
      accelerator: keybindings.getAccelerator('file.close-window') ?? undefined,
      click(_menuItem, browserWindow) {
        actions.closeWindow(browserWindow as BrowserWindow | undefined)
      }
    },
    {
      type: 'separator',
      visible: !isOsx
    },
    {
      label: t('menu.file.quit'),
      accelerator: keybindings.getAccelerator('file.quit') ?? undefined,
      visible: !isOsx,
      click: app.quit
    }
  )
  return fileMenu
}
