import type { DocumentReadPort } from '@shared/types/contracts'

export function createDocumentReadPort(adapter: DocumentReadPort): DocumentReadPort {
  return {
    getActiveDocumentId: () => adapter.getActiveDocumentId(),
    getFilePath: () => adapter.getFilePath(),
    getRelativePath: () => adapter.getRelativePath(),
    getMode: () => adapter.getMode(),
    isReadOnly: () => adapter.isReadOnly(),
    getMarkdown: () => adapter.getMarkdown(),
    getSelectionText: () => adapter.getSelectionText(),
    getSelectionLineRange: () => adapter.getSelectionLineRange(),
    getOutline: () => adapter.getOutline(),
    revealLine: (line, column) => adapter.revealLine(line, column)
  }
}
