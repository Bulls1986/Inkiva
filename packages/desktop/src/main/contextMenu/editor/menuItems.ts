// NOTE: This are mutable fields that may change at runtime.

import { type BrowserWindow, type MenuItemConstructorOptions } from 'electron'
import type { TextTransformKind } from '../../../shared/types/snippets'
import type { RichTextCopyPlatform } from '../../../shared/types/publishCopy'
import { t } from '../../i18n'

// Use function form to avoid calling the translation function during module load
export const getCUT = (): MenuItemConstructorOptions => ({
  label: t('contextMenu.cut'),
  id: 'cutMenuItem',
  role: 'cut'
})

export const getCOPY = (): MenuItemConstructorOptions => ({
  label: t('contextMenu.copy'),
  id: 'copyMenuItem',
  role: 'copy'
})

export const getPASTE = (): MenuItemConstructorOptions => ({
  label: t('contextMenu.paste'),
  id: 'pasteMenuItem',
  role: 'paste'
})

export const getCopyAsPlainText = (): MenuItemConstructorOptions => ({
  label: t('contextMenu.copyAsPlainText'),
  id: 'copyAsPlainTextMenuItem',
  click(_menuItem, targetWindow) {
    if (targetWindow) {
      ;(targetWindow as BrowserWindow).webContents.send('mt::cm-copy-as-plain-text')
    }
  }
})

export const getCopyAsRich = (): MenuItemConstructorOptions => ({
  label: t('contextMenu.copyAsRich'),
  id: 'copyAsRichMenuItem',
  click(_menuItem, targetWindow) {
    if (targetWindow) {
      ;(targetWindow as BrowserWindow).webContents.send('mt::cm-copy-as-rich')
    }
  }
})

export const getCopyAsHtml = (): MenuItemConstructorOptions => ({
  label: t('contextMenu.copyAsHtml'),
  id: 'copyAsHtmlMenuItem',
  click(_menuItem, targetWindow) {
    if (targetWindow) {
      ;(targetWindow as BrowserWindow).webContents.send('mt::cm-copy-as-html')
    }
  }
})

export const getCopyAsMarkdown = (): MenuItemConstructorOptions => ({
  label: t('contextMenu.copyAsMarkdown'),
  id: 'copyAsMarkdownMenuItem',
  click(_menuItem, targetWindow) {
    if (targetWindow) {
      ;(targetWindow as BrowserWindow).webContents.send('mt::cm-copy-as-markdown')
    }
  }
})

const makePlatformCopyItem = (
  platform: RichTextCopyPlatform,
  id: string,
  labelKey: string
): MenuItemConstructorOptions => ({
  label: t(labelKey),
  id,
  click(_menuItem, targetWindow) {
    if (targetWindow) {
      ;(targetWindow as BrowserWindow).webContents.send('mt::copy-as-platform-rich', platform)
    }
  }
})

export const getCopyAsSubmenu = (): MenuItemConstructorOptions => ({
  label: t('contextMenu.copyAs'),
  id: 'copyAsMenuItem',
  submenu: [
    getCopyAsPlainText(),
    getCopyAsMarkdown(),
    getCopyAsRich(),
    getCopyAsHtml()
  ]
})

export const getCopyForPlatformSubmenu = (): MenuItemConstructorOptions => ({
  label: t('menu.edit.copyForPlatform'),
  id: 'cmCopyForPlatformMenuItem',
  submenu: [
    makePlatformCopyItem('wechat', 'cmCopyAsWechatMenuItem', 'menu.edit.copyAsWechat'),
    makePlatformCopyItem('zhihu', 'cmCopyAsZhihuMenuItem', 'menu.edit.copyAsZhihu'),
    makePlatformCopyItem('juejin', 'cmCopyAsJuejinMenuItem', 'menu.edit.copyAsJuejin'),
    makePlatformCopyItem('medium', 'cmCopyAsMediumMenuItem', 'menu.edit.copyAsMedium'),
    makePlatformCopyItem('substack', 'cmCopyAsSubstackMenuItem', 'menu.edit.copyAsSubstack')
  ]
})

export const getPasteAsPlainText = (): MenuItemConstructorOptions => ({
  label: t('contextMenu.pasteAsPlainText'),
  id: 'pasteAsPlainTextMenuItem',
  click(_menuItem, targetWindow) {
    if (targetWindow) {
      ;(targetWindow as BrowserWindow).webContents.send('mt::cm-paste-as-plain-text')
    }
  }
})

const makeTransformItem = (
  id: string,
  labelKey: string,
  kind: TextTransformKind
): MenuItemConstructorOptions => ({
  label: t(labelKey),
  id,
  click(_menuItem, targetWindow) {
    if (targetWindow) {
      ;(targetWindow as BrowserWindow).webContents.send('mt::cm-transform-text', kind)
    }
  }
})

export const getTextTransformSubmenu = (): MenuItemConstructorOptions => ({
  label: t('contextMenu.transformText'),
  id: 'transformTextMenuItem',
  submenu: [
    makeTransformItem('transformUppercaseMenuItem', 'editor.textTransform.uppercase', 'uppercase'),
    makeTransformItem('transformLowercaseMenuItem', 'editor.textTransform.lowercase', 'lowercase'),
    makeTransformItem('transformTitleCaseMenuItem', 'editor.textTransform.titleCase', 'title-case'),
    makeTransformItem(
      'transformSentenceCaseMenuItem',
      'editor.textTransform.sentenceCase',
      'sentence-case'
    ),
    { type: 'separator' },
    makeTransformItem('transformMergeLinesMenuItem', 'editor.textTransform.mergeLines', 'merge-lines'),
    makeTransformItem(
      'transformSmartQuotesMenuItem',
      'editor.textTransform.smartQuotes',
      'smart-quotes'
    ),
    makeTransformItem(
      'transformCjkFullwidthMenuItem',
      'editor.textTransform.cjkFullwidth',
      'cjk-fullwidth'
    ),
    makeTransformItem(
      'transformCjkHalfwidthMenuItem',
      'editor.textTransform.cjkHalfwidth',
      'cjk-halfwidth'
    )
  ]
})

export const getInsertBefore = (): MenuItemConstructorOptions => ({
  label: t('contextMenu.insertParagraphBefore'),
  id: 'insertParagraphBeforeMenuItem',
  click(_menuItem, targetWindow) {
    if (targetWindow) {
      ;(targetWindow as BrowserWindow).webContents.send('mt::cm-insert-paragraph', 'before')
    }
  }
})

export const getInsertAfter = (): MenuItemConstructorOptions => ({
  label: t('contextMenu.insertParagraphAfter'),
  id: 'insertParagraphAfterMenuItem',
  click(_menuItem, targetWindow) {
    if (targetWindow) {
      ;(targetWindow as BrowserWindow).webContents.send('mt::cm-insert-paragraph', 'after')
    }
  }
})

// Retained for backward compatibility
export const CUT = getCUT()
export const COPY = getCOPY()
export const PASTE = getPASTE()
export const COPY_AS_PLAIN_TEXT = getCopyAsPlainText()
export const COPY_AS_RICH = getCopyAsRich()
export const COPY_AS_HTML = getCopyAsHtml()
export const COPY_AS_MARKDOWN = getCopyAsMarkdown()
export const PASTE_AS_PLAIN_TEXT = getPasteAsPlainText()
export const INSERT_BEFORE = getInsertBefore()
export const INSERT_AFTER = getInsertAfter()

export const SEPARATOR: MenuItemConstructorOptions = {
  type: 'separator'
}
