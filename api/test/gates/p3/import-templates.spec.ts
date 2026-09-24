import type { CreateImportTemplateInput, ImportTemplateRow } from '@tajwal/contracts'
import type { Agent } from 'supertest'
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest'
import * as XLSX from 'xlsx'
import { seedContractFixture, seedIdentifierFixture, seedOrgFixture, seedPersonFixture } from '../../fixtures/p1/index.js'
import { seedRosterCoverFixture } from '../../fixtures/p2/index.js'
import { ensureDeviceFixture } from '../../fixtures/p3/index.js'
import { ownerPool } from '../../setup.js'
import { createTestApp, type TestApp } from '../../support/app.js'
import { parseCsvUpload } from '../../../src/operations/attendance/ingestion/csv-upload.parser.js'
import { parseBioTimeWorkbook } from '../../../src/operations/attendance/ingestion/biotime-export-xlsx.reader.js'
import { parseFiloXlsFile } from '../../../src/operations/attendance/ingestion/filo-xls.parser.js'
import { readTemplateFile } from '../../../src/operations/attendance/ingestion/import-template-reader.js'
import { createImportService } from '../../../src/operations/attendance/ingestion/import.service.js'

const DEVICE_SERIAL = 'TPL-DEVICE-01'
const ISO_INSTANT_Z = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{3}Z$/
const TEMPLATE_INPUT = {
  name: 'قالب بصمات تجريبي',
  file_type: 'csv' as const,
  delimiter: ';' as const,
  has_header: true,
  header_row: 1,
  date_format: 'dd/MM/yyyy' as const,
  time_format: 'HH:mm' as const,
  mappings: [
    { source_column: 'Badge', target_field: 'raw_badge' as const },
    { source_column: 'Date', target_field: 'punch_date' as const },
    { source_column: 'Clock', target_field: 'punch_time' as const },
    { source_column: 'State', target_field: 'punch_state' as const },
    { source_column: 'Employee No', target_field: 'employee_number' as const },
    { source_column: 'Department', target_field: 'department' as const },
  ],
  state_mapping: [
    { source_value: 'IN', target_state: 'check_in' as const },
    { source_value: 'OUT', target_state: 'check_out' as const },
  ],
}

const SYSTEM_TEMPLATE_SQL = `
  INSERT INTO attendance_import_template (id, name, is_system, legal_entity_id)
  VALUES
    ('att-system-biotime', 'BioTime export', true, NULL),
    ('att-system-filo', 'FILO export', true, NULL),
    ('att-system-biotime-csv', 'BioTime CSV', true, NULL)
  ON CONFLICT (id) DO NOTHING`

async function ensureSystemTemplates(): Promise<void> {
  await ownerPool().query(SYSTEM_TEMPLATE_SQL)
  await ownerPool().query(
    `INSERT INTO attendance_import_template_version
       (id, template_id, version_no, reader_mode, source_kind, file_type, delimiter,
        has_header, header_row, sheet_name, mappings, state_mapping)
     VALUES
       ('att-system-biotime-v1', 'att-system-biotime', 1, 'biotime', 'biotime_export', 'xlsx', NULL, false, 1, 'Transaction', '[]'::jsonb,
        '[{"source_value":"Check In","target_state":"check_in"},{"source_value":"Check Out","target_state":"check_out"}]'::jsonb),
       ('att-system-filo-v1', 'att-system-filo', 1, 'filo', 'filo_xls', 'xls', NULL, true, 1, 'First In Last Out', '[]'::jsonb,
        '[{"source_value":"Check In","target_state":"check_in"},{"source_value":"Check Out","target_state":"check_out"}]'::jsonb),
       ('att-system-biotime-csv-v1', 'att-system-biotime-csv', 1, 'biotime_csv', 'csv_upload', 'csv', ',', false, 1, NULL, '[]'::jsonb,
        '[{"source_value":"Check In","target_state":"check_in"},{"source_value":"Check Out","target_state":"check_out"}]'::jsonb)
     ON CONFLICT (id) DO NOTHING`,
  )
  await ownerPool().query(
    `UPDATE attendance_import_template
        SET current_version_id = CASE id
          WHEN 'att-system-biotime' THEN 'att-system-biotime-v1'
          WHEN 'att-system-filo' THEN 'att-system-filo-v1'
          WHEN 'att-system-biotime-csv' THEN 'att-system-biotime-csv-v1'
        END
      WHERE id IN ('att-system-biotime', 'att-system-filo', 'att-system-biotime-csv')`,
  )
}

async function countRows(table: string): Promise<number> {
  const { rows } = await ownerPool().query<{ count: string }>(`SELECT count(*)::text AS count FROM ${table}`)
  return Number(rows[0]?.count ?? 0)
}

function genericFile(): Buffer {
  return Buffer.from([
    'Badge;Date;Clock;State;Employee No;Department',
    'KNOWN-BADGE;02/01/2026;08:00;IN;EMP-17;Operations',
    'UNKNOWN-BADGE;02/01/2026;17:00;OUT;EMP-18;Operations',
  ].join('\n') + '\n')
}

async function createTemplate(agent: Agent, input: CreateImportTemplateInput = TEMPLATE_INPUT): Promise<ImportTemplateRow> {
  const response = await agent.post('/api/import-templates').send(input)
  expect(response.status, response.text).toBe(201)
  return response.body as ImportTemplateRow
}

describe('attendance import templates — Lane 1', () => {
  let app: TestApp
  let device: { id: string; serial: string }

  beforeAll(async () => {
    app = await createTestApp()
  })

  beforeEach(async () => {
    await ensureSystemTemplates()
    device = await ensureDeviceFixture(DEVICE_SERIAL, { name: 'Template device', connection: 'client_device' })
  })

  afterAll(async () => {
    await app?.close()
  })

  it('lists the three system templates, versions custom templates, archives them, and audits mutations', async () => {
    const { agent } = await app.asStaff()
    const listed = await agent.get('/api/import-templates')
    expect(listed.status, listed.text).toBe(200)
    expect(listed.body.rows.filter((row: ImportTemplateRow) => row.is_system)).toHaveLength(3)

    const created = await createTemplate(agent)
    expect(created.is_system).toBe(false)
    expect(created.current_version.version_no).toBe(1)
    expect(created.created_at).toMatch(ISO_INSTANT_Z)
    expect(created.updated_at).toMatch(ISO_INSTANT_Z)
    expect(created.current_version.created_at).toMatch(ISO_INSTANT_Z)
    const versionOne = created.current_version

    const updated = await agent.patch(`/api/import-templates/${created.id}`).send({ name: 'قالب بصمات v2' })
    expect(updated.status, updated.text).toBe(200)
    expect(updated.body.current_version.version_no).toBe(2)
    expect(updated.body.current_version.id).not.toBe(versionOne.id)
    const oldVersion = await ownerPool().query<{ version_no: number; name: string }>(
      `SELECT v.version_no, t.name FROM attendance_import_template_version v
         JOIN attendance_import_template t ON t.id = v.template_id WHERE v.id = $1`,
      [versionOne.id],
    )
    expect(oldVersion.rows[0]).toEqual({ version_no: 1, name: 'قالب بصمات v2' })

    const archived = await agent.post(`/api/import-templates/${created.id}/archive`).send({ reason: 'قالب قديم' })
    expect(archived.status, archived.text).toBe(201)
    const active = await agent.get('/api/import-templates')
    expect(active.body.rows.some((row: ImportTemplateRow) => row.id === created.id)).toBe(false)
    const all = await agent.get('/api/import-templates?include_archived=true')
    expect(all.body.rows.some((row: ImportTemplateRow) => row.id === created.id)).toBe(true)
    const archivedPreview = await agent
      .post('/api/import-previews')
      .field('template_id', created.id)
      .field('device_id', device.id)
      .attach('file', genericFile(), 'archived.csv')
    expect(archivedPreview.status).toBe(409)

    const systemPatch = await agent.patch('/api/import-templates/att-system-biotime').send({ name: 'كسر النظام' })
    expect(systemPatch.status).toBe(409)
    const systemArchive = await agent.post('/api/import-templates/att-system-biotime/archive').send({})
    expect(systemArchive.status).toBe(409)

    const audit = await ownerPool().query<{ action: string; entity_type: string }>(
      `SELECT action, entity_type FROM audit_event WHERE entity_type = 'attendance_import_template' ORDER BY at`,
    )
    expect(audit.rows.map((row) => row.action)).toEqual(expect.arrayContaining(['create', 'update', 'archive']))
    expect(audit.rows.every((row) => row.entity_type === 'attendance_import_template')).toBe(true)
  })

  it('downloads samples for all built-ins and a custom template, each readable by its reader', async () => {
    const { agent } = await app.asStaff()
    const custom = await createTemplate(agent)
    const list = await agent.get('/api/import-templates')
    const system = (list.body.rows as ImportTemplateRow[]).filter((row) => row.is_system)
    expect(system).toHaveLength(3)

    for (const template of system) {
      const response = await agent.get(`/api/import-templates/${template.id}/sample`).responseType('blob')
      expect(response.status, response.text).toBe(200)
      expect(response.headers['content-disposition']).toContain(`.${template.current_version.file_type}`)
      const bytes = Buffer.from(response.body as Buffer)
      if (template.current_version.reader_mode === 'biotime') {
        expect(parseBioTimeWorkbook(bytes).result.rows.length).toBeGreaterThan(0)
      } else if (template.current_version.reader_mode === 'filo') {
        expect(parseFiloXlsFile(bytes).result.rows.length).toBe(2)
      } else {
        expect(parseCsvUpload(bytes).result.rows.length).toBe(1)
      }
    }

    const customResponse = await agent.get(`/api/import-templates/${custom.id}/sample`).responseType('blob')
    expect(customResponse.status, customResponse.text).toBe(200)
    const customRead = readTemplateFile(custom.current_version, Buffer.from(customResponse.body as Buffer), 'attendance-template-sample.csv', device.serial)
    expect(customRead.parsed.result.rows).toHaveLength(1)
    expect(customRead.parsed.result.rows[0]?.raw_badge).toBe('EXAMPLE-BADGE')
  })

  it('previews the whole file without writing any attendance pipeline rows', async () => {
    const { agent } = await app.asStaff()
    const template = await createTemplate(agent)
    const before = await Promise.all([
      countRows('import_batch'),
      countRows('punch_event'),
      countRows('punch_pair'),
      countRows('review_queue_item'),
      countRows('unresolved_badge_sighting'),
      countRows('person_identifier'),
    ])
    const response = await agent
      .post('/api/import-previews')
      .field('template_id', template.id)
      .field('device_id', device.id)
      .attach('file', genericFile(), 'template.csv')
    expect(response.status, response.text).toBe(200)
    expect(response.body.status).toBe('ready')
    expect(response.body.summary).toMatchObject({ rows: 2, valid: 2, invalid: 0, can_confirm: true })
    expect(response.body.columns.find((column: { source_column: string }) => column.source_column === 'Employee No').unmapped).toBe(false)
    expect(response.body.preview_rows[0].mapped.device_serial).toBe(DEVICE_SERIAL)
    expect(response.body.duplicate_of_batch_id).toBeNull()
    const after = await Promise.all([
      countRows('import_batch'),
      countRows('punch_event'),
      countRows('punch_pair'),
      countRows('review_queue_item'),
      countRows('unresolved_badge_sighting'),
      countRows('person_identifier'),
    ])
    expect(after).toEqual(before)
  })

  it('reads combined date-times, XLSX/XLS sheets, positional columns, aliases, and device authority', async () => {
    const { agent } = await app.asStaff()
    const { rows: deviceRows } = await ownerPool().query<{ site_id: string }>(`SELECT site_id FROM device WHERE id = $1`, [device.id])
    const siteId = deviceRows[0]?.site_id
    if (!siteId) throw new Error('template fixture device has no site')

    const combined = await createTemplate(agent, {
      name: 'قالب تاريخ مركب',
      file_type: 'xls',
      has_header: true,
      header_row: 1,
      datetime_format: 'yyyy-MM-dd HH:mm',
      mappings: [
        { source_column: 'Badge', target_field: 'raw_badge' },
        { source_column: 'When', target_field: 'punch_datetime' },
        { source_column: 'State', target_field: 'punch_state' },
        { source_column: 'Serial', target_field: 'device_serial' },
      ],
      state_mapping: [{ source_value: 'check in', target_state: 'check_in' }],
    })
    const xlsWorkbook = XLSX.utils.book_new()
    XLSX.utils.book_append_sheet(xlsWorkbook, XLSX.utils.aoa_to_sheet([
      ['Badge', 'When', 'State', 'Serial'],
      ['COMBINED', '2026-01-02 08:00', '  CHECK IN ', DEVICE_SERIAL],
    ]), 'Attendance')
    const combinedPreview = await agent
      .post('/api/import-previews')
      .field('template_id', combined.id)
      .field('site_id', siteId)
      .attach('file', Buffer.from(XLSX.write(xlsWorkbook, { type: 'buffer', bookType: 'biff8' })), 'combined.xls')
    expect(combinedPreview.body.summary).toMatchObject({ valid: 1, invalid: 0, can_confirm: true })
    expect(combinedPreview.body.preview_rows[0].mapped.punched_at_local).toBe('2026-01-02T08:00:00')
    expect(combinedPreview.body.preview_rows[0].mapped.device_serial).toBe(DEVICE_SERIAL)

    const selectedDeviceWins = await agent
      .post('/api/import-previews')
      .field('template_id', combined.id)
      .field('device_id', device.id)
      .attach('file', Buffer.from(XLSX.write({
        SheetNames: ['Attendance'],
        Sheets: { Attendance: XLSX.utils.aoa_to_sheet([
          ['Badge', 'When', 'State', 'Serial'],
          ['SELECTED', '2026-01-02 08:00', 'CHECK IN', 'FILE-SERIAL'],
        ]) },
      }, { type: 'buffer', bookType: 'biff8' })), 'selected-device.xls')
    expect(selectedDeviceWins.body.preview_rows[0].mapped.device_serial).toBe(DEVICE_SERIAL)
    expect(selectedDeviceWins.body.preview_rows[0].mapped.site_id).toBe(siteId)
    expect(selectedDeviceWins.body.site_id).toBe(siteId)

    const xlsxTemplate = await createTemplate(agent, {
      ...TEMPLATE_INPUT,
      name: 'قالب ورقة اكسل',
      file_type: 'xlsx',
      delimiter: undefined,
      sheet_name: 'Attendance',
    })
    const xlsxWorkbook = XLSX.utils.book_new()
    XLSX.utils.book_append_sheet(xlsxWorkbook, XLSX.utils.aoa_to_sheet([
      ['Badge', 'Date', 'Clock', 'State', 'Employee No', 'Department'],
      ['XLSX-BADGE', '02/01/2026', '08:00', 'in', 'EMP-X', 'Ops'],
    ]), 'Attendance')
    const xlsxPreview = await agent
      .post('/api/import-previews')
      .field('template_id', xlsxTemplate.id)
      .field('device_id', device.id)
      .attach('file', Buffer.from(XLSX.write(xlsxWorkbook, { type: 'buffer', bookType: 'xlsx' })), 'mapped.xlsx')
    expect(xlsxPreview.body.summary).toMatchObject({ valid: 1, invalid: 0, can_confirm: true })

    const positional = await createTemplate(agent, {
      name: 'قالب بلا عناوين',
      file_type: 'csv',
      delimiter: ',',
      has_header: false,
      header_row: 1,
      date_format: 'dd/MM/yyyy',
      time_format: 'HH:mm',
      mappings: [
        { source_column: 'العمود 1', target_field: 'raw_badge' },
        { source_column: 'العمود 2', target_field: 'punch_date' },
        { source_column: 'العمود 3', target_field: 'punch_time' },
        { source_column: 'العمود 4', target_field: 'punch_state' },
      ],
      state_mapping: [{ source_value: 'in', target_state: 'check_in' }],
    })
    const positionalPreview = await agent
      .post('/api/import-previews')
      .field('template_id', positional.id)
      .field('device_id', device.id)
      .attach('file', Buffer.from('POSITIONAL,02/01/2026,08:00,IN\n'), 'positional.csv')
    expect(positionalPreview.body.summary).toMatchObject({ valid: 1, invalid: 0, can_confirm: true })
    expect(positionalPreview.body.preview_rows[0].source['العمود 1']).toBe('POSITIONAL')

    const usDate = await createTemplate(agent, {
      ...TEMPLATE_INPUT,
      name: 'قالب تاريخ أمريكي',
      date_format: 'MM/dd/yyyy',
    })
    const usDatePreview = await agent
      .post('/api/import-previews')
      .field('template_id', usDate.id)
      .field('device_id', device.id)
      .attach('file', Buffer.from('Badge;Date;Clock;State;Employee No;Department\nUS-DATE;01/02/2026;08:00;IN;EMP-US;Ops\n'), 'us-date.csv')
    expect(usDatePreview.body.preview_rows[0].mapped.punched_at_local).toBe('2026-01-02T08:00:00')
  })

  it('returns canonical Arabic validation errors for missing columns, bad rows, states, types, sheets, and built-in mismatches', async () => {
    const { agent } = await app.asStaff()
    const template = await createTemplate(agent)
    const missing = await agent
      .post('/api/import-previews')
      .field('template_id', template.id)
      .field('device_id', device.id)
      .attach('file', Buffer.from('Badge;Date\nB;02/01/2026\n'), 'missing.csv')
    expect(missing.status).toBe(200)
    expect(missing.body.summary.can_confirm).toBe(false)
    expect(missing.body.summary.errors.some((error: { code: string }) => error.code === 'required_column_missing')).toBe(true)
    expect(missing.body.summary.errors.some((error: { message_ar: string }) => error.message_ar.includes('عمود'))).toBe(true)

    const rows = ['Badge;Date;Clock;State;Employee No;Department']
    for (let row = 2; row <= 16; row += 1) rows.push(`B-${row};02/01/2026;08:00;IN;E-${row};Ops`)
    rows.push('B-17;31/02/2026;08:00;IN;E-17;Ops')
    const badDate = await agent
      .post('/api/import-previews')
      .field('template_id', template.id)
      .field('device_id', device.id)
      .attach('file', Buffer.from(rows.join('\n')), 'bad-date.csv')
    expect(badDate.body.summary.errors.some((error: { source_row_no?: number; message_ar: string }) => error.source_row_no === 17 && error.message_ar.includes('الصف 17'))).toBe(true)

    const badState = await agent
      .post('/api/import-previews')
      .field('template_id', template.id)
      .field('device_id', device.id)
      .attach('file', Buffer.from('Badge;Date;Clock;State;Employee No;Department\nB;02/01/2026;08:00;Check-In;E;Ops\n'), 'bad-state.csv')
    expect(badState.body.summary.errors[0].code).toBe('state_unknown')
    expect(badState.body.summary.errors[0].message_ar).toContain('غير معروفة')

    const wrongType = await agent
      .post('/api/import-previews')
      .field('template_id', template.id)
      .field('device_id', device.id)
      .attach('file', genericFile(), 'wrong.xlsx')
    expect(wrongType.body.summary.errors[0].code).toBe('file_type_mismatch')

    const workbook = XLSX.utils.book_new()
    XLSX.utils.book_append_sheet(workbook, XLSX.utils.aoa_to_sheet([['Badge']]), 'Other')
    const wrongSheetTemplate = await createTemplate(agent, { ...TEMPLATE_INPUT, name: 'قالب ورقة', file_type: 'xlsx', delimiter: undefined, sheet_name: 'Wanted', mappings: TEMPLATE_INPUT.mappings })
    const wrongSheet = await agent
      .post('/api/import-previews')
      .field('template_id', wrongSheetTemplate.id)
      .field('device_id', device.id)
      .attach('file', Buffer.from(XLSX.write(workbook, { type: 'buffer', bookType: 'xlsx' })), 'wrong-sheet.xlsx')
    expect(wrongSheet.body.summary.errors[0].code).toBe('sheet_not_found')

    const filo = await agent
      .post('/api/import-previews')
      .field('template_id', 'att-system-filo')
      .field('device_id', device.id)
      .attach('file', genericFile(), 'not-filo.xls')
    expect(filo.body.summary.errors[0].code).toBe('template_structure_mismatch')

    const biotime = await agent
      .post('/api/import-previews')
      .field('template_id', 'att-system-biotime')
      .field('device_id', device.id)
      .attach('file', genericFile(), 'not-biotime.xlsx')
    expect(biotime.body.summary.errors[0].code).toBe('template_structure_mismatch')
    expect(biotime.body.summary.errors[0].message_ar).toContain('الملف لا يطابق القالب المختار')
  })

  it('enforces the permission split: read-only can list/sample, manage can mutate, import.run can preview', async () => {
    const readOnly = await app.asStaffWith(['attendance.import_template.read'])
    const list = await readOnly.agent.get('/api/import-templates')
    expect(list.status).toBe(200)
    const sample = await readOnly.agent.get('/api/import-templates/att-system-biotime/sample').responseType('blob')
    expect(sample.status).toBe(200)
    const deniedCreate = await readOnly.agent.post('/api/import-templates').send(TEMPLATE_INPUT)
    expect(deniedCreate.status).toBe(403)

    const manage = await app.asStaffWith(['attendance.import_template.manage'])
    const created = await createTemplate(manage.agent, { ...TEMPLATE_INPUT, name: 'قالب صلاحية' })
    const deniedList = await manage.agent.get('/api/import-templates')
    expect(deniedList.status).toBe(403)
    const runOnly = await app.asStaffWith(['attendance.import.run'])
    const preview = await runOnly.agent
      .post('/api/import-previews')
      .field('template_id', created.id)
      .field('device_id', device.id)
      .attach('file', genericFile(), 'run.csv')
    expect(preview.status).toBe(200)
  })

  it('confirms once through the normal pipeline, pins the version, and quarantines an unknown badge', async () => {
    const org = await seedOrgFixture({ n: 44 })
    const person = await seedPersonFixture({ n: 44, nameAr: 'عامل قالب' })
    const contract = await seedContractFixture({ n: 44, personId: person.id, siteId: org.siteId, departmentId: org.openDepartmentId })
    await seedRosterCoverFixture({ contractIds: [contract.id], period: '2026-01', hours: 8 })
    const worldDevice = await ensureDeviceFixture(DEVICE_SERIAL, { siteId: org.siteId, connection: 'client_device' })
    await seedIdentifierFixture({ n: 44, personId: person.id, kind: 'client_badge', value: 'KNOWN-BADGE', scopeDeviceSerial: DEVICE_SERIAL, scopeSiteId: null })
    const { agent } = await app.asStaff()
    const template = await createTemplate(agent)
    const preview = await agent
      .post('/api/import-previews')
      .field('template_id', template.id)
      .field('device_id', worldDevice.id)
      .attach('file', genericFile(), 'confirm.csv')
    expect(preview.body.summary.can_confirm).toBe(true)
    expect(preview.body.created_at).toMatch(ISO_INSTANT_Z)
    expect(preview.body.expires_at).toMatch(ISO_INSTANT_Z)
    const confirmed = await agent.post(`/api/import-previews/${preview.body.id}/confirm`).send({ ignored_rows: [] })
    expect(confirmed.status, confirmed.text).toBe(200)
    expect(confirmed.body.result).toBe('accepted')
    expect(confirmed.body.batch.template_version_id).toBe(template.current_version.id)
    const batchId = confirmed.body.batch.id as string
    const { rows: batchPunches } = await ownerPool().query<{ raw_badge: string; data_source: string; foreign_evidence: Record<string, unknown> }>(
      `SELECT raw_badge, data_source, foreign_evidence FROM punch_event WHERE import_batch_id = $1 ORDER BY raw_badge`,
      [batchId],
    )
    expect(batchPunches).toHaveLength(2)
    expect(batchPunches[0]?.data_source).toBe('template')
    expect(batchPunches[0]?.foreign_evidence).toMatchObject({ employee_number: expect.any(String), department: 'Operations' })
    const { rows: resolved } = await ownerPool().query<{ count: string }>(
      `SELECT count(*)::text AS count FROM punch_event WHERE import_batch_id = $1 AND resolution_status = 'resolved'`,
      [batchId],
    )
    expect(Number(resolved[0]?.count ?? 0)).toBe(1)
    const { rows: sightings } = await ownerPool().query<{ raw_badge: string }>(
      `SELECT raw_badge FROM unresolved_badge_sighting WHERE raw_badge = 'UNKNOWN-BADGE' AND device_serial = $1`,
      [DEVICE_SERIAL],
    )
    expect(sightings).toHaveLength(1)

    const v2Mappings = TEMPLATE_INPUT.mappings.map((mapping) => mapping.target_field === 'raw_badge'
      ? { ...mapping, source_column: 'Badge column that v2 requires' }
      : mapping)
    const patchedTemplate = await agent.patch(`/api/import-templates/${template.id}`).send({
      name: 'قالب v2 بعد الاستيراد',
      mappings: v2Mappings,
    })
    expect(patchedTemplate.status).toBe(200)
    expect(patchedTemplate.body.current_version.version_no).toBe(2)
    expect(patchedTemplate.body.current_version.mappings.find((mapping: { target_field: string }) => mapping.target_field === 'raw_badge').source_column).toBe('Badge column that v2 requires')
    const rerun = await agent.post(`/api/imports/${batchId}/rerun`).send({ reason: 'اختبار إعادة التحليل المثبت', reparse: true })
    expect(rerun.status, rerun.text).toBe(200)
    expect(rerun.body.reparsed).toBe(true)
    expect(rerun.body.batch.template_version_id).toBe(template.current_version.id)
    expect(rerun.body.batch.row_count).toBe(confirmed.body.batch.row_count)
    expect(rerun.body.batch.status).not.toBe('failed')

    const second = await agent.post(`/api/import-previews/${preview.body.id}/confirm`).send({})
    expect(second.status).toBe(409)

    const duplicateTemplate = await createTemplate(agent, { ...TEMPLATE_INPUT, name: 'قالب نسخة التكرار' })
    const rerunPreview = await agent
      .post('/api/import-previews')
      .field('template_id', duplicateTemplate.id)
      .field('device_id', worldDevice.id)
      .attach('file', genericFile(), 'rerun.csv')
    const duplicate = await agent.post(`/api/import-previews/${rerunPreview.body.id}/confirm`).send({})
    expect(duplicate.status, duplicate.text).toBe(200)
    expect(duplicate.body.result).toBe('duplicate')
    expect(duplicate.body.batch.id).toBe(batchId)

    const expiredPreview = await agent
      .post('/api/import-previews')
      .field('template_id', template.id)
      .field('device_id', worldDevice.id)
      .attach('file', Buffer.from(genericFile()), 'expired.csv')
    await ownerPool().query(
      `UPDATE attendance_import_preview
          SET status = 'ready', created_at = now() - interval '2 days', expires_at = now() - interval '1 day'
        WHERE id = $1`,
      [expiredPreview.body.id],
    )
    const expired = await agent.post(`/api/import-previews/${expiredPreview.body.id}/confirm`).send({})
    expect(expired.status).toBe(410)
    expect(expired.body.message_ar).toContain('انتهت صلاحية المعاينة')
    const { rows: expiredRows } = await ownerPool().query<{ status: string }>(
      `SELECT status FROM attendance_import_preview WHERE id = $1`,
      [expiredPreview.body.id],
    )
    expect(expiredRows[0]?.status).toBe('expired')
  }, 120000)

  it('releases a claimed preview when confirm throws, returns Arabic 404s, and can retry after repair', async () => {
    const { agent } = await app.asStaff()
    const template = await createTemplate(agent, { ...TEMPLATE_INPUT, name: 'قالب تحرير المعاينة' })
    const preview = await agent
      .post('/api/import-previews')
      .field('template_id', template.id)
      .field('device_id', device.id)
      .attach('file', genericFile(), 'release.csv')
    expect(preview.status).toBe(200)

    await ownerPool().query(
      `UPDATE attendance_import_preview SET device_id = $2 WHERE id = $1`,
      [preview.body.id, 'removed-device-for-review-test'],
    )
    const failed = await agent.post(`/api/import-previews/${preview.body.id}/confirm`).send({})
    expect(failed.status).toBe(404)
    const { rows: releasedRows } = await ownerPool().query<{ status: string; confirmed_batch_id: string | null }>(
      `SELECT status, confirmed_batch_id FROM attendance_import_preview WHERE id = $1`,
      [preview.body.id],
    )
    expect(releasedRows[0]).toMatchObject({ status: 'ready', confirmed_batch_id: null })

    await ownerPool().query(
      `UPDATE attendance_import_preview SET device_id = $2 WHERE id = $1`,
      [preview.body.id, device.id],
    )
    const retried = await agent.post(`/api/import-previews/${preview.body.id}/confirm`).send({})
    expect(retried.status, retried.text).toBe(200)
    expect(retried.body.result).toBe('accepted')

    const missingPreview = await agent.post('/api/import-previews/no-such-preview/confirm').send({})
    expect(missingPreview.status).toBe(404)
    expect(missingPreview.body.code).toBe('ImportPreviewNotFound')
    expect(missingPreview.body.message_ar).toContain('معاينة الاستيراد غير موجودة')

    const { rows: deviceRows } = await ownerPool().query<{ legal_entity_id: string }>(
      `SELECT legal_entity_id FROM device WHERE id = $1`,
      [device.id],
    )
    const importService = createImportService({
      objects: {
        put: async ({ file }) => ({
          key: 'imports/test/missing-template-version',
          bucket: 'imports',
          sha256: 'missing-template-version',
          sizeBytes: file.bytes.byteLength,
          contentType: file.contentType,
        }),
        get: async () => ({ bytes: new Uint8Array(), contentType: 'text/csv' }),
      },
    })
    const missingVersionFile = Buffer.from(genericFile().toString().replace('KNOWN-BADGE', 'MISSING-VERSION-BADGE'))
    await expect(importService.upload(
      { source_kind: 'csv_upload', device_id: device.id },
      { bytes: new Uint8Array(missingVersionFile), contentType: 'text/csv', originalName: 'missing-version.csv' },
      { actorId: '01USER000000000000000HR01', actorRole: 'super_admin', realm: 'staff', requestId: '01REQ000000000000000MISSVER' },
      deviceRows[0]?.legal_entity_id ?? 'TAJWAL',
      'missing-template-version',
    )).rejects.toMatchObject({
      status: 404,
      code: 'ImportTemplateVersionNotFound',
      messageAr: 'إصدار قالب الاستيراد غير موجود',
    })
  }, 120000)
})
