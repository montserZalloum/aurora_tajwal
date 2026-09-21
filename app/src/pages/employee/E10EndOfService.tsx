import { useMemo, useState } from 'react'
import {
  DoorOpen, UserCog, CalendarClock, Wallet, Layers, CheckCircle2, AlertTriangle, Scale,
} from 'lucide-react'
import { Page, Control, ControlSelect, EmptyState } from '../../ui/Page'
import { Card, Callout } from '../../ui/Card'
import { Badge } from '../../ui/Badge'
import { Button } from '../../ui/Button'
import { ReadOnly, Stat } from '../../ui/Field'
import { Num, Code } from '../../ui/Num'
import { WhyThisNumber } from '../../ui/Trace'
import { PERSON_STATUS_AR, usePersons } from '../../api/identity'
import { OPTION_PAGE } from '../../api/query-plumbing'
import { useSiteNames } from '../../api/name-resolvers'
import { fieldErrorsOf } from '../../lib/api-errors'
import { PersonPicker, type PersonRef } from '../../ui/PersonPicker'
import { useEosAccrual, useTerminate } from '../../api/eos'
import { useTrace } from '../../api/rules'
import { payrollTraceToDisplaySteps } from '../../api/traces'
import type { ScreenDef } from '../../nav/screens'
import { fmtDate } from '../../lib/format'
import { EOS_WAGE_BASE_LABEL_AR } from '@tajwal/contracts'

/**
 * E-10 «نهاية الخدمة» — WIRED (P5-T20). Person picker → `GET /eos/{id}?as_of=`
 * (`useEosAccrual`, `./eos.ts`); the accrued figure is the server's string
 * rendered through `<WhyThisNumber>` over the served trace
 * (`GET /traces/{trace_id}` → `payrollTraceToDisplaySteps`, `formula` → أولوية,
 * `rounding` → ناتج); the template parameters carry the `unconfirmed` badge
 * (DD-6); the termination reason POSTs `…/terminate` and the settlement preview's
 * `net_payable` is rendered exactly as served (INV-5/INV-6, PD-392).
 *
 * The approved page's local accrual math (`diffYMD`, `eosTiers`), the prototype
 * roster (`EMPLOYEES` / `employeeByJobNo`) and the derived ledger are DELETED, not
 * commented out (CONVENTIONS §6). `hire_date` is not a member of
 * `EosAccrualResponse`, so the card reads it from the trace's `input` step rather
 * than recomputing service time.
 */

/** The date the accrual is read as of, and the date the termination is previewed on. */
const DEFAULT_TERMINATION_DATE = '2026-08-26'

/** The approved reason list. The contract's `reason_code_id` is an id from `/reason-codes`;
 *  E-10 has no reason-code lookup wired, so the chosen reason travels as `note` (reported). */
const TERMINATION_REASONS = [
  'استقالة',
  'إنهاء عقد — انتهاء المدة',
  'إنهاء من قِبل صاحب العمل',
  'تقاعد',
  'فصل تأديبي',
  'وفاة',
] as const

const TERMINATION_FIELD_LABEL: Record<string, string> = {
  termination_date: 'تاريخ الإنهاء',
  reason_code_id: 'سبب الإنهاء',
  note: 'ملاحظة',
}

/**
 * `WhyThisNumber.value` is typed `number`, but its `<Num>` renders an amount STRING at
 * the server's own scale (INV-5). The wire string is handed through unchanged — a render
 * projection, never arithmetic.
 */
const wireAmount = (amount: string): number => amount as unknown as number

function serviceDaysDetail(steps: readonly { kind: string; value?: string; label: string }[]): string | null {
  const input = steps.find((s) => s.kind === 'input' && s.value !== undefined)
  return input ? `${input.label}: ${input.value}` : null
}

export default function Screen({ screen }: { screen: ScreenDef }) {
  const [personId, setPersonId] = useState<string | null>(null)
  const [picked, setPicked] = useState<PersonRef | null>(null)
  const [terminationDate, setTerminationDate] = useState(DEFAULT_TERMINATION_DATE)
  const [reason, setReason] = useState<(typeof TERMINATION_REASONS)[number]>(TERMINATION_REASONS[0])

  const personsQuery = usePersons(OPTION_PAGE)
  const persons = personsQuery.data?.rows ?? []
  const selectedPersonId = personId ?? persons[0]?.id ?? null
  const person = persons.find((p) => p.id === selectedPersonId) ?? null
  const siteNames = useSiteNames(person?.sites)
  const selectedRef: PersonRef | null =
    picked ?? (person ? { id: person.id, name_ar: person.name_ar, master_job_number: person.master_job_number } : null)

  const eosQuery = useEosAccrual(selectedPersonId, terminationDate)
  const eos = eosQuery.data
  const traceQuery = useTrace(eos?.trace_id ?? undefined)
  const steps = useMemo(
    () => payrollTraceToDisplaySteps(traceQuery.data?.steps ?? []),
    [traceQuery.data],
  )

  const terminate = useTerminate()
  const settlement = terminate.data?.settlement_preview
  const serverFieldErrors = fieldErrorsOf(terminate.error)
  const serviceDetail = serviceDaysDetail(traceQuery.data?.steps ?? [])

  function submitTerminate() {
    if (!eos) return
    terminate.mutate({
      personId: eos.person_id,
      body: { termination_date: terminationDate, reason_code_id: null, note: reason },
    })
  }

  if (personsQuery.isError) {
    return (
      <Page screen={screen} icon={<DoorOpen className="w-4 h-4" />}>
        <Callout tone="red" icon={<AlertTriangle className="w-3.5 h-3.5" />} title="تعذّر تحميل السجل">
          {personsQuery.error.messageAr || personsQuery.error.messageEn}
        </Callout>
      </Page>
    )
  }

  if (!selectedPersonId) {
    return (
      <Page screen={screen} icon={<DoorOpen className="w-4 h-4" />}>
        <EmptyState icon={<UserCog className="w-5 h-5" />} title="لا يوجد أشخاص" hint="لم يُعدّ الخادم أي شخص بعد." />
      </Page>
    )
  }

  return (
    <Page
      screen={screen}
      icon={<DoorOpen className="w-4 h-4" />}
      toolbar={
        <>
          <Control label="الموظف">
            <PersonPicker
              value={selectedPersonId}
              selected={selectedRef}
              onChange={(next) => { setPicked(next); setPersonId(next?.id ?? null) }}
              className="w-72"
            />
          </Control>
          <Control label="تاريخ الإنهاء (وبتاريخه يُقرأ الاستحقاق)">
            <input
              type="date"
              value={terminationDate}
              onChange={(e) => setTerminationDate(e.target.value)}
              className="num text-xs font-bold bg-transparent border-0 focus:ring-0 focus:outline-none"
            />
          </Control>
          <Control label="سبب الإنهاء">
            <ControlSelect
              value={reason}
              onChange={(e) => setReason(e.target.value as (typeof TERMINATION_REASONS)[number])}
              className="w-52"
            >
              {TERMINATION_REASONS.map((r) => <option key={r} value={r}>{r}</option>)}
            </ControlSelect>
          </Control>
        </>
      }
    >
      {reason === 'فصل تأديبي' && (
        <Callout tone="amber" title="سبب الإنهاء يستوجب مراجعة قانونية">
          الفصل التأديبي قد يُسقط بعض بنود الاستحقاق وفق سياسة الشركة الداخلية ومشورة قانونية مسبقة (DD-6) — القيم المعروضة أدناه قيم الخادم ولا تعكس أي إسقاط تلقائي.
        </Callout>
      )}

      {eosQuery.isError && (
        <Callout tone="red" icon={<AlertTriangle className="w-3.5 h-3.5" />} title="تعذّر احتساب نهاية الخدمة">
          {/* PD-191: a 404 is «does not exist», shown as the server phrased it — never a permission message. */}
          {eosQuery.error.messageAr || eosQuery.error.messageEn}
        </Callout>
      )}

      <Card className="shrink-0" title="بيانات الموظف" icon={<UserCog className="w-3.5 h-3.5" />}>
        <div className="grid grid-cols-4 gap-3">
          <Stat label="الاسم" value={selectedRef?.name_ar ?? '—'} />
          <Stat label="الرقم الوظيفي" value={<Code>{selectedRef?.master_job_number}</Code>} />
          <Stat label="المواقع" value={person?.sites.map((id) => siteNames.byId.get(id) ?? '—').join(' · ') || '—'} />
          <Stat
            label="الحالة"
            value={<Badge tone={person?.status === 'active' ? 'emerald' : 'amber'} dot>{person ? PERSON_STATUS_AR[person.status] : '—'}</Badge>}
          />
        </div>
      </Card>

      {eos && (
        <>
          <div className="shrink-0 grid grid-cols-2 gap-3">
            <Card title="احتساب مدة الخدمة" icon={<CalendarClock className="w-3.5 h-3.5" />} refId="FR-MIG-2">
              <ReadOnly
                label="مدة الخدمة المحسوبة (من تاريخ التعيين إلى تاريخ الإنهاء)"
                value={<span className="text-sm font-bold text-slate-800"><Num value={eos.service_days} kind="int" /> يوم</span>}
              />
              <ReadOnly
                label="مدة الخدمة بالسنوات"
                value={<Num value={eos.service_years} bold className="text-sm" />}
              />
              <p className="text-[11px] text-slate-500 mt-2">
                تُقرأ من الخادم حتى <Code>{fmtDate(eos.as_of)}</Code>
                {serviceDetail && <> — <Code>{serviceDetail}</Code></>}.
              </p>
            </Card>
            <Card title="آخر أجر أساسي مسجَّل" icon={<Wallet className="w-3.5 h-3.5" />}>
              <ReadOnly
                label="آخر أجر أساسي مسجَّل على العقد"
                value={eos.last_basic_wage
                  ? <Num value={eos.last_basic_wage} bold className="text-sm" />
                  : <span className="text-slate-400">—</span>}
              />
              <p className="text-[11px] text-slate-500 mt-2">يُشتق الاستحقاق من هذا الأجر عبر قالب نهاية الخدمة المطبَّق — لا حساب في الصفحة.</p>
            </Card>
          </div>

          <Card
            className="shrink-0"
            title="قالب مكافأة نهاية الخدمة المطبَّق"
            icon={<Layers className="w-3.5 h-3.5" />}
            refId="FR-PAY-4"
            actions={<Badge tone="amber">غير مؤكّد</Badge>}
            footer={
              <span className="text-[10px] text-slate-500">
                قالب افتراضي قابل للتهيئة، بانتظار تأكيد قانوني حول ما ينجو من المكافأة للمشتركين بالضمان الاجتماعي (DD-6) — لا يُبنى منه احتساب نهائي دون هذا التأكيد.
              </span>
            }
          >
            <div className="grid grid-cols-5 gap-3">
              <Stat label="أشهر لكل سنة" value={<Num value={eos.template_parameters.months_per_year} kind="int" />} />
              <Stat label="أساس السنة (يوم)" value={<Num value={eos.template_parameters.year_basis} />} />
              <Stat label="حصة الخدمة المشمولة" value={<Num value={eos.template_parameters.enrolled_service_share} />} />
              <Stat
                label="وعاء الأجر"
                value={<span>{EOS_WAGE_BASE_LABEL_AR[eos.template_parameters.wage_base as keyof typeof EOS_WAGE_BASE_LABEL_AR] ?? '—'}</span>}
              />
              <Stat
                label="يستحق بعد التسجيل بالضمان"
                value={eos.template_parameters.accrue_after_ssc_enrolment ? 'نعم' : 'لا'}
              />
            </div>
          </Card>
        </>
      )}

      {eosQuery.isLoading && (
        <EmptyState icon={<CalendarClock className="w-5 h-5" />} title="جارٍ احتساب نهاية الخدمة…" />
      )}

      {eos && (
        <Card
          title="التسوية النهائية"
          icon={<Scale className="w-3.5 h-3.5" />}
          refId="FR-PAY-4 · FR-MIG-2"
          className="shrink-0"
          bodyClass="p-0"
        >
          <div className="flex items-center justify-between flex-wrap gap-3 p-3">
            <div>
              <div className="micro mb-1">استحقاق نهاية الخدمة حتى تاريخ الإنهاء</div>
              <WhyThisNumber value={wireAmount(eos.accrued)} kind="money" steps={steps} className="text-lg" />
            </div>
            {!settlement ? (
              <Button
                variant="primary"
                icon={<CheckCircle2 className="w-4 h-4" />}
                onClick={submitTerminate}
                disabled={terminate.isPending}
              >
                اعتماد التسوية والصرف
              </Button>
            ) : (
              <Badge tone="emerald" dot>معاينة التسوية جاهزة</Badge>
            )}
          </div>

          {terminate.isError && (
            <div className="px-3 pb-3">
              <Callout tone="red" icon={<AlertTriangle className="w-3.5 h-3.5" />} title="تعذّر تكوين معاينة التسوية">
                {terminate.error.messageAr || terminate.error.messageEn}
                {serverFieldErrors.length > 0 && (
                  <ul className="mt-1 space-y-0.5">
                    {serverFieldErrors.map((f) => (
                      <li key={f.path}>{TERMINATION_FIELD_LABEL[f.path.split('.').at(-1) ?? ''] ?? 'حقل النموذج'}: {f.message_ar ?? f.message_en ?? ''}</li>
                    ))}
                  </ul>
                )}
              </Callout>
            </div>
          )}

          {settlement && (
            <div className="border-t border-slate-100 p-3">
              <div className="grid grid-cols-4 gap-3">
                <Stat label="إجمالي التسوية" value={<Num value={settlement.gross} kind="money" />} />
                <Stat label="الاستقطاعات" value={<Num value={settlement.deductions} kind="money" tone="bad" />} />
                <Stat label="الصافي قبل القطع" value={<Num value={settlement.net} kind="money" />} />
                <Stat label="الصافي القابل للصرف" value={<Num value={settlement.net_payable} kind="money" tone="total" bold />} />
              </div>
              <p className="text-[10px] text-slate-400 mt-2">
                صافي التسوية يُقطع مرة واحدة إلى خانتين عند مستوى التسوية (INV-6) — القيمة أعلاه هي ما عدّه الخادم.
              </p>
            </div>
          )}
        </Card>
      )}
    </Page>
  )
}
