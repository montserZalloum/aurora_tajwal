import { useEffect, useMemo, useState } from 'react'
import { AlertTriangle, ArrowDown, ArrowUp, Plus, Save, Workflow, X } from 'lucide-react'
import { useMe } from '../../api/auth'
import {
  useApprovalChainEditorOptions,
  useApprovalChainPreview,
  useApprovalChains,
  useChainCoverage,
  useCreateApprovalChain,
  useForkApprovalChain,
} from '../../api/approval-routing'
import { useApprovalStats, useUpdateStation } from '../../api/workflow'
import { TESTIDS } from '../../testids'
import { Page } from '../../ui/Page'
import { Card, Callout } from '../../ui/Card'
import { Button } from '../../ui/Button'
import { Field, Input, Select } from '../../ui/Field'
import { Modal } from '../../ui/Modal'
import { SearchSelect } from '../../ui/SearchSelect'
import { Num } from '../../ui/Num'
import type { ApprovalChainPreviewInput, ApprovalChainWithStations, CreateApprovalChainInput, StationKind, UpdateApprovalChainInput } from '@tajwal/contracts'
import type { ScreenDef } from '../../nav/screens'
import { businessToday } from '../../lib/business-date'
import { fmtDate } from '../../lib/format'
import type { ApiError } from '../../api/client'

type StationDraft = CreateApprovalChainInput['stations'][number] & { existingStationId?: string }

function fieldErrors(error: ApiError | null): Record<string, string> {
  const fields = error?.details.fields
  if (!Array.isArray(fields)) return {}
  return Object.fromEntries(fields.flatMap((item) => {
    if (typeof item !== 'object' || item === null) return []
    const row = item as { path?: unknown; message_ar?: unknown }
    return typeof row.path === 'string' && typeof row.message_ar === 'string' ? [[row.path, row.message_ar]] : []
  }))
}

function routeDestinations(stations: readonly StationDraft[], from: number): StationDraft[] {
  const result: StationDraft[] = []
  for (const station of stations.slice(from + 1)) {
    result.push(station)
    if (station.required) break
  }
  return result
}

function initialStations(): StationDraft[] {
  return [
    { sequence: 1, role_id: '', station_kind: 'preparer', required: true, allows_dual: false, rotating: false, turnaround_sla_hours: null, escalates_to_role_id: null },
    { sequence: 2, role_id: '', station_kind: 'custom', required: true, allows_dual: false, rotating: false, turnaround_sla_hours: null, escalates_to_role_id: null },
  ]
}

function fromChain(chain: ApprovalChainWithStations): StationDraft[] {
  return chain.stations.map((station) => ({
    existingStationId: station.id,
    sequence: station.sequence,
    role_id: station.role_id,
    station_kind: station.station_kind,
    required: station.required,
    allows_dual: station.allows_dual,
    rotating: station.rotating,
    turnaround_sla_hours: station.turnaround_sla_hours,
    escalates_to_role_id: station.escalates_to_role_id,
  }))
}

export default function Screen({ screen }: { screen: ScreenDef }) {
  const me = useMe()
  const canRead = me.data?.permissions.includes('workflow.approval_chain.read') === true
  const canUpdate = me.data?.permissions.includes('workflow.approval_chain.update') === true
  const canReadStats = me.data?.permissions.includes('workflow.approval.read') === true
  const optionsQuery = useApprovalChainEditorOptions(canRead)
  const options = optionsQuery.data
  const coverageQuery = useChainCoverage(canRead)
  const [clientId, setClientId] = useState('')
  const [selectedVersionId, setSelectedVersionId] = useState('')
  const [dialogOpen, setDialogOpen] = useState(false)
  const [validFrom, setValidFrom] = useState(businessToday())
  const [nameAr, setNameAr] = useState('سلسلة اعتماد')
  const [stations, setStations] = useState<StationDraft[]>([])
  const [editingChainId, setEditingChainId] = useState<string | null>(null)
  const [editorMode, setEditorMode] = useState<'create' | 'fork' | 'live'>('create')
  const [saveError, setSaveError] = useState<ApiError | null>(null)
  const [previewReady, setPreviewReady] = useState(false)

  const chainsQuery = useApprovalChains(clientId || undefined)
  const chains = useMemo(
    () => [...(chainsQuery.data?.rows ?? [])].sort((a, b) => a.valid_from.localeCompare(b.valid_from)),
    [chainsQuery.data],
  )
  const selectedVersion = chains.find((chain) => chain.id === selectedVersionId) ?? chains.at(-1) ?? null
  const roleOptions = options?.roles ?? []
  const internalRoles = roleOptions.filter((role) => role.realm === 'staff').map((role) => ({ value: role.id, label: role.name_ar }))
  const externalRoles = roleOptions.filter((role) => role.realm === 'external').map((role) => ({ value: role.id, label: role.name_ar }))
  const clientOptions = (options?.clients ?? []).map((client) => ({ value: client.id, label: client.name_ar }))
  const errors = fieldErrors(saveError)
  const create = useCreateApprovalChain()
  const fork = useForkApprovalChain()
  const updateStationMutation = useUpdateStation()
  const statsQuery = useApprovalStats(undefined, { enabled: canReadStats && selectedVersion !== null })
  const previewInput = useMemo<ApprovalChainPreviewInput | null>(() => {
    if (!dialogOpen || !clientId || stations.length < 2 || stations.some((station) => !station.role_id)) return null
    return { scope_kind: 'client', scope_ref: clientId, stations: stations.map(({ role_id, station_kind, required }) => ({ role_id, station_kind, required })) }
  }, [clientId, dialogOpen, stations])
  useEffect(() => {
    setPreviewReady(false)
    if (!previewInput) return
    const timeout = window.setTimeout(() => setPreviewReady(true), 300)
    return () => window.clearTimeout(timeout)
  }, [previewInput])
  const previewQuery = useApprovalChainPreview(previewInput, canRead && previewReady)
  const saving = create.isPending || fork.isPending || updateStationMutation.isPending

  function openCreate(forClientId = clientId) {
    setClientId(forClientId)
    setEditingChainId(null)
    setEditorMode('create')
    setSelectedVersionId('')
    setValidFrom(businessToday())
    setNameAr('سلسلة اعتماد')
    setStations(initialStations())
    setSaveError(null)
    create.reset()
    fork.reset()
    setDialogOpen(true)
  }

  function openVersionFork(chain: ApprovalChainWithStations) {
    setEditingChainId(chain.id)
    setEditorMode('fork')
    setValidFrom(businessToday())
    setNameAr(chain.name_ar)
    setStations(fromChain(chain))
    setSaveError(null)
    create.reset()
    fork.reset()
    setDialogOpen(true)
  }

  function openLiveEdit(chain: ApprovalChainWithStations) {
    setClientId(chain.scope_ref)
    setSelectedVersionId(chain.id)
    setEditingChainId(chain.id)
    setEditorMode('live')
    setValidFrom(chain.valid_from)
    setNameAr(chain.name_ar)
    setStations(fromChain(chain))
    setSaveError(null)
    updateStationMutation.reset()
    setDialogOpen(true)
  }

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

  function save() {
    if (editorMode === 'live' || !clientId || stations.length < 2 || stations.some((station) => !station.role_id)) return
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
    if (editingChainId) {
      const body: UpdateApprovalChainInput = { valid_from: validFrom, stations: cleanStations }
      fork.mutate({ id: editingChainId, body }, {
        onSuccess: (chain) => { setSelectedVersionId(chain.id); setDialogOpen(false) },
        onError: setSaveError,
      })
      return
    }
    const body: CreateApprovalChainInput = {
      scope_kind: 'client',
      scope_ref: clientId,
      name_ar: nameAr.trim(),
      valid_from: validFrom,
      stations: cleanStations,
    }
    create.mutate(body, {
      onSuccess: (chain) => { setSelectedVersionId(chain.id); setDialogOpen(false) },
      onError: setSaveError,
    })
  }

  function addStation() {
    const next: StationDraft = {
      sequence: stations.length + 1,
      role_id: '',
      station_kind: 'custom',
      required: stations.length > 0,
      allows_dual: false,
      rotating: false,
      turnaround_sla_hours: null,
      escalates_to_role_id: null,
    }
    setStations((current) => [...current, next])
  }

  function saveLiveStation(index: number) {
    const chain = chains.find((candidate) => candidate.id === editingChainId)
    const station = stations[index]
    if (!chain || !station?.existingStationId || !station.role_id) return
    setSaveError(null)
    updateStationMutation.mutate({
      chainId: chain.id,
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

  return (
    <Page screen={screen} icon={<Workflow className="w-4 h-4" />}>
      {optionsQuery.isError && <Callout tone="red" title="تعذّر تحميل خيارات السلاسل">{optionsQuery.error.messageAr || 'تعذّر الاتصال بالخادم'}</Callout>}
      {coverageQuery.isError && <Callout tone="amber" title="تعذّر تحميل تغطية العملاء">{coverageQuery.error.messageAr || 'تعذّر الاتصال بالخادم'}</Callout>}
      {statsQuery.isError && <Callout tone="amber" title="تعذّر تحميل مؤشرات الاعتماد">{statsQuery.error.messageAr || 'تعذّر الاتصال بالخادم'}</Callout>}

      <div className="grid grid-cols-1 xl:grid-cols-[minmax(0,2fr)_minmax(18rem,1fr)] gap-3">
        <Card title="سلاسل الاعتماد حسب العميل" bodyClass="space-y-3">
          <div className="flex flex-wrap items-end gap-3">
            <Field label="العميل" className="min-w-[18rem]">
              <SearchSelect
                data-testid={TESTIDS.a14.client}
                aria-label="العميل"
                value={clientId}
                options={clientOptions}
                onChange={(value) => { setClientId(value); setSelectedVersionId('') }}
                emptyLabel="اختر العميل"
                clearable={false}
              />
            </Field>
            {canUpdate && <Button data-testid={TESTIDS.a14.create} variant="primary" icon={<Plus className="w-4 h-4" />} disabled={!clientId || !options} onClick={() => openCreate()}>إنشاء سلسلة</Button>}
          </div>

          {!clientId ? (
            <p className="py-8 text-center text-sm text-slate-500">اختر عميلاً لعرض إصدارات سلسلة الاعتماد.</p>
          ) : chainsQuery.isPending ? (
            <p className="py-8 text-center text-sm text-slate-500">جارٍ تحميل الإصدارات…</p>
          ) : chains.length === 0 ? (
            <div className="rounded border border-dashed border-slate-300 p-8 text-center text-sm text-slate-500">
              لا توجد سلسلة اعتماد لهذا العميل.
              {canUpdate && <Button className="ms-3" variant="secondary" onClick={() => openCreate()}>إنشاء سلسلة</Button>}
            </div>
          ) : (
            <div className="grid grid-cols-1 lg:grid-cols-[15rem_minmax(0,1fr)] gap-3">
              <ol className="space-y-1" data-testid={TESTIDS.a14.versions}>
                {chains.map((chain) => (
                  <li key={chain.id}>
                    <button
                      data-testid={TESTIDS.a14.version}
                      data-row-key={chain.id}
                      className={`w-full rounded border p-2 text-start text-sm ${selectedVersion?.id === chain.id ? 'border-blue-400 bg-blue-50' : 'border-slate-200 bg-white hover:bg-slate-50'}`}
                      onClick={() => setSelectedVersionId(chain.id)}
                    >
                      <span className="block font-semibold">سارية من {fmtDate(chain.valid_from)}</span>
                      <span className="block text-xs text-slate-500">{chain.valid_to ? `حتى ${fmtDate(chain.valid_to)}` : 'سارية حالياً'}</span>
                    </button>
                  </li>
                ))}
              </ol>
              {selectedVersion && (
                <div className="space-y-3" data-testid={TESTIDS.a14.detail}>
                  {selectedVersion.warnings.includes('single_person_chain') && (
                    <Callout tone="amber" title="تنبيه: شخص واحد مؤهل للمسار كله">
                      قد يُحتسب اعتماد الشخص نفسه لأكثر من محطة متتابعة.
                    </Callout>
                  )}
                  <ol className="space-y-2">
                    {selectedVersion.stations.map((station, index) => {
                      const role = roleOptions.find((candidate) => candidate.id === station.role_id)
                      const stationStats = statsQuery.data?.stations.find((stat) => stat.station_id === station.id)
                      const next = routeDestinations(fromChain(selectedVersion), index)
                        .map((destination) => roleOptions.find((candidate) => candidate.id === destination.role_id)?.name_ar)
                        .filter((name): name is string => Boolean(name))
                      return (
                        <li key={station.id} className="rounded border border-slate-200 bg-white p-3">
                          <div className="flex flex-wrap items-center justify-between gap-2">
                            <strong>{role?.name_ar ?? 'دور المحطة'}</strong>
                            <div className="flex flex-wrap gap-1.5">
                              <span className="rounded bg-slate-100 px-2 py-0.5 text-xs">{station.required ? 'مطلوبة' : 'يمكن تخطيها'}</span>
                              <span className="rounded bg-slate-100 px-2 py-0.5 text-xs">{station.allows_dual ? 'موافقتان' : station.rotating ? 'اعتماد بالتناوب' : 'اعتماد واحد'}</span>
                              {station.turnaround_sla_hours && <span className="rounded bg-amber-50 px-2 py-0.5 text-xs">المهلة {station.turnaround_sla_hours} ساعة</span>}
                              {stationStats && <span className="rounded bg-blue-50 px-2 py-0.5 text-xs">قيد الاعتماد: <Num value={stationStats.in_flight} kind="int" /></span>}
                              {stationStats && <span className="rounded bg-red-50 px-2 py-0.5 text-xs">تجاوزت المهلة: <Num value={stationStats.past_sla} kind="int" /></span>}
                            </div>
                          </div>
                          <p className="mt-2 text-xs text-slate-600">من {role?.name_ar ?? 'هذه المحطة'}: {next.length ? next.join(' · ') : 'لا توجد محطة تالية'}</p>
                          {station.station_kind === 'client_rep' && selectedVersion.unstaffed_client_station_ids?.includes(station.id) && (
                            <p data-testid={TESTIDS.a14.unstaffedClientRepStationWarning} className="mt-2 rounded border border-amber-300 bg-amber-50 p-2 text-xs text-amber-900">
                              لا يوجد حساب نشط ومرتبط لممثل العميل وله نطاق بيانات يسمح له بالاعتماد لدى هذا العميل.
                            </p>
                          )}
                        </li>
                      )
                    })}
                  </ol>
                  {canUpdate && selectedVersion.valid_to === null && <Button data-testid={TESTIDS.a14.editLive} variant="secondary" icon={<Save className="w-4 h-4" />} onClick={() => openLiveEdit(selectedVersion)}>تعديل خصائص المحطات الحالية</Button>}
                  {canUpdate && <Button data-testid={TESTIDS.a14.fork} variant="secondary" icon={<Save className="w-4 h-4" />} onClick={() => openVersionFork(selectedVersion)}>إنشاء إصدار جديد</Button>}
                </div>
              )}
            </div>
          )}
        </Card>

        <Card title="عملاء بلا سلسلة سارية" bodyClass="space-y-2">
          {(coverageQuery.data?.rows ?? []).length === 0 && !coverageQuery.isPending && <p className="text-sm text-slate-500">كل العملاء لديهم سلسلة سارية.</p>}
          {(coverageQuery.data?.rows ?? []).map((row) => (
            <div key={row.department_id} data-testid={TESTIDS.a14.coverageRow} data-row-key={row.department_id} className="flex items-center justify-between gap-2 rounded border border-slate-200 p-2">
              <div>
                <div className="text-sm font-semibold">{row.client_name_ar}</div>
                <div className="text-xs text-amber-700">{row.reason === 'missing' ? 'لا توجد سلسلة سارية' : row.reason === 'invalid' ? 'السلسلة المطبّقة غير صالحة' : `تنتهي في ${row.valid_to ? fmtDate(row.valid_to) : '—'}`}</div>
              </div>
              {canUpdate && <Button data-testid={TESTIDS.a14.createForClient} className="px-2 py-1 text-[11px]" variant="secondary" onClick={() => openCreate(row.client_id)}>إنشاء سلسلة</Button>}
            </div>
          ))}
        </Card>
      </div>

      <Modal
        data-testid={TESTIDS.a14.dialog}
        open={dialogOpen}
        onClose={() => { if (!saving) setDialogOpen(false) }}
        title={editorMode === 'live' ? 'تعديل خصائص المحطات الحالية' : editorMode === 'fork' ? 'إنشاء إصدار جديد' : 'إنشاء سلسلة اعتماد'}
        icon={<Workflow className="w-4 h-4 text-blue-400" />}
        width="max-w-5xl"
        footer={(
          <>
            <Button data-testid={TESTIDS.dialog.cancel} variant="secondary" onClick={() => setDialogOpen(false)} disabled={saving}>إلغاء</Button>
            {editorMode !== 'live' && <Button data-testid={TESTIDS.a14.save} variant="primary" icon={<Save className="w-4 h-4" />} onClick={save} disabled={!canUpdate || saving || !clientId || stations.length < 2 || stations.some((station) => !station.role_id) || (editorMode === 'create' && !nameAr.trim())}>{editorMode === 'fork' ? `حفظ كنسخة جديدة من تاريخ ${fmtDate(validFrom)}` : `إنشاء سلسلة من تاريخ ${fmtDate(validFrom)}`}</Button>}
          </>
        )}
      >
        <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
          {editorMode === 'create' && <Field label="اسم السلسلة" required><Input data-testid={TESTIDS.a14.name} value={nameAr} onChange={(event) => setNameAr(event.target.value)} />{errors.name_ar && <span className="mt-1 block text-xs text-red-700">{errors.name_ar}</span>}</Field>}
          {editorMode !== 'live' && <Field label="تاريخ السريان" required>
            <Input data-testid={TESTIDS.a14.validFrom} type="date" value={validFrom} onChange={(event) => setValidFrom(event.target.value)} />
            {errors.valid_from && <span className="mt-1 block text-xs text-red-700">{errors.valid_from}</span>}
          </Field>}
        </div>

        {saveError && <Callout tone="red" title="تعذّر حفظ إصدار السلسلة" icon={<AlertTriangle className="w-4 h-4" />}>
          {saveError.messageAr || 'راجع الحقول المطلوبة.'}
        </Callout>}
        {previewQuery.data?.warnings.includes('single_person_chain') && <Callout tone="amber" title="تنبيه: شخص واحد مؤهل للمسار كله">قد يُحتسب اعتماد الشخص نفسه لأكثر من محطة متتابعة.</Callout>}
        {previewQuery.isError && <Callout tone="amber" title="تعذّر فحص أهلية المسار">{previewQuery.error.messageAr || 'تعذّر الاتصال بالخادم'}</Callout>}

        <ol className="mt-3 space-y-3" data-testid={TESTIDS.a14.stations}>
          {stations.map((station, index) => {
            const kind = station.station_kind as StationKind
            const fixedInFork = editorMode === 'fork' && Boolean(station.existingStationId)
            const eligibleRoles = kind === 'client_rep' ? externalRoles : internalRoles
            const roleName = eligibleRoles.find((role) => role.value === station.role_id)?.label ?? 'اختر الدور'
            const escalationOptions = [{ value: '', label: 'بلا تصعيد' }, ...internalRoles]
            return (
              <li key={`${index}-${station.sequence}`} data-testid={TESTIDS.a14.station} data-row-key={String(index + 1)} className="rounded border border-slate-200 bg-slate-50 p-3">
                <div className="mb-2 flex items-center justify-between gap-2">
                  <strong>المحطة {new Intl.NumberFormat('ar-JO').format(index + 1)}</strong>
                  {editorMode !== 'live' && <div className="flex gap-1">
                    <Button data-testid={TESTIDS.a14.moveUp} className="px-2 py-1" variant="ghost" title="تحريك لأعلى" disabled={index <= 1} onClick={() => moveStation(index, -1)}><ArrowUp className="h-4 w-4" /></Button>
                    <Button data-testid={TESTIDS.a14.moveDown} className="px-2 py-1" variant="ghost" title="تحريك لأسفل" disabled={index === 0 || index >= stations.length - 1} onClick={() => moveStation(index, 1)}><ArrowDown className="h-4 w-4" /></Button>
                    <Button data-testid={TESTIDS.a14.remove} className="px-2 py-1" variant="ghost" title="حذف المحطة" disabled={index === 0 || stations.length <= 2} onClick={() => setStations((current) => current.filter((_, itemIndex) => itemIndex !== index).map((item, sequence) => ({ ...item, sequence: sequence + 1 })))}><X className="h-4 w-4" /></Button>
                  </div>}
                </div>
                <div className="grid grid-cols-1 md:grid-cols-2 xl:grid-cols-3 gap-3">
                  {editorMode !== 'live' && <Field label="نوع المحطة">
                    <Select data-testid={TESTIDS.a14.kind} value={station.station_kind} disabled={index === 0 || fixedInFork} onChange={(event) => {
                      const nextKind = event.target.value as StationKind
                      updateStation(index, { station_kind: nextKind, role_id: '' })
                    }}>
                      {index === 0 && <option value="preparer">المُعِدّ</option>}
                      <option value="supervisor">مشرف</option>
                      <option value="custom">محطة مخصّصة</option>
                      <option value="hr">الموارد البشرية</option>
                      <option value="payroll_intake">استلام الرواتب</option>
                      <option value="client_rep">ممثل العميل</option>
                    </Select>
                    {errors[`stations.${index}.station_kind`] && <span className="mt-1 block text-xs text-red-700">{errors[`stations.${index}.station_kind`]}</span>}
                  </Field>}
                  <Field label="الدور">
                    <SearchSelect data-testid={TESTIDS.a14.role} aria-label={`دور المحطة ${index + 1}`} value={station.role_id} options={eligibleRoles} onChange={(value) => updateStation(index, { role_id: value })} emptyLabel="اختر الدور" clearable={false} disabled={fixedInFork} />
                    {errors[`stations.${index}.role_id`] && <span className="mt-1 block text-xs text-red-700">{errors[`stations.${index}.role_id`]}</span>}
                    <span className="sr-only">{roleName}</span>
                  </Field>
                  {editorMode !== 'live' && <Field label="المرور بالمحطة">
                    <Select data-testid={TESTIDS.a14.required} value={station.required ? 'required' : 'skippable'} disabled={index === 0 || index === stations.length - 1} onChange={(event) => updateStation(index, { required: event.target.value === 'required' })}>
                      <option value="required">مطلوبة</option><option value="skippable">يمكن تخطيها</option>
                    </Select>
                    {errors[`stations.${index}.required`] && <span className="mt-1 block text-xs text-red-700">{errors[`stations.${index}.required`]}</span>}
                  </Field>}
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
                {editorMode === 'live' && <Button data-testid={TESTIDS.a14.saveStation} variant="primary" icon={<Save className="h-4 w-4" />} disabled={!canUpdate || saving || !station.role_id} onClick={() => saveLiveStation(index)}>حفظ</Button>}
                {index < stations.length - 1 && <p data-testid={TESTIDS.a14.preview} className="mt-2 text-xs text-blue-800">من {roleName}: {routeDestinations(stations, index).map((candidate) => eligibleRoles.find((role) => role.value === candidate.role_id)?.label ?? roleOptions.find((role) => role.id === candidate.role_id)?.name_ar ?? 'دور المحطة').join(' · ') || 'لا توجد محطة تالية'}</p>}
              </li>
            )
          })}
        </ol>
        {errors.stations && <p className="text-sm text-red-700">{errors.stations}</p>}
        {errors.scope_ref && <p className="text-sm text-red-700">{errors.scope_ref}</p>}
        {editorMode !== 'live' && canUpdate && <Button data-testid={TESTIDS.a14.add} variant="secondary" icon={<Plus className="h-4 w-4" />} onClick={addStation}>إضافة محطة</Button>}
      </Modal>
    </Page>
  )
}
