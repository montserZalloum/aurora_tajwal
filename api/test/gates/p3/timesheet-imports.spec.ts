import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import * as XLSX from 'xlsx'
import { ulid } from 'ulid'
import { seedContractFixture, seedLookupsFixture, seedOrgFixture, seedPersonFixture } from '../../fixtures/p1/index.js'
import { seedRosterCoverFixture } from '../../fixtures/p2/index.js'
import { seedReasonCode } from '../../fixtures/p0/index.js'
import { seedAttendanceRecordFixture } from '../../fixtures/p3/index.js'
import { seedAccountingPeriodFixture, seedPayrollRuleLayer } from '../../fixtures/p5/index.js'
import { ownerPool } from '../../setup.js'
import { createTestApp, seedSecondLegalEntity, type TestApp } from '../../support/app.js'

const DATE = '2026-08-20'
const HOUR = 3_600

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
      'رقم الموظف,التاريخ,دخول,خروج,ساعات',
      `${person.masterJobNumber},${DATE},08:00,16:00,`,
      `${person.masterJobNumber},2026-08-21,,,7.5`,
      `${masterNumberPerson.masterJobNumber},2026-08-22,09:00,17:00,`,
    ].join('\n')
    const uploaded = await agent
      .post('/api/attendance/timesheet-imports')
      .field('default_reason_code_id', reasonCodeId)
      .attach('file', Buffer.from(csv), { filename: 'كشف-دوام.csv', contentType: 'text/csv' })

    expect(uploaded.status, uploaded.text).toBe(201)
    const importId = (uploaded.body as { id?: string }).id
    expect(importId).toBeTruthy()
    if (!importId) throw new Error('timesheet upload response omitted id')

    const mapping = {
      'رقم الموظف': 'employee_number',
      التاريخ: 'date',
      دخول: 'in',
      خروج: 'out',
      ساعات: 'hours',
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
      times_unknown: boolean
    }>(
      `SELECT id, source_flag, payable_seconds, times_unknown
         FROM attendance_record WHERE person_id = $1 ORDER BY entry_date`,
      [person.id],
    )
    expect(writes.rows).toHaveLength(2)
    expect(writes.rows[0]).toMatchObject({ source_flag: 'يدوي', payable_seconds: 8 * HOUR, times_unknown: false })
    expect(writes.rows[1]).toMatchObject({ source_flag: 'يدوي', payable_seconds: 7.5 * HOUR, times_unknown: true })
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
    const csv = `رقم الموظف,التاريخ,دخول,خروج,ساعات\n${person.masterJobNumber},${DATE},08:00,16:00,`
    const mapping = { 'رقم الموظف': 'employee_number', التاريخ: 'date', دخول: 'in', خروج: 'out', ساعات: 'hours' }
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

  it('mixes all MA-5 row decisions, writes only creates and corrections, and keeps device evidence unchanged', async () => {
    const person = await seedPersonFixture({ n: 561, nameAr: 'موظف حالات الاستيراد' })
    const contract = await seedContractFixture({ n: 561, personId: person.id })
    if (!contract.departmentId) throw new Error('timesheet fixture needs a department')
    await seedRosterCoverFixture({ contractIds: [contract.id], period: '2026-08', hours: 8 })
    const reasonCodeId = await seedReasonCode({ domain: 'attendance_correction', code: 'MA5_MATRIX' })
    const retiredReasonId = await seedReasonCode({ domain: 'attendance_correction', code: 'MA5_RETIRED' })
    await ownerPool().query('UPDATE reason_code SET retired_at = now() WHERE id = $1', [retiredReasonId])

    const manualUpdate = await seedAttendanceRecordFixture({
      employmentContractId: contract.id,
      departmentId: contract.departmentId,
      entryDate: '2026-08-23',
      sourceFlag: 'يدوي',
      deviceSeconds: 5 * HOUR,
      payableSeconds: 5 * HOUR,
      timesUnknown: true,
    })
    await seedAttendanceRecordFixture({
      employmentContractId: contract.id,
      departmentId: contract.departmentId,
      entryDate: '2026-08-25',
      sourceFlag: 'يدوي',
      deviceSeconds: 6 * HOUR,
      payableSeconds: 6 * HOUR,
      timesUnknown: true,
    })
    const device = await seedAttendanceRecordFixture({
      employmentContractId: contract.id,
      departmentId: contract.departmentId,
      entryDate: '2026-08-24',
      sourceFlag: 'آلي',
      deviceSeconds: 4 * HOUR,
      payableSeconds: 4 * HOUR,
      timesUnknown: true,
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
      manualInAt: `${DATE}T08:00:00+03:00`,
      manualOutAt: `${DATE}T16:00:00+03:00`,
      deviceSeconds: 8 * HOUR,
      payableSeconds: 0,
    })
    void overlapRecord

    const { agent } = await app.asStaff()
    const lines = [
      'الرقم الوظيفي,التاريخ,دخول,خروج,ساعات,السبب',
      `${person.masterJobNumber},2026-08-20,08:00,16:00,,`,
      `${person.masterJobNumber},2026-08-21,,,7.5,`,
      `UNKN-561,2026-08-20,08:00,16:00,,`,
      `${multiPerson.masterJobNumber},2026-08-20,08:00,16:00,,`,
      `${outsidePerson.masterJobNumber},2026-08-20,08:00,16:00,,`,
      `${closedPerson.masterJobNumber},2026-08-20,08:00,16:00,,`,
      `${person.masterJobNumber},2026-08-24,,,7,`,
      `${person.masterJobNumber},2026-08-23,,,7,`,
      `${person.masterJobNumber},2026-08-25,,,6,`,
      `${person.masterJobNumber},2026-08-26,08:00,12:00,,`,
      `${person.masterJobNumber},2026-08-26,13:00,17:00,,`,
      `${person.masterJobNumber},2026-08-27,26:00,16:00,,`,
      `${overlapPerson.masterJobNumber},2026-08-20,10:00,17:00,,`,
      `${person.masterJobNumber},2026-08-28,,,25:00,`,
      `${person.masterJobNumber},2026-08-29,,,7,MA5_RETIRED`,
    ]
    const uploaded = await agent.post('/api/attendance/timesheet-imports')
      .field('default_reason_code_id', reasonCodeId)
      .attach('file', Buffer.from(lines.join('\n')), { filename: 'حالات.csv', contentType: 'text/csv' })
    expect(uploaded.status, uploaded.text).toBe(201)
    const importId = (uploaded.body as { id: string }).id
    const mapping = { 'الرقم الوظيفي': 'employee_number', التاريخ: 'date', دخول: 'in', خروج: 'out', ساعات: 'hours', السبب: 'reason_code' }

    const countsBefore = await ownerPool().query<{ count: number }>(
      'SELECT count(*)::int AS count FROM attendance_record',
    )
    const preview = await agent.put(`/api/attendance/timesheet-imports/${importId}/preview`).send({ mapping })
    expect(preview.status, preview.text).toBe(200)
    const rows = (preview.body as { rows: Array<{ row_no: number; verdict: string; error_codes: string[] }> }).rows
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
    expect(decision(11)?.error_codes).toContain('duplicate_row')
    expect(decision(12)?.error_codes).toContain('duplicate_row')
    expect(decision(13)?.error_codes).toContain('invalid_time')
    expect(decision(14)?.error_codes).toContain('overlap')
    expect(decision(15)?.error_codes).toContain('invalid_hours')
    expect(decision(16)?.error_codes).toContain('reason_invalid')
    const countsAfterPreview = await ownerPool().query<{ count: number }>(
      'SELECT count(*)::int AS count FROM attendance_record',
    )
    expect(countsAfterPreview.rows[0]?.count).toBe(countsBefore.rows[0]?.count)

    const deviceBefore = await ownerPool().query<{ source_flag: string; payable_seconds: number; version: number }>(
      'SELECT source_flag, payable_seconds, version FROM attendance_record WHERE id = $1', [device.id],
    )
    const confirmed = await agent.post(`/api/attendance/timesheet-imports/${importId}/confirm`).send({})
    expect(confirmed.status, confirmed.text).toBe(200)
    expect(confirmed.body.counts).toEqual({ created: 2, updated: 1, unchanged: 1, rejected: 11, failed: 0 })
    expect(confirmed.body.rows).toHaveLength(15)

    const writes = await ownerPool().query<{ row_no: number; result_outcome: string; result_record_id: string | null }>(
      'SELECT row_no, result_outcome, result_record_id FROM timesheet_import_row WHERE import_id = $1 ORDER BY row_no',
      [importId],
    )
    expect(writes.rows.filter((row) => row.result_outcome === 'created').map((row) => row.row_no)).toEqual([2, 3])
    expect(writes.rows.filter((row) => row.result_outcome === 'updated').map((row) => row.row_no)).toEqual([9])
    expect(writes.rows.filter((row) => row.result_outcome === 'unchanged').map((row) => row.row_no)).toEqual([10])
    const correction = await ownerPool().query<{ kind: string; to_seconds: number }>(
      'SELECT kind, to_seconds FROM attendance_adjustment WHERE attendance_record_id = $1', [manualUpdate.id],
    )
    expect(correction.rows).toEqual([{ kind: 'correction', to_seconds: 7 * HOUR }])
    const deviceAfter = await ownerPool().query<{ source_flag: string; payable_seconds: number; version: number }>(
      'SELECT source_flag, payable_seconds, version FROM attendance_record WHERE id = $1', [device.id],
    )
    expect(deviceAfter.rows).toEqual(deviceBefore.rows)
    const updateAudit = await ownerPool().query<{ after: Record<string, unknown> }>(
      `SELECT after FROM audit_event WHERE entity_type = 'attendance_record'
        AND entity_id = $1 AND action = 'update' AND after->>'channel' = 'timesheet_import'
        ORDER BY at DESC LIMIT 1`, [manualUpdate.id],
    )
    expect(updateAudit.rows[0]?.after).toMatchObject({ channel: 'timesheet_import', import_id: importId, row_no: 9, kind: 'correction' })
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
      timesUnknown: true,
    })
    const reasonCodeId = await seedReasonCode({ domain: 'attendance_correction', code: 'MA5_NO_ADJUST' })
    const { agent } = await app.asStaffWith(['attendance.attendance_record.manage'])
    const csv = `الرقم الوظيفي,التاريخ,ساعات\n${person.masterJobNumber},${DATE},7`
    const uploaded = await agent.post('/api/attendance/timesheet-imports')
      .field('default_reason_code_id', reasonCodeId)
      .attach('file', Buffer.from(csv), { filename: 'صلاحية.csv', contentType: 'text/csv' })
    expect(uploaded.status, uploaded.text).toBe(201)
    const importId = (uploaded.body as { id: string }).id
    const mapping = { 'الرقم الوظيفي': 'employee_number', التاريخ: 'date', ساعات: 'hours' }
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
})
