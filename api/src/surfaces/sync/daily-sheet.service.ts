import { NotFoundException } from '@nestjs/common'
import {
  DOMAIN_ERROR_CODES,
  DomainError,
  type AttendanceSegment,
  type DailySheetListRow,
  type DailySheetPrintRow,
  type DailySheetPrintSegment,
  type DailySheetPrintView,
  type DailySheetRow,
  type DailySheetStatus,
  type ListDailySheetsQuery,
  type ListDailySheetsResponse,
  type SignSheetInput,
  type SourceFlag,
} from '@tajwal/contracts'
import { ulid } from 'ulid'
import { createAuditWriter } from '../../kernel/audit/index.js'
import { createAuthService, type ScopeContext } from '../../kernel/iam/index.js'
import { fixedPayExemptVerdicts } from '../../operations/attendance/facts/fixed-pay-exempt.js'
import {
  effectiveSegmentPredicateForDay,
  loadEffectiveSegments,
  segmentKey,
} from '../../operations/attendance/segments/effective-segments.js'
import { rosterDays } from '../../operations/rostering/index.js'
import { appPool } from '../../platform/db/pool.js'
import type { WriteContext } from '../../platform/db/repository.js'
import { inTransaction, type Tx } from '../../platform/db/tx.js'
import { pageOf, pagedList } from '../../platform/http/pagination.js'
import { BUSINESS_TIMEZONE, toBusinessDate } from '../../platform/time.js'
import type { DailySheetService } from './index.js'
import { dailySheetSignedHooks } from './sign-hooks.js'
import { deriveDayKind, hoursOf, scopedByLegalEntity } from './sync-support.js'

/**
 * `PgDailySheetService` — `GET /daily-sheets`, `/{id}/print`, `POST /{id}/sign` (P3-T27,
 * PD-322…PD-326). One signer, two doors (PD-326): `signDailySheetRow` below is called both
 * by `sign()` here and by `sync.service.ts`'s offline `sheet_sign` dispatch (a sibling file
 * in the same module, CONVENTIONS §1) — the status check, the `signed_by` resolution, the
 * UPDATE and the one `audit_event` are the SAME code either door reaches. Each door does its
 * OWN row lock and tenancy check first (online: by id under the session's `ScopeContext`;
 * offline: by `(department_id, sheet_date)` under the device's legal entity, PD-323 b), so
 * the shared function itself takes an already-locked row and does no scoping of its own.
 */

/** Bare (unqualified) — for a standalone `daily_sheet` read or `UPDATE … RETURNING`. */
const DAILY_SHEET_COLUMNS =
  `id, legal_entity_id, site_id, department_id, sheet_date::text AS sheet_date, template_id, ` +
  `status, supervisor_signed_by, supervisor_signed_at, client_signed_by, client_signed_at, ` +
  `document_key, note, created_at, updated_at`

/** The SAME columns, `ds.`-qualified — for the JOINed, scoped reads below (`sync.service.ts`'s
 *  own `RECEIPT_COLUMNS`/`RECEIPT_COLUMNS_QUALIFIED` pair, same reason: an unqualified list
 *  would be ambiguous against `site`/`department`'s own `id`). */
const DAILY_SHEET_COLUMNS_QUALIFIED =
  `ds.id, ds.legal_entity_id, ds.site_id, ds.department_id, ds.sheet_date::text AS sheet_date, ` +
  `ds.template_id, ds.status, ds.supervisor_signed_by, ds.supervisor_signed_at, ` +
  `ds.client_signed_by, ds.client_signed_at, ds.document_key, ds.note, ds.created_at, ds.updated_at`

export type DailySheetDbRow = {
  id: string
  legal_entity_id: string
  site_id: string
  department_id: string
  sheet_date: string
  template_id: string | null
  status: DailySheetStatus
  supervisor_signed_by: string | null
  supervisor_signed_at: Date | null
  client_signed_by: string | null
  client_signed_at: Date | null
  document_key: string | null
  note: string | null
  created_at: Date
  updated_at: Date
}

/** PD-321 §2 — every instant `Date → toISOString()`, never `timestamptz::text`. */
function mapDailySheetRow(row: DailySheetDbRow): DailySheetRow {
  return {
    id: row.id,
    legal_entity_id: row.legal_entity_id,
    site_id: row.site_id,
    department_id: row.department_id,
    sheet_date: row.sheet_date,
    template_id: row.template_id,
    status: row.status,
    supervisor_signed_by: row.supervisor_signed_by,
    supervisor_signed_at: row.supervisor_signed_at ? row.supervisor_signed_at.toISOString() : null,
    client_signed_by: row.client_signed_by,
    client_signed_at: row.client_signed_at ? row.client_signed_at.toISOString() : null,
    document_key: row.document_key,
    note: row.note,
    created_at: row.created_at.toISOString(),
    updated_at: row.updated_at.toISOString(),
  }
}

/* ------------------------------------------------------------ the shared signer (PD-326) */

/** 409 online (`DailySheetAlreadySigned`); a `rejected` receipt offline, reason naming the status. */
export class DailySheetAlreadySignedRefusal extends Error {
  constructor(
    public readonly details: { daily_sheet_id: string; status: string; supervisor_signed_by: string | null },
  ) {
    super(`daily_sheet ${details.daily_sheet_id} is already ${details.status}`)
  }
}

/** 422 online (`ValidationFailed` on `signed_by`); a `rejected` receipt offline. A foreign or
 *  unknown account reads exactly the same way — no existence leak (PD-326). */
export class UnknownSignerRefusal extends Error {
  constructor(public readonly signedBy: string) {
    super(`signed_by ${signedBy} does not name an active staff user_account in this legal entity`)
  }
}

/**
 * The signature itself, on an ALREADY-LOCKED row (`SELECT … FOR UPDATE`, the caller's own).
 * `entityId` is what `signed_by` resolves against — the session's legal entity online, the
 * device's offline (PD-326: "resolved as online"). `signedAt` is the caller's own instant —
 * `now()` online, `command.captured_at` offline (`signSheetSchema`'s own doc, sync.ts:396-404).
 */
export async function signDailySheetRow(
  tx: Tx,
  sheet: DailySheetDbRow,
  input: SignSheetInput,
  signedAt: string,
  entityId: string,
  audit: WriteContext,
): Promise<DailySheetDbRow> {
  if (sheet.status !== 'open') {
    throw new DailySheetAlreadySignedRefusal({
      daily_sheet_id: sheet.id,
      status: sheet.status,
      supervisor_signed_by: sheet.supervisor_signed_by,
    })
  }

  let signedBy: string | null = input.signed_by ?? null
  if (signedBy === null) {
    signedBy = audit.actorId
  } else {
    const { rows } = await tx.query<{ id: string }>(
      `SELECT id FROM user_account
        WHERE id = $1 AND legal_entity_id = $2 AND realm = 'staff' AND status = 'active'
          AND is_system = false`,
      [signedBy, entityId],
    )
    if (rows.length === 0) throw new UnknownSignerRefusal(signedBy)
  }

  // PD-326: «note when given» — a null body note means NONE GIVEN, not «erase the sheet's
  // note», so a pre-existing note (however it got there) survives an unspecified body.
  const { rows } = await tx.query<DailySheetDbRow>(
    `UPDATE daily_sheet
        SET status = 'supervisor_signed', supervisor_signed_by = $2,
            supervisor_signed_at = $3::timestamptz, note = COALESCE($4, note)
      WHERE id = $1
      RETURNING ${DAILY_SHEET_COLUMNS}`,
    [sheet.id, signedBy, signedAt, input.note],
  )
  const after = rows[0]
  if (!after) throw new Error(`signDailySheetRow: daily_sheet ${sheet.id} UPDATE returned no row`)

  // PD-326: ONE audit_event, `entity_type 'daily_sheet'`, `action 'approve'` — the CHECK at
  // 0004_audit.sql:52-54 admits it (PD-326's own ruling: nothing else in sync.ts/0305 names
  // an action, so this is where the word is decided).
  await createAuditWriter().write({
    actorId: audit.actorId,
    legalEntityId: sheet.legal_entity_id,
    actorRole: audit.actorRole,
    realm: audit.realm,
    entityType: 'daily_sheet',
    entityId: sheet.id,
    action: 'approve',
    before: sheet,
    after,
    reason: audit.reason ?? null,
    reasonCodeId: null,
    ip: audit.ip ?? null,
    station: audit.station ?? null,
    requestId: audit.requestId,
  })

  return after
}

/* ---------------------------------------------------------------------------------- list */

/** PD-323 a: any addressed department-day may materialise its reusable sheet row.
 * Extra list filters (including T-2's site/page/limit) affect the read, not the address. */
function addressesDepartmentDay(
  query: ListDailySheetsQuery,
): query is ListDailySheetsQuery & { department: string; date: string } {
  return query.department !== undefined && query.date !== undefined
}

async function loadDepartmentForSheet(
  departmentId: string,
  ctx: ScopeContext,
): Promise<{ id: string; siteId: string; legalEntityId: string }> {
  const query = scopedByLegalEntity(
    { text: 'SELECT d.id, d.site_id, d.legal_entity_id FROM department d WHERE d.id = $1', values: [departmentId] },
    ctx,
    'd.legal_entity_id',
  )
  const { rows } = await appPool().query<{ id: string; site_id: string; legal_entity_id: string }>(
    query.text,
    query.values,
  )
  const row = rows[0]
  // A foreign or unknown department reads the same way (PD-305/PD-323): 404, nothing written.
  if (!row) throw new NotFoundException(`department ${departmentId} does not exist`)
  return { id: row.id, siteId: row.site_id, legalEntityId: row.legal_entity_id }
}

/** PD-323 a: `INSERT … ON CONFLICT (department_id, sheet_date) DO NOTHING` — `status 'open'`,
 *  `site_id`/`legal_entity_id` COPIED FROM THE DEPARTMENT (never the caller's own scope,
 *  which a multi-entity grant could make a different value), `id` a fresh ulid nobody needs
 *  to predict. */
async function materialiseDailySheet(departmentId: string, sheetDate: string, ctx: ScopeContext): Promise<void> {
  const department = await loadDepartmentForSheet(departmentId, ctx)
  await appPool().query(
    `INSERT INTO daily_sheet (id, legal_entity_id, site_id, department_id, sheet_date, status)
     VALUES ($1, $2, $3, $4, $5::date, 'open')
     ON CONFLICT (department_id, sheet_date) DO NOTHING`,
    [ulid(), department.legalEntityId, department.siteId, departmentId, sheetDate],
  )
}

type DailySheetListDbRow = DailySheetDbRow & {
  site_name_ar: string
  department_name_ar: string
  headcount: number
  actual_seconds: number
  exception_count: number
  open_queue_item_count: number
  signed_offline: boolean
}

function mapListRow(row: DailySheetListDbRow): DailySheetListRow {
  return {
    ...mapDailySheetRow(row),
    department_name_ar: row.department_name_ar,
    site_name_ar: row.site_name_ar,
    headcount: row.headcount,
    actual: { seconds: row.actual_seconds },
    exception_count: row.exception_count,
    open_queue_item_count: row.open_queue_item_count,
    signed_offline: row.signed_offline,
  }
}

/**
 * PD-324's list. Filters are predicates over `ds.legal_entity_id`; the four read-time
 * numbers are correlated scalar subqueries so one department-day sheet stays one output
 * row — a join fanned out over `attendance_record`/`review_queue_item` would multiply it,
 * and each subquery is self-contained and closed before the outer WHERE, so none of them
 * carries the `scoped()`+ORDER BY trap the outer wrapping avoids (see below). `headcount`'s
 * population is the grid's own (`effective_from <= d AND (effective_to IS NULL OR
 * effective_to > d)` on the CONTRACT's `department_id`, never `attendance_record.
 * department_id` — F5). `pagedList` computes `totals` over the full filtered set in its
 * aggregate CTE while returning only the requested page, so read-time numbers do not
 * change when the UI pages.
 *
 * EVERY SUBQUERY ALSO PINS `legal_entity_id = ds.legal_entity_id` ON EACH TABLE IT TOUCHES
 * (review round): `ds` is already scoped by the outer `scoped()` call, but
 * `employment_contract`/`attendance_record`/`review_queue_item` each carry their OWN
 * `legal_entity_id` with no composite FK tying it to their `department_id`'s — the grid
 * scopes every one of them the same way (`grid.service.ts:150-165` on `ec.legal_entity_id`,
 * `:334-356` on `ar.legal_entity_id`), and without it a contract, record or queue item
 * moved to another entity while still naming this department is counted here and not on
 * the print view that reads the same population scoped.
 */
async function queryDailySheetList(ctx: ScopeContext, query: ListDailySheetsQuery): Promise<ListDailySheetsResponse> {
  const filters: string[] = []
  const values: unknown[] = []
  const push = (sql: string, value: unknown): void => {
    values.push(value)
    filters.push(sql.replace('$$', `$${values.length}`))
  }
  if (query.client !== undefined) push('s.client_id = $$', query.client)
  if (query.department !== undefined) push('ds.department_id = $$', query.department)
  if (query.site !== undefined) push('ds.site_id = $$', query.site)
  if (query.date !== undefined) push('ds.sheet_date = $$::date', query.date)
  if (query.from_date !== undefined) push('ds.sheet_date >= $$::date', query.from_date)
  if (query.to_date !== undefined) push('ds.sheet_date <= $$::date', query.to_date)
  if (query.status !== undefined) push('ds.status = $$', query.status)

  // Scoped INNER, ORDER BY OUTER (sync-support.ts's own doc): `scoped()` appends its
  // predicate at the literal end of the text, so a trailing ORDER BY inside it is the
  // `scoped()`+ORDER BY trap (tasks.md P3-T26 F4).
  const inner = scopedByLegalEntity(
    {
      text: `
        SELECT ${DAILY_SHEET_COLUMNS_QUALIFIED},
               s.name_ar AS site_name_ar, d.name_ar AS department_name_ar,
               (SELECT COUNT(*)::int FROM employment_contract ec
                 WHERE ec.department_id = ds.department_id
                   AND ec.legal_entity_id = ds.legal_entity_id
                   AND ec.effective_from <= ds.sheet_date
                   AND (ec.effective_to IS NULL OR ec.effective_to > ds.sheet_date)) AS headcount,
               (SELECT COALESCE(SUM(ar.payable_seconds), 0)::int
                  FROM attendance_record ar
                  JOIN employment_contract ec ON ec.id = ar.employment_contract_id
                 WHERE ec.department_id = ds.department_id
                   AND ec.legal_entity_id = ds.legal_entity_id
                   AND ar.legal_entity_id = ds.legal_entity_id
                   AND ec.effective_from <= ds.sheet_date
                   AND (ec.effective_to IS NULL OR ec.effective_to > ds.sheet_date)
                   AND ar.entry_date = ds.sheet_date) AS actual_seconds,
               (SELECT COUNT(*)::int
                  FROM attendance_record ar
                  JOIN employment_contract ec ON ec.id = ar.employment_contract_id
                 WHERE ec.department_id = ds.department_id
                   AND ec.legal_entity_id = ds.legal_entity_id
                   AND ar.legal_entity_id = ds.legal_entity_id
                   AND ec.effective_from <= ds.sheet_date
                   AND (ec.effective_to IS NULL OR ec.effective_to > ds.sheet_date)
                   AND ar.entry_date = ds.sheet_date
                   AND (ar.out_of_roster
                     OR EXISTS (SELECT 1 FROM attendance_adjustment aa
                                 WHERE aa.attendance_record_id = ar.id AND aa.kind <> 'grace'))
               ) AS exception_count,
               (SELECT COUNT(*)::int FROM review_queue_item rqi
                 WHERE rqi.department_id = ds.department_id
                   AND rqi.legal_entity_id = ds.legal_entity_id
                   AND rqi.status <> 'resolved'
                   -- PD-337 (closing PD-324's debt): the person-day kinds carry the day in
                   -- their subject; sync_conflict (keyed by idempotency key) and
                   -- stale_reference_disagreement (keyed by record id) carry it in
                   -- evidence instead. The month-wide period is NEVER matched — that
                   -- would count one item on every sheet in the month.
                   AND (rqi.subject_ref ->> 'entry_date' = ds.sheet_date::text
                     OR (rqi.kind IN ('sync_conflict', 'stale_reference_disagreement')
                       AND rqi.evidence ->> 'entry_date' = ds.sheet_date::text))) AS open_queue_item_count,
               EXISTS (SELECT 1 FROM sync_outbox_receipt sor
                        WHERE sor.daily_sheet_id = ds.id AND sor.result = 'applied') AS signed_offline
          FROM daily_sheet ds
          JOIN site s ON s.id = ds.site_id
          JOIN department d ON d.id = ds.department_id
         WHERE ${filters.length > 0 ? filters.join(' AND ') : 'TRUE'}
      `,
      values,
    },
    ctx,
    'ds.legal_entity_id',
  )
  const result = await pagedList<ListDailySheetsResponse['rows'][number], ListDailySheetsResponse['totals']>(appPool(), {
    select: 'sheets.*',
    from: `(${inner.text}) AS sheets`,
    values: inner.values,
    orderBy: ['sheet_date DESC', 'site_name_ar', 'department_name_ar', 'id'],
    aggregates: {
      open_count: "count(*) FILTER (WHERE status = 'open')",
      supervisor_signed_count: "count(*) FILTER (WHERE status = 'supervisor_signed')",
      client_signed_count: "count(*) FILTER (WHERE status = 'client_signed')",
      locked_count: "count(*) FILTER (WHERE status = 'locked')",
      headcount_total: 'COALESCE(SUM(headcount), 0)',
      actual_seconds_total: 'COALESCE(SUM(actual_seconds), 0)',
      exception_count_total: 'COALESCE(SUM(exception_count), 0)',
    },
    mapRow: (raw) => mapListRow(raw as unknown as DailySheetListDbRow),
    mapTotals: (raw) => ({
      by_status: {
        open: Number(raw.open_count ?? 0),
        supervisor_signed: Number(raw.supervisor_signed_count ?? 0),
        client_signed: Number(raw.client_signed_count ?? 0),
        locked: Number(raw.locked_count ?? 0),
      },
      headcount: Number(raw.headcount_total ?? 0),
      actual: { seconds: Number(raw.actual_seconds_total ?? 0) },
      exception_count: Number(raw.exception_count_total ?? 0),
    }),
    page: pageOf(query),
  })

  return {
    rows: result.rows,
    total_row_count: result.total_row_count,
    totals: result.totals,
    trace_id: ulid(),
  }
}

/* --------------------------------------------------------------------------------- print */

type PrintSheetDbRow = DailySheetDbRow & {
  site_name_ar: string
  department_name_ar: string
  client_id: string
  client_name_ar: string
  supervisor_signed_title_ar: string | null
  supervisor_signed_by_name_ar: string | null
  client_signed_title_ar: string | null
  client_signed_by_name_ar: string | null
}

async function loadPrintSheet(id: string, ctx: ScopeContext): Promise<PrintSheetDbRow> {
  const query = scopedByLegalEntity(
    {
      text: `
        SELECT ${DAILY_SHEET_COLUMNS_QUALIFIED},
               s.name_ar AS site_name_ar, d.name_ar AS department_name_ar,
               c.id AS client_id, c.name_ar AS client_name_ar,
               ds.supervisor_signed_title_ar,
               CASE WHEN ua.is_system THEN 'النظام' ELSE ua.display_name END AS supervisor_signed_by_name_ar,
               ds.client_signed_title_ar,
               CASE WHEN uac.is_system THEN 'النظام' ELSE uac.display_name END AS client_signed_by_name_ar
          FROM daily_sheet ds
          JOIN site s ON s.id = ds.site_id
          JOIN department d ON d.id = ds.department_id
          JOIN client c ON c.id = s.client_id
          LEFT JOIN user_account ua ON ua.id = ds.supervisor_signed_by AND ua.legal_entity_id = ds.legal_entity_id
          LEFT JOIN user_account uac ON uac.id = ds.client_signed_by AND uac.legal_entity_id = ds.legal_entity_id
         WHERE ds.id = $1
      `,
      values: [id],
    },
    ctx,
    'ds.legal_entity_id',
  )
  const { rows } = await appPool().query<PrintSheetDbRow>(query.text, query.values)
  const row = rows[0]
  if (!row) throw new NotFoundException(`daily_sheet ${id} does not exist`)
  return row
}

type PrintContractDbRow = {
  employment_contract_id: string
  person_id: string
  person_name_ar: string
  job_no: string
  job_title_ar: string | null
}

/** The department's contracts effective on the sheet's date — the grid's own population
 *  (`grid.service.ts:150-171`), narrowed to one date instead of a month. */
async function loadPrintContracts(sheet: PrintSheetDbRow, ctx: ScopeContext): Promise<PrintContractDbRow[]> {
  const contractsInner = scopedByLegalEntity(
    {
      text: `
        SELECT ec.id AS employment_contract_id, ec.person_id, p.name_ar AS person_name_ar,
               p.master_job_number AS job_no, jt.name_ar AS job_title_ar
          FROM employment_contract ec
          JOIN person p ON p.id = ec.person_id
          JOIN job_title jt ON jt.id = ec.job_title_id
         WHERE ec.department_id = $1
           AND ec.effective_from <= $2
           AND (ec.effective_to IS NULL OR ec.effective_to > $2)
      `,
      values: [sheet.department_id, sheet.sheet_date],
    },
    ctx,
    'ec.legal_entity_id',
  )
  const contractsQuery = {
    text: `SELECT * FROM (${contractsInner.text}) contracts ORDER BY person_name_ar, employment_contract_id`,
    values: contractsInner.values,
  }
  const { rows } = await appPool().query<PrintContractDbRow>(contractsQuery.text, contractsQuery.values)
  return rows
}

type PrintRecordDbRow = {
  id: string
  employment_contract_id: string
  device_seconds: number
  payable_seconds: number
  source_flag: SourceFlag
  out_of_roster: boolean
  times_unknown: boolean
  stale_reference: boolean
  manual_in_at: Date | null
  manual_out_at: Date | null
  pair_in_at: Date | null
  pair_out_at: Date | null
}

/** The day's records for those contracts, `in_at`/`out_at` from `manual_*` else the day's
 *  punch pairs — `grid.service.ts:334-358`'s own LATERAL, copied (`fetchRecords`), plus
 *  `in_at` (which the grid never renders and the print view does). */
async function loadPrintRecords(
  ctx: ScopeContext,
  contractIds: readonly string[],
  sheetDate: string,
): Promise<PrintRecordDbRow[]> {
  if (contractIds.length === 0) return []
  const recordsQuery = scopedByLegalEntity(
    {
      text: `
        SELECT ar.id, ar.employment_contract_id, ar.device_seconds, ar.payable_seconds,
               ar.source_flag, ar.out_of_roster, ar.times_unknown, ar.stale_reference,
               ar.manual_in_at, ar.manual_out_at, pp.in_at AS pair_in_at, pp.out_at AS pair_out_at
          FROM attendance_record ar
          LEFT JOIN LATERAL (
            SELECT MIN(p.in_at) AS in_at, MAX(p.out_at) AS out_at
              FROM punch_pair p
             WHERE p.person_id = ar.person_id
               AND p.employment_contract_id = ar.employment_contract_id
               AND p.entry_date = ar.entry_date
               AND ${effectiveSegmentPredicateForDay('p')}
          ) pp ON TRUE
         WHERE ar.employment_contract_id = ANY($1) AND ar.entry_date = $2
      `,
      values: [[...contractIds], sheetDate],
    },
    ctx,
    'ar.legal_entity_id',
  )
  const { rows } = await appPool().query<PrintRecordDbRow>(recordsQuery.text, recordsQuery.values)
  return rows
}

/** The latest non-`grace` adjustment's note per record — `grid.service.ts:374-390`'s own
 *  `fetchAdjustments`, copied; presence in this map is also `DailySheetPrintRow.adjusted`. */
async function loadPrintAdjustments(recordIds: readonly string[]): Promise<Map<string, { note: string | null }>> {
  const map = new Map<string, { note: string | null }>()
  if (recordIds.length === 0) return map
  const { rows } = await appPool().query<{ attendance_record_id: string; note: string | null }>(
    `SELECT attendance_record_id, note FROM attendance_adjustment
      WHERE attendance_record_id = ANY($1) AND kind <> 'grace'
      ORDER BY attendance_record_id, at DESC, seq DESC`,
    [[...recordIds]],
  )
  for (const row of rows) {
    if (!map.has(row.attendance_record_id)) map.set(row.attendance_record_id, { note: row.note })
  }
  return map
}

/** `HH:mm`, Asia/Amman — the wall clock a supervisor reads off the printed sheet, never a
 *  UTC one (CONVENTIONS §3). */
const clockFormatter = new Intl.DateTimeFormat('en-GB', {
  timeZone: BUSINESS_TIMEZONE,
  hour: '2-digit',
  minute: '2-digit',
  hourCycle: 'h23',
})

function ammanClock(at: Date): string {
  const parts = clockFormatter.formatToParts(at)
  const hour = parts.find((part) => part.type === 'hour')?.value ?? '00'
  const minute = parts.find((part) => part.type === 'minute')?.value ?? '00'
  return `${hour}:${minute}`
}

/**
 * PD-673 R1 / study §14, §16, §20 (T-9) — the day's effective segments, AS PAPER SEES THEM.
 *
 * THE SAME READ THE GRID USES, REDUCED TO THE PRINT SHAPE. `loadEffectiveSegments` returns
 * `AttendanceSegment` with ISO INSTANTS and a `pair_id`; a signed sheet carries neither (see
 * `DailySheetPrintSegment`'s own comment). So this maps, and drops the id: a ULID printed in
 * front of a client representative who is being asked to sign is database vocabulary on a
 * piece of paper, and nothing on paper can be clicked back to it.
 *
 * The clocks are composed HERE, server-side, with `ammanClock()` — the same helper the
 * `in_at`/`out_at` scalars above use (CONVENTIONS §3). A client that formatted them would
 * print a UTC clock on a Jordanian shift, and the client cannot be trusted to hold the
 * business timezone correctly on every tablet.
 *
 * ORDER IS THE READER'S: `loadEffectiveSegments` orders `BY in_at`, so a split day prints
 * 08:00–12:00 before 14:00–18:00 with nothing to sort client-side.
 *
 * `[]` is a real answer, not a failure: a legacy totals-only day (R4), an absence, and a
 * fixed-pay exempt contract (R9) all have none, and `contract_exempt` is what tells the last
 * of those apart from the first two.
 */
function printSegmentsOf(
  segmentsByKey: Map<string, AttendanceSegment[]>,
  employmentContractId: string,
  date: string,
): DailySheetPrintSegment[] {
  return (segmentsByKey.get(segmentKey(employmentContractId, date)) ?? []).map((segment) => ({
    in_at: ammanClock(new Date(segment.in_at)),
    out_at: ammanClock(new Date(segment.out_at)),
    origin: segment.origin,
    crosses_midnight: segment.crosses_midnight,
  }))
}

const PHASE_4_NULLS = { basic: null, ot_authorised: null, ot_unauthorised: null, rest: null, holiday: null } as const

/**
 * PD-325 — the sheet's rows are the grid's rows for one day. `deriveDayKind`/`hoursOf` are
 * `sync-support.ts`'s own verbatim copies of `grid-support.ts`'s (PD-308 — never a second
 * derivation); the footer is `GridTotals` plus the three counts PD-325 adds.
 */
async function buildPrintView(sheet: PrintSheetDbRow, ctx: ScopeContext): Promise<DailySheetPrintView> {
  const contracts = await loadPrintContracts(sheet, ctx)
  const contractIds = contracts.map((row) => row.employment_contract_id)

  // Independent reads, run together (`grid.service.ts:186-189`'s own `Promise.all`) — the
  // adjustments key off the records, so they wait for that one.
  const [records, roster, segmentsByKey, exemptVerdicts] = await Promise.all([
    loadPrintRecords(ctx, contractIds, sheet.sheet_date),
    // PD-118/PD-308: ONE walk, this day only (from = to = sheet_date).
    rosterDays(contractIds, sheet.sheet_date, sheet.sheet_date, 'payroll'),
    // PD-673 R1 (§14/§16): the day's EFFECTIVE segments, one statement for the whole sheet.
    // The SAME reader and the same `Promise.all` ride the grid uses (`grid.service.ts:214`) —
    // a per-row read here would be N round trips on one screen, and the sheet's day can
    // carry a department's whole population.
    loadEffectiveSegments(ctx, contractIds, sheet.sheet_date, sheet.sheet_date),
    // PD-673 R9: the §12.0 fixed-pay-exempt verdict per contract-day, batched for the same
    // reason. This is the read that stops an exempt contract — which by definition has NO
    // segments — from printing as a blank cell indistinguishable from an absent worker.
    fixedPayExemptVerdicts(contractIds, sheet.sheet_date, sheet.sheet_date),
  ])
  const recordByContract = new Map(records.map((row) => [row.employment_contract_id, row]))
  const adjustmentByRecord = await loadPrintAdjustments(records.map((row) => row.id))
  const rosterByContract = new Map(roster.map((day) => [day.employment_contract_id, day]))

  const rows: DailySheetPrintRow[] = []
  let actualSeconds = 0
  let requiredSeconds = 0
  let anyCovered = false
  let exceptionCount = 0
  let absentCount = 0
  const presentPersons = new Set<string>()

  for (const contract of contracts) {
    const record = recordByContract.get(contract.employment_contract_id)
    const rosterDay = rosterByContract.get(contract.employment_contract_id)
    const outOfRoster = record?.out_of_roster ?? false
    const kind = deriveDayKind(rosterDay?.day_kind ?? null, outOfRoster, sheet.sheet_date)
    const adjustment = record ? adjustmentByRecord.get(record.id) : undefined
    const adjusted = adjustment !== undefined
    // `times_unknown` gates the RENDERED clocks only — `crosses_midnight` is read off the
    // record's own out instant regardless (`grid.service.ts:482-483`): a totals-only
    // capture can still hold a punch pair that crossed midnight, and the sheet marks the
    // crossing even though it prints no times for the row (PD-325).
    const outAtForCrossing = record ? (record.manual_out_at ?? record.pair_out_at) : null
    const crossesMidnight = outAtForCrossing !== null && toBusinessDate(outAtForCrossing) !== sheet.sheet_date
    const rawInAt = record && !record.times_unknown ? (record.manual_in_at ?? record.pair_in_at) : null
    const rawOutAt = record && !record.times_unknown ? (record.manual_out_at ?? record.pair_out_at) : null

    rows.push({
      employment_contract_id: contract.employment_contract_id,
      person_id: contract.person_id,
      job_no: contract.job_no,
      name_ar: contract.person_name_ar,
      job_title_ar: contract.job_title_ar,
      kind,
      hours: record ? hoursOf(record.payable_seconds) : null,
      ...PHASE_4_NULLS,
      in_at: rawInAt !== null ? ammanClock(rawInAt) : null,
      out_at: rawOutAt !== null ? ammanClock(rawOutAt) : null,
      crosses_midnight: crossesMidnight,
      // PD-673 R1: the day's segments as the paper prints them — one line each, Amman
      // clocks, no pair id. `[]` on a legacy totals-only day, an absence, or an exempt
      // contract, and `contract_exempt` below is what tells those three apart.
      segments: printSegmentsOf(segmentsByKey, contract.employment_contract_id, sheet.sheet_date),
      // PD-673 R9: absent from the map is NOT exempt — `fixedPayExemptVerdicts` returns a
      // verdict per contract-day it could judge, and «could not prove it» reads as `false`.
      contract_exempt:
        exemptVerdicts.get(segmentKey(contract.employment_contract_id, sheet.sheet_date))?.exempt ?? false,
      source: record ? record.source_flag : null,
      adjusted,
      out_of_roster: outOfRoster,
      stale_reference: record?.stale_reference ?? false,
      note: adjustment?.note ?? null,
      record_id: record?.id ?? null,
    })

    if (record) actualSeconds += record.payable_seconds
    if (rosterDay && rosterDay.source !== 'none') {
      anyCovered = true
      requiredSeconds += rosterDay.required_seconds
    }
    if (outOfRoster || adjusted) exceptionCount += 1
    if (record && record.payable_seconds !== 0) presentPersons.add(contract.person_id)
    if ((rosterDay?.day_kind ?? null) === 'work' && !record) absentCount += 1
  }

  return {
    sheet: mapDailySheetRow(sheet),
    template: null,
    client: { id: sheet.client_id, name_ar: sheet.client_name_ar },
    site: { id: sheet.site_id, name_ar: sheet.site_name_ar },
    department: { id: sheet.department_id, name_ar: sheet.department_name_ar },
    rows,
    total_row_count: rows.length,
    totals: {
      actual: hoursOf(actualSeconds),
      matloub: anyCovered ? hoursOf(requiredSeconds) : null,
      ...PHASE_4_NULLS,
      headcount_present: presentPersons.size,
      absent_count: absentCount,
      exception_count: exceptionCount,
    },
    signatures: {
      supervisor: {
        party: 'supervisor',
        signed_by: sheet.supervisor_signed_by,
        signed_by_name_ar: sheet.supervisor_signed_by_name_ar,
        signed_by_title_ar: sheet.supervisor_signed_title_ar,
        signed_at: sheet.supervisor_signed_at ? sheet.supervisor_signed_at.toISOString() : null,
      },
      // Phase 6's block, read off the SAME `client_signed_*` columns as the supervisor's
      // (PD-325: the same shape). Throughout phase 3 nothing writes them, so this answers
      // PENDING today — but as a read of the row rather than a hard-coded literal, so
      // phase 6's writer needs no change here to be seen.
      client: {
        party: 'client',
        signed_by: sheet.client_signed_by,
        signed_by_name_ar: sheet.client_signed_by_name_ar,
        signed_by_title_ar: sheet.client_signed_title_ar,
        signed_at: sheet.client_signed_at ? sheet.client_signed_at.toISOString() : null,
      },
    },
    generated_at: new Date().toISOString(),
    trace_id: ulid(),
  }
}

/* ------------------------------------------------------------------------------- service */

export class PgDailySheetService implements DailySheetService {
  async list(ctx: ScopeContext, query: ListDailySheetsQuery): Promise<ListDailySheetsResponse> {
    // PD-323 a: a department + date address may materialise a row, and only for a session that holds
    // `attendance.attendance_record.manage` — checked the same way `permissionPreScan` does
    // (`createAuthService().can(...)`), because the route's own guard is an OR and a
    // `signed_sheet.read`-only reader must never mint a sheet.
    if (addressesDepartmentDay(query) && createAuthService().can(ctx.principal, 'attendance.attendance_record.manage')) {
      await materialiseDailySheet(query.department, query.date, ctx)
    }
    return await queryDailySheetList(ctx, query)
  }

  async print(id: string, ctx: ScopeContext): Promise<DailySheetPrintView> {
    const sheet = await loadPrintSheet(id, ctx)
    return await buildPrintView(sheet, ctx)
  }

  async sign(id: string, input: SignSheetInput, ctx: WriteContext, scope: ScopeContext): Promise<DailySheetRow> {
    return inTransaction(async (tx) => {
      // `scopedByLegalEntity` (the `data_scope` grants, fail-closed) rather than a bare
      // `legal_entity_id = $2` — the SAME predicate every other read in this file uses.
      // `FOR UPDATE` is appended AFTER the scoped text: `scoped()` appends its own predicate
      // at the literal end of `query.text`, so putting `FOR UPDATE` inside that text first
      // would corrupt it (`sync-support.ts`'s own doc, the `scoped()`+ORDER BY trap's sibling).
      const scoped = scopedByLegalEntity(
        { text: `SELECT ${DAILY_SHEET_COLUMNS_QUALIFIED} FROM daily_sheet ds WHERE ds.id = $1`, values: [id] },
        scope,
        'ds.legal_entity_id',
      )
      const { rows } = await tx.query<DailySheetDbRow>(`${scoped.text} FOR UPDATE`, scoped.values)
      const sheet = rows[0]
      if (!sheet) throw new NotFoundException(`daily_sheet ${id} does not exist`)

      try {
        const after = await signDailySheetRow(
          tx,
          sheet,
          input,
          new Date().toISOString(),
          scope.principal.legalEntityId,
          ctx,
        )

        // P6-FIX-03 (requirements.md §6): "the supervisor's signature of the daily
        // sheet IS the sheet's submission to the chain" — the sheet's own
        // (department_id, sheet_date) is exactly the pair `attendance_record`
        // carries (0301:39,41-42), the SAME join `loadPrintRecords` above uses to
        // find a sheet's records, so no new cross-module reach is needed to resolve
        // them here. Fired INSIDE this transaction, after the sheet's own UPDATE —
        // `dailySheetSignedHooks`'s own doc comment (`sign-hooks.ts`) says why.
        const { rows: sheetRecordRows } = await tx.query<{ id: string }>(
          `SELECT id FROM attendance_record
            WHERE legal_entity_id = $1 AND department_id = $2 AND entry_date = $3::date`,
          [after.legal_entity_id, after.department_id, after.sheet_date],
        )
        await dailySheetSignedHooks.run({
          legalEntityId: after.legal_entity_id,
          dailySheetId: after.id,
          departmentId: after.department_id,
          entryDate: after.sheet_date,
          attendanceRecordIds: sheetRecordRows.map((row) => row.id),
          route: input.route ?? [],
          actor: ctx,
          tx,
        })

        return mapDailySheetRow(after)
      } catch (error) {
        if (error instanceof DailySheetAlreadySignedRefusal) {
          throw new DomainError({
            code: DOMAIN_ERROR_CODES.DailySheetAlreadySigned,
            status: 409,
            messageAr: 'تم توقيع هذا الكشف مسبقًا',
            messageEn: error.message,
            details: error.details,
          })
        }
        if (error instanceof UnknownSignerRefusal) {
          throw new DomainError({
            code: DOMAIN_ERROR_CODES.ValidationFailed,
            status: 422,
            messageAr: 'لا يمكن تحديد هوية الموقّع',
            messageEn: error.message,
            details: {
              fields: [
                {
                  path: 'signed_by',
                  code: 'unknown_account',
                  message_en:
                    'this account does not exist, is not an active staff account, or is in a different legal entity',
                  message_ar: 'هذا الحساب غير موجود أو غير نشط أو في كيان قانوني مختلف',
                },
              ],
            },
          })
        }
        throw error
      }
    })
  }
}
