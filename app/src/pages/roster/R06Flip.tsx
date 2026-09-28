import { useMemo, useState } from 'react'
import { Link } from 'react-router-dom'
import {
  useQuery, type UseQueryResult,
} from '@tanstack/react-query'
import {
  Repeat, Building2, Users, User, CalendarClock, RefreshCw, AlertTriangle,
  CheckCircle2, ArrowRight, History, Info,
} from 'lucide-react'
import { FLIP_REOPEN_SOURCE_LABEL_AR, FLIP_SCOPE_KIND_LABEL_AR } from '@tajwal/contracts'
import { Page } from '../../ui/Page'
import { Card, Callout } from '../../ui/Card'
import { DataTable, type Col, RowCount } from '../../ui/DataTable'
import { Pager } from '../../ui/Pager'
import { Num, Code } from '../../ui/Num'
import { Badge, RefTag } from '../../ui/Badge'
import { Button } from '../../ui/Button'
import { Field, Select, Textarea, Stat } from '../../ui/Field'
import { Segmented } from '../../ui/Tabs'
import { Name } from '../../ui/Name'
import { fmtDate, dayOfWeekAr, MONTHS_AR } from '../../lib/format'
import { messageOf } from '../../lib/api-errors'
import { todayIso } from '../../lib/iso-date'
import { reasonGiven } from '../../lib/reason-text'
import { api, type ApiError } from '../../api/client'
import { OPTION_PAGE, qs, useAmbientClient, usePage } from '../../api/query-plumbing'
import {
  useFlips, usePreviewFlip, useConfirmFlip, usePatterns, TRANSITION_DAY_RULES,
  type FlipScopeKind, type FlipPreviewInput, type FlipEventRow,
  type TransitionDayRule, type ListResponse,
} from '../../api/rostering'
import { useSites, useDepartments } from '../../api/org'
import { usePatternNames } from '../../api/name-resolvers'
import { STATION_KIND_AR } from '../../api/workflow'
import { usePersons, type PersonListRow, type EmploymentContractRow } from '../../api/identity'
import type { ScreenDef } from '../../nav/screens'

/**
 * R-6 «قلب الروستر — تغيير دائم للنمط» — wired to `POST /api/flips?preview=true`,
 * `POST /api/flips` and `GET /api/flips` (spec §2.3, §4, §5; gate.md §3.6).
 *
 * One idea: a flip is PREVIEWED before it is CONFIRMED, and the confirm carries the
 * preview it was based on — `{preview_id, reason}` and nothing else, so what is
 * applied is the picture the actor saw. This screen never computes المطلوب, the
 * transition day, or the pay impact itself; every number below is the server's.
 */

const RULE_LABEL_AR: Record<TransitionDayRule, string> = {
  split_at_handover: 'تقسيم عند لحظة التسليم',
  double_shift: 'شفت مزدوج',
  enforced_rest: 'راحة إجبارية',
}

// ── the page-local hook `rostering.ts`/`org.ts`/`identity.ts` do not carry ─────
//
// `GET /sites/{site}/departments/{department}/contracts` is landed
// (`SiteContractController.forDepartment`, `api/src/kernel/identity/contract.controller.ts`)
// but no hook in this app exposes it — not in `rostering.ts` (which this brief may not
// edit), not in `org.ts`, not in `identity.ts`. Page-local, following
// `A11SiteProfiles.tsx`'s own precedent for a route too small to warrant a shared module,
// and keeping `rules.ts`'s provider-less-render contract (`render.test.tsx` mounts every
// screen with no `<QueryClientProvider>`) via `useAmbientClient` from
// `../../api/query-plumbing`.

function useDepartmentContracts(
  siteId: string,
  departmentId: string,
): UseQueryResult<ListResponse<EmploymentContractRow>, ApiError> {
  const { client, hasProvider } = useAmbientClient()
  const query = qs({}, OPTION_PAGE)
  return useQuery(
    {
      queryKey: ['r06', 'department-contracts', siteId, departmentId] as const,
      queryFn: () => api.get<ListResponse<EmploymentContractRow>>(`/sites/${siteId}/departments/${departmentId}/contracts${query}`),
      enabled: hasProvider && !!siteId && !!departmentId,
    },
    client,
  )
}

type ScopeType = 'site' | 'dept' | 'person'

export default function Screen({ screen }: { screen: ScreenDef }) {
  const { page, limit, setPage } = usePage()
  const [step, setStep] = useState<'setup' | 'preview'>('setup')
  const [scopeType, setScopeType] = useState<ScopeType>('person')
  const [siteId, setSiteId] = useState('')
  const [deptId, setDeptId] = useState('')
  const [contractId, setContractId] = useState('')
  const [effectiveDate, setEffectiveDate] = useState(() => todayIso())
  const [newPatternId, setNewPatternId] = useState('')
  const [rule, setRule] = useState<TransitionDayRule>('split_at_handover')
  const [reason, setReason] = useState('')

  const sitesQuery = useSites()
  const effectiveSiteId = siteId || sitesQuery.data?.rows[0]?.id || ''

  const departmentsQuery = useDepartments(effectiveSiteId || undefined)
  const effectiveDeptId = deptId || departmentsQuery.data?.rows[0]?.id || ''

  const contractsQuery = useDepartmentContracts(effectiveSiteId, effectiveDeptId)
  const contractsTruncated = (contractsQuery.data?.total_row_count ?? 0) > (contractsQuery.data?.rows.length ?? 0)
  const effectiveContractId = contractId || contractsQuery.data?.rows[0]?.id || ''

  const personsQuery = usePersons({ site: effectiveSiteId || undefined })
  const personById = useMemo(() => {
    const m = new Map<string, PersonListRow>()
    for (const p of personsQuery.data?.rows ?? []) m.set(p.id, p)
    return m
  }, [personsQuery.data])

  const contractById = useMemo(() => {
    const m = new Map<string, EmploymentContractRow>()
    for (const c of contractsQuery.data?.rows ?? []) m.set(c.id, c)
    return m
  }, [contractsQuery.data])

  const personNameById = new Map([...personById.values()].map((person) => [person.id, person.name_ar]))
  const nameOfContract = (id: string) => {
    const personId = contractById.get(id)?.person_id
    return personId ? personNameById.get(personId) ?? '—' : '—'
  }

  const scopeKind: FlipScopeKind = scopeType === 'site' ? 'site' : scopeType === 'dept' ? 'department' : 'contract'
  const scopeRef = scopeType === 'site' ? effectiveSiteId : scopeType === 'dept' ? effectiveDeptId : effectiveContractId

  // `GET /patterns` by `(site, department, period)` (BR-14) — the month the flip is effective
  // in is what the new pattern's identity is queried against. PD-503: `department` answers
  // the department's own patterns AND its site's site-wide ones. A SITE flip moves every
  // department of the site at once, so only a site-wide pattern fits all of them; the
  // server refuses any other (`new_pattern_id`, pattern_scope_mismatch).
  const period = effectiveDate.slice(0, 7)
  const patternsQuery = usePatterns({
    site: effectiveSiteId || undefined,
    department: scopeType === 'site' ? undefined : effectiveDeptId || undefined,
    period,
    page: 1,
    limit: 500,
  })
  const patternOptions = useMemo(
    () => (patternsQuery.data?.rows ?? []).filter((p) => scopeType !== 'site' || p.scope_department_id === null),
    [patternsQuery.data, scopeType],
  )
  const patternsTruncated = (patternsQuery.data?.total_row_count ?? 0) > (patternsQuery.data?.rows.length ?? 0)

  const previewMutation = usePreviewFlip()
  const confirmMutation = useConfirmFlip()
  const flipsQuery = useFlips({ page, limit })

  function buildPreviewInput(): FlipPreviewInput {
    return {
      scope_kind: scopeKind,
      scope_ref: scopeRef,
      effective_from: effectiveDate,
      new_pattern_id: newPatternId,
      transition_day_rule: rule,
      reason,
      compensation_allowance_rule_id: null,
    }
  }

  const canPreview = !!scopeRef && !!newPatternId && !!effectiveDate && reasonGiven(reason)

  function requestPreview() {
    if (!canPreview) return
    previewMutation.mutate(buildPreviewInput(), { onSuccess: () => setStep('preview') })
  }

  function repreview() {
    previewMutation.mutate(buildPreviewInput())
  }

  function doConfirm() {
    const report = previewMutation.data
    if (!report) return
    confirmMutation.mutate({ preview_id: report.preview_id, reason })
  }

  function backToSetup() {
    setStep('setup')
  }

  const report = step === 'preview' ? previewMutation.data : undefined
  const patternIds = useMemo(() => {
    const ids = new Set<string>()
    for (const flip of flipsQuery.data?.rows ?? []) {
      ids.add(flip.new_pattern_id)
      ids.add(flip.preview_report.new_pattern_id)
      for (const day of flip.preview_report.transition_days) {
        if (day.outgoing_pattern_id) ids.add(day.outgoing_pattern_id)
        ids.add(day.incoming_pattern_id)
      }
    }
    if (report) {
      ids.add(report.new_pattern_id)
      for (const day of report.transition_days) {
        if (day.outgoing_pattern_id) ids.add(day.outgoing_pattern_id)
        ids.add(day.incoming_pattern_id)
      }
    }
    return Array.from(ids)
  }, [flipsQuery.data, report])
  const patternNames = usePatternNames(patternIds)
  // The reopen source may already carry the station's display name; map only the
  // station-kind values that are part of the workflow vocabulary.
  const stationLabel = (station: string) => {
    const stationKindLabel = STATION_KIND_AR[station as keyof typeof STATION_KIND_AR]
    return stationKindLabel !== undefined ? stationKindLabel : station || '—'
  }
  const patternLabel = (name: string | null | undefined, id: string | null | undefined, code: string | null | undefined) =>
    `${name ?? (id ? patternNames.byId.get(id) : undefined) ?? '—'}${code ? ` · ${code}` : ''}`
  const flipSummary = (flip: FlipEventRow) =>
    <>
      {flip.scope_name_ar ?? FLIP_SCOPE_KIND_LABEL_AR[flip.scope_kind]} · {patternLabel(flip.new_pattern_name_ar, flip.new_pattern_id, flip.preview_report.new_pattern_code)} · {fmtDate(flip.effective_from)}{' '}
      <Code>معرّف القلب: {flip.id}</Code>
    </>

  const flipCols: Col<FlipEventRow>[] = [
    { key: 'date', header: 'ساري من', render: (f) => <Code className="font-bold">{fmtDate(f.effective_from)}</Code> },
    { key: 'scope', header: 'النطاق', render: (f) => <Badge tone="slate">{f.scope_name_ar ?? FLIP_SCOPE_KIND_LABEL_AR[f.scope_kind]}</Badge> },
    { key: 'role', header: 'اعتُمد بصفة', render: (f) => <span className="text-slate-600">{f.authorised_role_name_ar ?? '—'}</span> },
    { key: 'reason', header: 'السبب', render: (f) => <span className="text-slate-700">{f.reason}</span> },
    { key: 'id', header: 'المرجع', render: (f) => <span className="text-slate-600">{flipSummary(f)}</span> },
  ]

  return (
    <Page screen={screen} icon={<Repeat className="w-4 h-4" />} contentClass="text-sm">
      <Callout tone="slate" title="تغيير دائم للنمط" icon={<Info className="w-4 h-4" />} data-testid="r6-coverage-hint">
        قلب الروستر ينقل الموظف إلى نمط جديد من تاريخ السريان فصاعداً. إذا كان المطلوب تغطية مؤقتة — مثلاً 24 ساعة ثم راحة
        تعويضية والعودة إلى الدورة نفسها — فاستخدم{' '}
        <Link to="/roster/coverage-exceptions" data-testid="r6-coverage-link" className="font-bold underline">استثناء تغطية مؤقت</Link>.
      </Callout>
      {step === 'setup' && (
        <>
          <Card title="نطاق القلب وإعداده" icon={<Building2 className="w-4 h-4" />} refId="§5.2.2">
            <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
              <Field label="الموقع" required>
                <Select
                  value={effectiveSiteId}
                  onChange={(e) => { setSiteId(e.target.value); setDeptId(''); setContractId('') }}
                  className="min-h-[44px]"
                >
                  {(sitesQuery.data?.rows ?? []).map((s) => <option key={s.id} value={s.id}>{s.name_ar}</option>)}
                </Select>
              </Field>

              <Field label="نطاق التطبيق" required>
                <Segmented touch value={scopeType} onChange={setScopeType} options={[
                  { value: 'site', label: 'الموقع بالكامل', icon: <Building2 className="w-3.5 h-3.5" /> },
                  { value: 'dept', label: 'قسم محدد', icon: <Users className="w-3.5 h-3.5" /> },
                  { value: 'person', label: 'شخص واحد', icon: <User className="w-3.5 h-3.5" /> },
                ]} />
              </Field>

              {scopeType !== 'site' && (
                <Field label="القسم" required>
                  <Select
                    value={effectiveDeptId}
                    onChange={(e) => { setDeptId(e.target.value); setContractId('') }}
                    className="min-h-[44px]"
                  >
                    {(departmentsQuery.data?.rows ?? []).map((d) => <option key={d.id} value={d.id}>{d.name_ar}</option>)}
                  </Select>
                </Field>
              )}

              {scopeType === 'person' && (
                <Field label="الموظف" required>
                  <Select value={effectiveContractId} onChange={(e) => setContractId(e.target.value)} className="min-h-[44px]">
                    {(contractsQuery.data?.rows ?? []).map((c) => (
                      <option key={c.id} value={c.id}><Name byId={personNameById} id={c.person_id} isPending={personsQuery.isPending} /></option>
                    ))}
                  </Select>
                  {contractsTruncated && <p className="text-[10px] text-amber-700 mt-1">القائمة مقتطعة — ضيّق البحث</p>}
                </Field>
              )}

              <Field
                label="تاريخ السريان"
                required
                refId="FR-ROS-6"
                hint={`يُطبَّق قدَماً من اليوم المحدد — لا رجعية. اليوم: ${fmtDate(todayIso())}`}
                error={previewMutation.isError ? messageOf(previewMutation.error) : undefined}
              >
                <input
                  type="date"
                  value={effectiveDate}
                  onChange={(e) => setEffectiveDate(e.target.value)}
                  className="fld fld-num min-h-[44px]"
                  min={todayIso()}
                />
              </Field>

              <Field label="النمط الجديد" required>
                <Select value={newPatternId} onChange={(e) => setNewPatternId(e.target.value)} className="min-h-[44px]">
                  <option value="">— اختر نمطاً —</option>
                  {patternOptions.map((p) => (
                    <option key={p.id} value={p.id}>{p.name_ar} — {p.code}</option>
                  ))}
                </Select>
                {patternsTruncated && <p className="text-[10px] text-amber-700 mt-1">القائمة مقتطعة — ضيّق البحث</p>}
              </Field>

              <Field label="قاعدة يوم الانتقال" required refId="FR-ROS-3a" className="md:col-span-2">
                <Segmented touch value={rule} onChange={setRule} options={TRANSITION_DAY_RULES.map((r) => ({ value: r, label: RULE_LABEL_AR[r] }))} />
              </Field>

              <Field label="تفصيل السبب" required hint="إلزامي — يُحفَظ في سجل حدث القلب" className="md:col-span-2">
                <Textarea value={reason} onChange={(e) => setReason(e.target.value)} placeholder="اشرح سبب القلب بالتفصيل…" rows={2} className="min-h-[64px] text-sm" />
              </Field>
            </div>
          </Card>

          {previewMutation.isError && previewMutation.error.code !== 'BackdatedFlip' && (
            <Callout tone="red" title="تعذّرت معاينة القلب" icon={<AlertTriangle className="w-4 h-4" />}>
              {messageOf(previewMutation.error)}
            </Callout>
          )}

          <div className="flex justify-end gap-2">
            <Button variant="primary" touch icon={<ArrowRight className="w-4 h-4" />} disabled={!canPreview || previewMutation.isPending} onClick={requestPreview}>
              معاينة الأثر
            </Button>
          </div>
        </>
      )}

      {step === 'preview' && report && (
        <>
          <Callout tone="blue" title="لحظة الانتقال — س٦" icon={<CalendarClock className="w-4 h-4" />} right={<RefTag>PD-69</RefTag>}>
            <span className="text-sm">
              {dayOfWeekAr(report.effective_from)} <Code className="font-bold">{fmtDate(report.effective_from)}</Code>
              {report.cutover_moment && <> — <Code className="font-bold">{report.cutover_moment}</Code></>}
            </span>
            <div className="mt-1 text-[11px]">
              النمط الجديد <span className="font-bold">{patternLabel(report.new_pattern_name_ar, report.new_pattern_id, report.new_pattern_code)}</span> · القاعدة المطبَّقة: {RULE_LABEL_AR[report.transition_day_rule_applied]}
            </div>
          </Callout>

          <Card title="المطلوب وساعات الروستر — قبل/بعد، والأثر المالي التقديري" icon={<RefreshCw className="w-4 h-4" />} refId="PRD-INV-22" dense footer={<RowCount n={report.hours_deltas.length} label="عقد متأثر" />}>
              <div className="space-y-2 p-2">
                {report.hours_deltas.map((hd) => {
                  const pay = report.pay_impact.find((p) => p.employment_contract_id === hd.employment_contract_id)
                  const monthLabel = MONTHS_AR[Number(hd.period.slice(5, 7)) - 1] ?? hd.period
                  return (
                    <div key={hd.employment_contract_id} className="border border-slate-200 rounded p-2.5">
                      <div className="text-xs font-bold text-slate-800 mb-1.5 flex items-center gap-2">
                        {nameOfContract(hd.employment_contract_id)} <Code>{hd.employment_contract_id}</Code>
                        <span className="text-[10px] font-normal text-slate-400">— {hd.period} · {monthLabel}</span>
                      </div>
                      <div className="grid grid-cols-2 md:grid-cols-4 gap-2">
                        <Stat label="المطلوب — قبل" value={<Num value={hd.required_seconds_before / 3600} kind="hours" />} />
                        <Stat label="المطلوب — بعد" value={<Num value={hd.required_seconds_after / 3600} kind="hours" bold />} />
                        <Stat label="ساعات الروستر — قبل" value={<Num value={hd.roster_seconds_before / 3600} kind="hours" />} />
                        <Stat label="ساعات الروستر — بعد" value={<Num value={hd.roster_seconds_after / 3600} kind="hours" bold />} />
                      </div>
                      <div className="mt-2 pt-2 border-t border-slate-100">
                        {!pay || pay.status === 'not_computed' ? (
                          <div className="text-[11px] text-slate-500">
                            <Badge tone="slate">غير محتسب</Badge>{' '}
                            <span className="text-slate-400">{pay?.reason ?? ''}</span>
                          </div>
                        ) : (
                          <div className="flex items-center gap-3 text-[11px]">
                            <Badge tone="amber">تقديري</Badge>
                            <Stat label="قبل" value={<Num value={pay.amount_before ?? ''} kind="money" />} />
                            <Stat label="بعد" value={<Num value={pay.amount_after ?? ''} kind="money" />} />
                            <Stat label="الفرق" value={<Num value={pay.delta ?? ''} kind="money" bold />} />
                          </div>
                        )}
                      </div>
                    </div>
                  )
                })}
              </div>
            </Card>

            <Card title="أيام الانتقال — الشفت الخارج والداخل" icon={<CalendarClock className="w-4 h-4" />} refId="PRD-INV-3" dense footer={<RowCount n={report.transition_days.length} label="يوم انتقال" />}>
              <div className="space-y-2 p-2">
                {report.transition_days.map((td, i) => (
                  <div key={`${td.employment_contract_id}-${i}`} className="border border-slate-200 rounded p-2.5">
                    <div className="text-xs font-bold text-slate-800 mb-1.5">
                      <Name byId={personNameById} id={td.person_id} isPending={personsQuery.isPending} />
                      <span className="text-[10px] font-normal text-slate-400"> — {fmtDate(td.date)}</span>
                    </div>
                    <div className="grid grid-cols-2 md:grid-cols-5 gap-2">
                      <Stat label="النمط الخارج" value={td.outgoing_pattern_code ? <span className="text-slate-500">{patternLabel(td.outgoing_pattern_name_ar, td.outgoing_pattern_id, td.outgoing_pattern_code)}</span> : '—'} />
                      <Stat label="النمط الداخل" value={<span className="font-bold text-blue-700">{patternLabel(td.incoming_pattern_name_ar, td.incoming_pattern_id, td.incoming_pattern_code)}</span>} />
                      <Stat label="الساعات الخارجة" value={<Num value={td.outgoing_seconds / 3600} kind="hours" />} />
                      <Stat label="الساعات الداخلة" value={<Num value={td.incoming_seconds / 3600} kind="hours" />} />
                      <Stat label="إجمالي اليوم" value={<Num value={td.seconds / 3600} kind="hours" bold />} />
                    </div>
                    <div className="mt-1.5 flex items-center gap-2 flex-wrap text-[11px] text-slate-600">
                      القاعدة المطبَّقة: <Badge tone="purple">{RULE_LABEL_AR[td.rule_applied]}</Badge>
                      {td.over_16h && (
                        <Badge tone="red" dot><AlertTriangle className="w-2.5 h-2.5" />يتجاوز 16 ساعة — تنبيه لا يمنع</Badge>
                      )}
                    </div>
                  </div>
                ))}
                {report.transition_days.length === 0 && (
                  <div className="p-4 text-center text-slate-400 text-xs">لا يوم انتقال ضمن هذا القلب.</div>
                )}
              </div>
            </Card>

            <Card title="الأيام المعتمدة التي ستُعاد فتحها" icon={<History className="w-4 h-4" />} refId="§5.2.2" dense footer={<RowCount n={report.reopen_days.length} label="يوم معتمد" />}>
              {report.reopen_days.length === 0 ? (
                <div className="p-4 text-[11px] text-slate-500 leading-relaxed">
                  لا توجد أيام ستُعاد فتحها بحسب مصدر إعادة الفتح الحالي: <span className="font-bold">{FLIP_REOPEN_SOURCE_LABEL_AR[report.reopen_source as keyof typeof FLIP_REOPEN_SOURCE_LABEL_AR] ?? '—'}</span>.
                  محطات الاعتماد تُفعَّل في <b>المرحلة الثالثة</b> (مهندس القسم/مشرف الموقع) وفي <b>المرحلة السادسة</b> (اعتماد العميل) —
                  حتى ذلك الحين فقائمة فارغة من هذا المصدر تعني «لا يمكن معرفة ما سيُعاد فتحه بعد» لا «لن يُعاد فتح شيء».
                </div>
              ) : (
                <ul className="divide-y divide-slate-100">
                  {report.reopen_days.map((d, i) => (
                    <li key={`${d.employment_contract_id}-${d.date}-${i}`} className="flex items-center justify-between gap-2 px-2 py-1.5 text-[11px]">
                      <span className="font-bold text-slate-800">{nameOfContract(d.employment_contract_id)}</span>
                      <Code>{fmtDate(d.date)}</Code>
                      <Badge tone="emerald" dot>{stationLabel(d.station)}</Badge>
                      <span className="text-slate-400">مصدر: <span className="font-bold">{FLIP_REOPEN_SOURCE_LABEL_AR[report.reopen_source as keyof typeof FLIP_REOPEN_SOURCE_LABEL_AR] ?? '—'}</span></span>
                    </li>
                  ))}
                </ul>
              )}
            </Card>

          {confirmMutation.isError && (
            <Callout tone="red" title="تعذّر تأكيد القلب" icon={<AlertTriangle className="w-4 h-4" />}>
              {messageOf(confirmMutation.error)}
              {confirmMutation.error.code === 'PreviewStale' && (
                <div className="mt-2">
                  <Button variant="secondary" touch icon={<RefreshCw className="w-3.5 h-3.5" />} onClick={repreview} disabled={previewMutation.isPending}>
                    معاينة جديدة
                  </Button>
                </div>
              )}
            </Callout>
          )}

          {confirmMutation.isSuccess && (
            <Callout tone="emerald" title="تم تأكيد القلب" icon={<CheckCircle2 className="w-4 h-4" />} right={<span className="font-bold">{confirmMutation.data.scope_name_ar ?? FLIP_SCOPE_KIND_LABEL_AR[confirmMutation.data.scope_kind]} · {fmtDate(confirmMutation.data.effective_from)}</span>}>
              سُجِّل حدث القلب وأُعيد احتساب المطلوب وساعات الروستر للعقود المتأثرة.
            </Callout>
          )}

          <div className="flex justify-end gap-2">
            <Button variant="secondary" touch onClick={backToSetup}>رجوع للتعديل</Button>
            <Button variant="danger" touch icon={<CheckCircle2 className="w-4 h-4" />} disabled={confirmMutation.isPending} onClick={doConfirm}>
              تأكيد القلب
            </Button>
          </div>
        </>
      )}

      <Card
        title="آخر عمليات القلب" icon={<History className="w-4 h-4" />} refId="§4" dense
        footer={flipsQuery.data && (
          <div className="flex items-center justify-between gap-3">
            <RowCount n={flipsQuery.data.total_row_count} label="عملية" />
            <Pager page={page} limit={limit} totalRowCount={flipsQuery.data.total_row_count} onPage={setPage} />
          </div>
        )}
      >
        {flipsQuery.isError ? (
          <Callout tone="red" icon={<AlertTriangle className="w-3.5 h-3.5" />} title="تعذّر تحميل سجل القلبات">
            {messageOf(flipsQuery.error)}
          </Callout>
        ) : (
          <DataTable
            cols={flipCols} rows={[...(flipsQuery.data?.rows ?? [])]} rowKey={(f) => f.id}
            totals={flipsQuery.data?.totals}
            totalRowCount={flipsQuery.data?.total_row_count}
            footer countLabel="عملية" empty={flipsQuery.isPending ? 'جارٍ التحميل…' : 'لا توجد عمليات قلب مسجَّلة'}
          />
        )}
      </Card>
    </Page>
  )
}
