import { fixtureId, seedReasonCode, seedUser } from '../p0/index.js'
import { seedLookupsFixture, seedOrgFixture } from '../p1/index.js'
import { userAccountId } from '../../../db/seed/p1/keys.js'
import { leaveTypeId } from '../../../db/seed/p5/keys.js'
import { seedFieldVisibility as seedReportingVisibility, seedRoles } from '../../../db/seed/access-control.js'
import { seedSemanticFields } from '../../../db/seed/p8/semantic-fields.js'
import { seedReportTemplates } from '../../../db/seed/p8/templates.js'
import { seedAccountingPeriodFixture, seedPayrollRunFixture, seedPayrollRuleLayer } from '../p5/index.js'
import { seedAttendanceMonthFixture } from '../p3/index.js'
import { seedRosterCoverFixture } from '../p2/index.js'
import { seedSecondLegalEntity } from '../../support/app.js'
import { ownerPool } from '../../setup.js'
import { reportDefinitionSchema } from '@tajwal/contracts'
import { ROOT_READ_PERMISSION } from '../../../src/surfaces/reporting/index.js'
import type { ScopeContext } from '../../../src/kernel/iam/index.js'

/**
 * Synthetic subjects shared by the Phase 8 reporting gates. The builder writes only
 * source rows a report reads; report runs, report rows, templates, exports, and
 * snapshots under test are always produced by the seam.
 *
 * Sources: docs/phases/phase-8-reporting-migration/spec.md §§2.1–2.7, 7;
 * docs/phases/phase-8-reporting-migration/gate.md:12–17,23–27; P8-RULINGS R-10–R-14,
 * A-2/A-13/A-15/A-17/A-19/A-23; review round 1 items 1–5. The synthetic EOS subject
 * (2019-03-01, 480.0000, as-of 2026-09-01 → 3602.1355) is sourced by A-19. The 1,000-row
 * option is gate.md:16; the bidi witness «عمر السكري — 82308», -142.74, and a date cell
 * are gate.md:13/task brief subjects. The precision sentinel is a locally chosen R-13 probe.
 * Shared by P8-T03/T04/T07/T08/T09/T10/T11/T17 tests; every row is synthetic source data.
 */

export type ReportingWorld = {
  org: Awaited<ReturnType<typeof seedOrgFixture>>
  secondOrg: Awaited<ReturnType<typeof seedOrgFixture>>
  jobTitleId: string
  payrollRunId: string
  secondPayrollRunId: string
  actorId: string
  eosGatePersonId: string
  eosGateContractId: string
  personIds: string[]
  contractIds: string[]
  payslipIds: string[]
  lineIds: string[]
  /** The synthetic opening-balance batch below; the reconciliation report's real subject. */
  openingBatchId: string
  secondLegalEntityId: string
  secondEntityPersonId: string
  cleanup: () => Promise<void>
}

/** Canonical fixed report template subject for run/schedule/export gates. */
export async function seedReportingFixedTemplate(key: string): Promise<string> {
  await seedUser({ id: userAccountId('U-152') })
  await seedReportTemplates()
  const { rows } = await ownerPool().query<{ id: string }>(
    `SELECT id FROM report_template
      WHERE legal_entity_id = default_legal_entity_id() AND kind = 'fixed' AND key = $1`,
    [key],
  )
  const id = rows[0]?.id
  if (!id) throw new Error(`seedReportingFixedTemplate: missing fixed report template ${key}`)
  return id
}

/** Seed the Phase 8 report metadata shared by reporting and migration read gates. */
export async function seedReportingCatalog(): Promise<void> {
  await seedRoles()
  await seedReportingVisibility()
  await seedSemanticFields()
  const ownerId = userAccountId('U-152')
  const { rows } = await ownerPool().query('SELECT 1 FROM user_account WHERE id = $1', [ownerId])
  if (rows.length === 0) await seedUser({ id: ownerId })
  await seedReportTemplates()
}

/** Published authored subject for run/read gates; it is not a report run or result. */
export async function seedReportingAuthoredPayslipTemplate(): Promise<string> {
  await seedUser({ id: userAccountId('U-152') })
  const id = fixtureId('P8RPTAUTH', 1)
  const definition = reportDefinitionSchema.parse({ columns: ['name', 'net'], totals: ['net'] })
  await ownerPool().query(
    `INSERT INTO report_template
       (id, legal_entity_id, key, name_ar, kind, root, definition, version, status, owner_id, published_at, review_state)
     VALUES ($1, default_legal_entity_id(), 'p8_authored_payslip', 'قسائم رواتب مؤلفة', 'authored', 'payslip',
             $2::jsonb, 1, 'published', $3, now(), 'reviewed')`,
    [id, JSON.stringify(definition), userAccountId('U-152')],
  )
  return id
}

export async function seedReportingAuthoredPersonTemplate(): Promise<string> {
  await seedUser({ id: userAccountId('U-152') })
  const id = fixtureId('P8RPTPERS', 1)
  const definition = reportDefinitionSchema.parse({ columns: ['name', 'national_id', 'hire_date'] })
  await ownerPool().query(
    `INSERT INTO report_template
       (id, legal_entity_id, key, name_ar, kind, root, definition, version, status, owner_id, published_at, review_state)
     VALUES ($1, default_legal_entity_id(), 'p8_authored_person', 'تقرير هوية مؤلف', 'authored', 'person',
             $2::jsonb, 1, 'published', $3, now(), 'reviewed')`,
    [id, JSON.stringify(definition), userAccountId('U-152')],
  )
  return id
}

export async function seedReportingWorld(options: { payslipCount?: number } = {}): Promise<ReportingWorld> {
  const count = options.payslipCount ?? 4
  if (!Number.isInteger(count) || count < 1 || count > 1000) {
    throw new RangeError('reporting fixture payslipCount must be an integer from 1 through 1,000')
  }

  await seedRoles()
  await seedReportingVisibility()
  await seedSemanticFields()
  await seedUser({ id: userAccountId('U-153') })
  await seedReportTemplates(userAccountId('U-153'))
  const org = await seedOrgFixture()
  const secondOrg = await seedOrgFixture({ n: 2, clientCode: 'P8-CST-02', siteCode: 'P8-STE-02' })
  const lookups = await seedLookupsFixture({ commercialContractId: org.commercialContractId })
  await seedPayrollRuleLayer()
  const second = await seedSecondLegalEntity()
  const secondEntityPersonId = fixtureId('P8OTHERP', 1)
  const actorId = fixtureId('P8ACTOR', 1)
  const eosGatePersonId = fixtureId('P8EOSP', 1)
  const eosGateContractId = fixtureId('P8EOSC', 1)
  await ownerPool().query(
    `INSERT INTO user_account (id, realm, login, display_name, status, created_by)
     VALUES ($1, 'staff', 'p8-reporting-fixture-actor', 'P8 Reporting Fixture', 'active', 'p8-fixture')
     ON CONFLICT (id) DO NOTHING`,
    [actorId],
  )

  const personIds = Array.from({ length: count }, (_, index) => fixtureId('P8RPTP', index + 1))
  const contractIds = Array.from({ length: count }, (_, index) => fixtureId('P8RPTC', index + 1))
  const payslipIds = Array.from({ length: count }, (_, index) => fixtureId('P8RPTSL', index + 1))
  const lineIds = Array.from({ length: count + 1 }, (_, index) => fixtureId('P8RPTLN', index + 1))
  const siteIds = personIds.map((_, index) => (index % 2 === 0 ? org.siteId : secondOrg.siteId))
  const departmentIds = personIds.map((_, index) =>
    index % 2 === 0 ? org.openDepartmentId : secondOrg.openDepartmentId,
  )
  const nationalIds = personIds.map((_, index) => `88${String(index + 1).padStart(8, '0')}`)
  const jobNumbers = personIds.map((_, index) => String(82308 + index))
  const names = personIds.map((_, index) => (index === 0 ? 'عمر السكري' : `موظف التقارير ${index + 1}`))

  await ownerPool().query(
    `INSERT INTO person (id, legal_entity_id, master_job_number, name_ar, name_en, national_id,
                         hire_date, ss_registered_wage, status, created_by)
     SELECT p.id, default_legal_entity_id(), p.job_no, p.name_ar, 'Reporting subject', p.national_id,
            DATE '2026-01-01', CASE WHEN row_number() OVER (ORDER BY p.id) = 4
              THEN '12345678901234.6789'::numeric ELSE '1000.0000'::numeric END, 'active', 'p8-fixture'
       FROM unnest($1::text[], $2::text[], $3::text[], $4::text[]) AS p(id, job_no, name_ar, national_id)`,
    [personIds, jobNumbers, names, nationalIds],
  )
  await ownerPool().query(
    `INSERT INTO person (id, legal_entity_id, master_job_number, name_ar, name_en, national_id,
                         hire_date, ss_registered_wage, status, created_by)
     VALUES ($1, default_legal_entity_id(), 'P8-EOS-01', 'موظف اختبار نهاية الخدمة',
             'Synthetic EOS gate subject', '8899000999', DATE '2019-03-01', '480.0000', 'active', 'p8-fixture')`,
    [eosGatePersonId],
  )

  await ownerPool().query(
    `INSERT INTO employment_contract
       (id, legal_entity_id, person_id, site_id, department_id, job_title_id, attendance_type,
        effective_from, pay_rate_kind, pay_rate, is_primary, status, created_by)
     SELECT c.id, default_legal_entity_id(), c.person_id, c.site_id, c.department_id, $5,
            'شهري', DATE '2026-01-01', 'monthly', '1000.0000', true, 'active', 'p8-fixture'
       FROM unnest($1::text[], $2::text[], $3::text[], $4::text[])
         AS c(id, person_id, site_id, department_id)`,
    [contractIds, personIds, siteIds, departmentIds, lookups.jobTitleIds[0]],
  )
  await ownerPool().query(
    `UPDATE person p SET primary_contract_id = c.id
       FROM employment_contract c WHERE c.person_id = p.id AND c.id = ANY($1::text[])`,
    [contractIds],
  )
  await ownerPool().query(
    `INSERT INTO employment_contract
       (id, legal_entity_id, person_id, site_id, department_id, job_title_id, attendance_type,
        effective_from, pay_rate_kind, pay_rate, is_primary, status, created_by)
     VALUES ($1, default_legal_entity_id(), $2, $3, $4, $5, 'شهري', DATE '2019-03-01',
             'monthly', '480.0000', true, 'active', 'p8-fixture')`,
    [eosGateContractId, eosGatePersonId, org.siteId, org.openDepartmentId, lookups.jobTitleIds[0]],
  )
  await ownerPool().query(
    'UPDATE person SET primary_contract_id = $2 WHERE id = $1', [eosGatePersonId, eosGateContractId],
  )

  const period = await seedAccountingPeriodFixture({ departmentId: org.openDepartmentId, yearMonth: '2026-08' })
  const secondPeriod = await seedAccountingPeriodFixture({ departmentId: secondOrg.openDepartmentId, yearMonth: '2026-08' })
  const payrollRun = await seedPayrollRunFixture({ accountingPeriodId: period.id, versionKind: 'payment' })
  const secondPayrollRun = await seedPayrollRunFixture({ accountingPeriodId: secondPeriod.id, versionKind: 'payment' })
  await ownerPool().query(
    `INSERT INTO payslip
       (id, payroll_run_id, person_id, employment_contract_id, is_person_primary, gross, deductions,
        net, status, period_ref)
     SELECT p.id, CASE WHEN p.i % 2 = 1 THEN $4 ELSE $5 END, p.person_id, p.contract_id, true,
            CASE WHEN p.i = 4 THEN '12345678901234.6789'::numeric ELSE '1000.0000'::numeric END,
            CASE WHEN p.i = 1 THEN '142.7400'::numeric ELSE '0.0000'::numeric END,
            CASE WHEN p.i = 1 THEN '857.2600'::numeric
                 WHEN p.i = 4 THEN '12345678901234.6789'::numeric ELSE '1000.0000'::numeric END,
            'computed', '2026-08'
       FROM unnest($1::text[], $2::text[], $3::text[]) WITH ORDINALITY
         AS p(id, person_id, contract_id, i)`,
    [payslipIds, personIds, contractIds, payrollRun.id, secondPayrollRun.id],
  )
  await ownerPool().query(
    `INSERT INTO payslip_line
       (id, payslip_id, line_type, exact_amount, amount, sequence)
     SELECT l.id, l.payslip_id, 'basic', ps.gross, ps.gross, 1
       FROM unnest($1::text[], $2::text[]) WITH ORDINALITY AS l(id, payslip_id, i)
       JOIN payslip ps ON ps.id = l.payslip_id`,
    [lineIds.slice(0, count), payslipIds],
  )
  if (count > 0) {
    await ownerPool().query(
      `INSERT INTO payslip_line (id, payslip_id, line_type, exact_amount, amount, sequence)
       VALUES ($1, $2, 'difference_negative', '-142.7400', '-142.7400', 2)`,
      [lineIds[count], payslipIds[0]],
    )
  }
  // The unusual date and bidi label are report subjects, not rendered outcomes.
  await ownerPool().query(
    `UPDATE person SET name_ar = 'عمر السكري — 82308', hire_date = DATE '2026-08-14'
      WHERE id = $1`,
    [personIds[0]],
  )
  // A real attendance subject supplies an hours measure and a date cell for the XLSX gate.
  // One irregular rest date (a Wednesday) so the calendar strip's per-day columns can be checked
  // against exact dates: day 4 is 8 h, day 5 is a rest day («d05 = 0»).
  const rosterA = await seedRosterCoverFixture({
    contractIds: [contractIds[0] as string],
    period: '2026-08',
    siteId: org.siteId,
    restDates: ['2026-08-05'],
  })
  const rosterB = count > 1
    ? await seedRosterCoverFixture({ contractIds: [contractIds[1] as string], period: '2026-08', siteId: secondOrg.siteId })
    : undefined
  await ownerPool().query(
    `INSERT INTO client_roster_declaration
       (id, commercial_contract_id, department_id, period, declared_shift_code, duty_string,
        declared_headcount, raw_source, mapped_pattern_id, import_batch_ref, imported_by)
     VALUES ($1, $2, $3, '2026-08', 'P8-DAY', '12*2', 1, '{"synthetic":true}', $4, 'P8-ROSTER-A', $5)`,
    [fixtureId('P8DECL', 1), org.commercialContractId, org.openDepartmentId, rosterA.patternId, actorId],
  )
  if (rosterB) {
    await ownerPool().query(
      `INSERT INTO client_roster_declaration
         (id, commercial_contract_id, department_id, period, declared_shift_code, duty_string,
          declared_headcount, raw_source, mapped_pattern_id, import_batch_ref, imported_by)
       VALUES ($1, $2, $3, '2026-08', 'P8-DAY', '12*2', 1, '{"synthetic":true}', $4, 'P8-ROSTER-B', $5)`,
      [fixtureId('P8DECL', 2), secondOrg.commercialContractId, secondOrg.openDepartmentId, rosterB.patternId, actorId],
    )
  }
  await seedAttendanceMonthFixture({ contractIds: [contractIds[0] as string], period: '2026-08', days: [14], secondsPerDay: 3600 })

  const migrationReasonId = await seedReasonCode({ domain: 'migration', code: 'MIG-UNEXPLAINED' })
  const explainedReasonId = await seedReasonCode({ domain: 'payroll', code: 'P8-REPORTING-REASON' })
  const overrideId = fixtureId('P8OVERRIDE', 1)
  await ownerPool().query(
    `INSERT INTO "override"
       (id, subject_ref, computed_value, applied_value, money_effect, reason_code_id, note, status, proposed_by)
     VALUES ($1, $2::jsonb, '{"value":"1000.0000"}', '{"value":"857.2600"}', '-142.7400',
             $3, NULL, 'proposed', $4)`,
    [overrideId, JSON.stringify({ payslip_id: payslipIds[0], person_id: personIds[0], domain: 'migration' }), explainedReasonId, actorId],
  )
  await ownerPool().query(
    `UPDATE "override"
        SET status = 'applied', approved_by = $2, approved_at = TIMESTAMPTZ '2026-08-14 09:00:00+00',
            applied_at = TIMESTAMPTZ '2026-08-14 09:01:00+00'
      WHERE id = $1`, [overrideId, actorId],
  )
  await ownerPool().query(
    `UPDATE "override"
        SET status = 'void', voided_by = $2, voided_at = TIMESTAMPTZ '2026-08-15 09:00:00+00', void_reason_code_id = $3
      WHERE id = $1`, [overrideId, actorId, explainedReasonId],
  )
  const liveUnexplainedOverrideId = fixtureId('P8OVERRIDE', 2)
  await ownerPool().query(
    `INSERT INTO "override"
       (id, subject_ref, computed_value, applied_value, money_effect, reason_code_id, note, status,
        proposed_by)
     VALUES ($1, $2::jsonb, '{"value":"1000.0000"}', '{"value":"900.0000"}', '-100.0000',
             $3, 'متابعة مطلوبة', 'proposed', $4)`,
    [liveUnexplainedOverrideId, JSON.stringify({ payslip_id: payslipIds[1], person_id: personIds[1], domain: 'migration' }), migrationReasonId, actorId],
  )
  await ownerPool().query(
    `UPDATE "override"
        SET status = 'applied', approved_by = $2, approved_at = TIMESTAMPTZ '2026-08-16 09:00:00+00',
            applied_at = TIMESTAMPTZ '2026-08-16 09:01:00+00'
      WHERE id = $1`, [liveUnexplainedOverrideId, actorId],
  )
  // The ledger trigger uses transaction time; keep this synthetic August period witness in its requested month.
  await ownerPool().query(
    `UPDATE exception_ledger_entry
        SET at = CASE
          WHEN override_id = $1 AND kind = 'applied' THEN TIMESTAMPTZ '2026-08-14 09:01:00+00'
          WHEN override_id = $1 AND kind = 'reversal' THEN TIMESTAMPTZ '2026-08-15 09:00:00+00'
          WHEN override_id = $2 THEN TIMESTAMPTZ '2026-08-16 09:01:00+00'
          ELSE at
        END
      WHERE legal_entity_id = default_legal_entity_id()
        AND override_id = ANY($3::text[])`,
    [overrideId, liveUnexplainedOverrideId, [overrideId, liveUnexplainedOverrideId]],
  )
  const secondEntityOverrideId = fixtureId('P8OVERRIDE', 3)
  await ownerPool().query(
    `INSERT INTO "override"
       (id, legal_entity_id, subject_ref, computed_value, applied_value, money_effect, reason_code_id, note, status,
        proposed_by)
     VALUES ($1, $2, $3::jsonb, '{"value":"500.0000"}', '{"value":"450.0000"}', '-50.0000',
             $4, NULL, 'proposed', $5)`,
    [secondEntityOverrideId, second.id, JSON.stringify({ person_id: secondEntityPersonId, domain: 'migration' }), explainedReasonId, actorId],
  )
  await ownerPool().query(
    `UPDATE "override"
        SET status = 'applied', approved_by = $2, approved_at = TIMESTAMPTZ '2026-08-16 10:00:00+00',
            applied_at = TIMESTAMPTZ '2026-08-16 10:01:00+00'
      WHERE id = $1`, [secondEntityOverrideId, actorId],
  )

  await ownerPool().query(
    `INSERT INTO profitability_snapshot (id, scope_kind, scope_ref, period, revenue, labour_cost, margin)
     VALUES ($1, 'site', $2, '2026-08', '1000.0000', '142.7400', '857.2600')`,
    [fixtureId('P8PROF', 1), org.siteId],
  )
  await ownerPool().query(
    `INSERT INTO coverage_commitment_snapshot
       (id, commercial_contract_id, department_id, period, declared_posts, declared_seconds,
        employed_heads, employed_roster_seconds, delivered_seconds, ot_covered_seconds,
        coverage_pct, gap_seconds, gap_value, ot_cover_margin)
     VALUES ($1, $2, $3, '2026-08', 1, 28800, 1, 28800, 28800, 0, 100.0000, 0, 0, 0)`,
    [fixtureId('P8COVER', 1), org.commercialContractId, org.openDepartmentId],
  )

  const openingBatchId = fixtureId('P8OBBATCH', 1)
  await ownerPool().query(
    `INSERT INTO opening_balance_batch
       (id, as_of_date, label_ar, status, opened_by, control_source, customer_control_sheet_key, closed_by, closed_at)
     VALUES ($1, DATE '2026-08-01', 'رصيد افتتاحي تقريري', 'reconciled', $2, 'customer', 'P8-SYNTHETIC-CONTROL', $2,
             TIMESTAMPTZ '2026-08-02 12:00:00+00')`, [openingBatchId, actorId],
  )
  await ownerPool().query(
    `INSERT INTO opening_balance_plan
       (id, batch_id, person_id, employment_contract_id, kind, status, amount, ss_enrolled,
        source_ref, entered_by, verified_by, verified_at)
     VALUES ($1, $2, $3, $4, 'ss_registered_wage', 'verified', '1000.0000', true,
             'P8-SYNTHETIC-CONTROL', $5, $6, TIMESTAMPTZ '2026-08-02 11:00:00+00')`,
    [fixtureId('P8OBPLAN', 1), openingBatchId, personIds[0], contractIds[0], actorId, userAccountId('U-153')],
  )
  await ownerPool().query(
    `INSERT INTO migration_control_total
       (id, batch_id, key, label_ar, unit, control_value, supplied_by, source_document_key,
        system_value, live_value, difference, computed_at, status)
     VALUES ($1, $2, 'ss_registered_wage', 'الأجر المسجل', 'money', '1000.0000', 'كشف مرجعي اصطناعي',
             'P8-SYNTHETIC-CONTROL', '1000.0000', '1000.0000', '0.0000',
             TIMESTAMPTZ '2026-08-02 12:00:00+00', 'match')`,
    [fixtureId('P8OBTOTAL', 1), openingBatchId],
  )
  // Two more synthetic control rows so the reconciliation report baseline shows real Arabic
  // labels and numerics rather than an empty table (T17 bidi baseline, A-25). They are `pending`:
  // no plan/reconcile has computed a system_value, and a value-less row must never claim `match`
  // (R-9 zero tolerance — the service only marks a control it computed; see opening-balance.service.ts:1388-1390).
  await ownerPool().query(
    `INSERT INTO migration_control_total
       (id, batch_id, key, label_ar, unit, control_value, supplied_by, source_document_key, status)
     SELECT t.id, $1, t.key, t.label_ar, t.unit, t.value::numeric, 'كشف مرجعي اصطناعي',
            'P8-SYNTHETIC-CONTROL', 'pending'
       FROM unnest($2::text[], $3::text[], $4::text[], $5::text[], $6::text[])
         AS t(id, key, label_ar, unit, value)`,
    [
      openingBatchId,
      [fixtureId('P8OBTOTAL', 2), fixtureId('P8OBTOTAL', 3)],
      ['withheld_unvouchered_total', `leave_liability_days:${leaveTypeId('ANNUAL')}`],
      ['المحتجز غير المسند', 'أيام الإجازات المستحقة — سنوية'],
      ['money', 'days'],
      ['6470.0000', '12.5000'],
    ],
  )

  const auditEvents = [
    { id: fixtureId('P8AUDIT', 1), at: '2026-08-31 23:59:00+00', action: 'create', before: null, after: { status: 'active', national_id: nationalIds[0] } },
    { id: fixtureId('P8AUDIT', 2), at: '2026-09-01 00:01:00+00', action: 'update', before: { status: 'active', national_id: nationalIds[0], name_ar: names[0] }, after: { status: 'active', national_id: '8899999999', name_ar: 'عمر السكري — 82308' } },
    { id: fixtureId('P8AUDIT', 3), at: '2026-09-01 00:02:00+00', action: 'read', before: null, after: null },
  ] as const
  for (const event of auditEvents) {
    await ownerPool().query(
      `INSERT INTO audit_event (id, at, actor_id, actor_role, realm, entity_type, entity_id, action,
                               before, after, legal_entity_id)
       VALUES ($1, $2::timestamptz, $3, 'fixture', 'staff', 'person', $4, $5,
               $6::jsonb, $7::jsonb, default_legal_entity_id())`,
      [event.id, event.at, actorId, personIds[0], event.action,
        event.before === null ? null : JSON.stringify(event.before),
        event.after === null ? null : JSON.stringify(event.after)],
    )
  }
  // The second legal entity is a tenancy subject and this event points to its real person.
  await ownerPool().query(
    `INSERT INTO client (id, legal_entity_id, code, name_ar, created_by)
     VALUES ($1, $2, 'P8-SECOND-ENTITY', 'عميل الكيان الثاني', 'p8-fixture')`,
    [fixtureId('P8CL2', 1), second.id],
  )
  await ownerPool().query(
    `INSERT INTO person (id, legal_entity_id, master_job_number, name_ar, name_en, national_id,
                         hire_date, status, created_by)
     VALUES ($1, $2, '92345001', 'موظف من الكيان الثاني', 'Second entity report subject',
             '9900000001', DATE '2026-02-01', 'active', 'p8-fixture')`,
    [secondEntityPersonId, second.id],
  )
  await ownerPool().query(
    `INSERT INTO audit_event (id, at, actor_id, actor_role, realm, entity_type, entity_id, action,
                             before, after, legal_entity_id)
     VALUES ($1, TIMESTAMPTZ '2026-09-01 00:03:00+00', $2, 'fixture', 'staff', 'person', $3,
             'read', NULL, NULL, $4)`,
    [fixtureId('P8AUDIT', 4), actorId, secondEntityPersonId, second.id],
  )

  return {
    org,
    secondOrg,
    jobTitleId: lookups.jobTitleIds[0],
    payrollRunId: payrollRun.id,
    secondPayrollRunId: secondPayrollRun.id,
    actorId,
    eosGatePersonId,
    eosGateContractId,
    personIds,
    contractIds,
    payslipIds,
    lineIds,
    openingBatchId,
    secondLegalEntityId: second.id,
    secondEntityPersonId,
    async cleanup() {
      // The audit explorer fixture deliberately spans both entities. Remove its
      // partitioned events before deleting the second-entity subject they reference.
      await ownerPool().query(
        'DELETE FROM audit_event WHERE id = ANY($1::text[])',
        [Array.from({ length: 4 }, (_, index) => fixtureId('P8AUDIT', index + 1))],
      )
      await ownerPool().query('DELETE FROM exception_ledger_entry WHERE override_id = $1', [secondEntityOverrideId])
      await ownerPool().query('DELETE FROM "override" WHERE id = $1', [secondEntityOverrideId])
      await ownerPool().query('DELETE FROM person WHERE id = $1', [secondEntityPersonId])
      await ownerPool().query('DELETE FROM eos_accrual WHERE person_id = $1', [eosGatePersonId])
      await ownerPool().query('UPDATE person SET primary_contract_id = NULL WHERE id = $1', [eosGatePersonId])
      await ownerPool().query('DELETE FROM employment_contract WHERE id = $1', [eosGateContractId])
      await ownerPool().query('DELETE FROM person WHERE id = $1', [eosGatePersonId])
      await second.cleanup()
    },
  }
}

export function reportingContext(
  reportingUserId: string,
  legalEntityId: string,
  scopes: ScopeContext['scopes'] = [{ kind: 'legal_entity', ref: legalEntityId }],
  nationalIdVisibility: 'visible' | 'masked' | 'hidden' = 'masked',
): ScopeContext {
  return {
    principal: {
      userAccountId: reportingUserId,
      realm: 'staff',
      roles: ['p8_reporting_reader'],
      permissions: [
        'reporting.semantic_field.read',
        'reporting.report.run',
        'reporting.report_definition.manage',
        'reporting.report_schedule.manage',
        ...new Set(Object.values(ROOT_READ_PERMISSION)),
        'audit.audit_event.read',
      ],
      legalEntityId,
    },
    scopes,
    asOf: '2026-09-25',
    fieldVisibility: {
      person: { national_id: nationalIdVisibility, ss_registered_wage: nationalIdVisibility },
      employment_contract: { pay_rate: nationalIdVisibility },
    },
  }
}

/** Replace `asStaffWith()`'s broad entity scope with the requested site-only scope. */
export async function setReportingSiteScope(scopedUserId: string, siteId: string): Promise<void> {
  const pool = ownerPool()
  await pool.query('DELETE FROM data_scope WHERE user_account_id = $1', [scopedUserId])
  await pool.query(
    `INSERT INTO data_scope (id, user_account_id, scope_kind, scope_ref, granted_by, valid_from)
     VALUES ($1, $2, 'site', $3, 'p8-reporting-fixture', DATE '2020-01-01')`,
    [fixtureId(`P8SCOPE${scopedUserId.slice(-8)}`, 1), scopedUserId, siteId],
  )
}
