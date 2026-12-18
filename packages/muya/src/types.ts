import type { TState } from './state/types';

export interface ITableOverwriteRequest {
    startRow: number;
    startColumn: number;
    endRow: number;
    endColumn: number;
    nonEmptyCount: number;
}

export interface ITableResizeRequest {
    fromRows: number;
    fromColumns: number;
    toRows: number;
    toColumns: number;
    rowsRemoved: number;
    columnsRemoved: number;
    nonEmptyCount: number;
}

export interface IExternalDiagramRenderRequest {
    type: 'd2' | 'plantuml' | 'typst';
    source: string;
    refreshProbe?: boolean;
}

export type ExternalDiagramRenderResult
    = | { status: 'ok'; svg: string; cached?: boolean; executablePath?: string | null }
        | { status: 'cli-missing'; cli: 'd2' | 'plantuml' | 'typst'; installUrl: string; message?: string }
        | { status: 'compile-error'; cli: 'd2' | 'plantuml' | 'typst'; message: string; stderr?: string; stderrTruncated?: boolean }
        | { status: 'fallback-remote' };

export interface IExternalDiagramUiLabels {
    cliMissingHint?: (cli: string) => string;
    installGuide?: string;
    recheck?: string;
    rechecking?: string;
    stderrDetailsTitle?: string;
    compileFailed?: (cli: string) => string;
}

export interface IMuyaOptions {
    fontSize: number;
    lineHeight: number;
    paragraphSpacing: number;
    editorFontFamily?: string;
    codeFontSize?: number;
    codeFontFamily?: string;
    wrapCodeBlocks?: boolean;
    focusMode: boolean;
    trimUnnecessaryCodeBlockEmptyLines: boolean;
    preferLooseListItem: boolean;
    autoPairBracket: boolean;
    autoPairMarkdownSyntax: boolean;
    autoPairQuote: boolean;
    bulletListMarker: string;
    orderListDelimiter: string;
    tabSize: number;
    codeBlockLineNumbers: boolean;
    listIndentation: number;
    frontMatter: boolean;
    /** Skip leading frontmatter during initial focus and keyboard cursor navigation (used when rendered outside Muya). */
    hideFrontmatter?: boolean;
    frontmatterType: string; // '-' | '+' | ';' | '{';
    mermaidTheme: string;
    vegaTheme: string;
    plantumlServer: string;
    sequenceTheme: 'hand' | 'simple';
    hideQuickInsertHint: boolean;
    hideLinkPopup: boolean;
    autoCheck: boolean;
    spellcheckEnabled: boolean;
    spellcheckHideMarks: boolean;
    superSubScript: boolean;
    katexMacros?: Record<string, string>;
    footnote: boolean;
    math: boolean;
    isGitlabCompatibilityEnabled: boolean;
    autoMoveCheckedToEnd: boolean;
    disableHtml: boolean;
    /** Enable top-level block virtualization for large documents. */
    virtualizeLargeDocuments: boolean;
    /** Compute and apply hierarchical `data-heading-number` attributes on headings. */
    autoNumberingHeadings?: boolean;
    /** Lock the editor into read-only viewing mode while keeping navigation and reload working. */
    readOnly?: boolean;
    /** Show caption below standalone block images. */
    showImageCaption?: boolean;
    /** Fall back to raw Alt text when Title is empty. */
    fallbackImageCaptionToAlt?: boolean;
    /** Optional predicate to block loading remote image URLs (e.g. privacy mode). */
    shouldBlockRemoteImage?: (src: string) => boolean;
    /** Optional external CLI renderer for d2 / plantuml (BL-036). */
    externalDiagramRenderer?: (request: IExternalDiagramRenderRequest) => Promise<ExternalDiagramRenderResult>;
    /** Localized UI labels for BL-036 missing-CLI & stderr panels. */
    externalDiagramUiLabels?: IExternalDiagramUiLabels;
    /** Safe external link opener (shell.openExternal). */
    openExternalUrl?: (url: string) => void;
    locale: {
        name: string;
        resource: {
            [key: string]: string;
        };
    };
    json?: TState[];
    markdown?: string;
    /**
     * Resolve the OS clipboard to a local file path on paste.
     *
     * When the user pastes and the system clipboard holds a file (for
     * example an image copied from a file manager rather than image bytes),
     * the embedder resolves it to an absolute path. If this hook is provided
     * and returns a non-empty path with an image extension, muya inserts that
     * path as an inline image at the cursor instead of running the default
     * text/HTML paste. Return `''` to fall through to the normal paste flow.
     */
    clipboardFilePath?: () => Promise<string>;
    /**
     * Read the OS clipboard's plain text for "Paste as Plain Text".
     *
     * The embedder supplies this because Chromium removed programmatic
     * clipboard reads via `document.execCommand('paste')`, and a sandboxed
     * renderer cannot reach the system clipboard directly. Electron embedders
     * typically wire this to an IPC bridge over the native `clipboard` module.
     * When omitted, muya falls back to `navigator.clipboard.readText()`.
     */
    clipboardText?: () => Promise<string>;
    /**
     * Ask the embedder before a rectangular TSV paste overwrites existing
     * non-empty table cells. Returning false cancels with no document/history
     * mutation.
     */
    confirmTableOverwrite?: (
        request: ITableOverwriteRequest,
    ) => boolean | Promise<boolean>;
    /**
     * Ask the embedder before an existing-table resize discards non-empty
     * cells. Returning false cancels before any table/history mutation.
     */
    confirmTableResize?: (
        request: ITableResizeRequest,
    ) => boolean | Promise<boolean>;
    /**
     * Inform the embedder that tabular-looking clipboard text was not a regular
     * TSV rectangle and therefore fell back to literal insertion for the active
     * table target (one cell or the selected cell rectangle).
     */
    notifyTablePasteFallback?: (reason: 'non-rectangular-tsv') => void;
    /**
     * Persist an image per the embedder's insert preference (copy into the
     * document's assets folder, upload to an image host, or keep the path) and
     * resolve to the src that should be written into the document.
     *
     * Invoked on paste — both when a clipboard FILE path is resolved and when
     * an in-memory bitmap is read from `clipboardData` — by the image-edit
     * toolbar, and by the drag-and-drop image handler, so a dropped local image
     * file is persisted exactly like one inserted through the toolbar. `src` is
     * an absolute local path (or a `data:` URL for a freshly pasted bitmap).
     * Returning the original `src` keeps the path as-is; omitting the hook uses
     * the raw `src` verbatim.
     */
    imageAction?: (state: IImageActionState) => Promise<string>;
    /**
     * Resolve a dropped `File` to a local filesystem path.
     *
     * The DnD `DataTransfer` exposes a `File` object but not its on-disk
     * path; only the embedder (e.g. Electron's `webUtils.getPathForFile`)
     * can resolve it. Provide this hook to enable dropping a local image
     * file into the document. Return `''` when no path is available.
     */
    getPathForFile?: (file: File) => string;
    /**
     * Authoritative per-reference decoded image evidence emitted after
     * natural dimensions > 0 are verified (`?mucache=` stripped). Failed loads
     * never invoke this callback so prior valid evidence is preserved.
     */
    onImageDecoded?: (evidence: IImageDecodedEvidence) => void;
}

/**
 * Decoded natural image dimensions observed in the Muya editor (ARCH-06).
 */
export interface IImageDecodedEvidence {
    /** Resolved URL with internal `?mucache=` query stripped. */
    sourceUrl: string;
    /** Raw image source expression / attribute from the token. */
    rawSrc: string;
    /** Verified strictly positive natural width in CSS pixels. */
    naturalWidth: number;
    /** Verified strictly positive natural height in CSS pixels. */
    naturalHeight: number;
    /** Optional alt text from token attributes. */
    alt?: string;
    /** Optional declared width attribute. */
    width?: string;
    /** Optional declared height attribute. */
    height?: string;
}

/**
 * Image descriptor passed to {@link IMuyaOptions.imageAction}. Mirrors the
 * `{ src, alt, title }` shape used by the image-edit toolbar.
 */
export interface IImageActionState {
    /** Image source — an absolute local path or a `data:` URL for a bitmap. */
    src: string;
    /** Image alt text. */
    alt: string;
    /** Image title. */
    title: string;
}

export type Nullable<T> = T | null | undefined | void;
