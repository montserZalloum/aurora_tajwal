import { useEffect, useState, type ComponentType } from 'react'
import {
  ListChecks, ShieldAlert, Clock3, CheckCircle2, PauseCircle, ArrowUpRight,
  ChevronRight, Scale, Users, AlertTriangle,
} from 'lucide-react'
import { Hours, QUEUE_KINDS, type MidnightSplitSource } from '@tajwal/contracts'
import { Page, Control, ControlSelect, EmptyState } from '../../ui/Page'
import { Card, KpiCard, Callout } from '../../ui/Card'
import { DataTable, type Col } from '../../ui/DataTable'
import { Badge, type Tone } from '../../ui/Badge'
import { Num, Code } from '../../ui/Num'
import { Button } from '../../ui/Button'
import { Field, Input, Select, Textarea, Checkbox, Stat } from '../../ui/Field'
import { Modal } from '../../ui/Modal'
import { cn } from '../../lib/utils'
import { fmtDate, fmtDateTime } from '../../lib/format'
import {
  useAssignQueueItem,
  useDeferQueueItem,
  useEscalateQueueItem,
  useResolveQueueItem,
  useReviewQueue,
  useReviewQueueItem,
  type QueueKind,
  type QueueSeverity,
  type ResolutionKind,
  type ResolutionRef,
  type ReviewQueueItemDetail,
  type ReviewQueueItemRow,
} from '../../api/queues'
import { useUsers } from '../../api/users'
import { useSites } from '../../api/org'
import { useReasonCodes } from '../../api/identity'
import MidnightPhChoice from './queue-payloads/MidnightPhChoice'
import UnauthorisedOvertime from './queue-payloads/UnauthorisedOvertime'
import type { ScreenDef } from '../../nav/screens'

/**
 * T-7 — إجراءات تحت التحقق (spec.md §2.13, §3.2.4, §5; screens.md). WIRED (P3-T17):
 * the list AND the kind rail are one round-trip, `GET /api/review-queue?…`
 * (`ReviewQueueListResponse` — PD-146: the rail is the payload's `kinds` field in the
 * contract's `QUEUE_KINDS` order, never a second fetch and never a client-side table),
 * the detail is `GET /api/review-queue/{id}`, and the four actions POST
 * `{id}/assign|defer|escalate|resolve`. Every prototype table this screen used to read
 * from `packages/seed-data` (`QUEUE_KINDS`, `buildQueueItems`, `USERS`, `REASON_CODES`,
 * `SITES`, `ADVANCES`, `buildPunches`) is deleted, not commented out (CONVENTIONS §6).
 *
 * Both GET routes landed under P3-T26 (PD-179 satisfied by its falsifier). An error is
 * still rendered as an `ApiError` callout with `messageAr` + trace id, never a crash.
 *
 * The rulings the wiring lives under (see `app/src/api/queues.ts`'s header):
 * PD-146 (twenty kinds, rail from the payload, `detector_shipped: false` greys a
 * kind rather than reading «clear», a null `queue_sla_rule_id` draws «لا توجد قاعدة»),
 * PD-116 (`admissible_resolutions` is the ONLY source of resolve buttons; the server
 * may narrow it per item, the screen never widens it), PD-155 (a deferral never moves
 * `due_at`, so the overdue mark stays — the badge reads the row's `overdue`, never a
 * recomputation), INV-5 (`age` is `{ seconds }` rendered through
 * `Hours.fromSeconds`; the «متبقٍ» badge is a clock delta against `due_at`, whole
 * hours, never money arithmetic).
 */

/** T-7 is `device: 'dual'` — the rail/list/detail already reflow at `lg`; below it the
 *  same components switch to touch density (DS-54) rather than becoming a second screen. */
const TOUCH_BREAKPOINT = 1023

/** Breakpoint watcher. Deterministic: no media API ⇒ desktop density. */
function useNarrowViewport(maxWidth: number) {
  const query = `(max-width: ${maxWidth}px)`
  const [narrow, setNarrow] = useState(
    () => typeof window !== 'undefined' && typeof window.matchMedia === 'function' && window.matchMedia(query).matches,
  )
  useEffect(() => {
    if (typeof window === 'undefined' || typeof window.matchMedia !== 'function') return
    const mq = window.matchMedia(query)
    const onChange = () => setNarrow(mq.matches)
    onChange()
    mq.addEventListener?.('change', onChange)
    return () => mq.removeEventListener?.('change', onChange)
  }, [query])
  return narrow
}

/** The rail's Arabic label per CONTRACT kind — the prototype's seventeen labels verbatim
 *  (`packages/seed-data/src/attendance.ts`'s display table, which five other pages keep
 *  reading), plus the three kinds it never carried (PD-146's twenty). */
const KIND_LABEL_AR: Record<QueueKind, string> = {
  unpaired_punch: 'بصمات غير مقترنة',
  orphan_out: 'بصمة يتيمة',
  over_20h_span: 'امتداد يتجاوز 20 ساعة',
  over_16h_person_day: 'يوم شخص يتجاوز 16 ساعة',
  over_24h_person_day: 'يوم شخص يتجاوز 24 ساعة',
  attribution_ambiguous: 'إسناد ملتبس بين قسمين',
  unknown_badge: 'بطاقة مجهولة',
  ambiguous_badge: 'بطاقة ملتبسة',
  foreign_candidate: 'مرشّح من موقع آخر',
  department_string_mismatch: 'عدم تطابق اسم القسم',
  roster_mismatch: 'عدم تطابق مع الروستر',
  punch_state_breach: 'خرق تسلسل حالات البصمة',
  geographic_implausibility: 'استحالة جغرافية',
  sync_conflict: 'تعارض مزامنة',
  stale_reference_disagreement: 'اختلاف بيانات مرجعية قديمة',
  midnight_ph_choice: 'اختيار منتصف الليل / العطلة',
  unauthorised_overtime: 'عمل إضافي غير مفوَّض',
  cross_statement_duplicate: 'تكرار عبر الكشوف',
  negative_rest_gap: 'فجوة راحة سالبة',
  advance_recovery: 'استرداد سلفة معلّق',
  // phase 5 (spec §3) — raised by the payroll run and its services
  negative_net: 'صافي سالب',
  tax_brackets_missing: 'شرائح الضريبة مفقودة',
  roster_exceeds_nominal: 'الروستر يتجاوز اليوم الاسمي',
  cycle_window_breach: 'حضور خارج نافذة الدورة',
  ss_pot_divergence: 'فارق وعاء الضمان عن الأجر',
  advance_reconciliation_gap: 'فجوة مطابقة السلف',
}

/** Per-ITEM severity (queue.ts:283-284 — the prototype's per-kind `tone` could never say
 *  one unpaired punch is critical and the next routine). */
const SEVERITY_LABEL: Record<QueueSeverity, string> = {
  info: 'معلومة',
  normal: 'عادية',
  high: 'عالية',
  critical: 'حرجة',
}
const SEVERITY_TONE: Record<QueueSeverity, Tone> = {
  info: 'slate',
  normal: 'blue',
  high: 'amber',
  critical: 'red',
}

/** One label per resolution the API can admit (PD-116) — the action bar renders nothing
 *  but `admissible_resolutions`, translated here and nowhere else. */
const RESOLUTION_LABEL_AR: Record<ResolutionKind, string> = {
  paired: 'اقتران',
  discarded: 'استبعاد',
  accepted_foreign: 'قبول ضمن هذا الموقع',
  returned: 'إعادة للموقع الأصلي',
  assigned_contract: 'إسناد إلى عقد',
  mapped_identifier: 'ربط بطاقة',
  acknowledged: 'إقرار',
  corrected: 'تصحيح',
  candidate_chosen: 'اختيار الاحتساب',
  authorisation_attached: 'إرفاق تفويض',
  accepted_unauthorised: 'قبول غير مفوَّض',
  server_version_kept: 'إبقاء نسخة الخادم',
  offline_version_applied: 'تطبيق النسخة غير المتصلة',
}

/** P4-T11 — the two classification kinds own their payload rendering (spec §5). The
 *  map is intentionally PARTIAL: every other queue kind keeps the generic evidence +
 *  candidates + actions rendering below, and a kind is added here only when a renderer
 *  exists for it. */
type ClassificationPayloadProps = {
  item: ReviewQueueItemRow
  onDecided?: (chosen: MidnightSplitSource) => void
}
const CLASSIFICATION_PAYLOADS: Partial<Record<QueueKind, ComponentType<ClassificationPayloadProps>>> = {
  midnight_ph_choice: MidnightPhChoice,
  unauthorised_overtime: UnauthorisedOvertime,
}

/** The defer reason-code domain — «تعديل دوام»'s slug (PD-286, `api/db/seed/catalog.ts:38`),
 *  the same domain T-1/T-2/T-6's pickers read. */
const REASON_DOMAIN = 'attendance_correction'

/** `evidence` is detector-written and deliberately open (queue.ts:241) — rendered
 *  verbatim, never summed and never filtered on. */
function evidenceText(value: unknown): string {
  if (value === null || value === undefined) return '—'
  if (typeof value === 'string') return value
  if (typeof value === 'number' || typeof value === 'boolean') return String(value)
  return JSON.stringify(value)
}

/** The defer modal's «حتى» default: tomorrow at the same clock time, in the local
 *  `datetime-local` shape. Called from the open handler, never in the render path. */
function defaultDeferUntil(): string {
  const t = new Date(Date.now() + 24 * 60 * 60 * 1000)
  const p = (v: number) => String(v).padStart(2, '0')
  return `${t.getFullYear()}-${p(t.getMonth() + 1)}-${p(t.getDate())}T${p(t.getHours())}:${p(t.getMinutes())}`
}

export default function Screen({ screen }: { screen: ScreenDef }) {
  /** Null until the list answers — the rail's FIRST entry then becomes the selected kind
   *  (PD-146: the payload is in `QUEUE_KINDS` order, so that is `unpaired_punch`).
   *  'blocks' is the «يحجب إقفال الشهر» aggregate: it sends NO `kind` (§4's query has no
   *  `blocks_close` filter) and narrows the answered rows client-side — the one place
   *  this screen filters locally. */
  const [kindSel, setKindSel] = useState<QueueKind | 'blocks' | null>(null)
  /** One clock read per mount for the «متبقٍ N س» badge (AGENTS.md: no `Date.now()` in the
   *  render path). The badge is a coarse hours figure; a refetch remounts the rows anyway. */
  const [mountedAt] = useState(() => Date.now())
  const [selectedItemId, setSelectedItemId] = useState<string | null>(null)
  const [siteFilter, setSiteFilter] = useState('')
  const [assigneeFilter, setAssigneeFilter] = useState('')
  const [overdueOnly, setOverdueOnly] = useState(false)

  const [choice, setChoice] = useState<Record<string, string>>({})
  const [flash, setFlash] = useState<string | null>(null)

  const [deferItemId, setDeferItemId] = useState<string | null>(null)
  const [deferUntil, setDeferUntil] = useState('')
  const [deferReason, setDeferReason] = useState('')
  const [deferNote, setDeferNote] = useState('')

  /** The inline ref form: which resolution is collecting its `resolution_ref` key's value. */
  const [resolvingWith, setResolvingWith] = useState<ResolutionKind | null>(null)
  const [refText, setRefText] = useState('')

  const isTouch = useNarrowViewport(TOUCH_BREAKPOINT)

  useEffect(() => {
    if (!flash) return
    const t = setTimeout(() => setFlash(null), 2600)
    return () => clearTimeout(t)
  }, [flash])

  // ── the toolbar/detail catalogues (PD-286: sites, users, reason codes are reads) ──
  const usersQuery = useUsers()
  const users = usersQuery.data?.rows ?? []
  const sitesQuery = useSites()
  const sites = sitesQuery.data?.rows ?? []
  const reasonCodesQuery = useReasonCodes(REASON_DOMAIN)
  const reasonCodes = reasonCodesQuery.data?.rows ?? []

  // ── the queue list — one fetch, rail embedded (PD-146) ─────────────────────
  const blocksSelected = kindSel === 'blocks'
  const queryKind = blocksSelected ? undefined : (kindSel ?? undefined)
  const listQuery = useReviewQueue({
    kind: queryKind,
    overdue: overdueOnly || undefined,
    site: siteFilter || undefined,
    assigned: assigneeFilter || undefined,
  })
  const list = listQuery.data ?? null
  const kinds = list?.kinds ?? []
  const rows = list?.rows ?? []
  const visibleRows = blocksSelected ? rows.filter((r) => r.blocks_close) : rows
  const activeKind: QueueKind | null = blocksSelected ? null : (kindSel ?? kinds[0]?.kind ?? null)

  // The first (unfiltered) answer carries the rail — apply its first entry as the default
  // selection, which refetches the list filtered to that kind. An effect rather than a derived
  // value because the default is a fact of the PREVIOUS answer (T03/T11/R02 use the same shape).
  useEffect(() => {
    if (kindSel !== null) return
    const first = list?.kinds[0]
    if (first) setKindSel(first.kind)
  }, [kindSel, list])

  // ── the selected item's detail (PD-116's admissible resolutions ride on it) ──
  const itemQuery = useReviewQueueItem(selectedItemId)
  const detail = itemQuery.data ?? null
  const detailRail = detail ? (kinds.find((k) => k.kind === detail.kind) ?? null) : null
  /** The selected list row — it already carries `evidence`/`candidates`, so a
   *  classification payload can render the moment a row is picked, before the detail
   *  round-trip lands (P4-T11; the list and detail answer the same row). */
  const selectedRow = selectedItemId ? (rows.find((r) => r.id === selectedItemId) ?? null) : null
  const payloadItem = detail ?? selectedRow
  /** The kind's dedicated payload renderer, when one exists (P4-T11). */
  const PayloadRenderer = payloadItem ? CLASSIFICATION_PAYLOADS[payloadItem.kind] : undefined

  // ── the four writes (each invalidates the ['review-queue'] prefix on success) ──
  const assignMutation = useAssignQueueItem()
  const deferMutation = useDeferQueueItem()
  const escalateMutation = useEscalateQueueItem()
  const resolveMutation = useResolveQueueItem()

  function pickKind(sel: QueueKind | 'blocks') {
    setKindSel(sel)
    setSelectedItemId(null)
    setResolvingWith(null)
  }

  function selectItem(id: string) {
    setSelectedItemId(id)
    setResolvingWith(null)
    setRefText('')
    assignMutation.reset()
    escalateMutation.reset()
    resolveMutation.reset()
  }

  function assignItem(item: ReviewQueueItemDetail, assignee: string) {
    assignMutation.mutate(
      { id: item.id, body: { assignee } },
      { onSuccess: (result) => setFlash(`تم تعيين البند إلى ${result.item.assigned_to_name_ar ?? assignee}`) },
    )
  }

  function escalateItem(item: ReviewQueueItemDetail) {
    escalateMutation.mutate(
      { id: item.id, body: {} },
      { onSuccess: (result) => setFlash(`تم تصعيد البند إلى ${result.item.escalates_to_role_name_ar ?? '—'}`) },
    )
  }

  function openDefer(item: ReviewQueueItemDetail) {
    deferMutation.reset()
    setDeferItemId(item.id)
    setDeferUntil(defaultDeferUntil())
    setDeferReason(reasonCodes[0]?.id ?? '')
    setDeferNote('')
  }

  function confirmDefer() {
    if (!deferItemId || deferMutation.isPending) return
    const reason = deferReason || reasonCodes[0]?.id || ''
    const untilDate = deferUntil ? new Date(deferUntil) : null
    if (!reason || !untilDate || Number.isNaN(untilDate.getTime())) return
    deferMutation.mutate(
      { id: deferItemId, body: { until: untilDate.toISOString(), reason_code_id: reason } },
      {
        onSuccess: () => {
          setFlash('تم تأجيل البند مع تسجيل السبب')
          setDeferItemId(null)
        },
      },
    )
  }

  function postResolve(item: ReviewQueueItemDetail, rk: ResolutionKind, ref: ResolutionRef | null) {
    resolveMutation.mutate(
      { id: item.id, body: { resolution_kind: rk, resolution_ref: ref } },
      {
        onSuccess: () => {
          setFlash(`تم حل البند ${item.id}${rk === 'candidate_chosen' ? ' — وفق الاحتساب المختار' : ''}`)
          setSelectedItemId(null)
          setResolvingWith(null)
        },
      },
    )
  }

  /** A resolution click: a judgement (null ref field) resolves outright; a priced pick
   *  uses the candidate the operator already chose (the must-pick guard survives);
   *  anything else opens the inline ref form for its one required key. */
  function startResolve(item: ReviewQueueItemDetail, rk: ResolutionKind) {
    const refField = item.resolution_ref_field[rk]
    if (refField === null) {
      postResolve(item, rk, null)
      return
    }
    if (refField === 'candidate_key') {
      const picked = choice[item.id]
      if (!picked) {
        setFlash('اختر أحد الاحتسابين المُسعّرين أولاً')
        return
      }
      postResolve(item, rk, { candidate_key: picked })
      return
    }
    setResolvingWith(rk)
    setRefText('')
  }

  function confirmResolveRef(item: ReviewQueueItemDetail) {
    if (!resolvingWith) return
    const refField = item.resolution_ref_field[resolvingWith]
    const value = refText.trim()
    if (!refField || !value) return
    postResolve(item, resolvingWith, { [refField]: value } as ResolutionRef)
  }

  /** P4-T11 — a midnight decision closes its own item; `useDecideMidnightPh` invalidates
   *  the queue prefix, so the list refetch drops the row and the pane returns to empty. */
  function handleMidnightDecided(chosen: MidnightSplitSource) {
    setFlash(`تم اعتماد اختيار الاحتساب (${chosen}) مع تسجيل السبب`)
    setSelectedItemId(null)
  }

  const actionError = assignMutation.error ?? escalateMutation.error ?? resolveMutation.error
  const rawAdmissible = actionError?.details?.admissible
  /** A 422 `InadmissibleResolutionDetails` carries the admissible list (queue.ts:449-456) —
   *  the refusal names what the caller may pick instead. */
  const admissibleInError = Array.isArray(rawAdmissible)
    ? rawAdmissible.filter((k): k is string => typeof k === 'string')
    : []

  const deferReasonEffective = deferReason || reasonCodes[0]?.id || ''
  /** PD-291: «تأكيد التأجيل» stays DISABLED until the reason catalogue has loaded and a
   *  reason is chosen — no intent is queued, the POST leaves from a tap that happened
   *  after the catalogue arrived. */
  const deferReady =
    reasonCodesQuery.data !== undefined && deferReasonEffective !== '' && deferUntil !== '' && !deferMutation.isPending

  const itemCols: Col<ReviewQueueItemRow>[] = [
    {
      key: 'person', header: 'الموظف', render: (i) => (
        <div>
          {/* `person_name_ar: null` is «this caller may not see it» (queue.ts:274-277), never
              «this person has no name» — it renders «غير متاح», not a dash. */}
          <div className="font-bold text-slate-800">{i.person_name_ar ?? 'غير متاح'}</div>
          {i.job_no ? <Code className="text-[10px] text-slate-400">{i.job_no}</Code> : <span className="text-[10px] text-slate-300">—</span>}
        </div>
      ),
    },
    { key: 'site', header: 'الموقع', render: (i) => i.site_name_ar ?? '—' },
    { key: 'dept', header: 'القسم', render: (i) => <span className="block truncate max-w-[130px]">{i.department_name_ar ?? '—'}</span> },
    { key: 'date', header: 'الرصد', render: (i) => <Code>{fmtDate(i.detected_at)}</Code> },
    { key: 'severity', header: 'الخطورة', render: (i) => <Badge tone={SEVERITY_TONE[i.severity]}>{SEVERITY_LABEL[i.severity]}</Badge> },
    {
      key: 'due', header: 'الاستحقاق', render: (i) => {
        // PD-155: `overdue` is the server's own computed field, read never re-derived.
        if (i.overdue) return <Badge tone="red">متأخر</Badge>
        if (i.due_at === null) return <Badge tone="slate">لا موعد</Badge>
        // The remaining window is a CLOCK delta against `due_at` — not money arithmetic —
        // rendered as whole hours (INV-5's `/3600` ban is about `age`, which stays seconds).
        const remaining = Math.max(0, Math.floor((new Date(i.due_at).getTime() - mountedAt) / 3_600_000))
        return (
          <Badge tone={remaining < 6 ? 'amber' : 'emerald'}>
            متبقٍ <Num kind="int" value={remaining} /> س
          </Badge>
        )
      },
    },
    { key: 'assignee', header: 'المكلَّف', render: (i) => i.assigned_to_name_ar ?? 'غير مكلَّف' },
  ]

  const kindTitle = blocksSelected ? 'يحجب إقفال الشهر — كل الأنواع' : activeKind ? KIND_LABEL_AR[activeKind] : 'طابور المراجعة'
  const kindRefId = blocksSelected ? 'A-19' : (activeKind ?? undefined)

  return (
    <Page screen={screen} icon={<ListChecks className="w-4 h-4" />} scroll={false}>
      {flash && (
        <Callout tone="emerald" className="shrink-0 mb-3 py-1.5">
          <span className="flex items-center gap-1.5"><CheckCircle2 className="w-3.5 h-3.5" />{flash}</span>
        </Callout>
      )}

      {/* Any error from the list read — a callout, never a crash. */}
      {listQuery.isError && (
        <Callout tone="red" title="تعذّر تحميل طابور المراجعة" icon={<AlertTriangle className="w-3.5 h-3.5" />} className="shrink-0 mb-3">
          {listQuery.error.messageAr || listQuery.error.messageEn || 'تعذّر الاتصال بالخادم'}
          {listQuery.error.traceId && <span className="block num text-[10px] mt-1 opacity-70">trace: {listQuery.error.traceId}</span>}
        </Callout>
      )}

      {/* Nothing below is a fact until the queue has answered: a pending or failed read
          renders neither a zero KPI nor an empty rail (INV-7 — a zero is a claim). */}
      {list && (
        <div className="shrink-0 grid grid-cols-4 gap-3 mb-3">
          <KpiCard label="إجمالي المفتوح" value={<Num kind="int" value={list.totals.open} />} icon={<ListChecks className="w-4 h-4" />} tone="blue" context={`عبر ${QUEUE_KINDS.length} نوع طابور مراجعة`} />
          <KpiCard label="متأخر عن الموعد" value={<Num kind="int" value={list.totals.overdue} tone={list.totals.overdue ? 'bad' : 'plain'} />} icon={<Clock3 className="w-4 h-4" />} tone="amber" context="تجاوز due_after_hours (A-19)" />
          <KpiCard label="يحجب إقفال الشهر" value={<Num kind="int" value={list.totals.blocks_close} tone="bad" />} icon={<ShieldAlert className="w-4 h-4" />} tone="red" context="لا يمكن إقفال الدورة قبل حلها" />
          <KpiCard label="غير مكلَّف" value={<Num kind="int" value={list.totals.unassigned} tone={list.totals.unassigned ? 'bad' : 'muted'} />} icon={<Users className="w-4 h-4" />} tone="slate" context="لا اسم عليها ولا من يزيلها" />
        </div>
      )}

      <div className="flex-1 min-h-0 flex flex-col lg:flex-row gap-3">
        {/* ── left rail: the payload's `kinds`, in `QUEUE_KINDS` order — twenty ── */}
        <aside className="lg:w-64 shrink-0 flex lg:flex-col gap-1.5 overflow-x-auto lg:overflow-y-auto lg:overflow-x-visible pb-1 lg:pb-0">
          {!list ? (
            listQuery.isError ? (
              <p className="text-[10px] text-slate-400 p-2">تعذّر تحميل أنواع الطوابير</p>
            ) : (
              <div className="w-full space-y-1.5 animate-pulse">
                {Array.from({ length: 8 }).map((_, i) => <div key={i} className="h-12 bg-slate-100 rounded border border-slate-200" />)}
              </div>
            )
          ) : (
            <>
              <button
                onClick={() => pickKind('blocks')}
                className={cn('shrink-0 w-[220px] lg:w-full text-right rounded border p-2 transition',
                  blocksSelected ? 'bg-red-600 border-red-700 text-white shadow-sm' : 'bg-red-50 border-red-200 text-red-800 hover:bg-red-100')}
              >
                <div className="flex items-center gap-1.5 text-[11px] font-bold"><ShieldAlert className="w-3.5 h-3.5" /> يحجب إقفال الشهر</div>
                <div className="text-[10px] mt-0.5 opacity-80">كل الأنواع الحاجبة معاً</div>
                <Num kind="int" value={list.totals.blocks_close} bold className={cn('block mt-1', blocksSelected ? 'text-white' : 'text-red-700')} />
              </button>
              <div className="h-px bg-slate-200 shrink-0 hidden lg:block" />
              {kinds.map((entry) => {
                const active = !blocksSelected && activeKind === entry.kind
                return (
                  <button
                    key={entry.kind}
                    disabled={!entry.detector_shipped}
                    title={entry.detector_shipped ? undefined : 'لم يُشحن الكاشف بعد'}
                    onClick={() => pickKind(entry.kind)}
                    className={cn('shrink-0 w-[220px] lg:w-full text-right rounded border transition',
                      isTouch ? 'p-3 min-h-[56px]' : 'p-2',
                      !entry.detector_shipped
                        // queue.ts:664-666 — greyed, because a 0 next to a kind nobody is
                        // looking for reads as «clear».
                        ? 'bg-slate-50 border-slate-200 opacity-60 cursor-not-allowed'
                        : active ? 'bg-blue-600 border-blue-700 text-white shadow-sm' : 'bg-white border-slate-200 hover:bg-slate-50')}
                  >
                    <div className="flex items-center justify-between gap-1.5">
                      <span className={cn('text-[11px] font-bold truncate', !active && 'text-slate-700')}>{KIND_LABEL_AR[entry.kind]}</span>
                      {entry.blocks_close && <ShieldAlert className={cn('w-3 h-3 shrink-0', active ? 'text-white' : 'text-red-500')} />}
                    </div>
                    <div className="flex items-center gap-2 mt-1">
                      <Num kind="int" value={entry.open_count} bold className={active ? 'text-white' : 'text-slate-800'} />
                      {entry.overdue_count > 0 && (
                        <Badge tone={active ? 'slate' : 'red'} className={active ? '!bg-white/20 !text-white !border-white/30' : ''}>
                          <Num kind="int" value={entry.overdue_count} /> متأخر
                        </Badge>
                      )}
                    </div>
                    {entry.queue_sla_rule_id === null && (
                      <div className="text-[9px] mt-0.5 text-slate-400">لا توجد قاعدة</div>
                    )}
                  </button>
                )
              })}
            </>
          )}
        </aside>

        {/* ── centre: item list ─────────────────────────────────────────── */}
        <section className={cn('flex-1 min-w-0 min-h-0 flex flex-col gap-2', selectedItemId ? 'hidden lg:flex' : 'flex')}>
          <div className="shrink-0 flex flex-wrap items-center gap-2">
            <Control label="الموقع">
              <ControlSelect value={siteFilter} onChange={(e) => setSiteFilter(e.target.value)}>
                <option value="">الكل</option>
                {sites.map((s) => <option key={s.id} value={s.id}>{s.name_ar}</option>)}
              </ControlSelect>
            </Control>
            <Control label="المكلَّف">
              <ControlSelect value={assigneeFilter} onChange={(e) => setAssigneeFilter(e.target.value)}>
                <option value="">الكل</option>
                {users.map((u) => <option key={u.id} value={u.id}>{u.display_name}</option>)}
              </ControlSelect>
            </Control>
            <Checkbox label="متأخر فقط" checked={overdueOnly} onChange={(e) => setOverdueOnly(e.target.checked)} />
            {list && (
              <span className="text-[10px] text-slate-400 mr-auto">
                <Num kind="int" value={visibleRows.length} /> من <Num kind="int" value={blocksSelected ? list.totals.blocks_close : list.total_row_count} /> بند
              </span>
            )}
          </div>
          <Card title={kindTitle} icon={<ListChecks className="w-3.5 h-3.5" />} refId={kindRefId} dense className="flex-1 min-h-0 overflow-y-auto">
            {!list ? (
              listQuery.isError ? (
                <p className="text-[11px] text-slate-400 py-6 text-center">تعذّر تحميل البنود — التفاصيل في الشريط أعلى الصفحة</p>
              ) : (
                <div className="p-2 space-y-1.5 animate-pulse">
                  {Array.from({ length: 6 }).map((_, i) => <div key={i} className="h-9 bg-slate-100 rounded" />)}
                </div>
              )
            ) : visibleRows.length === 0 ? (
              <EmptyState icon={<ListChecks className="w-5 h-5" />} title="لا بنود في هذا الطابور" hint="جرّب نوعاً آخر من السكة أو أزل المرشِّحات" />
            ) : (
              <DataTable
                touch={isTouch}
                cols={itemCols}
                rows={visibleRows as ReviewQueueItemRow[]}
                rowKey={(i) => i.id}
                onRowClick={(i) => selectItem(i.id)}
                selectedKey={selectedItemId ?? undefined}
                rowTone={(i) => i.overdue ? 'danger' : i.blocks_close ? 'warn' : undefined}
                footer
                countLabel="بند"
              />
            )}
          </Card>
        </section>

        {/* ── right: item detail ────────────────────────────────────────── */}
        <section className={cn('lg:w-[420px] shrink-0 min-h-0 flex flex-col gap-2 overflow-y-auto', selectedItemId ? 'flex' : 'hidden lg:flex')}>
          {!selectedItemId ? (
            <Card className="flex-1 min-h-0">
              <EmptyState icon={<ListChecks className="w-5 h-5" />} title="اختر بنداً من القائمة" hint="التفاصيل والاحتسابات المُسعّرة حين وجود اختيار تظهر هنا" />
            </Card>
          ) : (
            <>
              <button onClick={() => setSelectedItemId(null)} className="lg:hidden flex items-center gap-1 text-[11px] text-blue-700 font-bold self-start">
                <ChevronRight className="w-4 h-4" /> رجوع للقائمة
              </button>

              {/* P4-T11 — a classification kind's payload renders from the selected row
                  immediately (its evidence/candidates are already in the list answer),
                  not only after the detail round-trip. */}
              {PayloadRenderer && payloadItem && (
                <PayloadRenderer key={payloadItem.id} item={payloadItem} onDecided={handleMidnightDecided} />
              )}

              {itemQuery.isPending ? (
                <Card className="flex-1 min-h-0"><p className="text-[11px] text-slate-400">جارٍ تحميل البند…</p></Card>
              ) : itemQuery.isError ? (
                <Callout tone="red" title="تعذّر تحميل تفاصيل البند" icon={<AlertTriangle className="w-3.5 h-3.5" />}>
                  {itemQuery.error.messageAr || itemQuery.error.messageEn || 'تعذّر الاتصال بالخادم'}
                  {itemQuery.error.traceId && <span className="block num text-[10px] mt-1 opacity-70">trace: {itemQuery.error.traceId}</span>}
                </Callout>
              ) : detail ? (
                <>
                  <Card title={KIND_LABEL_AR[detail.kind]} icon={<ListChecks className="w-3.5 h-3.5" />} refId={detail.id}>
                    {/* The SLA line reads the RAIL entry's rule answer for this kind
                        (PD-146 — never a client-side table); no rule → «لا توجد قاعدة». */}
                    {detailRail && detailRail.due_after_hours !== null ? (
                      <p className="text-[10px] text-slate-400 mt-0.5">
                        يستحق خلال <Num kind="int" value={detailRail.due_after_hours} /> س من الرصد — يتصعّد إلى <strong className="text-slate-600">{detail.escalates_to_role_name_ar ?? detailRail.escalates_to_role_name_ar ?? '—'}</strong> عند التأخر (A-19)
                      </p>
                    ) : (
                      <p className="text-[10px] text-slate-400 mt-0.5">لا توجد قاعدة</p>
                    )}
                    <div className="grid grid-cols-2 gap-2 mt-2">
                      <Stat label="الرقم الوظيفي" value={detail.job_no ? <Code>{detail.job_no}</Code> : '—'} />
                      <Stat label="الاسم" value={detail.person_name_ar ?? 'غير متاح'} />
                      <Stat label="الموقع" value={detail.site_name_ar ?? '—'} />
                      <Stat label="القسم" value={detail.department_name_ar ?? '—'} />
                      <Stat label="التاريخ" value={<Code>{fmtDate(detail.detected_at)}</Code>} />
                      <Stat label="العمر" value={<span className="num">{Hours.fromSeconds(detail.age.seconds).toDecimalHours().toDecimalPlaces(1).toString()}</span>} />
                      <Stat label="موعد الاستحقاق" value={detail.due_at ? <Code>{fmtDateTime(detail.due_at)}</Code> : '—'} />
                    </div>
                    <div className="mt-2">
                      <div className="micro">الأدلة</div>
                      {Object.keys(detail.evidence).length === 0 ? (
                        <p className="text-[10px] text-slate-400 mt-1">لا أدلة مرفقة</p>
                      ) : (
                        <dl className="mt-1 space-y-1">
                          {Object.entries(detail.evidence).map(([key, value]) => (
                            <div key={key} className="flex items-baseline gap-2 text-[11px]">
                              <dt className="shrink-0"><Code className="text-[10px] text-slate-400">{key}</Code></dt>
                              <dd className="text-slate-700 break-all min-w-0">{evidenceText(value)}</dd>
                            </div>
                          ))}
                        </dl>
                      )}
                    </div>
                    {/* PD-155 — the deferral moved nothing on the clock; it is a decision
                        with a date and a reason, shown as one. */}
                    {detail.status === 'deferred' && detail.deferred_until && (
                      <p className="text-[10px] text-amber-700 mt-2 flex items-center gap-1"><PauseCircle className="w-3.5 h-3.5" /> مؤجَّل — <Code>{fmtDateTime(detail.deferred_until)}</Code></p>
                    )}
                    {detail.escalated_at && (
                      <p className="text-[10px] text-purple-700 mt-1 flex items-center gap-1"><ArrowUpRight className="w-3.5 h-3.5" /> مُصعَّد إلى {detail.escalates_to_role_name_ar ?? '—'}</p>
                    )}
                  </Card>

                  {/* P4-T11 — the classification kinds render their own payloads above;
                      a kind without a renderer keeps the generic priced-candidates card. */}
                  {!PayloadRenderer && detail.candidates && (
                    <Card title="اختيار الاحتساب المُسعّر" icon={<Scale className="w-3.5 h-3.5" />} refId="BR-5 / BR-5a">
                      <div className="grid grid-cols-1 gap-2">
                        {detail.candidates.map((c) => {
                          const picked = choice[detail.id] === c.key
                          return (
                            <button
                              key={c.key}
                              onClick={() => setChoice((prev) => ({ ...prev, [detail.id]: c.key }))}
                              className={cn('text-right border rounded transition', isTouch ? 'p-3 min-h-[64px]' : 'p-2.5', picked ? 'border-blue-500 bg-blue-50 ring-1 ring-blue-300' : 'border-slate-200 hover:border-slate-300 bg-white')}
                            >
                              <div className="flex items-center justify-between gap-2">
                                <span className="text-[11px] font-bold text-slate-700">{c.label_ar}</span>
                                {picked && <Badge tone="blue">مختار</Badge>}
                              </div>
                              <div className="flex items-center gap-3 mt-1.5">
                                <span className="text-[10px] text-slate-500">الساعات <span className="num font-bold">{Hours.fromSeconds(c.hours.seconds).toDecimalHours().toDecimalPlaces(1).toString()}</span></span>
                                {/* `amount` is the server's decimal STRING, rendered verbatim
                                    (INV-5); null means «not priced» (queue.ts:251-254). */}
                                <span className="text-[10px] text-slate-500">المبلغ {c.amount !== null ? <Num kind="money" value={c.amount} tone="total" bold /> : '—'}</span>
                              </div>
                            </button>
                          )
                        })}
                      </div>
                      {choice[detail.id] !== undefined && (
                        <p className="text-[10px] text-emerald-700 mt-2 flex items-center gap-1"><CheckCircle2 className="w-3.5 h-3.5" /> تم تسجيل الاختيار — اضغط «حل» لاعتماده وإزالة البند من الطابور.</p>
                      )}
                    </Card>
                  )}

                  <Card title="الإجراءات" icon={<Users className="w-3.5 h-3.5" />}>
                    <div className="flex flex-wrap items-end gap-2">
                      <Field
                        label="تعيين لمستخدم"
                        className="w-44"
                        hint={usersQuery.isPending ? 'جارٍ تحميل دليل المستخدمين…' : usersQuery.isError ? 'تعذّر تحميل دليل المستخدمين' : undefined}
                      >
                        {/* PD-291 — disabled until the users catalogue has landed; a change
                            posts immediately (queue.ts:505-506 — no un-assign exists). */}
                        <Select
                          value={detail.assigned_to ?? ''}
                          disabled={usersQuery.data === undefined}
                          onChange={(e) => { const assignee = e.target.value; if (assignee) assignItem(detail, assignee) }}
                        >
                          <option value="">— غير مكلَّف —</option>
                          {users.map((u) => <option key={u.id} value={u.id}>{u.display_name}</option>)}
                        </Select>
                      </Field>
                      {detail.admissible_resolutions.map((rk) => (
                        <Button
                          key={rk}
                          touch={isTouch}
                          variant="success"
                          icon={<CheckCircle2 className="w-3.5 h-3.5" />}
                          disabled={resolveMutation.isPending}
                          onClick={() => startResolve(detail, rk)}
                        >
                          {/* Exactly one admissible judgement (no ref to name) is the
                              single outright «حل»; anything else is named. */}
                          {detail.admissible_resolutions.length === 1 && detail.resolution_ref_field[rk] === null ? 'حل' : RESOLUTION_LABEL_AR[rk]}
                        </Button>
                      ))}
                      <Button touch={isTouch} variant="secondary" icon={<PauseCircle className="w-3.5 h-3.5" />} onClick={() => openDefer(detail)}>تأجيل مع سبب</Button>
                      <Button
                        touch={isTouch}
                        variant="secondary"
                        icon={<ArrowUpRight className="w-3.5 h-3.5" />}
                        disabled={detail.escalated_at !== null || escalateMutation.isPending}
                        onClick={() => escalateItem(detail)}
                      >
                        تصعيد
                      </Button>
                    </div>

                    {resolvingWith !== null && detail.resolution_ref_field[resolvingWith] && detail.resolution_ref_field[resolvingWith] !== 'candidate_key' && (
                      <div className="flex flex-wrap items-end gap-2 mt-2 border-t border-slate-100 pt-2">
                        <Field label={<span>مرجع الحل — <Code>{detail.resolution_ref_field[resolvingWith]}</Code></span>} className="flex-1 min-w-[180px]">
                          <Input value={refText} onChange={(e) => setRefText(e.target.value)} placeholder="أدخل المعرّف…" />
                        </Field>
                        <Button variant="primary" disabled={refText.trim() === '' || resolveMutation.isPending} onClick={() => confirmResolveRef(detail)}>تأكيد</Button>
                        <Button variant="ghost" onClick={() => setResolvingWith(null)}>إلغاء</Button>
                      </div>
                    )}

                    {actionError && (
                      <Callout tone="red" title="تعذّر تنفيذ الإجراء" icon={<AlertTriangle className="w-3.5 h-3.5" />} className="mt-2">
                        {actionError.messageAr || actionError.messageEn || 'تعذّر الاتصال بالخادم'}
                        {admissibleInError.length > 0 && (
                          <span className="block mt-1">القرارات المقبولة لهذا النوع: {admissibleInError.map((k) => RESOLUTION_LABEL_AR[k as ResolutionKind] ?? k).join('، ')}</span>
                        )}
                        {actionError.traceId && <span className="block num text-[10px] mt-1 opacity-70">trace: {actionError.traceId}</span>}
                      </Callout>
                    )}
                  </Card>
                </>
              ) : null}
            </>
          )}
        </section>
      </div>

      <Modal
        open={deferItemId !== null}
        onClose={() => setDeferItemId(null)}
        title="تأجيل البند مع سبب"
        icon={<PauseCircle className="w-4 h-4" />}
        width="max-w-md"
        footer={<>
          <Button variant="secondary" onClick={() => setDeferItemId(null)}>إلغاء</Button>
          <Button variant="primary" onClick={confirmDefer} disabled={!deferReady}>تأكيد التأجيل</Button>
        </>}
      >
        {/* `deferQueueItemSchema` requires BOTH an instant and a reason (queue.ts:527-534) —
            the prototype never collected `until`; the wiring adds it. */}
        <Field label="حتى" required>
          <Input type="datetime-local" numeric value={deferUntil} onChange={(e) => setDeferUntil(e.target.value)} />
        </Field>
        <Field label="سبب التأجيل" required hint={reasonCodesQuery.isPending ? 'جارٍ تحميل رموز السبب…' : undefined}>
          <Select value={deferReasonEffective} onChange={(e) => setDeferReason(e.target.value)}>
            {reasonCodes.map((r) => <option key={r.id} value={r.id}>{r.code} — {r.name_ar}</option>)}
          </Select>
        </Field>
        <Field label="ملاحظة (اختياري)">
          <Textarea value={deferNote} onChange={(e) => setDeferNote(e.target.value)} rows={3} />
        </Field>
        {/* 0302 has `resolution_note` and no defer note — the note is collected for the
            operator's own wording only and goes nowhere on the wire. */}
        <p className="text-[10px] text-slate-400">الملاحظة لا تُحفظ في هذه المرحلة</p>
        {deferMutation.isError && (
          <Callout tone="red" title="تعذّر تأجيل البند" icon={<AlertTriangle className="w-3.5 h-3.5" />}>
            {deferMutation.error.messageAr || deferMutation.error.messageEn || 'تعذّر الاتصال بالخادم'}
          </Callout>
        )}
      </Modal>
    </Page>
  )
}
