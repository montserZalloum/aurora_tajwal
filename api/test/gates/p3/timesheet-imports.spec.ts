import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import * as XLSX from 'xlsx'
import { ulid } from 'ulid'
import { seedContractFixture, seedLookupsFixture, seedOrgFixture, seedPersonFixture } from '../../fixtures/p1/index.js'
import { seedRosterCoverFixture } from '../../fixtures/p2/index.js'
import { seedReasonCode } from '../../fixtures/p0/index.js'
import { seedAttendanceRecordFixture } from '../../fixtures/p3/index.js'
import { completeDepartmentDaysFixture } from '../../fixtures/approval/complete-sheets.js'
import { seedAccountingPeriodFixture, seedPayrollRuleLayer } from '../../fixtures/p5/index.js'
import { ownerPool } from '../../setup.js'
import { createTestApp, seedSecondLegalEntity, type TestApp } from '../../support/app.js'
import { seedRoutingWorld } from '../../workflow/approval-routing/fixtures.js'

const DATE = '2026-08-20'
const HOUR = 3_600

/** The Amman civil date of an instant — the calendar the record is filed in, not UTC. */
function ammanDate(value: Date): string {
  return new Intl.DateTimeFormat('en-CA', {
    timeZone: 'Asia/Amman', year: 'numeric', month: '2-digit', day: '2-digit',
  }).format(value)
}

describe('bulk manual timesheet import (MA-5)', () => {
  let app: TestApp

  beforeAll(async () => {
    app = await createTestApp()
  })

  afterAll(async () => {
    await app?.close()
  })

  it('previews without writing, confirms valid rows through the manual service, stores results and is idempotent', async () => {
    await seedPayrollRuleLayer()
    const person = await seedPersonFixture({ n: 551, nameAr: 'عامل الاستيراد' })
    const contract = await seedContractFixture({ n: 551, personId: person.id })
    const masterNumberPerson = await seedPersonFixture({ n: 552, nameAr: 'موظف الرقم الرئيسي' })
    const masterNumberContract = await seedContractFixture({ n: 552, personId: masterNumberPerson.id })
    if (!masterNumberPerson.identifierId || !masterNumberPerson.masterJobNumber) {
      throw new Error('master-number fixture needs an identifier and job number')
    }
    await ownerPool().query(
      "UPDATE person_identifier SET valid_from = '2027-01-01' WHERE id = $1",
      [masterNumberPerson.identifierId],
    )
    await seedRosterCoverFixture({ contractIds: [contract.id, masterNumberContract.id], period: '2026-08', hours: 8 })
    const reasonCodeId = await seedReasonCode({ domain: 'attendance_correction', code: 'MA5_IMPORT' })
    const { agent, userAccountId } = await app.asStaff()

    const csv = [
      'رقم الموظف,التاريخ,دخول,خروج',
      `${person.masterJobNumber},${DATE},08:00,16:00`,
      // R11: what used to be a 7.5 h total is now the clock pair that SAYS 7.5 h. The assertion
      // below is unchanged, and that is the point — the hour total is still honoured, it just
      // has to arrive as a time range that can say WHEN.
      `${person.masterJobNumber},2026-08-21,09:00,16:30`,
      `${masterNumberPerson.masterJobNumber},2026-08-22,09:00,17:00`,
    ].join('\n')
    const uploaded = await agent
      .post('/api/attendance/timesheet-imports')
      .field('default_reason_code_id', reasonCodeId)
      .attach('file', Buffer.from(csv), { filename: 'كشف-دوام.csv', contentType: 'text/csv' })

    expect(uploaded.status, uploaded.text).toBe(201)
    const importId = (uploaded.body as { id?: string }).id
    expect(importId).toBeTruthy()
    if (!importId) throw new Error('timesheet upload response omitted id')

    // `hours` IS NOT MAPPED. The field is gone from the contract, so a mapping that still names
    // it is a 400 at the edge rather than a column quietly accepted below.
    const mapping = {
      'رقم الموظف': 'employee_number',
      التاريخ: 'date',
      دخول: 'in',
      خروج: 'out',
    }
    const preview = await agent
      .put(`/api/attendance/timesheet-imports/${importId}/preview`)
      .send({ mapping })
    expect(preview.status, preview.text).toBe(200)
    expect(preview.body.rows).toEqual(
      expect.arrayContaining([
        expect.objectContaining({ row_no: 2, verdict: 'create', employee_number: person.masterJobNumber }),
        expect.objectContaining({ row_no: 3, verdict: 'create' }),
        expect.objectContaining({ row_no: 4, verdict: 'create', employee_name: masterNumberPerson.nameAr }),
      ]),
    )

    const beforeConfirm = await ownerPool().query<{ count: number }>(
      'SELECT count(*)::int AS count FROM attendance_record WHERE person_id = $1',
      [person.id],
    )
    expect(beforeConfirm.rows[0]?.count).toBe(0)

    const confirmed = await agent.post(`/api/attendance/timesheet-imports/${importId}/confirm`).send({})
    expect(confirmed.status, confirmed.text).toBe(200)
    expect(confirmed.body.counts).toMatchObject({ created: 3, updated: 0, unchanged: 0, rejected: 0, failed: 0 })
    expect(confirmed.body.rows).toHaveLength(3)

    const writes = await ownerPool().query<{
      id: string
      source_flag: string
      payable_seconds: number
    }>(
      `SELECT id, source_flag, payable_seconds
         FROM attendance_record WHERE person_id = $1 ORDER BY entry_date`,
      [person.id],
    )
    expect(writes.rows).toHaveLength(2)
    expect(writes.rows[0]).toMatchObject({ source_flag: 'يدوي', payable_seconds: 8 * HOUR })
    expect(writes.rows[1]).toMatchObject({ source_flag: 'يدوي', payable_seconds: 7.5 * HOUR })
    const masterNumberWrite = await ownerPool().query<{ source_flag: string; payable_seconds: number }>(
      'SELECT source_flag, payable_seconds FROM attendance_record WHERE person_id = $1',
      [masterNumberPerson.id],
    )
    expect(masterNumberWrite.rows).toEqual([{ source_flag: 'يدوي', payable_seconds: 8 * HOUR }])

    const audit = await ownerPool().query<{ actor_id: string; after: Record<string, unknown> }>(
      `SELECT actor_id, after FROM audit_event
        WHERE entity_type = 'attendance_record' AND entity_id = $1 AND action = 'create'`,
      [writes.rows[0]?.id],
    )
    expect(audit.rows[0]).toMatchObject({
      actor_id: userAccountId,
      after: { channel: 'timesheet_import', import_id: importId, row_no: 2, source_flag: 'يدوي' },
    })

    const repeated = await agent.post(`/api/attendance/timesheet-imports/${importId}/confirm`).send({})
    expect(repeated.status, repeated.text).toBe(200)
    expect(repeated.body).toEqual(confirmed.body)
    const stored = await agent.get(`/api/attendance/timesheet-imports/${importId}`)
    expect(stored.status, stored.text).toBe(200)
    expect(stored.body).toEqual(confirmed.body)
    const afterRepeatedConfirm = await ownerPool().query<{ count: number }>(
      `SELECT count(*)::int AS count FROM audit_event
        WHERE entity_type = 'attendance_record' AND entity_id = $1 AND action = 'create'`,
      [writes.rows[0]?.id],
    )
    expect(afterRepeatedConfirm.rows[0]?.count).toBe(1)
    const importAudits = await ownerPool().query<{ count: number }>(
      `SELECT count(*)::int AS count FROM audit_event
        WHERE entity_type = 'timesheet_import' AND entity_id = $1 AND action = 'import'`,
      [importId],
    )
    expect(importAudits.rows[0]?.count).toBe(1)
    const classifications = await ownerPool().query<{ count: number }>(
      `SELECT count(*)::int AS count FROM day_classification
        WHERE attendance_record_id = ANY($1::text[])`,
      [writes.rows.map((row) => row.id)],
    )
    expect(classifications.rows[0]?.count).toBe(2)
    const storedRows = await ownerPool().query<{ result_outcome: string }>(
      `SELECT result_outcome FROM timesheet_import_row WHERE import_id = $1 ORDER BY row_no`,
      [importId],
    )
    expect(storedRows.rows.map((row) => row.result_outcome)).toEqual(['created', 'created', 'created'])
  })

  it('reports a client-final day as immutable when a manual timesheet import tries to change it', async () => {
    const world = await seedRoutingWorld(app, ['2026-09-01'], { clientFinal: true, n: 81 })
    const sheet = world.sheets[0]!
    const person = await seedPersonFixture({ n: 82, nameAr: 'عامل كشف نهائي' })
    const contract = await seedContractFixture({
      n: 82,
      personId: person.id,
      siteId: world.org.siteId,
      departmentId: world.org.openDepartmentId,
    })
    await seedRosterCoverFixture({ contractIds: [contract.id], period: '2026-09', hours: 8, restWeekdays: [] })
    const manualRecord = await seedAttendanceRecordFixture({
      employmentContractId: contract.id,
      departmentId: world.org.openDepartmentId,
      entryDate: sheet.entryDate,
      sourceFlag: 'يدوي',
      deviceSeconds: 8 * HOUR,
      payableSeconds: 8 * HOUR,
      segments: [{
        inAt: `${sheet.entryDate}T08:00:00+03:00`,
        outAt: `${sheet.entryDate}T16:00:00+03:00`,
        origin: 'supervisor_typed',
      }],
    })
    await completeDepartmentDaysFixture({ departmentId: world.org.openDepartmentId, yearMonth: '2026-09' })

    const reasonCodeId = await seedReasonCode({ domain: 'attendance_correction', code: 'MA5_FINAL_IMMUTABLE' })
    const { agent } = await app.asStaff()
    const csv = [
      'رقم الموظف,التاريخ,دخول,خروج',
      `${person.masterJobNumber},${sheet.entryDate},09:00,16:00`,
    ].join('\n')
    const uploaded = await agent.post('/api/attendance/timesheet-imports')
      .field('default_reason_code_id', reasonCodeId)
      .attach('file', Buffer.from(csv), { filename: 'كشف-نهائي.csv', contentType: 'text/csv' })
    expect(uploaded.status, uploaded.text).toBe(201)
    const importId = (uploaded.body as { id: string }).id
    const preview = await agent.put(`/api/attendance/timesheet-imports/${importId}/preview`).send({
      mapping: { 'رقم الموظف': 'employee_number', التاريخ: 'date', دخول: 'in', خروج: 'out' },
    })
    expect(preview.status, preview.text).toBe(200)
    expect(preview.body.rows).toEqual(expect.arrayContaining([
      expect.objectContaining({
        row_no: 2,
        verdict: 'reject',
        error_codes: expect.arrayContaining(['daily_sheet_immutable']),
        error_message_ar: 'اعتمد العميل هذا الكشف نهائياً، ولا يمكن تعديل بيانات الحضور بعد الاعتماد.',
      }),
    ]))

    const { rows: beforeRows } = await ownerPool().query<{ version: number; payable_seconds: number }>(
      'SELECT version, payable_seconds FROM attendance_record WHERE id = $1', [manualRecord.id],
    )
    const confirmed = await agent.post(`/api/attendance/timesheet-imports/${importId}/confirm`).send({})
    expect(confirmed.status, confirmed.text).toBe(200)
    expect(confirmed.body.counts).toMatchObject({ updated: 0, rejected: 1, failed: 0 })
    expect(confirmed.body.rows).toEqual(expect.arrayContaining([
      expect.objectContaining({
        row_no: 2,
        outcome: 'rejected',
        code: 'daily_sheet_immutable',
      }),
    ]))
    const { rows: afterRows } = await ownerPool().query<{ version: number; payable_seconds: number }>(
      'SELECT version, payable_seconds FROM attendance_record WHERE id = $1', [manualRecord.id],
    )
    expect(afterRows).toEqual(beforeRows)
  })

  it('reports a proposed-month row distinctly, writes nothing, and accepts the same row after withdrawal', async () => {
    await seedPayrollRuleLayer()
    const person = await seedPersonFixture({ n: 579, nameAr: 'عامل شهر مقترح' })
    const contract = await seedContractFixture({ n: 579, personId: person.id })
    if (contract.departmentId === null) throw new Error('proposed timesheet fixture needs a department')
    await seedRosterCoverFixture({ contractIds: [contract.id], period: '2026-08', hours: 8 })
    const reasonCodeId = await seedReasonCode({ domain: 'attendance_correction', code: 'MA5_PROPOSED' })
    const period = await seedAccountingPeriodFixture({
      departmentId: contract.departmentId,
      yearMonth: DATE.slice(0, 7),
      status: 'proposed',
    })
    const { agent } = await app.asStaff()
    const csv = `رقم الموظف,التاريخ,دخول,خروج\n${person.masterJobNumber},${DATE},08:00,16:00`
    const mapping = { 'رقم الموظف': 'employee_number', التاريخ: 'date', دخول: 'in', خروج: 'out' }
    const uploadAndConfirm = async () => {
      const uploaded = await agent
        .post('/api/attendance/timesheet-imports')
        .field('default_reason_code_id', reasonCodeId)
        .attach('file', Buffer.from(csv), { filename: 'كشف-مقترح.csv', contentType: 'text/csv' })
      expect(uploaded.status, uploaded.text).toBe(201)
      const importId = (uploaded.body as { id: string }).id
      const preview = await agent.put(`/api/attendance/timesheet-imports/${importId}/preview`).send({ mapping })
      expect(preview.status, preview.text).toBe(200)
      return agent.post(`/api/attendance/timesheet-imports/${importId}/confirm`).send({})
    }

    const refused = await uploadAndConfirm()
    expect(refused.status, refused.text).toBe(200)
    expect(refused.body.counts).toMatchObject({ created: 0, rejected: 1, failed: 0 })
    expect(refused.body.rows).toEqual([
      expect.objectContaining({ outcome: 'rejected', code: 'period_proposed', entry_date: DATE }),
    ])
    const absent = await ownerPool().query(
      'SELECT id FROM attendance_record WHERE employment_contract_id = $1 AND entry_date = $2::date',
      [contract.id, DATE],
    )
    expect(absent.rows).toHaveLength(0)

    const withdrawn = await agent
      .post(`/api/payroll/periods/${period.id}/withdraw-close`)
      .set('Idempotency-Key', 'timesheet-import-proposed-withdraw')
      .send({ note: 'سحب اقتراح الإقفال قبل إعادة استيراد الصف' })
    expect(withdrawn.status, withdrawn.text).toBe(200)
    const retried = await uploadAndConfirm()
    expect(retried.status, retried.text).toBe(200)
    expect(retried.body.counts).toMatchObject({ created: 1, rejected: 0, failed: 0 })
    expect(retried.body.rows).toEqual([
      expect.objectContaining({ outcome: 'created', code: null, entry_date: DATE }),
    ])
  })

  it('persists preview expiry and refuses confirmation after the expiry time', async () => {
    const reasonCodeId = await seedReasonCode({ domain: 'attendance_correction', code: 'MA5_EXPIRY' })
    const { agent } = await app.asStaff()
    const uploaded = await agent
      .post('/api/attendance/timesheet-imports')
      .field('default_reason_code_id', reasonCodeId)
      .attach('file', Buffer.from('رقم الموظف,التاريخ,دخول,خروج\n999999,2026-08-20,08:00,16:00'), {
        filename: 'expired.csv',
        contentType: 'text/csv',
      })
    expect(uploaded.status, uploaded.text).toBe(201)
    const importId = (uploaded.body as { id?: string }).id
    if (!importId) throw new Error('timesheet upload response omitted id')

    const preview = await agent.put(`/api/attendance/timesheet-imports/${importId}/preview`).send({
      mapping: { 'رقم الموظف': 'employee_number', التاريخ: 'date', دخول: 'in', خروج: 'out' },
    })
    expect(preview.status, preview.text).toBe(200)
    expect(preview.body.rows[0]?.verdict).toBe('reject')

    await ownerPool().query(
      "UPDATE timesheet_import SET expires_at = created_at + interval '1 millisecond' WHERE id = $1",
      [importId],
    )
    const confirmation = await agent.post(`/api/attendance/timesheet-imports/${importId}/confirm`).send({})
    expect(confirmation.status).toBe(409)
    expect(confirmation.body.code).toBe('ImportPreviewExpired')
    const stored = await ownerPool().query<{ status: string }>(
      'SELECT status FROM timesheet_import WHERE id = $1',
      [importId],
    )
    expect(stored.rows[0]?.status).toBe('expired')
  })

  it('mixes all MA-5 row decisions, writes only creates and segment changes, and keeps device evidence unchanged', async () => {
    const person = await seedPersonFixture({ n: 561, nameAr: 'موظف حالات الاستيراد' })
    const contract = await seedContractFixture({ n: 561, personId: person.id })
    if (!contract.departmentId) throw new Error('timesheet fixture needs a department')
    await seedRosterCoverFixture({ contractIds: [contract.id], period: '2026-08', hours: 8 })
    const reasonCodeId = await seedReasonCode({ domain: 'attendance_correction', code: 'MA5_MATRIX' })
    await ownerPool().query('UPDATE reason_code SET name_ar = $2 WHERE id = $1', [reasonCodeId, 'سبب تصحيح معتمد'])
    const normalizedDuplicateId = await seedReasonCode({ domain: 'attendance_correction', code: 'MA5_NORMALIZED_DUPLICATE' })
    const normalizedBaseId = await seedReasonCode({ domain: 'attendance_correction', code: 'MA5_NORMALIZED_BASE' })
    await ownerPool().query('UPDATE reason_code SET name_ar = $2 WHERE id = $1', [normalizedDuplicateId, 'سبب\u200b متشابه'])
    await ownerPool().query('UPDATE reason_code SET name_ar = $2 WHERE id = $1', [normalizedBaseId, 'سبب متشابه'])
    const defaultReasonCodeId = await seedReasonCode({ domain: 'attendance_correction', code: 'MA5_DEFAULT' })
    const retiredReasonId = await seedReasonCode({ domain: 'attendance_correction', code: 'MA5_RETIRED' })
    await ownerPool().query('UPDATE reason_code SET retired_at = now() WHERE id = $1', [retiredReasonId])

    // The day the UPDATE arm is proved on must be a SUPERVISOR'S, and must hold a TYPED segment.
    // Both halves used to be false and the combination is what this test is actually about.
    //
    // R11 routes an update of an existing day through the segment API
    // (`putRecordSegments`, timesheet-import.service.ts:1149-1151), not through an
    // adjustment — so the update arm is now subject to R8, and R8's rule is that a segment may
    // not LENGTHEN a day past its evidence. This row is `08:00–15:00` (25 200 s); seeded as a
    // machine day it carries 5 h of DEVICE evidence, so the import is correctly refused with
    // `SegmentExceedsEvidence` «لا يمكن تمديد الدوام بعد أوقات البصمة» and the counts read
    // `updated: 0`. Seeded as a TYPED day at 09:00–14:00 it carries 5 h of the supervisor's own
    // evidence, the lengthening stays inside it, and the row is what the test has always meant:
    // a file re-timing a day that already exists.
    //
    // The old fixture's own comment called it «the LEGACY TOTALS ROW: 5 h, times_unknown, no
    // segments» — a state PD-673's cut-over abolished (R1/R4, and the 2 Oct supersession of
    // PD-126/PD-140), and one this fixture can no longer produce. `deviceSeconds` is the Σ of
    // segments (R3), so 09:00–14:00 is the same 5 h, now with the clocks behind it.
    //
    // NOT COVERED HERE, and not lost: R8's own refusal is `gates/inout/segment-exceeds-evidence.spec.ts`,
    // and the device-day refusal is row 8 below plus `p3/manual-write-rules.spec.ts:675`.
    const manualUpdate = await seedAttendanceRecordFixture({
      employmentContractId: contract.id,
      departmentId: contract.departmentId,
      entryDate: '2026-08-23',
      sourceFlag: 'يدوي',
      deviceSeconds: 5 * HOUR,
      payableSeconds: 5 * HOUR,
      segments: [
        {
          inAt: '2026-08-23T09:00:00+03:00',
          outAt: '2026-08-23T14:00:00+03:00',
          origin: 'supervisor_typed',
        },
      ],
    })
    await seedAttendanceRecordFixture({
      employmentContractId: contract.id,
      departmentId: contract.departmentId,
      entryDate: '2026-08-25',
      sourceFlag: 'يدوي',
      deviceSeconds: 6 * HOUR,
      payableSeconds: 6 * HOUR,
    })
    const device = await seedAttendanceRecordFixture({
      employmentContractId: contract.id,
      departmentId: contract.departmentId,
      entryDate: '2026-08-24',
      sourceFlag: 'آلي',
      deviceSeconds: 4 * HOUR,
      payableSeconds: 4 * HOUR,
    })

    const multiPerson = await seedPersonFixture({ n: 562 })
    const multiOrg = await seedOrgFixture({ n: 4 })
    const multiLookups = await seedLookupsFixture({ commercialContractId: multiOrg.commercialContractId })
    await seedContractFixture({ n: 562, personId: multiPerson.id, siteId: multiOrg.siteId, departmentId: multiOrg.openDepartmentId, jobTitleId: multiLookups.jobTitleIds[0] })
    const multiB = await seedContractFixture({ n: 563, personId: multiPerson.id, siteId: multiOrg.siteId, departmentId: multiOrg.openDepartmentId, jobTitleId: multiLookups.jobTitleIds[1] })
    void multiB

    const outsidePerson = await seedPersonFixture({ n: 564 })
    await seedContractFixture({ n: 564, personId: outsidePerson.id, effectiveTo: '2026-08-01' })

    const closedPerson = await seedPersonFixture({ n: 565 })
    const closed = await seedContractFixture({ n: 565, personId: closedPerson.id, orgN: 2 })
    if (!closed.departmentId) throw new Error('closed-period fixture needs a department')
    await seedAccountingPeriodFixture({ departmentId: closed.departmentId, yearMonth: '2026-08', status: 'closed' })

    const overlapPerson = await seedPersonFixture({ n: 566 })
    const overlapOrg = await seedOrgFixture({ n: 3 })
    const overlapLookups = await seedLookupsFixture({ commercialContractId: overlapOrg.commercialContractId })
    await seedContractFixture({
      n: 566,
      personId: overlapPerson.id,
      effectiveFrom: '2026-08-01',
      siteId: overlapOrg.siteId,
      departmentId: overlapOrg.openDepartmentId,
      jobTitleId: overlapLookups.jobTitleIds[0],
    })
    const overlapOld = await seedContractFixture({
      n: 567,
      personId: overlapPerson.id,
      effectiveFrom: '2026-01-01',
      effectiveTo: '2026-08-01',
    })
    const overlapRecord = await seedAttendanceRecordFixture({
      employmentContractId: overlapOld.id,
      departmentId: overlapOld.departmentId ?? contract.departmentId,
      entryDate: DATE,
      sourceFlag: 'يدوي',
      segments: [{ inAt: `${DATE}T08:00:00+03:00`, outAt: `${DATE}T16:00:00+03:00`, origin: 'supervisor_typed' }],
      deviceSeconds: 8 * HOUR,
      payableSeconds: 0,
    })
    void overlapRecord

    const { agent } = await app.asStaff()

    // R11's `unchanged` is «these clocks are already the day's segments», so the day it is proved
    // on has to actually HOLD segments. A row that holds no segment can never be `unchanged`
    // under the new rule — it has nothing to match — which is why 2026-08-30 below is written
    // through the segment API first and the file then re-states it verbatim. (It used to say
    // `times_unknown`, a state the cut-over abolished; the argument is unchanged and now has no
    // dead vocabulary in it.)
    const seededDay = await agent.post('/api/attendance/manual').send({
      contract_id: contract.id,
      entry_date: '2026-08-30',
      segments: [{ in_at: '08:00', out_at: '16:00' }],
      reason_code_id: reasonCodeId,
      note: null,
    })
    expect(seededDay.status, seededDay.text).toBe(201)

    const lines = [
      'الرقم الوظيفي,التاريخ,دخول,خروج,السبب',
      `${person.masterJobNumber},2026-08-20,08:00,16:00,سبب تصحيح معتمد`,
      `${person.masterJobNumber},2026-08-21,09:00,16:30,,`,
      `UNKN-561,2026-08-20,08:00,16:00,,`,
      `${multiPerson.masterJobNumber},2026-08-20,08:00,16:00,,`,
      `${outsidePerson.masterJobNumber},2026-08-20,08:00,16:00,,`,
      `${closedPerson.masterJobNumber},2026-08-20,08:00,16:00,,`,
      `${person.masterJobNumber},2026-08-24,08:00,15:00,,`,
      // 2026-08-23 is the LEGACY TOTALS ROW: 5 h, `times_unknown`, no segments. Importing clocks
      // over it is the conversion PD-673 R11 names — an `update` that gives the day real times,
      // never `unchanged`, even though 08:00–15:00 is a different 7 h either way.
      `${person.masterJobNumber},2026-08-23,08:00,15:00,,`,
      `${person.masterJobNumber},2026-08-30,08:00,16:00,,`,
      // 2026-08-26 IS THE SPLIT SHIFT. Under the old duplicate rule these two rows were refused
      // as «يتكرر الموظف في التاريخ نفسه»; under R11 the duplicate key is (employee, date, in),
      // so two rows with DIFFERENT IN clocks on one day are one day with two segments.
      `${person.masterJobNumber},2026-08-26,08:00,12:00,,`,
      `${person.masterJobNumber},2026-08-26,13:00,17:00,,`,
      `${person.masterJobNumber},2026-08-27,26:00,16:00,,`,
      `${overlapPerson.masterJobNumber},2026-08-20,10:00,17:00,,`,
      // EQUAL CLOCKS WITH NO `ends_next_day`. R1: «the only spelling of a 24 h segment is equal
      // clocks PLUS `ends_next_day = true`», so this is the same refusal as a bad clock rather
      // than a quiet 24 h day nobody declared.
      `${person.masterJobNumber},2026-08-28,06:00,06:00,,`,
      `${person.masterJobNumber},2026-08-29,08:00,15:00,MA5_RETIRED`,
      `${person.masterJobNumber},2026-08-31,08:00,15:00,سبب متشابه`,
    ]
    const uploaded = await agent.post('/api/attendance/timesheet-imports')
      .field('default_reason_code_id', defaultReasonCodeId)
      .attach('file', Buffer.from(lines.join('\n')), { filename: 'حالات.csv', contentType: 'text/csv' })
    expect(uploaded.status, uploaded.text).toBe(201)
    const importId = (uploaded.body as { id: string }).id
    const mapping = { 'الرقم الوظيفي': 'employee_number', التاريخ: 'date', دخول: 'in', خروج: 'out', السبب: 'reason_code' }

    const countsBefore = await ownerPool().query<{ count: number }>(
      'SELECT count(*)::int AS count FROM attendance_record',
    )
    const preview = await agent.put(`/api/attendance/timesheet-imports/${importId}/preview`).send({ mapping })
    expect(preview.status, preview.text).toBe(200)
    const rows = (preview.body as { rows: Array<{ row_no: number; verdict: string; error_codes: string[]; error_message_ar: string | null }> }).rows
    const decision = (rowNo: number) => rows.find((row) => row.row_no === rowNo)
    expect(decision(2)).toMatchObject({ verdict: 'create', error_codes: [] })
    expect(decision(3)).toMatchObject({ verdict: 'create', error_codes: [] })
    expect(decision(4)?.error_codes).toContain('unknown_employee')
    expect(decision(5)?.error_codes).toContain('multiple_contracts')
    expect(decision(6)?.error_codes).toContain('no_effective_contract')
    expect(decision(7)?.error_codes).toContain('period_closed')
    expect(decision(8)?.error_codes).toContain('device_attendance_exists')
    expect(decision(9)).toMatchObject({ verdict: 'update', error_codes: [] })
    expect(decision(10)).toMatchObject({ verdict: 'unchanged', error_codes: [] })
    // The split shift: two rows, one day, two segments, no `duplicate_row`.
    expect(decision(11)).toMatchObject({ verdict: 'create', error_codes: [] })
    expect(decision(12)).toMatchObject({ verdict: 'create', error_codes: [] })
    expect(decision(13)?.error_codes).toContain('invalid_time')
    expect(decision(14)?.error_codes).toContain('overlap')
    // Equal clocks with no `ends_next_day` are `invalid_time`, NOT a 24 h day.
    expect(decision(15)?.error_codes).toContain('invalid_time')
    expect(decision(15)?.error_codes).not.toContain('duplicate_row')
    expect(decision(16)?.error_codes).toContain('reason_invalid')
    expect(decision(16)?.error_message_ar).toBe('اكتب اسم السبب كما يظهر في القائمة')
    expect(decision(17)?.error_codes).toContain('reason_ambiguous')
    expect(decision(17)?.error_message_ar).toBe('اسم السبب يطابق أكثر من سبب؛ اختر سبباً واحداً من القائمة')
    const countsAfterPreview = await ownerPool().query<{ count: number }>(
      'SELECT count(*)::int AS count FROM attendance_record',
    )
    expect(countsAfterPreview.rows[0]?.count).toBe(countsBefore.rows[0]?.count)

    const deviceBefore = await ownerPool().query<{ source_flag: string; payable_seconds: number; version: number }>(
      'SELECT source_flag, payable_seconds, version FROM attendance_record WHERE id = $1', [device.id],
    )
    const confirmed = await agent.post(`/api/attendance/timesheet-imports/${importId}/confirm`).send({})
    expect(confirmed.status, confirmed.text).toBe(200)
    // 4 created rows, but 3 RECORDS: rows 11 and 12 are one split-shift day written as one set.
    expect(confirmed.body.counts).toEqual({ created: 4, updated: 1, unchanged: 1, rejected: 10, failed: 0 })
    expect(confirmed.body.rows).toHaveLength(16)

    const writes = await ownerPool().query<{ row_no: number; result_outcome: string; result_record_id: string | null }>(
      'SELECT row_no, result_outcome, result_record_id FROM timesheet_import_row WHERE import_id = $1 ORDER BY row_no',
      [importId],
    )
    expect(writes.rows.filter((row) => row.result_outcome === 'created').map((row) => row.row_no)).toEqual([2, 3, 11, 12])
    expect(writes.rows.filter((row) => row.result_outcome === 'updated').map((row) => row.row_no)).toEqual([9])
    expect(writes.rows.filter((row) => row.result_outcome === 'unchanged').map((row) => row.row_no)).toEqual([10])
    // The split shift is ONE record, and both rows name it. (`row_no` starts at 2, so the two
    // split rows are the 10th and 11th elements of a zero-indexed array.)
    expect(writes.rows[9]?.result_record_id).toBe(writes.rows[10]?.result_record_id)
    expect(writes.rows[9]?.result_record_id).toBeTruthy()
    const namedReasonAudit = await ownerPool().query<{ reason_code_id: string }>(
      `SELECT reason_code_id FROM audit_event WHERE entity_id = $1 AND reason_code_id IS NOT NULL`,
      [writes.rows.find((row) => row.row_no === 2)?.result_record_id],
    )
    expect(namedReasonAudit.rows.some((row) => row.reason_code_id === reasonCodeId), 'the Arabic cell name selects its reason row').toBe(true)

    // THE SPLIT SHIFT LANDED AS TWO SEGMENTS ON ONE DAY.
    const splitDay = await ownerPool().query<{ in_at: string; out_at: string; origin: string; entry_date: string }>(
      `SELECT to_char(in_at AT TIME ZONE 'Asia/Amman', 'HH24:MI') AS in_at,
              to_char(out_at AT TIME ZONE 'Asia/Amman', 'HH24:MI') AS out_at, origin,
              to_char(entry_date, 'YYYY-MM-DD') AS entry_date
         FROM punch_pair
        WHERE employment_contract_id = $1 AND entry_date = '2026-08-26'::date
          AND superseded_by_pair_id IS NULL
     ORDER BY in_at`,
      [contract.id],
    )
    expect(splitDay.rows).toEqual([
      { in_at: '08:00', out_at: '12:00', origin: 'supervisor_typed', entry_date: '2026-08-26' },
      { in_at: '13:00', out_at: '17:00', origin: 'supervisor_typed', entry_date: '2026-08-26' },
    ])

    // R11: A CONVERSION IS A SEGMENT CHANGE, NOT AN ADJUSTMENT. The legacy 5 h totals row
    // became a typed 08:00–15:00 day, so there is NO `attendance_adjustment` for it at all —
    // the old code wrote one with `kind: 'correction'`, which is exactly the adjustment kind
    // PD-673 R11 removes from an imported change of clocks.
    const correction = await ownerPool().query<{ kind: string; to_seconds: number }>(
      'SELECT kind, to_seconds FROM attendance_adjustment WHERE attendance_record_id = $1', [manualUpdate.id],
    )
    expect(correction.rows).toEqual([])
    const converted = await ownerPool().query<{ payable_seconds: number; source_flag: string }>(
      'SELECT payable_seconds, source_flag FROM attendance_record WHERE id = $1', [manualUpdate.id],
    )
    expect(converted.rows[0]).toMatchObject({ payable_seconds: 7 * HOUR, source_flag: 'يدوي' })
    const deviceAfter = await ownerPool().query<{ source_flag: string; payable_seconds: number; version: number }>(
      'SELECT source_flag, payable_seconds, version FROM attendance_record WHERE id = $1', [device.id],
    )
    expect(deviceAfter.rows).toEqual(deviceBefore.rows)
    // R11: NO ADJUSTMENT KIND ANYWHERE IN THE TRAIL. The import used to write an
    // `attendance_adjustment` with `kind: 'correction'` (asserted EMPTY above) and stamped
    // `kind: 'correction'` into the audit `after`. Now the arm is a segment change, so every
    // `update` audit on the record — WS-D1's segment audit AND the payable one it triggers —
    // carries no adjustment kind. Asserting over ALL of them, rather than the newest, is what
    // makes this a claim about the arm instead of a claim about write ordering.
    const updateAudits = await ownerPool().query<{ after: Record<string, unknown> }>(
      `SELECT after FROM audit_event WHERE entity_type = 'attendance_record'
        AND entity_id = $1 AND action = 'update'`,
      [manualUpdate.id],
    )
    expect(updateAudits.rows.length).toBeGreaterThan(0)
    for (const audit of updateAudits.rows) expect(audit.after).not.toHaveProperty('kind')
    expect(
      updateAudits.rows.some((audit) => Array.isArray(audit.after.superseded_segments)),
    ).toBe(true)
  })

  it('reads XLSX Excel serial dates and time fractions', async () => {
    await seedPayrollRuleLayer()
    const person = await seedPersonFixture({ n: 571, nameAr: 'موظف ملف Excel' })
    const contract = await seedContractFixture({ n: 571, personId: person.id })
    await seedRosterCoverFixture({ contractIds: [contract.id], period: '2026-08', hours: 8 })
    const reasonCodeId = await seedReasonCode({ domain: 'attendance_correction', code: 'MA5_XLSX' })
    const serialDate = Math.floor(Date.UTC(2026, 7, 20) / 86_400_000) + 25_569
    const workbook = XLSX.utils.book_new()
    const sheet = XLSX.utils.aoa_to_sheet([
      ['الرقم الوظيفي', 'التاريخ', 'دخول', 'خروج'],
      [person.masterJobNumber, serialDate, 8 / 24, 16 / 24],
    ])
    XLSX.utils.book_append_sheet(workbook, sheet, 'الدوام')
    const bytes = XLSX.write(workbook, { type: 'buffer', bookType: 'xlsx' }) as Buffer
    const { agent } = await app.asStaff()
    const uploaded = await agent.post('/api/attendance/timesheet-imports')
      .field('default_reason_code_id', reasonCodeId)
      .attach('file', bytes, {
        filename: 'كشف-Excel.xlsx',
        contentType: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
      })
    expect(uploaded.status, uploaded.text).toBe(201)
    const importId = (uploaded.body as { id: string }).id
    const mapping = { 'الرقم الوظيفي': 'employee_number', التاريخ: 'date', دخول: 'in', خروج: 'out' }
    const preview = await agent.put(`/api/attendance/timesheet-imports/${importId}/preview`).send({ mapping })
    expect(preview.status, preview.text).toBe(200)
    expect(preview.body.rows[0]).toMatchObject({
      entry_date: '2026-08-20',
      proposed: { in_at: '08:00', out_at: '16:00', seconds: 8 * HOUR },
      verdict: 'create',
    })
  })

  it('returns out_of_scope for a site-scoped row and hides every by-id route from another legal entity', async () => {
    const person = await seedPersonFixture({ n: 581, nameAr: 'موظف موقع آخر' })
    const inScopeOrg = await seedOrgFixture({ n: 6 })
    const inScopeLookups = await seedLookupsFixture({ commercialContractId: inScopeOrg.commercialContractId })
    const visibleContract = await seedContractFixture({
      n: 581,
      personId: person.id,
      siteId: inScopeOrg.siteId,
      departmentId: inScopeOrg.openDepartmentId,
      jobTitleId: inScopeLookups.jobTitleIds[0],
      effectiveFrom: '2026-09-01',
    })
    const hiddenOrg = await seedOrgFixture({ n: 7 })
    const hiddenLookups = await seedLookupsFixture({ commercialContractId: hiddenOrg.commercialContractId })
    await seedContractFixture({
      n: 582,
      personId: person.id,
      siteId: hiddenOrg.siteId,
      departmentId: hiddenOrg.openDepartmentId,
      jobTitleId: hiddenLookups.jobTitleIds[0],
      effectiveFrom: '2026-08-01',
      effectiveTo: '2026-09-01',
    })
    const reasonCodeId = await seedReasonCode({ domain: 'attendance_correction', code: 'MA5_SCOPE' })
    const { agent: siteAgent, userAccountId } = await app.asStaff()
    await ownerPool().query('DELETE FROM data_scope WHERE user_account_id = $1', [userAccountId])
    await ownerPool().query(
      `INSERT INTO data_scope (id, user_account_id, scope_kind, scope_ref, granted_by, valid_from)
       VALUES ($1, $2, 'site', $3, 'fixture', DATE '2020-01-01')`,
      [ulid(), userAccountId, visibleContract.siteId],
    )
    const csv = `الرقم الوظيفي,التاريخ,دخول,خروج\n${person.masterJobNumber},2026-08-20,08:00,16:00`
    const uploaded = await siteAgent.post('/api/attendance/timesheet-imports')
      .field('default_reason_code_id', reasonCodeId)
      .attach('file', Buffer.from(csv), { filename: 'نطاق.csv', contentType: 'text/csv' })
    expect(uploaded.status, uploaded.text).toBe(201)
    const importId = (uploaded.body as { id: string }).id
    const mapping = { 'الرقم الوظيفي': 'employee_number', التاريخ: 'date', دخول: 'in', خروج: 'out' }
    const preview = await siteAgent.put(`/api/attendance/timesheet-imports/${importId}/preview`).send({ mapping })
    expect(preview.status, preview.text).toBe(200)
    expect(preview.body.rows[0].error_codes).toContain('out_of_scope')

    const second = await seedSecondLegalEntity()
    try {
      const { agent: otherEntity } = await app.asStaffOf(second.id)
      expect((await otherEntity.get(`/api/attendance/timesheet-imports/${importId}`)).status).toBe(404)
      expect((await otherEntity.put(`/api/attendance/timesheet-imports/${importId}/preview`).send({ mapping })).status).toBe(404)
      expect((await otherEntity.post(`/api/attendance/timesheet-imports/${importId}/confirm`).send({})).status).toBe(404)
    } finally {
      await second.cleanup()
    }
  })

  it('rejects changed manual rows when the caller lacks attendance.adjustment.create', async () => {
    const person = await seedPersonFixture({ n: 591 })
    const contract = await seedContractFixture({ n: 591, personId: person.id })
    if (!contract.departmentId) throw new Error('permission fixture needs a department')
    await seedRosterCoverFixture({ contractIds: [contract.id], period: '2026-08', hours: 8 })
    const existing = await seedAttendanceRecordFixture({
      employmentContractId: contract.id,
      departmentId: contract.departmentId,
      entryDate: DATE,
      sourceFlag: 'يدوي',
      deviceSeconds: 5 * HOUR,
      payableSeconds: 5 * HOUR,
    })
    const reasonCodeId = await seedReasonCode({ domain: 'attendance_correction', code: 'MA5_NO_ADJUST' })
    const { agent } = await app.asStaffWith(['attendance.attendance_record.manage'])
    // Clocks, not a total: under R11 an `adjust_permission` refusal is only reachable for a row
    // that states a segment, because a row that states a total cannot be stated at all. The day
    // under the file is a legacy 5 h `times_unknown` totals row, so 08:00–15:00 over it is the
    // conversion — and converting a day that already exists is the act that needs
    // `attendance.adjustment.create`, the same permission `PUT /attendance/{id}/segments` asks for.
    const csv = `الرقم الوظيفي,التاريخ,دخول,خروج\n${person.masterJobNumber},${DATE},08:00,15:00`
    const uploaded = await agent.post('/api/attendance/timesheet-imports')
      .field('default_reason_code_id', reasonCodeId)
      .attach('file', Buffer.from(csv), { filename: 'صلاحية.csv', contentType: 'text/csv' })
    expect(uploaded.status, uploaded.text).toBe(201)
    const importId = (uploaded.body as { id: string }).id
    const mapping = { 'الرقم الوظيفي': 'employee_number', التاريخ: 'date', دخول: 'in', خروج: 'out' }
    const preview = await agent.put(`/api/attendance/timesheet-imports/${importId}/preview`).send({ mapping })
    expect(preview.status, preview.text).toBe(200)
    expect(preview.body.rows[0]).toMatchObject({ verdict: 'reject', error_codes: ['adjust_permission'] })
    const result = await agent.post(`/api/attendance/timesheet-imports/${importId}/confirm`).send({})
    expect(result.status, result.text).toBe(200)
    expect(result.body.counts).toMatchObject({ updated: 0, rejected: 1 })
    const unchanged = await ownerPool().query<{ payable_seconds: number; version: number }>(
      'SELECT payable_seconds, version FROM attendance_record WHERE id = $1', [existing.id],
    )
    expect(unchanged.rows[0]).toMatchObject({ payable_seconds: 5 * HOUR, version: 1 })
  })

  it('refuses an hours-only file AT THE MAPPING, naming the fix in Arabic', async () => {
    await seedPayrollRuleLayer()
    const person = await seedPersonFixture({ n: 601, nameAr: 'موظف ملف ساعات' })
    const contract = await seedContractFixture({ n: 601, personId: person.id })
    await seedRosterCoverFixture({ contractIds: [contract.id], period: '2026-08', hours: 8 })
    const reasonCodeId = await seedReasonCode({ domain: 'attendance_correction', code: 'MA5_HOURS_ONLY' })
    const { agent } = await app.asStaff()
    // A REAL-WORLD EXPORT: employee, date, hours. No clocks at all.
    const csv = ['رقم الموظف,التاريخ,ساعات', `${person.masterJobNumber},${DATE},8`].join('\n')
    const uploaded = await agent.post('/api/attendance/timesheet-imports')
      .field('default_reason_code_id', reasonCodeId)
      .attach('file', Buffer.from(csv), { filename: 'ساعات-فقط.csv', contentType: 'text/csv' })
    expect(uploaded.status, uploaded.text).toBe(201)
    const importId = (uploaded.body as { id: string }).id

    // The refusal is at the MAPPING, before any row is judged, and it is the whole point of D6
    // («the future timesheet import does not accept hours-only attendance»): an hour total cannot
    // say WHEN anybody was there, and a total accepted here becomes a record whose times are a
    // fiction — the thing R4 bans. Accepting it as zeroes would be worse than refusing it.
    const preview = await agent.put(`/api/attendance/timesheet-imports/${importId}/preview`)
      .send({ mapping: { 'رقم الموظف': 'employee_number', التاريخ: 'date' } })
    expect(preview.status, preview.text).toBe(422)
    expect(preview.body.code).toBe('ImportPreviewInvalid')
    expect(preview.body.message_ar).toBe('عمود الساعات لم يعد مقبولًا — أرسل وقت الدخول ووقت الخروج لكل صف')

    // Naming `hours` ANYWAY is refused at the SCHEMA, before the service's own gate runs: the
    // field is no longer in `TIMESHEET_IMPORT_FIELDS`, so a client that has not re-read the list
    // is turned away rather than having its column honoured as something else. The generic
    // validation message is deliberate — the Arabic that names the fix belongs to the gate below,
    // which is reached when the operator maps a real file that simply has no clocks.
    const named = await agent.put(`/api/attendance/timesheet-imports/${importId}/preview`)
      .send({ mapping: { 'رقم الموظف': 'employee_number', التاريخ: 'date', ساعات: 'hours' } })
    expect(named.status).toBe(422)
    expect(named.body.code).toBe('ValidationFailed')

    // NOTHING WAS WRITTEN. A refused mapping is not a preview that a confirm can act on.
    const written = await ownerPool().query<{ count: number }>(
      'SELECT count(*)::int AS count FROM attendance_record WHERE person_id = $1', [person.id],
    )
    expect(written.rows[0]?.count).toBe(0)
  })

  it('reads a 24 h day from `ends_next_day` and from `out_date`, and refuses the same pair twice', async () => {
    await seedPayrollRuleLayer()
    const person = await seedPersonFixture({ n: 602, nameAr: 'موظف يوم ٢٤ ساعة' })
    const contract = await seedContractFixture({ n: 602, personId: person.id })
    // NO ROSTER COVER FOR THIS PERSON, AND THAT IS THE POINT. A 24 h coverage day is by
    // definition longer than any rostered shift (`seedRosterCoverFixture` will only name 8, 12
    // or 16 h), and R11's question here is whether the FILE can state a full day at all — not
    // whether a full day fits a roster. The other rows in this spec carry their own cover.
    const reasonCodeId = await seedReasonCode({ domain: 'attendance_correction', code: 'MA5_24H' })
    const { agent } = await app.asStaff()
    // THE TWO SPELLINGS OF ONE FACT. `ends_next_day` is R1's flag; `out_date` is the export shape
    // that carries the same crossing in its own date column. Both must produce the SAME 86 400 s
    // segment on the IN's date — that they agree is the test.
    const csv = [
      'رقم الموظف,التاريخ,دخول,خروج,تاريخ الخروج,ينتهي في اليوم التالي',
      `${person.masterJobNumber},2026-08-20,06:00,06:00,,1`,
      `${person.masterJobNumber},2026-08-21,06:00,06:00,2026-08-22,`,
    ].join('\n')
    const uploaded = await agent.post('/api/attendance/timesheet-imports')
      .field('default_reason_code_id', reasonCodeId)
      .attach('file', Buffer.from(csv), { filename: '٢٤-ساعة.csv', contentType: 'text/csv' })
    expect(uploaded.status, uploaded.text).toBe(201)
    const importId = (uploaded.body as { id: string }).id
    const mapping = {
      'رقم الموظف': 'employee_number',
      التاريخ: 'date',
      دخول: 'in',
      خروج: 'out',
      'تاريخ الخروج': 'out_date',
      'ينتهي في اليوم التالي': 'ends_next_day',
    }
    const preview = await agent.put(`/api/attendance/timesheet-imports/${importId}/preview`).send({ mapping })
    expect(preview.status, preview.text).toBe(200)
    expect(preview.body.rows).toEqual([
      expect.objectContaining({ row_no: 2, verdict: 'create', proposed: { in_at: '06:00', out_at: '06:00', seconds: 24 * HOUR } }),
      expect.objectContaining({ row_no: 3, verdict: 'create', proposed: { in_at: '06:00', out_at: '06:00', seconds: 24 * HOUR } }),
    ])
    const confirmed = await agent.post(`/api/attendance/timesheet-imports/${importId}/confirm`).send({})
    expect(confirmed.status, confirmed.text).toBe(200)
    expect(confirmed.body.counts).toMatchObject({ created: 2, rejected: 0, failed: 0 })

    const segments = await ownerPool().query<{ in_at: Date; out_at: Date; duration_seconds: number; entry_date: string }>(
      `SELECT in_at, out_at, duration_seconds, to_char(entry_date, 'YYYY-MM-DD') AS entry_date
         FROM punch_pair WHERE employment_contract_id = $1 AND superseded_by_pair_id IS NULL
     ORDER BY in_at`,
      [contract.id],
    )
    expect(segments.rows).toHaveLength(2)
    for (const segment of segments.rows) {
      // R1: «the only spelling of a 24 h segment is equal clocks plus the day offset», and the
      // result is 86 400 s ON THE IN'S DATE — never split across two days.
      expect(segment.duration_seconds).toBe(24 * HOUR)
    }
    // `toISOString()` would say the OUT is on the SAME date as the IN (06:00+03:00 is 03:00 UTC),
    // so every date here is read in the wall clock the record is filed in.
    expect(ammanDate(segments.rows[0]!.in_at)).toBe('2026-08-20')
    expect(ammanDate(segments.rows[0]!.out_at)).toBe('2026-08-21')
    expect(ammanDate(segments.rows[1]!.in_at)).toBe('2026-08-21')
    expect(ammanDate(segments.rows[1]!.out_at)).toBe('2026-08-22')

    // THE DUPLICATE KEY IS `(employee, date, in)`. The same IN clock twice on one day is one
    // segment typed twice, and the copy is refused rather than silently dropped — keeping one of
    // them would leave the supervisor believing two things were imported.
    const dupe = await seedPersonFixture({ n: 603, nameAr: 'موظف صف مكرر' })
    const dupeContract = await seedContractFixture({ n: 603, personId: dupe.id })
    await seedRosterCoverFixture({ contractIds: [dupeContract.id], period: '2026-08', hours: 8 })
    const dupeReason = await seedReasonCode({ domain: 'attendance_correction', code: 'MA5_DUPE_KEY' })
    const dupeCsv = [
      'رقم الموظف,التاريخ,دخول,خروج',
      `${dupe.masterJobNumber},2026-08-20,08:00,12:00`,
      `${dupe.masterJobNumber},2026-08-20,08:00,16:00`,
    ].join('\n')
    const dupeUpload = await agent.post('/api/attendance/timesheet-imports')
      .field('default_reason_code_id', dupeReason)
      .attach('file', Buffer.from(dupeCsv), { filename: 'مكرر.csv', contentType: 'text/csv' })
    expect(dupeUpload.status, dupeUpload.text).toBe(201)
    const dupeId = (dupeUpload.body as { id: string }).id
    const dupePreview = await agent.put(`/api/attendance/timesheet-imports/${dupeId}/preview`)
      .send({ mapping: { 'رقم الموظف': 'employee_number', التاريخ: 'date', دخول: 'in', خروج: 'out' } })
    expect(dupePreview.status, dupePreview.text).toBe(200)
    for (const row of dupePreview.body.rows) {
      expect(row, 'the same IN clock on the same employee-day is a copy').toMatchObject({
        verdict: 'reject',
        error_codes: expect.arrayContaining(['duplicate_row']),
      })
    }
    const dupeConfirm = await agent.post(`/api/attendance/timesheet-imports/${dupeId}/confirm`).send({})
    expect(dupeConfirm.status, dupeConfirm.text).toBe(200)
    expect(dupeConfirm.body.counts).toMatchObject({ created: 0, rejected: 2 })
    expect(
      await ownerPool().query('SELECT id FROM attendance_record WHERE person_id = $1', [dupe.id]),
    ).toHaveProperty('rows', [])
  })
})
