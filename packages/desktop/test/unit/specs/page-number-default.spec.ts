import { describe, expect, it } from 'vitest'
import { resolveInitialPageNumbers } from '@/components/exportSettings/pageNumberDefault'

// Two distinct paths, as the product settled them:
//  - a new export from the menu always starts with page numbers off;
//  - "Export Again" after a successful save carries the page numbers that were
//    just used, and still needs a fresh, valid preview before it can save.
describe('initial page-number state of the export dialog', () => {
  it('starts off for a menu-launched export, whatever was used before', () => {
    expect(resolveInitialPageNumbers({ repeatExport: false, lastExportPageNumbers: true })).toBe(false)
    expect(resolveInitialPageNumbers({ repeatExport: false, lastExportPageNumbers: false })).toBe(false)
    expect(resolveInitialPageNumbers({ repeatExport: false })).toBe(false)
  })

  it('reuses the saved setting for Export Again', () => {
    expect(resolveInitialPageNumbers({ repeatExport: true, lastExportPageNumbers: true })).toBe(true)
    expect(resolveInitialPageNumbers({ repeatExport: true, lastExportPageNumbers: false })).toBe(false)
    expect(resolveInitialPageNumbers({ repeatExport: true })).toBe(false)
  })
})
