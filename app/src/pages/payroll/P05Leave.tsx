import { useState, useMemo } from 'react'
import { CalendarOff, Check, X, Plus, FileWarning, FileCheck2 } from 'lucide-react'
import { Page, Control, ControlSelect } from '../../ui/Page'
import { Card, KpiCard } from '../../ui/Card'
import { DataTable, RowCount, type Col } from '../../ui/DataTable'
import { Num, Code } from '../../ui/Num'
import { Badge, RefTag } from '../../ui/Badge'
import { Button } from '../../ui/Button'
import { Field, Select, Input, ReadOnly } from '../../ui/Field'
import { Modal } from '../../ui/Modal'
import { LEAVE_TYPES } from '../../data/core'
import { EMPLOYEES } from '../../data/employees'
import { seeded, pick } from '../../lib/utils'
import { fmtDate } from '../../lib/format'
import type { ScreenDef } from '../../nav/screens'

// ── Tier tables (FR-PAY-15 — condition-based tiers, not sequential day ranges) ──
type Tier = { seq: number; label: string; from: number; to: number | null; pct: number; condition: string }

const TIER_TABLES: Record<string, Tier[]> = {
  'LV-01': [{ seq: 1, label: 'الأيام ١–١٤', from: 1, to: 14, pct: 100, condition: 'بلا شرط' }],
  'LV-02': [
    { seq: 1, label: 'الأيام ١–١٤', from: 1, to: 14, pct: 100, condition: 'بلا شرط' },
    { seq: 2, label: 'تمديد ١٥–٢٨', from: 15, to: 28, pct: 100, condition: 'تنويم مستشفى (موثّق)' },
    { seq: 3, label: 'تمديد ١٥–٢٨', from: 15, to: 28, pct: 50, condition: 'قرار لجنة طبية (موثّق)' },
  ],
}
const defaultTiers = (code: string): Tier[] => TIER_TABLES[code] ?? [{ seq: 1, label: 'كامل المدة', from: 1, to: null, pct: 100, condition: 'بلا شرط' }]

const typeByCode = (code: string) => LEAVE_TYPES.find((t) => t.code === code)!

// ── Fake employee pool for this screen ──
const POOL = EMPLOYEES.filter((e) => e.status === 'نشط').slice(0, 60)

// ── Balances: per employee × per leave type, deterministic ──
type Balance = { code: string; balance: number; used: number }
type EmpBalance = { jobNo: string; name: string; site: string; hireDate: string; anchor: string; balances: Balance[] }

function contractYearAnchor(hireDate: string): string {
  const [, m, d] = hireDate.split('-')
  return `2026-${m}-${d}`
}

const BALANCE_EMPLOYEES: EmpBalance[] = POOL.slice(0, 18).map((e) => {
  const rnd = seeded(Number(e.jobNo) * 3 + 11)
  return {
    jobNo: e.jobNo, name: e.name, site: e.siteId, hireDate: e.hireDate, anchor: contractYearAnchor(e.hireDate),
    balances: LEAVE_TYPES.map((t) => {
      const used = t.paid ? +(rnd() * (t.annualDays * 0.6)).toFixed(1) : 0
      const balance = +Math.max(0, t.annualDays + t.carryOver - used).toFixed(1)
      return { code: t.code, balance, used }
    }),
  }
})
const balanceOf = (jobNo: string, code: string) => BALANCE_EMPLOYEES.find((b) => b.jobNo === jobNo)?.balances.find((b) => b.code === code)

// ── Leave requests ──
type ReqStatus = 'بانتظار الموافقة' | 'معتمدة' | 'مرفوضة'
type LeaveRequest = {
  id: string; jobNo: string; name: string; site: string; typeCode: string
  from: string; to: string; requestedDays: number; evidence: 'تنويم' | 'لجنة طبية' | 'بلا'
  hasDoc: boolean; status: ReqStatus; reviewer: string
}

function buildRequests(): LeaveRequest[] {
  const cands = BALANCE_EMPLOYEES
  const types = LEAVE_TYPES.map((t) => t.code)
  const out: LeaveRequest[] = []
  for (let i = 0; i < 24; i++) {
    const rnd = seeded(500 + i * 37)
    const emp = cands[i % cands.length]
    const t = typeByCode(pick(rnd, types))
    const isSick = t.code === 'LV-02'
    let requestedDays = isSick ? [10, 16, 20, 22, 6][i % 5] : [3, 5, 9, 14, 18][i % 5]
    const evidence: LeaveRequest['evidence'] = isSick ? (i % 3 === 0 ? 'تنويم' : i % 3 === 1 ? 'لجنة طبية' : 'بلا') : 'بلا'
    const fromDay = 1 + (i % 24)
    const from = `2026-0${3 + (i % 6)}-${String(fromDay).padStart(2, '0')}`
    const toMonth = 3 + (i % 6)
    const to = `2026-${String(toMonth).padStart(2, '0')}-${String(Math.min(28, fromDay + requestedDays)).padStart(2, '0')}`
    const hasDoc = t.requiresDoc ? rnd() > 0.22 : true
    const status: ReqStatus = i % 6 === 0 ? 'مرفوضة' : i % 4 === 0 ? 'بانتظار الموافقة' : 'معتمدة'
    out.push({
      id: `LR-2026-${String(400 + i)}`, jobNo: emp.jobNo, name: emp.name, site: emp.site,
      typeCode: t.code, from, to, requestedDays, evidence, hasDoc, status,
      reviewer: ['ريم الشوابكة', 'أحمد الرياحي'][i % 2],
    })
  }
  return out
}

/** Resolve payable days against tiers + balance cap. Returns payable days and a per-tier breakdown. */
function resolveTiers(typeCode: string, requestedDays: number, evidence: LeaveRequest['evidence'], balance: number) {
  const tiers = defaultTiers(typeCode)
  // Tiers 2/3 are CONDITIONS on the same day range (15–28), not sequential ranges —
  // a request with no hospitalisation/committee evidence never advances past tier 1.
  const applicable = typeCode === 'LV-02'
    ? tiers.filter((t) => t.seq === 1 || (t.seq === 2 && evidence === 'تنويم') || (t.seq === 3 && evidence === 'لجنة طبية'))
    : tiers
  let remaining = requestedDays
  const breakdown: { tier: Tier; days: number }[] = []
  for (const t of applicable) {
    if (remaining <= 0) break
    const span = t.to === null ? remaining : Math.max(0, Math.min(t.to, requestedDays) - t.from + 1)
    const days = Math.min(remaining, span)
    if (days > 0) { breakdown.push({ tier: t, days }); remaining -= days }
  }
  const tierLimitedDays = breakdown.reduce((a, b) => a + b.days, 0)
  const payableDays = Math.min(requestedDays, balance, tierLimitedDays)
  return { breakdown, payableDays, capped: payableDays < requestedDays }
}

export default function Screen({ screen }: { screen: ScreenDef }) {
  const [requests, setRequests] = useState<LeaveRequest[]>(buildRequests)
  const [typeFilter, setTypeFilter] = useState<string>('الكل')
  const [statusFilter, setStatusFilter] = useState<string>('الكل')
  const [openNew, setOpenNew] = useState(false)
  const [toast, setToast] = useState('')

  // New-request modal state
  const [nrEmp, setNrEmp] = useState(BALANCE_EMPLOYEES[0].jobNo)
  const [nrType, setNrType] = useState(LEAVE_TYPES[0].code)
  const [nrFrom, setNrFrom] = useState('2026-09-01')
  const [nrTo, setNrTo] = useState('2026-09-05')

  const filtered = requests.filter((r) => (typeFilter === 'الكل' || r.typeCode === typeFilter) && (statusFilter === 'الكل' || r.status === statusFilter))

  const decide = (id: string, status: ReqStatus) => setRequests((rs) => rs.map((r) => (r.id === id ? { ...r, status } : r)))

  const nrDays = useMemo(() => {
    const f = new Date(nrFrom + 'T00:00:00'), t = new Date(nrTo + 'T00:00:00')
    return Math.max(0, Math.round((t.getTime() - f.getTime()) / 86400000) + 1)
  }, [nrFrom, nrTo])
  const nrBalance = balanceOf(nrEmp, nrType)
  const nrPayable = Math.min(nrDays, nrBalance?.balance ?? 0)

  const submitRequest = () => {
    const emp = BALANCE_EMPLOYEES.find((b) => b.jobNo === nrEmp)!
    setRequests((rs) => [{
      id: `LR-2026-${String(900 + rs.length)}`, jobNo: emp.jobNo, name: emp.name, site: emp.site,
      typeCode: nrType, from: nrFrom, to: nrTo, requestedDays: nrDays, evidence: 'بلا',
      hasDoc: !typeByCode(nrType).requiresDoc, status: 'بانتظار الموافقة', reviewer: '—',
    }, ...rs])
    setToast('تم إرسال الطلب — بانتظار الموافقة')
    setOpenNew(false)
    setTimeout(() => setToast(''), 2500)
  }

  const cols: Col<LeaveRequest>[] = [
    { key: 'emp', header: 'الموظف', render: (r) => <div><div className="font-bold text-slate-800">{r.name}</div><Code className="text-[10px] text-slate-400">{r.jobNo} · {r.site}</Code></div> },
    { key: 'type', header: 'نوع الإجازة', render: (r) => <Badge tone="blue">{typeByCode(r.typeCode).name}</Badge> },
    { key: 'range', header: 'من — إلى', render: (r) => <span className="flex flex-col"><Code>{fmtDate(r.from)}</Code><Code className="text-slate-400">{fmtDate(r.to)}</Code></span> },
    {
      key: 'days', header: 'مطلوب / مستحَق', numeric: true, render: (r) => {
        const bal = balanceOf(r.jobNo, r.typeCode)
        const { payableDays, capped } = resolveTiers(r.typeCode, r.requestedDays, r.evidence, bal?.balance ?? r.requestedDays)
        return (
          <span className="flex items-center gap-1.5 justify-end">
            <Num value={r.requestedDays} kind="int" tone={capped ? 'muted' : 'plain'} />
            <span className="text-slate-300">/</span>
            <Num value={payableDays} kind="int" tone="total" bold />
            {capped && <Badge tone="amber">مسقوف عند الرصيد</Badge>}
          </span>
        )
      },
    },
    {
      key: 'tier', header: 'الشريحة المطبَّقة', render: (r) => {
        const bal = balanceOf(r.jobNo, r.typeCode)
        const { breakdown } = resolveTiers(r.typeCode, r.requestedDays, r.evidence, bal?.balance ?? r.requestedDays)
        if (r.typeCode !== 'LV-02') return <span className="text-[10px] text-slate-400">شريحة واحدة — <Num value={defaultTiers(r.typeCode)[0].pct} kind="int" suffix="٪" /></span>
        return (
          <div className="flex flex-wrap gap-1">
            {breakdown.map((b, i) => (
              <span key={i} className="inline-flex items-center gap-1 text-[9px] bg-slate-50 border border-slate-200 rounded px-1 py-0.5">
                <Num value={b.days} kind="int" className="text-[9px]" />ي <span className="text-slate-400">×<Num value={b.tier.pct} kind="int" suffix="٪" className="text-[9px]" /></span>
              </span>
            ))}
            {r.evidence !== 'بلا' && <Badge tone="purple">{r.evidence}</Badge>}
          </div>
        )
      },
    },
    { key: 'doc', header: 'الوثيقة', align: 'center', render: (r) => typeByCode(r.typeCode).requiresDoc ? (r.hasDoc ? <FileCheck2 className="w-3.5 h-3.5 text-emerald-600 inline" /> : <FileWarning className="w-3.5 h-3.5 text-red-500 inline" />) : <span className="text-slate-300">—</span> },
    { key: 'status', header: 'الحالة', render: (r) => <Badge tone={r.status === 'معتمدة' ? 'emerald' : r.status === 'مرفوضة' ? 'red' : 'amber'}>{r.status}</Badge> },
    {
      key: 'actions', header: 'إجراء', align: 'center', render: (r) => r.status === 'بانتظار الموافقة' ? (
        <span className="flex items-center gap-1 justify-center">
          <Button variant="success" onClick={() => decide(r.id, 'معتمدة')} className="!px-1.5 !py-1"><Check className="w-3 h-3" /></Button>
          <Button variant="danger" onClick={() => decide(r.id, 'مرفوضة')} className="!px-1.5 !py-1"><X className="w-3 h-3" /></Button>
        </span>
      ) : <span className="text-[10px] text-slate-400">{r.reviewer}</span>,
    },
  ]

  const balCols: Col<EmpBalance>[] = [
    { key: 'emp', header: 'الموظف', sticky: true, render: (b) => <div><div className="font-bold text-slate-800">{b.name}</div><Code className="text-[10px] text-slate-400">{b.jobNo}</Code></div> },
    { key: 'anchor', header: 'مرسى السنة التعاقدية', render: (b) => <Code className="text-slate-500">{fmtDate(b.anchor)}</Code> },
    ...LEAVE_TYPES.map((t): Col<EmpBalance> => ({
      key: t.code, header: t.name, numeric: true,
      render: (b) => { const bal = b.balances.find((x) => x.code === t.code)!; return <Num value={bal.balance} kind="num" dp={1} tone={bal.balance <= 0 ? 'bad' : 'plain'} /> },
    })),
  ]

  return (
    <Page
      screen={screen}
      icon={<CalendarOff className="w-4 h-4" />}
      toolbar={
        <>
          <Control label="النوع"><ControlSelect value={typeFilter} onChange={(e) => setTypeFilter(e.target.value)}><option>الكل</option>{LEAVE_TYPES.map((t) => <option key={t.code} value={t.code}>{t.name}</option>)}</ControlSelect></Control>
          <Control label="الحالة"><ControlSelect value={statusFilter} onChange={(e) => setStatusFilter(e.target.value)}><option>الكل</option><option>بانتظار الموافقة</option><option>معتمدة</option><option>مرفوضة</option></ControlSelect></Control>
          {toast && <Badge tone="emerald" dot>{toast}</Badge>}
        </>
      }
      actions={<Button variant="primary" icon={<Plus className="w-3.5 h-3.5" />} onClick={() => setOpenNew(true)}>طلب إجازة جديد</Button>}
    >
      <Card className="shrink-0"
        title="طلبات الإجازات"
        icon={<CalendarOff className="w-3.5 h-3.5" />}
        refId="FR-PAY-15"
        dense
        footer={<RowCount n={filtered.length} label="طلب" />}
      >
        <DataTable cols={cols} rows={filtered} rowKey={(r) => r.id} footer countLabel="طلب" />
      </Card>

      <div className="shrink-0 grid grid-cols-4 gap-3">
        <KpiCard label="طلبات بانتظار الموافقة" value={<Num value={filtered.filter((r) => r.status === 'بانتظار الموافقة').length} kind="int" />} tone="amber" context={<RowCount n={filtered.length} label="طلب معروض" />} />
        <KpiCard label="طلبات مسقوفة عند الرصيد" value={<Num value={filtered.filter((r) => { const b = balanceOf(r.jobNo, r.typeCode); return resolveTiers(r.typeCode, r.requestedDays, r.evidence, b?.balance ?? r.requestedDays).capped }).length} kind="int" />} tone="red" context={<RowCount n={filtered.length} label="طلب معروض" />} />
        <KpiCard label="مرضية بشريحة ثانية/ثالثة" value={<Num value={filtered.filter((r) => r.typeCode === 'LV-02' && r.requestedDays > 14).length} kind="int" />} tone="purple" context={<RowCount n={filtered.length} label="طلب معروض" />} />
        <KpiCard label="أنواع الإجازات المهيّأة" value={<Num value={LEAVE_TYPES.length} kind="int" />} tone="blue" context="A-7 · FR-PAY-15" />
      </div>

      <Card className="shrink-0" title="جدول الشرائح — الإجازة المرضية" icon={<FileWarning className="w-3.5 h-3.5" />} refId="FR-PAY-15" dense bodyClass="p-3">
        <p className="text-[11px] text-slate-500 mb-2">الشريحتان الثانية والثالثة شرطان على نفس المدى (١٥–٢٨)، وليستا مدى متتابعاً — يوم مرضي رقم ٢٠ بلا تنويم وبلا قرار لجنة طبية لا يُصرف، ولا يُفترض له راتب كامل.</p>
        <div className="flex flex-wrap gap-2">
          {TIER_TABLES['LV-02'].map((t) => (
            <div key={t.seq} className="border border-slate-200 rounded p-2 flex-1 min-w-[160px]">
              <div className="text-[10px] font-bold text-slate-600">{t.label}</div>
              <div className="text-lg font-bold text-blue-600"><Num value={t.pct} kind="int" suffix="٪" /></div>
              <div className="text-[10px] text-slate-500">{t.condition}</div>
            </div>
          ))}
        </div>
      </Card>

      <Card className="shrink-0"
        title="الأرصدة لكل موظف حسب نوع الإجازة"
        icon={<CalendarOff className="w-3.5 h-3.5" />}
        refId="§5.5.4"
        dense
        footer={<RowCount n={BALANCE_EMPLOYEES.length} label="موظف" />}
      >
        <DataTable cols={balCols} rows={BALANCE_EMPLOYEES} rowKey={(b) => b.jobNo} />
      </Card>

      <Modal open={openNew} onClose={() => setOpenNew(false)} title="طلب إجازة جديد" icon={<Plus className="w-4 h-4" />} refId="FR-PAY-15"
        footer={<><Button onClick={() => setOpenNew(false)}>إلغاء</Button><Button variant="primary" onClick={submitRequest}>إرسال الطلب</Button></>}>
        <Field label="الموظف">
          <Select value={nrEmp} onChange={(e) => setNrEmp(e.target.value)}>
            {BALANCE_EMPLOYEES.map((b) => <option key={b.jobNo} value={b.jobNo}>{b.name} — {b.jobNo}</option>)}
          </Select>
        </Field>
        <Field label="نوع الإجازة">
          <Select value={nrType} onChange={(e) => setNrType(e.target.value)}>
            {LEAVE_TYPES.map((t) => <option key={t.code} value={t.code}>{t.name}</option>)}
          </Select>
        </Field>
        <div className="grid grid-cols-2 gap-2">
          <Field label="من"><Input type="date" numeric value={nrFrom} onChange={(e) => setNrFrom(e.target.value)} /></Field>
          <Field label="إلى"><Input type="date" numeric value={nrTo} onChange={(e) => setNrTo(e.target.value)} /></Field>
        </div>
        <div className="grid grid-cols-3 gap-2">
          <ReadOnly label="عدد الأيام المطلوبة" value={<Num value={nrDays} kind="int" bold />} />
          <ReadOnly label="الرصيد المتاح" value={<Num value={nrBalance?.balance ?? 0} kind="num" dp={1} tone={nrBalance && nrBalance.balance < nrDays ? 'bad' : 'good'} />} />
          <ReadOnly label="الأيام المستحَقة فعلياً" value={<Num value={nrPayable} kind="num" dp={1} tone="total" bold />} />
        </div>
        {nrPayable < nrDays && <p className="text-[11px] text-amber-700 bg-amber-50 border border-amber-200 rounded p-1.5">الطلب سيُسقَف عند الرصيد المتاح ولن يُرفض — سيُصرف <Num value={nrPayable} kind="num" dp={1} bold /> يوماً فقط.</p>}
        {typeByCode(nrType).requiresDoc && <p className="text-[10px] text-slate-500">هذا النوع يتطلب وثيقة مرفقة <RefTag>{nrType}</RefTag></p>}
      </Modal>
    </Page>
  )
}
