# Architecture documents

[Back to AGENTS.md](../../AGENTS.md)

Open this index only for architecture/governance work. The root agent guide intentionally does not preload individual ARCH documents.

## Current governance

- [Architecture audit / governance sequence](ARCHITECTURE_AUDIT_2026-09.md) — original audit, risks and governance roadmap.
- [Architecture governance closure](ARCH-08-ARCHITECTURE-GOVERNANCE-CLOSURE-REPORT.md) — authoritative ARCH-01～08 closure state.

## Durable contracts

- [ARCH-01 — Editor runtime ownership/lifecycle](ARCH-01_EDITOR_RUNTIME_PROGRESS.md)
- [ARCH-02 — IPC contract](ARCH-02-IPC-CONTRACT.md)
- [ARCH-03 — Virtual surface contract](ARCH-03-VIRTUAL-SURFACE-CONTRACT.md)
- [ARCH-04 — Block geometry unification](ARCH-04-BLOCK-GEOMETRY-UNIFICATION.md)
- [ARCH-05 — Renderer event-bus contract](ARCH-05-EVENT-BUS-CONTRACT.md)
- [ARCH-06 — Muya public type boundary / legacy cleanup (historical — retired in PR #552)](ARCH-06-MUYA-PUBLIC-TYPE-BOUNDARY.md)
- [ARCH-07 — Background scheduler / services governance](ARCH-07-BACKGROUND-SCHEDULER.md)
- [ARCH-08 — Legacy patch debt / boundary closure](ARCH-08-LEGACY-PATCH-CLOSURE.md)

## Focused follow-up

- [v0.5 architecture TODO](V0.5-ARCHITECTURE-TODO.md) — historical v0.5 follow-up; implementation is recorded complete, but canonical CI validation remains pending in that record. Do not treat it as a current v0.5 release gate or mark it closed without updated evidence.
- [Async geometry invalidation fix](ASYNC_GEOMETRY_INVALIDATION_FIX.md)
- [Selection mapping contract](SELECTION-MAPPING-CONTRACT.md) — source-offset ↔ DOM-caret rules for hidden syntax and atomic inline tokens.

Read only the document relevant to the subsystem being changed. Historical planning is not automatically authoritative over later completed contracts/closure reports.

## v0.13.0 Kernel & Package Boundaries

- `packages/kernel` (`@inkiva/kernel`): zero-dependency control plane guarded by `scripts/kernel-boundary.test.mjs`.
- `packages/cli` & `packages/mcp`: standalone `@inkiva/cli` + `stdio` `@inkiva/mcp` guarded by `scripts/cli-mcp-boundary.test.mjs`.
- `packages/inkivaya` (`@inkiva/inkivaya`): sole zero-dependency WYSIWYG editor engine guarded by `scripts/inkivaya-boundary.test.mjs` (replaced the retired `packages/muya` / `@muyajs/core` package in PR #552).
- `test:arch:*` enforces all package isolation contracts (`inkivaya`, `recovery-history`, `doc-core`, `kernel`, `cli-mcp`).
