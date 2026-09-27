import { useSearchParams } from 'react-router-dom'
import { Wallet, Landmark, PiggyBank, CalendarDays, Receipt, AlertTriangle, Info } from 'lucide-react'
import { Page } from '../../ui/Page'
import { Card, KpiCard, Callout } from '../../ui/Card'
import { DataTable, RowCount, type Col } from '../../ui/DataTable'
import { Num, Code } from '../../ui/Num'
import { Badge, RefTag } from '../../ui/Badge'
import { fmtDate } from '../../lib/format'
import {
  ADVANCE_STATUS_AR, useFinancialAccount,
  type AdvanceRow, type InstallmentRow, type LeaveBalanceRow, type LedgerRow,
} from '../../api/identity'
import { messageOf } from '../../lib/api-errors'
import type { ScreenDef } from '../../nav/screens'

/**
 * E-6 «الحساب المالي للموظف» — wired to `GET /api/persons/{id}/financial-account`
 * (spec §4, §5, §8).
 *
 * The endpoint is REAL and its answer is EMPTY until phase 5 fills the ledgers. That is
 * spec §8's deviation, and it makes this screen unlike every other one in the wave: what
 * is on trial here is not a table of rows, it is whether a screen with nothing to show
 * can still tell the truth about WHY it has nothing.
 *
 * A loading account, an empty account and a broken account are three different facts
 * about a man's money, and one grey `EmptyState` is a plausible render of all three. A
 * payroll accountant who cannot tell them apart goes on to approve a second advance on
 * top of a live one. So:
 *
 *   while the request is in flight, every section says it is still asking;
 *   when the account arrives empty, every section says it is empty AND says that its
 *   data arrives in phase 5 — «لا يوجد» and «لم يُبنَ بعد» are different answers;
 *   when the request fails, the server's own Arabic is on screen and no phase-5 note is,
 *   because a failure dressed as an empty account is the dangerous one.
 *
 * `total_row_count: 0` is stated three times over rather than hidden: zero is an answer,
 * and «لا توجد بيانات» alone is a screen that might not have asked (INV-9).
 */

/** Every section's note when the server's answer is genuinely empty (spec §8). */
const PHASE_FIVE_NOTE = 'تصل بيانات هذا القسم مع المرحلة 5 — السلف والأمانات وأرصدة الإجازات تُكتب هناك.'

const LOADING = 'جارٍ التحميل…'
const FAILED = 'تعذّر تحميل هذا القسم'

/** A decimal the server sent, or an em dash — never a zero this screen made up. */
function Amount({ value, tone, bold }: { value: string | null | undefined; tone?: 'auto' | 'bad' | 'good' | 'total'; bold?: boolean }) {
  if (value == null) return <span className="text-slate-300">—</span>
  return <Num value={value} tone={tone} bold={bold} />
}

export default function Screen({ screen }: { screen: ScreenDef }) {
  const [search] = useSearchParams()
  const personId = search.get('person') ?? search.get('id') ?? undefined

  const account = useFinancialAccount(personId)

  const data = account.data
  const loading = !!personId && account.isPending && !account.isError
  const failed = account.isError

  /** Empty means the SERVER said so. `RowCount 0` and a phase-5 note are trivially
   *  satisfiable by a screen that renders them unconditionally — and such a screen
   *  shows «لا توجد حركات» over a real ledger the first time phase 5 writes one. */
  const sectionState = (rowCount: number | undefined): 'loading' | 'failed' | 'empty' | 'filled' => {
    if (loading) return 'loading'
    if (failed) return 'failed'
    if (!data) return 'loading'
    return rowCount === 0 ? 'empty' : 'filled'
  }

  const emptyTextFor = (state: ReturnType<typeof sectionState>, empty: string) =>
    state === 'loading' ? LOADING : state === 'failed' ? FAILED : empty

  const installmentRows = data?.current_advance?.installments.rows ?? []

  const advanceCols: Col<AdvanceRow>[] = [
    { key: 'voucher', header: 'رقم السند', render: (a) => <Code className="font-bold">{a.voucher_no}</Code> },
    { key: 'req', header: 'تاريخ الطلب', render: (a) => <Code>{fmtDate(a.requested_at)}</Code> },
    { key: 'closed', header: 'تاريخ الإغلاق', render: (a) => (a.closed_at ? <Code>{fmtDate(a.closed_at)}</Code> : <span className="text-slate-300">—</span>) },
    { key: 'amount', header: 'المبلغ المعتمد', numeric: true, render: (a) => <Amount value={a.approved_amount} /> },
    { key: 'outstanding', header: 'الرصيد المتبقي', numeric: true, render: (a) => <Amount value={a.outstanding_balance} tone="auto" /> },
    {
      key: 'inst', header: 'الأقساط', align: 'center',
      render: (a) => (
        <span className="num">{a.posted_installment_count}<span className="text-slate-400">/</span>{a.installment_count}</span>
      ),
    },
    { key: 'status', header: 'الحالة', align: 'center', render: (a) => <Badge tone="emerald">{ADVANCE_STATUS_AR[a.status] ?? '—'}</Badge> },
  ]

  const schedCols: Col<InstallmentRow>[] = [
    { key: 'n', header: 'القسط', numeric: true, render: (i) => <Num kind="int" value={i.sequence} /> },
    { key: 'period', header: 'دورة الاستقطاع', render: (i) => <Code>{i.due_period}</Code> },
    { key: 'due', header: 'تاريخ الاستحقاق', render: (i) => <Code>{fmtDate(i.due_date)}</Code> },
    { key: 'amount', header: 'المبلغ', numeric: true, render: (i) => <Amount value={i.amount} /> },
    {
      key: 'status', header: 'الحالة', align: 'center',
      render: (i) => (i.posted ? <Badge tone="emerald">مرحّل</Badge> : <Badge tone="amber">غير مرحّل</Badge>),
    },
  ]

  const leaveCols: Col<LeaveBalanceRow>[] = [
    { key: 'name', header: 'نوع الإجازة', render: (l) => <span className="font-semibold text-slate-700">{l.leave_type_name_ar}</span> },
    {
      key: 'anchor', header: 'المرساة التعاقدية (سنة العقد)',
      render: (l) => (
        <span className="text-[11px] flex items-center gap-1">
          <Code>{fmtDate(l.anchor_from)}</Code><Code>{fmtDate(l.anchor_to)}</Code>
        </span>
      ),
    },
    { key: 'opening', header: 'رصيد افتتاحي', numeric: true, render: (l) => <Amount value={l.opening_days} /> },
    { key: 'accrued', header: 'المستحق', numeric: true, render: (l) => <Amount value={l.accrued_days} /> },
    { key: 'taken', header: 'المستخدم', numeric: true, render: (l) => <Amount value={l.taken_days} /> },
    { key: 'available', header: 'الرصيد', numeric: true, render: (l) => <Amount value={l.available_days} bold /> },
  ]

  const ledgerCols: Col<LedgerRow>[] = [
    { key: 'date', header: 'التاريخ', render: (r) => <Code>{fmtDate(r.entry_date)}</Code> },
    { key: 'desc', header: 'البيان', render: (r) => <span className="text-slate-700">{r.description_ar}</span> },
    { key: 'ref', header: 'المرجع', render: (r) => (r.reference ? <Code>{r.reference}</Code> : <span className="text-slate-300">—</span>) },
    { key: 'debit', header: 'مدين', numeric: true, render: (r) => <Amount value={r.debit} tone="bad" /> },
    { key: 'credit', header: 'دائن', numeric: true, render: (r) => <Amount value={r.credit} tone="good" /> },
    { key: 'balance', header: 'الرصيد الجاري', numeric: true, render: (r) => <Amount value={r.balance} tone="auto" bold /> },
  ]

  const planState = sectionState(data ? (data.current_advance ? 1 : 0) : undefined)
  const advancesState = sectionState(data?.advances.total_row_count)
  const leaveState = sectionState(data?.leave.total_row_count)
  const ledgerState = sectionState(data?.ledger.total_row_count)

  return (
    <Page
      screen={screen}
      icon={<Wallet className="w-4 h-4" />}
      toolbar={
        data ? (
          <>
            <span className="flex items-center gap-2 text-xs">
              <span className="font-bold text-slate-800">{data.person_name_ar}</span>
              <Code className="text-slate-500">{data.master_job_number}</Code>
            </span>
            <span className="h-6 w-px bg-slate-200 mx-1" />
            <span className="text-[11px] text-slate-500">
              الأرصدة كما في <Code className="font-bold text-slate-800">{fmtDate(data.as_of)}</Code>
            </span>
          </>
        ) : (
          <span className="text-[11px] text-slate-500">
            الحساب المالي يخصّ الشخص لا العقد — يُفتح من سجل الموظفين أو من ملف الموظف.
          </span>
        )
      }
    >
      {failed && (
        <Callout className="shrink-0" tone="red" icon={<AlertTriangle className="w-4 h-4" />} title="لم يُحمَّل الحساب المالي — لا تُعرض أي أرقام بديلة">
          {messageOf(account.error)}
        </Callout>
      )}

      {!personId && (
        <Callout className="shrink-0" tone="slate" icon={<Info className="w-4 h-4" />} title="لم يُحدَّد موظف">
          الحساب المالي يخصّ الشخص لا العقد: رجل يحمل عقدين متزامنين له كشف واحد. تُفتح هذه الشاشة
          من سجل الموظفين (E-1) أو من ملف الموظف (E-2) بمعرّف الشخص — ولا تقرأ قائمة الموظفين كاملة،
          لأن كل قراءة لبيانات الأشخاص حدث تدقيق يُعدّ (§7.3).
        </Callout>
      )}

      <div className="shrink-0 grid grid-cols-2 md:grid-cols-4 gap-2">
        <KpiCard
          label="الرصيد الجاري للسلفة"
          value={<Amount value={data?.advances.totals.outstanding_balance} tone="auto" bold />}
          icon={<Landmark className="w-4 h-4" />}
          tone="blue"
          context="الرصيد المتبقي بعد الأقساط المرحّلة كما احتسبه الخادم"
        />
        <KpiCard
          label="رصيد الأمانات (موقف)"
          value={<Amount value={data?.suspense.balance} tone={data?.suspense.held ? 'bad' : undefined} bold />}
          icon={<PiggyBank className="w-4 h-4" />}
          tone={data?.suspense.held ? 'red' : 'slate'}
          context="FR-PAY-17(b)"
        />
        <KpiCard
          label="إجمالي أيام الإجازات المتبقية"
          value={<Amount value={data?.leave.totals.available_days} bold />}
          icon={<CalendarDays className="w-4 h-4" />}
          tone="emerald"
          context="مجموع الخادم عبر كل الأنواع"
        />
        <KpiCard
          label="أقساط السلفة الحالية"
          value={
            data?.current_advance
              ? (
                <span className="num">
                  {data.current_advance.installments.rows.filter((i) => i.posted).length}
                  <span className="text-slate-400">/</span>
                  {data.current_advance.installments.total_row_count}
                </span>
              )
              : <span className="text-slate-300">—</span>
          }
          icon={<Receipt className="w-4 h-4" />}
          tone="amber"
          context="مرحّل / إجمالي"
        />
      </div>

      <Card
        className="shrink-0"
        title="خطة السلفة الحالية وجدول الأقساط"
        icon={<Landmark className="w-3.5 h-3.5" />}
        refId="FR-PAY-10 / BR-12"
      >
        {data?.current_advance ? (
          <div className="space-y-3">
            <div className="grid grid-cols-2 md:grid-cols-5 gap-3 text-xs">
              <div><div className="micro">رقم السند</div><div className="font-bold"><Code>{data.current_advance.voucher_no}</Code></div></div>
              <div><div className="micro">المبلغ المطلوب</div><div className="font-bold"><Amount value={data.current_advance.requested_amount} /></div></div>
              <div><div className="micro">المبلغ المعتمد</div><div className="font-bold"><Amount value={data.current_advance.approved_amount} tone="total" /></div></div>
              <div><div className="micro">الرصيد المتبقي</div><div className="font-bold"><Amount value={data.current_advance.outstanding_balance} tone="auto" /></div></div>
              <div><div className="micro">الحالة</div><div className="font-bold"><Badge tone="blue">{ADVANCE_STATUS_AR[data.current_advance.status] ?? '—'}</Badge></div></div>
            </div>

            <div className="grid grid-cols-1 md:grid-cols-3 gap-3 p-2.5 bg-slate-50 border border-slate-200 rounded text-xs">
              <div><div className="micro">مستقطع من كشوف الرواتب</div><div className="font-bold"><Amount value={data.current_advance.withheld_to_date} /></div></div>
              <div><div className="micro">موثَّق بسند صرف</div><div className="font-bold"><Amount value={data.current_advance.vouchered_to_date} /></div></div>
              <div>
                <div className="micro">الفارق غير المُوثَّق</div>
                <div className="font-bold"><Amount value={data.current_advance.undocumented_gap} tone="bad" /></div>
                <div className="text-[10px] text-slate-500">طرحه الخادم — لا المتصفح (INV-5)</div>
              </div>
            </div>

            <div className="border border-slate-200 rounded overflow-hidden">
              <DataTable
                cols={schedCols}
                rows={installmentRows}
                rowKey={(i) => `${i.advance_id}-${i.sequence}`}
                rowTone={(i) => (i.posted ? 'ok' : undefined)}
                empty="لا توجد أقساط في هذه الخطة"
              />
            </div>
            <div className="flex items-center justify-between gap-2">
              <RowCount n={data.current_advance.installments.total_row_count} label="قسط" />
              <span className="text-[10px] text-slate-500">
                الرصيد = الأصل ناقص الأقساط <strong>المرحَّلة</strong> فقط — لا المجدولة (BR-12)
              </span>
            </div>
          </div>
        ) : (
          <div className="py-6 text-center space-y-1">
            <div className="text-xs font-bold text-slate-600">
              {planState === 'loading' ? LOADING : planState === 'failed' ? FAILED : 'لا توجد خطة سلفة قائمة لهذا الموظف'}
            </div>
            {planState === 'empty' && <div className="text-[11px] text-slate-500 max-w-md mx-auto">{PHASE_FIVE_NOTE}</div>}
          </div>
        )}
      </Card>

      <Card
        className="shrink-0"
        title="السلف القديمة (مغلقة)"
        icon={<PiggyBank className="w-3.5 h-3.5" />}
        bodyClass="p-0"
        footer={
          <span className="flex items-center justify-between gap-2">
            {data ? <RowCount n={data.advances.total_row_count} label="سلفة" /> : <span className="text-[10px] text-slate-400">{loading ? LOADING : ''}</span>}
            {advancesState === 'empty' && <span className="text-[10px] text-slate-500">{PHASE_FIVE_NOTE}</span>}
          </span>
        }
      >
        <DataTable
          cols={advanceCols}
          rows={data?.advances.rows ?? []}
          rowKey={(a) => a.id}
          empty={emptyTextFor(advancesState, 'لا توجد سلف مغلقة مسجَّلة لهذا الموظف')}
        />
      </Card>

      <Card
        className="shrink-0"
        title="أرصدة الإجازات — بالمرساة التعاقدية"
        icon={<CalendarDays className="w-3.5 h-3.5" />}
        refId="FR-PAY-15"
        bodyClass="p-0"
        footer={
          <span className="flex items-center justify-between gap-2">
            {data ? <RowCount n={data.leave.total_row_count} label="نوع إجازة" /> : <span className="text-[10px] text-slate-400">{loading ? LOADING : ''}</span>}
            {leaveState === 'empty' && <span className="text-[10px] text-slate-500">{PHASE_FIVE_NOTE}</span>}
          </span>
        }
      >
        <DataTable
          cols={leaveCols}
          rows={data?.leave.rows ?? []}
          rowKey={(l) => l.leave_type_id}
          empty={emptyTextFor(leaveState, 'لا توجد أرصدة إجازات مسجَّلة لهذا الموظف')}
        />
      </Card>

      <Card
        title="كشف الحركة المالية (سجل السلف والاستقطاعات)"
        icon={<Receipt className="w-3.5 h-3.5" />}
        refId="FR-PAY-10 / PRD-INV-9"
        bodyClass="p-0"
        className="flex-1 min-h-0"
        footer={
          <span className="flex items-center justify-between gap-2 flex-wrap">
            <span className="flex items-center gap-3">
              {data ? <RowCount n={data.ledger.total_row_count} label="حركة" /> : <span className="text-[10px] text-slate-400">{loading ? LOADING : ''}</span>}
              {data && (
                <span className="flex items-center gap-1.5 text-[10px] text-slate-500">
                  رصيد الإقفال عن كامل الكشف
                  <Amount value={data.ledger.totals.closing_balance} tone="total" bold />
                </span>
              )}
            </span>
            {ledgerState === 'empty' && <span className="text-[10px] text-slate-500">{PHASE_FIVE_NOTE}</span>}
          </span>
        }
      >
        <DataTable
          cols={ledgerCols}
          rows={data?.ledger.rows ?? []}
          rowKey={(r, i) => `${r.entry_date}-${i}`}
          empty={emptyTextFor(ledgerState, 'لا توجد حركات مالية مسجَّلة لهذا الموظف')}
          className="max-h-[46vh]"
        />
      </Card>

      {data?.suspense.held && (
        <Callout
          className="shrink-0"
          tone="red"
          icon={<AlertTriangle className="w-4 h-4" />}
          title="حساب موقوف صرفه — الصافي محتجز في الأمانات"
          right={<RefTag>FR-PAY-17(b)</RefTag>}
        >
          <span className="flex flex-wrap items-center gap-2">
            {data.suspense.reason && <span>{data.suspense.reason}</span>}
            {data.suspense.opened_at && <span>منذ <Code>{fmtDate(data.suspense.opened_at)}</Code></span>}
          </span>
        </Callout>
      )}
    </Page>
  )
}
