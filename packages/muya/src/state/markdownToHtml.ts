import type { Muya } from '../muya';
import type { IDiagramMeta } from './types';
import githubMarkdownCss from 'github-markdown-css/github-markdown-light.css?inline';
import katexCss from 'katex/dist/katex.css?inline';
import prismCss from 'prismjs/themes/prism.css?inline';
import exportStyle from '../assets/styles/exportStyle.css?inline';
import { EXPORT_DOMPURIFY_CONFIG } from '../config';
import { loadEmojiData } from '../config/emojis';
import { isHTMLElement, sanitize } from '../utils';
import { renderDiagram } from '../utils/diagram/renderer';

import { loadKatex } from '../utils/katexLoader';
import { getHighlightHtml } from '../utils/marked';
import { generateGithubSlug } from '../utils/slug';
import { transformFootnotes } from './transformFootnotes';

// The core stylesheets (github-markdown-css, katex, prism) are inlined into the
// exported document so the output is fully self-contained and renders offline /
// behind CSP / air-gapped — see `generate`. Linking them from a CDN left a
// saved `.html` file unstyled with no network access, a regression for an
// offline desktop editor. Callers that explicitly want the lighter CDN-linked
// shell can opt in via `generate({ inlineStyles: false })`.

// CDN `<link>` tags used when `inlineStyles` is disabled. Kept verbatim from
// the previous default so the opt-out path is byte-identical to the old output.
const CDN_STYLESHEET_LINKS = `  <!-- https://cdnjs.com/libraries/github-markdown-css -->
  <link rel="stylesheet" href="https://cdnjs.cloudflare.com/ajax/libs/github-markdown-css/5.2.0/github-markdown-light.css" integrity="sha512-n5zPz6LZB0QV1eraRj4OOxRbsV7a12eAGfFcrJ4bBFxxAwwYDp542z5M0w24tKPEhKk2QzjjIpR5hpOjJtGGoA==" crossorigin="anonymous" referrerpolicy="no-referrer" />
  <!-- https://katex.org/docs/browser -->
  <link rel="stylesheet" href="https://cdn.jsdelivr.net/npm/katex@0.16.8/dist/katex.min.css" integrity="sha384-GvrOXuhMATgEsSwCs4smul74iXGOixntILdUW9XmUC6+HX0sLNAK3q71HotJqlAn" crossorigin="anonymous">
  <!-- https://cdnjs.com/libraries/prism -->
  <link rel="stylesheet" href="https://cdnjs.cloudflare.com/ajax/libs/prism/9000.0.1/themes/prism.min.css" integrity="sha512-/mZ1FHPkg6EKcxo0fKXF51ak6Cr2ocgDi5ytaTBjsQZIH/RNs6GF6+oId/vPe3eJB836T36nXwVh/WBl/cWT4w==" crossorigin="anonymous" referrerpolicy="no-referrer" />`;

export class MarkdownToHtml {
    private _exportContainer: HTMLDivElement | null = null;
    private _diagramDisposers: Array<() => void> = [];

    constructor(public markdown: string, private _muya?: Muya) {}

    private async _renderMermaid() {
        const codes = this._exportContainer!.querySelectorAll(
            'code.language-mermaid',
        );
        const diagrams: Array<{ node: HTMLDivElement; source: string }> = [];
        for (const code of codes) {
            const preEle = code.parentNode;
            if (!isHTMLElement(preEle))
                continue;
            const mermaidContainer = document.createElement('div');
            mermaidContainer.classList.add('mermaid');
            preEle.replaceWith(mermaidContainer);
            diagrams.push({
                node: mermaidContainer,
                source: code.textContent ?? '',
            });
        }
        if (diagrams.length === 0)
            return;

        // Mermaid source is code, not HTML. Read it from textContent so
        // entities such as `<`, `>` and `&` reach Mermaid exactly as they
        // appeared in the fenced block. Render each diagram independently so
        // one invalid diagram cannot abort the rest of the export (#4812).
        for (const { node, source } of diagrams) {
            try {
                const { svg, bindFunctions } = await renderDiagram({
                    type: 'mermaid',
                    code: source,
                    target: node,
                    mermaidTheme: 'default',
                    vegaTheme: 'latimes',
                    sequenceTheme: this._muya?.options.sequenceTheme ?? 'hand',
                    plantumlServer: this._muya?.options.plantumlServer,
                    externalDiagramRenderer: this._muya?.options.externalDiagramRenderer,
                    externalDiagramUiLabels: this._muya?.options.externalDiagramUiLabels,
                });
                node.innerHTML = svg ?? '';
                bindFunctions?.(node);
            }
            catch {
                node.innerHTML = '< Invalid Diagram >';
            }
        }
    }

    private async _renderDiagram() {
        const selector
            = 'code.language-vega-lite, code.language-plantuml, code.language-d2, code.language-typst, code.language-flowchart, code.language-sequence';
        const codes = this._exportContainer!.querySelectorAll(selector);

        for (const code of codes) {
            const rawCode = code.textContent ?? '';
            const functionType: Exclude<IDiagramMeta['type'], 'mermaid'> = (() => {
                if (code.classList.contains('language-plantuml'))
                    return 'plantuml';
                else if (code.classList.contains('language-d2'))
                    return 'd2';
                else if (code.classList.contains('language-typst'))
                    return 'typst';
                else if (code.classList.contains('language-flowchart'))
                    return 'flowchart';
                else if (code.classList.contains('language-sequence'))
                    return 'sequence';
                else
                    return 'vega-lite';
            })();
            const preParent = code.parentNode;
            if (!isHTMLElement(preParent))
                continue;
            const diagramContainer = document.createElement('div');
            diagramContainer.classList.add(functionType);
            preParent.replaceWith(diagramContainer);
            try {
                const result = await renderDiagram({
                    type: functionType,
                    code: rawCode,
                    target: diagramContainer,
                    mermaidTheme: 'default',
                    vegaTheme: 'latimes',
                    sequenceTheme: this._muya?.options.sequenceTheme ?? 'hand',
                    plantumlServer: this._muya?.options.plantumlServer,
                    externalDiagramRenderer: this._muya?.options.externalDiagramRenderer,
                    externalDiagramUiLabels: this._muya?.options.externalDiagramUiLabels,
                });
                result.commit?.();
                this._diagramDisposers.push(result.dispose);
            }
            catch {
                diagramContainer.innerHTML = '< Invalid Diagram >';
            }
        }
    }

    // Assign a github-compatible slug `id` to every `<h1>..<h6>` in the
    // export container. Headings that already carry an explicit id (none today,
    // but defensive) are left as-is and reserve that id. Duplicates are
    // deduplicated by incrementing a `-N` suffix until the *full* candidate id
    // is unused — so a later heading whose text already looks like an earlier
    // `-N` slug (e.g. `heading`, `heading`, `heading-1`) still resolves to a
    // unique anchor, matching github.
    private _injectHeadingIds(container: HTMLElement) {
        const headings = container.querySelectorAll('h1, h2, h3, h4, h5, h6');
        const seen = new Set<string>();

        // Reserve any pre-existing ids first so generated slugs never collide
        // with them.
        for (const heading of headings) {
            if (heading.id)
                seen.add(heading.id);
        }

        for (const heading of headings) {
            if (heading.id)
                continue;

            const base = generateGithubSlug(heading.textContent ?? '') || 'heading';
            let slug = base;
            let n = 1;
            while (seen.has(slug))
                slug = `${base}-${n++}`;

            seen.add(slug);
            heading.id = slug;
        }
    }

    // render pure html by marked
    async renderHtml(options: { forceOpenCallouts?: boolean; fallbackImageCaptionToAlt?: boolean } = {}) {
        // Both the KaTeX engine and the emoji dataset are lazy chunks with no
        // eager preload; the marked extensions below read them synchronously,
        // so await them here to keep shortcode/math exports deterministic.
        await loadKatex();
        await loadEmojiData();
        const footnote = this._muya?.options?.footnote ?? true;
        let html = getHighlightHtml(this.markdown, {
            superSubScript: this._muya?.options?.superSubScript ?? true,
            footnote,
            isGitlabCompatibilityEnabled:
        this._muya?.options?.isGitlabCompatibilityEnabled ?? true,
            math: this._muya?.options?.math ?? true,
            katexMacros: this._muya?.options?.katexMacros,
            pageBreak: true,
            forceOpenCallouts: options.forceOpenCallouts,
            imageCaptions: this._muya?.options?.showImageCaption ?? true,
            fallbackImageCaptionToAlt:
                options.fallbackImageCaptionToAlt
                ?? this._muya?.options?.fallbackImageCaptionToAlt
                ?? false,
        });

        // Post-process footnotes into the standard GFM / pandoc shape (inline
        // numbered <sup> refs + bottom <section class="footnotes"> with
        // backrefs). Must run before DOMPurify strips the `data-identifier`
        // marker the marked footnote extension emits.
        if (footnote)
            html = transformFootnotes(html);

        html = sanitize(html, EXPORT_DOMPURIFY_CONFIG, false) as string;

        const exportContainer = (this._exportContainer
            = document.createElement('div'));
        exportContainer.classList.add('mu-render-container');
        exportContainer.innerHTML = html;
        document.body.appendChild(exportContainer);

        // render only render the light theme of mermaid and diagram...
        await this._renderMermaid();
        await this._renderDiagram();

        // Inject github-compatible slug ids onto exported headings so the
        // exported document's [TOC] / `getHtmlToc` `href="#slug"` anchors
        // resolve. Scoped to this export DOM path — the conformance
        // renderer (`renderToStaticHTML`) is deliberately left untouched.
        this._injectHeadingIds(exportContainer);

        let result = exportContainer.innerHTML;
        for (const dispose of this._diagramDisposers)
            dispose();
        this._diagramDisposers = [];
        exportContainer.remove();

        // hack to add arrow marker to output html
        // TODO: JOCS, are these codes still needed?
        const paths = document.querySelectorAll('path[id^=raphael-marker-]');
        const def = '<defs style="-webkit-tap-highlight-color: rgba(0, 0, 0, 0);">';
        result = result.replace(def, () => {
            let str = '';
            for (const path of paths)
                str += path.outerHTML;

            return `${def}${str}`;
        });

        this._exportContainer = null;

        return `<article class="markdown-body">${result}</article>`;
    }

    /**
     * Get HTML with style.
     *
     * @param options Document options.
     * @param options.title Document `<title>`.
     * @param options.extraCSS Extra CSS appended after the base stylesheets.
     * @param options.inlineStyles Inline the core stylesheets so the output is
     * self-contained and renders offline (default `true`); pass `false` to fall
     * back to CDN `<link>` tags.
     * @param options.dir Text direction set on the root `<html>` (`rtl` / `auto`);
     * `ltr` is the HTML default and stays implicit.
     */
    async generate(
        options: {
            title?: string;
            extraCSS?: string;
            inlineStyles?: boolean;
            dir?: string;
            forceOpenCallouts?: boolean;
        } = {},
    ) {
        const html = await this.renderHtml({
            forceOpenCallouts: options.forceOpenCallouts,
        });

        // `extraCSS` may changed in the mean time.
        const { title = '', extraCSS = '', inlineStyles = true, dir } = options;

        // Mirror the editor's text direction onto the exported document so RTL
        // documents export right-to-left (#4553). LTR is the HTML default, so it
        // stays implicit to keep existing exports byte-identical.
        const dirAttr = dir === 'rtl' || dir === 'auto'
            ? ` dir="${dir}"`
            : '';

        let baseStyles: string;
        if (inlineStyles) {
            // Embed the KaTeX fonts as data URIs so math renders offline. The
            // font data (~300KB base64) is dynamically imported here so it only
            // loads on export, never in the editor bundle.
            const { embedKatexFonts } = await import('../utils/embedKatexFonts');
            baseStyles = [
                githubMarkdownCss,
                embedKatexFonts(katexCss),
                prismCss,
            ]
                .map(css => `  <style>${css}</style>`)
                .join('\n');
        }
        else {
            baseStyles = CDN_STYLESHEET_LINKS;
        }

        return `<!DOCTYPE html>
<html lang="en"${dirAttr}>
<head>
  <meta charset="UTF-8">
  <meta name="viewport" content="width=device-width, initial-scale=1">
  <title>${sanitize(title, EXPORT_DOMPURIFY_CONFIG, true)}</title>
${baseStyles}
  <style>${exportStyle}</style>
  <style>${extraCSS}</style>
</head>
<body>
  ${html}
</body>
</html>`;
    }
}
