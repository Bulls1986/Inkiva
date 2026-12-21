# AGENTS.md

Repository entrypoint for coding agents working on Inkiva.

Inkiva is a document-first Markdown desktop editor. User documents must remain standard Markdown, and editor responsiveness/correctness outrank background work.

## Mandatory rules

1. Start non-trivial work from the latest intended base, normally `develop`, in one isolated task branch/worktree.
2. Before the first production-code mutation, complete the pre-mutation gate: read `docs/agent/TESTING.md` and `docs/agent/ARCHITECTURE_RELEASE.md`, identify the affected architecture boundaries, and obtain executable Red evidence for the target behavior. If the task touches an ARCH-governed boundary, also read the corresponding contract from `docs/architecture/README.md`.
3. Never weaken assertions, thresholds, workloads, sample counts, or scenarios to make tests/CI pass.
4. Never treat environment/bootstrap failure as product-code evidence.
5. For long-running work, allow **one active Job per logical operation**. Silence/timeout is not proof of failure; observe the existing Job first.
6. On the Windows Runner, enable pnpm through Corepack and NVM shims (`corepack enable pnpm`, then `nvm reshim`). After that, use bare `pnpm`; do not globally install pnpm.
7. Follow the Windows local-build/worktree runtime contract in `docs/agent/ENVIRONMENT.md`: reuse a known-good root dependency graph, keep source/build artifacts worktree-local, add only minimal package-local compatibility paths when legacy code/helpers require physical paths, and classify bootstrap/build/launch failures as environment evidence rather than product regressions.
8. A genuinely new environment problem may be explored once. Once solved, record the reusable diagnosis in `docs/agent/ENVIRONMENT_RECIPES.md` and stop re-exploring it; change the quick environment contract only when the high-frequency rule itself changes.
9. Record meaningful stages for architecture/performance/stability/high-risk editor work so a new session can resume without rediscovery.
10. PR created != merged; green CI job != every required correctness/performance/release gate passed.
11. At task closeout, summarize lessons learned and review existing guidance for overlap; merge/refine prior experience instead of adding duplicate rules. See `docs/agent/WORKFLOW.md`.

## Guides

Read only what the task needs.

| Topic | Guide |
|---|---|
| Task lifecycle, branch/PR discipline, stage records | [Workflow](docs/agent/WORKFLOW.md) |
| Windows Runner normal startup / readiness | [Environment quick contract](docs/agent/ENVIRONMENT.md) |
| Windows troubleshooting — open only for a matching symptom | [Environment recipes](docs/agent/ENVIRONMENT_RECIPES.md) |
| Unit/integration/Electron E2E, red/green evidence | [Testing](docs/agent/TESTING.md) |
| Benchmarks, Fast Gate, Before/After, thresholds | [Performance](docs/agent/PERFORMANCE.md) |
| Repository boundaries, code conventions, release rules | [Architecture & release](docs/agent/ARCHITECTURE_RELEASE.md) |
| Architecture governance/contracts — open only for architecture work | [Architecture index](docs/architecture/README.md) |
| Performance baselines/stages/history | [Performance index](docs/performance/README.md) |
| Benchmark inventory/trustworthiness | [Benchmark index](docs/benchmark/README.md) |
| Correctness/readiness/functional gates | [Correctness index](docs/correctness/README.md) |
| User-observable desktop/editor interaction behavior | [Product interaction index](docs/product/README.md) |
| Cross-domain engineering audits, release/version and public discovery | [Engineering index](docs/engineering/README.md) |
| Lifecycle/resource ownership, memory and stability | [Stability index](docs/stability/README.md) |

For comments, follow [.github/COMMENTING-GUIDELINES.md](.github/COMMENTING-GUIDELINES.md).

## Startup checklist

1. Identify task, base, branch, affected subsystem, and likely architecture boundary.
2. Inspect existing worktrees and active Jobs before creating/running anything.
3. For any task that may change production code, always read [Testing](docs/agent/TESTING.md) and [Architecture & release](docs/agent/ARCHITECTURE_RELEASE.md) before the first production mutation. Read other quick guides only when relevant; do not preload troubleshooting/history documents without a matching need.
4. If the change touches an ARCH-governed boundary (editor runtime, IPC, virtual surface, geometry, event bus, editor kernel public boundary, background scheduler/services, or legacy-boundary closure), open [Architecture index](docs/architecture/README.md) and read the specific contract before implementation.
5. For changes to user-observable desktop/editor behavior, open [Product interaction index](docs/product/README.md) and apply the relevant durable interaction contract before implementation.
6. Confirm the selected worktree is clean of unrelated work and environment-ready.
7. Reproduce the target behavior with an executed focused failing test and retain valid Red evidence; a missing/invalid Red gate blocks production-code mutation.
8. Create/update the stage record when the task is multi-stage or high-risk.

If a canonical environment path already exists, follow it directly. Do not repeat earlier experiments unless new evidence proves the documented path invalid.
