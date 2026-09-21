import { useEffect, useState } from 'react'
import { useSearchParams } from 'react-router-dom'
import { CalendarOff, Plus, Save, FileText, Search, X, CheckCircle2, Info, AlertTriangle } from 'lucide-react'
import { Page, Control, EmptyState } from '../../ui/Page'
import { Card, Callout } from '../../ui/Card'
import { DataTable, RowCount, type Col } from '../../ui/DataTable'
import { Pager } from '../../ui/Pager'
import { Num, Code } from '../../ui/Num'
import { Badge, RefTag } from '../../ui/Badge'
import { Button, IconButton } from '../../ui/Button'
import { Field, Input, Select, Checkbox, Stat } from '../../ui/Field'
import { Modal } from '../../ui/Modal'
import { useCreateLeaveType, useLeaveType, useLeaveTypes, useUpdateLeaveType } from '../../api/leave'
import type {
  LeaveAccrualRule,
  LeaveAccrualWindow,
  LeaveContiguityError,
  LeaveTierRow,
  LeaveTypeResponse,
  LeaveTypeRow,
} from '../../api/leave'
import { usePage } from '../../api/query-plumbing'
import type { ScreenDef } from '../../nav/screens'

// ── condition_kind is <extensible> on the wire; this is the editor's affordance,
//    and an unrecognised served value is rendered with an explicit label. ──

const KNOWN_CONDITIONS: { value: string; label: string }[] = [
  { value: 'none', label: 'بلا شرط' },
  { value: 'hospitalised', label: 'دخول مستشفى' },
  { value: 'medical_committee', label: 'قرار لجنة طبية' },
]

const CONDITION_LABEL: Record<string, string> = Object.fromEntries(
  KNOWN_CONDITIONS.map((c) => [c.value, c.label]),
)

const ACCRUAL_LABEL: Record<LeaveAccrualRule, string> = {
  monthly_pro_rata: 'شهري',
  annual_grant: 'سنوي',
  none: 'منحة مباشرة',
}

const ACCRUAL_TONE: Record<LeaveAccrualRule, 'blue' | 'purple' | 'slate'> = {
  monthly_pro_rata: 'blue',
  annual_grant: 'purple',
  none: 'slate',
}

const WINDOW_LABEL: Record<LeaveAccrualWindow, string> = {
  per_contract_year: 'سنة العقد',
  per_request: 'لكل طلب',
  lifetime: 'مدى الخدمة',
}

/** The editor's working row — `pay_percentage` stays the STRING the wire uses (INV-5). */
type TierDraft = {
  sequence: number
  fromDay: number
  toDay: number | null
  pct: string
  conditionKind: string
  evidenceRequired: boolean
}

function toDraft(tier: LeaveTierRow): TierDraft {
  return {
    sequence: tier.sequence,
    fromDay: tier.from_day,
    toDay: tier.to_day,
    pct: tier.pay_percentage,
    conditionKind: tier.condition_kind,
    evidenceRequired: tier.condition_evidence_required,
  }
}

/**
 * PD-178: a 422's `details.errors[]` / `details.fields[]` are rendered INLINE by
 * field. The contiguity refusal is one finding per `condition_kind`; the screen
 * never swallows it into a generic top line.
 */
function contiguityErrors(details: Record<string, unknown> | undefined): LeaveContiguityError[] {
  const raw = details?.['errors']
  if (!Array.isArray(raw)) return []
  return raw.flatMap((entry): LeaveContiguityError[] => {
    if (typeof entry !== 'object' || entry === null) return []
    const e = entry as Record<string, unknown>
    if (typeof e['condition_kind'] !== 'string' || typeof e['message_ar'] !== 'string') return []
    return [
      {
        condition_kind: e['condition_kind'],
        gap_from_day: typeof e['gap_from_day'] === 'number' ? e['gap_from_day'] : null,
        gap_to_day: typeof e['gap_to_day'] === 'number' ? e['gap_to_day'] : null,
        message_ar: e['message_ar'],
        message_en: typeof e['message_en'] === 'string' ? e['message_en'] : '',
      },
    ]
  })
}

/** The inline contiguity findings the last PUT returned (422) or answered (200 completeness). */
function inlineFindings(
  error: { details?: Record<string, unknown> } | undefined,
  response: LeaveTypeResponse | undefined,
): LeaveContiguityError[] {
  const fromError = contiguityErrors(error?.details)
  if (fromError.length > 0) return fromError
  return response?.contiguity_errors ?? []
}

function expiryText(t: LeaveTypeRow): React.ReactNode {
  if (t.expires_with_contract_year)
    return 'لا يُرحَّل — يسقط الرصيد غير المستخدم بانتهاء سنة العقد بنص القانون (خلافًا لملفات المصدر التي رحّلت رصيدًا افتتاحياً سنوياً خطأً)'
  if (t.direct_grant) return 'لا مفهوم للترحيل — تُمنح دفعة مباشرة عند تحقق الشرط أو الواقعة'
  if (t.carries_over)
    return 'يُرحَّل الرصيد غير المستخدم للسنة التالية، وينتهي الرصيد المُرحَّل خلال 12 شهراً من تاريخ الترحيل'
  return 'لا يُرحَّل — يسقط الرصيد غير المستخدم في نهاية السنة'
}

type CreateDraft = {
  code: string
  name: string
  annualEntitlement: string
  accrualRule: LeaveAccrualRule
  windowKind: LeaveAccrualWindow
  carriesOver: boolean
  expiresWithContractYear: boolean
  balanceCap: string
  requiresDocument: boolean
  directGrant: boolean
  countsTowardRest: boolean
}

const EMPTY_DRAFT: CreateDraft = {
  code: '',
  name: '',
  annualEntitlement: '14.00',
  accrualRule: 'monthly_pro_rata',
  windowKind: 'per_contract_year',
  carriesOver: true,
  expiresWithContractYear: false,
  balanceCap: '45.00',
  requiresDocument: false,
  directGrant: false,
  countsTowardRest: true,
}

export default function Screen({ screen }: { screen: ScreenDef }) {
  const [searchParams, setSearchParams] = useSearchParams()
  const pageSearch = searchParams.get('q') ?? ''
  const { page, limit, setPage, resetPage } = usePage()
  const typesQuery = useLeaveTypes()
  const [query, setQuery] = useState(pageSearch)
  const [selectedId, setSelectedId] = useState<string | null>(null)

  const rows = typesQuery.data?.rows ?? []
  const total = typesQuery.data?.total_row_count ?? 0
  const current = rows.find((t) => t.id === selectedId) ?? rows[0] ?? null
  const currentId = current?.id ?? null

  const detailQuery = useLeaveType(currentId)
  const update = useUpdateLeaveType()
  const create = useCreateLeaveType()

  const [tiers, setTiers] = useState<TierDraft[]>([])
  const [windowKind, setWindowKind] = useState<LeaveAccrualWindow>('per_contract_year')
  const [modalOpen, setModalOpen] = useState(false)
  const [draft, setDraft] = useState<CreateDraft>(EMPTY_DRAFT)

  // The server's ladder is the source of truth: a successful save refetches this and
  // the editor is reset from the answer, never patched locally.
  useEffect(() => {
    const data = detailQuery.data
    if (!data) return
    setTiers(data.tiers.map(toDraft))
    setWindowKind(data.window_kind)
  }, [detailQuery.data])

  const error = update.error ?? undefined
  const findings = inlineFindings(error, update.data)
  const saved = update.isSuccess && update.data?.leave_type.id === currentId

  function updateTierField(sequence: number, patch: Partial<TierDraft>) {
    setTiers((prev) => prev.map((r) => (r.sequence === sequence ? { ...r, ...patch } : r)))
  }

  function addTierRow() {
    setTiers((prev) => {
      const last = prev[prev.length - 1]
      const nextFrom = last?.toDay ? last.toDay + 1 : 1
      return [
        ...prev,
        {
          sequence: (last?.sequence ?? 0) + 1,
          fromDay: nextFrom,
          toDay: nextFrom + 13,
          pct: '100.00',
          conditionKind: 'none',
          evidenceRequired: true,
        },
      ]
    })
  }

  function removeTierRow(sequence: number) {
    setTiers((prev) => prev.filter((r) => r.sequence !== sequence))
  }

  /** PUT carries the full ladder and the accrual window (`updateLeaveTypeSchema`). */
  function saveTiers() {
    if (!current) return
    update.mutate({
      id: current.id,
      body: {
        name_ar: current.name_ar,
        annual_entitlement_days: current.annual_entitlement_days,
        accrual_rule: current.accrual_rule,
        carries_over: current.carries_over,
        expires_with_contract_year: current.expires_with_contract_year,
        balance_cap_days: current.balance_cap_days,
        requires_document: current.requires_document,
        direct_grant: current.direct_grant,
        counts_toward_rest_week: current.counts_toward_rest_week,
        window_kind: windowKind,
        tiers: tiers.map((r) => ({
          sequence: r.sequence,
          from_day: r.fromDay,
          to_day: r.toDay,
          pay_percentage: r.pct,
          condition_kind: r.conditionKind,
          condition_evidence_required: r.evidenceRequired,
        })),
      },
    })
  }

  function submitNewType() {
    if (!draft.name.trim() || !draft.code.trim()) return
    create.mutate(
      {
        code: draft.code.trim().toUpperCase(),
        name_ar: draft.name.trim(),
        annual_entitlement_days: draft.annualEntitlement.trim() || '0',
        accrual_rule: draft.accrualRule,
        carries_over: draft.carriesOver,
        expires_with_contract_year: draft.expiresWithContractYear,
        balance_cap_days: draft.balanceCap.trim() ? draft.balanceCap.trim() : null,
        requires_document: draft.requiresDocument,
        direct_grant: draft.directGrant,
        counts_toward_rest_week: draft.countsTowardRest,
        window_kind: draft.windowKind,
        tiers: [],
      },
      {
        onSuccess: (response) => {
          setSelectedId(response.leave_type.id)
          setModalOpen(false)
          setDraft(EMPTY_DRAFT)
        },
      },
    )
  }

  const cols: Col<LeaveTypeRow>[] = [
    { key: 'code', header: 'الكود', width: '72px', render: (t) => <Code>{t.code}</Code> },
    { key: 'name', header: 'النوع', render: (t) => <span className="font-bold text-slate-800">{t.name_ar}</span> },
    {
      key: 'accrual',
      header: 'التراكم',
      render: (t) => <Badge tone={ACCRUAL_TONE[t.accrual_rule]}>{ACCRUAL_LABEL[t.accrual_rule]}</Badge>,
    },
    {
      key: 'annualDays',
      header: 'الاستحقاق',
      numeric: true,
      render: (t) => <Num value={t.annual_entitlement_days} suffix=" يوم" bold />,
    },
    {
      key: 'doc',
      header: 'مستند',
      render: (t) => (t.requires_document ? <Badge tone="amber">مطلوب</Badge> : <Badge tone="slate">غير مطلوب</Badge>),
    },
  ]

  return (
    <Page
      screen={screen}
      icon={<CalendarOff className="w-4 h-4" />}
      scroll={false}
      actions={
        <>
          {saved && (
            <span className="text-emerald-600 text-xs font-bold flex items-center gap-1">
              <CheckCircle2 className="w-4 h-4" />تم حفظ الجدول — اكتمل التحقق من leave_policy
            </span>
          )}
          <Button variant="primary" icon={<Plus className="w-3.5 h-3.5" />} onClick={() => setModalOpen(true)}>
            نوع إجازة جديد
          </Button>
        </>
      }
      toolbar={
        <Control label={<Search className="w-3 h-3" />}>
          <input
            value={query}
            onChange={(e) => {
              const value = e.target.value
              setQuery(value)
              resetPage()
              setSearchParams((previous) => {
                const next = new URLSearchParams(previous)
                if (value.trim()) next.set('q', value)
                else next.delete('q')
                return next
              })
            }}
            placeholder="ابحث بالاسم أو الكود…"
            className="bg-transparent text-xs focus:outline-none w-48 text-slate-800"
          />
        </Control>
      }
    >
      <div className="flex-1 flex gap-3 min-h-0">
        <Card
          title="أنواع الإجازات"
          refId="FR-PAY-15"
          className="w-72 shrink-0 flex flex-col min-h-0"
          dense
          bodyClass="flex-1 min-h-0 flex flex-col"
          footer={
            <div className="flex items-center justify-between gap-2">
              <RowCount n={total} label="نوع إجازة" />
              <Pager page={page} limit={limit} totalRowCount={total} onPage={setPage} />
            </div>
          }
        >
          {typesQuery.isError && (
            <div className="p-2">
              <Callout tone="red" title="تعذّر جلب أنواع الإجازات">
                {typesQuery.error.messageAr || typesQuery.error.messageEn}
              </Callout>
            </div>
          )}
          <DataTable
            cols={cols}
            rows={rows}
            rowKey={(t) => t.id}
            onRowClick={(t) => setSelectedId(t.id)}
            selectedKey={currentId ?? undefined}
            className="flex-1 min-h-0"
          />
        </Card>

        <div className="flex-1 min-h-0 overflow-y-auto flex flex-col gap-3">
          {!current ? (
            <Card className="flex-1">
              <EmptyState
                icon={<CalendarOff className="w-5 h-5" />}
                title={typesQuery.isLoading ? 'جارٍ التحميل…' : 'لا توجد أنواع إجازات'}
                hint="حين يُسجَّل نوع إجازة على الخادم يظهر هنا لتحرير جدول شرائحه ونافذة استحقاقه."
              />
            </Card>
          ) : (
            <>
              <Card
                title={
                  <span className="flex items-center gap-2">
                    {current.name_ar}
                    <RefTag>{current.code}</RefTag>
                  </span>
                }
                refId="FR-PAY-15"
              >
                <div className="grid grid-cols-2 md:grid-cols-4 gap-3">
                  <Stat label="الاستحقاق السنوي" value={<Num value={current.annual_entitlement_days} suffix=" يوم" bold />} />
                  <Stat label="طريقة التراكم" value={<Badge tone={ACCRUAL_TONE[current.accrual_rule]}>{ACCRUAL_LABEL[current.accrual_rule]}</Badge>} />
                  <Stat
                    label="السقف"
                    value={
                      current.balance_cap_days != null ? (
                        <Num value={current.balance_cap_days} suffix=" يوم" />
                      ) : (
                        'بلا سقف'
                      )
                    }
                  />
                  <Stat
                    label="التوثيق"
                    value={
                      current.requires_document ? <Badge tone="amber">مستند مطلوب</Badge> : <Badge tone="slate">بلا مستند</Badge>
                    }
                  />
                  <Stat
                    label="ضمن أيام الراحة"
                    value={
                      current.counts_toward_rest_week ? <Badge tone="emerald">يُحتسب</Badge> : <Badge tone="red">لا يُحتسب</Badge>
                    }
                  />
                  <Stat
                    label="منح مباشر"
                    value={current.direct_grant ? <Badge tone="purple">بلا استحقاق تراكمي</Badge> : <Badge tone="slate">تراكمية</Badge>}
                  />
                  <Stat
                    label="ينتهي مع سنة العقد"
                    value={
                      current.expires_with_contract_year ? <Badge tone="red">ينتهي</Badge> : <Badge tone="emerald">لا ينتهي</Badge>
                    }
                  />
                  <Stat label="نافذة الاستحقاق" value={<Badge tone="cyan">{WINDOW_LABEL[windowKind]}</Badge>} />
                </div>
                <div className="mt-3 flex items-start gap-1.5 text-[11px] text-slate-600 bg-slate-50 border border-slate-200 rounded p-2">
                  <Info className="w-3.5 h-3.5 shrink-0 mt-0.5 text-slate-400" />
                  <span>
                    <span className="font-bold text-slate-700">الترحيل والانتهاء: </span>
                    {expiryText(current)}
                  </span>
                </div>
              </Card>

              <Card
                title="جدول الشرائح"
                icon={<FileText className="w-3.5 h-3.5" />}
                refId="leave_policy"
                actions={
                  <>
                    <Button variant="ghost" icon={<Plus className="w-3.5 h-3.5" />} onClick={addTierRow}>
                      إضافة شريحة
                    </Button>
                    <Button variant="primary" icon={<Save className="w-3.5 h-3.5" />} onClick={saveTiers} disabled={update.isPending}>
                      حفظ الجدول
                    </Button>
                  </>
                }
              >
                <div className="mb-2 flex flex-wrap items-end gap-2">
                  <Field label="نافذة الاستحقاق" className="w-48">
                    <Select value={windowKind} onChange={(e) => setWindowKind(e.target.value as LeaveAccrualWindow)}>
                      <option value="per_contract_year">سنة العقد</option>
                      <option value="per_request">لكل طلب</option>
                      <option value="lifetime">مدى الخدمة</option>
                    </Select>
                  </Field>
                  {update.isPending && <span className="text-[11px] text-slate-500">جارٍ الحفظ…</span>}
                </div>

                {tiers.length === 0 ? (
                  <div className="text-center py-8 text-slate-400">
                    <FileText className="w-6 h-6 mx-auto mb-2" />
                    <div className="text-xs font-bold text-slate-500">بلا جدول شرائح</div>
                    <div className="text-[11px] mt-1">
                      هذا النوع يُصرف بنسبة موحدة <Num value={100} kind="int" suffix="%" /> دون تدرّج بالأيام أو شروط.
                    </div>
                  </div>
                ) : (
                  <div className="overflow-x-auto">
                    <table className="w-full text-xs border-collapse">
                      <thead>
                        <tr className="bg-slate-50 text-[10px] text-slate-600 border-b border-slate-200">
                          <th className="p-2 text-right font-semibold">تسلسل</th>
                          <th className="p-2 text-right font-semibold">من يوم</th>
                          <th className="p-2 text-right font-semibold">إلى يوم</th>
                          <th className="p-2 text-right font-semibold">النسبة</th>
                          <th className="p-2 text-right font-semibold">الشرط</th>
                          <th className="p-2 text-right font-semibold">المستند المساند</th>
                          <th className="p-2 w-8" />
                        </tr>
                      </thead>
                      <tbody>
                        {tiers.map((r) => {
                          const conditions = KNOWN_CONDITIONS.some((c) => c.value === r.conditionKind)
                            ? KNOWN_CONDITIONS
                            : [{ value: r.conditionKind, label: r.conditionKind }, ...KNOWN_CONDITIONS]
                          return (
                            <tr key={r.sequence} className="border-b border-slate-100 hover:bg-slate-50/60">
                              <td className="p-2 num font-bold text-slate-500">{r.sequence}</td>
                              <td className="p-2">
                                <Input
                                  numeric
                                  type="number"
                                  value={r.fromDay}
                                  onChange={(e) => updateTierField(r.sequence, { fromDay: Number(e.target.value) })}
                                  className="w-16"
                                />
                              </td>
                              <td className="p-2">
                                <Input
                                  numeric
                                  type="number"
                                  value={r.toDay ?? ''}
                                  placeholder="مفتوح"
                                  onChange={(e) =>
                                    updateTierField(r.sequence, { toDay: e.target.value ? Number(e.target.value) : null })
                                  }
                                  className="w-16"
                                />
                              </td>
                              <td className="p-2">
                                <div className="flex items-center gap-1">
                                  <Input
                                    numeric
                                    type="number"
                                    value={r.pct}
                                    onChange={(e) => updateTierField(r.sequence, { pct: e.target.value })}
                                    className="w-20"
                                  />
                                  <span className="text-[10px] text-slate-400">%</span>
                                </div>
                              </td>
                              <td className="p-2">
                                <Select
                                  value={r.conditionKind}
                                  onChange={(e) => updateTierField(r.sequence, { conditionKind: e.target.value })}
                                  className="text-[11px] w-36"
                                >
                                  {conditions.map((c) => (
                                    <option key={c.value} value={c.value}>
                                      {c.label}
                                    </option>
                                  ))}
                                </Select>
                                {r.conditionKind !== 'none' && (
                                  <Badge tone="purple" className="mt-1">
                                    {CONDITION_LABEL[r.conditionKind] ?? '—'}
                                  </Badge>
                                )}
                              </td>
                              <td className="p-2">
                                <Checkbox
                                  checked={r.evidenceRequired}
                                  onChange={(e) => updateTierField(r.sequence, { evidenceRequired: e.target.checked })}
                                  label="مستند مطلوب"
                                />
                              </td>
                              <td className="p-2">
                                <IconButton icon={<X className="w-3.5 h-3.5" />} onClick={() => removeTierRow(r.sequence)} />
                              </td>
                            </tr>
                          )
                        })}
                      </tbody>
                    </table>
                  </div>
                )}

                {findings.length > 0 && (
                  <div className="mt-3 space-y-1">
                    {findings.map((finding, i) => (
                      <div
                        key={`${finding.condition_kind}-${i}`}
                        className="flex items-start gap-1.5 text-[11px] text-red-700 bg-red-50 border border-red-300 rounded p-2"
                      >
                        <AlertTriangle className="w-3.5 h-3.5 shrink-0 mt-0.5" />
                        <span>
                          <span className="font-bold">{finding.message_ar}</span>
                          <span className="num block text-[10px] text-red-600 mt-0.5">
                            {CONDITION_LABEL[finding.condition_kind] ?? '—'} · {finding.gap_from_day ?? '—'}–{finding.gap_to_day ?? '—'}
                          </span>
                        </span>
                      </div>
                    ))}
                  </div>
                )}

                {error && findings.length === 0 && (
                  <Callout tone="red" className="mt-3" title="تعذّر الحفظ">
                    {error.messageAr || error.messageEn}
                  </Callout>
                )}

                {saved && findings.length === 0 && (
                  <Callout tone="emerald" className="mt-3" title="تم حفظ الجدول — اكتمل التحقق من leave_policy">
                    الشرائح متصلة داخل كل <Code>condition_kind</Code> وتغطي المدى كاملاً؛ حُفظت النافذة{' '}
                    <Code>{WINDOW_LABEL[windowKind]}</Code>.
                  </Callout>
                )}

                <Callout tone="amber" className="mt-3" title="التبويب داخل كل شرط لا عبر الجدول كله">
                  الشريحتان <span className="num">2</span> و<span className="num">3</span> لنوع «إجازة مرضية» تغطيان نفس مدى الأيام (
                  <span className="num">15–28</span>) بشرطين متعارضين، لا بمدى زمني متتابع. التحقق من التتابع (contiguity) يُجرى داخل كل{' '}
                  <span className="num">condition_kind</span> على حدة، وليس عبر الجدول ككل — وإلا فإن موظفًا بلا دخول مستشفى وبلا قرار لجنة
                  يُصرف له كامل الراتب حتى اليوم <span className="num">28</span> بالخطأ.
                </Callout>
              </Card>
            </>
          )}
        </div>
      </div>

      <Modal
        open={modalOpen}
        onClose={() => setModalOpen(false)}
        title="نوع إجازة جديد"
        icon={<Plus className="w-4 h-4" />}
        refId="FR-PAY-15"
        footer={
          <>
            <Button variant="secondary" onClick={() => setModalOpen(false)}>
              إلغاء
            </Button>
            <Button
              variant="primary"
              icon={<Save className="w-3.5 h-3.5" />}
              disabled={!draft.name.trim() || !draft.code.trim() || create.isPending}
              onClick={submitNewType}
            >
              حفظ
            </Button>
          </>
        }
      >
        <div className="grid grid-cols-2 gap-3">
          <Field label="الكود" required>
            <Input
              value={draft.code}
              onChange={(e) => setDraft((d) => ({ ...d, code: e.target.value }))}
              placeholder="SPORT"
              className="num"
            />
          </Field>
          <Field label="اسم النوع" required>
            <Input
              value={draft.name}
              onChange={(e) => setDraft((d) => ({ ...d, name: e.target.value }))}
              placeholder="مثال: إجازة تفرغ رياضي"
            />
          </Field>
          <Field label="الاستحقاق السنوي (يوم)">
            <Input
              numeric
              value={draft.annualEntitlement}
              onChange={(e) => setDraft((d) => ({ ...d, annualEntitlement: e.target.value }))}
            />
          </Field>
          <Field label="طريقة التراكم">
            <Select
              value={draft.accrualRule}
              onChange={(e) => setDraft((d) => ({ ...d, accrualRule: e.target.value as LeaveAccrualRule }))}
            >
              <option value="monthly_pro_rata">شهري</option>
              <option value="annual_grant">سنوي</option>
              <option value="none">منحة مباشرة</option>
            </Select>
          </Field>
          <Field label="نافذة الاستحقاق">
            <Select
              value={draft.windowKind}
              onChange={(e) => setDraft((d) => ({ ...d, windowKind: e.target.value as LeaveAccrualWindow }))}
            >
              <option value="per_contract_year">سنة العقد</option>
              <option value="per_request">لكل طلب</option>
              <option value="lifetime">مدى الخدمة</option>
            </Select>
          </Field>
          <Field label="سقف الرصيد (يوم)" hint="اتركه فارغاً = بلا سقف">
            <Input
              numeric
              value={draft.balanceCap}
              onChange={(e) => setDraft((d) => ({ ...d, balanceCap: e.target.value }))}
              placeholder="بلا سقف"
            />
          </Field>
        </div>
        <div className="flex flex-wrap gap-4 pt-1">
          <Checkbox
            label="يُرحَّل الرصيد غير المستخدم"
            checked={draft.carriesOver}
            onChange={(e) => setDraft((d) => ({ ...d, carriesOver: e.target.checked }))}
          />
          <Checkbox
            label="ينتهي مع سنة العقد"
            checked={draft.expiresWithContractYear}
            onChange={(e) => setDraft((d) => ({ ...d, expiresWithContractYear: e.target.checked }))}
          />
          <Checkbox
            label="يتطلب مستند مساند"
            checked={draft.requiresDocument}
            onChange={(e) => setDraft((d) => ({ ...d, requiresDocument: e.target.checked }))}
          />
          <Checkbox
            label="يُحتسب ضمن أيام الراحة"
            checked={draft.countsTowardRest}
            onChange={(e) => setDraft((d) => ({ ...d, countsTowardRest: e.target.checked }))}
          />
          <Checkbox
            label="منح مباشر"
            checked={draft.directGrant}
            onChange={(e) => setDraft((d) => ({ ...d, directGrant: e.target.checked }))}
          />
        </div>
        {create.isError && (
          <Callout tone="red" className="mt-2" title="تعذّر إنشاء النوع">
            {create.error.messageAr || create.error.messageEn}
          </Callout>
        )}
      </Modal>
    </Page>
  )
}
