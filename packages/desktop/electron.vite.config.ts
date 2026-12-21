import { resolve, dirname } from 'path'
import { readdirSync } from 'fs'
import { createRequire } from 'module'
import type { PluginOption } from 'vite'
import { defineConfig } from 'electron-vite'
import vue from '@vitejs/plugin-vue'
import svgLoader from 'vite-svg-loader'
import postcssPresetEnv from 'postcss-preset-env'
import Components from 'unplugin-vue-components/vite'
import { ElementPlusResolver } from 'unplugin-vue-components/resolvers'
import packageJson from './package.json' with { type: 'json' }
import { fileURLToPath } from 'url'

const __filename = fileURLToPath(import.meta.url)
const __dirname = dirname(__filename)

const ELEMENT_PLUS_CSS_RE =
  /(?:^|[/\\])element-plus[/\\](?:theme-chalk|es[/\\]components[/\\][^/\\]+[/\\]style)[/\\].*\.css$/i

/**
 * Wrap all Element Plus stylesheets (both entry and lazily-loaded async chunks)
 * inside `@layer element-plus` so unlayered quiet-surface / dark-theme overrides
 * in `index.css` always win the cascade regardless of chunk injection order.
 */
function layerElementPlusCssPlugin(): PluginOption {
  return {
    name: 'inkiva:layer-element-plus-css',
    enforce: 'pre',
    transform(code, id) {
      const cleanId = id.split('?', 1)[0]
      if (!ELEMENT_PLUS_CSS_RE.test(cleanId)) return null
      const trimmed = code.trim()
      if (!trimmed || trimmed.startsWith('@layer element-plus')) return null
      return {
        code: `@layer element-plus {\n${code}\n}`,
        map: null
      }
    }
  }
}

/**
 * Strip redundant .woff / .ttf fallback URLs from @font-face rules when the
 * same src declaration already provides a .woff2 source (e.g. KaTeX and
 * sequence-diagram). Single-source .woff / .ttf fonts (Open Sans, DejaVu Sans
 * Mono) have no .woff2 sibling and are preserved untouched.
 */
function dedupeWoff2FontFallbacksPlugin(): PluginOption {
  const fontFaceRe = /@font-face\s*\{[^}]*\}/gi
  const srcRe = /(\bsrc\s*:\s*)([^;}]+)([;}])/i
  const woff2Re = /\.woff2(?:[?#][^)'"\s]*)?(?=[)'"\s]|$)/i
  const fallbackUrlRe = /\burl\(\s*(['"]?)[^)'"]*?\.(?:woff|ttf)(?:[?#][^)'"]*)?\1\s*\)/i

  return {
    name: 'inkiva:dedupe-woff2-font-fallbacks',
    enforce: 'pre',
    transform(code, id) {
      const cleanId = id.split('?', 1)[0]
      if (!cleanId.endsWith('.css')) return null

      let changed = false
      const next = code.replace(fontFaceRe, (block) => {
        const match = srcRe.exec(block)
        if (!match) return block

        const [fullSrc, prefix, value, suffix] = match
        if (!woff2Re.test(value)) return block

        const kept = value
          .split(/,(?![^()]*\))/)
          .map(part => part.trim())
          .filter(part => part.length > 0 && !fallbackUrlRe.test(part))

        if (kept.length === 0) return block

        const updatedSrc = `${prefix}${kept.join(', ')}${suffix}`
        if (updatedSrc === fullSrc) return block

        changed = true
        return block.replace(fullSrc, updatedSrc)
      })

      return changed ? { code: next, map: null } : null
    }
  }
}

const MERMAID_ELK_CHUNK_RE = /[/\\]mermaid[/\\]dist[/\\]chunks[/\\]mermaid\.core[/\\]elk-[^/\\]+\.mjs$/
const VIRTUAL_MERMAID_ELK_ID = '\0inkiva:mermaid-elk-stub'

const require = createRequire(import.meta.url)
const mermaidCoreChunksDir = resolve(dirname(require.resolve('mermaid')), 'chunks/mermaid.core')
const mermaidDagreChunkFile = readdirSync(mermaidCoreChunksDir).find(
  file => file.startsWith('dagre-') && file.endsWith('.mjs')
)
const mermaidDagreChunkPath = mermaidDagreChunkFile
  ? resolve(mermaidCoreChunksDir, mermaidDagreChunkFile)
  : null

/**
 * Keep Mermaid's Dagre core while delegating the ~2.6 MB ELK layout chunk
 * to Dagre so legacy `flowchart-elk` / `layout: elk` documents still render.
 */
function excludeMermaidElkPlugin(): PluginOption {
  return {
    name: 'inkiva:exclude-mermaid-elk',
    enforce: 'pre',
    resolveId(source, importer) {
      if (source === '@mermaid-js/layout-elk') {
        return VIRTUAL_MERMAID_ELK_ID
      }
      if (importer && source.startsWith('./elk-') && importer.includes('mermaid')) {
        return VIRTUAL_MERMAID_ELK_ID
      }
      return null
    },
    load(id) {
      if (id === VIRTUAL_MERMAID_ELK_ID || MERMAID_ELK_CHUNK_RE.test(id)) {
        if (mermaidDagreChunkPath) {
          return `export { render } from ${JSON.stringify(mermaidDagreChunkPath)};`
        }
        return 'export const render = () => { throw new Error("Dagre layout fallback unavailable") };'
      }
      return null
    }
  }
}

export default defineConfig({
  main: {
    // --> Bundled as CommonJS
    // externalizeDepsPlugin() basically externises all the dependencies from being bundled during build - treating them as runtime dependencies
    // electron-vite still builds the main and preload processes into commonJS
    // hence, we need to "exclude" (in order to NOT externalise) ESonly modules so that they can be converted to commonJS and can be required() afterwards correctly
    build: {
      externalizeDeps: {
        // Inline all pure-JS dependencies into out/main/index.js; only externalize
        // the 4 native / executable-script packages that must resolve from node_modules.
        include: ['@vscode/ripgrep', 'ced', 'font-list', 'native-keymap']
      }
    },
    define: {
      INKIVA_VERSION: JSON.stringify(packageJson.version),
      INKIVA_VERSION_STRING: JSON.stringify(`v${packageJson.version}`)
    },
    resolve: {
      alias: {
        '@': resolve(__dirname, 'src/renderer/src'),
        '@inkiva/doc-core': resolve(__dirname, '../doc-core/src/index.ts'),
        '@inkiva/export-renderer': resolve(__dirname, '../export-renderer/src/index.ts'),
        '@inkiva/inkivaya/headless': resolve(__dirname, '../inkivaya/src/headless.ts'),
        '@inkiva/inkivaya': resolve(__dirname, '../inkivaya/src/index.ts'),
        '@inkiva/kernel': resolve(__dirname, '../kernel/src/index.ts'),
        common: resolve(__dirname, 'src/common'),
        '@shared': resolve(__dirname, 'src/shared')
      },
      extensions: ['.mjs', '.ts', '.js', '.json']
    }
  },
  preload: {
    // --> Bundled as CommonJS
    // With sandbox: true the renderer's preload can only `require('electron')`
    // (plus a few built-ins). Inline `pathe` (ESM-only) so the bundled preload
    // doesn't try to require it from node_modules at runtime.
    build: {
      externalizeDeps: {}
    },
    resolve: {
      alias: {
        '@': resolve(__dirname, 'src/renderer/src'),
        '@inkiva/doc-core': resolve(__dirname, '../doc-core/src/index.ts'),
        '@inkiva/export-renderer': resolve(__dirname, '../export-renderer/src/index.ts'),
        '@inkiva/inkivaya/headless': resolve(__dirname, '../inkivaya/src/headless.ts'),
        '@inkiva/inkivaya': resolve(__dirname, '../inkivaya/src/index.ts'),
        '@inkiva/kernel': resolve(__dirname, '../kernel/src/index.ts'),
        common: resolve(__dirname, 'src/common'),
        '@shared': resolve(__dirname, 'src/shared')
      },
      extensions: ['.mjs', '.ts', '.js', '.json']
    }
  },
  renderer: {
    // --> Bundled as ES Modules
    // The renderer runs in a sandboxed Chromium context (contextIsolation: true,
    // nodeIntegration: false, sandbox: true). All Node access must go through
    // the preload → IPC bridge. Aliasing `path` → `pathe` lets the shared
    // `common/*` helpers and muya keep their `import path from 'path'`
    // statements without pulling in Node's path module. `pathe` always uses
    // `/` separators and handles Windows drive letters correctly.
    assetsInclude: ['**/*.md'],
    // Some bundled deps (e.g. `custom-event` via `dragula`) reference the
    // Node-only `global` at module load — undefined in a sandboxed renderer.
    // Substitute it with `globalThis` at build time so the imports don't
    // throw before Vue mounts.
    define: {
      global: 'globalThis'
    },
    resolve: {
      alias: {
        '@': resolve(__dirname, 'src/renderer/src'),
        '@inkiva/doc-core': resolve(__dirname, '../doc-core/src/index.ts'),
        '@inkiva/export-renderer': resolve(__dirname, '../export-renderer/src/index.ts'),
        '@inkiva/inkivaya/headless': resolve(__dirname, '../inkivaya/src/headless.ts'),
        '@inkiva/inkivaya': resolve(__dirname, '../inkivaya/src/index.ts'),
        '@inkiva/kernel': resolve(__dirname, '../kernel/src/index.ts'),
        common: resolve(__dirname, 'src/common'),
        '@shared': resolve(__dirname, 'src/shared'),
        path: 'pathe'
      },
      extensions: ['.mjs', '.ts', '.js', '.json', '.vue']
    },
    optimizeDeps: {
      include: ['pathe'],
      esbuildOptions: {
        define: {
          global: 'globalThis'
        }
      }
    },
    plugins: [
      vue(),
      svgLoader(),
      layerElementPlusCssPlugin(),
      dedupeWoff2FontFallbacksPlugin(),
      excludeMermaidElkPlugin(),
      Components({
        resolvers: [ElementPlusResolver({ importStyle: 'css' })]
      })
    ] as PluginOption[],
    css: {
      postcss: {
        plugins: [
          postcssPresetEnv({
            stage: 0,
            features: {
              'nesting-rules': true,
              // Electron ships Chromium, which supports CSS Cascade Layers
              // natively. Preserve `@layer element-plus` so lazily injected
              // component styles stay below unlayered dark-theme overrides.
              'cascade-layers': false,
              // Electron ships Chromium, which supports CSS logical properties
              // natively. Leave them untouched so `padding-inline-start` /
              // `inset-inline-start` mirror correctly under `dir="rtl"` instead
              // of being down-compiled to hard-coded LTR physical props (#4673).
              'logical-properties-and-values': false
            }
          })
        ]
      }
    }
  }
})
