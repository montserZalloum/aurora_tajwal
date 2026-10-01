import { useEffect, useMemo, useState } from 'react'
import { ulid } from 'ulid'
import {
  CloudOff, Wifi, CheckCheck, Users, Inbox, Sparkles, RotateCcw, Lock, AlertTriangle,
  ListChecks, HardDriveDownload, KeyRound, DatabaseZap, RefreshCcw,
} from 'lucide-react'
import { Hours, MANUAL_ENTRY_MAX_SECONDS } from '@tajwal/contracts'
import type { AttendanceDayKind, SecondsObject } from '@tajwal/contracts'
import { Page, Control, ControlSelect, EmptyState } from '../../ui/Page'
import { Card, KpiCard, Callout } from '../../ui/Card'
import { DataTable, type Col } from '../../ui/DataTable'
import { Num, Code } from '../../ui/Num'
import { Badge, StatusDot } from '../../ui/Badge'
import { Button } from '../../ui/Button'
import { Field, Input, Select, Textarea } from '../../ui/Field'
import { Modal } from '../../ui/Modal'
import { cn } from '../../lib/utils'
import { fmtDate, fmtDateTime, dayOfWeekAr } from '../../lib/format'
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
 */

/** A day cannot pay more than a day (record.ts:286-288) — the bound a typed hours text is
 *  checked against, as an `Hours` comparison so no number ever meets a duration. */
const MAX_DAILY_HOURS = Hours.fromSeconds(MANUAL_ENTRY_MAX_SECONDS)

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
  /** What the slice SHOWED for this (contract, date) — or null, which IS an answer (§2.10). */
  suggestedSeconds: SecondsObject | null
  /** The suggestion text AS THE SLICE SENT IT — never recomputed from seconds. */
  suggestedHours: string | null
  dayKind: AttendanceDayKind | null
  /** An approved leave day renders «إجازة معتمدة» read-only and produces no command. */
  onLeave: boolean
}

/** 'empty' = nothing recorded (INV-7's blank); 'invalid' = a text `Hours` refuses. */
type ParsedHours = Hours | 'invalid' | 'empty'
type RowStatus = 'suggested' | 'manual' | 'empty' | 'invalid' | 'leave'

/** The PRE-FILL is derived, not stored: FRESH slice ⇒ the field starts on the slice's own
 *  suggested_hours text; STALE ⇒ it starts EMPTY (PRD.md:2276); a leave day stays blank. */
function defaultHoursText(row: SheetRow, fresh: boolean): string {
  return fresh && !row.onLeave && row.suggestedHours !== null ? row.suggestedHours : ''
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
    { enabled: online && device !== undefined },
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
        suggestedSeconds: rosterDay?.suggested_seconds ?? null,
        suggestedHours: rosterDay?.suggested_hours ?? null,
        dayKind: rosterDay?.kind ?? null,
        onLeave: slice.leave_days.some(
          (l) => l.person_id === contract.person_id && l.date === sheetDate,
        ),
      })
    }
    return out
  }, [slice, departmentId, sheetDate])

  // The hours field's state is the TEXT the supervisor typed, per contract id — never a
  // parsed number. Conversion happens once, at sign-off, through Hours.fromDecimalHours.
  // One bucket per (department, date), ALL kept: switching department or day and back
  // finds the typing where it was left, and a refreshed slice (a new generated_at) never
  // wipes what was typed — a typed value is «يدوي» whatever the roster now says (found in
  // review: one bucket keyed on the slice lost the other department's typing on the first
  // keystroke, and a refresh pre-filled suggestions over the supervisor's numbers).
  const bucketKey = `${departmentId ?? 'no-dept'}|${sheetDate}`
  type Bucket = { fresh: boolean; texts: Record<string, string> }
  const [buckets, setBuckets] = useState<Record<string, Bucket>>({})
  const staleNow = verdict !== null && verdict.stale
  // The pre-fill decision is taken ONCE per bucket, when the sheet is first shown: a slice
  // that crosses the window while the supervisor is reviewing a pre-filled sheet does not
  // blank the rows under him (the record is still filed as the verdict stands at sign-off).
  // Opened here, during render, the documented way to derive state from a prop change.
  if (verdict !== null && buckets[bucketKey] === undefined) {
    setBuckets((prev) => (prev[bucketKey] ? prev : { ...prev, [bucketKey]: { fresh: !staleNow, texts: {} } }))
  }
  const bucket = buckets[bucketKey]
  const activeTexts = bucket?.texts ?? null
  const fresh = bucket?.fresh ?? !staleNow
  const textFor = (row: SheetRow): string => activeTexts?.[row.contractId] ?? defaultHoursText(row, fresh)
  function setText(contractId: string, value: string) {
    setBuckets((prev) => {
      const current = prev[bucketKey] ?? { fresh, texts: {} }
      return { ...prev, [bucketKey]: { ...current, texts: { ...current.texts, [contractId]: value } } }
    })
  }

  const parsedHours = useMemo(() => {
    const map = new Map<string, ParsedHours>()
    for (const row of rows) {
      const text = (activeTexts?.[row.contractId] ?? defaultHoursText(row, fresh)).trim()
      if (text === '') {
        map.set(row.contractId, 'empty')
        continue
      }
      try {
        const hours = Hours.fromDecimalHours(text)
        map.set(
          row.contractId,
          hours.isNegative() || hours.cmp(MAX_DAILY_HOURS) > 0 ? 'invalid' : hours,
        )
      } catch {
        map.set(row.contractId, 'invalid')
      }
    }
    return map
  }, [rows, activeTexts, fresh])

  function statusOf(row: SheetRow): RowStatus {
    if (row.onLeave) return 'leave'
    const parsed = parsedHours.get(row.contractId) ?? 'empty'
    if (parsed === 'empty') return 'empty'
    if (parsed === 'invalid') return 'invalid'
    // Untouched fresh suggestion ⇒ «مقترح»; typed/edited — or ANY typed value on a stale
    // slice — ⇒ «يدوي» (sync.ts:317-319). «معدّل» is not a SOURCE_FLAGS value (enums.ts:150)
    // and appears nowhere on this screen.
    if (fresh && row.suggestedSeconds !== null && parsed.seconds === row.suggestedSeconds.seconds) {
      return 'suggested'
    }
    return 'manual'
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
  let invalidCount = 0
  const validHours: Hours[] = []
  for (const row of rows) {
    const parsed = parsedHours.get(row.contractId) ?? 'empty'
    if (parsed === 'invalid') invalidCount += 1
    else if (parsed !== 'empty') {
      validHours.push(parsed)
      if (statusOf(row) === 'manual') editedCount += 1
    }
  }
  // Σ through the value type, rendered as the decimal STRING — no reduce over numbers (INV-5).
  const totalHoursText = Hours.sum(validHours).toDecimalHours().toString()

  // At least ONE recorded row: a stale slice pre-fills nothing, and signing an all-empty sheet
  // would lock the department for the shift with nobody's day on it (found in review).
  const signOffReady =
    slice !== null && departmentId !== null && !locked && invalidCount === 0 && validHours.length > 0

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
        hours_text: row.onLeave ? null : (textFor(row).trim() || null),
        suggested_seconds: row.suggestedSeconds,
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
      key: 'hours', header: 'الساعات المسجَّلة', align: 'center', width: '150px', render: (r) => {
        if (r.onLeave) return <Badge tone="emerald">إجازة معتمدة</Badge>
        const parsed = parsedHours.get(r.contractId) ?? 'empty'
        return (
          <div className="flex flex-col items-center gap-0.5">
            <Input
              type="number" step="0.5" numeric disabled={locked}
              className={cn(
                'min-h-[44px] w-24 mx-auto text-center text-sm font-bold',
                parsed === 'invalid' && 'border-red-400 ring-1 ring-red-300',
              )}
              value={textFor(r)}
              onChange={(e) => setText(r.contractId, e.target.value)}
            />
            {parsed === 'invalid' && (
              <span className="text-[9px] text-red-600">
                أدخل رقماً من <span className="num">0</span> إلى <span className="num">24</span> ساعة
              </span>
            )}
          </div>
        )
      },
    },
    {
      key: 'status', header: 'الحالة', align: 'center', render: (r) => {
        const status = statusOf(r)
        if (status === 'leave') return <span className="text-slate-300">—</span>
        if (status === 'empty') return <span className="text-slate-300">—</span>
        if (status === 'invalid') return <Badge tone="red">غير صالحة</Badge>
        if (status === 'suggested') return <Badge tone="slate">مقترح</Badge>
        return <Badge tone="blue">يدوي</Badge>
      },
    },
    {
      key: 'quick', header: 'إجراء سريع', align: 'center', width: '180px', render: (r) => {
        if (r.onLeave) return null
        // «استعادة»: on a FRESH slice it restores the suggestion's own text; on a stale one
        // (or a day with no suggestion) it clears the field — there is nothing to restore TO.
        const restore = fresh && r.suggestedHours !== null ? r.suggestedHours : ''
        const current = textFor(r)
        return (
          <div className="flex items-center justify-center gap-1.5">
            {/* INV-7: «غياب» records a typed ZERO — a claim somebody made, never a blank. */}
            <Button touch variant="secondary" disabled={locked} className="!px-2.5 text-[11px]"
              onClick={() => setText(r.contractId, '0')}>
              غياب
            </Button>
            {/* No «نصف يوم»: no rule defines half a day, and PD-12 forbids inventing one. */}
            <Button touch variant="ghost" disabled={locked || current === restore} className="!px-2.5 text-[11px]"
              icon={<RotateCcw className="w-3.5 h-3.5" />}
              onClick={() => setText(r.contractId, restore)}>
              استعادة
            </Button>
          </div>
        )
      },
    },
  ]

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
              disabled={!online || sliceQuery.isFetching} onClick={() => void sliceQuery.refetch()}>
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
        <KpiCard label="إجمالي الساعات" value={<span className="num">{totalHoursText}</span>} icon={<ListChecks className="w-4 h-4" />} tone="slate" context="لكشف اليوم الحالي" />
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
            rowTone={(r) => (statusOf(r) === 'invalid' ? 'danger' : statusOf(r) === 'manual' ? 'info' : undefined)} />
        )}
      </Card>

      <div className="flex items-center justify-between gap-3 shrink-0 bg-white border border-slate-200 rounded p-2.5">
        <div className="text-[11px] text-slate-500 flex items-center gap-1.5">
          {locked
            ? <><Lock className="w-3.5 h-3.5 text-slate-400" /> تم توقيع هذا الكشف محلياً — بانتظار دوره في الصادر.</>
            : invalidCount > 0
              ? <><AlertTriangle className="w-3.5 h-3.5 text-red-500" /> راجع القيم غير الصالحة قبل التوقيع.</>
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
          <div className="bg-slate-50 border border-slate-200 rounded p-2"><div className="micro">إجمالي الساعات</div><div className="num font-bold text-slate-800">{totalHoursText}</div></div>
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
    </Page>
  )
}
