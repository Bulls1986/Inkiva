import { escapeHtml, normalizeTextDirection, sanitizeCssForStyleTag } from './sanitizer'
import { EXPORT_BASE_CSS } from './styles/exportBase.css'

export interface DocumentShellOptions {
  readonly title?: string
  readonly extraCss?: string
  readonly dir?: string
}

export function renderDocumentShell(
  articleHtml: string,
  options: DocumentShellOptions = {}
): string {
  const safeTitle = escapeHtml(options.title ?? '')
  const validDir = normalizeTextDirection(options.dir)
  const dirAttr = validDir ? ` dir="${validDir}"` : ''
  const extraStyleBlock = options.extraCss?.trim()
    ? `\n  <style>${sanitizeCssForStyleTag(options.extraCss)}</style>`
    : ''

  return [
    '<!doctype html>',
    `<html lang="en"${dirAttr}>`,
    '<head>',
    '  <meta charset="UTF-8">',
    '  <meta name="viewport" content="width=device-width, initial-scale=1.0">',
    `  <title>${safeTitle}</title>`,
    `  <style>${EXPORT_BASE_CSS}</style>${extraStyleBlock}`,
    '</head>',
    '<body>',
    `  ${articleHtml}`,
    '</body>',
    '</html>'
  ].join('\n')
}
