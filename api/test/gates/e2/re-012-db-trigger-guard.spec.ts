import { describe, expect, it } from 'vitest'
import { defaultLegalEntityId, seedContractFixture, seedOrgFixture, seedPersonFixture } from '../../fixtures/p1/index.js'
import { seedRosterCoverFixture } from '../../fixtures/p2/index.js'
import { seedAttendanceRecordFixture as seedAttendanceRecordFixtureRaw } from '../../fixtures/p3/index.js'
import { P5_PERIOD_MAY, seedAccountingPeriodFixture } from '../../fixtures/p5/index.js'
import { completeDepartmentDaysFixture } from '../../fixtures/approval/complete-sheets.js'
import { prepareAttendanceForApprovalFixture } from '../../workflow/approval-routing/fixtures.js'
import { ownerPool } from '../../setup.js'

/**
 * RE-012/PD-565 — migration 0724's two BEFORE INSERT/UPDATE triggers, the DATABASE backstop
 * behind every service-layer `PeriodClosed` guard this lane added. Proven directly with SQL
 * as the OWNER role — bypassing every service, every controller, every guard above it — so a
 * future writer that forgets the service-layer check (or a hand-run script) still cannot move
 * a closed month's numbers. `restrict_violation` = SQLSTATE 23001 (PD-151/R-30's discipline,
 * `inv-15.spec.ts:22`'s own citation) surfaces here as the trigger's own message text, the
 * same discipline `inv-15.spec.ts` uses (`rejects.toThrow(/regex/)` over the raised text).
 */

const CLOSED_ENTRY_DATE = `${P5_PERIOD_MAY}-10`
const OPEN_PERIOD = '2026-06'
const OPEN_ENTRY_DATE = `${OPEN_PERIOD}-10`

/** These rows model history that predates the frozen period under test. */
async function seedAttendanceRecordFixture(
  options: Parameters<typeof seedAttendanceRecordFixtureRaw>[0],
) {
  return seedAttendanceRecordFixtureRaw({ ...options, closedPeriodHistory: true })
}

async function insertZeroPayableRecord(
  contract: Awaited<ReturnType<typeof seedWorld>>['contract'],
  entryDate: string,
  id: string,
  payableSeconds = 0,
) {
  return ownerPool().query(
    `INSERT INTO attendance_record
       (id, legal_entity_id, person_id, employment_contract_id, site_id, department_id,
        entry_date, device_seconds, payable_seconds, source_flag, captured_at, created_by)
     VALUES ($1, default_legal_entity_id(), $2, $3, $4, $5, $6::date, 28800, $7, 'آلي',
             $6::date + time '20:00', 'fixture')`,
    [id, contract.personId, contract.id, contract.siteId, contract.departmentId, entryDate, payableSeconds],
  )
}

async function seedWorld(
  n: number,
  monthStatus: 'closed' | 'open' | 'proposed',
  yearMonth = P5_PERIOD_MAY,
) {
  const org = await seedOrgFixture()
  const worker = await seedPersonFixture({ n, nameAr: 'عامل قيد الفحص' })
  const contract = await seedContractFixture({
    n,
    personId: worker.id,
    siteId: org.siteId,
    departmentId: org.openDepartmentId,
  })
  if (monthStatus !== 'open') {
    await seedAccountingPeriodFixture({
      departmentId: org.openDepartmentId,
      yearMonth,
      status: monthStatus,
    })
  }
  return { org, worker, contract }
}

describe('attendance_record_closed_period_guard (RE-012/PD-565, migration 0724)', () => {
  it("refuses a direct UPDATE of device_seconds on a closed month's row", async () => {
    const { contract } = await seedWorld(101, 'closed')
    const record = await seedAttendanceRecordFixture({
      employmentContractId: contract.id,
      departmentId: contract.departmentId!,
      entryDate: CLOSED_ENTRY_DATE,
      deviceSeconds: 28800,
      payableSeconds: 0,
    })

    await expect(
      ownerPool().query('UPDATE attendance_record SET device_seconds = 30000 WHERE id = $1', [record.id]),
    ).rejects.toThrow(/closed.*inputs are frozen after close/s)
  })

  it("refuses a direct UPDATE of payable_seconds on a closed month's row", async () => {
    const { contract } = await seedWorld(102, 'closed')
    const record = await seedAttendanceRecordFixture({
      employmentContractId: contract.id,
      departmentId: contract.departmentId!,
      entryDate: CLOSED_ENTRY_DATE,
      deviceSeconds: 28800,
      payableSeconds: 0,
    })

    // `attendance_record_closed_period_guard` sorts before `attendance_record_payable_guard`
    // alphabetically, so it fires FIRST on the same BEFORE UPDATE event — this closed-month
    // write never reaches PD-110's own guard at all, and needs no `tajwal.payable_recompute`
    // bypass to prove it.
    await expect(
      ownerPool().query('UPDATE attendance_record SET payable_seconds = 28800 WHERE id = $1', [record.id]),
    ).rejects.toThrow(/closed.*inputs are frozen after close/s)
  })

  it('refuses a nonzero payable_seconds INSERT into a closed month under the retired PD-110 capture carve-out', async () => {
    const { contract } = await seedWorld(103, 'closed')

    await expect(
      insertZeroPayableRecord(contract, CLOSED_ENTRY_DATE, 'wsg-nonzero-closed', 28800),
    ).rejects.toThrow(/closed.*inputs are frozen after close/s)
  })

  it('retires zero-payable record capture while late device evidence lands unattributed', async () => {
    const { contract, worker } = await seedWorld(104, 'closed')

    await expect(
      insertZeroPayableRecord(contract, CLOSED_ENTRY_DATE, 'wsg-zero-closed'),
    ).rejects.toThrow(/closed.*inputs are frozen after close/s)

    const late = await ownerPool().query<{ employment_contract_id: string | null }>(
      `INSERT INTO punch_pair
         (id, legal_entity_id, in_at, out_at, entry_date, duration_seconds, pairing_method,
          origin, confidence, person_id, employment_contract_id, created_by)
       VALUES ('wsg-late-device-closed', default_legal_entity_id(),
         '2026-05-12 16:00+00', '2026-05-12 17:00+00', $1::date, 3600,
         'state_machine', 'device', 'machine', $2, NULL, 'fixture')
       RETURNING employment_contract_id`,
      [CLOSED_ENTRY_DATE, worker.id],
    )
    expect(late.rows[0]?.employment_contract_id, 'PD-565 stores late evidence without assigning a frozen contract')
      .toBeNull()
    const records = await ownerPool().query(
      'SELECT id FROM attendance_record WHERE employment_contract_id = $1 AND entry_date = $2::date',
      [contract.id, CLOSED_ENTRY_DATE],
    )
    expect(records.rows).toHaveLength(0)
  })

  it('lets bookkeeping-only UPDATEs through (no watched column moved)', async () => {
    const { contract } = await seedWorld(105, 'closed')
    const record = await seedAttendanceRecordFixture({
      employmentContractId: contract.id,
      departmentId: contract.departmentId!,
      entryDate: CLOSED_ENTRY_DATE,
      deviceSeconds: 28800,
      payableSeconds: 0,
    })

    await expect(
      ownerPool().query('UPDATE attendance_record SET synced_at = now() WHERE id = $1', [record.id]),
    ).resolves.toBeDefined()
  })

  it('control: the SAME write succeeds on an open month', async () => {
    const { contract } = await seedWorld(106, 'open')
    const record = await seedAttendanceRecordFixture({
      employmentContractId: contract.id,
      departmentId: contract.departmentId!,
      entryDate: OPEN_ENTRY_DATE,
      // A REAL DAY, not a zero row. Every record in this file used to be seeded at
      // `deviceSeconds: 0` because the subject is the closed-period GUARD on a subsequent
      // UPDATE, and the hours were never the point. Since the WS-F cut-over that is not a
      // row: `attendance_record_has_effective_segment` refuses an hours-only record at COMMIT,
      // so the seed failed before the guard was ever reached and the test proved nothing.
      // Giving the day real hours keeps the subject exactly as it was — the guard still sees
      // an UPDATE against a frozen month.
      deviceSeconds: 28800,
      payableSeconds: 0,
    })

    await expect(
      ownerPool().query('UPDATE attendance_record SET device_seconds = 30000 WHERE id = $1', [record.id]),
    ).resolves.toBeDefined()
  })

  it('refuses a classification-affecting UPDATE in a proposed month with a withdraw-first message', async () => {
    const { contract } = await seedWorld(109, 'proposed')
    const record = await seedAttendanceRecordFixture({
      employmentContractId: contract.id,
      departmentId: contract.departmentId!,
      entryDate: CLOSED_ENTRY_DATE,
      deviceSeconds: 28800,
      payableSeconds: 0,
    })
    await expect(
      ownerPool().query('UPDATE attendance_record SET device_seconds = 30000 WHERE id = $1', [record.id]),
    ).rejects.toThrow(/proposed.*withdraw the close proposal first/s)
  })

  it('does not let an UPDATE move attendance inputs out of a proposed month', async () => {
    const { contract } = await seedWorld(114, 'proposed')
    const record = await seedAttendanceRecordFixture({
      employmentContractId: contract.id,
      departmentId: contract.departmentId!,
      entryDate: CLOSED_ENTRY_DATE,
      deviceSeconds: 28800,
      payableSeconds: 0,
    })

    await expect(ownerPool().query(
      'UPDATE attendance_record SET entry_date = $2::date WHERE id = $1',
      [record.id, OPEN_ENTRY_DATE],
    )).rejects.toThrow(/proposed.*withdraw the close proposal first/s)
    await expect(ownerPool().query(
      'UPDATE attendance_record SET department_id = NULL WHERE id = $1',
      [record.id],
    )).rejects.toThrow(/proposed.*withdraw the close proposal first/s)
    const { rows } = await ownerPool().query<{ entry_date: string; department_id: string }>(
      'SELECT entry_date::text AS entry_date, department_id FROM attendance_record WHERE id = $1',
      [record.id],
    )
    expect(rows[0]).toEqual({ entry_date: CLOSED_ENTRY_DATE, department_id: contract.departmentId })
  })

  it('refuses zero-payable attendance_record INSERTs in a proposed month too', async () => {
    const { contract } = await seedWorld(110, 'proposed')
    await expect(
      insertZeroPayableRecord(contract, CLOSED_ENTRY_DATE, 'wsg-zero-proposed'),
    ).rejects.toThrow(/proposed.*withdraw the close proposal first/s)
  })

  it('completes a proposed-period workflow on its instance without changing attendance source version', async () => {
    // The attendance row is a normal rostered day, so this case exercises approval during a
    // proposed period without asking the T-2 service to accept out-of-roster work after the
    // period has entered close proposal.
    const proposed = await seedWorld(111, 'open')
    await seedRosterCoverFixture({
      contractIds: [proposed.contract.id],
      period: P5_PERIOD_MAY,
      hours: 8,
      restWeekdays: [],
    })
    const proposedRecord = await seedAttendanceRecordFixture({
      employmentContractId: proposed.contract.id,
      departmentId: proposed.contract.departmentId!,
      entryDate: CLOSED_ENTRY_DATE,
      deviceSeconds: 28800,
      payableSeconds: 0,
    })
    // Classification is a derived attendance fact. Prepare it while the period is open;
    // migration 0724 correctly refuses a new classification write after proposal.
    await prepareAttendanceForApprovalFixture({
      contractIds: [proposed.contract.id],
      periods: [P5_PERIOD_MAY],
      legalEntityId: proposed.org.legalEntityId,
    })
    await seedAccountingPeriodFixture({
      departmentId: proposed.org.openDepartmentId,
      yearMonth: P5_PERIOD_MAY,
      status: 'proposed',
    })
    const { rows: before } = await ownerPool().query<{ version: number }>(
      'SELECT version FROM attendance_record WHERE id = $1', [proposedRecord.id],
    )
    await completeDepartmentDaysFixture({ departmentId: proposed.org.openDepartmentId, yearMonth: P5_PERIOD_MAY })
    const { rows: instance } = await ownerPool().query<{ state: string; approved_fingerprint: string | null }>(
      `SELECT state, approved_fingerprint FROM approval_instance
        WHERE daily_sheet_id = (SELECT id FROM daily_sheet WHERE department_id = $1 AND sheet_date = $2::date)
        ORDER BY cycle DESC LIMIT 1`,
      [proposed.org.openDepartmentId, CLOSED_ENTRY_DATE],
    )
    const { rows: after } = await ownerPool().query<{ version: number }>(
      'SELECT version FROM attendance_record WHERE id = $1', [proposedRecord.id],
    )
    expect(instance[0]?.state).toBe('completed')
    expect(instance[0]?.approved_fingerprint).toMatch(/^v2:[a-f0-9]{64}$/)
    expect(after[0]?.version).toBe(before[0]?.version)
  })
})

describe('day_classification_closed_period_guard (RE-012/PD-565, migration 0724)', () => {
  /** The exact working column list `person-day-layer.spec.ts` (p4) already proves against
   *  this schema — copied rather than re-derived, so this file cannot disagree with it about
   *  a column this migration does not touch. */
  async function insertClassification(
    recordId: string,
    contractId: string,
    personId: string,
    entryDate: string,
    ruleSetId: string,
    runId: string,
  ): Promise<void> {
    await ownerPool().query(
      `INSERT INTO day_classification
         (id, legal_entity_id, attendance_record_id, employment_contract_id, person_id, entry_date,
          roster_seconds, roster_day_kind, actual_seconds, basic_seconds, overtime_seconds,
          rest_day_seconds, holiday_seconds, ph_allowance_seconds, authorised_overtime_seconds,
          unauthorised_overtime_seconds, midnight_split_applied, midnight_split_source, rule_set_id,
          rule_set_version, trace_id, classification_source, standard_day_applied,
          qualifies_as_worked_day, resolved_multipliers, midnight_decision_id, input_hash,
          computed_by_run_id)
       VALUES ('DC-RE012-' || $1, $7, $1, $2, $3, $4::date, 28800, 'work',
               0, 0, 0, 0, 0, 0, 0, 0, false, NULL, $5, 1, NULL, 'roster_comparison',
               false, true, '{}'::jsonb, NULL, 're012-' || $1, $6)`,
      [recordId, contractId, personId, entryDate, ruleSetId, runId, await defaultLegalEntityId()],
    )
  }

  async function seedRuleSetAndRun(tag: string, period: string, personId: string): Promise<{ ruleSetId: string; runId: string }> {
    const ruleSetId = `RS-RE012-${tag}`
    const runId = `CRUN-RE012-${tag}`
    await ownerPool().query(
      `INSERT INTO rule_set (id, legal_entity_id, name, kind, status, version, created_by)
       VALUES ($1, default_legal_entity_id(), 're012 fixture', 'system', 'draft', 1, 'fixture')
       ON CONFLICT (id) DO NOTHING`,
      [ruleSetId],
    )
    await ownerPool().query(
      `INSERT INTO classification_run
         (id, legal_entity_id, scope_kind, scope_ref, period, trigger_kind, status, rule_set_id)
       VALUES ($1, default_legal_entity_id(), 'person', $2, $3, 'manual', 'running', $4)
       ON CONFLICT (id) DO NOTHING`,
      [runId, personId, period, ruleSetId],
    )
    return { ruleSetId, runId }
  }

  it('refuses a direct INSERT into a closed month — every row here is computed, no capture exception', async () => {
    const { contract, worker } = await seedWorld(107, 'closed')
    const record = await seedAttendanceRecordFixture({
      employmentContractId: contract.id,
      departmentId: contract.departmentId!,
      entryDate: CLOSED_ENTRY_DATE,
      deviceSeconds: 28800,
      payableSeconds: 0,
    })
    const { ruleSetId, runId } = await seedRuleSetAndRun('CLOSED', P5_PERIOD_MAY, worker.id)

    await expect(
      insertClassification(record.id, contract.id, worker.id, CLOSED_ENTRY_DATE, ruleSetId, runId),
    ).rejects.toThrow(/closed.*classification is frozen after close/s)
  })

  it('control: the SAME insert succeeds on an open month', async () => {
    const { contract, worker } = await seedWorld(108, 'open')
    const record = await seedAttendanceRecordFixture({
      employmentContractId: contract.id,
      departmentId: contract.departmentId!,
      entryDate: OPEN_ENTRY_DATE,
      deviceSeconds: 28800,
      payableSeconds: 0,
    })
    const { ruleSetId, runId } = await seedRuleSetAndRun('OPEN', OPEN_PERIOD, worker.id)

    await expect(
      insertClassification(record.id, contract.id, worker.id, OPEN_ENTRY_DATE, ruleSetId, runId),
    ).resolves.toBeUndefined()
  })

  it('refuses a direct day_classification INSERT into a proposed month', async () => {
    const { contract, worker } = await seedWorld(113, 'proposed')
    const record = await seedAttendanceRecordFixture({
      employmentContractId: contract.id,
      departmentId: contract.departmentId!,
      entryDate: CLOSED_ENTRY_DATE,
      deviceSeconds: 28800,
      payableSeconds: 0,
    })
    const { ruleSetId, runId } = await seedRuleSetAndRun('PROPOSED', P5_PERIOD_MAY, worker.id)
    await expect(
      insertClassification(record.id, contract.id, worker.id, CLOSED_ENTRY_DATE, ruleSetId, runId),
    ).rejects.toThrow(/proposed.*withdraw the close proposal first/s)
  })

  it('does not let a day_classification UPDATE move a computed row out of a proposed month', async () => {
    const { contract, worker } = await seedWorld(115, 'open', P5_PERIOD_MAY)
    const record = await seedAttendanceRecordFixture({
      employmentContractId: contract.id,
      departmentId: contract.departmentId!,
      entryDate: CLOSED_ENTRY_DATE,
      deviceSeconds: 28800,
      payableSeconds: 0,
    })
    const { ruleSetId, runId } = await seedRuleSetAndRun('PROPOSED-MOVE', P5_PERIOD_MAY, worker.id)
    await insertClassification(record.id, contract.id, worker.id, CLOSED_ENTRY_DATE, ruleSetId, runId)
    await seedAccountingPeriodFixture({
      departmentId: contract.departmentId!,
      yearMonth: P5_PERIOD_MAY,
      status: 'proposed',
    })

    await expect(ownerPool().query(
      'UPDATE day_classification SET entry_date = $2::date WHERE attendance_record_id = $1',
      [record.id, OPEN_ENTRY_DATE],
    )).rejects.toThrow(/proposed.*withdraw the close proposal first/s)
    const { rows } = await ownerPool().query<{ entry_date: string }>(
      'SELECT entry_date::text AS entry_date FROM day_classification WHERE attendance_record_id = $1',
      [record.id],
    )
    expect(rows[0]?.entry_date).toBe(CLOSED_ENTRY_DATE)
  })
})
