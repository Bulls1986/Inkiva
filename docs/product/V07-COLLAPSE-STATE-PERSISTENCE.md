# V07 — cross-session heading collapse state (F5/F6) — stage record

[Back to product index](README.md)

Scope: v0.7.0 F5–F6 only. No PDF, page numbers, missing-image placeholders or copy
changes are touched here.

## Implemented

| Piece | Behaviour |
|---|---|
| `main/documentState/collapseStateStore.ts` | Records keyed by platform file identity (`dev`+`ino`), versioned JSON in `userData`, serialized read-modify-write, atomic replace, corrupt file treated as empty. No identity → nothing read or written. A failed write rejects without damaging the previous record. |
| `main/documentState/collapseStateService.ts` | Application-wide store; synchronous write inside the IPC handler so a collapse followed by an immediate quit is already durable. `rekeyIfSameDocument` migrates a record after an app save only when the identity captured before the write still holds at the moment of writing. |
| `main/filesystem/index.ts` | Captures the identity before the atomic write, re-reads it immediately before, and delegates the migrate/skip decision to `rekeyIfSameDocument`. |
| `renderer/src/services/collapseRestore.ts` | Ancestor key chain derived from document order with the engine's own key; a heading restores only on a unique key+level+ancestor match, everything else stays expanded and is reported stale. |
| `editor.vue` | Restores once per document when the outline exists, persists on every collapse change, discards an async restore whose document id/path changed meanwhile, and attaches session-only state when a first save gives an untitled document a path. |

## Evidence (Windows x64, development build, production IPC, no stubs)

`collapse-persistence.spec.ts` — real quit + relaunch with a shared `--user-data-dir`:

| Case | Expectation |
|---|---|
| Collapse, quit immediately, relaunch | still collapsed, sibling expanded |
| Same path replaced by a different file | expanded |
| Copy with identical content | expanded |
| App atomic save, then relaunch | still collapsed |
| Moved/renamed within the same volume | still collapsed |
| Corrupt store | opens expanded, document usable |


Unit: store (11, including write-failure recovery), matching (8), ancestors (4),
rekey race (5).

## Conflict and lifecycle strategy

- **Multiple windows**: each window writes the whole record for its document, so
  the last completed write wins; there is no field-level merge. This is the
  intended strategy, but it is **not yet verified end to end**: an attempt to run
  two Electron processes against one `--user-data-dir` fails at launch (the
  second instance cannot use that profile), so the case has to be driven through a
  second BrowserWindow inside one process, which is not written yet.
- **Quit while a change is in flight**: the main process writes synchronously
  while handling the IPC message, so the record is durable before the window can
  close.
- **Write failure** (read-only profile, disk full): the store rejects, the
  renderer swallows it, the session keeps working and the previous record stays
  readable.

## Guards with tests but no failing-first proof

`rekeyIfSameDocument` now has direct unit tests (unchanged identity migrates;
external replacement, missing identity, unchanged inode and vanished file do
not). The late-restore guard in the editor is **not** covered by a controlled
race test yet: its predicate is inline, and no deterministic failing test was
produced for it. It is not claimed as verified behaviour.

## Not done

- Untitled document first-save association: implemented via a path watcher, but no
  Electron test yet (the native save dialog has to be stubbed).
- Multi-window concurrency: strategy defined, no valid test yet (see above).
- Late-restore race: no controlled test (see above).
- Local E2E runs must start from a clean process table: leaked Electron processes
  from an interrupted run pushed the same suite into timeouts twice.
- A replacement between the last identity check and the write itself cannot be
  distinguished from the app's own write.
- macOS APFS and real devices are not tested (user decision); network/cloud drives
  are unknown.

## Architecture diagnosis follow-up (head 7bec7a8e → fixed here)

The diagnosis found that the earlier fixes addressed symptoms:

| Issue | Root cause confirmed by the diagnosis | Fix |
|---|---|---|
| D1 restored collapses lost on the next launch | the pre-restore programmatic clear fired `heading-collapse-change`, which persisted the fully expanded state before the record was read | programmatic changes (restore, clear, tree replacement) now never persist; only a user collapse does |
| D2 a document without a record inherited the previous document's collapse | Muya re-uses heading keys when it replaces the tree, and that event was filed under the already-switched new document, so the session cache and the next write carried the old document's state | the tree-replacement event is ignored (it is not a user action), and a document without a session record is reset to expanded programmatically |
| D3 an inserted identical heading collapsed the wrong section | uniqueness was only counted on the current side | identity (text + level + ancestor texts) must be unique on BOTH sides; an ambiguous record is not pruned, it is kept for a later unambiguous document |
| late read overwrote newer intent | only document id/path were checked | each restore carries a document activation generation and is discarded when the user collapsed something meanwhile or another document was activated (covers A→B, A→B→A and same-document settlement) |

## Evidence

Red first, production path, real quit/relaunch (`collapse-regressions.spec.ts`):

| Case | Before | After |
|---|---|---|
| D1 pruning a stale key keeps the restored collapses (3 launches) | failed | passes |
| D2 a document without a record stays expanded (switch and switch back) | failed (test precondition also fixed) | passes |
| D3 inserted identical heading stays expanded | passes (insert); the 2→1 delete case failed | passes |

Full set: `collapse-regressions` + `collapse-persistence` + `collapse-multiwindow`
= 11 cases, all green on Windows x64 with a clean process table:

- restart after collapse + immediate quit; same-path replacement; identical copy; app atomic save then restart; same-volume move; corrupt store
- second window in the same process on the same file: whole-record last write wins, store stays valid JSON, relaunch shows the later window's state
- untitled document: first save binds the snapshot, relaunch restores it

Unit: 33 assertions across five collapse specs (store, write-failure recovery,
text identity, both-sides ambiguity, rekey race). `vue-tsc` 0 errors; full-repo
eslint 0 errors.

## Remaining boundaries

- A window where the application's own save replaces the file between the last
  identity check and the write cannot be distinguished from an external one.
- Two windows writing simultaneously: the last completed write wins for the whole
  document; there is no field-level merge (verified for sequential writes).
- Network/cloud drives and macOS APFS are untested; macOS real devices are out of
  scope by decision.
- Very large documents: recovery is verified with the sample documents used here,
  not a 200+ heading document.

## Acceptance follow-up: D4, D5, D6 (head `301b9829` + this change)

The independent acceptance pass found two blockers after D1–D3 were fixed. The
root causes below were established by recording the real event sequence in the
running renderer (temporary `console` traces through a Playwright listener, all
removed before this commit), not by reading the code alone.

**D4 — an untitled document inherited the previous document's collapse.**
Trace: the tree replacement emitted `heading-collapse-change` with
`documentContentSwitching` true (correctly ignored), and
`maybeRestoreCollapseFromDisk` was reached for the new document with an empty
path. That branch returned immediately, so nothing ever cleared the engine state
Muya had carried over from the previous tree. Fix: the pathless branch now
resets the engine to expanded programmatically and marks the document settled.

**D5 — a late restore overwrote a newer user collapse.** The trace showed two
separate faults, and the second one is why the first fix attempt failed:
1. The revision token was sampled after `await load`, so a toggle made while the
   read was open was invisible. Sampling alone was not enough.
2. Comparing documents' snapshots cannot distinguish "the user changed this" from
   "this is the document's initial state", so a toggle made *before* the read
   started was still overwritten. Fix: real user events record which heading keys
   the user actually toggled (`userTouchedByDocument`), and the restore preserves
   those keys while applying the record to the rest. The whole-result discard on
   revision is gone; identity and activation generation still discard.
3. A toggle made before the restore settled also wrote a snapshot that lacked the
   stored headings, erasing them on disk (verified: the store ended up with
   `installation: expanded`). Fix: no write is issued until the document's restore
   decision is final; a pending write is flushed once, merged with the restored
   state.

**D6 — untitled first save then relaunch.** Reproduced as passing once D4 was
fixed, which confirms the acceptance failure was a consequence of D4's inherited
state rather than a separate first-save binding defect. The case is now part of
the suite so it cannot silently regress.

### Evidence

Production path, real launch/quit, no stubs except the native save dialog in D6.
The only test seam is `INKIVA_COLLAPSE_LOAD_DELAY_MS`, which holds the store read
open so a late response can be exercised; it is off unless set and has no
production effect.

Red before the fixes (commit `301b9829`): D4 and D5 failed, D6 passed.
Green after (`collapse-acceptance-d4d5.spec.ts` + the earlier suites): 14/14,
covering D4/D5/D6, D1/D2/D3, the six persistence scenarios and both multi-window
cases. Unit: 33 passed. `vue-tsc`: 0 errors. ESLint: 0 errors.

## Re-verification follow-up: D8 identity and D7 quit flush

The independent re-verification of `fad4abf1` found one blocker and one narrow
window. Both were reproduced before the fix.

**D8 — a same-path replacement inherited the old record.** The identity key was
`device:inode`, and ext4 reuses the inode number when a file is deleted and
recreated at the same path. Measured on this machine with a 20-iteration probe
(`rm` + write at the same path):

| filesystem | inode reused | birth time differs | old key still equal |
|---|---|---|---|
| Windows NTFS | 0/20 | — (new inode) | 0/20 |
| WSL ext4 | **20/20** | **20/20** | 20/20 before the fix, **0/20 after** |

The key is now `device:inode:birthtime`. It is an additional component, never a
claim of proof: when the filesystem reports no birth time (`0n`) the key keeps
the older `device:inode` shape, so a record written where it is reported can
never match a file read where it is not — the document opens expanded. Same-volume
move keeps device, inode and birth time, so it still restores; an application
atomic save still migrates through `rekeyIfSameDocument`; a copy still has its own
inode. Records written by the previous format simply never match, which is the
approved "expanded" fallback for an unmerged feature.

macOS/APFS is untested (real devices out of scope by decision); APFS reports a
birth time, so the same key shape applies, but the inode-reuse behaviour there is
not measured.

**D7 — a collapse made while the record was loading was lost by quitting
immediately.** Holding the read open and quitting right after a toggle lost that
toggle, because the write had been deferred until the restore settled. A window
that is unloading cannot await anything, and writing its whole snapshot would have
erased the headings the record still held. Now the renderer hands main only the
headings the user actually toggled (`mt::collapse-state::stage`), and main merges
them into the stored record on `before-quit`. Verified on the real path: after an
immediate quit the record holds both `Installation` (from the stored record) and
`Configuration` (the user's newer toggle), and the relaunch shows both.

### Evidence

- Red: `collapse-d7-exit-flush.spec.ts` failed on the parent commit (store still
  held the seed record); `collapse-identity.spec.ts` failed because two files with
  the same device and inode but different birth times produced the same key.
- Green: 15/15 collapse E2E (D7, D4/D5/D6, D1/D2/D3, six persistence scenarios,
  two multi-window cases), 37 unit assertions in six specs, `vue-tsc` 0 errors.
- `editor.vue` line endings were normalised to the repository's CRLF: the diff
  against the merge base drops from 8251 changed lines to 332, so the review now
  sees only the semantic change.
- 200+ heading documents remain unverified: the virtualised last section's
  collapse control cannot be mounted from the test side (four approaches tried by
  QA, three here); 40 headings are covered.

## D9: an unconfirmed identity must not fall back to a weaker key

Re-verification ran the real `fileIdentity` and store against real filesystems and
found the hole left by D8. On ext4 and tmpfs the inode is reused 20/20 when a file
is deleted and recreated at the same path, and the birth time separated those cases
20/20 — but **not every filesystem reports a birth time**: WSL drvfs (`/mnt/c`)
reports `birthtimeNs = 0`, as do NFS and older kernels. With the old fallback the
key was then a bare `device:inode`, so a replacement that reused the inode matched
the previous record and the new file opened with the old document's collapsed
sections (store end-to-end collision, reproduced by QA).

The identity now returns **null when no birth time is reported**, which is the
approved "identity cannot be confirmed → open expanded" contract. Consequences,
stated plainly:

- Filesystems that report no birth time lose cross-session collapse entirely. That
  is the intended trade: opening expanded is safe, assuming sameness is not.
- `device:inode:birthtime` is still not proof. Two limits remain and are not
  claimed to be solved: a coarse filesystem timestamp (FAT's 2s granularity) can
  collide, and an inode reused by a file created within the same timestamp tick
  cannot be told apart. Neither was constructed on a real filesystem here.
- A record written by an earlier build (`device:inode` or `device:inode:birthtime`
  before this change) never matches, so those documents open expanded once.
- Same-volume move keeps device, inode and birth time and still restores; an
  application atomic save still migrates through `rekeyIfSameDocument`.
- macOS/APFS remains untested by decision; it reports a birth time, but whether it
  reuses inodes is not measured here.

## CI: the e2e job was cancelled by its own budget, not by a failing test

The run on `6c764509` ended with 444 passed, 15 skipped, 0 failed, and the job
still marked cancelled. Per-step timings from the Actions API over the last twelve
runs of this workflow:

| step | duration |
|---|---|
| Install System Dependencies | 1.7m |
| setup + postinstall + build | 1.3m |
| Run E2E Tests | 9.5m – 12.0m |
| total job | 11.1m – **15.2m** |

The ceiling was 15 minutes and the worst measured run was 15.2m, so the job was
cancelled while its tests had already finished.

The measurement is recorded here, but the workflow's ceiling was **left at 15
minutes**: raising it is not authorized, so the change that had been pushed on this
branch was reverted to `origin/develop`. Until the budget is decided a Linux E2E
run of this suite can still be cancelled after its tests pass; the job needs a
budget that fits 11.1–15.2m. No assertion was relaxed and no suite was skipped.

## D10-D12: the quit flush was bound to a path, not to a file

Architecture review reproduced three boundaries with the production store:

- **D10 — a fresh profile lost the flush.** `mergeSync` read the state file
  unconditionally; with no file yet the read threw, the error was swallowed and the
  flush became a no-op, so the last collapse before quitting was lost on a first run.
  A missing file is now treated as an empty store.
- **D11 — an older staged write overwrote a newer save.** The staged snapshot was
  applied at quit with no notion of age, so a collapse staged while the record was
  loading won over a later save that had already stored "expanded". Each staged
  write now carries the time it was staged, and the merge is refused when the stored
  record is newer.
- **D12 — a replacement at the same path inherited the staged headings.** Staging
  is keyed by pathname and the flush resolved the identity at quit time, so a file
  deleted and recreated at that path received the previous document's headings. The
  staged entry now records the identity of the file that was open, and the flush
  drops it when that identity is gone or different.

Red on `89b717ce`: `collapse-quit-flush.spec.ts` — 5 of 6 tests failed (missing
file, newer save, replacement, unconfirmed identity). Green after the fix: that spec
plus the three existing collapse store specs, 27 tests. The remaining limit is
unchanged and not claimed to be fixed: staging is still keyed by path in the
renderer's IPC message, so the binding is only as good as the identity captured when
the window unloads.

## D13: Ctrl/Cmd+End must stop at the last visible content

Independent re-verification found that with the document's trailing section
collapsed, Ctrl/Cmd+End did nothing: the caret fell back to the first block and the
viewport stayed at the top. `lastContentInDescendant()` returns the last block in the
tree, which is inside the collapsed section. Manual scrolling and the outline were
unaffected, and the collapsed state on disk was correct — the defect was one
navigation entry point.

The mechanism is **inferred, not confirmed by a debugger**: on the virtualised path the
hidden endpoint is excluded from the mounted set, and `TextSelection._updateSelection`
does contain a fallback to the first block when an endpoint cannot be resolved; on the
non-virtualised path a hidden node can still be connected to the DOM. The two observed
symptoms therefore are not attributed to one explicit fallback.

`ScrollPage.lastVisibleContentInDescendant()` now walks the top-level blocks
backwards, skips every index hidden by a collapsed section, and returns that block's
last content. A collapsed heading stays visible, so a fully collapsed tail resolves
to its heading, and nothing is expanded by the navigation.

The landing rule, shared by the virtualised and non-virtualised paths:

- The input is the top-level block index plus the merged hidden ranges. The TOC, DOM
  visibility and the mounted set are deliberately not consulted.
- A block that is off screen but not covered by a collapsed section is still a valid
  landing target.
- Consecutive collapsed sections of the same level resolve to the last heading that is
  still visible.
- A trailing heading covered by an ancestor's collapse is skipped.
- When one root heading covers the whole document, both ends land on that heading —
  End with the text offset at its length, Home at 0 (a hidden range can never start at
  index 0, so Home keeps its existing behaviour).
- The navigation never expands a section, and the generic `first/lastContentInDescendant`
  and `setCursor` behaviour is unchanged.

Scope: applies to any document size, not only large virtualised ones; the trigger is
the collapsed trailing section, not a restart (a restart only reproduces it because
the state is restored at load).

**Correction after independent re-verification (short documents).** The first version
of the helper consulted only the hidden *ranges*, and those are only maintained on the
virtualised path: on a short, non-virtualised document the collapsed section hid its
blocks, no range was registered, the early return handed back the last — hidden — block,
and Ctrl/Cmd+End again landed on an empty block. Reproduced 5/5 in the real app (short
document, trailing section without a child heading, two trailing collapses, one root
covering everything, no trailing blank line), each with the caret on "(empty)".
`lastVisibleContentInDescendant()` now derives visibility from collapse *model* data —
the heading sections' index ranges and the set of collapsed headings — in addition to the
hidden ranges, and `_isInsideCollapsedSection()` answers that question without touching
the DOM, the TOC or the mounted set. The E2E suite `collapse-end-key-short.spec.ts` keeps
those five cases.

**Second correction (two-stage sequence).** Collapsing the tail, pressing Ctrl/Cmd+End
onto the collapsed heading, expanding and pressing it again landed on "(empty)" again:
expanding materialises the editor's trailing empty paragraph, which is covered by neither
a range nor a collapsed section, so it won as the last visible block.

The walk now skips exactly one shape: a trailing empty **paragraph** (the editor's end
sentinel). Everything else stays a valid target, including editable structures whose text
is empty - an empty fenced code block, or a list whose last item is empty. A first attempt
filtered on "has text" for every block and was narrowed after architecture review showed
it moved the caret out of an empty code block and out of a list with an empty last item;
both are now E2E cases (collapse-end-key-structures.spec.ts). The two-stage sequences
(Z with a trailing blank line, W without) stay in collapse-end-key-short.spec.ts.

Red → green: `packages/muya/src/__tests__/headingCollapseEndKey.spec.ts` — 4 of 5
tests failed on `2d7a8306` (trailing heading, consecutive collapsed tail, whole tail
collapsed, Home direction); green after the fix, with the collapse state and Markdown
unchanged. The same spec also covers the controls the architecture review asked for:
no collapse at all, a collapsed middle section, a trailing heading covered by an
ancestor's collapse, and one root heading covering the whole document (End at its text
length, Home at 0, section still collapsed). E2E `collapse-end-key-240.spec.ts` covers collapse → quit → relaunch →
Ctrl+End reaching `Section 0240` with `aria-expanded=false`, then expanding and
reaching `Child body 0240.`

Not fixed here (separate, still open): the outline's own End key selects a row that
is not the model's last one and Enter then jumps to a wrong position.
