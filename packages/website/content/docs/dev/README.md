# Developer Documentation

Inkiva is a pnpm monorepo. Run workspace commands from the repository root unless a command explicitly names a package directory.

## Workspace map

- **packages/desktop/** — Electron desktop application: main process, sandboxed preload, Vue 3 renderer, shared process contracts and desktop tests.
- **packages/inkivaya/** — zero-dependency TypeScript Markdown editor engine published inside the workspace as **@inkiva/inkivaya** (sole WYSIWYG kernel; replaces the retired `@muyajs/core`).
- **packages/export-renderer/** — headless Markdown to HTML/print renderer (**@inkiva/export-renderer**).
- **packages/kernel/**, **packages/doc-core/**, **packages/cli/**, **packages/mcp/** — plugin control plane, pure Markdown utilities, standalone CLI and `stdio` MCP server.
- **packages/website/** — Next.js product website and the source for the public user/developer documentation.

Do not use the old single-package `src/main`, `src/renderer`, `src/muya`, or removed `packages/muya` layout as a description of the current repository.

## Prerequisites

- Node.js **22.22.2 or later**.
- pnpm **10.x**. The root package manifest pins **10.33.4** through its packageManager field.
- Python **3.12 or later** for native modules.
- Windows: Visual Studio 2022 Build Tools with the required MSVC C++ components.
- macOS: Xcode Command Line Tools.

The known-good local Windows baseline recorded by the repository is Node.js 24.21.0, pnpm 10.33.4 and Python 3.12.x. CI pins its own versions: the default setup action, release workflow, and website deploy workflow all pin Node 24.19.0. Check the workflow files before changing these pins.

## Clone and install

~~~bash
git clone https://github.com/Bulls1986/Inkiva.git
cd Inkiva
corepack enable pnpm
pnpm install
~~~

On Windows, install the Visual Studio 2022 C++ build tools before installing dependencies. See the repository [environment guide](https://github.com/Bulls1986/Inkiva/blob/develop/docs/agent/ENVIRONMENT.md) for the exact native-toolchain checklist.

## Development

~~~bash
pnpm run dev
~~~

Run the desktop application from the workspace root. The desktop package owns the Electron main/preload/renderer build; the website and `@inkiva/inkivaya` editor engine are separate workspace packages.

When locale sources change, regenerate the minified locale bundles with the repository's minify-locales script from the workspace root.

## Build desktop packages

~~~bash
pnpm run build:win:x64
pnpm run build:mac:x64
pnpm run build:mac:arm64
~~~

The supported release targets are Windows x64 and macOS Intel/Apple Silicon. Linux is not a supported release platform.

For prerequisites, artifact layout, checksums and updater behavior, see [Build instructions](BUILD.md) and the [release process](RELEASE.md).

## Quality checks

~~~bash
pnpm lint
pnpm typecheck
pnpm test:unit
pnpm test:e2e
~~~

Use the focused test required by the change before the broader gate. The repository's normative test-first, worktree, CI and architecture rules are in [AGENTS.md](https://github.com/Bulls1986/Inkiva/blob/develop/AGENTS.md), [Testing](https://github.com/Bulls1986/Inkiva/blob/develop/docs/agent/TESTING.md) and [Architecture & release governance](https://github.com/Bulls1986/Inkiva/blob/develop/docs/agent/ARCHITECTURE_RELEASE.md).

## Architecture and implementation references

- [Architecture](ARCHITECTURE.md) — current monorepo and Electron process boundaries.
- [TypeScript](TYPESCRIPT.md) — package type ownership and checking.
- [IPC](IPC.md) — renderer/main contract and preload bridge.
- [Interface](INTERFACE.md) — current desktop shell.
- [Performance testing](PERFORMANCE.md) — profiling and formal gate entry points.
