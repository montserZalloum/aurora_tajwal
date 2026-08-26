import { useState } from 'react'
import {
  Banknote, Landmark, Smartphone, Coins, FileText, Lock, Download, Store,
  CheckCircle2, AlertTriangle, ShieldAlert,
} from 'lucide-react'
import {
  Page, EmptyState, Control, Card, KpiCard, Callout, DataTable, RowCount,
  Num, Code, Badge, RefTag, Button, Modal, Tabs,
  type Col, type TabDef,
} from '../../ui'
import { PAYSLIPS, buildPayslip } from '../../data/payroll'
import type { Payslip } from '../../data/payroll'
import { EMPLOYEES, employeeByJobNo } from '../../data/employees'
import type { Employee } from '../../data/employees'
import { DISBURSEMENT_CHANNELS, BANKS, USERS, siteById, EXCHANGE_HOUSES } from '../../data/core'
import type { ScreenDef } from '../../nav/screens'

/** TRUNC(net,2) — §5.5.9: the payable amount is cut, never rounded, applied once. */
const netPayable = (n: number) => Math.trunc(n * 100) / 100

type Channel = (typeof DISBURSEMENT_CHANNELS)[number]

const BANK_NAMES = new Set(BANKS.map((b) => b.name))

const CASHIER_BY_SITE: Partial<Record<string, string>> = {
  CEM: 'يوسف الحياري — أمين صندوق سمنترا',
  JPMC: 'ماهر السرحان — أمين صندوق الفوسفات',
  GLD: 'عدنان أبو زيد — أمين صندوق الجولدن',
  TAD: 'رامي العموش — أمين صندوق التضامن',
  AMCO: 'باسل الدروبي — أمين صندوق AMCO',
  SHD: 'نضال الغزاوي — أمين صندوق الشت داون',
  // GAS و ATR: لا يوجد أمين صندوق مسنَد بعد — فجوة تحقّق متعمدة لهذا العرض
}

/** Held employees excluded from every channel below — the point of this screen (FR-PAY-17b). */
const HELD_FROM_RUN: Payslip[] = PAYSLIPS.filter((p) => p.held)
const HELD_JOBNOS = new Set(HELD_FROM_RUN.map((p) => p.jobNo))
const EXTRA_HELD: Payslip[] = EMPLOYEES.filter((e) => e.held && !HELD_JOBNOS.has(e.jobNo))
  .slice(0, Math.max(0, 3 - HELD_FROM_RUN.length))
  .map((e) => buildPayslip(e.jobNo))
const RUN_PAYSLIPS: Payslip[] = [...PAYSLIPS, ...EXTRA_HELD]

type HeldRow = { payslip: Payslip; employee: Employee; appliedBy: string }
const HOLD_APPLIERS = [
  USERS.find((u) => u.role === 'مدير الموارد البشرية')?.name ?? 'ريم الشوابكة',
  USERS.find((u) => u.role === 'محاسب رواتب')?.name ?? 'أحمد الرياحي',
]
const HELD_ROWS: HeldRow[] = RUN_PAYSLIPS.filter((p) => p.held).map((p, i) => ({
  payslip: p,
  employee: employeeByJobNo(p.jobNo)!,
  appliedBy: HOLD_APPLIERS[i % HOLD_APPLIERS.length],
}))

const NON_HELD: Payslip[] = RUN_PAYSLIPS.filter((p) => !p.held)

type BankRow = { payslip: Payslip; employee: Employee; iban: string; bank: string; issues: string[] }
type CashRow = { payslip: Payslip; employee: Employee; cashier: string | null; issues: string[] }
type WalletRow = { payslip: Payslip; employee: Employee; provider: string | null; phone: string; issues: string[] }
type CheckRow = { payslip: Payslip; employee: Employee; checkNo: string | null; issues: string[] }
type ExchangeRow = { payslip: Payslip; employee: Employee; house: string; branch: string; docId: string; issues: string[] }

const BANK_ROWS: BankRow[] = NON_HELD
  .map((p) => ({ payslip: p, employee: employeeByJobNo(p.jobNo)! }))
  .filter((r) => r.employee.channel === 'حوالة بنكية')
  .map((r, i) => {
    const missingIban = i % 9 === 3
    const freeTextBank = i % 13 === 6
    const iban = missingIban ? '' : r.employee.iban
    const bank = freeTextBank ? 'بنك الأهلية (اسم حر — غير مدرج)' : r.employee.bank
    const issues: string[] = []
    if (!iban) issues.push('رقم الآيبان غير مسجَّل')
    if (!BANK_NAMES.has(bank)) issues.push('اسم بنك حر — غير مطابق لقائمة البنوك المعتمدة')
    return { ...r, iban, bank, issues }
  })

const CASH_ROWS: CashRow[] = NON_HELD
  .map((p) => ({ payslip: p, employee: employeeByJobNo(p.jobNo)! }))
  .filter((r) => r.employee.channel === 'نقداً — أمين الصندوق')
  .map((r) => {
    const cashier = CASHIER_BY_SITE[r.employee.siteId] ?? null
    return { ...r, cashier, issues: cashier ? [] : ['لا يوجد أمين صندوق مسنَد لهذا الموقع'] }
  })

const WALLET_ROWS: WalletRow[] = NON_HELD
  .map((p) => ({ payslip: p, employee: employeeByJobNo(p.jobNo)! }))
  .filter((r) => r.employee.channel === 'محفظة إلكترونية')
  .map((r) => ({ ...r, provider: null, phone: r.employee.phone, issues: ['لا يوجد مزوّد محفظة مسجَّل (Orange Money / Zain Cash)'] }))

const EXCHANGE_ROWS: ExchangeRow[] = NON_HELD
  .map((p) => ({ payslip: p, employee: employeeByJobNo(p.jobNo)! }))
  .filter((r) => r.employee.channel === 'شركة صرافة')
  .map((r, i) => {
    // The unbanked are paid at a counter: the beneficiary name must match the
    // document exactly, and a missing branch makes the transfer unclaimable.
    const house = EXCHANGE_HOUSES[i % EXCHANGE_HOUSES.length]
    const noBranch = i % 8 === 5
    const noDocId = !r.employee.nationalId && i % 3 === 1
    const issues: string[] = []
    if (noBranch) issues.push('لا يوجد فرع استلام محدَّد — الحوالة غير قابلة للصرف')
    if (noDocId) issues.push('لا يوجد رقم وثيقة للمستفيد — يتعذّر التطابق عند الشباك')
    return { ...r, house, branch: noBranch ? '' : `فرع ${siteById(r.employee.siteId).name}`, docId: noDocId ? '' : (r.employee.nationalId || 'PASSPORT'), issues }
  })

const CHECK_ROWS: CheckRow[] = NON_HELD
  .map((p) => ({ payslip: p, employee: employeeByJobNo(p.jobNo)! }))
  .filter((r) => r.employee.channel === 'شيك')
  .map((r) => ({ ...r, checkNo: null, issues: ['لا يوجد رقم شيك مصدَر'] }))

const TOTAL_NET_ALL = RUN_PAYSLIPS.reduce((a, p) => a + netPayable(p.net), 0)
const TOTAL_HELD = HELD_ROWS.reduce((a, r) => a + netPayable(r.payslip.net), 0)
const TOTAL_DISBURSED = TOTAL_NET_ALL - TOTAL_HELD

const CHANNEL_META: Record<Channel, { icon: React.ReactNode; count: number; total: number }> = {
  'حوالة بنكية': { icon: <Landmark className="w-3.5 h-3.5" />, count: BANK_ROWS.length, total: BANK_ROWS.reduce((a, r) => a + netPayable(r.payslip.net), 0) },
  'شركة صرافة': { icon: <Store className="w-3.5 h-3.5" />, count: EXCHANGE_ROWS.length, total: EXCHANGE_ROWS.reduce((a, r) => a + netPayable(r.payslip.net), 0) },
  'محفظة إلكترونية': { icon: <Smartphone className="w-3.5 h-3.5" />, count: WALLET_ROWS.length, total: WALLET_ROWS.reduce((a, r) => a + netPayable(r.payslip.net), 0) },
  'نقداً — أمين الصندوق': { icon: <Coins className="w-3.5 h-3.5" />, count: CASH_ROWS.length, total: CASH_ROWS.reduce((a, r) => a + netPayable(r.payslip.net), 0) },
  'شيك': { icon: <FileText className="w-3.5 h-3.5" />, count: CHECK_ROWS.length, total: CHECK_ROWS.reduce((a, r) => a + netPayable(r.payslip.net), 0) },
  'موقف — أمانات': { icon: <Lock className="w-3.5 h-3.5" />, count: HELD_ROWS.length, total: TOTAL_HELD },
}

/** The four payable channels must sum back to TOTAL_DISBURSED — the exclusion identity
 *  is rendered, not asserted (PRD-INV-9 / §1.1 «موقف» inside a total). */
const CHANNEL_SUM = DISBURSEMENT_CHANNELS
  .filter((ch) => ch !== 'موقف — أمانات')
  .reduce((a, ch) => a + CHANNEL_META[ch].total, 0)

function IssueBadge({ issues }: { issues: string[] }) {
  return issues.length === 0
    ? <Badge tone="emerald" dot>صالح</Badge>
    : <Badge tone="red" dot><Num kind="int" value={issues.length} /> ملاحظة</Badge>
}

function EmpCell({ e }: { e: Employee }) {
  return (
    <div className="min-w-0">
      <div className="font-bold text-slate-800 truncate">{e.name}</div>
      <div className="text-[10px] text-slate-400 flex items-center gap-1">
        <Code>{e.jobNo}</Code><span>·</span><span>{siteById(e.siteId).name}</span>
      </div>
    </div>
  )
}

export default function Screen({ screen }: { screen: ScreenDef }) {
  const [active, setActive] = useState<Channel>('حوالة بنكية')
  const [exportOpen, setExportOpen] = useState<Channel | null>(null)
  const [exported, setExported] = useState<Set<Channel>>(new Set())
  const [releaseDenied, setReleaseDenied] = useState<string | null>(null)

  const tabs: TabDef[] = DISBURSEMENT_CHANNELS.filter((ch) => ch !== 'موقف — أمانات').map((ch) => ({
    id: ch,
    label: ch,
    icon: CHANNEL_META[ch].icon,
    badge: <span className="num text-[10px] font-bold text-slate-400">{CHANNEL_META[ch].count}</span>,
  }))

  const bankCols: Col<BankRow>[] = [
    { key: 'emp', header: 'الموظف', sticky: true, render: (r) => <EmpCell e={r.employee} /> },
    { key: 'iban', header: 'الآيبان', render: (r) => <Code className={!r.iban ? 'text-red-500' : ''}>{r.iban || 'غير مسجَّل'}</Code> },
    { key: 'bank', header: 'البنك', render: (r) => <span className={!BANK_NAMES.has(r.bank) ? 'text-red-500 font-bold' : ''}>{r.bank}</span> },
    { key: 'status', header: 'الحالة', align: 'center', render: (r) => <IssueBadge issues={r.issues} /> },
    { key: 'net', header: 'الصافي القابل للصرف', numeric: true, render: (r) => <Num kind="money" value={netPayable(r.payslip.net)} />, total: (rows) => <Num kind="money" tone="total" value={rows.reduce((a, r) => a + netPayable(r.payslip.net), 0)} /> },
  ]

  const cashCols: Col<CashRow>[] = [
    { key: 'emp', header: 'الموظف', sticky: true, render: (r) => <EmpCell e={r.employee} /> },
    { key: 'cashier', header: 'أمين الصندوق', render: (r) => r.cashier ?? <span className="text-red-500 font-bold">غير مسنَد</span> },
    { key: 'status', header: 'الحالة', align: 'center', render: (r) => <IssueBadge issues={r.issues} /> },
    { key: 'net', header: 'الصافي القابل للصرف', numeric: true, render: (r) => <Num kind="money" value={netPayable(r.payslip.net)} />, total: (rows) => <Num kind="money" tone="total" value={rows.reduce((a, r) => a + netPayable(r.payslip.net), 0)} /> },
  ]

  const walletCols: Col<WalletRow>[] = [
    { key: 'emp', header: 'الموظف', sticky: true, render: (r) => <EmpCell e={r.employee} /> },
    { key: 'provider', header: 'المزوّد', render: (r) => r.provider ?? <span className="text-red-500 font-bold">غير مسجَّل</span> },
    { key: 'phone', header: 'الهاتف', render: (r) => <Code>{r.phone}</Code> },
    { key: 'status', header: 'الحالة', align: 'center', render: (r) => <IssueBadge issues={r.issues} /> },
    { key: 'net', header: 'الصافي القابل للصرف', numeric: true, render: (r) => <Num kind="money" value={netPayable(r.payslip.net)} />, total: (rows) => <Num kind="money" tone="total" value={rows.reduce((a, r) => a + netPayable(r.payslip.net), 0)} /> },
  ]

  const exchangeCols: Col<ExchangeRow>[] = [
    { key: 'emp', header: 'الموظف', sticky: true, render: (r) => <EmpCell e={r.employee} /> },
    { key: 'house', header: 'شركة الصرافة', render: (r) => r.house },
    { key: 'branch', header: 'فرع الاستلام', render: (r) => r.branch || <span className="text-red-500 font-bold">غير محدَّد</span> },
    { key: 'doc', header: 'وثيقة المستفيد', sub: 'ID / Passport', render: (r) => r.docId ? <Code>{r.docId}</Code> : <span className="text-red-500 font-bold">غير مسجَّلة</span> },
    { key: 'status', header: 'الحالة', align: 'center', render: (r) => <IssueBadge issues={r.issues} /> },
    { key: 'net', header: 'الصافي القابل للصرف', numeric: true, render: (r) => <Num kind="money" value={netPayable(r.payslip.net)} />, total: (rows) => <Num kind="money" tone="total" value={rows.reduce((a, r) => a + netPayable(r.payslip.net), 0)} /> },
  ]

  const checkCols: Col<CheckRow>[] = [
    { key: 'emp', header: 'الموظف', sticky: true, render: (r) => <EmpCell e={r.employee} /> },
    { key: 'chk', header: 'رقم الشيك', render: (r) => r.checkNo ?? <span className="text-red-500 font-bold">غير مصدَر</span> },
    { key: 'status', header: 'الحالة', align: 'center', render: (r) => <IssueBadge issues={r.issues} /> },
    { key: 'net', header: 'الصافي القابل للصرف', numeric: true, render: (r) => <Num kind="money" value={netPayable(r.payslip.net)} />, total: (rows) => <Num kind="money" tone="total" value={rows.reduce((a, r) => a + netPayable(r.payslip.net), 0)} /> },
  ]

  const heldCols: Col<HeldRow>[] = [
    { key: 'emp', header: 'الموظف', sticky: true, render: (r) => <EmpCell e={r.employee} /> },
    { key: 'reason', header: 'حالة الكشف', render: (r) => <span className="text-[11px] text-slate-500">{r.payslip.blockReason ?? 'موقف للصرف'}</span> },
    { key: 'net', header: 'صافي هذا الكشف (مستبعد)', numeric: true, render: (r) => <Num kind="money" tone="bad" value={netPayable(r.payslip.net)} />, total: (rows) => <Num kind="money" tone="bad" bold value={rows.reduce((a, r) => a + netPayable(r.payslip.net), 0)} /> },
    { key: 'susp', header: 'رصيد الأمانات المتراكم', numeric: true, render: (r) => <Num kind="money" tone="bad" value={r.employee.suspenseBalance} /> },
    { key: 'by', header: 'طبّق الحجز', render: (r) => <span className="text-[11px]">{r.appliedBy}</span> },
    {
      key: 'release', header: 'رفع الحجز', align: 'center',
      render: (r) => (
        <Button variant="ghost" className="!text-red-600 !text-[10px]" onClick={() => setReleaseDenied(r.employee.jobNo)}>
          <Lock className="w-3 h-3" /> رفع الحجز
        </Button>
      ),
    },
  ]

  const currentRows = active === 'حوالة بنكية' ? BANK_ROWS : active === 'شركة صرافة' ? EXCHANGE_ROWS : active === 'نقداً — أمين الصندوق' ? CASH_ROWS : active === 'محفظة إلكترونية' ? WALLET_ROWS : CHECK_ROWS
  const currentIssues = currentRows.filter((r) => r.issues.length > 0)
  const deniedRow = releaseDenied ? HELD_ROWS.find((r) => r.employee.jobNo === releaseDenied) : undefined

  return (
    <Page
      screen={screen}
      icon={<Banknote className="w-4 h-4" />}
      toolbar={
        <>
          <Control label="الفترة">آب 2026</Control>
          <Control label="قسائم هذا التشغيل"><Num kind="int" value={RUN_PAYSLIPS.length} /></Control>
          <Control label="القاعدة"><RefTag>FR-PAY-17</RefTag></Control>
        </>
      }
    >
      <Card className="shrink-0" refId="PRD-INV-13 · FR-PAY-17(b)" title="معادلة الاستبعاد — الصافي المحسوب ناقص المحتجز يساوي المصروف فعلياً">
        <div className="grid grid-cols-3 gap-3">
          <KpiCard label="إجمالي الصافي المحسوب لكل الكشوف" value={<Num kind="money" value={TOTAL_NET_ALL} />} icon={<Banknote className="w-4 h-4" />} tone="blue" context={<RowCount n={RUN_PAYSLIPS.length} label="كشف راتب" />} />
          <KpiCard label="ناقص: محتجز «موقف» (مستبعد من كل ملف دفع)" value={<Num kind="money" tone="bad" value={-TOTAL_HELD} />} icon={<Lock className="w-4 h-4" />} tone="red" context={<RowCount n={HELD_ROWS.length} label="موظف موقَف" />} />
          <KpiCard label="يساوي: المصروف فعلياً عبر كل القنوات" value={<Num kind="money" tone="good" value={TOTAL_DISBURSED} />} icon={<CheckCircle2 className="w-4 h-4" />} tone="emerald" context={<RowCount n={NON_HELD.length} label="كشف قابل للصرف" />} />
        </div>
        <div className="mt-3 border border-slate-200 rounded overflow-hidden">
          <div className="bg-slate-50 px-2.5 py-1 text-[10px] font-bold text-slate-500 border-b border-slate-200">تفكيك «المصروف فعلياً» على القنوات — المجموع يطابق البطاقة الخضراء أعلاه</div>
          <div className="grid grid-cols-2 md:grid-cols-5 divide-x divide-x-reverse divide-slate-100">
            {DISBURSEMENT_CHANNELS.filter((ch) => ch !== 'موقف — أمانات').map((ch) => (
              <div key={ch} className="p-2">
                <div className="flex items-center gap-1 text-[10px] text-slate-500">{CHANNEL_META[ch].icon}{ch}</div>
                <Num kind="money" value={CHANNEL_META[ch].total} className="block text-xs font-bold mt-0.5" />
                <RowCount n={CHANNEL_META[ch].count} label="كشف" className="block" />
              </div>
            ))}
            <div className="p-2 bg-emerald-50">
              <div className="text-[10px] text-slate-500">مجموع القنوات</div>
              <Num kind="money" tone="total" value={CHANNEL_SUM} className="block text-xs font-bold mt-0.5" />
              <RowCount n={NON_HELD.length} label="كشف مصروف" className="block" />
            </div>
          </div>
        </div>
        <Callout tone="amber" className="mt-3" icon={<AlertTriangle className="w-3.5 h-3.5" />} title="لماذا هذه المعادلة ظاهرة صراحة">
          في الملف الأصلي كان الحجز مجرّد وسم نصّي داخل إجمالي واحد، فصُرف <Num kind="money" value={568.33} className="mx-1" /> د.أ لموظف موقَف. هنا «موقف» حساب أمانات فعلي: يُحسب صافي الكشف، يُستبعد من كل ملف دفع أدناه، ويُحوَّل لرصيد أمانات ظاهر — وليس نصاً داخل مجموع.
        </Callout>
      </Card>

      <Card
        refId="FR-PAY-17(b) · PRD-INV-14"
        title={<span className="flex items-center gap-1.5"><ShieldAlert className="w-3.5 h-3.5 text-red-600" />قائمة «موقف» — الموظفون المحجوز صافيهم</span>}
        className="shrink-0 border-red-200"
      >
        {HELD_ROWS.length === 0 ? (
          <EmptyState icon={<Lock className="w-5 h-5" />} title="لا يوجد موظفون موقَفون في هذا التشغيل" />
        ) : (
          <>
            <DataTable cols={heldCols} rows={HELD_ROWS} rowKey={(r) => r.employee.jobNo} footer countLabel="موظف موقَف" />
            {deniedRow && (
              <Callout tone="red" className="mt-2" icon={<ShieldAlert className="w-3.5 h-3.5" />} title={`مرفوض — فصل الصلاحيات (PRD-INV-14)`}>
                طبّق الحجز على <b>{deniedRow.employee.name}</b> المستخدم «{deniedRow.appliedBy}»؛ لا يملك نفس المستخدم صلاحية رفعه — يتطلّب مستخدماً آخر بصلاحية مستقلة.
                <button className="text-[10px] underline mr-2" onClick={() => setReleaseDenied(null)}>إغلاق</button>
              </Callout>
            )}
          </>
        )}
      </Card>

      <Tabs className="shrink-0" tabs={tabs} active={active} onChange={(id) => setActive(id as Channel)} />

      <Card className="shrink-0"
        title={<span className="flex items-center gap-1.5">{CHANNEL_META[active].icon}{active} — تعليمات الدفع</span>}
        refId="FR-PAY-17"
        actions={
          exported.has(active) ? (
            <Badge tone="emerald" dot>تم تصدير ملف الدفع</Badge>
          ) : (
            <Button variant="primary" icon={<Download className="w-3.5 h-3.5" />} onClick={() => setExportOpen(active)} disabled={currentRows.length === 0}>
              تصدير ملف الدفع
            </Button>
          )
        }
      >
        {currentRows.length === 0 ? (
          <EmptyState icon={CHANNEL_META[active].icon} title={`لا توجد كشوف على قناة «${active}» في هذا التشغيل`} hint="القناة معرَّفة ومتاحة للتوسّع؛ لم يُسنَد إليها أي موظف بعد." />
        ) : (
          <>
            {active === 'شركة صرافة' && <DataTable cols={exchangeCols} rows={EXCHANGE_ROWS} rowKey={(r) => r.employee.jobNo} rowTone={(r) => (r.issues.length > 0 ? 'danger' : undefined)} footer countLabel="موظف" />}
            {active === 'حوالة بنكية' && <DataTable cols={bankCols} rows={BANK_ROWS} rowKey={(r) => r.employee.jobNo} rowTone={(r) => (r.issues.length > 0 ? 'danger' : undefined)} footer countLabel="موظف" />}
            {active === 'نقداً — أمين الصندوق' && <DataTable cols={cashCols} rows={CASH_ROWS} rowKey={(r) => r.employee.jobNo} rowTone={(r) => (r.issues.length > 0 ? 'danger' : undefined)} footer countLabel="موظف" />}
            {active === 'محفظة إلكترونية' && <DataTable cols={walletCols} rows={WALLET_ROWS} rowKey={(r) => r.employee.jobNo} rowTone={(r) => (r.issues.length > 0 ? 'danger' : undefined)} footer countLabel="موظف" />}
            {active === 'شيك' && <DataTable cols={checkCols} rows={CHECK_ROWS} rowKey={(r) => r.employee.jobNo} rowTone={(r) => (r.issues.length > 0 ? 'danger' : undefined)} footer countLabel="موظف" />}
          </>
        )}
        <RowCount n={currentRows.length} label={`صف على قناة ${active}`} className="mt-1" />
      </Card>

      <Modal
        open={exportOpen !== null}
        onClose={() => setExportOpen(null)}
        title={`تقرير التحقق قبل التصدير — ${exportOpen ?? ''}`}
        icon={<Download className="w-4 h-4" />}
        refId="Pre-export validation"
        footer={
          <>
            <Button variant="secondary" onClick={() => setExportOpen(null)}>إلغاء</Button>
            <Button
              variant="success"
              disabled={currentIssues.length > 0}
              onClick={() => { if (exportOpen) setExported((s) => new Set(s).add(exportOpen)); setExportOpen(null) }}
            >
              تأكيد التصدير
            </Button>
          </>
        }
      >
        {currentIssues.length === 0 ? (
          <Callout tone="emerald" icon={<CheckCircle2 className="w-3.5 h-3.5" />} title="جاهز للتصدير">
            كل الحقول المطلوبة لقناة «{active}» مكتملة عبر <Num kind="int" value={currentRows.length} className="mx-1" /> صف — لا توجد ملاحظات حاجبة.
          </Callout>
        ) : (
          <Callout tone="red" icon={<AlertTriangle className="w-3.5 h-3.5" />} title={<><Num kind="int" value={currentIssues.length} bold /> صف يمنع التصدير</>}>
            التصدير محجوب حتى تُستكمل الحقول المطلوبة لكل صف أدناه.
          </Callout>
        )}
        {currentIssues.length > 0 && (
          <div className="border border-slate-200 rounded divide-y divide-slate-100">
            {currentIssues.map((r) => (
              <div key={r.employee.jobNo} className="p-2 flex items-center justify-between gap-2 text-[11px]">
                <span className="font-bold text-slate-700">{r.employee.name} <Code className="text-slate-400">({r.employee.jobNo})</Code></span>
                <span className="text-red-600 font-semibold">{r.issues.join(' · ')}</span>
              </div>
            ))}
          </div>
        )}
      </Modal>
    </Page>
  )
}
