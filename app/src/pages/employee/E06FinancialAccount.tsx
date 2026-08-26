import { useMemo, useState } from 'react'
import { Wallet, Landmark, PiggyBank, CalendarDays, Receipt, AlertTriangle } from 'lucide-react'
import { Page, Control, ControlSelect, EmptyState } from '../../ui/Page'
import { Card, KpiCard, Callout } from '../../ui/Card'
import { DataTable, RowCount, type Col } from '../../ui/DataTable'
import { Num, Code } from '../../ui/Num'
import { Badge, RefTag } from '../../ui/Badge'
import { fmtDate } from '../../lib/format'
import { seeded } from '../../lib/utils'
import {
  EMPLOYEES, FEATURED, employeeByJobNo, ADVANCES, LEAVE_TYPES,
  type Employee, type Advance,
} from '../../data'
import type { ScreenDef } from '../../nav/screens'

// ── Screen-local fake data (deterministic — seeded by job number) ─────────────

const ADV_JOBNOS = Array.from(new Set(ADVANCES.map((a) => a.jobNo)))
const HELD_JOBNOS = EMPLOYEES.filter((e) => e.held).map((e) => e.jobNo)
const PICKABLE: Employee[] = Array.from(new Set([...ADV_JOBNOS, ...HELD_JOBNOS]))
  .map((j) => employeeByJobNo(j))
  .filter((e): e is Employee => !!e)

const DEFAULT_ADV = ADVANCES.find((a) => a.note) ?? ADVANCES[0]
const DEFAULT_JOBNO = DEFAULT_ADV ? DEFAULT_ADV.jobNo : FEATURED.jobNo

type OldAdvance = { id: string; requestedAt: string; closedAt: string; amount: number; installments: number }

function addMonths(iso: string, n: number) {
  const [y, m] = iso.split('-').map(Number)
  let ny = y, nm = m + n
  while (nm > 12) { nm -= 12; ny += 1 }
  return { y: ny, m: nm }
}

function buildOldAdvances(emp: Employee): OldAdvance[] {
  const rnd = seeded(Number(emp.jobNo) * 3 + 11)
  const n = 1 + Math.floor(rnd() * 2)
  const out: OldAdvance[] = []
  for (let i = 0; i < n; i++) {
    const amount = Math.round((150 + rnd() * 500) / 25) * 25
    const inst = [3, 4, 6][i % 3]
    const year = 2024 + Math.floor(rnd() * 2)
    const month = 1 + Math.floor(rnd() * 10)
    const day = 1 + Math.floor(rnd() * 26)
    const requestedAt = `${year}-${String(month).padStart(2, '0')}-${String(day).padStart(2, '0')}`
    const { y: cy, m: cm } = addMonths(requestedAt, inst)
    const closedAt = `${cy}-${String(cm).padStart(2, '0')}-${String(day).padStart(2, '0')}`
    out.push({ id: `ADV-OLD-${emp.jobNo}-${i + 1}`, requestedAt, closedAt, amount, installments: inst })
  }
  return out
}

type Installment = { n: number; dueDate: string; amount: number; posted: boolean }

function buildSchedule(adv: Advance): Installment[] {
  const amount = +(adv.approved / adv.installments).toFixed(3)
  const out: Installment[] = []
  for (let i = 0; i < adv.installments; i++) {
    const { y, m } = addMonths(adv.requestedAt, i + 1)
    out.push({ n: i + 1, dueDate: `${y}-${String(m).padStart(2, '0')}-05`, amount, posted: i < adv.paidInstallments })
  }
  return out
}

type LeaveBalance = { code: string; name: string; anchorFrom: string; anchorTo: string; entitled: number; used: number; remaining: number }

function anniversaryRange(hireDate: string, today = '2026-08-26') {
  const [, hm, hd] = hireDate.split('-')
  const ty = Number(today.slice(0, 4))
  const thisYear = `${ty}-${hm}-${hd}`
  const last = thisYear <= today ? thisYear : `${ty - 1}-${hm}-${hd}`
  const next = `${Number(last.slice(0, 4)) + 1}-${hm}-${hd}`
  return { last, next }
}

function buildLeaveBalances(emp: Employee): LeaveBalance[] {
  const { last, next } = anniversaryRange(emp.hireDate)
  const rnd = seeded(Number(emp.jobNo) * 7 + 3)
  return LEAVE_TYPES.map((lt) => {
    const usedRatio = lt.paid ? rnd() * 0.6 : rnd() * 0.3
    const used = +(lt.annualDays * usedRatio).toFixed(1)
    const remaining = +(lt.annualDays - used).toFixed(1)
    return { code: lt.code, name: lt.name, anchorFrom: last, anchorTo: next, entitled: lt.annualDays, used, remaining }
  })
}

type LedgerRow = { date: string; kind: string; debit: number; credit: number }
type LedgerRowB = LedgerRow & { balance: number }

function buildLedger(old: OldAdvance[], current?: Advance): LedgerRowB[] {
  const rows: LedgerRow[] = []
  for (const o of old) {
    rows.push({ date: o.requestedAt, kind: `سلفة — صرف (${o.id})`, debit: o.amount, credit: 0 })
    const inst = +(o.amount / o.installments).toFixed(3)
    for (let i = 0; i < o.installments; i++) {
      const { y, m } = addMonths(o.requestedAt, i + 1)
      const isLast = i === o.installments - 1
      const credit = isLast ? +(o.amount - inst * (o.installments - 1)).toFixed(3) : inst
      rows.push({ date: `${y}-${String(m).padStart(2, '0')}-05`, kind: `قسط سلفة مسدَّد — ${o.id}`, debit: 0, credit })
    }
  }
  if (current) {
    rows.push({ date: current.requestedAt, kind: `سلفة — صرف (${current.id})`, debit: current.approved, credit: 0 })
    const inst = +(current.approved / current.installments).toFixed(3)
    for (let i = 0; i < current.paidInstallments; i++) {
      const { y, m } = addMonths(current.requestedAt, i + 1)
      rows.push({ date: `${y}-${String(m).padStart(2, '0')}-05`, kind: `قسط سلفة مسدَّد — ${current.id}`, debit: 0, credit: inst })
    }
  }
  rows.sort((a, b) => a.date.localeCompare(b.date))
  let bal = 0
  return rows.map((r) => { bal = +(bal + r.debit - r.credit).toFixed(3); return { ...r, balance: bal } })
}

const oldAdvCols: Col<OldAdvance>[] = [
  { key: 'id', header: 'كود السلفة', render: (a) => <Code className="font-bold">{a.id}</Code> },
  { key: 'req', header: 'تاريخ الطلب', render: (a) => <Code>{fmtDate(a.requestedAt)}</Code> },
  { key: 'closed', header: 'تاريخ الإغلاق', render: (a) => <Code>{fmtDate(a.closedAt)}</Code> },
  { key: 'amount', header: 'المبلغ', numeric: true, render: (a) => <Num kind="money" value={a.amount} />, total: (rows) => <Num kind="money" value={rows.reduce((s, r) => s + r.amount, 0)} tone="total" bold /> },
  { key: 'inst', header: 'عدد الأقساط', numeric: true, render: (a) => <Num kind="int" value={a.installments} /> },
  { key: 'status', header: 'الحالة', render: () => <Badge tone="emerald">مكتملة</Badge> },
]

const schedCols: Col<Installment>[] = [
  { key: 'n', header: 'القسط', numeric: true, render: (i) => <Num kind="int" value={i.n} /> },
  { key: 'due', header: 'تاريخ الاستحقاق', render: (i) => <Code>{fmtDate(i.dueDate)}</Code> },
  { key: 'amount', header: 'المبلغ', numeric: true, render: (i) => <Num kind="money" value={i.amount} /> },
  { key: 'status', header: 'الحالة', render: (i) => i.posted ? <Badge tone="emerald">مرحّل</Badge> : <Badge tone="amber">غير مرحّل</Badge> },
]

const leaveCols: Col<LeaveBalance>[] = [
  { key: 'name', header: 'نوع الإجازة', render: (l) => <span className="font-semibold text-slate-700">{l.name}</span>, sub: undefined },
  { key: 'anchor', header: 'المرساة التعاقدية (سنة العقد)', render: (l) => <span className="num text-[11px]">{fmtDate(l.anchorFrom)} ← {fmtDate(l.anchorTo)}</span> },
  { key: 'entitled', header: 'المستحق', numeric: true, render: (l) => <Num kind="num" dp={1} value={l.entitled} /> },
  { key: 'used', header: 'المستخدم', numeric: true, render: (l) => <Num kind="num" dp={1} value={l.used} /> },
  { key: 'remaining', header: 'الرصيد', numeric: true, render: (l) => <Num kind="num" dp={1} value={l.remaining} tone={l.remaining <= 2 ? 'bad' : 'good'} bold /> },
]

const ledgerCols: Col<LedgerRowB>[] = [
  { key: 'date', header: 'التاريخ', render: (r) => <Code>{fmtDate(r.date)}</Code> },
  { key: 'kind', header: 'البيان', render: (r) => r.kind },
  {
    key: 'debit', header: 'مدين', numeric: true,
    render: (r) => r.debit ? <Num kind="money" value={r.debit} tone="bad" /> : <span className="text-slate-300">—</span>,
    total: (rows) => <Num kind="money" value={rows.reduce((s, r) => s + r.debit, 0)} tone="bad" bold />,
  },
  {
    key: 'credit', header: 'دائن', numeric: true,
    render: (r) => r.credit ? <Num kind="money" value={r.credit} tone="good" /> : <span className="text-slate-300">—</span>,
    total: (rows) => <Num kind="money" value={rows.reduce((s, r) => s + r.credit, 0)} tone="good" bold />,
  },
  {
    key: 'balance', header: 'الرصيد الجاري', numeric: true,
    render: (r) => <Num kind="money" value={r.balance} tone="auto" bold />,
    total: (rows) => rows.length ? <Num kind="money" value={rows[rows.length - 1].balance} tone="total" bold /> : null,
  },
]

export default function Screen({ screen }: { screen: ScreenDef }) {
  const [jobNo, setJobNo] = useState(DEFAULT_JOBNO)
  const employee = employeeByJobNo(jobNo) ?? FEATURED
  const currentAdvance = ADVANCES.find((a) => a.jobNo === employee.jobNo)

  const oldAdvances = useMemo(() => buildOldAdvances(employee), [employee])
  const schedule = useMemo(() => currentAdvance ? buildSchedule(currentAdvance) : [], [currentAdvance])
  const leaveBalances = useMemo(() => buildLeaveBalances(employee), [employee])
  const ledger = useMemo(() => buildLedger(oldAdvances, currentAdvance), [oldAdvances, currentAdvance])

  const closingBalance = ledger.length ? ledger[ledger.length - 1].balance : 0
  const totalLeaveRemaining = +leaveBalances.reduce((s, l) => s + l.remaining, 0).toFixed(1)
  const gap = currentAdvance ? +(currentAdvance.withheld - currentAdvance.vouchered).toFixed(3) : 0

  return (
    <Page
      screen={screen}
      icon={<Wallet className="w-4 h-4" />}
      toolbar={
        <Control label="الموظف">
          <ControlSelect value={jobNo} onChange={(e) => setJobNo(e.target.value)}>
            {PICKABLE.map((e) => <option key={e.jobNo} value={e.jobNo}>{e.name} — {e.jobNo}</option>)}
          </ControlSelect>
        </Control>
      }
    >
      <div className="shrink-0 grid grid-cols-2 md:grid-cols-4 gap-2">
        <KpiCard label="الرصيد الجاري للسلفة" value={<Num kind="money" value={closingBalance} tone="auto" bold />} icon={<Landmark className="w-4 h-4" />} tone="blue" context="آخر حركة في الكشف" />
        <KpiCard
          label="رصيد الأمانات (موقف)"
          value={employee.held ? <Num kind="money" value={employee.suspenseBalance} tone="bad" bold /> : <Num kind="money" value={0} tone="muted" />}
          icon={<PiggyBank className="w-4 h-4" />}
          tone={employee.held ? 'red' : 'slate'}
          context="FR-PAY-17(b)"
        />
        <KpiCard label="إجمالي أيام الإجازات المتبقية" value={<Num kind="num" dp={1} value={totalLeaveRemaining} bold />} icon={<CalendarDays className="w-4 h-4" />} tone="emerald" context="عبر كل الأنواع" />
        <KpiCard
          label="أقساط السلفة الحالية"
          value={currentAdvance ? <span className="num">{currentAdvance.paidInstallments}<span className="text-slate-400">/</span>{currentAdvance.installments}</span> : <span className="text-slate-300">—</span>}
          icon={<Receipt className="w-4 h-4" />}
          tone="amber"
          context="مرحّل / إجمالي"
        />
      </div>

      <Card className="shrink-0" title="خطة السلفة الحالية وجدول الأقساط" icon={<Landmark className="w-3.5 h-3.5" />} refId="FR-PAY-10">
        {currentAdvance ? (
          <div className="space-y-3">
            <div className="grid grid-cols-2 md:grid-cols-5 gap-3 text-xs">
              <div><div className="micro">كود السلفة</div><div className="font-bold"><Code>{currentAdvance.id}</Code></div></div>
              <div><div className="micro">المبلغ المطلوب</div><div className="font-bold"><Num kind="money" value={currentAdvance.requested} /></div></div>
              <div><div className="micro">المبلغ المعتمد</div><div className="font-bold"><Num kind="money" value={currentAdvance.approved} tone="total" /></div></div>
              <div><div className="micro">رقم السند</div><div className="font-bold">{currentAdvance.voucherNo ? <Code>{currentAdvance.voucherNo}</Code> : <Badge tone="amber">بدون سند</Badge>}</div></div>
              <div><div className="micro">الحالة</div><div className="font-bold"><Badge tone={currentAdvance.status === 'مكتملة' ? 'emerald' : currentAdvance.status === 'مرفوضة' ? 'red' : 'blue'}>{currentAdvance.status}</Badge></div></div>
            </div>
            <div className="border border-slate-200 rounded overflow-hidden"><DataTable cols={schedCols} rows={schedule} rowKey={(i) => i.n} rowTone={(i) => i.posted ? 'ok' : undefined} footer countLabel="قسط" /></div>
          </div>
        ) : (
          <EmptyState icon={<Landmark className="w-5 h-5" />} title="لا توجد سلفة نشطة حالياً" hint="لم يُسجَّل طلب سلفة قائم لهذا الموظف في الفترة الحالية." />
        )}
      </Card>

      <Card className="shrink-0" title="السلف القديمة (مغلقة)" icon={<PiggyBank className="w-3.5 h-3.5" />} bodyClass="p-0" footer={<RowCount n={oldAdvances.length} label="سلفة مغلقة" />}>
        <DataTable cols={oldAdvCols} rows={oldAdvances} rowKey={(a) => a.id} empty="لا توجد سلف قديمة مغلقة لهذا الموظف" />
      </Card>

      <Card className="shrink-0" title="أرصدة الإجازات — بالمرساة التعاقدية" icon={<CalendarDays className="w-3.5 h-3.5" />} refId="FR-PAY-15" bodyClass="p-0" footer={<RowCount n={leaveBalances.length} label="نوع إجازة" />}>
        <DataTable cols={leaveCols} rows={leaveBalances} rowKey={(l) => l.code} />
      </Card>

      <Card title="كشف الحركة المالية (سجل السلف والاستقطاعات)" icon={<Receipt className="w-3.5 h-3.5" />} refId="FR-PAY-10" bodyClass="p-0" className="flex-1 min-h-0">
        <DataTable
          cols={ledgerCols}
          rows={ledger}
          rowKey={(r, i) => `${r.date}-${i}`}
          rowTone={(r) => r.balance < 0 ? 'danger' : undefined}
          footer
          countLabel="حركة"
          empty="لا توجد حركات مالية مسجَّلة لهذا الموظف"
          className="max-h-[46vh]"
        />
      </Card>

      <Callout className="shrink-0"
        tone={!currentAdvance ? 'slate' : gap > 0.001 ? 'amber' : 'emerald'}
        title="تسوية الكشف مقابل السند — مستقطع مقابل مصروف"
        icon={<AlertTriangle className="w-3.5 h-3.5" />}
        right={<RefTag>FR-PAY-10</RefTag>}
      >
        {currentAdvance ? (
          <>
            المستقطع من كشوف الرواتب حتى الآن <Num kind="money" value={currentAdvance.withheld} bold /> د.أ — الموثَّق فعلياً بموجب سند الصرف{' '}
            <Num kind="money" value={currentAdvance.vouchered} bold /> د.أ.
            {gap > 0.001 && (
              <span className="block mt-1">
                الفارق غير المُوثَّق بسند: <Num kind="money" value={gap} tone="bad" bold /> د.أ.
                {currentAdvance.note && <Badge tone="red" className="mr-2">{currentAdvance.note}</Badge>}
              </span>
            )}
          </>
        ) : (
          <>لا توجد سلفة نشطة لإجراء التسوية عليها لهذا الموظف حالياً.</>
        )}
      </Callout>
    </Page>
  )
}
