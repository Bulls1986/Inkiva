import bus from '../../bus'

type MenuItemArg = unknown
type BrowserWindowArg = unknown

export const newFile = (_menuItem?: MenuItemArg, _browserWindow?: BrowserWindowArg): void => {
  bus.emit('SIDEBAR::new', 'file')
}

export const newDirectory = (_menuItem?: MenuItemArg, _browserWindow?: BrowserWindowArg): void => {
  bus.emit('SIDEBAR::new', 'directory')
}

export const copy = (_menuItem?: MenuItemArg, _browserWindow?: BrowserWindowArg): void => {
  bus.emit('SIDEBAR::copy-cut', 'copy')
}

export const cut = (_menuItem?: MenuItemArg, _browserWindow?: BrowserWindowArg): void => {
  bus.emit('SIDEBAR::copy-cut', 'cut')
}

export const paste = (_menuItem?: MenuItemArg, _browserWindow?: BrowserWindowArg): void => {
  bus.emit('SIDEBAR::paste')
}

export const rename = (_menuItem?: MenuItemArg, _browserWindow?: BrowserWindowArg): void => {
  bus.emit('SIDEBAR::rename')
}

export const remove = (_menuItem?: MenuItemArg, _browserWindow?: BrowserWindowArg): void => {
  bus.emit('SIDEBAR::remove')
}

export const showInFolder = (_menuItem?: MenuItemArg, _browserWindow?: BrowserWindowArg): void => {
  bus.emit('SIDEBAR::show-in-folder')
}

export const toggleFavorite = (_menuItem?: MenuItemArg, _browserWindow?: BrowserWindowArg): void => {
  bus.emit('SIDEBAR::toggle-favorite')
}

export const toggleHiddenFiles = (_menuItem?: MenuItemArg, _browserWindow?: BrowserWindowArg): void => {
  bus.emit('SIDEBAR::toggle-hidden-files')
}

export const compareWithFile = (_menuItem?: MenuItemArg, _browserWindow?: BrowserWindowArg): void => {
  bus.emit('SIDEBAR::compare-with-file')
}

export const bookExport = (_menuItem?: MenuItemArg, _browserWindow?: BrowserWindowArg): void => {
  bus.emit('SIDEBAR::book-export')
}
