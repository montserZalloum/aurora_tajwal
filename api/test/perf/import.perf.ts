import { describe, it } from 'vitest'

/**
 * `gate.md` §4 (line 169): «Import one BioTime month | ~80k punches incl. cleaning and
 * pairing | < 3 min | `perf/import.perf.ts`». Same figure, same source, at PRD §7.1
 * (`docs/PRD.md:2245`), which derives it in the row two above its own budget table
 * (`docs/PRD.md:2229`): «Punch events | ~2,000–2,600/day | ~80,000/month». PD-149
 * (`docs/phases/DECISIONS.md:347`) rules this file's shape; `gate.md`'s own §2a row for
 * it (line 128) restates the ruling beside the table it corrects.
 *
 * spec.md §2.2 (`docs/phases/phase-3-attendance/spec.md:217-230`) is the importer this
 * budget times: parse (`PunchSourceRunner.ingest`), then §2.5's cleaning
 * (`CleaningEngine.clean`, `:262-276`), then §2.6's pairing (`PairingService.pair`,
 * `:277-315`) — the three stages «incl. cleaning and pairing» names.
 *
 * ## Why this file throws instead of measuring
 *
 * Every other `perf/*.perf.ts` file in this wave measures a real, committed dataset against
 * its budget — `matloob-recompute.perf.ts` (phase 2) against `PERF_HEADCOUNT = 456`
 * contracts it seeds itself; `grid.perf.ts`/`cell-edit.perf.ts`/`paste.perf.ts` (this phase)
 * against the same 456×31 shutdown cohort. This file cannot do that, because **the dataset
 * the budget names does not exist in this tree.** The only BioTime corpus committed anywhere
 * in this repository is `TRANSACTION_JULY` (`api/test/fixtures/corpus/index.ts`) —
 * **1,560 punches** (`TRANSACTION_JULY.expected.punches`, PD-105/PD-128) — and the budget
 * is stated against **~80,000**. That is not a rounding gap; it is a dataset fifty-one times
 * larger, two orders of magnitude, and no scaling of the corpus turns one into the other:
 * `c1-cleaning-parameters.spec.ts` and `import-biotime-idempotent.spec.ts` (both landed,
 * wave 2) already exercise every cleaning and idempotency mechanism this pipeline has
 * *on that corpus* — see the boundary note below — and importing it again here would time
 * a run of 1,560 rows and report it as evidence about a run of 80,000.
 *
 * A file that did that would not be lying about its numbers — every count would reproduce
 * exactly — and that is precisely what makes it dangerous: it would read as `gate.md` §4
 * green, in a report a customer or an owner reads, for a budget the real month has never
 * once been asked to meet. Carried-forward 44 (`gate.md`'s own §2a, restated at PD-149) is
 * this exact failure mode from phase 2: three budgets were reported met against a database
 * where `rostering_day()` silently answered NULL for 208 of 286 contracts, and what made the
 * 673 ms uncitable afterwards was that nothing in that file's header said which tree — which
 * contracts, which coverage — the number came from. This header says it plainly instead:
 * **there is no 80k-punch dataset in this tree as of commit `648f807`** (wave 8, the
 * L-family import validators — the last commit on `main` before this file was written), only
 * the 1,560-row July corpus. `PairingService` and `CleaningEngine` (named in the pseudocode
 * below) are UNIMPLEMENTED stubs at this same commit (`owedBy('...', 'P3-T07')`,
 * `api/src/operations/attendance/cleaning.factories.ts`), which is a second, independent
 * reason no real number could be produced here yet even if the input existed.
 *
 * So PD-149 rules, and this file follows: **throw loudly, name the task that owes the
 * input, and never report a number.** A `.skip` would make the same gap invisible in a
 * different way — a skipped test disappears from a report entirely, while a throwing one
 * appears in it as the open item it plainly is. A `.toBeLessThan()` against the corpus would
 * be the invisible failure above wearing green. Neither is written here.
 *
 * ## What P3-T20 completes, not invents
 *
 * `api/test/perf/seed-attendance.ts` is P3-T20's file (unbuilt — the handoff's own B.4 table,
 * `docs/handoffs/2026-09-04-p3-t03a-shared-surface.md:798`, names it explicitly as a file
 * this wave must NOT create, since a *static* import of a file that does not exist is an
 * uncollectable suite, which proves less than this throw does). `spec.md` §6
 * (`docs/phases/phase-3-attendance/spec.md:482`) already says what it generates: "the
 * shutdown department at 456 contracts × 31 days (≈14,136 records, ≈30k punches) **plus a
 * three-year `punch_event` history (~2.9M rows) for the partition and import budgets**; not
 * committed." 2.9M rows ÷ 36 months ≈ 80,600/month — consistent with PRD §7.1's ~80,000, and
 * the reason this file names ONE task rather than guessing whether the generator will emit a
 * single month or slice one from the three-year history. `seedAttendanceMonthFixture`
 * (`api/test/fixtures/p3/attendance-records.ts:531-688`, already landed and already used by
 * `grid.perf.ts`/`paste.perf.ts`) is a NAMED, different helper for a NAMED, different
 * purpose — its own doc comment seeds `attendance_record` rows over `unnest` and mints no
 * `punch_event` at all, so it cannot be the punch generator this budget needs (the handoff's
 * own line naming both, `:389`: "Callers. grid.perf.ts, paste.perf.ts … and P3-T20, which
 * should subsume it into `api/test/perf/seed-attendance.ts`" — subsume, not reuse as-is).
 *
 * The paragraph below is the shape this test takes once that input exists, so that landing
 * P3-T20 is completing this file rather than starting from an empty one. It is written as
 * prose and not as code after the throw on purpose: a `no-unreachable` block big enough to
 * hold a three-stage pipeline reads, to the next person who opens this file, as a test that
 * runs — and the whole point of this header is that today it provably does not.
 *
 * 1. Build (or load) ~80,000 `PunchRow`s for one legal entity/device/site, spanning one
 *    calendar month, in the same shape `c1-cleaning-parameters.spec.ts` builds them in from
 *    `TRANSACTION_JULY.punches` — device_serial, raw_badge, punched_at_local (no offset),
 *    punch_state, and the rest of `PunchRow` (`packages/contracts/src/attendance/punch.ts:355`).
 *    Seed the identities those badges resolve against FIRST (PD-133: at SITE scope, never
 *    device scope, or the pairing engine spends its time on an `unknown_badge` queue that has
 *    nothing to do with this budget) and the rule layer (`seedAttendanceRuleLayer`), exactly
 *    as `c1` does, so `CleaningEngine` has real `grace_policy`/`rounding` parameters to run.
 * 2. Start ONE clock before the first call and stop it after the last — this budget is
 *    «incl. cleaning and pairing» (`gate.md` §4), not the ingest alone. An importer that
 *    parses 80k rows in ten seconds and then pairs them for four minutes has not met a
 *    three-minute budget, and three separately-measured windows can hide exactly that by
 *    never summing them:
 *      `const started = performance.now()`
 *      `const result = await createPunchSourceRunner().ingest(rows, ctx)`  // station A
 *      `const summary = await createCleaningEngine().clean(batch.id)`     // station B (clean)
 *      `const pairing = await createPairingService().pair(batch.id, 'oldest_plausible')`
 *      `const elapsed = performance.now() - started`                     // station B (pair)
 *    `'oldest_plausible'` and not `'naive'`: this is the production rule (spec.md §2.6,
 *    PD-134), not `c3`'s deliberate two-rule comparison — a real import runs one rule.
 * 3. Assert the RESPONSE before the time, exactly as `matloob-recompute.perf.ts:85-95`
 *    does before its own `expect(elapsed)...` at line 95:
 *      - `result.result === 'accepted'`;
 *      - `summary.parsed_rows` / `summary.physical_rows` / `summary.punch_events_inserted`
 *        equal what the GENERATED input itself reports feeding in — never a hand-written
 *        ~80,000, which CONVENTIONS §5 forbids for exactly the reason PD-131 records: a
 *        number quoted from a comment instead of from the input drifts the moment either
 *        one changes and nothing fails when it does;
 *      - `pairing.pairs_created` is > 0 and `pairing.rule === 'oldest_plausible'` — pairing
 *        genuinely ran, not merely returned;
 *      - only then `expect(elapsed).toBeLessThan(IMPORT_BUDGET_MS)`.
 *
 * ## The boundary — what this file does not re-prove
 *
 * `import-biotime-idempotent.spec.ts` (landed, wave 2) owns the four idempotency mechanisms
 * (same-file checksum, overlapping-file natural key, unknown device serial, the object
 * store) — this file asserts none of them, twice, on a bigger file.
 * `c1-cleaning-parameters.spec.ts` (landed, wave 2) owns the corpus's own cleaning counts on
 * the 1,560-row file — this file names no cleaning count at all, because the only counts a
 * ~1,560-row corpus can ever produce are ~1,560-row counts, and asserting them here would be
 * exactly the wrong-dataset measurement this whole file exists to refuse. This file owns one
 * thing only: the WALL-CLOCK BUDGET, on the dataset size the budget actually names.
 *
 * ## Running this file
 *
 * Excluded from `pnpm gate` twice over (`api/vitest.config.ts:15` includes only
 * `test/**\/*.spec.ts`; `:20` excludes `test/perf/**` besides). Run directly, against the
 * perf config, which is not optional — the ordinary config's include glob does not match a
 * `.perf.ts` file at all: `pnpm -C api exec vitest run --config vitest.perf.config.ts
 * test/perf/import.perf.ts`. `test/perf-setup.ts` migrates once and truncates ONCE in
 * `beforeAll`, then leaves the database alone — this file needs no `beforeAll` of its own,
 * because it seeds nothing: the sanctioned red below is the whole of what it does today.
 */

const IMPORT_BUDGET_MS = 3 * 60_000 // gate.md §4 / PRD §7.1 (docs/PRD.md:2245): < 3 min.

describe('phase-3 gate §4 · import performance — one BioTime month, ~80k punches (PD-149)', () => {
  it(
    `imports one BioTime month (~80,000 punches), cleaned and paired, in under ${IMPORT_BUDGET_MS} ms`,
    () => {
      // THE SANCTIONED RED (PD-149). Not a 404 — no controller is on trial here — and not
      // `owedBy()`/the barrel's private `notImplemented()` either: those name a SERVICE this
      // phase owes (P3-T05/T07), and calling them here would report the wrong debt. The debt
      // this budget cannot pay today is the INPUT, and P3-T20 is who owes it (see header).
      throw new Error(
        "the ~80k-punch dataset is P3-T20's (api/test/perf/seed-attendance.ts); " +
          'measuring the 1,560-punch corpus instead would report a budget the real month never earns',
      )
    },
  )
})
