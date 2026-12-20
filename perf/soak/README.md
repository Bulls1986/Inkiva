# Performance fast gate

The pull-request performance workflow runs one bounded `pr-smoke` lane. It
collects real desktop actions and evaluates hard thresholds for 50k documents,
editing, scrolling, folder search, saving, diagrams, deferred images, memory,
and stability.

The lane requires twenty samples for standard declared metrics and sixty
post-warmup samples (after four unrecorded warmup cycles) for the `tabs.8.*`
tab-switch metrics (`tabs.8.warmSwitch`, `tabs.8.coldSwitch`, `tabs.8.switch`,
`tabs.8.freeze`), and fails closed when a metric, sample, or threshold is
missing. It has no scheduled run, manual long-run mode, or warning-only
comparison path.

Run the fast policy and evaluator tests locally with:

```sh
pnpm test:perf:fast
```

The workflow stores the raw trace capture and the evaluated report as build
artifacts. The canonical fast thresholds are in `thresholds-fast.json`.

## Inkivaya 30-Minute Soak Runner

`inkivaya-soak-runner.mjs` runs a parameterized Electron soak loop over a 500K
rich Markdown document (typing, scrolling, multi-tab switching, search, save,
periodic GC + JS Heap / RSS sampling) using semantic `data-*` selectors only.

Quick 1-minute smoke check:

```sh
env -u ELECTRON_RUN_AS_NODE node perf/soak/inkivaya-soak-runner.mjs \
  --repo . --duration-min 1 --kernel inkivaya --out-dir /tmp/inkivaya-soak-smoke
```

Full 30-minute soak run:

```sh
env -u ELECTRON_RUN_AS_NODE node perf/soak/inkivaya-soak-runner.mjs \
  --repo . --duration-min 30 --kernel inkivaya --out-dir /tmp/inkivaya-soak-30m
```

Outputs `soak-report.json` and `soak-report.md` with OLS
`heapLinearGrowthMbPerMin`, `crashCount`, `oomCount`, `hangCount`, per-operation
`p50/p95/p99/max` latency curves, and a fail-closed gate verdict.

Run the soak helper unit tests with:

```sh
node --test perf/soak/inkivaya-soak-runner.test.mjs
```
