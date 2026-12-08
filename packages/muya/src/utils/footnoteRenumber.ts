export interface IFootnoteRenumberMapping {
    from: string;
    to: string;
}

export interface IFootnoteRenumberResult {
    markdown: string;
    changed: boolean;
    mapping: IFootnoteRenumberMapping[];
}

interface ITextReplacement {
    start: number;
    end: number;
    value: string;
}

const FENCE_OPEN_REG = /^ {0,3}(`{3,}|~{3,})/;
const BQ_STEP_REG = /^ {0,3}> ?/;
const LIST_MARKER_PREFIX_REG = /^ {0,3}(?:[-*+]|\d{1,9}[.)])[ \t]+/;
const FRONTMATTER_DELIM_MAP: Record<string, RegExp> = {
    '---': /^ {0,3}---[ \t]*$/,
    '+++': /^ {0,3}\+\+\+[ \t]*$/,
    ';;;': /^ {0,3};;;[ \t]*$/,
};
const NUMERIC_DEF_LINE_REG = /^( {0,3})\[\^(\d+)\]:(.*)$/;

function stripLeadingBlockquotes(raw: string): { depth: number; bodyOffset: number; rest: string } {
    let depth = 0;
    let bodyOffset = 0;
    let rest = raw;

    while (true) {
        const match = BQ_STEP_REG.exec(rest);
        if (!match)
            break;
        depth += 1;
        bodyOffset += match[0].length;
        rest = rest.slice(match[0].length);
    }

    return { depth, bodyOffset, rest };
}

function tryMatchNestedFenceOpen(
    raw: string,
    bqDepth: number,
    bqRest: string,
    insideFootnoteDef: boolean,
): { fenceChar: '`' | '~'; fenceLen: number } | null {
    // Allow fences at top level (<4 spaces), inside blockquotes (after `>`),
    // inside lists (either on marker line or indented continuation), or inside footnotes.
    let candidate = bqRest;
    const listMatch = LIST_MARKER_PREFIX_REG.exec(candidate);
    if (listMatch) {
        candidate = candidate.slice(listMatch[0].length);
    }
    else if (bqDepth === 0) {
        if (/^ {4}/.test(raw) || /^\t/.test(raw)) {
            if (!insideFootnoteDef)
                return null;
            candidate = raw.replace(/^ {4}|^\t/, '');
        }
        else if (/^ {2,3}(?:`{3,}|~{3,})/.test(raw)) {
            candidate = raw.trimStart();
        }
    }

    const fenceMatch = FENCE_OPEN_REG.exec(candidate);
    if (!fenceMatch)
        return null;

    const fenceToken = fenceMatch[1];
    const fenceChar = fenceToken[0] as '`' | '~';
    const infoString = candidate.slice(fenceMatch[0].length);
    if (fenceChar === '`' && infoString.includes('`'))
        return null;

    return { fenceChar, fenceLen: fenceToken.length };
}

function splitLineOffsets(markdown: string): Array<{ text: string; start: number; end: number }> {
    const lines: Array<{ text: string; start: number; end: number }> = [];
    let pos = 0;
    while (pos <= markdown.length) {
        const nl = markdown.indexOf('\n', pos);
        if (nl === -1) {
            lines.push({
                text: markdown.slice(pos),
                start: pos,
                end: markdown.length,
            });
            break;
        }
        const lineEnd = nl > pos && markdown[nl - 1] === '\r'
            ? nl - 1
            : nl;
        lines.push({
            text: markdown.slice(pos, lineEnd),
            start: pos,
            end: lineEnd,
        });
        pos = nl + 1;
        if (pos === markdown.length)
            break;
    }
    return lines;
}

function findInlineRefsInLine(lineText: string): Array<{ id: string; start: number; end: number }> {
    const refs: Array<{ id: string; start: number; end: number }> = [];
    let i = 0;

    while (i < lineText.length) {
        const ch = lineText[i];

        // Skip backslash-escaped characters so `\[^1]` stays literal.
        if (ch === '\\') {
            i += 2;
            continue;
        }

        // Skip backtick inline code spans (matching exact opening/closing backtick count).
        if (ch === '`') {
            let tickLen = 1;
            while (i + tickLen < lineText.length && lineText[i + tickLen] === '`')
                tickLen += 1;

            let j = i + tickLen;
            let closed = false;
            while (j < lineText.length) {
                if (lineText[j] === '`') {
                    let closeLen = 1;
                    while (j + closeLen < lineText.length && lineText[j + closeLen] === '`')
                        closeLen += 1;
                    if (closeLen === tickLen) {
                        i = j + closeLen;
                        closed = true;
                        break;
                    }
                    j += closeLen;
                }
                else {
                    j += 1;
                }
            }
            if (closed)
                continue;
            // Unclosed backtick sequence is literal text.
            i += tickLen;
            continue;
        }

        if (ch === '[' && lineText[i + 1] === '^') {
            const closeIdx = lineText.indexOf(']', i + 2);
            if (closeIdx > i + 2) {
                const candidate = lineText.slice(i + 2, closeIdx);
                const nextChar = lineText[closeIdx + 1];
                if (/^\d+$/.test(candidate) && nextChar !== ':') {
                    refs.push({
                        id: candidate,
                        start: i,
                        end: closeIdx + 1,
                    });
                    i = closeIdx + 1;
                    continue;
                }
            }
        }

        i += 1;
    }

    return refs;
}

/**
 * Rewrite inline numeric footnote references (`[^N]`) inside a single Markdown
 * paragraph/heading string using a precomputed mapping, skipping inline code spans
 * and backslash escapes.
 */
export function renumberNumericRefsInInlineText(
    text: string,
    idMap: ReadonlyMap<string, string>,
): string {
    if (!text || idMap.size === 0)
        return text;

    const lines = splitLineOffsets(text);
    const edits: ITextReplacement[] = [];

    for (const line of lines) {
        for (const ref of findInlineRefsInLine(line.text)) {
            const mapped = idMap.get(ref.id);
            if (mapped && mapped !== ref.id) {
                edits.push({
                    start: line.start + ref.start,
                    end: line.start + ref.end,
                    value: `[^${mapped}]`,
                });
            }
        }
    }

    if (edits.length === 0)
        return text;

    return applyReplacements(text, edits);
}

function applyReplacements(source: string, edits: ITextReplacement[]): string {
    if (edits.length === 0)
        return source;

    const sorted = [...edits].sort((a, b) => a.start - b.start);
    let result = '';
    let cursor = 0;

    for (const edit of sorted) {
        if (edit.start < cursor)
            continue;
        result += source.slice(cursor, edit.start) + edit.value;
        cursor = edit.end;
    }

    result += source.slice(cursor);
    return result;
}

/**
 * Pure two-phase renumbering of pure-numeric GFM footnotes (`[^1]`, `[^2]`, ...)
 * by inline appearance order. Skips closed Frontmatter, fenced/indented code
 * blocks, and inline code spans. Named footnotes (`[^rfc-2119]`, etc.) stay
 * byte-identical.
 */
export function renumberNumericFootnotes(markdown: string): IFootnoteRenumberResult {
    if (!markdown)
        return { markdown, changed: false, mapping: [] };

    const lines = splitLineOffsets(markdown);
    if (lines.length === 0)
        return { markdown, changed: false, mapping: [] };

    let lineIndex = 0;

    // Skip closed leading Frontmatter (---, +++, ;;; or {...}).
    const firstTrimmed = lines[0].text.trim();
    if (firstTrimmed in FRONTMATTER_DELIM_MAP) {
        const closeReg = FRONTMATTER_DELIM_MAP[firstTrimmed];
        for (let i = 1; i < lines.length; i++) {
            if (closeReg.test(lines[i].text)) {
                lineIndex = i + 1;
                break;
            }
        }
    }
    else if (firstTrimmed === '{') {
        for (let i = 1; i < lines.length; i++) {
            if (/^\}[ \t]*$/.test(lines[i].text.trim())) {
                lineIndex = i + 1;
                break;
            }
        }
    }

    const refOccurrences: Array<{ id: string; start: number; end: number }> = [];
    const defOccurrences: Array<{ id: string; start: number; end: number }> = [];

    let activeFenceChar: '`' | '~' | null = null;
    let activeFenceLen = 0;
    let activeFenceBqDepth = 0;
    let consecutiveBlankLines = 0;
    let insideFootnoteDef = false;

    for (; lineIndex < lines.length; lineIndex++) {
        const line = lines[lineIndex];
        const raw = line.text;
        const { depth: bqDepth, rest: bqRest } = stripLeadingBlockquotes(raw);

        if (activeFenceChar !== null) {
            if (bqDepth < activeFenceBqDepth) {
                activeFenceChar = null;
                activeFenceLen = 0;
                activeFenceBqDepth = 0;
            }
            else {
                const closeTarget = bqDepth >= activeFenceBqDepth
                    ? bqRest.trimStart()
                    : raw;
                const closeMatch = new RegExp(`^${activeFenceChar}{${activeFenceLen},}[ \\t]*$`).exec(closeTarget);
                if (closeMatch) {
                    activeFenceChar = null;
                    activeFenceLen = 0;
                    activeFenceBqDepth = 0;
                }
                continue;
            }
        }

        if (raw.trim() === '') {
            consecutiveBlankLines += 1;
            if (consecutiveBlankLines >= 2)
                insideFootnoteDef = false;
            continue;
        }

        const nestedFence = tryMatchNestedFenceOpen(raw, bqDepth, bqRest, insideFootnoteDef);
        if (nestedFence) {
            activeFenceChar = nestedFence.fenceChar;
            activeFenceLen = nestedFence.fenceLen;
            activeFenceBqDepth = bqDepth;
            if (bqDepth === 0 && !insideFootnoteDef)
                insideFootnoteDef = false;
            consecutiveBlankLines = 0;
            continue;
        }

        const defMatch = NUMERIC_DEF_LINE_REG.exec(raw);
        if (defMatch) {
            const indent = defMatch[1];
            const id = defMatch[2];
            defOccurrences.push({
                id,
                start: line.start + indent.length,
                end: line.start + indent.length + 3 + id.length, // `[^id]`
            });
            insideFootnoteDef = true;
            consecutiveBlankLines = 0;
            const bodyStartOffset = indent.length + 4 + id.length; // after `[^id]:`
            for (const ref of findInlineRefsInLine(defMatch[3])) {
                refOccurrences.push({
                    id: ref.id,
                    start: line.start + bodyStartOffset + ref.start,
                    end: line.start + bodyStartOffset + ref.end,
                });
            }
            continue;
        }

        const hasIndentedCodeLead = /^ {4}/.test(raw) || /^\t/.test(raw);
        if (insideFootnoteDef) {
            if (consecutiveBlankLines > 0 && !hasIndentedCodeLead)
                insideFootnoteDef = false;
            else if (consecutiveBlankLines === 0 && !(/^ {2,}|\t/.test(raw)))
                insideFootnoteDef = false;
        }

        consecutiveBlankLines = 0;

        // Skip top-level 4-space / tab indented code blocks (outside footnote continuations).
        if (!insideFootnoteDef && hasIndentedCodeLead)
            continue;

        for (const ref of findInlineRefsInLine(raw)) {
            refOccurrences.push({
                id: ref.id,
                start: line.start + ref.start,
                end: line.start + ref.end,
            });
        }
    }

    const idMap = new Map<string, string>();
    const mapping: IFootnoteRenumberMapping[] = [];
    let counter = 0;

    for (const ref of refOccurrences) {
        if (!idMap.has(ref.id)) {
            counter += 1;
            const target = String(counter);
            idMap.set(ref.id, target);
            mapping.push({ from: ref.id, to: target });
        }
    }

    // Assign orphan numeric definitions non-colliding sequential numbers after referenced IDs
    // so repeated renumber passes are idempotent (`changed: false`).
    for (const def of defOccurrences) {
        if (!idMap.has(def.id)) {
            counter += 1;
            const target = String(counter);
            idMap.set(def.id, target);
            mapping.push({ from: def.id, to: target });
        }
    }

    const edits: ITextReplacement[] = [];
    for (const ref of refOccurrences) {
        const mapped = idMap.get(ref.id);
        if (mapped && mapped !== ref.id) {
            edits.push({
                start: ref.start,
                end: ref.end,
                value: `[^${mapped}]`,
            });
        }
    }
    for (const def of defOccurrences) {
        const mapped = idMap.get(def.id);
        if (mapped && mapped !== def.id) {
            edits.push({
                start: def.start,
                end: def.end,
                value: `[^${mapped}]`,
            });
        }
    }

    if (edits.length === 0) {
        return {
            markdown,
            changed: false,
            mapping,
        };
    }

    return {
        markdown: applyReplacements(markdown, edits),
        changed: true,
        mapping,
    };
}
