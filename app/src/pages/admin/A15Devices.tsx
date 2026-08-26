import { useState } from 'react'
import { ScanLine, Plus, Wifi, Radio, ShieldQuestion, CheckCircle2, UserCheck2 } from 'lucide-react'
import { Page } from '../../ui/Page'
import { Card, KpiCard, Callout } from '../../ui/Card'
import { DataTable, RowCount, type Col } from '../../ui/DataTable'
import { Badge, StatusDot, type Tone } from '../../ui/Badge'
import { Num, Code } from '../../ui/Num'
import { Button } from '../../ui/Button'
import { Modal } from '../../ui/Modal'
import { Field, Input, Select } from '../../ui/Field'
import type { ScreenDef } from '../../nav/screens'
import { DEVICES, type Device } from '../../data/attendance'
import { SITES, siteById } from '../../data/core'
import { EMPLOYEES, UNRESOLVED_BADGES, employeesBySite } from '../../data/employees'
import { fmtDate } from '../../lib/format'

type BadgeSource = 'الجهاز نفسه' | 'نظام الموارد البشرية' | 'رفع يدوي'
type Connection = 'إيثرنت' | 'واي فاي' | 'GSM'

type DeviceMeta = { enrolledAt: string; badgeSource: BadgeSource; pollMinutes: number; connection: Connection; ip: string }
type DeviceRow = Device & DeviceMeta

/** Registration & connection detail — not tracked on the shared Device record, kept per-page (FR-ATT-10). */
const DEVICE_META: Record<string, DeviceMeta> = {
  'CEM-DEV-01':  { enrolledAt: '2023-11-02', badgeSource: 'الجهاز نفسه',          pollMinutes: 15, connection: 'إيثرنت', ip: '10.12.4.21' },
  'CEM-DEV-02':  { enrolledAt: '2023-11-02', badgeSource: 'الجهاز نفسه',          pollMinutes: 15, connection: 'إيثرنت', ip: '10.12.4.22' },
  'JPMC-DEV-01': { enrolledAt: '2024-02-18', badgeSource: 'الجهاز نفسه',          pollMinutes: 10, connection: 'إيثرنت', ip: '10.20.1.11' },
  'JPMC-DEV-02': { enrolledAt: '2024-02-18', badgeSource: 'نظام الموارد البشرية', pollMinutes: 10, connection: 'إيثرنت', ip: '10.20.1.12' },
  'GLD-DEV-01':  { enrolledAt: '2024-06-05', badgeSource: 'الجهاز نفسه',          pollMinutes: 20, connection: 'واي فاي', ip: '10.30.2.10' },
  'GAS-DEV-01':  { enrolledAt: '2025-01-20', badgeSource: 'الجهاز نفسه',          pollMinutes: 30, connection: 'GSM',    ip: '—' },
  'TAD-DEV-01':  { enrolledAt: '2023-08-14', badgeSource: 'نظام الموارد البشرية', pollMinutes: 15, connection: 'إيثرنت', ip: '10.40.1.15' },
  'AMCO-DEV-01': { enrolledAt: '2024-03-01', badgeSource: 'الجهاز نفسه',          pollMinutes: 15, connection: 'إيثرنت', ip: '10.50.1.10' },
  'SHD-DEV-03':  { enrolledAt: '2026-06-10', badgeSource: 'رفع يدوي',             pollMinutes: 10, connection: 'واي فاي', ip: '10.60.9.03' },
  'ATR-DEV-01':  { enrolledAt: '2025-05-12', badgeSource: 'الجهاز نفسه',          pollMinutes: 20, connection: 'إيثرنت', ip: '10.70.1.10' },
}

const INITIAL_ROWS: DeviceRow[] = DEVICES.map((d) => ({ ...d, ...(DEVICE_META[d.serial] ?? { enrolledAt: '—', badgeSource: 'الجهاز نفسه', pollMinutes: 15, connection: 'إيثرنت', ip: '—' }) }))

const STATUS_TONE: Record<Device['status'], Tone> = { 'سليم': 'emerald', 'تحذير': 'amber', 'صامت': 'red' }
const SOURCE_TONE: Record<BadgeSource, Tone> = { 'الجهاز نفسه': 'blue', 'نظام الموارد البشرية': 'purple', 'رفع يدوي': 'amber' }
const CONN_ICON: Record<Connection, React.ReactNode> = { 'إيثرنت': <Radio className="w-3 h-3" />, 'واي فاي': <Wifi className="w-3 h-3" />, 'GSM': <Radio className="w-3 h-3" /> }

/** E-4 style flattening: every badge ever issued, resolved back to its employee. */
type EnrolledBadge = { badge: string; device: string; jobNo: string; name: string; jobTitle: string; from: string; to: string | null }
const ALL_BADGES: EnrolledBadge[] = EMPLOYEES.flatMap((e) =>
  e.badges.map((b) => ({ badge: b.badge, device: b.device, jobNo: e.jobNo, name: e.name, jobTitle: e.jobTitle, from: b.from, to: b.to })),
)

export default function Screen({ screen }: { screen: ScreenDef }) {
  const [rows, setRows] = useState<DeviceRow[]>(INITIAL_ROWS)
  const [siteFilter, setSiteFilter] = useState<string>('الكل')
  const [selectedSerial, setSelectedSerial] = useState<string>(INITIAL_ROWS[0].serial)
  const [modalOpen, setModalOpen] = useState(false)
  const [confirm, setConfirm] = useState<string | null>(null)

  const [form, setForm] = useState({ serial: '', model: '', siteId: SITES[0].id, location: '', source: 'الجهاز نفسه' as BadgeSource, poll: 15 })

  const [unresolved, setUnresolved] = useState(UNRESOLVED_BADGES.map((u) => ({ ...u, candidate: '' })))

  const flash = (msg: string) => { setConfirm(msg); setTimeout(() => setConfirm(null), 2600) }

  const filtered = rows.filter((r) => siteFilter === 'الكل' || r.siteId === siteFilter)
  const selected = rows.find((r) => r.serial === selectedSerial) ?? rows[0]
  const badgesOfSelected = ALL_BADGES.filter((b) => b.device === selected.serial)

  function submitDevice() {
    if (!form.serial.trim() || !form.model.trim() || !form.location.trim()) return
    const row: DeviceRow = {
      serial: form.serial.trim().toUpperCase(), model: form.model.trim(), siteId: form.siteId, location: form.location.trim(),
      lastPull: '— لم يُسحب بعد —', punches24h: 0, failures: 0, silentHours: 0, status: 'سليم', firmware: '—',
      enrolledAt: '2026-08-26', badgeSource: form.source, pollMinutes: form.poll, connection: 'إيثرنت', ip: '—',
    }
    setRows((r) => [row, ...r])
    setSelectedSerial(row.serial)
    setModalOpen(false)
    setForm({ serial: '', model: '', siteId: SITES[0].id, location: '', source: 'الجهاز نفسه', poll: 15 })
    flash(`تمت إضافة الجهاز ${row.serial} وربطه بموقع ${siteById(row.siteId).name}`)
  }

  function assignBadge(badge: string) {
    const row = unresolved.find((u) => u.badge === badge)
    if (!row || !row.candidate) return
    setUnresolved((u) => u.filter((x) => x.badge !== badge))
    flash(`تم إسناد البطاقة ${badge} إلى ${row.candidate}`)
  }

  const cols: Col<DeviceRow>[] = [
    {
      key: 'status', header: 'الحالة', width: '110px',
      render: (r) => (
        <span className="inline-flex items-center gap-1.5">
          <StatusDot tone={STATUS_TONE[r.status]} pulse={r.status === 'صامت'} />
          <Badge tone={STATUS_TONE[r.status]}>{r.status}</Badge>
        </span>
      ),
    },
    {
      key: 'device', header: 'الجهاز', sticky: true, width: '190px',
      render: (r) => (<div><div className="font-bold text-slate-800"><Code>{r.serial}</Code></div><div className="text-[10px] text-slate-500">{r.model}</div></div>),
    },
    { key: 'site', header: 'الموقع', render: (r) => <Badge tone={siteById(r.siteId).tone}>{siteById(r.siteId).name}</Badge> },
    { key: 'loc', header: 'الموضع الفعلي', render: (r) => <span className="text-slate-600">{r.location}</span> },
    { key: 'fw', header: 'الإصدار', render: (r) => <Code>{r.firmware}</Code> },
    { key: 'enrolled', header: 'تاريخ التسجيل', render: (r) => <Code>{r.enrolledAt === '—' ? '—' : fmtDate(r.enrolledAt)}</Code> },
    { key: 'source', header: 'مصدر إسناد البطاقة', sub: 'FR-ATT-10', render: (r) => <Badge tone={SOURCE_TONE[r.badgeSource]}>{r.badgeSource}</Badge> },
    { key: 'poll', header: 'جدولة السحب', numeric: true, render: (r) => <Num value={r.pollMinutes} kind="int" suffix=" د" /> },
    {
      key: 'conn', header: 'الاتصال',
      render: (r) => (<span className="inline-flex items-center gap-1 text-slate-600">{CONN_ICON[r.connection]}<span className="text-[11px] font-semibold">{r.connection}</span><Code className="text-[10px] text-slate-400">{r.ip}</Code></span>),
    },
    { key: 'badges', header: 'عدد البطاقات', numeric: true, render: (r) => <Num value={ALL_BADGES.filter((b) => b.device === r.serial).length} kind="int" tone="muted" /> },
  ]

  const badgeCols: Col<EnrolledBadge>[] = [
    { key: 'badge', header: 'البطاقة', render: (b) => <Code className="font-bold">{b.badge}</Code> },
    { key: 'emp', header: 'الموظف', render: (b) => (<div><div className="font-bold text-slate-800">{b.name}</div><div className="text-[10px] text-slate-500"><Code>{b.jobNo}</Code> — {b.jobTitle}</div></div>) },
    { key: 'from', header: 'من تاريخ', render: (b) => <Code>{fmtDate(b.from)}</Code> },
    { key: 'to', header: 'إلى تاريخ', render: (b) => b.to ? <Code>{fmtDate(b.to)}</Code> : <Badge tone="emerald">ساري</Badge> },
  ]

  return (
    <Page
      screen={screen}
      icon={<ScanLine className="w-4 h-4" />}
      toolbar={
        <>
          <div className="flex items-center gap-1 bg-slate-50 border border-slate-300 rounded px-2 py-1">
            <span className="text-[10px] text-slate-500 font-semibold">الموقع:</span>
            <select value={siteFilter} onChange={(e) => setSiteFilter(e.target.value)} className="text-xs font-bold bg-transparent border-0 focus:ring-0 text-slate-800 p-0 cursor-pointer">
              <option value="الكل">كل المواقع</option>
              {SITES.map((s) => <option key={s.id} value={s.id}>{s.name}</option>)}
            </select>
          </div>
          <div className="flex-1" />
          <Button variant="primary" icon={<Plus className="w-3.5 h-3.5" />} onClick={() => setModalOpen(true)}>إضافة جهاز</Button>
        </>
      }
    >
      {confirm && <Callout tone="emerald" icon={<CheckCircle2 className="w-3.5 h-3.5" />}>{confirm}</Callout>}

      <div className="shrink-0 grid grid-cols-4 gap-3">
        <KpiCard label="إجمالي الأجهزة" value={<Num value={rows.length} kind="int" />} icon={<ScanLine className="w-4 h-4" />} tone="blue" context={<span>عبر <Num value={SITES.length} kind="int" /> مواقع</span>} />
        <KpiCard label="بطاقات مسجّلة" value={<Num value={ALL_BADGES.length} kind="int" />} icon={<UserCheck2 className="w-4 h-4" />} tone="emerald" context="عبر كل الأجهزة" />
        <KpiCard label="بطاقات بلا مالك" value={<Num value={unresolved.length} kind="int" tone={unresolved.length ? 'bad' : 'good'} />} icon={<ShieldQuestion className="w-4 h-4" />} tone="red" context="تحتاج إسناداً — FR-ATT-10" />
        <KpiCard label="أجهزة بحالة تحذير/صامت" value={<Num value={rows.filter((r) => r.status !== 'سليم').length} kind="int" tone={rows.some((r) => r.status === 'صامت') ? 'bad' : 'auto'} />} icon={<Radio className="w-4 h-4" />} tone="amber" context="راجع T-12 لصحة الأجهزة" />
      </div>

      <Card className="shrink-0" title="سجل الأجهزة" icon={<ScanLine className="w-3.5 h-3.5" />} refId="FR-ATT-10" dense>
        <DataTable
          cols={cols}
          rows={filtered}
          rowKey={(r) => r.serial}
          selectedKey={selected.serial}
          onRowClick={(r) => setSelectedSerial(r.serial)}
          rowTone={(r) => r.status === 'صامت' ? 'danger' : r.status === 'تحذير' ? 'warn' : undefined}
          footer
          countLabel="جهاز"
        />
      </Card>

      <div className="grid grid-cols-2 gap-3 min-h-[260px] flex-1">
        <Card
          title={<span>البطاقات المسجّلة على <Code className="text-blue-700">{selected.serial}</Code></span>}
          icon={<UserCheck2 className="w-3.5 h-3.5" />}
          className="min-h-0"
          bodyClass="min-h-0 overflow-auto"
          footer={<RowCount n={badgesOfSelected.length} label="بطاقة" />}
        >
          <DataTable cols={badgeCols} rows={badgesOfSelected} rowKey={(b, i) => `${b.badge}-${i}`} stickyHead={false} empty="لا بطاقات مسجّلة على هذا الجهاز" />
        </Card>

        <Card title="بطاقات مجهولة تحتاج مالكاً" icon={<ShieldQuestion className="w-3.5 h-3.5" />} refId="FR-ATT-10" className="min-h-0" bodyClass="min-h-0 overflow-auto space-y-2">
          {unresolved.length === 0 && <p className="text-[11px] text-slate-400 text-center py-6">لا توجد بطاقات معلّقة — تم إسناد الكل</p>}
          {unresolved.map((u) => {
            const candidates = employeesBySite(u.site).slice(0, 4)
            return (
              <div key={u.badge} className="border border-amber-200 bg-amber-50/50 rounded p-2 flex items-center gap-2 flex-wrap">
                <div className="min-w-0">
                  <div className="flex items-center gap-1.5"><Code className="font-bold">{u.badge}</Code><Badge tone="slate" mono>{u.device}</Badge></div>
                  <div className="text-[10px] text-slate-500">أول ظهور <Code>{fmtDate(u.firstSeen)}</Code> · آخر ظهور <Code>{fmtDate(u.lastSeen)}</Code> · <Num value={u.punches} kind="int" /> بصمة</div>
                </div>
                <div className="flex items-center gap-1.5 mr-auto">
                  <Select value={u.candidate} onChange={(e) => setUnresolved((arr) => arr.map((x) => x.badge === u.badge ? { ...x, candidate: e.target.value } : x))} className="text-[11px] py-1">
                    <option value="">اختر موظفاً مرشّحاً…</option>
                    {candidates.map((c) => <option key={c.jobNo} value={c.name}>{c.name} — {c.jobNo}</option>)}
                  </Select>
                  <Button variant="primary" disabled={!u.candidate} onClick={() => assignBadge(u.badge)}>إسناد</Button>
                </div>
              </div>
            )
          })}
        </Card>
      </div>

      <Modal
        open={modalOpen}
        onClose={() => setModalOpen(false)}
        title="إضافة جهاز بصمة جديد"
        icon={<ScanLine className="w-4 h-4" />}
        refId="FR-ATT-10"
        footer={<><Button variant="secondary" onClick={() => setModalOpen(false)}>إلغاء</Button><Button variant="primary" onClick={submitDevice}>حفظ وربط بالموقع</Button></>}
      >
        <div className="grid grid-cols-2 gap-3">
          <Field label="الرقم التسلسلي" required><Input numeric value={form.serial} onChange={(e) => setForm((f) => ({ ...f, serial: e.target.value }))} placeholder="SITE-DEV-0X" /></Field>
          <Field label="الموديل" required><Input value={form.model} onChange={(e) => setForm((f) => ({ ...f, model: e.target.value }))} placeholder="ZKTeco iClock-880" /></Field>
          <Field label="الموقع — ربط الرقم التسلسلي بالموقع" required refId="FR-ATT-10">
            <Select value={form.siteId} onChange={(e) => setForm((f) => ({ ...f, siteId: e.target.value }))}>
              {SITES.map((s) => <option key={s.id} value={s.id}>{s.name} — {s.geo}</option>)}
            </Select>
          </Field>
          <Field label="الموضع الفعلي" required><Input value={form.location} onChange={(e) => setForm((f) => ({ ...f, location: e.target.value }))} placeholder="البوابة الرئيسية" /></Field>
          <Field label="مصدر إسناد البطاقة">
            <Select value={form.source} onChange={(e) => setForm((f) => ({ ...f, source: e.target.value as BadgeSource }))}>
              <option value="الجهاز نفسه">الجهاز نفسه</option>
              <option value="نظام الموارد البشرية">نظام الموارد البشرية</option>
              <option value="رفع يدوي">رفع يدوي</option>
            </Select>
          </Field>
          <Field label="جدولة السحب (دقيقة)" hint="كل كم دقيقة يُسحب الجهاز آلياً">
            <Input numeric type="number" min={5} max={60} value={form.poll} onChange={(e) => setForm((f) => ({ ...f, poll: Number(e.target.value) || 15 }))} />
          </Field>
        </div>
      </Modal>
    </Page>
  )
}
