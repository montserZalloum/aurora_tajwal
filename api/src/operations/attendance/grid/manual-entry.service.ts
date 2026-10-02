import { ulid } from 'ulid'
import {
  DOMAIN_ERROR_CODES,
  DomainError,
  NoRuleResolves,
  gracePolicyParameters,
  Hours,
  type AcceptOutOfRosterInput,
  type AdjustRecordInput,
  type AttendanceAdjustmentRow,
  type AttendanceRecordExistsDetails,
  type AttendanceRecordRow,
  type AttendanceWriteResult,
  type DiscretionCeilingExceededDetails,
  type FieldError,
  type ManualEntryInput,
  type SourceFlag,
} from '@tajwal/contracts'
import { createAuditWriter } from '../../../kernel/audit/index.js'
import { recordSubject } from '../../../kernel/identity/index.js'
import { createAuthService, type ScopeContext } from '../../../kernel/iam/index.js'
import { createResolver } from '../../../kernel/rules/index.js'
import type { WriteContext } from '../../../platform/db/repository.js'
import { inTransaction, type Tx } from '../../../platform/db/tx.js'
import { assertNoFrozenPeriod } from '../../../platform/periods/frozen-periods.js'
import {
  applyOfflineAdjustment,
  applyOfflineManualEntry,
  attendanceRecordWriteHooks,
  createPayableService,
  mayEditViaWorkflow,
  setAttendanceSheetChangeCause,
  withAttendanceSheetChangeBatch,
  createAlertsService,
  raiseQueueItems,
  resolveQueueSlaForEntity,
  scheduleRosterMismatchDetectionAfterImport,
  type GridService,
  type OfflineCaptureContext,
  type WorkflowEditGrant,
  type QueueItemSla,
  type QueueItemWrite,
} from '../index.js'
import { suggestedSeconds } from '../../rostering/index.js'
import { effectiveSegmentPredicateForDay } from '../segments/effective-segments.js'
import { assertManualWrite, type ManualWriteInterval } from './manual-write-rules.js'
import { hasFullDayWindowFor } from '../segments/entry-date.js'
import { composeSegmentInput } from '../segments/segment-compose.js'
import { suggestedSegmentsForDate } from './suggested-segments.js'

/**
 * P3-T11b owns this file: the grid's WRITE surface (`POST /attendance/manual`,
 * `PUT /attendance/{id}`, `POST /attendance/{id}/accept-out-of-roster`), built ON
 * `offline/offline-capture.ts`'s composition (PD-180) — the online channel beside
 * `surfaces/sync/sync.service.ts`'s offline one, never a second writer of the same rows.
 *
 * `ManualEntryWriteContext` widens `WriteContext` with the caller's `legalEntityId`
 * (`travel-matrix.service.ts`'s own `TravelMatrixWriteContext` pattern) — REQUIRED, not
 * optional: unlike `QueueWriteContext` (three specs hand-build a bare four-field
 * `WriteContext` for `QueueService.resolve()` in-process), nothing in `api/test` calls
 * `GridService.manualEntry`/`.adjust`/`.acceptOutOfRoster` except through HTTP, so nothing
 * ever constructs this type without the field. Each function below keeps `GridService`'s own
 * `ctx: WriteContext` parameter type and casts to `ManualEntryWriteContext` on its first
 * line (`travel-matrix.service.ts`'s own `const writeCtx: TravelMatrixWriteContext = ctx`
 * trick, made an explicit `as` here because this field is required rather than optional) —
 * `manual-entry.controller.ts` is the one real caller and always supplies it.
 */
export type ManualEntryProvenance = 'grid' | 'paste' | 'timesheet_import'
export type ManualEntryWriteContext = WriteContext & {
  legalEntityId: string
  scope: ScopeContext
  provenance?: ManualEntryProvenance
  importAudit?: { importId: string; rowNo: number }
}

function workflowEditAudit(grant: WorkflowEditGrant | null): Record<string, unknown> {
  return grant
    ? {
        workflow_edit: {
          instance_id: grant.instanceId,
          cycle: grant.cycle,
          ...(grant.actingForUserId ? { acting_for_user_id: grant.actingForUserId } : {}),
        },
      }
    : {}
}

async function authorizeManualEdit(
  tx: Tx,
  ctx: ManualEntryWriteContext,
  contractId: string,
  entryDate: string,
  permissionCode: 'attendance.attendance_record.manage' | 'attendance.adjustment.create',
): Promise<WorkflowEditGrant | null> {
  if (createAuthService().can(ctx.scope.principal, permissionCode)) return null
  const grant = await mayEditViaWorkflow({
    tx,
    legalEntityId: ctx.legalEntityId,
    contractId,
    entryDate,
    actorId: ctx.actorId,
    realm: ctx.realm,
  })
  if (grant) return grant
  throw new DomainError({
    code: DOMAIN_ERROR_CODES.PermissionDenied,
    status: 403,
    messageAr: 'ليست لديك صلاحية لهذا الإجراء',
    messageEn: `this action requires ${permissionCode} or an eligible returned internal approval station`,
    details: { required: [permissionCode] },
  })
}

type ExistingRecordForKey = { id: string; personId: string; version: number; payableSeconds: number }

/**
 * `POST /attendance/manual`'s own pre-check (PD-208): an existing row on
 * (person, contract, entry_date) is answered as a 409 online, whatever the body shape —
 * `surfaces/sync/sync.service.ts`'s `selectExistingRecordForContractDay`, copied rather
 * than imported (operations code never imports from surfaces, CONVENTIONS §1's arrow
 * direction) — `employment_contract_id` determines `person_id`, so `(contract, entry_date)`
 * alone is the row the UNIQUE index would refuse a second INSERT for.
 */
async function selectExistingRecordForContractDay(
  tx: Tx,
  contractId: string,
  entryDate: string,
  legalEntityId: string,
): Promise<ExistingRecordForKey | null> {
  const { rows } = await tx.query<{ id: string; person_id: string; version: number; payable_seconds: number }>(
    `SELECT id, person_id, version, payable_seconds
       FROM attendance_record
      WHERE employment_contract_id = $1 AND entry_date = $2::date AND legal_entity_id = $3`,
    [contractId, entryDate, legalEntityId],
  )
  const row = rows[0]
  return row ? { id: row.id, personId: row.person_id, version: row.version, payableSeconds: row.payable_seconds } : null
}

/**
 * RE-012/PD-565 + classification freshness (30 Sep 2026) — checked up front before any
 * write, so an attendance input in a closed month keeps its existing 409 `PeriodClosed`, and
 * a proposed month answers `PeriodProposed`, before the payable/classification hooks run.
 * The shared helper keeps the open/reopened/no-row behavior identical across writers.
 */
async function assertPeriodOpenForContractDay(tx: Tx, contractId: string, entryDate: string): Promise<void> {
  await assertNoFrozenPeriod(tx, { contractIds: [contractId], from: entryDate, to: entryDate })
}

/**
 * THE BR-16 BASE AFTER PD-673 R8 — Σ EFFECTIVE SEGMENTS, falling back to the stored column
 * only when the day has no segment at all.
 *
 * R8 measures the ceiling above «the day's effective segment seconds» on EVERY origin, so
 * the base cannot keep coming from the stored `device_seconds` on a row whose segments say
 * otherwise. The `effectiveSegmentPredicateForDay` clause is the SAME one the grid, the
 * pairing reconciliation and the T-4 read use, which is what makes a held or superseded pair
 * invisible to the money layer for a structural reason instead of because this function
 * remembered to skip it (§15.5).
 *
 * The fallback matters and is not a convenience: a day typed entirely through a pre-PD-673
 * `PUT /attendance/{id}` `to_seconds` call has an adjustment and no segment, and refusing to
 * measure a ceiling against it would leave `0` as the base and refuse every raise on it. A
 * zero is wrong in the other direction — a day can carry a positive total with no segment —
 * so the stored column stands in exactly there and nowhere else.
 */
async function effectiveSegmentSecondsOfDay(
  tx: Tx,
  before: { personId: string; employmentContractId: string; entryDate: string; deviceSeconds: number },
): Promise<number> {
  const { rows } = await tx.query<{ total: number | null }>(
    `SELECT SUM(duration_seconds)::int AS total
       FROM punch_pair
      WHERE person_id = $1 AND employment_contract_id = $2 AND entry_date = $3::date
        AND ${effectiveSegmentPredicateForDay('punch_pair')}`,
    [before.personId, before.employmentContractId, before.entryDate],
  )
  const total = rows[0]?.total
  return total === null || total === undefined ? before.deviceSeconds : total
}

type FullRecordDbRow = {
  id: string
  legal_entity_id: string
  person_id: string
  employment_contract_id: string
  site_id: string
  department_id: string | null
  work_package_id: string | null
  entry_date: string
  device_seconds: number
  payable_seconds: number
  source_flag: SourceFlag
  corrected: boolean
  billable: boolean
  cost_charged_to_department_id: string | null
  out_of_roster: boolean
  out_of_roster_accepted_by: string | null
  out_of_roster_accepted_at: Date | null
  suggested_seconds: number | null
  punch_pair_id: string | null
  manual_in_at: Date | null
  manual_out_at: Date | null
  times_unknown: boolean
  captured_at: Date
  synced_at: Date | null
  captured_offline: boolean
  reference_slice_id: string | null
  stale_reference: boolean
  version: number
  trace_id: string | null
  created_by: string | null
  created_at: Date
  updated_at: Date
}

const FULL_RECORD_SELECT = `
  SELECT id, legal_entity_id, person_id, employment_contract_id, site_id, department_id,
         work_package_id, entry_date::text AS entry_date, device_seconds, payable_seconds,
         source_flag, billable, cost_charged_to_department_id, out_of_roster,
         EXISTS (SELECT 1 FROM attendance_adjustment aa
                  WHERE aa.attendance_record_id = attendance_record.id
                    AND aa.kind IN ('correction', 'repair', 'discretion')) AS corrected,
         out_of_roster_accepted_by, out_of_roster_accepted_at, suggested_seconds,
         punch_pair_id, manual_in_at, manual_out_at, times_unknown,
         captured_at, synced_at, captured_offline, reference_slice_id, stale_reference,
         version, trace_id, created_by, created_at, updated_at
    FROM attendance_record
`

/** Column-for-column with `AttendanceRecordRow` (`record.ts:107-181`) — the field names ARE
 *  the column names on purpose, so this mapper is a wrapper, never a translation. */
function mapFullRecordRow(row: FullRecordDbRow): AttendanceRecordRow {
  return {
    id: row.id,
    legal_entity_id: row.legal_entity_id,
    person_id: row.person_id,
    employment_contract_id: row.employment_contract_id,
    site_id: row.site_id,
    department_id: row.department_id,
    work_package_id: row.work_package_id,
    entry_date: row.entry_date,
    device_seconds: { seconds: row.device_seconds },
    payable_seconds: { seconds: row.payable_seconds },
    source_flag: row.source_flag,
    corrected: row.corrected,
    billable: row.billable,
    cost_charged_to_department_id: row.cost_charged_to_department_id,
    out_of_roster: row.out_of_roster,
    out_of_roster_accepted_by: row.out_of_roster_accepted_by,
    out_of_roster_accepted_at: row.out_of_roster_accepted_at
      ? row.out_of_roster_accepted_at.toISOString()
      : null,
    suggested_seconds: row.suggested_seconds !== null ? { seconds: row.suggested_seconds } : null,
    punch_pair_id: row.punch_pair_id,
    manual_in_at: row.manual_in_at ? row.manual_in_at.toISOString() : null,
    manual_out_at: row.manual_out_at ? row.manual_out_at.toISOString() : null,
    times_unknown: row.times_unknown,
    captured_at: row.captured_at.toISOString(),
    synced_at: row.synced_at ? row.synced_at.toISOString() : null,
    captured_offline: row.captured_offline,
    reference_slice_id: row.reference_slice_id,
    stale_reference: row.stale_reference,
    version: row.version,
    trace_id: row.trace_id,
    created_by: row.created_by,
    created_at: row.created_at.toISOString(),
    updated_at: row.updated_at.toISOString(),
  }
}

/** Scoped by the caller's legal entity on every read — the by-id routes' own tenancy
 *  guarantee (§4's two by-id probes). Throws the repository's "… does not exist" text so
 *  `grid-support.ts`'s `notFoundOn404` renders 404, never 403 (PD-223). */
async function loadFullRecordRow(tx: Tx, recordId: string, legalEntityId: string): Promise<AttendanceRecordRow> {
  const { rows } = await tx.query<FullRecordDbRow>(
    `${FULL_RECORD_SELECT} WHERE id = $1 AND legal_entity_id = $2`,
    [recordId, legalEntityId],
  )
  const row = rows[0]
  if (!row) throw new Error(`attendance_record ${recordId} does not exist`)
  return mapFullRecordRow(row)
}

type RecordForAdjust = {
  version: number
  deviceSeconds: number
  sourceFlag: SourceFlag
  entryDate: string
  siteId: string
  departmentId: string | null
  jobTitleId: string | null
  gradeId: string | null
  contractTypeId: string | null
  attendanceType: string
  personId: string
  employmentContractId: string
}

/** The join `payable.service.ts`'s own `loadRecord` makes, read here too (not imported —
 *  that function is private to its file) for the version and device seconds the ceiling
 *  check compares; the subject itself comes from the shared runtime builder.
 *
 *  `FOR UPDATE OF ar` (D2) — load-bearing, not caution: D1's own pre-INSERT `payable()` call
 *  reads the running base and must not interleave with a second transaction's adjustment
 *  INSERT on the SAME record between that read and this one's own INSERT, or two concurrent
 *  discretions could both fold against the same stale base. `OF ar` names only the driving
 *  table, so the JOINed `employment_contract` row is read, never locked. */
async function loadRecordForAdjust(
  tx: Tx,
  recordId: string,
  legalEntityId: string,
): Promise<RecordForAdjust | null> {
  const { rows } = await tx.query<{
    version: number
    device_seconds: number
    source_flag: SourceFlag
    entry_date: string
    site_id: string
    department_id: string | null
    job_title_id: string | null
    grade_id: string | null
    contract_type_id: string | null
    attendance_type: string
    person_id: string
    employment_contract_id: string
  }>(
    `SELECT ar.version, ar.device_seconds, ar.source_flag, ar.entry_date::text AS entry_date,
            ec.site_id, ec.department_id, ec.job_title_id, ec.grade_id, ec.contract_type_id,
            ec.attendance_type, ar.person_id, ar.employment_contract_id
       FROM attendance_record ar
       JOIN employment_contract ec ON ec.id = ar.employment_contract_id
      WHERE ar.id = $1 AND ar.legal_entity_id = $2
        FOR UPDATE OF ar`,
    [recordId, legalEntityId],
  )
  const row = rows[0]
  if (!row) return null
  return {
    version: row.version,
    deviceSeconds: row.device_seconds,
    sourceFlag: row.source_flag,
    entryDate: row.entry_date,
    siteId: row.site_id,
    departmentId: row.department_id,
    jobTitleId: row.job_title_id,
    gradeId: row.grade_id,
    contractTypeId: row.contract_type_id,
    attendanceType: row.attendance_type,
    personId: row.person_id,
    employmentContractId: row.employment_contract_id,
  }
}

async function isOverrideApproved(tx: Tx, overrideId: string, legalEntityId: string): Promise<boolean> {
  const { rows } = await tx.query<{ status: string }>(
    'SELECT status FROM "override" WHERE id = $1 AND legal_entity_id = $2',
    [overrideId, legalEntityId],
  )
  return rows[0]?.status === 'approved'
}

/** `reason_code.requires_note` is a catalogue rule for T-8's adjustment writer. Keep the
 * lookup here, inside the same transaction as the adjustment, so a direct API caller cannot
 * bypass the UI's selected-code check. The UI's existing rule treats a trimmed blank as absent;
 * the contract's three-character schema floor handles shorter nonblank notes at the edge. */
async function assertAdjustmentNoteIfRequired(
  tx: Tx,
  reasonCodeId: string,
  legalEntityId: string,
  note: string | null,
): Promise<void> {
  const { rows } = await tx.query<{ requires_note: boolean }>(
    'SELECT requires_note FROM reason_code WHERE id = $1 AND legal_entity_id = $2 AND retired_at IS NULL',
    [reasonCodeId, legalEntityId],
  )
  if (!rows[0]?.requires_note || (note !== null && note.trim() !== '')) return

  const fields: FieldError[] = [
    {
      path: 'note',
      code: 'required',
      message_en: 'this reason code requires a note',
      message_ar: 'هذا السبب يتطلب بياناً',
    },
  ]
  throw new DomainError({
    code: DOMAIN_ERROR_CODES.ValidationFailed,
    status: 422,
    messageAr: 'يلزم بيان مع هذا السبب',
    messageEn: `reason_code_id ${reasonCodeId} requires a note`,
    details: { fields },
  })
}

async function manualQueueSla(
  tx: Tx,
  legalEntityId: string,
  kind: 'over_20h_span' | 'geographic_implausibility',
): Promise<QueueItemSla> {
  const { rows: entityRows } = await tx.query<{ code: string }>(
    'SELECT code FROM legal_entity WHERE id = $1',
    [legalEntityId],
  )
  const entityCode = entityRows[0]?.code
  if (!entityCode) throw new Error(`manual attendance alerts: legal entity ${legalEntityId} does not exist`)
  const resolved = await resolveQueueSlaForEntity(entityCode, kind)
  const roleId = resolved
    ? (await tx.query<{ id: string }>('SELECT id FROM role WHERE code = $1', [resolved.sla.escalates_to_role])).rows[0]?.id ?? null
    : null
  return {
    dueAfterHours: resolved?.sla.due_after_hours ?? null,
    escalatesToRoleId: roleId,
    blocksClose: resolved?.sla.blocks_close ?? false,
    queueSlaRuleId: resolved?.ruleId ?? null,
  }
}

/** Same post-payable person-day checks the import pipeline runs, plus the pair span check. */
async function runManualAlerts(
  tx: Tx,
  recordId: string,
  legalEntityId: string,
  checkPairSpan: boolean,
): Promise<void> {
  const { rows } = await tx.query<{
    person_id: string
    entry_date: string
    site_id: string
    department_id: string | null
    employment_contract_id: string
    punch_pair_id: string | null
    duration_seconds: number | null
  }>(
    `SELECT ar.person_id, ar.entry_date::text AS entry_date, ar.site_id, ar.department_id,
            ar.employment_contract_id, ar.punch_pair_id, pp.duration_seconds
       FROM attendance_record ar
       LEFT JOIN punch_pair pp ON pp.id = ar.punch_pair_id
      WHERE ar.id = $1 AND ar.legal_entity_id = $2`,
    [recordId, legalEntityId],
  )
  const record = rows[0]
  if (!record) throw new Error(`manual attendance alerts: attendance_record ${recordId} does not exist`)

  const alerts = createAlertsService()
  await alerts.personDay(record.person_id, record.entry_date, legalEntityId)
  const geographic = await alerts.geographic(record.person_id, record.entry_date, legalEntityId)
  if (geographic.verdict === 'implausible') {
    const { rows: eventRows } = await tx.query<{ id: string | null }>(
      `SELECT pp.in_event_id AS id
         FROM attendance_record ar
         LEFT JOIN punch_pair pp ON pp.id = ar.punch_pair_id
        WHERE ar.id = ANY($1) AND ar.legal_entity_id = $2 AND pp.in_event_id IS NOT NULL
        ORDER BY CASE WHEN ar.id = $3 THEN 0 ELSE 1 END
        LIMIT 1`,
      [[geographic.later.attendance_record_id, geographic.earlier.attendance_record_id], legalEntityId, geographic.later.attendance_record_id],
    )
    const punchEventId = eventRows[0]?.id ?? null
    const sla = await manualQueueSla(tx, legalEntityId, 'geographic_implausibility')
    const items: [QueueItemWrite<'geographic_implausibility'>] = [{
      kind: 'geographic_implausibility',
      subjectRef: punchEventId
        ? { punch_event_id: punchEventId }
        : { attendance_record_id: geographic.later.attendance_record_id },
      evidence: {
        person_id: geographic.person_id,
        entry_date: geographic.entry_date,
        earlier: geographic.earlier,
        later: geographic.later,
        observed_separation: geographic.observed_separation,
        required_minimum: geographic.required_minimum,
        shortfall: geographic.shortfall,
        matrix: geographic.matrix,
      },
      personId: geographic.person_id,
      siteId: geographic.later.site_id,
      departmentId: record.department_id,
      legalEntityId,
      period: record.entry_date.slice(0, 7),
    }]
    await raiseQueueItems(tx, items, () => sla)
  }

  if (checkPairSpan && record.punch_pair_id && record.duration_seconds !== null) {
    const subject = await recordSubject(tx, recordId)
    if (!subject) throw new Error(`manual attendance alerts: attendance_record ${recordId} has no targeting subject`)
    const defaults = gracePolicyParameters.parse({})
    let maxSpanHours = defaults.max_span_hours
    try {
      const resolution = await createResolver().resolve('grace_policy', subject, record.entry_date)
      if (resolution.parameters.enabled !== false) {
        maxSpanHours = gracePolicyParameters.parse(resolution.parameters).max_span_hours
      }
    } catch (error) {
      if (!(error instanceof NoRuleResolves)) throw error
    }
    // §16 (item 4): the ceiling is the ROSTER'S, not only the policy's. A day the roster itself
    // calls 24 hours long — a 24-hour shift type or an approved 24-hour coverage exception — is
    // measured against 24 h, so `over_20h_span` does not fire on it. The window comes from
    // `rostering_shift_windows()`, so it is the OVERRIDE's window on an override day, and any
    // other day keeps the configured `max_span_hours` untouched: the queue item is evidence
    // about a person being somewhere too long, and a person rostered to work all night has not
    // done anything anomalous.
    const fullDayWindow = await hasFullDayWindowFor(record.person_id, record.entry_date)
    const effectiveMaxSpanHours = fullDayWindow && fullDayWindow.hours >= 24 ? 24 : maxSpanHours
    const effectiveMaxSpanSeconds = Hours.fromDecimalHours(String(effectiveMaxSpanHours)).seconds
    if (record.duration_seconds > effectiveMaxSpanSeconds) {
      const sla = await manualQueueSla(tx, legalEntityId, 'over_20h_span')
      const items: [QueueItemWrite<'over_20h_span'>] = [{
        kind: 'over_20h_span',
        subjectRef: { punch_pair_id: record.punch_pair_id },
        evidence: {
          duration_seconds: record.duration_seconds,
          max_span_hours: effectiveMaxSpanHours,
        },
        personId: record.person_id,
        siteId: record.site_id,
        departmentId: record.department_id,
        legalEntityId,
        period: record.entry_date.slice(0, 7),
      }]
      await raiseQueueItems(tx, items, () => sla)
    }
  }
}

function mapAdjustmentRow(
  id: string,
  recordId: string,
  input: AdjustRecordInput,
  fromSeconds: number,
  toSeconds: number,
  at: Date,
  actorId: string,
): AttendanceAdjustmentRow {
  return {
    id,
    attendance_record_id: recordId,
    kind: input.kind,
    from_seconds: { seconds: fromSeconds },
    to_seconds: { seconds: toSeconds },
    reason_code_id: input.reason_code_id,
    note: input.note,
    override_id: input.override_id,
    rule_id: null,
    trace_id: null,
    actor_id: actorId,
    approved_by: null,
    at: at.toISOString(),
  }
}

/** The `AttendanceRecordExists` 409 both the pre-check and D7's race arm raise — one shape,
 *  so a caller cannot tell a losing race from a plain pre-existing row. */
function attendanceRecordExistsError(
  entryDate: string,
  existing: ExistingRecordForKey,
  contractId: string,
): DomainError {
  return new DomainError({
    code: DOMAIN_ERROR_CODES.AttendanceRecordExists,
    status: 409,
    messageAr: `يوجد سجل حضور مسبق لهذا العقد بتاريخ ${entryDate}`,
    messageEn:
      `attendance_record already exists for (employment_contract_id=${contractId}, ` +
      `entry_date=${entryDate}) — use PUT /attendance/${existing.id} instead`,
    details: {
      attendance_record_id: existing.id,
      person_id: existing.personId,
      employment_contract_id: contractId,
      entry_date: entryDate,
      version: existing.version,
      payable_seconds: { seconds: existing.payableSeconds },
    } satisfies AttendanceRecordExistsDetails,
  })
}

/**
 * WS-D: does the submitted segment set EQUAL what the server would suggest for this day?
 *
 * **THE COMPARISON IS ON INSTANTS, NOT ON CLOCKS.** A suggestion comes back as composed
 * instants (§14), and a submitted segment is clocks plus a day offset — so the only way to ask
 * «is this the same shift?» is to compose the submission the same way the suggestion was
 * composed and compare the resulting instants. Comparing `HH:mm` strings instead would call a
 * `22:00 → 02:00` night shift different from the identical shift written as `10:00 → 02:00⁺¹`,
 * and it would make `starts_next_day` — the flag that exists precisely because the clocks are
 * ambiguous — invisible to the check that decides whether the roster vouched for this day.
 *
 * ORDER MATTERS AND IS CHECKED, because the suggestion is an ordered set and a reordering is
 * a different claim: the segments are compared pairwise in the order they were sent.
 *
 * A day the roster has nothing to offer (`reason !== null`) cannot be accepted by anyone, so
 * it answers `false` and the write lands `supervisor_typed` with a mandatory reason — the
 * same outcome a moved suggestion has.
 */
async function segmentsEqualFreshSuggestion(tx: Tx, input: ManualEntryInput): Promise<boolean> {
  const { rows } = await tx.query<{ person_id: string }>(
    'SELECT person_id FROM employment_contract WHERE id = $1',
    [input.contract_id],
  )
  const personId = rows[0]?.person_id
  if (!personId || input.segments === undefined) return false

  const answers = await suggestedSegmentsForDate(
    [{ employment_contract_id: input.contract_id, person_id: personId }],
    input.entry_date,
  )
  const offered = answers.get(input.contract_id)
  if (!offered || offered.segments === null) return false

  // The suggestion is composable from the same composer, so compare on the axis that decides
  // equality: the ordered instant pairs. Off-by-a-minute and overnight-ambiguous clocks are
  // therefore both judged on what they actually mean.
  const submitted = input.segments.map((segment) => {
    const composed = composeSegmentInput(input.entry_date, segment)
    return `${composed.inAt}|${composed.outAt}`
  })
  const proposed = offered.segments.map((segment) => `${segment.in_at}|${segment.out_at}`)
  return submitted.length === proposed.length && submitted.every((value, i) => value === proposed[i])
}

/**
 * `POST /attendance/manual` (PD-12, PD-126/PD-140, PD-208). Both body shapes run through
 * `applyOfflineManualEntry` with `channel: 'online'` — the SAME composition
 * `surfaces/sync/sync.service.ts` calls with `channel: 'offline'` (PD-180) — so the two
 * channels can never become two writers of money-bearing hours.
 *
 * D7's race arm: the pre-check (SELECT-then-INSERT) has a window a concurrent double-POST
 * can win. If `applyOfflineManualEntry`'s own INSERT still raises `23505` on `0301:99`'s
 * `(person_id, employment_contract_id, entry_date)` UNIQUE, the loser re-reads the winning
 * row and answers the IDENTICAL `AttendanceRecordExists` 409 rather than a bare 500 — PD-208's
 * whole point. A `23505` from an unrelated constraint (e.g. a concurrent `punch_pair` collision)
 * re-checks, finds no row, and rethrows: this arm only ever speaks for the ONE key it names.
 */
async function manualEntry(input: ManualEntryInput, rawCtx: WriteContext): Promise<AttendanceWriteResult> {
  const ctx = rawCtx as ManualEntryWriteContext
  const result = await inTransaction((tx) => withAttendanceSheetChangeBatch(
    tx,
    { legalEntityId: ctx.legalEntityId, actorId: ctx.actorId, source: 'user' },
    async () => {
    let effectiveInput = input
    let staleReference = false
    if (input.accepted_suggestion) {
      // WS-D: the SEGMENT arm compares SEGMENTS, because that is the grain the roster
      // proposes at now (§14's `suggestedSegments`). A totals arm compares seconds, and a
      // client that sends `segments` with `accepted_suggestion` is claiming it accepted what
      // T-1 was shown — so what has to match is the set of instants the server would offer,
      // not a number. The freshness walk is still a REAL re-walk: a suggestion that has moved
      // since the screen loaded leaves the day `supervisor_typed` and the reason mandatory,
      // which is the same outcome `stale_reference` has always produced.
      if (input.segments !== undefined) {
        const unchangedFreshSegments = await segmentsEqualFreshSuggestion(tx, input)
        staleReference = !unchangedFreshSegments
      } else {
        const currentSuggestion = await suggestedSeconds(input.contract_id, input.entry_date, tx)
        const unchangedFreshSuggestion =
          currentSuggestion !== null &&
          input.seconds?.seconds === currentSuggestion &&
          input.suggested_seconds?.seconds === currentSuggestion
        staleReference = !unchangedFreshSuggestion
      }
      if (staleReference) effectiveInput = { ...input, accepted_suggestion: false }
    }
    if (effectiveInput.segments !== undefined) {
      // EVERY segment is admitted on its OWN, because admissibility is a per-interval
      // question: the day's contract, period and reason gates are one call's worth, but the
      // overlap question is asked of each segment, and a device afternoon must refuse the one
      // typed morning that touches it (C4b's 409) rather than the call being judged as a whole.
      // `create` + an interval is the mixed-origin arm WS-C2 opened: the day may already hold
      // attendance, so the refusal is the NON-OVERLAP one, not «a record already exists».
      for (const segment of effectiveInput.segments) {
        const composed = composeSegmentInput(effectiveInput.entry_date, segment)
        await assertManualWrite(tx, ctx.scope, {
          contract_id: effectiveInput.contract_id,
          entry_date: effectiveInput.entry_date,
          mode: 'create',
          interval: {
            in_at: segment.in_at,
            out_at: segment.out_at,
            inAt: composed.inAt,
            outAt: composed.outAt,
            seconds: composed.deviceSeconds,
          },
          reason_code_id: effectiveInput.reason_code_id,
          note: effectiveInput.note,
          accepted_suggestion: effectiveInput.accepted_suggestion,
          stale_reference: staleReference,
        })
      }
    } else {
      const interval: ManualWriteInterval | undefined =
        effectiveInput.in_at !== undefined && effectiveInput.out_at !== undefined
          ? { in_at: effectiveInput.in_at, out_at: effectiveInput.out_at }
          : undefined
      await assertManualWrite(tx, ctx.scope, {
        contract_id: effectiveInput.contract_id,
        entry_date: effectiveInput.entry_date,
        mode: 'create',
        interval,
        seconds: effectiveInput.seconds?.seconds,
        reason_code_id: effectiveInput.reason_code_id,
        note: effectiveInput.note,
        accepted_suggestion: effectiveInput.accepted_suggestion,
        stale_reference: staleReference,
      })
    }
    const existing = await selectExistingRecordForContractDay(
      tx,
      effectiveInput.contract_id,
      effectiveInput.entry_date,
      ctx.legalEntityId,
    )
    if (existing) {
      throw attendanceRecordExistsError(effectiveInput.entry_date, existing, effectiveInput.contract_id)
    }
    // RE-012/PD-565: refused up front, before the SAVEPOINT dance and the INSERT below.
    await assertPeriodOpenForContractDay(tx, effectiveInput.contract_id, effectiveInput.entry_date)
    const workflowEdit = await authorizeManualEdit(
      tx,
      ctx,
      effectiveInput.contract_id,
      effectiveInput.entry_date,
      'attendance.attendance_record.manage',
    )
    setAttendanceSheetChangeCause(tx, {
      reasonCodeId: effectiveInput.reason_code_id,
      workflowEdit,
    })

    const offline: OfflineCaptureContext = {
      channel: 'online',
      legalEntityId: ctx.legalEntityId,
      capturedAt: new Date().toISOString(),
      provenance: ctx.provenance ?? 'grid',
      importAudit: ctx.importAudit,
      workflowEdit: workflowEdit ?? undefined,
    }
    // A SAVEPOINT, not a bare try/catch: `inTransaction` joins the ambient transaction with
    // no boundary of its own, so a 23505 from the INSERT below would otherwise poison the
    // WHOLE transaction (25P02) and the re-read right after it would fail too. Released on
    // success; rolled back to (recovering the transaction) only on the one error this arm
    // exists to catch.
    await tx.query('SAVEPOINT manual_entry_race')
    let applied: Awaited<ReturnType<typeof applyOfflineManualEntry>>
    try {
      applied = await applyOfflineManualEntry(effectiveInput, offline, ctx)
    } catch (error) {
      if (error && typeof error === 'object' && 'code' in error && error.code === '23505') {
        await tx.query('ROLLBACK TO SAVEPOINT manual_entry_race')
        const winner = await selectExistingRecordForContractDay(
          tx,
          effectiveInput.contract_id,
          effectiveInput.entry_date,
          ctx.legalEntityId,
        )
        if (winner) throw attendanceRecordExistsError(effectiveInput.entry_date, winner, effectiveInput.contract_id)
      }
      throw error
    }
    await tx.query('RELEASE SAVEPOINT manual_entry_race')
    const trace = await createPayableService().payable(applied.recordId)
    const record = await loadFullRecordRow(tx, applied.recordId, ctx.legalEntityId)

    // P4-FIX-12a: the record and its payable trace are written; the classification module's
    // registered consumer reclassifies the record on THIS transaction (spec §2.9).
    await attendanceRecordWriteHooks.run({
      tx,
      legalEntityId: ctx.legalEntityId,
      attendanceRecordIds: [applied.recordId],
      ctx,
      reasonCodeId: effectiveInput.reason_code_id,
      workflowEdit,
    })

    return { record, adjustment: null, payable: trace, trace_id: trace.trace_id }
    },
  ))
  await inTransaction((tx) => runManualAlerts(tx, result.record.id, ctx.legalEntityId, input.in_at !== undefined && input.out_at !== undefined))
  scheduleRosterMismatchDetectionAfterImport([result.record.id], ctx.legalEntityId)
  return result
}

/**
 * `PUT /attendance/{id}` (BR-16, PD-203/PD-250, PD-212). `to_seconds` writes an
 * `attendance_adjustment` row and lets `PayableService` fold it in; `in_at`/`out_at` builds
 * ON `applyOfflineAdjustment` (PD-180) with `channel: 'online'`.
 *
 * PD-203's open question is RULED (PD-250): `from_seconds` is the POST-ROUNDING RUNNING
 * BASE, read by calling `PayableService.payable()` INSIDE this same transaction BEFORE the
 * `attendance_adjustment` INSERT — it joins the ambient transaction (`payable.service.ts`'s
 * own `inTransaction`) and rolls back with it, so a refused write (the ceiling, a later
 * failure) never leaves a stray recompute behind. Two `payable()` calls per `PUT` is the
 * accepted cost (P3-T20's perf lane owns closing it, not this one — see this function's own
 * report for the measured number). `excess_seconds` on the 422 stays `to_seconds −
 * device_seconds` (`record.ts:519-523`) regardless of this reading: the ceiling measures
 * hours ADDED beyond what the device recorded, never against the folded base. Because of
 * that, the 422's `excess_seconds` and the eventual trace's `delta` for this same adjustment
 * legitimately diverge once a rounding rule has moved the base — both numbers are honest,
 * they answer different questions.
 */
async function adjust(
  recordId: string,
  input: AdjustRecordInput,
  rawCtx: WriteContext,
): Promise<AttendanceWriteResult> {
  const ctx = rawCtx as ManualEntryWriteContext
  const result = await inTransaction((tx) => withAttendanceSheetChangeBatch(
    tx,
    { legalEntityId: ctx.legalEntityId, actorId: ctx.actorId, source: 'user' },
    async () => {
    const before = await loadRecordForAdjust(tx, recordId, ctx.legalEntityId)
    if (!before) throw new Error(`attendance_record ${recordId} does not exist`)
    const interval: ManualWriteInterval | undefined =
      input.in_at !== undefined && input.out_at !== undefined
        ? { in_at: input.in_at, out_at: input.out_at }
        : undefined
    await assertManualWrite(tx, ctx.scope, {
      contract_id: before.employmentContractId,
      entry_date: before.entryDate,
      mode: 'adjust',
      record_id: recordId,
      interval,
      seconds: input.to_seconds?.seconds,
      reason_code_id: input.reason_code_id,
      note: input.note,
    })
    // RE-012/PD-565: refused up front — a closed month's record is never adjusted, whatever
    // `expected_version` says.
    await assertPeriodOpenForContractDay(tx, before.employmentContractId, before.entryDate)
    const workflowEdit = await authorizeManualEdit(
      tx,
      ctx,
      before.employmentContractId,
      before.entryDate,
      'attendance.adjustment.create',
    )
    setAttendanceSheetChangeCause(tx, { reasonCodeId: input.reason_code_id, workflowEdit })
    if (before.version !== input.expected_version) {
      // D3/PD-251: the online half of §2.15's optimistic concurrency, a domain refusal with
      // an Arabic message, not a bare Nest exception — the offline channel answers the same
      // condition through `conflict_queued`/`sync_conflict` (`sync.service.ts`).
      throw new DomainError({
        code: DOMAIN_ERROR_CODES.AttendanceRecordVersionConflict,
        status: 409,
        messageAr: `تغيّر السجل إلى نسخة ${before.version} بينما كان الطلب على أساس ${input.expected_version}`,
        messageEn:
          `attendance_record ${recordId} is at version ${before.version}, expected ` +
          `${input.expected_version}`,
        details: {
          attendance_record_id: recordId,
          expected_version: input.expected_version,
          current_version: before.version,
        },
      })
    }

    await assertAdjustmentNoteIfRequired(tx, input.reason_code_id, ctx.legalEntityId, input.note)

    let adjustment: AttendanceAdjustmentRow | null = null
    // Deferred so `after.payable_seconds` is read off the TRAILING trace — the number the
    // fold actually landed on — never the requested target (PD-250's own collateral fix).
    let pendingAudit: { adjustmentId: string; base: number; kind: typeof input.kind } | null = null

    if (input.to_seconds !== undefined) {
      const requestedTo = input.to_seconds.seconds
      // PD-270/BD-B13: only device-evidenced sources turn a numeric target above
      // device_seconds into discretion. On يدوي/مقترح, that column holds typed or
      // suggested hours, so a raise remains a correction (PD-588). From-to capture
      // fixes run through the separate branch below.
      // ── PD-673 R8 SUPERSEDES PD-615 HERE, AND THIS ARM IS THE ONLY PLACE THAT CHANGES. ──
      //
      // PD-615/PD-270/BD-B13 turned a numeric target above `device_seconds` into a
      // `discretion` ONLY on a device-evidenced source (PD-588's آلي/مصلح/مرحّل test), and
      // left it a `correction` on the typed and suggested origins. R8 inverts the premise:
      // the ceiling is measured above the day's EFFECTIVE SEGMENT SECONDS on EVERY origin, so
      // a raise is a `discretion` wherever the row is sourced from — a `correction` is a
      // change to WHAT HAPPENED, and hours past the segments are not that. A from-to capture
      // fix still keeps its requested kind; that is the branch below.
      const effectiveKind = requestedTo > before.deviceSeconds ? 'discretion' : input.kind

      if (effectiveKind === 'discretion') {
        if (input.note === null) {
          throw new DomainError({
            code: DOMAIN_ERROR_CODES.ValidationFailed,
            status: 422,
            messageAr: 'الساعات التي تتجاوز ما سجّله الجهاز تحتاج ملاحظة تبرّر التقدير',
            messageEn: `attendance_record ${recordId}: numeric discretion requires a note under BR-16`,
            details: { attendance_record_id: recordId, field: 'note' },
          })
        }
        // The SAME subject the payable layer resolves `grace_policy` against — the shared
        // runtime builder, so the ceiling checked here and the one station D applies agree.
        const subject = await recordSubject(tx, recordId)
        if (!subject) throw new Error(`attendance_record ${recordId} has no targeting subject`)
        const resolution = await createResolver().resolve('grace_policy', subject, before.entryDate)
        const ceilingParams = gracePolicyParameters.parse(resolution.parameters)
        const ceilingSeconds = Hours.fromDecimalHours(ceilingParams.discretion_ceiling_hours).seconds
        // The base is the day's EFFECTIVE SEGMENT SECONDS (R8), not the stored column: a
        // stored `device_seconds` on a legacy total, or one that still counts a held or
        // superseded pair, is not what the ceiling should be measured against. The predicate
        // is the same one every reader uses, so a held pair is outside the base for the same
        // structural reason it is invisible to the grid.
        const baseSeconds = await effectiveSegmentSecondsOfDay(tx, before)
        const excessSeconds = requestedTo - baseSeconds
        const aboveCeiling = excessSeconds > ceilingSeconds
        const overrideApproved =
          input.override_id !== null && (await isOverrideApproved(tx, input.override_id, ctx.legalEntityId))

        if (aboveCeiling && !overrideApproved) {
          throw new DomainError({
            code: DOMAIN_ERROR_CODES.DiscretionCeilingExceeded,
            status: 422,
            messageAr: `تجاوز الطلب سقف السماح بالتقدير (${ceilingParams.discretion_ceiling_hours} ساعة)`,
            messageEn:
              `attendance_record ${recordId}: a discretion of ${excessSeconds}s exceeds the ` +
              `resolved ceiling of ${ceilingSeconds}s with no approved override attached`,
            details: {
              attendance_record_id: recordId,
              kind: effectiveKind,
              device_seconds: { seconds: baseSeconds },
              requested_to_seconds: { seconds: requestedTo },
              excess_seconds: { seconds: excessSeconds },
              ceiling_seconds: { seconds: ceilingSeconds },
              ceiling_rule_id: resolution.rule.id,
              discretion_ceiling_hours: ceilingParams.discretion_ceiling_hours,
            } satisfies DiscretionCeilingExceededDetails,
          })
        }
      }

      // PD-250: the running base this new row folds against — a fresh recompute, in the SAME
      // transaction, never `pre.payable_seconds` (0 whenever the out-of-roster gate withholds,
      // `payable.service.ts:361`, or on a record the layer has never touched, `0301:46`'s own
      // DEFAULT) and never `withheld_seconds` (equal to the base only incidentally).
      const pre = await createPayableService().payable(recordId)
      const fromSeconds = pre.adjustments.at(-1)?.running_seconds.seconds ?? pre.rounding.to.seconds

      const adjustmentId = ulid()
      const { rows } = await tx.query<{ at: Date }>(
        `INSERT INTO attendance_adjustment
           (id, attendance_record_id, kind, from_seconds, to_seconds, reason_code_id, note,
            override_id, actor_id)
         VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9)
         RETURNING at`,
        [
          adjustmentId,
          recordId,
          effectiveKind,
          fromSeconds,
          requestedTo,
          input.reason_code_id,
          input.note,
          input.override_id,
          ctx.actorId,
        ],
      )
      const at = rows[0]?.at ?? new Date()
      adjustment = mapAdjustmentRow(adjustmentId, recordId, { ...input, kind: effectiveKind }, fromSeconds, requestedTo, at, ctx.actorId)
      pendingAudit = { adjustmentId, base: fromSeconds, kind: effectiveKind }
    } else {
      const offline: OfflineCaptureContext = {
        channel: 'online',
        legalEntityId: ctx.legalEntityId,
        capturedAt: new Date().toISOString(),
        provenance: ctx.provenance ?? 'grid',
        importAudit: ctx.importAudit,
        workflowEdit: workflowEdit ?? undefined,
      }
      const applied = await applyOfflineAdjustment(recordId, input, offline, ctx)
      // PD-619: from-to repairs now write a neutral fold row in the same transaction.
      // Return its persisted identity and instant just as the to_seconds arm does.
      adjustment = mapAdjustmentRow(
        applied.adjustmentId, recordId, input, applied.adjustmentSeconds,
        applied.adjustmentSeconds, applied.adjustmentAt, ctx.actorId,
      )
    }

    const trace = await createPayableService().payable(recordId)

    if (pendingAudit) {
      const { rows: reasonRows } = await tx.query<{ name_ar: string }>(
        'SELECT name_ar FROM reason_code WHERE id = $1 AND legal_entity_id = $2',
        [input.reason_code_id, ctx.legalEntityId],
      )
      await createAuditWriter().write({
        actorId: ctx.actorId,
        legalEntityId: ctx.legalEntityId,
        actorRole: ctx.actorRole,
        realm: ctx.realm,
        entityType: 'attendance_record',
        entityId: recordId,
        action: 'update',
        before: { payable_seconds: pendingAudit.base },
        after: {
          payable_seconds: trace.payable_seconds.seconds,
          adjustment_id: pendingAudit.adjustmentId,
          kind: pendingAudit.kind,
          channel: ctx.provenance ?? 'grid',
          ...workflowEditAudit(workflowEdit),
          ...(ctx.importAudit ? { import_id: ctx.importAudit.importId, row_no: ctx.importAudit.rowNo } : {}),
        },
        reason: input.note?.trim() || reasonRows[0]?.name_ar || ctx.reason || null,
        reasonCodeId: input.reason_code_id,
        ip: ctx.ip ?? null,
        station: ctx.station ?? null,
        requestId: ctx.requestId,
      })
    }

    const record = await loadFullRecordRow(tx, recordId, ctx.legalEntityId)

    // P4-FIX-12a: the adjustment, its payable trace and its audit event are written; the
    // registered consumer reclassifies the record on THIS transaction (spec §2.9).
    // P6-T04 ADDITIVE: `adjustment` on the event — this is the ONE writer that sets it
    // (`AttendanceRecordWriteEvent`'s own doc comment) — lets `surfaces/workflow/
    // subscriptions/edits.ts` tell an EDIT of an existing record from a create/acceptance
    // and reopen an approved client item / re-enter the chain (FR-ROS-6).
    await attendanceRecordWriteHooks.run({
      tx,
      legalEntityId: ctx.legalEntityId,
      attendanceRecordIds: [recordId],
      ctx,
      adjustment: { reasonCodeId: input.reason_code_id },
      reasonCodeId: input.reason_code_id,
      workflowEdit,
    })

    return { record, adjustment, payable: trace, trace_id: trace.trace_id }
    },
  ))
  await inTransaction((tx) => runManualAlerts(tx, result.record.id, ctx.legalEntityId, input.in_at !== undefined && input.out_at !== undefined))
  scheduleRosterMismatchDetectionAfterImport([result.record.id], ctx.legalEntityId)
  return result
}

/**
 * `POST /attendance/{id}/accept-out-of-roster` (§5.3.8(1)). The trigger already set
 * `out_of_roster`; this route only ever writes the acceptance columns and never the flag
 * itself (record.ts:551-556's own "no un-accept").
 *
 * D4/PD-252's two guards, checked before the UPDATE:
 *   - `out_of_roster = false` → 409 `NotOutOfRoster` and NOTHING written (today this is a
 *     23514 from `attendance_record_acceptance_only_out_of_roster` (0301:116-117), a Postgres
 *     constraint name on screen as a 500).
 *   - already accepted — record.ts's own "there is deliberately no un-accept" forbids an
 *     overwrite either way, but the two cases answer differently: the SAME actor replaying is
 *     a 200 no-op (idempotent, no UPDATE, no audit event); a DIFFERENT actor is 409
 *     `NotOutOfRoster` naming the standing approver.
 */
async function acceptOutOfRoster(
  recordId: string,
  input: AcceptOutOfRosterInput,
  rawCtx: WriteContext,
): Promise<AttendanceWriteResult> {
  const ctx = rawCtx as ManualEntryWriteContext
  const result = await inTransaction((tx) => withAttendanceSheetChangeBatch(
    tx,
    { legalEntityId: ctx.legalEntityId, actorId: ctx.actorId, source: 'user' },
    async () => {
    const { rows } = await tx.query<{
      out_of_roster: boolean
      out_of_roster_accepted_by: string | null
      out_of_roster_accepted_at: Date | null
      employment_contract_id: string
      entry_date: string
    }>(
      `SELECT out_of_roster, out_of_roster_accepted_by, out_of_roster_accepted_at,
              employment_contract_id, entry_date::text AS entry_date
         FROM attendance_record WHERE id = $1 AND legal_entity_id = $2`,
      [recordId, ctx.legalEntityId],
    )
    const before = rows[0]
    if (!before) throw new Error(`attendance_record ${recordId} does not exist`)
    await assertManualWrite(tx, ctx.scope, {
      contract_id: before.employment_contract_id,
      entry_date: before.entry_date,
      mode: 'adjust',
      record_id: recordId,
      acceptance_only: true,
    })
    // RE-012/PD-565: refused up front — a closed month's out-of-roster day is never accepted.
    await assertPeriodOpenForContractDay(tx, before.employment_contract_id, before.entry_date)
    const workflowEdit = await authorizeManualEdit(
      tx,
      ctx,
      before.employment_contract_id,
      before.entry_date,
      'attendance.attendance_record.manage',
    )
    setAttendanceSheetChangeCause(tx, { reasonCodeId: input.reason_code_id, workflowEdit })

    if (!before.out_of_roster) {
      throw new DomainError({
        code: DOMAIN_ERROR_CODES.NotOutOfRoster,
        status: 409,
        messageAr: 'السجل ليس خارج الروستر — لا يوجد شيء ليُقبل',
        messageEn: `attendance_record ${recordId} is not out_of_roster — nothing to accept`,
        details: { attendance_record_id: recordId, out_of_roster: false },
      })
    }

    if (before.out_of_roster_accepted_by !== null) {
      if (before.out_of_roster_accepted_by === ctx.actorId) {
        // Idempotent replay by the SAME actor — the positive decision already stands;
        // return the current state, write nothing, raise no second audit event.
        const trace = await createPayableService().payable(recordId)
        const record = await loadFullRecordRow(tx, recordId, ctx.legalEntityId)
        return { record, adjustment: null, payable: trace, trace_id: trace.trace_id }
      }
      throw new DomainError({
        code: DOMAIN_ERROR_CODES.NotOutOfRoster,
        status: 409,
        messageAr: 'قَبِل هذا اليوم مشرف آخر بالفعل — لا يوجد إلغاء قبول',
        messageEn: `attendance_record ${recordId} was already accepted by a different supervisor`,
        details: {
          attendance_record_id: recordId,
          out_of_roster: true,
          out_of_roster_accepted_by: before.out_of_roster_accepted_by,
        },
      })
    }

    await tx.query(
      `UPDATE attendance_record
          SET out_of_roster_accepted_by = $2, out_of_roster_accepted_at = now()
        WHERE id = $1 AND legal_entity_id = $3`,
      [recordId, ctx.actorId, ctx.legalEntityId],
    )

    await createAuditWriter().write({
      actorId: ctx.actorId,
      legalEntityId: ctx.legalEntityId,
      actorRole: ctx.actorRole,
      realm: ctx.realm,
      entityType: 'attendance_record',
      entityId: recordId,
      action: 'update',
      before: { out_of_roster_accepted_by: before.out_of_roster_accepted_by },
      after: {
        out_of_roster_accepted_by: ctx.actorId,
        ...workflowEditAudit(workflowEdit),
      },
      reason: ctx.reason ?? input.note ?? null,
      reasonCodeId: input.reason_code_id,
      ip: ctx.ip ?? null,
      station: ctx.station ?? null,
      requestId: ctx.requestId,
    })

    const trace = await createPayableService().payable(recordId)
    const record = await loadFullRecordRow(tx, recordId, ctx.legalEntityId)

    // P4-FIX-12a: the acceptance and its audit event are written; the registered consumer
    // reclassifies the record on THIS transaction (spec §2.9).
    await attendanceRecordWriteHooks.run({
      tx,
      legalEntityId: ctx.legalEntityId,
      attendanceRecordIds: [recordId],
      ctx,
      reasonCodeId: input.reason_code_id,
      workflowEdit,
    })

    return { record, adjustment: null, payable: trace, trace_id: trace.trace_id }
    },
  ))
  await inTransaction((tx) => runManualAlerts(tx, result.record.id, ctx.legalEntityId, false))
  scheduleRosterMismatchDetectionAfterImport([result.record.id], ctx.legalEntityId)
  return result
}

export function createManualEntryService(): Pick<
  GridService,
  'manualEntry' | 'adjust' | 'acceptOutOfRoster'
> {
  return { manualEntry, adjust, acceptOutOfRoster }
}
