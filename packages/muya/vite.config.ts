import { readdirSync } from 'node:fs';
import { createRequire } from 'node:module';
import { dirname, resolve } from 'node:path';
import libAssetsPlugin from '@laynezh/vite-plugin-lib-assets';
import dts from 'vite-plugin-dts';
import { defineConfig } from 'vitest/config';

import pkg from './package.json';

const require = createRequire(import.meta.url);
const mermaidCoreChunksDir = resolve(dirname(require.resolve('mermaid')), 'chunks/mermaid.core');
const mermaidDagreChunkFile = readdirSync(mermaidCoreChunksDir).find(
    file => file.startsWith('dagre-') && file.endsWith('.mjs'),
);
const mermaidDagreChunkPath = mermaidDagreChunkFile
    ? resolve(mermaidCoreChunksDir, mermaidDagreChunkFile)
    : null;
const MERMAID_ELK_CHUNK_RE = /[/\\]mermaid[/\\]dist[/\\]chunks[/\\]mermaid\.core[/\\]elk-[^/\\]+\.mjs$/;
const VIRTUAL_MERMAID_ELK_ID = '\0inkiva:mermaid-elk-stub';
// eslint-disable-next-line node/prefer-global/process
const rootDir = process.cwd();

export default defineConfig({
    build: {
        target: 'chrome70',
        outDir: 'lib',
        lib: {
            entry: resolve(rootDir, 'src/index.ts'),
            name: pkg.name,
            fileName: format => `${format}/index.js`,
            formats: ['es', 'umd', 'cjs'],
        },
    },
    test: {
        // Process CSS imports (including `?inline`) so the export path's
        // inlined base stylesheets resolve to real content under Vitest.
        // Without this Vitest defaults to `css: { include: [] }` and every
        // CSS import returns an empty string, which would silently mask the
        // PG7 offline-export regression in `parityExportHtml.spec.ts`.
        css: true,
        coverage: {
            include: ['src/**/*.ts'],
            reporter: ['html', 'text', 'json'],
            provider: 'istanbul',
        },
        // Default `vitest run` only picks up co-located unit tests under
        // `src/**/__tests__/`. The CommonMark / GFM spec conformance suites
        // live under `test/spec/` and are run via the `test:spec` scripts,
        // which use a dedicated `--config vitest.spec.config.ts` whose
        // `test.include` glob targets `test/spec/**/*.{spec,test}.ts`.
        // Keeping spec tests out of the default `pnpm test` keeps the
        // inner-loop fast and reports compliance pass-rate as its own
        // surface.
        include: ['src/**/__tests__/**/*.{spec,test}.ts'],
    },
    plugins: [
        {
            name: 'inkiva:exclude-mermaid-elk',
            enforce: 'pre',
            resolveId(source, importer) {
                if (source === '@mermaid-js/layout-elk')
                    return VIRTUAL_MERMAID_ELK_ID;
                if (importer && source.startsWith('./elk-') && importer.includes('mermaid'))
                    return VIRTUAL_MERMAID_ELK_ID;
                return null;
            },
            load(id) {
                if (id === VIRTUAL_MERMAID_ELK_ID || MERMAID_ELK_CHUNK_RE.test(id)) {
                    if (mermaidDagreChunkPath)
                        return `export { render } from ${JSON.stringify(mermaidDagreChunkPath)};`;
                    return 'export const render = () => { throw new Error("Dagre layout fallback unavailable") };';
                }
                return null;
            },
        },
        dts({
            entryRoot: 'src',
            outDirs: 'lib/types',
        }),
        libAssetsPlugin({
            outputPath: (url) => {
                return url.endsWith('.png') ? 'assets/icons' : 'assets/fonts';
            },
        }),
    ],
});
