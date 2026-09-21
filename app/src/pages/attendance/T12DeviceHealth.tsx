import { useRef, useState } from 'react'
import { HardDrive, AlertTriangle, BellRing, CheckCircle2, Plus, Trash2, Activity, MapPinned, DownloadCloud } from 'lucide-react'
import { Page, Control, ControlSelect, EmptyState } from '../../ui/Page'
import { Card, KpiCard, Callout } from '../../ui/Card'
import { DataTable, RowCount, type Col } from '../../ui/DataTable'
import { Pager } from '../../ui/Pager'
import { Badge, StatusDot, type Tone } from '../../ui/Badge'
import { Num, Code } from '../../ui/Num'
import { Button, IconButton } from '../../ui/Button'
import { Drawer } from '../../ui/Modal'
import { Field, Input, Select } from '../../ui/Field'
import type { ScreenDef } from '../../nav/screens'
import { Hours, type DeviceAlertKind, type DevicePullStatus } from '@tajwal/contracts'
import { useDeviceHealth, usePullDevice, type DeviceHealthParams, type DeviceHealthRow } from '../../api/devices'
import { fmtDateTime } from '../../lib/format'
import { usePage } from '../../api/query-plumbing'

/**
 * T-12 — صحة الأجهزة. WIRED (P3-T17): `GET /api/devices/health`
 * (`useDeviceHealth`, `packages/contracts/src/attendance/device.ts`'s
 * `DeviceHealthResponse`). The fleet's truth is the payload — the prototype's
 * static `DEVICES` array, its seeded sparkline series and its fabricated
 * pull-history timeline are deleted, not commented out.
 *
 * PD-154: `awaiting_credentials`, `not_polled` and a genuinely `silent` device
 * are THREE different readings, never two, never «سليم» — see `statusOf`.
 * `clock_drift` has no detector this phase, so no state is rendered for it.
 */

/** The three PD-154 readings plus the two carry-overs, in precedence order. */
type DeviceStatus = 'بانتظار بيانات الدخول' | 'لم يُسحب بعد' | 'صامت' | 'تحذير' | 'سليم'

function statusOf(row: DeviceHealthRow): DeviceStatus {
  // `not_polled` FIRST: a client/export device has no credentials either, and it
  // is not «awaiting» anything — nobody will ever poll it (device.ts:304-315).
  if (row.silence.state === 'not_polled') return 'لم يُسحب بعد'
  // The discriminant, not `has_credentials`: the two agree today, but the contract's
  // authority for «awaiting» is the silence variant (device.ts:288-300).
  if (row.silence.state === 'awaiting_credentials' || row.has_credentials === false) return 'بانتظار بيانات الدخول'
  if (row.breaches_silent_hours) return 'صامت'
  if (row.consecutive_failures > 0) return 'تحذير'
  return 'سليم'
}

const STATUS_TONE: Record<DeviceStatus, Tone> = {
  'سليم': 'emerald',
  'تحذير': 'orange',
  'صامت': 'red',
  'بانتظار بيانات الدخول': 'amber',
  'لم يُسحب بعد': 'slate',
}

const CONNECTION_LABEL: Record<DeviceHealthRow['connection'], string> = {
  pull: 'سحب (BioTime)',
  export_file: 'ملف تصدير',
  client_device: 'جهاز العميل',
  none: 'بلا اتصال',
}

const PULL_STATUS_LABEL: Record<DevicePullStatus, string> = {
  succeeded: 'ناجح',
  failed: 'فاشل',
  skipped_no_credentials: 'مُتخطّى — لا بيانات دخول',
  running: 'جارٍ',
}

const ALERT_KIND_LABEL: Record<DeviceAlertKind, string> = {
  no_credentials: 'لا توجد بيانات دخول',
  silent: 'صمت الجهاز',
  pull_failed: 'فشل السحب',
  clock_drift: 'انحراف الساعة',
}

/** `{ seconds }` → display string through the contracts' own decimal walk (INV-5). */
function hoursDisplay(seconds: number): string {
  return Hours.fromSeconds(seconds).toDecimalHours().toDecimalPlaces(1).toString()
}

/** «صامت منذ» exists only on the variants that carry `silent_for` — never on `not_polled`. */
function silentForOf(row: DeviceHealthRow): string | null {
  return row.silence.state === 'not_polled' ? null : hoursDisplay(row.silence.silent_for.seconds)
}

/** Page-local role list for the alert-rules editor (was `[...ROLES, 'مدير العمليات']`). */
const ALERT_ROLES = [
  'محاسب رواتب', 'مهندس قسم', 'مشرف موقع', 'مدير الموارد البشرية',
  'محاسب فوترة', 'مدقّق داخلي', 'مدخل بيانات', 'ممثل العميل', 'مدير النظام',
  'مدير العمليات',
] as const

type AlertRule = { id: string; thresholdHours: number; role: string; enabled: boolean }
const DEFAULT_RULES: AlertRule[] = [
  { id: 'RULE-1', thresholdHours: 6, role: 'مشرف الموقع', enabled: true },
  { id: 'RULE-2', thresholdHours: 24, role: 'مدير العمليات', enabled: true },
  { id: 'RULE-3', thresholdHours: 48, role: 'مدير النظام', enabled: true },
]

type HealthStatus = NonNullable<DeviceHealthParams['status']>
const STATUS_FILTER_OPTIONS: readonly { value: HealthStatus; label: DeviceStatus }[] = [
  { value: 'healthy', label: 'سليم' },
  { value: 'warning', label: 'تحذير' },
  { value: 'silent', label: 'صامت' },
  { value: 'awaiting_credentials', label: 'بانتظار بيانات الدخول' },
  { value: 'not_polled', label: 'لم يُسحب بعد' },
]

export default function Screen({ screen }: { screen: ScreenDef }) {
  const [siteFilter, setSiteFilter] = useState('الكل')
  const [statusFilter, setStatusFilter] = useState<'الكل' | HealthStatus>('الكل')
  const [drawerSerial, setDrawerSerial] = useState<string | null>(null)
  const [rules, setRules] = useState<AlertRule[]>(DEFAULT_RULES)
  const [toast, setToast] = useState<{ msg: string; tone: 'emerald' | 'red' } | null>(null)
  /** Monotonic — a rule id never collides after a delete, and never uses Date.now(). */
  const ruleSeq = useRef(DEFAULT_RULES.length)
  const toastTimer = useRef<ReturnType<typeof setTimeout> | null>(null)
  const { page, limit, setPage, resetPage } = usePage()

  const healthQuery = useDeviceHealth({
    site: siteFilter === 'الكل' ? undefined : siteFilter,
    status: statusFilter === 'الكل' ? undefined : statusFilter,
    page,
    limit,
  })
  const pullDevice = usePullDevice()
  const data = healthQuery.data ?? null
  const rows = data?.rows ?? []

  const flash = (msg: string, tone: 'emerald' | 'red' = 'emerald') => {
    if (toastTimer.current) clearTimeout(toastTimer.current)
    setToast({ msg, tone })
    toastTimer.current = setTimeout(() => setToast(null), 2800)
  }

  const breachingRows = rows.filter((d) => d.breaches_silent_hours)
  const siteNameById = new Map(rows.map((d) => [d.site_id, d.site_name_ar]))
  const siteOptions = Object.keys(data?.totals.by_site ?? {}).map((id) => [id, siteNameById.get(id) ?? id] as const)
  const drawerDevice = drawerSerial ? rows.find((d) => d.serial === drawerSerial) ?? null : null

  function notifyNow(d: DeviceHealthRow) {
    const silent = silentForOf(d)
    flash(
      d.applied_rule
        ? `تم إعلام الدور المحدد بأن ${d.name} (${d.serial}) ${statusOf(d)}${silent ? ` منذ ${silent} ساعة` : ''} (قاعدة الصمت: ${d.applied_rule.silent_hours} س)`
        : `${d.name} (${d.serial}) — لا توجد قاعدة صمت مطبَّقة`,
    )
  }

  function pullNow(d: DeviceHealthRow) {
    pullDevice.mutate(d.device_id, {
      // gate.md §3a item 10: the pull «reports it honestly» — the row the server returns is the
      // report. An uncredentialed device answers `skipped_no_credentials`, and that is not a success.
      onSuccess: (row) =>
        flash(
          `${d.name} (${d.serial}) — ${PULL_STATUS_LABEL[row.status]}${row.error ? ` — ${row.error}` : ''}`,
          row.status === 'succeeded' ? 'emerald' : 'red',
        ),
      onError: (err) => flash(`تعذّر طلب السحب لـ ${d.name} (${d.serial}) — ${err.messageAr || err.messageEn || 'خطأ غير متوقع'}`, 'red'),
    })
  }

  function updateRule(id: string, patch: Partial<AlertRule>) { setRules((rs) => rs.map((r) => r.id === id ? { ...r, ...patch } : r)) }
  function addRule() {
    ruleSeq.current += 1
    const id = `RULE-${ruleSeq.current}`
    setRules((rs) => [...rs, { id, thresholdHours: 12, role: 'مشرف الموقع', enabled: true }])
  }
  function removeRule(id: string) { setRules((rs) => rs.filter((r) => r.id !== id)) }

  /** «ملخص حسب الموقع» — the server's full-set by-site totals, not page rows. */
  const siteRollup = Object.entries(data?.totals.by_site ?? {}).map(([siteId, totals]) => ({
    siteId,
    name: siteNameById.get(siteId) ?? siteId,
    count: totals.total,
    breaching: totals.breaching,
  }))

  const cols: Col<DeviceHealthRow>[] = [
    {
      key: 'status', header: 'الحالة', width: '150px', render: (d) => {
        const status = statusOf(d)
        return <span className="inline-flex items-center gap-1.5"><StatusDot tone={STATUS_TONE[status]} pulse={status !== 'سليم'} /><Badge tone={STATUS_TONE[status]}>{status}</Badge></span>
      },
    },
    { key: 'device', header: 'الجهاز', sticky: true, width: '170px', render: (d) => (<div><div className="font-bold text-slate-800">{d.name}</div><div className="text-[10px] text-slate-500"><Code>{d.serial}</Code></div></div>) },
    { key: 'site', header: 'الموقع', render: (d) => <Badge tone="slate">{d.site_name_ar}</Badge> },
    {
      key: 'pull', header: 'آخر سحب ناجح', render: (d) => d.last_success
        ? <Code className={d.breaches_silent_hours ? 'text-red-600 font-bold' : ''}>{fmtDateTime(d.last_success.finished_at ?? d.last_success.started_at)}</Code>
        : <span className="text-[11px] text-slate-400">لم ينجح سحب بعد</span>,
    },
    { key: 'silent', header: 'صامت منذ', numeric: true, render: (d) => { const s = silentForOf(d); return s === null ? <span className="text-[11px] text-slate-400">—</span> : <Num value={s} kind="num" suffix=" ساعة" tone={d.breaches_silent_hours ? 'bad' : 'muted'} /> } },
    { key: 'connection', header: 'الاتصال', render: (d) => <span className="text-[11px] text-slate-600">{CONNECTION_LABEL[d.connection]}</span> },
    { key: 'punches', header: 'بصمات آخر 24 ساعة', numeric: true, render: (d) => <Num value={d.punches_last_24h} kind="int" tone={d.punches_last_24h === 0 ? 'bad' : 'auto'} /> },
    { key: 'failures', header: 'الإخفاقات المتتالية', numeric: true, render: (d) => <Num value={d.consecutive_failures} kind="int" tone={d.consecutive_failures > 0 ? 'bad' : 'muted'} /> },
    { key: 'skipped', header: 'سحوب متخطاة', numeric: true, render: (d) => <Num value={d.skipped_pulls_since_success} kind="int" tone={d.skipped_pulls_since_success > 0 ? 'bad' : 'muted'} /> },
    { key: 'alerts', header: 'تنبيهات مفتوحة', numeric: true, render: (d) => <Num value={d.open_alerts.length} kind="int" tone={d.open_alerts.length > 0 ? 'bad' : 'muted'} /> },
    {
      key: 'rule', header: 'قاعدة الصمت المطبَّقة', render: (d) => d.applied_rule
        ? <span className="text-[11px] text-slate-600">قاعدة الصمت: <Num value={d.applied_rule.silent_hours} kind="int" suffix=" س" /></span>
        : <span className="text-[11px] text-slate-400">لا توجد قاعدة</span>,
    },
  ]

  const rollupCols: Col<(typeof siteRollup)[number]>[] = [
    { key: 'site', header: 'الموقع', render: (r) => <Badge tone="slate">{r.name}</Badge> },
    { key: 'count', header: 'عدد الأجهزة', numeric: true, render: (r) => <Num value={r.count} kind="int" /> },
    { key: 'breaching', header: 'تتجاوز حد الصمت', numeric: true, render: (r) => <Num value={r.breaching} kind="int" tone={r.breaching ? 'bad' : 'good'} /> },
  ]

  const kpiValue = (node: React.ReactNode) => (data ? node : <span className="text-slate-300">—</span>)

  return (
    <Page
      screen={screen}
      icon={<HardDrive className="w-4 h-4" />}
      toolbar={
        <>
          <Control label="الموقع">
            <ControlSelect value={siteFilter} onChange={(e) => { resetPage(); setSiteFilter(e.target.value) }}>
              <option value="الكل">كل المواقع</option>
              {siteOptions.map(([id, name]) => <option key={id} value={id}>{name}</option>)}
            </ControlSelect>
          </Control>
          <Control label="الحالة">
              <ControlSelect value={statusFilter} onChange={(e) => { resetPage(); setStatusFilter(e.target.value as 'الكل' | HealthStatus) }}>
              <option value="الكل">كل الحالات</option>
              {STATUS_FILTER_OPTIONS.map((s) => <option key={s.value} value={s.value}>{s.label}</option>)}
            </ControlSelect>
          </Control>
        </>
      }
    >
      {toast && <Callout tone={toast.tone} icon={<CheckCircle2 className="w-3.5 h-3.5" />}>{toast.msg}</Callout>}

      {data && data.totals.breaching_count > 0 && (
        <Callout tone="red" icon={<AlertTriangle className="w-4 h-4" />} title={`${data.totals.breaching_count} جهاز تجاوز حد الصمت — لا يمكن تمييزه عن موقع بلا حضور (§7.7)`}>
          <div className="space-y-1.5 mt-1">
            {breachingRows.map((d) => (
              <div key={d.serial} className="flex items-center justify-between gap-2 bg-white/70 border border-red-200 rounded px-2 py-1.5 flex-wrap">
                <span className="flex items-center gap-2">
                  <StatusDot tone="red" pulse />
                  <span className="font-bold">{d.name}</span>
                  <Code className="text-[10px]">{d.serial}</Code>
                  <Badge tone="slate">{d.site_name_ar}</Badge>
                  {/* PD-154: the banner names the device's OWN reading — an uncredentialed device is never «صامت» here */}
                  <Badge tone={STATUS_TONE[statusOf(d)]}>{statusOf(d)}</Badge>
                  <span className="text-[11px] text-red-800">
                    {silentForOf(d) !== null && <>منذ <Num value={silentForOf(d)!} kind="num" suffix=" ساعة" tone="bad" bold /></>}
                    {d.applied_rule && <> — قاعدة الصمت: <Num value={d.applied_rule.silent_hours} kind="int" suffix=" س" /></>}
                  </span>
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

      <div className="shrink-0 grid grid-cols-4 gap-3">
        <KpiCard label="إجمالي الأجهزة" value={kpiValue(<Num value={data?.total_row_count ?? 0} kind="int" />)} icon={<HardDrive className="w-4 h-4" />} tone="blue" />
        <KpiCard label="بصمات آخر 24 ساعة" value={kpiValue(<Num value={data?.totals.punches_last_24h ?? 0} kind="int" />)} icon={<Activity className="w-4 h-4" />} tone="purple" />
        <KpiCard label="تنبيهات مفتوحة" value={kpiValue(<Num value={data?.totals.open_alerts ?? 0} kind="int" tone={data?.totals.open_alerts ? 'bad' : 'muted'} />)} icon={<BellRing className="w-4 h-4" />} tone="amber" />
        <KpiCard label="تتجاوز حد الصمت" value={kpiValue(<Num value={data?.totals.breaching_count ?? 0} kind="int" tone={data?.totals.breaching_count ? 'bad' : 'good'} />)} icon={<AlertTriangle className="w-4 h-4" />} tone="red" />
      </div>

      <div className="shrink-0 grid grid-cols-3 gap-3">
        <div className="border border-amber-200 rounded p-2 bg-amber-50"><div className="micro">بانتظار بيانات الدخول</div>{data ? <Num value={data.totals.awaiting_credentials} kind="int" bold className="text-base" tone={data.totals.awaiting_credentials ? 'bad' : 'muted'} /> : <span className="text-slate-300">—</span>}</div>
        <div className="border border-slate-200 rounded p-2 bg-slate-50"><div className="micro">لم يُسحب بعد</div>{data ? <Num value={data.totals.not_polled} kind="int" bold className="text-base" /> : <span className="text-slate-300">—</span>}</div>
        <div className="border border-slate-200 rounded p-2 bg-slate-50"><div className="micro">لم ينجح سحبه قط</div>{data ? <Num value={data.totals.never_succeeded} kind="int" bold className="text-base" tone={data.totals.never_succeeded ? 'bad' : 'muted'} /> : <span className="text-slate-300">—</span>}</div>
      </div>

      <Card
        className="shrink-0" title="حالة كل جهاز" icon={<HardDrive className="w-3.5 h-3.5" />} refId="§7.7" dense
        footer={data && (
          <span className="flex items-center justify-between gap-3">
            <RowCount n={data.total_row_count} label="جهاز" />
            <Pager page={page} limit={limit} totalRowCount={data.total_row_count} onPage={setPage} />
          </span>
        )}
      >
        {healthQuery.isPending ? (
          <div className="p-2 space-y-1.5 animate-pulse">
            {Array.from({ length: 5 }).map((_, i) => <div key={i} className="h-9 bg-slate-100 rounded" />)}
          </div>
        ) : healthQuery.isError ? (
          <Callout tone="red" title="تعذّر تحميل صحة الأجهزة" icon={<AlertTriangle className="w-3.5 h-3.5" />} className="m-3">
            {healthQuery.error.messageAr || healthQuery.error.messageEn || 'تعذّر الاتصال بالخادم'}
            {healthQuery.error.traceId && <span className="block num text-[10px] mt-1 opacity-70">trace: {healthQuery.error.traceId}</span>}
          </Callout>
        ) : rows.length === 0 ? (
          <EmptyState title="لا توجد أجهزة" hint="لم يُرجع الخادم أي جهاز في النطاق الحالي." />
        ) : (
          <DataTable
            cols={cols} rows={[...rows]} rowKey={(d) => d.serial} onRowClick={(d) => setDrawerSerial(d.serial)}
            rowTone={(d) => statusOf(d) === 'صامت' ? 'danger' : statusOf(d) === 'تحذير' ? 'warn' : undefined}
            totals={data?.totals}
            totalRowCount={data?.total_row_count}
            footer
            countLabel="جهاز"
          />
        )}
      </Card>

      <div className="shrink-0 grid grid-cols-2 gap-3">
        <Card title="ملخص حسب الموقع" icon={<MapPinned className="w-3.5 h-3.5" />} dense footer={data && <RowCount n={siteRollup.length} label="موقع" />}>
          {healthQuery.isPending ? (
            <div className="p-2 space-y-1.5 animate-pulse">
              {Array.from({ length: 3 }).map((_, i) => <div key={i} className="h-8 bg-slate-100 rounded" />)}
            </div>
          ) : (
            <DataTable cols={rollupCols} rows={siteRollup} rowKey={(r) => r.siteId} stickyHead={false} />
          )}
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

      <Drawer open={!!drawerDevice} onClose={() => setDrawerSerial(null)} title={drawerDevice ? `${drawerDevice.name} (${drawerDevice.serial})` : ''} icon={<HardDrive className="w-4 h-4" />}>
        {drawerDevice && (
          <>
            <div className="flex items-center justify-between">
              <Badge tone={STATUS_TONE[statusOf(drawerDevice)]}>{statusOf(drawerDevice)}</Badge>
              <span className="text-[11px] text-slate-500">{CONNECTION_LABEL[drawerDevice.connection]}</span>
            </div>
            <div className="grid grid-cols-2 gap-2 text-[11px]">
              <Field label="الموقع"><div className="fld bg-slate-50">{drawerDevice.site_name_ar}</div></Field>
              <Field label="الاتصال"><div className="fld bg-slate-50">{CONNECTION_LABEL[drawerDevice.connection]}</div></Field>
              <Field label="آخر سحب ناجح"><div className="fld bg-slate-50">{drawerDevice.last_success ? <Code>{fmtDateTime(drawerDevice.last_success.finished_at ?? drawerDevice.last_success.started_at)}</Code> : <span className="text-slate-400">لم ينجح سحب بعد</span>}</div></Field>
              <Field label="بصمات آخر 24 ساعة"><div className="fld bg-slate-50"><Num value={drawerDevice.punches_last_24h} kind="int" /></div></Field>
              <Field label="الإخفاقات المتتالية"><div className="fld bg-slate-50"><Num value={drawerDevice.consecutive_failures} kind="int" tone={drawerDevice.consecutive_failures ? 'bad' : 'muted'} /></div></Field>
              <Field label="سحوب متخطاة منذ آخر نجاح"><div className="fld bg-slate-50"><Num value={drawerDevice.skipped_pulls_since_success} kind="int" /></div></Field>
              <Field label="قاعدة الصمت المطبَّقة"><div className="fld bg-slate-50">{drawerDevice.applied_rule ? <>قاعدة الصمت: <Num value={drawerDevice.applied_rule.silent_hours} kind="int" suffix=" س" /></> : <span className="text-slate-400">لا توجد قاعدة</span>}</div></Field>
              {silentForOf(drawerDevice) !== null && (
                <Field label="صامت منذ"><div className="fld bg-slate-50"><Num value={silentForOf(drawerDevice)!} kind="num" suffix=" ساعة" tone="bad" bold /></div></Field>
              )}
            </div>
            <div>
              <div className="lbl mb-1">آخر محاولة سحب</div>
              {drawerDevice.last_pull ? (
                <div className="border border-slate-200 rounded p-2 bg-slate-50 text-[11px] space-y-1">
                  <div className="flex items-center gap-2 flex-wrap">
                    <Badge tone={drawerDevice.last_pull.status === 'succeeded' ? 'emerald' : drawerDevice.last_pull.status === 'failed' ? 'red' : 'amber'}>
                      {PULL_STATUS_LABEL[drawerDevice.last_pull.status]}
                    </Badge>
                    <Code className="text-[10px] text-slate-500">{fmtDateTime(drawerDevice.last_pull.started_at)}</Code>
                    <span className="text-slate-500">بصمات: <Num value={drawerDevice.last_pull.punch_count} kind="int" /></span>
                  </div>
                  {drawerDevice.last_pull.error && <div className="text-red-700">{drawerDevice.last_pull.error}</div>}
                </div>
              ) : (
                <div className="border border-slate-200 rounded p-2 bg-slate-50 text-[11px] text-slate-400">لا توجد محاولة سحب مسجَّلة — هذا الجهاز لا يُسحب.</div>
              )}
            </div>
            {drawerDevice.open_alerts.length > 0 && (
              <div>
                <div className="lbl mb-1">التنبيهات المفتوحة</div>
                <div className="space-y-1">
                  {drawerDevice.open_alerts.map((a) => (
                    <div key={a.id} className="flex items-center gap-2 border border-red-200 bg-red-50 rounded px-2 py-1.5 text-[11px]">
                      <Badge tone="red">{ALERT_KIND_LABEL[a.kind]}</Badge>
                      <span className="text-slate-500">رُفع <Code>{fmtDateTime(a.raised_at)}</Code></span>
                    </div>
                  ))}
                </div>
              </div>
            )}
            <div className="flex items-center gap-2">
              <Button variant="primary" className="flex-1" icon={<DownloadCloud className="w-3.5 h-3.5" />} disabled={pullDevice.isPending || drawerDevice.connection !== 'pull'} onClick={() => pullNow(drawerDevice)}>
                {pullDevice.isPending ? 'جارٍ طلب السحب…' : 'سحب الآن'}
              </Button>
              <Button variant="danger" className="flex-1" icon={<BellRing className="w-3.5 h-3.5" />} onClick={() => notifyNow(drawerDevice)}>تفعيل تنبيه الآن</Button>
            </div>
          </>
        )}
      </Drawer>
    </Page>
  )
}
