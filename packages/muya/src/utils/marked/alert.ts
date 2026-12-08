import type { MarkedExtension, RendererThis, Token, Tokens } from 'marked';
import { Lexer } from 'marked';

export const ALERT_KINDS = [
    'NOTE',
    'TIP',
    'IMPORTANT',
    'WARNING',
    'CAUTION',
] as const;
export type AlertKind = (typeof ALERT_KINDS)[number];
export type CalloutFold = 'open' | 'collapsed';

export interface IAlertMeta {
    alertType: AlertKind;
    calloutFold: CalloutFold | null;
    calloutTitle: string;
}

const ALERT_HEADER_REG = /^[ \t]*\[!(NOTE|TIP|IMPORTANT|WARNING|CAUTION)\]([+-])?(?:[ \t]*|[ \t]+([^\r\n \t][^\r\n]*))$/i;

const ALERT_SVG_INNER: Record<AlertKind, string> = {
    NOTE: '<circle cx="8" cy="8" r="6"/><path d="M8 7.2v3.6M8 5.2h.01" stroke-linecap="round"/>',
    TIP: '<path d="M6 12.5h4M6.5 14h3M8 2a4 4 0 0 0-2.2 7.3c.5.4.7.9.7 1.4v.3h3v-.3c0-.5.2-1 .7-1.4A4 4 0 0 0 8 2Z" stroke-linecap="round" stroke-linejoin="round"/>',
    IMPORTANT: '<path d="M2.5 3.5h11v7.5H6l-3.5 2.5v-10Z" stroke-linejoin="round"/><path d="M8 5.8v2.6M8 9.8h.01" stroke-linecap="round"/>',
    WARNING: '<path d="M8 2.2 14.2 13H1.8L8 2.2Z" stroke-linejoin="round"/><path d="M8 6.2v3.3M8 11.4h.01" stroke-linecap="round"/>',
    CAUTION: '<polygon points="5.3,2 10.7,2 14,5.3 14,10.7 10.7,14 5.3,14 2,10.7 2,5.3" stroke-linejoin="round"/><path d="M8 5.5v3.2M8 10.7h.01" stroke-linecap="round"/>',
};

export function renderAlertIconSvg(kind: AlertKind): string {
    return `<svg class="markdown-alert-icon" viewBox="0 0 16 16" width="16" height="16" fill="none" stroke="currentColor" stroke-width="1.6" aria-hidden="true">${ALERT_SVG_INNER[kind]}</svg>`;
}

export function parseAlertHeaderLine(line: string): IAlertMeta | null {
    const match = ALERT_HEADER_REG.exec(line);
    if (!match)
        return null;

    const alertType = match[1].toUpperCase() as AlertKind;
    const foldChar = match[2];
    const calloutFold: CalloutFold | null = foldChar === '+'
        ? 'open'
        : foldChar === '-'
            ? 'collapsed'
            : null;
    const calloutTitle = match[3]?.trim() ?? '';

    return {
        alertType,
        calloutFold,
        calloutTitle,
    };
}

export function extractAlertFromParagraphText(text: string): {
    meta: IAlertMeta;
    remainingText: string;
    hasBodyLine: boolean;
} | null {
    const newlineIdx = text.search(/\r?\n/);
    const firstLine = newlineIdx === -1
        ? text
        : text.slice(0, newlineIdx);
    const meta = parseAlertHeaderLine(firstLine);
    if (!meta)
        return null;

    if (newlineIdx === -1) {
        return {
            meta,
            remainingText: '',
            hasBodyLine: false,
        };
    }

    const sepLen = text[newlineIdx] === '\r' && text[newlineIdx + 1] === '\n'
        ? 2
        : 1;
    const remainingText = text.slice(newlineIdx + sepLen);
    return {
        meta,
        remainingText,
        hasBodyLine: remainingText.length > 0,
    };
}

export function formatAlertMarkdownPrefix(meta: Partial<IAlertMeta>): string {
    if (!meta.alertType)
        return '';
    const fold = meta.calloutFold === 'open'
        ? '+'
        : meta.calloutFold === 'collapsed'
            ? '-'
            : '';
    const title = meta.calloutTitle?.trim();
    return title
        ? `[!${meta.alertType}]${fold} ${title}`
        : `[!${meta.alertType}]${fold}`;
}

function escapeHtmlText(text: string): string {
    return text.replace(/[&<>"]/g, (ch) => {
        switch (ch) {
            case '&': return '&amp;';
            case '<': return '&lt;';
            case '>': return '&gt;';
            case '"': return '&quot;';
            default: return ch;
        }
    });
}

export function createAlertBlockquoteExtension(
    options: { forceOpenCallouts?: boolean } = {},
): MarkedExtension {
    const { forceOpenCallouts = false } = options;

    return {
        renderer: {
            blockquote(this: RendererThis, { tokens }: Tokens.Blockquote): string | false {
                if (!tokens || tokens.length === 0)
                    return false;

                const first = tokens[0];
                if (!first || first.type !== 'paragraph')
                    return false;

                const extracted = extractAlertFromParagraphText(first.text ?? '');
                if (!extracted)
                    return false;

                const bodyTokens: Token[] = [];
                if (extracted.hasBodyLine) {
                    const remainingInline = Lexer.lexInline(extracted.remainingText, this.parser?.options);
                    bodyTokens.push({
                        ...first,
                        text: extracted.remainingText,
                        tokens: remainingInline,
                    });
                }
                for (let i = 1; i < tokens.length; i++)
                    bodyTokens.push(tokens[i]);

                const bodyHtml = bodyTokens.length > 0
                    ? this.parser.parse(bodyTokens)
                    : '';
                const { alertType, calloutFold, calloutTitle } = extracted.meta;
                const kind = alertType.toLowerCase();
                const displayTitle = calloutTitle || alertType;
                const iconSvg = renderAlertIconSvg(alertType);

                if (calloutFold !== null) {
                    const openAttr = forceOpenCallouts || calloutFold === 'open'
                        ? ' open'
                        : '';
                    return `<details class="markdown-alert markdown-callout markdown-alert-${kind}" data-alert-type="${alertType}" data-callout-fold="${calloutFold}"${openAttr}>\n<summary class="markdown-alert-title">${iconSvg}<span>${escapeHtmlText(displayTitle)}</span></summary>\n<div class="markdown-callout-body">\n${bodyHtml}</div>\n</details>\n`;
                }

                return `<blockquote class="markdown-alert markdown-alert-${kind}" data-alert-type="${alertType}">\n<p class="markdown-alert-title">${iconSvg}<span>${escapeHtmlText(displayTitle)}</span></p>\n${bodyHtml}</blockquote>\n`;
            },
        },
    };
}
