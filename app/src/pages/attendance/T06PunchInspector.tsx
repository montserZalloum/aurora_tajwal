import { useMemo, useState } from 'react'
import { Link, useNavigate, useSearchParams } from 'react-router-dom'
import { Fingerprint, CalendarDays, Clock3, ArrowLeftRight, HelpCircle, Wrench, History as HistoryIcon, CheckCircle2, AlertTriangle, MoonStar, GitCompareArrows, Scale, RefreshCw } from 'lucide-react'
import { Page, Control, Timeline } from '../../ui/Page'
import { Card, Callout, KpiCard } from '../../ui/Card'
import { DataTable, RowCount, type Col } from '../../ui/DataTable'
import { Pager } from '../../ui/Pager'
import { Badge, type Tone } from '../../ui/Badge'
import { Num, Code } from '../../ui/Num'
import { Button } from '../../ui/Button'
import { Field, Input, Select, Checkbox } from '../../ui/Field'
import { cn } from '../../lib/utils'
import { fmtDate } from '../../lib/format'
import { Hours, contractsExemptSchema } from '@tajwal/contracts'
import type { CleaningState, PairConfidence, PairingMethod, PunchState, SegmentInput } from '@tajwal/contracts'
import { SEGMENT_ORIGIN_AR, segmentOriginLabel } from '../../lib/segment-origin'
import { usePunches, useUnresolvedPunches, useManualPair, useResolveSegmentConflict, useReplacePunchPair, type PunchEventRow } from '../../api/punches'
import { useReviewQueue } from '../../api/queues'
import { useSuggest } from '../../api/attendance'
import { usePerson, usePersons } from '../../api/identity'
import { ApiError } from '../../api/client'
import type { ScreenDef } from '../../nav/screens'
import { useReasonCatalogue } from './useReasonCatalogue'
import { useFlash } from '../../lib/use-flash'
import { usePage } from '../../api/query-plumbing'
import { useRememberedDay } from '../../lib/remembered-choice'
import { useMe } from '../../api/auth'
import { TESTIDS } from '../../testids'

/**
 * T-6 — فاحص البصمات (`docs/screens.md:104`). WIRED (P3-T16): `GET /api/punches` (a
 * person's day of raw punches AND the pairs the server already decided) and
 * `POST /api/punches/pair` (a supervisor's manual repair, PD-135's `manual_pair` — never
 * PD-12's `/attendance/manual`).
 *
 * BR-5 — a shift that crosses midnight renders ONCE, on its entry day, from the server's
 * own `PunchPairRow`, never re-derived locally: ناجح's 31-07 17:44 → 01-08 06:00 shift is
 * ONE pair (`c3-midnight-month-crossing.spec.ts`), and this screen never re-runs the
 * pairing state machine over `rows[]` to find out — it renders `response.pairs` verbatim.
 *
 * §2.5 — cleaning is never silent: `include_cleaned=true` on every request (`punch.ts:
 * 479-487`) so the collapsed/discarded punches stay on screen, distinctly marked, never
 * shown under the server's raw English `cleaning_state`/`pairing_method` vocabulary.
 *
 * The day axis stays LTR inside the RTL page (`app/AGENTS.md:28-29`) — the 24-hour
 * timeline is the ONLY `dir="ltr"` element this screen renders.
 */

const AMMAN_HM = new Intl.DateTimeFormat('en-GB', { timeZone: 'Asia/Amman', hour: '2-digit', minute: '2-digit', hour12: false })
const AMMAN_DATE = new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Amman', year: 'numeric', month: '2-digit', day: '2-digit' })
/** Formatting, never arithmetic (CONVENTIONS §3 — Asia/Amman, regardless of the runner's own TZ). */
function hm(iso: string): string {
  return AMMAN_HM.format(new Date(iso))
}
function ammanDate(iso: string): string {
  const parts = Object.fromEntries(AMMAN_DATE.formatToParts(new Date(iso)).map((part) => [part.type, part.value]))
  return `${parts.year}-${parts.month}-${parts.day}`
}
function addDateDays(day: string, amount: number): string {
  const date = new Date(`${day}T00:00:00Z`)
  date.setUTCDate(date.getUTCDate() + amount)
  return date.toISOString().slice(0, 10)
}
function minutesOfDay(iso: string): number {
  const [h, m] = hm(iso).split(':').map(Number)
  return (h ?? 0) * 60 + (m ?? 0)
}

/**
 * PD-673 §15.3 — the conflict panel's Arabic refusals, CHOSEN BY ERROR CODE, never by
 * `messageEn` (brief: «Arabic messages chosen by error CODE, never messageEn»).
 *
 * `SegmentExceedsEvidence` is the one that must not read as a scolding: the supervisor
 * asked to adopt a device segment that claims hours the evidence does not carry, and the
 * next action is to type the real figure rather than to retry.
 * `DiscretionCeilingExceededOnResolution` is NOT the ordinary BR-16 ceiling — adopting a
 * longer device segment can push the day past the discretion ceiling, and the code says so
 * with its own wording rather than borrowing the plain raise's message.
 * `PeriodClosed` sends them to the month, not back to the form.
 */
const CONFLICT_REFUSAL_AR: Record<string, string> = {
  SegmentExceedsEvidence: 'الوقت المقترح من البصمة يتجاوز ما تدعمه البصمات المسجّلة — راجع الأوقات واكتب الوقت الصحيح',
  DiscretionCeilingExceededOnResolution: 'اعتماد هذا الوقت يجعل ساعات اليوم تتجاوز الحد المسموح للزيادة بالحكم — راجع المشرف الأعلى',
  PeriodClosed: 'الشهر مقفلة — لا يمكن حسم التعارض بعد إقفال الشهر',
}
function conflictRefusal(error: ApiError): string {
  return CONFLICT_REFUSAL_AR[error.code] ?? error.messageAr ?? 'تعذّر حسم التعارض'
}

/** The same rule for the pair replacement (§14) — its own endpoint, its own refusals. */
const REPLACE_REFUSAL_AR: Record<string, string> = {
  SegmentExceedsEvidence: 'الأوقات الجديدة تتجاوز ما تدعمه البصمات المسجّلة لهذا اليوم',
  PeriodClosed: 'الشهر مقفلة — لا يمكن استبدال الاقتران بعد إقفال الشهر',
}
function replaceRefusal(error: ApiError): string {
  return REPLACE_REFUSAL_AR[error.code] ?? error.messageAr ?? 'تعذّر استبدال الاقتران'
}

/**
 * PD-673 R1 — where a segment's time CAME FROM, in end-user Arabic, from the ONE shared map
 * (`lib/segment-origin.ts`). This file used to carry its own copy of these four words; the
 * map now lives in one place and every screen that shows an origin imports it, because four
 * copies of one vocabulary are four chances to disagree about the same word.
 */
function originLabel(origin: string): string {
  return segmentOriginLabel(origin)
}

/** The queue's own words for the conflict, so T-6 and T-7 cannot disagree. */
const CONFLICT_TITLE = 'تعارض بين الحضور المعتمد وبصمة الجهاز'

/**
 * PD-673 R9 / study §14 — the exempt day's NOTE, in plain end-user Arabic.
 *
 * §14's own T-6 row is «exempt punches viewable with no queue», and R9's whole rule is that an
 * exempt employee's punches are EVIDENCE ONLY: kept, shown, never priced, and raising no
 * missing-punch and no incomplete-day exception. Without a sentence saying so, this screen
 * shows a man with punches and no attendance and no explanation, and the only reading a
 * supervisor has left is «the system lost his day» — the exact misreading R9 exists to
 * prevent, and a false alarm that costs a supervisor an investigation.
 *
 * Therefore the consequence is spelled in ORDINARY words — the punches are kept as evidence,
 * and no item appears for the supervisor to settle — with no domain shorthand, no enum key and
 * no internal reference. The one fixed term is «معفى من البصمة», the phrase §12.0 and §14 give
 * the state across T-1/T-2/T-3/T-9/T-10, so the same exemption reads the same everywhere.
 */
const EXEMPT_NOTE_AR =
  'معفى من البصمة — بصمات هذا اليوم محفوظة كدليل فقط، ولا يُحتسب منها شيء، ولا يظهر منها بند في قائمة التحقق. لا حاجة إلى إدخال وقت بديل.'

/**
 * The hours a queue item's evidence quotes, as a DISPLAY string through the contracts'
 * own walk (`Hours.fromSeconds` → decimal) — never `seconds / 3600` (INV-5).
 */
function hoursDisplay(seconds: number | null | undefined): string {
  if (seconds === null || seconds === undefined) return '—'
  return Hours.fromSeconds(seconds).toDecimalHours().toDecimalPlaces(2).toString()
}

/**
 * §15.2's evidence, as the arrival path writes it (`segment-arrival.ts:288-337`): BOTH
 * segments side by side so the person deciding is not sent to look, plus the hour
 * difference between them.
 *
 * The R7 overlap hold carries complete device and approved segments. The panel renders their
 * persisted clocks directly and never invents a pair for the reviewer.
 */
type ConflictSegmentSide = {
  punch_pair_id: string | null
  attendance_record_id: string | null
  in_at: string | null
  out_at: string | null
  origin: string
  duration_seconds: number | null
}

type ConflictEvidence = {
  conflict_with: string
  device: ConflictSegmentSide | null
  approved: ConflictSegmentSide | null
  hour_difference_seconds: number | null
  overlap_seconds: number | null
}

function str(value: unknown): string | null {
  return typeof value === 'string' ? value : null
}
function num(value: unknown): number | null {
  return typeof value === 'number' && Number.isFinite(value) ? value : null
}

/**
 * READ THE EVIDENCE, DON'T TRUST ITS SHAPE. `QueueEvidence` is deliberately open
 * (`queue.ts:320-323`: «each detector writes what its own decision needs … it is rendered
 * by kind-specific components»), so the panel narrows it field by field and answers `null`
 * for anything it does not recognise. It never renders a raw value and never invents one.
 */
function readConflictEvidence(evidence: Record<string, unknown> | undefined): ConflictEvidence | null {
  if (!evidence) return null
  const side = (raw: unknown): ConflictSegmentSide | null => {
    if (typeof raw !== 'object' || raw === null) return null
    const r = raw as Record<string, unknown>
    return {
      punch_pair_id: str(r.punch_pair_id),
      attendance_record_id: str(r.attendance_record_id),
      in_at: str(r.in_at),
      out_at: str(r.out_at),
      origin: typeof r.origin === 'string' ? r.origin : 'device',
      duration_seconds: num(r.duration_seconds),
    }
  }
  const hourDelta = num(evidence.hour_difference_seconds)
  return {
    conflict_with: str(evidence.conflict_with) ?? 'effective_segment',
    device: side(evidence.held_pair),
    approved: side(evidence.existing_segment),
    hour_difference_seconds: hourDelta,
    overlap_seconds: num(evidence.overlap_seconds),
  }
}

/** `HH:mm` from an ISO instant, for the typed side of a segment — formatting only. */
function segmentClock(iso: string | null): string {
  return iso ? hm(iso) : ''
}

/** The signed hours a resolution moved the day by, as a plain Arabic sentence. */
function hourDeltaSentence(seconds: number | null): string {
  if (seconds === null) return '—'
  const magnitude = hoursDisplay(Math.abs(seconds))
  if (seconds === 0) return 'لا فرق في الساعات'
  return seconds > 0 ? `أكثر بـ ${magnitude} ساعة` : `أقل بـ ${magnitude} ساعة`
}

/**
 * The device side's own length when the evidence does not spell it out. The arrival path
 * writes `duration_seconds` for the APPROVED side and leaves the device side to its two
 * instants, so this is the two clocks the panel already shows — not a second source.
 */
function deviceSeconds(evidence: ConflictEvidence): number | null {
  const side = evidence.device
  if (!side?.in_at || !side.out_at) return null
  const ms = new Date(side.out_at).getTime() - new Date(side.in_at).getTime()
  return Number.isFinite(ms) && ms > 0 ? Math.round(ms / 1000) : null
}

/**
 * One typed segment, in the SHAPE THE CONTRACT ACCEPTS: two `HH:mm` clocks and the R1
 * flag, never an ISO instant. The server composes the instant (PD-272), so the browser
 * never has to know the plant's offset.
 */
function segmentInput(inAt: string, outAt: string, endsNextDay: boolean): SegmentInput {
  return endsNextDay ? { in_at: inAt, out_at: outAt, ends_next_day: true } : { in_at: inAt, out_at: outAt }
}

const PUNCH_STATE_LABEL: Record<PunchState, string> = { check_in: 'دخول', check_out: 'خروج' }
const PUNCH_STATE_TONE: Record<PunchState, Tone> = { check_in: 'cyan', check_out: 'slate' }

/** §2.5 — the three `CLEANING_STATES`; never the raw English word on screen. */
const CLEANING_STATE_LABEL: Record<CleaningState, string> = {
  kept: 'معتمدة',
  collapsed_duplicate: 'مطوية كتكرار',
  discarded_noise: 'مستبعدة كضجيج',
}
const CLEANING_STATE_DOT: Record<CleaningState, string> = {
  kept: 'bg-emerald-500',
  collapsed_duplicate: 'bg-amber-500',
  discarded_noise: 'bg-red-500',
}
/** Two DIFFERENT reasons a punch leaves `kept` must render as two different row tones. */
const CLEANING_STATE_ROW_TONE: Record<CleaningState, 'warn' | 'danger' | undefined> = {
  kept: undefined,
  collapsed_duplicate: 'warn',
  discarded_noise: 'danger',
}

const PAIRING_METHOD_LABEL: Record<PairingMethod, string> = {
  state_machine: 'آلي — تسلسل الحالة',
  roster_window: 'آلي — نافذة الروستر',
  filo_row: 'FILO — صف واحد',
  filo_night_repair: 'FILO — إصلاح ليلي',
  manual: 'يدوي — إدخال وقت',
  manual_pair: 'اقتران بصمتين',
  manual_completion: 'إكمال بصمة مفقودة',
  suggested: 'مقترح مقبول',
  offline: 'مزامنة غير متصلة',
}
const PAIR_CONFIDENCE_LABEL: Record<PairConfidence, string> = {
  machine: 'ثقة آلية',
  roster_assisted: 'مدعومة بالروستر',
  manual: 'ثقة يدوية',
}

/** The reason-code domain «تعديل دوام» (PD-286 — `api/db/seed/catalog.ts:38`), same as T-1/T-2/T-8. */
const REASON_DOMAIN = 'attendance_correction'

export default function Screen({ screen }: { screen: ScreenDef }) {
  const [search, setSearch] = useState('')
  const [searchParams] = useSearchParams()
  const [personId, setPersonId] = useState(() => searchParams.get('person_id') ?? '')
  const [rememberedDate, setRememberedDate] = useRememberedDay('tajwal.t6.date') // G-12: last day chosen, else today
  const [linkedDate, setLinkedDate] = useState(() => {
    const day = searchParams.get('date')
    return day && /^\d{4}-\d{2}-\d{2}$/.test(day) ? day : null
  })
  const date = linkedDate ?? rememberedDate
  function setDate(day: string) {
    setLinkedDate(null)
    setRememberedDate(day)
  }
  const [openTrace, setOpenTrace] = useState<string | null>(null)

  const [repairMode, setRepairMode] = useState<'existing' | 'complete-out' | 'complete-in'>('existing')
  const [manualIn, setManualIn] = useState('')
  const [manualOut, setManualOut] = useState('')
  const [typedTime, setTypedTime] = useState('')
  /** R1: the only way to spell 24 h. Defaults on when the typed clock EQUALS the device
   *  clock it completes, because that completion is the case the ordering rule cannot
   *  express and the contract would otherwise refuse it as a zero-length claim. */
  const [typedEndsNextDay, setTypedEndsNextDay] = useState(false)
  const [manualReason, setManualReason] = useState('')
  const [manualNote, setManualNote] = useState('')
  const [manualError, setManualError] = useState<string | null>(null)
  const [ambiguousSuccess, setAmbiguousSuccess] = useState(false)

  // PD-673 §15.3 — the conflict panel's own state. `conflictId` is the OPEN item this
  // supervisor is settling; the choice is the three structural acts, and `edited` is the
  // only one carrying clocks.
  const [conflictId, setConflictId] = useState<string | null>(null)
  const [conflictChoice, setConflictChoice] = useState<'adopt_device' | 'keep_approved' | 'edited'>('adopt_device')
  const [conflictIn, setConflictIn] = useState('')
  const [conflictOut, setConflictOut] = useState('')
  const [conflictEndsNextDay, setConflictEndsNextDay] = useState(false)
  const [conflictReason, setConflictReason] = useState('')
  const [conflictNote, setConflictNote] = useState('')
  const [conflictError, setConflictError] = useState<string | null>(null)

  // §14 — the one act that supersedes a wrong AUTOMATIC pair (a T-6 act only, R7).
  const [replaceFor, setReplaceFor] = useState<string | null>(null)
  const [replaceIn, setReplaceIn] = useState('')
  const [replaceOut, setReplaceOut] = useState('')
  const [replaceEndsNextDay, setReplaceEndsNextDay] = useState(false)
  const [replaceReason, setReplaceReason] = useState('')
  const [replaceNote, setReplaceNote] = useState('')
  const [replaceError, setReplaceError] = useState<string | null>(null)

  const { message: toast, flash } = useFlash()
  const { page, limit, setPage, resetPage } = usePage()
  const navigate = useNavigate()
  // T-4 has its own read permission; without it the handoff would open on a 403.
  const canOpenEmployeeMonth = useMe().data?.permissions.includes('attendance.attendance_record.read') === true

  // ── the wired toolbar catalogues ─────────────────────────────────────────
  const personsQuery = usePersons({ q: search || undefined })
  const persons = useMemo(() => personsQuery.data?.rows ?? [], [personsQuery.data])
  const linkedPerson = usePerson(personId && !persons.some((person) => person.id === personId) ? personId : undefined)
  const effectivePersonId = personId || persons[0]?.id || ''
  const { rows: reasonRows, error: reasonCodesError } = useReasonCatalogue(REASON_DOMAIN)
  const catalogueError: ApiError | null = personsQuery.error ?? null

  // ── the day's punches (both are required — punch.ts:471-492) ────────────
  const punchesQuery = usePunches({ person: effectivePersonId || undefined, date, includeCleaned: true })
  const nextDate = addDateDays(date, 1)
  const nextPunchesQuery = usePunches({ person: effectivePersonId || undefined, date: nextDate, includeCleaned: true })
  // The person's one-day table remains bounded; this separate queue is the paged work list.
  const unresolvedQuery = useUnresolvedPunches({ period: date.slice(0, 7), page, limit })
  const data = punchesQuery.data ?? null
  // The manual-pairing form and the rest of the shell render immediately — the toolbar's
  // catalogue reads and this query all still race the same mount, and a supervisor should
  // never lose the "بصمة الدخول"/"بصمة الخروج" pickers behind a loading gate while they settle.
  const rows = useMemo(() => data?.rows ?? [], [data])
  const pairs = useMemo(() => data?.pairs ?? [], [data])
  const totals = data?.totals ?? { kept: 0, collapsed_duplicate: 0, discarded_noise: 0, unpaired: 0, device_time: { seconds: 0 } }

  /**
   * PD-673 R9 — is any of this person's contracts exempt on this date?
   *
   * PARSED with the contracts' own schema rather than read as a truthy value, because this
   * boolean decides a sentence a supervisor acts on: a hand-written `?.exempt` check would
   * render «معفى من البصمة» off the string `'false'`, off a `1`, and off a missing key, and
   * the one time that word must never appear is a day the man DOES need his punches.
   *
   * `some(…)` over the list, not a person-level flag from the person record: OD-6 — a person
   * may hold a fixed-pay contract and an attendance-based one at once, and the evidence on
   * this screen belongs to both. The note therefore appears when at least one contract-day is
   * exempt, and its own wording says the punches are evidence — never that the day has hours.
   */
  const dayIsExempt = useMemo(() => {
    const parsed = contractsExemptSchema.safeParse(data?.contracts_exempt ?? [])
    return parsed.success && parsed.data.some((row) => row.exempt)
  }, [data])

  const manualPair = useManualPair()
  const resolveConflict = useResolveSegmentConflict()
  const replacePair = useReplacePunchPair()
  const suggest = useSuggest()

  /**
   * PD-673 §15.3 — the OPEN conflicts for the inspected person. The list is read at the
   * queue's own route and narrowed to this person here, because the review queue has no
   * per-person filter: the panel is the conflict for THIS person on THIS day, and the
   * queue screen is where a site-wide list belongs.
   *
   * The request is not fired for a caller who cannot settle a conflict at all — the
   * permission that guards the ACT is the same one that guards the repair above
   * (`attendance.punch.manage`, `punches.controller.ts:94-98`), and a query that would 403
   * is worse than a panel that is simply absent.
   */
  const me = useMe().data
  const canSettleConflict = me?.permissions.includes('attendance.punch.manage') === true
  const conflictRows = useReviewQueue({ kind: 'segment_conflict' })
  const openConflict = useMemo(() => {
    const forPerson = (conflictRows.data?.rows ?? []).filter((item) => item.person_id === effectivePersonId)
    return forPerson.find((item) => item.id === conflictId) ?? forPerson[0] ?? null
  }, [conflictRows.data, effectivePersonId, conflictId])
  const conflictEvidence = readConflictEvidence(openConflict?.evidence)
  /** Whose contract the suggestion is asked about: the held pair's, falling back to the
   *  department the queue item was raised against. */
  const heldPairContractId = useMemo(() => {
    const raw = (openConflict?.evidence as Record<string, unknown> | undefined)?.held_pair
    return typeof raw === 'object' && raw !== null && typeof (raw as Record<string, unknown>).employment_contract_id === 'string'
      ? ((raw as Record<string, unknown>).employment_contract_id as string)
      : null
  }, [openConflict])
  const heldPairDepartmentId = openConflict?.department_id ?? null
  /** `POST /attendance/suggest` is addressed by DEPARTMENT + date, with the contract when
   *  the held pair names one. No department means the button stays disabled rather than
   *  guessing a roster the person may not be on. */
  const suggestParams = useMemo(() => {
    if (!heldPairDepartmentId) return null
    return heldPairContractId
      ? { department: heldPairDepartmentId, date, contract: heldPairContractId }
      : { department: heldPairDepartmentId, date }
  }, [heldPairDepartmentId, heldPairContractId, date])

  /**
   * The prefill itself: the FIRST suggested segment's IN and OUT are the two clocks, and
   * the R1 flag is copied from what the server suggested rather than guessed here — the
   * server is the only thing that knows which side crosses midnight.
   */
  const prefillFromSuggestion = (segments: readonly SegmentInput[] | null | undefined) => {
    const first = segments?.[0]
    if (!first) {
      setManualError('لا يوجد مقترح لهذا اليوم — اكتب الوقت يدويًا')
      return
    }
    setTypedTime(repairMode === 'complete-in' ? first.in_at : first.out_at)
    if (first.ends_next_day) setTypedEndsNextDay(true)
  }

  // The API marks event claims across entry dates, so an overnight OUT is unavailable on its calendar day.
  const inCandidates = useMemo(() => rows.filter((p) => p.cleaning_state === 'kept' && p.punch_state === 'check_in' && !p.paired), [rows])
  const outCandidates = useMemo(() => {
    const selectedIn = inCandidates.find((p) => p.id === manualIn)
    const following = repairMode === 'existing' && selectedIn
      ? (nextPunchesQuery.data?.rows ?? []).filter((p) => {
        const span = new Date(p.punched_at).getTime() - new Date(selectedIn.punched_at).getTime()
        return ammanDate(p.punched_at) === nextDate && span > 0 && span <= 20 * 3_600_000
      })
      : []
    return [...rows, ...following].filter((p) => p.cleaning_state === 'kept' && p.punch_state === 'check_out' && !p.paired)
  }, [rows, nextPunchesQuery.data?.rows, inCandidates, manualIn, repairMode, nextDate])

  // §2.5's «no audit endpoint has a contract» — pairs.pairing_method !== 'state_machine'
  // are the repair history this screen CAN show (spec.md:467, no second endpoint needed).
  const repairHistory = useMemo(() => pairs.filter((p) => p.pairing_method !== 'state_machine'), [pairs])

  function submitManualPair() {
    if (manualPair.isPending) return
    if (repairMode === 'existing' && (!manualIn || !manualOut)) { setManualError('اختر بصمة دخول وبصمة خروج أولاً'); return }
    if (repairMode === 'complete-out' && (!manualIn || !typedTime)) { setManualError('اختر بصمة الدخول وأدخل وقت الخروج'); return }
    if (repairMode === 'complete-in' && (!manualOut || !typedTime)) { setManualError('اختر بصمة الخروج وأدخل وقت الدخول'); return }
    const reason = manualReason
    if (!reason) { setManualError('اختر السبب'); return }
    const selectedReason = reasonRows.find((row) => row.id === reason)
    if (selectedReason?.requires_note && !manualNote.trim()) { setManualError('أضف ملاحظة لهذا السبب'); return }
    setManualError(null)
    let repairInput
    if (repairMode === 'existing') {
      repairInput = { in_event_id: manualIn, out_event_id: manualOut, reason_code_id: reason, note: manualNote.trim() || null }
    } else if (repairMode === 'complete-out') {
      const punch = inCandidates.find((row) => row.id === manualIn)
      if (!punch) { setManualError('اختر بصمة دخول متاحة'); return }
      // PD-673 WS-D §20: the browser sends a CLOCK, never an ISO it composed itself. The
      // server owns the instant (PD-272's one composer) because a tablet's timezone
      // knowledge is exactly what is under suspicion when a punch time is disputed.
      //
      // `ends_next_day` is the ONLY spelling of 24 hours (R1): an out that reads EARLIER
      // than the in already means the next day by the ordering rule, so the flag is sent
      // only for the equal-clocks completion the operator cannot express otherwise — and it
      // is never inferred, because equal clocks without it is a zero-length claim the
      // contract refuses (`segment.ts:209-217`).
      repairInput = {
        in_event_id: manualIn,
        out_at: typedTime,
        ...(typedEndsNextDay ? { ends_next_day: true } : {}),
        reason_code_id: reason,
        note: manualNote.trim() || null,
      }
    } else {
      const punch = outCandidates.find((row) => row.id === manualOut)
      if (!punch) { setManualError('اختر بصمة خروج متاحة'); return }
      repairInput = {
        out_event_id: manualOut,
        in_at: typedTime,
        ...(typedEndsNextDay ? { ends_next_day: true } : {}),
        reason_code_id: reason,
        note: manualNote.trim() || null,
      }
    }
    manualPair.mutate(
      repairInput,
      {
        onSuccess: (result) => {
          setManualIn('')
          setManualOut('')
          setTypedTime('')
          setManualNote('')
          const ambiguous = result.attribution.outcome === 'ambiguous'
          setAmbiguousSuccess(ambiguous)
          flash(ambiguous
            ? 'تم حفظ الإصلاح، لكن إسناد الدوام غير واضح — راجع قائمة التحقق'
            : 'تم إنشاء سجل الدوام لهذا اليوم أو تحديثه')
        },
        onError: (err) => setManualError(err.messageAr || err.messageEn || 'تعذّر تنفيذ الاقتران اليدوي'),
      },
    )
  }

  /**
   * §15.3 — the ONE audited act, and the reason it is a discriminated union on the wire:
   * the three choices are three different structural outcomes, so a body that mixed a
   * `resolution` with someone else's `segments` has no honest reading and the contract
   * makes it unrepresentable.
   *
   * `keep_approved` REQUIRES a reason (the contract's own CHECK, not a client convention),
   * and the other two ask for one too because every act on money is attributed.
   */
  function submitConflictResolution() {
    if (!openConflict || resolveConflict.isPending) return
    if (!conflictReason) { setConflictError('اختر سبب الحسم'); return }
    if (conflictChoice === 'edited' && (!conflictIn || !conflictOut)) {
      setConflictError('اكتب وقت الدخول ووقت الخروج')
      return
    }
    setConflictError(null)
    const common = { reason_code_id: conflictReason, note: conflictNote.trim() || null }
    const body =
      conflictChoice === 'adopt_device'
        ? { resolution: 'adopt_device' as const, ...common }
        : conflictChoice === 'keep_approved'
          ? { resolution: 'keep_approved' as const, ...common }
          : {
              resolution: 'edited' as const,
              segments: [segmentInput(conflictIn, conflictOut, conflictEndsNextDay)],
              ...common,
            }
    resolveConflict.mutate(
      { itemId: openConflict.id, body },
      {
        onSuccess: (result) => {
          setConflictIn('')
          setConflictOut('')
          setConflictNote('')
          setConflictId(null)
          // ONE flash, not two: the toast holds a single message, so a second call would
          // replace the first and the operator would lose the confirmation.
          //
          // The hour delta is the number §15.2 promised the reviewer, so it is STATED rather
          // than left in the response body — a resolution that moved the day by two hours and
          // said only «تم» leaves the supervisor guessing.
          flash(
            result.hour_delta_seconds === 0
              ? 'تم حسم التعارض وتسجيل السبب'
              : `تم حسم التعارض — صار اليوم ${hourDeltaSentence(result.hour_delta_seconds)}`,
          )
        },
        onError: (err) => setConflictError(conflictRefusal(err)),
      },
    )
  }

  /**
   * §14 — supersede a wrong AUTOMATIC pair. The body is CLOCKS, never event ids: the
   * server decides `device_repaired` vs `supervisor_typed` by whether the replacement
   * lands on an instant this pair already recorded, and a replacement that keeps no real
   * punch and carries no reason is refused there rather than written.
   *
   * The note is therefore not optional in the UI: it is the sentence that defends a
   * replacement holding no device evidence at all.
   */
  function submitReplacePair() {
    const target = pairs.find((p) => p.id === replaceFor)
    if (!target || replacePair.isPending) return
    if (!replaceIn || !replaceOut) { setReplaceError('اكتب وقت الدخول ووقت الخروج'); return }
    if (!replaceReason) { setReplaceError('اختر سبب الاستبدال'); return }
    if (!replaceNote.trim()) { setReplaceError('اكتب ملاحظة تشرح سبب الاستبدال'); return }
    setReplaceError(null)
    replacePair.mutate(
      {
        pairId: target.id,
        body: {
          segments: [segmentInput(replaceIn, replaceOut, replaceEndsNextDay)],
          reason_code_id: replaceReason,
          note: replaceNote.trim(),
          // §2.15: never optional on money — the pair's OWN version, read with the day, so
          // two supervisors replacing the same pair cannot silently overwrite each other.
          expected_version: target.version,
        },
      },
      {
        onSuccess: () => {
          setReplaceFor(null)
          setReplaceIn('')
          setReplaceOut('')
          setReplaceNote('')
          flash('تم استبدال الاقتران — البصمات الأصلية محفوظة كدليل')
        },
        onError: (err) => setReplaceError(replaceRefusal(err)),
      },
    )
  }

  const punchCols: Col<PunchEventRow>[] = [
    { key: 'device', header: 'الجهاز', render: (p) => <Code>{p.device_serial}</Code> },
    { key: 'time', header: 'الوقت', numeric: true, render: (p) => <Code className="font-bold">{hm(p.punched_at)}</Code> },
    { key: 'dir', header: 'الاتجاه', render: (p) => <Badge tone={PUNCH_STATE_TONE[p.punch_state]}>{PUNCH_STATE_LABEL[p.punch_state]}</Badge> },
    { key: 'badge', header: 'البطاقة', render: (p) => <Code>{p.raw_badge}</Code> },
    { key: 'state', header: 'الحالة', render: (p) => <Badge tone={p.cleaning_state === 'kept' ? 'emerald' : p.cleaning_state === 'collapsed_duplicate' ? 'amber' : 'red'} dot>{CLEANING_STATE_LABEL[p.cleaning_state]}</Badge> },
  ]

  return (
    <Page
      screen={screen}
      icon={<Fingerprint className="w-4 h-4" />}
      toolbar={
        <>
          <Control label="بحث">
            <Input data-testid={TESTIDS.t6.search} value={search} onChange={(e) => { resetPage(); setSearch(e.target.value) }} placeholder="اسم أو رقم وظيفي…" className="w-40 !border-0 !p-0 focus:!ring-0 bg-transparent" />
          </Control>
          <Control label="الموظف">
            <select data-testid={TESTIDS.t6.person}
              value={effectivePersonId}
              onChange={(e) => { resetPage(); setPersonId(e.target.value) }}
              className="text-xs font-bold bg-transparent border-0 focus:ring-0 focus:outline-none text-slate-800 p-0 cursor-pointer max-w-[220px]"
            >
              {personId && !persons.some((person) => person.id === personId) && <option value={personId}>{linkedPerson.data?.name_ar ?? 'العامل المحدد'}</option>}
              {persons.map((p) => (
                <option key={p.id} value={p.id}>{p.master_job_number ?? '—'} — {p.name_ar}</option>
              ))}
            </select>
          </Control>
          <Control label="التاريخ">
            <Input data-testid={TESTIDS.t6.date} type="date" value={date} onChange={(e) => { if (e.target.value) { resetPage(); setDate(e.target.value) } }} className="!border-0 !p-0 focus:!ring-0 bg-transparent num font-bold" />
          </Control>
          {canOpenEmployeeMonth && effectivePersonId && (
            <Button
              variant="secondary"
              icon={<CalendarDays className="w-3.5 h-3.5" />}
              onClick={() => navigate(`/attendance/employee-month?${new URLSearchParams({ person: effectivePersonId, period: date.slice(0, 7) }).toString()}`)}
            >
              شهر الموظف
            </Button>
          )}
          {toast && <div className="mr-auto flex items-center gap-2 animate-fadeIn">
            <Badge tone="emerald" dot><CheckCircle2 className="w-3 h-3" />{toast}</Badge>
            {ambiguousSuccess && <Link data-testid={TESTIDS.t6.ambiguousQueueLink} className="text-[10px] font-semibold text-blue-700 underline" to="/attendance/queues">فتح قائمة التحقق</Link>}
          </div>}
        </>
      }
    >
      {catalogueError && (
        <Callout tone="red" title="تعذّر تحميل دليل الموظفين" icon={<AlertTriangle className="w-3.5 h-3.5" />}>
          {catalogueError.messageAr || catalogueError.messageEn || 'تعذّر الاتصال بالخادم'}
        </Callout>
      )}

      {punchesQuery.isError && !data && (
        <Callout tone="red" title="تعذّر تحميل بصمات اليوم" icon={<AlertTriangle className="w-3.5 h-3.5" />}>
          {punchesQuery.error.messageAr || punchesQuery.error.messageEn || 'تعذّر الاتصال بالخادم'}
          {punchesQuery.error.traceId && <span className="block num text-[10px] mt-1 opacity-70">trace: {punchesQuery.error.traceId}</span>}
        </Callout>
      )}

      {!data && !punchesQuery.isError && (
        <p className="text-[11px] text-slate-400 shrink-0">جارٍ تحميل بصمات اليوم…</p>
      )}

      {/* Nothing below is a fact until the day has answered: a 404 or a pending read renders
          neither a zero KPI nor «لا اقترانات» (INV-7 — a zero is a claim, an absence is not). */}
      {data && (<>
      {/* R9 — the exempt note, FIRST, above the indicators: the reason the day has no
          attendance sits above the numbers, not buried under them. It reads the server's own
          per-contract verdict (`PunchListResponse.contracts_exempt`) and is shown when ANY of
          this person's contracts live on this date as exempt — per contract, because OD-6:
          a man on a fixed-pay contract and a `يوميات` one at once is exempt on one and not on
          the other, and the evidence below belongs to both. */}
      {dayIsExempt && (
        <Callout
          tone="blue"
          title="معفى من البصمة"
          icon={<CheckCircle2 className="w-3.5 h-3.5" />}
          className="shrink-0"
          data-testid={TESTIDS.t6.exemptNote}
        >
          {EXEMPT_NOTE_AR}
        </Callout>
      )}

      <div className="shrink-0 grid grid-cols-3 lg:grid-cols-5 gap-2">
            <KpiCard label="معتمدة" value={<Num kind="int" value={totals.kept} tone="good" />} tone="emerald" icon={<Fingerprint className="w-4 h-4" />} />
            <KpiCard label="مطوية كتكرار" value={<Num kind="int" value={totals.collapsed_duplicate} />} tone="amber" />
            <KpiCard label="مستبعدة كضجيج" value={<Num kind="int" value={totals.discarded_noise} />} tone="red" />
            <KpiCard label="غير مقترنة" value={<Num kind="int" value={totals.unpaired} tone={totals.unpaired ? 'bad' : 'plain'} />} tone="purple" />
            <KpiCard label="زمن الجهاز" value={<span className="num">{Hours.fromSeconds(totals.device_time.seconds).toDecimalHours().toDecimalPlaces(1).toString()}</span>} tone="slate" context="Σ أزواج اليوم المغلقة" />
          </div>

          <Card className="shrink-0" title="الخط الزمني — 24 ساعة" icon={<Clock3 className="w-4 h-4" />} refId="PRD §6.0(3)">
            <div dir="ltr" className="relative h-16 mx-1 bg-slate-50 rounded border border-slate-200">
              <div className="absolute inset-0 flex">
                {Array.from({ length: 25 }).map((_, h) => (
                  <div key={h} className="flex-1 border-r border-slate-100 last:border-r-0 relative">
                    {h % 2 === 0 && <span className="absolute -bottom-4 -translate-x-1/2 text-[9px] text-slate-400 num">{String(h).padStart(2, '0')}</span>}
                  </div>
                ))}
              </div>
              {pairs.map((pair) => {
                const start = minutesOfDay(pair.in_at)
                const end = pair.out_at ? minutesOfDay(pair.out_at) : start
                // BR-5: a pair that crosses midnight is drawn from its check-in to the END of
                // this day (the rest of it belongs to the next day's paper) — never from the
                // out-time to the in-time, which is exactly the hours NOT worked.
                const crosses = pair.crosses_midnight || end < start
                const left = start
                const width = Math.max(crosses ? 1440 - start : end - start, 4)
                return (
                  <div
                    key={pair.id}
                    className="absolute top-1/2 -translate-y-1/2 h-2 bg-blue-200/70 rounded"
                    style={{ left: `${(left / 1440) * 100}%`, width: `${(width / 1440) * 100}%` }}
                  />
                )
              })}
              {rows.map((p) => {
                const pct = (minutesOfDay(p.punched_at) / 1440) * 100
                return (
                  <button
                    key={p.id}
                    title={`${hm(p.punched_at)} — ${PUNCH_STATE_LABEL[p.punch_state]}`}
                    style={{ left: `${pct}%` }}
                    className="absolute top-1/2 -translate-y-1/2 -translate-x-1/2 flex flex-col items-center gap-0.5 group"
                  >
                    <span className={cn('block w-2.5 h-2.5 rounded-full border-2 border-white shadow', CLEANING_STATE_DOT[p.cleaning_state])} />
                    <span className="opacity-0 group-hover:opacity-100 transition text-[9px] num bg-slate-800 text-white rounded px-1 py-0.5 whitespace-nowrap absolute top-4">
                      {hm(p.punched_at)} · {PUNCH_STATE_LABEL[p.punch_state]}
                    </span>
                  </button>
                )
              })}
            </div>
            <div className="flex items-center gap-3 mt-6 text-[10px] text-slate-500">
              {(Object.keys(CLEANING_STATE_DOT) as CleaningState[]).map((s) => (
                <span key={s} className="flex items-center gap-1"><span className={cn('w-2 h-2 rounded-full', CLEANING_STATE_DOT[s])} />{CLEANING_STATE_LABEL[s]}</span>
              ))}
            </div>
          </Card>

          <Card className="shrink-0" title="البصمات الخام" icon={<Fingerprint className="w-4 h-4" />} refId="FR-ATT-1/2" dense>
            <DataTable
              cols={punchCols} rows={[...rows] as PunchEventRow[]} rowKey={(p) => p.id}
              rowTone={(p) => CLEANING_STATE_ROW_TONE[p.cleaning_state]}
              footer countLabel="بصمة"
            />
          </Card>

          <Card
            className="shrink-0" title="البصمات غير المحسومة" icon={<HelpCircle className="w-4 h-4" />} refId="FR-ATT-2" dense
            footer={unresolvedQuery.data && (
              <div className="flex items-center justify-between gap-3">
                <RowCount n={unresolvedQuery.data.total_row_count} label="بصمة" />
                <Pager page={page} limit={limit} totalRowCount={unresolvedQuery.data.total_row_count} onPage={setPage} />
              </div>
            )}
          >
            {unresolvedQuery.isError ? (
              <Callout tone="red" title="تعذّر تحميل البصمات غير المحسومة" icon={<AlertTriangle className="w-3.5 h-3.5" />}>
                {unresolvedQuery.error.messageAr || unresolvedQuery.error.messageEn || 'تعذّر الاتصال بالخادم'}
              </Callout>
            ) : (
              <DataTable
                cols={punchCols}
                rows={(unresolvedQuery.data?.rows ?? []) as PunchEventRow[]}
                rowKey={(p) => p.id}
                rowTone={(p) => CLEANING_STATE_ROW_TONE[p.cleaning_state]}
                totals={unresolvedQuery.data?.totals}
                totalRowCount={unresolvedQuery.data?.total_row_count}
                footer
                countLabel="بصمة"
              />
            )}
          </Card>

          <Card className="shrink-0" title="قرارات الاقتران" icon={<ArrowLeftRight className="w-4 h-4" />} refId="FR-ATT-3 · BR-5">
            <div className="space-y-2">
              {pairs.length === 0 && (
                <p className="text-[11px] text-slate-400 text-center py-4">لا اقترانات لهذا اليوم</p>
              )}
              {pairs.map((pair) => (
                <div key={pair.id} data-testid={TESTIDS.t6.pairRow} data-row-key={pair.id} className="border rounded p-2 border-slate-200 bg-slate-50/40">
                  <div className="flex items-center gap-3 flex-wrap">
                    <span className="text-[11px] font-semibold text-slate-700">
                      دخول <Code className="font-bold">{pair.in_at ? hm(pair.in_at) : '—'}</Code>
                      <ArrowLeftRight className="w-3 h-3 inline mx-1 text-slate-400" />
                      خروج <Code className="font-bold">{pair.out_at ? hm(pair.out_at) : '—'}</Code>
                    </span>
                    <span className="num text-[10px] text-slate-500">{fmtDate(pair.entry_date)}</span>
                    <Badge tone="blue">{PAIRING_METHOD_LABEL[pair.pairing_method]}</Badge>
                    <Badge tone="slate">{PAIR_CONFIDENCE_LABEL[pair.confidence]}</Badge>
                    {pair.crosses_midnight && (
                      <span title="يعبر منتصف الليل"><MoonStar className="w-3.5 h-3.5 text-indigo-500" /></span>
                    )}
                    <span className="text-[10px] text-slate-500">
                      {pair.duration_seconds !== null ? <Num kind="int" value={pair.duration_seconds} suffix=" ث" /> : <span className="text-slate-300">—</span>}
                    </span>
                    <button onClick={() => setOpenTrace((o) => o === pair.id ? null : pair.id)} className="mr-auto flex items-center gap-1 text-[10px] text-slate-400 hover:text-blue-600 transition">
                      <HelpCircle className="w-3.5 h-3.5" /> لماذا هذا الاقتران؟
                    </button>
                    {canSettleConflict && (
                      <Button
                        data-testid={TESTIDS.t6.replaceFor(pair.id)}
                        variant="secondary"
                        icon={<GitCompareArrows className="w-3.5 h-3.5" />}
                        onClick={() => {
                          setReplaceFor((o) => (o === pair.id ? null : pair.id))
                          setReplaceError(null)
                          setReplaceIn(segmentClock(pair.in_at))
                          setReplaceOut(pair.out_at ? segmentClock(pair.out_at) : '')
                        }}
                      >
                        استبدال الزوج
                      </Button>
                    )}
                  </div>
                  {replaceFor === pair.id && (
                    <div className="mt-2 border border-amber-300 bg-amber-50/40 rounded p-2">
                      <p className="text-[10px] text-slate-600 mb-2">
                        استبدال الاقتران الآلي — البصمات الأصلية تبقى محفوظة كدليل، ولا يُحذف شيء.
                      </p>
                      <div className="flex flex-wrap items-end gap-2">
                        <Field label="وقت الدخول" className="w-36">
                          <Input data-testid={TESTIDS.t6.replaceIn} type="time" value={replaceIn} onChange={(e) => setReplaceIn(e.target.value)} />
                        </Field>
                        <Field label="وقت الخروج" className="w-36">
                          <Input data-testid={TESTIDS.t6.replaceOut} type="time" value={replaceOut} onChange={(e) => setReplaceOut(e.target.value)} />
                        </Field>
                        <label className="flex items-center gap-1.5 text-[11px] text-slate-700 h-9" data-testid={TESTIDS.t6.replaceEndsNextDay}>
                          <Checkbox checked={replaceEndsNextDay} onChange={(e) => setReplaceEndsNextDay(e.target.checked)} />
                          دوام 24 ساعة
                        </label>
                        <Field label="سبب الاستبدال" className="w-52">
                          <Select data-testid={TESTIDS.t6.replaceReason} value={replaceReason} onChange={(e) => setReplaceReason(e.target.value)}>
                            <option value="">اختر السبب…</option>
                            {reasonRows.map((r) => <option key={r.id} value={r.id}>{r.name_ar}</option>)}
                          </Select>
                        </Field>
                        <Field label="ملاحظة" className="w-52">
                          <Input data-testid={TESTIDS.t6.replaceNote} value={replaceNote} onChange={(e) => setReplaceNote(e.target.value)} placeholder="مطلوبة — تشرح سبب الاستبدال" />
                        </Field>
                        <Button data-testid={TESTIDS.t6.replaceSubmit} variant="primary" onClick={submitReplacePair} disabled={replacePair.isPending}>
                          {replacePair.isPending ? 'جارٍ الاستبدال…' : 'حفظ الاستبدال'}
                        </Button>
                      </div>
                      {replaceError && (
                        <Callout tone="red" title="تعذّر استبدال الاقتران" icon={<AlertTriangle className="w-3.5 h-3.5" />} className="mt-2" data-testid={TESTIDS.t6.replaceError}>
                          {replaceError}
                        </Callout>
                      )}
                    </div>
                  )}
                  <div className="mt-2 flex items-center gap-2 flex-wrap text-[10px] text-slate-600">
                    {/* ONE vocabulary for an origin (R1): «مُدخل يدويًا» was this screen's own
                        second word for what `lib/segment-origin.ts` spells «يدوي», so a supervisor
                        reading a typed side here and the same side on the conflict panel saw two
                        words for one fact. The side is read off the SAME field the panel reads —
                        `in_event_id`/`out_event_id` set means the device vouched for it, and a
                        null means a supervisor typed it. */}
                    <span>الدخول: {pair.in_event_id ? SEGMENT_ORIGIN_AR.device : SEGMENT_ORIGIN_AR.supervisor_typed}</span>
                    <span>الخروج: {pair.out_event_id ? SEGMENT_ORIGIN_AR.device : SEGMENT_ORIGIN_AR.supervisor_typed}</span>
                    {pair.pairing_method === 'manual_pair' || pair.pairing_method === 'manual_completion'
                      ? <Badge tone="purple">مُصلَح من بصمة</Badge> : null}
                    <span>المنفذ: {pair.created_by_name_ar ?? pair.created_by ?? '—'}</span>
                    <span>السبب: {pair.reason_name_ar ?? pair.reason_code ?? '—'}</span>
                  </div>
                  {openTrace === pair.id && (
                    <div className="mt-2 bg-white border border-slate-200 rounded p-2 flex items-start gap-2 text-[11px]">
                      <span className="text-[9px] font-bold rounded px-1.5 py-0.5 shrink-0 mt-0.5 border bg-slate-50 text-slate-600 border-slate-200">{PAIRING_METHOD_LABEL[pair.pairing_method]}</span>
                      <span className="text-slate-700 leading-relaxed">{PAIR_CONFIDENCE_LABEL[pair.confidence]} — {pair.reason_name_ar ?? pair.reason_code ?? 'لا سبب مسجل'} — {pair.note ?? 'لا ملاحظة مرفقة'}</span>
                    </div>
                  )}
                </div>
              ))}
            </div>
          </Card>
          {/* PD-673 §15.2 — THE CONFLICT PANEL. Both sides side by side, the hour delta
              between them, and the three audited acts. It is absent when nothing is open
              rather than showing an empty card, because an empty panel reads as «nothing
              to decide» and a pending read is not that answer (INV-7). */}
          {conflictRows.isError && (
            <Callout tone="red" title="تعذّر تحميل التعارضات" icon={<AlertTriangle className="w-3.5 h-3.5" />}>
              {conflictRows.error.messageAr || 'تعذّر الاتصال بالخادم'}
            </Callout>
          )}
          {openConflict && conflictEvidence && (
            <Card
              className="shrink-0 border-red-300"
              data-testid={TESTIDS.t6.conflictPanel}
              title={CONFLICT_TITLE}
              icon={<AlertTriangle className="w-4 h-4" />}
              refId="FR-ATT-3"
            >
              <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
                {/* DEVICE FIRST, per §15.2: the arriving fingerprint is the side that
                    opened the conflict, and «اعتماد بصمة الجهاز» is pre-selected because
                    the panel must never imply the approved hours are the default answer. */}
                <div
                  data-testid={TESTIDS.t6.conflictDeviceSegment}
                  className={cn('border rounded p-3', conflictChoice === 'adopt_device' ? 'border-blue-400 bg-blue-50/50' : 'border-slate-200')}
                >
                  <div className="flex items-center gap-2 mb-1">
                    <Badge tone="blue">بصمة الجهاز</Badge>
                    <span className="text-[10px] text-slate-500">{originLabel(conflictEvidence.device?.origin ?? 'device')}</span>
                  </div>
                  <p className="num text-[15px] font-bold text-slate-800" dir="ltr">
                    {segmentClock(conflictEvidence.device?.in_at ?? null) || '—'} ← {segmentClock(conflictEvidence.device?.out_at ?? null) || '—'}
                  </p>
                  <p className="text-[10px] text-slate-500">المدة: {hoursDisplay(conflictEvidence.device?.duration_seconds ?? deviceSeconds(conflictEvidence))} ساعة</p>
                </div>

                <div
                  data-testid={TESTIDS.t6.conflictApprovedSegment}
                  className={cn('border rounded p-3', conflictChoice === 'keep_approved' ? 'border-emerald-400 bg-emerald-50/50' : 'border-slate-200')}
                >
                  <div className="flex items-center gap-2 mb-1">
                    <Badge tone="emerald">الحضور المعتمد</Badge>
                    <span className="text-[10px] text-slate-500">{originLabel(conflictEvidence.approved?.origin ?? 'device')}</span>
                  </div>
                  <p className="num text-[15px] font-bold text-slate-800" dir="ltr">
                    {segmentClock(conflictEvidence.approved?.in_at ?? null) || '—'} ← {segmentClock(conflictEvidence.approved?.out_at ?? null) || '—'}
                  </p>
                  <p className="text-[10px] text-slate-500">المدة: {hoursDisplay(conflictEvidence.approved?.duration_seconds ?? null)} ساعة</p>
                </div>
              </div>

              {/* The hour delta is the number §15.2 promised the reviewer, and the approval
                  state is the record's own origin rollup — quoted, never re-derived. */}
              <div className="mt-3 flex flex-wrap items-center gap-2">
                <Badge tone="amber" data-testid={TESTIDS.t6.conflictHourDelta}>
                  <Scale className="w-3 h-3" />
                  فرق الساعات: {hourDeltaSentence(conflictEvidence.hour_difference_seconds)}
                </Badge>
                <Badge tone="slate" data-testid={TESTIDS.t6.conflictApprovalState}>
                  حالة الحضور المعتمد: {originLabel(conflictEvidence.approved?.origin ?? 'device')}
                </Badge>
                {conflictEvidence.overlap_seconds !== null && (
                  <Badge tone="slate">مدة التداخل: {hoursDisplay(conflictEvidence.overlap_seconds)} ساعة</Badge>
                )}
              </div>

              {canSettleConflict ? (
                <>
                  <div className="mt-3 flex flex-wrap gap-2">
                    <Button
                      data-testid={TESTIDS.t6.conflictChoice('adopt_device')}
                      aria-pressed={conflictChoice === 'adopt_device'}
                      variant={conflictChoice === 'adopt_device' ? 'primary' : 'secondary'}
                      onClick={() => { setConflictChoice('adopt_device'); setConflictError(null) }}
                    >
                      اعتماد بصمة الجهاز
                    </Button>
                    <Button
                      data-testid={TESTIDS.t6.conflictChoice('keep_approved')}
                      aria-pressed={conflictChoice === 'keep_approved'}
                      variant={conflictChoice === 'keep_approved' ? 'primary' : 'secondary'}
                      onClick={() => { setConflictChoice('keep_approved'); setConflictError(null) }}
                    >
                      الإبقاء على الحضور المعتمد
                    </Button>
                    <Button
                      data-testid={TESTIDS.t6.conflictChoice('edited')}
                      aria-pressed={conflictChoice === 'edited'}
                      variant={conflictChoice === 'edited' ? 'primary' : 'secondary'}
                      onClick={() => { setConflictChoice('edited'); setConflictError(null) }}
                    >
                      إدخال وقت آخر
                    </Button>
                  </div>

                  {conflictChoice === 'edited' && (
                    <div className="mt-3 flex flex-wrap items-end gap-2">
                      <Field label="وقت الدخول" className="w-36">
                        <Input data-testid={TESTIDS.t6.conflictEditedIn} type="time" value={conflictIn} onChange={(e) => setConflictIn(e.target.value)} />
                      </Field>
                      <Field label="وقت الخروج" className="w-36">
                        <Input data-testid={TESTIDS.t6.conflictEditedOut} type="time" value={conflictOut} onChange={(e) => setConflictOut(e.target.value)} />
                      </Field>
                      <label className="flex items-center gap-1.5 text-[11px] text-slate-700 h-9" data-testid={TESTIDS.t6.conflictEditedEndsNextDay}>
                        <Checkbox checked={conflictEndsNextDay} onChange={(e) => setConflictEndsNextDay(e.target.checked)} />
                        دوام 24 ساعة
                      </label>
                    </div>
                  )}

                  <div className="mt-3 flex flex-wrap items-end gap-2">
                    <Field label="سبب الحسم" className="w-56">
                      <Select data-testid={TESTIDS.t6.conflictReason} value={conflictReason} onChange={(e) => setConflictReason(e.target.value)}>
                        <option value="">اختر السبب…</option>
                        {reasonRows.map((r) => <option key={r.id} value={r.id}>{r.name_ar}</option>)}
                      </Select>
                    </Field>
                    <Field label="ملاحظة" className="w-56">
                      <Input data-testid={TESTIDS.t6.conflictNote} value={conflictNote} onChange={(e) => setConflictNote(e.target.value)} placeholder={conflictChoice === 'keep_approved' ? 'لماذا نُبقي الحضور المعتمد؟' : 'اختياري'} />
                    </Field>
                    <Button data-testid={TESTIDS.t6.conflictSubmit} variant="primary" onClick={submitConflictResolution} disabled={resolveConflict.isPending}>
                      {resolveConflict.isPending ? 'جارٍ الحسم…' : 'حسم التعارض'}
                    </Button>
                  </div>
                </>
              ) : (
                <Callout tone="amber" className="mt-3">
                  لا تملك صلاحية حسم التعارضات — يستطيع المشرف المراجعتها في <Link className="font-semibold text-blue-700 underline" to="/attendance/queues">قائمة التحقق</Link>.
                </Callout>
              )}

              {conflictError && (
                <Callout tone="red" title="تعذّر حسم التعارض" icon={<AlertTriangle className="w-3.5 h-3.5" />} className="mt-2" data-testid={TESTIDS.t6.conflictError}>
                  {conflictError}
                </Callout>
              )}
            </Card>
          )}
      </>)}

          <Card className="shrink-0" title="إصلاح الاقتران" icon={<Wrench className="w-4 h-4" />} refId="FR-ATT-3 · PD-135">
            <div className="flex flex-wrap gap-2 mb-3">
              <Button data-testid={TESTIDS.t6.pairExisting} variant={repairMode === 'existing' ? 'primary' : 'secondary'} onClick={() => { setRepairMode('existing'); setManualError(null) }}>اقتران بصمتين موجودتين</Button>
              <Button data-testid={TESTIDS.t6.completeOut} variant={repairMode === 'complete-out' ? 'primary' : 'secondary'} onClick={() => { setRepairMode('complete-out'); setManualError(null) }}>إكمال الخروج المفقود</Button>
              <Button data-testid={TESTIDS.t6.completeIn} variant={repairMode === 'complete-in' ? 'primary' : 'secondary'} onClick={() => { setRepairMode('complete-in'); setManualError(null) }}>إكمال الدخول المفقود</Button>
            </div>
            <div className="flex flex-wrap items-end gap-2">
              {repairMode !== 'complete-in' && <Field label="بصمة الدخول" className="w-48">
                <Select data-testid={TESTIDS.t6.inPunch} value={manualIn} onChange={(e) => { setManualIn(e.target.value); setManualOut('') }}>
                  <option value="">اختر…</option>
                  {inCandidates.map((p) => <option key={p.id} value={p.id}>{hm(p.punched_at)} — {CLEANING_STATE_LABEL[p.cleaning_state]}</option>)}
                </Select>
              </Field>}
              {repairMode !== 'complete-out' && <Field label="بصمة الخروج" className="w-48">
                <Select data-testid={TESTIDS.t6.outPunch} value={manualOut} onChange={(e) => setManualOut(e.target.value)}>
                  <option value="">اختر…</option>
                  {outCandidates.map((p) => <option key={p.id} value={p.id}>{ammanDate(p.punched_at) === date ? '' : `${fmtDate(ammanDate(p.punched_at))} · `}{hm(p.punched_at)} — {CLEANING_STATE_LABEL[p.cleaning_state]}</option>)}
                </Select>
              </Field>}
              {repairMode !== 'existing' && <Field label={repairMode === 'complete-out' ? 'وقت الخروج' : 'وقت الدخول'} className="w-36">
                <Input data-testid={TESTIDS.t6.typedTime} type="time" value={typedTime} onChange={(e) => setTypedTime(e.target.value)} />
              </Field>}
              {repairMode !== 'existing' && (
                <label className="flex items-center gap-1.5 text-[11px] text-slate-700 h-9" data-testid={TESTIDS.t6.typedEndsNextDay}>
                  <Checkbox
                    checked={typedEndsNextDay}
                    onChange={(e) => setTypedEndsNextDay(e.target.checked)}
                  />
                  دوام 24 ساعة (ينتهي في اليوم التالي)
                </label>
              )}
              {repairMode !== 'existing' && canSettleConflict && (
                <Button
                  data-testid={TESTIDS.t6.suggestPrefill}
                  variant="secondary"
                  icon={<RefreshCw className="w-3.5 h-3.5" />}
                  disabled={suggest.isPending || !suggestParams}
                  onClick={() => {
                    if (!suggestParams) return
                    setManualError(null)
                    suggest.mutate(suggestParams, {
                      // The suggestion is REFUSED rather than guessed: §2.10 answers `null`
                      // on a rest day or a window whose length disagrees with the roster
                      // (74/74 boundary work days), and typing a wrong hour is worse than
                      // asking the supervisor to write it.
                      onSuccess: (result) => prefillFromSuggestion(result.rows?.[0]?.segments),
                      onError: (err) => setManualError(err.messageAr || 'تعذّر جلب المقترح'),
                    })
                  }}
                >
                  {suggest.isPending ? 'جارٍ جلب المقترح…' : 'اقتراح وقت من الروستر'}
                </Button>
              )}
              <Field label="سبب التعديل" className="w-56">
                <Select data-testid={TESTIDS.t6.reason} value={manualReason} onChange={(e) => setManualReason(e.target.value)}>
                  <option value="">اختر السبب…</option>
                  {reasonRows.map((r) => <option key={r.id} value={r.id}>{r.name_ar}</option>)}
                </Select>
                {reasonCodesError && <p className="text-[10px] text-red-600 mt-1">{reasonCodesError}</p>}
              </Field>
              <Field label="ملاحظة" className="w-56">
                <Input data-testid={TESTIDS.t6.note} value={manualNote} onChange={(e) => setManualNote(e.target.value)} placeholder={reasonRows.find((r) => r.id === manualReason)?.requires_note ? 'مطلوبة لهذا السبب' : 'اختياري'} />
              </Field>
              <Button data-testid={TESTIDS.t6.submit} variant="primary" onClick={submitManualPair} disabled={manualPair.isPending || reasonCodesError !== null}>{manualPair.isPending ? 'جارٍ التنفيذ…' : 'حفظ الإصلاح'}</Button>
            </div>
            {manualError && (
              <Callout tone="red" title="تعذّر تنفيذ الاقتران" icon={<AlertTriangle className="w-3.5 h-3.5" />} className="mt-2">{manualError}</Callout>
            )}
            <Callout tone="slate" className="mt-2">
              يُسجَّل الإصلاح مع السبب ويظهر فوراً في قرارات الاقتران أعلاه. إذا تعذّر تحديد العقد، ستجده في <Link className="font-semibold text-blue-700 underline" to="/attendance/queues">قائمة التحقق</Link>.
            </Callout>
          </Card>

          <Card className="shrink-0" title="سجل الإصلاحات والتدقيق" icon={<HistoryIcon className="w-4 h-4" />} refId="FR-ATT-12">
            {repairHistory.length === 0 ? (
              <p className="text-[11px] text-slate-400 py-4 text-center">لا إصلاحات ولا اقترانات يدوية مسجّلة على بصمات هذا اليوم.</p>
            ) : (
              <Timeline
                items={repairHistory.map((p) => ({
                  time: p.out_at ? hm(p.out_at) : hm(p.in_at),
                  title: PAIRING_METHOD_LABEL[p.pairing_method],
                  actor: p.created_by_name_ar ?? p.created_by ?? undefined,
                  body: [p.reason_name_ar ?? p.reason_code, p.note].filter(Boolean).join(' — ') || undefined,
                  tone: 'amber' as const,
                }))}
              />
            )}
            <p className="text-[10px] text-slate-400 mt-2">لا واجهة تدقيق مخصَّصة لهذا السجل بعد — هذه القائمة مبنية من أزواج اليوم غير الآلية (spec.md:467).</p>
          </Card>
    </Page>
  )
}
