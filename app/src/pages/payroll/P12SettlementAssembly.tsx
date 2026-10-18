import { useState } from 'react'
import { Link } from 'react-router-dom'
import { TESTIDS } from '../../testids'
import { PersonPicker, type PersonRef } from '../../ui/PersonPicker'
import {
  useQuery,
  type UseQueryResult,
} from '@tanstack/react-query'
import { Combine, Layers, Split, Users, Landmark, Scale, CheckCircle2, AlertTriangle } from 'lucide-react'
import { Page, Control, ControlSelect } from '../../ui/Page'
import { MonthPicker } from '../../ui/MonthPicker'
import { Card, KpiCard, Callout } from '../../ui/Card'
import { DataTable, type Col, RowCount } from '../../ui/DataTable'
import { Badge, RefTag } from '../../ui/Badge'
import { Num, Code } from '../../ui/Num'
import { Button } from '../../ui/Button'
import type { AssembledPayslipResponse, PayrollRunRow, PayslipRow, PersonListRow, SettlementRow, SettlementStatus } from '@tajwal/contracts'
import { api, type ApiError } from '../../api/client'
import { useAmbientClient } from '../../api/query-plumbing'
import { useAssembleSettlement, useSettleSettlement } from '../../api/disbursement'
import { usePayCycleHalves, usePayCycles } from '../../api/cycles'
import { usePayrollRuns } from '../../api/payroll'
import { currentPeriod } from '../../lib/business-date'
import { fmtDate, fmtDateTime } from '../../lib/format'
import type { ScreenDef } from '../../nav/screens'
import { OPTION_PAGE } from '../../api/query-plumbing'
import { PAYSLIP_STATUS_AR } from './P04/vocab'
import { PAY_CYCLE_STATUS_LABEL_AR } from '@tajwal/contracts'

/**
 * P-12 «تجميع التسوية» — wired to the phase-5 `/settlements` surface (spec §4/§5
 * P-12; PD-398, BR-13, INV-6). The person's slips come from
 * `GET /persons/{id}/payslip?period=`; `POST /settlements` assembles them into one
 * settlement with `net` at 4 dp and NO `net_payable` (an `assembled` settlement
 * has none); `POST /settlements/{id}/settle` is the ONE `TRUNC(net, 2)` cut and
 * answers the single `payment_instruction_id`. The approved layout is kept; only
 * the data source changed (PD-6).
 */

// ── the assembly bootstrap (ambient client from ../../api/query-plumbing) ────

type P12Bootstrap = {
  persons: PersonListRow[]
  total_row_count: number
  person_id: string | null
  assembled: AssembledPayslipResponse | null
}

/**
 * The register AND the chosen person's assembled slip in ONE query function. The
 * person's slip cannot be read before the register names a person, and chaining the
 * two reads inside one `queryFn` keeps the second hop on the wire in the same
 * microtask chain rather than waiting for a second React commit — the p12 spec
 * budgets 600 ms for `GET /persons/{id}/payslip` after mount.
 */
function useP12Assembly(
  period: string,
  chosenPerson: string | null,
): UseQueryResult<P12Bootstrap, ApiError> {
  const { client, hasProvider } = useAmbientClient()
  return useQuery(
    {
      queryKey: ['p12-assembly', period, chosenPerson],
      queryFn: async () => {
        const list = await api.get<{ rows: PersonListRow[]; total_row_count: number }>('/persons')
        const personId = chosenPerson ?? list.rows[0]?.id ?? null
        const assembled = personId
          ? await api.get<AssembledPayslipResponse>(`/persons/${personId}/payslip?period=${period}`)
          : null
        return { persons: list.rows, total_row_count: list.total_row_count, person_id: personId, assembled }
      },
      enabled: hasProvider && !!period,
    },
    client,
  )
}

const slipCols: Col<PayslipRow>[] = [
  {
    key: 'contract',
    header: 'القسيمة',
    sticky: true,
    render: (s) => (
      <div>
        <div className="font-bold text-slate-800">
          <span>{s.person_name_ar ?? '—'}</span>
          {s.is_person_primary && <Badge tone="blue">الرئيسية</Badge>}
        </div>
        <div className="text-[10px] text-slate-500">
          {s.master_job_number && <Code className="ml-1">{s.master_job_number}</Code>}
          {[s.job_title_ar, s.site_name_ar, s.department_name_ar].filter(Boolean).join(' · ')}
        </div>
      </div>
    ),
  },
  { key: 'period', header: 'الفترة', render: (s) => <Code>{s.period_ref}</Code> },
  {
    key: 'gross',
    header: 'الاستحقاق',
    numeric: true,
    render: (s) => <Num value={s.gross} kind="money" />,
  },
  {
    key: 'deductions',
    header: 'الاستقطاع',
    numeric: true,
    render: (s) => <Num value={s.deductions} kind="money" tone={s.deductions.startsWith('-') ? 'good' : 'bad'} />,
  },
  {
    key: 'net',
    header: 'الصافي (غير مقطوع)',
    numeric: true,
    render: (s) => <Num value={s.net} kind="money" bold />,
  },
  {
    key: 'status',
    header: 'الحالة',
    render: (s) => <Badge tone={s.status === 'computed' ? 'emerald' : 'amber'}>{PAYSLIP_STATUS_AR[s.status]}</Badge>,
  },
]

const SETTLEMENT_STATUS_LABEL: Record<SettlementStatus, string> = {
  assembled: 'مجمَّعة',
  settled: 'معتمدة',
  superseded: 'مستبدلة',
}

export default function Screen({ screen }: { screen: ScreenDef }) {
  const [personId, setPersonId] = useState('')
  const [picked, setPicked] = useState<PersonRef | null>(null)
  const [period, setPeriod] = useState(() => currentPeriod())
  // PD-421: a cycle names what is being assembled instead of the month.
  const [cycleId, setCycleId] = useState('')
  const [settlement, setSettlement] = useState<SettlementRow | null>(null)
  const [instructionId, setInstructionId] = useState<string | null>(null)

  const { client } = useAmbientClient()
  const bootstrap = useP12Assembly(period, personId || null)
  const persons = bootstrap.data?.persons ?? []
  const effectivePerson = bootstrap.data?.person_id ?? null
  const assembled = bootstrap.data?.assembled ?? null
  const cyclesQuery = usePayCycles(OPTION_PAGE)
  const cycles = cyclesQuery.data?.rows ?? []
  const runReadinessQuery = usePayrollRuns(
    cycleId
      ? { cycle: cycleId, page: 1, limit: 100 }
      : { period, page: 1, limit: 100 },
  )
  const latestPaymentByScope = new Map<string, PayrollRunRow>()
  for (const run of runReadinessQuery.data?.rows ?? []) {
    if (run.version_kind !== 'payment' || run.status === 'failed') continue
    const scope = cycleId
      ? run.accounting_period_id ?? run.pay_cycle_id ?? run.id
      : run.accounting_period_id ?? run.id
    const previous = latestPaymentByScope.get(scope)
    if (!previous || previous.sequence < run.sequence) latestPaymentByScope.set(scope, run)
  }
  const latestPaymentRuns = [...latestPaymentByScope.values()]
  // Settlement reads only the selected person's slips from the latest frozen runs. A
  // stale sibling-department run can contain other slips from this person, but it is not
  // a settlement source while that run remains unfrozen.
  const personSlipRunIds = new Set((assembled?.slips ?? []).map((slip) => slip.payroll_run_id))
  const personLatestPaymentRuns = latestPaymentRuns.filter((run) => personSlipRunIds.has(run.id))
  const relevantLatestPaymentRuns = personLatestPaymentRuns.filter((run) => run.status === 'frozen')
  const allowanceStaleRun = relevantLatestPaymentRuns.length === 0
    ? personLatestPaymentRuns.find((run) => (run.input_change_at != null || run.allowance_stale_at !== null) && run.status !== 'frozen')
    : undefined
  const outdatedFrozenRun = relevantLatestPaymentRuns.find((run) => run.input_change_at != null)
  const runReadinessReady = runReadinessQuery.isSuccess
    && !runReadinessQuery.truncated
    && relevantLatestPaymentRuns.length > 0
    && !allowanceStaleRun
    && !outdatedFrozenRun
    && relevantLatestPaymentRuns.every((run) => run.status === 'frozen')
  const runReadinessMessage = runReadinessQuery.isPending
    ? 'جارٍ التحقق من نسخة الدفع للفترة.'
    : runReadinessQuery.isError
      ? 'تعذّر التحقق من حالة نسخة الدفع. أعد تحميل الصفحة قبل التسوية.'
      : runReadinessQuery.truncated
        ? 'تعذّر التحقق من جميع نسخ الدفع. راجع تشغيل الرواتب قبل التسوية.'
      : allowanceStaleRun
        ? allowanceStaleRun.input_change_kind === 'leave_correction'
          ? 'صُحّحت إجازة معتمدة بعد آخر احتساب. أعد احتساب الرواتب قبل متابعة التسوية.'
          : 'تغيّرت بيانات البدلات بعد آخر احتساب. أعد احتساب الرواتب قبل متابعة التسوية.'
      : outdatedFrozenRun
        ? 'تغيّرت بيانات الرواتب بعد تجميد نسخة الدفع. أعد احتساب نسخة دفع جديدة وجمّدها قبل متابعة هذه الشاشة.'
          : (assembled?.slips.length ?? 0) === 0
          ? 'لا توجد قسائم للشخص المختار في هذه الفترة.'
          : relevantLatestPaymentRuns.length === 0
            ? 'لا توجد نسخة دفع مجمّدة لقسائم الشخص المختار. راجع تشغيل الرواتب قبل التسوية.'
          : runReadinessReady
            ? 'أحدث نسخة دفع مجمّدة. اعتمد التسويات هنا، ثم جهّز ملفات الدفع، وبعدها اقترح الإقفال.'
            : 'أكمل أحدث تشغيل دفع ثم جمّده قبل تجميع التسويات.'
  // The halves the chosen cycle aggregates (BR-19, §2.14) — shown on the settlement card.
  const cycleHalvesQuery = usePayCycleHalves(cycleId || null)
  const assemble = useAssembleSettlement()
  const settle = useSettleSettlement()

  const error = bootstrap.error ?? assemble.error ?? settle.error

  /**
   * The register's answer lives in the query cache the moment the read resolves;
   * the rendered `effectivePerson` trails it by one React commit. The assemble
   * button therefore resolves its person from the cache, so a click that lands
   * before the commit is not a no-op.
   */
  function resolvedPerson(): string | null {
    if (effectivePerson) return effectivePerson
    const cached = client.getQueryData<P12Bootstrap>(['p12-assembly', period, personId || null])
    return cached?.person_id ?? null
  }

  function submitAssemble() {
    const personToAssemble = resolvedPerson()
    if (!personToAssemble) return
    // PD-421: a chosen cycle names the assembly (`{pay_cycle_id, person_id}`); otherwise
    // the month does (`{period, person_id}`). `createSettlementInputSchema` allows exactly one.
    const body = cycleId
      ? { person_id: personToAssemble, pay_cycle_id: cycleId }
      : { person_id: personToAssemble, period }
    assemble.mutate(body, {
      onSuccess: (reply) => {
        setSettlement(reply.settlement)
        setInstructionId(null)
      },
    })
  }

  function submitSettle() {
    if (!settlement) return
    settle.mutate(settlement.id, {
      onSuccess: (reply) => {
        setSettlement(reply.settlement)
        setInstructionId(reply.payment_instruction_id)
      },
    })
  }

  const assembledSlips = assembled?.slips ?? []
  const summedNet = assembled?.summed_net ?? null
  const assembledPersonName = assembled?.person_name_ar ?? persons.find((person) => person.id === effectivePerson)?.name_ar ?? '—'
  const settlementLabel = settlement ? `${settlement.person_name_ar ?? assembledPersonName} · ${settlement.period_ref}` : 'تسوية واحدة لكل شخص'

  return (
    <Page
      screen={screen}
      icon={<Combine className="w-4 h-4" />}
      toolbar={
        <>
          <Control label="الشخص">
            {/* P5-FIX-14 follow-up: the server-backed picker (PD-423) — a select of the first
                page could not reach a cycle's 456 participants. */}
            <PersonPicker
              data-testid={TESTIDS.p12.person}
              value={effectivePerson}
              selected={picked ?? persons.find((p) => p.id === effectivePerson) ?? null}
              onChange={(next) => { setPicked(next); setPersonId(next?.id ?? '') }}
            />
          </Control>
          <Control label="الفترة">
            <MonthPicker data-testid={TESTIDS.p12.month} value={period} onChange={setPeriod} />
          </Control>
          <Control label="الدورة">
            <ControlSelect data-testid={TESTIDS.p12.cycle} value={cycleId} onChange={(e) => setCycleId(e.target.value)} aria-label="الدورة">
              <option value="">— حسب الفترة —</option>
              {cycles.map((cycle) => (
                <option key={cycle.id} value={cycle.id}>
                  دورة {fmtDate(cycle.period_start)}–{cycle.period_end ? fmtDate(cycle.period_end) : 'مفتوحة'} · {PAY_CYCLE_STATUS_LABEL_AR[cycle.status]}
                </option>
              ))}
            </ControlSelect>
          </Control>
        </>
      }
      actions={
        <Button
          data-testid={TESTIDS.p12.assemble}
          variant="primary"
          icon={<Combine className="w-3.5 h-3.5" />}
          disabled={!period || assemble.isPending || !runReadinessReady}
          onClick={submitAssemble}
        >
          تجميع قسائم الشخص
        </Button>
      }
    >
      <Callout className="shrink-0" tone="blue" icon={<Split className="w-4 h-4" />} title="تجميع التسوية وبنودها" right={<RefTag>§5.5.8</RefTag>}>
        <b>بنود التسوية</b> تدير الفروقات والتصحيحات والمكافآت على مستوى القسيمة الواحدة.
        <b> تجميع التسوية</b> يضم <i>كل</i> قسائم الشخص — أنصاف دورة التواريخ الحرة والعقود المتزامنة معاً — في كيان تسوية واحد، بتعليمة صرف واحدة وقطع واحد.
      </Callout>
      <Callout
        data-testid={TESTIDS.p12.runReadiness}
        className="shrink-0"
        tone={allowanceStaleRun || outdatedFrozenRun ? 'red' : runReadinessReady ? 'emerald' : 'amber'}
        icon={runReadinessReady ? <CheckCircle2 className="w-3.5 h-3.5" /> : <AlertTriangle className="w-3.5 h-3.5" />}
        title={allowanceStaleRun || outdatedFrozenRun ? 'إعادة احتساب الرواتب مطلوبة' : runReadinessReady ? 'جاهز للتسوية' : 'التسوية بانتظار تجميد نسخة الدفع'}
      >
        {outdatedFrozenRun ? (
          <div data-testid={TESTIDS.p12.outdatedFrozen}>{runReadinessMessage} <Link className="font-semibold underline" to="/payroll/run">تشغيل الرواتب</Link></div>
        ) : allowanceStaleRun ? (
          <div data-testid={TESTIDS.p12.allowanceStale} className="flex items-center gap-1.5 flex-wrap">
            {runReadinessMessage} <Link className="font-semibold underline" to="/payroll/run">أعد احتساب الرواتب</Link>
          </div>
        ) : runReadinessMessage}
      </Callout>

      {error && (
        <Callout data-testid={TESTIDS.p12.error} tone="red" className="shrink-0" title="تعذّر تنفيذ العملية" icon={<AlertTriangle className="w-4 h-4" />}>
          {['payroll_transmitted_difference_acknowledgement_required', 'payroll_transmitted_difference_already_disbursed'].includes(String(error.details.reason ?? ''))
            ? <span data-testid={TESTIDS.p12.transmittedDifferenceRefusal}>{error.messageAr}</span>
            : error.messageAr}
        </Callout>
      )}

      <div className="shrink-0 grid grid-cols-3 gap-3">
        <KpiCard
          label="قسائم الشخص المجمَّعة"
          value={<Num value={assembledSlips.length} kind="int" />}
          icon={<Users className="w-4 h-4" />}
          tone="blue"
          context={assembled ? assembledPersonName : 'بانتظار القراءة'}
        />
        <KpiCard
          label="المجموع قبل القطع (من الخادم)"
          value={summedNet ? <Num value={summedNet} kind="money" /> : <span className="text-slate-300">—</span>}
          icon={<Layers className="w-4 h-4" />}
          tone="purple"
          context={<RowCount n={assembled?.halves.length ?? 0} label="نصف دورة" />}
        />
        <KpiCard
          label="تعليمة الصرف — بعد القطع"
          value={settlement?.net_payable ? <Num value={settlement.net_payable} kind="money" tone="total" /> : <span className="text-slate-400 text-sm">لا تسوية معتمدة بعد</span>}
          icon={<Landmark className="w-4 h-4" />}
          tone="emerald"
          context={settlementLabel}
        />
      </div>

      <Card
        title="القسائم المكوِّنة (قبل القطع)"
        icon={<Layers className="w-3.5 h-3.5" />}
        refId="§5.5.8"
        dense
        bodyClass="p-0"
        footer={<RowCount n={assembledSlips.length} label="قسيمة مكوِّنة" />}
      >
        <DataTable rowTestId={TESTIDS.p12.slipRow} cols={slipCols} rows={assembledSlips} rowKey={(s) => s.id} />
      </Card>

      <Card title="القطع الواحد" icon={<Scale className="w-3.5 h-3.5" />} refId="BR-13 · PRD-INV-6" dense bodyClass="p-3">
        <div className="grid grid-cols-3 gap-3 text-center">
          <div className="p-2 rounded bg-slate-50 border border-slate-200">
            <div className="micro">المجموع قبل القطع</div>
            {summedNet ? <Num value={summedNet} kind="money" className="block text-sm font-bold mt-1" /> : <span className="block text-slate-300 mt-1">—</span>}
          </div>
          <div className="p-2 rounded bg-blue-50 border border-blue-200">
            <div className="micro">صافي التسوية — بعد القطع</div>
            {settlement?.net_payable ? (
              <Num value={settlement.net_payable} kind="money" tone="total" className="block text-sm font-bold mt-1" />
            ) : (
              <span className="block text-[11px] text-slate-500 mt-1">لا يوجد صافٍ قابل للصرف قبل الاعتماد (PD-398)</span>
            )}
          </div>
          <div className="p-2 rounded bg-amber-50 border border-amber-200">
            <div className="micro">الصافي المجمَّع (دقة كاملة)</div>
            {summedNet ? <Num value={summedNet} kind="money" className="block text-sm font-bold mt-1" /> : <span className="block text-slate-300 mt-1">—</span>}
          </div>
        </div>
        <p className="text-[10px] text-slate-500 mt-2 leading-relaxed">
          القطع إلى خانتين (<Code className="font-bold">net, 2</Code>) يُطبَّق <b>مرة واحدة فقط</b> على مستوى التسوية المجمَّعة عند الاعتماد — لا على كل قسيمة على حدة؛ كل قسيمة أعلاه محفوظة بصافيها الكامل الوارد من الخادم، والصافي القابل للصرف يظهر بعد الاعتماد وحده.
        </p>
        <div className="mt-2 text-[10px] text-slate-500 flex items-center gap-1.5 flex-wrap border-t border-slate-100 pt-2">
          <RowCount n={assembledSlips.length} label="قسيمة مكوِّنة" />
          <span className="text-slate-300">·</span>
          <span>عدد مرات تطبيق القطع على هذه التسوية: <Num value={1} kind="int" bold /></span>
        </div>
      </Card>

      <Card
        title="تعليمة الصرف"
        icon={<Landmark className="w-3.5 h-3.5" />}
        refId="FR-PAY-17"
        dense
        bodyClass="p-3"
        actions={
          settlement && settlement.status !== 'settled' ? (
            <Button data-testid={TESTIDS.p12.settle} variant="success" icon={<CheckCircle2 className="w-3.5 h-3.5" />} disabled={settle.isPending || !runReadinessReady} onClick={submitSettle}>
              اعتماد تعليمة الصرف
            </Button>
          ) : undefined
        }
      >
        {settlement ? (
          <>
            <div className="grid grid-cols-2 gap-2 text-xs">
              <div className="flex justify-between border-b border-dotted border-slate-200 py-1"><span className="text-slate-500">حالة التسوية</span><Badge tone={settlement.status === 'settled' ? 'emerald' : 'amber'}>{SETTLEMENT_STATUS_LABEL[settlement.status]}</Badge></div>
              <div className="flex justify-between border-b border-dotted border-slate-200 py-1"><span className="text-slate-500">الصافي قبل القطع</span><Num value={settlement.net} kind="money" /></div>
              <div className="flex justify-between border-b border-dotted border-slate-200 py-1"><span className="text-slate-500">عدد القسائم المجمَّعة</span><Num value={settlement.payslip_ids.length} kind="int" /></div>
              <div className="flex justify-between border-b border-dotted border-slate-200 py-1"><span className="text-slate-500">الصافي القابل للصرف</span>{settlement.net_payable ? <Num value={settlement.net_payable} kind="money" tone="total" bold /> : <span className="text-slate-400 text-[11px]">— لا يُصرف قبل الاعتماد —</span>}</div>
              <div className="flex justify-between border-b border-dotted border-slate-200 py-1"><span className="text-slate-500">تاريخ الاعتماد</span>{settlement.settled_at ? <Code>{fmtDateTime(settlement.settled_at)}</Code> : <span className="text-slate-400">—</span>}</div>
              <div className="flex justify-between border-b border-dotted border-slate-200 py-1"><span className="text-slate-500">من اعتمد</span>{settlement.settled_by ? <span>{settlement.settled_by_display_name ?? '—'}</span> : <span className="text-slate-400">—</span>}</div>
            </div>
            {/* PD-421: the cycle halves this settlement aggregated, with their period refs. */}
            {cycleHalvesQuery.data && (
              <div className="mt-2 border-t border-slate-100 pt-2">
                <div className="micro mb-1">أنصاف الدورة المجمَّعة</div>
                <ul className="text-[11px] text-slate-600 space-y-0.5">
                  {cycleHalvesQuery.data.rows.map((half) => (
                    <li key={half.year_month} className="flex justify-between">
                      <Code>{half.year_month}</Code>
                      <span><Num value={half.payslip_ids.length} kind="int" /> قسيمة</span>
                    </li>
                  ))}
                </ul>
                <div className="text-[10px] text-slate-500 mt-1">
                  <Num value={cycleHalvesQuery.data.total_row_count} kind="int" /> نصف ·{' '}
                  <Num
                    value={cycleHalvesQuery.data.rows.reduce((sum, half) => sum + half.payslip_ids.length, 0)}
                    kind="int"
                  />{' '}
                  قسيمة في الدورة
                </div>
              </div>
            )}
            {instructionId ? (
              <div className="mt-2 rounded border border-emerald-200 bg-emerald-50 p-2 flex items-center justify-between text-[11px] text-emerald-800">
                <span className="flex items-center gap-1.5"><CheckCircle2 className="w-3.5 h-3.5" /> تعليمة صرف واحدة أُنشئت لهذه التسوية</span>
                <span className="font-bold">{settlementLabel}</span>
              </div>
            ) : (
              <p className="text-[10px] text-slate-500 mt-2">تعليمة صرف واحدة لكل شخص — تُغلق كل القسائم أعلاه معاً (§5.5.8).</p>
            )}
          </>
        ) : (
          <p className="text-[11px] text-slate-500">اختر الشخص والفترة ثم «تجميع قسائم الشخص» لقراءة القسائم المجمَّعة من الخادم وإنتاج التسوية الواحدة.</p>
        )}
      </Card>
    </Page>
  )
}
