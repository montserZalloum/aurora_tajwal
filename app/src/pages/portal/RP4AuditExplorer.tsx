import { useState } from 'react'
import {
  History, Search, User, FileText, CalendarDays, Receipt, FileSpreadsheet, SlidersHorizontal,
  ShieldCheck, GitCompare, ListFilter,
} from 'lucide-react'
import { Page, Control, ControlSelect, Timeline } from '../../ui/Page'
import { Card, Callout } from '../../ui/Card'
import { DataTable, RowCount, type Col } from '../../ui/DataTable'
import { Pager } from '../../ui/Pager'
import { Badge } from '../../ui/Badge'
import { Stat } from '../../ui/Field'
import { EMPLOYEES, siteById, PAYSLIPS, INVOICES, USERS, REASON_CODES, seeded, pick } from '@tajwal/seed-data'
import { fmtDate } from '../../lib/format'
import { cn } from '../../lib/utils'
import type { ScreenDef } from '../../nav/screens'
import { usePage } from '../../api/query-plumbing'

// ── Entity picker & synthetic change history — §7.4 audit explorer ────────

type EntityType = 'موظف' | 'عقد' | 'يوم دوام' | 'قسيمة' | 'فاتورة' | 'قاعدة'
const ENTITY_TYPES: { type: EntityType; icon: React.ReactNode }[] = [
  { type: 'موظف', icon: <User className="w-3.5 h-3.5" /> },
  { type: 'عقد', icon: <FileText className="w-3.5 h-3.5" /> },
  { type: 'يوم دوام', icon: <CalendarDays className="w-3.5 h-3.5" /> },
  { type: 'قسيمة', icon: <Receipt className="w-3.5 h-3.5" /> },
  { type: 'فاتورة', icon: <FileSpreadsheet className="w-3.5 h-3.5" /> },
  { type: 'قاعدة', icon: <SlidersHorizontal className="w-3.5 h-3.5" /> },
]

type EntityInstance = { key: string; label: string; sub: string; type: EntityType }

const RULES = [
  { code: 'RULE-OT1', name: 'قاعدة الإضافي العادي — الفوسفات', scope: 'JPMC · كل الأقسام', version: 'v3' },
  { code: 'RULE-PH', name: 'قاعدة بدل العطلة الرسمية (2×)', scope: 'كل المواقع', version: 'v5' },
  { code: 'RULE-FRI', name: 'منع الازدواج — الجمعة داخل بلوك العيد', scope: 'كل المواقع', version: 'v2' },
  { code: 'RULE-SS', name: 'قاعدة تجميع أيام تغطية الضمان', scope: 'الشت داون (حشد موسمي)', version: 'v4' },
  { code: 'RULE-REST', name: 'قاعدة استحقاق يوم الراحة (1.5×)', scope: 'كل المواقع', version: 'v3' },
  { code: 'RULE-SPECIAL', name: 'قاعدة وجه الشهر الخاص', scope: 'سمنترا / الفوسفات', version: 'v2' },
]

const ATT_DAYS = ['2026-08-24', '2026-08-25', '2026-08-26']

function buildInstances(type: EntityType): EntityInstance[] {
  if (type === 'موظف') return EMPLOYEES.map((e) => ({ key: e.jobNo, label: e.name, sub: `#${e.jobNo} · ${siteById(e.siteId).name}`, type }))
  if (type === 'عقد') return EMPLOYEES.flatMap((e) => e.contracts.map((c) => ({ key: c.id, label: `${e.name} — ${c.id}`, sub: `${siteById(c.siteId).name} · ${c.attendanceType}`, type })))
  if (type === 'يوم دوام') return EMPLOYEES.slice(0, 40).flatMap((e) => ATT_DAYS.map((d) => ({ key: `${e.jobNo}|${d}`, label: `${e.name} — ${fmtDate(d)}`, sub: `${siteById(e.siteId).name} · ${e.department}`, type })))
  if (type === 'قسيمة') return PAYSLIPS.map((p) => ({ key: p.id, label: `قسيمة ${p.name}`, sub: `${p.period} · ${p.status}`, type }))
  if (type === 'فاتورة') return INVOICES.map((i) => ({ key: i.id, label: `${i.id} — ${i.clientName}`, sub: `${i.period} · ${i.status}`, type }))
  return RULES.map((r) => ({ key: r.code, label: r.name, sub: `${r.scope} · ${r.version}`, type }))
}

type Action = 'إنشاء' | 'تعديل' | 'اعتماد' | 'رفض' | 'إقفال' | 'إعادة فتح' | 'تجاوز يدوي' | 'إصدار' | 'تفعيل'
const ALL_ACTIONS: Action[] = ['إنشاء', 'تعديل', 'اعتماد', 'رفض', 'إقفال', 'إعادة فتح', 'تجاوز يدوي', 'إصدار', 'تفعيل']

const ACTIONS_BY_TYPE: Record<EntityType, Action[]> = {
  'موظف': ['تعديل', 'تعديل', 'اعتماد'],
  'عقد': ['تعديل', 'تعديل', 'إقفال'],
  'يوم دوام': ['تعديل', 'اعتماد', 'رفض', 'تعديل'],
  'قسيمة': ['تعديل', 'اعتماد', 'إقفال', 'إعادة فتح'],
  'فاتورة': ['تعديل', 'إصدار', 'تعديل'],
  'قاعدة': ['تعديل', 'تعديل', 'تفعيل'],
}
const FIELDS_BY_TYPE: Record<EntityType, string[]> = {
  'موظف': ['الحالة', 'القسم', 'رقم الآيبان', 'الجنسية', 'التاغات'],
  'عقد': ['سعر العقد', 'سعر الفوترة', 'مؤهل للإضافي', 'حالة العقد'],
  'يوم دوام': ['الساعات', 'نوع اليوم', 'المصدر', 'ملاحظة'],
  'قسيمة': ['الإجمالي', 'الاستقطاعات', 'الصافي', 'الحالة'],
  'فاتورة': ['الإجمالي', 'حالة الفاتورة', 'تاريخ الاستحقاق'],
  'قاعدة': ['المعامل', 'الأولوية', 'النطاق'],
}
const TONE_BY_ACTION: Record<Action, 'blue' | 'emerald' | 'red' | 'amber' | 'slate'> = {
  'إنشاء': 'blue', 'تعديل': 'amber', 'اعتماد': 'emerald', 'رفض': 'red', 'إقفال': 'slate',
  'إعادة فتح': 'blue', 'تجاوز يدوي': 'red', 'إصدار': 'blue', 'تفعيل': 'emerald',
}

type FieldDiff = { field: string; before: string; after: string }
type AuditEvent = { id: string; at: string; actor: string; action: Action; fields: FieldDiff[]; reason: string | null; reasonCode: string | null }

function hashStr(s: string) { let h = 0; for (let i = 0; i < s.length; i++) h = (h * 31 + s.charCodeAt(i)) >>> 0; return h }

/** DS-11 / DS-51 — an audit diff carries amounts, hours, dates and IBANs as raw
 *  strings. Anything containing Latin digits renders monospace + LTR-isolated. */
const isNumericValue = (v: string) => /\d/.test(v)

function fakeValue(rnd: () => number, field: string): string {
  if (field.includes('سعر') || field.includes('الإجمالي') || field.includes('الصافي') || field.includes('الاستقطاعات')) return (10 + rnd() * 400).toFixed(3)
  if (field.includes('ساعات')) return (rnd() * 12).toFixed(1)
  if (field.includes('حالة') || field === 'الحالة') return pick(rnd, ['نشط', 'معلّق', 'مقفل', 'مسوّدة', 'معتمد'])
  if (field.includes('القسم')) return pick(rnd, ['الإنتاج', 'الصيانة الميكانيكية', 'المستودعات'])
  if (field.includes('مؤهل')) return pick(rnd, ['نعم', 'لا'])
  if (field.includes('الأولوية')) return String(1 + Math.floor(rnd() * 5))
  if (field.includes('تاريخ')) return `2026-0${1 + Math.floor(rnd() * 8)}-1${Math.floor(rnd() * 9)}`
  if (field.includes('آيبان')) return `JO${10 + Math.floor(rnd() * 89)}AHLI${1000000000 + Math.floor(rnd() * 899999999)}`
  return pick(rnd, ['قيمة سابقة', 'قيمة معدَّلة'])
}

function buildEvents(entity: EntityInstance): AuditEvent[] {
  const rnd = seeded(hashStr(entity.key) || 1)
  const actions = ACTIONS_BY_TYPE[entity.type]
  const fields = FIELDS_BY_TYPE[entity.type]
  const n = 4 + Math.floor(rnd() * 5)
  const out: AuditEvent[] = []
  let month = 1 + Math.floor(rnd() * 5)
  let day = 1 + Math.floor(rnd() * 20)
  for (let i = 0; i < n; i++) {
    month = Math.min(8, month + (rnd() < 0.4 ? 1 : 0))
    day = day + 1 + Math.floor(rnd() * 5)
    if (day > 27) day = 1 + Math.floor(rnd() * 10)
    const action: Action = i === 0 ? 'إنشاء' : pick(rnd, actions)
    const fCount = action === 'إنشاء' ? 0 : 1 + Math.floor(rnd() * 2)
    const diffFields: FieldDiff[] = Array.from({ length: fCount }, () => {
      const f = pick(rnd, fields)
      return { field: f, before: fakeValue(rnd, f), after: fakeValue(rnd, f) }
    })
    const hasReason = action === 'رفض' || action === 'إعادة فتح' || action === 'تجاوز يدوي' || (action === 'تعديل' && rnd() < 0.7) || (action === 'اعتماد' && rnd() < 0.4)
    const rc = hasReason ? pick(rnd, REASON_CODES) : null
    out.push({
      id: `EVT-${entity.key}-${i}`,
      at: `2026-${String(month).padStart(2, '0')}-${String(day).padStart(2, '0')} ${String(6 + Math.floor(rnd() * 12)).padStart(2, '0')}:${String(Math.floor(rnd() * 60)).padStart(2, '0')}`,
      actor: pick(rnd, USERS).name,
      action, fields: diffFields,
      reason: hasReason ? (rc?.label ?? 'سبب موثَّق يدوياً') : null,
      reasonCode: rc?.code ?? null,
    })
  }
  return out.sort((a, b) => a.at.localeCompare(b.at))
}

const ALL = 'الكل'

export default function Screen({ screen }: { screen: ScreenDef }) {
  const { page, limit, setPage, resetPage } = usePage()
  const [entityType, setEntityType] = useState<EntityType>('موظف')
  const [search, setSearch] = useState('')
  const [selectedKey, setSelectedKey] = useState<string>(EMPLOYEES[0].jobNo)
  const [actorFilter, setActorFilter] = useState(ALL)
  const [actionFilter, setActionFilter] = useState<string>(ALL)
  const [dateFrom, setDateFrom] = useState('')
  const [dateTo, setDateTo] = useState('')
  const [selectedEventId, setSelectedEventId] = useState<string | null>(null)

  const instances = buildInstances(entityType)
  const filteredInstances = instances.filter((i) => !search.trim() || i.label.includes(search.trim()) || i.sub.includes(search.trim()))
  const selectedInstance = instances.find((i) => i.key === selectedKey) ?? instances[0]

  const changeType = (t: EntityType) => {
    setEntityType(t)
    const first = buildInstances(t)[0]
    setSelectedKey(first?.key ?? '')
    setSelectedEventId(null)
    resetPage()
  }
  const selectInstance = (key: string) => { setSelectedKey(key); setSelectedEventId(null); resetPage() }

  const pagedInstances = filteredInstances.slice((page - 1) * limit, page * limit)

  const events = selectedInstance ? buildEvents(selectedInstance) : []
  const filteredEvents = events.filter((e) =>
    (actorFilter === ALL || e.actor === actorFilter) &&
    (actionFilter === ALL || e.action === actionFilter) &&
    (!dateFrom || e.at.slice(0, 10) >= dateFrom) &&
    (!dateTo || e.at.slice(0, 10) <= dateTo),
  )
  const selectedEvent = filteredEvents.find((e) => e.id === selectedEventId) ?? filteredEvents[filteredEvents.length - 1] ?? null

  const timelineItems = filteredEvents.map((ev) => ({
    time: ev.at,
    title: (
      <button
        onClick={() => setSelectedEventId(ev.id)}
        className={cn('text-xs font-bold bg-transparent border-0 p-0 cursor-pointer transition hover:text-blue-600 hover:underline underline-offset-2',
          selectedEvent?.id === ev.id ? 'text-blue-700 underline' : 'text-slate-800')}
      >
        {ev.action}
      </button>
    ),
    actor: ev.actor,
    body: (
      <span>
        {ev.fields.length > 0 ? <><span className="num">{ev.fields.length}</span> حقل متغيّر</> : 'بلا تغيير حقول مباشر'}
        {ev.reason ? <span className="text-slate-500"> — سبب: {ev.reason}</span> : ev.action === 'تعديل' ? <span className="text-red-500 font-semibold"> — بلا سبب موثَّق</span> : null}
      </span>
    ),
    tone: TONE_BY_ACTION[ev.action],
  }))

  return (
    <Page
      screen={screen}
      icon={<History className="w-4 h-4" />}
      toolbar={
        <>
          <Control label="الفاعل"><ControlSelect value={actorFilter} onChange={(e) => { setActorFilter(e.target.value); resetPage() }}><option value={ALL}>الكل</option>{USERS.map((u) => <option key={u.id} value={u.name}>{u.name}</option>)}</ControlSelect></Control>
          <Control label="نوع الإجراء"><ControlSelect value={actionFilter} onChange={(e) => { setActionFilter(e.target.value); resetPage() }}><option value={ALL}>كل الإجراءات</option>{ALL_ACTIONS.map((a) => <option key={a}>{a}</option>)}</ControlSelect></Control>
          <Control label="من"><input type="date" value={dateFrom} onChange={(e) => { setDateFrom(e.target.value); resetPage() }} className="text-xs bg-transparent border-0 focus:ring-0 p-0" /></Control>
          <Control label="إلى"><input type="date" value={dateTo} onChange={(e) => { setDateTo(e.target.value); resetPage() }} className="text-xs bg-transparent border-0 focus:ring-0 p-0" /></Control>
        </>
      }
    >
      <div className="flex-1 flex gap-3 min-h-0">
        {/* Entity picker */}
        <div className="w-[300px] shrink-0 flex flex-col gap-2 min-h-0">
          <div className="grid grid-cols-3 gap-1 shrink-0">
            {ENTITY_TYPES.map((t) => (
              <button
                key={t.type} onClick={() => changeType(t.type)}
                className={cn('flex flex-col items-center gap-1 rounded border px-1.5 py-1.5 text-[10px] font-bold transition',
                  entityType === t.type ? 'bg-blue-600 border-blue-600 text-white' : 'bg-white border-slate-200 text-slate-600 hover:bg-slate-50')}
              >
                {t.icon}{t.type}
              </button>
            ))}
          </div>
          <div className="flex items-center gap-1.5 bg-white border border-slate-300 rounded px-2 py-1.5 shrink-0">
            <Search className="w-3.5 h-3.5 text-slate-400" />
            <input value={search} onChange={(e) => { setSearch(e.target.value); resetPage() }} placeholder="بحث بالاسم أو الرقم…" className="text-xs flex-1 outline-none" />
          </div>
          <Card title={`سجلات — ${entityType}`} bodyClass="p-0 flex-1 min-h-0" className="flex-1 min-h-0 flex flex-col" footer={<div className="flex items-center justify-between gap-2"><RowCount n={filteredInstances.length} label="سجل" /><Pager page={page} limit={limit} totalRowCount={filteredInstances.length} onPage={setPage} /></div>}>
            <div className="overflow-y-auto h-full divide-y divide-slate-100">
              {pagedInstances.map((i) => (
                <button key={i.key} onClick={() => selectInstance(i.key)} className={cn('w-full text-right px-2.5 py-2 hover:bg-slate-50 transition', selectedKey === i.key && 'bg-blue-50')}>
                  <div className="text-[11px] font-bold text-slate-800 truncate">{i.label}</div>
                  <div className="text-[10px] text-slate-400 truncate">{i.sub}</div>
                </button>
              ))}
            </div>
          </Card>
        </div>

        {/* Timeline rail */}
        <div className="w-[380px] shrink-0 flex flex-col gap-2 min-h-0">
          <Card
            title={selectedInstance ? `الخط الزمني — ${selectedInstance.label}` : 'الخط الزمني'}
            icon={<History className="w-3.5 h-3.5" />} refId="§7.4 · AD-3"
            className="flex-1 min-h-0 flex flex-col" bodyClass="flex-1 min-h-0 overflow-y-auto"
            footer={<RowCount n={filteredEvents.length} label="حدث ضمن نطاق التصفية" />}
          >
            {filteredEvents.length === 0 ? (
              <div className="text-[11px] text-slate-400 text-center py-8">لا أحداث ضمن نطاق التصفية الحالي</div>
            ) : (
              <Timeline items={timelineItems} />
            )}
          </Card>
        </div>

        {/* Diff detail */}
        <div className="flex-1 min-w-0 flex flex-col gap-2 min-h-0">
          {!selectedEvent ? (
            <Card className="flex-1 min-h-0 flex items-center justify-center">
              <div className="text-center text-slate-400">
                <GitCompare className="w-6 h-6 mx-auto mb-1.5" />
                <div className="text-xs font-bold text-slate-500">اختر سجلاً ثم حدثاً من الخط الزمني</div>
              </div>
            </Card>
          ) : (
            <Card title="تفاصيل الحدث" icon={<GitCompare className="w-3.5 h-3.5" />} className="flex-1 min-h-0 flex flex-col overflow-y-auto">
              <div className="grid grid-cols-4 gap-2 text-[11px] bg-slate-50 border border-slate-200 rounded p-2 shrink-0">
                <Stat label="الإجراء" value={<Badge tone={TONE_BY_ACTION[selectedEvent.action]}>{selectedEvent.action}</Badge>} />
                <Stat label="الفاعل" value={selectedEvent.actor} />
                <Stat label="التاريخ والوقت" value={<span className="num">{selectedEvent.at}</span>} />
                <Stat label="رمز السبب" value={selectedEvent.reasonCode ? <Badge tone="emerald">{selectedEvent.reasonCode}</Badge> : <Badge tone="red">بدون سبب</Badge>} />
              </div>
              {selectedEvent.reason && (
                <Callout tone="slate" title="السبب المسجَّل" icon={<ListFilter className="w-3.5 h-3.5" />}>{selectedEvent.reason}</Callout>
              )}
              <div className="text-[10px] font-bold text-slate-500 flex items-center gap-1.5 mt-1"><GitCompare className="w-3 h-3" />فرق الحقول — قبل / بعد</div>
              <DataTable
                cols={[
                  { key: 'field', header: 'الحقل', render: (f) => f.field },
                  { key: 'before', header: 'قبل', render: (f) => <span className={cn('text-slate-400 line-through decoration-slate-300', isNumericValue(f.before) && 'num')}>{f.before}</span> },
                  { key: 'after', header: 'بعد', render: (f) => <span className={cn('font-bold text-slate-800', isNumericValue(f.after) && 'num')}>{f.after}</span> },
                ] as Col<FieldDiff>[]}
                rows={selectedEvent.fields}
                rowKey={(f, i) => `${f.field}-${i}`}
                empty="هذا الإجراء لم يغيّر أي حقل مباشر"
              />
            </Card>
          )}

          <Callout tone="blue" icon={<ShieldCheck className="w-3.5 h-3.5" />} title="التعامل مع الأدلة والاحتفاظ (§7.4 · AD-3)" className="shrink-0">
            السجلات دليل قضائي محتمل — لا حذف فعلي، والتدقيق تراكمي (append-only) لا يُكتب فوقه. دقائق الجهاز الفعلية تُحفظ حرفياً دون تقريب (FR-ATT-14). النظام يدعم احتفاظاً غير محدود؛ مدة الاحتفاظ الفعلية سياسة العميل وحده (س35) وليست قيداً تقنياً.
          </Callout>
        </div>
      </div>
    </Page>
  )
}
