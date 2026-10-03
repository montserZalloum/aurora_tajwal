import { manualEntrySchema, suggestQuerySchema } from '@tajwal/contracts'
import type { SecondsObject, SuggestedFillRow, SuggestResponse } from '@tajwal/contracts'
import type { Agent } from 'supertest'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { seedContractFixture } from '../../fixtures/p1/index.js'
import { JULY, dateOf, seedRosterCoverFixture } from '../../fixtures/p2/index.js'
import { ownerPool } from '../../setup.js'
import { createTestApp, type TestApp } from '../../support/app.js'

/**
 * `gate.md:61` — «a 12 h shift contract suggests 12, an 8 h one 8, a rest day nothing;
 * accepting writes `source_flag = مقترح` and `suggested_seconds`». `gate.md:123` (§2a)
 * corrects the row's own premise: at the time it was written no online endpoint could
 * express an accept at all, and `'مقترح'` was unreachable — folded into PD-140
 * (`DECISIONS.md:328`), which is what makes the second half of this file writable.
 *
 * ## What this file is really guarding
 *
 * §2.10 (`spec.md:355`) computes the suggestion from phase 2's own walk — the assigned
 * `pattern_day`'s hours, `transition_day_override` read first, no suggestion on `rest`/
 * `public_holiday`. That walk is landed and exhaustively proven, day for day, against
 * `/required-hours`' own breakdown, by `roster-day-grain.spec.ts` (P3-T00b). Two things are
 * NOT yet proven anywhere: that `POST /api/attendance/suggest` reads that walk out over HTTP
 * in the INV-9 shape §4 promises, and that accepting a suggestion writes the two columns
 * §2.10 names. Both are P3-T11's (`grid.factories.ts`), and neither has a controller yet.
 *
 * So this file has exactly two jobs, and each is a distinct HTTP surface:
 *
 *   1. `POST /api/attendance/suggest` — the read half. One department, three contracts on
 *      one date (a NEW 12 h roster, an 8 h roster, and a rest day), asserted against the
 *      real `SuggestResponse` shape (`grid.ts:649-666`): `rows`, `total_row_count` and an
 *      aggregate `totals`, because the spec's own §4 sketch is a bare array and INV-9
 *      (CONVENTIONS §4) forbids a list response with no stated row count.
 *   2. `POST /api/attendance/manual` — the accept half. PD-140 gave `manualEntrySchema`
 *      (`record.ts:278-367`) two fields for exactly this act: `accepted_suggestion`
 *      (`:301`) and `suggested_seconds` (`:308`). This half was WRITTEN on the retired
 *      premise that an accepted suggestion has no clock times and therefore travels the
 *      totals path; PD-673 R5/WS-D replaced that premise, and the case below follows the
 *      rule as it now stands: acceptance is «the submitted SEGMENTS equal the server's
 *      fresh suggestion», compared on composed INSTANTS
 *      (`manual-entry.service.ts:552`), and the accepted segment lands
 *      `origin = 'roster_suggestion_accepted'`. `suggested_seconds` survives as the
 *      column the record keeps, and both columns are still asserted.
 *
 * ## Boundary — what this file does NOT re-prove (PD-152, R-40)
 *
 * `roster-day-grain.spec.ts` owns the walk itself, including its own "suggested fill"
 * block (`:158-180`) which already asserts an 8 h shift suggests 8 h, a rest day suggests
 * NULL, and a whole cohort answers in one call. That file's fixture (`:74-82`) is an 8 h
 * `weekdayMonth`; it has no 12 h case. Nothing below re-derives override-vs-segment
 * precedence, re-asserts `isOutOfRoster`, or re-walks a transition day — those are
 * `roster-day-grain.spec.ts`'s and `out-of-roster.spec.ts`'s. `manual-from-to.spec.ts`
 * (this wave) owns the general SEGMENT write path and says explicitly it sets neither
 * `accepted_suggestion` nor `suggested_seconds` — that pair is this file's alone.
 *
 * ## Golden numbers
 *
 * Every second below is `N * HOUR` for an `N` this file itself chose when it called
 * `seedRosterCoverFixture({ hours: N })` — a test input, not a corpus fact, the same
 * distinction `person-day-alerts.spec.ts`'s own header draws for its 8/9/12/13 h picks
 * (CONVENTIONS §5 governs numbers taken FROM something; nothing here claims a real
 * shift's length). `12` and `8` are also the two `hours` values `seedRosterCoverFixture`
 * actually supports for a plausible shift (`p2/index.ts:701-705`'s `COVER_SHIFT_BY_HOURS`
 * — 8 → `officeId`, 12 → `dailyId`, 16 → `guardId`), and `p2/index.ts:725` names the
 * second one outright: *"12 for the suggested-fill case"*.
 *
 * ## Where the red comes from
 *
 * `AttendanceGridModule` (`api/src/operations/attendance/attendance-grid.module.ts`,
 * registered `{ controllers: [] }` at `app.module.ts:119`) owns both routes and holds no
 * controller, so both HTTP calls below 404 in the real error envelope today.
 * `createSuggestService()` (`suggest.factories.ts:7-8`) throws `owedBy('SuggestService',
 * 'P3-T11c')`; the manual-entry factory (`grid.factories.ts:7-8`, `owedBy('GridService',
 * 'P3-T11a')`) a real controller would call throws the same way. Every assertion below is
 * written against the FUTURE response — the 200 with the real `SuggestResponse`, the 201
 * with the real record — never against today's 404: that is what turns green, unedited,
 * the day P3-T11a/P3-T11c register the controllers.
 *
 * ## Every line reference above, verified against this tree on 2026-09-05
 *
 * All of THIS file's own citations are current as given. Two of the ones this brief and
 * the handoff carried forward have drifted and are corrected here rather than silently
 * reused:
 *   - `docs/handoffs/2026-09-04-p3-t03a-shared-surface.md:1065` (R-23) cites `grid.ts:594`
 *     for *"IT WRITES NOTHING"* — that line is blank; the sentence is at `grid.ts:595`.
 *   - The same ruling cites `sync.ts:480` as *"the only `accepted_suggestion` in the
 *     package"*. PD-140's own fix removed the field from `sync.ts` entirely — it is not
 *     merely moved — and the surviving comment explaining that history now sits at
 *     `sync.ts:458-478`.
 * PD-137 (`DECISIONS.md:325`) cites `record.ts:547-566` for `PayableOutOfRosterGate`; six
 * already-landed sibling files (`grace-vs-discretion.spec.ts:76`,
 * `out-of-roster.spec.ts:293`, `paste-diff-applies-nothing.spec.ts:87`,
 * `c7-rounding-is-a-choice.spec.ts:115`, `c5-24h-loops.spec.ts:73`,
 * `attribution-chain.spec.ts:799`) independently re-verified this before this file did; the
 * type is at `record.ts:648-653` today, cited here at the corrected number rather than
 * re-discovering it.
 */

const HOUR = 3_600

/**
 * The 12 h suggestion AS SEGMENTS — `p2/index.ts`'s own `dailyId` window, 06:00→18:00, which
 * is what `seedRosterCoverFixture({ hours: 12 })` covers with (`COVER_SHIFT_BY_HOURS`,
 * `p2/index.ts:701-705`). PD-673 R5/WS-D: acceptance is «the submitted segments equal the
 * server's fresh suggestion», so accepting means sending the roster's own window back as a
 * segment, not a number. Named here once so the shape the test compares is the shape the
 * fixture proposes.
 */
const TWELVE_HOUR_SUGGESTION = [{ in_at: '06:00', out_at: '18:00' }]

/**
 * `manual-from-to.spec.ts`'s own helper, replicated at module scope for the same reason it
 * lives there (R-21/PD-147 — every gate file stays standalone; no shared support file).
 * `allowed` names every status this request can legitimately answer with, TODAY (404) or
 * once P3-T11 lands. 403 and 500 are excluded unconditionally: `asStaff()` already grants
 * the thirteen attendance permission codes (PD-164), so a permission failure cannot
 * masquerade as either outcome, and an EMPTY `controllers: []` module cannot 500.
 */
function assertSanity(response: { status: number; text: string }, allowed: readonly number[]): void {
  expect(allowed, response.text).toContain(response.status)
  expect(
    response.status,
    "not a permission failure wearing this outcome's clothes (PD-164)",
  ).not.toBe(403)
  expect(
    response.status,
    "a controller that exists but throws is not this file's subject (B.4)",
  ).not.toBe(500)
}

describe('suggested-fill-12h.spec.ts — gate.md:61 / gate.md:123 (§2a); PD-126, PD-137, PD-140, PD-159', () => {
  describe('POST /api/attendance/suggest — the read half: HTTP wrapper + INV-9 envelope (§2.10, PD-159)', () => {
    let app: TestApp

    beforeAll(async () => {
      app = await createTestApp()
    })

    afterAll(async () => {
      await app?.close()
    })

    it(
      'answers 12 h for a 12 h contract, 8 h for an 8 h contract and NULL — never {seconds:0} ' +
        '— for a rest day, in one department query, with INV-9 totals — RED until P3-T11 ' +
        'registers the controller',
      async () => {
        const twelveHour = await seedContractFixture({ n: 1 })
        if (twelveHour.departmentId === null) {
          throw new Error(
            'suggested-fill-12h fixture: seedContractFixture returned a NULL departmentId — ' +
              'seedOrgFixture always writes one, so this would be a fixture error, not a red test.',
          )
        }
        const { siteId, departmentId } = twelveHour
        const eightHour = await seedContractFixture({ n: 2, siteId, departmentId })
        const restDay = await seedContractFixture({ n: 3, siteId, departmentId })

        // A NEW 12 h roster — the case `roster-day-grain.spec.ts`'s own fixture (an 8 h
        // `weekdayMonth`) does not cover. `seedRosterCoverFixture`'s own doc names this
        // exact use (`p2/index.ts:725`).
        await seedRosterCoverFixture({ contractIds: [twelveHour.id], period: JULY, hours: 12 })
        await seedRosterCoverFixture({ contractIds: [eightHour.id], period: JULY, hours: 8 })
        // `SUGGEST_DATE` below is a Wednesday (isoWeekday 3; `p2/index.ts:182-185`). Resting
        // THAT weekday and no other keeps `seedRosterCoverFixture`'s own floor check
        // ("still has no work day in the period", `p2/index.ts:872-880`) satisfied by every
        // other Wednesday-free day in July, while making the queried date itself a rest day.
        await seedRosterCoverFixture({
          contractIds: [restDay.id],
          period: JULY,
          hours: 8,
          restWeekdays: [3],
        })

        const SUGGEST_DATE = dateOf(JULY, 15)
        const agent: Agent = (await app.asStaff()).agent
        // R-24/PD-159: the query shape comes from `suggestQuerySchema` (`grid.ts:602-607`),
        // never from spec.md:440's bare-array sketch — `contract` stays unset, the way
        // Ctrl+D's own fill-the-column call omits it (`grid.ts:605`).
        const query = suggestQuerySchema.parse({ department: departmentId, date: SUGGEST_DATE })
        const response = await agent.post('/api/attendance/suggest').query(query)
        assertSanity(response, [404, 200])
        expect(
          response.status,
          `POST /api/attendance/suggest (department=${departmentId}, date=${SUGGEST_DATE}): got ${response.status}`,
        ).toBe(200)

        const body = response.body as SuggestResponse
        expect(body.department_id).toBe(departmentId)
        expect(body.date).toBe(SUGGEST_DATE)
        // INV-9: the response states its own row count over the FULL set the server
        // evaluated, not a page — CONVENTIONS §4's `{ rows, total_row_count, totals }`.
        expect(body.total_row_count, 'INV-9: the response must state its own row count').toBe(3)
        expect(body.rows).toHaveLength(3)

        const byContract = new Map<string, SuggestedFillRow>(
          body.rows.map((row) => [row.employment_contract_id, row]),
        )
        const twelve = byContract.get(twelveHour.id)
        const eight = byContract.get(eightHour.id)
        const rest = byContract.get(restDay.id)
        expect(twelve, 'no row for the 12 h contract').toBeDefined()
        expect(eight, 'no row for the 8 h contract').toBeDefined()
        expect(rest, 'no row for the rest-day contract').toBeDefined()

        // Case 1 — gate.md:61: "a 12 h shift contract suggests 12, not 8" (spec.md:355).
        expect(twelve?.suggested_seconds).toEqual<SecondsObject>({ seconds: 12 * HOUR })
        expect(twelve?.kind, "grid.ts:629 — عمل suggests the pattern's own hours").toBe('عمل')
        expect(twelve?.pattern_name_ar).toBe('تغطية 2026-07')
        expect(twelve?.record_id, 'no record exists yet on this date — the fill has nothing to skip').toBeNull()

        // Case 2 — "an 8 h one 8".
        expect(eight?.suggested_seconds).toEqual<SecondsObject>({ seconds: 8 * HOUR })
        expect(eight?.kind).toBe('عمل')
        expect(eight?.pattern_name_ar).toBe('تغطية 2026-07')

        // Case 3 — "a rest day nothing", and INV-7's blank-is-not-zero carried up to the
        // suggestion layer: NULL, never `{ seconds: 0 }` (grid.ts:616-626). A rest day that
        // suggested a recorded zero would render, on T-1, exactly like a worked day nobody
        // logged hours for — the one confusion INV-7 exists to rule out.
        expect(rest?.suggested_seconds, 'a rest day must suggest NULL, never {seconds:0}').toBeNull()
        expect(rest?.kind, 'grid.ts:629 — راحة explains the null').toBe('راحة')
        expect(rest?.pattern_name_ar).toBe('تغطية 2026-07')

        // The INV-9 aggregate, restated from the same two test-input numbers above, never
        // from a hand recount of the rows: "Σ of the non-null suggestions" (grid.ts:656) and
        // the with/without split Ctrl+D's toast reads (grid.ts:662-664).
        expect(body.totals.with_suggestion).toBe(2)
        expect(body.totals.without_suggestion).toBe(1)
        expect(body.totals.suggested_seconds).toEqual<SecondsObject>({
          seconds: 12 * HOUR + 8 * HOUR,
        })
      },
    )
  })

  describe(
    'POST /api/attendance/manual — accepting المقترح unchanged writes source_flag = مقترح ' +
      'AND suggested_seconds (PD-140, folding R-23)',
    () => {
      let app: TestApp

      beforeAll(async () => {
        app = await createTestApp()
      })

      afterAll(async () => {
        await app?.close()
      })

      it(
        'an accepted suggestion is the roster\'s own segment sent back unchanged — PD-673 R5 — ' +
          'and it lands roster_suggestion_accepted',
        async () => {
          const contract = await seedContractFixture({ n: 1 })
          if (contract.departmentId === null) {
            throw new Error(
              'suggested-fill-12h fixture: seedContractFixture returned a NULL departmentId — ' +
                'a fixture error, not a red test.',
            )
          }
          // Roster cover first (PD-137, A.3.3's own caller list names this file): without
          // it `0301:289-297`'s statement trigger lands the record `out_of_roster = true`
          // and `record.ts:648-653`'s `PayableOutOfRosterGate` withholds the day — a defect
          // that has nothing to do with source_flag/suggested_seconds and would make this
          // case's payable numbers, not asserted here, silently wrong for a reader who goes
          // looking.
          await seedRosterCoverFixture({ contractIds: [contract.id], period: JULY, hours: 12 })

          const ACCEPT_DATE = dateOf(JULY, 20)
          const twelveHourSeconds: SecondsObject = { seconds: 12 * HOUR }

          // PD-140/record.ts:293-299: accepted_suggestion maps to source_flag = 'مقترح'.
          // PD-673 R5/WS-D: the acceptance IS the segment, so the body below sends the
          // roster's own 06:00→18:00 window as `segments` and the server composes it the same
          // way it composed the suggestion before comparing
          // (`manual-entry.service.ts:570-575`). A body that is not segments is never an
          // acceptance: it lands `stale_reference`, the reason becomes mandatory, and the day
          // is `supervisor_typed` — which is the refusal half this file does not own
          // (`stale-reference-revalidation.spec.ts` does). `.parse()` is a live check that
          // these field names still mean what this file's citations say, not a decoration.
          const body = manualEntrySchema.parse({
            contract_id: contract.id,
            entry_date: ACCEPT_DATE,
            segments: TWELVE_HOUR_SUGGESTION,
            accepted_suggestion: true,
            suggested_seconds: twelveHourSeconds,
          })

          const agent: Agent = (await app.asStaff()).agent
          const response = await agent.post('/api/attendance/manual').send(body)
          assertSanity(response, [404, 201])
          expect(
            response.status,
            `POST /api/attendance/manual (accepted_suggestion): got ${response.status}`,
          ).toBe(201)

          const responseBody = response.body as {
            record?: {
              id?: string
              entry_date?: string
              source_flag?: string
              suggested_seconds?: SecondsObject | null
            }
            trace_id?: string
          }
          // gate.md:61 / spec.md:355 — accepting writes BOTH columns. A flag with no number
          // loses the number that justified it; a number with no flag loses the fact that a
          // human, not the machine, made the call.
          expect(responseBody.record?.source_flag, 'record.ts:301 — FR-ATT-11').toBe('مقترح')
          expect(responseBody.record?.suggested_seconds, 'record.ts:308').toEqual<SecondsObject>(
            twelveHourSeconds,
          )
          expect(responseBody.record?.entry_date).toBe(ACCEPT_DATE)
          expect(
            typeof responseBody.trace_id,
            'CONVENTIONS §4: every money-producing response carries one — accepting a ' +
              'suggestion produces payable hours',
          ).toBe('string')

          const recordId = responseBody.record?.id
          // `typeof … === 'string'`, not `.not.toBeNull()` — `manual-from-to.spec.ts`'s own
          // house rule: an implementation that omits the key entirely would satisfy a
          // not-toBeNull guard on `undefined` and silently skip the read-back below.
          expect(typeof recordId, 'no record id on the response body').toBe('string')
          if (typeof recordId !== 'string') return

          // READ-BACK, not a fixture write: 0301:66's column is a raw INTEGER
          // (`suggested_seconds INTEGER CHECK (... >= 0)`), never a `{ seconds }` object —
          // the DB shape and the wire shape are deliberately not the same one, and trusting
          // only the JSON body would miss a service that serialised the wrapper into the
          // column itself.
          const { rows } = await ownerPool().query<{
            source_flag: string
            suggested_seconds: number | null
          }>('SELECT source_flag, suggested_seconds FROM attendance_record WHERE id = $1', [
            recordId,
          ])
          const row = rows[0]
          expect(row, 'the record named an id that does not exist').toBeDefined()
          if (!row) return
          expect(row.source_flag, '0301:50-51').toBe('مقترح')
          expect(row.suggested_seconds, '0301:66 — a raw INTEGER column, not {seconds:N}').toBe(
            12 * HOUR,
          )

          // R5/WS-D: `source_flag = 'مقترح'` and a `suggested_seconds` number are what the
          // ACCEPT wrote, but only the segment's own `origin` says the roster vouched for these
          // INSTANTS rather than for a sum — a day whose segment is `supervisor_typed` carries
          // the same two columns and is a typed day, not an accepted one. So the origin is
          // asserted, read off the pair, not inferred from the flag above.
          const { rows: segments } = await ownerPool().query<{
            origin: string
            in_at: string
            out_at: string
            duration_seconds: number
          }>(
            `SELECT origin, in_at::text AS in_at, out_at::text AS out_at, duration_seconds
               FROM punch_pair
              WHERE employment_contract_id = $1 AND entry_date = $2::date
                AND superseded_by_pair_id IS NULL AND held_by_item_id IS NULL`,
            [contract.id, ACCEPT_DATE],
          )
          expect(segments).toHaveLength(1)
          expect(segments[0]?.origin, 'R5 — an accepted day\'s segment carries the roster\'s own origin').toBe(
            'roster_suggestion_accepted',
          )
          expect(segments[0]?.duration_seconds, 'the 12 h window the roster proposed').toBe(12 * HOUR)
        },
      )
    },
  )
})
