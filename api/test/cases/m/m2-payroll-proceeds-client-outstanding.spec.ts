import {
  actResponseSchema,
  clientPendingResponseSchema,
  type ClientApprovalRow,
  type StationKind,
} from '@tajwal/contracts'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import {
  seedChainWorld,
  seedClientApprovalItem,
  seedSubjectAtStation,
  type ChainFixture,
  type ChainFixtureStation,
} from '../../fixtures/p6/index.js'
import { ownerPool } from '../../setup.js'
import {
  createTestApp,
  seedSecondLegalEntity,
  type SecondLegalEntity,
  type TestApp,
} from '../../support/app.js'
import { expectPagedList } from '../../support/paging.js'

/**
 * `gate.md` §2 (`docs/phases/phase-6-workflow-portals/gate.md:17`), row
 * `m2-payroll-proceeds-client-outstanding.spec.ts`:
 *
 *   > Supervisor approves 40 records on a client-ON chain → 40 `client_approval` items
 *   > `pending` **and** the 40 records are at HR in the same transaction; HR and payroll
 *   > intake approve → `payroll_eligible = true` for all 40 while the items are still
 *   > `pending`; the eligibility expression does not reference `client_approval` (assert
 *   > on the generated column's definition); a later client approval changes only the
 *   > item; `GET /approvals/client/pending` ages the 40 and names the oldest.
 *
 * **Deviation from the brief's "40" (PD-190, reported not silently changed):**
 * `seedChainWorld` seeds ONE record per calendar day of `period` starting on day 1
 * (`fixtures/p6/subjects.ts:94-113`, `entryDate = \`${period}-${String(day).padStart(2,
 * '0')}\``) — no month has 40 days, so `records: 40` throws `date/time field value out
 * of range: "2026-05-32"` inside `seedAttendanceRecordFixture`, a FIXTURE error the
 * verification loop forbids. This file seeds `records: 31` (May 2026's own length,
 * the maximum the landed fixture supports in one call) everywhere gate.md's row says
 * "40", and every count below is this file's OWN seeded number — never the brief's — so
 * "golden not from the SUT" still holds.
 *
 * PINS:
 *   · FR-WFL-4 (requirements.md, quoted in the brief): payroll is fully decoupled from
 *     client approval — it proceeds on schedule; a delay hits the invoice only.
 *   · spec.md §2.4 (174–181): `payroll_eligible` is true when status = `approved`, i.e.
 *     every HOLDING station up to `payroll_intake` approved — "the client item's state
 *     is not in that expression, by construction."
 *   · `0602_attendance_workflow_columns.sql`: `payroll_eligible BOOLEAN GENERATED ALWAYS
 *     AS (status = 'approved') STORED` — the generated expression itself is the proof
 *     M2 case 3 pins on (PD-453).
 *   · PD-452: the four-value `status` vocabulary; `approved` is terminal.
 *   · `packages/contracts/src/workflow/client-approval.ts`:
 *     `clientPendingResponseSchema`, `clientApprovalRowSchema`.
 *   · CONVENTIONS §4 (INV-9): every list/total response states its row count.
 *
 * ## §2.5 A — the checks this file answers
 *
 * - **Red for the right reason.** Every route below is unregistered
 *   (`WorkflowModule`/`PortalsModule` are `@Module({})`) — each assertion checks the
 *   FUTURE success shape first, so the file is red with `expected 200, got 404`, not
 *   `expect(status).toBe(404)`; every 200-shaped body is additionally run through its
 *   contract schema.
 * - **Reaches the writer.** The 31 `client_approval` rows and the 31 records' station
 *   moves in case 1, and the `approved`/`payroll_eligible` state in case 2, are what the
 *   `act` calls under test are supposed to produce — fixtures only place records at
 *   their STARTING station (`seedSubjectAtStation`).
 * - **Golden not from the SUT.** `31` is what this file seeds
 *   (`seedChainWorld({records: 31})`, capped by the landed fixture — see the deviation
 *   note above); the generated column's DEFINITION (case 3) comes
 *   from `pg_attrdef`, not from any value the (nonexistent) service computed.
 * - **Negative control is reachable.** Case 2's negative control: the 31 items are read
 *   back as `pending` — not silently `approved` by a service that joined the wrong
 *   table — so "payroll_eligible while items are still pending" is a real, falsifiable
 *   claim, not a vacuous one.
 * - **Pins sourced.** See the PINS block; `0602`'s generated-column text is quoted
 *   verbatim in case 3's assertion message.
 * - **Tenancy probe.** Case 6, with a documented departure from the brief's cited
 *   source — see that case's own comment and this task's report.
 */

function stationOf(chain: ChainFixture, kind: StationKind): ChainFixtureStation {
  const station = chain.stations.find((s) => s.stationKind === kind)
  if (!station) throw new Error(`stationOf: chain ${chain.chainId} has no ${kind} station`)
  return station
}

let app: TestApp
let second: SecondLegalEntity

beforeAll(async () => {
  app = await createTestApp()
  second = await seedSecondLegalEntity()
  // WORKAROUND for a landed fixture defect — see m1-rejection-one-station.spec.ts's
  // own beforeAll comment for the full derivation (PD-190: `api/test/fixtures/p0/
  // index.ts:298,358`'s `user_role` id collides with `seedExternalRepFixture`'s fixed
  // `n=1` client-rep id when this is the first seedUser-driven call in the file).
  await app.asStaff()
})

afterAll(async () => {
  await second?.cleanup()
  await app?.close()
})

describe('M2 (authored) — payroll proceeds with client approval outstanding (FR-WFL-4, spec §2.4)', () => {
  it('case 1 — supervisor approves 31 records: 31 pending client items AND 31 records at HR, no HR record without an item (spec §2.4 ¶2; RED)', async () => {
    const world = await seedChainWorld(app, { clientApprovalEnabled: true, records: 31 })
    const supervisorStation = stationOf(world.chain, 'supervisor')
    expect(world.records, "this file's own golden count").toHaveLength(31)
    for (const record of world.records) {
      await seedSubjectAtStation({ recordId: record.id, stationId: supervisorStation.id })
    }

    for (const record of world.records) {
      const res = await world.actors.supervisor.agent
        .post(`/api/approvals/${supervisorStation.id}/act`)
        .set('Idempotency-Key', `m2-1-${record.id}`)
        .send({ subject_kind: 'attendance_record', subject_ref: record.id, decision: 'approve' })
      expect(res.status, `record ${record.id} — got ${res.status} (${res.text})`).toBe(200)
      actResponseSchema.parse(res.body)
    }

    const hrStation = stationOf(world.chain, 'hr')
    const { rows: hrRows } = await ownerPool().query<{ count: string }>(
      'SELECT count(*)::text AS count FROM attendance_record WHERE current_station_id = $1',
      [hrStation.id],
    )
    expect(hrRows[0]?.count, '31 records at HR — same transaction as the item, spec §2.4').toBe('31')

    const { rows: itemRows } = await ownerPool().query<{ count: string }>(
      `SELECT count(*)::text AS count FROM client_approval ca
         JOIN attendance_record r ON r.id = ca.attendance_record_id
        WHERE r.id = ANY($1::text[]) AND ca.state = 'pending'`,
      [world.records.map((r) => r.id)],
    )
    expect(itemRows[0]?.count).toBe('31')

    const { rows: joinRows } = await ownerPool().query<{ count: string }>(
      `SELECT count(*)::text AS count FROM attendance_record r
        WHERE r.current_station_id = $1
          AND NOT EXISTS (SELECT 1 FROM client_approval ca WHERE ca.attendance_record_id = r.id)`,
      [hrStation.id],
    )
    expect(joinRows[0]?.count, 'no record at HR lacks an item — the join proves it, not a count coincidence').toBe('0')
  })

  it('case 2 — HR and payroll intake approve all 31: payroll_eligible = true for all while every item is STILL pending (FR-WFL-4; RED)', async () => {
    const world = await seedChainWorld(app, { clientApprovalEnabled: true, records: 31 })
    const hrStation = stationOf(world.chain, 'hr')
    const payrollStation = stationOf(world.chain, 'payroll_intake')
    const clientStation = stationOf(world.chain, 'client_rep')
    for (const [index, record] of world.records.entries()) {
      await seedSubjectAtStation({ recordId: record.id, stationId: hrStation.id })
      // n = index + 1 — seedClientApprovalItem's id defaults to n=1, which collides
      // (client_approval_pkey) the SECOND time it is called in a loop without a
      // distinct disambiguator.
      await seedClientApprovalItem({
        n: index + 1,
        attendanceRecordId: record.id,
        stationId: clientStation.id,
        state: 'pending',
      })
    }

    // Negative control: the 31 items really are pending before payroll proceeds — the
    // claim below ("eligible while pending") is falsifiable, not vacuous.
    const { rows: pendingBefore } = await ownerPool().query<{ count: string }>(
      `SELECT count(*)::text AS count FROM client_approval WHERE attendance_record_id = ANY($1::text[]) AND state = 'pending'`,
      [world.records.map((r) => r.id)],
    )
    expect(pendingBefore[0]?.count).toBe('31')

    for (const record of world.records) {
      const hrRes = await world.actors.hr.agent
        .post(`/api/approvals/${hrStation.id}/act`)
        .set('Idempotency-Key', `m2-2-hr-${record.id}`)
        .send({ subject_kind: 'attendance_record', subject_ref: record.id, decision: 'approve' })
      expect(hrRes.status, `HR approve ${record.id} — got ${hrRes.status} (${hrRes.text})`).toBe(200)

      const payrollRes = await world.actors.payrollAccountant.agent
        .post(`/api/approvals/${payrollStation.id}/act`)
        .set('Idempotency-Key', `m2-2-payroll-${record.id}`)
        .send({ subject_kind: 'attendance_record', subject_ref: record.id, decision: 'approve' })
      expect(payrollRes.status, `payroll intake approve ${record.id} — got ${payrollRes.status} (${payrollRes.text})`).toBe(
        200,
      )
    }

    const { rows } = await ownerPool().query<{
      status: string
      current_station_id: string | null
      payroll_eligible: boolean
    }>(
      'SELECT status, current_station_id, payroll_eligible FROM attendance_record WHERE id = ANY($1::text[])',
      [world.records.map((r) => r.id)],
    )
    expect(rows).toHaveLength(31)
    for (const row of rows) {
      expect(row.status, 'PD-452: approved is terminal').toBe('approved')
      expect(row.current_station_id).toBeNull()
      expect(row.payroll_eligible, 'spec §2.4: every holding station up to payroll_intake approved').toBe(true)
    }

    const { rows: itemsAfter } = await ownerPool().query<{ count: string }>(
      `SELECT count(*)::text AS count FROM client_approval WHERE attendance_record_id = ANY($1::text[]) AND state = 'pending'`,
      [world.records.map((r) => r.id)],
    )
    expect(itemsAfter[0]?.count, 'FR-WFL-4: payroll never waited for the client — all 31 items still pending').toBe('31')
  })

  it("case 3 — the generated column's definition contains status and does NOT contain client_approval (0602; green today)", async () => {
    const { rows } = await ownerPool().query<{ definition: string }>(
      `SELECT pg_get_expr(d.adbin, d.adrelid) AS definition
         FROM pg_attrdef d
         JOIN pg_attribute a ON a.attrelid = d.adrelid AND a.attnum = d.adnum
        WHERE d.adrelid = 'attendance_record'::regclass AND a.attname = 'payroll_eligible'`,
    )
    const definition = rows[0]?.definition
    expect(definition, '0602: ADD COLUMN payroll_eligible … GENERATED ALWAYS AS (status = \'approved\') STORED').toBeDefined()
    expect(definition).toContain('status')
    expect(
      definition,
      "PD-453/spec §2.4: never from client_approval — 'by construction, not by a service remembering not to join the wrong table'",
    ).not.toContain('client_approval')
  })

  it('case 4 — a later client approval of one item changes ONLY that item; the record row is unchanged (minus updated_at) (spec §2.4; RED)', async () => {
    const world = await seedChainWorld(app, { clientApprovalEnabled: true, records: 1 })
    const hrStation = stationOf(world.chain, 'hr')
    const clientStation = stationOf(world.chain, 'client_rep')
    const rep = world.actors.clientRep
    if (!rep) throw new Error('expected a client rep when clientApprovalEnabled')
    const R = world.records[0]!
    await seedSubjectAtStation({ recordId: R.id, stationId: hrStation.id })
    const item = await seedClientApprovalItem({ attendanceRecordId: R.id, stationId: clientStation.id, state: 'pending' })

    const before = await ownerPool().query('SELECT * FROM attendance_record WHERE id = $1', [R.id])
    const beforeRow = before.rows[0] as Record<string, unknown>

    const res = await rep.agent
      .post(`/api/approvals/${clientStation.id}/act`)
      .set('Idempotency-Key', `m2-4-${R.id}`)
      .send({ subject_kind: 'attendance_record', subject_ref: R.id, decision: 'approve' })
    expect(res.status, `client approve — got ${res.status} (${res.text})`).toBe(200)

    const { rows: itemRows } = await ownerPool().query<{ state: string; completed_at: string | null }>(
      'SELECT state, completed_at FROM client_approval WHERE id = $1',
      [item.id],
    )
    expect(itemRows[0]?.state).toBe('approved')
    expect(itemRows[0]?.completed_at).not.toBeNull()

    const after = await ownerPool().query('SELECT * FROM attendance_record WHERE id = $1', [R.id])
    const afterRow = after.rows[0] as Record<string, unknown>
    const { updated_at: _beforeUpdatedAt, ...beforeRest } = beforeRow
    const { updated_at: _afterUpdatedAt, ...afterRest } = afterRow
    expect(afterRest, 'the record is untouched by a client-track action — compared column for column, minus updated_at').toEqual(
      beforeRest,
    )
  })

  it('case 5 — GET /approvals/client/pending ages 31 items and names the oldest (spec §2.6; RED)', async () => {
    const world = await seedChainWorld(app, { clientApprovalEnabled: true, records: 31 })
    const hrStation = stationOf(world.chain, 'hr')
    const clientStation = stationOf(world.chain, 'client_rep')
    const baseTime = Date.now() - 31 * 60_000
    for (const [index, record] of world.records.entries()) {
      await seedSubjectAtStation({ recordId: record.id, stationId: hrStation.id })
      // Distinct opened_at, oldest FIRST — the fixture's own INPUT, never a value the
      // (nonexistent) service assigned.
      await seedClientApprovalItem({
        n: index + 1,
        attendanceRecordId: record.id,
        stationId: clientStation.id,
        state: 'pending',
        openedAt: new Date(baseTime + index * 60_000).toISOString(),
      })
    }
    const oldestRecordId = world.records[0]!.id

    const { agent } = await app.asStaff()
    const paged = await expectPagedList(agent, '/api/approvals/client/pending', {
      query: { client_id: world.org.clientId, period: '2026-05' },
      limit: 2,
      orderKey: 'id',
      totalsKeys: [],
    })
    expect(paged.all.total_row_count, 'the full pending set is counted outside the page').toBe(31)
    const res = await agent.get(
      `/api/approvals/client/pending?client_id=${world.org.clientId}&period=2026-05`,
    )
    expect(res.status, `client pending read — got ${res.status} (${res.text})`).toBe(200)
    const body = clientPendingResponseSchema.parse(res.body)

    expect(body.pending_person_days, 'this file seeded exactly 31').toBe(31)
    expect(body.oldest_age_hours, 'the oldest item opened 31 minutes ago — at least 0 whole hours').toBeGreaterThanOrEqual(0)
    expect(body.oldest_attendance_record_id, 'the FIRST-opened record, by this file\'s own opened_at spacing').toBe(
      oldestRecordId,
    )
    expect(body.total_row_count, 'CONVENTIONS §4 / INV-9').toBe(31)
    const rowIds = body.rows.map((r: ClientApprovalRow & { attendance_record_id: string }) => r.attendance_record_id)
    expect(rowIds).toContain(oldestRecordId)
  })

  /**
   * Case 6 — tenancy. The brief points at `gates/p1/org-crud-dated.spec.ts` for how
   * phase 1's client routes behave against a foreign client id and says "pin THAT".
   * **That file contains no `asStaffOf` call at all** (`grep -c asStaffOf
   * api/test/gates/p1/org-crud-dated.spec.ts` = 0) — there is no tenancy probe in it to
   * read a behaviour off. Reported per PD-190 rather than fabricated.
   *
   * The nearest LANDED precedent for "a read filtered by a foreign-owned id, not a
   * path `:id`" is `ClientController.commercialContracts`
   * (`api/src/kernel/org/client.controller.ts:44-51`) →
   * `CommercialContractService.list` (`api/src/kernel/org/commercial-contract.service.ts:
   * 242-256`): `WHERE client_id = $1`, no `legal_entity_id` predicate at all — a
   * query-filtered list, never wrapped in `notFoundOn404`. That is CONVENTIONS §4's own
   * admitted gap ("data scope … is a claim, not a fact" for query-filtered reads), not
   * a specified behaviour this case can pin a NUMBER to. Given `GET
   * /approvals/client/pending` answers the `{rows, total_row_count, …}` LIST shape
   * (`clientPendingResponseSchema`) rather than a single-resource `:id` shape, this
   * case pins the list-endpoint convention — a filter that matches nothing WITHIN the
   * caller's own reach returns an EMPTY list, never a 404 — and flags the true
   * behaviour (today's landed code has no legal-entity predicate on this shape of
   * query, so a real leak is possible) as an open point in the task report rather than
   * asserting it silently.
   */
  it('case 6 — GET /approvals/client/pending for a foreign client_id — pinned to the list-endpoint convention, contradiction reported (RED)', async () => {
    const world = await seedChainWorld(app, { clientApprovalEnabled: true, records: 1 })
    const hrStation = stationOf(world.chain, 'hr')
    const clientStation = stationOf(world.chain, 'client_rep')
    const R = world.records[0]!
    await seedSubjectAtStation({ recordId: R.id, stationId: hrStation.id })
    await seedClientApprovalItem({ attendanceRecordId: R.id, stationId: clientStation.id, state: 'pending' })

    const control = await app.asStaff()
    const controlRes = await control.agent.get(
      `/api/approvals/client/pending?client_id=${world.org.clientId}&period=2026-05`,
    )
    expect(controlRes.status, 'route not registered yet — red for the right reason until P6-T03 lands').not.toBe(404)

    // asStaffOf(second) holding the FIRST entity's client_id — the tenancy probe
    // ORCHESTRATION §2.5 A requires, pinned to the list-endpoint convention this case's
    // own header explains (never 404 — this is a filtered LIST, not a `:id` read).
    const { agent } = await app.asStaffOf(second.id)
    const probe = await agent.get(`/api/approvals/client/pending?client_id=${world.org.clientId}&period=2026-05`)
    expect(probe.status, 'a filtered list never 404s — see this case\'s own header on the source contradiction').not.toBe(
      404,
    )
    const body = clientPendingResponseSchema.parse(probe.body)
    expect(body.rows, "a foreign entity's session reaches nothing inside its own scope").toEqual([])
    expect(body.pending_person_days).toBe(0)
  })
})
