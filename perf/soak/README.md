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
