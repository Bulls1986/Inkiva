# TypeScript

Inkiva is a pnpm monorepo. The active desktop application, `@inkiva/inkivaya` editor engine, companion packages and website use TypeScript.

## Toolchain

- Node.js 22.22.2 or later.
- pnpm 10.x; the root packageManager pin is 10.33.4.
- TypeScript 6.x in the workspace.
- Vue 3 single-file components are checked with vue-tsc, not plain tsc alone.

The known-good local Windows baseline is Node.js 24.21.0, pnpm 10.33.4 and Python 3.12.x. See the repository environment guide for native build prerequisites.

## Package boundaries

| Package | Language and responsibility |
|---|---|
| packages/desktop | TypeScript and Vue 3; Electron main, preload, renderer, shared contracts and desktop UI |
| packages/inkivaya | TypeScript; zero-dependency Markdown/editor engine exported as `@inkiva/inkivaya` |
| packages/export-renderer | TypeScript; headless HTML/print renderer built on `@inkiva/inkivaya/headless` |
| packages/kernel | TypeScript; zero-dependency plugin control plane (`@inkiva/kernel`) |
| packages/doc-core | TypeScript; pure Markdown outline/token/context utilities (`@inkiva/doc-core`) |
| packages/cli, packages/mcp | TypeScript; standalone CLI and `stdio` MCP server |
| packages/website | TypeScript/React and Next.js website, including documentation rendering |

Keep types with the package and domain that owns the behavior. Do not move desktop-specific Electron types into `@inkiva/inkivaya`.

## Type ownership

- **packages/inkivaya/src/** owns the editor engine's public and internal types for Markdown parsing, document/block representation, transactions, snapshots and rendering.
- **packages/desktop/src/shared/types/** owns cross-process IPC contracts and types shared by main, preload and renderer.
- **packages/desktop/src/** feature modules own their local domain types; keep a type close to its only consumer unless it is genuinely shared.
- Vue component and renderer state types belong with their renderer feature; main-process filesystem/updater types remain in the main package.

The editor engine is the authority for Markdown representation semantics. Desktop must not create a parallel parser, duplicate the engine's block model or bypass package export boundaries.

## Editor engine public type boundary

The sole WYSIWYG editor package is **@inkiva/inkivaya** in **packages/inkivaya/** (exports `.` and `./headless`). Desktop code interacts with it through `EditorHostPort` and its public package exports rather than reaching into internal implementation files.

The former `@muyajs/core` boundary contract ([ARCH-06 — Muya public type boundary](https://github.com/Bulls1986/Inkiva/blob/develop/docs/architecture/ARCH-06-MUYA-PUBLIC-TYPE-BOUNDARY.md)) is retained as a historical record after `@muyajs/core` was retired in PR #552. Do not recreate `packages/muya` or the old `src/types/muya.d.ts` shim.

## IPC types

The IPC channel registry is **packages/desktop/src/shared/types/ipc.ts**. It owns channel names, directions and declared argument/return/event types. Some not-yet-migrated payloads intentionally remain unknown or broad; narrow them incrementally with focused contract tests rather than claiming every existing channel is deeply typed. See [IPC](IPC.md) and [ARCH-02](https://github.com/Bulls1986/Inkiva/blob/develop/docs/architecture/ARCH-02-IPC-CONTRACT.md).

## Type checking

Run the root typecheck from the repository root:

~~~bash
pnpm typecheck
~~~

The root script validates architecture/boundary contracts (`test:arch:inkivaya`, `test:arch:recovery-history`, `test:arch:doc-core`, `test:arch:kernel`, `test:arch:cli-mcp`), typechecks the companion packages and runs the desktop Vue/TypeScript check. To run `@inkiva/inkivaya` tests in isolation:

~~~bash
pnpm --filter inkiva exec vitest run --root ../inkivaya
~~~

For the complete quality gate, use:

~~~bash
pnpm check
~~~

## Practical rules

- Use **unknown** at untrusted or not-yet-migrated boundaries, then narrow it at the owning layer.
- Avoid adding **any** to bypass a missing contract; fix the contract or add a narrow adapter.
- Use vue-tsc for Vue single-file component checks.
- Keep shared IPC types in the shared contract package; do not import main-process implementation types into renderer code.
- Do not edit generated declaration output by hand.
- When changing a public package export, update the consumer and add a focused boundary test in the same change.
