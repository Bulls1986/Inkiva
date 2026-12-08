import type { ILexOption } from './types';
import { Marked } from 'marked';
import { EXPORT_DOMPURIFY_CONFIG } from '../../config';
import { sanitize } from '../index';
import { createAlertBlockquoteExtension } from './alert';
import cjkEmStrongExtension from './extensions/cjkEmStrong';
import footnoteExtension from './extensions/footnote';
import mathExtension from './extensions/math';
import superSubScriptExtension from './extensions/superSubscript';
import tableMathPipeExtension from './extensions/tableMathPipe';
import fm, { frontMatterRender } from './frontMatter';
import { DEFAULT_OPTIONS } from './options';
import walkTokens from './walkTokens';

export function getClipBoardHtml(src: string, options: ILexOption = {}) {
    options = Object.assign({}, DEFAULT_OPTIONS, options);
    const { footnote, frontMatter, math, isGitlabCompatibilityEnabled, superSubScript }
        = options;
    let html = '';

    // Use a fresh Marked instance per call to avoid polluting the global
    // `marked` singleton — `.use({ walkTokens })` chains rather than replaces,
    // and the global is shared with anything else in the bundle that imports
    // `marked`.
    const marked = new Marked();

    marked.use({
        walkTokens: walkTokens({ math, isGitlabCompatibilityEnabled }),
    });

    // CJK-as-punctuation emphasis flanking (marktext/marktext#4307); keeps the
    // clipboard HTML consistent with the static / export render path.
    marked.use(cjkEmStrongExtension());
    marked.use(createAlertBlockquoteExtension({ forceOpenCallouts: options.forceOpenCallouts }));

    if (math) {
        marked.use(
            mathExtension({
                throwOnError: false,
                useKatexRender: false,
            }),
        );
        marked.use(tableMathPipeExtension());
    }

    if (superSubScript)
        marked.use(superSubScriptExtension());

    if (footnote)
        marked.use(footnoteExtension());

    if (frontMatter) {
        const { token, src: newSrc } = fm(src);
        if (token) {
            html = frontMatterRender(token);
            src = newSrc;
        }
    }

    html += marked.parse(src);

    return html;
}

export function getSanitizeClipboardHtml(src: string, options: ILexOption = {}) {
    const html = getClipBoardHtml(src, options);

    return sanitize(html, EXPORT_DOMPURIFY_CONFIG, false) as string;
}

const CLEAN_RICH_INLINE_STYLES: Record<string, string> = {
    H1: 'margin:16px 0 8px;color:#1f2328;font-weight:600;',
    H2: 'margin:16px 0 8px;color:#1f2328;font-weight:600;',
    H3: 'margin:14px 0 6px;color:#1f2328;font-weight:600;',
    H4: 'margin:12px 0 6px;color:#1f2328;font-weight:600;',
    H5: 'margin:10px 0 4px;color:#1f2328;font-weight:600;',
    H6: 'margin:10px 0 4px;color:#1f2328;font-weight:600;',
    P: 'margin:0 0 10px;color:#1f2328;',
    A: 'color:#0969da;text-decoration:underline;',
    BLOCKQUOTE: 'margin:12px 0;padding:4px 12px;border-left:3px solid #d0d7de;color:#59636e;background-color:#ffffff;',
    PRE: 'margin:12px 0;padding:12px;border-radius:6px;background-color:#f6f8fa;color:#1f2328;font-family:ui-monospace,SFMono-Regular,Menlo,Consolas,monospace;font-size:13px;overflow-x:auto;',
    CODE: 'padding:2px 4px;border-radius:4px;background-color:#f6f8fa;color:#1f2328;font-family:ui-monospace,SFMono-Regular,Menlo,Consolas,monospace;font-size:13px;',
    TABLE: 'border-collapse:collapse;margin:12px 0;background-color:#ffffff;color:#1f2328;',
    TH: 'border:1px solid #d0d7de;padding:6px 12px;background-color:#f6f8fa;color:#1f2328;font-weight:600;text-align:left;',
    TD: 'border:1px solid #d0d7de;padding:6px 12px;background-color:#ffffff;color:#1f2328;',
    UL: 'margin:8px 0;padding-left:24px;color:#1f2328;',
    OL: 'margin:8px 0;padding-left:24px;color:#1f2328;',
    LI: 'margin:2px 0;color:#1f2328;',
};

const CLEAN_RICH_PRE_CODE_STYLE = 'background-color:transparent;color:#1f2328;padding:0;font-family:inherit;font-size:inherit;';

function stripThemeArtifactsFromElement(el: Element): void {
    if (el.classList.length > 0) {
        const kept = Array.from(el.classList).filter(
            cls => !cls.startsWith('mu-') && !cls.startsWith('ag-'),
        );
        if (kept.length > 0)
            el.setAttribute('class', kept.join(' '));
        else
            el.removeAttribute('class');
    }

    const rawStyle = el.getAttribute('style');
    if (rawStyle) {
        const keptDecls = rawStyle
            .split(';')
            .map(d => d.trim())
            .filter(d => d && !/--[\w-]+\s*:|var\(--|background(?:-color)?\s*:/i.test(d));
        if (keptDecls.length > 0)
            el.setAttribute('style', `${keptDecls.join(';')};`);
        else
            el.removeAttribute('style');
    }
}

export function getCleanRichClipboardHtml(src: string, options: ILexOption = {}): string {
    const sanitized = getSanitizeClipboardHtml(src, options);
    if (!sanitized || typeof DOMParser === 'undefined')
        return sanitized;

    const doc = new DOMParser().parseFromString(`<div id="inkiva-rich-root">${sanitized}</div>`, 'text/html');
    const root = doc.querySelector('#inkiva-rich-root');
    if (!root)
        return sanitized;

    for (const el of Array.from(root.querySelectorAll('*'))) {
        stripThemeArtifactsFromElement(el);
        const tag = el.tagName.toUpperCase();
        const isPreCode = tag === 'CODE' && el.parentElement?.tagName.toUpperCase() === 'PRE';
        const targetStyle = isPreCode
            ? CLEAN_RICH_PRE_CODE_STYLE
            : CLEAN_RICH_INLINE_STYLES[tag];
        if (targetStyle) {
            const existing = el.getAttribute('style') ?? '';
            el.setAttribute('style', existing
                ? `${existing}${targetStyle}`
                : targetStyle);
        }
    }

    return `<div style="background-color:#ffffff;color:#1f2328;font-family:-apple-system,BlinkMacSystemFont,'Segoe UI',Helvetica,Arial,sans-serif;font-size:15px;line-height:1.6;">${root.innerHTML}</div>`;
}
