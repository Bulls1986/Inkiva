// Fonts Inkiva bundles via @font-face (packages/desktop/src/renderer/src/assets/styles/editorBase.css).
// They are the editor/code defaults but are NOT installed system fonts, so the
// OS font-list IPC never returns them and the picker couldn't reselect them (#3021).
export const BUNDLED_PROPORTIONAL_FONTS = ['Open Sans']
export const BUNDLED_MONOSPACE_FONTS: string[] = []

export const withBundledFonts = (systemFonts: string[], onlyMonospace = false): string[] => {
  const bundled = onlyMonospace ? BUNDLED_MONOSPACE_FONTS : BUNDLED_PROPORTIONAL_FONTS
  const missing = bundled.filter(font => !systemFonts.includes(font))
  return [...missing, ...systemFonts]
}
