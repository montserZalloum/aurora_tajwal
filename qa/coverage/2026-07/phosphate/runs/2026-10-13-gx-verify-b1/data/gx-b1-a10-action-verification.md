# A-10 action verification

Worker: gpt-6-luna/max, appropriate for new targeting UI behavior. Root reviewed the diff and integrated the opt-in smoke dispatch/catalogue. Build: e7e1553b plus QA action/test-ID changes; product rule semantics unchanged.

PASS: `pnpm -C tools/e2e actions:smoke -- --only a10-targeting` on guarded API 3621 / app 4621 / `tajwal_qa_gx_b1`. Environment variables select the draft set/site; no run-specific IDs are embedded in the shared smoke. Create and edit UI readbacks preserve ordered site + attendance-type conditions. SQL confirms targeting/parameters, then archive confirms only the returned draft ID is archived. Evidence: `screenshots/qb1-a10-target-array-{create,edit,archive}.png`, `sql/1791898727210-a10-targeting-smoke-rule-readback.txt`, `sql/1791898728607-a10-targeting-smoke-archive-readback.txt`.

BLOCKED — environment-setup: legacy `a10-code-refactor` fixture read returned `gradeLabel=null`; the only mutable system set's entity has zero active grades (eight tags). It stopped before action/create/write; no grade was manufactured. Evidence: `sql/1791898742322-smoke-a10-code-refactor-fixtures.txt`. Historical Lane L9 picker evidence is retained, with this regression coverage limit explicit.

Corrected harness attempts: listeners initially unavailable; missing private credential environment stopped authentication before mutation; a smoke assertion expected HTTP 200 for the edit POST's valid 201. The returned draft from that attempt was independently confirmed archived. None is a product defect.

Graph binding: canonical `aurora_tajwal` at `/Users/montaser/projects/corex-customers/tajwal`, index 5035b759, 62 commits stale; edited worktree `wt-gx-qb1`. `createRule`, `editRule`, `readRuleEditor` returned UNKNOWN; current-source search confirmed the shared smoke and two setup consumers. `fillAndSave` returned LOW with two direct action callers. Root's `smoke.ts` file impact returned UNKNOWN, supplemented by the package's `actions:smoke` CLI entry point and dispatch read; `ACTIONS.md` returned LOW, direct README consumer. No empty result was interpreted as unused. New SQL/Python oracle probes and this note are unindexed; their purpose is a one-time pricing-input audit, not reusable UI flow implementation.

Worker validation: `pnpm -C tools/e2e typecheck` and `git diff --check` passed after review fixes. Root final validation and graph change analysis will be recorded in REPORT.md.
