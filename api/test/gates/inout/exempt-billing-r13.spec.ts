import { describe, expect, it } from 'vitest'
import { seedPayrollRuleLayer } from '../../fixtures/p5/index.js'
import {
  seedInoutWorld,
  type InoutWorld,
} from '../../fixtures/inout/index.js'
import { createBillingRunService } from '../../../src/money/billing/index.js'
import { fixedPayExemptVerdict } from '../../../src/operations/attendance/facts/fixed-pay-exempt.js'
import type { WriteContext } from '../../../src/platform/db/repository.js'
import { ownerPool } from '../../setup.js'

/**
 * `gates/inout/exempt-billing-r13.spec.ts` — PD-673 R13 / study §12.4, the two halves of the
 * billing side of the fixed-pay exempt rule that are NOT a new billing source.
 *
 * ## The rule under test
 * «Billing never derives a fixed-pay exempt employee's charge from attendance» (§12.4). A
 * fixed-pay exempt contract is priced by its commercial contract, never by a record. And the
 * PLACEMENT matters as much as the rule (§12.4 «Exclusion placement»): the exclusion is in
 * `loadAttendance`, BEFORE the approval, overlap and classification gates, so
 *
 *   «Stray records of an exempt person therefore can never refuse a run».
 *
 * That last clause is what these witnesses actually test, because it is observable and it is
 * the dangerous half. R9 keeps an exempt person's punches as EVIDENCE — stored, shown, never
 * priced — so a stray device segment on an exempt contract is a completely normal state after
 * cut-over. If such a record reached the candidate set it would do two kinds of damage: bill
 * the client hourly for time attendance is not priced from, and (worse) make the run REFUSE
 * through the classification-coverage gate. The first witness pins the run completing with no
 * hourly line; the second pins the contrast, that the same world WITHOUT the exemption is a
 * candidate and does refuse.
 *
 * ## The configuration-conflict contrast (OD-6 / R9)
 * `isFixedPayExempt` is three clauses: the person is flagged AND the contract's pay kind is
 * `monthly` AND the resolved `fingerprint_exempt_policy` is `fixed_salary_no_premiums` (§12.0).
 * The second witness flags the person and resolves the policy, but prices the contract
 * `daily` — so the predicate FAILS, the contract is a configuration conflict, and §12.4's
 * «A configuration-conflict contract is billed from attendance like any attendance-based
 * worker» applies. Same person, same punch, same day: the only difference is the pay kind.
 * That is what makes the first witness a statement about EXEMPTION rather than about records.
 *
 * ## What is NOT here
 * The `roster_required` and `lump_sum` REPLACEMENT lines are not built by this lane (the
 * `roster_required` source needs the billing-face projection read inside the run's
 * transaction, leave subtraction over the per-day breakdown, and its own migration, and is
 * reported as outstanding). These witnesses are deliberately about the half that REMOVES
 * attendance from an exempt contract's billing, which is what makes the later source
 * necessary rather than optional: with the exclusion in place and no replacement yet, an
 * exempt contract bills NOTHING. That is a safe state to be in — never a wrong number — and
 * the R13 rollout rule says the exclusion never lands ahead of its replacement in production.
 */

const CTX: WriteContext = {
  actorId: 'wsa-r13-exempt',
  actorRole: 'system',
  realm: 'staff',
  requestId: 'wsa-r13-exempt',
}

const PERIOD = '2026-05'
const STRAY_DAY = `${PERIOD}-12`

/** §12.0's third clause — the resolved policy that makes a flagged MONTHLY contract exempt. */
const EXEMPT_RULES = {
  fingerprint_exempt_policy: { enabled: true, policy: 'fixed_salary_no_premiums' },
} as const

/**
 * Puts the contract on a work package so it is a billing subject at all, and consumes the
 * rostering-projection refresh that the UPDATE dirties. `seedInoutWorld` does neither, and
 * without the first the run has no subject to bill — the same two steps
 * `gates/inout/holiday-allowance.spec.ts` states for the same reason.
 */
async function asBillingSubject(world: InoutWorld): Promise<void> {
  const { rows } = await ownerPool().query<{ work_package_id: string }>(
    `SELECT wp.id AS work_package_id
       FROM employment_contract ec
       JOIN work_package wp ON wp.legal_entity_id = ec.legal_entity_id
      WHERE ec.id = $1
      ORDER BY wp.id
      LIMIT 1`,
    [world.contractId],
  )
  const workPackageId = rows[0]?.work_package_id
  if (workPackageId === null || workPackageId === undefined) {
    throw new Error('exempt-billing-r13: the seeded org wrote no work package to bill against')
  }
  await ownerPool().query(
    `UPDATE employment_contract SET work_package_id = $1 WHERE id = $2`,
    [workPackageId, world.contractId],
  )
  await ownerPool().query(
    `INSERT INTO rostering_refresh_consumption (employment_contract_id, period, consumer, consumed_generation)
     SELECT employment_contract_id, period, 'classification', generation
       FROM rostering_projection_refresh_queue
      WHERE employment_contract_id = $1 AND period = $2`,
    [world.contractId, PERIOD],
  )
}

/**
 * A WORKED day on the contract: one complete `device` segment plus the record it produces,
 * written the way `segment-schema-wsb.spec.ts` writes one. Direct SQL because the point is
 * that the record EXISTS — whether a supervisor or a device put it there is irrelevant to
 * R13 — and because a segment-backed record is valid both before and after cut-over, so this
 * witness is the same witness in the cut-over run.
 */
async function strayWorkedDay(world: InoutWorld): Promise<void> {
  const inAt = `${STRAY_DAY}T06:00:00.000Z`
  const outAt = `${STRAY_DAY}T14:00:00.000Z`
  await ownerPool().query(
    `INSERT INTO punch_pair
       (id, in_at, out_at, entry_date, duration_seconds, pairing_method, origin,
        person_id, employment_contract_id)
     VALUES ($1, $2::timestamptz, $3::timestamptz, $4::date,
             EXTRACT(EPOCH FROM ($3::timestamptz - $2::timestamptz))::int,
             'state_machine', 'device', $5, $6)`,
    ['r13-stray-pair', inAt, outAt, STRAY_DAY, world.personId, world.contractId],
  )
  await ownerPool().query(
    `INSERT INTO attendance_record
       (id, legal_entity_id, person_id, employment_contract_id, entry_date, punch_pair_id,
        device_seconds, payable_seconds, billable, source_flag, version, created_by,
        site_id, department_id)
     SELECT $1, ec.legal_entity_id, $2, $3, $4::date, $5,
            EXTRACT(EPOCH FROM ($7::timestamptz - $6::timestamptz))::int,
            0, true, 'آلي', 1, 'r13-spec',
            ec.site_id, ec.department_id
       FROM employment_contract ec
      WHERE ec.id = $3`,
    ['r13-stray-record', world.personId, world.contractId, STRAY_DAY, 'r13-stray-pair', inAt, outAt],
  )
}

async function billingLines(world: InoutWorld): Promise<Array<{ source_kind: string; hour_class: string; quantity_seconds: number | null }>> {
  const { rows } = await ownerPool().query<{
    source_kind: string
    hour_class: string
    quantity_seconds: number | null
  }>(
    `SELECT source_kind, hour_class, quantity_seconds
       FROM billing_line
      WHERE employment_contract_id = $1 AND status <> 'void'`,
    [world.contractId],
  )
  return rows
}

describe('PD-673 R13 · a fixed-pay exempt contract is never billed from attendance', () => {
  it('bills nothing for a stray device segment on an exempt contract, and the run is not refused by it', async () => {
    await seedPayrollRuleLayer({ parameters: EXEMPT_RULES, taxBrackets: false, ssBounds: false })
    const world = await seedInoutWorld({
      period: PERIOD,
      fingerprintExempt: true,
      attendanceType: 'شهري',
      payRateKind: 'monthly',
    })
    await asBillingSubject(world)
    await strayWorkedDay(world)

    // Precondition, stated rather than assumed: the contract really is exempt, AND the
    // segment really produced a record. Without a record there would be nothing to exclude.
    await expect(fixedPayExemptVerdict(world.contractId, STRAY_DAY)).resolves.toMatchObject({
      exempt: true,
    })
    const { rows: records } = await ownerPool().query<{ entry_date: string }>(
      `SELECT entry_date::text AS entry_date FROM attendance_record
        WHERE employment_contract_id = $1`,
      [world.contractId],
    )
    expect(
      records,
      'the witness is about a STRAY record — if none was written there is nothing to exclude',
    ).toHaveLength(1)

    // The run must COMPLETE. This is the placement claim of §12.4: the exclusion is in
    // `loadAttendance`, before the classification gate, so an exempt person's stray record
    // can never refuse a run. A `ClassificationIncomplete` here would mean the record
    // reached the candidate set.
    const started = await createBillingRunService().start(
      { scope: { commercial_contract_id: await commercialContractOf(world) }, period: PERIOD },
      CTX,
    )
    expect(started, 'an exempt contract’s stray record must not refuse the billing run').toBeTruthy()

    const lines = await billingLines(world)
    expect(
      lines.filter((line) => line.hour_class === 'regular' || line.hour_class === 'overtime'),
      'R13 / §12.4 — billing never derives a fixed-pay exempt employee’s charge from ' +
        'attendance. A stray device segment is EVIDENCE (R9), never an hourly quantity, so ' +
        'no `regular`/`overtime` line may be written for it',
    ).toEqual([])
  })

  it('a configuration-conflict contract (flagged, but not monthly) IS a billing candidate — the contrast that makes the first witness about exemption', async () => {
    await seedPayrollRuleLayer({ parameters: EXEMPT_RULES, taxBrackets: false, ssBounds: false })
    // Flagged, policy resolved, but priced `daily` — §12.0's predicate fails on its pay-kind
    // clause, so §12.4's «a configuration-conflict contract is billed from attendance» applies.
    const world = await seedInoutWorld({
      period: PERIOD,
      fingerprintExempt: true,
      attendanceType: 'يوميات',
      payRateKind: 'daily',
    })
    await asBillingSubject(world)
    await strayWorkedDay(world)

    await expect(fixedPayExemptVerdict(world.contractId, STRAY_DAY)).resolves.toMatchObject({
      exempt: false,
    })

    // The observable consequence of being a candidate: the run reaches a GATE and refuses on
    // the record. Which gate is an implementation detail — it is the approval gate today and
    // the classification-coverage gate once that record is classified — so the assertion is
    // the refusal itself, not a gate's name. What matters is the contrast with the first
    // witness: the same punch, the same world, and here the run is REFUSED because the record
    // is billable, where there the run completes because the contract is exempt.
    await expect(
      createBillingRunService().start(
        { scope: { commercial_contract_id: await commercialContractOf(world) }, period: PERIOD },
        CTX,
      ),
    ).rejects.toThrow()
  })
})

/** The work package's commercial contract — the run's scope. */
async function commercialContractOf(world: InoutWorld): Promise<string> {
  const { rows } = await ownerPool().query<{ commercial_contract_id: string }>(
    `SELECT wp.commercial_contract_id
       FROM employment_contract ec
       JOIN work_package wp ON wp.id = ec.work_package_id
      WHERE ec.id = $1`,
    [world.contractId],
  )
  const id = rows[0]?.commercial_contract_id
  if (id === undefined) throw new Error('exempt-billing-r13: no commercial contract for the world')
  return id
}
