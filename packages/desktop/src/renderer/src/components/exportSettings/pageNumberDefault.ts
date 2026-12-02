/**
 * Page numbers follow two different paths, and they must not be conflated with
 * the generic export-settings persistence:
 *
 *  - a new export started from the menu always opens with page numbers off, so
 *    nothing is reserved until the user asks for it;
 *  - "Export Again" after a successful save carries the page-number setting of
 *    that saved export, and still needs a freshly generated preview before the
 *    next save.
 */
export interface InitialPageNumbersInput {
  repeatExport: boolean
  lastExportPageNumbers?: boolean
}

export const resolveInitialPageNumbers = (input: InitialPageNumbersInput): boolean =>
  input.repeatExport === true && input.lastExportPageNumbers === true
