import type { TBlockToken } from '../utils/marked/types';
import type {
    IAtxHeadingState,
    IBlockQuoteState,
    IBulletListState,
    IListItemState,
    IOrderListState,
    ISetextHeadingState,
    ITableState,
    ITaskListItemState,
    ITaskListState,
    TState,
} from './types';
import { firstWordOfInfo } from '../utils';
import { getDiagramType } from '../utils/diagram/languages';
import logger from '../utils/logger';
import { lexBlock } from '../utils/marked';
import { extractAlertFromParagraphText } from '../utils/marked/alert';
import { TokenWorklist } from './tokenWorklist';

const debug = logger('import markdown: ');

interface IMarkdownToStateOptions {
    footnote: boolean;
    math: boolean;
    isGitlabCompatibilityEnabled: boolean;
    trimUnnecessaryCodeBlockEmptyLines: boolean;
    frontMatter: boolean;
};

const DEFAULT_OPTIONS = {
    footnote: false,
    math: true,
    isGitlabCompatibilityEnabled: true,
    trimUnnecessaryCodeBlockEmptyLines: false,
    frontMatter: true,
};

// Token types whose handler manipulates the `parentList` stack (push a
// container and recurse via synthetic `block-end`), as opposed to the leaf
// tokens that only append a state to the current level.
const CONTAINER_TOKEN_TYPES = new Set([
    'block-end',
    'blockquote',
    'list',
    'list_item',
    'footnote',
]);

interface IFenceSourceMeta {
    fenceLength?: number;
    fenceChar?: '`' | '~';
    fenceClosed?: boolean;
}

function getFenceSourceMeta(raw: string): IFenceSourceMeta {
    const openingFence = /^ {0,3}([`~]{3,})/.exec(raw)?.[1];
    if (!openingFence)
        return {};

    const fenceChar = openingFence[0] === '~'
        ? '~'
        : '`';
    const rawWithoutTrailingNewline = raw.replace(/\r?\n$/, '');
    const rawLines = rawWithoutTrailingNewline.split(/\r?\n/);
    const closingLine = rawLines[rawLines.length - 1] ?? '';
    const closingFence = new RegExp(
        `^ {0,3}${fenceChar}{${openingFence.length},}[ \\t]*$`,
    );

    const fenceMeta: IFenceSourceMeta = {
        fenceLength: openingFence.length,
        fenceClosed: closingFence.test(closingLine),
    };
    if (fenceChar === '~')
        fenceMeta.fenceChar = '~';

    return fenceMeta;
}

export class MarkdownToState {
    constructor(private _options: IMarkdownToStateOptions = DEFAULT_OPTIONS) {}

    generate(markdown: string): TState[] {
        return this._convertMarkdownToState(markdown);
    }

    private _convertMarkdownToState(markdown: string): TState[] {
        const {
            footnote = false,
            math = true,
            isGitlabCompatibilityEnabled = true,
            trimUnnecessaryCodeBlockEmptyLines = false,
            frontMatter = true,
        } = this._options;

        // markdownToState injects synthetic `block-end` markers (see the
        // blockquote/list/list_item/footnote cases below) to pop the parent
        // stack, so the working stream is wider than what `lexBlock` returns.
        const tokens = new TokenWorklist(lexBlock(markdown, {
            footnote,
            math,
            frontMatter,
            isGitlabCompatibilityEnabled,
        }));

        const states: TState[] = [];
        let token: TBlockToken | undefined;
        // Keep the active parent at the end of the stack so entering and
        // leaving deeply nested containers stays O(1). The old front-based
        // shift/unshift stack moved every ancestor on each container boundary.
        const parentList: TState[][] = [states];

        // eslint-disable-next-line no-cond-assign
        while ((token = tokens.take())) {
            if (CONTAINER_TOKEN_TYPES.has(token.type))
                this._handleContainerToken(token, parentList, tokens);
            else
                this._handleLeafToken(token, parentList, tokens, trimUnnecessaryCodeBlockEmptyLines);
        }

        return states.length
            ? states
            : [
                    { name: 'paragraph', text: '' },
                ];
    }

    private _handleContainerToken(
        token: TBlockToken,
        parentList: TState[][],
        tokens: TokenWorklist<TBlockToken>,
    ) {
        const currentParent = parentList[parentList.length - 1]!;

        let state: TState;
        switch (token.type) {
            // Marks the end of the children's traversal and a return to the previous level
            case 'block-end': {
                // Fix #1735 the blockquote maybe empty. like bellow:
                // >
                // bar
                if (
                    currentParent.length === 0
                    && (token.tokenType === 'blockquote' || token.tokenType === 'list-item')
                ) {
                    state = {
                        name: 'paragraph' as const,
                        text: '',
                    };
                    currentParent.push(state);
                }
                parentList.pop();
                break;
            }

            case 'blockquote': {
                const quoteTokens = [...(token.tokens as TBlockToken[])];
                const firstTok = quoteTokens[0];
                let quoteMeta: IBlockQuoteState['meta'];
                if (firstTok?.type === 'paragraph') {
                    const extracted = extractAlertFromParagraphText(firstTok.text ?? '');
                    if (extracted) {
                        quoteMeta = extracted.meta;
                        if (extracted.hasBodyLine) {
                            quoteTokens[0] = {
                                ...firstTok,
                                text: extracted.remainingText,
                            };
                        }
                        else if (quoteTokens.length > 1) {
                            quoteTokens.shift();
                        }
                        else {
                            quoteTokens[0] = {
                                ...firstTok,
                                raw: '',
                                text: '',
                            };
                        }
                    }
                }

                const quoteState: IBlockQuoteState = quoteMeta
                    ? {
                            name: 'block-quote' as const,
                            meta: quoteMeta,
                            children: [],
                        }
                    : {
                            name: 'block-quote' as const,
                            children: [],
                        };
                state = quoteState;
                currentParent.push(quoteState);
                parentList.push(quoteState.children);
                tokens.prepend([
                    { type: 'block-end', tokenType: 'blockquote' },
                ]);
                tokens.prepend(quoteTokens);
                break;
            }

            case 'list': {
                const { listType, loose, start } = token;
                const bulletMarkerOrDelimiter
                    = token.items[0].bulletMarkerOrDelimiter;

                let listState: IOrderListState | IBulletListState | ITaskListState;
                if (listType === 'order') {
                    listState = {
                        name: 'order-list',
                        meta: {
                            loose,
                            start: /^\d+$/.test(String(start))
                                ? Number(start)
                                : 1,
                            delimiter: bulletMarkerOrDelimiter || '.',
                        },
                        children: [],
                    };
                }
                else if (listType === 'task') {
                    listState = {
                        name: 'task-list',
                        meta: {
                            loose,
                            marker: bulletMarkerOrDelimiter || '-',
                        },
                        children: [],
                    };
                }
                else {
                    listState = {
                        name: 'bullet-list',
                        meta: {
                            loose,
                            marker: bulletMarkerOrDelimiter || '-',
                        },
                        children: [],
                    };
                }

                state = listState;
                currentParent.push(state);
                parentList.push(state.children);
                tokens.prepend([
                    { type: 'block-end', tokenType: 'list' },
                ]);
                tokens.prepend(token.items as TBlockToken[]);
                break;
            }

            case 'list_item': {
                const { listItemType, checked } = token;
                let itemState: IListItemState | ITaskListItemState;
                if (listItemType === 'task') {
                    itemState = {
                        name: 'task-list-item',
                        meta: {
                            checked: Boolean(checked),
                        },
                        children: [],
                    };
                }
                else {
                    itemState = {
                        name: 'list-item',
                        children: [],
                    };
                }

                state = itemState;
                currentParent.push(state);
                parentList.push(state.children);
                tokens.prepend([
                    { type: 'block-end', tokenType: 'list-item' },
                ]);
                tokens.prepend(token.tokens as TBlockToken[]);
                break;
            }

            case 'footnote': {
                // The footnote extension (utils/marked/extensions/footnote.ts)
                // emits a parent token whose `tokens` array holds nested
                // block tokens. Mirror that into a `footnote` container
                // state and recurse via the worklist / block-end marker.
                const { identifier } = token;
                state = {
                    name: 'footnote' as const,
                    meta: { identifier },
                    children: [],
                };
                currentParent.push(state);
                parentList.push(state.children);
                tokens.prepend([
                    { type: 'block-end', tokenType: 'footnote' },
                ]);
                tokens.prepend(token.tokens as TBlockToken[]);
                break;
            }
        }
    }

    private _handleLeafToken(
        token: TBlockToken,
        parentList: TState[][],
        tokens: TokenWorklist<TBlockToken>,
        trimUnnecessaryCodeBlockEmptyLines: boolean,
    ) {
        const currentParent = parentList[parentList.length - 1]!;

        let state: TState;
        let value: string;
        switch (token.type) {
            case 'frontmatter': {
                const { lang, style, text } = token;
                value = text.replace(/^\n+|\n+$/g, '');

                state = {
                    name: 'frontmatter' as const,
                    meta: {
                        lang,
                        style,
                    },
                    text: value,
                };

                currentParent.push(state);
                break;
            }

            case 'hr': {
                state = {
                    name: 'thematic-break' as const,
                    text: token.raw.replace(/\n+$/, ''),
                };

                currentParent.push(state);
                break;
            }

            case 'heading': {
                const { headingStyle, depth, text, marker } = token;
                value = headingStyle === 'atx'
                    ? `${'#'.repeat(+depth)} ${text}`
                    : text;

                if (headingStyle === 'atx') {
                    const atxState: IAtxHeadingState = {
                        name: 'atx-heading',
                        meta: { level: depth },
                        text: value,
                    };
                    state = atxState;
                }
                else {
                    const setextState: ISetextHeadingState = {
                        name: 'setext-heading',
                        meta: { level: depth, underline: marker },
                        text: value,
                    };
                    state = setextState;
                }

                currentParent.push(state);
                break;
            }

            case 'code': {
                currentParent.push(
                    this._buildCodeStateFromToken(token, trimUnnecessaryCodeBlockEmptyLines),
                );
                break;
            }

            case 'table': {
                const { header, align, rows } = token;
                const tableState: ITableState = {
                    name: 'table',
                    children: [],
                };

                // Store the cell text as marked emits it (with the table `\|`
                // escape already resolved to a literal `|`), so the editor shows
                // `` `|` `` rather than the escaped `` `\|` `` inside inline code
                // (#4849). `escapeText` re-adds the `\|` escape on serialization,
                // keeping the markdown round-trip intact.
                tableState.children.push({
                    name: 'table.row',
                    children: header.map((h, i) => ({
                        name: 'table.cell' as const,
                        meta: { align: align[i] || 'none' },
                        text: h.text,
                    })),
                });

                tableState.children.push(
                    ...rows.map(row => ({
                        name: 'table.row' as const,
                        children: row.map((c, i) => ({
                            name: 'table.cell' as const,
                            meta: { align: align[i] || 'none' },
                            text: c.text,
                        })),
                    })),
                );

                state = tableState;
                currentParent.push(state);
                break;
            }

            case 'html': {
                const text = token.text.trim();
                const isPageBreak = /^<!--\s*pagebreak\s*-->$/i.test(text);
                if (isPageBreak) {
                    state = {
                        name: 'page-break' as const,
                        text,
                    };
                    currentParent.push(state);
                    break;
                }
                // TODO: Treat html state which only contains one img as paragraph, we maybe add image state in the future.
                const isSingleImage = /^<img[^<>]+>$/.test(text);
                if (isSingleImage) {
                    state = {
                        name: 'paragraph' as const,
                        text,
                    };
                    currentParent.push(state);
                }
                else {
                    state = {
                        name: 'html-block' as const,
                        text,
                    };
                    currentParent.push(state);
                }
                break;
            }

            case 'multiplemath': {
                const text = token.text.trim();
                const { mathStyle = '' } = token;
                const state = {
                    name: 'math-block' as const,
                    text,
                    meta: { mathStyle },
                };
                currentParent.push(state);
                break;
            }

            case 'text': {
                value = token.text;
                while (tokens.peek()?.type === 'text') {
                    const next = tokens.take() as Extract<TBlockToken, { type: 'text' }>;
                    value += `\n${next.text}`;
                }
                state = {
                    name: 'paragraph',
                    text: value,
                };
                currentParent.push(state);
                break;
            }

            case 'paragraph': {
                value = token.text;
                state = {
                    name: 'paragraph' as const,
                    text: value,
                };
                currentParent.push(state);
                break;
            }

            case 'space': {
                break;
            }

            case 'def': {
                // Marked v16 hoists `[label]: url "title"` reference
                // definitions to block-level `def` tokens. Lower them back
                // to paragraph state nodes so the rest of the pipeline —
                // `InlineRenderer.collectReferenceDefinitions` (regex scan
                // over paragraph text) and round-trip serialization —
                // keeps working without a dedicated state node.
                // Aligns with marktext's "definition is paragraph text"
                // model. See plan section 13 (PR-16).
                state = {
                    name: 'paragraph' as const,
                    text: token.raw.replace(/\n+$/, ''),
                };
                currentParent.push(state);
                break;
            }

            default:
                debug.warn(`Unknown type ${token.type}`);
                break;
        }
    }

    private _buildCodeStateFromToken(
        token: Extract<TBlockToken, { type: 'code' }>,
        trimUnnecessaryCodeBlockEmptyLines: boolean,
    ): TState {
        const { codeBlockStyle, text, lang: infoString = '', raw = '' } = token;
        // marked >=18.4 preserves the content-terminating newline for both
        // indented code blocks and fenced blocks ending in a blank line;
        // strip one trailing newline so ExportMarkdown round-trips both.
        const codeText = text.replace(/\n$/, '');
        const { fenceLength, fenceChar, fenceClosed } = getFenceSourceMeta(raw);

        return this._buildCodeState(
            codeText,
            infoString,
            codeBlockStyle,
            trimUnnecessaryCodeBlockEmptyLines,
            fenceLength,
            fenceChar,
            fenceClosed,
        );
    }

    private _buildCodeState(
        text: string,
        infoString: string,
        codeBlockStyle: 'indented' | undefined,
        trimUnnecessaryCodeBlockEmptyLines: boolean,
        fenceLength?: number,
        fenceChar?: '`' | '~',
        fenceClosed?: boolean,
    ): TState {
        // Keep the whole info string; the language for highlighting / diagram
        // detection is its first word (CommonMark §4.5).
        const info = (infoString || '').trim();
        const lang = firstWordOfInfo(info);

        let value = text;
        // Fix: #1265.
        if (
            trimUnnecessaryCodeBlockEmptyLines
            && (value.endsWith('\n') || value.startsWith('\n'))
        ) {
            value = value.replace(/\n+$/, '').replace(/^\n+/, '');
        }

        const diagramType = getDiagramType(lang);
        if (diagramType) {
            return {
                name: 'diagram' as const,
                text: value,
                meta: {
                    type: diagramType,
                    lang: diagramType === 'vega-lite'
                        ? 'json'
                        : 'yaml',
                    ...(fenceClosed === false
                        ? { fenceClosed: false }
                        : {}),
                },
            };
        }

        // walkTokens (utils/marked/walkTokens.ts) writes
        // codeBlockStyle = 'fenced' for fenced blocks and
        // leaves 'indented' for indented blocks. marked's
        // type widens the field to `'indented' | undefined`,
        // but `'fenced'` reaches us at runtime via the
        // walkTokens assignment — hence the cast.
        const isFenced = (codeBlockStyle as 'indented' | 'fenced' | undefined) === 'fenced';
        return {
            name: 'code-block' as const,
            meta: {
                type: isFenced ? 'fenced' : 'indented',
                // The full info string verbatim (empty for indented blocks); the
                // language is its first word — see `firstWordOfInfo`.
                lang: info,
                ...(isFenced && fenceLength && fenceLength > 3
                    ? { fenceLength }
                    : {}),
                ...(isFenced && fenceChar === '~'
                    ? { fenceChar }
                    : {}),
                ...(isFenced && fenceClosed === false
                    ? { fenceClosed: false }
                    : {}),
            },
            text: value,
        };
    }
}
