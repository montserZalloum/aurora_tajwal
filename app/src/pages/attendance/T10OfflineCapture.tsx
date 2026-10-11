import { useEffect, useMemo, useState } from 'react'
import { ulid } from 'ulid'
import {
  CloudOff, Wifi, CheckCheck, Users, Inbox, Sparkles, RotateCcw, Lock, AlertTriangle,
  ListChecks, HardDriveDownload, KeyRound, DatabaseZap, RefreshCcw,
} from 'lucide-react'
import type {
  AttendanceDayKind,
  AttendanceSegment,
  SegmentInput,
  SuggestedSegment,
} from '@tajwal/contracts'
import { Page, Control, ControlSelect, EmptyState } from '../../ui/Page'
import { Card, KpiCard, Callout } from '../../ui/Card'
import { DataTable, type Col } from '../../ui/DataTable'
import { Num, Code } from '../../ui/Num'
import { Badge, StatusDot } from '../../ui/Badge'
import { Button } from '../../ui/Button'
import { Field, Select, Textarea } from '../../ui/Field'
import { Modal } from '../../ui/Modal'
import { cn } from '../../lib/utils'
import { fmtDate, fmtDateTime, dayOfWeekAr } from '../../lib/format'
import { AttendanceSegmentSheet } from './AttendanceSegmentSheet'
import { SegmentCell } from './SegmentCell'
import { draftOfSuggestion, emptyDraft, isDraftComplete, type SegmentDraft } from './segment-rows'
import { useReferenceSlice } from '../../api/sync'
import {
  ammanDate,
  buildCaptureCommands,
  effectiveNow,
  effectiveSiteId,
  enqueueCommands,
  sliceVerdict,
  storeSlice,
  useCachedSlice,
  useDevice,
  useNow,
  useOnline,
  useOutbox,
  useOutboxDepth,
  usePendingSheetCount,
  useReceipts,
  type CaptureRowInput,
} from '../../pwa'
import type { ScreenDef } from '../../nav/screens'
import { TESTIDS } from '../../testids'

/**
 * T-10 «الالتقاط دون اتصال» — the supervisor's working surface where «ما فيها بث»
 * (spec.md §2.15, §5's T-10/T-11 row; PRD §7.2; sync.ts:202-268). WIRED (P3-T19, lane A).
 *
 * EVERYTHING renders from the device's own stores — the Dexie `cache` (the reference slice,
 * disposable) and the Dexie `outbox` (sacred) — never from `packages/seed-data`:
 *
 *   SITE        `effectiveSiteId(useDevice())` — shown, not picked (provisioning sets it on
 *               T-11). No `GET /api/sites` on this screen.
 *   COHORT      `useCachedSlice(site, null)` — the slice's contracts, joined to its employees
 *               and roster days. The row unit is the CONTRACT (§2.12, sync.ts:217-221).
 *   REFRESH     on mount and on «تحديث الشريحة», if online: `GET /sync/reference-data` →
 *               `storeSlice(...)`. A 404 (the server knows no such site — PD-305) or a
 *               rejected fetch draws a callout; the cache keeps rendering regardless. That
 *               is the whole point.
 *   SIGN-OFF    builds commands with `buildCaptureCommands(...)` and `enqueueCommands(...)` —
 *               NOTHING is posted from T-10 (spec.md:415 «outbox written first»).
 *
 * THE VERDICT'S CLOCK: the server's own `age` at the response plus the time elapsed on this
 * device since it stored the slice (`staleness.ts` — the tablet's clock supplies a duration
 * only, never an instant: «a device that has been off the network for ten days is a device
 * whose clock nobody has checked», sync.ts:300-306). The slice's own `stale` is never
 * overturned. PAST THE WINDOW, CAPTURE
 * STILL WORKS — what degrades is the fill: greyed with its age, never pre-applied, and the
 * record is «يدوي» (PRD.md:2276 verbatim; sync.ts:316-321).
 *
 * PD-673 R1 (study §14, §16, §20): THE ROW IS T-2's ROW. `الساعات المسجَّلة` renders
 * `SegmentCell` and the pencil opens `AttendanceSegmentSheet` — the same two controls, the
 * same Arabic, the same `data-testid`s under this screen's own `TESTIDS.t10` keys, because a
 * queued row a supervisor has not yet been able to sync is the same act as an online one.
 * The DECIMAL HOURS field this screen used to type is gone: a man who clocked in at 06:00
 * and out at 15:30 was recorded offline as «9.5» and only ever re-validated as a NUMBER on
 * replay. `buildCaptureCommands` sends `segments` (HH:mm pairs) and `suggested_seconds:
 * null`, so nothing on this screen is allowed to hold a number where a clock belongs.
 */

/** `TESTIDS.t10` has no `segmentStartsNextDay` yet (testids.ts is not this slice's file), and
 *  `AttendanceSegmentSheet` names every control it renders — so the one missing id is spelled
 *  here rather than borrowed from `TESTIDS.t2`, which would put a T-2 id on a T-10 dialog. */
const T10_SEGMENT_STARTS_NEXT_DAY = 't10-segment-starts-next-day'

/** Every covered day from covers_from to covers_to, inclusive — UTC stepping on date
 *  strings, never local-midnight arithmetic. */
function coveredDays(from: string, to: string): string[] {
  const days: string[] = []
  const start = Date.parse(`${from}T00:00:00Z`)
  const end = Date.parse(`${to}T00:00:00Z`)
  if (Number.isNaN(start) || Number.isNaN(end) || start > end) return []
  for (let t = start; t <= end; t += 86_400_000) {
    days.push(new Date(t).toISOString().slice(0, 10))
  }
  return days
}

type SheetRow = {
  contractId: string
  personId: string
  name: string
  jobNo: string
  jobTitle: string | null
  patternCode: string | null
  patternName: string | null
  /** R11: what the slice SHOWED for this (contract, date) as SEGMENTS — the offline field is
   *  RENAMED `suggested_segments` (`sync.ts:299-320`), never the online `segments` name. */
  suggestedSegments: readonly SuggestedSegment[] | null
  /** The slice's own hours text for the «المقترح» column — the server's number, verbatim.
   *  Nothing is derived from it: R1's outbox carries segments, never seconds. */
  suggestedHours: string | null
  dayKind: AttendanceDayKind | null
  /** An approved leave day renders «إجازة معتمدة» read-only and produces no command. */
  onLeave: boolean
  /**
   * PD-673 R9, on the row rather than on the cell: an exempt contract-day renders «معفى من
   * البصمة» with nothing to fill (§12.1). Read off the slice's own `contract_exempt`, never
   * guessed from «no proposal» — the roster rosters everybody, so an exempt day can carry a
   * proposal and still have no attendance to correct.
   */
  contractExempt: boolean
}

type RowStatus = 'suggested' | 'manual' | 'empty' | 'leave'

/** THE PRE-FILL IS DERIVED, NEVER STORED: FRESH slice ⇒ the row starts on the slice's own
 *  proposed PAIRS; STALE ⇒ it starts EMPTY (PRD.md:2276: «the suggested fill is shown greyed
 *  with its age rather than pre-applied»); a leave or rest day starts empty too, and empty is
 *  an answer (§2.10) rather than a missing record. */
function defaultDrafts(row: SheetRow, fresh: boolean): SegmentDraft[] {
  if (!fresh || row.onLeave) return []
  return (row.suggestedSegments ?? []).map(draftOfSuggestion)
}

/**
 * «IS THIS ROW STILL THE ROSTER'S PROPOSAL?» — the SAME rule `capture.ts` applies before it
 * sets `accepted_suggestion`, pair for pair and clock for clock, so the «الحالة» column can
 * never say «مقترح» over a payload the server will record as «يدوي» (D2 hangs the origin on
 * that one flag).
 */
function isUntouchedProposal(drafts: readonly SegmentDraft[], proposal: readonly SegmentDraft[]): boolean {
  if (drafts.length !== proposal.length) return false
  return drafts.every((draft, i) => {
    const proposed = proposal[i]
    return proposed !== undefined && draft.in_at === proposed.in_at && draft.out_at === proposed.out_at
  })
}

/**
 * THE DRAFTS AS THE SHARED CELL RENDERS THEM.
 *
 * `SegmentCell` reads a supervisor's own pair off `AttendanceSegment.in_at` through
 * `ammanClockOf` (`segment-rows.ts:66-69`), and that helper's `at === -1` branch is exactly
 * the clock case: it slices the first five characters of a string that carries no `T`. The
 * cell therefore renders `HH:mm` correctly, and composing an ISO instant here is not an
 * option anyway — `composeFromTo` (PD-272) lives on the server (`api/src/operations/
 * attendance/offline/offline-capture.ts:216`) and a client that grew a second copy of the
 * Amman rule is the duplication `segment-rows.ts` exists to prevent. DISPLAY ONLY: the wire
 * still carries `HH:mm` (`toSegmentInputs`).
 *
 * `origin` is `supervisor_typed` on purpose — these are a supervisor's own clocks, and D2 is
 * explicit that a row the roster proposed may only read «مقترح» while the flag that says so
 * (`accepted_suggestion`) is true.
 */
function cellSegmentsFor(row: SheetRow, drafts: readonly SegmentDraft[]): AttendanceSegment[] {
  return drafts.map((draft, index) => ({
    pair_id: `${row.contractId}-${index}`,
    in_at: draft.in_at,
    out_at: draft.out_at,
    origin: 'supervisor_typed',
    // R1's own spelling, read off the draft rather than recomposed: the flag is 24 h, and an
    // out that reads earlier than the in already means the next day (`segmentDaySpan`).
    crosses_midnight: draft.ends_next_day || draft.out_at <= draft.in_at,
  }))
}


export default function Screen({ screen }: { screen: ScreenDef }) {
  const online = useOnline()
  const device = useDevice()
  const site = effectiveSiteId(device)
  /** undefined = the tablet is still reading its own disk; null = it holds no slice. */
  const cached = useCachedSlice(site, null)
  const slice = cached?.slice ?? null

  // The refresh path — the cache is the render source; a successful fetch is STORED and the
  // live query above re-renders. The hook stores nothing itself (api/sync.ts:82-83).
  // PD-445: `deviceClientId` names the tablet so the fresh slice is ISSUED TO it — omitted,
  // the replay of every capture against it 404s. `device === undefined` (the row is still
  // being read) keeps the query disabled, so the very first request never goes out without
  // the id (PD-291's disabled-until-known, applied here to the id rather than a whole button).
  const sliceQuery = useReferenceSlice(
    { site, coversDays: 7, deviceClientId: device?.device_client_id },
    { enabled: online && device !== undefined && !!site },
  )
  useEffect(() => {
    const data = sliceQuery.data
    if (data) void storeSlice(data)
  }, [sliceQuery.data])

  // The server's age at the response PLUS what elapsed on this device since it stored it
  // (staleness.ts) — so a tablet ten days out sees the age cross the window at the site.
  const now = useNow()
  const verdict = useMemo(
    () => (cached ? sliceVerdict(cached.slice, cached.stored_at, now) : null),
    [cached, now],
  )

  // «Today» in Asia/Amman by the SERVER's clock as this device best knows it (server_time of
  // the slice plus what elapsed here since it was stored) — a tablet whose own clock is a day
  // off must not file a sheet under the wrong date. With no slice, the device's clock is all
  // there is.
  const today = ammanDate(cached ? effectiveNow(cached.slice.server_time, cached.stored_at, now) : now)
  const coveredDayList = useMemo(() => (slice ? coveredDays(slice.covers_from, slice.covers_to) : []), [slice])
  // Today is ALWAYS offered, covered or not: a tablet past its slice's coverage still has a
  // sheet to sign today — it simply has no suggestion for it (found in review: the old
  // fallback to covers_to filed every capture under the slice's last day, silently).
  const days = useMemo(
    () => (coveredDayList.includes(today) ? coveredDayList : [...coveredDayList, today]),
    [coveredDayList, today],
  )
  const [pickedDay, setPickedDay] = useState<string | null>(null)
  const sheetDate = pickedDay !== null && days.includes(pickedDay) ? pickedDay : today
  const dayCovered = coveredDayList.includes(sheetDate)

  // The department picker sends IDS (PD-286): the slice carries (id, name_ar) pairs offline.
  const departments = useMemo(() => {
    if (!slice) return []
    const seen = new Map<string, string>()
    for (const contract of slice.contracts) {
      if (!seen.has(contract.department_id)) seen.set(contract.department_id, contract.department_name_ar)
    }
    return [...seen.entries()].map(([id, nameAr]) => ({ id, nameAr }))
  }, [slice])
  const manualReasonRows = useMemo(
    () => (slice?.reason_codes ?? []).filter((reason) => reason.applies_to.includes('attendance_correction')),
    [slice],
  )
  const [pickedDept, setPickedDept] = useState<string | null>(null)
  const departmentId =
    pickedDept !== null && departments.some((d) => d.id === pickedDept)
      ? pickedDept
      : (departments[0]?.id ?? null)
  const departmentName = departments.find((d) => d.id === departmentId)?.nameAr ?? null

  const rows = useMemo<SheetRow[]>(() => {
    if (!slice || departmentId === null) return []
    const out: SheetRow[] = []
    for (const contract of slice.contracts) {
      if (contract.department_id !== departmentId) continue
      const employee = slice.employees.find((e) => e.person_id === contract.person_id)
      const rosterDay = slice.roster_days.find(
        (d) => d.employment_contract_id === contract.employment_contract_id && d.date === sheetDate,
      )
      out.push({
        contractId: contract.employment_contract_id,
        personId: contract.person_id,
        name: employee?.name_ar ?? '—',
        jobNo: employee?.job_no ?? '—',
        jobTitle: employee?.job_title_ar ?? null,
        patternCode: contract.pattern_code,
        patternName: contract.pattern_name_ar ?? null,
        // `suggested_segments`, NEVER `segments`: the offline field was RENAMED so a queued
        // command's `payload.segments` can never be confused with what the slice SHOWED
        // (`sync.ts:299-320`).
        suggestedSegments: rosterDay?.suggested_segments ?? null,
        suggestedHours: rosterDay?.suggested_hours ?? null,
        dayKind: rosterDay?.kind ?? null,
        onLeave: slice.leave_days.some(
          (l) => l.person_id === contract.person_id && l.date === sheetDate,
        ),
        contractExempt: rosterDay?.contract_exempt ?? false,
      })
    }
    return out
  }, [slice, departmentId, sheetDate])

  // The clock pair's state is the DRAFTS the supervisor typed or accepted, per contract id —
  // never a parsed number. The wire shape is built once, at sign-off, by `toSegmentInputs`.
  // One bucket per (department, date), ALL kept: switching department or day and back finds
  // the typing where it was left, and a refreshed slice (a new generated_at) never wipes what
  // was typed — a typed pair is «يدوي» whatever the roster now says (found in review: one
  // bucket keyed on the slice lost the other department's typing on the first keystroke, and
  // a refresh pre-filled proposals over the supervisor's own clocks).
  const bucketKey = `${departmentId ?? 'no-dept'}|${sheetDate}`
  type Bucket = { fresh: boolean; drafts: Record<string, SegmentDraft[]> }
  const [buckets, setBuckets] = useState<Record<string, Bucket>>({})
  const staleNow = verdict !== null && verdict.stale
  // The pre-fill decision is taken ONCE per bucket, when the sheet is first shown: a slice
  // that crosses the window while the supervisor is reviewing a pre-filled sheet does not
  // blank the rows under him (the record is still filed as the verdict stands at sign-off).
  // Opened here, during render, the documented way to derive state from a prop change.
  if (verdict !== null && buckets[bucketKey] === undefined) {
    setBuckets((prev) => (prev[bucketKey] ? prev : { ...prev, [bucketKey]: { fresh: !staleNow, drafts: {} } }))
  }
  const bucket = buckets[bucketKey]
  const activeDrafts = bucket?.drafts ?? null
  const fresh = bucket?.fresh ?? !staleNow
  const draftsFor = (row: SheetRow): SegmentDraft[] => activeDrafts?.[row.contractId] ?? defaultDrafts(row, fresh)
  function setDrafts(contractId: string, drafts: SegmentDraft[]) {
    setBuckets((prev) => {
      const current = prev[bucketKey] ?? { fresh, drafts: {} }
      return { ...prev, [bucketKey]: { ...current, drafts: { ...current.drafts, [contractId]: drafts } } }
    })
  }

  function statusOf(row: SheetRow): RowStatus {
    if (row.onLeave) return 'leave'
    const complete = draftsFor(row).filter(isDraftComplete)
    if (complete.length === 0) return 'empty'
    // Untouched fresh proposal ⇒ «مقترح»; anything the supervisor typed — or anything at all
    // on a stale slice, which pre-fills nothing — ⇒ «يدوي». «معدّل» is not a SOURCE_FLAGS value
    // (enums.ts:150) and appears nowhere on this screen.
    const proposal = (row.suggestedSegments ?? []).map(draftOfSuggestion)
    if (fresh && row.suggestedSegments !== null && isUntouchedProposal(complete, proposal)) return 'suggested'
    return 'manual'
  }


  // ── the segment row's two acts (PD-673 R1, study §20) ─────────────────────────────────

  /** Which row the shared multi-segment editor is open on, and the drafts it opened with. */
  const [segmentEntry, setSegmentEntry] = useState<{ contractId: string; drafts: SegmentDraft[] } | null>(null)

  /**
   * ENTER OR TAP ON THE PREFILLED PAIR — «حفظ والتالي» without a button, on a row that has not
   * reached the server yet. The pair is stored in the bucket and nothing is posted: the outbox
   * is written at sign-off, and only from here (spec.md:415).
   *
   * IT REPLACES THE ROW, exactly as `SegmentCell`'s fast path does on T-2: the cell hands back
   * ONE draft, so a row the supervisor split into two periods and then accepted on the fast
   * path is recorded as its first pair. The split stays in the sheet, which is where it was
   * typed.
   */
  function acceptDraft(contractId: string, draft: SegmentDraft) {
    if (locked) return
    setDrafts(contractId, [draft])
  }

  /** Open the shared editor on the row's own drafts, or on the roster's proposal, or empty. */
  function openSegmentSheet(row: SheetRow) {
    if (locked || row.onLeave) return
    const own = draftsFor(row)
    setSegmentEntry({
      contractId: row.contractId,
      drafts: own.length > 0 ? own : [emptyDraft()],
    })
  }

  /**
   * The sheet's save: the WHOLE segment set for that row, one write. `segments` REPLACES rather
   * than appends (`putRecordSegmentsSchema`), and a one-period row takes the same path because
   * «the sheet saved one pair» and «Enter accepted one pair» are the same record.
   */
  function saveSegmentSheet(segments: SegmentInput[]) {
    if (!segmentEntry || locked) return
    setDrafts(
      segmentEntry.contractId,
      segments.map((segment) => ({
        in_at: segment.in_at,
        out_at: segment.out_at,
        ends_next_day: segment.ends_next_day === true,
        starts_next_day: segment.starts_next_day === true,
      })),
    )
    setSegmentEntry(null)
  }

  // ── the outbox-derived state: lock and KPIs are the SAME rows T-11 renders ──────────────
  const outboxRows = useOutbox()
  const receipts = useReceipts(50)
  const rejectedSheetReceipts = (receipts ?? []).filter((receipt) => receipt.kind === 'sheet_sign' && receipt.result === 'rejected')
  const outboxDepthValue = useOutboxDepth()
  const pendingSheetCountValue = usePendingSheetCount()
  // LOCKED = the outbox already holds a sheet_sign for this (department, date) — derived,
  // never a local Set, so a restart or another tab cannot unlock what was signed.
  const locked = (outboxRows ?? []).some(
    (r) =>
      r.command.kind === 'sheet_sign' &&
      r.command.department_id === departmentId &&
      r.command.sheet_date === sheetDate,
  )
  const pendingSheetRows = (outboxRows ?? []).flatMap((r) =>
    r.command.kind === 'sheet_sign' ? [{ key: r.command.idempotency_key, command: r.command, enqueuedAt: r.enqueued_at }] : [],
  )

  let editedCount = 0
  let recordedCount = 0
  for (const row of rows) {
    if (statusOf(row) === 'empty' || statusOf(row) === 'leave') continue
    recordedCount += 1
    if (statusOf(row) === 'manual') editedCount += 1
  }

  // At least ONE recorded row: a stale slice pre-fills nothing, and signing an all-empty sheet
  // would lock the department for the shift with nobody's day on it (found in review). There is
  // no invalid-value gate any more — the shared sheet validates with `segmentInputsSchema`, so
  // a half-typed pair can never be saved, and a row with no complete pair queues no command.
  const signOffReady = slice !== null && departmentId !== null && !locked && recordedCount > 0

  const [confirmOpen, setConfirmOpen] = useState(false)
  const [signNote, setSignNote] = useState('')
  const [submitting, setSubmitting] = useState(false)
  const [signError, setSignError] = useState<string | null>(null)
  const [manualReasonCodeId, setManualReasonCodeId] = useState('')
  const [manualReasonNote, setManualReasonNote] = useState('')
  const selectedManualReason = manualReasonRows.find((reason) => reason.id === manualReasonCodeId) ?? null
  const [justQueued, setJustQueued] = useState(false)
  useEffect(() => {
    if (!justQueued) return
    const t = setTimeout(() => setJustQueued(false), 4000)
    return () => clearTimeout(t)
  }, [justQueued])

  async function confirmSignOff() {
    // Re-entry guard: a double tap must not enqueue the sheet twice (found in review).
    if (!slice || !departmentId || !verdict || submitting) return
    if (editedCount > 0 && selectedManualReason === null) {
      setSignError('اختر سبب إدخال الدوام')
      return
    }
    if (editedCount > 0 && selectedManualReason?.requires_note && manualReasonNote.trim() === '') {
      setSignError('أضف ملاحظة لهذا السبب قبل الحفظ')
      return
    }
    setSubmitting(true)
    setSignError(null)
    try {
      const captureRows: CaptureRowInput[] = rows.map((row) => ({
        employment_contract_id: row.contractId,
        // R1: the row's own CLOCKS, and never a duration. A leave day contributes nothing —
        // its record exists and is approved, so there is no intention to replay.
        segments: row.onLeave ? null : draftsFor(row),
        // What the SLICE showed, under the name the slice itself uses offline.
        suggested_segments: row.onLeave ? null : row.suggestedSegments,
      }))
      const commands = buildCaptureCommands({
        slice: { reference_slice_id: slice.reference_slice_id },
        department_id: departmentId,
        sheet_date: sheetDate,
        rows: captureRows,
        captured_at: new Date().toISOString(),
        stale: verdict.stale,
        signed_by: null,
        note: signNote.trim() || null,
        reasonCodeId: selectedManualReason?.id ?? null,
        reasonNote: manualReasonNote,
        reasonRequiresNote: selectedManualReason?.requires_note ?? false,
        newKey: ulid,
      })
      // The outbox is written FIRST and nothing is posted from here (spec.md:415).
      await enqueueCommands(commands)
      setConfirmOpen(false)
      setSignNote('')
      setJustQueued(true)
    } catch (error) {
      // The store refused (quota, a closed database, a duplicate key): the modal stays open
      // and says so — a supervisor must never wonder whether the sheet was saved.
      setSignError(error instanceof Error ? error.message : String(error))
    } finally {
      setSubmitting(false)
    }
  }

  const cols: Col<SheetRow>[] = [
    { key: 'i', header: '#', width: '32px', align: 'center', render: (_r, i) => <span className="text-slate-400">{i + 1}</span> },
    {
      key: 'emp', header: 'الموظف', render: (r) => (
        <div>
          <div className="font-bold text-slate-800">{r.name}</div>
          <div className="text-[11px] text-slate-500">
            {r.jobTitle ?? '—'} — <Code>{r.jobNo}</Code>
            {/* sync.ts:227-229 — the pattern the suggestion came from, so «why does it say
                9.5» is answerable with no network. */}
            {r.patternCode !== null && <> · <span className="font-semibold text-slate-700">{r.patternName ?? '—'}</span> <Code>{r.patternCode}</Code></>}
          </div>
        </div>
      ),
    },
    {
      key: 'sug', header: 'المقترح', align: 'center', render: (r) => {
        if (r.suggestedHours === null) {
          // §2.10: null IS the answer on a راحة / عطلة رسمية day — «—», no pre-fill, and the
          // kind badge explains the null rather than a number inventing one.
          return (
            <span className="flex items-center justify-center gap-1.5">
              <span className="text-slate-400">—</span>
              {r.dayKind !== null && r.dayKind !== 'عمل' && <Badge tone="slate">{r.dayKind}</Badge>}
            </span>
          )
        }
        const stale = verdict?.stale ?? false
        return (
          <span className="flex flex-col items-center gap-0.5">
            <span className={cn('flex items-center justify-center gap-1', stale && 'opacity-60')}>
              <Sparkles className="w-3 h-3 text-amber-500" />
              <Num value={r.suggestedHours} kind="hours" tone={stale ? 'muted' : 'plain'} />
            </span>
            {stale && (
              <span className="text-[9px] text-slate-400">
                مقترح قبل <Num value={verdict?.age_days ?? 0} kind="int" /> يوماً
              </span>
            )}
          </span>
        )
      },
    },
    {
      // T-2's column, T-2's row: PD-673 R1 puts one segment pair on one contract-day, and the
      // two ≥44 px clocks ARE the record. The header keeps its «الساعات المسجَّلة» name because
      // that is the column this screen has always had; what lives in it is now the pair.
      key: 'hours', header: 'الساعات المسجَّلة', align: 'center', width: '200px', render: (r) => {
        if (r.onLeave) return <Badge tone="emerald">إجازة معتمدة</Badge>
        const drafts = draftsFor(r)
        const proposal = (r.suggestedSegments ?? []).map(draftOfSuggestion)
        // THE ROW'S PROVENANCE DECIDES THE CELL'S STATE, and nothing else does: a row still
        // holding the roster's own pair renders as the shared `suggested` state (prefilled,
        // waiting for one Enter, captioned «مقترح من الروستر»), while anything the supervisor
        // changed renders as `accepted` — his own clocks, no roster caption (D2). A row with
        // no drafts is blank, and a stale slice leaves EVERY row blank.
        const untouched = drafts.length > 0 && isUntouchedProposal(drafts, proposal)
        return (
          <SegmentCell
            segments={untouched ? [] : cellSegmentsFor(r, drafts)}
            suggestion={untouched ? (r.suggestedSegments ?? []) : []}
            // PD-673 R9: the exempt signal is ON THE SLICE (`SliceRosterDay.contract_exempt`,
            // added by WS-E6), read from the same dated predicate the grid and the signed print
            // use. This used to be a hard `false` with a comment saying the field was absent —
            // which greys out exactly the wrong rows: an exempt contract-day that the roster
            // still proposes clocks for looked like a normal working day with nothing typed.
            contractExempt={r.contractExempt}
            // The tablet holds no attendance of its own for a day: everything it records is
            // still in the outbox, so the slice carries no persisted record.
            hasRecord={false}
            // The server's own hours string is the ONLINE grid's to render. A queued row has
            // no hours yet, and the proposal's own hours are in the «المقترح» column beside it.
            hours={null}
            locked={locked}
            pending={submitting}
            rowKey={r.contractId}
            testIds={{
              in: TESTIDS.t10.segmentIn,
              out: TESTIDS.t10.segmentOut,
              display: TESTIDS.t10.segmentDisplay,
              edit: TESTIDS.t10.segmentEdit,
              exempt: TESTIDS.t10.exemptRow,
              deviceLink: TESTIDS.t10.deviceLink,
              splitOpen: TESTIDS.t10.segmentSplitOpen,
            }}
            onAccept={(draft) => acceptDraft(r.contractId, draft)}
            onEdit={() => openSegmentSheet(r)}
          />
        )
      },
    },    {
      key: 'status', header: 'الحالة', align: 'center', render: (r) => {
        const status = statusOf(r)
        if (status === 'leave') return <span className="text-slate-300">—</span>
        if (status === 'empty') return <span className="text-slate-300">—</span>
        if (status === 'suggested') return <Badge tone="slate">مقترح</Badge>
        return <Badge tone="blue">يدوي</Badge>
      },
    },
    {
      key: 'quick', header: 'إجراء سريع', align: 'center', width: '180px', render: (r) => {
        if (r.onLeave) return null
        // «استعادة»: on a FRESH slice with a proposal it restores the roster's own PAIRS; on a
        // stale one (or a day with no proposal) it clears the row — there is nothing to restore
        // TO, and an empty row is an answer, not a missing record (§2.10).
        const restore = defaultDrafts(r, fresh)
        const current = draftsFor(r)
        const already = isUntouchedProposal(current.filter(isDraftComplete), restore)
        return (
          <div className="flex items-center justify-center gap-1.5">
            {/* «غياب» IS GONE, DELIBERATELY (PD-673 R1). It used to write a typed «0», and a
                zero-length segment is exactly what R1 refuses: there is no honest segment row
                that spells «recorded zero» — the cell has no segments, which is a rest day, not
                an absence. Nothing is put in its place; «استعادة» is the only quick act left. */}
            {/* No «نصف يوم»: no rule defines half a day, and PD-12 forbids inventing one. */}
            <Button touch variant="ghost" disabled={locked || already} className="!px-2.5 text-[11px]"
              icon={<RotateCcw className="w-3.5 h-3.5" />}
              onClick={() => setDrafts(r.contractId, restore)}>
              استعادة
            </Button>
          </div>
        )
      },
    },
  ]

  function refreshSlice() {
    if (!site || !online || sliceQuery.isFetching) return
    void sliceQuery.refetch()
  }

  return (
    <Page
      screen={screen}
      icon={<CloudOff className="w-4 h-4" />}
      toolbar={
        <>
          {/* The site is SHOWN, not picked — provisioning sets it on T-11. */}
          <Control label="موقع هذا الجهاز"><span className="text-xs font-bold text-slate-800">من الشريحة المخزَّنة</span></Control>
          <Control label="اليوم">
            {slice ? (
              <ControlSelect value={sheetDate} onChange={(e) => setPickedDay(e.target.value)}>
                {days.map((d) => (
                  <option key={d} value={d}>
                    {fmtDate(d)} — {dayOfWeekAr(d)}{coveredDayList.includes(d) ? '' : ' — خارج تغطية الشريحة'}
                  </option>
                ))}
              </ControlSelect>
            ) : (
              <span className="text-xs font-bold text-slate-800"><span className="num">{fmtDate(sheetDate)}</span> — {dayOfWeekAr(sheetDate)}</span>
            )}
          </Control>
          <Control label="قسم اليوم">
            {departments.length > 0 ? (
              <ControlSelect value={departmentId ?? ''} onChange={(e) => setPickedDept(e.target.value)}>
                {departments.map((d) => <option key={d.id} value={d.id}>{d.nameAr}</option>)}
              </ControlSelect>
            ) : (
              <span className="text-xs text-slate-400">—</span>
            )}
          </Control>
          <Control label="الشريحة">
            <Button touch variant="secondary" icon={<RefreshCcw className="w-3.5 h-3.5" />} className="text-[11px]"
              disabled={!online || !site || sliceQuery.isFetching} onClick={refreshSlice}>
              تحديث الشريحة
            </Button>
          </Control>
        </>
      }
    >
      {/* The connection state is a HINT, never a refusal (online.ts): nothing on this screen
          is disabled by either state. */}
      {online ? (
        <Callout tone="emerald" icon={<Wifi className="w-4 h-4" />} title="متصل الآن — الالتقاط يستمر محلياً" className="shrink-0">
          العناصر المعلّقة في الصادر لا تُرسل من هنا — تابع «حالة المزامنة» (T-11) للإرسال والمراجعة.
        </Callout>
      ) : (
        <Callout tone="blue" icon={<CloudOff className="w-4 h-4" />} title={<span className="flex items-center gap-1.5"><StatusDot tone="slate" />لا يوجد اتصال — العمل مستمر محلياً</span>} className="shrink-0">
          كل ما تسجّله الآن يُحفظ على الجهاز ويُرفَق بمفتاح تكرار فريد — سيُزامَن عند توفر الشبكة.
        </Callout>
      )}

      {!site && (
        <Callout data-testid={TESTIDS.t10.needsSite} tone="amber" icon={<AlertTriangle className="w-4 h-4" />} title="اختر موقع هذا الجهاز" className="shrink-0">
          افتح «حالة المزامنة» لتحديد الموقع قبل تحديث الشريحة أو تسجيل الحضور.
        </Callout>
      )}

      {/* The refresh fetch failed: the CACHE keeps rendering regardless (spec.md:486). */}
      {sliceQuery.isError && sliceQuery.error.status === 404 && (
        <Callout tone="amber" icon={<AlertTriangle className="w-4 h-4" />} title="تعذّر تحديث الشريحة من الخادم" className="shrink-0">
          الخادم لا يعرف موقع هذا الجهاز (<Code>404</Code>) — راجع «موقع هذا الجهاز» على شاشة المزامنة. يُعرض المحتوى المخزَّن على هذا الجهاز.
        </Callout>
      )}
      {sliceQuery.isError && sliceQuery.error.status === 0 && (
        <Callout tone="blue" icon={<CloudOff className="w-4 h-4" />} title="لا يوجد اتصال — تُعرض الشريحة المخزَّنة على الجهاز" className="shrink-0">
          تعذّر الوصول إلى الخادم؛ الالتقاط مستمر على النسخة المحلية كالمعتاد.
        </Callout>
      )}
      {sliceQuery.isError && sliceQuery.error.status !== 404 && sliceQuery.error.status !== 0 && (
        <Callout tone="amber" icon={<AlertTriangle className="w-4 h-4" />} title="تعذّر تحديث شريحة الروستر" className="shrink-0">
          {sliceQuery.error.messageAr || sliceQuery.error.messageEn}
        </Callout>
      )}

      {/* Degrade, never refuse (PRD.md:2274-2276): past the window the capture works
          identically — the fill is what degrades. */}
      {verdict?.stale && (
        <Callout tone="amber" icon={<AlertTriangle className="w-4 h-4" />} title="شريحة الروستر المخزَّنة قديمة" className="shrink-0">
          عمرها <Num value={verdict.age_days} kind="int" /> يوماً (الحد <Num value={verdict.staleness_window_days} kind="int" /> أيام).
          الالتقاط يعمل كاملاً: تُسجَّل القيم «يدوي»، ويظهر المقترح باهتاً بلا تعبئة مسبقة، ويُراجَع ضد الروستر عند المزامنة.
        </Callout>
      )}

      {slice && !dayCovered && (
        <Callout tone="amber" icon={<AlertTriangle className="w-4 h-4" />} title="هذا اليوم خارج تغطية الشريحة المخزَّنة" className="shrink-0">
          الشريحة تغطي <span className="num">{fmtDate(slice.covers_from)}</span> إلى <span className="num">{fmtDate(slice.covers_to)}</span> — لا مقترح لهذا اليوم، والالتقاط يعمل يدوياً كاملاً. حدّث الشريحة عند توفر الاتصال.
        </Callout>
      )}

      <div className="grid grid-cols-2 sm:grid-cols-4 gap-3 shrink-0">
        <KpiCard label="عدد الموظفين" value={<Num value={slice?.counts.employees ?? 0} kind="int" />} icon={<Users className="w-4 h-4" />} tone="blue" context={departmentName ?? '—'} />
        <KpiCard label="استثناءات محرَّرة" value={<Num value={editedCount} kind="int" />} icon={<AlertTriangle className="w-4 h-4" />} tone="amber" context="عن المقترح الآلي" />
        <KpiCard label="أيام مسجَّلة" value={<Num value={recordedCount} kind="int" />} icon={<ListChecks className="w-4 h-4" />} tone="slate" context="سجل واحد لكل صف مسجَّل" />
        <KpiCard label="كشوف بانتظار المزامنة" value={<Num value={pendingSheetCountValue ?? 0} kind="int" tone={pendingSheetCountValue ? 'bad' : 'good'} />} icon={<Inbox className="w-4 h-4" />} tone="red"
          context={<>الصادر المحلي — <Num value={outboxDepthValue ?? 0} kind="int" /> أمر</>} />
      </div>

      <Card
        title={<span className="flex items-center gap-2">كشف الحضور — {departmentName ?? '—'} {locked && <Badge tone="slate" dot>مقفل — بانتظار المزامنة</Badge>}</span>}
        icon={<Sparkles className="w-3.5 h-3.5" />}
        refId="§7.2"
        bodyClass="p-0"
        className="flex-1 min-h-0"
        actions={slice && (
          <span className="text-[10px] text-slate-400">شريحة الروستر المخزَّنة: <span className="num">{fmtDateTime(slice.generated_at)}</span></span>
        )}
      >
        {cached === undefined ? (
          // The tablet is reading its own disk — a placeholder, never a field.
          <div className="space-y-2 p-3" aria-hidden>
            {[0, 1, 2, 3].map((i) => (
              <div key={i} className="flex items-center gap-3 animate-pulse">
                <div className="h-4 w-40 bg-slate-100 rounded" />
                <div className="h-4 w-16 bg-slate-100 rounded" />
                <div className="min-h-[44px] w-24 bg-slate-100 rounded" />
                <div className="h-4 w-14 bg-slate-100 rounded" />
              </div>
            ))}
            <p className="text-[10px] text-slate-400">يقرأ الجهاز شريحته المخزَّنة…</p>
          </div>
        ) : slice === null ? (
          <EmptyState
            icon={<HardDriveDownload className="w-5 h-5" />}
            title="لا شريحة مخزَّنة على هذا الجهاز — زامن قبل التوجه إلى الموقع (T-11)"
            hint="عند توفر الاتصال، زر «تحديث الشريحة» أعلاه يطلب شريحة الروستر ويخزّنها هنا"
          />
        ) : rows.length === 0 ? (
          <EmptyState icon={<Users className="w-5 h-5" />} title="لا عقود في هذا القسم ضمن الشريحة" hint="جرّب قسماً آخر أو حدّث الشريحة" />
        ) : (
          <DataTable touch cols={cols} rows={rows} rowKey={(r) => r.contractId} footer countLabel="عقد"
            rowTone={(r) => (statusOf(r) === 'manual' ? 'info' : undefined)} />
        )}
      </Card>

      <div className="flex items-center justify-between gap-3 shrink-0 bg-white border border-slate-200 rounded p-2.5">
        <div className="text-[11px] text-slate-500 flex items-center gap-1.5">
          {locked
            ? <><Lock className="w-3.5 h-3.5 text-slate-400" /> تم توقيع هذا الكشف محلياً — بانتظار دوره في الصادر.</>
            : recordedCount === 0
              ? <><AlertTriangle className="w-3.5 h-3.5 text-amber-500" /> سجّل أوقات صف واحد على الأقل قبل التوقيع — دخول وخروج.</>
              : slice === null
                ? <>التوقيع متاح بعد تخزين شريحة روستر على هذا الجهاز.</>
                : <>راجع الاستثناءات فقط ثم وقّع الكشف — لا حاجة لإعادة تعبئة الحضور الكامل.</>}
        </div>
        {/* PD-291: disabled until a slice is known — never a queued intent without one. */}
        <Button variant="primary" touch icon={<CheckCheck className="w-4 h-4" />} disabled={!signOffReady} onClick={() => { setSignNote(''); setManualReasonCodeId(''); setManualReasonNote(''); setSignError(null); setConfirmOpen(true) }}>
          توقيع واعتماد كشف اليوم
        </Button>
      </div>

      {justQueued && (
        <Callout tone="emerald" icon={<CheckCheck className="w-4 h-4" />} className="shrink-0">
          تم حفظ الكشف محلياً وإضافته للصادر — لا يتطلب اتصالاً الآن. راجع «حالة المزامنة» (T-11) لمتابعة الإرسال.
        </Callout>
      )}

      {rejectedSheetReceipts.length > 0 && (
        <Callout data-testid={TESTIDS.t10.rejectionReceipt} tone="red" icon={<AlertTriangle className="w-4 h-4" />} title="رفض الخادم توقيع كشف" className="shrink-0">
          <ul className="space-y-1.5">
            {rejectedSheetReceipts.slice(0, 5).map((receipt) => (
              <li key={receipt.idempotency_key} data-row-key={receipt.idempotency_key} className="border-t border-red-100 pt-1.5 first:border-0 first:pt-0">
                <p>{receipt.rejection_reason || 'لم يقبل الخادم توقيع الكشف.'}</p>
                <time className="num text-[10px] text-red-700">{fmtDateTime(receipt.synced_at)}</time>
              </li>
            ))}
          </ul>
        </Callout>
      )}

      <div className="grid grid-cols-1 lg:grid-cols-2 gap-3 shrink-0">
        {pendingSheetRows.length > 0 && (
          <Card title="كشوف هذا الجهاز بانتظار المزامنة" icon={<Inbox className="w-3.5 h-3.5" />} bodyClass="p-2.5">
            <div className="flex flex-wrap gap-2">
              {pendingSheetRows.map(({ key, command, enqueuedAt }) => (
                <div key={key} className="flex items-center gap-2 bg-slate-50 border border-slate-200 rounded px-2.5 py-1.5 text-[11px]">
                  <Badge tone="slate" dot>معلَّق</Badge>
                  <span className="font-bold text-slate-700">
                    {slice?.contracts.find((c) => c.department_id === command.department_id)?.department_name_ar ?? '—'}
                  </span>
                  <span className="num text-slate-500">{fmtDate(command.sheet_date)}</span>
                  <span className="text-slate-400">|</span>
                  <span className="num text-slate-400">{fmtDateTime(enqueuedAt)}</span>
                </div>
              ))}
            </div>
          </Card>
        )}

        <Card title="لماذا هذا يعمل بلا شبكة" icon={<DatabaseZap className="w-3.5 h-3.5" />} refId="§7.2" bodyClass="p-2.5">
          <ul className="space-y-1.5 text-[11px] text-slate-600">
            <li className="flex items-start gap-1.5"><HardDriveDownload className="w-3.5 h-3.5 text-blue-500 shrink-0 mt-0.5" />الصادر يُكتب أولاً ويُزامَن أولاً — دائم عبر إعادة تشغيل التطبيق؛ نسخة البيانات المرجعية تُعامَل كقابلة للإتلاف لأن تخزين iPadOS قد يُفرغها تحت ضغط المساحة.</li>
            <li className="flex items-start gap-1.5"><KeyRound className="w-3.5 h-3.5 text-blue-500 shrink-0 mt-0.5" />كل توقيع يحمل مفتاح تكرار (idempotency key) من الجهاز — إعادة الإرسال عند اضطراب الشبكة لا تُنتج نسخاً مكررة.</li>
            <li className="flex items-start gap-1.5"><Lock className="w-3.5 h-3.5 text-blue-500 shrink-0 mt-0.5" />لا استرجاع تلقائي للأخير-يكتب-يفوز على بيانات مالية — أي تعارض مع تعديل مركزي مزامَن لاحقاً ينتقل لقائمة مراجعة بدل الكتابة فوقه (T-11).</li>
          </ul>
        </Card>
      </div>

      <Modal
        open={confirmOpen}
        onClose={() => setConfirmOpen(false)}
        title="تأكيد توقيع كشف اليوم"
        icon={<CheckCheck className="w-4 h-4" />}
        refId="FR-ATT-7"
        footer={<>
          <Button variant="secondary" touch onClick={() => setConfirmOpen(false)}>تراجع</Button>
          <Button variant="primary" touch icon={<CheckCheck className="w-4 h-4" />} disabled={submitting} onClick={() => void confirmSignOff()}>{submitting ? 'جارٍ الحفظ…' : 'توقيع وإضافة للصادر'}</Button>
        </>}
      >
        <p className="text-xs text-slate-600">سيُحفظ الكشف في صادر هذا الجهاز فوراً — لا يُرسَل أي شيء من هنا؛ الإرسال يتم لاحقاً من «حالة المزامنة» (T-11) أو تلقائياً عند توفر الاتصال.</p>
        <div className="grid grid-cols-2 gap-2 text-xs">
          <div className="bg-slate-50 border border-slate-200 rounded p-2"><div className="micro">القسم</div><div className="font-bold text-slate-800">{departmentName ?? '—'}</div></div>
          <div className="bg-slate-50 border border-slate-200 rounded p-2"><div className="micro">التاريخ</div><div className="num font-bold text-slate-800">{fmtDate(sheetDate)}</div></div>
          <div className="bg-slate-50 border border-slate-200 rounded p-2"><div className="micro">عدد الموظفين</div><div className="num font-bold text-slate-800"><Num value={rows.length} kind="int" /></div></div>
          <div className="bg-slate-50 border border-slate-200 rounded p-2"><div className="micro">أيام مسجَّلة</div><div className="num font-bold text-slate-800"><Num value={recordedCount} kind="int" /></div></div>
          <div className="bg-slate-50 border border-slate-200 rounded p-2 col-span-2"><div className="micro">استثناءات عن المقترح</div><div className="num font-bold text-amber-700"><Num value={editedCount} kind="int" /></div></div>
        </div>
        {editedCount > 0 && (
          <Field label="سبب الإدخالات اليدوية" required>
            <Select data-testid={TESTIDS.t10.manualReason} value={manualReasonCodeId} disabled={submitting} onChange={(e) => setManualReasonCodeId(e.target.value)}>
              <option value="">اختر السبب</option>
              {manualReasonRows.map((reason) => <option key={reason.id} value={reason.id}>{reason.name_ar}</option>)}
            </Select>
          </Field>
        )}
        {editedCount > 0 && selectedManualReason?.requires_note && (
          <Field label="ملاحظة مطلوبة لهذا السبب" required>
            <Textarea data-testid={TESTIDS.t10.manualNote} value={manualReasonNote} disabled={submitting} onChange={(e) => setManualReasonNote(e.target.value)} rows={2} />
          </Field>
        )}
        <Field label="ملاحظة على التوقيع (اختياري)">
          <Textarea value={signNote} onChange={(e) => setSignNote(e.target.value)} rows={2} />
        </Field>
        {signError && (
          <Callout data-testid={TESTIDS.t10.signError} tone="red" icon={<AlertTriangle className="w-4 h-4" />} title="لم يُحفظ الكشف">
            {signError} — لم يُضَف شيء إلى الصادر؛ أعد المحاولة.
          </Callout>
        )}
      </Modal>

      {/* THE SHARED MULTI-SEGMENT EDITOR, T-2's dialog under T-10's test ids. A split shift is
          typed the same way on a tablet in a basement as on a desk: two ≥44 px clocks per
          period, «إضافة فترة» for the second half, and «ينتهي في اليوم التالي» as the only
          spelling of 24 h (R1). It validates with `segmentInputsSchema` — the server's own
          schema — so an unparseable body leaves the dialog open with what was typed in it. */}
      <AttendanceSegmentSheet
        open={segmentEntry !== null}
        onClose={() => setSegmentEntry(null)}
        onSave={saveSegmentSheet}
        pending={submitting}
        drafts={segmentEntry?.drafts ?? []}
        title={segmentEntry ? `أوقات دوام ${rows.find((row) => row.contractId === segmentEntry.contractId)?.name ?? ''}` : 'أوقات الدوام'}
        testIds={{
          sheet: TESTIDS.t10.segmentSheet,
          row: TESTIDS.t10.segmentRow,
          add: TESTIDS.t10.segmentAdd,
          remove: TESTIDS.t10.segmentRemove,
          endsNextDay: TESTIDS.t10.segmentEndsNextDay,
          startsNextDay: T10_SEGMENT_STARTS_NEXT_DAY,
          in: () => TESTIDS.t10.segmentIn,
          out: () => TESTIDS.t10.segmentOut,
        }}
      />
    </Page>
  )
}
