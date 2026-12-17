import type { ILexOption } from './types';
import { Marked } from 'marked';
import { markedHighlight } from 'marked-highlight';
import Prism from 'prismjs';
import { escapeCaptionHtml, resolveImageCaption } from '../imageCaption';
import { createAlertBlockquoteExtension } from './alert';
import cjkEmStrongExtension from './extensions/cjkEmStrong';
import emojiExtension from './extensions/emoji';
import footnoteExtension from './extensions/footnote';
import mathExtension from './extensions/math';
import superSubScriptExtension from './extensions/superSubscript';
import tableMathPipeExtension from './extensions/tableMathPipe';
import fm, { frontMatterRender } from './frontMatter';
import { DEFAULT_OPTIONS } from './options';
import walkTokens from './walkTokens';

const DIAGRAM_TYPE = [
    'mermaid',
    'plantuml',
    'd2',
    'typst',
    'vega-lite',
    'flowchart',
    'sequence',
];

function highlight(code: string, lang: string) {
    // Language may be undefined (GH#591)
    if (!lang)
        return code;

    if (DIAGRAM_TYPE.includes(lang))
        return code;

    const grammar = Prism.languages[lang];
    if (!grammar) {
        console.warn(`Unable to find grammar for "${lang}".`);
        return code;
    }
    return Prism.highlight(code, grammar, lang);
}

export function getHighlightHtml(src: string, options: ILexOption = {}) {
    options = Object.assign({}, DEFAULT_OPTIONS, options);
    const {
        footnote,
        frontMatter,
        math,
        isGitlabCompatibilityEnabled,
        superSubScript,
        pageBreak,
        forceOpenCallouts,
        imageCaptions,
        fallbackImageCaptionToAlt,
    } = options;

    // Build a fresh Marked instance per call. `Marked.use({ walkTokens })`
    // chains rather than replaces, so reusing a module-level singleton would
    // cause walkTokens to fire N times after N invocations and corrupt token
    // state (e.g. wiping `lang` on subsequent runs).
    const marked = new Marked(markedHighlight({ highlight }));

    marked.use({
        walkTokens: walkTokens({ math, isGitlabCompatibilityEnabled }),
    });

    if (pageBreak) {
        marked.use({
            renderer: {
                html(token) {
                    if (token.block && /^<!--\s*pagebreak\s*-->$/i.test(token.text.trim())) {
                        return '<div class="mu-page-break" data-page-break="true"></div>\n';
                    }
                    return false;
                },
            },
        });
    }

    if (imageCaptions) {
        marked.use({
            renderer: {
                paragraph({ tokens }) {
                    if (!tokens || tokens.length === 0)
                        return false;
                    const significant = tokens.filter(
                        t => !(t.type === 'text' && t.text.trim() === ''),
                    );
                    if (significant.length !== 1 || significant[0].type !== 'image')
                        return false;

                    const imgToken = significant[0];
                    const caption = resolveImageCaption({
                        title: imgToken.title ?? '',
                        alt: imgToken.text ?? '',
                        fallbackToAlt: fallbackImageCaptionToAlt ?? false,
                    });
                    if (!caption)
                        return false;

                    const imgHtml = this.parser.parseInline([imgToken]);
                    return `<figure class="inkiva-figure">${imgHtml}<figcaption>${escapeCaptionHtml(caption)}</figcaption></figure>\n`;
                },
            },
        });
    }

    // Treat CJK characters as punctuation for emphasis/strong flanking so
    // `中文**"加粗"**中文` bolds (marktext/marktext#4307). Additive override —
    // never regresses spec-conformant Latin emphasis.
    marked.use(cjkEmStrongExtension());

    marked.use(emojiExtension({ isRenderEmoji: true }));
    marked.use(createAlertBlockquoteExtension({ forceOpenCallouts }));

    if (math) {
        marked.use(
            mathExtension({
                throwOnError: false,
                useKatexRender: true,
                katexMacros: options.katexMacros,
            }),
        );
        marked.use(tableMathPipeExtension());
    }

    if (superSubScript)
        marked.use(superSubScriptExtension());

    if (footnote)
        marked.use(footnoteExtension());

    let html = '';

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
