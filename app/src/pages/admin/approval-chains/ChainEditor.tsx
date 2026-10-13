import { useEffect, useState } from 'react'
import { AlertTriangle, ArrowDown, ArrowUp, Plus, Save, Workflow, X } from 'lucide-react'
import {
  useApprovalChainEditorOptions,
  useApprovalChainPreview,
  useApprovalChainTree,
  useCreateApprovalChain,
  useForkApprovalChain,
} from '../../../api/approval-routing'
import { useUpdateStation } from '../../../api/workflow'
import { TESTIDS } from '../../../testids'
import { Callout } from '../../../ui/Card'
import { Button } from '../../../ui/Button'
import { Field, Input, Select, Textarea } from '../../../ui/Field'
import { Modal } from '../../../ui/Modal'
import { SearchSelect } from '../../../ui/SearchSelect'
import type { ApprovalChainPreviewInput, ApprovalChainWithStations, CreateApprovalChainInput, StationKind, UpdateApprovalChainInput } from '@tajwal/contracts'
import { businessToday } from '../../../lib/business-date'
import { fmtDate } from '../../../lib/format'
import { reasonGiven } from '../../../lib/reason-text'
import { fieldErrorsOf } from '../../../lib/api-errors'
import type { ApiError } from '../../../api/client'
import { departmentsGovernedBy, routeDestinations, stationDrafts, type ScopeRef, type StationDraft } from './model'

/** What the editor is opened for: a new chain at a level, a fork of a version, or a live station edit. */
export type EditorState =
  | { mode: 'create'; clientId: string; scope: ScopeRef; scopeChoices: ScopeRef[]; prefill: StationDraft[] | null }
  | { mode: 'fork' | 'live'; chain: ApprovalChainWithStations }

export function defaultChainName(scope: ScopeRef): string {
  return scope.kind === 'client' ? 'سلسلة اعتماد' : `${scope.name} — سلسلة خاصة`
}

function initialStations(): StationDraft[] {
  return [
    { sequence: 1, role_id: '', station_kind: 'preparer', required: true, allows_dual: false, rotating: false, turnaround_sla_hours: null, escalates_to_role_id: null },
    { sequence: 2, role_id: '', station_kind: 'custom', required: true, allows_dual: false, rotating: false, turnaround_sla_hours: null, escalates_to_role_id: null },
  ]
}

function isIsoDate(value: string): boolean {
  return /^\d{4}-\d{2}-\d{2}$/.test(value)
}

/** The sentence a new scope chain puts before saving: which departments it will start to govern. */
function OverrideImpact({ clientId, scope, validFrom }: { clientId: string; scope: ScopeRef; validFrom: string }) {
  const treeQuery = useApprovalChainTree(clientId, isIsoDate(validFrom) ? validFrom : undefined)
  if (!isIsoDate(validFrom)) return null
  if (treeQuery.isError) return <Callout tone="amber" title="تعذّر حساب أثر السلسلة">{treeQuery.error.messageAr || 'تعذّر الاتصال بالخادم'}</Callout>
  if (!treeQuery.data) return null
  const names = departmentsGovernedBy(treeQuery.data, scope).map((department) => department.name_ar)
  return (
    <Callout tone="blue" data-testid={TESTIDS.a14.overrideImpact}>
      {names.length > 0
        ? `من تاريخ ${fmtDate(validFrom)} ستتبع هذه السلسلة الأقسام التالية: ${names.join('، ')}.`
        : `من تاريخ ${fmtDate(validFrom)} لا يتبع هذه السلسلة أي قسم حالياً.`}
      {' '}الكشوف التي في مسار الاعتماد تبقى على سلسلتها الحالية.
    </Callout>
  )
}

export function ChainEditor({ state, canUpdate, onClose, onSaved }: {
  state: EditorState
  canUpdate: boolean
  onClose: () => void
  onSaved: (chain: ApprovalChainWithStations) => void
}) {
  const optionsQuery = useApprovalChainEditorOptions(true)
  const mode = state.mode
  const [scope, setScope] = useState<ScopeRef | null>(state.mode === 'create' ? state.scope : null)
  const [nameAr, setNameAr] = useState(state.mode === 'create' ? defaultChainName(state.scope) : state.chain.name_ar)
  const [validFrom, setValidFrom] = useState(businessToday())
  const [reason, setReason] = useState('')
  const [stations, setStations] = useState<StationDraft[]>(() => {
    if (state.mode === 'create') return state.prefill ?? initialStations()
    return stationDrafts(state.chain, true)
  })
  const [saveError, setSaveError] = useState<ApiError | null>(null)
  const [previewReady, setPreviewReady] = useState(false)
  const create = useCreateApprovalChain()
  const fork = useForkApprovalChain()
  const updateStationMutation = useUpdateStation()
  const saving = create.isPending || fork.isPending || updateStationMutation.isPending
  const errors = Object.fromEntries(fieldErrorsOf(saveError).map((entry) => [entry.path, entry.message_ar ?? '']))
  const roleOptions = optionsQuery.data?.roles ?? []
  const internalRoles = roleOptions.filter((role) => role.realm === 'staff').map((role) => ({ value: role.id, label: role.name_ar }))
  const externalRoles = roleOptions.filter((role) => role.realm === 'external').map((role) => ({ value: role.id, label: role.name_ar }))
  const previewScope = state.mode === 'create' ? scope : { kind: state.chain.scope_kind, id: state.chain.scope_ref }

  const previewInput: ApprovalChainPreviewInput | null = previewScope && stations.length >= 2 && stations.every((station) => station.role_id)
    ? { scope_kind: previewScope.kind, scope_ref: previewScope.id, stations: stations.map(({ role_id, station_kind, required }) => ({ role_id, station_kind, required })) }
    : null
  useEffect(() => {
    setPreviewReady(false)
    if (!previewInput) return
    const timeout = window.setTimeout(() => setPreviewReady(true), 300)
    return () => window.clearTimeout(timeout)
  }, [JSON.stringify(previewInput)])
  const previewQuery = useApprovalChainPreview(previewInput, canUpdate && previewReady)

  function updateStation(index: number, patch: Partial<StationDraft>) {
    setStations((current) => current.map((station, stationIndex) => stationIndex === index ? { ...station, ...patch } : station))
  }

  function moveStation(index: number, offset: -1 | 1) {
    const target = index + offset
    if (index === 0 || target <= 0 || target >= stations.length) return
    setStations((current) => {
      const next = [...current]
      ;[next[index], next[target]] = [next[target]!, next[index]!]
      return next.map((station, sequence) => ({ ...station, sequence: sequence + 1 }))
    })
  }

  function chooseScope(kind: string) {
    if (state.mode !== 'create') return
    const next = state.scopeChoices.find((choice) => choice.kind === kind)
    if (!next) return
    setScope(next)
    setNameAr(defaultChainName(next))
  }

  function save() {
    if (mode === 'live' || stations.length < 2 || stations.some((station) => !station.role_id)) return
    setSaveError(null)
    const cleanStations = stations.map((station, index) => ({
      sequence: index + 1,
      role_id: station.role_id,
      station_kind: station.station_kind,
      required: station.required,
      allows_dual: station.allows_dual,
      rotating: station.rotating,
      turnaround_sla_hours: station.turnaround_sla_hours,
      escalates_to_role_id: station.escalates_to_role_id,
    }))
    if (state.mode === 'fork') {
      if (!reasonGiven(reason) || reason.trim().length > 1000) return
      const body: UpdateApprovalChainInput = {
        valid_from: validFrom,
        reason: reason.trim(),
        stations: cleanStations.map((station, index) => ({ ...station, source_station_id: stations[index]?.existingStationId })),
      }
      fork.mutate({ id: state.chain.id, body }, { onSuccess: onSaved, onError: setSaveError })
      return
    }
    if (!scope) return
    const body: CreateApprovalChainInput = {
      scope_kind: scope.kind,
      scope_ref: scope.id,
      name_ar: nameAr.trim(),
      valid_from: validFrom,
      stations: cleanStations,
    }
    create.mutate(body, { onSuccess: onSaved, onError: setSaveError })
  }

  function addStation() {
    setStations((current) => [...current, {
      sequence: current.length + 1,
      role_id: '',
      station_kind: 'custom',
      required: current.length > 0,
      allows_dual: false,
      rotating: false,
      turnaround_sla_hours: null,
      escalates_to_role_id: null,
    }])
  }

  function saveLiveStation(index: number) {
    if (state.mode !== 'live') return
    const station = stations[index]
    if (!station?.existingStationId || !station.role_id) return
    setSaveError(null)
    updateStationMutation.mutate({
      chainId: state.chain.id,
      stationId: station.existingStationId,
      body: {
        role_id: station.role_id,
        allows_dual: station.allows_dual,
        rotating: station.rotating,
        turnaround_sla_hours: station.turnaround_sla_hours,
        escalates_to_role_id: station.escalates_to_role_id,
      },
    }, { onError: setSaveError })
  }

  const title = mode === 'live' ? 'تعديل خصائص المحطات الحالية' : mode === 'fork' ? 'إنشاء إصدار جديد' : scope?.kind === 'client' || !scope ? 'إنشاء سلسلة اعتماد' : 'إنشاء سلسلة خاصة'
  const canSave = canUpdate && !saving && stations.length >= 2 && stations.every((station) => station.role_id) && (mode !== 'fork' || (reasonGiven(reason) && reason.trim().length <= 1000)) && (state.mode !== 'create' || (Boolean(scope) && nameAr.trim() !== ''))

  return (
    <Modal
      data-testid={TESTIDS.a14.dialog}
      open
      onClose={() => { if (!saving) onClose() }}
      title={title}
      icon={<Workflow className="w-4 h-4 text-blue-400" />}
      width="max-w-5xl"
      footer={(
        <>
          <Button data-testid={TESTIDS.dialog.cancel} variant="secondary" onClick={onClose} disabled={saving}>إلغاء</Button>
          {mode !== 'live' && <Button data-testid={TESTIDS.a14.save} variant="primary" icon={<Save className="w-4 h-4" />} onClick={save} disabled={!canSave}>{mode === 'fork' ? `حفظ كنسخة جديدة من تاريخ ${fmtDate(validFrom)}` : `إنشاء سلسلة من تاريخ ${fmtDate(validFrom)}`}</Button>}
        </>
      )}
    >
      <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
        {state.mode === 'create' && (
          <Field label="اسم السلسلة" required>
            <Input data-testid={TESTIDS.a14.name} value={nameAr} onChange={(event) => setNameAr(event.target.value)} />
            {errors.name_ar && <span className="mt-1 block text-xs text-red-700">{errors.name_ar}</span>}
          </Field>
        )}
        {state.mode === 'create' && (
          <Field label="نطاق السلسلة" required>
            {state.scopeChoices.length > 1 ? (
              <Select data-testid={TESTIDS.a14.scopeKind} value={scope?.kind ?? ''} onChange={(event) => chooseScope(event.target.value)}>
                {state.scopeChoices.map((choice) => <option key={choice.kind} value={choice.kind}>{`${choice.kind === 'department' ? 'القسم' : choice.kind === 'site' ? 'الموقع' : 'العميل'} «${choice.name}»`}</option>)}
              </Select>
            ) : (
              <span data-testid={TESTIDS.a14.scopeKind} className="block text-sm">{scope ? `${scope.kind === 'department' ? 'القسم' : scope.kind === 'site' ? 'الموقع' : 'العميل'} «${scope.name}»` : ''}</span>
            )}
          </Field>
        )}
        {mode !== 'live' && (
          <Field label="تاريخ السريان" required>
            <Input data-testid={TESTIDS.a14.validFrom} type="date" value={validFrom} onChange={(event) => setValidFrom(event.target.value)} />
            {errors.valid_from && <span className="mt-1 block text-xs text-red-700">{errors.valid_from}</span>}
          </Field>
        )}
      </div>

      {mode === 'fork' && (
        <Field label="سبب إنشاء الإصدار الجديد" required hint="يظهر في سجل التدقيق مع المحطات السابقة والجديدة وتاريخ السريان." error={errors.reason} className="mt-3">
          <Textarea data-testid={TESTIDS.a14.reason} aria-label="سبب إنشاء الإصدار الجديد" maxLength={1000} value={reason} onChange={(event) => setReason(event.target.value)} placeholder="مثال: تغيير مسؤوليات الاعتماد لدى العميل" />
        </Field>
      )}

      {saveError && (
        <Callout tone="red" title="تعذّر حفظ إصدار السلسلة" icon={<AlertTriangle className="w-4 h-4" />}>
          {saveError.messageAr || 'راجع الحقول المطلوبة.'}
        </Callout>
      )}
      {state.mode === 'create' && scope && <OverrideImpact clientId={state.clientId} scope={scope} validFrom={validFrom} />}
      {previewQuery.data?.warnings.includes('single_person_chain') && <Callout tone="amber" title="تنبيه: شخص واحد مؤهل للمسار كله">قد يُحتسب اعتماد الشخص نفسه لأكثر من محطة متتابعة.</Callout>}
      {previewQuery.isError && <Callout tone="amber" title="تعذّر فحص أهلية المسار">{previewQuery.error.messageAr || 'تعذّر الاتصال بالخادم'}</Callout>}

      <ol className="mt-3 space-y-3" data-testid={TESTIDS.a14.stations}>
        {stations.map((station, index) => {
          const fixedInFork = mode === 'fork' && Boolean(station.existingStationId)
          const eligibleRoles = station.station_kind === 'client_rep' ? externalRoles : internalRoles
          const roleName = eligibleRoles.find((role) => role.value === station.role_id)?.label ?? 'اختر الدور'
          const escalationOptions = [{ value: '', label: 'بلا تصعيد' }, ...internalRoles]
          return (
            <li key={`${index}-${station.sequence}`} data-testid={TESTIDS.a14.station} data-row-key={String(index + 1)} className="rounded border border-slate-200 bg-slate-50 p-3">
              <div className="mb-2 flex items-center justify-between gap-2">
                <strong>المحطة {new Intl.NumberFormat('ar-JO').format(index + 1)}</strong>
                {mode !== 'live' && (
                  <div className="flex gap-1">
                    <Button data-testid={TESTIDS.a14.moveUp} className="px-2 py-1" variant="ghost" title="تحريك لأعلى" disabled={index <= 1} onClick={() => moveStation(index, -1)}><ArrowUp className="h-4 w-4" /></Button>
                    <Button data-testid={TESTIDS.a14.moveDown} className="px-2 py-1" variant="ghost" title="تحريك لأسفل" disabled={index === 0 || index >= stations.length - 1} onClick={() => moveStation(index, 1)}><ArrowDown className="h-4 w-4" /></Button>
                    <Button data-testid={TESTIDS.a14.remove} className="px-2 py-1" variant="ghost" title="حذف المحطة" disabled={index === 0 || stations.length <= 2} onClick={() => setStations((current) => current.filter((_, itemIndex) => itemIndex !== index).map((item, sequence) => ({ ...item, sequence: sequence + 1 })))}><X className="h-4 w-4" /></Button>
                  </div>
                )}
              </div>
              <div className="grid grid-cols-1 md:grid-cols-2 xl:grid-cols-3 gap-3">
                {mode !== 'live' && (
                  <Field label="نوع المحطة">
                    <Select data-testid={TESTIDS.a14.kind} value={station.station_kind} disabled={index === 0 || fixedInFork} onChange={(event) => updateStation(index, { station_kind: event.target.value as StationKind, role_id: '' })}>
                      {index === 0 && <option value="preparer">المُعِدّ</option>}
                      <option value="supervisor">مشرف</option>
                      <option value="custom">محطة مخصّصة</option>
                      <option value="hr">الموارد البشرية</option>
                      <option value="payroll_intake">استلام الرواتب</option>
                      <option value="client_rep">ممثل العميل</option>
                    </Select>
                    {errors[`stations.${index}.station_kind`] && <span className="mt-1 block text-xs text-red-700">{errors[`stations.${index}.station_kind`]}</span>}
                  </Field>
                )}
                <Field label="الدور">
                  <SearchSelect data-testid={TESTIDS.a14.role} aria-label={`دور المحطة ${index + 1}`} value={station.role_id} options={eligibleRoles} onChange={(value) => updateStation(index, { role_id: value })} emptyLabel="اختر الدور" clearable={false} disabled={fixedInFork} />
                  {errors[`stations.${index}.role_id`] && <span className="mt-1 block text-xs text-red-700">{errors[`stations.${index}.role_id`]}</span>}
                  <span className="sr-only">{roleName}</span>
                </Field>
                {mode !== 'live' && (
                  <Field label="المرور بالمحطة">
                    <Select data-testid={TESTIDS.a14.required} value={station.required ? 'required' : 'skippable'} disabled={index === 0 || index === stations.length - 1} onChange={(event) => updateStation(index, { required: event.target.value === 'required' })}>
                      <option value="required">مطلوبة</option><option value="skippable">يمكن تخطيها</option>
                    </Select>
                    {errors[`stations.${index}.required`] && <span className="mt-1 block text-xs text-red-700">{errors[`stations.${index}.required`]}</span>}
                  </Field>
                )}
                <Field label="قاعدة الاعتماد">
                  <Select data-testid={TESTIDS.a14.mode} value={station.allows_dual ? 'dual' : station.rotating ? 'rotating' : 'single'} disabled={fixedInFork} onChange={(event) => updateStation(index, { allows_dual: event.target.value === 'dual', rotating: event.target.value === 'rotating' })}>
                    <option value="single">اعتماد واحد</option><option value="dual">موافقتان مستقلتان</option><option value="rotating">اعتماد بالتناوب</option>
                  </Select>
                </Field>
                <Field label="مهلة المحطة بالساعات">
                  <Input data-testid={TESTIDS.a14.sla} type="number" min={1} step={1} value={station.turnaround_sla_hours ?? ''} disabled={fixedInFork} onChange={(event) => updateStation(index, { turnaround_sla_hours: event.target.value === '' ? null : Number(event.target.value) })} />
                </Field>
                <Field label="دور التصعيد">
                  <SearchSelect data-testid={TESTIDS.a14.escalation} aria-label={`دور تصعيد المحطة ${index + 1}`} value={station.escalates_to_role_id ?? ''} options={escalationOptions} onChange={(value) => updateStation(index, { escalates_to_role_id: value || null })} emptyLabel="بلا تصعيد" disabled={fixedInFork} />
                </Field>
              </div>
              {errors[`stations.${index}.sequence`] && <p className="mt-1 text-xs text-red-700">{errors[`stations.${index}.sequence`]}</p>}
              {mode === 'live' && <Button data-testid={TESTIDS.a14.saveStation} variant="primary" icon={<Save className="h-4 w-4" />} disabled={!canUpdate || saving || !station.role_id} onClick={() => saveLiveStation(index)}>حفظ</Button>}
              {index < stations.length - 1 && (
                <p data-testid={TESTIDS.a14.preview} className="mt-2 text-xs text-blue-800">
                  من {roleName}: {routeDestinations(stations, index).map((candidate) => eligibleRoles.find((role) => role.value === candidate.role_id)?.label ?? roleOptions.find((role) => role.id === candidate.role_id)?.name_ar ?? 'دور المحطة').join(' · ') || 'لا توجد محطة تالية'}
                </p>
              )}
            </li>
          )
        })}
      </ol>
      {errors.stations && <p className="text-sm text-red-700">{errors.stations}</p>}
      {errors.scope_ref && <p className="text-sm text-red-700">{errors.scope_ref}</p>}
      {mode !== 'live' && canUpdate && <Button data-testid={TESTIDS.a14.add} variant="secondary" icon={<Plus className="h-4 w-4" />} onClick={addStation}>إضافة محطة</Button>}
    </Modal>
  )
}
