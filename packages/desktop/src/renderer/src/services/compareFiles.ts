import { t } from '@/i18n'
import notice from '@/services/notification'
import { useDocumentIntelligenceStore } from '@/store/documentIntelligence'
import { useEditorStore } from '@/store/editor'

export interface CompareSourceDocument {
  pathname?: string | null
  filename?: string | null
  markdown?: string | null
}

/**
 * Shared BL-067 entry helper used by tab context menu, sidebar context menu,
 * and command palette to compare a source document against another local file.
 */
export async function compareDocumentWithPickedFile(
  source?: CompareSourceDocument | null
): Promise<boolean> {
  const editorStore = useEditorStore()
  const docIntelStore = useDocumentIntelligenceStore()
  const targetSource = source ?? editorStore.currentFile
  if (!targetSource) return false

  const sourcePath = targetSource.pathname || null
  const defaultDir = sourcePath && window.path?.dirname ? window.path.dirname(sourcePath) : undefined
  const pickedPath = await window.fileUtils.pickMarkdownFile(defaultDir)
  if (!pickedPath) return false

  const pickedRead = await window.fileUtils.readCompareFile(pickedPath)
  if (!pickedRead.ok) {
    const message =
      pickedRead.errorCode === 'FILE_TOO_LARGE'
        ? t('diff.compareFileTooLarge')
        : t('diff.compareFileReadError')
    notice.notify({
      title: t('diff.compareWithFileTitle'),
      message,
      type: 'warning'
    })
    return false
  }

  let leftMarkdown: string
  let leftTitle: string
  let leftPath: string

  if (typeof targetSource.markdown === 'string') {
    leftMarkdown = targetSource.markdown
    leftTitle = targetSource.filename || (sourcePath ? window.path.basename(sourcePath) : 'Untitled')
    leftPath = sourcePath || 'untitled'
  } else if (sourcePath) {
    const openTab = editorStore.tabs.find((tab) =>
      window.fileUtils.isSamePathSync(tab.pathname, sourcePath)
    )
    if (openTab) {
      leftMarkdown = openTab.markdown
      leftTitle = openTab.filename
      leftPath = openTab.pathname
    } else {
      const sourceRead = await window.fileUtils.readCompareFile(sourcePath)
      if (!sourceRead.ok) {
        const message =
          sourceRead.errorCode === 'FILE_TOO_LARGE'
            ? t('diff.compareFileTooLarge')
            : t('diff.compareFileReadError')
        notice.notify({
          title: t('diff.compareWithFileTitle'),
          message,
          type: 'warning'
        })
        return false
      }
      leftMarkdown = sourceRead.content
      leftTitle = window.path.basename(sourcePath)
      leftPath = sourcePath
    }
  } else {
    return false
  }

  const rightTitle = window.path.basename(pickedPath)
  docIntelStore.OPEN_COMPARE_DIFF({
    leftPath,
    rightPath: pickedPath,
    documentTitle: `${leftTitle} ↔ ${rightTitle}`,
    leftTitle: sourcePath || leftTitle,
    rightTitle: pickedPath,
    leftMarkdown,
    rightMarkdown: pickedRead.content
  })
  return true
}
