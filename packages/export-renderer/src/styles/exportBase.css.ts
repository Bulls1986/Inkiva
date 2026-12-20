/**
 * Compact built-in export and print stylesheet with CSS-variable fallbacks.
 * Zero external fonts or CDN URLs so exported HTML renders cleanly offline
 * and inside isolated print-to-PDF shells.
 */
export const EXPORT_BASE_CSS = `
:root {
  --inkiva-export-bg: var(--surface-editor, var(--editorBgColor, #ffffff));
  --inkiva-export-fg: var(--text-primary, var(--editorColor, #1f2328));
  --inkiva-export-muted: var(--text-secondary, #59636e);
  --inkiva-export-border: var(--border-subtle, #d1d9e0);
  --inkiva-export-surface: var(--surface-subtle, #f6f8fa);
  --inkiva-export-accent: var(--accent-color, #0969da);
  --inkiva-export-font: var(--editorFontFamily, -apple-system, BlinkMacSystemFont, "Segoe UI", "Noto Sans", Helvetica, Arial, sans-serif);
  --inkiva-export-mono: var(--codeFontFamily, ui-monospace, SFMono-Regular, "SF Mono", Menlo, Consolas, monospace);
}
* { box-sizing: border-box; }
html, body {
  margin: 0;
  padding: 0;
  background: var(--inkiva-export-bg);
  color: var(--inkiva-export-fg);
  font-family: var(--inkiva-export-font);
  line-height: 1.6;
}
.markdown-body {
  max-width: 980px;
  margin: 0 auto;
  padding: 45px;
  font-size: 16px;
  line-height: 1.5;
  word-wrap: break-word;
}
.markdown-body h1, .markdown-body h2, .markdown-body h3,
.markdown-body h4, .markdown-body h5, .markdown-body h6 {
  margin: 1.4em 0 0.6em;
  line-height: 1.25;
  font-weight: 600;
}
.markdown-body h1 { font-size: 2em; padding-bottom: 0.25em; border-bottom: 1px solid var(--inkiva-export-border); }
.markdown-body h2 { font-size: 1.5em; padding-bottom: 0.2em; border-bottom: 1px solid var(--inkiva-export-border); }
.markdown-body h3 { font-size: 1.25em; }
.markdown-body p, .markdown-body ul, .markdown-body ol,
.markdown-body blockquote, .markdown-body pre, .markdown-body table {
  margin: 0 0 1em;
}
.markdown-body p,
.markdown-body li:not(:has(> p)) {
  white-space: pre-wrap;
}
.markdown-body a { color: var(--inkiva-export-accent); text-decoration: none; }
.markdown-body a:hover { text-decoration: underline; }
.markdown-body img { max-width: 100%; height: auto; }
.markdown-body code {
  font-family: var(--inkiva-export-mono);
  font-size: 0.875em;
  padding: 0.15em 0.35em;
  border-radius: 4px;
  background: var(--inkiva-export-surface);
}
.markdown-body pre {
  padding: 1em;
  overflow: auto;
  border-radius: 6px;
  background: var(--inkiva-export-surface);
  border: 1px solid var(--inkiva-export-border);
}
.markdown-body pre code { padding: 0; background: transparent; font-size: 0.85em; }
.markdown-body blockquote {
  padding: 0.25em 1em;
  color: var(--inkiva-export-muted);
  border-left: 4px solid var(--inkiva-export-border);
}
.markdown-body .markdown-alert {
  padding: 0.6em 1em;
  border-left: 4px solid var(--inkiva-export-accent);
  background: var(--inkiva-export-surface);
  border-radius: 0 6px 6px 0;
  color: var(--inkiva-export-fg);
}
.markdown-body .markdown-alert-title { font-weight: 600; margin-bottom: 0.35em; }
.markdown-body .markdown-alert-note { border-left-color: #0969da; }
.markdown-body .markdown-alert-tip { border-left-color: #1a7f37; }
.markdown-body .markdown-alert-important { border-left-color: #8250df; }
.markdown-body .markdown-alert-warning { border-left-color: #9a6700; }
.markdown-body .markdown-alert-caution { border-left-color: #cf222e; }
.markdown-body table { border-collapse: collapse; width: 100%; }
.markdown-body th, .markdown-body td {
  padding: 0.45em 0.75em;
  border: 1px solid var(--inkiva-export-border);
}
.markdown-body th { background: var(--inkiva-export-surface); font-weight: 600; }
.markdown-body hr { border: 0; border-top: 1px solid var(--inkiva-export-border); margin: 1.5em 0; }
.markdown-body li.task-list-item { list-style: none; }
.markdown-body li.task-list-item input { margin-right: 0.45em; }
.markdown-body .mu-diagram-block, .markdown-body .mu-math-block {
  margin: 1em 0;
  padding: 0.75em 1em;
  border: 1px dashed var(--inkiva-export-border);
  border-radius: 6px;
  background: var(--inkiva-export-surface);
}
.mu-page-break {
  page-break-after: always;
  break-after: page;
  height: 0;
  margin: 0;
  border: 0;
}
@media print {
  body { background: #ffffff; }
  .markdown-body { max-width: none; padding: 45px; }
}
`.trim()
