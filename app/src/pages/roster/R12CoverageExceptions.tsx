import { useEffect, useMemo, useRef, useState } from 'react'
import { useQuery, type UseQueryResult } from '@tanstack/react-query'
import { Link } from 'react-router-dom'
import {
  Handshake, ArrowLeftRight, Info, Building2, CalendarClock, AlertTriangle, CheckCircle2, History,
  RefreshCw, Send, Plus, Minus, XCircle, Undo2, Ban,
} from 'lucide-react'
import {
  COVERAGE_EXCEPTION_STATUSES, COVERAGE_EXCEPTION_STATUS_LABEL_AR,
  type CoverageBaselineDay, type CoverageDayKind, type CoverageExceptionDraft,
  type CoverageExceptionPreview, type CoverageExceptionRow, type CoverageExceptionStatus,
  type CoverageExceptionDayRow, type CoverageWindow,
} from '@tajwal/contracts'
import { Page } from '../../ui/Page'
import { Card, Callout } from '../../ui/Card'
import { DataTable, type Col, RowCount } from '../../ui/DataTable'
import { Pager } from '../../ui/Pager'
import { Num, Code } from '../../ui/Num'
import { Badge, type Tone } from '../../ui/Badge'
import { Button } from '../../ui/Button'
import { Field, Input, Select, Textarea, Stat } from '../../ui/Field'
import { Modal } from '../../ui/Modal'
import { fmtDate, fmtDateTime, fmtHours, dayOfWeekAr } from '../../lib/format'
import { messageOf } from '../../lib/api-errors'
import { addDaysIso, todayIso } from '../../lib/iso-date'
import { reasonGiven } from '../../lib/reason-text'
import { api, type ApiError } from '../../api/client'
import { OPTION_PAGE, qs, useAmbientClient, usePage } from '../../api/query-plumbing'
import {
  useCoverageExceptions, useCoverageException, useProposeCoverageException,
  usePreviewCoverageException, useCreateCoverageException, useApproveCoverageException,
  useRejectCoverageException, useRevokeCoverageException, useCancelCoverageException,
  useShiftTypes, type ListResponse,
} from '../../api/rostering'
import { useSites, useDepartments } from '../../api/org'
import { usePersons, type EmploymentContractRow } from '../../api/identity'
import { usePersonNames } from '../../api/name-resolvers'
import { useMe } from '../../api/auth'
import { TESTIDS } from '../../testids'
import type { ScreenDef } from '../../nav/screens'

/**
 * R-12 «استثناء تغطية مؤقت» — wired to `/api/coverage-exceptions` (migration 0745).
 *
 * A worker covers an absent colleague's shift as well as his own (e.g. 24 hours), then rests
 * on a shift he was rostered to work, and returns to his rotation by himself. The exception
 * REDISTRIBUTES the roster's own hours over a short window — Σ before = Σ after — so it is
 * neither overtime nor a pattern change (that is R-6, «قلب الروستر»).
 *
 * Every number on this screen is the server's: `propose` answers a balanced default,
 * `preview` answers the before/after of whatever the operator edited, and the request can be
 * filed only while the latest preview is of the CURRENT draft and says `can_submit`.
 */

const R6_PATH = '/roster/flip'
const MAX_WINDOW_DAYS = 31
const PREVIEW_DEBOUNCE_MS = 400

const STATUS_TONE: Record<CoverageExceptionStatus, Tone> = {
  pending: 'amber',
  approved: 'emerald',
  rejected: 'red',
  cancelled: 'slate',
  revoked: 'purple',
  invalidated: 'amber',
}

const KIND_AR: Record<CoverageDayKind, string> = { work: 'عمل', rest: 'راحة' }

function baselineKindLabel(day: Pick<CoverageBaselineDay, 'day_kind' | 'source'> | undefined): string {
  if (!day) return '…'
  if (day.day_kind === 'work') return 'عمل'
  if (day.day_kind === 'rest') return 'راحة'
  if (day.day_kind === 'public_holiday') return 'عطلة رسمية'
  return 'بلا روستر'
}

function windowText(window: CoverageWindow | null | undefined): string {
  if (!window) return '—'
  const start = window.window_start.slice(0, 5)
  const end = window.window_end.slice(0, 5)
  return `${start} ← ${end}${window.crosses_midnight ? ' (اليوم التالي)' : ''}`
}

const hoursOf = (seconds: number) => seconds / 3600
const signedHours = (seconds: number) => `${seconds > 0 ? '+' : ''}${fmtHours(hoursOf(seconds))}`

// ── the draft the operator edits ────────────────────────────────────────────────

type DraftDay = {
  date: string
  day_kind: CoverageDayKind
  /** What the operator typed, in HOURS — converted to integer seconds on the way out. */
  hours: string
  window_start: string | null
  /** A day added at the window's edge: it takes the roster's own value once the next
   *  preview tells us what that is. */
  fresh?: boolean
}

type DraftContext = {
  absent: string
  coveredShiftTypeId: string
  coveredPosition: string
}

function secondsOf(day: DraftDay): number {
  if (day.day_kind === 'rest') return 0
  const hours = Number(day.hours)
  return Number.isFinite(hours) ? Math.round(hours * 3600) : NaN
}

function invalidHours(day: DraftDay): boolean {
  if (day.day_kind === 'rest') return false
  const seconds = secondsOf(day)
  return !Number.isFinite(seconds) || seconds <= 0 || seconds > 86_400
}

function draftBody(contractId: string, days: readonly DraftDay[], ctx: DraftContext): CoverageExceptionDraft {
  return {
    employment_contract_id: contractId,
    days: days.map((d) => ({
      date: d.date,
      day_kind: d.day_kind,
      seconds: secondsOf(d),
      window_start: d.day_kind === 'work' ? d.window_start : null,
    })),
    absent_employment_contract_id: ctx.absent || null,
    covered_shift_type_id: ctx.coveredShiftTypeId || null,
    covered_position: ctx.coveredPosition.trim() || null,
  }
}

function draftFromPreview(preview: CoverageExceptionPreview): DraftDay[] {
  return preview.days.map((d) => ({
    date: d.date,
    day_kind: d.proposed.day_kind,
    hours: d.proposed.day_kind === 'work' ? String(hoursOf(d.proposed.seconds)) : '0',
    window_start: d.proposed.window ? d.proposed.window.window_start.slice(0, 5) : null,
  }))
}

// ── the page-local contract list (same route and precedent as R-6) ─────────────────

function useDepartmentContracts(
  siteId: string,
  departmentId: string,
): UseQueryResult<ListResponse<EmploymentContractRow>, ApiError> {
  const { client, hasProvider } = useAmbientClient()
  const query = qs({}, OPTION_PAGE)
  return useQuery(
    {
      queryKey: ['r12', 'department-contracts', siteId, departmentId] as const,
      queryFn: () => api.get<ListResponse<EmploymentContractRow>>(`/sites/${siteId}/departments/${departmentId}/contracts${query}`),
      enabled: hasProvider && !!siteId && !!departmentId,
    },
    client,
  )
}

type Dialog = null | 'approve' | 'reject' | 'revoke' | 'cancel'

export default function Screen({ screen }: { screen: ScreenDef }) {
  const { page, limit, setPage } = usePage()
  const me = useMe()
  const permissions = me.data?.permissions
  const myId = me.data?.user.id
  const canRequest = permissions === undefined || permissions.includes('rostering.coverage_exception.request')
  const canApprove = permissions?.includes('rostering.coverage_exception.approve') ?? false

  // ── who, and when ──
  const [siteId, setSiteId] = useState('')
  const [deptId, setDeptId] = useState('')
  const [contractId, setContractId] = useState('')
  const [coverDate, setCoverDate] = useState(() => todayIso())
  const [restDate, setRestDate] = useState('')
  const [absent, setAbsent] = useState('')
  const [coveredShiftTypeId, setCoveredShiftTypeId] = useState('')
  const [coveredPosition, setCoveredPosition] = useState('')
  const [reason, setReason] = useState('')

  const sitesQuery = useSites()
  const effectiveSiteId = siteId || sitesQuery.data?.rows[0]?.id || ''
  const departmentsQuery = useDepartments(effectiveSiteId || undefined)
  const effectiveDeptId = deptId || departmentsQuery.data?.rows[0]?.id || ''
  const contractsQuery = useDepartmentContracts(effectiveSiteId, effectiveDeptId)
  const contracts = useMemo(() => contractsQuery.data?.rows ?? [], [contractsQuery.data])
  const effectiveContractId = contractId || contracts[0]?.id || ''
  const personsQuery = usePersons({ site: effectiveSiteId || undefined })
  const shiftTypesQuery = useShiftTypes({ site: effectiveSiteId || undefined })

  const personNameById = useMemo(
    () => new Map((personsQuery.data?.rows ?? []).map((p) => [p.id, p.name_ar])),
    [personsQuery.data],
  )
  // The site's person list is a capped page; a department's contracts can name people beyond
  // it, so their names are resolved one by one. A person outside the viewer's data scope
  // answers 404 and is labelled as such — an id is never shown to the operator.
  const missingPersonIds = useMemo(
    () => [...new Set(contracts.map((c) => c.person_id).filter((id) => !personNameById.has(id)))],
    [contracts, personNameById],
  )
  const extraNames = usePersonNames(personsQuery.isPending ? [] : missingPersonIds)
  const contractLabel = (c: EmploymentContractRow) =>
    personNameById.get(c.person_id)
      ?? extraNames.byId.get(c.person_id)
      ?? (personsQuery.isPending || extraNames.isPending ? '…' : 'موظف خارج نطاق بياناتك')

  // ── the draft, its baselines, and the preview that matches it ──
  const [draftContractId, setDraftContractId] = useState('')
  const [draft, setDraft] = useState<DraftDay[] | null>(null)
  const [baselines, setBaselines] = useState<ReadonlyMap<string, CoverageBaselineDay>>(new Map())
  const [latest, setLatest] = useState<{ key: string; preview: CoverageExceptionPreview } | null>(null)
  const [submitted, setSubmitted] = useState<CoverageExceptionRow | null>(null)

  const ctx: DraftContext = { absent, coveredShiftTypeId, coveredPosition }
  const body = draft ? draftBody(draftContractId, draft, ctx) : null
  const currentKey = body ? JSON.stringify(body) : ''
  const draftInvalid = draft ? draft.some(invalidHours) : false

  const proposeMutation = useProposeCoverageException()
  const previewMutation = usePreviewCoverageException()
  const createMutation = useCreateCoverageException()

  function absorb(preview: CoverageExceptionPreview, key: string) {
    setBaselines((prev) => {
      const next = new Map(prev)
      for (const d of preview.days) next.set(d.date, d.baseline)
      return next
    })
    setLatest({ key, preview })
    // A day just added at the edge starts «as rostered» once the roster's answer is known.
    const baselineByDate = new Map(preview.days.map((d) => [d.date, d.baseline]))
    setDraft((days) => {
      if (!days || !days.some((d) => d.fresh)) return days
      return days.map((d) => {
        if (!d.fresh) return d
        const base = baselineByDate.get(d.date)
        if (!base) return d
        return base.day_kind === 'work' && base.seconds > 0
          ? { date: d.date, day_kind: 'work', hours: String(hoursOf(base.seconds)), window_start: base.window?.window_start.slice(0, 5) ?? null }
          : { date: d.date, day_kind: 'rest', hours: '0', window_start: null }
      })
    })
  }

  const inFlightKey = useRef('')
  function runPreview() {
    if (!body || draftInvalid) return
    const key = currentKey
    inFlightKey.current = key
    previewMutation.mutate(body, { onSuccess: (preview) => absorb(preview, key) })
  }

  // Debounced re-preview: every edit asks the server again, after a short pause.
  useEffect(() => {
    if (!body || draftInvalid) return
    if (latest?.key === currentKey || inFlightKey.current === currentKey) return
    const timer = setTimeout(runPreview, PREVIEW_DEBOUNCE_MS)
    return () => clearTimeout(timer)
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [currentKey, draftInvalid, latest?.key])

  function propose() {
    if (!effectiveContractId || !coverDate) return
    setSubmitted(null)
    createMutation.reset()
    const contract = effectiveContractId
    proposeMutation.mutate(
      {
        employment_contract_id: contract,
        cover_date: coverDate,
        compensating_rest_date: restDate || null,
        absent_employment_contract_id: absent || null,
        covered_shift_type_id: coveredShiftTypeId || null,
        covered_position: coveredPosition.trim() || null,
      },
      {
        onSuccess: (preview) => {
          const days = draftFromPreview(preview)
          const key = JSON.stringify(draftBody(contract, days, ctx))
          inFlightKey.current = key
          setDraftContractId(contract)
          setDraft(days)
          setBaselines(new Map(preview.days.map((d) => [d.date, d.baseline])))
          setLatest({ key, preview })
        },
      },
    )
  }

  function discardDraft() {
    setDraft(null)
    setLatest(null)
    setBaselines(new Map())
    inFlightKey.current = ''
    previewMutation.reset()
  }

  function editDay(date: string, patch: Partial<DraftDay>) {
    setDraft((days) => days?.map((d) => {
      if (d.date !== date) return d
      const next = { ...d, ...patch, fresh: false }
      if (patch.day_kind === 'rest') return { ...next, hours: '0', window_start: null }
      if (patch.day_kind === 'work' && d.day_kind === 'rest') {
        const base = baselines.get(date)
        return { ...next, hours: base && base.seconds > 0 ? String(hoursOf(base.seconds)) : '12', window_start: base?.window?.window_start.slice(0, 5) ?? null }
      }
      return next
    }) ?? null)
  }

  function addDay(edge: 'before' | 'after') {
    setDraft((days) => {
      if (!days || days.length === 0 || days.length >= MAX_WINDOW_DAYS) return days
      const date = edge === 'before' ? addDaysIso(days[0]!.date, -1) : addDaysIso(days[days.length - 1]!.date, 1)
      const day: DraftDay = { date, day_kind: 'rest', hours: '0', window_start: null, fresh: true }
      return edge === 'before' ? [day, ...days] : [...days, day]
    })
  }

  function removeDay(edge: 'first' | 'last') {
    setDraft((days) => {
      if (!days || days.length <= 1) return days
      return edge === 'first' ? days.slice(1) : days.slice(0, -1)
    })
  }

  // Changing who the draft is for throws the draft away: its days are that man's roster.
  function pickContract(id: string) {
    setContractId(id)
    if (absent === id) setAbsent('')
    discardDraft()
  }

  const preview = latest?.preview
  const previewMatches = !!latest && latest.key === currentKey
  const canSubmit = !!draft && previewMatches && preview?.can_submit === true && reasonGiven(reason) && !createMutation.isPending

  function submit() {
    if (!body || !canSubmit) return
    createMutation.mutate(
      { ...body, reason: reason.trim() },
      {
        onSuccess: (row) => {
          setSubmitted(row)
          setSelectedId(row.id)
          setReason('')
          discardDraft()
        },
      },
    )
  }

  // ── the list and the selected request ──
  const [statusFilter, setStatusFilter] = useState<CoverageExceptionStatus | ''>('')
  const [selectedId, setSelectedId] = useState<string | undefined>(undefined)
  const listQuery = useCoverageExceptions({ status: statusFilter || undefined, page, limit })
  const detailQuery = useCoverageException(selectedId)
  const selected = detailQuery.data ?? listQuery.data?.rows.find((r) => r.id === selectedId)

  const [dialog, setDialog] = useState<Dialog>(null)
  const [dialogText, setDialogText] = useState('')
  const approveMutation = useApproveCoverageException()
  const rejectMutation = useRejectCoverageException()
  const revokeMutation = useRevokeCoverageException()
  const cancelMutation = useCancelCoverageException()
  const actionError = approveMutation.error ?? rejectMutation.error ?? revokeMutation.error ?? cancelMutation.error

  function openDialog(kind: Dialog) {
    approveMutation.reset(); rejectMutation.reset(); revokeMutation.reset(); cancelMutation.reset()
    setDialogText('')
    setDialog(kind)
  }

  function confirmDialog() {
    if (!selected) return
    const done = { onSuccess: () => setDialog(null) }
    if (dialog === 'approve') approveMutation.mutate({ id: selected.id, note: dialogText.trim() || null }, done)
    if (dialog === 'reject') rejectMutation.mutate({ id: selected.id, reason: dialogText.trim() }, done)
    if (dialog === 'revoke') revokeMutation.mutate({ id: selected.id, reason: dialogText.trim() }, done)
    if (dialog === 'cancel') cancelMutation.mutate(selected.id, done)
  }

  const dialogPending = approveMutation.isPending || rejectMutation.isPending || revokeMutation.isPending || cancelMutation.isPending
  const dialogNeedsReason = dialog === 'reject' || dialog === 'revoke'
  const dialogReady = !dialogPending && (!dialogNeedsReason || reasonGiven(dialogText))

  const listCols: Col<CoverageExceptionRow>[] = [
    {
      key: 'person', header: 'الموظف',
      render: (r) => (
        <span className="font-bold text-slate-800">
          {r.person_name_ar ?? '—'}
          {r.master_job_number && <Code className="text-slate-400 font-normal ms-1">{r.master_job_number}</Code>}
        </span>
      ),
    },
    { key: 'window', header: 'الفترة', render: (r) => <Code>{fmtDate(r.from_date)} ← {fmtDate(r.to_date)}</Code> },
    { key: 'status', header: 'الحالة', render: (r) => <Badge tone={STATUS_TONE[r.status]} data-testid="r12-status">{COVERAGE_EXCEPTION_STATUS_LABEL_AR[r.status]}</Badge> },
    { key: 'absent', header: 'الزميل الغائب', render: (r) => <span className="text-slate-600">{r.absent_person_name_ar ?? '—'}</span> },
    { key: 'requester', header: 'مقدّم الطلب', render: (r) => <span className="text-slate-600">{r.requested_by_name ?? '—'}</span> },
    { key: 'requested', header: 'تاريخ الطلب', render: (r) => <Code>{fmtDate(r.requested_at)}</Code> },
    { key: 'approver', header: 'صاحب القرار', render: (r) => <span className="text-slate-600">{r.decided_by_name ?? '—'}</span> },
    { key: 'decided', header: 'تاريخ القرار', render: (r) => r.decided_at ? <Code>{fmtDate(r.decided_at)}</Code> : <span className="text-slate-400">—</span> },
  ]

  const draftCols: Col<DraftDay>[] = [
    {
      key: 'date', header: 'التاريخ',
      render: (d) => (
        <span className="whitespace-nowrap">
          <Code className="font-bold">{fmtDate(d.date)}</Code>{' '}
          <span className="text-[10px] text-slate-500">{dayOfWeekAr(d.date)}</span>
        </span>
      ),
    },
    {
      key: 'before', header: 'قبل — كما في الروستر',
      render: (d) => {
        const base = baselines.get(d.date)
        if (!base) return <span className="text-slate-400">…</span>
        return (
          <span className="flex items-center gap-1.5 whitespace-nowrap" data-testid="r12-day-before">
            <Badge tone={base.day_kind === 'work' ? 'amber' : 'slate'}>{baselineKindLabel(base)}</Badge>
            <span className="num">{fmtHours(hoursOf(base.seconds))} ساعة</span>{' '}
            {base.pattern_code && <Code className="text-slate-400">{base.pattern_code}</Code>}
          </span>
        )
      },
    },
    {
      key: 'kind', header: 'بعد — نوع اليوم',
      render: (d) => (
        <Select
          data-testid="r12-day-kind"
          aria-label={`نوع يوم ${fmtDate(d.date)}`}
          value={d.day_kind}
          onChange={(e) => editDay(d.date, { day_kind: e.target.value as CoverageDayKind })}
          className="min-w-[80px]"
        >
          <option value="work">{KIND_AR.work}</option>
          <option value="rest">{KIND_AR.rest}</option>
        </Select>
      ),
    },
    {
      key: 'hours', header: 'بعد — الساعات',
      render: (d) => (
        <div>
          <Input
            data-testid="r12-day-hours"
            aria-label={`ساعات يوم ${fmtDate(d.date)}`}
            numeric
            type="number"
            min={0}
            max={24}
            step={0.5}
            value={d.day_kind === 'rest' ? '0' : d.hours}
            disabled={d.day_kind === 'rest'}
            onChange={(e) => editDay(d.date, { hours: e.target.value })}
            className="w-20"
          />
          {invalidHours(d) && <span className="block text-[10px] text-red-600">بين 0 و 24 ساعة</span>}
        </div>
      ),
    },
    {
      key: 'start', header: 'بعد — بداية الدوام',
      render: (d) => d.day_kind === 'work'
        ? (
          <Input
            data-testid="r12-day-start"
            aria-label={`بداية دوام ${fmtDate(d.date)}`}
            type="time"
            value={d.window_start ?? ''}
            onChange={(e) => editDay(d.date, { window_start: e.target.value || null })}
            className="w-28"
          />
        )
        : <span className="text-slate-400">—</span>,
    },
    {
      key: 'changed', header: 'تغيّر؟', align: 'center',
      render: (d) => {
        if (d.fresh) return <span className="text-slate-400 text-[10px]">كما في الروستر</span>
        const base = baselines.get(d.date)
        if (!base) return <span className="text-slate-400">…</span>
        const baseKind = base.day_kind === 'work' && base.seconds > 0 ? 'work' : 'rest'
        const changed = baseKind !== d.day_kind || (d.day_kind === 'work' && secondsOf(d) !== base.seconds)
        return changed
          ? <Badge tone="orange" data-testid="r12-day-changed">تغيّر</Badge>
          : <span className="text-slate-400 text-[10px]">كما هو</span>
      },
    },
  ]

  const selectedIsMine = !!selected && !!myId && selected.requested_by === myId

  return (
    <Page screen={screen} icon={<Handshake className="w-4 h-4" />} contentClass="text-sm">
      <Callout tone="blue" title="ما هو استثناء التغطية المؤقت؟" icon={<Info className="w-4 h-4" />} data-testid="r12-explainer">
        <p className="leading-relaxed">
          عندما يغطي موظف شفت زميل غائب إلى جانب شفته (مثلاً <b>24 ساعة</b> متواصلة)، ثم يأخذ <b>راحة تعويضية</b> في يوم كان
          مطلوباً فيه للعمل. هذا <b>إعادة توزيع لساعات الروستر نفسها</b> خلال أيام قليلة، ثم يعود الموظف
          <b> تلقائياً</b> إلى دورته المعتادة.
        </p>
        <p className="leading-relaxed mt-1">
          ليس عملاً إضافياً، وليس تغييراً دائماً للنمط. لتغيير نمط الموظف بشكل دائم استخدم{' '}
          <Link to={R6_PATH} data-testid="r12-flip-link" className="font-bold underline">قلب الروستر</Link>.
        </p>
      </Callout>

      {canRequest && (
        <Card title="طلب استثناء جديد" icon={<Building2 className="w-4 h-4" />}>
          <div className="grid grid-cols-1 md:grid-cols-3 gap-3">
            <Field label="الموقع" required>
              <Select
                data-testid="r12-site"
                value={effectiveSiteId}
                onChange={(e) => { setSiteId(e.target.value); setDeptId(''); setContractId(''); setAbsent(''); discardDraft() }}
              >
                {(sitesQuery.data?.rows ?? []).map((s) => <option key={s.id} value={s.id}>{s.name_ar}</option>)}
              </Select>
            </Field>
            <Field label="القسم" required>
              <Select
                data-testid="r12-department"
                value={effectiveDeptId}
                onChange={(e) => { setDeptId(e.target.value); setContractId(''); setAbsent(''); discardDraft() }}
              >
                {(departmentsQuery.data?.rows ?? []).map((d) => <option key={d.id} value={d.id}>{d.name_ar}</option>)}
              </Select>
            </Field>
            <Field label="الموظف الذي يغطي" required>
              <Select data-testid="r12-contract" value={effectiveContractId} onChange={(e) => pickContract(e.target.value)}>
                {contracts.map((c) => <option key={c.id} value={c.id}>{contractLabel(c)}</option>)}
              </Select>
            </Field>

            <Field label="يوم التغطية" required hint="اليوم الذي يعمل فيه شفته وشفت زميله">
              <input
                data-testid="r12-cover-date"
                type="date"
                value={coverDate}
                onChange={(e) => { setCoverDate(e.target.value); discardDraft() }}
                className="fld fld-num"
              />
            </Field>
            <Field label="يوم الراحة التعويضية" hint="اتركه فارغاً ليختار النظام أول يوم عمل بعد التغطية">
              <input
                data-testid="r12-rest-date"
                type="date"
                value={restDate}
                onChange={(e) => { setRestDate(e.target.value); discardDraft() }}
                className="fld fld-num"
              />
            </Field>
            <Field label="الزميل الغائب" hint="اختياري — للتوثيق فقط، لا يتغيّر شيء في روستر الزميل">
              <Select data-testid="r12-absent" value={absent} onChange={(e) => setAbsent(e.target.value)}>
                <option value="">— غير محدد —</option>
                {contracts.filter((c) => c.id !== effectiveContractId).map((c) => (
                  <option key={c.id} value={c.id}>{contractLabel(c)}</option>
                ))}
              </Select>
            </Field>
            <Field label="الشفت الذي تمت تغطيته" hint="اختياري">
              <Select data-testid="r12-covered-shift" value={coveredShiftTypeId} onChange={(e) => setCoveredShiftTypeId(e.target.value)}>
                <option value="">— غير محدد —</option>
                {(shiftTypesQuery.data?.rows ?? []).map((s) => <option key={s.id} value={s.id}>{s.name_ar}</option>)}
              </Select>
            </Field>
            <Field label="الموقع/المهمة التي تمت تغطيتها" hint="اختياري — مثل: بوابة 3، غرفة المضخات" className="md:col-span-2">
              <Input
                data-testid="r12-covered-position"
                value={coveredPosition}
                maxLength={200}
                onChange={(e) => setCoveredPosition(e.target.value)}
              />
            </Field>
          </div>
          <div className="flex justify-end gap-2 mt-3">
            {draft && <Button variant="ghost" onClick={discardDraft} data-testid="r12-discard">مسح التوزيع</Button>}
            <Button
              data-testid="r12-propose"
              variant="primary"
              icon={<CalendarClock className="w-4 h-4" />}
              disabled={!effectiveContractId || !coverDate || proposeMutation.isPending}
              onClick={propose}
            >
              اقتراح التوزيع
            </Button>
          </div>
          {proposeMutation.isError && (
            <Callout tone="red" title="تعذّر اقتراح التوزيع" icon={<AlertTriangle className="w-4 h-4" />} className="mt-3" data-testid="r12-propose-error">
              {messageOf(proposeMutation.error)}
            </Callout>
          )}
        </Card>
      )}

      {submitted && (
        <Callout tone="emerald" title="قُدِّم الطلب للاعتماد" icon={<CheckCircle2 className="w-4 h-4" />} data-testid="r12-submitted">
          طلب {submitted.person_name_ar ?? ''} للفترة {fmtDate(submitted.from_date)} ← {fmtDate(submitted.to_date)} بانتظار اعتماد شخص آخر.
          لن يتغيّر الروستر قبل الاعتماد.
        </Callout>
      )}

      {draft && (
        <Card
          title={`توزيع الساعات — ${preview?.person_name_ar ?? ''}`}
          icon={<ArrowLeftRight className="w-4 h-4" />}
          dense
          footer={<RowCount n={draft.length} label="يوم" />}
        >
          <div className="flex flex-wrap items-center gap-2 p-2">
            <Button data-testid="r12-add-before" icon={<Plus className="w-3.5 h-3.5" />} disabled={draft.length >= MAX_WINDOW_DAYS} onClick={() => addDay('before')}>يوم قبل</Button>
            <Button data-testid="r12-remove-first" icon={<Minus className="w-3.5 h-3.5" />} disabled={draft.length <= 1} onClick={() => removeDay('first')}>حذف أول يوم</Button>
            <Button data-testid="r12-remove-last" icon={<Minus className="w-3.5 h-3.5" />} disabled={draft.length <= 1} onClick={() => removeDay('last')}>حذف آخر يوم</Button>
            <Button data-testid="r12-add-after" icon={<Plus className="w-3.5 h-3.5" />} disabled={draft.length >= MAX_WINDOW_DAYS} onClick={() => addDay('after')}>يوم بعد</Button>
            <span className="flex-1" />
            <Button
              data-testid="r12-preview"
              icon={<RefreshCw className="w-3.5 h-3.5" />}
              disabled={draftInvalid || previewMutation.isPending}
              onClick={runPreview}
            >
              تحديث المعاينة
            </Button>
          </div>
          <DataTable
            data-testid="r12-days"
            cols={draftCols}
            rows={draft}
            rowKey={(d) => d.date}
            rowTestId="r12-day-row"
            dense
          />
        </Card>
      )}

      {draft && (
        <Card title="المجموع — قبل وبعد" icon={<CheckCircle2 className="w-4 h-4" />} data-testid="r12-totals">
          {preview ? (
            <div className="space-y-2">
              <div className="grid grid-cols-3 gap-3">
                <Stat label="مجموع الساعات حسب الروستر" value={<Num value={hoursOf(preview.baseline_seconds)} kind="hours" />} data-testid="r12-total-before" />
                <Stat label="مجموع الساعات المقترحة" value={<Num value={hoursOf(preview.proposed_seconds)} kind="hours" bold />} data-testid="r12-total-after" />
                <Stat label="الفرق" value={<span className="num">{signedHours(preview.difference_seconds)}</span>} data-testid="r12-total-difference" />
              </div>
              {preview.balanced ? (
                <Badge tone="emerald" data-testid="r12-balance">متوازن ✓</Badge>
              ) : (
                <Callout tone="red" title="غير متوازن" icon={<AlertTriangle className="w-4 h-4" />} data-testid="r12-balance">
                  غير متوازن — الفرق {signedHours(preview.difference_seconds)} ساعة. استثناء التغطية يعيد توزيع الساعات ولا يضيف ولا ينقص منها.
                </Callout>
              )}
              {preview.issues.length > 0 && (
                <ul className="space-y-1" data-testid="r12-issues">
                  {preview.issues.map((issue, i) => (
                    <li key={`${issue.code}-${issue.date ?? ''}-${i}`} data-testid="r12-issue" className="flex items-start gap-1.5 text-[12px] text-red-700">
                      <AlertTriangle className="w-3.5 h-3.5 mt-0.5 shrink-0" />
                      <span>{issue.date && <Code className="me-1">{fmtDate(issue.date)}</Code>}{issue.message_ar}</span>
                    </li>
                  ))}
                </ul>
              )}
              {!previewMatches && (
                <p className="text-[11px] text-amber-700" data-testid="r12-preview-stale">
                  {draftInvalid ? 'صحّح الساعات المعلَّمة بالأحمر لتحديث المعاينة.' : 'جارٍ تحديث المعاينة بعد آخر تعديل…'}
                </p>
              )}
            </div>
          ) : (
            <p className="text-slate-400 text-xs">جارٍ الحساب…</p>
          )}
          {previewMutation.isError && (
            <Callout tone="red" title="تعذّرت المعاينة" icon={<AlertTriangle className="w-4 h-4" />} className="mt-2" data-testid="r12-preview-error">
              {messageOf(previewMutation.error)}
            </Callout>
          )}

          <Field label="سبب الطلب" required hint="إلزامي — مثال: غياب الزميل بسبب إجازة مرضية" className="mt-3">
            <Textarea data-testid="r12-reason" value={reason} onChange={(e) => setReason(e.target.value)} rows={2} placeholder="اكتب سبب التغطية…" />
          </Field>
          {createMutation.isError && (
            <Callout tone="red" title="تعذّر تقديم الطلب" icon={<AlertTriangle className="w-4 h-4" />} className="mt-2" data-testid="r12-submit-error">
              {messageOf(createMutation.error)}
            </Callout>
          )}
          <div className="flex justify-end mt-3">
            <Button data-testid="r12-submit" variant="primary" icon={<Send className="w-4 h-4" />} disabled={!canSubmit} onClick={submit}>
              تقديم الطلب للاعتماد
            </Button>
          </div>
        </Card>
      )}

      <Card
        title="طلبات استثناء التغطية" icon={<History className="w-4 h-4" />} dense
        actions={
          <Select
            data-testid="r12-status-filter"
            aria-label="تصفية حسب الحالة"
            value={statusFilter}
            onChange={(e) => { setStatusFilter(e.target.value as CoverageExceptionStatus | ''); setPage(1) }}
            className="w-40"
          >
            <option value="">كل الحالات</option>
            {COVERAGE_EXCEPTION_STATUSES.map((s) => <option key={s} value={s}>{COVERAGE_EXCEPTION_STATUS_LABEL_AR[s]}</option>)}
          </Select>
        }
        footer={listQuery.data && (
          <div className="flex items-center justify-between gap-3">
            <RowCount n={listQuery.data.total_row_count} label="طلب" />
            <Pager page={page} limit={limit} totalRowCount={listQuery.data.total_row_count} onPage={setPage} />
          </div>
        )}
      >
        {listQuery.isError ? (
          <Callout tone="red" icon={<AlertTriangle className="w-3.5 h-3.5" />} title="تعذّر تحميل الطلبات">
            {messageOf(listQuery.error)}
          </Callout>
        ) : (
          <DataTable
            data-testid="r12-list"
            cols={listCols}
            rows={[...(listQuery.data?.rows ?? [])]}
            rowKey={(r) => r.id}
            rowTestId="r12-row"
            onRowClick={(r) => setSelectedId(r.id)}
            selectedKey={selectedId}
            empty={listQuery.isPending ? 'جارٍ التحميل…' : 'لا توجد طلبات'}
          />
        )}
      </Card>

      {selected && (
        <CoverageDetail
          row={selected}
          actions={
            <>
              {canApprove && selected.status === 'pending' && (
                <>
                  <Button data-testid="r12-approve" variant="primary" icon={<CheckCircle2 className="w-4 h-4" />} disabled={selectedIsMine} onClick={() => openDialog('approve')}>اعتماد</Button>
                  <Button data-testid="r12-reject" variant="danger" icon={<XCircle className="w-4 h-4" />} disabled={selectedIsMine} onClick={() => openDialog('reject')}>رفض</Button>
                </>
              )}
              {canApprove && selected.status === 'approved' && (
                <Button data-testid="r12-revoke" variant="danger" icon={<Undo2 className="w-4 h-4" />} onClick={() => openDialog('revoke')}>سحب الاعتماد</Button>
              )}
              {selected.status === 'pending' && selectedIsMine && (
                <Button data-testid="r12-cancel" icon={<Ban className="w-4 h-4" />} onClick={() => openDialog('cancel')}>سحب الطلب</Button>
              )}
            </>
          }
          note={canApprove && selected.status === 'pending' && selectedIsMine
            ? 'لا يمكنك اعتماد أو رفض طلب قدّمته بنفسك — يعتمده شخص آخر.'
            : undefined}
        />
      )}

      <Modal
        data-testid={dialog ? `dialog-coverage-${dialog}` : undefined}
        open={dialog !== null}
        onClose={() => setDialog(null)}
        closeTestId="dialog-close"
        width="max-w-md"
        title={
          dialog === 'approve' ? 'اعتماد استثناء التغطية'
            : dialog === 'reject' ? 'رفض الطلب'
            : dialog === 'revoke' ? 'سحب اعتماد الاستثناء'
            : 'سحب الطلب'
        }
        footer={
          <>
            <Button data-testid={TESTIDS.dialog.cancel} variant="ghost" onClick={() => setDialog(null)}>تراجع</Button>
            <Button
              data-testid={TESTIDS.dialog.confirm}
              variant={dialog === 'approve' ? 'primary' : 'danger'}
              disabled={!dialogReady}
              onClick={confirmDialog}
            >
              {dialog === 'approve' ? 'اعتماد' : dialog === 'reject' ? 'رفض' : dialog === 'revoke' ? 'سحب الاعتماد' : 'سحب الطلب'}
            </Button>
          </>
        }
      >
        {dialog === 'approve' && (
          <>
            <p className="text-xs text-slate-700">بعد الاعتماد يتغيّر روستر الموظف في هذه الأيام فقط، ويُعاد احتساب حضورها. ثم يعود إلى دورته تلقائياً.</p>
            <Field label="ملاحظة" hint="اختيارية">
              <Textarea data-testid="r12-dialog-text" value={dialogText} onChange={(e) => setDialogText(e.target.value)} rows={2} />
            </Field>
          </>
        )}
        {dialog === 'reject' && (
          <Field label="سبب الرفض" required>
            <Textarea data-testid="r12-dialog-text" value={dialogText} onChange={(e) => setDialogText(e.target.value)} rows={2} />
          </Field>
        )}
        {dialog === 'revoke' && (
          <>
            <p className="text-xs text-slate-700">يعود روستر هذه الأيام كما كان قبل الاستثناء، ويُعاد احتساب حضورها.</p>
            <Field label="سبب السحب" required>
              <Textarea data-testid="r12-dialog-text" value={dialogText} onChange={(e) => setDialogText(e.target.value)} rows={2} />
            </Field>
          </>
        )}
        {dialog === 'cancel' && <p className="text-xs text-slate-700">سيُلغى الطلب ولن يُعرض للاعتماد.</p>}
        {actionError && <div className="text-[11px] text-red-600 font-semibold" data-testid="r12-dialog-error">{messageOf(actionError)}</div>}
      </Modal>
    </Page>
  )
}

// ── the detail of one request ───────────────────────────────────────────────────

function CoverageDetail({ row, actions, note }: { row: CoverageExceptionRow; actions: React.ReactNode; note?: string }) {
  const dayCols: Col<CoverageExceptionDayRow>[] = [
    {
      key: 'date', header: 'التاريخ',
      render: (d) => <span className="whitespace-nowrap"><Code className="font-bold">{fmtDate(d.date)}</Code> <span className="text-[10px] text-slate-500">{dayOfWeekAr(d.date)}</span></span>,
    },
    {
      key: 'before', header: 'قبل',
      render: (d) => (
        <span className="flex items-center gap-1.5 whitespace-nowrap">
          <Badge tone={d.baseline_day_kind === 'work' ? 'amber' : 'slate'}>{KIND_AR[d.baseline_day_kind]}</Badge>
          <span className="num">{fmtHours(hoursOf(d.baseline_seconds))} ساعة</span>{' '}
          {d.baseline_pattern_code && <Code className="text-slate-400">{d.baseline_pattern_code}</Code>}
        </span>
      ),
    },
    {
      key: 'after', header: 'بعد',
      render: (d) => (
        <span className="flex items-center gap-1.5 whitespace-nowrap">
          <Badge tone={d.day_kind === 'work' ? 'orange' : 'slate'}>{KIND_AR[d.day_kind]}</Badge>
          <span className="num font-bold">{fmtHours(hoursOf(d.seconds))} ساعة</span>{' '}
        </span>
      ),
    },
    { key: 'window', header: 'الدوام', render: (d) => <span className="num text-slate-600">{windowText(d.window)}</span> },
    {
      key: 'changed', header: 'تغيّر؟', align: 'center',
      render: (d) => d.baseline_day_kind !== d.day_kind || d.baseline_seconds !== d.seconds
        ? <Badge tone="orange">تغيّر</Badge>
        : <span className="text-slate-400 text-[10px]">كما هو</span>,
    },
  ]
  const difference = row.proposed_seconds - row.baseline_seconds
  return (
    <Card
      data-testid="r12-detail"
      title={`${row.person_name_ar ?? '—'} — ${fmtDate(row.from_date)} ← ${fmtDate(row.to_date)}`}
      icon={<CalendarClock className="w-4 h-4" />}
      actions={<Badge tone={STATUS_TONE[row.status]} data-testid="r12-detail-status">{COVERAGE_EXCEPTION_STATUS_LABEL_AR[row.status]}</Badge>}
      dense
    >
      <div className="p-2 space-y-3">
        <div className="grid grid-cols-2 md:grid-cols-4 gap-3">
          <Stat label="مجموع الساعات حسب الروستر" value={<Num value={hoursOf(row.baseline_seconds)} kind="hours" />} />
          <Stat label="مجموع الساعات بعد الاستثناء" value={<Num value={hoursOf(row.proposed_seconds)} kind="hours" bold />} />
          <Stat label="الفرق" value={<span className="num">{signedHours(difference)}</span>} />
          <Stat label="القسم" value={row.department_name_ar ?? '—'} />
          <Stat label="الزميل الغائب" value={row.absent_person_name_ar ?? '—'} />
          <Stat label="الشفت الذي تمت تغطيته" value={row.covered_shift_name_ar ?? '—'} />
          <Stat label="الموقع/المهمة" value={row.covered_position ?? '—'} />
        </div>
        <div className="text-xs text-slate-700"><span className="text-slate-500">السبب: </span><span data-testid="r12-detail-reason">{row.reason}</span></div>
        {row.status === 'invalidated' && row.invalidation_reason && (
          <Callout tone="amber" data-testid="r12-invalidation-reason">
            {row.invalidation_reason}
          </Callout>
        )}

        <DataTable data-testid="r12-detail-days" cols={dayCols} rows={[...row.days]} rowKey={(d) => d.date} rowTestId="r12-detail-day-row" dense />

        <ul className="text-[11px] text-slate-600 space-y-0.5">
          <li>قدّمه: <b>{row.requested_by_name ?? '—'}</b> <Code>{fmtDateTime(row.requested_at)}</Code></li>
          {row.decided_at && (
            <li>
              {row.status === 'rejected' ? 'رفضه' : row.status === 'cancelled' ? 'سحبه' : 'اعتمده'}: <b>{row.decided_by_name ?? '—'}</b> <Code>{fmtDateTime(row.decided_at)}</Code>
              {row.decision_note && <> — {row.decision_note}</>}
            </li>
          )}
          {row.revoked_at && (
            <li>سحب الاعتماد: <b>{row.revoked_by_name ?? '—'}</b> <Code>{fmtDateTime(row.revoked_at)}</Code>{row.revoke_reason && <> — {row.revoke_reason}</>}</li>
          )}
        </ul>

        {note && <p className="text-[11px] text-amber-700" data-testid="r12-self-note">{note}</p>}
        <div className="flex justify-end gap-2">{actions}</div>
      </div>
    </Card>
  )
}
