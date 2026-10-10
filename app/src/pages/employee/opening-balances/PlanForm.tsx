import { useMemo, useState } from 'react'
import { Wallet } from 'lucide-react'
import { subjectRefKeysFor, type OpeningBalancePlanCreate, type OpeningBalancePlanRow } from '@tajwal/contracts'
import { Modal } from '../../../ui/Modal'
import { Button } from '../../../ui/Button'
import { Field, Input, Select, Textarea } from '../../../ui/Field'
import { Callout } from '../../../ui/Card'
import { SearchSelect, type SearchSelectOption } from '../../../ui/SearchSelect'
import { PersonPicker } from '../../../ui/PersonPicker'
import { useContracts, usePerson, useReasonCodes } from '../../../api/identity'
import { useLeaveTypes } from '../../../api/leave'
import { useDepartments, useSites } from '../../../api/org'
import { KIND_AR, KIND_ORDER } from './vocab'

type InstallmentDraft = NonNullable<OpeningBalancePlanRow['installments']>[number]

/**
 * Enter/edit one plan (spec §2.5, §5). Every reference is chosen, never typed: the
 * person through `SearchSelect` over `GET /persons`, the contract through the person's
 * own contract list, the leave type and hold reason and transfer/review refs through
 * their lookups. No raw id and no JSON textarea appears (W3-11).
 */

const CHANNELS = [
  { value: 'bank', label: 'حوالة بنكية' },
  { value: 'cash', label: 'نقداً' },
  { value: 'exchange_house', label: 'بيت صرافة' },
  { value: 'wallet', label: 'محفظة إلكترونية' },
]

const REVIEW_KINDS = [
  { value: 'advance_recovery', label: 'استرداد سلفة' },
  { value: 'negative_net', label: 'صافي سالب' },
  { value: 'ss_pot_divergence', label: 'تباين وعاء الضمان' },
  { value: 'roster_exceeds_nominal', label: 'روستر يتجاوز الاسمي' },
  { value: 'unauthorised_overtime', label: 'إضافي غير مصرّح' },
  { value: 'cross_statement_duplicate', label: 'تكرار بين كشوف' },
  { value: 'negative_rest_gap', label: 'فجوة راحة سالبة' },
] as const

const SUBJECT_KEY_AR: Record<string, string> = {
  person_id: 'الموظف',
  employment_contract_id: 'العقد',
  period: 'الفترة',
  entry_date: 'تاريخ اليوم',
}

const asOfToday = () => new Date().toISOString().slice(0, 10)

export function PlanForm({
  open, plan, defaultsKind, busy, error, onClose, onSubmit,
}: {
  open: boolean
  plan: OpeningBalancePlanRow | null
  defaultsKind: OpeningBalancePlanRow['kind']
  busy: boolean
  error: string | null
  onClose: () => void
  onSubmit: (body: OpeningBalancePlanCreate) => void
}) {
  const [kind, setKind] = useState<OpeningBalancePlanRow['kind']>(plan?.kind ?? defaultsKind)
  const [personId, setPersonId] = useState(plan?.person_id ?? '')
  const [contractId, setContractId] = useState(plan?.employment_contract_id ?? '')
  const [sourceRef, setSourceRef] = useState(plan?.source_ref ?? '')
  const [note, setNote] = useState(plan?.note ?? '')
  const [amount, setAmount] = useState(plan?.amount ?? '')
  const [days, setDays] = useState(plan?.days ?? '')
  const [leaveTypeId, setLeaveTypeId] = useState(plan?.leave_type_id ?? '')
  const [anchor, setAnchor] = useState(plan?.contract_year_anchor ?? '')
  const [expiresOn, setExpiresOn] = useState(plan?.expires_on ?? '')
  const [voucherNo, setVoucherNo] = useState(plan?.voucher_no ?? '')
  const [voucherDate, setVoucherDate] = useState(plan?.voucher_date ?? '')
  const [channel, setChannel] = useState(plan?.disbursed_channel ?? 'bank')
  const [installmentsTotal, setInstallmentsTotal] = useState(plan?.installments_total != null ? String(plan.installments_total) : '1')
  const [installmentsPosted, setInstallmentsPosted] = useState(plan?.installments_posted != null ? String(plan.installments_posted) : '0')
  const [installments, setInstallments] = useState<InstallmentDraft[]>(() => plan?.installments?.map((row) => ({ ...row })) ?? [])
  const [holdReasonId, setHoldReasonId] = useState(plan?.hold_reason_code_id ?? '')
  const [heldSince, setHeldSince] = useState(plan?.held_since ?? '')
  const [ssEnrolled, setSsEnrolled] = useState(plan?.ss_enrolled == null ? 'true' : String(plan.ss_enrolled))
  const [ssNumber, setSsNumber] = useState(plan?.ss_number ?? '')
  const [ssFrom, setSsFrom] = useState(plan?.ss_enrolled_from ?? '')
  const [hireDate, setHireDate] = useState(plan?.hire_date ?? '')
  // Every transfer/review field is LOADED from the plan on edit (A-6/item 8), never reseeded
  // to a default, so a save cannot silently drop what the operator entered earlier.
  const fromRef = plan?.transfer_from_ref ?? null
  const toRef = plan?.transfer_to_ref ?? null
  const refDepartment = (ref: typeof fromRef): string => (ref && 'department_id' in ref ? ref.department_id : '')
  const refPeriod = (ref: typeof fromRef): string => (ref && 'department_id' in ref ? ref.period : '')
  const [transferKind, setTransferKind] = useState<'نقل_department_hours' | 'على_راتبه_cycle_to_monthly'>(plan?.transfer_kind ?? 'نقل_department_hours')
  const [transferSeconds, setTransferSeconds] = useState(plan?.transfer_seconds != null ? String(plan.transfer_seconds) : '')
  const [fromSite, setFromSite] = useState('')
  const [fromDepartment, setFromDepartment] = useState(refDepartment(fromRef))
  const [fromPeriod, setFromPeriod] = useState(refPeriod(fromRef))
  const [toSite, setToSite] = useState('')
  const [toDepartment, setToDepartment] = useState(refDepartment(toRef))
  const [toPeriod, setToPeriod] = useState(refPeriod(toRef))
  const [reviewKind, setReviewKind] = useState<string>(plan?.review_kind ?? 'advance_recovery')
  const [subject, setSubject] = useState<Record<string, string>>(() => {
    const ref = plan?.review_subject_ref ?? {}
    return Object.fromEntries(
      Object.entries(ref).filter(([, value]) => typeof value === 'string').map(([key, value]) => [key, value as string]),
    )
  })
  const [localError, setLocalError] = useState<string | null>(null)

  const selectedPerson = usePerson(plan?.person_id ?? undefined)
  const contracts = useContracts(personId || undefined, asOfToday())
  const leaveTypes = useLeaveTypes()
  const reasonCodes = useReasonCodes('migration')
  const sites = useSites()
  const fromDepartments = useDepartments(fromSite || undefined)
  const toDepartments = useDepartments(toSite || undefined)

  const contractOptions = useMemo<SearchSelectOption[]>(
    () => (contracts.data?.rows ?? []).map((contract) => ({
      value: contract.id,
      label: [contract.site_name_ar, contract.job_title_ar].filter(Boolean).join(' — ') || 'عقد',
      hint: contract.department_name_ar ?? undefined,
    })),
    [contracts.data],
  )
  const leaveTypeOptions = useMemo<SearchSelectOption[]>(
    () => (leaveTypes.data?.rows ?? []).map((type) => ({ value: type.id, label: type.name_ar, keywords: type.code })),
    [leaveTypes.data],
  )
  // The suspense validator only checks the reason exists in the entity, so the migration
  // domain's own codes are offered (R-16 MIG-HOLD among them). Their code stays searchable
  // through `keywords` but is never rendered — an end user reads Arabic, not `MIG-HOLD`.
  const holdReasonOptions = useMemo<SearchSelectOption[]>(
    () => (reasonCodes.data?.rows ?? []).map((code) => ({ value: code.id, label: code.name_ar, keywords: code.code })),
    [reasonCodes.data],
  )
  const siteOptions = useMemo<SearchSelectOption[]>(
    () => (sites.data?.rows ?? []).map((site) => ({ value: site.id, label: site.name_ar })),
    [sites.data],
  )
  const fromDepartmentOptions = useMemo<SearchSelectOption[]>(
    () => (fromDepartments.data?.rows ?? []).map((row) => ({ value: row.id, label: row.name_ar })),
    [fromDepartments.data],
  )
  const toDepartmentOptions = useMemo<SearchSelectOption[]>(
    () => (toDepartments.data?.rows ?? []).map((row) => ({ value: row.id, label: row.name_ar })),
    [toDepartments.data],
  )

  if (!open) return null

  const subjectKeys = subjectRefKeysFor(reviewKind as Parameters<typeof subjectRefKeysFor>[0]) as readonly string[]

  const buildSubjectRef = (): Record<string, unknown> => {
    const entries = subjectKeys.map((key) => [key, key === 'person_id' ? personId : (subject[key] ?? '')])
    return Object.fromEntries(entries.filter(([, value]) => value !== ''))
  }

  const submit = () => {
    setLocalError(null)
    if (personId === '' || sourceRef.trim() === '') {
      setLocalError('اختر الموظف وأدخل المرجع (ملف/ورقة/خلية) — إلزاميان لكل خطة.')
      return
    }
    // Seconds are integer seconds and never `Number('')` = 0 (item 8); an amount transfer
    // carries a money string. Either way the contract would 422, so refuse here first.
    if (kind === 'in_flight_transfer' && transferKind === 'نقل_department_hours' && !/^\d+$/.test(transferSeconds.trim())) {
      setLocalError('أدخل مدة التحويل بالثواني كعدد صحيح أكبر من صفر.')
      return
    }
    if (kind === 'in_flight_transfer' && transferKind === 'نقل_department_hours' && Number(transferSeconds) <= 0) {
      setLocalError('مدة التحويل يجب أن تكون أكبر من صفر.')
      return
    }
    if (kind === 'in_flight_transfer' && transferKind !== 'نقل_department_hours' && amount.trim() === '') {
      setLocalError('أدخل مبلغ التحويل للتحويل «على راتبه».')
      return
    }
    const provenance = { person_id: personId, employment_contract_id: contractId || undefined, source_ref: sourceRef.trim(), note: note.trim() || undefined }
    const payload: OpeningBalancePlanCreate = (() => {
      switch (kind) {
        case 'advance_plan':
          return {
            ...provenance, kind, amount, voucher_no: voucherNo.trim(), voucher_date: voucherDate || undefined,
            disbursed_channel: channel as never,
            installments_total: installmentsTotal.trim() === '' ? (undefined as never) : Number(installmentsTotal),
            installments_posted: installmentsPosted.trim() === '' ? (undefined as never) : Number(installmentsPosted),
            ...(plan?.kind === 'advance_plan' ? { installments } : {}),
          }
        case 'withheld_unvouchered':
          return { ...provenance, kind, amount }
        case 'suspense':
          return { ...provenance, kind, amount, hold_reason_code_id: holdReasonId, held_since: heldSince || undefined }
        case 'leave_balance':
          return { ...provenance, kind, days, leave_type_id: leaveTypeId, contract_year_anchor: anchor, expires_on: expiresOn || undefined }
        case 'ss_registered_wage':
          return { ...provenance, kind, amount, ss_enrolled: ssEnrolled === 'true', ss_number: ssNumber.trim() || undefined, ss_enrolled_from: ssFrom || undefined }
        case 'hire_date':
          return { ...provenance, kind, hire_date: hireDate }
        case 'in_flight_transfer':
          return {
            ...provenance, kind,
            transfer_kind: transferKind,
            transfer_from_ref: { department_id: fromDepartment, period: fromPeriod },
            transfer_to_ref: { department_id: toDepartment, period: toPeriod },
            ...(transferKind === 'نقل_department_hours' ? { transfer_seconds: Number(transferSeconds) } : { amount }),
          }
        case 'open_review_item':
          return { ...provenance, kind, review_kind: reviewKind as never, review_subject_ref: buildSubjectRef() }
      }
    })()
    onSubmit(payload)
  }

  return (
    <div role="dialog" aria-label={plan ? 'تعديل خطة' : 'إدخال خطة'} data-testid="e9-plan-form">
      <Modal
        open={open}
        onClose={onClose}
        title={plan ? 'تعديل خطة افتتاحية' : 'إدخال خطة افتتاحية'}
        icon={<Wallet className="w-4 h-4" />}
        width="max-w-2xl"
        data-testid="e9-plan-modal"
        footer={
          <>
            <Button variant="ghost" onClick={onClose}>إلغاء</Button>
            <Button data-testid="e9-plan-submit" variant="primary" disabled={busy} onClick={submit}>{plan ? 'حفظ التعديل' : 'إدخال الخطة'}</Button>
          </>
        }
      >
        {plan?.status === 'verified' && (
          <Callout tone="amber" title="خطة متحقَّق منها">
            حفظ التعديل يعيد الخطة إلى «مُدخلة» ويُلغي توقيعها — يلزم تحقق جديد من مستخدم آخر.
          </Callout>
        )}
        <div className="grid grid-cols-2 gap-3">
          <Field label="النوع">
            <Select data-testid="e9-plan-kind" aria-label="النوع" value={kind} disabled={!!plan} onChange={(event) => setKind(event.target.value as OpeningBalancePlanRow['kind'])}>
              {KIND_ORDER.map((entry) => <option key={entry} value={entry}>{KIND_AR[entry]}</option>)}
            </Select>
          </Field>
          <Field label="الموظف" required>
            <PersonPicker
              data-testid="e9-plan-person"
              value={personId || null}
              selected={selectedPerson.data ? {
                id: selectedPerson.data.id,
                name_ar: selectedPerson.data.name_ar,
                master_job_number: selectedPerson.data.master_job_number,
              } : null}
              onChange={(person) => { setPersonId(person?.id ?? ''); setContractId('') }}
            />
          </Field>
          <Field label="العقد (اختياري)">
            <SearchSelect data-testid="e9-plan-contract" value={contractId} onChange={setContractId} options={contractOptions} aria-label="العقد" emptyLabel="اختر العقد" disabled={personId === ''} />
          </Field>
          <Field label="المرجع (ملف/ورقة/خلية)" required><Input data-testid="e9-plan-source-ref" aria-label="المرجع" value={sourceRef} onChange={(event) => setSourceRef(event.target.value)} dir="ltr" /></Field>

          {(kind === 'advance_plan' || kind === 'withheld_unvouchered' || kind === 'suspense' || kind === 'ss_registered_wage' || kind === 'in_flight_transfer') && (
            <Field label="المبلغ (دينار)"><Input data-testid="e9-plan-amount" aria-label="المبلغ" numeric dir="ltr" value={amount} onChange={(event) => setAmount(event.target.value)} /></Field>
          )}
          {kind === 'leave_balance' && <Field label="الأيام"><Input numeric dir="ltr" value={days} onChange={(event) => setDays(event.target.value)} /></Field>}
          {kind === 'leave_balance' && (
            <Field label="نوع الإجازة">
              <SearchSelect data-testid="e9-plan-leave-type" value={leaveTypeId} onChange={setLeaveTypeId} options={leaveTypeOptions} aria-label="نوع الإجازة" emptyLabel="اختر النوع" />
            </Field>
          )}
          {kind === 'leave_balance' && <Field label="مرساة السنة التعاقدية"><Input type="date" value={anchor} onChange={(event) => setAnchor(event.target.value)} /></Field>}
          {kind === 'leave_balance' && <Field label="ينتهي في (اختياري)"><Input type="date" value={expiresOn} onChange={(event) => setExpiresOn(event.target.value)} /></Field>}

          {kind === 'advance_plan' && <Field label="رقم السند"><Input data-testid="e9-plan-voucher-no" dir="ltr" value={voucherNo} onChange={(event) => setVoucherNo(event.target.value)} /></Field>}
          {kind === 'advance_plan' && <Field label="تاريخ السند"><Input data-testid="e9-plan-voucher-date" type="date" value={voucherDate} onChange={(event) => setVoucherDate(event.target.value)} /></Field>}
          {kind === 'advance_plan' && (
            <Field label="قناة الصرف">
              <Select data-testid="e9-plan-channel" value={channel} onChange={(event) => setChannel(event.target.value as never)}>
                {CHANNELS.map((option) => <option key={option.value} value={option.value}>{option.label}</option>)}
              </Select>
            </Field>
          )}
          {kind === 'advance_plan' && <Field label="عدد الأقساط"><Input data-testid="e9-plan-installments-total" numeric value={installmentsTotal} onChange={(event) => setInstallmentsTotal(event.target.value)} /></Field>}
          {kind === 'advance_plan' && <Field label="الأقساط المرحّلة قبل القطع"><Input data-testid="e9-plan-installments-posted" numeric value={installmentsPosted} onChange={(event) => setInstallmentsPosted(event.target.value)} /></Field>}
          {plan?.kind === 'advance_plan' && (
            <section className="col-span-2 space-y-2" aria-label="أقساط السلفة">
              <h3 className="text-sm font-semibold text-slate-700">أقساط السلفة</h3>
              {installments.map((installment) => (
                <div key={installment.sequence} className="grid grid-cols-[1fr_1fr_1fr] items-end gap-3 rounded border border-slate-200 p-3">
                  <div className="text-sm text-slate-600">
                    <span className="block">القسط {installment.sequence}</span>
                    <span className="text-xs">{installment.due_period}</span>
                  </div>
                  <div className="text-xs text-slate-500">
                    {installment.state === 'posted_before_cutover' ? 'مُرحَّل قبل القطع' : 'مجدول'}
                  </div>
                  <Field label="المبلغ (دينار)">
                    <Input
                      data-testid={`e9-installment-amount-${installment.sequence}`}
                      aria-label={`مبلغ القسط ${installment.sequence}`}
                      numeric
                      dir="ltr"
                      value={installment.amount}
                      onChange={(event) => setInstallments((current) => current.map((row) => row.sequence === installment.sequence ? { ...row, amount: event.target.value } : row))}
                    />
                  </Field>
                </div>
              ))}
            </section>
          )}

          {kind === 'suspense' && (
            <Field label="رمز سبب الإيقاف" required>
              <SearchSelect data-testid="e9-plan-hold-reason" value={holdReasonId} onChange={setHoldReasonId} options={holdReasonOptions} aria-label="رمز سبب الإيقاف" emptyLabel="اختر السبب" />
            </Field>
          )}
          {kind === 'suspense' && <Field label="موقوف منذ"><Input data-testid="e9-plan-held-since" type="date" value={heldSince} onChange={(event) => setHeldSince(event.target.value)} /></Field>}

          {kind === 'ss_registered_wage' && (
            <Field label="مشترك بالضمان">
              <Select value={ssEnrolled} onChange={(event) => setSsEnrolled(event.target.value)}>
                <option value="true">مشترك</option>
                <option value="false">غير مشترك</option>
              </Select>
            </Field>
          )}
          {kind === 'ss_registered_wage' && <Field label="رقم الضمان"><Input dir="ltr" value={ssNumber} onChange={(event) => setSsNumber(event.target.value)} /></Field>}
          {kind === 'ss_registered_wage' && <Field label="مشترك منذ"><Input type="date" value={ssFrom} onChange={(event) => setSsFrom(event.target.value)} /></Field>}

          {kind === 'hire_date' && <Field label="تاريخ التعيين"><Input data-testid="e9-plan-hire-date" type="date" value={hireDate} onChange={(event) => setHireDate(event.target.value)} /></Field>}

          {kind === 'in_flight_transfer' && (
            <Field label="نوع التحويل">
              <Select value={transferKind} onChange={(event) => setTransferKind(event.target.value as never)}>
                <option value="نقل_department_hours">نقل ساعات قسم</option>
                <option value="على_راتبه_cycle_to_monthly">على راتبه</option>
              </Select>
            </Field>
          )}
          {kind === 'in_flight_transfer' && transferKind === 'نقل_department_hours' && (
            <Field label="الساعات (ثانية)"><Input numeric dir="ltr" value={transferSeconds} onChange={(event) => setTransferSeconds(event.target.value)} /></Field>
          )}
          {kind === 'in_flight_transfer' && (
            <>
              <Field label="من — الموقع">
                <SearchSelect value={fromSite} onChange={(value) => { setFromSite(value); setFromDepartment('') }} options={siteOptions} aria-label="من — الموقع" emptyLabel="اختر الموقع" />
              </Field>
              <Field label="من — القسم">
                <SearchSelect value={fromDepartment} onChange={setFromDepartment} options={fromDepartmentOptions} aria-label="من — القسم" emptyLabel="اختر القسم" disabled={fromSite === ''} />
              </Field>
              <Field label="من — الفترة"><Input type="month" value={fromPeriod} onChange={(event) => setFromPeriod(event.target.value)} /></Field>
              <Field label="إلى — الموقع">
                <SearchSelect value={toSite} onChange={(value) => { setToSite(value); setToDepartment('') }} options={siteOptions} aria-label="إلى — الموقع" emptyLabel="اختر الموقع" />
              </Field>
              <Field label="إلى — القسم">
                <SearchSelect value={toDepartment} onChange={setToDepartment} options={toDepartmentOptions} aria-label="إلى — القسم" emptyLabel="اختر القسم" disabled={toSite === ''} />
              </Field>
              <Field label="إلى — الفترة"><Input type="month" value={toPeriod} onChange={(event) => setToPeriod(event.target.value)} /></Field>
            </>
          )}

          {kind === 'open_review_item' && (
            <Field label="نوع المراجعة">
              <Select value={reviewKind} onChange={(event) => { setReviewKind(event.target.value); setSubject({}) }}>
                {REVIEW_KINDS.map((option) => <option key={option.value} value={option.value}>{option.label}</option>)}
              </Select>
            </Field>
          )}
          {kind === 'open_review_item' && subjectKeys.map((key) => (
            <Field key={key} label={SUBJECT_KEY_AR[key] ?? key}>
              {key === 'person_id'
                ? <span className="fld bg-slate-100 text-slate-600">{personId === '' ? 'اختر الموظف أولاً' : 'موظف الخطة المختار'}</span>
                : key === 'employment_contract_id'
                  ? <SearchSelect value={subject[key] ?? ''} onChange={(value) => setSubject((current) => ({ ...current, [key]: value }))} options={contractOptions} aria-label={SUBJECT_KEY_AR[key] ?? key} emptyLabel="اختر العقد" />
                  : key === 'period'
                    ? <Input type="month" value={subject[key] ?? ''} onChange={(event) => setSubject((current) => ({ ...current, [key]: event.target.value }))} />
                    : <Input type="date" value={subject[key] ?? ''} onChange={(event) => setSubject((current) => ({ ...current, [key]: event.target.value }))} />}
            </Field>
          ))}

          <Field label="ملاحظة (اختياري)" className="col-span-2"><Textarea data-testid="e9-plan-note" value={note} onChange={(event) => setNote(event.target.value)} /></Field>
        </div>

        {(localError || error) && <Callout tone="red" title="تعذّر حفظ الخطة">{localError ?? error}</Callout>}
      </Modal>
    </div>
  )
}
