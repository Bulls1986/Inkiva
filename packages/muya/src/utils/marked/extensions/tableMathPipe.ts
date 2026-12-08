import type { Lexer, MarkedExtension, Token, Tokens } from 'marked';

const MATH_PIPE_MASK = '\uE000INKIVA_MATH_PIPE\uE000';
const MATH_PIPE_MASK_RE = /\uE000INKIVA_MATH_PIPE\uE000/g;

function isEscaped(src: string, index: number): boolean {
    let slashes = 0;
    for (let i = index - 1; i >= 0 && src[i] === '\\'; i--)
        slashes++;
    return slashes % 2 === 1;
}

function isValidInlineMathClose(line: string, closeIndex: number): boolean {
    const prev = closeIndex > 0
        ? line[closeIndex - 1]
        : '';
    if (prev === ' ' || prev === '\t')
        return false;

    const after = line[closeIndex + 1] ?? '';
    return after === '' || /[\s?!.,:|)\]]/.test(after);
}

function findInlineMathClose(line: string, openIndex: number, delimLen: 1 | 2): number {
    const startContent = openIndex + delimLen;
    if (delimLen === 1) {
        const next = line[startContent] ?? '';
        if (next === '' || next === ' ' || next === '\t' || next === '$')
            return -1;
    }

    for (let i = startContent; i < line.length; i++) {
        if (line[i] !== '$' || isEscaped(line, i))
            continue;

        if (delimLen === 2) {
            if (line[i + 1] === '$')
                return i;
            continue;
        }

        if (line[i + 1] === '$') {
            i++;
            continue;
        }

        if (isValidInlineMathClose(line, i))
            return i;
    }

    return -1;
}

function maskLineMathPipes(line: string): string {
    if (!line.includes('$') || !line.includes('|'))
        return line;

    let result = '';
    let i = 0;
    let inBacktickCount = 0;

    while (i < line.length) {
        const ch = line[i];

        if (ch === '\\') {
            result += line.slice(i, i + 2);
            i += 2;
            continue;
        }

        if (ch === '`') {
            let run = 0;
            while (line[i + run] === '`')
                run++;
            if (inBacktickCount === 0)
                inBacktickCount = run;
            else if (inBacktickCount === run)
                inBacktickCount = 0;
            result += line.slice(i, i + run);
            i += run;
            continue;
        }

        if (inBacktickCount === 0 && ch === '$') {
            const delimLen: 1 | 2 = line[i + 1] === '$'
                ? 2
                : 1;
            const closeIdx = findInlineMathClose(line, i, delimLen);
            if (closeIdx > i) {
                const body = line.slice(i + delimLen, closeIdx);
                const maskedBody = body.replace(/(?<!\\)\|/g, (m, offset: number) =>
                    isEscaped(body, offset)
                        ? m
                        : MATH_PIPE_MASK);
                const delim = '$'.repeat(delimLen);
                result += `${delim}${maskedBody}${delim}`;
                i = closeIdx + delimLen;
                continue;
            }
        }

        result += ch;
        i++;
    }

    return result;
}

/**
 * Mask unescaped `|` inside `$...$` / `$$...$$` on contiguous table candidate
 * lines at the start of `src` so Marked's `splitCells` does not split inline
 * math formulas across columns.
 */
function maskLeadingTableMathPipes(src: string): string {
    const lines = src.split('\n');
    let modified = false;

    for (let i = 0; i < lines.length; i++) {
        const line = lines[i];
        if (i > 0 && line.trim() === '')
            break;
        if (!line.includes('|'))
            break;

        const masked = maskLineMathPipes(line);
        if (masked !== line) {
            lines[i] = masked;
            modified = true;
        }
    }

    return modified
        ? lines.join('\n')
        : src;
}

function unmaskTokenTree(tokens: Token[] | undefined): void {
    if (!tokens)
        return;

    const stack: Token[] = [...tokens];
    while (stack.length > 0) {
        const token = stack.pop()!;
        if (typeof token.raw === 'string' && token.raw.includes(MATH_PIPE_MASK))
            token.raw = token.raw.replace(MATH_PIPE_MASK_RE, '|');

        const textCarrier = token as { text?: unknown; tokens?: Token[] };
        if (typeof textCarrier.text === 'string' && textCarrier.text.includes(MATH_PIPE_MASK))
            textCarrier.text = textCarrier.text.replace(MATH_PIPE_MASK_RE, '|');

        if (Array.isArray(textCarrier.tokens))
            stack.push(...textCarrier.tokens);
    }
}

interface IQueueEntry {
    src: string;
    tokens: Token[];
}

function getInlineQueue(lexer: Lexer): IQueueEntry[] | undefined {
    const candidate = Reflect.get(lexer, 'inlineQueue');
    return Array.isArray(candidate)
        ? (candidate as IQueueEntry[])
        : undefined;
}

function unmaskTableToken(
    table: Tokens.Table,
    inlineQueue?: IQueueEntry[],
    queueStart = 0,
): void {
    table.raw = table.raw.replace(MATH_PIPE_MASK_RE, '|');
    for (const cell of table.header) {
        cell.text = cell.text.replace(MATH_PIPE_MASK_RE, '|');
        unmaskTokenTree(cell.tokens);
    }
    for (const row of table.rows) {
        for (const cell of row) {
            cell.text = cell.text.replace(MATH_PIPE_MASK_RE, '|');
            unmaskTokenTree(cell.tokens);
        }
    }
    if (inlineQueue) {
        for (let i = queueStart; i < inlineQueue.length; i++) {
            const entry = inlineQueue[i];
            if (typeof entry.src === 'string' && entry.src.includes(MATH_PIPE_MASK))
                entry.src = entry.src.replace(MATH_PIPE_MASK_RE, '|');
        }
    }
}

export default function tableMathPipeExtension(): MarkedExtension {
    return {
        tokenizer: {
            table(this: { lexer: Lexer }, src: string) {
                if (!src.includes('$') || !src.includes('|'))
                    return false;

                const maskedSrc = maskLeadingTableMathPipes(src);
                if (maskedSrc === src)
                    return false;

                const baseProto = Object.getPrototypeOf(this) as {
                    table?: (src: string) => Tokens.Table | undefined;
                };
                const baseTable = baseProto?.table;
                if (typeof baseTable !== 'function')
                    return false;

                const inlineQueue = getInlineQueue(this.lexer);
                const queueStart = inlineQueue
                    ? inlineQueue.length
                    : 0;

                const token = baseTable.call(this, maskedSrc);
                if (!token)
                    return false;

                unmaskTableToken(token, inlineQueue, queueStart);
                return token;
            },
        },
        walkTokens(token: Token) {
            unmaskTokenTree([token]);
        },
    };
}
