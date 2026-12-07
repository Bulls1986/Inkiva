// @vitest-environment happy-dom

import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import { MarkdownToState } from '../../src/state/markdownToState';
import StateToMarkdown from '../../src/state/stateToMarkdown';

interface ICorpusEntry {
    id: number;
    filename: string;
    repo: string;
    commit: string;
    sourcePath: string;
    license: string;
    bytes: number;
    sha256: string;
    features: string[];
}

interface ICorpusManifest {
    version: number;
    description: string;
    count: number;
    entries: ICorpusEntry[];
}

const corpusDir = path.join(
    path.dirname(fileURLToPath(import.meta.url)),
    'fixtures',
    'git-fidelity-corpus',
);

const manifest = JSON.parse(
    fs.readFileSync(path.join(corpusDir, 'manifest.json'), 'utf8'),
) as ICorpusManifest;

function normalizeLf(markdown: string): string {
    return markdown.replace(/\r\n?/g, '\n').replace(/\n+$/, '\n');
}

function roundTrip(markdown: string, trimCodeEmpty = false): string {
    const states = new MarkdownToState({
        footnote: false,
        math: true,
        isGitlabCompatibilityEnabled: true,
        trimUnnecessaryCodeBlockEmptyLines: trimCodeEmpty,
        frontMatter: true,
    }).generate(markdown);
    return new StateToMarkdown({ listIndentation: 1 }).generate(states);
}

describe('git fidelity corpus (BL-018 Stage A)', () => {
    it('locks all 20 external OSS fixtures with matching SHA-256 and required feature coverage', () => {
        expect(manifest.count).toBe(20);
        expect(manifest.entries).toHaveLength(20);

        const covered = new Set<string>();
        for (const entry of manifest.entries) {
            const bytes = fs.readFileSync(path.join(corpusDir, entry.filename));
            const actualSha = crypto.createHash('sha256').update(bytes).digest('hex');
            expect(bytes.length).toBe(entry.bytes);
            expect(actualSha).toBe(entry.sha256);
            for (const feature of entry.features)
                covered.add(feature);
        }

        const requiredFeatures = [
            'lf',
            'crlf',
            'multi-blank',
            'mixed-list-markers',
            'plus-list',
            'setext-heading',
            'table',
            'code-block-empty-lines',
            'html-block-empty-lines',
            'frontmatter',
            'two-space-hard-break',
            'literal-footnote-marker',
        ];
        for (const feature of requiredFeatures)
            expect(covered.has(feature)).toBe(true);
    });

    it.each(manifest.entries)(
        'gate 3 (idempotent re-save): [$id] $filename produces zero diff on second pass',
        (entry) => {
            const raw = fs.readFileSync(path.join(corpusDir, entry.filename), 'utf8');
            const firstPass = normalizeLf(roundTrip(normalizeLf(raw), false));
            const secondPass = normalizeLf(roundTrip(firstPass, false));
            expect(secondPass).toBe(firstPass);
        },
    );

    it('preserves YAML frontmatter followed directly by comments/headings (no blank-line skip)', () => {
        for (const filename of [
            '03-flink-sql-client.md',
            '04-flink-kafka.md',
            '05-flink-mem-setup.md',
            '06-flink-filesystem.md',
        ]) {
            const raw = fs.readFileSync(path.join(corpusDir, filename), 'utf8');
            const states = new MarkdownToState({
                footnote: false,
                math: true,
                isGitlabCompatibilityEnabled: true,
                trimUnnecessaryCodeBlockEmptyLines: false,
                frontMatter: true,
            }).generate(raw);
            expect(states[0]?.name).toBe('frontmatter');
            const firstText = states[0] && 'text' in states[0]
                ? states[0].text
                : '';
            expect(firstText).not.toContain('<!--');
        }
    });

    it('preserves code block leading/trailing empty lines when trimUnnecessaryCodeBlockEmptyLines is false', () => {
        const raw = fs.readFileSync(path.join(corpusDir, '06-flink-filesystem.md'), 'utf8');
        const roundTripped = normalizeLf(roundTrip(normalizeLf(raw), false));
        expect(roundTripped).toContain('```sql\nCREATE TABLE');
        const withEmpty = '```ts\n\nconst a = 1;\n\n```\n';
        expect(roundTrip(withEmpty, false)).toBe(withEmpty);
    });

    it('preserves bullet markers (* / - / +), tilde fences, and Setext heading underline style', () => {
        const md = [
            'Title',
            '=====',
            '',
            '* star item',
            '- dash item',
            '+ plus item',
            '',
            '~~~ts',
            '',
            'const x = 1;',
            '',
            '~~~',
            '',
        ].join('\n');
        expect(roundTrip(md, false)).toBe(md);
    });

    it('gate 2: editing 1 paragraph line produces zero out-of-region diff on canonical corpus files', () => {
        const zeroRewriteFiles = [
            '16-vite-readme.md',
            '17-vitest-readme.md',
            '18-electron-readme.md',
            '19-braces-readme.md',
            '20-remark-gfm-readme.md',
        ];
        for (const filename of zeroRewriteFiles) {
            const raw = normalizeLf(fs.readFileSync(path.join(corpusDir, filename), 'utf8'));
            const states = new MarkdownToState({
                footnote: false,
                math: true,
                isGitlabCompatibilityEnabled: true,
                trimUnnecessaryCodeBlockEmptyLines: false,
                frontMatter: true,
            }).generate(raw);
            const targetIdx = states.findIndex(s => s.name === 'paragraph' && 'text' in s && s.text.length > 20);
            expect(targetIdx).toBeGreaterThan(-1);
            const originalText = (states[targetIdx] as { text: string }).text;
            const editedInput = raw.replace(originalText, `${originalText} [EDITED]`);
            const editedOutput = normalizeLf(roundTrip(editedInput, false));
            expect(editedOutput).toBe(normalizeLf(editedInput));
        }
    });
});
