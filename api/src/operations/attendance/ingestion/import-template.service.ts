import { createHash } from 'node:crypto'
import { ulid } from 'ulid'
import { DOMAIN_ERROR_CODES, DomainError } from '@tajwal/contracts'
import type {
  ArchiveImportTemplateInput,
  CreateImportPreviewInput,
  CreateImportTemplateInput,
  ImportPreviewRow,
  ImportTemplateSampleInspection,
  ImportResult,
  ImportTemplateListResponse,
  ImportTemplatePreviewError,
  ImportTemplatePreviewRow,
  ImportTemplatePreviewSummary,
  ImportTemplateRow,
  ImportTemplateVersionRow,
  InspectImportTemplateSampleInput,
  ListImportTemplatesQuery,
  UpdateImportTemplateInput,
} from '@tajwal/contracts'
import { createAuditWriter } from '../../../kernel/audit/index.js'
import type { ScopeContext } from '../../../kernel/iam/index.js'
import type { ObjectStore, UploadedFile } from '../../../kernel/identity/onboarding/index.js'
import { appPool } from '../../../platform/db/pool.js'
import { inTransaction, type Tx } from '../../../platform/db/tx.js'
import type { WriteContext } from '../../../platform/db/repository.js'
import { createLocalVolumeObjectStore } from '../../../platform/object-store/index.js'
import { createImportService, type ImportService } from './import.service.js'
import { generateTemplateSample, inspectTemplateSample, readTemplateFile, type TemplateReadResult } from './import-template-reader.js'
import { readTemplate, readTemplateVersion, readTemplates } from './import-template.repository.js'

type Queryable = { query: Tx['query'] }

type DeviceRow = { id: string; serial: string; site_id: string }

type PreviewDbRow = {
  id: string
  legal_entity_id: string
  template_id: string
  template_version_id: string
  source_file_key: string
  source_file_name: string
  checksum: string
  device_id: string | null
  site_id: string | null
  status: ImportPreviewRow['status']
  expires_at: Date
  created_by: string
  created_at: Date
  confirmed_batch_id: string | null
  duplicate_of_batch_id: string | null
  columns: unknown
  preview_rows: unknown
  summary: unknown
}

const PREVIEW_COLUMNS = `id, legal_entity_id, template_id, template_version_id,
  source_file_key, source_file_name, checksum, device_id, site_id, status,
  expires_at, created_by, created_at,
  confirmed_batch_id, duplicate_of_batch_id, columns, preview_rows, summary`

function asArray<T>(value: unknown): T[] {
  return Array.isArray(value) ? (value as T[]) : []
}

function asSummary(value: unknown): ImportTemplatePreviewSummary {
  const summary = value as Partial<ImportTemplatePreviewSummary> | null
  return {
    rows: summary?.rows ?? 0,
    valid: summary?.valid ?? 0,
    invalid: summary?.invalid ?? 0,
    missing_required_fields: summary?.missing_required_fields ?? 0,
    unknown_or_unmapped_columns: summary?.unknown_or_unmapped_columns ?? 0,
    parse_errors: summary?.parse_errors ?? 0,
    warnings: summary?.warnings ?? [],
    errors: summary?.errors ?? [],
    can_confirm: summary?.can_confirm ?? false,
  }
}

function mapPreview(row: PreviewDbRow): ImportPreviewRow {
  return {
    id: row.id,
    legal_entity_id: row.legal_entity_id,
    template_id: row.template_id,
    template_version_id: row.template_version_id,
    source_file_name: row.source_file_name,
    source_file_key: row.source_file_key,
    checksum: row.checksum,
    device_id: row.device_id,
    site_id: row.site_id,
    status: row.status,
    expires_at: row.expires_at.toISOString(),
    created_by: row.created_by,
    created_at: row.created_at.toISOString(),
    confirmed_batch_id: row.confirmed_batch_id,
    duplicate_of_batch_id: row.duplicate_of_batch_id,
    columns: asArray(row.columns),
    preview_rows: asArray(row.preview_rows),
    summary: asSummary(row.summary),
  }
}

function validationError(messageAr: string, messageEn: string, fields: Record<string, unknown>[] = []): DomainError {
  return new DomainError({
    code: DOMAIN_ERROR_CODES.ValidationFailed,
    status: 422,
    messageAr,
    messageEn,
    details: { fields },
  })
}

function templateImmutableError(): DomainError {
  return new DomainError({
    code: DOMAIN_ERROR_CODES.ImportTemplateImmutable,
    status: 409,
    messageAr: 'لا يمكن تعديل قالب النظام أو أرشفته',
    messageEn: 'system import templates cannot be updated or archived',
  })
}

function templateNotFoundError(id: string): DomainError {
  return new DomainError({
    code: DOMAIN_ERROR_CODES.ImportTemplateNotFound,
    status: 404,
    messageAr: 'قالب الاستيراد غير موجود',
    messageEn: `attendance import template ${id} does not exist`,
    details: { id },
  })
}

function templateVersionNotFoundError(id: string): DomainError {
  return new DomainError({
    code: DOMAIN_ERROR_CODES.ImportTemplateVersionNotFound,
    status: 404,
    messageAr: 'إصدار قالب الاستيراد غير موجود',
    messageEn: `attendance import template version ${id} does not exist`,
    details: { id },
  })
}

function previewNotFoundError(id: string): DomainError {
  return new DomainError({
    code: DOMAIN_ERROR_CODES.ImportPreviewNotFound,
    status: 404,
    messageAr: 'معاينة الاستيراد غير موجودة',
    messageEn: `attendance import preview ${id} does not exist`,
    details: { id },
  })
}

function archivedError(): DomainError {
  return new DomainError({
    code: DOMAIN_ERROR_CODES.ImportTemplateArchived,
    status: 409,
    messageAr: 'قالب الاستيراد مؤرشف ولا يمكن استخدامه',
    messageEn: 'the import template is archived and cannot be used',
  })
}

function previewClaimedError(): DomainError {
  return new DomainError({
    code: DOMAIN_ERROR_CODES.ImportPreviewClaimed,
    status: 409,
    messageAr: 'تم تأكيد المعاينة أو استخدامها من طلب آخر',
    messageEn: 'the preview has already been claimed by another confirmation request',
  })
}

function previewExpiredError(): DomainError {
  return new DomainError({
    code: DOMAIN_ERROR_CODES.ImportPreviewExpired,
    status: 410,
    messageAr: 'انتهت صلاحية المعاينة، أعد رفع الملف',
    messageEn: 'the preview expired; upload the file again',
  })
}

function previewInvalidError(): DomainError {
  return new DomainError({
    code: DOMAIN_ERROR_CODES.ImportPreviewInvalid,
    status: 409,
    messageAr: 'لا يمكن بدء الاستيراد لأن المعاينة تحتوي على أخطاء',
    messageEn: 'the preview contains validation errors and cannot be confirmed',
  })
}

function snapshot(row: ImportTemplateRow): Record<string, unknown> {
  return JSON.parse(JSON.stringify(row)) as Record<string, unknown>
}

function templateValidation(input: unknown): DomainError {
  return validationError('إعدادات قالب الاستيراد غير صحيحة', 'the import template configuration is invalid', [
    { path: 'template', code: 'invalid_template_configuration', input },
  ])
}

function requiredDeviceError(): DomainError {
  return validationError('يجب اختيار جهاز لهذا القالب', 'a device is required for this template', [
    { path: 'device_id', code: 'device_required', message_ar: 'الجهاز مطلوب', message_en: 'a device is required' },
  ])
}

async function readDevice(pool: Queryable, id: string, legalEntityId: string): Promise<DeviceRow | null> {
  const { rows } = await pool.query<DeviceRow>(
    `SELECT id, serial, site_id FROM device WHERE id = $1 AND legal_entity_id = $2`,
    [id, legalEntityId],
  )
  return rows[0] ?? null
}

async function siteExists(pool: Queryable, id: string, legalEntityId: string): Promise<boolean> {
  const { rows } = await pool.query<{ id: string }>(
    `SELECT id FROM site WHERE id = $1 AND legal_entity_id = $2`,
    [id, legalEntityId],
  )
  return rows.length > 0
}

function hasDeviceMapping(version: ImportTemplateVersionRow): boolean {
  // The dedicated BioTime CSV reader has a fixed `Serial Number` column even
  // though its system version is intentionally not expressed as a generic
  // mapping. Treat that reader's column as an implicit mapping so it keeps the
  // existing csv_upload device/site authority rules.
  return version.reader_mode === 'biotime_csv' || version.mappings.some((mapping) => mapping.target_field === 'device_serial')
}

async function deviceAuthority(
  pool: Queryable,
  version: ImportTemplateVersionRow,
  input: CreateImportPreviewInput,
  legalEntityId: string,
): Promise<DeviceRow | null> {
  const isDeviceScoped = version.reader_mode === 'biotime' || version.reader_mode === 'filo'
  if (isDeviceScoped && input.site_id !== undefined) {
    throw validationError('يأتي موقع استيراد هذا القالب من الجهاز وليس من الطلب', 'this template derives the site from the selected device', [
      { path: 'site_id', code: 'site_not_allowed', message_ar: 'لا يمكن تحديد الموقع مع هذا القالب', message_en: 'site_id is not allowed for this template' },
    ])
  }
  if ((isDeviceScoped || !hasDeviceMapping(version)) && input.device_id === undefined) {
    throw requiredDeviceError()
  }
  if (input.device_id !== undefined) {
    const device = await readDevice(pool, input.device_id, legalEntityId)
    if (!device) {
      throw new DomainError({
        code: DOMAIN_ERROR_CODES.ValidationFailed,
        status: 422,
        messageAr: 'الجهاز المحدد غير موجود ضمن الشركة',
        messageEn: 'the selected device does not exist in this legal entity',
        details: { fields: [{ path: 'device_id', code: 'device_not_found', message_ar: 'الجهاز غير موجود', message_en: 'device not found' }] },
      })
    }
    return device
  }
  if (input.site_id === undefined || !(await siteExists(pool, input.site_id, legalEntityId))) {
    throw new DomainError({
      code: DOMAIN_ERROR_CODES.ValidationFailed,
      status: 422,
      messageAr: 'الموقع المحدد غير موجود ضمن الشركة',
      messageEn: 'the selected site does not exist in this legal entity',
      details: { fields: [{ path: 'site_id', code: 'site_not_found', message_ar: 'الموقع غير موجود', message_en: 'site not found' }] },
    })
  }
  return null
}

function uniqueRowNumbers(errors: readonly ImportTemplatePreviewError[]): Set<number> {
  return new Set(errors.flatMap((error) => (error.source_row_no === undefined ? [] : [error.source_row_no])))
}

function makeSummary(read: TemplateReadResult, extraErrors: readonly ImportTemplatePreviewError[]): ImportTemplatePreviewSummary {
  const errors = [...read.errors, ...extraErrors]
  const invalidRows = uniqueRowNumbers(errors)
  const parsedRows = read.parsed.result.rows.length
  const structural = errors.some((error) => error.source_row_no === undefined)
  const invalid = structural ? Math.max(1, invalidRows.size) : invalidRows.size
  return {
    rows: parsedRows + invalid,
    valid: Math.max(0, parsedRows - (structural ? parsedRows : 0)),
    invalid,
    missing_required_fields: errors.filter((error) => error.code === 'required_column_missing' || error.code === 'required_value_missing' || error.code === 'device_required').length,
    unknown_or_unmapped_columns: read.columns.filter((column) => column.unmapped).length + errors.filter((error) => error.code === 'unknown_column').length,
    parse_errors: errors.length,
    warnings: read.parsed.result.warnings.map((warning) => warning.message_ar),
    errors,
    can_confirm: read.parsed.batch_error === null && errors.length === 0,
  }
}

function addErrorsToPreviewRows(rows: readonly ImportTemplatePreviewRow[], errors: readonly ImportTemplatePreviewError[]): ImportTemplatePreviewRow[] {
  return rows.map((row) => {
    const rowErrors = errors.filter((error) => error.source_row_no === row.source_row_no)
    return rowErrors.length === 0 ? row : { ...row, valid: false, errors: [...row.errors, ...rowErrors] }
  })
}

async function unknownSerialErrors(
  pool: Queryable,
  read: TemplateReadResult,
  device: DeviceRow | null,
  version: ImportTemplateVersionRow,
  legalEntityId: string,
): Promise<ImportTemplatePreviewError[]> {
  if (device || (version.reader_mode !== 'generic' && version.reader_mode !== 'biotime_csv') || !hasDeviceMapping(version)) return []
  const serials = [...new Set(read.parsed.result.rows.map((row) => row.device_serial).filter((serial) => serial !== ''))]
  if (serials.length === 0) return []
  const { rows } = await pool.query<{ serial: string }>(
    `SELECT serial FROM device WHERE legal_entity_id = $1 AND serial = ANY($2::text[])`,
    [legalEntityId, serials],
  )
  const known = new Set(rows.map((row) => row.serial))
  return read.parsed.result.rows
    .filter((row) => !known.has(row.device_serial))
    .map((row) => ({
      code: 'device_not_found' as const,
      message_ar: `الرقم التسلسلي للجهاز ${row.device_serial} غير معروف في الصف ${row.source_row_no ?? ''}`,
      message_en: `device serial '${row.device_serial}' is not registered on row ${row.source_row_no ?? ''}`,
      source_row_no: row.source_row_no ?? undefined,
      target_field: 'device_serial' as const,
    }))
}

export type ImportTemplateService = {
  list(ctx: ScopeContext, query: ListImportTemplatesQuery): Promise<ImportTemplateListResponse>
  get(id: string, legalEntityId: string): Promise<ImportTemplateRow>
  create(input: CreateImportTemplateInput, writeCtx: WriteContext, legalEntityId: string): Promise<ImportTemplateRow>
  update(id: string, input: UpdateImportTemplateInput, writeCtx: WriteContext, legalEntityId: string): Promise<ImportTemplateRow>
  archive(id: string, input: ArchiveImportTemplateInput, writeCtx: WriteContext, legalEntityId: string): Promise<ImportTemplateRow>
  sample(id: string, legalEntityId: string): Promise<{ bytes: Buffer; fileName: string; contentType: string }>
  inspectSample(input: InspectImportTemplateSampleInput, file: UploadedFile, legalEntityId: string): Promise<ImportTemplateSampleInspection>
  preview(input: CreateImportPreviewInput, file: UploadedFile, writeCtx: WriteContext, legalEntityId: string): Promise<ImportPreviewRow>
  confirm(id: string, writeCtx: WriteContext, legalEntityId: string): Promise<ImportResult>
}

export function createImportTemplateService(deps: { objects?: ObjectStore; imports?: ImportService } = {}): ImportTemplateService {
  const objects = deps.objects ?? createLocalVolumeObjectStore()
  const imports = deps.imports ?? createImportService({ objects })

  async function get(id: string, legalEntityId: string): Promise<ImportTemplateRow> {
    const row = await readTemplate(appPool(), id, legalEntityId, true)
    if (!row) throw templateNotFoundError(id)
    return row
  }

  async function list(_ctx: ScopeContext, query: ListImportTemplatesQuery): Promise<ImportTemplateListResponse> {
    const legalEntityId = _ctx.principal.legalEntityId
    const rows = await readTemplates(appPool(), legalEntityId, query.include_archived === true)
    return { rows, total_row_count: rows.length }
  }

  async function create(input: CreateImportTemplateInput, writeCtx: WriteContext, legalEntityId: string): Promise<ImportTemplateRow> {
    const parsed = input
    const id = ulid()
    const versionId = ulid()
    const currentVersion = {
      reader_mode: 'generic',
      source_kind: 'csv_upload',
      version_no: 1,
      ...parsed,
    } as const
    const template = await inTransaction(async (tx) => {
      const result = await tx.query(
        `INSERT INTO attendance_import_template
           (id, legal_entity_id, name, is_system, status, created_by, updated_by)
         VALUES ($1, $2, $3, false, 'active', $4, $4)
         RETURNING id`,
        [id, legalEntityId, parsed.name, writeCtx.actorId],
      )
      if (result.rowCount !== 1) throw new Error('attendance import template insert returned no row')
      await tx.query(
        `INSERT INTO attendance_import_template_version
           (id, template_id, version_no, reader_mode, source_kind, file_type, delimiter,
            has_header, header_row, sheet_name, sheet_index, date_format, time_format,
            datetime_format, mappings, state_mapping, created_by)
         VALUES ($1, $2, 1, 'generic', 'csv_upload', $3, $4, $5, $6, $7, $8, $9, $10,
                 $11, $12::jsonb, $13::jsonb, $14)`,
        [
          versionId,
          id,
          currentVersion.file_type,
          currentVersion.delimiter ?? null,
          currentVersion.has_header,
          currentVersion.header_row,
          currentVersion.sheet_name ?? null,
          currentVersion.sheet_index ?? null,
          currentVersion.date_format ?? null,
          currentVersion.time_format ?? null,
          currentVersion.datetime_format ?? null,
          JSON.stringify(currentVersion.mappings),
          JSON.stringify(currentVersion.state_mapping),
          writeCtx.actorId,
        ],
      )
      await tx.query(`UPDATE attendance_import_template SET current_version_id = $2 WHERE id = $1`, [id, versionId])
      const row = await readTemplate(tx, id, legalEntityId, true)
      if (!row) throw new Error('attendance import template insert could not be read back')
      await createAuditWriter().write({
        actorId: writeCtx.actorId,
        legalEntityId,
        actorRole: writeCtx.actorRole,
        realm: writeCtx.realm,
        entityType: 'attendance_import_template',
        entityId: id,
        action: 'create',
        before: null,
        after: snapshot(row),
        reason: writeCtx.reason ?? null,
        reasonCodeId: null,
        ip: writeCtx.ip ?? null,
        station: writeCtx.station ?? null,
        requestId: writeCtx.requestId,
      })
      return row
    })
    return template
  }

  async function update(id: string, input: UpdateImportTemplateInput, writeCtx: WriteContext, legalEntityId: string): Promise<ImportTemplateRow> {
    return inTransaction(async (tx) => {
      const before = await readTemplate(tx, id, legalEntityId, true)
      if (!before) throw templateNotFoundError(id)
      if (before.is_system) throw templateImmutableError()
      if (before.status === 'archived') throw archivedError()
      const current = before.current_version
      const fileType = input.file_type ?? current.file_type
      const delimiter = fileType === 'csv' ? (input.delimiter ?? (input.file_type && input.file_type !== current.file_type ? null : current.delimiter)) : null
      const sheetName = input.sheet_name !== undefined ? input.sheet_name : input.sheet_index !== undefined ? null : current.sheet_name
      const sheetIndex = input.sheet_index !== undefined ? input.sheet_index : input.sheet_name !== undefined ? null : current.sheet_index
      const mappings = input.mappings ?? current.mappings
      const usesCombinedDateTime = mappings.some((mapping) => mapping.target_field === 'punch_datetime')
      const merged = {
        name: input.name ?? before.name,
        file_type: fileType,
        delimiter,
        has_header: input.has_header ?? current.has_header,
        header_row: input.header_row ?? current.header_row,
        sheet_name: sheetName ?? undefined,
        sheet_index: sheetIndex ?? undefined,
        date_format: usesCombinedDateTime ? undefined : input.date_format ?? current.date_format ?? undefined,
        time_format: usesCombinedDateTime ? undefined : input.time_format ?? current.time_format ?? undefined,
        datetime_format: usesCombinedDateTime ? input.datetime_format ?? current.datetime_format ?? undefined : undefined,
        mappings,
        state_mapping: input.state_mapping ?? current.state_mapping,
      }
      const valid = (await import('@tajwal/contracts')).createImportTemplateSchema.safeParse(merged)
      if (!valid.success) throw templateValidation(valid.error.flatten())
      const versionId = ulid()
      const versionNo = current.version_no + 1
      await tx.query(
        `INSERT INTO attendance_import_template_version
           (id, template_id, version_no, reader_mode, source_kind, file_type, delimiter,
            has_header, header_row, sheet_name, sheet_index, date_format, time_format,
            datetime_format, mappings, state_mapping, created_by)
         VALUES ($1, $2, $3, 'generic', 'csv_upload', $4, $5, $6, $7, $8, $9, $10, $11,
                 $12, $13::jsonb, $14::jsonb, $15)`,
        [
          versionId,
          id,
          versionNo,
          valid.data.file_type,
          valid.data.delimiter ?? null,
          valid.data.has_header,
          valid.data.header_row,
          valid.data.sheet_name ?? null,
          valid.data.sheet_index ?? null,
          valid.data.date_format ?? null,
          valid.data.time_format ?? null,
          valid.data.datetime_format ?? null,
          JSON.stringify(valid.data.mappings),
          JSON.stringify(valid.data.state_mapping),
          writeCtx.actorId,
        ],
      )
      await tx.query(
        `UPDATE attendance_import_template
            SET name = $2, current_version_id = $3, updated_by = $4, updated_at = now()
          WHERE id = $1`,
        [id, valid.data.name, versionId, writeCtx.actorId],
      )
      const after = await readTemplate(tx, id, legalEntityId, true)
      if (!after) throw new Error('attendance import template update could not be read back')
      await createAuditWriter().write({
        actorId: writeCtx.actorId,
        legalEntityId,
        actorRole: writeCtx.actorRole,
        realm: writeCtx.realm,
        entityType: 'attendance_import_template',
        entityId: id,
        action: 'update',
        before: snapshot(before),
        after: snapshot(after),
        reason: writeCtx.reason ?? null,
        reasonCodeId: null,
        ip: writeCtx.ip ?? null,
        station: writeCtx.station ?? null,
        requestId: writeCtx.requestId,
      })
      return after
    })
  }

  async function archive(id: string, input: ArchiveImportTemplateInput, writeCtx: WriteContext, legalEntityId: string): Promise<ImportTemplateRow> {
    return inTransaction(async (tx) => {
      const before = await readTemplate(tx, id, legalEntityId, true)
      if (!before) throw templateNotFoundError(id)
      if (before.is_system) throw templateImmutableError()
      if (before.status === 'archived') return before
      await tx.query(
        `UPDATE attendance_import_template
            SET status = 'archived', archived_by = $2, archived_at = now(), archive_reason = $3,
                updated_by = $2, updated_at = now()
          WHERE id = $1`,
        [id, writeCtx.actorId, input.reason ?? null],
      )
      const after = await readTemplate(tx, id, legalEntityId, true)
      if (!after) throw new Error('attendance import template archive could not be read back')
      await createAuditWriter().write({
        actorId: writeCtx.actorId,
        legalEntityId,
        actorRole: writeCtx.actorRole,
        realm: writeCtx.realm,
        entityType: 'attendance_import_template',
        entityId: id,
        action: 'archive',
        before: snapshot(before),
        after: snapshot(after),
        reason: input.reason ?? writeCtx.reason ?? null,
        reasonCodeId: null,
        ip: writeCtx.ip ?? null,
        station: writeCtx.station ?? null,
        requestId: writeCtx.requestId,
      })
      return after
    })
  }

  async function sample(id: string, legalEntityId: string): Promise<{ bytes: Buffer; fileName: string; contentType: string }> {
    const template = await get(id, legalEntityId)
    return generateTemplateSample(template.current_version)
  }

  async function inspectSample(input: InspectImportTemplateSampleInput, file: UploadedFile, _legalEntityId: string): Promise<ImportTemplateSampleInspection> {
    const result = inspectTemplateSample(file.bytes, file.originalName ?? `sample.${input.file_type}`, input)
    if ('code' in result) {
      throw validationError(result.message_ar, result.message_en, [result])
    }
    return result
  }

  async function preview(input: CreateImportPreviewInput, file: UploadedFile, writeCtx: WriteContext, legalEntityId: string): Promise<ImportPreviewRow> {
    const template = await get(input.template_id, legalEntityId)
    if (template.status === 'archived') throw archivedError()
    const version = template.current_version
    const device = await deviceAuthority(appPool(), version, input, legalEntityId)
    const originalName = file.originalName ?? `attendance-import.${version.file_type}`
    const read = readTemplateFile(version, file.bytes, originalName, device?.serial ?? null)
    const extraErrors = await unknownSerialErrors(appPool(), read, device, version, legalEntityId)
    const previewSiteId = device?.site_id ?? input.site_id ?? null
    const previewRows = addErrorsToPreviewRows(read.preview_rows, extraErrors)
      .map((row) => ({ ...row, mapped: { ...row.mapped, site_id: previewSiteId } }))
      .slice(0, 10)
    const summary = makeSummary(read, extraErrors)
    const checksum = createHash('sha256').update(file.bytes).digest('hex')
    const duplicateResult = await appPool().query<{ id: string }>(
      `SELECT id FROM import_batch WHERE legal_entity_id = $1 AND checksum = $2 AND status <> 'failed' ORDER BY imported_at ASC LIMIT 1`,
      [legalEntityId, checksum],
    )
    const stored = await objects.put({
      bucket: 'import-previews',
      file: { ...file, originalName },
      uploadedBy: writeCtx.actorId,
    })
    const id = ulid()
    await inTransaction(async (tx) => {
      await tx.query(
        `INSERT INTO attendance_import_preview
           (id, legal_entity_id, template_id, template_version_id, source_file_key, source_file_name,
            checksum, device_id, site_id, status, expires_at, created_by, columns, preview_rows, summary)
         VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, 'ready', now() + interval '24 hours', $10,
                 $11::jsonb, $12::jsonb, $13::jsonb)`,
        [
          id,
          legalEntityId,
          template.id,
          version.id,
          stored.key,
          originalName,
          checksum,
          device?.id ?? null,
          previewSiteId,
          writeCtx.actorId,
          JSON.stringify(read.columns),
          JSON.stringify(previewRows),
          JSON.stringify(summary),
        ],
      )
    })
    const { rows } = await appPool().query<PreviewDbRow>(
      `SELECT ${PREVIEW_COLUMNS} FROM attendance_import_preview WHERE id = $1 AND legal_entity_id = $2`,
      [id, legalEntityId],
    )
    const row = rows[0]
    if (!row) throw new Error('attendance import preview insert returned no row')
    const mapped = mapPreview(row)
    mapped.duplicate_of_batch_id = duplicateResult.rows[0]?.id ?? null
    if (mapped.duplicate_of_batch_id !== null) {
      await appPool().query(`UPDATE attendance_import_preview SET duplicate_of_batch_id = $2 WHERE id = $1`, [id, mapped.duplicate_of_batch_id])
    }
    return mapped
  }

  async function readPreview(pool: Queryable, id: string, legalEntityId: string): Promise<PreviewDbRow | null> {
    const { rows } = await pool.query<PreviewDbRow>(
      `SELECT ${PREVIEW_COLUMNS} FROM attendance_import_preview WHERE id = $1 AND legal_entity_id = $2`,
      [id, legalEntityId],
    )
    return rows[0] ?? null
  }

  async function confirm(id: string, writeCtx: WriteContext, legalEntityId: string): Promise<ImportResult> {
    const claimed = await inTransaction(async (tx) => {
      const current = await readPreview(tx, id, legalEntityId)
      if (!current) throw previewNotFoundError(id)
      if (current.status === 'confirmed') throw previewClaimedError()
      if (current.status === 'expired') throw previewExpiredError()
      if (new Date(current.expires_at).getTime() <= Date.now()) {
        await tx.query(`UPDATE attendance_import_preview SET status = 'expired' WHERE id = $1 AND status = 'ready'`, [id])
        return { expired: true as const }
      }
      if (!asSummary(current.summary).can_confirm) throw previewInvalidError()
      const { rows } = await tx.query<PreviewDbRow>(
        `UPDATE attendance_import_preview
            SET status = 'confirmed'
          WHERE id = $1 AND legal_entity_id = $2 AND status = 'ready' AND expires_at > now()
          RETURNING ${PREVIEW_COLUMNS}`,
        [id, legalEntityId],
      )
      const row = rows[0]
      if (row) return row
      const afterRace = await readPreview(tx, id, legalEntityId)
      if (afterRace?.status === 'expired' || (afterRace && new Date(afterRace.expires_at).getTime() <= Date.now())) {
        await tx.query(`UPDATE attendance_import_preview SET status = 'expired' WHERE id = $1 AND status = 'ready'`, [id])
        return { expired: true as const }
      }
      throw previewClaimedError()
    })
    if ('expired' in claimed) throw previewExpiredError()
    try {
      const version = await readTemplateVersion(appPool(), claimed.template_version_id, legalEntityId)
      if (!version) throw templateVersionNotFoundError(claimed.template_version_id)
      const stored = await objects.get(claimed.source_file_key)
      const file: UploadedFile = {
        bytes: stored.bytes,
        contentType: stored.contentType,
        originalName: claimed.source_file_name,
      }
      if (version.source_kind !== 'biotime_export' && version.source_kind !== 'filo_xls' && version.source_kind !== 'csv_upload') {
        throw validationError('إعدادات إصدار قالب الاستيراد غير قابلة للاستخدام', 'the import template version cannot be used for an upload')
      }
      const input = {
        source_kind: version.source_kind,
        ...(claimed.device_id === null ? {} : { device_id: claimed.device_id }),
        ...(claimed.device_id === null && claimed.site_id !== null ? { site_id: claimed.site_id } : {}),
      } as const
      const result = await imports.upload(input, file, writeCtx, legalEntityId, version.id)
      await appPool().query(
        `UPDATE attendance_import_preview SET confirmed_batch_id = $2 WHERE id = $1 AND legal_entity_id = $3`,
        [id, result.batch.id, legalEntityId],
      )
      return result
    } catch (error) {
      await appPool().query(
        `UPDATE attendance_import_preview
            SET status = 'ready'
          WHERE id = $1 AND legal_entity_id = $2 AND status = 'confirmed' AND confirmed_batch_id IS NULL`,
        [id, legalEntityId],
      )
      throw error
    }
  }

  return { list, get, create, update, archive, sample, inspectSample, preview, confirm }
}
