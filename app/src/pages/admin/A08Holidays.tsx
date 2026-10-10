import { useMemo, useState } from 'react'
import { TESTIDS } from '../../testids'
import { ulid } from 'ulid'
import { CalendarDays, AlertTriangle, CalendarRange, Plus, Archive, ArchiveRestore, CalendarPlus, Layers } from 'lucide-react'
import { Page, Control, ControlSelect, EmptyState } from '../../ui/Page'
import { Card, KpiCard, Callout } from '../../ui/Card'
import { DataTable, RowCount, type Col } from '../../ui/DataTable'
import { Pager } from '../../ui/Pager'
import { Num, Code } from '../../ui/Num'
import { Badge, RefTag } from '../../ui/Badge'
import { Button } from '../../ui/Button'
import { Field, Input } from '../../ui/Field'
import { Modal } from '../../ui/Modal'
import { fmtDate, dayOfWeekAr, DAYS_AR, MONTHS_AR, daysInMonth, isoDay } from '../../lib/format'
import { commercialContractLabel } from '../../lib/commercial-contract-label'
import { parseIntegerInput } from '../../lib/integer-input'
import { cn } from '../../lib/utils'
import {
  BILLING_TREATMENTS,
  useHolidayCalendars,
  useCreateHolidayCalendar,
  useHolidays,
  useCreateHoliday,
  useArchiveHoliday,
  useUnarchiveHoliday,
  useSetHolidayRecognition,
  useHolidayImpact,
  useHolidayDateImpact,
  useConfirmHolidays,
  useUnconfirmHolidays,
} from '../../api/rostering'
import type { BillingTreatment, HolidayImpact, HolidayRow } from '../../api/rostering'
import type { CommercialContractRow } from '../../api/org'
import type { ApiError } from '../../api/client'
import { useClients, useCommercialContractsOfClients } from '../../api/org'
import type { ScreenDef } from '../../nav/screens'
import { usePage } from '../../api/query-plumbing'
import { useSearchParams } from 'react-router-dom'
import { businessToday, shiftBusinessDate } from '../../lib/business-date'
import { rosterWriteErrorMessage } from '../roster/roster-write-messages'

/**
 * A-8 «تقويم العطل الرسمية» — wired to `app/src/api/rostering.ts` (P2-T12; phase-2 spec
 * §1.4, §2.6, §4, §5; BR-22, FR-FRI-11, case B7; gate.md §3.10).
 *
 * A holiday is DATA, one row per DAY — a six-day Eid block is six rows sharing a
 * `block_id`. The internal payroll effect is BINDING for every client; the per-client
 * BILLING recognition is a contract option and lives in this screen's matrix, keyed on
 * the CONTRACT (not the client — `client_holiday_recognition`'s key is
 * `(commercial_contract_id, holiday_id)`). A contract that never answered is a GAP,
 * reported through `warnings[]` and resolved through DD-8's shipped default — never
 * filled in silently. Removal is archival (INV-10): the row stays, marked «مؤرشفة».
 */

const TREATMENT_LABELS: Record<BillingTreatment, string> = {
  as_worked: 'تحتسب كيوم عمل',
  as_holiday: 'تحتسب كعطلة',
  not_billed: 'لا تفوتر',
}

/** Sunday-first weekday header of the year overview — indexed like `DAYS_AR` / `Date#getDay()`. */
const WEEKDAYS_SHORT = ['أحد', 'اثن', 'ثلا', 'أرب', 'خمي', 'جمع', 'سبت']

function addDays(iso: string, n: number): string {
  return shiftBusinessDate(iso, n)
}

type NewHolidayForm = { date: string; name: string; days: string }
const emptyHolidayForm: NewHolidayForm = { date: '', name: '', days: '1' }

/**
 * A BLOCK is the unit of confirmation: the rows sharing a `block_id`, or the single row
 * whose `block_id` is null. Any member id selects the whole block server-side, so the UI
 * keys its selection on this value and sends one representative id per block.
 */
const blockKeyOf = (holiday: HolidayRow): string => holiday.block_id ?? holiday.id

/**
 * The version of a contract chain live on a date — `[valid_from, valid_to)`, PD-39's
 * half-open convention. `undefined` when the date is outside every version: the client had
 * no contract that day and has nothing to recognise on it.
 */
function versionOn(versions: readonly CommercialContractRow[], date: string): CommercialContractRow | undefined {
  return versions.find((v) => v.valid_from <= date && (v.valid_to === null || date < v.valid_to))
}

/**
 * The first answer a cell records when the client has no `client_holiday_recognition` row
 * yet: ticking means «recognised», billed as a holiday — the treatment the operator can
 * change the moment the select appears. Nothing is written until the tick.
 */
const FIRST_ANSWER_TREATMENT: BillingTreatment = 'as_holiday'

/** `error.details` is `Record<string, unknown>` — narrow `paid_period_refs` before reading it. */
function paidPeriodRefs(error: ApiError): string[] {
  const value = error.details['paid_period_refs']
  return Array.isArray(value) ? value.filter((entry): entry is string => typeof entry === 'string') : []
}

/** The impact tier in words — each tier includes everything below it (contract `HolidayImpact`). */
function impactSentence(impact: HolidayImpact): React.ReactNode {
  switch (impact.tier) {
    case 'none':
      return 'لا أنماط أو تصنيفات أو رواتب متأثرة اليوم — يبقى ما سبق ذكره سارياً'
    case 'rosters':
      return (
        <>
          حوّلت أيام أنماط: <Num value={impact.affected_pattern_count} kind="int" /> نمط،{' '}
          <Num value={impact.affected_contract_count} kind="int" /> عقد
        </>
      )
    case 'calculations':
      return (
        <>
          تصنيف أيام محسوب: <Num value={impact.classified_day_count} kind="int" /> يوم — سيُعاد الحساب
        </>
      )
    case 'payroll_unpaid':
      return (
        <>
          رواتب غير مدفوعة متأثرة: <Num value={impact.unpaid_payslip_count} kind="int" /> قسيمة — سيُعاد
          الحساب
        </>
      )
    case 'payroll_paid':
      return (
        <>
          رواتب مدفوعة للأشهر <span className="num">{impact.paid_period_refs.join('، ')}</span>:{' '}
          <Num value={impact.paid_payslip_count} kind="int" /> قسيمة
        </>
      )
    default:
      return '—'
  }
}

type ImpactKind = 'unconfirm' | 'archive' | 'unarchive'

const IMPACT_TITLE: Record<ImpactKind, string> = {
  unconfirm: 'إلغاء تأكيد العطلة',
  archive: 'أرشفة العطلة',
  unarchive: 'إلغاء أرشفة العطلة',
}
const IMPACT_ACT: Record<ImpactKind, string> = {
  unconfirm: 'إلغاء التأكيد',
  archive: 'أرشفة',
  unarchive: 'إلغاء الأرشفة',
}
/**
 * What the act DOES, in the user's words, before the live counts — each line is a
 * behaviour the API enforces today, nothing intended (holiday.service.ts,
 * calendar-support.ts, holiday-impact.ts, migration 0200):
 *  - archive/unarchive flip `pattern_day.day_kind` between `public_holiday` and `work` on
 *    the date, over every LIVE pattern of the legal entity, `seconds` untouched (PD-66);
 *  - the same transaction re-runs classification for the contracts and months that have
 *    attendance (`drainRefreshQueue`); payslips are NOT touched — the next payroll run
 *    re-reads `day_classification`;
 *  - `payroll_paid` is the only lock (`HolidayInPaidPayroll`, 409) — the block for an
 *    archive, the date for an unarchive;
 *  - `client_holiday_recognition` rows are neither deleted nor cascaded;
 *  - there is no DELETE route, and `holiday_one_per_date` is not partial, so an archived
 *    date cannot be re-created in its calendar (409 `DatedRowStarted`);
 *  - the UI archives/restores the block's members one call at a time (`runArchive`).
 *  Unconfirm clears `confirmed_at`/`confirmed_by` and nothing else (`setConfirmation`).
 */
const IMPACT_MEANING: Record<ImpactKind, readonly string[]> = {
  unconfirm: [
    'تعود الكتلة إلى «غير مؤكدة» وتُشتق حالة تأكيد التقويم من جديد.',
    'لا يتغيّر شيء في أنماط العمل أو التصنيف أو الرواتب — التأكيد إقرار فقط، ويمكن إعادته لاحقاً.',
  ],
  archive: [
    'تُؤرشف أيام الكتلة يوماً بعد يوم، وتبقى العطلة في السجل بحالة «مؤرشفة» — لا حذف.',
    'على هذا التاريخ يعود كل يوم «عطلة رسمية» في أنماط العمل الفعّالة إلى يوم «عمل» بالساعات نفسها؛ أيام الراحة لا تتأثر.',
    'يُعاد تصنيف أيام العقود التي لها حضور في ذلك الشهر فوراً. قسائم الرواتب غير المدفوعة لا تتغيّر تلقائياً — تلتقط التغيير عند إعادة تشغيل الرواتب.',
    'تُرفض إن كان في الشهر رواتب مدفوعة.',
    'اعترافات العملاء ومعاملات الفوترة المسجّلة على هذه العطلة تبقى محفوظة كما هي.',
    'الطريقة الوحيدة للتراجع هي «إلغاء الأرشفة»؛ لا يمكن إنشاء عطلة أخرى على التاريخ نفسه في هذا التقويم.',
  ],
  unarchive: [
    'تعود أيام الكتلة يوماً بعد يوم إلى القائمة الفعّالة، بحالة التأكيد نفسها التي كانت عليها عند الأرشفة.',
    'على هذا التاريخ يتحوّل كل يوم «عمل» في أنماط العمل الفعّالة إلى «عطلة رسمية» بالساعات نفسها؛ أيام الراحة لا تتأثر.',
    'يُعاد تصنيف أيام العقود التي لها حضور في ذلك الشهر فوراً. قسائم الرواتب غير المدفوعة لا تتغيّر تلقائياً — تلتقط التغيير عند إعادة تشغيل الرواتب.',
    'تُرفض إن كان في الشهر رواتب مدفوعة — تماماً كإنشاء عطلة جديدة.',
  ],
}

/**
 * The one impact warning A-8 shows before a destructive act (unconfirm, archive, or the
 * archive's way back — restoring re-converts the date's pattern days, so it is warned and
 * locked exactly like a create). It
 * fetches `GET /holidays/{id}/impact` for the WHOLE block and refuses to proceed while the
 * block is `locked` behind PAID payroll — after payment the path is فروقات / a reopen,
 * never a rewrite of the calendar the money was computed from.
 */
function HolidayImpactDialog({
  open, row, kind, onClose, onConfirm, pending,
}: {
  open: boolean
  row: HolidayRow | null
  kind: ImpactKind
  onClose: () => void
  onConfirm: (row: HolidayRow) => void
  pending: boolean
}) {
  const impact = useHolidayImpact(open ? row?.id : undefined)
  const locked = impact.data?.locked ?? false
  const loading = open && row !== null && impact.isPending
  return (
    <Modal
      data-testid={TESTIDS.a8.impactDialog}
      open={open}
      onClose={onClose}
      title={IMPACT_TITLE[kind]}
      icon={<AlertTriangle className="w-4 h-4" />}
      footer={
        <>
          <Button data-testid={TESTIDS.dialog.cancel} variant="ghost" onClick={onClose}>إلغاء</Button>
          <Button
            data-testid={TESTIDS.dialog.confirm}
            variant="danger"
            disabled={locked || loading || impact.isError || !row || pending}
            onClick={() => { if (row) onConfirm(row) }}
          >
            {IMPACT_ACT[kind]}
          </Button>
        </>
      }
    >
      <div className="mb-2 text-[11px] text-slate-700">
        <div className="font-medium text-slate-900">ماذا يحدث عند {IMPACT_ACT[kind]}؟</div>
        <ul className="mt-1 list-disc pr-4 space-y-0.5">
          {IMPACT_MEANING[kind].map((line) => <li key={line}>{line}</li>)}
        </ul>
      </div>
      {impact.isError ? (
        <Callout tone="red" icon={<AlertTriangle className="w-3.5 h-3.5" />} title="تعذّر حساب الأثر">
          {impact.error.messageAr || impact.error.messageEn}
        </Callout>
      ) : loading || !impact.data ? (
        <div className="text-[11px] text-slate-500">جارٍ حساب الأثر…</div>
      ) : locked ? (
        <Callout tone="red" icon={<AlertTriangle className="w-3.5 h-3.5" />} title="مقفلة برواتب مدفوعة">
          <div>بعد الدفع المسار هو الفروقات أو إعادة فتح الفترة، لا تعديل التقويم مباشرة.</div>
          <div className="mt-1">{impactSentence(impact.data)}</div>
        </Callout>
      ) : (
        <Callout
          tone={impact.data.tier === 'none' ? 'slate' : 'amber'}
          icon={<AlertTriangle className="w-3.5 h-3.5" />}
          title="تنبيه أثر"
        >
          {impactSentence(impact.data)}
        </Callout>
      )}
    </Modal>
  )
}

export default function Screen({ screen }: { screen: ScreenDef }) {
  const [searchParams, setSearchParams] = useSearchParams()
  const [archiveFilter, setArchiveFilter] = useState<'active' | 'archived' | 'all'>(() => {
    const value = searchParams.get('archived')
    return value === 'archived' || value === 'all' ? value : 'active'
  })
  const { page, limit, setPage, resetPage } = usePage()

  const calendarsQuery = useHolidayCalendars()
  const calendars = calendarsQuery.data?.rows ?? []
  const yearOptions = useMemo(
    () => [...new Set(calendars.map((c) => c.year))].sort((a, b) => b - a),
    [calendars],
  )
  // Opens on the current BUSINESS year (Asia/Amman, Q-14) when the server has a calendar
  // for it, else on the newest calendar it has — never on a hard-coded year. A year the
  // user picks (or just created) wins over both.
  const [chosenYear, setYear] = useState<number | null>(null)
  const businessYear = Number(businessToday().slice(0, 4))
  const year = chosenYear ?? (yearOptions.includes(businessYear) ? businessYear : (yearOptions[0] ?? businessYear))
  const calendar = calendars.find((c) => c.year === year)
  const newYear = calendars.length ? Math.max(...calendars.map((c) => c.year)) + 1 : year + 1

  // The opening year is only known once the calendar list is in — asking before that would
  // fetch a year the server may not have and flash its empty state.
  const calendarsLoaded = calendarsQuery.data !== undefined
  const holidaysQuery = useHolidays({ year, page, limit }, { enabled: calendarsLoaded })
  const calendarProjectionQuery = useHolidays({ year, calendarId: '__calendar_projection__' }, { enabled: calendarsLoaded })
  const pageRows = holidaysQuery.data?.rows ?? []
  const projectionRows = calendarProjectionQuery.data?.rows ?? []
  const warnings = holidaysQuery.data?.warnings ?? []
  const liveRows = useMemo(() => projectionRows.filter((h) => h.archived_at === null), [projectionRows])
  // The strict holiday list schema has no archive filter. Keep the archive selector as
  // a UI projection while the paged read still owns `page`/`limit` on the wire.
  const rows = useMemo(
    () => pageRows.filter((holiday) => archiveFilter === 'all' || (archiveFilter === 'active' ? holiday.archived_at === null : holiday.archived_at !== null)),
    [archiveFilter, pageRows],
  )
  const filteredTotalRowCount = archiveFilter === 'all'
    ? holidaysQuery.data?.total_row_count ?? 0
    : projectionRows.filter((holiday) => archiveFilter === 'active' ? holiday.archived_at === null : holiday.archived_at !== null).length
  const holidayTotals = holidaysQuery.data?.totals as {
    active_count: number
    warning_pair_count: number
    affected_pattern_count: number
  } | undefined
  const warnedPairs = useMemo(
    () => new Set(warnings.map((w) => `${w.holiday_id}|${w.commercial_contract_id}`)),
    [warnings],
  )

  const clientsQuery = useClients({ page: 1, limit: 500 })
  const clients = clientsQuery.data?.rows ?? []
  const clientIds = useMemo(() => clients.map((c) => c.id), [clients])
  const { byId: contractsById } = useCommercialContractsOfClients(clientIds)
  const contracts = useMemo(() => [...contractsById.values()], [contractsById])
  const clientOfContract = (clientId: string) => clients.find((c) => c.id === clientId)
  // ONE column per contract series, not per version ROW. Parallel contracts for a client
  // remain separate columns, while each series keeps its own renewal history.
  // Recognition is keyed on the ROW (`client_holiday_recognition.commercial_contract_id`),
  // so each cell resolves to the version live on the HOLIDAY'S date and reads/writes that.
  const contractChains = useMemo(() => {
    const byKey = new Map<string, CommercialContractRow[]>()
    for (const contract of contracts) {
      const key = contract.series_id
      const held = byKey.get(key)
      if (held) held.push(contract)
      else byKey.set(key, [contract])
    }
    return [...byKey.entries()].map(([key, versions]) => ({
      key,
      versions: versions.toSorted((a, b) => a.valid_from.localeCompare(b.valid_from)),
    }))
  }, [contracts])

  const createCalendar = useCreateHolidayCalendar()
  const createHoliday = useCreateHoliday()
  const archiveHoliday = useArchiveHoliday()
  const unarchiveHoliday = useUnarchiveHoliday()
  const setRecognition = useSetHolidayRecognition()
  const confirmHolidays = useConfirmHolidays()
  const unconfirmHolidays = useUnconfirmHolidays()

  const holidayByDate = useMemo(() => {
    const map = new Map<string, HolidayRow>()
    for (const h of liveRows) map.set(h.date, h)
    return map
  }, [liveRows])

  const totalDays = calendar?.holiday_count ?? 0

  const contractRates = contractChains.map(({ versions }) => {
    const contract = versions.at(-1) ?? versions[0]!
    const client = clientOfContract(contract.client_id)
    const answered = liveRows.filter((h) => {
      const version = versionOn(versions, h.date)
      return version !== undefined && h.recognitions.some((r) => r.commercial_contract_id === version.id && r.recognised)
    }).length
    const pct = liveRows.length ? Math.round((answered / liveRows.length) * 100) : 0
    return { contract, client, answered, pct }
  })
  const activeCount = holidayTotals?.active_count ?? 0
  const warningPairCount = holidayTotals?.warning_pair_count ?? 0
  const affectedTotal = holidayTotals?.affected_pattern_count ?? 0

  // ── dialogs ──────────────────────────────────────────────────────────────
  const [newCalendarOpen, setNewCalendarOpen] = useState(false)
  const [newCalendarYear, setNewCalendarYear] = useState('')

  const [newHolidayOpen, setNewHolidayOpen] = useState(false)
  const [holidayForm, setHolidayForm] = useState<NewHolidayForm>(emptyHolidayForm)

  // The block the form WOULD create, asked of the server as it is typed: a date inside a
  // month somebody was already paid for is refused here, for all N days at once, before
  // the first `POST /holidays` is refused with `HolidayInPaidPayroll`.
  const newHolidayDates = useMemo(() => {
    if (!newHolidayOpen || !/^\d{4}-\d{2}-\d{2}$/.test(holidayForm.date)) return []
    const length = Math.min(31, Math.max(1, parseIntegerInput(holidayForm.days) || 1))
    return Array.from({ length }, (_, i) => addDays(holidayForm.date, i))
  }, [newHolidayOpen, holidayForm.date, holidayForm.days])
  const newHolidayImpact = useHolidayDateImpact(newHolidayOpen ? calendar?.id : undefined, newHolidayDates)
  const newHolidayLocked = newHolidayImpact.data?.locked ?? false
  const createHolidayErrorRefs =
    createHoliday.error?.code === 'HolidayInPaidPayroll' ? paidPeriodRefs(createHoliday.error) : []

  // Selection is by BLOCK KEY, not by row: ticking one day of a six-day block ticks the
  // whole block, and the bulk action sends one id per block (the server expands it).
  const [selected, setSelected] = useState<Set<string>>(new Set())
  const [impactTarget, setImpactTarget] = useState<{ row: HolidayRow; kind: ImpactKind } | null>(null)

  function clearSelection() {
    setSelected(new Set())
  }

  /** A year change is a different calendar — the selected blocks no longer exist on screen. */
  function changeYear(value: number) {
    setYear(value)
    clearSelection()
    resetPage()
  }

  function toggleBlock(holiday: HolidayRow) {
    const key = blockKeyOf(holiday)
    setSelected((previous) => {
      const next = new Set(previous)
      if (next.has(key)) next.delete(key)
      else next.add(key)
      return next
    })
  }

  const visibleBlockKeys = useMemo(
    () => [...new Set(rows.filter((h) => h.archived_at === null).map(blockKeyOf))],
    [rows],
  )
  const allVisibleSelected = visibleBlockKeys.length > 0 && visibleBlockKeys.every((key) => selected.has(key))

  function toggleAllVisible() {
    setSelected((previous) => {
      const next = new Set(previous)
      if (allVisibleSelected) visibleBlockKeys.forEach((key) => next.delete(key))
      else visibleBlockKeys.forEach((key) => next.add(key))
      return next
    })
  }

  /**
   * One id per selected block, in the projection's own (date) order — the projection is the
   * whole year, so a block whose other members sit on another page still contributes its
   * first ACTIVE row. Confirmed/already-target blocks send the same id the server skips.
   */
  const selectedRepresentativeIds = useMemo(() => {
    const ids: string[] = []
    const seen = new Set<string>()
    for (const holiday of projectionRows) {
      if (holiday.archived_at !== null) continue
      const key = blockKeyOf(holiday)
      if (!selected.has(key) || seen.has(key)) continue
      seen.add(key)
      ids.push(holiday.id)
    }
    return ids
  }, [projectionRows, selected])

  function openImpact(row: HolidayRow, kind: ImpactKind) {
    setImpactTarget({ row, kind })
  }

  function confirmBlock(holiday: HolidayRow) {
    confirmHolidays.mutate({ holiday_ids: [holiday.id] })
  }

  function confirmSelected() {
    if (selectedRepresentativeIds.length === 0) return
    confirmHolidays.mutate(
      { holiday_ids: selectedRepresentativeIds },
      { onSuccess: () => clearSelection() },
    )
  }

  function runUnconfirm(holiday: HolidayRow) {
    unconfirmHolidays.mutate(
      { holiday_ids: [holiday.id] },
      { onSuccess: () => setImpactTarget(null) },
    )
  }

  /** Archival acts on the whole BLOCK: every non-archived member, sequentially, stop on first error. */
  async function runArchive(holiday: HolidayRow) {
    const key = blockKeyOf(holiday)
    const members = projectionRows
      .filter((candidate) => blockKeyOf(candidate) === key && candidate.archived_at === null)
      .map((candidate) => candidate.id)
    try {
      for (const id of members.length > 0 ? members : [holiday.id]) {
        // eslint-disable-next-line no-await-in-loop
        await archiveHoliday.mutateAsync(id)
      }
      setImpactTarget(null)
    } catch {
      // the failing mutation's own .error is rendered below the list
    }
  }

  /** The way back, block-wide: every ARCHIVED member, sequentially, stop on first error. */
  async function runUnarchive(holiday: HolidayRow) {
    const key = blockKeyOf(holiday)
    const members = projectionRows
      .filter((candidate) => blockKeyOf(candidate) === key && candidate.archived_at !== null)
      .map((candidate) => candidate.id)
    try {
      for (const id of members.length > 0 ? members : [holiday.id]) {
        // eslint-disable-next-line no-await-in-loop
        await unarchiveHoliday.mutateAsync(id)
      }
      setImpactTarget(null)
    } catch {
      // the failing mutation's own .error is rendered below the list
    }
  }

  function runImpactConfirm(holiday: HolidayRow) {
    if (impactTarget?.kind === 'archive') void runArchive(holiday)
    else if (impactTarget?.kind === 'unarchive') void runUnarchive(holiday)
    else runUnconfirm(holiday)
  }

  const confirmationError = confirmHolidays.error ?? unconfirmHolidays.error ?? null
  const confirmationErrorRefs =
    confirmationError?.code === 'HolidayInPaidPayroll' ? paidPeriodRefs(confirmationError) : []

  function openNewCalendar() {
    setNewCalendarYear(String(newYear))
    setNewCalendarOpen(true)
  }

  function submitNewCalendar() {
    const parsedYear = parseIntegerInput(newCalendarYear)
    if (!Number.isFinite(parsedYear)) return
    createCalendar.mutate(
      { year: parsedYear },
      { onSuccess: (created) => { changeYear(created.year); setNewCalendarOpen(false) } },
    )
  }

  function openNewHoliday() {
    setHolidayForm(emptyHolidayForm)
    setNewHolidayOpen(true)
  }

  async function submitNewHoliday() {
    if (!calendar || !holidayForm.date || !holidayForm.name.trim() || newHolidayLocked) return
    const length = Math.max(1, parseIntegerInput(holidayForm.days) || 1)
    const blockId = length > 1 ? ulid() : null
    try {
      for (let i = 0; i < length; i += 1) {
        // eslint-disable-next-line no-await-in-loop
        await createHoliday.mutateAsync({
          calendar_id: calendar.id,
          date: addDays(holidayForm.date, i),
          name_ar: holidayForm.name.trim(),
          block_id: blockId,
          length_days: length,
          day_index: i + 1,
        })
      }
      setNewHolidayOpen(false)
    } catch {
      // the failing mutation's own .error is rendered below the form
    }
  }

  function toggleRecognition(
    holiday: HolidayRow,
    contractId: string,
    entry: HolidayRow['recognitions'][number] | undefined,
  ) {
    setRecognition.mutate({
      id: holiday.id,
      body: {
        recognitions: [
          {
            commercial_contract_id: contractId,
            recognised: !(entry?.recognised ?? false),
            billing_treatment: entry?.billing_treatment ?? FIRST_ANSWER_TREATMENT,
          },
        ],
      },
    })
  }

  function changeTreatment(
    holiday: HolidayRow,
    contractId: string,
    entry: HolidayRow['recognitions'][number],
    treatment: BillingTreatment,
  ) {
    setRecognition.mutate({
      id: holiday.id,
      body: {
        recognitions: [{ commercial_contract_id: contractId, recognised: entry.recognised, billing_treatment: treatment }],
      },
    })
  }

  // ── columns ──────────────────────────────────────────────────────────────

  const listCols: Col<HolidayRow>[] = [
    {
      key: 'select',
      header: (
        <input
          data-testid={TESTIDS.a8.selectAll}
          type="checkbox"
          aria-label="تحديد كل الكتل الظاهرة"
          checked={allVisibleSelected}
          onChange={toggleAllVisible}
          className="w-3.5 h-3.5 rounded border-slate-300 text-blue-600 focus:ring-1 focus:ring-blue-500 cursor-pointer"
        />
      ),
      width: '32px',
      align: 'center',
      render: (h) => (
        <input
          data-testid={TESTIDS.a8.selection}
          type="checkbox"
          aria-label={`تحديد ${h.name_ar}`}
          checked={selected.has(blockKeyOf(h))}
          disabled={h.archived_at !== null}
          onChange={() => toggleBlock(h)}
          className="w-3.5 h-3.5 rounded border-slate-300 text-blue-600 focus:ring-1 focus:ring-blue-500 cursor-pointer disabled:opacity-40"
        />
      ),
    },
    { key: 'date', header: 'التاريخ', width: '96px', render: (h) => <span className="num font-bold">{fmtDate(h.date)}</span> },
    { key: 'dow', header: 'اليوم', width: '64px', render: (h) => dayOfWeekAr(h.date) },
    {
      key: 'name', header: 'الاسم',
      render: (h) => (
        <div>
          <div className="font-bold text-slate-800">{h.name_ar}</div>
          {h.block_id && (
            <div className="text-[10px] text-slate-400">
              اليوم <span className="num">{h.day_index}</span> من <span className="num">{h.length_days}</span> · {fmtDate(h.date)}
            </div>
          )}
        </div>
      ),
    },
    {
      key: 'affected', header: 'أنماط متأثرة', numeric: true, width: '90px',
      render: (h) => <Num value={h.affected_pattern_count} kind="int" bold />,
    },
    {
      key: 'flags', header: 'الحالة', width: '170px',
      render: (h) => (
        <div className="space-y-0.5">
          <div className="flex flex-wrap gap-1">
            {h.confirmed_at
              ? <Badge tone="emerald">مؤكدة</Badge>
              : <Badge tone="amber">غير مؤكدة</Badge>}
            {h.archived_at && <Badge tone="slate">مؤرشفة</Badge>}
          </div>
          {h.confirmed_at && (
            <div className="text-[10px] text-slate-400">
              أكّدها {h.confirmed_by_display_name ?? h.confirmed_by ?? '—'} ·{' '}
              <span className="num">{fmtDate(h.confirmed_at)}</span>
            </div>
          )}
        </div>
      ),
    },
    {
      key: 'act', header: '', width: '190px', align: 'center',
      render: (h) =>
        h.archived_at ? (
          <Button data-testid={TESTIDS.a8.unarchive} variant="ghost" icon={<ArchiveRestore className="w-3 h-3" />} onClick={() => openImpact(h, 'unarchive')}>
            إلغاء الأرشفة
          </Button>
        ) : (
          <div className="flex items-center justify-center gap-1">
            {h.confirmed_at ? (
              <Button data-testid={TESTIDS.a8.unconfirm} variant="ghost" onClick={() => openImpact(h, 'unconfirm')}>
                إلغاء التأكيد
              </Button>
            ) : (
              <Button data-testid={TESTIDS.a8.confirmBlock} variant="ghost" onClick={() => confirmBlock(h)}>
                تأكيد العطلة
              </Button>
            )}
            <Button data-testid={TESTIDS.a8.archive} variant="ghost" icon={<Archive className="w-3 h-3" />} onClick={() => openImpact(h, 'archive')}>
              أرشفة
            </Button>
          </div>
        ),
    },
  ]

  const matrixCols: Col<HolidayRow>[] = [
    {
      key: 'name', header: 'العطلة', sticky: true, width: '190px',
      render: (h) => (
        <div>
          <div className="font-bold text-slate-800">
            {h.name_ar}
          </div>
          <div className="text-[10px] text-slate-400 num">{fmtDate(h.date)}</div>
        </div>
      ),
    },
    ...contractChains.map(({ key, versions }): Col<HolidayRow> => {
      const latest = versions.at(-1) ?? versions[0]!
      const client = clientOfContract(latest.client_id)
      return {
        key,
        header: (
          <div className="flex flex-col items-center gap-0.5">
            <span className="font-bold text-slate-700">{client?.name_ar ?? 'عقد تجاري'}</span>
            <span className="text-[10px] text-slate-500">{commercialContractLabel(latest, client?.name_ar ?? 'عقد تجاري', contracts.filter((candidate) => candidate.client_id === latest.client_id))}</span>
            {versions.length > 1 && (
              <span className="text-[9px] text-slate-400"><Num value={versions.length} kind="int" /> إصدارات</span>
            )}
          </div>
        ),
        align: 'center',
        render: (h) => {
          const version = versionOn(versions, h.date)
          if (!version) {
            // The client had no contract on this day — nothing to recognise, nothing to bill.
            return <span className="text-slate-300" title="خارج مدة العقد">—</span>
          }
          const entry = h.recognitions.find((r) => r.commercial_contract_id === version.id)
          const warned = !entry && warnedPairs.has(`${h.id}|${version.id}`)
          const recognised = entry?.recognised ?? false
          return (
            <div className="flex flex-col items-center gap-1">
              {/* Every cell inside the contract's dates has a box, answered or not — the
                  matrix is where the FIRST answer is recorded, not only where an existing
                  one is flipped. A cell with no row is unticked and says so; ticking it
                  writes the first row (DD-8's direction, billed as a holiday). */}
              <input
                data-testid={TESTIDS.a8.recognition}
                type="checkbox"
                checked={recognised}
                onChange={() => toggleRecognition(h, version.id, entry)}
                className={cn(
                  'w-3.5 h-3.5 rounded text-blue-600 focus:ring-1 focus:ring-blue-500 cursor-pointer',
                  entry ? 'border-slate-300' : 'border-amber-400 border-dashed',
                )}
                aria-label={`${client?.name_ar ?? '—'} — ${fmtDate(h.date)}`}
                title={`${client?.name_ar ?? '—'} — ${entry ? (recognised ? 'معترف' : 'غير معترف') : 'لم يُجب العميل بعد'}`}
              />
              {/* `billing_treatment` is HOW a recognised holiday is billed; a day the client
                  does not recognise is an ordinary day for that client and has nothing to
                  choose. The stored value stays (the column is NOT NULL) and comes back the
                  moment the box is ticked again. */}
              {entry && recognised && (
                <select
                  data-testid={TESTIDS.a8.treatment}
                  value={entry.billing_treatment}
                  aria-label={`المعاملة الفوترية — ${client?.name_ar ?? '—'}`}
                  onChange={(e) => changeTreatment(h, version.id, entry, e.target.value as BillingTreatment)}
                  className="text-[9px] border border-slate-200 rounded px-0.5 py-0.5 bg-white cursor-pointer"
                >
                  {BILLING_TREATMENTS.map((t) => (
                    <option key={t} value={t}>{TREATMENT_LABELS[t]}</option>
                  ))}
                </select>
              )}
              {entry && !recognised && <span className="text-[9px] text-slate-400">غير معترف</span>}
              {/* The gap is REPORTED where the server reported it (a contract with staff on
                  this date and no answer), never inferred from an unticked box. */}
              {warned && <Badge tone="amber">غير محدد</Badge>}
            </div>
          )
        },
      }
    }),
  ]

  return (
    <Page
      screen={screen}
      icon={<CalendarDays className="w-4 h-4" />}
      scroll
      actions={
        <>
          <Button data-testid={TESTIDS.a8.addCalendar} variant="secondary" icon={<CalendarPlus className="w-3.5 h-3.5" />} onClick={openNewCalendar}>
            تقويم سنة جديدة
          </Button>
          <Button data-testid={TESTIDS.a8.addHoliday} variant="primary" icon={<Plus className="w-3.5 h-3.5" />} onClick={openNewHoliday} disabled={!calendar}>
            عطلة جديدة
          </Button>
        </>
      }
      toolbar={
        <>
          <Control label="السنة">
            <ControlSelect data-testid={TESTIDS.a8.year} value={year} onChange={(e) => changeYear(Number(e.target.value))}>
              {yearOptions.map((y) => <option key={y} value={y}>{y}</option>)}
            </ControlSelect>
          </Control>
          <Control label="حالة الأرشفة">
            <ControlSelect
              data-testid={TESTIDS.a8.archiveFilter}
              value={archiveFilter}
              onChange={(e) => {
                const value = e.target.value as 'active' | 'archived' | 'all'
                setArchiveFilter(value)
                resetPage()
                setSearchParams((previous) => {
                  const next = new URLSearchParams(previous)
                  next.set('archived', value)
                  return next
                })
              }}
            >
              <option value="active">النشطة</option>
              <option value="archived">المؤرشفة</option>
              <option value="all">الكل</option>
            </ControlSelect>
          </Control>
          {calendar && (
            <span className="flex items-center gap-1.5">
              {calendar.confirmation_status === 'confirmed' ? (
                <Badge tone="emerald" dot>تقويم مؤكد</Badge>
              ) : calendar.confirmation_status === 'partial' ? (
                <Badge tone="amber" dot>تقويم مؤكد جزئياً</Badge>
              ) : (
                <Badge tone="amber" dot>تقويم غير مؤكد</Badge>
              )}
              <span className="text-[10px] text-slate-500">
                <Num value={calendar.confirmed_block_count} kind="int" />/<Num value={calendar.block_count} kind="int" /> كتلة
              </span>
            </span>
          )}
          {holidaysQuery.isFetching && <span className="text-[10px] text-slate-400">جارٍ التحميل…</span>}
        </>
      }
    >
      {holidaysQuery.isError ? (
        <Callout tone="red" icon={<AlertTriangle className="w-3.5 h-3.5" />} title="تعذّر تحميل تقويم العطل">
          {holidaysQuery.error.messageAr || holidaysQuery.error.messageEn}
        </Callout>
      ) : rows.length === 0 ? (
        <Card className="flex-1 flex">
          <EmptyState
            icon={<CalendarRange className="w-5 h-5" />}
            title={<span>لا توجد بيانات عطل رسمية لعام <Num value={year} kind="int" /></span>}
            hint={holidaysQuery.isPending ? 'جارٍ التحميل…' : 'لم يُدخَل أي عطلة لهذه السنة بعد — أضف تقويماً أو عطلة من الأعلى.'}
          />
        </Card>
      ) : (
        <>
          <div className="grid grid-cols-4 gap-3 shrink-0">
            <KpiCard label="أيام العطل الرسمية" value={<Num value={activeCount} kind="int" />} icon={<CalendarDays className="w-4 h-4" />} tone="blue" context={<span>سنة <Num value={year} kind="int" /></span>} />
            <KpiCard label="إجمالي أيام العطل" value={<Num value={totalDays} kind="int" />} icon={<CalendarRange className="w-4 h-4" />} tone="amber" context={<span><Num value={calendar?.confirmed_block_count ?? 0} kind="int" />/<Num value={calendar?.block_count ?? 0} kind="int" /> كتلة مؤكدة · محسوبة من الخادم، تستثني المؤرشف</span>} />
            <KpiCard label="فجوات اعتراف غير محسومة" value={<Num value={warningPairCount} kind="int" tone={warningPairCount ? 'bad' : 'good'} />} icon={<AlertTriangle className="w-4 h-4" />} tone={warningPairCount ? 'amber' : 'slate'} context={<span>تُحسم افتراضياً حسب <RefTag>DD-8</RefTag></span>} />
            <KpiCard label="إجمالي الأنماط المتأثرة" value={<Num value={affectedTotal} kind="int" />} icon={<Layers className="w-4 h-4" />} tone="purple" context="عبر أيام العطل الحيّة" />
          </div>

          <Card title="نظرة عامة — التقويم السنوي" refId="BR-22" dense bodyClass="p-3">
            <div className="grid grid-cols-2 md:grid-cols-4 gap-2">
              {Array.from({ length: 12 }, (_, i) => i + 1).map((m) => {
                const dim = daysInMonth(year, m)
                return (
                  <div key={m} className="border border-slate-200 rounded p-2 bg-slate-50/40">
                    <div className="text-[11px] font-bold text-slate-700 mb-1.5 flex items-center gap-1.5">
                      <span className="num text-[10px] font-bold text-slate-700 bg-slate-200 rounded px-1 leading-4">{String(m).padStart(2, '0')}</span>
                      <span>{MONTHS_AR[m - 1]}</span>
                    </div>
                    {/* PRD §6.0(3): day axis stays LTR — day 1 leftmost — even on this RTL page.
                        Seven columns, Sunday first (Jordan's week), so each month reads as a
                        calendar: a weekday header, then day 1 offset into its own weekday column. */}
                    <div dir="ltr" className="grid grid-cols-7 gap-1 w-full">
                      {WEEKDAYS_SHORT.map((label, i) => (
                        <div key={`w${i}`} title={DAYS_AR[i]} className={cn('h-4 flex items-center justify-center text-[9px] font-bold', i === 5 ? 'text-rose-500' : 'text-slate-500')}>
                          {label}
                        </div>
                      ))}
                      {Array.from({ length: new Date(isoDay(year, m, 1) + 'T00:00:00').getDay() }, (_, i) => (
                        <div key={`pad${i}`} className="h-6" />
                      ))}
                      {Array.from({ length: dim }, (_, i) => i + 1).map((d) => {
                        const date = isoDay(year, m, d)
                        const h = holidayByDate.get(date)
                        if (!h) {
                          return (
                            <div key={d} title={fmtDate(date)} className="h-6 flex items-center justify-center rounded text-[9px] num bg-white text-slate-400 border border-slate-100">
                              {d}
                            </div>
                          )
                        }
                        return (
                          <div
                            key={d}
                            tabIndex={0}
                            aria-label={`${h.name_ar} — ${fmtDate(date)}`}
                            data-testid={TESTIDS.a8.publicHolidayDay(date)}
                            data-row-key={date}
                            className="group relative h-6 flex items-center justify-center rounded text-[9px] num bg-amber-300 text-amber-900 font-bold ring-1 ring-amber-500 cursor-default focus:outline-none focus-visible:ring-2 focus-visible:ring-amber-600"
                          >
                            {d}
                            {/* Hover/focus tooltip — the native `title` is too slow and never shows on touch. */}
                            <div
                              role="tooltip"
                              dir="rtl"
                              className="pointer-events-none invisible opacity-0 group-hover:visible group-hover:opacity-100 group-focus-visible:visible group-focus-visible:opacity-100 transition-opacity absolute bottom-full left-1/2 -translate-x-1/2 mb-1.5 z-20 w-max max-w-[220px] rounded bg-slate-800 text-white text-[10px] leading-snug px-2 py-1.5 shadow-lg text-right"
                            >
                              <div className="font-bold text-[11px]">{h.name_ar}</div>
                              <div className="text-slate-300">
                                <span className="num">{fmtDate(date)}</span> · {dayOfWeekAr(date)}
                              </div>
                              {h.block_id && (
                                <div className="text-slate-300">
                                  اليوم <span className="num">{h.day_index}</span> من <span className="num">{h.length_days}</span>
                                </div>
                              )}
                              <div className="text-slate-300">
                                أنماط متأثرة: <span className="num">{h.affected_pattern_count}</span>
                              </div>
                              <span className="absolute top-full left-1/2 -translate-x-1/2 border-4 border-transparent border-t-slate-800" />
                            </div>
                          </div>
                        )
                      })}
                    </div>
                  </div>
                )
              })}
            </div>
          </Card>

          <Card
            title="قائمة العطل الرسمية"
            refId="FR-FRI-11"
            dense
            actions={
              <>
                <Button
                  data-testid={TESTIDS.a8.selectedConfirm}
                  variant="primary"
                  onClick={confirmSelected}
                  disabled={selected.size === 0 || confirmHolidays.isPending}
                >
                  تأكيد المحدد ({selected.size})
                </Button>
                <Button data-testid={TESTIDS.a8.clearSelection} variant="secondary" onClick={clearSelection} disabled={selected.size === 0}>
                  إلغاء التحديد
                </Button>
              </>
            }
            footer={
              <div className="flex items-center justify-between gap-2">
              <RowCount n={filteredTotalRowCount} label="عطلة" />
                <Pager
                  data-testid={TESTIDS.a8.pager}
                  page={page}
                  limit={limit}
                  totalRowCount={filteredTotalRowCount}
                  onPage={setPage}
                />
              </div>
            }
          >
            <DataTable rowTestId={TESTIDS.a8.row} cellTestId={TESTIDS.a8.cell}
              cols={listCols}
              rows={rows}
              rowKey={(h) => h.id}
              totals={holidaysQuery.data?.totals}
              totalRowCount={filteredTotalRowCount}
              footer
              countLabel="عطلة"
            />
          </Card>

          {archiveHoliday.isError && (
            <Callout tone="red" icon={<AlertTriangle className="w-3.5 h-3.5" />} title="تعذّرت الأرشفة" className="shrink-0">
              {rosterWriteErrorMessage(archiveHoliday.error, 'تعذّرت الأرشفة')}
            </Callout>
          )}
          {unarchiveHoliday.isError && (
            <Callout tone="red" icon={<AlertTriangle className="w-3.5 h-3.5" />} title="تعذّر إلغاء الأرشفة" className="shrink-0">
              {rosterWriteErrorMessage(unarchiveHoliday.error, 'تعذّر إلغاء الأرشفة')}
              {unarchiveHoliday.error.code === 'HolidayInPaidPayroll' && paidPeriodRefs(unarchiveHoliday.error).length > 0 && (
                <span> — الأشهر: <span className="num">{paidPeriodRefs(unarchiveHoliday.error).join('، ')}</span></span>
              )}
            </Callout>
          )}

          {confirmationError && (
            <Callout tone="red" icon={<AlertTriangle className="w-3.5 h-3.5" />} title="تعذّر تغيير التأكيد" className="shrink-0">
              {rosterWriteErrorMessage(confirmationError, 'تعذّر تغيير التأكيد')}
              {confirmationErrorRefs.length > 0 && (
                <span> — الأشهر: <span className="num">{confirmationErrorRefs.join('، ')}</span></span>
              )}
            </Callout>
          )}

          <Card
            title="مصفوفة الاعتراف بالعطلة لكل عقد تجاري"
            refId="FR-FRI-11"
            dense
            footer={
              <div className="space-y-1 text-[11px] text-slate-500">
                <div>الأثر الداخلي في الرواتب <b>ملزم</b> لكل عميل بغض النظر عن هذا الجدول؛ هذا العمود هو <b>الفوترة</b> فقط.</div>
                <div>الخلية «غير محدد» تعني عدم وجود إجابة من العميل — تُحسم افتراضياً حسب <RefTag>DD-8</RefTag> بأن العطلة <b>معترف</b> بها حتى يُقرَّر غير ذلك تجارياً.</div>
                <div>العقد ذو الإصدارات المتعددة يظهر <b>مرة واحدة</b>؛ كل خانة تتبع الإصدار الساري في تاريخ العطلة، و«—» تعني أن التاريخ خارج مدة العقد.</div>
                <RowCount n={activeCount} label="عطلة" />
              </div>
            }
          >
            {/* The matrix is the one table on this page that is not paged (every live day of
                the year × every contract), and `DataTable`'s `overflow-auto` viewport is what
                its sticky head sticks TO — on a scrolling Page the viewport must own a height
                of its own, or it grows to the whole table and the head never moves. */}
            <DataTable rowTestId={TESTIDS.a8.row} cellTestId={TESTIDS.a8.cell} cols={matrixCols} rows={liveRows} rowKey={(h) => h.id} className="max-h-[70vh]" />
          </Card>

          {setRecognition.isError && (
            <Callout tone="red" icon={<AlertTriangle className="w-3.5 h-3.5" />} title="تعذّر حفظ الاعتراف" className="shrink-0">
              {rosterWriteErrorMessage(setRecognition.error, 'تعذّر حفظ الاعتراف')}
            </Callout>
          )}

          <Card title="نسبة الاعتراف الفعلية حسب العقد" refId="BR-22" dense bodyClass="p-3">
            <div className="grid grid-cols-3 md:grid-cols-7 gap-2">
              {contractRates.map(({ contract, client, answered, pct }) => (
                <div key={contract.id} className="border border-slate-200 rounded p-2 text-center bg-white">
                  <div className="text-[10px] font-bold text-slate-700 truncate">{client?.name_ar ?? 'عقد تجاري'}</div>
                  <div className="text-[9px] text-slate-400 truncate mb-1">{commercialContractLabel(contract, client?.name_ar ?? 'عقد تجاري', contracts.filter((candidate) => candidate.client_id === contract.client_id))}</div>
                  <Num value={pct} kind="int" suffix="%" bold className={cn('text-sm', pct === 100 ? 'text-emerald-600' : pct === 0 ? 'text-red-500' : 'text-slate-700')} />
                  <div className="text-[9px] text-slate-400 mt-0.5"><Num value={answered} kind="int" />/<Num value={liveRows.length} kind="int" tone="muted" /> عطلة</div>
                </div>
              ))}
            </div>
          </Card>

          <Callout
            tone="amber"
            icon={<AlertTriangle className="w-3.5 h-3.5" />}
            title="قاعدة عدم الاحتساب المزدوج — الجمعة داخل بلوك عيد"
            right={<RefTag>BR-6a · FR-FRI-8</RefTag>}
          >
            حادثة الجولدن (أيار <span className="num">2026</span>): وقع يوم الجمعة <span className="num">29</span> داخل بلوك عيد الفطر، فصُرف <b>مرتين</b> — مرة ضمن بدل الأسبوع المقطوع
            (<Num value={48} kind="int" suffix=" ساعة" />) ومرة أخرى ضمن سلوت الوردية <Code>F5</Code> — بإجمالي <Num value={64} kind="int" suffix=" ساعة" bold className="text-amber-900" /> مُضاعَفة
            على <Num value={8} kind="int" suffix=" أشخاص" bold className="text-amber-900" /> (≈ <Num value={'142.740'} kind="money" bold className="text-amber-900" /> د.أ). الحل البنيوي: عندما تقع الجمعة داخل نطاق عطلة رسمية
            تُصرف عبر بدل العطلة فقط وتخرج من عدّاد أيام الأسبوع — فلا يمكن أن تُحتسب مرتين للموظف الشهري (BR-6a). هذا الضمان
            لا يغطي العمالة اليومية أو المقطوعة، حيث يبقى الضامن تفرّد السجل الواحد لكل صنف احتساب (PRD-INV-4).
          </Callout>
        </>
      )}

      {/* ── new calendar ─────────────────────────────────────────────────── */}
      <Modal
        data-testid={TESTIDS.a8.newCalendarDialog}
        open={newCalendarOpen}
        onClose={() => setNewCalendarOpen(false)}
        title="تقويم سنة جديدة"
        icon={<CalendarPlus className="w-4 h-4" />}
        footer={
          <>
            <Button data-testid={TESTIDS.dialog.cancel} variant="ghost" onClick={() => setNewCalendarOpen(false)}>إلغاء</Button>
            <Button data-testid={TESTIDS.dialog.confirm} variant="primary" onClick={submitNewCalendar} disabled={createCalendar.isPending}>حفظ</Button>
          </>
        }
      >
        {createCalendar.isError && (
          <Callout tone="red" icon={<AlertTriangle className="w-3.5 h-3.5" />} title="تعذّر إنشاء التقويم">
            {createCalendar.error.messageAr || createCalendar.error.messageEn}
          </Callout>
        )}
        <Field label="السنة" required>
          <Input data-testid={TESTIDS.a8.calendarYear} type="number" numeric value={newCalendarYear} onChange={(e) => setNewCalendarYear(e.target.value)} />
        </Field>
      </Modal>

      {/* ── new holiday (block-of-N as N rows) ──────────────────────────────── */}
      <Modal
        data-testid={TESTIDS.a8.newHolidayDialog}
        open={newHolidayOpen}
        onClose={() => setNewHolidayOpen(false)}
        title="عطلة جديدة"
        icon={<Plus className="w-4 h-4" />}
        footer={
          <>
            <Button data-testid={TESTIDS.dialog.cancel} variant="ghost" onClick={() => setNewHolidayOpen(false)}>إلغاء</Button>
            <Button
              data-testid={TESTIDS.dialog.confirm}
              variant="primary"
              onClick={submitNewHoliday}
              disabled={createHoliday.isPending || newHolidayLocked || (newHolidayDates.length > 0 && newHolidayImpact.isPending)}
            >
              حفظ
            </Button>
          </>
        }
      >
        {createHoliday.isError && (
          <Callout tone="red" icon={<AlertTriangle className="w-3.5 h-3.5" />} title="تعذّر إنشاء العطلة">
            {rosterWriteErrorMessage(createHoliday.error, 'تعذّر إنشاء العطلة')}
            {createHolidayErrorRefs.length > 0 && (
              <span> — الأشهر: <span className="num">{createHolidayErrorRefs.join('، ')}</span></span>
            )}
          </Callout>
        )}
        {newHolidayImpact.data && newHolidayLocked && (
          <Callout tone="red" icon={<AlertTriangle className="w-3.5 h-3.5" />} title="مقفلة برواتب مدفوعة">
            <div>بعد الدفع المسار هو الفروقات أو إعادة فتح الفترة، لا تعديل التقويم مباشرة.</div>
            <div className="mt-1">{impactSentence(newHolidayImpact.data)}</div>
          </Callout>
        )}
        {newHolidayImpact.data && !newHolidayLocked && newHolidayImpact.data.tier !== 'none' && (
          <Callout tone="amber" icon={<AlertTriangle className="w-3.5 h-3.5" />} title="تنبيه أثر">
            {impactSentence(newHolidayImpact.data)}
          </Callout>
        )}
        <div className="grid grid-cols-2 gap-3">
          <Field label="التاريخ" required>
            <Input data-testid={TESTIDS.a8.holidayDate} type="date" numeric value={holidayForm.date} onChange={(e) => setHolidayForm((f) => ({ ...f, date: e.target.value }))} />
          </Field>
          <Field label="عدد الأيام" required hint="أكثر من يوم واحد ينشئ بلوكاً — سطر لكل يوم">
            <Input data-testid={TESTIDS.a8.holidayDays} type="number" numeric min={1} value={holidayForm.days} onChange={(e) => setHolidayForm((f) => ({ ...f, days: e.target.value }))} />
          </Field>
          <Field label="الاسم" required className="col-span-2">
            <Input data-testid={TESTIDS.a8.holidayName} value={holidayForm.name} onChange={(e) => setHolidayForm((f) => ({ ...f, name: e.target.value }))} />
          </Field>
        </div>
        <div className="text-[10px] text-slate-500">
          تُنشأ العطلة غير مؤكدة، وتُؤكَّد بإجراء صريح من القائمة.
        </div>
      </Modal>

      <HolidayImpactDialog
        open={impactTarget !== null}
        row={impactTarget?.row ?? null}
        kind={impactTarget?.kind ?? 'unconfirm'}
        onClose={() => setImpactTarget(null)}
        onConfirm={runImpactConfirm}
        pending={unconfirmHolidays.isPending || archiveHoliday.isPending || unarchiveHoliday.isPending}
      />
    </Page>
  )
}
