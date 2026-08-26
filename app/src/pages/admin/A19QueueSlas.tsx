import { useMemo, useState } from 'react'
import {
  AlarmClock, Timer, ShieldAlert, Lock, CheckCircle2, Pencil, Save,
  ListChecks, TrendingUp, AlertTriangle, History,
} from 'lucide-react'
import { Page } from '../../ui/Page'
import { Card, Callout, KpiCard } from '../../ui/Card'
import { Badge } from '../../ui/Badge'
import { Button } from '../../ui/Button'
import { Checkbox, Select } from '../../ui/Field'
import { DataTable, RowCount, type Col } from '../../ui/DataTable'
import { Num, Code } from '../../ui/Num'
import { QUEUE_KINDS, buildQueueItems, type QueueKind } from '../../data'
import type { ScreenDef } from '../../nav/screens'

// ── Fake data — module-level, deterministic (AGENTS.md) ─────────────────────

type StationSla = { role: string; slaHours: number; escalatesTo: string }

const INITIAL_STATIONS: StationSla[] = [
  { role: 'مشرف الموقع', slaHours: 16, escalatesTo: 'مهندس القسم' },
  { role: 'مهندس القسم', slaHours: 16, escalatesTo: 'مدير العمليات' },
  { role: 'محاسب الرواتب', slaHours: 12, escalatesTo: 'مدير الرواتب' },
  { role: 'ممثل العميل', slaHours: 24, escalatesTo: 'المالك التجاري' },
  { role: 'المدير المالي', slaHours: 8, escalatesTo: 'الرئيس التنفيذي' },
]

const ESCALATION_ROLES = Array.from(new Set([...QUEUE_KINDS.map((k) => k.escalatesTo), ...INITIAL_STATIONS.map((s) => s.escalatesTo)]))

/** Every open queue item across every kind — deterministic, built once. */
const QUEUE_ITEMS = buildQueueItems()

export default function Screen({ screen }: { screen: ScreenDef }) {
  const [kinds, setKinds] = useState<QueueKind[]>(() => QUEUE_KINDS.map((k) => ({ ...k })))
  const [stations, setStations] = useState<StationSla[]>(INITIAL_STATIONS)
  const [editMode, setEditMode] = useState(false)
  const [flash, setFlash] = useState<string | null>(null)
  const notify = (msg: string) => { setFlash(msg); window.setTimeout(() => setFlash((cur) => (cur === msg ? null : cur)), 2600) }

  const updateKind = <K extends keyof QueueKind>(code: string, field: K, value: QueueKind[K]) =>
    setKinds((prev) => prev.map((k) => (k.code === code ? { ...k, [field]: value } : k)))
  const updateStation = <K extends keyof StationSla>(role: string, field: K, value: StationSla[K]) =>
    setStations((prev) => prev.map((s) => (s.role === role ? { ...s, [field]: value } : s)))

  /** Live per-kind breach count against the *current* مهلة — moves as soon as it is edited. */
  const overdueOf = useMemo(() => {
    const m = new Map<string, number>()
    for (const k of kinds) m.set(k.code, QUEUE_ITEMS.filter((it) => it.kind === k.label && it.ageHours > k.dueAfterHours).length)
    return m
  }, [kinds])
  const overdueCount = (k: QueueKind) => overdueOf.get(k.code) ?? 0

  const totalOpen = useMemo(() => kinds.reduce((a, k) => a + k.count, 0), [kinds])
  const totalOverdue = useMemo(() => kinds.reduce((a, k) => a + (overdueOf.get(k.code) ?? 0), 0), [kinds, overdueOf])
  const blockingKinds = kinds.filter((k) => k.blocksClose)
  const breachingKinds = kinds.filter((k) => overdueCount(k) > 0)

  const oldestOverdue = useMemo(() => {
    return QUEUE_ITEMS
      .map((it) => {
        const kind = kinds.find((k) => k.label === it.kind)
        const due = kind?.dueAfterHours ?? 24
        return { ...it, dueAfterHours: due, overdueBy: it.ageHours - due, blocksClose: kind?.blocksClose ?? false }
      })
      .filter((it) => it.overdueBy > 0)
      .sort((a, b) => b.overdueBy - a.overdueBy)
      .slice(0, 10)
  }, [kinds])

  const kindCols: Col<QueueKind>[] = [
    {
      key: 'label', header: 'نوع الطابور', sticky: true,
      render: (k) => (
        <div className="min-w-0">
          <div className="font-bold truncate">{k.label}</div>
          <Code className="text-[9px] text-slate-400">{k.code}</Code>
        </div>
      ),
    },
    { key: 'count', header: 'المفتوح حالياً', numeric: true, render: (k) => <Num value={k.count} kind="int" bold />, total: (rows) => <Num value={rows.reduce((a, r) => a + r.count, 0)} kind="int" tone="total" /> },
    {
      key: 'overdue', header: 'المتأخر', numeric: true,
      render: (k) => <Num value={overdueCount(k)} kind="int" tone={overdueCount(k) > 0 ? 'bad' : 'muted'} bold={overdueCount(k) > 0} />,
      total: (rows) => <Num value={rows.reduce((a, r) => a + overdueCount(r), 0)} kind="int" tone="total" />,
    },
    {
      key: 'due', header: 'المهلة (ساعة)', numeric: true,
      render: (k) => editMode
        ? <input type="number" min={1} value={k.dueAfterHours} onChange={(e) => updateKind(k.code, 'dueAfterHours', Math.max(1, Number(e.target.value)))} className="fld fld-num w-16 text-left" />
        : <Num value={k.dueAfterHours} kind="hours" suffix=" س" />,
    },
    {
      key: 'esc', header: 'يتصعّد إلى',
      render: (k) => editMode
        ? <Select value={k.escalatesTo} onChange={(e) => updateKind(k.code, 'escalatesTo', e.target.value)} className="text-[11px] py-1">
            {ESCALATION_ROLES.map((r) => <option key={r} value={r}>{r}</option>)}
          </Select>
        : <span className="text-slate-600">{k.escalatesTo}</span>,
    },
    {
      key: 'blocks', header: 'يمنع الإقفال', align: 'center',
      render: (k) => editMode
        ? <Checkbox checked={k.blocksClose} onChange={(e) => updateKind(k.code, 'blocksClose', e.target.checked)} />
        : k.blocksClose ? <Badge tone="red" dot><Lock className="w-2.5 h-2.5" />حاجب</Badge> : <Badge tone="slate">لا يحجب</Badge>,
    },
    {
      key: 'status', header: 'الحالة',
      render: (k) => overdueCount(k) > 0
        ? <Badge tone="red" dot><AlertTriangle className="w-2.5 h-2.5" />تجاوز <Num value={overdueCount(k)} kind="int" /> عنصر المهلة</Badge>
        : <Badge tone="emerald" dot><CheckCircle2 className="w-2.5 h-2.5" />ضمن الهدف</Badge>,
    },
  ]

  const stationCols: Col<StationSla>[] = [
    { key: 'role', header: 'المحطة', sticky: true, render: (s) => <span className="font-bold">{s.role}</span> },
    {
      key: 'sla', header: 'هدف الدوران (ساعة)', numeric: true,
      render: (s) => editMode
        ? <input type="number" min={1} value={s.slaHours} onChange={(e) => updateStation(s.role, 'slaHours', Math.max(1, Number(e.target.value)))} className="fld fld-num w-16 text-left" />
        : <Num value={s.slaHours} kind="hours" suffix=" س" bold />,
    },
    {
      key: 'esc', header: 'يتصعّد إلى',
      render: (s) => editMode
        ? <Select value={s.escalatesTo} onChange={(e) => updateStation(s.role, 'escalatesTo', e.target.value)} className="text-[11px] py-1">
            {ESCALATION_ROLES.map((r) => <option key={r} value={r}>{r}</option>)}
          </Select>
        : <span className="text-slate-600">{s.escalatesTo}</span>,
    },
  ]

  const oldestCols: Col<(typeof oldestOverdue)[number]>[] = [
    {
      key: 'who', header: 'الموظف', sticky: true,
      render: (it) => (
        <div className="min-w-0">
          <div className="font-bold truncate">{it.name}</div>
          <div className="text-[10px] text-slate-400">رقم وظيفي <Code>{it.jobNo}</Code> · {it.department}</div>
        </div>
      ),
    },
    { key: 'kind', header: 'الطابور', render: (it) => <Badge tone={it.blocksClose ? 'red' : 'slate'}>{it.kind}</Badge> },
    { key: 'age', header: 'العمر', numeric: true, render: (it) => <Num value={it.ageHours} kind="hours" tone="bad" suffix=" س" /> },
    { key: 'due', header: 'المهلة', numeric: true, render: (it) => <Num value={it.dueAfterHours} kind="hours" tone="muted" suffix=" س" /> },
    { key: 'over', header: 'التجاوز', numeric: true, render: (it) => <Num value={it.overdueBy} kind="hours" tone="bad" bold suffix=" س" /> },
    { key: 'assignee', header: 'المسؤول', render: (it) => <span className="text-slate-600">{it.assignee}</span> },
    { key: 'blocks', header: 'يحجب الإقفال', align: 'center', render: (it) => it.blocksClose ? <Badge tone="red">نعم</Badge> : <Badge tone="slate">لا</Badge> },
  ]

  return (
    <Page
      screen={screen}
      icon={<AlarmClock className="w-4 h-4" />}
      actions={
        <Button variant={editMode ? 'success' : 'secondary'} icon={editMode ? <Save className="w-3.5 h-3.5" /> : <Pencil className="w-3.5 h-3.5" />} onClick={() => { setEditMode((v) => !v); if (editMode) notify('تم حفظ إعدادات المهل والتصعيد') }}>
          {editMode ? 'حفظ الإعدادات' : 'تحرير الإعدادات'}
        </Button>
      }
    >
      {flash && <Callout tone="emerald" icon={<CheckCircle2 className="w-3.5 h-3.5" />}>{flash}</Callout>}

      <div className="grid grid-cols-4 gap-3 shrink-0">
        <KpiCard label="إجمالي المفتوح" value={<Num value={totalOpen} kind="int" />} icon={<ListChecks className="w-4 h-4" />} tone="blue" context={<span>عبر <Num value={kinds.length} kind="int" /> نوعاً</span>} />
        <KpiCard label="إجمالي المتأخر" value={<Num value={totalOverdue} kind="int" tone={totalOverdue ? 'bad' : 'auto'} />} icon={<TrendingUp className="w-4 h-4" />} tone="red" context="تجاوز المهلة المعلنة" />
        <KpiCard label="أنواع تحجب الإقفال" value={<Num value={blockingKinds.length} kind="int" />} icon={<Lock className="w-4 h-4" />} tone="amber" context={<span>من أصل <Num value={kinds.length} kind="int" /></span>} />
        <KpiCard label="أنواع متجاوزة حالياً" value={<Num value={breachingKinds.length} kind="int" tone={breachingKinds.length ? 'bad' : 'auto'} />} icon={<ShieldAlert className="w-4 h-4" />} tone="red" />
      </div>

      <Callout className="shrink-0" tone="amber" icon={<ShieldAlert className="w-3.5 h-3.5" />} title="طوابير حاجبة للإقفال حالياً">
        {blockingKinds.length
          ? blockingKinds.map((k) => k.label).join(' · ')
          : 'لا يوجد نوع طابور حاجب للإقفال في الإعداد الحالي.'}
        {' '}— بند لم يُحلّ من هذه الأنواع يمنع إقفال الدورة إلا بتجاوز مسبَّب (§5.6).
      </Callout>

      <Card
        title="مدد الطوابير والتصعيد" icon={<Timer className="w-3.5 h-3.5" />} refId="§5.6" bodyClass="p-0" className="min-h-0"
        footer={<span className="text-[10px] text-slate-500">الصفوف الحمراء تجاوزت مهلتها الحالية — <RowCount n={kinds.length} label="نوع طابور" /></span>}
      >
        <DataTable cols={kindCols} rows={kinds} rowKey={(k) => k.code} rowTone={(k) => (overdueCount(k) > 0 ? 'danger' : undefined)} footer countLabel="نوع طابور" />
      </Card>

      <div className="grid grid-cols-5 gap-3 min-h-0">
        <Card title="مدد اعتماد المحطات" icon={<ListChecks className="w-3.5 h-3.5" />} refId="§5.6 / §1.6" bodyClass="p-0" className="min-h-0 col-span-2"
          footer={<span className="text-[10px] text-slate-500">هدف السلسلة الكاملة نحو إقفال خلال ≤<span className="num">3</span> أيام عمل عبر خمس محطات (§1.6).</span>}
        >
          <DataTable cols={stationCols} rows={stations} rowKey={(s) => s.role} footer countLabel="محطة" />
        </Card>

        <Card title="أقدم العناصر المتأخرة عبر كل الطوابير" icon={<History className="w-3.5 h-3.5" />} refId="T-7" bodyClass="p-0" className="min-h-0 col-span-3"
          footer={<span className="text-[10px] text-slate-500">مرتّبة تنازلياً حسب مقدار التجاوز عن مهلة نوع الطابور — <RowCount n={oldestOverdue.length} label="عنصر متأخر" /></span>}
        >
          <DataTable
            cols={oldestCols}
            rows={oldestOverdue}
            rowKey={(it) => it.id}
            rowTone={(it) => (it.blocksClose ? 'danger' : 'warn')}
            empty="لا توجد عناصر تجاوزت مهلتها حالياً"
          />
        </Card>
      </div>
    </Page>
  )
}
