# Phase folder template

Every `phase-<n>-<slug>/` folder has exactly these five files. A session should be able to run the phase from them plus `CONVENTIONS.md`, opening the PRD only at the line ranges `references.md` names.

## `README.md` — the one-page brief for the orchestrator

1. **Objective** — two or three sentences: what is functional at the end of this phase that was not before.
2. **PRD mapping** — the PRD phase id and the module(s) from §2.3.
3. **Prerequisites** — previous phase gate green; decisions from `DECISIONS.md` this phase consumes (with the shipped default repeated); customer deliverables it depends on and what to do if they are absent.
4. **Scope** — in / out, explicitly. Out includes what a tempting adjacent phase owns.
5. **Deliverables** — the PRD §9 row for this phase expanded into a checklist, plus the third-meeting items the README matrix assigns here.
6. **Screens** — the rows from `screens.md`, with device class and what each needs from the API.
7. **Exit gate** — verbatim from PRD §9 (quote it), then a pointer to `gate.md`.
8. **Handoff** — what the next phase will read from this one (tables, projections, endpoints, fixtures).
9. **Risks** — the two or three things most likely to go wrong, from the PRD §10 and the third-meeting §5, and the mitigation.

## `spec.md` — the build specification

Written so an implementer with no other context can build a task from it. Sections:

1. **Domain model** — every table this phase creates, copied from PRD §3.2 **with the PRD's own comments kept**, plus the plan's additions (marked `PLAN:`). Columns, types per `CONVENTIONS.md` §3, constraints (`UNIQUE`, `CHECK`, `EXCLUDE`), grants, partitioning.
2. **Behaviour** — the functional design from PRD §5.x for this phase: algorithms, pseudocode, state machines, quoted or faithfully condensed, with `BR-*` / `FR-*` / `PRD-INV-*` ids kept. Include the worked numbers the PRD gives (they become golden tests).
3. **Rules engine touch points** — which rule kinds this phase implements, their parameters and defaults (from PRD §4.3), and what the completeness check must assert for them.
4. **API** — endpoints (from PRD §12.1 where present, otherwise following its nouns), request/response shapes at the field level, idempotency, preview-before-bulk, trace ids, errors.
5. **Frontend wiring** — per screen: the hooks/endpoints it consumes, the mutations it issues, the states it must show, what changes in the page file.
6. **Seeds and fixtures** — what `packages/seed-data` gains, which corpus files/scripts feed the tests (paths under `docs/files-sent-from-them`, `verification-scripts/`, `analysis/`).
7. **Non-functional** — the PRD §7 budgets and security rules that bite in this phase.
8. **Deviations** — anything where this spec departs from the PRD text and the reason (third-meeting decision, plan decision PD-n).

## `tasks.md` — the ordered task list

- Tasks are `P<n>-T<nn>`, sized for one implementer brief (≤ 2 h). Each has: title · owner (`orchestrator` or `implementer`) · wave · depends on · files (create/modify) · tests that must be green (paths) · definition of done · notes for the brief (the constraints to restate).
- **Wave 0 is always `orchestrator`** (Opus 5): schema/migrations shape, contracts, failing tests, seeds. Later waves may fan out.
- End with the **gate task** (`orchestrator`): run `gate.md` per ORCHESTRATION §9 (pre-walk checklist §9.1 first), record, hand off.

## `gate.md` — the acceptance checklist

1. The PRD exit-gate text, verbatim.
2. **Automated**: the exact test files (`api/test/gates/p<n>/…`, invariants, case ids) and the command (`pnpm gate:phase <n>`), each with what it proves.
3. **Manual**: the checks a human or the orchestrator performs in the running app (screens on real data, states), numbered. Each item names the **database it runs on** (a fresh isolated seeded DB, or `tajwal_dev` only for read-only or repeatable checks) and **any one-time state it consumes** (e.g. one posted batch per legal entity). The preamble lists every build step the walk needs (e.g. `pnpm -C app build:print`). When a ruling amends an item, the item is rewritten here before any walk (ORCHESTRATION §9.2 rule 1).
4. **Performance** budgets from PRD §7.1 that apply, with the dataset.
5. **Evidence to record** in `STATUS.md` (test counts, timings, hashes).

## `references.md` — where the truth is

Tables of `file · lines · what it holds · why this phase needs it`, for: `docs/PRD.md`, `docs/requirements.md`, `docs/screens.md`, the third-meeting analysis, `analysis/*`, `verification-scripts/*`, `docs/files-sent-from-them/*`, and `app/src/pages/<module>/*` (the prototype pages to wire). Line numbers as of commit `2894954`; say so.
