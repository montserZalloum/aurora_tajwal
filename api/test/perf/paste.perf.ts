import type { Agent } from 'supertest'
import type { PasteDiffPreview, PasteInput } from '@tajwal/contracts'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import {
  PERF_HEADCOUNT,
  PERF_PERIOD,
  seedPerfCohort,
  type PerfCohort,
} from '../fixtures/p2/perf-shutdown-456.js'
import { ownerPool } from '../setup.js'
import { createTestApp, type TestApp } from '../support/app.js'

/**
 * `gate.md:168` (§4) — «Paste 456 × 31 → confirm-diff | validated | < 3 s |
 * `perf/paste.perf.ts`» — restating `PRD.md:2241` verbatim: «Paste-from-Excel into the grid |
 * 456 × 31 block, validated | < 3 s to the confirm-diff». `spec.md:368` (§2.12) derives the
 * cell count the same way this file does: «456 × 31 = 14,136 cells … the §7.1 budget is
 * measured at this size» — and `grid.ts:443-444`'s OWN schema comment names the identical
 * pair as the ceiling it bounds `block` to: «§7.1's largest real paste is 456 × 31».
 *
 * ## PROVENANCE (carried-forward 44 — the sentence phase 2's 673 ms omitted)
 *
 * Measured against commit `648f807` (`P3-T03b … wave 8`), `tajwal_test_l3`, migrated once and
 * truncated once by `test/perf-setup.ts`'s `beforeAll` and never again for the run. The ONLY
 * rows this file puts in the database are `seedPerfCohort()`'s 456 `person` / 456
 * `employment_contract` / 456 `pattern_assignment` rows (`fixtures/p2/perf-shutdown-456.ts`) —
 * **no `attendance_record` row exists anywhere in the department this file pastes into.** Why
 * that is the correct dataset, not a shortcut, is the next section.
 *
 * ## What is timed, and why (the diff call, never the apply call)
 *
 * `POST /attendance/paste` only. `spec.md:439`'s own API row is «applies nothing on the first
 * call», and `grid.ts:418`'s doc block is blunter: *"the FIRST CALL WRITES NOTHING"*. Whether
 * that stays true is `paste-diff-applies-nothing.spec.ts`'s property, checked with a
 * before/after snapshot on real rows — this file must not reprove that, and must not let its
 * own budget accidentally include `POST /attendance/paste/{diff_id}/apply`, which is a
 * different call with no budget of its own in `gate.md` §4. Timing the apply call here would
 * silently expand the measured surface past what `gate.md:168` promises and past what any
 * later regression report could attribute correctly.
 *
 * ## Why the dataset is 456 CONTRACTS and zero `attendance_record` rows, not `P3-T20`'s
 *
 * The brief that named this file said the dataset is P3-T20's
 * (`api/test/perf/seed-attendance.ts`) and that this file is red until it lands. Both halves
 * of that citation are checked here and the file does not exist — confirmed with
 * `find api/test/perf -iname 'seed-attendance*'`, zero results — but the CONCLUSION drawn from
 * it does not hold for THIS gate row, and the correction is load-bearing enough to write down
 * rather than silently work around:
 *
 *   `docs/handoffs/2026-09-04-p3-t03a-shared-surface.md:389` (§A.2.11, the same document that
 *   introduced `seedAttendanceMonthFixture`) states the callers of that bulk fixture BY NAME:
 *   *"grid.perf.ts, paste.perf.ts (contracts only — `PasteDiffRow.before` is legally null,
 *   `grid.ts:480-481`), and P3-T20, which should subsume it into
 *   `api/test/perf/seed-attendance.ts`."* Both cited `grid.ts` lines check out VERBATIM against
 *   the current tree (`480`: *"`null` = the cell is blank today — INV-7…"*; `481`:
 *   `before: string | null,`). `grid.perf.ts` (T-1's own first-paint budget, a different lane's
 *   file) needs REAL hours to render — a blank grid would report a first paint of nothing.
 *   `paste.perf.ts` does not: a diff row exists for every (contract, day) position REGARDLESS
 *   of whether a record backs it (`PasteDiffRow.record_id: string | null`, `grid.ts:492`), and
 *   `before: null` is not a degenerate case of that row — it is the INV-7-correct answer for a
 *   blank day. So the 456-contract, wholly-blank department below is not a placeholder for the
 *   dataset `P3-T20` will eventually seed; it is the smallest input this specific budget can be
 *   measured against HONESTLY, and it is what the shared fixture surface built
 *   `seedAttendanceMonthFixture` to be optional for, by name, for this file. `import.perf.ts`
 *   (a different lane's file, PD-149/`DECISIONS.md:347`) is the one genuinely blocked on
 *   `P3-T20` — it needs ~80k real punches two orders of magnitude beyond what the corpus holds,
 *   and no amount of "contracts only" reasoning substitutes for that. Conflating the two is
 *   the mistake this section exists to not repeat.
 *
 *   One more consequence worth stating rather than leaving implicit: PD-137
 *   (`DECISIONS.md:325`) — mandatory roster cover before reading `payable_seconds` or
 *   `out_of_roster` — does NOT bind this file the way it binds
 *   `paste-diff-applies-nothing.spec.ts`. `PasteDiffPreview`/`PasteDiffRow` never mention
 *   either column, so nothing here reads through `PayableOutOfRosterGate`. `seedPerfCohort()`
 *   happens to seed a `pattern_assignment` for the whole period anyway
 *   (`fixtures/p2/perf-shutdown-456.ts`), so the point is moot in practice — but it is moot
 *   because the response shape never asks the question, not because this file re-proves R-6.
 *
 *   Separately, and NOT blocking this file either way: `tasks.md:105` still names P3-T20's
 *   migration `api/db/migrations/0306_attendance_indexes.sql`, but `0306` in the tree today is
 *   `0306_partition_privileges.sql` — a landed, unrelated fix
 *   (`git log --oneline -- api/db/migrations/0306_partition_privileges.sql` → `31f28d1`).
 *   `tasks.md` is stale on that number and P3-T20 will need `0307`+; reported here because it
 *   is a live contradiction in a document this file cites, not because it changes anything
 *   this file asserts.
 *
 * ## The conservation law (this is what makes the budget mean something — `gate.md:128`/PD-149)
 *
 * A paste diff that classified nothing returns instantly, and a `404` is faster still — so the
 * elapsed-time assertion below is meaningless on its own; a file whose only check was
 * `expect(elapsed).toBeLessThan(3000)` would pass in single-digit milliseconds forever,
 * against a route that has never existed. What is asserted first, and is the reason the budget
 * is falsifiable at all: `diff.rows` has exactly `TOTAL_CELLS` (`456 × 31 = 14,136`) entries,
 * `diff.total_row_count` (INV-9) agrees, and `PASTE_ROW_STATUSES` (`enums.ts:422` — same,
 * change, locked_conflict, invalid) SUM to that same `TOTAL_CELLS` with no residue. This file
 * now also checks the individual verdicts and exact contract/day coverage. The input is
 * valid numeric hours pasted into unlocked blank days: spec §2.12's validation rules and
 * `PasteDiffRow.before` / `after` therefore require `change`, null → 8, at every position.
 * PD-226 requires at most one decimal place with no trailing zero, superseding the
 * older one-decimal-place prose in the contract header.
 * A count-only check allowed an all-invalid response or duplicated positions to pass.
 * These expectations come from the input and contract, not the implementation's totals.
 *
 * ## The contract wins over the prose (R-24, `DECISIONS.md` T03a ruling)
 *
 * The request body below is built ONLY from `pasteSchema`/`pasteAnchorSchema`
 * (`grid.ts:429-460`) and the response is read ONLY through `PasteDiffPreview`
 * (`grid.ts:512-533`) — never from `spec.md` §4's prose row (`spec.md:439`, which happens to
 * agree with the contract here; there is no fourth R-24 slip in this row, as
 * `paste-diff-applies-nothing.spec.ts`'s own header already found). The path carries the
 * `/api` prefix (`spec.md:429` — "All under `/api`"; `support/app.ts:125`, `CONVENTIONS.md:72`).
 *
 * ## Where the red comes from
 *
 * `AttendanceGridModule` (`api/src/operations/attendance/attendance-grid.module.ts`) is
 * registered `{ controllers: [] }` by the orchestrator, owed by **P3-T11**
 * (`grid.factories.ts`'s `createPasteService` throws `owedBy('PasteService', 'P3-T11')` —
 * that throw is `paste-diff-applies-nothing.spec.ts`'s sanctioned red to prove, not this
 * file's; this file only ever calls the HTTP surface P3-T11 also owns). So
 * `POST /api/attendance/paste` 404s in the real error envelope today, and
 * `expect(response.status, response.text).toBe(200)` below is written against the FUTURE 200
 * — it fails today for that one sanctioned reason and turns green, unedited, the day P3-T11
 * registers the controller. Every other assertion in this file — the cohort's 456 contracts
 * existing, their count matching `PERF_HEADCOUNT` — is behaviour `seedPerfCohort()` already
 * provides and is expected to stay, and must stay, GREEN.
 *
 * ## Boundaries — what this file does NOT re-prove
 *
 * `paste-diff-applies-nothing.spec.ts` (landed) owns the FOUR-WAY CLASSIFICATION itself (which
 * cell content produces `same` vs `change` vs `invalid` vs `locked_conflict`) and the
 * write-nothing property, both on a small, hand-picked scenario; this file shares no fixture
 * with it and re-derives none of its golden values. `inv-09-grid-totals.spec.ts` (landed) owns
 * `total_row_count` narrowing under `exceptions_only`; this file always pastes the full
 * department (`exceptions_only: false`) and asserts the count once, as a budget precondition,
 * not as a re-proof of that invariant. No `Idempotency-Key` header is sent — `grid.ts:507-511`
 * is explicit that a preview writes nothing, so `CONVENTIONS.md:73`'s idempotency rule (scoped
 * to *mutating* endpoints) does not reach this call.
 *
 * ## Authorisation
 *
 * `asStaff()` grants every code in `api/test/authz/matrix.ts` (all thirteen `attendance.*`
 * codes included, PD-164), so a `403` can never masquerade as the `404` this file's one
 * assertion is actually about.
 *
 * ## Why one `it()`, and why `beforeAll` is safe here (contrast with PD-147/R-21)
 *
 * `test/perf-setup.ts` truncates ONCE in its own top-level `beforeAll` and then leaves the
 * database alone for the whole run — the opposite of `test/setup.ts`'s per-TEST truncation
 * (PD-147), which is what forces the six BioTime/FILO corpus specs (`c1`, `c3`,
 * `no-silent-cleaning`, `pairing-rate`, `c5`, `c6`, R-21) into one `it()` each. This file has
 * only one measured behaviour to begin with — one HTTP call, one budget — so the question
 * does not arise twice; it is answered once, and only once, precisely because seeding is cheap
 * relative to a 3-second budget, unlike those six.
 */

const TOTAL_CELLS = PERF_HEADCOUNT * 31 // 456 × 31 = 14,136 — spec.md:368, PRD.md:2241, grid.ts:443-444
const PASTE_BUDGET_MS = 3_000 // gate.md:168, PRD.md:2241 — "< 3 s to the confirm-diff"
const ANCHOR_DAY = 1

/** Row-major, `PERF_HEADCOUNT` rows × 31 columns, every cell a plain valid decimal-hours
 *  string (`grid.ts:423-427` — a bare number is one of the shapes a cell may legally hold).
 *  The response must preserve this input and propose 8 hours for each blank cell (PD-226). */
function buildFullMonthBlock(): string[][] {
  return Array.from({ length: PERF_HEADCOUNT }, () => Array.from({ length: 31 }, () => '8'))
}

describe('phase-3 gate §4 · paste 456 × 31 → confirm-diff, under 3 s (gate.md:168, PRD.md:2241)', () => {
  let cohort: PerfCohort
  let app: TestApp
  let agent: Agent

  beforeAll(async () => {
    cohort = await seedPerfCohort()
    app = await createTestApp()
    agent = (await app.asStaff()).agent
  }, 600_000)

  afterAll(async () => {
    await app.close()
  })

  it(
    `POST /api/attendance/paste answers a 456 × 31 (${TOTAL_CELLS}-cell) diff, every cell classified, in under ${PASTE_BUDGET_MS} ms`,
    async () => {
      // THE DENOMINATOR, asserted before the call — a fast budget measured against a cohort
      // that silently seeded fewer than PERF_HEADCOUNT contracts would be a fast measurement
      // of the wrong scale, exactly the reasoning `matloob-recompute.perf.ts:85-92` states for
      // its own denominator.
      const { rows: contractRows } = await ownerPool().query<{ n: string }>(
        'SELECT count(*)::text AS n FROM employment_contract WHERE id = ANY($1::text[])',
        [cohort.contractIds],
      )
      expect(
        Number(contractRows[0]?.n ?? '0'),
        'seedPerfCohort() must seed PERF_HEADCOUNT contracts — TOTAL_CELLS is derived from that count',
      ).toBe(PERF_HEADCOUNT)

      const { rows: attendanceRows } = await ownerPool().query<{ n: string }>(
        'SELECT count(*)::text AS n FROM attendance_record WHERE employment_contract_id = ANY($1::text[])',
        [cohort.contractIds],
      )
      expect(Number(attendanceRows[0]?.n), 'the measured paste starts with blank cells').toBe(0)

      const body: PasteInput = {
        department: cohort.departmentId,
        period: PERF_PERIOD,
        anchor: { employment_contract_id: cohort.contractIds[0]!, day: ANCHOR_DAY },
        block: buildFullMonthBlock(),
        exceptions_only: false,
      }

      const started = performance.now()
      const response = await agent.post('/api/attendance/paste').send(body)
      const elapsed = performance.now() - started

      console.log(
        `paste 456 × 31 confirm-diff: ${elapsed.toFixed(0)} ms for ${TOTAL_CELLS} cells ` +
          `(status ${response.status})`,
      )

      // RESPONSE FIRST (PD-149 / gate.md:128) — today this is 404 in the real error
      // envelope (AttendanceGridModule is registered empty, owed by P3-T11); the assertion
      // is written against the FUTURE 200 and turns green unedited the day the route lands.
      expect(response.status, response.text).toBe(200)
      const diff = response.body as PasteDiffPreview

      // grid.ts:507-511 — "written: false always … the field is here for the same reason
      // DeclarationImportPreview.written is: a preview that only documents that it wrote
      // nothing is a preview somebody eventually changes."
      expect(diff.written).toBe(false)
      expect(diff.department_id).toBe(cohort.departmentId)
      expect(diff.anchor).toEqual(body.anchor)

      // THE COUNT — INV-9, and the assertion that makes the budget mean anything (see header):
      // a diff that classified nothing, or dropped/duplicated a position, is not a diff of
      // this dataset regardless of how fast it returned.
      expect(diff.rows, 'one diff row per pasted cell — no fewer, no more').toHaveLength(TOTAL_CELLS)
      expect(diff.total_row_count, 'INV-9: cells in the block, not rows on a page').toBe(TOTAL_CELLS)

      expect(diff.totals).toEqual({
        same: 0,
        change: TOTAL_CELLS,
        locked_conflict: 0,
        invalid: 0,
      })
      const expectedPositions = new Set(
        cohort.contractIds.flatMap((id) =>
          Array.from({ length: 31 }, (_, day) => `${id}:${day + 1}`),
        ),
      )
      for (const row of diff.rows) {
        expect(
          expectedPositions.delete(`${row.employment_contract_id}:${row.day}`),
          'every requested position appears exactly once',
        ).toBe(true)
        expect(row).toMatchObject({
          date: `${PERF_PERIOD}-${String(row.day).padStart(2, '0')}`,
          raw: '8',
          before: null,
          after: '8',
          status: 'change',
          record_id: null,
          parsed_in_at: null,
          parsed_out_at: null,
        })
      }
      expect(expectedPositions.size).toBe(0)

      // TIME SECOND (PD-149) — asserted last, and only after the response is known to be
      // the real 14,136-cell diff this budget is about, never a fast, empty, or 404 one.
      expect(elapsed).toBeLessThan(PASTE_BUDGET_MS)
    },
    300_000,
  )
})
