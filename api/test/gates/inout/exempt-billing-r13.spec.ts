import { commercialContractSuccessorSchema } from '@tajwal/contracts'
import { describe, expect, it } from 'vitest'
import { seedPayrollRuleLayer } from '../../fixtures/p5/index.js'
import {
  seedInoutWorld,
  type InoutWorld,
} from '../../fixtures/inout/index.js'
import { createBillingRunService } from '../../../src/money/billing/index.js'
import { createCommercialContractService } from '../../../src/kernel/org/index.js'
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
async function asBillingSubject(world: InoutWorld): Promise<string> {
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
  return workPackageId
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

describe('PD-673 R13 · the lump_sum branch: a monthly price has never been proven to fire', () => {
  it('writes a lump_sum line for a uom=month price-list item, once per contract × item × period', async () => {
    await seedPayrollRuleLayer({ parameters: EXEMPT_RULES, taxBrackets: false, ssBounds: false })
    const world = await seedInoutWorld({
      period: PERIOD,
      fingerprintExempt: true,
      attendanceType: 'شهري',
      payRateKind: 'monthly',
    })
    await asBillingSubject(world)
    await flagContractJobTitleAsBillingTitle(world)

    // The WS-A spike found 0 `uom = 'month'` items anywhere in dev / fresh / QA, and said
    // `lump_sum` «emits nothing today and needs a first-run proof before WS-F relies on it».
    // This is that proof, and it is the R13 (1) branch: a monthly price bills the existing
    // `lump_sum` line and needs no attendance at all — so this world writes NO record and
    // still expects a charge.
    const { rows: pointerRows } = await ownerPool().query<{
      legal_entity_id: string
      commercial_contract_id: string
      series_id: string
    }>(
      `SELECT cc.legal_entity_id, cc.id AS commercial_contract_id, pl.series_id
         FROM employment_contract ec
         JOIN work_package wp ON wp.id = ec.work_package_id
         JOIN commercial_contract cc ON cc.id = wp.commercial_contract_id
         JOIN price_list pl ON pl.id = cc.price_list_id
        WHERE ec.id = $1`,
      [world.contractId],
    )
    const pointer = pointerRows[0]
    if (pointer === undefined) throw new Error('lump_sum proof: the contract has no price-list pointer')
    await ownerPool().query(
      `INSERT INTO price_list
         (id, series_id, legal_entity_id, commercial_contract_id, name_ar, status, valid_from, created_by)
       VALUES ('r13-lump-list', $3, $1, $2, 'قائمة شهرية', 'active', $4::date, 'r13-spec')`,
      [pointer.legal_entity_id, pointer.commercial_contract_id, pointer.series_id, `${PERIOD}-01`],
    )
    const { rows: titleRows } = await ownerPool().query<{
      billing_title_id: string | null
      grade_id: string | null
    }>(
      `SELECT ec.grade_id, CASE
                WHEN ec.billing_title_id IS NOT NULL THEN ec.billing_title_id
                WHEN jt.is_billing_title THEN ec.job_title_id
                ELSE NULL
              END AS billing_title_id
         FROM employment_contract ec
         JOIN job_title jt ON jt.id = ec.job_title_id
        WHERE ec.id = $1`,
      [world.contractId],
    )
    const titleId = titleRows[0]?.billing_title_id
    const gradeId = titleRows[0]?.grade_id
    if (titleId == null) throw new Error('lump_sum proof: no billing title to price')
    // The `lump_sum` read selects the monthly item by LIST and uom, not by grade, so the cell
    // only needs the one the contract carries to satisfy `price_list_item.grade_id`.
    if (gradeId == null) throw new Error('lump_sum proof: the contract has no grade for the price cell')
    await ownerPool().query(
      `INSERT INTO price_list_item
         (id, price_list_id, billing_title_id, grade_id, hour_class, unit_rate, uom, unconfirmed)
       VALUES ('r13-lump-item', 'r13-lump-list', $1, $2, 'regular', '900.0000', 'month', false)`,
      [titleId, gradeId],
    )

    const { rows: before } = await ownerPool().query<{ count: number }>(
      `SELECT count(*)::int AS count FROM attendance_record WHERE employment_contract_id = $1`,
      [world.contractId],
    )
    expect(before[0]?.count, 'R13 (1) — a monthly price bills a lump sum and needs NO attendance').toBe(0)

    await createBillingRunService().start(
      { scope: { commercial_contract_id: await commercialContractOf(world) }, period: PERIOD },
      CTX,
    )

    const { rows } = await ownerPool().query<{
      source_kind: string
      uom: string
      quantity: string | null
      unit_rate: string | null
      classification_source: string
      quantity_basis: string
      status: string
    }>(
      `SELECT source_kind, uom, quantity, unit_rate, classification_source, quantity_basis, status
         FROM billing_line
        WHERE commercial_contract_id = $1 AND source_kind = 'lump_sum' AND status <> 'void'`,
      [pointer.commercial_contract_id],
    )
    expect(
      rows,
      'R13 (1) — a contract priced MONTHLY bills the existing `lump_sum` line, one per ' +
        'contract × price-list item × period. No attendance is involved, which is the proof ' +
        'that the branch fires at all',
    ).toHaveLength(1)
    expect(rows[0]?.uom).toBe('month')
    expect(Number(rows[0]?.unit_rate)).toBe(900)
    // A lump sum is a period charge for a period's service, not a measurement of hours, so
    // its basis stays `actual_attendance`'s default: the enum's job is to say what the
    // quantity IS, and a month is neither attendance nor rostered hours.
    expect(rows[0]?.quantity_basis).toBe('actual_attendance')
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

/**
 * The `regular`-hour-class price cell for this world's title, inserted on the commercial
 * contract's in-force price list. `uom` is a parameter because the SECOND witness's whole
 * claim is that a `uom = 'month'` cell is not an hourly rate — so the two tests differ in
 * exactly one column of one row.
 */
async function priceRegularHour(
  world: InoutWorld,
  options: { uom: 'hour' | 'month'; rate: string },
): Promise<void> {
  const { rows: pointerRows } = await ownerPool().query<{
    legal_entity_id: string
    commercial_contract_id: string
    list_owner_id: string
    series_id: string
  }>(
    `SELECT cc.legal_entity_id, cc.id AS commercial_contract_id,
            pl.commercial_contract_id AS list_owner_id, pl.series_id
       FROM employment_contract ec
       JOIN work_package wp ON wp.id = ec.work_package_id
       JOIN commercial_contract cc ON cc.id = wp.commercial_contract_id
       JOIN price_list pl ON pl.id = cc.price_list_id
      WHERE ec.id = $1`,
    [world.contractId],
  );
  const pointer = pointerRows[0]
  if (pointer === undefined) throw new Error('exempt-billing-r13: the contract has no price-list pointer')

  // PD-500/R-25 lineage: the resolver reads the pointer's DATED version in force on the
  // work date, not the pointer. The world fixture seeds a pointer with no such version, so
  // the witness writes one — a cell on the pointer would be a cell no run ever reads, which
  // is a silent way to test nothing.
  const { rows: versionRows } = await ownerPool().query<{ id: string }>(
    `SELECT pl.id
       FROM price_list pl
      WHERE pl.legal_entity_id = $1 AND pl.commercial_contract_id = $2 AND pl.series_id = $3
        AND pl.status <> 'draft'
        AND pl.valid_from <= $4::date
        AND (pl.valid_to IS NULL OR $4::date < pl.valid_to)
      ORDER BY pl.valid_from DESC
      LIMIT 1`,
    [pointer.legal_entity_id, pointer.list_owner_id, pointer.series_id, `${PERIOD}-01`],
  );
  const priceListId = versionRows[0]?.id ?? `r13-list-${world.contractId}`
  if (versionRows[0] === undefined) {
    await ownerPool().query(
      `INSERT INTO price_list
         (id, series_id, legal_entity_id, commercial_contract_id, name_ar, status, valid_from, created_by)
       VALUES ($1, $4, $2, $3, 'قائمة شهرية', 'active', $5::date, 'r13-spec')
       ON CONFLICT (id) DO NOTHING`,
      [priceListId, pointer.legal_entity_id, pointer.list_owner_id, pointer.series_id, `${PERIOD}-01`],
    )
  }

  const { rows: titleRows } = await ownerPool().query<{
    billing_title_id: string | null
    grade_id: string | null
  }>(
    // The SAME title rule the run's subject read uses (phase-1 FR-BIL-1): an explicit
    // `billing_title_id`, else the job title when it is flagged as a billing title. The
    // seeded world has no explicit one, so the cell has to follow the fallback or it would
    // price a title the run never asked for.
    `SELECT ec.grade_id,
            CASE
              WHEN ec.billing_title_id IS NOT NULL THEN ec.billing_title_id
              WHEN jt.is_billing_title THEN ec.job_title_id
              ELSE NULL
            END AS billing_title_id
       FROM employment_contract ec
       JOIN job_title jt ON jt.id = ec.job_title_id
      WHERE ec.id = $1`,
    [world.contractId],
  );
  const title = titleRows[0]
  if (title?.billing_title_id == null) {
    throw new Error('exempt-billing-r13: the seeded contract has no billing title to price')
  }
  await ownerPool().query(
    `INSERT INTO price_list_item
       (id, price_list_id, billing_title_id, grade_id, hour_class, unit_rate, uom, unconfirmed)
     VALUES ($1, $2, $3, $4, 'regular', $5::numeric, $6, false)
     ON CONFLICT (id) DO NOTHING`,
    [`r13-cell-${world.contractId}`, priceListId, title.billing_title_id, title.grade_id, options.rate, options.uom],
  )
}

/**
 * The run's subject read requires a billing title, and its only source is
 * `employment_contract.billing_title_id` or a job title flagged `is_billing_title`. The
 * seeded world's title is neither, so without this the contract is not a billing subject and
 * no line of any kind can be written — the same fixture gap the work-package linkage above
 * covers, and stated here rather than by editing a fixture another lane owns.
 */
async function flagContractJobTitleAsBillingTitle(world: InoutWorld): Promise<void> {
  await ownerPool().query(
    `UPDATE job_title SET is_billing_title = true
      WHERE id = (SELECT job_title_id FROM employment_contract WHERE id = $1)`,
    [world.contractId],
  )
}

type RosterRequiredLine = {
  commercial_contract_id: string
  source_kind: string
  hour_class: string
  uom: string
  classification_source: string
  quantity_basis: string
  quantity_seconds: number | null
  status: string
  hold_reason: string | null
  unit_rate: string | null
  price_list_item_id: string | null
  trace_steps: Array<{ label: string; from: string; value: string }>
}

async function rosterRequiredLines(world: InoutWorld): Promise<RosterRequiredLine[]> {
  const { rows } = await ownerPool().query<RosterRequiredLine>(
    `SELECT bl.commercial_contract_id, bl.source_kind, bl.hour_class, bl.uom,
            bl.classification_source, bl.quantity_basis, bl.quantity_seconds, bl.status,
            bl.hold_reason, bl.unit_rate, bl.price_list_item_id, trace.steps AS trace_steps
       FROM billing_line bl
       JOIN resolution_trace trace ON trace.id = bl.trace_id
      WHERE bl.employment_contract_id = $1 AND bl.source_kind = 'roster_required'
        AND bl.status <> 'void'`,
    [world.contractId],
  )
  return rows
}

/**
 * The projection's own «المطلوب» for the world — the number the line must equal.
 *
 * READ AFTER THE RUN, deliberately: the run is what refreshes the projection inside its own
 * transaction (R13), so before the run there is nothing here to compare against. That is not
 * a weakness of the check — it is the point that the number on the line is the projection the
 * invoice was written from, and a stale materialisation cannot quietly become the charge.
 */
async function billingProjectionRequiredSeconds(
  world: InoutWorld,
): Promise<{ required_seconds: number; work_days: number }> {
  const { rows } = await ownerPool().query<{
    required_seconds: number | string
    work_days: number | string
  }>(
    `SELECT p.required_seconds,
            (SELECT count(*) FROM jsonb_array_elements(p.breakdown) e
              WHERE e->>'day_kind' = 'work') AS work_days
       FROM rostering_projection p
      WHERE p.employment_contract_id = $1 AND p.period = $2 AND p.face = 'billing'`,
    [world.contractId, PERIOD],
  )
  return {
    required_seconds: Number(rows[0]?.required_seconds ?? 0),
    work_days: Number(rows[0]?.work_days ?? 0),
  }
}

describe('PD-673 R13 · the roster_required charge is المطلوب, not attendance', () => {
  it('bills the exempt contract its rostered required hours at the hourly rate, and says so on the line', async () => {
    await seedPayrollRuleLayer({ parameters: EXEMPT_RULES, taxBrackets: false, ssBounds: false })
    const world = await seedInoutWorld({
      period: PERIOD,
      fingerprintExempt: true,
      attendanceType: 'شهري',
      payRateKind: 'monthly',
    })
    await asBillingSubject(world)
    await flagContractJobTitleAsBillingTitle(world);
    await priceRegularHour(world, { uom: 'hour', rate: '2.5000' })

    await createBillingRunService().start(
      { scope: { commercial_contract_id: await commercialContractOf(world) }, period: PERIOD },
      CTX,
    )

    // Precondition, read AFTER the run because the run is what materialises the projection
    // (R13 reads it in the run's own transaction). The witness needs employed work days to
    // charge for, or a `roster_required` line of 0 seconds would prove nothing.
    const projection = await billingProjectionRequiredSeconds(world)
    expect(projection.work_days, 'the witness needs employed work days to charge for').toBeGreaterThan(0)
    expect(projection.required_seconds).toBeGreaterThan(0)

    const lines = await rosterRequiredLines(world)
    expect(
      lines,
      'R13 §12.4 item 3 — a fixed-pay exempt contract whose price is HOURLY is billed a ' +
        '`roster_required` line: its quantity is «المطلوب» from the rostering projection, ' +
        'never a device total and never actual attendance',
    ).toHaveLength(1)
    const line = lines[0]!
    expect(line.quantity_seconds).toBe(projection.required_seconds)
    expect(line.hour_class, 'basic hour class, never overtime — there is no attendance to be late').toBe('regular')
    expect(line.uom).toBe('hour')
    expect(line.classification_source).toBe('roster_required')
    expect(line.quantity_basis).toBe('roster_required_hours')
    // `unit_rate` is NUMERIC(40,20), so the value is the rate and not its 2-dp spelling.
    expect(Number(line.unit_rate)).toBe(2.5)
    expect(line.status, 'a priced line is a draft, not a hold').toBe('draft')
  })

  it('prices a successor roster_required line from its inherited predecessor list', async () => {
    await seedPayrollRuleLayer({ parameters: EXEMPT_RULES, taxBrackets: false, ssBounds: false })
    const world = await seedInoutWorld({
      period: PERIOD,
      fingerprintExempt: true,
      attendanceType: 'شهري',
      payRateKind: 'monthly',
    })
    const workPackageId = await asBillingSubject(world)
    await flagContractJobTitleAsBillingTitle(world)
    const predecessorId = await commercialContractOf(world)
    const { successor } = await createCommercialContractService().createSuccessor(
      predecessorId,
      commercialContractSuccessorSchema.parse({
        effective_from: '2026-04-01',
        billable_default: false,
      }),
      CTX,
    )
    expect(successor.price_list_id, 'A-1 carries the predecessor pointer by default').toBeTruthy()
    await ownerPool().query('UPDATE work_package SET commercial_contract_id = $2 WHERE id = $1', [
      workPackageId,
      successor.id,
    ])
    await priceRegularHour(world, { uom: 'hour', rate: '4.7500' })

    await createBillingRunService().start(
      { scope: { commercial_contract_id: successor.id }, period: PERIOD },
      CTX,
    )

    const projection = await billingProjectionRequiredSeconds(world)
    expect(projection.required_seconds).toBeGreaterThan(0)
    const lines = await rosterRequiredLines(world)
    expect(lines).toHaveLength(1)
    expect(lines[0]).toMatchObject({
      commercial_contract_id: successor.id,
      source_kind: 'roster_required',
      status: 'draft',
      unit_rate: '4.75000000000000000000',
      price_list_item_id: `r13-cell-${world.contractId}`,
    })
    expect(lines[0]?.quantity_seconds).toBe(projection.required_seconds)
    expect(lines[0]?.trace_steps).toEqual(
      expect.arrayContaining([
        expect.objectContaining({
          label: 'price list',
          from: expect.stringContaining(`price_list_item:r13-cell-${world.contractId}`),
          value: 'hit',
        }),
      ]),
    )
  })

  it('does not read a uom = month cell as the hourly rate (the cell unit is part of the cell)', async () => {
    await seedPayrollRuleLayer({ parameters: EXEMPT_RULES, taxBrackets: false, ssBounds: false })
    const world = await seedInoutWorld({
      period: PERIOD,
      fingerprintExempt: true,
      attendanceType: 'شهري',
      payRateKind: 'monthly',
    })
    await asBillingSubject(world)
    // The ONLY cell for this title/grade/hour class, and it is priced per MONTH. Before the
    // `uom` filter it was returned as this line's hourly rate, i.e. a month priced per hour.
    await flagContractJobTitleAsBillingTitle(world);
    await priceRegularHour(world, { uom: 'month', rate: '900.0000' })

    await createBillingRunService().start(
      { scope: { commercial_contract_id: await commercialContractOf(world) }, period: PERIOD },
      CTX,
    )

    const lines = await rosterRequiredLines(world)
    expect(lines, 'the line is still written — the quantity does not depend on the rate').toHaveLength(1)
    expect(
      lines[0]?.unit_rate,
      'a uom=month cell must never price an hourly line. The run HOLDS the line ' +
        '(no_rate, a hold and never a zero) because no HOURLY rate exists, rather than ' +
        'silently charging the price of a month per hour',
    ).toBeNull()
    expect(lines[0]?.status).toBe('held')
    expect(lines[0]?.hold_reason).toBe('no_rate')
  })

  it('subtracts approved leave days from «المطلوب» over the per-day breakdown, paid and unpaid alike', async () => {
    await seedPayrollRuleLayer({ parameters: EXEMPT_RULES, taxBrackets: false, ssBounds: false })
    const world = await seedInoutWorld({
      period: PERIOD,
      fingerprintExempt: true,
      attendanceType: 'شهري',
      payRateKind: 'monthly',
    })
    await asBillingSubject(world)
    await flagContractJobTitleAsBillingTitle(world);
    await priceRegularHour(world, { uom: 'hour', rate: '2.5000' })

    // One approved leave day covering the witness's stray-worked day, so the deduction lands
    // on a day the projection actually counts as work. The `leave_type` is created here
    // because the world fixture seeds a person and a contract but no leave types.
    await ownerPool().query(
      `INSERT INTO leave_type (id, kind, name_ar, counts_toward_rest_week, annual_entitlement_days, carries_over, expires_with_contract_year)
       VALUES ('r13-leave-type', 'other', 'إجازة Witness', true, 14, false, false)
       ON CONFLICT (id) DO NOTHING`,
    )
    await ownerPool().query(
      `INSERT INTO leave_request
         (id, employment_contract_id, person_id, leave_type_id, from_date, to_date, days, status, decided_at)
       VALUES ('r13-leave', $1, $2, 'r13-leave-type', $3::date, $3::date, 1, 'approved', now())`,
      [world.contractId, world.personId, STRAY_DAY],
    )

    await createBillingRunService().start(
      { scope: { commercial_contract_id: await commercialContractOf(world) }, period: PERIOD },
      CTX,
    )

    const lines = await rosterRequiredLines(world)
    expect(lines).toHaveLength(1)
    // Read after the run (the run materialises the projection): the plain «المطلوب» the
    // roster says, and the slice of it the leave day accounts for.
    const after = await billingProjectionRequiredSeconds(world)
    const { rows: leaveDay } = await ownerPool().query<{ required_seconds: number | string }>(
      `SELECT (e->>'required_seconds')::int AS required_seconds
         FROM rostering_projection p, jsonb_array_elements(p.breakdown) e
        WHERE p.employment_contract_id = $1 AND p.period = $2 AND p.face = 'billing'
          AND e->>'date' = $3 AND e->>'day_kind' = 'work'`,
      [world.contractId, PERIOD, STRAY_DAY],
    )
    const deducted = Number(leaveDay[0]?.required_seconds ?? 0)
    expect(deducted, 'the leave day must be one the projection counts as required work').toBeGreaterThan(0)
    expect(
      lines[0]?.quantity_seconds,
      'R13 §12.4 — «it is restricted to the contract employed days, and excludes leave ' +
        'days (paid and unpaid), subtracted over the per-day breakdown». The projection is ' +
        'NOT leave-aware (its absence source is NoAbsences), so the deduction is this ' +
        'source own arithmetic, per day',
    ).toBe(after.required_seconds - deducted)
  })
})

describe('PD-673 R13 · a re-run never rewrites history', () => {
  it('leaves an INVOICED roster_required line untouched and records a changed roster as a correction', async () => {
    await seedPayrollRuleLayer({ parameters: EXEMPT_RULES, taxBrackets: false, ssBounds: false })
    const world = await seedInoutWorld({
      period: PERIOD,
      fingerprintExempt: true,
      attendanceType: 'شهري',
      payRateKind: 'monthly',
    })
    const workPackageId = await asBillingSubject(world)
    await flagContractJobTitleAsBillingTitle(world)
    await priceRegularHour(world, { uom: 'hour', rate: '2.5000' })

    await createBillingRunService().start(
      { scope: { commercial_contract_id: await commercialContractOf(world) }, period: PERIOD },
      CTX,
    )
    const { rows: first } = await ownerPool().query<{ id: string; quantity_seconds: number }>(
      `SELECT id, quantity_seconds FROM billing_line
        WHERE employment_contract_id = $1 AND source_kind = 'roster_required' AND status = 'draft'`,
      [world.contractId],
    )
    const originalId = first[0]?.id
    expect(originalId, 'the first run prices the rostered hours as a draft').toBeTruthy()

    // The client takes delivery: this line is now INVOICED and the client holds it. The
    // invoice is drafted over the commercial contract and then issued, which is the
    // two-step an operator follows — a draft is a proposal, only `issue` moves the lines.
    const { createInvoiceService } = await import('../../../src/money/billing/index.js')
    const { seedUser } = await import('../../fixtures/p0/index.js')
    const issuer = await seedUser({ id: 'R13-ISSUER' })
    const issuerContext: WriteContext = { ...CTX, actorId: issuer.id }
    const commercialContractId = await commercialContractOf(world)
    const draft = await createInvoiceService().createDraft(
      {
        commercial_contract_id: commercialContractId,
        work_package_id: workPackageId,
        period: PERIOD,
      },
      issuerContext,
    )
    await createInvoiceService().issue(draft.invoice.id, {}, issuerContext)
    const { rows: invoiced } = await ownerPool().query<{ status: string; quantity_seconds: number }>(
      `SELECT status, quantity_seconds FROM billing_line WHERE id = $1`,
      [originalId],
    )
    expect(
      invoiced[0]?.status,
      'the original must be INVOICED, or the rest of this witness is theatre',
    ).toBe('invoiced')
    const invoicedQuantity = Number(invoiced[0]?.quantity_seconds ?? 0)

    // The roster changes: the contract is employed for half the month, so المطلوب falls.
    await ownerPool().query(
      `UPDATE employment_contract SET effective_to = $2::date WHERE id = $1`,
      [world.contractId, `${PERIOD}-15`],
    )
    await createBillingRunService().start(
      { scope: { commercial_contract_id: await commercialContractOf(world) }, period: PERIOD },
      CTX,
    )

    // 1. The invoiced line is UNTOUCHED — same status, same quantity. Not voided, not edited.
    const { rows: after } = await ownerPool().query<{ status: string; quantity_seconds: number }>(
      `SELECT status, quantity_seconds FROM billing_line WHERE id = $1`,
      [originalId],
    )
    expect(
      after[0]?.status,
      'R-5 / §2.4 — an INVOICED line is never edited and never voided. The client holds this ' +
        'document; the only honest way to move the number is a signed Δ beside it',
    ).toBe('invoiced')
    expect(Number(after[0]?.quantity_seconds)).toBe(invoicedQuantity)

    // 2. And the movement IS recorded, as an adjustment against that exact line.
    const { rows: corrections } = await ownerPool().query<{
      adjusts_billing_line_id: string
      quantity_seconds: number
      source_kind: string
      classification_source: string
      quantity_basis: string
    }>(
      `SELECT adjusts_billing_line_id, quantity_seconds, source_kind, classification_source,
              quantity_basis
         FROM billing_line
        WHERE employment_contract_id = $1 AND source_kind = 'adjustment' AND status <> 'void'`,
      [world.contractId],
    )
    expect(
      corrections,
      '§12.4 «Corrections compare against a fresh projection, not attendance» — a changed ' +
        'roster on an already-invoiced contract must be visible as a correction, not swallowed ' +
        'by a silent skip',
    ).toHaveLength(1)
    expect(corrections[0]?.adjusts_billing_line_id).toBe(originalId)
    expect(
      Number(corrections[0]?.quantity_seconds),
      'a shorter employment window charges FEWER hours, so the Δ is negative',
    ).toBeLessThan(0)
    expect(corrections[0]?.classification_source).toBe('roster_required')
    expect(corrections[0]?.quantity_basis).toBe('roster_required_hours')
  })

  it('holds an invoiced roster correction when its price cell has since been archived', async () => {
    await seedPayrollRuleLayer({ parameters: EXEMPT_RULES, taxBrackets: false, ssBounds: false })
    const world = await seedInoutWorld({
      period: PERIOD,
      fingerprintExempt: true,
      attendanceType: 'شهري',
      payRateKind: 'monthly',
    })
    const workPackageId = await asBillingSubject(world)
    await flagContractJobTitleAsBillingTitle(world)
    await priceRegularHour(world, { uom: 'hour', rate: '2.5000' })

    await createBillingRunService().start(
      { scope: { commercial_contract_id: await commercialContractOf(world) }, period: PERIOD },
      CTX,
    )
    const { rows: originalRows } = await ownerPool().query<{
      id: string
      quantity_seconds: number
      unit_rate: string | null
      price_list_item_id: string | null
    }>(
      `SELECT id, quantity_seconds, unit_rate, price_list_item_id FROM billing_line
        WHERE employment_contract_id = $1 AND source_kind = 'roster_required' AND status = 'draft'`,
      [world.contractId],
    )
    const original = originalRows[0]
    expect(original?.id, 'the first run must capture a priced roster_required line').toBeTruthy()
    expect(Number(original?.unit_rate)).toBe(2.5)
    expect(original?.price_list_item_id).toBe(`r13-cell-${world.contractId}`)

    const { createInvoiceService } = await import('../../../src/money/billing/index.js')
    const { seedUser } = await import('../../fixtures/p0/index.js')
    const issuer = await seedUser({ id: 'R13-NO-RATE-ISSUER' })
    const issuerContext: WriteContext = { ...CTX, actorId: issuer.id }
    const commercialContractId = await commercialContractOf(world)
    const draft = await createInvoiceService().createDraft(
      {
        commercial_contract_id: commercialContractId,
        work_package_id: workPackageId,
        period: PERIOD,
      },
      issuerContext,
    )
    await createInvoiceService().issue(draft.invoice.id, {}, issuerContext)

    await ownerPool().query(
      `UPDATE employment_contract SET effective_to = $2::date WHERE id = $1`,
      [world.contractId, `${PERIOD}-15`],
    )
    await ownerPool().query(
      `UPDATE price_list_item SET archived_at = now() WHERE id = $1`,
      [`r13-cell-${world.contractId}`],
    )
    await createBillingRunService().start(
      { scope: { commercial_contract_id: commercialContractId }, period: PERIOD },
      CTX,
    )

    const { rows: corrections } = await ownerPool().query<{
      id: string
      adjusts_billing_line_id: string | null
      quantity_seconds: number | null
      status: string
      hold_reason: string | null
      billable: boolean
      unit_rate: string | null
      rate_source: string | null
      price_list_item_id: string | null
      exact_amount: string | null
      amount: string | null
      classification_source: string
      quantity_basis: string
    }>(
      `SELECT id, adjusts_billing_line_id, quantity_seconds, status, hold_reason, billable,
              unit_rate, rate_source, price_list_item_id, exact_amount, amount,
              classification_source, quantity_basis
         FROM billing_line
        WHERE employment_contract_id = $1 AND source_kind = 'adjustment'
          AND status <> 'void'`,
      [world.contractId],
    )
    expect(corrections).toHaveLength(1)
    const correction = corrections[0]
    expect(correction?.adjusts_billing_line_id).toBe(original?.id)
    expect(correction?.quantity_seconds).toBeLessThan(0)
    expect(correction).toMatchObject({
      status: 'held',
      hold_reason: 'no_rate',
      billable: false,
      unit_rate: null,
      rate_source: 'none',
      price_list_item_id: null,
      exact_amount: null,
      amount: null,
      classification_source: 'roster_required',
      quantity_basis: 'roster_required_hours',
    })

    const { rows: queueItems } = await ownerPool().query<{ kind: string; status: string }>(
      `SELECT kind, status FROM review_queue_item
        WHERE kind = 'billing_no_rate'
          AND subject_ref->>'billing_line_id' = $1`,
      [correction?.id],
    )
    expect(queueItems, 'a held no-rate adjustment must enter the normal billing queue').toHaveLength(1)
  })
})

/**
 * Rostered REST days for the exempt contract's pattern.
 *
 * WHY THIS IS NEEDED, AND IT IS NOT COSMETIC: `seedInoutWorld` rosters every day of the month
 * as a work day, so its roster is 12 h × 31 and the monthly nominal (8 h × 31) is EXCEEDED —
 * `rest_proration` answers `roster_exceeds_nominal`, gap 0, entitlement 0, and there is
 * provably no rest to bill. That is a truthful answer about THAT world, and it is why the
 * earlier pinned `0` witness was not a clean measurement: the unprorated mode alone could not
 * have turned it green, because the gap itself was 0.
 *
 * A rest entitlement needs a roster that actually rests. Five Fridays (1, 8, 15, 22, 29 May
 * 2026) become rest days, leaving 26 rostered work days at 8 h = 208 h against a nominal of
 * 8 h × 31 = 248 h, so the gap is 40 h. `day_kind`/`seconds` live on `pattern_day`, the
 * materialised roster the `rostering_day()` projection function reads, so this is the same row
 * the product reads — not a test-only side table.
 */
const REST_DAYS = [1, 8, 15, 22, 29] as const

async function markRestDays(world: InoutWorld): Promise<void> {
  await ownerPool().query(
    `UPDATE pattern_day pd
        SET day_kind = 'rest', seconds = 0, shift_type_id = NULL
       FROM roster_pattern rp
      WHERE pd.roster_pattern_id = rp.id
        AND rp.id IN (SELECT roster_pattern_id FROM pattern_assignment
                       WHERE employment_contract_id = $1)
        AND pd.date = ANY($2::date[])`,
    [world.contractId, REST_DAYS.map((day) => `2026-05-${String(day).padStart(2, '0')}`)],
  )
}

/**
 * Runs the whole exempt world and returns the `rest_pay` lines it produced. One world per
 * CALL, because the price-list fixture is shared per organisation and two worlds in one test
 * would collide on the same live cell — the tests below differ only in one column.
 */
async function restPayLinesFor({ billsRestPay }: { billsRestPay: boolean }): Promise<
  Array<{ count: number; quantity_seconds: number | null; hour_class: string; uom: string }>
> {
  await seedPayrollRuleLayer({ parameters: EXEMPT_RULES, taxBrackets: false, ssBounds: false })
  const world = await seedInoutWorld({
    period: PERIOD,
    fingerprintExempt: true,
    attendanceType: 'شهري',
    payRateKind: 'monthly',
    // 8 h, not the fixture's 12 h default: 12 h × 31 days over an 8 h nominal is
    // `roster_exceeds_nominal` whatever the proration does. See `markRestDays`.
    hours: 8,
  })
  await asBillingSubject(world)
  await markRestDays(world)
  await flagContractJobTitleAsBillingTitle(world)
  await priceRegularHour(world, { uom: 'hour', rate: '2.5000' })
  const commercialContractId = await commercialContractOf(world)
  await ownerPool().query(
    `UPDATE commercial_contract SET bills_rest_pay = $2 WHERE id = $1`,
    [commercialContractId, billsRestPay],
  )
  await createBillingRunService().start(
    { scope: { commercial_contract_id: commercialContractId }, period: PERIOD },
    CTX,
  )
  const { rows } = await ownerPool().query<{
    count: number
    quantity_seconds: number | null
    hour_class: string
    uom: string
  }>(
    `SELECT count(*)::int AS count, min(quantity_seconds) AS quantity_seconds,
            min(hour_class) AS hour_class, min(uom) AS uom
       FROM billing_line
      WHERE employment_contract_id = $1 AND source_kind = 'rest_pay' AND status <> 'void'`,
    [world.contractId],
  )
  return rows
}

describe('PD-673 R13 / OD-7 · an exempt contract rest day is billed by the same rest_proration rule', () => {
  it('writes NO rest_pay line when the client does not bill rest', async () => {
    const lines = await restPayLinesFor({ billsRestPay: false })
    expect(
      lines[0]?.count,
      'the client does not bill rest, so an exempt contract\u2019s rest days are not their ' +
        'charge — R13 gates the exempt rest line on `bills_rest_pay` exactly as it gates an ' +
        'attendance-based one',
    ).toBe(0)
  })

  it('bills the FULL unprorated rest when the client does bill rest (owner ruling 3 Oct 2026)', async () => {
    const lines = await restPayLinesFor({ billsRestPay: true })
    expect(
      lines[0]?.count,
      '`bills_rest_pay` is TRUE, so the gate is open and the exempt source bills rest. This test ' +
        'USED TO PIN 0 and it is the witness the owner ruling changed: a fixed-pay exempt ' +
        'contract priced hourly bills the rest entitlement IN FULL, as if the month were fully ' +
        'worked, through the same calculator in an explicit unprorated mode.',
    ).toBe(1)
    expect(
      Number(lines[0]?.quantity_seconds ?? 0),
      'the FULL gap, exactly: nominal 8 h x 31 employed days = 248 h, minus the rostered 26 work ' +
        'days x 8 h = 208 h, is a 40 h gap = 144 000 s. Prorated it would be 0, because an exempt ' +
        'contract has sum(worked) = 0 by construction (R9: no records), so every weighting the ' +
        'rule might name answers 0. The gap, `nominal_day_hours` and `min_qualifying_days` are ' +
        'still the resolved rule values read from the rule set, never a constant. The ' +
        'attendance-based counterpart is pinned at 127 384 s (still prorated) in ' +
        '`money/payroll/rest-and-holiday.unit.spec.ts`.',
    ).toBe(144_000)
  })
})
