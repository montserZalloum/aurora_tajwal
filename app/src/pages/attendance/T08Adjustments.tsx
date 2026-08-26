import { useEffect, useRef, useState } from 'react'
import { PenLine, AlertTriangle, ShieldCheck, FileWarning, Paperclip, CheckCircle2, User, Clock, ListChecks } from 'lucide-react'
import { Page, Control, ControlSelect } from '../../ui/Page'
import { Card, KpiCard, Callout } from '../../ui/Card'
import { DataTable, type Col } from '../../ui/DataTable'
import { Num, Code } from '../../ui/Num'
import { Badge, RefTag } from '../../ui/Badge'
import { Button } from '../../ui/Button'
import { Field, Input, Select, Textarea, ReadOnly } from '../../ui/Field'
import type { ScreenDef } from '../../nav/screens'
import { SITES, REASON_CODES, CURRENT_PERIOD, USERS } from '../../data/core'
import { buildGridRows } from '../../data/attendance'
import { fmtDate, daysInMonth, dayOfWeekAr, isoDay } from '../../lib/format'
import { seeded, pick } from '../../lib/utils'

// ── screen scope ────────────────────────────────────────────────────────────
const SITE = SITES.find((s) => s.id === 'JPMC')!
const REASONS = REASON_CODES.filter((r) => r.applies === 'تعديل دوام')
const ACTOR = USERS.find((u) => u.role === 'مشرف موقع') ?? USERS[0]
/** Deterministic capture stamp — not Date.now(), the touch shift for «الآن» today. */
const NOW_TS = '2026-08-26 09:24'
/** FR-ATT-9 — >16h/day warns, never blocks; >24h/day is a hard flag. */
const WARN_CEILING = 16
const BLOCK_CEILING = 24
const DIM = daysInMonth(CURRENT_PERIOD.year, CURRENT_PERIOD.month)

const SAMPLE_NOTES = [
  'تأكيد من المشرف المباشر بعد اطلاع على سجل الحضور اليدوي.',
  'تم رفع صورة عن دفتر الحضور الورقي للموقع.',
  'موافقة هاتفية من مهندس القسم موثّقة في محضر الاجتماع الصباحي.',
  'تصحيح بعد اكتشاف خطأ طباعة في كشف الوردية.',
  'العامل أبلغ عن عطل بصمة الجهاز عند بوابة الدخول.',
  'مغادرة مأذونة مسبقاً من إدارة الموقع — نصف يوم.',
]

type Ceiling = 'ok' | 'warn' | 'block'

type Adjustment = {
  id: string
  jobNo: string
  name: string
  department: string
  date: string
  day: number
  contractId: string
  attendanceType: string
  fromHours: number
  toHours: number
  reasonCode: string | null
  note: string
  docAttached: boolean
  actor: string
  at: string
  ceiling: Ceiling
}

function ceilingOf(hours: number): Ceiling {
  return hours > BLOCK_CEILING ? 'block' : hours > WARN_CEILING ? 'warn' : 'ok'
}

/** Seed ~24 adjustments across the site's departments — a mix of already-reasoned
 * records and the anonymous overrides the screen exists to convert (G2). */
function buildSeedAdjustments(): Adjustment[] {
  const rnd = seeded(70826)
  const out: Adjustment[] = []
  let n = 0
  for (const dept of SITE.departments) {
    const rows = buildGridRows(SITE.id, dept)
    for (const row of rows) {
      for (const cell of row.days) {
        if (cell.source !== 'يدوي') continue
        if (n >= 24) break
        const from = Math.max(0, (cell.hours ?? 0) - (1 + Math.floor(rnd() * 4)))
        const to = cell.hours ?? 0
        const hasReason = rnd() < 0.62
        const reason = hasReason ? pick(rnd, REASONS) : undefined
        n++
        out.push({
          id: `ADJ-${n}`,
          jobNo: row.jobNo, name: row.name, department: dept, date: cell.date, day: cell.day,
          contractId: row.contractId, attendanceType: row.attendanceType,
          fromHours: from, toHours: to,
          reasonCode: reason?.code ?? null,
          note: hasReason ? SAMPLE_NOTES[n % SAMPLE_NOTES.length] : '',
          docAttached: hasReason ? (reason!.requiresDoc ? rnd() < 0.8 : false) : false,
          actor: pick(rnd, [ACTOR.name, 'م. خلدون المجالي', 'ريم الشوابكة']),
          at: `2026-08-${String(2 + (n % 24)).padStart(2, '0')} ${String(6 + (n % 11)).padStart(2, '0')}:${String((n * 7) % 60).padStart(2, '0')}`,
          ceiling: ceilingOf(to),
        })
      }
      if (n >= 24) break
    }
    if (n >= 24) break
  }
  return out
}

const SEED_ADJUSTMENTS = buildSeedAdjustments()

type FormState = {
  department: string
  contractId: string
  day: number
  fromHours: number
  toValue: string
  reasonCode: string
  note: string
  attachedFile: string | null
}

const EMPTY_FORM: FormState = {
  department: SITE.departments[0], contractId: '', day: 1, fromHours: 0, toValue: '0',
  reasonCode: '', note: '', attachedFile: null,
}

export default function Screen({ screen }: { screen: ScreenDef }) {
  const [adjustments, setAdjustments] = useState<Adjustment[]>(SEED_ADJUSTMENTS)
  const [form, setForm] = useState<FormState>(EMPTY_FORM)
  const [confirmed, setConfirmed] = useState(false)
  /**
   * Monotonic id source. `adjustments.length` is NOT one: a save that replaces an
   * existing person-day leaves the length unchanged, so the next save would reuse
   * the same id and duplicate a React key in the log table.
   */
  const seq = useRef(0)

  useEffect(() => {
    if (!confirmed) return
    const t = setTimeout(() => setConfirmed(false), 2500)
    return () => clearTimeout(t)
  }, [confirmed])

  const formRows = buildGridRows(SITE.id, form.department)
  const selectedRow = formRows.find((r) => r.contractId === form.contractId)
  const toNum = parseFloat(form.toValue) || 0
  const deltaVal = toNum - form.fromHours
  const ceilingStatus = ceilingOf(toNum)
  const reasonObj = REASONS.find((r) => r.code === form.reasonCode)
  const needsDoc = !!reasonObj?.requiresDoc
  const canSubmit = !!form.contractId && !!form.reasonCode && ceilingStatus !== 'block' && (!needsDoc || !!form.attachedFile)

  const reasonedCount = adjustments.filter((a) => a.reasonCode).length
  const pct = adjustments.length ? Math.round((reasonedCount / adjustments.length) * 100) : 100
  const unreasoned = adjustments.filter((a) => !a.reasonCode)
  const ceilingBreaches = adjustments.filter((a) => a.ceiling !== 'ok').length

  function onDepartmentChange(department: string) {
    setForm({ ...EMPTY_FORM, department })
  }
  function onEmployeeChange(contractId: string) {
    const row = formRows.find((r) => r.contractId === contractId)
    const cell = row?.days[0]
    setForm((f) => ({ ...f, contractId, day: 1, fromHours: cell?.hours ?? 0, toValue: String(cell?.hours ?? 0), reasonCode: '', note: '', attachedFile: null }))
  }
  function onDayChange(day: number) {
    const row = formRows.find((r) => r.contractId === form.contractId)
    const cell = row?.days[day - 1]
    setForm((f) => ({ ...f, day, fromHours: cell?.hours ?? 0, toValue: String(cell?.hours ?? 0) }))
  }
  function startDocumenting(adj: Adjustment) {
    setForm({
      department: adj.department, contractId: adj.contractId, day: adj.day,
      fromHours: adj.toHours, toValue: String(adj.toHours), reasonCode: '', note: '', attachedFile: null,
    })
  }
  function handleSubmit() {
    if (!canSubmit || !selectedRow) return
    const cell = selectedRow.days[form.day - 1]
    seq.current += 1
    const rec: Adjustment = {
      id: `ADJ-NEW-${seq.current}`,
      jobNo: selectedRow.jobNo, name: selectedRow.name, department: form.department,
      date: cell.date, day: form.day, contractId: form.contractId, attendanceType: selectedRow.attendanceType,
      fromHours: form.fromHours, toHours: toNum, reasonCode: form.reasonCode, note: form.note,
      docAttached: !!form.attachedFile, actor: ACTOR.name, at: NOW_TS, ceiling: ceilingStatus,
    }
    setAdjustments((prev) => {
      const idx = prev.findIndex((a) => a.jobNo === rec.jobNo && a.day === rec.day && a.contractId === rec.contractId)
      if (idx >= 0) { const next = [...prev]; next[idx] = rec; return next }
      return [rec, ...prev]
    })
    setConfirmed(true)
    setForm({ ...EMPTY_FORM, department: form.department })
  }

  const sorted = [...adjustments].sort((a, b) => b.day - a.day || b.id.localeCompare(a.id))

  const cols: Col<Adjustment>[] = [
    { key: 'i', header: '#', width: '32px', align: 'center', render: (_r, i) => <span className="text-slate-400">{i + 1}</span> },
    { key: 'emp', header: 'الموظف', render: (r) => (
      <div><div className="font-bold text-slate-800">{r.name}</div><div className="text-[10px] text-slate-500"><Code>{r.jobNo}</Code> — {r.department}</div></div>
    ) },
    { key: 'date', header: 'اليوم', render: (r) => <span className="num text-slate-700">{fmtDate(r.date)}</span> },
    { key: 'delta', header: 'من ← إلى', numeric: true, render: (r) => (
      <span className="flex items-center justify-end gap-1">
        <Num value={r.fromHours} kind="hours" tone="muted" />
        <span className="text-slate-300">←</span>
        <Num value={r.toHours} kind="hours" bold tone={r.ceiling === 'block' ? 'bad' : r.ceiling === 'warn' ? 'auto' : 'plain'} />
      </span>
    ) },
    { key: 'reason', header: 'السبب', render: (r) => r.reasonCode
      ? <Badge tone="blue" mono>{r.reasonCode}</Badge>
      : <Badge tone="red">بلا سبب موثّق</Badge> },
    { key: 'doc', header: 'المستند', align: 'center', render: (r) => {
      const need = REASON_CODES.find((c) => c.code === r.reasonCode)?.requiresDoc
      if (!r.reasonCode) return <span className="text-slate-300">—</span>
      if (!need) return <Badge tone="slate">غير مطلوب</Badge>
      return r.docAttached ? <Badge tone="emerald" dot>مرفق</Badge> : <Badge tone="red" dot>ناقص</Badge>
    } },
    { key: 'ceil', header: 'السقف', align: 'center', render: (r) => r.ceiling === 'block'
      ? <Badge tone="red">حجب <Code>&gt;{BLOCK_CEILING}h</Code></Badge> : r.ceiling === 'warn' ? <Badge tone="amber">تنبيه <Code>&gt;{WARN_CEILING}h</Code></Badge> : <Badge tone="slate">ضمن الحد</Badge> },
    { key: 'note', header: 'الملاحظة', width: '180px', render: (r) => <span className="text-[11px] text-slate-600 line-clamp-2">{r.note || '—'}</span> },
    { key: 'actor', header: 'الفاعل والوقت', render: (r) => (
      <div><div className="text-[11px] font-semibold text-slate-700">{r.actor}</div><div className="num text-[10px] text-slate-400">{r.at}</div></div>
    ) },
    { key: 'act', header: 'إجراء', align: 'center', render: (r) => r.reasonCode
      ? <span className="text-slate-300">—</span>
      : <Button variant="secondary" touch className="!px-2.5 text-[11px]" onClick={() => startDocumenting(r)}>توثيق الآن</Button> },
  ]

  return (
    <Page
      screen={screen}
      icon={<PenLine className="w-4 h-4" />}
      toolbar={
        <>
          <Control label="الموقع"><span className="text-xs font-bold text-slate-800">{SITE.name}</span></Control>
          <Control label="الفترة"><span className="num text-xs font-bold text-slate-800">{CURRENT_PERIOD.label}</span></Control>
          <Control label="قسم نموذج الإدخال">
            <ControlSelect value={form.department} onChange={(e) => onDepartmentChange(e.target.value)}>
              {SITE.departments.map((d) => <option key={d} value={d}>{d}</option>)}
            </ControlSelect>
          </Control>
        </>
      }
    >
      <div className="grid grid-cols-2 sm:grid-cols-4 gap-3 shrink-0">
        <KpiCard label="نسبة التعديلات المسبَّبة" value={<span className="num">{pct}%</span>} tone={pct >= 100 ? 'emerald' : pct >= 80 ? 'amber' : 'red'} icon={<ShieldCheck className="w-4 h-4" />} context="الهدف 100% — G2" />
        <KpiCard label="تعديلات هذا الشهر" value={<Num value={adjustments.length} kind="int" />} tone="blue" icon={<ListChecks className="w-4 h-4" />} context={`${SITE.name} — كل الأقسام`} />
        <KpiCard label="بلا سبب موثّق" value={<Num value={unreasoned.length} kind="int" tone={unreasoned.length ? 'bad' : 'good'} />} tone="red" icon={<FileWarning className="w-4 h-4" />} context="أولوية توثيق" />
        <KpiCard label="تجاوزات السقف" value={<Num value={ceilingBreaches} kind="int" />} tone="amber" icon={<AlertTriangle className="w-4 h-4" />} context="16h تنبيه / 24h حجب" />
      </div>

      <div className="grid grid-cols-1 lg:grid-cols-[420px_1fr] gap-3 flex-1 min-h-0">
        <Card title="تسجيل تعديل مسبَّب" icon={<PenLine className="w-3.5 h-3.5" />} refId="FR-ATT-11" className="lg:overflow-y-auto">
          <div className="space-y-3">
            <div className="grid grid-cols-2 gap-2">
              <Field label="الموظف" required>
                <Select className="min-h-[44px] text-sm" value={form.contractId} onChange={(e) => onEmployeeChange(e.target.value)}>
                  <option value="">— اختر الموظف —</option>
                  {formRows.map((r) => <option key={r.contractId} value={r.contractId}>{r.name} — {r.jobNo}</option>)}
                </Select>
              </Field>
              <Field label="اليوم" required>
                <Select className="min-h-[44px] text-sm num" value={form.day} disabled={!form.contractId} onChange={(e) => onDayChange(Number(e.target.value))}>
                  {Array.from({ length: DIM }, (_, i) => i + 1).map((d) => (
                    <option key={d} value={d}>{d} — {dayOfWeekAr(isoDay(CURRENT_PERIOD.year, CURRENT_PERIOD.month, d))}</option>
                  ))}
                </Select>
              </Field>
            </div>

            {selectedRow && (
              <div className="flex items-center justify-between gap-2 bg-slate-50 border border-slate-200 rounded p-2">
                <div className="min-w-0">
                  <div className="text-xs font-bold text-slate-800 truncate">{selectedRow.name}</div>
                  <div className="text-[10px] text-slate-500 truncate">{selectedRow.jobTitle} — <Code>{selectedRow.jobNo}</Code></div>
                </div>
                <Badge tone="purple">{selectedRow.attendanceType}</Badge>
              </div>
            )}

            <div className="grid grid-cols-3 gap-2 items-start">
              <ReadOnly label="من (الحالي)" value={<Num value={form.fromHours} kind="hours" suffix=" h" bold />} />
              <Field label="إلى (الجديد)" required>
                <Input type="number" step="0.5" numeric disabled={!form.contractId} className="min-h-[44px] text-sm" value={form.toValue} onChange={(e) => setForm((f) => ({ ...f, toValue: e.target.value }))} />
              </Field>
              <ReadOnly label="الفرق" value={<Num value={deltaVal} kind="hours" suffix=" h" bold tone={deltaVal === 0 ? 'muted' : 'auto'} />} />
            </div>

            {ceilingStatus !== 'ok' && (
              <Callout tone={ceilingStatus === 'block' ? 'red' : 'amber'} icon={<AlertTriangle className="w-4 h-4" />}
                title={ceilingStatus === 'block' ? 'تجاوز السقف الحرج — لا يمكن الحفظ' : 'تنبيه — تجاوز سقف الإنذار'}>
                {ceilingStatus === 'block'
                  ? <>القيمة الجديدة <Num value={toNum} kind="hours" suffix=" h" bold /> تتجاوز الحد المطلق <Num value={BLOCK_CEILING} kind="int" suffix=" h" />/يوم — لا يُحفظ إلا بعد مراجعة مدير العمليات (<RefTag>FR-ATT-9</RefTag>).</>
                  : <>القيمة الجديدة <Num value={toNum} kind="hours" suffix=" h" bold /> تتجاوز سقف الإنذار <Num value={WARN_CEILING} kind="int" suffix=" h" />/يوم — سيُحفظ مع علم تنبيه على السجل (<RefTag>FR-ATT-9</RefTag>).</>}
              </Callout>
            )}

            <Field label="رمز السبب" required refId="REASON_CODES">
              <Select className="min-h-[44px] text-sm" value={form.reasonCode} disabled={!form.contractId} onChange={(e) => setForm((f) => ({ ...f, reasonCode: e.target.value, attachedFile: null }))}>
                <option value="">— اختر السبب —</option>
                {REASONS.map((r) => <option key={r.code} value={r.code}>{r.code} — {r.label}{r.requiresDoc ? ' (يتطلب مستند)' : ''}</option>)}
              </Select>
            </Field>

            {needsDoc && (
              <Field label="المستند الداعم" required error={!form.attachedFile ? 'هذا السبب يتطلب إرفاق مستند قبل الحفظ.' : undefined}>
                <div className="flex items-center gap-2">
                  <Button type="button" variant="secondary" touch icon={<Paperclip className="w-4 h-4" />}
                    onClick={() => setForm((f) => ({ ...f, attachedFile: f.attachedFile ? null : `مرفق-${selectedRow?.jobNo ?? 'X'}-${form.day}.pdf` }))}>
                    {form.attachedFile ? 'إزالة المرفق' : 'إرفاق مستند داعم'}
                  </Button>
                  {form.attachedFile && <Badge tone="emerald" dot><Code>{form.attachedFile}</Code></Badge>}
                </div>
              </Field>
            )}

            <Field label="ملاحظة حرة" hint="اختياري — تفاصيل إضافية للمدقق">
              <Textarea className="min-h-[64px] text-sm" value={form.note} onChange={(e) => setForm((f) => ({ ...f, note: e.target.value }))} placeholder="مثال: تأكيد شفهي من مهندس القسم بعد اطلاع على السجل الورقي" />
            </Field>

            <div className="grid grid-cols-2 gap-2">
              <ReadOnly label="الفاعل" value={<span className="flex items-center gap-1 text-xs font-bold"><User className="w-3.5 h-3.5 text-slate-400" />{ACTOR.name}</span>} />
              <ReadOnly label="الطابع الزمني" value={<span className="flex items-center gap-1 num text-xs font-bold"><Clock className="w-3.5 h-3.5 text-slate-400" />{NOW_TS}</span>} />
            </div>

            <div className="flex items-center gap-2 pt-1">
              <Button variant="primary" touch icon={<CheckCircle2 className="w-4 h-4" />} disabled={!canSubmit} onClick={handleSubmit}>حفظ التعديل المسبَّب</Button>
              <Button variant="ghost" touch onClick={() => setForm({ ...EMPTY_FORM, department: form.department })}>مسح</Button>
            </div>
            {confirmed && <Callout tone="emerald" icon={<CheckCircle2 className="w-4 h-4" />}>تم حفظ التعديل وربطه بسجل التدقيق.</Callout>}
          </div>
        </Card>

        <div className="flex flex-col gap-3 min-h-0">
          {unreasoned.length > 0 && (
            <Callout tone="red" icon={<FileWarning className="w-4 h-4" />} title={`${unreasoned.length} تعديلاً بانتظار توثيق السبب — كانت خلايا تجاوز مجهولة`}>
              <div className="flex flex-wrap gap-1.5 mt-1">
                {unreasoned.slice(0, 8).map((a) => (
                  <button key={a.id} onClick={() => startDocumenting(a)} className="min-h-[44px] px-3 rounded border border-red-300 bg-white hover:bg-red-50 text-[11px] font-bold text-red-700 flex items-center gap-1 transition">
                    {a.name} <span className="num text-red-500">#{a.day}</span>
                  </button>
                ))}
                {unreasoned.length > 8 && <span className="text-[11px] text-red-700 self-center">+<Num value={unreasoned.length - 8} kind="int" /> أخرى في الجدول أدناه</span>}
              </div>
            </Callout>
          )}
          <Card title="سجل التعديلات الأخيرة" icon={<ListChecks className="w-3.5 h-3.5" />} refId="G2" bodyClass="p-0" className="flex-1 min-h-0">
            <DataTable touch cols={cols} rows={sorted} rowKey={(r) => r.id} footer countLabel="تعديل"
              rowTone={(r) => r.ceiling === 'block' ? 'danger' : r.ceiling === 'warn' ? 'warn' : !r.reasonCode ? 'danger' : undefined} />
          </Card>
        </div>
      </div>
    </Page>
  )
}
