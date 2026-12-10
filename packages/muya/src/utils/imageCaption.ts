export interface IResolveImageCaptionOptions {
    title?: string | null;
    alt?: string | null;
    fallbackToAlt?: boolean;
}

export interface IFormatStandardMarkdownImageOptions {
    alt: string;
    src: string;
    title?: string | null;
}

/**
 * Resolves the display/export caption for a standalone image block.
 *
 * Always prefers standard Markdown `title`. Only falls back to the raw
 * unstripped `alt` text when explicitly enabled so auto-generated filenames
 * (e.g. `image-20261210`) do not become unwanted captions by default.
 */
export function resolveImageCaption({
    title,
    alt,
    fallbackToAlt = false,
}: IResolveImageCaptionOptions): string {
    const normalizedTitle = typeof title === 'string'
        ? title.trim()
        : '';
    if (normalizedTitle)
        return normalizedTitle;

    if (!fallbackToAlt)
        return '';

    return typeof alt === 'string'
        ? alt.trim()
        : '';
}

/**
 * Formats an image using standard CommonMark `![alt](src "title")` syntax,
 * escaping unescaped double quotes inside `title`.
 */
export function formatStandardMarkdownImage({
    alt,
    src,
    title,
}: IFormatStandardMarkdownImageOptions): string {
    const normalizedTitle = typeof title === 'string'
        ? title.trim()
        : '';
    if (!normalizedTitle)
        return `![${alt}](${src})`;

    const escapedTitle = normalizedTitle.replace(/(?<!\\)"/g, '\\"');
    return `![${alt}](${src} "${escapedTitle}")`;
}

export function escapeCaptionHtml(text: string): string {
    return text
        .replace(/&/g, '&amp;')
        .replace(/</g, '&lt;')
        .replace(/>/g, '&gt;');
}
