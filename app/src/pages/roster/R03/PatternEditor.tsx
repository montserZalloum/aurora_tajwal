import { useEffect, useState } from 'react'
import { useForm } from 'react-hook-form'
import { AlertTriangle, Grid3x3 } from 'lucide-react'
import {
  createPatternSchema, putPatternDaysSchema, updatePatternSchema,
  type PatternDayRow, type PatternRow, type PeriodKind, type SiteRow,
} from '@tajwal/contracts'
import { useCreatePattern, usePutPatternDays, useShiftTypes, useUpdatePattern, DAY_KIND_AR } from '../../../api/rostering'
import { rosterWriteErrorMessage } from '../roster-write-messages'
import { useDepartments } from '../../../api/org'
import { usePersonNames } from '../../../api/name-resolvers'
import { PersonPicker, type PersonRef } from '../../../ui/PersonPicker'
import { Modal } from '../../../ui/Modal'
import { Button } from '../../../ui/Button'
import { Field, Input, Select } from '../../../ui/Field'
import { Callout } from '../../../ui/Card'
import { TESTIDS } from '../../../testids'

const PERIOD_LABELS: Record<PeriodKind, string> = {
  monthly_slice: 'شريحة شهرية', date_range: 'مدى تواريخ', yearly_plan: 'خطة سنوية',
}
const SITE_WIDE = 'site-wide'
type FormValues = {
  site: string; department: string; code: string; name: string; nameEn: string;
  kind: PeriodKind; start: string; end: string;
}
const empty = (period: string, site: string): FormValues => ({
  site, department: '', code: '', name: '', nameEn: '', kind: 'monthly_slice',
  start: period ? `${period}-01` : '',
  end: period ? new Date(Date.UTC(Number(period.slice(0, 4)), Number(period.slice(5, 7)), 0)).toISOString().slice(0, 10) : '',
})
const fromPattern = (p: PatternRow): FormValues => ({
  site: p.scope_site_id, department: p.scope_department_id ?? SITE_WIDE, code: p.code,
  name: p.name_ar, nameEn: p.name_en ?? '', kind: p.period_kind === 'cycle' ? 'date_range' : p.period_kind,
  start: p.period_start, end: p.period_end,
})

/** Full-body PUT uses the same contract as POST. Preserve a personal pattern's person_id. */
export function PatternEditor({ open, pattern, period, site, sites, onClose }: {
  open: boolean; pattern: PatternRow | null; period: string; site: string; sites: SiteRow[]; onClose: () => void
}) {
  const create = useCreatePattern()
  const update = useUpdatePattern()
  const { register, watch, reset, getValues, setValue } = useForm<FormValues>({ defaultValues: empty(period, site) })
  const selectedSite = watch('site')
  const departments = useDepartments(open && selectedSite ? selectedSite : undefined)
  // undefined = untouched edit, null = deliberately cleared personal scope.
  const [person, setPerson] = useState<PersonRef | null | undefined>(undefined)
  const personNames = usePersonNames(pattern?.person_id ? [pattern.person_id] : [])
  const selectedPerson = person === undefined && pattern?.person_id
    ? { id: pattern.person_id, name_ar: personNames.byId.get(pattern.person_id) ?? 'شخص محدد', master_job_number: null }
    : person
  const [clientError, setClientError] = useState('')

  useEffect(() => {
    if (!open) return
    reset(pattern ? fromPattern(pattern) : empty(period, site))
    setPerson(undefined)
    setClientError('')
    create.reset()
    update.reset()
    // Opening a fresh form is the reset boundary; mutations are stable hook results.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open, pattern?.id, period, site, reset])

  function save() {
    const values = getValues()
    if (!values.department) { setClientError('اختر النطاق — قسماً محدداً أو كل أقسام الموقع'); return }
    const body = {
      scope_site_id: values.site, scope_department_id: values.department === SITE_WIDE ? null : values.department,
      code: values.code.trim(), name_ar: values.name.trim(), name_en: values.nameEn.trim() || null,
      period_kind: values.kind, period_start: values.start, period_end: values.end,
      person_id: person === undefined ? pattern?.person_id ?? null : person?.id ?? null,
    }
    const parsed = (pattern ? updatePatternSchema : createPatternSchema).safeParse(body)
    if (!parsed.success) {
      setClientError('راجع الحقول — الموقع والنطاق والرمز والاسم وتواريخ الفترة مطلوبة، ويجب ألا تسبق النهاية البداية')
      return
    }
    setClientError('')
    if (pattern) update.mutate({ id: pattern.id, body: parsed.data }, { onSuccess: onClose })
    else create.mutate(parsed.data, { onSuccess: onClose })
  }

  const error = pattern ? update.error : create.error
  return <Modal
    data-testid={pattern ? TESTIDS.r3.editDialog : TESTIDS.r3.createDialog}
    open={open} onClose={onClose} title={pattern ? 'تعديل بيانات النمط' : 'نمط مؤلَّف جديد'}
    icon={<Grid3x3 className="w-4 h-4" />}
    footer={<>
      <Button data-testid={TESTIDS.dialog.cancel} variant="ghost" onClick={onClose}>إلغاء</Button>
      <Button data-testid={TESTIDS.r3.save} variant="primary" onClick={save} disabled={create.isPending || update.isPending}>حفظ</Button>
    </>}
  >
    {(clientError || error) && <Callout data-testid={TESTIDS.r3.error} tone="red" icon={<AlertTriangle className="w-4 h-4" />} title="تعذّر حفظ النمط">{clientError || error?.messageAr || 'تعذّر حفظ النمط'}</Callout>}
    <div className="grid grid-cols-2 gap-3">
      <Field label="الموقع" required><Select data-testid={TESTIDS.r3.site} {...register('site', { onChange: () => setValue('department', '') })}>
        <option value="">اختر الموقع…</option>{sites.map(s => <option key={s.id} value={s.id}>{s.name_ar}</option>)}
      </Select></Field>
      <Field label="النطاق" required><Select data-testid={TESTIDS.r3.department} {...register('department')}>
        <option value="">اختر النطاق…</option><option value={SITE_WIDE}>كل أقسام الموقع</option>
        {(departments.data?.rows ?? []).map(d => <option key={d.id} value={d.id}>{d.name_ar}</option>)}
      </Select></Field>
      <Field label="الرمز" required><Input data-testid={TESTIDS.r3.code} {...register('code')} /></Field>
      <Field label="الاسم بالعربية" required><Input data-testid={TESTIDS.r3.name} {...register('name')} /></Field>
      <Field label="الاسم بالإنجليزية"><Input data-testid={TESTIDS.r3.nameEn} {...register('nameEn')} /></Field>
      <Field label="نوع الفترة" required><Select data-testid={TESTIDS.r3.periodKind} {...register('kind')}>
        {Object.entries(PERIOD_LABELS).map(([key, label]) => <option key={key} value={key}>{label}</option>)}
      </Select></Field>
      <Field label="من" required><Input data-testid={TESTIDS.r3.periodStart} type="date" {...register('start')} /></Field>
      <Field label="إلى" required><Input data-testid={TESTIDS.r3.periodEnd} type="date" {...register('end')} /></Field>
    </div>
    <Field label="نمط شخصي (اختياري)" hint={pattern?.person_id && person === undefined ? personNames.byId.get(pattern.person_id) ?? 'شخص محدد' : undefined}>
      <PersonPicker value={person === undefined ? pattern?.person_id ?? null : person?.id ?? null} selected={selectedPerson} onChange={setPerson} data-testid={TESTIDS.r3.person} />
    </Field>
  </Modal>
}

/** A dated cell maps to a shift or rest; seconds come from the selected shift's server row. */
export function PatternDayEditor({ open, pattern, period, days, onClose }: {
  open: boolean; pattern: PatternRow | null; period: string; days: PatternDayRow[]; onClose: () => void
}) {
  const putDays = usePutPatternDays()
  const shifts = useShiftTypes({ site: pattern?.scope_site_id, page: 1, limit: 500 })
  const [date, setDate] = useState('')
  const [kind, setKind] = useState<'work' | 'rest' | 'public_holiday'>('rest')
  const [shiftId, setShiftId] = useState('')
  const [clientError, setClientError] = useState('')
  const availableShifts = (shifts.data?.rows ?? []).filter(s => !s.retired_at && (s.site_id === null || s.site_id === pattern?.scope_site_id))

  function chooseDate(next: string) {
    setDate(next)
    const existing = days.find(d => d.date === next)
    setKind(existing?.day_kind ?? 'rest')
    setShiftId(existing?.shift_type_id ?? '')
  }
  useEffect(() => {
    if (!open) return
    const first = days[0]?.date ?? (period ? `${period}-01` : pattern?.period_start ?? '')
    chooseDate(first)
    setClientError('')
    putDays.reset()
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open, pattern?.id, period])

  function save() {
    if (!pattern) return
    if (date < pattern.period_start || date > pattern.period_end) {
      setClientError('اختر يوماً ضمن فترة النمط')
      return
    }
    const shift = availableShifts.find(s => s.id === shiftId)
    if (kind === 'work' && !shift) { setClientError('اختر الوردية ليوم العمل'); return }
    const existing = days.find(d => d.date === date)
    const body = { days: [{
      date, day_kind: kind,
      shift_type_id: kind === 'work' ? shiftId : kind === 'public_holiday' ? existing?.shift_type_id ?? null : null,
      seconds: kind === 'work'
        ? (existing?.day_kind === 'work' && existing.shift_type_id === shiftId ? existing.seconds : shift!.nominal_seconds)
        : kind === 'public_holiday' ? existing?.seconds ?? 0 : 0,
    }] }
    const parsed = putPatternDaysSchema.safeParse(body)
    if (!parsed.success) { setClientError('راجع اليوم والوردية'); return }
    setClientError('')
    putDays.mutate({ id: pattern.id, body: parsed.data }, { onSuccess: onClose })
  }

  return <Modal data-testid={TESTIDS.r3.daysDialog} open={open} onClose={onClose}
    title={pattern ? `تحرير أيام ${pattern.name_ar}` : 'تحرير الأيام'} icon={<Grid3x3 className="w-4 h-4" />}
    footer={<><Button data-testid={TESTIDS.dialog.cancel} variant="ghost" onClick={onClose}>إلغاء</Button>
      <Button data-testid={TESTIDS.r3.saveDay} variant="primary" disabled={putDays.isPending} onClick={save}>حفظ اليوم</Button></>}
  >
    {(clientError || putDays.error) && <Callout data-testid={TESTIDS.r3.error} tone="red" title="تعذّر حفظ اليوم">{clientError || (putDays.error ? rosterWriteErrorMessage(putDays.error, 'تعذّر حفظ اليوم') : 'تعذّر حفظ اليوم')}</Callout>}
    <div className="grid grid-cols-3 gap-3">
      <Field label="اليوم" required><Input data-testid={TESTIDS.r3.dayDate} type="date" min={pattern?.period_start} max={pattern?.period_end} value={date} onChange={e => chooseDate(e.target.value)} /></Field>
      <Field label="نوع اليوم" required><Select data-testid={TESTIDS.r3.dayKind} value={kind} onChange={e => { setKind(e.target.value as typeof kind); if (e.target.value !== 'work') setShiftId('') }}>
        {(['work', 'rest'] as const).map(k => <option key={k} value={k}>{DAY_KIND_AR[k]}</option>)}
        {days.find(d => d.date === date)?.day_kind === 'public_holiday' && <option value="public_holiday">{DAY_KIND_AR.public_holiday}</option>}
      </Select></Field>
      <Field label="الوردية" required={kind === 'work'}><Select data-testid={TESTIDS.r3.shiftType} value={shiftId} disabled={kind !== 'work'} onChange={e => setShiftId(e.target.value)}>
        <option value="">اختر الوردية…</option>{availableShifts.map(s => <option key={s.id} value={s.id}>{s.name_ar}</option>)}
      </Select></Field>
    </div>
  </Modal>
}
