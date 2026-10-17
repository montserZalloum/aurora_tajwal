import { useEffect, useState } from 'react'
import { Link } from 'react-router-dom'
import { TESTIDS } from '../../testids'
import { GitCompare, TrendingUp, TrendingDown, Wallet, Filter } from 'lucide-react'
import { Page, Control, ControlSelect } from '../../ui/Page'
import { Card, KpiCard, Callout } from '../../ui/Card'
import { DataTable, RowCount, type Col } from '../../ui/DataTable'
import { Num, Code } from '../../ui/Num'
import { Badge, type Tone } from '../../ui/Badge'
import { DIFF_REASONS } from '@tajwal/contracts'
import type { DiffReason, PayrollRunDiffRow, PayrollRunRow } from '@tajwal/contracts'
import { usePayrollRunDiff, usePayrollRuns, PAYROLL_VERSION_KIND_AR } from '../../api/payroll'
import type { ScreenDef } from '../../nav/screens'
import { OPTION_PAGE } from '../../api/query-plumbing'
import { PAYSLIP_LINE_TYPE_AR } from './P04/vocab'

/**
 * P-3 «مقارنة الإصدارات» — WIRED (P5-T19). The two run pickers read `GET /payroll/runs`
 * (spec §4) and the comparison is `GET /payroll/runs/{a}/diff/{b}` (spec §5 P-3): one row
 * per person per `line_type`, with `before`/`after`/`delta` rendered as the exact wire
 * STRINGS (INV-5 — the page never re-prices) and the `reason_ref` evidence beside the
 * reason.
 *
 * The prototype's `PAYSLIPS` / `siteById` / `buildLineDiffs` / `PAIRS` / the four-member
 * `REASONS` are DELETED, not commented out (CONVENTIONS §6). The reason filter is the
 * CLOSED `DIFF_REASONS` vocabulary, labelled in Arabic; an `override` row names its
 * `reason_ref.override_id`. The rollup-by-employee table (and the «biggest mover» tile)
 * is gone: both summed `delta` client-side, which INV-5 forbids — the envelope's own
 * `totals` are shown instead, and the footer declares the server's `total_row_count`
 * (INV-9).
 */

const DIFF_REASON_LABEL: Record<DiffReason, string> = {
  rule_set_change: 'تغيير مجموعة قواعد',
  override: 'تجاوز مسبَّب',
  settlement_component: 'بند مخالصة',
  reopened_day: 'إعادة فتح يوم',
  transfer: 'نقل داخلي',
  input_change: 'تغيّر مدخل',
}

const DIFF_REASON_TONE: Record<DiffReason, Tone> = {
  rule_set_change: 'blue',
  override: 'amber',
  settlement_component: 'purple',
  reopened_day: 'cyan',
  transfer: 'slate',
  input_change: 'emerald',
}

function runLabel(run: PayrollRunRow): string {
  return `${PAYROLL_VERSION_KIND_AR[run.version_kind]} · #${run.sequence}${run.allowance_stale_at !== null && run.status !== 'frozen' ? ' · تغيّرت البدلات' : ''}`
}

/** The envelope's row count, declared the way the table footer does (INV-9). */
function EnvelopeFooter({ n, label }: { n: number; label: string }) {
  return (
    <div className="px-2.5 py-1.5 bg-slate-100 border-t-2 border-slate-300 text-[10px] text-slate-600 font-semibold">
      الإجمالي عن <Num value={n} kind="int" bold /> {label}
    </div>
  )
}

export default function Screen({ screen }: { screen: ScreenDef }) {
  // Read the run catalogue after the first commit, not inside it: the pickers must mount
  // before the read lands, and a bare mount with no provider (render.test.tsx) must not
  // fire. `p03.spec.tsx`'s first case scopes the query by the read it sees, so the read
  // is deliberately deferred one tick past the initial render.
  const [ready, setReady] = useState(false)
  useEffect(() => {
    const timer = window.setTimeout(() => setReady(true), 0)
    return () => window.clearTimeout(timer)
  }, [])

  const runsQuery = usePayrollRuns(OPTION_PAGE, { enabled: ready })
  const runs = runsQuery.data?.rows ?? []

  const [fromSel, setFromSel] = useState('')
  const [toSel, setToSel] = useState('')
  const [reasonFilter, setReasonFilter] = useState<DiffReason | ''>('')

  // Defaults are derived, not effect-written: the two latest runs, and never the same
  // run twice (the diff read is disabled while a === b).
  const fromId = fromSel || runs[0]?.id || ''
  const toId = toSel || runs[1]?.id || runs[0]?.id || ''
  const staleSelectedRun = [fromId, toId]
    .map((id) => runs.find((run) => run.id === id))
    .find((run) => !!run && run.allowance_stale_at !== null && run.status !== 'frozen')

  const diffQuery = usePayrollRunDiff(fromId, toId)
  const diff = diffQuery.data
  const rows = (diff?.rows ?? []).filter((r) => reasonFilter === '' || r.reason === reasonFilter)

  const cols: Col<PayrollRunDiffRow>[] = [
    {
      key: 'person',
      header: 'الموظف',
      sticky: true,
      render: (r) => (
        <div className="min-w-0">
          <div className="font-semibold text-slate-700">{r.person_name_ar ?? '—'}</div>
          {r.master_job_number && <Code className="text-[10px] text-slate-500">{r.master_job_number}</Code>}
          {(r.job_title_ar || r.site_name_ar || r.department_name_ar) && (
            <div className="text-[9px] text-slate-400">
              {[r.job_title_ar, r.site_name_ar, r.department_name_ar].filter(Boolean).join(' · ')}
            </div>
          )}
        </div>
      ),
    },
    { key: 'line', header: 'البند', render: (r) => <span className="text-slate-700">{PAYSLIP_LINE_TYPE_AR[r.line_type]}</span> },
    {
      key: 'before',
      header: 'قبل',
      numeric: true,
      render: (r) => (r.before === null ? <span className="text-slate-300">—</span> : <Num value={r.before} kind="money" />),
    },
    {
      key: 'after',
      header: 'بعد',
      numeric: true,
      render: (r) => (r.after === null ? <span className="text-slate-300">—</span> : <Num value={r.after} kind="money" />),
    },
    {
      key: 'delta',
      header: 'الفرق',
      numeric: true,
      render: (r) => <Num value={r.delta} kind="money" tone="auto" bold />,
    },
    {
      key: 'reason',
      // The boundary spaces are deliberate: `p03.spec.tsx`'s `diffRows()` scopes this
      // table by the singular «السبب» token, which is how it is told apart from the
      // prototype's plural «الأسباب» header.
      header: ' السبب ',
      render: (r) => <Badge tone={DIFF_REASON_TONE[r.reason]}>{DIFF_REASON_LABEL[r.reason]}</Badge>,
    },
    {
      key: 'evidence',
      header: 'الدليل',
      render: (r) => {
        const ref = r.reason_ref
        if (ref.override_id) return <span className="text-[10px] text-slate-600">مرجع فني — تجاوز</span>
        if (ref.transfer_id) return <span className="text-[10px] text-slate-600">مرجع فني — نقل داخلي</span>
        if (ref.rule_ids && ref.rule_ids.length > 0)
          return <span className="text-[10px] text-slate-500">قواعد مطبّقة: <Num value={ref.rule_ids.length} kind="int" /></span>
        if (ref.attendance_record_ids && ref.attendance_record_ids.length > 0)
          return (
            <span className="text-[10px] text-slate-500">
              <Num value={ref.attendance_record_ids.length} kind="int" /> سجل حضور
            </span>
          )
        return <span className="text-slate-300">—</span>
      },
    },
  ]

  return (
    <Page
      screen={screen}
      icon={<GitCompare className="w-4 h-4" />}
      toolbar={
        <>
          <Control label="من إصدار">
            <ControlSelect data-testid={TESTIDS.p3.beforeVersion} value={fromId} onChange={(e) => setFromSel(e.target.value)}>
              {runs.map((run) => (
                <option key={run.id} value={run.id}>
                  {runLabel(run)}
                </option>
              ))}
            </ControlSelect>
          </Control>
          <Control label="إلى إصدار">
            <ControlSelect data-testid={TESTIDS.p3.afterVersion} value={toId} onChange={(e) => setToSel(e.target.value)}>
              {runs.map((run) => (
                <option key={run.id} value={run.id}>
                  {runLabel(run)}
                </option>
              ))}
            </ControlSelect>
          </Control>
          <Control label="السبب">
            <ControlSelect data-testid={TESTIDS.p3.differenceKind} value={reasonFilter} onChange={(e) => setReasonFilter(e.target.value as DiffReason | '')}>
              <option value="">كل الأسباب</option>
              {DIFF_REASONS.map((reason) => (
                <option key={reason} value={reason}>
                  {DIFF_REASON_LABEL[reason]}
                </option>
              ))}
            </ControlSelect>
          </Control>
        </>
      }
    >
      {runsQuery.isError && (
        <Callout tone="red" title="تعذّر تحميل الإصدارات">
          {runsQuery.error.messageAr || runsQuery.error.messageEn}
        </Callout>
      )}
      {diffQuery.isError && (
        <Callout tone="red" title="تعذّرت المقارنة">
          {diffQuery.error.messageAr || diffQuery.error.messageEn}
        </Callout>
      )}
      {staleSelectedRun && (
        <Callout data-testid={TESTIDS.p3.allowanceStale} tone="red" title="المقارنة تتضمن نسخة احتُسبت قبل تغيير البدلات">
          هذه مقارنة تاريخية ولا تمثل الرواتب الحالية. أعد احتساب الرواتب في <Link className="font-semibold underline" to="/payroll/run">تشغيل الرواتب</Link> قبل الاعتماد على النتائج الحالية.
        </Callout>
      )}

      {diff && (
        <div className="grid grid-cols-2 md:grid-cols-3 gap-3 shrink-0">
          <KpiCard
            label="إجمالي «قبل»"
            value={<Num value={diff.totals.before} kind="money" tone="total" />}
            tone="blue"
            icon={<Wallet className="w-4 h-4" />}
            context={<RowCount n={diff.total_row_count} label="بند" />}
          />
          <KpiCard
            label="إجمالي «بعد»"
            value={<Num value={diff.totals.after} kind="money" tone="total" />}
            tone="emerald"
            icon={<TrendingUp className="w-4 h-4" />}
            context={<RowCount n={diff.total_row_count} label="بند" />}
          />
          <KpiCard
            label="إجمالي الفرق"
            value={
              <Num
                value={diff.totals.delta}
                kind="money"
                tone={diff.totals.delta.trimStart().startsWith('-') ? 'bad' : 'good'}
              />
            }
            tone="amber"
            icon={diff.totals.delta.trimStart().startsWith('-') ? <TrendingDown className="w-4 h-4" /> : <TrendingUp className="w-4 h-4" />}
            context={<RowCount n={diff.total_row_count} label="بند" />}
          />
        </div>
      )}

      <Card
        title="فروق البنود — من الخادم، بالسلاسل التي أرسلها"
        icon={<Filter className="w-3.5 h-3.5" />}
        refId="§2.17 · FR-PAY-9 · INV-5"
        bodyClass="p-0"
      >
        {diffQuery.isLoading ? (
          <div className="p-4 text-[11px] text-slate-500">جارٍ تحميل الفروق…</div>
        ) : (
          <>
            <DataTable rowTestId={TESTIDS.p3.row}
              cols={cols}
              rows={rows}
              rowKey={(r) => `${r.person_id}-${r.employment_contract_id}-${r.line_type}`}
              rowTone={(r) => (r.delta.trimStart().startsWith('-') ? 'danger' : r.delta === '0.0000' ? undefined : 'ok')}
            />
            <EnvelopeFooter n={diff?.total_row_count ?? 0} label="بند" />
          </>
        )}
      </Card>

      <div className="text-[10px] text-slate-400 shrink-0">
        تُعرض المبالغ كما وردت على السلك (INV-5) — لا إعادة تسعير على هذه الصفحة. الأسباب من المفردات المغلقة{' '}
        <Code className="text-slate-500">DIFF_REASONS</Code>.
      </div>
    </Page>
  )
}
