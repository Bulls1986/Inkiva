import { PasteType } from '../clipboard/types';
import { IMAGE_EXT_REG, PARAGRAPH_TYPES, PREVIEW_DOMPURIFY_CONFIG, URL_REG } from '../config';
import { sanitize } from '../utils';

const TIMEOUT = 1500;

interface INormalizePastedHTMLOptions {
    preserveBareUrlLinks?: boolean;
}

export const isOnline = () => navigator.onLine === true;

/**
 * Parse untrusted HTML into a detached, inert document body so inline event
 * handlers and resource loads never touch the live document before sanitization.
 */
export function parseInertHtmlBody(html: string): HTMLElement | null {
    if (typeof DOMParser !== 'undefined') {
        return new DOMParser().parseFromString(html, 'text/html').body;
    }
    if (typeof document !== 'undefined' && typeof document.implementation?.createHTMLDocument === 'function') {
        const inertDoc = document.implementation.createHTMLDocument('');
        if (inertDoc.body) {
            inertDoc.body.innerHTML = html;
            return inertDoc.body;
        }
    }
    return null;
}

function expandTableColspans(table: HTMLTableElement) {
    for (const row of Array.from(table.rows)) {
        const cells = Array.from(row.cells);

        for (const cell of cells) {
            const colSpan = Math.max(1, Math.trunc(cell.colSpan || 1));
            if (colSpan <= 1)
                continue;

            cell.removeAttribute('colspan');

            const placeholders: HTMLTableCellElement[] = [];
            for (let i = 1; i < colSpan; i++) {
                placeholders.push(
                    document.createElement(cell.tagName.toLowerCase()) as HTMLTableCellElement,
                );
            }

            cell.after(...placeholders);
        }
    }
}

export async function getPageTitle(url: string) {
    // No need to request the title when it's not url.
    if (!url.startsWith('http'))
        return '';

    // No need to request the title when off line.
    if (!isOnline())
        return '';

    try {
        const res = await fetch(url, { method: 'GET', mode: 'cors' });
        const contentType = res.headers.get('content-type');

        if (res.status !== 200 || !contentType || !/text\/html/i.test(contentType))
            return '';

        // Parse inertly and read `<title>` textContent, which decodes HTML
        // entities so they don't leak into the pasted link text (#2525).
        const body = await res.text();
        const doc = new DOMParser().parseFromString(body, 'text/html');
        const title = doc.querySelector('title')?.textContent?.trim();

        return title || '';
    }
    catch {
        return '';
    }
}

const WORD_CONDITIONAL_COMMENT_RE = /<!--\[if[\s\S]*?endif\]-->|<!\[if[\s\S]*?<!\[endif\]>|<!--[\s\S]*?-->/gi;
const XML_NS_TAG_RE = /<\/?(?:[ovwm]|st1):[^>]*>/gi;
const PRESERVE_SPAN_CLASS_RE = /\b(?:mu-|katex)/;
const SEMANTIC_STYLE_PROPS = new Set(['font-weight', 'font-style']);
const WORD_BULLET_PREFIX_RE = /^[\u00B7\u2022\u25E6\u25AA\uF0B7\uF0A7o]\s*/;

function unwrapElement(el: Element): void {
    el.replaceWith(...Array.from(el.childNodes));
}

function isHiddenNode(el: HTMLElement): boolean {
    if (el.hasAttribute('hidden'))
        return true;

    const display = el.style.display?.trim().toLowerCase();
    return display === 'none';
}

function hasSemanticSpanFormatting(el: HTMLElement): boolean {
    const cls = el.getAttribute('class') ?? '';
    if (PRESERVE_SPAN_CLASS_RE.test(cls))
        return true;

    const fw = el.style.fontWeight?.trim().toLowerCase();
    const numericFw = Number.parseInt(fw, 10);
    const isBold = fw === 'bold' || fw === 'bolder' || (Number.isFinite(numericFw) && numericFw >= 600);
    const fs = el.style.fontStyle?.trim().toLowerCase();
    const isItalic = fs === 'italic' || fs === 'oblique';
    return isBold || isItalic;
}

function retainOnlySemanticInlineStyles(el: HTMLElement): void {
    const retained: string[] = [];
    for (const prop of SEMANTIC_STYLE_PROPS) {
        const val = el.style.getPropertyValue(prop).trim();
        if (val)
            retained.push(`${prop}:${val}`);
    }
    if (retained.length > 0)
        el.setAttribute('style', `${retained.join(';')};`);
    else
        el.removeAttribute('style');
}

function isEmptyJunkBlock(el: Element): boolean {
    if (el.querySelector('img, table, pre, ul, ol, blockquote, hr, input, svg'))
        return false;

    const text = (el.textContent ?? '').replace(/\s/g, '');
    return text.length === 0;
}

function normalizeWhitespaceInSubtree(root: HTMLElement): void {
    root.normalize();
    const walker = document.createTreeWalker(root, NodeFilter.SHOW_TEXT);
    const textNodes: Text[] = [];
    let current = walker.nextNode();
    while (current) {
        textNodes.push(current as Text);
        current = walker.nextNode();
    }

    for (const node of textNodes) {
        const parentEl = node.parentElement;
        if (!parentEl)
            continue;

        const inPreOrCode = parentEl.closest('pre, code') !== null;
        const val = node.nodeValue ?? '';
        if (inPreOrCode) {
            if (val.includes('\u00A0'))
                node.nodeValue = val.replace(/\u00A0/g, ' ');
        }
        else if (/[\u00A0\r\n]/.test(val)) {
            node.nodeValue = val.replace(/[ \t\r\n]*[\u00A0\r\n][ \t\r\n\u00A0]*/g, ' ');
        }
    }
}

function stripDangerousAndHiddenNodes(root: HTMLElement): void {
    for (const el of Array.from(root.querySelectorAll('script, style, xml, meta, link, noscript')))
        el.remove();

    for (const el of Array.from(root.querySelectorAll('*'))) {
        if (el instanceof HTMLElement && isHiddenNode(el))
            el.remove();
    }
}

function unwrapGoogleDocsWrappers(root: HTMLElement): void {
    for (const b of Array.from(root.querySelectorAll('b, strong'))) {
        if (!(b instanceof HTMLElement))
            continue;
        const isGdocsWrapper = b.id.startsWith('docs-internal-guid-');
        const fw = b.style.fontWeight?.trim().toLowerCase();
        const isNormalWeight = fw === 'normal' || fw === '400';
        const wrapsBlocks = b.querySelector('p, div, h1, h2, h3, h4, h5, h6, ul, ol, table, blockquote, pre') !== null;
        if (isGdocsWrapper || (isNormalWeight && wrapsBlocks))
            unwrapElement(b);
    }
}

function convertWordListParagraphs(root: HTMLElement): void {
    for (const p of Array.from(root.querySelectorAll('p.MsoListParagraph'))) {
        const firstSpan = p.firstElementChild;
        if (firstSpan && firstSpan.tagName === 'SPAN' && WORD_BULLET_PREFIX_RE.test(firstSpan.textContent ?? ''))
            firstSpan.remove();
        if (p.firstChild?.nodeType === Node.TEXT_NODE && p.firstChild.nodeValue)
            p.firstChild.nodeValue = p.firstChild.nodeValue.replace(WORD_BULLET_PREFIX_RE, '');

        const li = document.createElement('li');
        while (p.firstChild)
            li.appendChild(p.firstChild);

        const prev = p.previousElementSibling;
        if (prev && prev.tagName === 'UL') {
            prev.appendChild(li);
            p.remove();
        }
        else {
            const ul = document.createElement('ul');
            ul.appendChild(li);
            p.replaceWith(ul);
        }
    }
}

function cleanInlineSpansAndFonts(root: HTMLElement): void {
    for (const preCode of Array.from(root.querySelectorAll('pre span, code span'))) {
        if (preCode.closest('pre, code'))
            unwrapElement(preCode);
    }

    for (const el of Array.from(root.querySelectorAll('font, span'))) {
        if (!el.isConnected)
            continue;
        if (el.tagName === 'FONT') {
            unwrapElement(el);
            continue;
        }
        if (!(el instanceof HTMLElement))
            continue;
        if (hasSemanticSpanFormatting(el)) {
            retainOnlySemanticInlineStyles(el);
            el.removeAttribute('id');
            if (!PRESERVE_SPAN_CLASS_RE.test(el.getAttribute('class') ?? ''))
                el.removeAttribute('class');
        }
        else {
            unwrapElement(el);
        }
    }
}

function cleanAnchorsAndBlocks(root: HTMLElement): void {
    for (const anchor of Array.from(root.querySelectorAll('a'))) {
        anchor.removeAttribute('style');
        anchor.removeAttribute('class');
        if (anchor.firstChild?.nodeType === Node.TEXT_NODE && anchor.firstChild.nodeValue)
            anchor.firstChild.nodeValue = anchor.firstChild.nodeValue.replace(/^\s+/, '');
        if (anchor.lastChild?.nodeType === Node.TEXT_NODE && anchor.lastChild.nodeValue)
            anchor.lastChild.nodeValue = anchor.lastChild.nodeValue.replace(/\s+$/, '');
    }

    for (const block of Array.from(root.querySelectorAll('p, div, h1, h2, h3, h4, h5, h6, li, blockquote, td, th'))) {
        if (!block.isConnected)
            continue;
        block.removeAttribute('style');
        if (block.tagName !== 'CODE' && block.tagName !== 'PRE') {
            const cls = block.getAttribute('class') ?? '';
            if (/Mso|gmail_quote/i.test(cls) || !PRESERVE_SPAN_CLASS_RE.test(cls))
                block.removeAttribute('class');
        }
        if ((block.tagName === 'P' || block.tagName === 'DIV') && isEmptyJunkBlock(block)) {
            block.remove();
            continue;
        }
        if (block.firstChild?.nodeType === Node.TEXT_NODE && block.firstChild.nodeValue)
            block.firstChild.nodeValue = block.firstChild.nodeValue.replace(/^\s+/, '');
        if (block.lastChild?.nodeType === Node.TEXT_NODE && block.lastChild.nodeValue)
            block.lastChild.nodeValue = block.lastChild.nodeValue.replace(/\s+$/, '');
    }
}

function cleanExternalPastedDom(root: HTMLElement): void {
    stripDangerousAndHiddenNodes(root);
    unwrapGoogleDocsWrappers(root);
    convertWordListParagraphs(root);
    cleanInlineSpansAndFonts(root);
    normalizeWhitespaceInSubtree(root);
    cleanAnchorsAndBlocks(root);
}

export async function normalizePastedHTML(
    html: string,
    options: INormalizePastedHTMLOptions = {},
) {
    // Only extract the `body.innerHTML` when the `html` is a full HTML Document.
    if (/<body>[\s\S]*<\/body>/.test(html)) {
        const match = /<body>([\s\S]*)<\/body>/.exec(html);
        if (match && typeof match[1] === 'string')
            html = match[1];
    }

    // Strip Word conditional comments & Office XML namespace tags prior to DOM parsing.
    html = html
        .replace(WORD_CONDITIONAL_COMMENT_RE, '')
        .replace(XML_NS_TAG_RE, '');

    // Remove executable elements before the preview sanitizer escapes block
    // HTML. The shared sanitizer intentionally preserves script contents as
    // literal source for rendered HTML blocks, but pasted rich text must not
    // reintroduce that source into the Markdown document.
    const rawWrapper = parseInertHtmlBody(html);
    if (rawWrapper)
        cleanExternalPastedDom(rawWrapper);

    // Prevent XSS and sanitize HTML. Wrap in a marked container so DOMPurify
    // does not drop a leading `<table>` wrapper under happy-dom / fragment mode.
    const innerHtml = rawWrapper ? rawWrapper.innerHTML : html;
    const sanitizedHtml = sanitize(
        `<div id="inkiva-paste-wrapper">${innerHtml}</div>`,
        PREVIEW_DOMPURIFY_CONFIG,
        false,
    ) as string;
    const tempWrapper = document.createElement('div');
    tempWrapper.innerHTML = sanitizedHtml;
    if (
        tempWrapper.children.length === 1
        && tempWrapper.firstElementChild?.id === 'inkiva-paste-wrapper'
    ) {
        tempWrapper.innerHTML = tempWrapper.firstElementChild.innerHTML;
    }

    // Special process for turndown.js, needed for Number app on macOS.
    const tables = Array.from(tempWrapper.querySelectorAll('table'));

    for (const table of tables) {
        expandTableColspans(table);

        const row = table.querySelector('tr');
        if (row && row.firstElementChild?.tagName !== 'TH') {
            [...row.children].forEach((cell) => {
                const th = document.createElement('th');
                th.innerHTML = cell.innerHTML;
                cell.replaceWith(th);
            });
        }
        const cellBlocks = Array.from(table.querySelectorAll('td p, th p, td div, th div'));
        for (const block of cellBlocks) {
            const parentCell = block.parentElement;
            const hasMoreContent = block.nextElementSibling !== null
                || (block.nextSibling?.textContent?.trim() ?? '') !== '';
            const span = document.createElement('span');
            span.innerHTML = block.innerHTML;
            if (parentCell && (parentCell.tagName === 'TD' || parentCell.tagName === 'TH') && hasMoreContent) {
                const br = document.createElement('br');
                block.replaceWith(span, br);
            }
            else {
                block.replaceWith(span);
            }
        }

        const tableCells = table.querySelectorAll('td, th');

        for (const cell of tableCells) {
            const rawHtml = cell.innerHTML;
            if (/<br\b/i.test(rawHtml))
                cell.innerHTML = rawHtml.replace(/<br\s*\/?>/gi, '&lt;br&gt;');
        }
    }

    // Prevent it parse into a link if copy a url.
    const links: HTMLElement[] = Array.from(
        tempWrapper.querySelectorAll('a'),
    );

    for (const link of links) {
        const href = link.getAttribute('href');
        const text = link.textContent;

        // Only unlink a bare URL (text === href). muyajs guards with
        // `URL_REG.test(href)` so a non-URL link whose text happens to equal its
        // href (e.g. `<a href="foo">foo</a>`) survives instead of collapsing.
        if (typeof href === 'string' && URL_REG.test(href) && href === text) {
            // Resolve empty string when `TIMEOUT` passed.
            const timer = new Promise((resolve) => {
                setTimeout(() => {
                    resolve('');
                }, TIMEOUT);
            });

            const title = await Promise.race([
                getPageTitle(href),
                timer,
            ]);
            if (title) {
                link.textContent = title as string;
            }
            else if (!options.preserveBareUrlLinks) {
                // Escape + sanitize the fallback text (muyajs uses
                // `sanitize(text, PREVIEW_DOMPURIFY_CONFIG, true)`) so a stray
                // angle bracket can't re-enter as live markup.
                const span = document.createElement('span');
                span.innerHTML = sanitize(text as string, PREVIEW_DOMPURIFY_CONFIG, true) as string;
                link.replaceWith(span);
            }
        }
    }

    return tempWrapper.innerHTML;
}

// Sniffs whether `text` looks like a single HTML `<table>` blob and nothing
// else (no surrounding prose, no sibling root element). The regex match is
// followed by a parse + `childElementCount === 1` check, so a payload whose
// greedy regex spans two sibling
// tables falls through to the normal HTML→Markdown path. Some clipboard sources
// (notably Apple Numbers, marktext #1271) put raw HTML into `text/plain` with
// no `text/html` flavour; the paste handler promotes such text into the html
// slot so it goes through `HtmlToMarkdown` instead of being inserted verbatim.
const STANDALONE_TABLE_REG = /^<table\b[\s\S]*<\/table>$/i;
export function isStandaloneTableHtml(text: string) {
    if (!text)
        return false;

    const trimmed = text.trim();
    if (!STANDALONE_TABLE_REG.test(trimmed))
        return false;

    // The greedy regex above also matches two sibling `<table>`s, so parse the
    // blob into an inert container and require exactly one root element.
    const tmp = parseInertHtmlBody(trimmed);
    if (!tmp)
        return true;

    return tmp.childElementCount === 1;
}

/**
 * Resolve the `clipboardFilePath` paste hook to a usable inline-image path.
 *
 * Returns the resolved path only when the hook yields a non-empty string that
 * looks like an image file (its extension matches {@link IMAGE_EXT_REG});
 * otherwise returns `''` so the caller falls through to the normal text/HTML
 * paste.
 *
 * @param hook the `options.clipboardFilePath` callback, if configured
 */
export async function resolveClipboardImagePath(
    hook: (() => Promise<string>) | undefined,
): Promise<string> {
    if (typeof hook !== 'function')
        return '';

    const path = await hook();

    if (typeof path === 'string' && path && IMAGE_EXT_REG.test(path))
        return path;

    return '';
}

/**
 * Extract an in-memory image `File` from a paste `DataTransfer`.
 *
 * Covers the bitmap clipboard case: screenshots and browser
 * "Copy Image" put image bytes — not a file path — on the clipboard. We
 * prefer `clipboardData.files` and fall back to scanning `clipboardData.items`
 * for the first `image/*` entry. Returns `null` when no image is present.
 */
export function getClipboardImageFile(
    clipboardData: DataTransfer | null,
): File | null {
    if (!clipboardData)
        return null;

    const { files, items } = clipboardData;

    if (files && files.length > 0) {
        for (const file of Array.from(files)) {
            if (file.type.startsWith('image/'))
                return file;
        }
    }

    if (items) {
        for (const item of Array.from(items)) {
            if (item.kind === 'file' && item.type.startsWith('image/')) {
                const file = item.getAsFile();
                if (file)
                    return file;
            }
        }
    }

    return null;
}

/**
 * Read a `File`/`Blob` as a base64 `data:` URL.
 *
 * Used to turn a pasted bitmap into a `data:` URL that the embedder's
 * `imageAction` can persist. Prefers the native {@link FileReader}
 * (`readAsDataURL`), covering the
 * `chrome70` build target where `Blob.arrayBuffer()` is unavailable; falls
 * back to `Blob.arrayBuffer()` + `btoa` where `FileReader` is absent (e.g. the
 * Node test environment). Resolves to `''` on read error.
 */
export function readFileAsDataURL(file: File): Promise<string> {
    if (typeof FileReader !== 'undefined') {
        return new Promise((resolve) => {
            const reader = new FileReader();
            reader.addEventListener('load', () => {
                resolve(typeof reader.result === 'string'
                    ? reader.result
                    : '');
            });
            reader.addEventListener('error', () => resolve(''));
            reader.readAsDataURL(file);
        });
    }

    // Fallback for environments without `FileReader` (e.g. Node tests). Guard
    // the dependencies so a missing API resolves to '' rather than throwing
    // out of the `Promise<string>` contract.
    if (typeof file.arrayBuffer !== 'function' || typeof btoa !== 'function')
        return Promise.resolve('');

    return file
        .arrayBuffer()
        .then(bufferToDataURL(file.type))
        .catch(() => '');
}

/**
 * Base64-encode an `ArrayBuffer` into a `data:` URL of the given MIME type.
 * Processes the bytes in chunks so a large blob doesn't build one huge
 * intermediate string via per-byte concatenation.
 */
function bufferToDataURL(mimeType: string) {
    return (buffer: ArrayBuffer): string => {
        const bytes = new Uint8Array(buffer);
        const CHUNK = 0x8000;
        let binary = '';
        for (let i = 0; i < bytes.length; i += CHUNK) {
            const chunk = bytes.subarray(i, i + CHUNK);
            binary += String.fromCharCode(...chunk);
        }
        return `data:${mimeType};base64,${btoa(binary)}`;
    };
}

/**
 *
 * @param {string} html
 * @param {string} text
 * @param {string} pasteType normal or pasteAsPlainText
 * return html | text | code, if the return value is html, we'll use html as paste data, we'll use text
 * as paste data if the return value is text, we'll create a html code block if the result is code.
 */
export function getCopyTextType(html: string, text: string, pasteType: PasteType) {
    const getTextType = (text: string) => {
        const match
        // eslint-disable-next-line regexp/no-super-linear-backtracking
            = /^<([a-z\d-]+)(?=\s|>).*?>[\s\S]+?<\/[a-z\d-]+>$/i.exec(
                text.trim(),
            );
        if (match && match[1]) {
            // The regex is case-insensitive, so `<P>` yields `tag = 'P'`;
            // PARAGRAPH_TYPES is all lowercase. Normalize before checking.
            const tag = match[1].toLowerCase();

            return PARAGRAPH_TYPES.includes(tag)
                ? 'code'
                : 'text';
        }

        return 'text';
    };

    if (pasteType === PasteType.NORMAL) {
        // Prefer a real HTML clipboard flavor even when the producer omits
        // text/plain (some browsers and rich editors do). Only fall back to
        // text sniffing when the HTML flavor is absent or empty.
        return html.trim().length > 0
            ? 'html'
            : getTextType(text);
    }
    else {
        return getTextType(text);
    }
}
