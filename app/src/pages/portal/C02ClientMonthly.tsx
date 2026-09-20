import { useMemo, useState } from 'react'
import {
  CalendarCheck2, ChevronRight, ChevronLeft, CheckCircle2, XCircle,
  ShieldCheck, AlertTriangle, Ban, Users, Lock,
} from 'lucide-react'
import { Page, Control } from '../../ui/Page'
import { Card, Callout, KpiCard } from '../../ui/Card'
import { DataTable, type Col } from '../../ui/DataTable'
import { Num } from '../../ui/Num'
import { Button, IconButton } from '../../ui/Button'
import { Modal } from '../../ui/Modal'
import { Field, Select, Textarea } from '../../ui/Field'
import { Segmented } from '../../ui/Tabs'
import { useReasonCodes } from '../../api/identity'
import { useAct, useBatchApprove, useClientDepartments, useClientSheet, useReject } from '../../api/portal'
import { MONTHS_AR, daysInMonth, isoDay, dayOfWeekAr } from '../../lib/format'
import { cn } from '../../lib/utils'
import { reasonGiven } from '../../lib/reason-text'
import type { ClientSheetRow } from '@tajwal/contracts'
import type { ScreenDef } from '../../nav/screens'

/**
 * C-2 — بوابة العميل: الكشف الشهري (spec §2.10, §5; FR-WFL-2/3; PD-473). Same wire as
 * `C01ClientDaily.tsx` (its header carries the full source list) — `GET
 * /portal/client/sheets/monthly?department_id=&period=`, the same `app/src/api/
 * portal.ts` hooks, the same picker source: `useClientDepartments()` →
 * `GET /portal/client/departments`, the session's own departments already narrowed
 * server-side — no `GET /auth/me` scopes, no `GET /sites/{id}/departments`, no
 * hard-coded site (CONVENTIONS §6). The prototype's `SCOPED_DEPTS`/
 * `OUT_OF_SCOPE_DEPTS`/`buildGridRows`/`employeeByJobNo` fake-data reads are deleted.
 *
 * ## The served rows are per (person, day); the grid groups them client-side
 *
 * `clientSheetResponseSchema` is the SAME shape c01 reads — one row per
 * (person_id, entry_date), not one row per employee — so `total_row_count`/
 * `flagged_count` are PERSON-DAY counts over the whole period (c02.spec.tsx's own
 * header). The per-employee grid below is a PRESENTATIONAL grouping of those rows,
 * exactly the way the prototype's `buildMonthRows` already grouped `buildGridRows`'s
 * day cells — the numbers on the primary button still come from the server envelope,
 * never from counting the grouped rows.
 *
 * ## One row action, one day (FR-WFL-3)
 *
 * A rejection is always "one worker, one day" — never a whole month at once — so the
 * per-employee row's act/reject buttons target that employee's EARLIEST day row in the
 * period (`g.rows[0]` after sorting by `entry_date`), one `POST` per click, same as a
 * single day cell would on C-1. A click-by-click walk through a flagged employee's days
 * is the honest shape for a "no batch endpoint prices a whole employee-month" API —
 * flagged in the task report as a judgement call, not a contradiction.
 */

/** The live month (`yyyy-MM`), computed once off the clock — never a pinned month
 *  (CONVENTIONS §6). */
function currentMonth(): string {
  const now = new Date()
  return `${now.getUTCFullYear()}-${String(now.getUTCMonth() + 1).padStart(2, '0')}`
}
const DEFAULT_PERIOD = currentMonth()

/** A stable reference — `sheet?.rows ?? []` would otherwise mint a fresh empty array
 *  every render the sheet has no data yet, defeating `groups`'s memoization. */
const EMPTY_ROWS: ClientSheetRow[] = []

function periodYearMonth(period: string): { year: number; month: number } {
  const [year, month] = period.split('-').map(Number)
  return { year, month }
}

function periodRange(period: string): { date_from: string; date_to: string } {
  const { year, month } = periodYearMonth(period)
  return { date_from: `${period}-01`, date_to: `${period}-${String(daysInMonth(year, month)).padStart(2, '0')}` }
}

type PersonGroup = {
  personId: string
  personName: string
  rows: ClientSheetRow[]
  totalSeconds: number
  flagReasons: string[]
}

function groupByPerson(rows: ClientSheetRow[]): PersonGroup[] {
  const map = new Map<string, PersonGroup>()
  for (const r of rows) {
    let g = map.get(r.person_id)
    if (!g) {
      g = { personId: r.person_id, personName: r.person_display_name, rows: [], totalSeconds: 0, flagReasons: [] }
      map.set(r.person_id, g)
    }
    g.rows.push(r)
    g.totalSeconds += r.payable_seconds
    for (const f of r.flags) if (!g.flagReasons.includes(f.reason_ar)) g.flagReasons.push(f.reason_ar)
  }
  const groups = [...map.values()]
  for (const g of groups) g.rows.sort((a, b) => a.entry_date.localeCompare(b.entry_date))
  return groups.sort((a, b) => a.personName.localeCompare(b.personName, 'ar'))
}

export default function Screen({ screen }: { screen: ScreenDef }) {
  // PD-473: the session's own departments, already narrowed server-side.
  const departmentsQuery = useClientDepartments()
  const departments = useMemo(() => departmentsQuery.data?.rows ?? [], [departmentsQuery.data])

  const [manualDept, setManualDept] = useState<string | null>(null)
  const [period, setPeriod] = useState(DEFAULT_PERIOD)
  const departmentId = manualDept ?? departments[0]?.id
  const selectedDepartment = departments.find((d) => d.id === departmentId)
  const { year, month } = periodYearMonth(period)
  const dim = daysInMonth(year, month)
  const dayNumbers = useMemo(() => Array.from({ length: dim }, (_, i) => dim - i), [dim]) // day 1 leftmost in RTL DOM order

  const sheetQuery = useClientSheet('monthly', departmentId, period)
  const sheet = sheetQuery.data
  const rows = sheet?.rows ?? EMPTY_ROWS
  const stationId = sheet?.station_id ?? undefined
  const groups = useMemo(() => groupByPerson(rows), [rows])

  const reasonCodesQuery = useReasonCodes('workflow')
  const reasonCodes = reasonCodesQuery.data?.rows ?? []

  const act = useAct(stationId)
  const batchApprove = useBatchApprove(stationId)
  const reject = useReject()

  const [batchOpen, setBatchOpen] = useState(false)
  const [batchReason, setBatchReason] = useState('')
  const [rejectTarget, setRejectTarget] = useState<ClientSheetRow | null>(null)
  const [rejectReasonCodeId, setRejectReasonCodeId] = useState('')
  const [rejectNote, setRejectNote] = useState('')

  const selectedRejectReason = reasonCodes.find((reason) => reason.id === rejectReasonCodeId)
  const rejectNoteTrimmed = rejectNote.trim()
  const rejectNoteRequired = selectedRejectReason?.requires_note === true
  const canReject =
    !!rejectTarget && !!stationId && !!rejectReasonCodeId && !reject.isPending &&
    (!rejectNoteRequired || reasonGiven(rejectNote))

  // N is `pending_count − flagged_count` (this task's own defect (a) — see
  // C01ClientDaily.tsx's header comment on the same fix).
  const approvableCount = sheet ? sheet.pending_count - sheet.flagged_count : 0
  const flaggedCount = sheet?.flagged_count ?? 0

  function openBatch() {
    batchApprove.reset()
    setBatchReason('')
    setBatchOpen(true)
  }
  function confirmBatch() {
    if (!departmentId || !reasonGiven(batchReason)) return
    const { date_from, date_to } = periodRange(period)
    batchApprove.mutate(
      {
        scope: { department_id: departmentId, date_from, date_to },
        filter: { exclude_flagged: true },
        expected_count: approvableCount,
        reason: batchReason.trim(),
        view_receipt_id: sheet?.view_receipt_id ?? undefined,
      },
      { onSuccess: () => setBatchOpen(false) },
    )
  }

  function approveRow(r: ClientSheetRow) {
    act.mutate({ subject_kind: 'attendance_record', subject_ref: r.attendance_record_id, decision: 'approve', note: null })
  }
  function openReject(r: ClientSheetRow) {
    reject.reset()
    setRejectTarget(r)
    setRejectReasonCodeId('')
    setRejectNote('')
  }
  function confirmReject() {
    if (!canReject || !rejectTarget || !stationId || !rejectReasonCodeId) return
    reject.mutate(
      {
        subjectKind: 'attendance_record',
        subjectRef: rejectTarget.attendance_record_id,
        body: { station_id: stationId, reason_code_id: rejectReasonCodeId, note: rejectNoteTrimmed || null },
      },
      { onSuccess: () => setRejectTarget(null) },
    )
  }

  const dayCols: Col<PersonGroup>[] = dayNumbers.map((d) => ({
    key: `d${d}`, header: <span className="num">{d}</span>, sub: dayOfWeekAr(isoDay(year, month, d)).slice(0, 2), align: 'center', width: '32px',
    render: (g) => {
      const iso = isoDay(year, month, d)
      const day = g.rows.find((r) => r.entry_date === iso)
      if (!day) return <span className="text-slate-300 text-center block">·</span>
      const flagged = day.flags.length > 0
      return (
        <div className={cn('rounded py-0.5 text-center', flagged && 'bg-amber-50')}>
          <Num
            value={day.payable_seconds / 3600} kind="hours" dp={0}
            className={cn('text-[10px]', flagged ? 'text-amber-700 font-bold' : 'text-slate-700')}
          />
        </div>
      )
    },
  }))

  const cols: Col<PersonGroup>[] = [
    {
      key: 'name', header: 'العامل', sticky: true, width: '190px',
      render: (g) => (
        <div className="min-w-0">
          <span className="font-bold text-slate-800 truncate">{g.personName}</span>
          {g.flagReasons.length > 0 && (
            <div className="mt-0.5 space-y-0.5">
              {g.flagReasons.map((reason) => (
                <span key={reason} className="flex items-center gap-1 text-[10px] font-bold text-amber-700">
                  <AlertTriangle className="w-2.5 h-2.5 shrink-0" /> {reason}
                </span>
              ))}
            </div>
          )}
          {g.rows[0]?.client_approval === null && (
            // No client_approval item on this person's own row action target yet — the
            // record has not reached this station this visit (spec §2.4). Never a
            // synthesised "pending"/"not required" state.
            <span className="mt-0.5 block text-[10px] font-semibold text-slate-500">لم يصل بعد</span>
          )}
        </div>
      ),
    },
    {
      key: 'action', header: 'إجراء', align: 'center', width: '110px',
      render: (g) => {
        const target = g.rows[0]
        if (target && target.client_approval === null) {
          // No item to act on yet (spec §2.4) — no act/reject controls at all, not merely
          // disabled ones (this task's own defect (a), the same fix as C01ClientDaily.tsx).
          return <span className="text-[10px] text-slate-400 text-center block">—</span>
        }
        return (
          <div className="flex items-center justify-center gap-1.5">
            <IconButton
              touch icon={<CheckCircle2 className="w-4 h-4 text-emerald-600" />} title="اعتماد الصف"
              disabled={!stationId || !target || act.isPending}
              onClick={() => target && approveRow(target)}
            />
            <IconButton
              touch icon={<XCircle className="w-4 h-4 text-red-600" />} title="رفض — يتطلب سبباً"
              disabled={!stationId || !target}
              onClick={() => target && openReject(target)}
            />
          </div>
        )
      },
    },
    {
      key: 'month', header: 'إجمالي الشهر', sub: 'ساعة', numeric: true, width: '100px',
      render: (g) => <Num value={g.totalSeconds / 3600} kind="hours" bold />,
      total: (gs) => <Num value={gs.reduce((a, x) => a + x.totalSeconds, 0) / 3600} kind="hours" tone="total" />,
    },
    ...dayCols,
  ]

  return (
    <Page
      screen={screen}
      icon={<CalendarCheck2 className="w-4 h-4" />}
      contentClass="text-sm"
      toolbar={
        <>
          <Control label="الشهر">
            <div className="flex items-center gap-1">
              <IconButton touch icon={<ChevronRight className="w-4 h-4" />} onClick={() => setPeriod((p) => addMonth(p, -1))} title="الشهر السابق" />
              <span className="text-sm font-bold text-slate-800 px-1 whitespace-nowrap">{MONTHS_AR[month - 1]} <span className="num">{year}</span></span>
              <IconButton touch icon={<ChevronLeft className="w-4 h-4" />} onClick={() => setPeriod((p) => addMonth(p, 1))} title="الشهر التالي" />
            </div>
          </Control>
          <Control label="القسم">
            {/* Held static until the sheet has ALSO settled — see C01ClientDaily's
                header comment on the same pattern. */}
            {sheetQuery.isSuccess || sheetQuery.isError ? (
              <Segmented
                touch
                value={departmentId ?? ''}
                onChange={(id) => setManualDept(id)}
                options={departments.map((d) => ({ value: d.id, label: d.name_ar }))}
              />
            ) : (
              <span className="text-[10px] text-slate-400 px-2 py-1">…</span>
            )}
          </Control>
        </>
      }
      actions={
        !sheetQuery.isError && (
          <Button
            variant="primary" touch icon={<CheckCircle2 className="w-4 h-4" />}
            disabled={!stationId || approvableCount <= 0 || sheetQuery.isPending}
            onClick={openBatch}
          >
            اعتماد <Num value={approvableCount} kind="int" className="text-white" /> يوم-شخص؛{' '}
            <Num value={flaggedCount} kind="int" className="text-white" /> مؤشَّرة تبقى للمراجعة
          </Button>
        )
      }
    >
      {sheetQuery.isError ? (
        <Callout tone="red" icon={<Ban className="w-4 h-4" />} title="بلا صلاحية على هذا القسم">
          {sheetQuery.error.messageAr || sheetQuery.error.messageEn}
        </Callout>
      ) : (
        <>
          <Callout className="shrink-0" tone="blue" icon={<ShieldCheck className="w-4 h-4" />} title="نطاقك في بوابة العميل">
            الأقسام المعروضة أدناه هي نطاقك المصرَّح به فقط، كما يقرّره الخادم — أي قسم آخر لا يُعرض ولا يُقرأ.
          </Callout>

          {selectedDepartment && !selectedDepartment.client_approval_enabled && (
            <Callout className="shrink-0" tone="amber" icon={<Lock className="w-4 h-4" />} title="كشف للقراءة فقط">
              لا محطة اعتماد للعميل على سلسلة هذا القسم — الكشف معروض للاطلاع دون اعتماد أو رفض.
            </Callout>
          )}

          <div className="shrink-0 grid grid-cols-2 lg:grid-cols-4 gap-2.5">
            <KpiCard label="إجمالي أيام الشهر" value={<Num value={sheet?.total_row_count ?? 0} kind="int" />} tone="blue" />
            <KpiCard label="قابلة للاعتماد" value={<Num value={approvableCount} kind="int" tone="good" />} tone="emerald" />
            <KpiCard label="مؤشَّرة — تستثنى من الاعتماد الجماعي" value={<Num value={flaggedCount} kind="int" />} tone="amber" />
            <KpiCard label="عمال معروضون" value={<Num value={groups.length} kind="int" />} icon={<Users className="w-4 h-4" />} tone="slate" />
          </div>

          <Card title="شبكة الشهر — عامل × يوم" refId="PRD §6.0(3) · §5.6" className="flex-1 min-h-0" bodyClass="p-0 min-h-0" dense>
            <DataTable
              cols={cols}
              rows={groups}
              rowKey={(g) => g.personId}
              rowTone={(g) => (g.flagReasons.length > 0 ? 'warn' : undefined)}
              footer
              countLabel="عامل"
              touch
              empty={sheetQuery.isPending ? 'جارٍ تحميل الكشف…' : 'لا توجد بيانات'}
            />
          </Card>
        </>
      )}

      <Modal
        open={batchOpen}
        onClose={() => setBatchOpen(false)}
        title="تأكيد اعتماد الدفعة" icon={<CheckCircle2 className="w-4 h-4" />} refId="§2.5" width="max-w-md"
        footer={
          <>
            <Button variant="ghost" onClick={() => setBatchOpen(false)}>إلغاء</Button>
            <Button variant="primary" disabled={!reasonGiven(batchReason) || batchApprove.isPending} onClick={confirmBatch}>
              تأكيد اعتماد الدفعة
            </Button>
          </>
        }
      >
        {batchApprove.isError && (
          <Callout tone="red" icon={<AlertTriangle className="w-3.5 h-3.5" />} title="لم يُنفَّذ الاعتماد">
            {batchApprove.error.messageAr || batchApprove.error.messageEn}
          </Callout>
        )}
        <div className="text-[11px] text-slate-600 bg-slate-50 border border-slate-200 rounded p-2">
          سيُعتمد <span className="num font-bold">{approvableCount}</span> يوم-شخص، وتبقى{' '}
          <span className="num font-bold">{flaggedCount}</span> مؤشَّرة بانتظار مراجعتك الفردية.
        </div>
        <Field label="سبب الدفعة" required>
          <Textarea value={batchReason} onChange={(e) => setBatchReason(e.target.value)} placeholder="اكتب سبباً لا يقل عن ثلاثة أحرف…" rows={3} />
        </Field>
      </Modal>

      <Modal
        open={!!rejectTarget}
        onClose={() => setRejectTarget(null)}
        title={rejectTarget ? `رفض يوم — ${rejectTarget.person_display_name}` : 'رفض'}
        icon={<XCircle className="w-4 h-4" />}
        refId="FR-WFL-3"
        width="max-w-md"
        footer={
          <>
            <Button variant="ghost" onClick={() => setRejectTarget(null)}>إلغاء</Button>
            <Button
              variant="danger"
              onClick={confirmReject}
              disabled={!canReject}
              title={rejectNoteRequired && !reasonGiven(rejectNote) ? 'اكتب بياناً لا يقل عن ثلاثة أحرف بعد المسح' : undefined}
            >
              تأكيد الرفض
            </Button>
          </>
        }
      >
        {reject.isError && (
          <Callout tone="red" icon={<AlertTriangle className="w-3.5 h-3.5" />} title="لم يُنفَّذ الرفض">
            {reject.error.messageAr || reject.error.messageEn}
          </Callout>
        )}
        {rejectTarget && (
          <div className="text-[11px] text-slate-600 bg-slate-50 border border-slate-200 rounded p-2">
            اليوم <span className="num font-bold">{rejectTarget.entry_date}</span> · الساعات المقدَّمة{' '}
            <Num value={rejectTarget.payable_seconds / 3600} kind="hours" bold />
          </div>
        )}
        <Field label="سبب الرفض" required>
          <Select value={rejectReasonCodeId} onChange={(e) => setRejectReasonCodeId(e.target.value)}>
            <option value="">اختر السبب…</option>
            {reasonCodes.map((rc) => <option key={rc.id} value={rc.id}>{rc.name_ar}</option>)}
          </Select>
        </Field>
        <Field
          label="تفصيل إضافي"
          required={rejectNoteRequired}
          hint={rejectNoteRequired ? 'إلزامي لهذا السبب — ثلاثة أحرف على الأقل بعد المسح.' : 'يعاد اليوم محطة واحدة للخلف مع هذا التوضيح في سجل التدقيق (§5.6).'}
          error={rejectNoteRequired && rejectNoteTrimmed !== '' && !reasonGiven(rejectNote) ? 'هذا السبب يتطلب بياناً من ثلاثة أحرف على الأقل بعد المسح.' : undefined}
        >
          <Textarea value={rejectNote} onChange={(e) => setRejectNote(e.target.value)} placeholder="اكتب توضيحاً…" rows={3} />
        </Field>
      </Modal>
    </Page>
  )
}

/** `period` local-calendar arithmetic — `YYYY-MM ± 1 month`. */
function addMonth(period: string, delta: number): string {
  const { year, month } = periodYearMonth(period)
  const d = new Date(Date.UTC(year, month - 1 + delta, 1))
  return `${d.getUTCFullYear()}-${String(d.getUTCMonth() + 1).padStart(2, '0')}`
}
