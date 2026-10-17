import { useMemo, useState } from 'react'
import {
  CalendarPlus, Flag, Landmark, Wallet, Briefcase, Layers3, AlertTriangle, Users, Save, Download,
} from 'lucide-react'
import { Page } from '../../ui/Page'
import { Card, KpiCard, Callout } from '../../ui/Card'
import { DataTable, RowCount, type Col } from '../../ui/DataTable'
import { Pager } from '../../ui/Pager'
import { Num, Code } from '../../ui/Num'
import { Badge } from '../../ui/Badge'
import { Segmented } from '../../ui/Tabs'
import { ReadOnly, Stat, Field, Input, Select, Checkbox } from '../../ui/Field'
import { Button } from '../../ui/Button'
import { Modal } from '../../ui/Modal'
import type {
  PayCycleEndMode,
  PayCycleHalf,
  PayCycleParticipationRow,
  PayCycleRow,
} from '@tajwal/contracts'
import {
  PAY_CYCLE_END_MODE_LABEL_AR,
  PAY_CYCLE_STATUS_LABEL_AR,
  PARTICIPATION_ROUTING_LABEL_AR,
} from '@tajwal/contracts'
import {
  useAddPayCycleParticipant,
  useClosePayCycleByDecision,
  useCreatePayCycle,
  usePayCycleAdvanceWindows,
  usePayCycleHalves,
  usePayCycles,
  useUpdatePayCycle,
} from '../../api/cycles'
import { useWorkPackages } from '../../api/org'
import { useContracts, usePersons } from '../../api/identity'
import { useReviewQueue } from '../../api/queues'
import { useWorkPackageNames } from '../../api/name-resolvers'
import { fmtDate } from '../../lib/format'
import type { ScreenDef } from '../../nav/screens'
import { OPTION_PAGE, usePage } from '../../api/query-plumbing'
import { TESTIDS } from '../../testids'

/**
 * P-9 «دورة التواريخ الحرة» — wired to the phase-5 `/pay-cycles` surface
 * (spec §4/§5 P-9; FR-PAY-16, BR-19, §2.14). Every value below is served:
 * the cycle from `POST`/`PUT /pay-cycles`, the population from
 * `POST /pay-cycles/{id}/participants`, the monthly halves from
 * `GET /pay-cycles/{id}/halves`, the packages from `GET /work-packages` and the
 * window breaches from the review queue's `cycle_window_breach` kind. The
 * approved layout is kept; only the data source changed (PD-6).
 */

// ── screen defaults (deterministic form seeds, not domain data) ─────────────
const START_DEFAULT = '2026-04-13'
const END_DEFAULT = '2026-05-17'
const DAY_HOURS_DEFAULT = '12'

/** PD-421: the entity's cycles, listed above the create form. */
const cycleCols: Col<PayCycleRow>[] = [
  { key: 'id', header: 'الدورة', render: (c) => <span className="font-bold">دورة {fmtDate(c.period_start)}–{c.period_end ? fmtDate(c.period_end) : 'مفتوحة'} · {PAY_CYCLE_STATUS_LABEL_AR[c.status]}</span> },
  { key: 'from', header: 'من', render: (c) => <Code>{fmtDate(c.period_start)}</Code> },
  {
    key: 'to',
    header: 'إلى',
    render: (c) => (c.period_end ? <Code>{fmtDate(c.period_end)}</Code> : <Badge tone="amber">مفتوحة</Badge>),
  },
  { key: 'mode', header: 'نمط الانتهاء', render: (c) => PAY_CYCLE_END_MODE_LABEL_AR[c.end_mode] },
  {
    key: 'status',
    header: 'الحالة',
    render: (c) => (
      <Badge tone={c.status === 'closed' ? 'slate' : 'emerald'}>
        {PAY_CYCLE_STATUS_LABEL_AR[c.status]}
      </Badge>
    ),
  },
]

const halfCols: Col<PayCycleHalf>[] = [
  { key: 'ym', header: 'الشهر', render: (h) => <Code className="font-bold">{h.year_month}</Code> },
  {
    key: 'period',
    header: 'الفترة المحاسبية',
    render: (h) => <Code>{h.year_month}</Code>,
  },
  {
    key: 'slips',
    header: 'القسائم',
    render: (h) => (
      <span className="flex flex-wrap gap-1">
        {h.payslip_summaries?.length
          ? h.payslip_summaries.map((summary) => (
            <span key={summary.id} className="text-[10px]">
              {[summary.person_name_ar, summary.master_job_number, summary.period_ref].filter(Boolean).join(' · ') || 'قسيمة راتب'}
            </span>
          ))
          : <span className="text-[10px] text-slate-500"><Num value={h.payslip_ids.length} kind="int" /> قسيمة</span>}
      </span>
    ),
  },
]

const breachCols: Col<{ id: string; subject: string; note: string; person: string | null; site: string | null }>[] = [
  { key: 'id', header: 'البند', render: (b) => <span className="text-slate-600">{b.subject}</span> },
  { key: 'person', header: 'الشخص', render: (b) => b.person ?? <span className="text-slate-400">—</span> },
  { key: 'site', header: 'الموقع', render: (b) => b.site ?? <span className="text-slate-400">—</span> },
  { key: 'note', header: 'التجاوز', render: (b) => <span className="text-[11px] text-amber-800 leading-snug">{b.note}</span> },
]

export default function Screen({ screen }: { screen: ScreenDef }) {
  const { page, limit, setPage } = usePage()
  const packagesQuery = useWorkPackages(OPTION_PAGE)
  const personsQuery = usePersons(OPTION_PAGE)
  const persons = personsQuery.data?.rows ?? []
  const packages = packagesQuery.data?.rows ?? []
  const packageIds = useMemo(() => (packagesQuery.data?.rows ?? []).map((pkg) => pkg.id), [packagesQuery.data?.rows])
  const packageNames = useWorkPackageNames(packageIds)
  // PD-421: the entity's cycles, read so the screen can SHOW an existing cycle instead
  // of only the one it just created.
  const cyclesQuery = usePayCycles({ ...OPTION_PAGE })
  const cycles = cyclesQuery.data?.rows ?? []

  const [endMode, setEndMode] = useState<PayCycleEndMode>('planned_editable')
  const [start, setStart] = useState(START_DEFAULT)
  const [end, setEnd] = useState(END_DEFAULT)
  const [dayHours, setDayHours] = useState(DAY_HOURS_DEFAULT)
  const [ruleId, setRuleId] = useState('')
  const [batchId, setBatchId] = useState('')
  const [pkgIds, setPkgIds] = useState<string[]>([])

  const [cycle, setCycle] = useState<PayCycleRow | null>(null)
  const [participants, setParticipants] = useState<PayCycleParticipationRow[]>([])
  const [participantCount, setParticipantCount] = useState(0)
  const [participantOpen, setParticipantOpen] = useState(false)

  const [pPerson, setPPerson] = useState('')
  const [pContract, setPContract] = useState('')
  const [pPackage, setPPackage] = useState('')
  const [pRouting, setPRouting] = useState<'direct' | 'على_راتبه'>('direct')
  const [pRate, setPRate] = useState('')
  const [pMemo, setPMemo] = useState('')

  const effectivePerson = pPerson || persons[0]?.id || ''
  const contractsQuery = useContracts(effectivePerson || undefined, start)
  const contracts = contractsQuery.data?.rows ?? []
  const advanceWindowsQuery = usePayCycleAdvanceWindows({
    period_start: start,
    period_end: endMode === 'planned_editable' ? end : null,
  })
  const advanceWindows = advanceWindowsQuery.data?.rows ?? []
  const selectedContractId = pContract || contracts[0]?.id || ''
  const halvesQuery = usePayCycleHalves(cycle?.id)
  const halves = halvesQuery.data?.rows ?? []
  const breachesQuery = useReviewQueue({ kind: 'cycle_window_breach' })
  const breachRows = (breachesQuery.data?.rows ?? []).map((row) => ({
    id: row.id,
    subject: row.subject ?? ([row.person_name_ar, row.site_name_ar].filter(Boolean).join(' · ') || '—'),
    note: String(row.evidence['note'] ?? ''),
    person: row.person_name_ar,
    site: row.site_name_ar,
  }))

  const serverParticipants = participants
  const serverParticipantCount = participantCount
  const participantCols: Col<PayCycleParticipationRow>[] = [
    {
      key: 'person',
      header: 'الشخص',
      render: (p) => (
        <div>
          <div className="font-semibold text-slate-700">{p.person_name_ar ?? '—'}</div>
          {p.master_job_number && <Code className="text-[10px] text-slate-500">{p.master_job_number}</Code>}
        </div>
      ),
    },
    {
      key: 'contract',
      header: 'عقد العمل',
      render: (p) => <span className="text-[10px] text-slate-500">{[p.job_title_ar, p.site_name_ar, p.department_name_ar].filter(Boolean).join(' · ') || 'عقد العمل'}</span>,
    },
    {
      key: 'pkg',
      header: 'حزمة العمل',
      render: (p) => p.work_package_id ? packageNames.byId.get(p.work_package_id) ?? <span className="text-slate-400">—</span> : <span className="text-slate-400">—</span>,
    },
    {
      key: 'routing',
      header: 'التوجيه',
      render: (p) => <Badge tone={p.routing === 'direct' ? 'slate' : 'purple'}>{PARTICIPATION_ROUTING_LABEL_AR[p.routing]}</Badge>,
    },
    {
      key: 'rate',
      header: 'الأجر اليومي الشخصي',
      numeric: true,
      render: (p) => (p.personal_daily_rate ? <Num value={p.personal_daily_rate} kind="money" /> : <span className="text-slate-400">—</span>),
    },
    {
      key: 'memo',
      header: 'مذكرة المصدر',
      render: (p) => p.rate_source_document_filename
        ? <span className="text-slate-500">{p.rate_source_document_filename}</span>
        : p.rate_source_document_key
        ? <span className="inline-flex items-center gap-1 text-slate-500">
          <span>مستند مرفوع</span>
          <Button variant="ghost" icon={<Download className="w-3 h-3" />} disabled>تنزيل</Button>
        </span>
          : <span className="text-slate-400">—</span>,
    },
  ]

  const create = useCreatePayCycle()
  const update = useUpdatePayCycle()
  const addParticipant = useAddPayCycleParticipant()
  const closeDecision = useClosePayCycleByDecision()

  /** PD-421: selecting an existing cycle makes it the active one (halves read follows). */
  function selectCycle(id: string) {
    setCycle(cycles.find((candidate) => candidate.id === id) ?? null)
    setParticipants([])
    setParticipantCount(0)
  }

  function submitCycle() {
    const body = {
      period_start: start,
      period_end: endMode === 'planned_editable' ? end : null,
      end_mode: endMode,
      pay_model_rule_id: ruleId.trim() ? ruleId.trim() : null,
      advance_batch_id: batchId.trim() ? batchId.trim() : null,
      declared_standard_day_hours: dayHours.trim() ? Number(dayHours) : null,
      work_package_ids: pkgIds,
    }
    if (cycle) {
      update.mutate(
        { id: cycle.id, body },
        { onSuccess: (reply) => setCycle(reply.cycle) },
      )
    } else {
      create.mutate(
        { kind: 'free_date', ...body },
        { onSuccess: (reply) => setCycle(reply.cycle) },
      )
    }
  }

  function submitParticipant() {
    if (!cycle) return
    addParticipant.mutate(
      {
        id: cycle.id,
        body: {
          employment_contract_id: selectedContractId,
          person_id: effectivePerson,
          work_package_id: pPackage || null,
          routing: pRouting,
          personal_daily_rate: pRate.trim() ? pRate.trim() : null,
          rate_source_document_key: pMemo.trim() ? pMemo.trim() : null,
        },
      },
      {
        onSuccess: (reply) => {
          setParticipants(reply.rows)
          setParticipantCount(reply.total_row_count)
          setParticipantOpen(false)
        },
      },
    )
  }

  function submitClose() {
    if (!cycle) return
    closeDecision.mutate(
      { id: cycle.id, body: { closed_at: new Date().toISOString(), note: null } },
      { onSuccess: (reply) => setCycle(reply.cycle) },
    )
  }

  const actionError = create.error ?? update.error ?? addParticipant.error ?? closeDecision.error

  return (
    <Page
      screen={screen}
      icon={<CalendarPlus className="w-4 h-4" />}
      actions={
        <>
          {cycle?.end_mode === 'open_closed_by_decision' && cycle.status !== 'closed' && (
            <Button variant="danger" icon={<Flag className="w-3.5 h-3.5" />} onClick={submitClose}>
              إغلاق بقرار
            </Button>
          )}
          <Button data-testid="p9-save-cycle" variant="primary" icon={<Save className="w-3.5 h-3.5" />} onClick={submitCycle}>
            {cycle ? 'تحديث الدورة' : 'إنشاء الدورة'}
          </Button>
        </>
      }
    >
      {actionError && (
        <Callout tone="red" className="shrink-0" title="تعذّر تنفيذ العملية" icon={<AlertTriangle className="w-4 h-4" />}>
          {actionError.messageAr}
        </Callout>
      )}

      <Card
        className="shrink-0"
        title="دورات هذه الجهة"
        icon={<Layers3 className="w-3.5 h-3.5" />}
        refId="PD-421"
        dense
        bodyClass="p-0"
        footer={(
          <div className="flex items-center justify-between gap-3">
            <RowCount n={cyclesQuery.data?.total_row_count ?? 0} label="دورة" />
            <Pager page={page} limit={limit} totalRowCount={cyclesQuery.data?.total_row_count ?? 0} onPage={setPage} />
          </div>
        )}
      >
        <div className="p-3 border-b border-slate-100">
          <p className="mb-3 text-[11px] leading-relaxed text-slate-500">
            عند تداخل دورات التواريخ الحرة المؤهلة للمشترك، تُنسب أقساط السلفة إلى الدورة ذات تاريخ البدء الأسبق. إذا تساوى تاريخ البدء، يحسم الترتيب معرّف الدورة الثابت (ULID).
          </p>
          <Field label="اختيار دورة">
            <Select data-testid="p9-cycle-select" value={cycle?.id ?? ''} onChange={(e) => selectCycle(e.target.value)} aria-label="اختيار دورة">
              <option value="">— دورة جديدة —</option>
              {cycles.map((candidate) => (
                <option key={candidate.id} value={candidate.id}>
                  دورة {fmtDate(candidate.period_start)}–{candidate.period_end ? fmtDate(candidate.period_end) : 'مفتوحة'} · {PAY_CYCLE_STATUS_LABEL_AR[candidate.status]}
                </option>
              ))}
            </Select>
          </Field>
        </div>
        <DataTable cols={cycleCols} rows={cycles} rowKey={(c) => c.id} totalRowCount={cyclesQuery.data?.total_row_count} />
      </Card>

      <Card className="shrink-0" title="إعلان الدورة" icon={<Flag className="w-3.5 h-3.5" />} refId="FR-PAY-16" dense bodyClass="p-3">
        <div className="grid grid-cols-4 gap-3">
          <Field label="تاريخ البدء" required>
            <Input data-testid="p9-start" type="date" numeric value={start} onChange={(e) => setStart(e.target.value)} />
          </Field>
          <div>
            <label className="lbl">نمط الانتهاء</label>
            <Segmented
              data-testid="p9-end-mode"
              value={endMode}
              onChange={setEndMode}
              options={[
                { value: 'planned_editable', label: PAY_CYCLE_END_MODE_LABEL_AR.planned_editable, testId: 'p9-end-mode-planned' },
                { value: 'open_closed_by_decision', label: PAY_CYCLE_END_MODE_LABEL_AR.open_closed_by_decision, testId: 'p9-end-mode-open' },
              ]}
            />
          </div>
          {endMode === 'planned_editable' ? (
            <Field label="تاريخ الانتهاء" required>
              <Input data-testid="p9-end" type="date" numeric value={end} onChange={(e) => setEnd(e.target.value)} />
            </Field>
          ) : (
            <ReadOnly label="تاريخ الانتهاء" value={<Badge tone="amber">مفتوحة — بانتظار قرار الإغلاق</Badge>} />
          )}
          <Field label="ساعات اليوم المعيارية">
            <Input data-testid="p9-day-hours" type="number" numeric min={1} value={dayHours} onChange={(e) => setDayHours(e.target.value)} />
          </Field>
        </div>
        <div className="grid grid-cols-2 gap-3 mt-3">
          <Field label="قاعدة نموذج الأجر" refId="PD-384">
            <Input data-testid="p9-pay-model-rule" value={ruleId} onChange={(e) => setRuleId(e.target.value)} placeholder="معرّف قاعدة نموذج الأجر" />
          </Field>
          <Field
            label="نافذة طلب السلف المرتبطة"
            hint="اختياري؛ اختر نافذة طلب سلف تتقاطع تواريخها مع الدورة."
            refId="FR-PAY-10"
          >
            <Select
              data-testid={TESTIDS.p9.advanceBatch}
              value={batchId}
              onChange={(e) => setBatchId(e.target.value)}
              aria-label="نافذة طلب السلف المرتبطة"
            >
              <option value="">بدون ربط</option>
              {advanceWindows.map((window) => (
                <option key={window.id} value={window.id}>
                  نافذة {fmtDate(window.opens_at.slice(0, 10))}–{fmtDate(window.closes_at.slice(0, 10))}
                </option>
              ))}
            </Select>
          </Field>
        </div>
        {endMode === 'open_closed_by_decision' && (
          <p className="text-[11px] text-amber-700 bg-amber-50 border border-amber-200 rounded p-1.5 mt-2">
            في نمط «بانتهاء العمل» لا تاريخ نهائي مسبق — تُغلَق الدورة بقرار صريح من صاحب الصلاحية، ويستمر الإقفال المحاسبي الشهري عادياً حتى ذلك القرار (BR-19).
          </p>
        )}
        {cycle && (
          <div className="flex items-center gap-2 flex-wrap mt-3 pt-2 border-t border-slate-100 text-[11px] text-slate-500">
            <span className="font-bold">دورة {fmtDate(cycle.period_start)}–{cycle.period_end ? fmtDate(cycle.period_end) : 'مفتوحة'}</span>
            <Badge tone={cycle.status === 'closed' ? 'slate' : 'emerald'}>{PAY_CYCLE_STATUS_LABEL_AR[cycle.status]}</Badge>
            <span>{PAY_CYCLE_END_MODE_LABEL_AR[cycle.end_mode]}</span>
            <span>·</span>
            <Code>{fmtDate(cycle.period_start)}</Code>
            {cycle.period_end && <Code>{fmtDate(cycle.period_end)}</Code>}
          </div>
        )}
      </Card>

      <div className="shrink-0 grid grid-cols-4 gap-3">
        <KpiCard
          label="الشريحة السكانية (المشاركون)"
          value={<Num value={serverParticipantCount} kind="int" />}
          icon={<Briefcase className="w-4 h-4" />}
          tone="red"
          context={cycle ? `${fmtDate(cycle.period_start)}–${cycle.period_end ? fmtDate(cycle.period_end) : 'مفتوحة'}` : 'لم تُعلَن دورة بعد'}
        />
        <KpiCard
          label="حزم العمل"
          value={<Num value={packagesQuery.data?.total_row_count ?? 0} kind="int" />}
          icon={<Layers3 className="w-4 h-4" />}
          tone="purple"
          context={<RowCount n={packagesQuery.data?.total_row_count ?? 0} label="حزمة" />}
        />
        <KpiCard
          label="أنصاف الأشهر"
          value={<Num value={halvesQuery.data?.total_row_count ?? 0} kind="int" />}
          icon={<CalendarPlus className="w-4 h-4" />}
          tone="amber"
          context={<RowCount n={halvesQuery.data?.total_row_count ?? 0} label="نصف" />}
        />
        <KpiCard
          label="تجاوزات نافذة الدورة"
          value={<Num value={breachesQuery.data?.total_row_count ?? 0} kind="int" />}
          icon={<AlertTriangle className="w-4 h-4" />}
          tone="orange"
          context="من طابور المراجعة"
        />
      </div>

      <Card className="shrink-0" title="حزم العمل وأوامر الشراء" refId="FR-BIL-9" dense footer={<RowCount n={packagesQuery.data?.total_row_count ?? 0} label="حزمة" />}>
        <div className="p-3 border-b border-slate-100">
          <div className="micro mb-1.5">حزم هذه الدورة</div>
          <div className="flex flex-wrap gap-x-4 gap-y-1.5">
            {packages.map((wp) => (
              <Checkbox
                key={wp.id}
                checked={pkgIds.includes(wp.id)}
                onChange={(e) =>
                  setPkgIds((ids) => (e.target.checked ? [...ids, wp.id] : ids.filter((id) => id !== wp.id)))
                }
                label={<span className="flex items-center gap-1.5"><span>{packageNames.byId.get(wp.id) ?? wp.name ?? '—'}</span>{wp.po_number && <Code className="text-[10px]">{wp.po_number}</Code>}</span>}
              />
            ))}
            {packages.length === 0 && <span className="text-[11px] text-slate-400">لا توجد حزم معلنة لهذه الجهة.</span>}
          </div>
        </div>
      </Card>

      <Card
        className="shrink-0"
        title="المشاركون في الدورة"
        icon={<Users className="w-3.5 h-3.5" />}
        refId="§5.4.4"
        dense
        footer={<RowCount n={serverParticipantCount} label="مشارك" />}
        actions={
          !participantOpen && cycle ? (
            <Button variant="secondary" icon={<Users className="w-3.5 h-3.5" />} onClick={() => setParticipantOpen(true)}>
              المشاركون
            </Button>
          ) : undefined
        }
      >
        <DataTable cols={participantCols} rows={serverParticipants} rowKey={(p) => `${p.pay_cycle_id}-${p.employment_contract_id}`} totalRowCount={serverParticipantCount} />
      </Card>

      <Card className="shrink-0" title="أنصاف الشهر — امتداد الدورة عبر شهرين تقويميين" icon={<CalendarPlus className="w-3.5 h-3.5" />} refId="BR-19 · §5.5.8" dense bodyClass="p-0" footer={<RowCount n={halvesQuery.data?.total_row_count ?? 0} label="نصف" />}>
        <p className="text-[11px] text-slate-500 p-3">الإقفال المحاسبي دائماً شهري؛ الصرف وحده ينتظر نهاية الدورة. الأنصاف التالية من الخادم.</p>
        <DataTable cols={halfCols} rows={halves} rowKey={(h) => h.year_month} />
      </Card>

      <Card className="shrink-0" title="تسوية واحدة ممتدة" icon={<Landmark className="w-3.5 h-3.5" />} refId="§5.5.8" dense bodyClass="p-3">
        <div className="grid grid-cols-3 gap-3">
          <Stat label="بداية الدورة" value={<Code>{cycle ? fmtDate(cycle.period_start) : fmtDate(start)}</Code>} />
          <Stat label="نهاية الدورة" value={cycle?.period_end ? <Code>{fmtDate(cycle.period_end)}</Code> : <Badge tone="amber">تُغلَق بقرار</Badge>} />
          <Stat label="عدد التسويات" value={<Num value={1} kind="int" bold />} />
        </div>
        <p className="text-[11px] text-slate-500 mt-3">
          القسيمتان الشهريتان — وأي عقود متزامنة لنفس الشخص — تُجمَّعان في كيان <b>تسوية واحدة</b> يحمل صافي الدفع الوحيد؛ يُطبَّق القطع <Code className="font-bold">TRUNC(net, 2)</Code> مرة واحدة على مستوى التسوية. تفصيل تجميع القسائم على مستوى الشخص في شاشة <Badge tone="slate">P-12 — تجميع التسوية</Badge>.
        </p>
      </Card>

      <Card className="shrink-0" title="تنبيهات تجاوز نافذة الدورة" icon={<AlertTriangle className="w-3.5 h-3.5" />} refId="تجاوز نافذة الدورة" dense footer={<RowCount n={breachesQuery.data?.total_row_count ?? 0} label="تنبيه" />}>
        <DataTable cols={breachCols} rows={breachRows} rowKey={(b) => b.id} />
      </Card>

      <Modal
        open={participantOpen}
        onClose={() => setParticipantOpen(false)}
        title="إضافة مشارك إلى الدورة"
        icon={<Users className="w-4 h-4" />}
        refId="§1.1 · BR-18"
        footer={
          <>
            <Button variant="secondary" onClick={() => setParticipantOpen(false)}>رجوع</Button>
            <Button variant="primary" icon={<Save className="w-3.5 h-3.5" />} onClick={submitParticipant}>
              إضافة المشارك
            </Button>
          </>
        }
      >
        <div className="grid grid-cols-2 gap-3">
          <Field label="الشخص" required>
            <Select data-testid="p9-participant-person" value={effectivePerson} onChange={(e) => { setPPerson(e.target.value); setPContract('') }}>
              {persons.map((p) => (
              <option key={p.id} value={p.id}>{p.name_ar} — {p.master_job_number}</option>
            ))}
          </Select>
        </Field>
          <Field label="عقد العمل" required hint="تُقرأ العقود السارية للشخص في تاريخ المباشرة.">
            <Select data-testid="p9-participant-contract" value={selectedContractId} onChange={(e) => setPContract(e.target.value)}>
              <option value="">اختر عقد العمل</option>
              {contracts.map((contract) => (
                <option key={contract.id} value={contract.id}>
                  {[contract.job_title_ar, contract.site_name_ar, contract.department_name_ar].filter(Boolean).join(' · ') || 'عقد العمل'} · {fmtDate(contract.effective_from)}
                </option>
              ))}
            </Select>
          </Field>
        </div>
        <Field label="حزمة العمل">
          <Select value={pPackage} onChange={(e) => setPPackage(e.target.value)}>
            <option value="">— بلا حزمة —</option>
            {packages.map((wp) => (
              <option key={wp.id} value={wp.id}>{packageNames.byId.get(wp.id) ?? wp.name ?? '—'}{wp.po_number ? ` — ${wp.po_number}` : ''}</option>
            ))}
          </Select>
        </Field>
        <div className="grid grid-cols-2 gap-3">
          <Field label="التوجيه" required>
            <Segmented
              value={pRouting}
              onChange={setPRouting}
              options={[
                { value: 'direct', label: 'مباشر' },
                { value: 'على_راتبه', label: 'على راتبه' },
              ]}
            />
          </Field>
          <Field label="الأجر اليومي الشخصي" required>
            <Input data-testid="p9-participant-daily-rate" type="number" numeric min={0} step={0.0001} value={pRate} onChange={(e) => setPRate(e.target.value)} placeholder="20.0000" />
          </Field>
        </div>
        <Field label="مفتاح مستند المصدر (المباشرات)" refId="BR-18">
          <Input data-testid="p9-participant-source-document" value={pMemo} onChange={(e) => setPMemo(e.target.value)} placeholder="DOC-MOB-1" />
        </Field>
        <p className="text-[11px] text-slate-500">التوجيه والأجر اليومي الشخصي ومذكرة المصدر تُرسَل مع المشارك؛ المبلغ يبقى نصاً عشرياً (INV-5).</p>
      </Modal>

      <Card className="shrink-0" title="دفعة السلف عند المباشرة" icon={<Wallet className="w-3.5 h-3.5" />} refId="FR-PAY-10" dense bodyClass="p-3">
        <div className="flex items-center justify-between text-xs">
          <span className="text-slate-500">دفعة السلف المعلَّقة على الدورة</span>
          {cycle?.advance_batch_id ? <span className="font-bold">دفعة سلف مرتبطة</span> : <span className="text-slate-400">— لا دفعة سلف مرتبطة —</span>}
        </div>
      </Card>
    </Page>
  )
}
