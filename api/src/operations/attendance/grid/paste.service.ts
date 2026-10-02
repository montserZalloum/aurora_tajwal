import { ulid } from 'ulid'
import {
  DOMAIN_ERROR_CODES,
  DomainError,
  Hours,
  MANUAL_ENTRY_MAX_SECONDS,
  type ApplyPasteInput,
  type ManualEntryInput,
  type PasteAnchor,
  type PasteApplyResult,
  type PasteDiffCounts,
  type PasteDiffPreview,
  type PasteDiffRow,
  type PasteInput,
  type PasteRowStatus,
  type SegmentInput,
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
import { effectiveSegmentPredicateForDay } from '../segments/effective-segments.js'
import { manualWriteRefusalError } from './manual-write-rules.js'
import type { ManualEntryWriteContext } from './manual-entry.service.js'
import { createPayableService } from '../records/payable.service.js'
import {
  postAdjustment,
  rederiveSegmentSeconds,
  rederiveSourceFlag,
} from '../segments/conflict-resolution.service.js'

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
  /**
   * R8's BASE: the day's EFFECTIVE SEGMENT SECONDS, summed the way every reader sums them.
   * NOT `device_seconds` — on a row whose clocks are legacy totals (`times_unknown`, WS-C1)
   * the two disagree, and a paste that chose `discretion` vs `approved_reduction` on the
   * stored column while `postAdjustment` measures on the segments would post a reduction the
   * adjustment refuses, or a raise it measures from the wrong zero. One base, both sides.
   */
  segment_seconds: number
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
  /** PD-673 §14: the cell's whole segment list, when it was a segment cell. Carried on the
   *  STORED row (not only the wire) because `apply` must write every segment of a split, and
   *  re-parsing the raw string there is how an apply reaches a different answer than the
   *  preview the operator confirmed. */
  segments: SegmentInput[] | null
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

/**
 * §14's Paste row and R8, in the grid's own cell syntax: ONE cell carries the day's WHOLE
 * segment list, `HH:mm-HH:mm` or several joined by `;` — `"08:00-12:00;14:00-18:00"` is the
 * split shift the model exists to support (D7, §16), and each `;` part is its own segment.
 *
 * THE `+` SUFFIX IS THE ONLY SPELLING OF A 24 H SEGMENT. `06:00-06:00` on its own is
 * ambiguous — it is either a zero-length shift somebody fat-fingered or a full day's
 * coverage — and the grid has no dialog to ask the question in, so the cell says which:
 * `06:00-06:00+` is 86 400 s. Equal clocks WITHOUT `+` stay refused, exactly as before this
 * change (they are `invalid`, not a silent zero), and `+` on DIFFERENT clocks is refused too:
 * `22:00-06:00+` is a client that thinks the two spellings compose, and `22:00-06:00` already
 * crosses midnight by the ordering rule without any of it.
 *
 * An overnight segment needs no marker: `out < in` is the next day, the same rule
 * `composeFromTo` applies for every other writer, so paste cannot disagree with the device
 * or the import about when midnight falls.
 */
const SEGMENT_PART_PATTERN = /^([01]\d|2[0-3]):([0-5]\d)-([01]\d|2[0-3]):([0-5]\d)(\+)?$/

/**
 * Returns the cell's segments, or `null` when the cell is not a segment cell at all. A
 * `null` is not a refusal — the caller falls through to the numeric form — while a cell that
 * LOOKS like segments and is malformed (a bad clock, an empty `;` part) refuses itself as
 * `invalid` rather than being re-read as hours, so `08:00-12:00;` cannot become "8".
 */
function parseSegments(raw: string): { segments: SegmentInput[] } | 'malformed' | null {
  const trimmed = raw.trim()
  if (!trimmed.includes(':')) return null
  const parts = trimmed.split(';')
  const segments: SegmentInput[] = []
  for (const part of parts) {
    const match = SEGMENT_PART_PATTERN.exec(part.trim())
    if (!match) return 'malformed'
    const [, inH, inM, outH, outM, fullDay] = match
    const inAt = `${inH}:${inM}`
    const outAt = `${outH}:${outM}`
    if (inAt === outAt) {
      // Equal clocks are 24 h ONLY with the explicit marker; without it the cell is refused,
      // which is what `manualEntrySchema`'s own refinement does for a single pair.
      if (fullDay !== '+') return 'malformed'
      segments.push({ in_at: inAt, out_at: outAt, ends_next_day: true })
      continue
    }
    if (fullDay === '+') return 'malformed'
    segments.push({ in_at: inAt, out_at: outAt })
  }
  return segments.length > 0 ? { segments } : 'malformed'
}

/** A segment's own seconds on `entryDate` — the same composer the C4a writers use, so a
 *  24 h paste cell and a 24 h manual entry agree on what 86 400 s means. */
function segmentSeconds(entryDate: string, segment: SegmentInput): number {
  if (segment.ends_next_day === true) return 86_400
  return composeFromTo(entryDate, segment.in_at, segment.out_at).deviceSeconds
}


type Classified = {
  status: PasteRowStatus
  after: string | null
  afterSeconds: number | null
  note: string | null
  parsedInAt: string | null
  parsedOutAt: string | null
  /**
   * PD-673 §14: the cell's WHOLE segment list when it was a segment cell. `parsedInAt`/
   * `parsedOutAt` remain the FIRST segment's ends (that is what the existing diff row shows
   * the operator), but the write needs every segment, and a split that dropped its second
   * half would silently become a shorter day.
   */
  segments: SegmentInput[] | null
  /**
   * A BARE NUMBER on a day with no record (PD-673, R8): refused with «أدخل الدخول والخروج».
   * The old path wrote a `times_unknown` record of N seconds. PD-12 is binding — manual entry
   * is from-to, never total hours — so a number on a blank day has no clocks to write, and
   * inventing them is how a 7 turned into an 07:00-14:00 the day never worked. Set here, acted
   * on in `apply` by never writing the cell at all.
   */
  numericNeedsClocks: boolean
}

const DISCRETION_NOTE = 'يتجاوز ساعات اليوم — يتطلّب تعليلًا ضمن سقف BR-16'
/** The other R8 kind: a number BELOW the day's effective segment seconds. It needs a reason
 *  code like every adjustment, but not a ceiling — it cannot add a payable hour. */
const REDUCTION_NOTE = 'تخفيض معتمد على ساعات اليوم — يتطلّب تعليلًا'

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
      segments: null,
      numericNeedsClocks: false,
    }
  }

  if (raw.trim() === '') {
    return {
      status: 'same', after: null, afterSeconds: null, note: null,
      parsedInAt: null, parsedOutAt: null, segments: null, numericNeedsClocks: false,
    }
  }

  const parsedSegments = parseSegments(raw)
  if (parsedSegments === 'malformed') {
    return {
      status: 'invalid',
      after: null,
      afterSeconds: null,
      note: 'نطاق زمني غير صحيح — اكتب «HH:mm-HH:mm» لكل فقرة، و«+» في نهاية يوم كامل 24 ساعة',
      parsedInAt: null,
      parsedOutAt: null,
      segments: null,
      numericNeedsClocks: false,
    }
  }
  if (parsedSegments) {
    const { segments } = parsedSegments
    const first = segments[0] as SegmentInput
    const totalSeconds = segments.reduce((sum, segment) => sum + segmentSeconds(entryDate, segment), 0)
    if (totalSeconds > MANUAL_ENTRY_MAX_SECONDS) {
      return {
        status: 'invalid',
        after: null,
        afterSeconds: null,
        note: 'القيمة تتجاوز 24 ساعة في اليوم',
        parsedInAt: null,
        parsedOutAt: null,
        segments: null,
        numericNeedsClocks: false,
      }
    }
    // A split day is compared on the TOTAL, not on the first pair's ends: `08:00-12:00;14:00-18:00`
    // and a single `08:00-18:00` are the same 8 h of work and the same payable figure, and a
    // diff that called the second one a change on every paste would train the supervisor to
    // ignore the dialog. A SINGLE segment keeps the stricter old test (ends AND total), which
    // is what makes a re-paste of the identical cell `same` rather than a no-op `change`.
    if (segments.length === 1) {
      const sameInAt = recordManualInAt !== null && recordManualInAt.getTime() === Date.parse(composeFromTo(entryDate, first.in_at, first.out_at).inAt)
      const sameOutAt = recordManualOutAt !== null && recordManualOutAt.getTime() === Date.parse(composeFromTo(entryDate, first.in_at, first.out_at).outAt)
      if (totalSeconds === beforeSeconds && sameInAt && sameOutAt) {
        return {
          status: 'same', after: null, afterSeconds: null, note: null,
          parsedInAt: first.in_at, parsedOutAt: first.out_at,
          segments, numericNeedsClocks: false,
        }
      }
    } else if (totalSeconds === beforeSeconds) {
      return {
        status: 'same', after: null, afterSeconds: null, note: null,
        parsedInAt: first.in_at, parsedOutAt: first.out_at,
        segments, numericNeedsClocks: false,
      }
    }
    return {
      status: 'change',
      after: hoursOf(totalSeconds),
      afterSeconds: totalSeconds,
      note: segments.length > 1
        ? `تصحيح أوقات البصمة — ${segments.length} فقرات في اليوم`
        : 'تصحيح أوقات البصمة',
      parsedInAt: first.in_at,
      parsedOutAt: first.out_at,
      segments,
      numericNeedsClocks: false,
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
      segments: null,
      numericNeedsClocks: false,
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
      segments: null,
      numericNeedsClocks: false,
    }
  }
  if (parsedSeconds === beforeSeconds) {
    return {
      status: 'same', after: null, afterSeconds: null, note: null,
      parsedInAt: null, parsedOutAt: null, segments: null, numericNeedsClocks: false,
    }
  }

  // PD-673 R8: A BARE NUMBER IS NEVER A TIME. On a day that already holds a record it is an
  // adjustment the R8 rules measure — a raise above the day's effective segment seconds is a
  // `discretion` (ceiling + note), a number below it is an `approved_reduction`. On a day with
  // NO record there is no base to measure against and nothing to reduce, so the cell is REFUSED
  // with «أدخل الدخول والخروج»: the old path wrote a `times_unknown` record of N seconds, and
  // PD-12 is binding that manual entry is from-to, never total hours.
  if (beforeSeconds === null) {
    return {
      status: 'invalid',
      after: null,
      afterSeconds: null,
      note: 'أدخل الدخول والخروج — الرقم وحده لا يكفي ليوم بلا سجل',
      parsedInAt: null,
      parsedOutAt: null,
      segments: null,
      numericNeedsClocks: true,
    }
  }
  const base = deviceSeconds ?? beforeSeconds
  const wouldBeDiscretion = parsedSeconds > base
  return {
    status: 'change',
    after: hoursOf(parsedSeconds),
    afterSeconds: parsedSeconds,
    note: wouldBeDiscretion ? DISCRETION_NOTE : REDUCTION_NOTE,
    parsedInAt: null,
    parsedOutAt: null,
    segments: null,
    numericNeedsClocks: false,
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
        SELECT r.employment_contract_id, r.entry_date::text AS entry_date, r.id, r.payable_seconds,
               r.device_seconds, r.source_flag, r.version, r.manual_in_at, r.manual_out_at,
               (SELECT COALESCE(SUM(p.duration_seconds), 0)::int
                  FROM punch_pair p
                 WHERE p.person_id = r.person_id
                   AND p.employment_contract_id = r.employment_contract_id
                   AND p.entry_date = r.entry_date
                   AND ${effectiveSegmentPredicateForDay('p')}) AS segment_seconds
          FROM attendance_record r
         WHERE r.employment_contract_id = ANY($1) AND r.entry_date = ANY($2::date[])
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
      const deviceSeconds = record?.segment_seconds ?? null
      const locked = isCellLockedForPaste(sheetByDate.get(cell.date))
      const classified = classifyCell(
        cell.raw,
        cell.date,
        beforeSeconds,
        deviceSeconds,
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
          interval: classified.segments !== null && classified.segments.length > 0 &&
            (classified.segments[0] as SegmentInput).ends_next_day !== true
            ? { in_at: classified.parsedInAt as string, out_at: classified.parsedOutAt as string }
            : undefined,
          seconds: classified.parsedInAt === null || classified.segments?.[0]?.ends_next_day === true
            ? classified.afterSeconds ?? undefined
            : undefined,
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
        segments: classified.segments,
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

/**
 * THE SEAM (PD-673 §14, R8, §16). One place that turns a cell's SEGMENT LIST into writes.
 *
 * WS-D1 adds `segments` to `POST /attendance/manual` and `PUT /attendance/{id}/segments`. Until
 * that lands on this branch, this writes the day the way the current writers allow: the FIRST
 * segment through the existing from-to path (`GridService.manualEntry` / `.adjust`, which
 * refuses equal clocks), and any FURTHER segment as its own `supervisor_typed` `punch_pair` —
 * the shape `punch_pair` has always permitted (several pairs on a day, distinct starts) and
 * the shape WS-D1's endpoint will write in ONE call. `rederiveSegmentSeconds` and
 * `rederiveSourceFlag` are re-run afterwards so the record's `device_seconds` and badge are
 * the day's SEGMENTS, never a number this file remembered.
 *
 * A 24 h segment (`06:00-06:00+`) cannot use the from-to path at all — `manualEntrySchema`
 * refuses equal clocks, which is exactly why the cell needs its `+` marker and why R1 made
 * the flag the only 24 h spelling. It therefore always takes the `punch_pair` arm, built from
 * `composeSegment`'s rule, and lands as 86 400 s on the IN clock's own `entry_date` (R1).
 */
async function writeSegmentsForDay(
  tx: Tx,
  args: {
    contractId: string
    date: string
    segments: readonly SegmentInput[]
    existingRecord: RecordRow | null
    reasonCodeId: string
    note: string | null
    actorId: string
    legalEntityId: string
  },
  ctx: WriteContext,
): Promise<{ recordId: string; payableSeconds: number }> {
  const segments = [...args.segments]
  const first = segments[0] as SegmentInput
  const rest = segments.slice(1)

  // The 24 h arm, and the "first segment needs the punch_pair insert" arm. Everything else
  // starts on the from-to path, which is the path the existing specs pin.
  const firstIsPlainPair = first.ends_next_day !== true
  let recordId: string
  let personId: string
  if (args.existingRecord !== null) {
    if (firstIsPlainPair && rest.length === 0) {
      const adjusted = await createGridService().adjust(
        args.existingRecord.id,
        {
          kind: 'correction',
          in_at: first.in_at,
          out_at: first.out_at,
          reason_code_id: args.reasonCodeId,
          note: args.note,
          override_id: null,
          expected_version: args.existingRecord.version!,
        },
        ctx,
      )
      return { recordId: adjusted.record.id, payableSeconds: adjusted.record.payable_seconds.seconds }
    }
    // A SPLIT or a 24 h restatement on a day that already holds a record: the day's clocks are
    // REPLACED, so the previous typed pair is superseded rather than added to — a split that
    // grew beside yesterday's 08:00-18:00 would pay for a day nobody worked.
    recordId = args.existingRecord.id
    personId = await personOfContract(tx, args.legalEntityId, args.contractId)
    await supersedeDayPairs(tx, personId, args.contractId, args.date)
  } else {
    // A 24 h FIRST SEGMENT ON A DAY WITH NO RECORD IS THE ONE SHAPE THIS BRANCH CANNOT
    // WRITE, and the refusal is deliberate rather than a 500 from the schema three frames
    // down. `manualEntrySchema` refuses equal clocks (PD-12's from-to arm), and creating the
    // `attendance_record` + its `punch_pair` + the payable declaration by hand here would
    // DUPLICATE the whole manual-entry write path — the roster gate, the source flag, the
    // trace — and drift from it on the next change to any of those. `POST /attendance/manual`
    // with a `segments` arm is WS-D1's, and it is the endpoint that closes this; the cell is
    // PARSED and CLASSIFIED here (so the operator sees the 24 h verdict and the bound), and
    // the write names what is missing instead of quietly dropping the day.
    if (!firstIsPlainPair) {
      throw new DomainError({
        code: DOMAIN_ERROR_CODES.ValidationFailed,
        status: 422,
        messageAr: 'يوم 24 ساعة يُسجَّل عبر مدخل الدوام اليدوي بالأوقات',
        messageEn:
          `paste diff: a 24 h segment on a day with no record needs the multi-segment manual ` +
          `entry endpoint (WS-D1: POST /attendance/manual with segments). This writer can only ` +
          `express a from-to pair, and manualEntrySchema refuses equal clocks.`,
        details: { contract_id: args.contractId, entry_date: args.date, shape: 'segments' },
      })
    }
    const created = await createGridService().manualEntry(
      {
        contract_id: args.contractId,
        entry_date: args.date,
        ...(firstIsPlainPair
          ? { in_at: first.in_at, out_at: first.out_at }
          : { in_at: first.in_at, out_at: first.out_at }),
        accepted_suggestion: false,
        suggested_seconds: null,
        reason_code_id: args.reasonCodeId,
        note: args.note,
      } satisfies ManualEntryInput,
      ctx,
    )
    recordId = created.record.id
    personId = await personOfContract(tx, args.legalEntityId, args.contractId)
  }

  // Every segment past the first, plus a 24 h FIRST (which the from-to path cannot express).
  const directSegments = firstIsPlainPair && args.existingRecord === null ? rest : segments
  for (const segment of directSegments) {
    await insertTypedSegment(tx, {
      legalEntityId: args.legalEntityId,
      personId,
      contractId: args.contractId,
      entryDate: args.date,
      segment,
      reasonCodeId: args.reasonCodeId,
      note: args.note,
      actorId: args.actorId,
    })
  }

  await rederiveSegmentSeconds(tx, personId, args.contractId, args.date)
  await rederiveSourceFlag(tx, personId, args.contractId, args.date)
  const trace = await createPayableService().payable(recordId)
  return { recordId, payableSeconds: trace.payable_seconds.seconds }
}

async function personOfContract(tx: Tx, legalEntityId: string, contractId: string): Promise<string> {
  const { rows } = await tx.query<{ person_id: string }>(
    `SELECT person_id FROM employment_contract WHERE id = $1 AND legal_entity_id = $2`,
    [contractId, legalEntityId],
  )
  const personId = rows[0]?.person_id
  if (!personId) throw new Error(`employment contract ${contractId} does not exist`)
  return personId
}

/** Supersede the day's typed pairs when a paste RESTATES the day. The pointer column is
 *  `superseded_by_pair_id` (NOT a `superseded_at` timestamp — `effective-segments.ts:35-49`
 *  filters on the pointer, so a timestamp here would leave the old pair looking effective).
 *  Device pairs are left alone: they are evidence, and C4a's T-6 is the act that replaces
 *  those. */
async function supersedeDayPairs(tx: Tx, personId: string, contractId: string, entryDate: string): Promise<void> {
  await tx.query(
    `UPDATE punch_pair
        SET superseded_by_pair_id = '-', version = version + 1
      WHERE person_id = $1 AND employment_contract_id = $2 AND entry_date = $3::date
        AND superseded_by_pair_id IS NULL
        AND held_by_item_id IS NULL
        AND origin IN ('supervisor_typed', 'roster_suggestion_accepted')`,
    [personId, contractId, entryDate],
  )
}

/** One `supervisor_typed` `punch_pair`, in C4a's insert shape: no device events kept, so the
 *  origin says a person typed it and 1150's `punch_pair_acceptance_is_recorded` trigger then
 *  REQUIRES `accepted_by`/`accepted_at` — which is why the actor is stamped, not left null. */
async function insertTypedSegment(
  tx: Tx,
  args: {
    legalEntityId: string
    personId: string
    contractId: string
    entryDate: string
    segment: SegmentInput
    reasonCodeId: string | null
    note: string | null
    actorId: string
  },
): Promise<string> {
  const id = ulid()
  const inAt = args.segment.ends_next_day === true
    ? new Date(`${args.entryDate}T${args.segment.in_at}:00+03:00`)
    : new Date(composeFromTo(args.entryDate, args.segment.in_at, args.segment.out_at).inAt)
  const outAt = args.segment.ends_next_day === true
    ? new Date(inAt.getTime() + 24 * 3600 * 1000)
    : new Date(composeFromTo(args.entryDate, args.segment.in_at, args.segment.out_at).outAt)
  const seconds = Math.round((outAt.getTime() - inAt.getTime()) / 1000)
  await tx.query(
    `INSERT INTO punch_pair
       (id, legal_entity_id, in_event_id, in_event_punched_at, out_event_id, out_event_punched_at,
        in_at, out_at, entry_date, duration_seconds, pairing_method, origin, confidence,
        person_id, employment_contract_id, reason_code_id, note, created_by, accepted_by, accepted_at)
     VALUES ($1, $2, NULL, NULL, NULL, NULL, $3::timestamptz, $4::timestamptz, $5::date, $6,
             'manual', 'supervisor_typed', 'manual', $7, $8, $9, $10, $11, $11, now())`,
    [
      id, args.legalEntityId, inAt.toISOString(), outAt.toISOString(), args.entryDate, seconds,
      args.personId, args.contractId, args.reasonCodeId, args.note, args.actorId,
    ],
  )
  return id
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

    type Reclassified = {
      row: StoredRow
      record: RecordRow | null
      afterSeconds: number | null
      segments: SegmentInput[] | null
    }
    const drifted: { employment_contract_id: string; date: string }[] = []
    let freshChangeCount = 0
    const reclassified: Reclassified[] = await Promise.all(diff.rows.map(async (row) => {
      const record = recordByKey.get(`${row.employmentContractId}|${row.date}`) ?? null
      const beforeSeconds = record?.payable_seconds ?? null
      const deviceSeconds = record?.segment_seconds ?? null
      const locked = isCellLockedForPaste(sheetByDate.get(row.date))
      const classified = classifyCell(
        row.raw,
        row.date,
        beforeSeconds,
        deviceSeconds,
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
          interval: classified.segments !== null && classified.segments.length > 0 &&
            (classified.segments[0] as SegmentInput).ends_next_day !== true
            ? { in_at: classified.parsedInAt as string, out_at: classified.parsedOutAt as string }
            : undefined,
          seconds: classified.parsedInAt === null || classified.segments?.[0]?.ends_next_day === true
            ? classified.afterSeconds ?? undefined
            : undefined,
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
        segments: classified.segments,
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
    // R8: the ceiling and the note apply on EVERY ORIGIN. Gating this on device evidence is
    // what PD-615/PD-270 did, and it is exactly backwards — those rows hold TYPED or
    // SUGGESTED hours, so a raise on them is still a number a person decided. Leaving the
    // `آلي/مصلح/مرحّل` test in place lets a raise on a `يدوي` day reach `postAdjustment` with
    // `note: null` and come back as a 500 from `attendance_adjustment_discretion_has_reason`
    // instead of the 422 this block exists to give.
    const discretionCells = changeRows.filter(
      ({ row, record }) =>
        row.parsedInAt === null &&
        record !== null &&
        row.afterSeconds !== null &&
        row.afterSeconds > record.segment_seconds,
    )
    if (discretionCells.length > 0 && input.note === null) {
      throw new DomainError({
        code: DOMAIN_ERROR_CODES.ValidationFailed,
        status: 422,
        messageAr: 'بعض الخلايا تتجاوز ما سجّله الجهاز وتحتاج تعليلًا ضمن سقف BR-16',
        messageEn:
          `paste diff ${diffId}: ${discretionCells.length} change row(s) exceed the day's effective segment seconds and ` +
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
    for (const { row, record, segments } of changeRows) {
      if (row.afterSeconds === null) {
        throw new Error(
          `paste diff ${diffId}: change row (${row.employmentContractId}, ${row.date}) carries no parsed value`,
        )
      }

      if (record !== null) {
        if (segments !== null) {
          // A SEGMENT CELL ON AN EXISTING RECORD: the day's clocks are being restated, which
          // is a `correction` (it changes WHAT HAPPENED, never how much is payable beyond it),
          // and R8's rules still measure the day afterwards. The multi-segment body is the
          // seam's, so the write shape is in ONE place for WS-D1 to replace.
          const writeResult = await writeSegmentsForDay(tx, {
            contractId: row.employmentContractId,
            date: row.date,
            segments,
            existingRecord: record,
            reasonCodeId: input.reason_code_id,
            note: input.note,
            actorId: ctx.actorId,
            legalEntityId: ctx.legalEntityId,
          }, ctx)
          applied.push({
            employment_contract_id: row.employmentContractId,
            day: row.day,
            date: row.date,
            record_id: writeResult.recordId,
            before: hoursOrNull(record.payable_seconds),
            after: hoursOf(writeResult.payableSeconds),
            created: false,
          })
          continue
        }
        // A BARE NUMBER ON AN EXISTING RECORD IS R8, NEVER A `to_seconds` WRITE (PD-673).
        // The old path called `GridService.adjust` with `to_seconds` and derived `correction`
        // vs `discretion` from device evidence — which R8 REVERSES: the base is the day's
        // EFFECTIVE SEGMENT SECONDS on every origin, so a raise is a `discretion` (ceiling +
        // note) everywhere and a lower number is an `approved_reduction`. Both go through
        // C4a's `postAdjustment`, which is where the ceiling and the reduction check live.
        const base = record.segment_seconds
        const isDiscretion = row.afterSeconds > base
        const adjustment = await postAdjustment(
          record.id,
          {
            kind: isDiscretion ? 'discretion' : 'approved_reduction',
            to_seconds: { seconds: row.afterSeconds },
            reason_code_id: input.reason_code_id,
            note: input.note,
            override_id: null,
            expected_version: record.version,
          },
          ctx,
          scope,
        )
        applied.push({
          employment_contract_id: row.employmentContractId,
          day: row.day,
          date: row.date,
          record_id: adjustment.record.id,
          before: hoursOrNull(record.payable_seconds),
          after: hoursOf(adjustment.record.payable_seconds),
          created: false,
        })
      } else {
        // The apply CREATE path (`grid.ts:486-490`, PD-126/PD-140). PD-673: a BARE NUMBER no
        // longer reaches here — `classifyCell` refuses it as `invalid` («أدخل الدخول والخروج»)
        // so the `seconds` body below is unreachable for a numeric cell, and a segment cell is
        // the only thing that creates a record from a paste.
        if (segments === null) {
          throw new Error(
            `paste diff ${diffId}: change row (${row.employmentContractId}, ${row.date}) has no ` +
            `segments and no record — a bare number on a blank day is refused as invalid`,
          )
        }
        const writeResult = await writeSegmentsForDay(tx, {
          contractId: row.employmentContractId,
          date: row.date,
          segments,
          existingRecord: null,
          reasonCodeId: input.reason_code_id,
          note: input.note,
          actorId: ctx.actorId,
          legalEntityId: ctx.legalEntityId,
        }, ctx)
        applied.push({
          employment_contract_id: row.employmentContractId,
          day: row.day,
          date: row.date,
          record_id: writeResult.recordId,
          before: null,
          after: hoursOf(writeResult.payableSeconds),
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
