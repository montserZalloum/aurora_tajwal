---
name: tajwal-coverage-walks
description: Build a new live presentation walk for a real coverage case — one employee from qa/coverage/ shown click-by-click in the real app (tools/e2e/walks/<YYYY-MM>/<client>/<case>/), checked against the written-rule oracle, and recorded in tools/e2e/walks/COVERAGE.md. Use when the owner asks to "present" / "make a walk" / "add a coverage scenario" / "next employee case" for a client-month, to extend walks to a new client or month, or to review such a walk built by a lane.
---

# Coverage-case presentation walks

A walk replays ONE real employee's month from a `qa/coverage/` case in a headed Chrome window: brief card → the step runs in
the app, paused before every click (filling a form is one part, pressing save the next) → result card → handover when the
role changes. `--check` runs it headless and asserts the payslip against an independent oracle. Built 21 Oct 2026; the
first slice is Phosphate July 2026 (C02, C09, C13, C14).

Read first, every time: `tools/e2e/walks/COVERAGE.md` (what exists, what is not covered), `tools/e2e/walks/2026-07/phosphate/README.md`
(the worked example), and `qa/coverage/CASE-CATALOGUE.md` + the client-month's `qa/coverage/<YYYY-MM>/<client>/` runs.

## Layout (owner's design — keep it)

```
tools/e2e/walks/
  COVERAGE.md                      index: one row per case walk + "Not yet covered"
  present.sh <walk-dir> [flags]    entry point (flags: --check --rehearse --from=<id> --auto --show-setup)
  _presenter/                      shared engine — never copy it into a walk
  manual-wadi-nour/                fictional training walk (net 720.0875) — the regression for engine changes
  <YYYY-MM>/<client>/
    README.md                      environment, sources, the case table
    shared.ts                      this client-month's business journey (setup → roster → contract → punches → sheets → approvals → payroll → payslip)
    stack.env                      default WALK_BASE_DB for this client-month
    prepare-base.mjs               builds the client-month base DB by exact name
    build-inputs.mjs / derive-expected.py / verify-source.mjs
    <case>/  README.md  input.json  expected.json  steps.ts  walk.ts  tsconfig.json  files/
```

A new case in an existing client-month = a new `<case>/` folder (copy a sibling's `walk.ts`/`steps.ts`/`tsconfig.json`,
write `input.json`, regenerate expected + inputs). A new client-month = a new `shared.ts` modelled on Phosphate's, but with
that client's organisation, profile, patterns and environment — do not force another client through Phosphate's journey.

## Workflow

1. **Pick the case and person** (rules 1–3). Confirm the row is not already in COVERAGE.md.
2. **Reproduce the coverage run's environment on the CURRENT build** (rules 6–7): a client-month base DB built by exact name
   from `tajwal_qa_walk_cases_base` (never touch `tajwal_qa_manual_wadi_base`).
3. **Inputs**: the person's real rows only — punches from the real export (Phosphate July) or the run's synthetic punches,
   original columns/strings/duplicates/orphans kept, filtered to that person into `<case>/files/`.
4. **Oracle before payroll** (rules 4–5): `derive-expected.py` → `expected.json` with per-line provenance.
5. **Steps**: the visible show starts where the case matters; generic setup runs unseen (`--show-setup` shows it).
   Documented attendance decisions from the run (reversed pairs, missing punches, T-7 decisions) are visible, explained parts.
6. **Gates** (rule 9), then update the case README "Last check" and the COVERAGE.md row in the same change.
7. **Review and merge** (rules 10–12).

## Hard rules — each one is a mistake already made once

1. **Real identities.** Use the real employee name, number, badge and the real client/site/department names exactly as in
   the workbook/coverage run. Never invent fictional names (owner, 21 Oct: "use the real names not fictional"). Only
   `manual-wadi-nour` is fictional. The README references the coverage case id + workbook row.
2. **Pick people the coverage run actually drove through the UI.** Take the person from the run's UI cohort
   (Phosphate: `runs/2026-10-04-run-01/calc/ui-cohort.json`; other client-months: the run's cohort/journey-log). A person
   outside it has no documented attendance resolutions — the first lane picked four such people and C14 dead-ended on a
   1 July checkout nobody had resolved. Run-01's cohort per case: C02→E39, C09→E20, C13/C14→E25.
3. **Never invent an attendance resolution.** Every repair/completion/T-7 decision in a walk cites the run file + key that
   recorded it (e.g. `scripts/phos-d6-correct-reversed-pairs.ts#targets[0]`). Corrections happen in the UI, never by editing the
   device export.
4. **Oracle = the written rule, not the workbook.** Use the run's written-rule values (Phosphate `calc/expected.json` →
   `system_calculation`, `lines[*].system_by_written_rule`) and later verified retests where they supersede them (e.g. PD-697
   exact seconds instead of quarter hours). The workbook figure appears only as an extra "workbook said" column with the
   reason (SI-ids / G-ids). Comparing against `lines[*].workbook` produced three false FAILs.
5. **Independent expectations.** Never derive an expected value from implementation code or the app's own output — compute
   it from the written rules in `derive-expected.py` and cite sources per line. If app and oracle disagree, report expected vs
   actual classified (product / harness / environment / uncertain); never bend either side and never change product code in
   a walk lane.
6. **Income tax: a payslip must not end «محجوبة».** An active income-tax rule with no brackets halts every slip
   («شرائح الضريبة مفقودة», FR-PAY-4) on the current build, even though Phosphate run-01 (4 Oct) completed without brackets.
   Use the labelled **G-28 / TAX-JO2026** Jordan-2026 brackets under R-INCOME-TAX (copy
   `2026-07/phosphate/tax-workaround.json`, `confirmed=false`, labelled source), and derive the expected tax line
   independently the way Golden May run-01 did (`calc/build_expected.py#tax_from_monthly_base`). Net = written-rule net − that tax.
7. **Old run environments are not current environments.** Before copying a run's setup (tax, hire-date workaround, profile,
   leave tiers), check it still produces a computed payroll on today's build; label every workaround in the client-month README.
8. **Isolation.** Working DBs `tajwal_qa_walk_<month>_<client>_<case>`, bases `tajwal_qa_walk_<client>_base`; create/drop by
   EXACT name only (never `LIKE`/pattern); refuse anything not `tajwal_qa_walk_*`. The owner presents on ports 3640/4813 —
   lanes and your own checks use `WALK_API_PORT=3650 WALK_APP_PORT=4823`. Do not drop the owner's walk DBs unless asked.
9. **Gates, all run by you (not just reported by a lane):**
   - `tools/e2e/walks/present.sh <month>/<client>/<case> --check` PASS for every new/changed case — it must assert a
     completed payroll run, a computed (not halted) payslip, every case-relevant line, tax and net.
   - one `--rehearse` of a new case (prints every card/part — read it: a part per click, no part for selects/inputs).
   - after ANY change to `_presenter/` or a shared action: `WALK_BASE_DB=tajwal_qa_walk_cases_base tools/e2e/walks/manual-wadi-nour/stack.sh present --check` (net 720.0875).
   - typecheck every touched walk: `pnpm -C tools/e2e exec tsc --noEmit -p ../../tools/e2e/walks/<…>/tsconfig.json`.
   - app change (testid) → the screen's specs (`pnpm -C app exec vitest run test/pages/<screen>*`).
10. **Shared actions, not walk-local Playwright.** Reuse `@tajwal/e2e/actions` (`tools/e2e/ACTIONS.md`); a missing reusable
    action goes into `tools/e2e/actions/` with a smoke and a catalogue row. Waits must be deterministic: never
    `waitForLoadState('networkidle')` (the app holds `/api/events` open) — wait for the API response or a testid such as
    `p4-detail-ready`. Missing testids may be added in `app/src` with the Arabic-text fallback kept.
11. **Tracked tree stays clean.** Lane reports, gate logs and evidence go to `.e2e-artifacts/walks/` (ignored); the tracked
    record is the case README "Last check" line + the COVERAGE.md Status column. No "Delta n" / lane jargon in READMEs or
    COVERAGE.md; no links into ignored folders.
12. **Repetition is quiet.** Show one instance part by part and run the rest with `w.quietly(...)` (e.g. 16 daily sheets →
    the first shown, fifteen quiet) — otherwise the show has dozens of identical stops.

## Engine traps (`_presenter/`)

- Functions passed to `page.evaluate` / `addInitScript` must not contain named inner helpers or `const f = () =>` helpers:
  tsx wraps them in `__name()`, which the page lacks, and the failure is silent (e.g. the «ما أدخلناه» list came out empty).
- The overlay is an init script: it only reaches documents loaded after it is registered, so `open()` navigates to `/login`
  after attaching (the first tab is `about:blank` → blank window, keys dead).
- Click gates (`gates.ts`) pause pre-armed `waitForResponse/Request/Event` timers; a new kind of pre-armed wait must be added there.
- The app's `<Field>` puts an unlinked `<label>` beside the control; label lookup walks the wrapper. Fix labels there, not per walk.

## Delegating a walk lane

Follow `.claude/skills/tajwal-qa-orchestration/SKILL.md` for the model choice (owner may name one — an explicit owner choice
wins; 21 Oct gpt-6.1-sol/high worked). Mechanics:

- Worktree: `git worktree add <scratchpad>/wt-<name> -b walks/<name> main`; copy the root `.env`; any uncommitted live files
  the lane needs; `pnpm install --prefer-offline --frozen-lockfile && pnpm exec tsc -b`. Never let the lane touch the live tree.
- Dispatch detached: `nohup node ~/.codex/skills/codex-delegate/scripts/relay.mjs --brief <f> --cd <wt> --model <m> --effort <e> --sandbox danger-full-access --timeout 4h --out-dir <dir> > <log> 2>&1 & disown`; corrections go to the same thread with `--session <thread_id>` (from `events.jsonl` / `result.json`). An owner change mid-run: stop the relay, resume the session with the delta.
- The brief restates rules 1–12 and the gates; it names the cohort person per case and the oracle file + key — do not let
  the lane choose the person or the oracle.
- Review before reporting: rerun every `--check` yourself; read `git diff` of shared actions/app; check the expected-value
  derivation is independent (rule 5) and the tax workaround labelled (rule 6); grep the walks for "Delta" and for writes
  (`INSERT|UPDATE|DELETE`) outside `prepare-base.mjs`.
- Merge: `detect-changes` (project CLAUDE.md) → commit on the branch → if main has not moved, back up the live tree's
  superseded uncommitted copies to the scratchpad, `git checkout --` them and `git merge --ff-only`. Push only when asked.
