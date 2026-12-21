# Testing contract

[Back to AGENTS.md](../../AGENTS.md)

Testing is part of implementation.

## Red/green discipline

1. Write or adjust the focused regression test first, and identify the acceptance criterion or correctness contract it protects.
2. Run that focused test before changing production code. The runner must start, discover the intended test, enter the test body, and fail because the target product behavior is missing or incorrect.
3. Record executable Red evidence for resumable/high-risk work: exact command, intended test/spec, and the product-behavior assertion or failure that proves the Red state.
4. Only after valid Red evidence exists may production code change.
5. Make the focused test green with the smallest coherent implementation.
6. Run broader regression/E2E gates required by the affected subsystem and record the Green evidence.

Environment/bootstrap failure, missing dependencies, “0 tests”, test discovery failure, runner startup failure, timeout before the intended assertion, or unrelated existing failures are not red product evidence. See [ENVIRONMENT.md](ENVIRONMENT.md).

A test file merely existing before implementation, a static inspection suggesting it would fail, or a stage note claiming a “red signal” is not a substitute for an executed Red test. If closeout cannot show valid Red evidence, report the implementation as tested but **not strict TDD/test-first closure**; do not retroactively claim test-first compliance.

Never weaken assertions, remove scenarios, lower thresholds, or alter workloads to make a change pass.

## Lifecycle and memory evidence

For lifecycle/memory work, prove owner closure before interpreting process-memory numbers:

1. Prefer deterministic resource assertions such as listener/timer/task/instance/registry counts and stale-callback rejection.
2. Reproduce a product red test only after the intended test body is discovered and running; bootstrap/native-addon/runner failures are environment evidence.
3. Warm up JIT, lazy initialization and bounded product caches before measuring memory cycles.
4. When test-only GC is explicitly available, compare a multi-cycle post-GC series and growth trend; do not diagnose a leak from one before/after heap or RSS delta.
5. Distinguish reachable JS retention from expected cache, V8/Chromium allocator retention, native memory and environment noise.
6. If a broad gate fails outside the changed area, run the identical gate on the clean base before classifying it as a regression.

## Test layers

Use what the task requires:

- unit;
- integration;
- Electron E2E;
- packaged integration;
- release artifact contract;
- performance gate;
- stability/memory.

Typical commands:

```bash
corepack pnpm run test
corepack pnpm run test:unit
corepack pnpm run test:e2e
corepack pnpm run lint
corepack pnpm run typecheck
```

Focused Vitest:

```bash
# Full @inkiva/inkivaya suite (package keeps zero devDependencies; vitest lives in packages/desktop)
corepack pnpm --filter inkiva exec vitest run --root ../inkivaya
# Focused @inkiva/inkivaya spec
corepack pnpm --filter inkiva exec vitest run --root ../inkivaya <spec>
# or desktop package when applicable
corepack pnpm -C packages/desktop exec vitest run <spec>
```

Focused Playwright:

```bash
corepack pnpm -C packages/desktop exec playwright test <spec>
```

For editor correctness, explicitly cover selection/caret, IME, undo/redo, scrolling, outline/TOC, source mode, view modes, images/diagrams, and responsive behavior when affected.

For WYSIWYG TOC/navigation assertions, test the contract at the correct layer. The TOC model is authoritative for full logical ordering, while virtualized DOM contains only a mounted window. Normalize rendered heading text when comparing it with clean TOC labels because ATX heading DOM may include Markdown syntax markers. After a WYSIWYG TOC click, the requested heading must be aligned to the first visible content line (8px from the scroll container's top edge, with a 4px rendering tolerance), and the settled active TOC item must remain the requested heading. This applies at document boundaries too: if the natural scroll range is insufficient, the navigation implementation must provide the required scroll range; do not weaken the assertion to accept an earlier active heading.

## E2E efficiency and ownership

- Put a contract at the lowest-cost layer that can still observe the real failure mode. Keep Electron E2E for lifecycle/native-window/IPC/filesystem and real editor interaction contracts such as keyboard/focus/selection/IME/source-mode integration; do not use Electron merely to verify pure state or transformation logic.
- Keep unit-test dependency graphs narrow. If a test needs only a small store/service state surface, use a focused test double instead of importing a heavyweight application graph; avoid `vi.resetModules()` when dependencies are read at call time because repeated graph reloads can create parallel-suite timeout noise without improving isolation.
- Before adding a regression E2E, name the contract it protects and check whether an existing unit/integration/E2E already protects the same failure mode. A new historical bug does not automatically require a new full Electron flow.
- Treat fixed sleeps as debt, not as a default readiness mechanism. Prefer observable application state, DOM conditions, IPC/events, or bounded polling. For keyboard/input E2E, the driver promise only proves event dispatch; wait for the exact public editor state/Markdown contract before asserting when rendering/state propagation can lag under parallel load. Do not delete a sleep until the replacement condition proves the same contract, especially for debounce/history/negative-condition timing windows.
- When an E2E is specifically testing scroll/focus/selection ownership, account for Playwright actionability behavior: `locator.click()` and similar helpers may auto-scroll before dispatching the user action and thereby become a second scroll owner. Pre-position and verify the target, then use the raw mouse/keyboard gesture when auto-scroll would mask the product contract; assert the intended geometry precondition before judging the product result.
- Do not assume a trusted wheel/touch gesture maps to a fixed pixel displacement across Electron/Windows scheduling and device settings. For tests whose correctness depends on reaching a minimum displacement, use a bounded number of real gestures and measure the resulting public geometry after each one; stop once the stated precondition is reached, and keep the product assertion threshold unchanged.
- When diagnosing a scroll rollback, inventory **all** viewport writers, including geometry correction, deferred caret reveal, and selection-visibility handlers. A geometry correction can be locally correct while a later caret writer still overwrites newer user scroll intent; reproduce the ownership race before adding another correction layer.
- Reuse Electron lifetime only where isolation is explicit. File-level `beforeAll` reuse is acceptable when each case restores deterministic state; do not introduce cross-file process reuse merely to reduce launch count.
- Do not tune Playwright worker count or remove `serial` based on elapsed time alone. First prove tests do not share process/profile/filesystem/measurement state and that the runner has spare CPU/memory capacity.
- Keep performance sampling/diagnostic workloads out of the default correctness lane once an equivalent canonical performance lane owns them. Moving such a case is valid only when the diagnostic coverage still runs somewhere authoritative.
- Compare CI timing as a distribution, not one run. Use several same-workload successful runs (median plus range/outliers) before claiming a speedup or regression; shared runners can vary enough to invert a single before/after sample.
- Optimize setup/build duplication only after measuring the test body itself. If the test body dominates wall time, CI cache/artifact reuse is secondary and should not distract from test architecture.
- For package/release pipelines, measure native prep, application build, electron-builder packaging/compression, artifact transfer and smoke separately. Do not infer a packaging speedup from whole-job time on shared runners.
- Package/install/update smoke must consume the already-built artifact. A smoke stage that rebuilds or re-runs electron-builder is not artifact validation and hides duplicate work.
- Release artifact upload patterns must whitelist authoritative release metadata. Avoid broad globs such as `*.yml` when build/debug metadata may share basenames across platforms; assembly must fail closed on duplicate artifact names instead of silently overwriting.
- Keep release artifact assembly in one tested implementation reused by PR smoke and official release publication. Do not maintain a second inline shell version of the same merge/checksum contract.
- Architecture contract tests should assert required invariants rather than incidental workflow snippets. When a pipeline refactor changes implementation but strengthens the contract, update the test to encode the new invariant; do not delete the protection.
- Treat static launch call sites and dynamic E2E launch executions as different populations. Before lifecycle reuse, profile executed launches and classify fresh-process/profile isolation requirements per spec.
- Split Electron readiness timing into process/window launch, editor readiness and menu readiness before optimizing. A long total-launch tail may be editor bootstrap rather than Electron startup; process reuse cannot fix the wrong phase.
- A performance gate is release evidence only after the entire collector → raw report → metadata → evaluator chain has executed successfully on its claimed reference environment. Contract/unit tests and a green Fast Gate do not prove that absolute reference thresholds were ever calibrated.
- Keep scenario-scoped gate metrics separate from full-lifecycle runtime telemetry. Do not use a global runtime min/max/percentile as a scenario threshold unless the metric population contract explicitly defines that aggregation.
- High-volume scenarios must size telemetry retention above their proven worst-case event volume. A safety cap that silently drops late gate metrics is a measurement correctness defect, not a performance result.
- When a reference gate itself is untrustworthy, record it as test-infrastructure debt; do not reinterpret its failures as product regressions and do not relax thresholds to make release qualification pass.
