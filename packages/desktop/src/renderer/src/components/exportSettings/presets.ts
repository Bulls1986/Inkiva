export type PaperSizePresetKey = 'A4' | 'Letter' | 'A5'
export type MarginPresetKey = 'compact' | 'standard' | 'wide'
export type HeaderFooterPresetKey = 'none' | 'minimalPage' | 'titleAndPage' | 'academic'

export interface MarginPresetValues {
  top: number
  right: number
  bottom: number
  left: number
}

export const PAPER_SIZE_QUICK_PRESETS: readonly PaperSizePresetKey[] = ['A4', 'Letter', 'A5']

export const MARGIN_PRESETS: Record<MarginPresetKey, MarginPresetValues> = {
  compact: { top: 12, right: 12, bottom: 12, left: 12 },
  standard: { top: 20, right: 20, bottom: 20, left: 20 },
  wide: { top: 28, right: 28, bottom: 28, left: 28 }
}

export const resolveMarginPreset = (margins: MarginPresetValues): MarginPresetKey | null => {
  for (const [key, preset] of Object.entries(MARGIN_PRESETS) as Array<[MarginPresetKey, MarginPresetValues]>) {
    if (
      margins.top === preset.top &&
      margins.right === preset.right &&
      margins.bottom === preset.bottom &&
      margins.left === preset.left
    ) {
      return key
    }
  }
  return null
}

export interface HeaderFooterPresetValues {
  headerType: number
  headerTextLeft: string
  headerTextCenter: string
  headerTextRight: string
  footerType: number
  footerTextLeft: string
  footerTextCenter: string
  footerTextRight: string
  showPageNumber: boolean
  headerFooterCustomize?: boolean
  headerFooterStyled?: boolean
}

export const HEADER_FOOTER_PRESETS: Record<HeaderFooterPresetKey, HeaderFooterPresetValues> = {
  none: {
    headerType: 0,
    headerTextLeft: '',
    headerTextCenter: '',
    headerTextRight: '',
    footerType: 0,
    footerTextLeft: '',
    footerTextCenter: '',
    footerTextRight: '',
    showPageNumber: false
  },
  minimalPage: {
    headerType: 0,
    headerTextLeft: '',
    headerTextCenter: '',
    headerTextRight: '',
    footerType: 1,
    footerTextLeft: '',
    footerTextCenter: '{{page}} / {{pages}}',
    footerTextRight: '',
    showPageNumber: false
  },
  titleAndPage: {
    headerType: 1,
    headerTextLeft: '',
    headerTextCenter: '{{title}}',
    headerTextRight: '',
    footerType: 1,
    footerTextLeft: '',
    footerTextCenter: '{{page}} / {{pages}}',
    footerTextRight: '',
    showPageNumber: false
  },
  academic: {
    headerType: 2,
    headerTextLeft: '{{title}}',
    headerTextCenter: '',
    headerTextRight: '{{date}}',
    footerType: 2,
    footerTextLeft: '{{filename}}',
    footerTextCenter: '',
    footerTextRight: '{{page}} / {{pages}}',
    showPageNumber: false,
    headerFooterCustomize: true,
    headerFooterStyled: true
  }
}

export const applyHeaderFooterPreset = (key: HeaderFooterPresetKey): HeaderFooterPresetValues => ({
  ...HEADER_FOOTER_PRESETS[key]
})

export const resolveHeaderFooterPreset = (
  current: HeaderFooterPresetValues
): HeaderFooterPresetKey | null => {
  for (const [key, preset] of Object.entries(HEADER_FOOTER_PRESETS) as Array<
    [HeaderFooterPresetKey, HeaderFooterPresetValues]
  >) {
    const headerMatch =
      current.headerType === preset.headerType &&
      (preset.headerType === 0 ||
        (current.headerTextCenter === preset.headerTextCenter &&
          (preset.headerType !== 2 ||
            (current.headerTextLeft === preset.headerTextLeft &&
              current.headerTextRight === preset.headerTextRight))))
    const footerMatch =
      current.footerType === preset.footerType &&
      (preset.footerType === 0 ||
        (current.footerTextCenter === preset.footerTextCenter &&
          (preset.footerType !== 2 ||
            (current.footerTextLeft === preset.footerTextLeft &&
              current.footerTextRight === preset.footerTextRight))))
    if (headerMatch && footerMatch && current.showPageNumber === preset.showPageNumber) {
      return key
    }
  }
  return null
}
