import { useState } from 'react'
import {
  CalendarPlus, Flag, Landmark, Wallet, Briefcase, Layers3, AlertTriangle, Users, Save,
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
  useAddPayCycleParticipant,
  useClosePayCycleByDecision,
  useCreatePayCycle,
  usePayCycleHalves,
  usePayCycleParticipants,
  usePayCycles,
  useUpdatePayCycle,
} from '../../api/cycles'
import { useWorkPackages } from '../../api/org'
import { usePersons } from '../../api/identity'
import { useReviewQueue } from '../../api/queues'
import { fmtDate } from '../../lib/format'
import type { ScreenDef } from '../../nav/screens'
import { OPTION_PAGE, usePage } from '../../api/query-plumbing'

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

const END_MODE_LABEL: Record<PayCycleEndMode, string> = {
  planned_editable: 'بتاريخ محدد',
  open_closed_by_decision: 'بانتهاء العمل',
}

/** PD-421: the entity's cycles, listed above the create form. */
const cycleCols: Col<PayCycleRow>[] = [
  { key: 'id', header: 'الدورة', render: (c) => <Code className="font-bold">{c.id}</Code> },
  { key: 'from', header: 'من', render: (c) => <Code>{c.period_start}</Code> },
  {
    key: 'to',
    header: 'إلى',
    render: (c) => (c.period_end ? <Code>{c.period_end}</Code> : <Badge tone="amber">مفتوحة</Badge>),
  },
  { key: 'mode', header: 'نمط الانتهاء', render: (c) => END_MODE_LABEL[c.end_mode] },
  {
    key: 'status',
    header: 'الحالة',
    render: (c) => (
      <Badge tone={c.status === 'closed' ? 'slate' : 'emerald'}>
        {c.status === 'closed' ? 'مغلقة' : 'مفتوحة'}
      </Badge>
    ),
  },
]

const halfCols: Col<PayCycleHalf>[] = [
  { key: 'ym', header: 'الشهر', render: (h) => <Code className="font-bold">{h.year_month}</Code> },
  {
    key: 'period',
    header: 'الفترة المحاسبية',
    render: (h) => (h.accounting_period_id ? <Code>{h.accounting_period_id}</Code> : <span className="text-slate-400">—</span>),
  },
  {
    key: 'slips',
    header: 'القسائم',
    render: (h) => (
      <span className="flex flex-wrap gap-1">
        {h.payslip_ids.map((id) => (
          <Code key={id} className="text-[10px]">{id}</Code>
        ))}
      </span>
    ),
  },
]

const participantCols: Col<PayCycleParticipationRow>[] = [
  { key: 'person', header: 'الشخص', render: (p) => <Code>{p.person_id}</Code> },
  { key: 'contract', header: 'عقد العمل', render: (p) => <Code className="text-slate-500">{p.employment_contract_id}</Code> },
  { key: 'pkg', header: 'حزمة العمل', render: (p) => (p.work_package_id ? <Code>{p.work_package_id}</Code> : <span className="text-slate-400">—</span>) },
  {
    key: 'routing',
    header: 'التوجيه',
    render: (p) => <Badge tone={p.routing === 'direct' ? 'slate' : 'purple'}>{p.routing}</Badge>,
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
    render: (p) => (p.rate_source_document_key ? <Code className="text-slate-500">{p.rate_source_document_key}</Code> : <span className="text-slate-400">—</span>),
  },
]

const breachCols: Col<{ id: string; note: string; person: string | null; site: string | null }>[] = [
  { key: 'id', header: 'البند', render: (b) => <Code className="text-slate-500">{b.id}</Code> },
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

  const halvesQuery = usePayCycleHalves(cycle?.id)
  const participantsQuery = usePayCycleParticipants(cycle?.id)
  const halves = halvesQuery.data?.rows ?? []
  const breachesQuery = useReviewQueue({ kind: 'cycle_window_breach' })
  const breachRows = (breachesQuery.data?.rows ?? []).map((row) => ({
    id: row.id,
    note: String(row.evidence['note'] ?? ''),
    person: row.person_name_ar,
    site: row.site_name_ar,
  }))

  const serverParticipants = participantsQuery.data?.rows ?? participants
  const serverParticipantCount = participantsQuery.data?.total_row_count ?? participantCount

  const create = useCreatePayCycle()
  const update = useUpdatePayCycle()
  const addParticipant = useAddPayCycleParticipant()
  const closeDecision = useClosePayCycleByDecision()

  const effectivePerson = pPerson || persons[0]?.id || ''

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
          employment_contract_id: pContract.trim(),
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
          <Button variant="primary" icon={<Save className="w-3.5 h-3.5" />} onClick={submitCycle}>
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
          <Field label="اختيار دورة">
            <Select value={cycle?.id ?? ''} onChange={(e) => selectCycle(e.target.value)} aria-label="اختيار دورة">
              <option value="">— دورة جديدة —</option>
              {cycles.map((candidate) => (
                <option key={candidate.id} value={candidate.id}>
                  {candidate.id} · {candidate.period_start} ← {candidate.period_end ?? 'مفتوحة'}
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
            <Input type="date" numeric value={start} onChange={(e) => setStart(e.target.value)} />
          </Field>
          <div>
            <label className="lbl">نمط الانتهاء</label>
            <Segmented
              value={endMode}
              onChange={setEndMode}
              options={[
                { value: 'planned_editable', label: 'بتاريخ محدد' },
                { value: 'open_closed_by_decision', label: 'بانتهاء العمل' },
              ]}
            />
          </div>
          {endMode === 'planned_editable' ? (
            <Field label="تاريخ الانتهاء" required>
              <Input type="date" numeric value={end} onChange={(e) => setEnd(e.target.value)} />
            </Field>
          ) : (
            <ReadOnly label="تاريخ الانتهاء" value={<Badge tone="amber">مفتوحة — بانتظار قرار الإغلاق</Badge>} />
          )}
          <Field label="ساعات اليوم المعيارية">
            <Input type="number" numeric min={1} value={dayHours} onChange={(e) => setDayHours(e.target.value)} />
          </Field>
        </div>
        <div className="grid grid-cols-2 gap-3 mt-3">
          <Field label="قاعدة نموذج الأجر" refId="PD-384">
            <Input value={ruleId} onChange={(e) => setRuleId(e.target.value)} placeholder="معرّف قاعدة نموذج الأجر" />
          </Field>
          <Field label="دفعة السلف عند المباشرة" refId="FR-PAY-10">
            <Input value={batchId} onChange={(e) => setBatchId(e.target.value)} placeholder="معرّف دفعة السلف" />
          </Field>
        </div>
        {endMode === 'open_closed_by_decision' && (
          <p className="text-[11px] text-amber-700 bg-amber-50 border border-amber-200 rounded p-1.5 mt-2">
            في نمط «بانتهاء العمل» لا تاريخ نهائي مسبق — تُغلَق الدورة بقرار صريح من صاحب الصلاحية، ويستمر الإقفال المحاسبي الشهري عادياً حتى ذلك القرار (BR-19).
          </p>
        )}
        {cycle && (
          <div className="flex items-center gap-2 flex-wrap mt-3 pt-2 border-t border-slate-100 text-[11px] text-slate-500">
            <Code className="font-bold">{cycle.id}</Code>
            <Badge tone={cycle.status === 'closed' ? 'slate' : 'emerald'}>{cycle.status === 'closed' ? 'مغلقة' : 'مفتوحة'}</Badge>
            <span>{END_MODE_LABEL[cycle.end_mode]}</span>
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
          context={cycle ? <Code className="text-[10px]">{cycle.id}</Code> : 'لم تُعلَن دورة بعد'}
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
                label={<span className="flex items-center gap-1.5"><Code className="text-[10px]">{wp.po_number ?? wp.id}</Code>{wp.name ?? ''}</span>}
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
        <p className="text-[11px] text-slate-500 p-3">الإقفال المحاسبي دائماً شهري؛ الصرف وحده ينتظر نهاية الدورة. الأنصاف التالية من الخادم (<Code>GET /pay-cycles/{'{id}'}/halves</Code>).</p>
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

      <Card className="shrink-0" title="تنبيهات تجاوز نافذة الدورة" icon={<AlertTriangle className="w-3.5 h-3.5" />} refId="QUEUE_KINDS · cycle_window_breach" dense footer={<RowCount n={breachesQuery.data?.total_row_count ?? 0} label="تنبيه" />}>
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
            <Select value={effectivePerson} onChange={(e) => setPPerson(e.target.value)}>
              {persons.map((p) => (
                <option key={p.id} value={p.id}>{p.name_ar} — {p.master_job_number}</option>
              ))}
            </Select>
          </Field>
          <Field label="معرّف عقد العمل" required hint="لا يوفّر الاختبار قارئاً لعقود الشخص؛ حقل معرّف صريح.">
            <Input numeric value={pContract} onChange={(e) => setPContract(e.target.value)} placeholder="01CONTRACT…" />
          </Field>
        </div>
        <Field label="حزمة العمل">
          <Select value={pPackage} onChange={(e) => setPPackage(e.target.value)}>
            <option value="">— بلا حزمة —</option>
            {packages.map((wp) => (
              <option key={wp.id} value={wp.id}>{wp.po_number ?? wp.id} — {wp.name ?? ''}</option>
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
            <Input type="number" numeric min={0} step={0.0001} value={pRate} onChange={(e) => setPRate(e.target.value)} placeholder="20.0000" />
          </Field>
        </div>
        <Field label="مفتاح مستند المصدر (المباشرات)" refId="BR-18">
          <Input value={pMemo} onChange={(e) => setPMemo(e.target.value)} placeholder="DOC-MOB-1" />
        </Field>
        <p className="text-[11px] text-slate-500">التوجيه والأجر اليومي الشخصي ومذكرة المصدر تُرسَل كما في عقد <Code>addPayCycleParticipantSchema</Code>؛ المبلغ يبقى نصاً عشرياً (INV-5).</p>
      </Modal>

      <Card className="shrink-0" title="دفعة السلف عند المباشرة" icon={<Wallet className="w-3.5 h-3.5" />} refId="FR-PAY-10" dense bodyClass="p-3">
        <div className="flex items-center justify-between text-xs">
          <span className="text-slate-500">معرّف دفعة السلف المعلَّق على الدورة</span>
          {cycle?.advance_batch_id ? <Code className="font-bold">{cycle.advance_batch_id}</Code> : <span className="text-slate-400">— لا دفعة سلف مرتبطة —</span>}
        </div>
      </Card>
    </Page>
  )
}
