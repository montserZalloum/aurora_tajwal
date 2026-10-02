import { useEffect, useState } from 'react'
import {
  History, Search, User, Users, FileText, CalendarDays, Receipt, FileSpreadsheet, SlidersHorizontal,
  ShieldCheck, GitCompare, ListFilter, ListChecks,
} from 'lucide-react'
import {
  AUDIT_ACTION_LABEL_AR,
  AUDIT_ACTIONS,
  AUDIT_EXPLORER_KINDS,
  type AuditExplorerKind,
} from '@tajwal/contracts'
import { Page, Control, ControlSelect, Timeline } from '../../ui/Page'
import { Card, Callout } from '../../ui/Card'
import { DataTable, RowCount, type Col } from '../../ui/DataTable'
import { Pager } from '../../ui/Pager'
import { Badge } from '../../ui/Badge'
import { Checkbox, Stat } from '../../ui/Field'
import { fmtDateTime } from '../../lib/format'
import { cn } from '../../lib/utils'
import { messageOf } from '../../lib/api-errors'
import type { ScreenDef } from '../../nav/screens'
import { usePage } from '../../api/query-plumbing'
import { useAuditActors, useAuditDiff, useAuditEntities, useAuditTimeline } from '../../api/audit'
import { auditFieldLabel, auditValueLabel } from './audit-field-labels'

// ── RP-4 · the audit explorer (spec §2.7, R-12/A-22) ────────────────────────
// The picker's kinds, an instance search, the server's timeline, and a
// diff the SERVER computes — the client never compares before/after itself, so
// a masked field can never leak through a client-side diff. Reads stay hidden
// until the «show reads» toggle is on (R-12).

const ALL = 'الكل'

const KIND_LABELS: Record<AuditExplorerKind, { label: string; icon: React.ReactNode }> = {
  person: { label: 'موظف', icon: <User className="w-3.5 h-3.5" /> },
  employment_contract: { label: 'عقد', icon: <FileText className="w-3.5 h-3.5" /> },
  attendance_record: { label: 'يوم دوام', icon: <CalendarDays className="w-3.5 h-3.5" /> },
  payslip: { label: 'قسيمة', icon: <Receipt className="w-3.5 h-3.5" /> },
  invoice: { label: 'فاتورة', icon: <FileSpreadsheet className="w-3.5 h-3.5" /> },
  user_account: { label: 'مستخدم', icon: <Users className="w-3.5 h-3.5" /> },
  rule_set: { label: 'قاعدة', icon: <SlidersHorizontal className="w-3.5 h-3.5" /> },
  review_queue_item: { label: 'بند مراجعة', icon: <ListChecks className="w-3.5 h-3.5" /> },
}

const TONE_BY_ACTION: Record<string, 'blue' | 'emerald' | 'red' | 'amber' | 'slate'> = {
  create: 'blue', update: 'amber', approve: 'emerald', reject: 'red', fork: 'blue', archive: 'slate',
  run: 'blue', acknowledge: 'emerald', retire: 'slate', rebase: 'blue', read: 'slate',
  login: 'blue', logout: 'slate', login_failed: 'red', export: 'blue', import: 'amber', merge: 'amber',
  suspend: 'amber', deactivate: 'red', flip: 'amber', confirm: 'emerald', unconfirm: 'red', void: 'red',
  apply: 'emerald', activate: 'emerald',
}

function actionLabel(action: string): string {
  return AUDIT_ACTION_LABEL_AR[action as keyof typeof AUDIT_ACTION_LABEL_AR] ?? action
}

/** The server's specific name for the act (a T-7 «إقرار» stored as `update`), else the action. */
function eventActionLabel(event: { action: string; action_detail_ar?: string | null }): string {
  return event.action_detail_ar ?? actionLabel(event.action)
}

/** User-reference columns that do not end in `_id` but still hold a bare id. */
const USER_REF_FIELDS = new Set(['assigned_to', 'resolved_by'])

type FieldDiff = { field: string; label: string | null; before: React.ReactNode; after: React.ReactNode }

const ULID_RE = /^[0-9A-HJKMNP-TV-Z]{26}$/
const IDENTIFIER_PLACEHOLDER = '(معرّف)'

/** Candidate label keys a diff document may carry beside an id column. */
const ID_LABEL_KEYS: Readonly<Record<string, readonly string[]>> = {
  person_id: ['person_name_ar', 'name_ar', 'person_name'],
  site_id: ['site_name_ar', 'site_name'],
  client_id: ['client_name_ar', 'client_name'],
  department_id: ['department_name_ar', 'department_name'],
  work_package_id: ['work_package_name_ar', 'work_package_name'],
  actor_id: ['actor_name', 'actor_display_name', 'display_name'],
  created_by: ['created_by_name', 'actor_name', 'display_name'],
  updated_by: ['updated_by_name', 'actor_name', 'display_name'],
}

function documentLabel(document: Record<string, unknown> | undefined, field: string): string | null {
  if (!document) return null
  const candidates = [
    field.replace(/_id$/, '_name_ar'),
    field.replace(/_id$/, '_name'),
    ...(ID_LABEL_KEYS[field] ?? []),
  ]
  for (const key of candidates) {
    const value = document[key]
    if (typeof value === 'string' && value !== '' && !ULID_RE.test(value)) return value
  }
  return null
}

function displayValue(value: unknown): string {
  if (value === null || value === undefined) return '—'
  if (typeof value === 'string') return value
  if (typeof value === 'number' || typeof value === 'boolean') return String(value)
  return JSON.stringify(value)
}

/** An id column never shows a bare ULID: the document's own label, else «(معرّف)»; a
 *  mapped code word (a queue status or decision) shows its Arabic name. */
function idValue(
  entityType: string,
  field: string,
  raw: unknown,
  document: Record<string, unknown> | undefined,
): React.ReactNode {
  if ((field.endsWith('_id') || USER_REF_FIELDS.has(field)) && typeof raw === 'string' && ULID_RE.test(raw)) {
    return documentLabel(document, field) ?? <span className="num text-slate-400">{IDENTIFIER_PLACEHOLDER}</span>
  }
  return auditValueLabel(entityType, field, raw) ?? displayValue(raw)
}

/** Debounce the instance search so typing does not fire one request per keystroke. */
function useDebouncedValue<T>(value: T, delay: number): T {
  const [debounced, setDebounced] = useState(value)
  useEffect(() => {
    const handle = setTimeout(() => setDebounced(value), delay)
    return () => clearTimeout(handle)
  }, [value, delay])
  return debounced
}

export default function Screen({ screen }: { screen: ScreenDef }) {
  const auditPage = usePage('audit')
  const [viewMode, setViewMode] = useState<'entity' | 'actor'>('entity')
  const [entityType, setEntityType] = useState<AuditExplorerKind>('person')
  const [search, setSearch] = useState('')
  const debouncedSearch = useDebouncedValue(search, 300)
  const [selectedKey, setSelectedKey] = useState('')
  const [actorFilter, setActorFilter] = useState(ALL)
  const [actionFilter, setActionFilter] = useState(ALL)
  const [dateFrom, setDateFrom] = useState('')
  const [dateTo, setDateTo] = useState('')
  const [includeReads, setIncludeReads] = useState(false)
  const [selectedEventId, setSelectedEventId] = useState<string | null>(null)

  // A-22 wins over R2-002: all seven kinds use the entity instance search.
  const entityQuery = useAuditEntities(entityType, debouncedSearch, viewMode === 'entity')
  const actorsQuery = useAuditActors(viewMode === 'actor')

  const instances = entityQuery.data?.rows ?? []
  const selectedInstance = instances.find((entry) => entry.id === selectedKey) ?? instances[0]
  const entityTotal = entityQuery.data?.total_row_count ?? 0
  const entityTruncated = entityQuery.data ? entityTotal > instances.length : false
  const actorModeReady = actorFilter !== ALL && actionFilter !== ALL

  // Entity mode is instance-bound. Actor mode uses the API's actor + action path and needs no entity.
  const timelineQuery = useAuditTimeline({
    entity_type: viewMode === 'entity' ? entityType : undefined,
    entity_id: viewMode === 'entity' ? selectedInstance?.id : undefined,
    actor_id: actorFilter === ALL ? undefined : actorFilter,
    action: actionFilter === ALL ? undefined : actionFilter,
    from: dateFrom || undefined,
    to: dateTo || undefined,
    include_reads: includeReads,
    page: auditPage.page,
    limit: auditPage.limit,
    enabled: viewMode === 'entity' ? selectedInstance !== undefined : actorModeReady,
  })

  const events = timelineQuery.data?.rows ?? []
  const selectedEvent = events.find((event) => event.id === selectedEventId) ?? events[0] ?? null
  const diffQuery = useAuditDiff(selectedEvent?.id)
  const diff = diffQuery.data
  const diffRows: FieldDiff[] = (diff?.changed_fields ?? []).map((field) => ({
    field,
    label: auditFieldLabel(selectedEvent?.entity_type ?? entityType, field),
    before: idValue(selectedEvent?.entity_type ?? entityType, field, diff?.before[field], diff?.before),
    after: idValue(selectedEvent?.entity_type ?? entityType, field, diff?.after[field], diff?.after),
  }))

  // Reset selections and paging when switching the entity source or view mode.
  useEffect(() => {
    setSelectedKey('')
    setSelectedEventId(null)
    auditPage.resetPage()
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [entityType, viewMode])

  const changeType = (kind: AuditExplorerKind) => setEntityType(kind)
  const selectInstance = (id: string) => { setSelectedKey(id); setSelectedEventId(null); auditPage.resetPage() }

  const timelineItems = events.map((event) => ({
    time: <span className="num">{fmtDateTime(event.at)}</span>,
    title: (
      <button
        data-testid="rp4-event-row"
        data-row-key={event.id}
        onClick={() => setSelectedEventId(event.id)}
        className={cn('text-xs font-bold bg-transparent border-0 p-0 cursor-pointer transition hover:text-blue-600 hover:underline underline-offset-2',
          selectedEvent?.id === event.id ? 'text-blue-700 underline' : 'text-slate-800')}
      >
        <span>{event.entity_type_label_ar}</span><span className="mx-1 text-slate-400">·</span><span>{eventActionLabel(event)}</span>
      </button>
    ),
    actor: event.actor_display_name ?? '—',
    body: event.reason_name_ar
      ? <span className="text-slate-500">السبب: {event.reason_name_ar}</span>
      : event.reason ? <span className="text-slate-500">السبب: {event.reason}</span> : null,
    tone: TONE_BY_ACTION[event.action] ?? 'slate',
  }))

  return (
    <Page
      screen={screen}
      icon={<History className="w-4 h-4" />}
      toolbar={
        <>
          <Control label="طريقة العرض"><ControlSelect aria-label="طريقة العرض" value={viewMode} onChange={(e) => { setViewMode(e.target.value as 'entity' | 'actor'); auditPage.resetPage() }}><option value="entity">حسب السجل</option><option value="actor">حسب الفاعل</option></ControlSelect></Control>
          {viewMode === 'entity' && (
            <>
              <Control label="النوع">
                <div className="flex flex-wrap gap-1">
                  {AUDIT_EXPLORER_KINDS.map((kind) => (
                    <button
                      key={kind} data-testid={`rp4-kind-${kind.replaceAll('_', '-')}`} onClick={() => changeType(kind)}
                      className={cn('flex items-center gap-1 rounded border px-1.5 py-1 text-[10px] font-bold transition',
                        entityType === kind ? 'bg-blue-600 border-blue-600 text-white' : 'bg-white border-slate-200 text-slate-600 hover:bg-slate-50')}
                    >
                      {KIND_LABELS[kind].icon}{KIND_LABELS[kind].label}
                    </button>
                  ))}
                </div>
              </Control>
              <Control label="بحث">
                <span className="flex items-center gap-1.5">
                  <Search className="w-3.5 h-3.5 text-slate-400" />
                  <input data-testid="rp4-search" aria-label="بحث" value={search} onChange={(e) => setSearch(e.target.value)} placeholder="بحث بالاسم أو الرقم…" className="text-xs w-40 outline-none bg-transparent" />
                </span>
              </Control>
            </>
          )}
          <Control label="الفاعل"><ControlSelect aria-label="الفاعل" value={actorFilter} onChange={(e) => { setActorFilter(e.target.value); auditPage.resetPage() }}><option value={ALL}>الكل</option>{(actorsQuery.data?.rows ?? []).map((actor) => <option key={actor.id} value={actor.id}>{actor.display_name}</option>)}</ControlSelect></Control>
          <Control label="نوع الإجراء"><ControlSelect aria-label="نوع الإجراء" value={actionFilter} onChange={(e) => { setActionFilter(e.target.value); auditPage.resetPage() }}><option value={ALL}>كل الإجراءات</option>{AUDIT_ACTIONS.map((action) => <option key={action} value={action}>{actionLabel(action)}</option>)}</ControlSelect></Control>
          <Control label="من"><input aria-label="من" type="date" value={dateFrom} onChange={(e) => { setDateFrom(e.target.value); auditPage.resetPage() }} className="text-xs bg-transparent border-0 focus:ring-0 p-0 num" /></Control>
          <Control label="إلى"><input aria-label="إلى" type="date" value={dateTo} onChange={(e) => { setDateTo(e.target.value); auditPage.resetPage() }} className="text-xs bg-transparent border-0 focus:ring-0 p-0 num" /></Control>
          <Control><Checkbox data-testid="rp4-include-reads" label="إظهار أحداث القراءة" checked={includeReads} onChange={(e) => { setIncludeReads(e.target.checked); auditPage.resetPage() }} /></Control>
        </>
      }
    >
      <div className="flex-1 flex gap-3 min-h-0">
        {/* Entity instances for the picked kind */}
        {viewMode === 'entity' && <div className="w-[300px] shrink-0 flex flex-col gap-2 min-h-0">
          <Card title={`سجلات — ${KIND_LABELS[entityType].label}`} bodyClass="p-0 flex-1 min-h-0" className="flex-1 min-h-0 flex flex-col" footer={(
            <div className="flex items-center justify-between gap-2">
              <RowCount n={entityTotal} label="سجل" />
              {entityTruncated && <span className="text-[10px] text-amber-600 font-semibold">تُعرض أول {instances.length}</span>}
            </div>
          )}>
            <div className="overflow-y-auto h-full divide-y divide-slate-100">
              {entityQuery.isError ? (
                <Callout tone="red" title="تعذّر جلب السجلات">{messageOf(entityQuery.error)}</Callout>
              ) : instances.length === 0 ? (
                <div className="text-[11px] text-slate-400 text-center py-8">لا سجلات مطابقة</div>
              ) : instances.map((entry) => (
                <button key={entry.id} data-testid="rp4-instance-row" data-row-key={entry.id} onClick={() => selectInstance(entry.id)} className={cn('w-full text-right px-2.5 py-2 hover:bg-slate-50 transition', selectedInstance?.id === entry.id && 'bg-blue-50')}>
                  <div className="text-[11px] font-bold text-slate-800 truncate">{entry.label_ar}</div>
                </button>
              ))}
            </div>
          </Card>
        </div>}

        {/* Timeline rail */}
        <div className="w-[380px] shrink-0 flex flex-col gap-2 min-h-0">
          <Card
            title={viewMode === 'entity' && selectedInstance ? `الخط الزمني — ${selectedInstance.label_ar}` : viewMode === 'actor' ? 'أحداث الفاعل' : 'الخط الزمني'}
            icon={<History className="w-3.5 h-3.5" />}
            className="flex-1 min-h-0 flex flex-col" bodyClass="flex-1 min-h-0 overflow-y-auto"
            footer={(
              <div className="flex items-center justify-between gap-2">
                <RowCount n={timelineQuery.data?.total_row_count ?? 0} label="حدث" />
                <Pager
                  page={auditPage.page}
                  limit={auditPage.limit}
                  totalRowCount={timelineQuery.data?.total_row_count ?? 0}
                  onPage={auditPage.setPage}
                />
              </div>
            )}
          >
            {timelineQuery.isError ? (
              <Callout tone="red" title="تعذّر جلب الأحداث">{messageOf(timelineQuery.error)}</Callout>
            ) : (viewMode === 'entity' && !selectedInstance) ? (
              <div className="text-[11px] text-slate-400 text-center py-8">اختر سجلاً لعرض خطه الزمني</div>
            ) : (viewMode === 'actor' && !actorModeReady) ? (
              <div className="text-[11px] text-slate-400 text-center py-8">اختر الفاعل ونوع الإجراء لعرض الأحداث</div>
            ) : events.length === 0 ? (
              <div className="text-[11px] text-slate-400 text-center py-8">لا أحداث ضمن نطاق التصفية الحالي</div>
            ) : (
              <Timeline items={timelineItems} />
            )}
          </Card>
        </div>

        {/* Diff detail — the server's own changed-fields projection */}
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
                <Stat label="نوع السجل" value={selectedEvent.entity_type_label_ar} />
                <Stat label="الإجراء" value={<Badge tone={TONE_BY_ACTION[selectedEvent.action] ?? 'slate'}>{eventActionLabel(selectedEvent)}</Badge>} />
                <Stat label="الفاعل" value={selectedEvent.actor_display_name ?? '—'} />
                <Stat label="التاريخ والوقت" value={<span className="num">{fmtDateTime(selectedEvent.at)}</span>} />
                <Stat label="رمز السبب" value={selectedEvent.reason_name_ar ? <Badge tone="emerald">{selectedEvent.reason_name_ar}</Badge> : <Badge tone="red">بدون سبب</Badge>} />
              </div>
              {selectedEvent.reason && (
                <Callout tone="slate" title="السبب المسجَّل" icon={<ListFilter className="w-3.5 h-3.5" />}>{selectedEvent.reason}</Callout>
              )}
              <div className="text-[10px] font-bold text-slate-500 flex items-center gap-1.5 mt-1"><GitCompare className="w-3 h-3" />فرق الحقول — كما حسبه الخادم</div>
              <DataTable
                data-testid="rp4-diff"
                cols={[
                  { key: 'field', header: 'الحقل', render: (row: FieldDiff) => (row.label ?? <span className="num text-slate-500">{row.field}</span>) },
                  { key: 'before', header: 'قبل', render: (row: FieldDiff) => <span className="text-slate-400 line-through decoration-slate-300">{row.before}</span> },
                  { key: 'after', header: 'بعد', render: (row: FieldDiff) => <span className="font-bold text-slate-800">{row.after}</span> },
                ] as Col<FieldDiff>[]}
                rows={diffRows}
                rowKey={(row) => row.field}
                empty={diffQuery.isError ? 'تعذّر جلب فرق الحقول' : 'هذا الإجراء لم يغيّر أي حقل مرئي'}
              />
            </Card>
          )}

          <Callout tone="blue" icon={<ShieldCheck className="w-3.5 h-3.5" />} title="التعامل مع الأدلة والاحتفاظ" className="shrink-0">
            السجلات دليل قضائي محتمل: لا يُحذف سجل ولا يُعدَّل بعد كتابته، ودقائق الجهاز تُحفظ كما وردت دون تقريب. النظام يدعم احتفاظاً غير محدود؛ ومدة الاحتفاظ الفعلية سياسة العميل وحده، وليست قيداً تقنياً فيه.
          </Callout>
        </div>
      </div>
    </Page>
  )
}
