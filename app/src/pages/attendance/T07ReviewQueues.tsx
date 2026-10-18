import { useEffect, useMemo, useState, type ComponentType } from 'react'
import { TESTIDS } from '../../testids'
import {
  ListChecks, ShieldAlert, Clock3, CheckCircle2, PauseCircle, ArrowUpRight,
  ChevronRight, Scale, Users, AlertTriangle, Link2, Lock,
} from 'lucide-react'
import { Link, useSearchParams } from 'react-router-dom'
import {
  Hours,
  QUEUE_KINDS,
  RESOLUTION_ACTION_LABEL_AR,
  RESOLUTION_REF_FIELD_LABEL_AR,
  type MidnightSplitSource,
} from '@tajwal/contracts'
import { Page, Control, ControlSelect, EmptyState } from '../../ui/Page'
import { Card, KpiCard, Callout } from '../../ui/Card'
import { DataTable, RowCount, type Col } from '../../ui/DataTable'
import { Pager } from '../../ui/Pager'
import { Badge, type Tone } from '../../ui/Badge'
import { Num, Code } from '../../ui/Num'
import { Button } from '../../ui/Button'
import { Field, Input, Select, Textarea, Checkbox, Stat } from '../../ui/Field'
import { Modal } from '../../ui/Modal'
import { cn } from '../../lib/utils'
import { fmtDate, fmtDateTime } from '../../lib/format'
import { useNarrowViewport } from '../../lib/useNarrowViewport'
import { useFlash } from '../../lib/use-flash'
import {
  useAssignQueueItem,
  useDeferQueueItem,
  useEscalateQueueItem,
  useResolveQueueItem,
  useReviewQueue,
  useReviewQueueItem,
  QUEUE_KIND_AR,
  type QueueKind,
  type QueueSeverity,
  type ResolutionKind,
  type ResolutionRef,
  type ReviewQueueItemDetail,
  type ReviewQueueItemRow,
} from '../../api/queues'
import { useUsers } from '../../api/users'
import { useClients, useSites } from '../../api/org'
import { useMe } from '../../api/auth'
import { usePage } from '../../api/query-plumbing'
import { useReasonCodes } from '../../api/identity'
import { admissibleFromDetails, defaultDeferUntil, evidenceText, remainingHours, resolveAction } from './T07/logic'
import { businessDateTimeLocalToInstant } from '../../lib/business-date'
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
 *  but `admissible_resolutions`, translated by the shared verb map (RP-4's audit timeline
 *  names the same act with the same word). */
const RESOLUTION_LABEL_AR: Record<ResolutionKind, string> = RESOLUTION_ACTION_LABEL_AR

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

function payslipHrefForNegativeNet(item: ReviewQueueItemDetail): string | null {
  const evidence = item.evidence as Record<string, unknown>
  const personId = typeof item.person_id === 'string'
    ? item.person_id
    : typeof evidence['person_id'] === 'string'
      ? evidence['person_id']
      : null
  const period = typeof evidence['period'] === 'string' ? evidence['period'] : null
  if (!personId || !period) return null
  return `/payroll/payslip?person_id=${encodeURIComponent(personId)}&period=${encodeURIComponent(period)}`
}

/** Phase-3 ambiguity carries a candidate contract list; legacy person-day overlap carries
 *  contributions and is never decision-resolvable. Seed and runtime candidate shapes differ. */
function hasPhase3AttributionEvidence(item: ReviewQueueItemDetail): boolean {
  return item.kind === 'attribution_ambiguous' && (
    Array.isArray(item.evidence['candidate_contract_ids']) ||
    Array.isArray(item.evidence['candidate_contracts'])
  )
}

/** Only items that identify an attendance record/day can verify an attendance adjustment. */
function hasAttendanceDayForCorrection(item: ReviewQueueItemDetail): boolean {
  const subject = item.subject_ref as unknown as Record<string, unknown>
  const recordId = typeof subject['attendance_record_id'] === 'string'
    ? subject['attendance_record_id']
    : typeof item.evidence['attendance_record_id'] === 'string'
      ? item.evidence['attendance_record_id']
      : null
  if (item.kind === 'stale_reference_disagreement') return recordId !== null
  if (item.kind === 'geographic_implausibility' && typeof subject['punch_event_id'] === 'string') return false
  if (
    item.kind !== 'over_20h_span' &&
    item.kind !== 'over_16h_person_day' &&
    item.kind !== 'over_24h_person_day' &&
    item.kind !== 'geographic_implausibility' &&
    item.kind !== 'negative_rest_gap'
  ) return false
  const personId = typeof subject['person_id'] === 'string' ? subject['person_id'] : item.person_id
  const entryDate = typeof subject['entry_date'] === 'string'
    ? subject['entry_date']
    : typeof item.evidence['entry_date'] === 'string'
      ? item.evidence['entry_date']
      : null
  return recordId !== null || (personId !== null && entryDate !== null)
}

/**
 * PD-673 R8 / study §15.3 — a `segment_conflict` is settled by ONE audited act on T-6's
 * conflict panel: adopt the device evidence, keep what was approved, or edit the segment
 * (`RESOLUTION_KINDS_BY_QUEUE_KIND`, enums.ts:550).
 *
 * So the three resolutions are NOT T-7's to post: each one names a `punch_pair_id` in its
 * `resolution_ref` (queue.ts:526-532), and this screen's only way to supply one is to ask
 * a person to type an internal id. They are therefore filtered out of the button row here
 * and the item is ROUTED to T-6 instead.
 */
const SEGMENT_CONFLICT_RESOLUTIONS: readonly ResolutionKind[] = ['adopt_device', 'keep_approved', 'edited']

export default function Screen({ screen }: { screen: ScreenDef }) {
  /** Null until the list answers — the rail's FIRST entry then becomes the selected kind
   *  (PD-146: the payload is in `QUEUE_KINDS` order, so that is `unpaired_punch`).
   *  'blocks' is the «يحجب إقفال الشهر» aggregate: it is sent as the server's
   *  `blocks_close` predicate, so the visible rows and `total_row_count` describe one set. */
  const [kindSel, setKindSel] = useState<QueueKind | 'blocks' | null>(null)
  /** One clock read per mount for the «متبقٍ N س» badge (AGENTS.md: no `Date.now()` in the
   *  render path). The badge is a coarse hours figure; a refetch remounts the rows anyway. */
  const [mountedAt] = useState(() => Date.now())
  const [selectedItemId, setSelectedItemId] = useState<string | null>(null)
  const [searchParams] = useSearchParams()
  const deepLinkedItem = searchParams.get('item')
  const [siteFilter, setSiteFilter] = useState('')
  const [assigneeFilter, setAssigneeFilter] = useState('')
  const [overdueOnly, setOverdueOnly] = useState(false)

  const [choice, setChoice] = useState<Record<string, string>>({})
  /** Contract candidate indexes keep wire ids out of the visible control state. */
  const [contractCandidateIndex, setContractCandidateIndex] = useState<Record<string, string>>({})
  const { message: flash, flash: notify } = useFlash()

  useEffect(() => {
    if (deepLinkedItem) setSelectedItemId(deepLinkedItem)
  }, [deepLinkedItem])

  const [deferItemId, setDeferItemId] = useState<string | null>(null)
  const [deferUntil, setDeferUntil] = useState('')
  const [deferReason, setDeferReason] = useState('')
  const [deferNote, setDeferNote] = useState('')

  /** The inline ref form: which resolution is collecting its `resolution_ref` key's value. */
  const [resolvingWith, setResolvingWith] = useState<ResolutionKind | null>(null)
  const [refText, setRefText] = useState('')

  const isTouch = useNarrowViewport(TOUCH_BREAKPOINT)
  const { page, limit, setPage, resetPage } = usePage()

  // ── the toolbar/detail catalogues (PD-286: sites, users, reason codes are reads) ──
  const usersQuery = useUsers()
  const users = usersQuery.data?.rows ?? []
  const sitesQuery = useSites({ page: 1, limit: 500 })
  const sites = sitesQuery.data?.rows ?? []
  const clientsQuery = useClients({ page: 1, limit: 500 })
  const clientNameById = useMemo(
    () => new Map((clientsQuery.data?.rows ?? []).map((client) => [client.id, client.name_ar] as const)),
    [clientsQuery.data],
  )
  const reasonCodesQuery = useReasonCodes(REASON_DOMAIN)
  const reasonCodes = reasonCodesQuery.data?.rows ?? []

  /** Every write and every read on this screen is `attendance.queue.manage` (which is also what
   *  gates the screen itself, `screens.ts:133`), so nothing here needs a second gate. The links
   *  that leave the screen DO: T-6 is `attendance.punch.manage` and T-1 is
   *  `attendance.attendance_record.manage`, and a link offered to someone without either would
   *  land them on a screen gate — or send them to a screen that then queries with 403. So each
   *  cross-screen link is shown only to a caller who can actually open that screen. */
  const permissions = useMe().data?.permissions ?? []
  const canOpenPunchInspector = permissions.includes('attendance.punch.manage')
  const canOpenGrid = permissions.includes('attendance.attendance_record.manage')

  // ── the queue list — one fetch, rail embedded (PD-146) ─────────────────────
  const blocksSelected = kindSel === 'blocks'
  const queryKind = blocksSelected ? undefined : (kindSel ?? undefined)
  const listQuery = useReviewQueue({
    kind: queryKind,
    overdue: overdueOnly || undefined,
    site: siteFilter || undefined,
    assigned: assigneeFilter || undefined,
    blocksClose: blocksSelected || undefined,
    page,
    limit,
  })
  const list = listQuery.data ?? null
  const kinds = list?.kinds ?? []
  const rows = list?.rows ?? []
  // `blocks_close` is a server predicate so the page and total stay aligned.
  const visibleRows = rows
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
  const negativeNetPayslipHref = detail?.kind === 'negative_net' ? payslipHrefForNegativeNet(detail) : null
  const detailRail = detail ? (kinds.find((k) => k.kind === detail.kind) ?? null) : null
  /** The selected list row — it already carries `evidence`/`candidates`, so a
   *  classification payload can render the moment a row is picked, before the detail
   *  round-trip lands (P4-T11; the list and detail answer the same row). */
  const selectedRow = selectedItemId ? (rows.find((r) => r.id === selectedItemId) ?? null) : null
  const payloadItem = detail ?? selectedRow
  /** The kind's dedicated payload renderer, when one exists (P4-T11). */
  const PayloadRenderer = payloadItem ? CLASSIFICATION_PAYLOADS[payloadItem.kind] : undefined
  const isPhase3Attribution = detail !== null && hasPhase3AttributionEvidence(detail)
  const assignedContractIndex = detail ? contractCandidateIndex[detail.id] : undefined
  const assignedContract =
    detail && assignedContractIndex !== undefined
      ? detail.contract_candidates?.[Number(assignedContractIndex)]
      : undefined
  const evidenceEntries = detail
    ? Object.entries(detail.evidence).filter(([key]) =>
        !(isPhase3Attribution && (key === 'candidate_contract_ids' || key === 'candidate_contracts')),
      )
    : []

  // ── the four writes (each invalidates the ['review-queue'] prefix on success) ──
  const assignMutation = useAssignQueueItem()
  const deferMutation = useDeferQueueItem()
  const escalateMutation = useEscalateQueueItem()
  const resolveMutation = useResolveQueueItem()

  function pickKind(sel: QueueKind | 'blocks') {
    resetPage()
    setKindSel(sel)
    setSelectedItemId(null)
    setResolvingWith(null)
  }

  function selectItem(id: string) {
    setSelectedItemId(id)
    setResolvingWith(null)
    setRefText('')
    setContractCandidateIndex((previous) => {
      const next = { ...previous }
      delete next[id]
      return next
    })
    assignMutation.reset()
    escalateMutation.reset()
    resolveMutation.reset()
  }

  function assignItem(item: ReviewQueueItemDetail, assignee: string) {
    assignMutation.mutate(
      { id: item.id, body: { assignee } },
      { onSuccess: (result) => notify(`تم إسناد البند إلى ${result.item.assigned_to_name_ar ?? assignee}`) },
    )
  }

  function escalateItem(item: ReviewQueueItemDetail) {
    escalateMutation.mutate(
      { id: item.id, body: {} },
      { onSuccess: (result) => notify(`تم تصعيد البند إلى ${result.item.escalates_to_role_name_ar ?? '—'}`) },
    )
  }

  function openDefer(item: ReviewQueueItemDetail) {
    deferMutation.reset()
    setDeferItemId(item.id)
    setDeferUntil(defaultDeferUntil(Date.now()))
    setDeferReason(reasonCodes[0]?.id ?? '')
    setDeferNote('')
  }

  function confirmDefer() {
    if (!deferItemId || deferMutation.isPending) return
    const reason = deferReason || reasonCodes[0]?.id || ''
    const until = businessDateTimeLocalToInstant(deferUntil)
    if (!reason || !until) return
    deferMutation.mutate(
      { id: deferItemId, body: { until, reason_code_id: reason, ...(deferNote.trim() ? { note: deferNote.trim() } : {}) } },
      {
        onSuccess: () => {
          notify('تم تأجيل البند مع تسجيل السبب')
          setDeferItemId(null)
        },
      },
    )
  }

  function postResolve(item: ReviewQueueItemDetail, rk: ResolutionKind, ref: ResolutionRef | null, note?: string) {
    resolveMutation.mutate(
      { id: item.id, body: { resolution_kind: rk, resolution_ref: ref, ...(note === undefined ? {} : { note }) } },
      {
        onSuccess: () => {
          notify(`تم حل ${item.subject ?? item.person_name_ar ?? 'البند المحدد'}${rk === 'candidate_chosen' ? ' — وفق الاحتساب المختار' : ''}`)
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
    if (rk === 'discarded') {
      setResolvingWith(rk)
      setRefText('')
      return
    }
    if (item.kind === 'cross_contract_overlap' && rk === 'corrected') {
      // This is a re-check action, not a request to name an attendance_adjustment row.
      postResolve(item, rk, null)
      return
    }
    // A payroll run raises this item when no bracket covers the month's final date.
    // The API verifies that source fact directly; it is not an attendance adjustment id.
    if (item.kind === 'tax_brackets_missing' && rk === 'corrected') {
      postResolve(item, rk, null)
      return
    }
    if (rk === 'corrected' && hasAttendanceDayForCorrection(item)) {
      postResolve(item, rk, null)
      return
    }
    const action = resolveAction(item, rk, choice[item.id])
    switch (action.kind) {
      case 'post':
        postResolve(item, rk, action.ref)
        return
      case 'need-choice':
        notify(action.message)
        return
      case 'ask-ref':
        setResolvingWith(rk)
        setRefText('')
        return
    }
  }

  function confirmResolveRef(item: ReviewQueueItemDetail) {
    if (!resolvingWith) return
    const refField = item.resolution_ref_field[resolvingWith]
    const value = refText.trim()
    if (!refField || !value) return
    postResolve(item, resolvingWith, { [refField]: value } as ResolutionRef)
  }

  function confirmDiscardReason(item: ReviewQueueItemDetail) {
    const reason = refText.trim()
    if (resolvingWith !== 'discarded' || reason.length < 3 || resolveMutation.isPending) return
    postResolve(item, 'discarded', null, reason)
  }

  function assignChosenContract(item: ReviewQueueItemDetail) {
    const index = contractCandidateIndex[item.id]
    const candidate = index === undefined ? undefined : item.contract_candidates?.[Number(index)]
    if (!candidate || resolveMutation.isPending) return
    postResolve(item, 'assigned_contract', { employment_contract_id: candidate.employment_contract_id })
  }

  /** P4-T11 — a midnight decision closes its own item; `useDecideMidnightPh` invalidates
   *  the queue prefix, so the list refetch drops the row and the pane returns to empty. */
  function handleMidnightDecided(chosen: MidnightSplitSource) {
    notify(`تم اعتماد اختيار الاحتساب (${chosen}) مع تسجيل السبب`)
    setSelectedItemId(null)
  }

  const actionError = assignMutation.error ?? escalateMutation.error ?? resolveMutation.error
  /** A 422 `InadmissibleResolutionDetails` carries the admissible list (queue.ts:449-456) —
   *  the refusal names what the caller may pick instead. */
  const admissibleInError = admissibleFromDetails(actionError?.details)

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
          <div className="font-bold text-slate-800">{i.person_name_ar ?? '—'}</div>
          {i.job_no ? <Code className="text-[10px] text-slate-400">{i.job_no}</Code> : <span className="text-[10px] text-slate-300">—</span>}
        </div>
      ),
    },
    { key: 'site', header: 'الموقع', render: (i) => i.site_name_ar ?? '—' },
    { key: 'dept', header: 'القسم', render: (i) => <span className="block truncate max-w-[130px]">{i.department_name_ar ?? '—'}</span> },
    { key: 'date', header: 'التاريخ', render: (i) => <Code>{i.entry_date_label ?? fmtDate(i.detected_at)}</Code> },
    { key: 'severity', header: 'الخطورة', render: (i) => <Badge tone={SEVERITY_TONE[i.severity]}>{SEVERITY_LABEL[i.severity]}</Badge> },
    {
      key: 'due', header: 'الاستحقاق', render: (i) => {
        // PD-155: `overdue` is the server's own computed field, read never re-derived.
        if (i.overdue) return <Badge tone="red">متأخر</Badge>
        if (i.due_at === null) return <Badge tone="slate">لا موعد</Badge>
        // The remaining window is a CLOCK delta against `due_at` — not money arithmetic —
        // rendered as whole hours (INV-5's `/3600` ban is about `age`, which stays seconds).
        const remaining = remainingHours(i.due_at, mountedAt)
        return (
          <Badge tone={remaining < 6 ? 'amber' : 'emerald'}>
            متبقٍ <Num kind="int" value={remaining} /> س
          </Badge>
        )
      },
    },
    { key: 'assignee', header: 'المكلَّف', render: (i) => i.assigned_to_name_ar ?? 'غير مكلَّف' },
  ]

  const kindTitle = blocksSelected ? 'يحجب إقفال الشهر — كل الأنواع' : activeKind ? QUEUE_KIND_AR[activeKind] : 'طابور المراجعة'
  const kindRefId = blocksSelected ? 'A-19' : undefined

  return (
    <Page screen={screen} icon={<ListChecks className="w-4 h-4" />} scroll={false}>
      {flash && (
        <Callout data-testid={TESTIDS.toast} tone="emerald" className="shrink-0 mb-3 py-1.5">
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
                data-testid={TESTIDS.t7.blocksKind}
                data-row-key="blocks"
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
                    data-testid={TESTIDS.t7.kind}
                    data-row-key={entry.kind}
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
                      <span className={cn('text-[11px] font-bold truncate', !active && 'text-slate-700')}>{QUEUE_KIND_AR[entry.kind]}</span>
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
              <ControlSelect data-testid={TESTIDS.t7.siteFilter} value={siteFilter} onChange={(e) => { resetPage(); setSiteFilter(e.target.value) }}>
                <option value="">الكل</option>
                {sites.map((s) => <option key={s.id} value={s.id}>{s.name_ar} · {clientNameById.get(s.client_id) ?? 'عميل غير معروف'}</option>)}
              </ControlSelect>
            </Control>
            <Control label="المكلَّف">
              <ControlSelect data-testid={TESTIDS.t7.assigneeFilter} value={assigneeFilter} onChange={(e) => { resetPage(); setAssigneeFilter(e.target.value) }}>
                <option value="">الكل</option>
                {users.map((u) => <option key={u.id} value={u.id}>{u.display_name}</option>)}
              </ControlSelect>
            </Control>
            <Checkbox data-testid={TESTIDS.t7.overdueOnly} label="متأخر فقط" checked={overdueOnly} onChange={(e) => { resetPage(); setOverdueOnly(e.target.checked) }} />
          </div>
          <Card
            title={kindTitle} icon={<ListChecks className="w-3.5 h-3.5" />} refId={kindRefId} dense className="flex-1 min-h-0 overflow-y-auto"
            footer={list && (
              <div className="flex items-center justify-between gap-3">
                <RowCount n={list.total_row_count} label="بند" />
                <Pager data-testid={TESTIDS.t7.pager} page={page} limit={limit} totalRowCount={list.total_row_count} onPage={setPage} />
              </div>
            )}
          >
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
              <DataTable rowTestId={TESTIDS.t7.row}
                touch={isTouch}
                cols={itemCols}
                rows={visibleRows as ReviewQueueItemRow[]}
                rowKey={(i) => i.id}
                onRowClick={(i) => selectItem(i.id)}
                selectedKey={selectedItemId ?? undefined}
                rowTone={(i) => i.overdue ? 'danger' : i.blocks_close ? 'warn' : undefined}
                totals={list.totals}
                totalRowCount={list.total_row_count}
                footer
                countLabel="بند"
              />
            )}
          </Card>
        </section>

        {/* ── right: item detail ────────────────────────────────────────── */}
        <section
          data-testid={selectedItemId ? TESTIDS.t7.detail : undefined}
          data-item-id={selectedItemId ?? undefined}
          className={cn('lg:w-[420px] shrink-0 min-h-0 flex flex-col gap-2 overflow-y-auto', selectedItemId ? 'flex' : 'hidden lg:flex')}
        >
          {!selectedItemId ? (
            <Card className="flex-1 min-h-0">
              <EmptyState icon={<ListChecks className="w-5 h-5" />} title="اختر بنداً من القائمة" hint="التفاصيل والاحتسابات المُسعّرة حين وجود اختيار تظهر هنا" />
            </Card>
          ) : (
            <>
              <button data-testid={TESTIDS.t7.backToList} onClick={() => setSelectedItemId(null)} className="lg:hidden flex items-center gap-1 text-[11px] text-blue-700 font-bold self-start">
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
                  <Card title={QUEUE_KIND_AR[detail.kind]} icon={<ListChecks className="w-3.5 h-3.5" />} refId={detail.subject ?? detail.person_name_ar ?? undefined}>
                    {detail.kind === 'geographic_implausibility' && 'attendance_record_id' in detail.subject_ref && (
                      <p data-testid={TESTIDS.t7.geographicRecordSubject} className="text-[10px] text-slate-500 mb-2">
                        سجل الحضور المرتبط: <Code>{detail.subject_ref.attendance_record_id}</Code>
                      </p>
                    )}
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
                      <Stat label="الاسم" value={detail.person_name_ar ?? '—'} />
                      <Stat label="الموقع" value={detail.site_name_ar ?? '—'} />
                      <Stat label="القسم" value={detail.department_name_ar ?? '—'} />
                      <Stat label="التاريخ" value={<Code>{detail.entry_date_label ?? fmtDate(detail.detected_at)}</Code>} />
                      <Stat label="العمر" value={<span className="num">{Hours.fromSeconds(detail.age.seconds).toDecimalHours().toDecimalPlaces(1).toString()}</span>} />
                      <Stat label="موعد الاستحقاق" value={detail.due_at ? <Code>{fmtDateTime(detail.due_at)}</Code> : '—'} />
                    </div>
                    <div className="mt-2">
                      <div className="micro">الأدلة</div>
                      {evidenceEntries.length === 0 ? (
                        <p className="text-[10px] text-slate-400 mt-1">لا أدلة مرفقة</p>
                      ) : (
                        <dl className="mt-1 space-y-1">
                          {evidenceEntries.map(([key, value]) => (
                            <div key={key} className="flex items-baseline gap-2 text-[11px]">
                              <dt className="shrink-0 text-[9px] text-slate-400">مفتاح تقني: <Code>{key}</Code></dt>
                              <dd className="text-slate-500 break-all min-w-0">{evidenceText(value)}</dd>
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
                    {detail.status === 'deferred' && detail.defer_note && (
                      <p className="text-[10px] text-amber-800 mt-1"><strong>ملاحظة التأجيل:</strong> {detail.defer_note}</p>
                    )}
                    {detail.resolution_note && (
                      <p data-testid={TESTIDS.t7.resolutionNote} className="text-[10px] text-slate-700 mt-2">
                        <strong>{detail.resolution_kind === 'discarded' ? 'سبب التجاهل:' : 'ملاحظة الحل:'}</strong> {detail.resolution_note}
                      </p>
                    )}
                    {detail.escalated_at && (
                      <p className="text-[10px] text-purple-700 mt-1 flex items-center gap-1"><ArrowUpRight className="w-3.5 h-3.5" /> مُصعَّد إلى {detail.escalates_to_role_name_ar ?? '—'}</p>
                    )}
                  </Card>

                  {/* P4-T11 — the classification kinds render their own payloads above;
                      a kind without a renderer keeps the generic priced-candidates card. */}
                  {detail.kind === 'cross_contract_overlap' && (
                    <Callout data-testid={TESTIDS.t7.overlapRepair} tone="red" icon={<Link2 className="w-3.5 h-3.5" />} title="صحّح وقت أحد العقدين ثم أعد التحقق">
                      عدّل وقت الحضور من شبكة الدوام، أو أصلح زوج البصمات من فاحص البصمات:
                      {' '}{canOpenGrid
                        ? <Link data-testid={TESTIDS.t7.overlapRepairT1} to="/attendance/monthly-grid" className="font-bold underline">شبكة الدوام</Link>
                        : <span className="font-bold">شبكة الدوام</span>}
                      {' '}أو{' '}{canOpenPunchInspector
                        ? <Link data-testid={TESTIDS.t7.overlapRepairT6} to="/attendance/punch-inspector" className="font-bold underline">فاحص البصمات</Link>
                        : <span className="font-bold">فاحص البصمات</span>}.
                      {' '}زر «تحقق من التصحيح» يعيد فحص الفترات الحية؛ لن يغلق البند ما دام التداخل قائماً.
                    </Callout>
                  )}
                  {detail.kind === 'sick_leave_attendance_conflict' && (() => {
                    const subject = detail.subject_ref as unknown as Record<string, unknown>
                    const evidence = detail.evidence as unknown as Record<string, unknown>
                    const entryDate = typeof subject['entry_date'] === 'string' ? subject['entry_date'] : null
                    const leaveTypeNames = Array.isArray(evidence['leave_type_names_ar'])
                      ? evidence['leave_type_names_ar'].filter((name): name is string => typeof name === 'string')
                      : []
                    const leaveNames = leaveTypeNames.length
                      ? leaveTypeNames.map((name) => `«${name}»`).join('، ')
                      : 'الإجازة المدفوعة'
                    const resolutionInstruction = typeof evidence['resolution_instruction_ar'] === 'string'
                      ? evidence['resolution_instruction_ar']
                      : `يوجد حضور مسجّل في ${entryDate ?? 'التاريخ المعروض'} خلال ${leaveNames}. إذا كان الحضور غير صحيح، فخفّض ساعات الأجر من شاشة «شبكة الدوام الشهرية» مع تسجيل السبب؛ يعيد النظام قياس البند. أمّا إذا كان الموظف قد عمل فعلاً، فصحّح الإجازة المعتمدة من شاشة «طلبات الإجازات والأرصدة» ← «تصحيح إجازة معتمدة» (يتطلب موافقة مستخدم ثانٍ).`
                    return (
                      <Callout data-testid={TESTIDS.t7.sickLeaveAttendanceConflict} tone="red" icon={<AlertTriangle className="w-3.5 h-3.5" />} title={`حضور مسجّل خلال ${leaveNames} معتمدة`}>
                        {entryDate && <>التاريخ المتعارض: <Code>{entryDate}</Code>.{' '}</>}
                        {resolutionInstruction}{' '}
                        {' '}{canOpenGrid
                          ? <Link data-testid={TESTIDS.t7.sickLeaveAttendanceConflictT1} to="/attendance/monthly-grid" className="font-bold underline">فتح شبكة الدوام الشهرية لتصحيح الحضور</Link>
                          : <span className="font-bold">تصحيح الحضور من شبكة الدوام الشهرية يتطلب صلاحية تعديل سجل الحضور</span>}
                      </Callout>
                    )
                  })()}
                  {/* PD-504 — an unknown badge is settled on E-4, not here: the mapping makes the
                      identifier, a rerun of the batch attributes the punches and closes this item. */}
                  {detail.kind === 'unknown_badge' && (
                    <Callout tone="blue" icon={<Link2 className="w-3.5 h-3.5" />} title="كيف يُحل هذا البند">
                      اربط البطاقة بالموظف من شاشة{' '}
                      <Link data-testid={TESTIDS.t7.identifierMappingLink} to="/employee/id-mapping" className="font-bold underline">ربط معرّفات البصمة</Link>
                      {' '}(«بطاقات غير محلولة»)، ثم أعد تشغيل الدفعة من{' '}
                      <Link data-testid={TESTIDS.t7.importBatchLink} to="/attendance/import" className="font-bold underline">وحدة استيراد البصمة</Link>
                      . يُغلق البند تلقائياً حين تُنسب كل بصماته.
                    </Callout>
                  )}

                  {(detail.kind === 'unpaired_punch' || detail.kind === 'orphan_out') && (
                    <Callout tone="blue" icon={<Link2 className="w-3.5 h-3.5" />} title="إتمام الاقتران من فاحص البصمات">
                      اربط البصمة بنظيرها من شاشة{' '}
                      {canOpenPunchInspector
                        ? <Link data-testid={TESTIDS.t7.repairRoute} to="/attendance/punch-inspector" className="font-bold underline">فاحص البصمات</Link>
                        : <span className="font-bold">فاحص البصمات</span>}
                      {' '}؛ يُغلق البند بعد حفظ الاقتران الفعلي.
                    </Callout>
                  )}

                  {detail.kind === 'ambiguous_badge' && (
                    <Callout tone="blue" icon={<Link2 className="w-3.5 h-3.5" />} title="حل البطاقة من شاشة ربط المعرّفات">
                      حدّد الموظف والرقم الصحيح من{' '}
                      <Link data-testid={TESTIDS.t7.repairRoute} to="/employee/id-mapping" className="font-bold underline">شاشة ربط معرّفات البصمة</Link>، ثم أعد تشغيل الدفعة من{' '}
                      <Link data-testid={TESTIDS.t7.importBatchLink} to="/attendance/import" className="font-bold underline">وحدة استيراد البصمة</Link>.
                    </Callout>
                  )}

                  {detail.kind === 'unauthorised_overtime' && detail.admissible_resolutions.includes('authorisation_attached') && (
                    <Callout tone="blue" icon={<Link2 className="w-3.5 h-3.5" />} title="أرفق التفويض من شاشة العمل الإضافي">
                      سجّل تفويضاً يغطي العقد واليوم من{' '}
                      <Link data-testid={TESTIDS.t7.repairRoute} to="/admin/ot-authorisations" className="font-bold underline">تفويضات العمل الإضافي</Link>؛ يعيد الاحتساب فحص البند بعد الحفظ.
                    </Callout>
                  )}

                  {detail.kind === 'attribution_ambiguous' && isPhase3Attribution && (
                    <Callout tone="blue" icon={<Link2 className="w-3.5 h-3.5" />} title="إسناد العقد ينشئ الحضور">
                      اختر عقداً من المرشحين الساريين في هذا اليوم؛ عند التأكيد تُنشأ سجلات الحضور من البصمات، ثم تُحتسب وتُصنّف.
                    </Callout>
                  )}

                  {detail.kind === 'attribution_ambiguous' && isPhase3Attribution && detail.contract_candidates?.length === 0 && (
                    <Callout tone="amber" icon={<Link2 className="w-3.5 h-3.5" />} title="لا يوجد عقد مرشّح سارٍ في تاريخ البصمة">
                      راجع عقود الموظف في{' '}
                      <Link data-testid={TESTIDS.t7.repairRoute} to="/employee/contracts" className="font-bold underline">E-3</Link>
                      {' '}ثم أعد تشغيل الدفعة من{' '}
                      <Link
                        data-testid={TESTIDS.t7.importBatchLink}
                        to={detail.import_batch_id ? `/attendance/import?batch=${encodeURIComponent(detail.import_batch_id)}` : '/attendance/import'}
                        className="font-bold underline"
                      >وحدة استيراد البصمة</Link>.
                    </Callout>
                  )}

                  {detail.kind === 'tax_brackets_missing' && detail.admissible_resolutions.includes('corrected') && (
                    <Callout tone="blue" icon={<Link2 className="w-3.5 h-3.5" />} title="أضف شرائح الضريبة ثم تحقّق">
                      يجب أن تغطي شريحة واحدة على الأقل آخر يوم من الشهر. يُرفض الحل حتى تصبح الشرائح سارية.
                    </Callout>
                  )}

                  {/* PD-673 R8 / §15.3 — a device segment held against approved attendance. The
                      decision belongs to T-6's conflict panel (both sides of the conflict are
                      shown there), and while the item is open no adjustment on the day is accepted
                      (409 `SegmentConflictOpen`, `conflict-resolution.service.ts:1116`), so it also
                      holds the month close (`segment-arrival.ts:400` raises it with blocks_close). */}
                  {detail.kind === 'segment_conflict' && (
                    <Callout
                      data-testid={TESTIDS.t7.segmentConflict}
                      tone="red" icon={<Link2 className="w-3.5 h-3.5" />}
                      title={QUEUE_KIND_AR.segment_conflict}
                    >
                      الحضور المعتمد وبصمة الجهاز لا يتفقان على أوقات هذا اليوم. Decide by looking at both sides in{' '}
                      {canOpenPunchInspector
                        ? <Link data-testid={TESTIDS.t7.segmentConflictT6} to="/attendance/punch-inspector" className="font-bold underline">فاحص البصمات</Link>
                        : <span className="font-bold">فاحص البصمات</span>}
                      {' '}— تعتمد بصمة الجهاز، أو تُبقي الحضور المعتمد، أو تصحّح المقطع. لا يمكن رفع أو خفض ساعات هذا اليوم قبل حسمه.
                    </Callout>
                  )}

                  {detail.kind !== 'tax_brackets_missing' && hasAttendanceDayForCorrection(detail) && detail.admissible_resolutions.includes('corrected') && (
                    <Callout tone="blue" icon={<Link2 className="w-3.5 h-3.5" />} title="صحّح حضور اليوم من فاحص البصمات">
                      تصحيح ما حدث في حضور اليوم تغيير في مقاطع البصمة، وليس عدّاً جديداً للساعات. افتح اليوم في{' '}
                      {canOpenPunchInspector
                        ? <Link data-testid={TESTIDS.t7.segmentCorrectionT6} to="/attendance/punch-inspector" className="font-bold underline">فاحص البصمات</Link>
                        : <span className="font-bold">فاحص البصمات</span>}
                      {' '}، صحّح المقطع، ثم اضغط «تحقق من التصحيح».
                    </Callout>
                  )}

                  {!PayloadRenderer && detail.candidates && (
                    <Card title="اختيار الاحتساب المُسعّر" icon={<Scale className="w-3.5 h-3.5" />} refId="BR-5 / BR-5a">
                      <div className="grid grid-cols-1 gap-2">
                        {detail.candidates.map((c) => {
                          const picked = choice[detail.id] === c.key
                          return (
                            <button
                              key={c.key}
                              data-testid={TESTIDS.t7.candidateChoice}
                              data-row-key={c.key}
                              disabled={detail.period_closed === true}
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

                  {/* E2E-014: a closed month's item takes no decision (409 `PeriodClosed`). */}
                  {detail.period_closed && (
                    <Callout tone="slate" icon={<Lock className="w-3.5 h-3.5" />} title="الشهر مقفل — التصحيح عبر الفروقات">
                      رواتب شهر هذا البند مقفلة، فلا يصل أي قرار هنا إلى القسيمة. البند للعرض فقط؛ أي تصحيح يتم عبر الفروقات في فترة لاحقة.
                    </Callout>
                  )}

                  {detail.kind === 'negative_net' && (
                    <Callout tone="amber" icon={<ShieldAlert className="w-3.5 h-3.5" />} title="قرار الرواتب من شاشة التشغيل أو القسيمة">
                      هذا البند للقراءة فقط. سجّل القرار واعتمده من الرواتب؛ بعد التطبيق أعد احتساب الإصدار.
                      {typeof detail.evidence.payslip_id === 'string' && negativeNetPayslipHref && (
                        <Link
                          data-testid={TESTIDS.t7.negativeNetPayslipLink}
                          to={negativeNetPayslipHref}
                          className="mr-2 font-bold underline"
                        >
                          فتح قسيمة الموظف
                        </Link>
                      )}
                    </Callout>
                  )}

                  {detail.kind !== 'negative_net' && detail.kind !== 'sick_leave_attendance_conflict' && (
                  <Card title="الإجراءات" icon={<Users className="w-3.5 h-3.5" />}>
                    <div className="flex flex-wrap items-end gap-2">
                      <Field
                        label="المكلَّف بالمراجعة"
                        className="w-44"
                        hint={usersQuery.isPending ? 'جارٍ تحميل دليل المستخدمين…' : usersQuery.isError ? 'تعذّر تحميل دليل المستخدمين' : undefined}
                      >
                        {/* PD-291 — disabled until the users catalogue has landed; a change
                            posts immediately (queue.ts:505-506 — no un-assign exists). */}
                        <Select
                          data-testid={TESTIDS.t7.assignee}
                          value={detail.assigned_to ?? ''}
                          disabled={usersQuery.data === undefined}
                          onChange={(e) => { const assignee = e.target.value; if (assignee) assignItem(detail, assignee) }}
                        >
                          <option value="">— غير مكلَّف —</option>
                          {users.map((u) => <option key={u.id} value={u.id}>{u.display_name}</option>)}
                        </Select>
                      </Field>
                      {isPhase3Attribution && (
                        <div className="flex flex-wrap items-end gap-2">
                          <Field label="العقد المراد إسناد اليوم إليه" className="min-w-[240px]">
                            <Select
                              data-testid={TESTIDS.t7.contractCandidate}
                              value={contractCandidateIndex[detail.id] ?? ''}
                              disabled={detail.period_closed === true || (detail.contract_candidates?.length ?? 0) === 0}
                              onChange={(event) => setContractCandidateIndex((previous) => ({ ...previous, [detail.id]: event.target.value }))}
                            >
                              <option value="">— اختر عقداً —</option>
                              {(detail.contract_candidates ?? []).map((candidate, index) => (
                                <option key={candidate.employment_contract_id} value={String(index)}>{candidate.label_ar || 'عقد بلا مسمى'}</option>
                              ))}
                            </Select>
                          </Field>
                          <Button
                            data-testid={TESTIDS.t7.assignedContractConfirm}
                            touch={isTouch}
                            variant="success"
                            icon={<CheckCircle2 className="w-3.5 h-3.5" />}
                            disabled={!assignedContract || resolveMutation.isPending || detail.period_closed === true}
                            onClick={() => assignChosenContract(detail)}
                          >
                            إسناد وإنشاء الحضور
                          </Button>
                        </div>
                      )}
                      {detail.admissible_resolutions.filter((rk) => {
                        if (isPhase3Attribution && rk === 'assigned_contract') return false
                        if (rk === 'paired' || rk === 'mapped_identifier' || rk === 'authorisation_attached') return false
                        // PD-673 §15.3 — a segment conflict's three acts are T-6's conflict
                        // panel's, and each one would ask this screen for a `punch_pair_id`.
                        if (SEGMENT_CONFLICT_RESOLUTIONS.includes(rk)) return false
                        if (rk === 'corrected' && detail.kind !== 'tax_brackets_missing' && detail.kind !== 'cross_contract_overlap' && !hasAttendanceDayForCorrection(detail)) return false
                        if (rk === 'candidate_chosen' && PayloadRenderer) return false
                        return true
                      }).map((rk) => (
                        <Button
                          data-testid={TESTIDS.t7.resolve}
                          key={rk}
                          touch={isTouch}
                          variant="success"
                          icon={<CheckCircle2 className="w-3.5 h-3.5" />}
                          disabled={resolveMutation.isPending || detail.period_closed === true}
                          onClick={() => startResolve(detail, rk)}
                        >
                          {/* Exactly one admissible judgement (no ref to name) is the
                              single outright «حل»; anything else is named. */}
                          {rk === 'corrected'
                            ? detail.kind === 'tax_brackets_missing' ? 'تحقق من شرائح الضريبة' : 'تحقق من التصحيح'
                            : detail.admissible_resolutions.length === 1 && detail.resolution_ref_field[rk] === null
                              ? 'حل'
                              : RESOLUTION_LABEL_AR[rk]}
                        </Button>
                      ))}
                      <Button data-testid={TESTIDS.t7.defer} touch={isTouch} variant="secondary" icon={<PauseCircle className="w-3.5 h-3.5" />} disabled={detail.period_closed === true} onClick={() => openDefer(detail)}>تأجيل مع سبب</Button>
                      <Button
                        data-testid={TESTIDS.t7.escalate}
                        touch={isTouch}
                        variant="secondary"
                        icon={<ArrowUpRight className="w-3.5 h-3.5" />}
                        disabled={detail.escalated_at !== null || escalateMutation.isPending || detail.period_closed === true}
                        onClick={() => escalateItem(detail)}
                      >
                        تصعيد
                      </Button>
                    </div>

                    {resolvingWith === 'discarded' && (
                      <div className="flex flex-wrap items-end gap-2 mt-2 border-t border-slate-100 pt-2">
                        <Field label="سبب تجاهل البند" required className="flex-1 min-w-[180px]">
                          <Textarea aria-label="سبب تجاهل البند" data-testid={TESTIDS.t7.discardReason} value={refText} onChange={(e) => setRefText(e.target.value)} rows={3} />
                        </Field>
                        <Button data-testid={TESTIDS.t7.confirmResolution} variant="primary" disabled={refText.trim().length < 3 || resolveMutation.isPending} onClick={() => confirmDiscardReason(detail)}>تأكيد</Button>
                        <Button data-testid={TESTIDS.t7.cancelResolution} variant="ghost" onClick={() => setResolvingWith(null)}>إلغاء</Button>
                      </div>
                    )}

                    {resolvingWith !== null && resolvingWith !== 'discarded' && detail.resolution_ref_field[resolvingWith] && detail.resolution_ref_field[resolvingWith] !== 'candidate_key' && (
                      <div className="flex flex-wrap items-end gap-2 mt-2 border-t border-slate-100 pt-2">
                        <Field label={<span>مرجع الحل — {RESOLUTION_REF_FIELD_LABEL_AR[detail.resolution_ref_field[resolvingWith] as keyof typeof RESOLUTION_REF_FIELD_LABEL_AR]}</span>} className="flex-1 min-w-[180px]">
                          <Input data-testid={TESTIDS.t7.resolutionRef} value={refText} onChange={(e) => setRefText(e.target.value)} placeholder="أدخل المعرّف…" />
                        </Field>
                        <Button data-testid={TESTIDS.t7.confirmResolution} variant="primary" disabled={refText.trim() === '' || resolveMutation.isPending} onClick={() => confirmResolveRef(detail)}>تأكيد</Button>
                        <Button data-testid={TESTIDS.t7.cancelResolution} variant="ghost" onClick={() => setResolvingWith(null)}>إلغاء</Button>
                      </div>
                    )}

                    {actionError && (
                      <Callout tone="red" title="تعذّر تنفيذ الإجراء" icon={<AlertTriangle className="w-3.5 h-3.5" />} className="mt-2">
                        {actionError.messageAr || actionError.messageEn || 'تعذّر الاتصال بالخادم'}
                        {admissibleInError.length > 0 && (
                          <span className="block mt-1">القرارات المقبولة لهذا النوع: {admissibleInError.map((k) => RESOLUTION_LABEL_AR[k as ResolutionKind] ?? '—').join('، ')}</span>
                        )}
                        {actionError.traceId && <span className="block num text-[10px] mt-1 opacity-70">trace: {actionError.traceId}</span>}
                      </Callout>
                    )}
                  </Card>
                  )}
                </>
              ) : null}
            </>
          )}
        </section>
      </div>

      <Modal
        data-testid={TESTIDS.t7.deferDialog}
        open={deferItemId !== null}
        onClose={() => setDeferItemId(null)}
        title="تأجيل البند مع سبب"
        icon={<PauseCircle className="w-4 h-4" />}
        width="max-w-md"
        footer={<>
          <Button data-testid={TESTIDS.dialog.cancel} variant="secondary" onClick={() => setDeferItemId(null)}>إلغاء</Button>
          <Button data-testid={TESTIDS.t7.confirmDefer} variant="primary" onClick={confirmDefer} disabled={!deferReady}>تأكيد التأجيل</Button>
        </>}
      >
        {/* `deferQueueItemSchema` requires BOTH an instant and a reason (queue.ts:527-534) —
            the prototype never collected `until`; the wiring adds it. */}
        <Field label="حتى" required>
          <Input data-testid={TESTIDS.t7.deferUntil} type="datetime-local" numeric value={deferUntil} onChange={(e) => setDeferUntil(e.target.value)} />
        </Field>
        <Field label="سبب التأجيل" required hint={reasonCodesQuery.isPending ? 'جارٍ تحميل رموز السبب…' : undefined}>
          <Select data-testid={TESTIDS.t7.deferReason} value={deferReasonEffective} onChange={(e) => setDeferReason(e.target.value)}>
            {reasonCodes.map((r) => <option key={r.id} value={r.id}>{r.name_ar}</option>)}
          </Select>
        </Field>
        <Field label="ملاحظة (اختياري)">
          <Textarea data-testid={TESTIDS.t7.deferNote} value={deferNote} onChange={(e) => setDeferNote(e.target.value)} rows={3} />
        </Field>
        {deferMutation.isError && (
          <Callout tone="red" title="تعذّر تأجيل البند" icon={<AlertTriangle className="w-3.5 h-3.5" />}>
            {deferMutation.error.messageAr || deferMutation.error.messageEn || 'تعذّر الاتصال بالخادم'}
          </Callout>
        )}
      </Modal>
    </Page>
  )
}
