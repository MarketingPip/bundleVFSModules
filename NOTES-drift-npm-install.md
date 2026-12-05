# NOTES: fix/drift-npm-install — install deps in the Node Drift workflow

## Defect
Scheduled workflow "Node Drift" (`.github/workflows/drift.yaml`, Mondays
06:00 UTC) failed its last two runs identically — run 45218420126
(2026-11-23) and run 46474205955 (2026-11-30) — at step "Node 26
baseline": `node parity/drift/run-baseline.mjs` exits 2 with
`refusing: cannot resolve 'memfs' from ... — the worktree has no usable
node_modules.` The export-surface diff step succeeds (needs no memfs), so
the workflow got the export diff but never produced any baseline/oracle
artifacts. The detector's weekly drift signal was dead for 2 weeks.

## Root cause (read from live main `942f597a`)
`drift.yaml` has NO dependency-install step — `actions/checkout@v4` gives
a bare tree, and `memfs` is a `dependencies` entry in `package.json`.
`parity/drift/run-baseline.mjs:390-398` preflights with
`createRequire(<worktree>/package.json).resolve("memfs")` and refuses
before staging. There is NO `package-lock.json` on main, so `npm ci` is
unavailable.

## Fix (this PR, `drift.yaml` only)
Add an "Install dependencies" step right after Checkout:
`npm install --omit=dev`.
- Minimal install decided from what the drift path actually imports:
  `run-baseline.mjs` / `run-oracle.mjs` / `export-diff.mjs` import only
  `node:` builtins; the shims they load import 9 packages, all in
  `dependencies` (memfs, pako, dns-packet, magic-string, minimatch,
  set-cookie-parser, acorn-walk, als-browser,
  @bjorn3/browser_wasi_shim). `--omit=dev` installs exactly
  `dependencies` and skips the jest/vitest/esbuild dev deps this job
  never touches (no jest, no full parity suite here).
- `run.yaml` untouched: its fork-checkout issue is a maintainer
  trust-boundary decision, explicitly not for a lane PR.

## Local proof (worktree `~/workspace/worktrees/drift-npm-install`,
branch `fix/drift-npm-install`, base `942f597a`)
- Repro (clean worktree, no node_modules): exact drift.yaml invocation
  shape `--target 26 --node26-src ~/workspace/local/node-26-src
  --worktree . --jobs 2` → exit 2, verbatim refusal. Reproduces CI.
- Post-fix (node_modules symlinked from the vite7 checkout, local
  verification only): preflight passes; scoped baseline `--modules os`
  stages the 26.13.1 tree, runs, restores `parity/node-test/` clean.
  See `~/workspace/goals/node-parity-sweep-bundlevfsmodules-runtime/hidden_files/drift-npm-install-proof.log`.
- Footprint: `tests/ondemand-require.test.js` — diff is drift.yaml +
  this NOTES file, both in the test's ALLOWED list (drift.yaml is the
  single named `.github/` exception).

## CI
- The drift workflow triggers on schedule/manual dispatch only, NOT on
  PRs — CI on this PR cannot exercise `drift.yaml` end-to-end.
- Expected shape on a fork PR: Parity job green (workflow-only change;
  the Parity job runs 6 modules that don't need node_modules), build job
  RED at "Checkout repo" — the KNOWN fork-checkout error from PR #564
  (`run.yaml` checks out the branch from upstream, where it does not
  exist), NOT a code verdict. Verdict is on Parity only.
- No fork dispatch of the drift workflow was attempted: a full drift run
  is long and cannot be bounded cheaply; the scoped local baseline is
  the proof.
