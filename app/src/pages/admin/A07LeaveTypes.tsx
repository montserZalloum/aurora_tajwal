import { useState } from 'react'
import { CalendarOff, Plus, Save, FileText, Search, X, CheckCircle2, Info } from 'lucide-react'
import { Page, Control } from '../../ui/Page'
import { Card, Callout } from '../../ui/Card'
import { DataTable, RowCount, type Col } from '../../ui/DataTable'
import { Num, Code } from '../../ui/Num'
import { Badge, RefTag } from '../../ui/Badge'
import { Button, IconButton } from '../../ui/Button'
import { Field, Input, Select, Checkbox, Stat } from '../../ui/Field'
import { Modal } from '../../ui/Modal'
import { LEAVE_TYPES, type LeaveType } from '../../data'
import type { ScreenDef } from '../../nav/screens'

// ── Screen-local fake data (A-7) ─────────────────────────────────────────────

type Condition = 'none' | 'hospitalised' | 'medical_committee'

type TierRow = {
  seq: number
  fromDay: number
  toDay: number | null
  pct: number
  condition: Condition
  evidenceRequired: boolean
  evidenceLabel?: string
}

const CONDITION_LABEL: Record<Condition, string> = {
  none: 'بلا شرط',
  hospitalised: 'دخول مستشفى',
  medical_committee: 'قرار لجنة طبية',
}

const CONDITION_TONE: Record<Condition, 'slate' | 'red' | 'amber'> = {
  none: 'slate',
  hospitalised: 'red',
  medical_committee: 'amber',
}

/** The v1.1 tier tables — sick leave carries the three statutory rows the corpus never modelled. */
const TIERS_BY_CODE: Record<string, TierRow[]> = {
  'LV-01': [
    { seq: 1, fromDay: 1, toDay: 14, pct: 100, condition: 'none', evidenceRequired: false },
  ],
  'LV-02': [
    { seq: 1, fromDay: 1, toDay: 14, pct: 100, condition: 'none', evidenceRequired: true, evidenceLabel: 'تقرير طبي من طبيب مرخّص' },
    { seq: 2, fromDay: 15, toDay: 28, pct: 100, condition: 'hospitalised', evidenceRequired: true, evidenceLabel: 'إفادة دخول مستشفى' },
    { seq: 3, fromDay: 15, toDay: 28, pct: 50, condition: 'medical_committee', evidenceRequired: true, evidenceLabel: 'قرار اللجنة الطبية' },
  ],
}

const CAP_DAYS: Record<string, number | null> = {
  'LV-01': 45, 'LV-02': 28, 'LV-03': 90, 'LV-04': 70, 'LV-05': 14, 'LV-06': 3, 'LV-07': 3,
}

function expiryText(t: LeaveType): React.ReactNode {
  if (t.code === 'LV-02') return 'لا يُرحَّل — يسقط الرصيد غير المستخدم بانتهاء سنة العقد بنص القانون (خلافًا لملفات المصدر التي رحّلت رصيدًا افتتاحيًا سنويًا خطأً)'
  if (t.accrual === 'منحة مباشرة') return 'لا مفهوم للترحيل — تُمنح دفعة مباشرة عند تحقق الشرط أو الواقعة'
  if (t.carryOver > 0) return <>يُرحَّل حتى <Num value={t.carryOver} kind="int" bold /> يومًا للسنة التالية، وينتهي الرصيد المُرحَّل خلال <Num value={12} kind="int" /> شهرًا من تاريخ الترحيل</>
  return 'لا يُرحَّل — يسقط الرصيد غير المستخدم في نهاية السنة'
}

function cloneTiers(): Record<string, TierRow[]> {
  const out: Record<string, TierRow[]> = {}
  for (const t of LEAVE_TYPES) out[t.code] = (TIERS_BY_CODE[t.code] ?? []).map((r) => ({ ...r }))
  return out
}

type Draft = {
  name: string
  annualDays: number
  accrual: LeaveType['accrual']
  carryOver: number
  requiresDoc: boolean
  countsTowardRest: boolean
  paid: boolean
}

const EMPTY_DRAFT: Draft = { name: '', annualDays: 7, accrual: 'منحة مباشرة', carryOver: 0, requiresDoc: true, countsTowardRest: true, paid: true }

export default function Screen({ screen }: { screen: ScreenDef }) {
  const [types, setTypes] = useState<LeaveType[]>(LEAVE_TYPES)
  const [query, setQuery] = useState('')
  const [selected, setSelected] = useState(types[0].code)
  const [tiers, setTiers] = useState<Record<string, TierRow[]>>(cloneTiers)
  const [toast, setToast] = useState<string | null>(null)
  const [modalOpen, setModalOpen] = useState(false)
  const [draft, setDraft] = useState<Draft>(EMPTY_DRAFT)

  const flash = (msg: string) => {
    setToast(msg)
    window.setTimeout(() => setToast(null), 2400)
  }

  const current = types.find((t) => t.code === selected) ?? types[0]
  const currentTiers = tiers[current.code] ?? []
  const filtered = types.filter((t) => t.name.includes(query) || t.code.toUpperCase().includes(query.toUpperCase()))

  function updateTierField(seq: number, patch: Partial<TierRow>) {
    setTiers((prev) => ({ ...prev, [current.code]: (prev[current.code] ?? []).map((r) => (r.seq === seq ? { ...r, ...patch } : r)) }))
  }
  function addTierRow() {
    setTiers((prev) => {
      const rows = prev[current.code] ?? []
      const last = rows[rows.length - 1]
      const nextFrom = last?.toDay ? last.toDay + 1 : 1
      const row: TierRow = { seq: (last?.seq ?? 0) + 1, fromDay: nextFrom, toDay: nextFrom + 13, pct: 100, condition: 'none', evidenceRequired: true }
      return { ...prev, [current.code]: [...rows, row] }
    })
  }
  function removeTierRow(seq: number) {
    setTiers((prev) => ({ ...prev, [current.code]: (prev[current.code] ?? []).filter((r) => r.seq !== seq) }))
  }
  function saveTiers() {
    flash('تم حفظ جدول الشرائح')
  }

  function submitNewType() {
    if (!draft.name.trim()) return
    const code = `LV-${String(types.length + 1).padStart(2, '0')}`
    const t: LeaveType = {
      code, name: draft.name.trim(), annualDays: draft.annualDays, accrual: draft.accrual,
      carryOver: draft.carryOver, requiresDoc: draft.requiresDoc, countsTowardRest: draft.countsTowardRest,
      paid: draft.paid, tiered: false,
    }
    setTypes((prev) => [...prev, t])
    setTiers((prev) => ({ ...prev, [code]: [] }))
    setSelected(code)
    setModalOpen(false)
    setDraft(EMPTY_DRAFT)
    flash('تم إضافة نوع الإجازة')
  }

  const cols: Col<LeaveType>[] = [
    { key: 'code', header: 'الكود', width: '68px', render: (t) => <Code>{t.code}</Code> },
    { key: 'name', header: 'النوع', render: (t) => <span className="font-bold text-slate-800">{t.name}</span> },
    {
      key: 'accrual', header: 'التراكم', render: (t) => (
        <Badge tone={t.accrual === 'شهري' ? 'blue' : t.accrual === 'سنوي' ? 'purple' : 'slate'}>{t.accrual}</Badge>
      ),
    },
    { key: 'annualDays', header: 'الاستحقاق', numeric: true, render: (t) => <Num value={t.annualDays} kind="int" suffix=" يوم" bold /> },
    { key: 'doc', header: 'مستند', render: (t) => (t.requiresDoc ? <Badge tone="amber">مطلوب</Badge> : <Badge tone="slate">غير مطلوب</Badge>) },
  ]

  return (
    <Page
      screen={screen}
      icon={<CalendarOff className="w-4 h-4" />}
      scroll={false}
      actions={
        <>
          {toast && (
            <span className="text-emerald-600 text-xs font-bold flex items-center gap-1">
              <CheckCircle2 className="w-4 h-4" />{toast}
            </span>
          )}
          <Button variant="primary" icon={<Plus className="w-3.5 h-3.5" />} onClick={() => setModalOpen(true)}>نوع إجازة جديد</Button>
        </>
      }
      toolbar={
        <Control label={<Search className="w-3 h-3" />}>
          <input
            value={query}
            onChange={(e) => setQuery(e.target.value)}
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
          footer={<RowCount n={filtered.length} label="نوع إجازة" />}
        >
          <DataTable
            cols={cols}
            rows={filtered}
            rowKey={(t) => t.code}
            onRowClick={(t) => setSelected(t.code)}
            selectedKey={current.code}
            className="flex-1 min-h-0"
          />
        </Card>

        <div className="flex-1 min-h-0 overflow-y-auto flex flex-col gap-3">
          <Card
            title={<span className="flex items-center gap-2">{current.name}<RefTag>{current.code}</RefTag></span>}
            refId="FR-PAY-15"
          >
            <div className="grid grid-cols-2 md:grid-cols-4 gap-3">
              <Stat label="الاستحقاق السنوي" value={<Num value={current.annualDays} kind="int" suffix=" يوم" bold />} />
              <Stat label="طريقة التراكم" value={<Badge tone={current.accrual === 'شهري' ? 'blue' : current.accrual === 'سنوي' ? 'purple' : 'slate'}>{current.accrual}</Badge>} />
              <Stat label="السقف" value={CAP_DAYS[current.code] != null ? <Num value={CAP_DAYS[current.code]!} kind="int" suffix=" يوم" /> : 'بلا سقف'} />
              <Stat label="التوثيق" value={current.requiresDoc ? <Badge tone="amber">مستند مطلوب</Badge> : <Badge tone="slate">بلا مستند</Badge>} />
              <Stat label="ضمن أيام الراحة" value={current.countsTowardRest ? <Badge tone="emerald">يُحتسب</Badge> : <Badge tone="red">لا يُحتسب</Badge>} />
              <Stat label="مدفوعة الأجر" value={current.paid ? <Badge tone="emerald">مدفوعة</Badge> : <Badge tone="slate">بدون أجر</Badge>} />
              <Stat label="منح مباشر" value={current.accrual === 'منحة مباشرة' ? <Badge tone="purple">بلا استحقاق تراكمي</Badge> : <Badge tone="slate">تراكمية</Badge>} />
              <Stat label="جدول شرائح" value={current.tiered ? <Badge tone="cyan">متدرّجة</Badge> : <Badge tone="slate">نسبة موحدة</Badge>} />
            </div>
            <div className="mt-3 flex items-start gap-1.5 text-[11px] text-slate-600 bg-slate-50 border border-slate-200 rounded p-2">
              <Info className="w-3.5 h-3.5 shrink-0 mt-0.5 text-slate-400" />
              <span><span className="font-bold text-slate-700">الترحيل والانتهاء: </span>{expiryText(current)}</span>
            </div>
          </Card>

          <Card
            title="جدول الشرائح"
            icon={<FileText className="w-3.5 h-3.5" />}
            refId="FR-PAY-15"
            actions={
              <>
                <Button variant="ghost" icon={<Plus className="w-3.5 h-3.5" />} onClick={addTierRow}>إضافة شريحة</Button>
                <Button variant="primary" icon={<Save className="w-3.5 h-3.5" />} onClick={saveTiers}>حفظ الجدول</Button>
              </>
            }
          >
            {currentTiers.length === 0 ? (
              <div className="text-center py-8 text-slate-400">
                <FileText className="w-6 h-6 mx-auto mb-2" />
                <div className="text-xs font-bold text-slate-500">بلا جدول شرائح</div>
                <div className="text-[11px] mt-1">هذا النوع يُصرف بنسبة موحدة <Num value={100} kind="int" suffix="%" /> دون تدرّج بالأيام أو شروط.</div>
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
                    {currentTiers.map((r) => (
                      <tr key={r.seq} className="border-b border-slate-100 hover:bg-slate-50/60">
                        <td className="p-2 num font-bold text-slate-500">{r.seq}</td>
                        <td className="p-2">
                          <Input numeric type="number" value={r.fromDay} onChange={(e) => updateTierField(r.seq, { fromDay: +e.target.value })} className="w-16" />
                        </td>
                        <td className="p-2">
                          <Input
                            numeric type="number" value={r.toDay ?? ''} placeholder="مفتوح"
                            onChange={(e) => updateTierField(r.seq, { toDay: e.target.value ? +e.target.value : null })}
                            className="w-16"
                          />
                        </td>
                        <td className="p-2">
                          <div className="flex items-center gap-1">
                            <Input numeric type="number" value={r.pct} onChange={(e) => updateTierField(r.seq, { pct: +e.target.value })} className="w-14" />
                            <span className="text-[10px] text-slate-400">%</span>
                          </div>
                        </td>
                        <td className="p-2">
                          <Select value={r.condition} onChange={(e) => updateTierField(r.seq, { condition: e.target.value as Condition })} className="text-[11px] w-36">
                            <option value="none">بلا شرط</option>
                            <option value="hospitalised">دخول مستشفى</option>
                            <option value="medical_committee">قرار لجنة طبية</option>
                          </Select>
                          {r.condition !== 'none' && <Badge tone={CONDITION_TONE[r.condition]} className="mt-1">{CONDITION_LABEL[r.condition]}</Badge>}
                        </td>
                        <td className="p-2">
                          <Checkbox
                            checked={r.evidenceRequired}
                            onChange={(e) => updateTierField(r.seq, { evidenceRequired: e.target.checked })}
                            label={r.evidenceLabel ?? 'مستند'}
                          />
                        </td>
                        <td className="p-2">
                          <IconButton icon={<X className="w-3.5 h-3.5" />} onClick={() => removeTierRow(r.seq)} />
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
            <Callout tone="amber" className="mt-3" title="التبويب داخل كل شرط لا عبر الجدول كله">
              الشريحتان <span className="num">2</span> و<span className="num">3</span> لنوع «إجازة مرضية» تغطيان نفس مدى الأيام (<span className="num">15–28</span>) بشرطين متعارضين، لا بمدى زمني متتابع.
              التحقق من التتابع (contiguity) يُجرى داخل كل <span className="num">condition_kind</span> على حدة، وليس عبر الجدول ككل —
              وإلا فإن موظفًا بلا دخول مستشفى وبلا قرار لجنة يُصرف له كامل الراتب حتى اليوم <span className="num">28</span> بالخطأ.
            </Callout>
          </Card>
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
            <Button variant="secondary" onClick={() => setModalOpen(false)}>إلغاء</Button>
            <Button variant="primary" icon={<Save className="w-3.5 h-3.5" />} disabled={!draft.name.trim()} onClick={submitNewType}>حفظ</Button>
          </>
        }
      >
        <Field label="اسم النوع" required>
          <Input value={draft.name} onChange={(e) => setDraft((d) => ({ ...d, name: e.target.value }))} placeholder="مثال: إجازة تفرغ رياضي" />
        </Field>
        <div className="grid grid-cols-2 gap-3">
          <Field label="الاستحقاق السنوي (يوم)">
            <Input numeric type="number" value={draft.annualDays} onChange={(e) => setDraft((d) => ({ ...d, annualDays: +e.target.value }))} />
          </Field>
          <Field label="طريقة التراكم">
            <Select value={draft.accrual} onChange={(e) => setDraft((d) => ({ ...d, accrual: e.target.value as LeaveType['accrual'] }))}>
              <option value="شهري">شهري</option>
              <option value="سنوي">سنوي</option>
              <option value="منحة مباشرة">منحة مباشرة</option>
            </Select>
          </Field>
          <Field label="أيام الترحيل" hint="0 = لا يُرحَّل">
            <Input numeric type="number" value={draft.carryOver} onChange={(e) => setDraft((d) => ({ ...d, carryOver: +e.target.value }))} />
          </Field>
        </div>
        <div className="flex flex-wrap gap-4 pt-1">
          <Checkbox label="يتطلب مستند مساند" checked={draft.requiresDoc} onChange={(e) => setDraft((d) => ({ ...d, requiresDoc: e.target.checked }))} />
          <Checkbox label="يُحتسب ضمن أيام الراحة" checked={draft.countsTowardRest} onChange={(e) => setDraft((d) => ({ ...d, countsTowardRest: e.target.checked }))} />
          <Checkbox label="مدفوعة الأجر" checked={draft.paid} onChange={(e) => setDraft((d) => ({ ...d, paid: e.target.checked }))} />
        </div>
      </Modal>
    </Page>
  )
}
