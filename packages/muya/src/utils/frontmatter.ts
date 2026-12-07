export interface IYamlFrontmatterAnalysis {
    valid: boolean;
    keys: string[];
    count: number;
}

const CLOSED_YAML_FRONTMATTER_REG = /^\uFEFF?---[ \t]*(?:\r?\n([\s\S]*?))?\r?\n---[ \t]*(?:\r?\n|$)/;
const TOP_LEVEL_YAML_KEY_REG = /^(?:"([^"]+)"|'([^']+)'|([A-Za-z0-9_.-]+))\s*:(?:\s|$)/;

/**
 * Strip a closed leading YAML frontmatter block (`--- ... ---`) for word-count exclusion.
 * Unclosed or non-leading blocks are left intact.
 */
export function stripYamlFrontmatterForWordCount(markdown: string): string {
    if (!markdown)
        return markdown;

    const match = CLOSED_YAML_FRONTMATTER_REG.exec(markdown);
    if (!match)
        return markdown;

    return markdown.slice(match[0].length);
}

/**
 * Validate a YAML frontmatter body strictly without external YAML dependencies.
 * Never throws; invalid or non-YAML blocks return `{ valid: false, keys: [], count: 0 }`.
 */
export function analyzeYamlFrontmatter(text: string, style = '-'): IYamlFrontmatterAnalysis {
    if (style !== '-' && style !== 'yaml')
        return { valid: false, keys: [], count: 0 };

    if (!text || !text.trim())
        return { valid: false, keys: [], count: 0 };

    const lines = text.split(/\r?\n/);
    const keys: string[] = [];
    let braceDepth = 0;
    let bracketDepth = 0;
    let inBlockScalarIndent: number | null = null;

    for (const rawLine of lines) {
        if (/^\t/.test(rawLine))
            return { valid: false, keys: [], count: 0 };

        const trimmed = rawLine.trim();
        if (!trimmed || trimmed.startsWith('#'))
            continue;

        const indent = rawLine.length - rawLine.trimStart().length;

        if (inBlockScalarIndent !== null) {
            if (indent > inBlockScalarIndent)
                continue;
            inBlockScalarIndent = null;
        }

        if (indent === 0 && braceDepth === 0 && bracketDepth === 0) {
            const keyMatch = TOP_LEVEL_YAML_KEY_REG.exec(trimmed);
            if (!keyMatch)
                return { valid: false, keys: [], count: 0 };

            const keyName = (keyMatch[1] ?? keyMatch[2] ?? keyMatch[3] ?? '').trim();
            if (keyName)
                keys.push(keyName);

            const rest = trimmed.slice(keyMatch[0].length).trim();
            if (/^[|>][+-]?\d*$/.test(rest)) {
                inBlockScalarIndent = 0;
                continue;
            }
        }
        else if (indent > 0 && keys.length === 0) {
            return { valid: false, keys: [], count: 0 };
        }

        // Track unclosed quotes and flow collection delimiters on non-block-scalar lines.
        let quote: '\'' | '"' | null = null;
        for (let i = 0; i < rawLine.length; i++) {
            const ch = rawLine[i];
            if (quote === '"') {
                if (ch === '\\') {
                    i += 1;
                    continue;
                }
                if (ch === '"')
                    quote = null;
                continue;
            }
            if (quote === '\'') {
                if (ch === '\'' && rawLine[i + 1] === '\'') {
                    i += 1;
                    continue;
                }
                if (ch === '\'')
                    quote = null;
                continue;
            }

            if (ch === '#' && (i === 0 || /\s/.test(rawLine[i - 1])))
                break;

            if (ch === '"' || ch === '\'') {
                quote = ch;
            }
            else if (ch === '{') {
                braceDepth += 1;
            }
            else if (ch === '}') {
                braceDepth -= 1;
                if (braceDepth < 0)
                    return { valid: false, keys: [], count: 0 };
            }
            else if (ch === '[') {
                bracketDepth += 1;
            }
            else if (ch === ']') {
                bracketDepth -= 1;
                if (bracketDepth < 0)
                    return { valid: false, keys: [], count: 0 };
            }
        }

        if (quote !== null)
            return { valid: false, keys: [], count: 0 };
    }

    if (braceDepth !== 0 || bracketDepth !== 0 || keys.length === 0)
        return { valid: false, keys: [], count: 0 };

    return {
        valid: true,
        keys,
        count: keys.length,
    };
}
