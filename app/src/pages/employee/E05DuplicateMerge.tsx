import { useState } from 'react'
import { Combine, ShieldAlert, AlertTriangle, CheckCircle2, Scale, Info, Split, ArrowLeftRight } from 'lucide-react'
import { Page } from '../../ui/Page'
import { Card, Callout, KpiCard } from '../../ui/Card'
import { DataTable } from '../../ui/DataTable'
import { Num, Code } from '../../ui/Num'
import { Badge, RefTag, type Tone } from '../../ui/Badge'
import { Button } from '../../ui/Button'
import { Field, Textarea, Checkbox } from '../../ui/Field'
import { Segmented } from '../../ui/Tabs'
import type { ScreenDef } from '../../nav/screens'
import { DUPLICATE_CANDIDATES, type Employee } from '../../data/employees'
import { siteById } from '../../data/core'
import { cn } from '../../lib/utils'

type FieldDef = { key: string; label: string; value: (e: Employee) => string }

/** Field-by-field comparison shown in the survivor picker. */
const FIELDS: FieldDef[] = [
  { key: 'name', label: 'الاسم', value: (e) => e.name },
  { key: 'nationalId', label: 'الرقم الوطني', value: (e) => e.nationalId || '—' },
  { key: 'birthDate', label: 'تاريخ الميلاد', value: (e) => e.birthDate },
  { key: 'nationality', label: 'الجنسية', value: (e) => e.nationality },
  { key: 'phone', label: 'الهاتف', value: (e) => e.phone },
  { key: 'site', label: 'الموقع', value: (e) => siteById(e.siteId).name },
  { key: 'department', label: 'القسم', value: (e) => e.department },
  { key: 'jobTitle', label: 'المسمى الوظيفي', value: (e) => e.jobTitle },
  { key: 'hireDate', label: 'تاريخ التعيين', value: (e) => e.hireDate },
  { key: 'status', label: 'حالة التوظيف', value: (e) => e.status },
  { key: 'bank', label: 'البنك', value: (e) => e.bank },
  { key: 'iban', label: 'IBAN', value: (e) => e.iban },
]

const STATUS_TONE: Record<string, Tone> = {
  'بانتظار المراجعة': 'blue',
  'مرشّح ضعيف': 'slate',
  'مؤكَّد': 'amber',
  'مدموج': 'emerald',
}

/** Payroll cycles run through August 2026 — deterministic from hire date, no randomness. */
const monthsSince = (dateIso: string) => {
  const d = new Date(dateIso + 'T00:00:00')
  return Math.max(1, (2026 - d.getFullYear()) * 12 + (8 - (d.getMonth() + 1)) + 1)
}

export default function Screen({ screen }: { screen: ScreenDef }) {
  const [statusFilter, setStatusFilter] = useState<'all' | 'بانتظار المراجعة' | 'مرشّح ضعيف' | 'مؤكَّد'>('all')
  const [selectedId, setSelectedId] = useState<string>(DUPLICATE_CANDIDATES[0]?.id ?? '')
  const [statusOverride, setStatusOverride] = useState<Record<string, string>>({})
  const [survivor, setSurvivor] = useState<Record<string, 'a' | 'b'>>(
    Object.fromEntries(FIELDS.map((f) => [f.key, 'a' as const])),
  )
  const [masterSide, setMasterSide] = useState<'a' | 'b'>('a')
  const [reason, setReason] = useState('')
  const [confirmChecked, setConfirmChecked] = useState(false)
  const [toast, setToast] = useState<React.ReactNode>(null)

  function flash(msg: React.ReactNode) {
    setToast(msg)
    window.setTimeout(() => setToast(null), 3200)
  }

  const rows = DUPLICATE_CANDIDATES.map((c) => ({ ...c, status: statusOverride[c.id] ?? c.status }))
  const listRows = statusFilter === 'all' ? rows : rows.filter((r) => r.status === statusFilter)
  const pair = rows.find((r) => r.id === selectedId)
  const avgScore = rows.reduce((s, r) => s + r.score, 0) / (rows.length || 1)

  function selectPair(id: string) {
    const p = rows.find((r) => r.id === id)
    if (!p) return
    setSelectedId(id)
    const defMaster: 'a' | 'b' = p.a.hireDate <= p.b.hireDate ? 'a' : 'b'
    setMasterSide(defMaster)
    setSurvivor(Object.fromEntries(FIELDS.map((f) => [f.key, defMaster])))
    setReason('')
    setConfirmChecked(false)
  }

  function executeMerge() {
    if (!pair || !reason.trim() || !confirmChecked) return
    setStatusOverride((prev) => ({ ...prev, [pair.id]: 'مدموج' }))
    const masterEmp = masterSide === 'a' ? pair.a : pair.b
    const otherEmp = masterSide === 'a' ? pair.b : pair.a
    flash(
      <>
        تم دمج السجلين — الرقم <Code className="font-bold">{masterEmp.jobNo}</Code> هو الرقم الباقي، ويبقى الرقم{' '}
        <Code>{otherEmp.jobNo}</Code> قابلاً للتتبع كإعادة توجيه دائم (FR-EMP-5).
      </>,
    )
    setConfirmChecked(false)
  }

  const masterEmp = pair ? (masterSide === 'a' ? pair.a : pair.b) : undefined
  const mergedAway = pair ? (masterSide === 'a' ? pair.b : pair.a) : undefined
  const payslips = mergedAway ? monthsSince(mergedAway.hireDate) : 0
  const attendanceDays = payslips * 22

  return (
    <Page
      screen={screen}
      icon={<Combine className="w-4 h-4" />}
      toolbar={
        <Segmented
          value={statusFilter}
          onChange={setStatusFilter}
          options={[
            { value: 'all', label: 'الكل' },
            { value: 'بانتظار المراجعة', label: 'بانتظار المراجعة' },
            { value: 'مرشّح ضعيف', label: 'مرشّح ضعيف' },
            { value: 'مؤكَّد', label: 'مؤكَّد' },
          ]}
        />
      }
    >
      {toast && <Callout tone="emerald" icon={<CheckCircle2 className="w-4 h-4" />}>{toast}</Callout>}

      <div className="shrink-0 grid grid-cols-2 lg:grid-cols-4 gap-3">
        <KpiCard label="مرشحو الدمج" tone="blue" icon={<Combine className="w-4 h-4" />} value={<Num value={rows.length} kind="int" />} context="أزواج مرشّحة للمراجعة" />
        <KpiCard
          label="بانتظار المراجعة" tone="amber" icon={<ShieldAlert className="w-4 h-4" />}
          value={<Num value={rows.filter((r) => r.status === 'بانتظار المراجعة').length} kind="int" />} context="تحتاج قراراً بشرياً"
        />
        <KpiCard
          label="مؤكَّد — جاهز للدمج" tone="red" icon={<AlertTriangle className="w-4 h-4" />}
          value={<Num value={rows.filter((r) => r.status === 'مؤكَّد').length} kind="int" tone="bad" />} context="أعلى درجات التطابق"
        />
        <KpiCard label="متوسط درجة التطابق" tone="purple" icon={<Scale className="w-4 h-4" />} value={<Num value={avgScore * 100} kind="num" dp={0} suffix="%" />} context="عبر كل المرشحين" />
      </div>

      <Callout className="shrink-0" tone="blue" icon={<Info className="w-4 h-4" />} title="قاعدة الترشيح — لا مطابقة بالاسم وحده أبداً" right={<RefTag>PRD-INV-8</RefTag>}>
        يُرشَّح الزوج فقط عند تطابق أحد مفاتيح الهوية الصلبة معاً: <strong>الرقم الوطني + تاريخ الميلاد</strong>، أو <strong>رقم الجواز</strong>،
        أو <strong>الرقم الوطني + رقم الهاتف</strong>. لا يوجد أي فحص يبني قراره على نص اسم حر وحده، ولا أي وصلة (join) مفتاحها اسم — تشابه
        الاسم فقط بلا مفتاح هوية صلب لا يُنتج مرشحاً إطلاقاً.
      </Callout>

      <Card className="shrink-0" title="أزواج الترشيح للدمج" icon={<Combine className="w-3.5 h-3.5" />} refId="FR-EMP-5" bodyClass="p-0">
        <DataTable
          cols={[
            {
              key: 'score', header: 'التطابق', numeric: true,
              render: (r) => <Num value={r.score * 100} kind="num" dp={0} suffix="%" tone={r.score >= 0.85 ? 'good' : r.score >= 0.75 ? 'plain' : 'bad'} bold />,
            },
            {
              key: 'matched', header: 'معايير التطابق',
              render: (r) => <div className="flex flex-wrap gap-1">{r.matchedOn.map((m) => <Badge key={m} tone="blue">{m}</Badge>)}</div>,
            },
            { key: 'a', header: 'الطرف الأول', render: (r) => <div><span className="font-semibold text-slate-800">{r.a.name}</span> <Code className="text-slate-400">{r.a.jobNo}</Code></div> },
            { key: 'b', header: 'الطرف الثاني', render: (r) => <div><span className="font-semibold text-slate-800">{r.b.name}</span> <Code className="text-slate-400">{r.b.jobNo}</Code></div> },
            { key: 'status', header: 'الحالة', align: 'center', render: (r) => <Badge tone={STATUS_TONE[r.status] ?? 'slate'}>{r.status}</Badge> },
          ]}
          rows={listRows}
          rowKey={(r) => r.id}
          onRowClick={(r) => selectPair(r.id)}
          selectedKey={selectedId}
          rowTone={(r) => (r.status === 'مدموج' ? 'ok' : r.status === 'مؤكَّد' ? 'warn' : undefined)}
          footer
          countLabel="زوج مرشّح"
        />
      </Card>

      {pair && masterEmp && mergedAway && (
        <>
          <Card
            title={`مقارنة السجلين — ${pair.a.name} × ${pair.b.name}`}
            icon={<Split className="w-3.5 h-3.5" />}
            actions={
              <div className="flex items-center gap-1.5 text-[10px] text-slate-500">
                <span>السجل الباقي:</span>
                <Segmented
                  value={masterSide} onChange={setMasterSide}
                  options={[{ value: 'a', label: <Code>{pair.a.jobNo}</Code> }, { value: 'b', label: <Code>{pair.b.jobNo}</Code> }]}
                />
              </div>
            }
          >
            <div className="border border-slate-200 rounded overflow-hidden">
              <div className="grid grid-cols-[120px_1fr_1fr] bg-slate-50 border-b border-slate-200 text-[10px] font-bold text-slate-600">
                <div className="p-2">الحقل</div>
                <div className="p-2">{pair.a.name} <Code className="text-slate-400 font-normal">{pair.a.jobNo}</Code></div>
                <div className="p-2">{pair.b.name} <Code className="text-slate-400 font-normal">{pair.b.jobNo}</Code></div>
              </div>
              {FIELDS.map((f) => {
                const va = f.value(pair.a)
                const vb = f.value(pair.b)
                const diff = va !== vb
                return (
                  <div key={f.key} className={cn('grid grid-cols-[120px_1fr_1fr] border-b border-slate-100 text-xs last:border-b-0', diff && 'bg-amber-50/60')}>
                    <div className="p-2 font-semibold text-slate-500 text-[11px] flex items-center">{f.label}</div>
                    <label className="p-2 flex items-center gap-1.5 cursor-pointer">
                      {diff && (
                        <input
                          type="radio" name={`survivor-${f.key}`} checked={survivor[f.key] !== 'b'}
                          onChange={() => setSurvivor((s) => ({ ...s, [f.key]: 'a' }))} className="w-3.5 h-3.5 text-blue-600"
                        />
                      )}
                      <span className={cn(diff && 'font-bold text-amber-900')}>{va}</span>
                    </label>
                    <label className="p-2 flex items-center gap-1.5 cursor-pointer">
                      {diff && (
                        <input
                          type="radio" name={`survivor-${f.key}`} checked={survivor[f.key] === 'b'}
                          onChange={() => setSurvivor((s) => ({ ...s, [f.key]: 'b' }))} className="w-3.5 h-3.5 text-blue-600"
                        />
                      )}
                      <span className={cn(diff && 'font-bold text-amber-900')}>{vb}</span>
                    </label>
                  </div>
                )
              })}
            </div>
          </Card>

          <div className="grid grid-cols-1 lg:grid-cols-2 gap-3">
            <Card title="معاينة ما سينتقل" icon={<ArrowLeftRight className="w-3.5 h-3.5" />} refId="FR-EMP-5">
              <p className="text-[10px] text-slate-500 mb-2">
                من الرقم <Code>{mergedAway.jobNo}</Code> إلى الرقم الباقي <Code className="font-bold text-blue-700">{masterEmp.jobNo}</Code> — بلا فقدان ساعة واحدة.
              </p>
              <div className="grid grid-cols-2 md:grid-cols-3 gap-2">
                <div className="border border-slate-200 rounded p-2">
                  <div className="micro">عقود</div>
                  <div className="text-lg font-bold"><Num value={mergedAway.contracts.length} kind="int" /></div>
                  <div className="text-[10px] text-slate-500">تُنقل بكامل مددها وأسعارها</div>
                </div>
                <div className="border border-slate-200 rounded p-2">
                  <div className="micro">بصمات مرتبطة</div>
                  <div className="text-lg font-bold"><Num value={mergedAway.badges.length} kind="int" /></div>
                  <div className="text-[10px] text-slate-500">تُعاد ربطها بالرقم الباقي</div>
                </div>
                <div className="border border-slate-200 rounded p-2">
                  <div className="micro">أيام دوام</div>
                  <div className="text-lg font-bold"><Num value={attendanceDays} kind="int" /></div>
                  <div className="text-[10px] text-slate-500">منذ التعيين (<Num value={payslips} kind="int" /> شهر)</div>
                </div>
                <div className="border border-slate-200 rounded p-2">
                  <div className="micro">قسائم رواتب</div>
                  <div className="text-lg font-bold"><Num value={payslips} kind="int" /></div>
                  <div className="text-[10px] text-slate-500">تُنسخ إلى السجل التاريخي للرقم الباقي</div>
                </div>
                <div className="border border-slate-200 rounded p-2">
                  <div className="micro">سلف مفتوحة</div>
                  <div className="text-lg font-bold">
                    {mergedAway.advanceBalance > 0 ? <Num value={mergedAway.advanceBalance} kind="money" tone="bad" /> : <Num value={0} kind="int" tone="muted" />}
                  </div>
                  <div className="text-[10px] text-slate-500">{mergedAway.advanceBalance > 0 ? 'رصيد سلفة قائم ينتقل مع الاستحقاق' : 'لا يوجد رصيد سلفة'}</div>
                </div>
                <div className="border border-slate-200 rounded p-2">
                  <div className="micro">أرصدة إجازات</div>
                  <div className="text-lg font-bold"><Num value={mergedAway.leaveBalance} kind="num" dp={1} tone={mergedAway.leaveBalance > 0 ? 'plain' : 'muted'} /></div>
                  <div className="text-[10px] text-slate-500">يوم متبقٍ يُضاف لرصيد الرقم الباقي</div>
                </div>
              </div>
            </Card>

            <Card title="تنفيذ الدمج" icon={<CheckCircle2 className="w-3.5 h-3.5" />} refId="FR-EMP-5">
              <div className="space-y-2.5">
                <Field label="سبب الدمج" required hint="يُحفظ في سجل التدقيق مع المستخدم والوقت">
                  <Textarea
                    value={reason} onChange={(e) => setReason(e.target.value)}
                    placeholder="مثال: نفس الرقم الوطني وتاريخ الميلاد — تأكيد يدوي من الموارد البشرية."
                  />
                </Field>
                <Callout tone="red" icon={<AlertTriangle className="w-4 h-4" />}>
                  <Checkbox
                    checked={confirmChecked} onChange={(e) => setConfirmChecked(e.target.checked)}
                    label={
                      <span>
                        أؤكد أن هذا الإجراء <strong>نهائي ولا يمكن التراجع عنه</strong>. سيبقى الرقم <Code>{mergedAway.jobNo}</Code> قابلاً
                        للتتبع كإعادة توجيه دائم نحو <Code>{masterEmp.jobNo}</Code> (FR-EMP-5).
                      </span>
                    }
                  />
                </Callout>
                <div className="flex justify-end">
                  <Button
                    variant="danger" disabled={!reason.trim() || !confirmChecked || pair.status === 'مدموج'}
                    icon={<CheckCircle2 className="w-3.5 h-3.5" />} onClick={executeMerge}
                  >
                    {pair.status === 'مدموج' ? 'تم الدمج' : 'تنفيذ الدمج نهائياً'}
                  </Button>
                </div>
              </div>
            </Card>
          </div>
        </>
      )}
    </Page>
  )
}
