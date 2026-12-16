export { CONTENT_SWITCH_PROGRESSIVE_RENDER_START_DELAY_MS } from './block/scrollPage';
export type { IHeadingCollapseState } from './block/scrollPage';
export type { ILocale } from './i18n/types';
export { de, en, es, fr, ja, ko, pt, tr, zhCN, zhTW } from './locales';

export { Muya } from './muya';
export type { ITocItem } from './state/getTOC';
export { computeHeadingNumbers } from './state/headingNumbering';
export type { IHeadingNumberingEntry } from './state/headingNumbering';
export { default as HtmlToMarkdown } from './state/htmlToMarkdown';
export type { MarkdownToHtml } from './state/markdownToHtml';
type MarkdownToHtmlClass = typeof import('./state/markdownToHtml')['MarkdownToHtml'];
/**
 * The styled-HTML export engine (and its inlined stylesheet payload) loads as
 * a lazy chunk; await this instead of importing `MarkdownToHtml` directly.
 */
export async function loadMarkdownToHtml(): Promise<MarkdownToHtmlClass> {
    const mod = await import('./state/markdownToHtml');
    return mod.MarkdownToHtml;
}
export { isMarkdownWysiwygTransitionSafe } from './state/markdownWysiwygSafety';
export type { IMarkdownWysiwygSafetyOptions } from './state/markdownWysiwygSafety';
export { renderToStaticHTML } from './state/renderToStaticHTML';
export type { IRenderToStaticHTMLOptions } from './state/renderToStaticHTML';
export { getHeadingSectionRange, isHeadingState, reorderHeadingSection } from './state/sectionReorder';
export type { HeadingSectionDropPosition, IHeadingSectionRange, ISectionReorderResult } from './state/sectionReorder';
export type { TState } from './state/types';
export type {
    IImageActionState,
    IImageDecodedEvidence,
    IMuyaOptions,
    ITableOverwriteRequest,
    ITableResizeRequest,
} from './types';

export { CodeBlockLanguageSelector } from './ui/codeBlockLanguageSelector';
// Export ui tools.
export { EmojiSelector } from './ui/emojiSelector';
export { FootnoteTool } from './ui/footnoteTool';
export { ImageEditTool } from './ui/imageEditTool';
export { ImagePathPicker } from './ui/imagePicker';
export type { IImagePathSuggestion } from './ui/imagePicker';
export { ImageResizeBar } from './ui/imageResizeBar';
export { ImageToolBar } from './ui/imageToolbar';
export { InlineFormatToolbar } from './ui/inlineFormatToolbar';
export { default as LinkTools } from './ui/linkTools';
export { ParagraphFrontButton } from './ui/paragraphFrontButton';
export { ParagraphFrontMenu } from './ui/paragraphFrontMenu';
export { ParagraphQuickInsertMenu } from './ui/paragraphQuickInsertMenu';
export { PreviewToolBar } from './ui/previewToolBar';
export { default as TableChessboard } from './ui/tableChessboard';
export { TableColumnToolbar } from './ui/tableColumnToolbar';
export { TableDragBar } from './ui/tableDragBar';
export { TableRowColumMenu } from './ui/tableRowColumMenu';
export { defaultDiagramRegistry, DiagramRegistry, TIER2_DIAGRAM_TYPES } from './utils/diagram/registry';
export type { DiagramFallbackHandler, DiagramRendererLoader } from './utils/diagram/registry';
export type { IFootnoteRenumberMapping, IFootnoteRenumberResult } from './utils/footnoteRenumber';
export { renumberNumericFootnotes } from './utils/footnoteRenumber';
export type { IImageInfo } from './utils/image';
export { getImageInfo } from './utils/image';
export type { IWordCountOptions, IYamlFrontmatterAnalysis } from './utils/index';
export { analyzeYamlFrontmatter, escapeHTML, sanitize, stripMuyaCacheParam, stripYamlFrontmatterForWordCount, unescapeHTML, wordCount } from './utils/index';
export { generateGithubSlug } from './utils/slug';
