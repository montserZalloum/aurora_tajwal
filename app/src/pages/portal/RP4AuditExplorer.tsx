import { useMemo, useState } from 'react'
import {
  History, Search, User, FileText, CalendarDays, Receipt, FileSpreadsheet, SlidersHorizontal,
  ShieldCheck, GitCompare, ListFilter,
} from 'lucide-react'
import { RULE_SET_STATUS_LABEL_AR } from '@tajwal/contracts'
import { Page, Control, ControlSelect, Timeline } from '../../ui/Page'
import { Card, Callout } from '../../ui/Card'
import { DataTable, RowCount, type Col } from '../../ui/DataTable'
import { Pager } from '../../ui/Pager'
import { Badge } from '../../ui/Badge'
import { Stat } from '../../ui/Field'
import { EMPLOYEES, siteById, PAYSLIPS, INVOICES, USERS } from '@tajwal/seed-data'
import { fmtDate } from '../../lib/format'
import { cn } from '../../lib/utils'
import type { ScreenDef } from '../../nav/screens'
import { usePage } from '../../api/query-plumbing'
import { useAudit, type AuditEventRow } from '../../api/audit'
import { useRuleSets } from '../../api/rules'

// ── Entity picker & paged audit history — §7.4 audit explorer ─────────────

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

const ATT_DAYS = ['2026-08-24', '2026-08-25', '2026-08-26']

/**
 * R2-002 (rules-engine QA run 02): the «قاعدة» (rule) picker used to be a hardcoded
 * 6-row `RULES` demo list — `RULE-OT1`/`RULE-PH`/… — none of which is a real
 * `rule_set.id` (real ids are ULIDs), so no activator, author or auditor could ever
 * point this screen at a real rule set's fork/edit/completeness/acknowledge/retire/
 * rebase trail (the same "demo data instead of the live DB" root cause RE-003 was
 * filed and fixed for on A-10's targeting pickers). `ruleInstances` reads the live
 * `GET /rule-sets` list instead (`useRuleSets()`, unpaged — `OPTION_PAGE`'s 500-row
 * cap, the same "a picker, not a report" convention every other option-style list in
 * this app uses), keyed by the REAL `rule_set.id` the API's own `entity_id` expects.
 */
function buildInstances(type: EntityType, ruleInstances: EntityInstance[]): EntityInstance[] {
  if (type === 'موظف') return EMPLOYEES.map((e) => ({ key: e.jobNo, label: e.name, sub: `#${e.jobNo} · ${siteById(e.siteId).name}`, type }))
  if (type === 'عقد') return EMPLOYEES.flatMap((e) => e.contracts.map((c) => ({ key: c.id, label: `${e.name} — ${c.id}`, sub: `${siteById(c.siteId).name} · ${c.attendanceType}`, type })))
  if (type === 'يوم دوام') return EMPLOYEES.slice(0, 40).flatMap((e) => ATT_DAYS.map((d) => ({ key: `${e.jobNo}|${d}`, label: `${e.name} — ${fmtDate(d)}`, sub: `${siteById(e.siteId).name} · ${e.department}`, type })))
  if (type === 'قسيمة') return PAYSLIPS.map((p) => ({ key: p.id, label: `قسيمة ${p.name}`, sub: `${p.period} · ${p.status}`, type }))
  if (type === 'فاتورة') return INVOICES.map((i) => ({ key: i.id, label: `${i.id} — ${i.clientName}`, sub: `${i.period} · ${i.status}`, type }))
  return ruleInstances
}

type Action =
  | 'إنشاء' | 'تعديل' | 'اعتماد' | 'رفض' | 'إقفال' | 'إعادة فتح' | 'تجاوز يدوي' | 'إصدار' | 'تفعيل'
  // R2-002: the four verbs migration 0720 added to `audit_event.action`'s own CHECK
  // constraint (RE-006), plus `fork`/`archive` — real, distinct actions this run
  // confirmed by SQL, none of which `ACTION_LABELS` mapped before this fix (every one
  // fell through to the generic «تعديل», indistinguishable from an ordinary edit).
  | 'تفريع' | 'أرشفة' | 'تشغيل فحص' | 'إقرار' | 'سحب' | 'إعادة بناء'
const ALL_ACTIONS: Action[] = [
  'إنشاء', 'تعديل', 'اعتماد', 'رفض', 'إقفال', 'إعادة فتح', 'تجاوز يدوي', 'إصدار', 'تفعيل',
  'تفريع', 'أرشفة', 'تشغيل فحص', 'إقرار', 'سحب', 'إعادة بناء',
]

const TONE_BY_ACTION: Record<Action, 'blue' | 'emerald' | 'red' | 'amber' | 'slate'> = {
  'إنشاء': 'blue', 'تعديل': 'amber', 'اعتماد': 'emerald', 'رفض': 'red', 'إقفال': 'slate',
  'إعادة فتح': 'blue', 'تجاوز يدوي': 'red', 'إصدار': 'blue', 'تفعيل': 'emerald',
  'تفريع': 'blue', 'أرشفة': 'slate', 'تشغيل فحص': 'blue', 'إقرار': 'emerald', 'سحب': 'slate', 'إعادة بناء': 'blue',
}

type FieldDiff = { field: string; before: string; after: string }
type AuditEvent = { id: string; at: string; actor: string; action: Action; fields: FieldDiff[]; reason: string | null; reasonCode: string | null }

/** DS-11 / DS-51 — an audit diff carries amounts, hours, dates and IBANs as raw
 *  strings. Anything containing Latin digits renders monospace + LTR-isolated. */
const isNumericValue = (v: string) => /\d/.test(v)

const ACTION_LABELS: Record<string, Action> = {
  create: 'إنشاء', created: 'إنشاء', update: 'تعديل', updated: 'تعديل', edit: 'تعديل',
  approve: 'اعتماد', approved: 'اعتماد', reject: 'رفض', rejected: 'رفض',
  close: 'إقفال', closed: 'إقفال', reopen: 'إعادة فتح', reopened: 'إعادة فتح',
  override: 'تجاوز يدوي', apply: 'تفعيل', applied: 'تفعيل', issue: 'إصدار', issued: 'إصدار',
  // R2-002: fork/archive were already real actions this run confirmed by SQL;
  // run/acknowledge/retire/rebase are migration 0720's four new verbs (RE-006) — none
  // of these six was in this map before, so every one fell through to «تعديل».
  fork: 'تفريع', archive: 'أرشفة', run: 'تشغيل فحص', acknowledge: 'إقرار',
  retire: 'سحب', rebase: 'إعادة بناء',
}

const ENTITY_API_TYPES: Record<EntityType, string> = {
  'موظف': 'person',
  'عقد': 'employment_contract',
  'يوم دوام': 'attendance_day',
  'قسيمة': 'payslip',
  'فاتورة': 'invoice',
  'قاعدة': 'rule_set',
}

function actionLabel(action: string): Action {
  return ACTION_LABELS[action.toLowerCase()] ?? 'تعديل'
}

function displayValue(value: unknown): string {
  if (typeof value === 'string') return value
  if (value === null || value === undefined) return '—'
  if (typeof value === 'number' || typeof value === 'boolean') return String(value)
  return JSON.stringify(value)
}

function fieldDiffs(before: Record<string, unknown> | null, after: Record<string, unknown> | null): FieldDiff[] {
  const keys = new Set([...Object.keys(before ?? {}), ...Object.keys(after ?? {})])
  return [...keys]
    .filter((key) => JSON.stringify(before?.[key]) !== JSON.stringify(after?.[key]))
    .map((field) => ({ field, before: displayValue(before?.[field]), after: displayValue(after?.[field]) }))
}

function auditEvent(row: AuditEventRow): AuditEvent {
  return {
    id: row.id,
    at: row.at,
    actor: row.actor_id ?? '—',
    action: actionLabel(row.action),
    fields: fieldDiffs(row.before, row.after),
    reason: row.reason,
    reasonCode: row.reason_code_id,
  }
}

const ALL = 'الكل'

export default function Screen({ screen }: { screen: ScreenDef }) {
  const auditPage = usePage('audit')
  const [entityType, setEntityType] = useState<EntityType>('موظف')
  const [search, setSearch] = useState('')
  const [selectedKey, setSelectedKey] = useState<string>(EMPLOYEES[0].jobNo)
  const [actorFilter, setActorFilter] = useState(ALL)
  const [actionFilter, setActionFilter] = useState<string>(ALL)
  const [dateFrom, setDateFrom] = useState('')
  const [dateTo, setDateTo] = useState('')
  const [selectedEventId, setSelectedEventId] = useState<string | null>(null)

  // R2-002: the live `rule_set` rows the «قاعدة» picker reads instead of the old
  // hardcoded `RULES` demo list. Unpaged (`useRuleSets()`'s own `OPTION_PAGE` default,
  // 500 rows) — a picker, not a report.
  const ruleSetsQuery = useRuleSets()
  const ruleInstances = useMemo<EntityInstance[]>(
    () => (ruleSetsQuery.data?.rows ?? []).map((row) => ({
      key: row.id,
      label: row.name,
      sub: `${RULE_SET_STATUS_LABEL_AR[row.status]} · v${row.version}`,
      type: 'قاعدة',
    })),
    [ruleSetsQuery.data],
  )

  const instances = buildInstances(entityType, ruleInstances)
  const filteredInstances = instances.filter((i) => !search.trim() || i.label.includes(search.trim()) || i.sub.includes(search.trim()))
  const selectedInstance = instances.find((i) => i.key === selectedKey) ?? instances[0]

  const auditQuery = useAudit({
    entity_type: ENTITY_API_TYPES[entityType],
    entity_id: selectedInstance?.key,
    actor_id: actorFilter === ALL ? undefined : actorFilter,
    from: dateFrom || undefined,
    to: dateTo || undefined,
    page: auditPage.page,
    limit: auditPage.limit,
  })

  const changeType = (t: EntityType) => {
    setEntityType(t)
    const first = buildInstances(t, ruleInstances)[0]
    setSelectedKey(first?.key ?? '')
    setSelectedEventId(null)
    auditPage.resetPage()
  }
  const selectInstance = (key: string) => { setSelectedKey(key); setSelectedEventId(null); auditPage.resetPage() }

  const events = (auditQuery.data?.rows ?? []).map(auditEvent)

  const filteredEvents = events.filter((e) =>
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
          <Control label="الفاعل"><ControlSelect value={actorFilter} onChange={(e) => { setActorFilter(e.target.value); auditPage.resetPage() }}><option value={ALL}>الكل</option>{USERS.map((u) => <option key={u.id} value={u.id}>{u.name}</option>)}</ControlSelect></Control>
          <Control label="نوع الإجراء"><ControlSelect value={actionFilter} onChange={(e) => { setActionFilter(e.target.value); auditPage.resetPage() }}><option value={ALL}>كل الإجراءات</option>{ALL_ACTIONS.map((a) => <option key={a}>{a}</option>)}</ControlSelect></Control>
          <Control label="من"><input type="date" value={dateFrom} onChange={(e) => { setDateFrom(e.target.value); auditPage.resetPage() }} className="text-xs bg-transparent border-0 focus:ring-0 p-0" /></Control>
          <Control label="إلى"><input type="date" value={dateTo} onChange={(e) => { setDateTo(e.target.value); auditPage.resetPage() }} className="text-xs bg-transparent border-0 focus:ring-0 p-0" /></Control>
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
            <input value={search} onChange={(e) => setSearch(e.target.value)} placeholder="بحث بالاسم أو الرقم…" className="text-xs flex-1 outline-none" />
          </div>
          <Card title={`سجلات — ${entityType}`} bodyClass="p-0 flex-1 min-h-0" className="flex-1 min-h-0 flex flex-col" footer={<RowCount n={filteredInstances.length} label="سجل" />}>
            <div className="overflow-y-auto h-full divide-y divide-slate-100">
              {filteredInstances.map((i) => (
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
            footer={(
              <div className="flex items-center justify-between gap-2">
                <RowCount n={auditQuery.data?.total_row_count ?? 0} label="حدث ضمن نطاق التصفية" />
                <Pager
                  page={auditPage.page}
                  limit={auditPage.limit}
                  totalRowCount={auditQuery.data?.total_row_count ?? 0}
                  onPage={auditPage.setPage}
                />
              </div>
            )}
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
