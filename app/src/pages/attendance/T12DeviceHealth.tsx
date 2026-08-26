import { useRef, useState } from 'react'
import { HardDrive, Radio, AlertTriangle, BellRing, CheckCircle2, Plus, Trash2, Activity, MapPinned } from 'lucide-react'
import { Page, Control, ControlSelect, Timeline } from '../../ui/Page'
import { Card, KpiCard, Callout } from '../../ui/Card'
import { DataTable, RowCount, type Col } from '../../ui/DataTable'
import { Badge, StatusDot, type Tone } from '../../ui/Badge'
import { Num, Code } from '../../ui/Num'
import { Button, IconButton } from '../../ui/Button'
import { Drawer } from '../../ui/Modal'
import { Field, Input, Select } from '../../ui/Field'
import type { ScreenDef } from '../../nav/screens'
import { DEVICES, type Device } from '../../data/attendance'
import { SITES, siteById, ROLES } from '../../data/core'
import { seeded, cn } from '../../lib/utils'
import { fmtDateTime } from '../../lib/format'

const STATUS_TONE: Record<Device['status'], Tone> = { 'سليم': 'emerald', 'تحذير': 'amber', 'صامت': 'red' }
const ALERT_ROLES = [...ROLES, 'مدير العمليات'] as const

function hashCode(s: string): number {
  let h = 0
  for (let i = 0; i < s.length; i++) h = (h * 31 + s.charCodeAt(i)) >>> 0
  return h || 1
}

/** 24 hourly buckets, oldest → now, left → right (time axis stays LTR). Silent hours render flat. */
function buildHourlySeries(d: Device): number[] {
  const rnd = seeded(hashCode(d.serial))
  const dead = Math.min(24, Math.round(d.silentHours))
  const live = 24 - dead
  if (live <= 0) return Array.from({ length: 24 }, () => 0)
  const weights = Array.from({ length: live }, () => 0.25 + rnd())
  const sum = weights.reduce((a, b) => a + b, 0) || 1
  const series = weights.map((w) => Math.round((w / sum) * d.punches24h))
  const diff = d.punches24h - series.reduce((a, b) => a + b, 0)
  if (series.length) series[series.length - 1] += diff
  return [...series, ...Array.from({ length: dead }, () => 0)]
}

function Sparkline({ data, tone, width = 96, height = 22 }: { data: number[]; tone: 'emerald' | 'amber' | 'red'; width?: number; height?: number }) {
  const max = Math.max(1, ...data)
  const bw = width / data.length
  const fill = tone === 'red' ? 'fill-red-400' : tone === 'amber' ? 'fill-amber-500' : 'fill-emerald-500'
  return (
    <svg viewBox={`0 0 ${width} ${height}`} width={width} height={height} className="block shrink-0">
      {data.map((v, i) => {
        const h = v === 0 ? 1 : Math.max(2, (v / max) * (height - 2))
        return <rect key={i} x={i * bw} y={height - h} width={Math.max(1.5, bw - 1)} className={cn(v === 0 ? 'fill-slate-200' : fill)} height={h} />
      })}
    </svg>
  )
}

function buildPullHistory(d: Device) {
  const rnd = seeded(hashCode(d.serial) + 5)
  const base = new Date(d.lastPull.replace(' ', 'T') + ':00')
  let failuresLeft = d.failures
  const items = Array.from({ length: 6 }, (_, i) => {
    const t = new Date(base.getTime() - i * 15 * 60000)
    const fail = failuresLeft > 0 && rnd() < 0.55
    if (fail) failuresLeft--
    const p = (n: number) => String(n).padStart(2, '0')
    const ts = `${t.getFullYear()}-${p(t.getMonth() + 1)}-${p(t.getDate())} ${p(t.getHours())}:${p(t.getMinutes())}`
    return { time: ts, title: fail ? 'سحب فاشل' : 'سحب ناجح', tone: fail ? 'red' as const : 'emerald' as const, body: fail ? 'انتهت المهلة — لا استجابة من الجهاز' : `${Math.floor(rnd() * 40) + 4} بصمة جديدة` }
  })
  return items.reverse()
}

type AlertRule = { id: string; thresholdHours: number; role: string; enabled: boolean }
const DEFAULT_RULES: AlertRule[] = [
  { id: 'RULE-1', thresholdHours: 6, role: 'مشرف الموقع', enabled: true },
  { id: 'RULE-2', thresholdHours: 24, role: 'مدير العمليات', enabled: true },
  { id: 'RULE-3', thresholdHours: 48, role: 'مدير النظام', enabled: true },
]

export default function Screen({ screen }: { screen: ScreenDef }) {
  const [siteFilter, setSiteFilter] = useState('الكل')
  const [statusFilter, setStatusFilter] = useState('الكل')
  const [drawerSerial, setDrawerSerial] = useState<string | null>(null)
  const [rules, setRules] = useState<AlertRule[]>(DEFAULT_RULES)
  const [confirm, setConfirm] = useState<string | null>(null)
  /** Monotonic — a rule id never collides after a delete, and never uses Date.now(). */
  const ruleSeq = useRef(DEFAULT_RULES.length)

  const flash = (msg: string) => { setConfirm(msg); setTimeout(() => setConfirm(null), 2800) }

  const silentDevices = DEVICES.filter((d) => d.status === 'صامت')
  const filtered = DEVICES.filter((d) => (siteFilter === 'الكل' || d.siteId === siteFilter) && (statusFilter === 'الكل' || d.status === statusFilter))
  const drawerDevice = drawerSerial ? DEVICES.find((d) => d.serial === drawerSerial) ?? null : null

  const totalPunches = DEVICES.reduce((a, d) => a + d.punches24h, 0)
  const warnCount = DEVICES.filter((d) => d.status === 'تحذير').length

  function ruleFor(hours: number): AlertRule | undefined {
    return rules.filter((r) => r.enabled && hours >= r.thresholdHours).sort((a, b) => b.thresholdHours - a.thresholdHours)[0]
  }

  function notifyNow(d: Device) {
    const rule = ruleFor(d.silentHours)
    flash(rule ? `تم إعلام «${rule.role}» بأن ${d.serial} صامت منذ ${d.silentHours} ساعة (قاعدة ${rule.thresholdHours}س)` : `${d.serial} لم يتجاوز الصمت أي عتبة تنبيه بعد`)
  }

  function updateRule(id: string, patch: Partial<AlertRule>) { setRules((rs) => rs.map((r) => r.id === id ? { ...r, ...patch } : r)) }
  function addRule() {
    ruleSeq.current += 1
    const id = `RULE-${ruleSeq.current}`
    setRules((rs) => [...rs, { id, thresholdHours: 12, role: 'مشرف الموقع', enabled: true }])
  }
  function removeRule(id: string) { setRules((rs) => rs.filter((r) => r.id !== id)) }

  const siteRollup = SITES.map((s) => {
    const ds = DEVICES.filter((d) => d.siteId === s.id)
    const silent = ds.filter((d) => d.status === 'صامت').length
    const warn = ds.filter((d) => d.status === 'تحذير').length
    const overall: Device['status'] = silent > 0 ? 'صامت' : warn > 0 ? 'تحذير' : 'سليم'
    return { site: s, count: ds.length, punches: ds.reduce((a, d) => a + d.punches24h, 0), silent, warn, overall }
  }).filter((r) => r.count > 0)

  const cols: Col<Device>[] = [
    { key: 'status', header: 'الحالة', width: '100px', render: (d) => <span className="inline-flex items-center gap-1.5"><StatusDot tone={STATUS_TONE[d.status]} pulse={d.status !== 'سليم'} /><Badge tone={STATUS_TONE[d.status]}>{d.status}</Badge></span> },
    { key: 'device', header: 'الجهاز', sticky: true, width: '170px', render: (d) => (<div><div className="font-bold text-slate-800"><Code>{d.serial}</Code></div><div className="text-[10px] text-slate-500">{d.model}</div></div>) },
    { key: 'site', header: 'الموقع', render: (d) => <Badge tone={siteById(d.siteId).tone}>{siteById(d.siteId).name}</Badge> },
    { key: 'pull', header: 'آخر سحب ناجح', render: (d) => <Code className={d.status === 'صامت' ? 'text-red-600 font-bold' : ''}>{fmtDateTime(d.lastPull)}</Code> },
    { key: 'punches', header: 'بصمات آخر 24 ساعة', numeric: true, render: (d) => <Num value={d.punches24h} kind="int" tone={d.punches24h === 0 ? 'bad' : 'auto'} /> },
    { key: 'spark', header: 'نمط آخر 24 ساعة', render: (d) => <Sparkline data={buildHourlySeries(d)} tone={d.status === 'صامت' ? 'red' : d.status === 'تحذير' ? 'amber' : 'emerald'} /> },
    { key: 'failures', header: 'الإخفاقات', numeric: true, render: (d) => <Num value={d.failures} kind="int" tone={d.failures > 0 ? 'bad' : 'muted'} /> },
    { key: 'silent', header: 'صامت منذ', numeric: true, render: (d) => d.silentHours > 0 ? <Num value={d.silentHours} kind="int" suffix=" س" tone="bad" bold /> : <span className="num text-slate-400">—</span> },
  ]

  const rollupCols: Col<(typeof siteRollup)[number]>[] = [
    { key: 'site', header: 'الموقع', render: (r) => <Badge tone={r.site.tone}>{r.site.name}</Badge> },
    { key: 'count', header: 'عدد الأجهزة', numeric: true, render: (r) => <Num value={r.count} kind="int" /> },
    { key: 'punches', header: 'إجمالي بصمات 24 ساعة', numeric: true, render: (r) => <Num value={r.punches} kind="int" /> },
    { key: 'warn', header: 'أجهزة بتحذير', numeric: true, render: (r) => <Num value={r.warn} kind="int" tone={r.warn ? 'bad' : 'muted'} /> },
    { key: 'silentn', header: 'أجهزة صامتة', numeric: true, render: (r) => <Num value={r.silent} kind="int" tone={r.silent ? 'bad' : 'good'} /> },
    { key: 'overall', header: 'الحالة العامة', render: (r) => <Badge tone={STATUS_TONE[r.overall]}>{r.overall}</Badge> },
  ]

  return (
    <Page
      screen={screen}
      icon={<HardDrive className="w-4 h-4" />}
      toolbar={
        <>
          <Control label="الموقع">
            <ControlSelect value={siteFilter} onChange={(e) => setSiteFilter(e.target.value)}>
              <option value="الكل">كل المواقع</option>
              {SITES.map((s) => <option key={s.id} value={s.id}>{s.name}</option>)}
            </ControlSelect>
          </Control>
          <Control label="الحالة">
            <ControlSelect value={statusFilter} onChange={(e) => setStatusFilter(e.target.value)}>
              <option value="الكل">كل الحالات</option>
              <option value="سليم">سليم</option>
              <option value="تحذير">تحذير</option>
              <option value="صامت">صامت</option>
            </ControlSelect>
          </Control>
        </>
      }
    >
      {confirm && <Callout tone="emerald" icon={<CheckCircle2 className="w-3.5 h-3.5" />}>{confirm}</Callout>}

      {silentDevices.length > 0 && (
        <Callout tone="red" icon={<AlertTriangle className="w-4 h-4" />} title={`${silentDevices.length} جهاز صامت — لا يمكن تمييزه عن موقع بلا حضور (§7.7)`}>
          <div className="space-y-1.5 mt-1">
            {silentDevices.map((d) => (
              <div key={d.serial} className="flex items-center justify-between gap-2 bg-white/70 border border-red-200 rounded px-2 py-1.5 flex-wrap">
                <span className="flex items-center gap-2">
                  <StatusDot tone="red" pulse />
                  <Code className="font-bold">{d.serial}</Code>
                  <Badge tone={siteById(d.siteId).tone}>{siteById(d.siteId).name}</Badge>
                  <span className="text-[11px] text-red-800">{d.location} — آخر سحب <Code>{fmtDateTime(d.lastPull)}</Code> — صامت منذ <Num value={d.silentHours} kind="int" suffix=" ساعة" tone="bad" bold /></span>
                </span>
                <span className="flex items-center gap-1.5">
                  <Button variant="danger" icon={<BellRing className="w-3 h-3" />} onClick={() => notifyNow(d)}>إعلام الآن</Button>
                  <Button variant="secondary" onClick={() => setDrawerSerial(d.serial)}>التفاصيل</Button>
                </span>
              </div>
            ))}
          </div>
        </Callout>
      )}

      <div className="shrink-0 grid grid-cols-5 gap-3">
        <KpiCard label="إجمالي الأجهزة" value={<Num value={DEVICES.length} kind="int" />} icon={<HardDrive className="w-4 h-4" />} tone="blue" />
        <KpiCard label="سليم" value={<Num value={DEVICES.length - silentDevices.length - warnCount} kind="int" tone="good" />} icon={<CheckCircle2 className="w-4 h-4" />} tone="emerald" />
        <KpiCard label="تحذير" value={<Num value={warnCount} kind="int" tone={warnCount ? 'bad' : 'muted'} />} icon={<Radio className="w-4 h-4" />} tone="amber" />
        <KpiCard label="صامت" value={<Num value={silentDevices.length} kind="int" tone={silentDevices.length ? 'bad' : 'good'} />} icon={<AlertTriangle className="w-4 h-4" />} tone="red" />
        <KpiCard label="بصمات الأسطول — 24 ساعة" value={<Num value={totalPunches} kind="int" />} icon={<Activity className="w-4 h-4" />} tone="purple" />
      </div>

      <Card className="shrink-0" title="حالة كل جهاز" icon={<HardDrive className="w-3.5 h-3.5" />} refId="§7.7" dense>
        <DataTable
          cols={cols} rows={filtered} rowKey={(d) => d.serial} onRowClick={(d) => setDrawerSerial(d.serial)}
          rowTone={(d) => d.status === 'صامت' ? 'danger' : d.status === 'تحذير' ? 'warn' : undefined}
          footer countLabel="جهاز"
        />
      </Card>

      <div className="shrink-0 grid grid-cols-2 gap-3">
        <Card title="تجميع حسب الموقع" icon={<MapPinned className="w-3.5 h-3.5" />} dense footer={<RowCount n={siteRollup.length} label="موقع" />}>
          <DataTable cols={rollupCols} rows={siteRollup} rowKey={(r) => r.site.id} stickyHead={false} />
        </Card>

        <Card
          title="قواعد التنبيه — صمت الجهاز" icon={<BellRing className="w-3.5 h-3.5" />} refId="§7.7"
          actions={<Button variant="secondary" icon={<Plus className="w-3 h-3" />} onClick={addRule}>إضافة قاعدة</Button>}
          footer={<Button variant="primary" className="mr-auto" onClick={() => flash('تم حفظ قواعد التنبيه')}>حفظ القواعد</Button>}
        >
          <p className="text-[11px] text-slate-500 mb-2">جهاز صامت منذ أكثر من العتبة يُطلق إشعاراً تلقائياً للدور المحدد — لأن جهازاً صامتاً لا يمكن تمييزه عن موقع بلا حضور.</p>
          <div className="space-y-1.5">
            {rules.map((r) => (
              <div key={r.id} className="flex items-center gap-2 border border-slate-200 rounded px-2 py-1.5 bg-slate-50 flex-wrap">
                <span className="text-[11px] text-slate-600 shrink-0">صامت لأكثر من</span>
                <Input numeric type="number" min={1} max={168} value={r.thresholdHours} onChange={(e) => updateRule(r.id, { thresholdHours: Number(e.target.value) || 1 })} className="w-16 py-1" />
                <span className="text-[11px] text-slate-600 shrink-0">ساعة ← إشعار</span>
                <Select value={r.role} onChange={(e) => updateRule(r.id, { role: e.target.value })} className="flex-1 py-1 min-w-[110px]">
                  {ALERT_ROLES.map((role) => <option key={role} value={role}>{role}</option>)}
                </Select>
                <label className="flex items-center gap-1 text-[10px] text-slate-500 shrink-0">
                  <input type="checkbox" checked={r.enabled} onChange={(e) => updateRule(r.id, { enabled: e.target.checked })} className="w-3.5 h-3.5" /> مفعّلة
                </label>
                <IconButton icon={<Trash2 className="w-3.5 h-3.5" />} onClick={() => removeRule(r.id)} />
              </div>
            ))}
            {rules.length === 0 && <p className="text-[11px] text-slate-400 text-center py-4">لا قواعد — أضف قاعدة لتفعيل التنبيه</p>}
          </div>
        </Card>
      </div>

      <Drawer open={!!drawerDevice} onClose={() => setDrawerSerial(null)} title={drawerDevice ? `${drawerDevice.serial} — ${drawerDevice.model}` : ''} icon={<HardDrive className="w-4 h-4" />}>
        {drawerDevice && (
          <>
            <div className="flex items-center justify-between">
              <Badge tone={STATUS_TONE[drawerDevice.status]}>{drawerDevice.status}</Badge>
              <Sparkline data={buildHourlySeries(drawerDevice)} tone={drawerDevice.status === 'صامت' ? 'red' : drawerDevice.status === 'تحذير' ? 'amber' : 'emerald'} width={180} height={40} />
            </div>
            <div className="grid grid-cols-2 gap-2 text-[11px]">
              <Field label="الموقع"><div className="fld bg-slate-50">{siteById(drawerDevice.siteId).name}</div></Field>
              <Field label="الموضع الفعلي"><div className="fld bg-slate-50">{drawerDevice.location}</div></Field>
              <Field label="الإصدار"><div className="fld bg-slate-50"><Code>{drawerDevice.firmware}</Code></div></Field>
              <Field label="آخر سحب ناجح"><div className="fld bg-slate-50"><Code>{fmtDateTime(drawerDevice.lastPull)}</Code></div></Field>
              <Field label="بصمات آخر 24 ساعة"><div className="fld bg-slate-50"><Num value={drawerDevice.punches24h} kind="int" /></div></Field>
              <Field label="الإخفاقات"><div className="fld bg-slate-50"><Num value={drawerDevice.failures} kind="int" tone={drawerDevice.failures ? 'bad' : 'muted'} /></div></Field>
            </div>
            {drawerDevice.silentHours > 0 && (
              <Callout tone="red" icon={<AlertTriangle className="w-3.5 h-3.5" />}>صامت منذ <Num value={drawerDevice.silentHours} kind="int" suffix=" ساعة" tone="bad" bold /> — القاعدة المطبَّقة: {ruleFor(drawerDevice.silentHours)?.role ?? 'لا عتبة بعد'}</Callout>
            )}
            <div>
              <div className="lbl mb-1">سجل آخر عمليات السحب</div>
              <Timeline items={buildPullHistory(drawerDevice)} />
            </div>
            <Button variant="danger" className="w-full" icon={<BellRing className="w-3.5 h-3.5" />} onClick={() => notifyNow(drawerDevice)}>تفعيل تنبيه الآن</Button>
          </>
        )}
      </Drawer>
    </Page>
  )
}
