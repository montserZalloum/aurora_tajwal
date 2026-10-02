import { ulid } from 'ulid'
import {
  DOMAIN_ERROR_CODES,
  DomainError,
  Hours,
  MANUAL_ENTRY_MAX_SECONDS,
  type AdjustRecordInput,
  type ApplyPasteInput,
  type ManualEntryInput,
  type PasteAnchor,
  type PasteApplyResult,
  type PasteDiffCounts,
  type PasteDiffPreview,
  type PasteDiffRow,
  type PasteInput,
  type PasteRowStatus,
  type SourceFlag,
} from '@tajwal/contracts'
import type { ScopeContext } from '../../../kernel/iam/index.js'
import type { WriteContext } from '../../../platform/db/repository.js'
import { inTransaction, type Tx } from '../../../platform/db/tx.js'
import {
  checkManualWrite,
  composeFromTo,
  createGridService,
  orderedGridContracts,
  withAttendanceSheetChangeBatch,
  type PasteService,
} from '../index.js'
import { hoursOf, hoursOrNull, isLockedStatus, periodBounds, scopedByLegalEntity, type DailySheetStatus } from './grid-support.js'
import { manualWriteRefusalError } from './manual-write-rules.js'
import type { ManualEntryWriteContext } from './manual-entry.service.js'

/**
 * `POST /attendance/paste` · `POST /attendance/paste/{diff_id}/apply` (§2.12, §4; P3-T11c).
 *
 * PREVIEW APPLIES NOTHING. It matches the pasted block to (contract, day) BY POSITION over
 * the RENDERED grid order — `orderedGridContracts()` (PD-264, `grid/grid.service.ts`), the
 * SAME `buildGroups` walk `GET /attendance/grid` renders with, so a paste is never matched
 * against an order the supervisor did not actually see. Every cell is classified through the
 * VALUE TYPE (`Hours`, never text), and the verdict is stored server-side under a minted
 * `diff_id`. `apply` spends that id: it RE-VERIFIES every cell against the world as it stands
 * NOW (PD-273 — a preview is a promise about a moment, and the moment may have passed), then
 * writes ONLY the `change` rows, each through `GridService.manualEntry`/`.adjust` (PD-214 —
 * the payable layer stays the one writer of `payable_seconds`), never by re-deriving a write
 * this module already knows how to make.
 *
 * THE STORE. `grid.ts:526-531` says the diff is server-held state that expires; there is no
 * `paste_diff` table (a migration is not this lane's to write, and none is needed — the diff
 * is disposable, unlike an `attendance_record`). This file keeps an in-process
 * `Map<diff_id, …>`, each entry carrying its own `legal_entity_id` and `expires_at`. It is
 * bounded (`DIFF_STORE_CAP`, oldest-first eviction) and it is SINGLE-WORKER: a diff minted on
 * one worker and applied on another 404s exactly as a foreign or expired one does, because
 * nothing here is shared across processes. Until a durable `paste_diff` table exists — which
 * this lane reports as owed rather than writes — the api must run one worker for this feature
 * to behave, not merely to perform well.
 */

const DIFF_TTL_MS = 15 * 60 * 1000
const DIFF_STORE_CAP = 500

type PasteWriteContext = ManualEntryWriteContext

type RecordRow = {
  employment_contract_id: string
  entry_date: string
  id: string
  payable_seconds: number
  device_seconds: number
  source_flag: SourceFlag
  version: number
  manual_in_at: Date | null
  manual_out_at: Date | null
}

/** One classified cell, kept richer than the wire `PasteDiffRow` — `afterSeconds`,
 *  `beforeSeconds`, `version` and `locked` are what `apply`'s D4 re-verification checks for
 *  drift against, and none of them crosses the wire (the wire's `before`/`after` are DISPLAY
 *  strings, and no by-cell version exists on `PasteDiffRow` at all — §2.15's optimistic
 *  concurrency is re-read fresh, from the DATABASE, at apply time, never trusted from the
 *  preview snapshot alone). */
type StoredRow = {
  employmentContractId: string
  personNameAr: string
  jobNo: string | null
  day: number
  date: string
  raw: string
  status: PasteRowStatus
  refusalCodes: string[]
  before: string | null
  beforeSeconds: number | null
  after: string | null
  afterSeconds: number | null
  note: string | null
  recordId: string | null
  version: number | null
  locked: boolean
  parsedInAt: string | null
  parsedOutAt: string | null
}

type StoredDiff = {
  diffId: string
  legalEntityId: string
  departmentId: string
  period: string
  anchor: PasteAnchor
  reasonCodeId: string | null
  note: string | null
  rows: StoredRow[]
  totals: PasteDiffCounts
  outOfRangeCellCount: number
  expiresAt: string
}

const diffStore = new Map<string, StoredDiff>()

function pruneExpiredDiffs(): void {
  const now = Date.now()
  for (const [id, diff] of diffStore) {
    if (Date.parse(diff.expiresAt) <= now) diffStore.delete(id)
  }
}

/** Oldest-first eviction once the cap is reached — a `Map`'s insertion order IS that
 *  ordering, so the first key is the oldest live entry. A capacity bound, not an LRU; the
 *  single-worker note above is the actual scaling limit this feature has. */
function storeDiff(diff: StoredDiff): void {
  pruneExpiredDiffs()
  if (diffStore.size >= DIFF_STORE_CAP) {
    const oldest = diffStore.keys().next().value
    if (oldest !== undefined) diffStore.delete(oldest)
  }
  diffStore.set(diff.diffId, diff)
}

function dateOf(period: string, day: number): string {
  return `${period}-${String(day).padStart(2, '0')}`
}

// ─────────────────────────────────────────────────────────────── cell classification

const FROM_TO_PATTERN = /^([01]\d|2[0-3]):([0-5]\d)-([01]\d|2[0-3]):([0-5]\d)$/

/** §2.12's `"06:00-18:00"` form — explicitly OUT OF SCOPE for the gate spec
 *  (`paste-diff-applies-nothing.spec.ts:163-168`) but named by spec.md and `grid.ts:436-460`,
 *  so it is implemented here rather than left for the spec's silence to be read as "unwanted". */
function parseFromTo(raw: string): { inAt: string; outAt: string } | null {
  const match = FROM_TO_PATTERN.exec(raw.trim())
  if (!match) return null
  const [, inH, inM, outH, outM] = match
  const inAt = `${inH}:${inM}`
  const outAt = `${outH}:${outM}`
  // manualEntrySchema's own refinement (record.ts) refuses an equal pair — neither a
  // zero-length shift nor a genuine 24 h one; falls through to the numeric/invalid path.
  if (inAt === outAt) return null
  return { inAt, outAt }
}

type Classified = {
  status: PasteRowStatus
  after: string | null
  afterSeconds: number | null
  note: string | null
  parsedInAt: string | null
  parsedOutAt: string | null
}

const DISCRETION_NOTE = 'يتجاوز ما سجّله الجهاز — يتطلّب تعليلًا ضمن سقف BR-16'

function hasDeviceEvidence(sourceFlag: SourceFlag): boolean {
  return sourceFlag === 'آلي' || sourceFlag === 'مصلح' || sourceFlag === 'مرحّل'
}

/**
 * PRECEDENCE, `grid.ts:474-477`: `locked_conflict > invalid > change > same`, with a blank
 * cell inserted between `locked` and everything else (PD-274): a pasted empty string asserts
 * NOTHING about the day, so it is `same` unconditionally — never compared to `beforeSeconds`,
 * never reaching the create path — UNLESS the day is locked, in which case the day being
 * locked is still the fact worth reporting. Compared through `Hours`/exact integer seconds —
 * never as text (`price-list-preview-diff.spec.ts`'s landed precedent for this exact defect
 * shape).
 *
 * `sourceFlag`, `deviceSeconds` and the record's own clock ends are read-only inputs used
 * to decide the NOTE (a numeric change beyond device evidence warns that BR-16 applies) and, for a
 * from-to cell, whether the pasted clock ends actually differ from what is stored — never to
 * decide the WRITE here; that split (`correction` vs `discretion`) is `apply`'s own, made
 * against a FRESH read (PD-273), not this classification's.
 */
function classifyCell(
  raw: string,
  entryDate: string,
  beforeSeconds: number | null,
  deviceSeconds: number | null,
  sourceFlag: SourceFlag | null,
  recordManualInAt: Date | null,
  recordManualOutAt: Date | null,
  locked: boolean,
): Classified {
  if (locked) {
    return {
      status: 'locked_conflict',
      after: null,
      afterSeconds: null,
      note: 'اليوم ضمن نطاق شهر مقفل — كشف يومي موقّع',
      parsedInAt: null,
      parsedOutAt: null,
    }
  }

  if (raw.trim() === '') {
    return { status: 'same', after: null, afterSeconds: null, note: null, parsedInAt: null, parsedOutAt: null }
  }

  const fromTo = parseFromTo(raw)
  if (fromTo) {
    const composed = composeFromTo(entryDate, fromTo.inAt, fromTo.outAt)
    const sameDuration = composed.deviceSeconds === beforeSeconds
    const sameInAt = recordManualInAt !== null && recordManualInAt.getTime() === Date.parse(composed.inAt)
    const sameOutAt = recordManualOutAt !== null && recordManualOutAt.getTime() === Date.parse(composed.outAt)
    if (sameDuration && sameInAt && sameOutAt) {
      return {
        status: 'same',
        after: null,
        afterSeconds: null,
        note: null,
        parsedInAt: fromTo.inAt,
        parsedOutAt: fromTo.outAt,
      }
    }
    return {
      status: 'change',
      after: hoursOf(composed.deviceSeconds),
      afterSeconds: composed.deviceSeconds,
      note: 'تصحيح أوقات البصمة',
      parsedInAt: fromTo.inAt,
      parsedOutAt: fromTo.outAt,
    }
  }

  let parsedSeconds: number
  try {
    parsedSeconds = Hours.fromDecimalHours(raw.trim()).seconds
  } catch {
    return {
      status: 'invalid',
      after: null,
      afterSeconds: null,
      note: 'قيمة غير صالحة — ليست رقم ساعات ولا نطاق زمني صحيح',
      parsedInAt: null,
      parsedOutAt: null,
    }
  }
  if (parsedSeconds < 0 || parsedSeconds > MANUAL_ENTRY_MAX_SECONDS) {
    return {
      status: 'invalid',
      after: null,
      afterSeconds: null,
      note: 'القيمة تتجاوز 24 ساعة في اليوم',
      parsedInAt: null,
      parsedOutAt: null,
    }
  }
  if (parsedSeconds === beforeSeconds) {
    return { status: 'same', after: null, afterSeconds: null, note: null, parsedInAt: null, parsedOutAt: null }
  }
  const wouldBeDiscretion = deviceSeconds !== null && sourceFlag !== null &&
    hasDeviceEvidence(sourceFlag) && parsedSeconds > deviceSeconds
  return {
    status: 'change',
    after: hoursOf(parsedSeconds),
    afterSeconds: parsedSeconds,
    note: wouldBeDiscretion ? DISCRETION_NOTE : 'قيمة جديدة من اللصق',
    parsedInAt: null,
    parsedOutAt: null,
  }
}

// ─────────────────────────────────────────────────────────── shared record/sheet reader

/** `roster-day.ts`'s own `Runner` pattern: a bare pool for a read-only call
 *  (`preview`), the ambient transaction for one that must see its own writes and nothing
 *  committed after it (`apply`'s D4 re-verification, PD-273). */
type Runner = Pick<Tx, 'query'>

type SheetWriteState = { status: DailySheetStatus; returnedInternal: boolean }

function isCellLockedForPaste(sheet: SheetWriteState | undefined): boolean {
  if (!sheet) return false
  // A returned internal approval station has temporary edit authority even while the
  // legacy daily_sheet projection still says signed. A month lock remains absolute.
  if (sheet.status === 'locked') return true
  return isLockedStatus(sheet.status) && !sheet.returnedInternal
}

async function readRecordsAndSheets(
  runner: Runner,
  scope: ScopeContext,
  departmentId: string,
  contractIds: readonly string[],
  dates: readonly string[],
): Promise<{ recordByKey: Map<string, RecordRow>; sheetByDate: Map<string, SheetWriteState> }> {
  if (contractIds.length === 0 || dates.length === 0) {
    return { recordByKey: new Map(), sheetByDate: new Map() }
  }

  // The legal entity on the request principal is authoritative even when a station
  // holder's explicit data scopes contain only the department grant. Contract rows are
  // selected from the scoped grid for preview and individually re-authorized by
  // checkManualWrite before apply reaches this reader.
  const entityReadScope: ScopeContext = {
    ...scope,
    scopes: [
      ...scope.scopes.filter((candidate) => candidate.kind !== 'legal_entity'),
      { kind: 'legal_entity', ref: scope.principal.legalEntityId },
    ],
  }

  const recordsQuery = scopedByLegalEntity(
    {
      text: `
        SELECT employment_contract_id, entry_date::text AS entry_date, id, payable_seconds,
               device_seconds, source_flag, version, manual_in_at, manual_out_at
          FROM attendance_record
         WHERE employment_contract_id = ANY($1) AND entry_date = ANY($2::date[])
      `,
      values: [contractIds, dates],
    },
    entityReadScope,
    'legal_entity_id',
  )
  const sheetQuery = scopedByLegalEntity(
    {
      text: `SELECT ds.sheet_date::text AS date, ds.status,
                    EXISTS (
                      SELECT 1
                        FROM approval_instance ai
                        JOIN approval_station station
                          ON station.id = ai.current_station_id
                         AND station.legal_entity_id = ai.legal_entity_id
                       WHERE ai.daily_sheet_id = ds.id
                         AND ai.legal_entity_id = ds.legal_entity_id
                         AND ai.state = 'returned'
                         AND station.station_kind <> 'client_rep'
                         AND station.is_external = false
                    ) AS returned_internal
               FROM daily_sheet ds
              WHERE ds.department_id = $1 AND ds.sheet_date = ANY($2::date[])`,
      values: [departmentId, dates],
    },
    entityReadScope,
    'ds.legal_entity_id',
  )

  const [{ rows: recordRows }, { rows: sheetRows }] = await Promise.all([
    runner.query<RecordRow>(recordsQuery.text, recordsQuery.values),
    runner.query<{ date: string; status: DailySheetStatus; returned_internal: boolean }>(sheetQuery.text, sheetQuery.values),
  ])

  const recordByKey = new Map(recordRows.map((row) => [`${row.employment_contract_id}|${row.entry_date}`, row]))
  const sheetByDate = new Map(sheetRows.map((row) => [row.date, {
    status: row.status,
    returnedInternal: row.returned_internal,
  }]))
  return { recordByKey, sheetByDate }
}

// ─────────────────────────────────────────────────────────────────────── preview

async function preview(input: PasteInput, rawCtx: WriteContext, scope: ScopeContext): Promise<PasteDiffPreview> {
  const ctx = rawCtx as PasteWriteContext
  const reasonCodeId = input.reason_code_id ?? null
  const note = input.note ?? null
  pruneExpiredDiffs()

  const { daysInMonth } = periodBounds(input.period)
  // PD-264: the RENDERED row order, not a bare re-query of `employment_contract` — two
  // people sharing one `name_ar` interleave under `buildGroups`'s per-person grouping in a
  // way a plain `ORDER BY person_name_ar, employment_contract_id` does not.
  const orderedContracts = await orderedGridContracts(scope, input.department, input.period, input.exceptions_only ?? false)

  const anchorIndex = orderedContracts.findIndex(
    (row) => row.employment_contract_id === input.anchor.employment_contract_id,
  )
  if (anchorIndex === -1) {
    throw new Error(`employment_contract ${input.anchor.employment_contract_id} does not exist`)
  }

  type OrderedContract = (typeof orderedContracts)[number]
  type Cell = { contract: OrderedContract; day: number; date: string; raw: string }
  const cells: Cell[] = []
  // PD-265: a cell below the grid's last row or past the month's last day is COUNTED, never
  // silently dropped — the toast reads «تم تجاهل M خلية خارج النطاق» off this number.
  let outOfRange = 0
  for (let r = 0; r < input.block.length; r += 1) {
    const contract = orderedContracts[anchorIndex + r]
    const columns = input.block[r] ?? []
    if (!contract) {
      outOfRange += columns.length
      continue
    }
    for (let c = 0; c < columns.length; c += 1) {
      const day = input.anchor.day + c
      if (day < 1 || day > daysInMonth) {
        outOfRange += 1
        continue
      }
      cells.push({ contract, day, date: dateOf(input.period, day), raw: columns[c] ?? '' })
    }
  }

  const contractIdsInBlock = [...new Set(cells.map((cell) => cell.contract.employment_contract_id))]
  const datesInBlock = [...new Set(cells.map((cell) => cell.date))]
  const storedRows = await inTransaction(async (tx) => {
    const { recordByKey, sheetByDate } = await readRecordsAndSheets(
      tx,
      scope,
      input.department,
      contractIdsInBlock,
      datesInBlock,
    )
    return await Promise.all(cells.map(async (cell): Promise<StoredRow> => {
      const record = recordByKey.get(`${cell.contract.employment_contract_id}|${cell.date}`) ?? null
      const beforeSeconds = record?.payable_seconds ?? null
      const deviceSeconds = record?.device_seconds ?? null
      const locked = isCellLockedForPaste(sheetByDate.get(cell.date))
      const classified = classifyCell(
        cell.raw,
        cell.date,
        beforeSeconds,
        deviceSeconds,
        record?.source_flag ?? null,
        record?.manual_in_at ?? null,
        record?.manual_out_at ?? null,
        locked,
      )
      let status = classified.status
      let note = classified.note
      let refusalCodes: string[] = []
      if (status === 'change') {
        const verdicts = await checkManualWrite(tx, scope, {
          contract_id: cell.contract.employment_contract_id,
          entry_date: cell.date,
          mode: record ? 'adjust' : 'create',
          ...(record ? { record_id: record.id } : {}),
          interval: classified.parsedInAt !== null && classified.parsedOutAt !== null
            ? { in_at: classified.parsedInAt, out_at: classified.parsedOutAt }
            : undefined,
          seconds: classified.parsedInAt === null ? classified.afterSeconds ?? undefined : undefined,
          reason_code_id: reasonCodeId,
          note,
        })
        refusalCodes = verdicts.map((verdict) => verdict.code)
        if (verdicts.length > 0) {
          status = refusalCodes.includes(DOMAIN_ERROR_CODES.PeriodClosed) ? 'locked_conflict' : 'invalid'
          note = verdicts[0]?.message_ar ?? note
        }
      }
      return {
        employmentContractId: cell.contract.employment_contract_id,
        personNameAr: cell.contract.person_name_ar,
        jobNo: cell.contract.job_no,
        day: cell.day,
        date: cell.date,
        raw: cell.raw,
        status,
        refusalCodes,
        before: hoursOrNull(beforeSeconds),
        beforeSeconds,
        after: classified.after,
        afterSeconds: classified.afterSeconds,
        note,
        recordId: record?.id ?? null,
        version: record?.version ?? null,
        locked,
        parsedInAt: classified.parsedInAt,
        parsedOutAt: classified.parsedOutAt,
      }
    }))
  })

  const totals: PasteDiffCounts = { same: 0, change: 0, locked_conflict: 0, invalid: 0 }
  for (const row of storedRows) totals[row.status] += 1

  const diffId = ulid()
  const expiresAt = new Date(Date.now() + DIFF_TTL_MS).toISOString()
  storeDiff({
    diffId,
    legalEntityId: ctx.legalEntityId,
    departmentId: input.department,
    period: input.period,
    anchor: input.anchor,
    reasonCodeId,
    note,
    rows: storedRows,
    totals,
    outOfRangeCellCount: outOfRange,
    expiresAt,
  })

  const wireRows: PasteDiffRow[] = storedRows.map((row) => ({
    employment_contract_id: row.employmentContractId,
    person_name_ar: row.personNameAr,
    job_no: row.jobNo,
    day: row.day,
    date: row.date,
    raw: row.raw,
    before: row.before,
    after: row.after,
    status: row.status,
    refusal_codes: row.refusalCodes,
    note: row.note,
    record_id: row.recordId,
    parsed_in_at: row.parsedInAt,
    parsed_out_at: row.parsedOutAt,
  }))

  return {
    diff_id: diffId,
    department_id: input.department,
    period: input.period,
    anchor: input.anchor,
    reason_code_id: reasonCodeId,
    note,
    rows: wireRows,
    total_row_count: storedRows.length + outOfRange,
    totals,
    out_of_range_cell_count: outOfRange,
    expires_at: expiresAt,
    written: false,
  }
}

// ───────────────────────────────────────────────────────────────────────── apply

function loadDiff(diffId: string, legalEntityId: string): StoredDiff {
  pruneExpiredDiffs()
  const diff = diffStore.get(diffId)
  if (!diff || diff.legalEntityId !== legalEntityId) {
    throw new Error(`paste diff ${diffId} does not exist`)
  }
  return diff
}

/**
 * `paste.controller.ts`'s own re-check (PD-210, the flip-controller pattern; PD-275 corrects
 * the either/or shape a first draft had). Both needs are independent: a diff whose `change`
 * rows mix an adjust-path cell and a create-path cell needs BOTH codes checked, not whichever
 * the diff "mostly" contains — an either/or read would let an actor holding only
 * `adjustment.create` slip a create-path cell through under an adjust-heavy diff, or the
 * reverse. `null` for a missing/expired/foreign diff — the controller skips the re-check
 * entirely and lets `apply`'s own 404 (`notFoundOn404`) answer, so the permission layer is
 * never the reason a foreign caller is refused; the 404 always is (PD-223).
 */
export function pasteDiffPermissionNeeds(
  diffId: string,
  legalEntityId: string,
): { needsAdjust: boolean; needsManage: boolean } | null {
  pruneExpiredDiffs()
  const diff = diffStore.get(diffId)
  if (!diff || diff.legalEntityId !== legalEntityId) return null
  const changeRows = diff.rows.filter((row) => row.status === 'change')
  return {
    needsAdjust: changeRows.some((row) => row.recordId !== null),
    needsManage: changeRows.some((row) => row.recordId === null),
  }
}

async function apply(
  diffId: string,
  input: ApplyPasteInput,
  rawCtx: WriteContext,
  scope: ScopeContext,
): Promise<PasteApplyResult> {
  const ctx = rawCtx as PasteWriteContext
  const diff = loadDiff(diffId, ctx.legalEntityId)

  if (diff.reasonCodeId !== input.reason_code_id || diff.note !== input.note) {
    throw new DomainError({
      code: DOMAIN_ERROR_CODES.PreviewStale,
      status: 409,
      messageAr: 'تغيّر سبب التعديل منذ المعاينة — أعد معاينة اللصق',
      messageEn: `paste diff ${diffId}: reason or note differs from its preview`,
      details: { diff_id: diffId },
    })
  }

  // ONE transaction for the whole apply (AD-7): the D4 re-verification below and every write
  // afterward join it, so a later row's refusal (a version conflict, a 409 on a race) rolls
  // back every row this same apply already wrote, rather than leaving a half-applied paste on
  // the table.
  const result = await inTransaction((tx) => withAttendanceSheetChangeBatch(
    tx,
    {
      legalEntityId: ctx.legalEntityId,
      actorId: ctx.actorId,
      source: 'user',
      reasonCodeId: input.reason_code_id,
    },
    async () => {
    // Scope must be decided before the scoped read can turn a foreign row into apparent
    // drift (`PreviewStale`). Reuse the shared checker, whose first verdict is the same 404
    // as a missing contract; other cell verdicts remain per-cell and are reclassified below.
    for (const row of diff.rows) {
      const verdicts = await checkManualWrite(tx, scope, {
        contract_id: row.employmentContractId,
        entry_date: row.date,
        mode: row.recordId ? 'adjust' : 'create',
        ...(row.recordId ? { record_id: row.recordId } : {}),
        reason_code_id: diff.reasonCodeId,
        note: diff.note,
      })
      if (verdicts[0]?.code === 'OutOfScope') {
        throw new Error(`employment contract ${row.employmentContractId} does not exist`)
      }
      const proposedRefusal = verdicts.find((verdict) => verdict.code === DOMAIN_ERROR_CODES.PeriodProposed)
      if (proposedRefusal) throw manualWriteRefusalError(proposedRefusal)
    }

    const contractIds = [...new Set(diff.rows.map((row) => row.employmentContractId))]
    const dates = [...new Set(diff.rows.map((row) => row.date))]
    // PD-273: re-read INSIDE the transaction, against `tx` — never `appPool()` — so this sees
    // exactly what the write below is about to see, not a snapshot taken before it.
    const { recordByKey, sheetByDate } = await readRecordsAndSheets(tx, scope, diff.departmentId, contractIds, dates)

    type Reclassified = { row: StoredRow; record: RecordRow | null; afterSeconds: number | null }
    const drifted: { employment_contract_id: string; date: string }[] = []
    let freshChangeCount = 0
    const reclassified: Reclassified[] = await Promise.all(diff.rows.map(async (row) => {
      const record = recordByKey.get(`${row.employmentContractId}|${row.date}`) ?? null
      const beforeSeconds = record?.payable_seconds ?? null
      const deviceSeconds = record?.device_seconds ?? null
      const locked = isCellLockedForPaste(sheetByDate.get(row.date))
      const classified = classifyCell(
        row.raw,
        row.date,
        beforeSeconds,
        deviceSeconds,
        record?.source_flag ?? null,
        record?.manual_in_at ?? null,
        record?.manual_out_at ?? null,
        locked,
      )
      let status = classified.status
      let refusalCodes: string[] = []
      if (status === 'change') {
        const verdicts = await checkManualWrite(tx, scope, {
          contract_id: row.employmentContractId,
          entry_date: row.date,
          mode: record ? 'adjust' : 'create',
          ...(record ? { record_id: record.id } : {}),
          interval: classified.parsedInAt !== null && classified.parsedOutAt !== null
            ? { in_at: classified.parsedInAt, out_at: classified.parsedOutAt }
            : undefined,
          seconds: classified.parsedInAt === null ? classified.afterSeconds ?? undefined : undefined,
          reason_code_id: input.reason_code_id,
          note: input.note,
        })
        refusalCodes = verdicts.map((verdict) => verdict.code)
        if (verdicts.length > 0) status = refusalCodes.includes(DOMAIN_ERROR_CODES.PeriodClosed) ? 'locked_conflict' : 'invalid'
      }
      if (status === 'change') freshChangeCount += 1

      const recordIdNow = record?.id ?? null
      const appearedOrVanished = recordIdNow !== row.recordId
      const versionMoved = record !== null && row.version !== null && record.version !== row.version
      const payableMoved = row.beforeSeconds !== beforeSeconds
      const lockedMoved = row.locked !== locked
      const statusMoved = status !== row.status || refusalCodes.join('|') !== row.refusalCodes.join('|')
      if (appearedOrVanished || versionMoved || payableMoved || lockedMoved || statusMoved) {
        drifted.push({ employment_contract_id: row.employmentContractId, date: row.date })
      }
      return {
        row: { ...row, status, refusalCodes, note: refusalCodes.length ? 'تعذّر تطبيق هذه الخلية حسب قواعد الدوام' : classified.note },
        record,
        afterSeconds: classified.afterSeconds,
      }
    }))

    if (drifted.length > 0 || freshChangeCount !== input.expected_change_count) {
      throw new DomainError({
        code: DOMAIN_ERROR_CODES.PreviewStale,
        status: 409,
        messageAr: 'تغيّرت بيانات الشهر منذ المعاينة — أعد اللصق',
        messageEn:
          `paste diff ${diffId}: the world moved since the preview — ${drifted.length} cell(s) drifted, ` +
          `expected_change_count ${input.expected_change_count} vs the diff's own recount ${freshChangeCount}`,
        details: {
          diff_id: diffId,
          expected_change_count: input.expected_change_count,
          actual_change_count: freshChangeCount,
          drifted_cells: drifted,
        },
      })
    }

    const changeRows = reclassified.filter(({ row }) => row.status === 'change')

    // BR-16: a numeric change that exceeds the record's device evidence is a discretion,
    // and a discretion needs a note to defend it. Refused BEFORE any write, naming the
    // offending (contract, date) pairs — never a 500 from `adjustRecordSchema`'s own refine
    // three calls deeper, and never a partially-applied paste.
    const discretionCells = changeRows.filter(
      ({ row, record }) =>
        row.parsedInAt === null &&
        record !== null &&
        hasDeviceEvidence(record.source_flag) &&
        row.afterSeconds !== null &&
        row.afterSeconds > record.device_seconds,
    )
    if (discretionCells.length > 0 && input.note === null) {
      throw new DomainError({
        code: DOMAIN_ERROR_CODES.ValidationFailed,
        status: 422,
        messageAr: 'بعض الخلايا تتجاوز ما سجّله الجهاز وتحتاج تعليلًا ضمن سقف BR-16',
        messageEn:
          `paste diff ${diffId}: ${discretionCells.length} change row(s) exceed device_seconds and ` +
          `need a note under BR-16, but input.note is null`,
        details: {
          diff_id: diffId,
          rows: discretionCells.map(({ row }) => ({
            employment_contract_id: row.employmentContractId,
            date: row.date,
          })),
        },
      })
    }

    const applied: PasteApplyResult['rows'][number][] = []
    for (const { row, record } of changeRows) {
      if (row.afterSeconds === null) {
        throw new Error(
          `paste diff ${diffId}: change row (${row.employmentContractId}, ${row.date}) carries no parsed value`,
        )
      }

      if (record !== null) {
        // The apply ADJUST path (`grid.ts:581`'s "created: false"). `kind` is derived per
        // cell (PD-276): a from-to correction is always `correction` (it corrects a CLOCK,
        // never grants discretionary hours); a numeric one is `discretion` only when it
        // exceeds device evidence, `correction` otherwise. `override_id`
        // stays `null` — the ceiling refusal is `GridService.adjust`'s own
        // (`manual-entry.service.ts:425-465`); this file writes none of it.
        const isDiscretion = row.parsedInAt === null &&
          hasDeviceEvidence(record.source_flag) && row.afterSeconds > record.device_seconds
        const adjustInput: AdjustRecordInput =
          row.parsedInAt !== null && row.parsedOutAt !== null
            ? {
                kind: 'correction',
                in_at: row.parsedInAt,
                out_at: row.parsedOutAt,
                reason_code_id: input.reason_code_id,
                note: input.note,
                override_id: null,
                expected_version: record.version,
              }
            : {
                kind: isDiscretion ? 'discretion' : 'correction',
                to_seconds: { seconds: row.afterSeconds },
                reason_code_id: input.reason_code_id,
                note: input.note,
                override_id: null,
                expected_version: record.version,
              }
        const writeResult = await createGridService().adjust(record.id, adjustInput, ctx)
        applied.push({
          employment_contract_id: row.employmentContractId,
          day: row.day,
          date: row.date,
          record_id: writeResult.record.id,
          before: hoursOrNull(record.payable_seconds),
          after: hoursOf(writeResult.record.payable_seconds.seconds),
          created: false,
        })
      } else {
        // The apply CREATE path (`grid.ts:486-490`, PD-126/PD-140): a numeric or from-to
        // cell on a blank day writes a NEW record through `GridService.manualEntry` — a
        // `times_unknown` record for the numeric form (`seconds` body, PD-207), a from-to
        // one with real clock times for the `"HH:mm-HH:mm"` form. Untested by the gate spec
        // (its blank days are the invalid/locked ones); reported in the task summary.
        const manualInput: ManualEntryInput =
          row.parsedInAt !== null && row.parsedOutAt !== null
            ? {
                contract_id: row.employmentContractId,
                entry_date: row.date,
                in_at: row.parsedInAt,
                out_at: row.parsedOutAt,
                accepted_suggestion: false,
                suggested_seconds: null,
                reason_code_id: input.reason_code_id,
                note: input.note,
              }
            : {
                contract_id: row.employmentContractId,
                entry_date: row.date,
                seconds: { seconds: row.afterSeconds },
                accepted_suggestion: false,
                suggested_seconds: null,
                reason_code_id: input.reason_code_id,
                note: input.note,
              }
        const writeResult = await createGridService().manualEntry(manualInput, ctx)
        applied.push({
          employment_contract_id: row.employmentContractId,
          day: row.day,
          date: row.date,
          record_id: writeResult.record.id,
          before: null,
          after: hoursOf(writeResult.record.payable_seconds.seconds),
          created: true,
        })
      }
    }

    return {
      diff_id: diffId,
      rows: applied,
      total_row_count: applied.length,
      totals: diff.totals,
      out_of_range_cell_count: diff.outOfRangeCellCount,
      trace_id: ctx.requestId,
    }
    },
  ))

  // A diff is SPENT on a successful apply (PD-277) — deleted AFTER `inTransaction` resolves,
  // never inside it, so a rolled-back apply (the 409/422 above, or a write that fails deeper)
  // leaves the diff exactly as retryable as it was. A second apply of an already-spent diff
  // then answers the SAME "does not exist" → 404 as an expired or a foreign one (PD-223).
  diffStore.delete(diffId)
  return result
}

export function createPasteServiceImpl(): PasteService {
  return { preview, apply }
}
