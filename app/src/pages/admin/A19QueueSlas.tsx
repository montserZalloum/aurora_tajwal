import { useMemo, useState } from 'react'
import {
  AlarmClock, Timer, ShieldAlert, Lock, CheckCircle2, Pencil, Save,
  ListChecks, TrendingUp, AlertTriangle, History, ExternalLink,
} from 'lucide-react'
import { Link } from 'react-router-dom'
import type { StationKind } from '@tajwal/contracts'
import { Page } from '../../ui/Page'
import { Card, Callout, KpiCard } from '../../ui/Card'
import { Badge } from '../../ui/Badge'
import { Button } from '../../ui/Button'
import { Input } from '../../ui/Field'
import { DataTable, type Col } from '../../ui/DataTable'
import { Num, Code } from '../../ui/Num'
import { fmtDateTime } from '../../lib/format'
import {
  useQueueSlas, useUpdateStation,
  type QueueSlasResponse,
} from '../../api/workflow'
import { useReviewQueue, type QueueKind, type ReviewQueueItemRow } from '../../api/queues'
import { useRoles } from '../../api/users'
import type { ScreenDef } from '../../nav/screens'

/**
 * A-19 «مدد الطوابير والتصعيد» — wired (P6-T12) against `app/src/api/workflow.ts` and
 * `EscalationController` (spec §4, §5). The prototype's fake queue-kind list and item
 * builder, and the local `dueAfterHours`/`escalatesTo`/`blocksClose` `useState`, are
 * gone (CONVENTIONS §6):
 *
 *   The queue-kind table reads `GET /queue-slas`'s `queue_kinds[]` — DS-59 locked,
 *   always («مقفل»): a rule change goes through a DRAFT SET (A-9/A-10), never a POST
 *   from this screen (spec §5).
 *
 *   The station SLA table posts a REAL, live edit — `PUT
 *   /approval-chains/{id}/stations/{sid}`, the SAME route A-14's station editor posts
 *   to. `GET /queue-slas`'s `stations[]` (`queueSlaStationRowSchema`) serves the station's
 *   `role_id`/`allows_dual`/`rotating` beside its SLA columns, so the five-field
 *   `updateStationSchema` body is the served row plus the edited hours — never a guess.
 *
 *   «أقدم العناصر المتأخرة» reads the landed T-7 route, `GET
 *   /review-queue?overdue=true` (`useReviewQueue` in `./queues.ts`).
 */

/** The closed queue-kind vocabulary in Arabic — copied from
 *  `app/src/pages/payroll/P01CycleDashboard.tsx`'s own `QUEUE_KIND_LABEL` (the house
 *  precedent for a page-local, EXHAUSTIVE `Record<QueueKind, string>`: a kind the
 *  contract adds without a label here is a compile error, never a raw server value). */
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
  negative_net: 'صافي سالب',
  tax_brackets_missing: 'شرائح الضريبة مفقودة',
  roster_exceeds_nominal: 'الروستر يتجاوز اليوم الاسمي',
  cycle_window_breach: 'حضور خارج نافذة الدورة',
  ss_pot_divergence: 'فارق وعاء الضمان عن الأجر',
  advance_reconciliation_gap: 'فجوة مطابقة السلف',
}

const STATION_KIND_LABEL_AR: Record<StationKind, string> = {
  supervisor: 'مشرف',
  client_rep: 'ممثل العميل',
  hr: 'موارد بشرية',
  payroll_intake: 'استلام الرواتب',
  custom: 'محطة مخصَّصة',
}

type QueueSlaRuleRow = QueueSlasResponse['queue_kinds'][number]
type QueueSlaStationRow = QueueSlasResponse['stations'][number]

export default function Screen({ screen }: { screen: ScreenDef }) {
  // ── the queue-kind rules — GET /queue-slas, always locked (DS-59) ───────────
  const queueSlasQuery = useQueueSlas()
  const queueKinds = queueSlasQuery.data?.queue_kinds ?? []
  const slaStations = queueSlasQuery.data?.stations ?? []

  const rolesQuery = useRoles()
  const roleNameById = useMemo(() => {
    const map = new Map<string, string>()
    for (const role of rolesQuery.data?.rows ?? []) map.set(role.id, role.name_ar)
    return map
  }, [rolesQuery.data])
  const roleNameOf = (id: string | null): string | null => (id ? (roleNameById.get(id) ?? id) : null)

  // ── oldest overdue — GET /review-queue?overdue=true (T-7's own route) ───────
  const overdueQuery = useReviewQueue({ overdue: true })
  const overdueRows = overdueQuery.data?.rows ?? []
  const overdueTotals = overdueQuery.data?.totals ?? null

  const [flash, setFlash] = useState<string | null>(null)
  const notify = (msg: string) => { setFlash(msg); window.setTimeout(() => setFlash((cur) => (cur === msg ? null : cur)), 2600) }

  // ── the station SLA table — a REAL, live edit (unlike the kind table) ───────
  const [editMode, setEditMode] = useState(false)
  const [stationEdits, setStationEdits] = useState<Record<string, number | ''>>({})
  const slaOf = (row: QueueSlaStationRow): number | '' =>
    stationEdits[row.station_id] ?? (row.turnaround_sla_hours ?? '')

  const updateStation = useUpdateStation()
  function saveStations() {
    for (const row of slaStations) {
      const edited = stationEdits[row.station_id]
      if (edited === undefined) continue
      // The served station row carries role_id/allows_dual/rotating (orchestrator: the
      // /queue-slas contract serves them so the screen never invents a station's shape).
      updateStation.mutate(
        {
          chainId: row.chain_id,
          stationId: row.station_id,
          body: {
            role_id: row.role_id,
            allows_dual: row.allows_dual,
            rotating: row.rotating,
            turnaround_sla_hours: edited === '' ? null : Number(edited),
            escalates_to_role_id: row.escalates_to_role_id,
          },
        },
        {
          onSuccess: () => {
            setStationEdits((prev) => {
              const next = { ...prev }
              delete next[row.station_id]
              return next
            })
          },
        },
      )
    }
    setEditMode(false)
    notify('تم إرسال تعديلات مدد المحطات')
  }
  function toggleEdit() {
    if (editMode) saveStations()
    else setEditMode(true)
  }

  const blockingKinds = queueKinds.filter((k) => k.blocks_close)

  const kindCols: Col<QueueSlaRuleRow>[] = [
    {
      key: 'kind', header: 'نوع الطابور', sticky: true,
      render: (k) => (
        <div className="min-w-0">
          <div className="font-bold truncate">{KIND_LABEL_AR[k.kind]}</div>
          <Code className="text-[9px] text-slate-400">{k.kind}</Code>
        </div>
      ),
    },
    { key: 'due', header: 'المهلة (ساعة)', numeric: true, render: (k) => <Num value={k.due_after_hours} kind="hours" suffix=" س" /> },
    { key: 'esc', header: 'يتصعّد إلى', render: (k) => <span className="text-slate-600">{k.escalates_to_role}</span> },
    {
      key: 'blocks', header: 'يمنع الإقفال', align: 'center',
      render: (k) => k.blocks_close ? <Badge tone="red" dot><Lock className="w-2.5 h-2.5" />حاجب</Badge> : <Badge tone="slate">لا يحجب</Badge>,
    },
    {
      key: 'status', header: 'الحالة',
      render: () => <Badge tone="slate" dot><Lock className="w-2.5 h-2.5" />مقفل</Badge>,
    },
  ]

  const stationCols: Col<QueueSlaStationRow>[] = [
    {
      key: 'station', header: 'المحطة', sticky: true,
      render: (s) => <Badge tone="blue">{STATION_KIND_LABEL_AR[s.station_kind]}</Badge>,
    },
    {
      key: 'sla', header: 'هدف الدوران (ساعة)', numeric: true,
      render: (s) => editMode
        ? (
          <Input
            type="number"
            numeric
            min={1}
            value={slaOf(s)}
            onChange={(e) => setStationEdits((prev) => ({ ...prev, [s.station_id]: e.target.value === '' ? '' : Number(e.target.value) }))}
            className="w-16 text-left"
          />
        )
        : <Num value={s.turnaround_sla_hours ?? 0} kind="hours" suffix=" س" bold />,
    },
    {
      key: 'esc', header: 'يتصعّد إلى',
      render: (s) => <span className="text-slate-600">{roleNameOf(s.escalates_to_role_id) ?? '—'}</span>,
    },
  ]

  const oldestCols: Col<ReviewQueueItemRow>[] = [
    {
      key: 'who', header: 'الموظف', sticky: true,
      render: (it) => (
        <div className="min-w-0">
          <div className="font-bold truncate">{it.person_name_ar ?? 'غير متاح'}</div>
          <div className="text-[10px] text-slate-400">
            {it.job_no ? <Code>{it.job_no}</Code> : '—'} · {it.department_name_ar ?? '—'}
          </div>
        </div>
      ),
    },
    { key: 'kind', header: 'الطابور', render: (it) => <Badge tone={it.blocks_close ? 'red' : 'slate'}>{KIND_LABEL_AR[it.kind]}</Badge> },
    { key: 'due', header: 'الاستحقاق', render: (it) => it.due_at ? <Code>{fmtDateTime(it.due_at)}</Code> : '—' },
    { key: 'assignee', header: 'المسؤول', render: (it) => it.assigned_to_name_ar ?? 'غير مكلَّف' },
    { key: 'blocks', header: 'يحجب الإقفال', align: 'center', render: (it) => it.blocks_close ? <Badge tone="red">نعم</Badge> : <Badge tone="slate">لا</Badge> },
  ]

  return (
    <Page
      screen={screen}
      icon={<AlarmClock className="w-4 h-4" />}
    >
      {flash && <Callout tone="emerald" icon={<CheckCircle2 className="w-3.5 h-3.5" />}>{flash}</Callout>}

      {queueSlasQuery.isError && (
        <Callout tone="red" title="تعذّر تحميل مدد الطوابير" icon={<AlertTriangle className="w-3.5 h-3.5" />}>
          {queueSlasQuery.error.messageAr || queueSlasQuery.error.messageEn || 'تعذّر الاتصال بالخادم'}
        </Callout>
      )}
      {updateStation.isError && (
        <Callout tone="red" title="تعذّر حفظ تعديل مدة المحطة" icon={<AlertTriangle className="w-3.5 h-3.5" />}>
          {updateStation.error.messageAr || updateStation.error.messageEn || 'تعذّر الاتصال بالخادم'}
        </Callout>
      )}

      <div className="grid grid-cols-4 gap-3 shrink-0">
        <KpiCard label="أنواع الطوابير" value={<Num value={queueKinds.length} kind="int" />} icon={<ListChecks className="w-4 h-4" />} tone="blue" />
        <KpiCard label="أنواع تحجب الإقفال" value={<Num value={blockingKinds.length} kind="int" />} icon={<Lock className="w-4 h-4" />} tone="amber" context={<span>من أصل <Num value={queueKinds.length} kind="int" /></span>} />
        <KpiCard label="متأخر عبر كل الطوابير" value={overdueTotals ? <Num value={overdueTotals.overdue} kind="int" tone={overdueTotals.overdue ? 'bad' : 'auto'} /> : '…'} icon={<TrendingUp className="w-4 h-4" />} tone="red" context="GET /review-queue?overdue=true" />
        <KpiCard label="يحجب إقفال الشهر الآن" value={overdueTotals ? <Num value={overdueTotals.blocks_close} kind="int" tone={overdueTotals.blocks_close ? 'bad' : 'auto'} /> : '…'} icon={<ShieldAlert className="w-4 h-4" />} tone="red" />
      </div>

      <Callout className="shrink-0" tone="amber" icon={<ShieldAlert className="w-3.5 h-3.5" />} title="طوابير حاجبة للإقفال حالياً">
        {blockingKinds.length
          ? blockingKinds.map((k) => KIND_LABEL_AR[k.kind]).join(' · ')
          : 'لا يوجد نوع طابور حاجب للإقفال في الإعداد الحالي.'}
        {' '}— بند لم يُحلّ من هذه الأنواع يمنع إقفال الدورة إلا بتجاوز مسبَّب (§5.6).
      </Callout>

      <Card
        title="مدد الطوابير والتصعيد" icon={<Timer className="w-3.5 h-3.5" />} refId="§5.6" bodyClass="p-0" className="min-h-0"
        actions={
          <Link to="/admin/rule-sets" className="inline-flex items-center gap-1 text-[10px] font-bold text-blue-700 hover:underline">
            <ExternalLink className="w-3 h-3" />إدارة عبر مجموعات القواعد (A-9/A-10)
          </Link>
        }
        footer={<span className="text-[10px] text-slate-500">كل صف مقفل (DS-59) — تعديل مهلة نوع الطابور يمرّ عبر مجموعة قواعد جديدة، لا عبر هذه الشاشة.</span>}
      >
        <DataTable
          cols={kindCols}
          rows={queueKinds}
          rowKey={(k) => k.kind}
          footer
          countLabel="نوع طابور"
          empty={queueSlasQuery.isPending ? 'جارٍ التحميل…' : 'لا توجد قواعد مدد لأنواع الطوابير'}
        />
      </Card>

      <div className="grid grid-cols-5 gap-3 min-h-0">
        <Card
          title="مدد اعتماد المحطات" icon={<ListChecks className="w-3.5 h-3.5" />} refId="§5.6 / §1.6" bodyClass="p-0" className="min-h-0 col-span-2"
          actions={
            <Button
              variant={editMode ? 'success' : 'secondary'}
              icon={editMode ? <Save className="w-3.5 h-3.5" /> : <Pencil className="w-3.5 h-3.5" />}
              onClick={toggleEdit}
            >
              {editMode ? 'حفظ الإعدادات' : 'تحرير الإعدادات'}
            </Button>
          }
          footer={<span className="text-[10px] text-slate-500">تعديل مباشر وحيّ على المحطة — PUT /approval-chains/{'{id}'}/stations/{'{sid}'}.</span>}
        >
          <DataTable
            cols={stationCols}
            rows={slaStations}
            rowKey={(s) => s.station_id}
            footer
            countLabel="محطة"
            empty={queueSlasQuery.isPending ? 'جارٍ التحميل…' : 'لا توجد محطات معرَّفة'}
          />
        </Card>

        <Card title="أقدم العناصر المتأخرة عبر كل الطوابير" icon={<History className="w-3.5 h-3.5" />} refId="T-7" bodyClass="p-0" className="min-h-0 col-span-3"
          footer={<span className="text-[10px] text-slate-500">مرتّبة حسب استحقاق كل بند — {overdueQuery.data ? <Num value={overdueQuery.data.total_row_count} kind="int" /> : '…'} عنصر متأخر</span>}
        >
          <DataTable
            cols={oldestCols}
            rows={overdueRows as ReviewQueueItemRow[]}
            rowKey={(it) => it.id}
            rowTone={(it) => (it.blocks_close ? 'danger' : 'warn')}
            empty={overdueQuery.isPending ? 'جارٍ التحميل…' : 'لا توجد عناصر تجاوزت مهلتها حالياً'}
          />
        </Card>
      </div>
    </Page>
  )
}
