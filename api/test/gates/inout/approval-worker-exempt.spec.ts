import { dailySheetApprovalResponseSchema } from '@tajwal/contracts'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { seedContractFixture, seedPersonFixture } from '../../fixtures/p1/index.js'
import { seedRosterCoverFixture } from '../../fixtures/p2/index.js'
import { seedAttendanceRecordFixture } from '../../fixtures/p3/index.js'
import { seedAttendanceRuleLayer } from '../../fixtures/inout/index.js'
import { seedPayrollRuleLayer } from '../../fixtures/p5/index.js'
import { prepareAttendanceForApprovalFixture, seedRoutingWorld } from '../../workflow/approval-routing/fixtures.js'
import { createTestApp, type TestApp } from '../../support/app.js'

/**
 * `gates/inout/approval-worker-exempt.spec.ts` — PD-673 §20 (T-16) and R9, the APPROVAL-INBOX
 * side of the exempt signal: `DailySheetWorkerApprovalRow.contract_exempt`.
 *
 * ## Why this file exists beside `gates/inout/print-row-segments.spec.ts`
 *
 * That file owns T-9's print row, which carries the SAME verdict from the SAME predicate
 * (`DailySheetPrintRow.contract_exempt`, read at `daily-sheet.service.ts:657-658`). This file
 * owns T-16's, read at `approval.service.ts` beside the segments. Two screens, one answer: if
 * the inbox grew a second implementation of «is this contract exempt» it would drift from the
 * paper a client representative signs, and the drift would be invisible until a supervisor
 * approved a sheet that said one thing while the printout said another.
 *
 * ## The population, and what this file therefore does NOT assert
 *
 * T-9's rows are built by iterating CONTRACTS (`loadPrintContracts` lists every contract on
 * the date), which is why the print row can be exempt with no attendance record at all. T-16's
 * rows are built by iterating `snapshot.rows`, and `loadDailySheetSnapshot` selects
 * `FROM attendance_record ar` (`sheet-fingerprint.ts:186-187`) — the list is RECORDS-DRIVEN. So
 * an exempt contract-day with no record never reaches this screen, and a test that pinned
 * «the exempt worker with no record appears here» would pin a population change, not this
 * field's correctness. Adding rows to that population is a separate decision with a
 * fingerprint consequence (the rows feed `buildSheetFingerprint`, so a new field on them would
 * change the hash of every already-signed sheet — the warning already sits above the map at
 * `approval.service.ts`). It is deliberately out of scope here.
 *
 * What IS in scope, and what the world below exercises: an exempt contract-day that DOES carry
 * a record. Real punches on a fixed-pay contract are EVIDENCE (§12.1, «segments are allowed but
 * optional»), so such a row is exactly the one the approver is signing. Before the cut-over it
 * was read as `segments: []` beside real hours; the owner's immediate cut-over (WS-F ruling 1)
 * retired that shape, so the row is now segment-backed and the case watches the verdict stay a
 * READING beside the clock rather than replace it.
 *
 * ## The world
 *
 * `seedRoutingWorld` gives the sheet, the chain and a signed station, with ONE ordinary
 * attendance-based worker (رانيا, `contract_exempt: false`). This file adds a SECOND contract on
 * the same department and date: مؤيد, flagged `fingerprint_exempt`, monthly, under
 * `EXEMPT_RULES` — all three clauses of §12.0, so the predicate resolves `true` for it and
 * `false` for رانيا, whose person is not flagged. Two rows on one sheet, one verdict each.
 */

/** §12.0's third clause — the resolved policy that makes the exemption true on the date. */
const EXEMPT_RULES = {
  fingerprint_exempt_policy: { enabled: true, policy: 'fixed_salary_no_premiums' },
} as const

const SHEET_DATE = '2026-09-30'
const PERIOD = '2026-09'

type World = Awaited<ReturnType<typeof seedRoutingWorld>> & { exemptContractId: string }

/**
 * `seedRoutingWorld`'s world plus one exempt contract-day that carries a record. The record is
 * what puts the row in the inbox at all (see the header), and its hours are what the approver
 * signs: an exemption changes what the clock MEANS for this worker, not the number.
 */
async function seedExemptWorld(app: TestApp): Promise<World> {
  // PER TEST, never in `beforeAll` (PD-147): `rule_set`/`rule`/`rule_template` are truncated
  // between tests, so a `beforeAll` rule layer is there for the first case and gone for the
  // second — which reads like a bug in the code under test. `EXEMPT_RULES` is what makes
  // §12.0's third clause resolve for the exempt contract.
  await seedAttendanceRuleLayer()
  await seedPayrollRuleLayer({ parameters: EXEMPT_RULES })
  const world = await seedRoutingWorld(app, [SHEET_DATE])

  const exemptPerson = await seedPersonFixture({ n: 2, nameAr: 'مؤيد', fingerprintExempt: true })
  const exemptContract = await seedContractFixture({
    n: 2,
    personId: exemptPerson.id,
    siteId: world.org.siteId,
    departmentId: world.org.openDepartmentId,
  })
  await seedRosterCoverFixture({
    contractIds: [exemptContract.id],
    period: PERIOD,
    hours: 8,
    restWeekdays: [],
  })
  const record = await seedAttendanceRecordFixture({
    employmentContractId: exemptContract.id,
    departmentId: world.org.openDepartmentId,
    entryDate: SHEET_DATE,
    payableSeconds: 28_800,
    deviceSeconds: 28_800,
  })
  if (record.outOfRoster) {
    throw new Error('seedExemptWorld: the exempt row came back out of roster — the cover did not apply (PD-137)')
  }

  await prepareAttendanceForApprovalFixture({
    contractIds: [world.contract.id, exemptContract.id],
    periods: [PERIOD],
    legalEntityId: world.org.legalEntityId,
  })

  // Signed AFTER both records exist: the fingerprint is taken at signing time, and the inbox
  // re-reads the same rows on every request.
  const sign = await world.preparer.agent.post(`/api/daily-sheets/${world.sheets[0]!.id}/sign`).send({
    signed_by: null,
    note: null,
    route: [world.final.id],
  })
  if (sign.status !== 200) throw new Error(`seedExemptWorld: signing failed ${sign.status} — ${sign.text}`)

  return { ...world, exemptContractId: exemptContract.id }
}

async function readDetail(world: World) {
  const response = await world.approver.agent.get(`/api/daily-sheets/${world.sheets[0]!.id}/approval`)
  expect([200], response.text).toContain(response.status)
  return dailySheetApprovalResponseSchema.parse(response.body)
}

describe('PD-673 §20 (T-16) — the approval inbox worker row carries its exempt verdict', () => {
  let app: TestApp

  beforeAll(async () => { app = await createTestApp() })
  afterAll(async () => { await app?.close() })

  it('answers `contract_exempt: true` for the exempt contract-day and `false` for the timed one', async () => {
    const world = await seedExemptWorld(app)
    const detail = await readDetail(world)

    const exempt = detail.workers.find((row) => row.employment_contract_id === world.exemptContractId)
    expect(exempt, 'the exempt contract-day must be a row of its own').toBeDefined()
    const timed = detail.workers.find((row) => row.employment_contract_id === world.contract.id)
    expect(timed, 'the ordinary attendance-based worker must still be a row').toBeDefined()

    // THE PREDICATE, ON THE INBOX: §12.0's three clauses hold for مؤيد and fail for رانيا
    // (whose person carries no `fingerprint_exempt` flag at all), so the same batched call
    // answers both — the verdict is per CONTRACT, never per person and never per screen.
    expect(exempt!.contract_exempt, 'the §12.0 predicate did not resolve true for the exempt contract').toBe(true)
    expect(timed!.contract_exempt, 'an attendance-based contract is never exempt').toBe(false)
    // Both are BOOLEANS. A nullable verdict would force the screen to invent a third Arabic
    // word, so the schema is `z.boolean()` and «could not prove it» is spelled `false`.
    for (const row of detail.workers) {
      expect(typeof row.contract_exempt, `${row.person_name_ar} carries no boolean verdict`).toBe('boolean')
    }
  })

  it('keeps the hours and the record id of the exempt row, and is a reading and not a write', async () => {
    const world = await seedExemptWorld(app)
    const detail = await readDetail(world)
    const exempt = detail.workers.find((row) => row.employment_contract_id === world.exemptContractId)!

    // The exemption is a READING, not an edit: the approver still signs real hours, and the
    // row keeps the record it was read from.
    expect(exempt.payable_seconds).toBe(28_800)
    expect(exempt.attendance_record_id).toBeTruthy()

    // WHAT CHANGED AND WHY THE INTENT SURVIVED. Before the cut-over this row arrived as
    // `segments: []` beside real hours — byte-for-byte a legacy totals-only row, which is what
    // made it the interesting shape: an exempt contract's evidence is allowed but optional, so
    // a record with no clocks was the ONLY thing on this screen that could not be segment-read.
    // The owner ruled the cut-over immediate (WS-F ruling 1), so no such row can exist in any
    // environment: R1 makes every attended day one or more complete segments and
    // `attendance_record_has_effective_segment` refuses a record without one at COMMIT. The
    // row is therefore segment-backed now, and the honest witness is that the clock is there
    // and reads the same every time.
    //
    // The claim this case protects is NOT «the exempt row has no segments» — that shape is
    // retired — it is «the exemption does not EDIT the evidence»: the approver signs the real
    // hours the record already had, and §12.0's verdict is reported BESIDE the segment rather
    // than in place of it. So the row must carry the record's own segment, of the record's own
    // length, and the verdict must not have changed any of it.
    expect(
      exempt.segments.map((segment) => segment.pair_id),
      'exactly the one segment behind the record, read through the effective predicate (not ' +
        'superseded, not held) — the exemption neither drops the clock nor invents one',
    ).toHaveLength(1)
    expect(
      new Date(exempt.segments[0]!.out_at).getTime() - new Date(exempt.segments[0]!.in_at).getTime(),
      'the segment the approver signs is the record\'s own 8 h — the exemption changes what the ' +
        'clock MEANS for this worker, not the number on the sheet',
    ).toBe(28_800 * 1000)

    // A READING, not a write: the field lives beside `segments` on the read and nowhere near
    // `SheetSnapshotRow`, so it cannot reach `buildSheetFingerprint`. Read it twice and the
    // verdict is the same — the signature was taken before the field existed in the read and
    // the sheet still verifies.
    const again = await readDetail(world)
    const repeat = again.workers.find((row) => row.employment_contract_id === world.exemptContractId)!
    expect(repeat.contract_exempt).toBe(true)
    expect(repeat.payable_seconds).toBe(exempt.payable_seconds)
    expect(repeat.attendance_record_id).toBe(exempt.attendance_record_id)
  })

})
