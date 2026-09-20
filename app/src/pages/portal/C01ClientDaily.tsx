import { useMemo, useState } from 'react'
import { useSearchParams } from 'react-router-dom'
import {
  Building2, ChevronRight, ChevronLeft, CheckCircle2, XCircle,
  ShieldCheck, Ban, AlertTriangle, History as HistoryIcon, Lock,
} from 'lucide-react'
import { Page, Control, Timeline } from '../../ui/Page'
import { Card, Callout, KpiCard } from '../../ui/Card'
import { DataTable, type Col } from '../../ui/DataTable'
import { Num } from '../../ui/Num'
import { Badge, type Tone } from '../../ui/Badge'
import { Button, IconButton } from '../../ui/Button'
import { Modal, Drawer } from '../../ui/Modal'
import { Field, Select, Textarea } from '../../ui/Field'
import { Segmented } from '../../ui/Tabs'
import { useReasonCodes } from '../../api/identity'
import {
  useAct, useBatchApprove, useClientDepartments, useClientSheet, useHistory, useReject,
} from '../../api/portal'
import { fmtDate, fmtDateTime } from '../../lib/format'
import { reasonGiven } from '../../lib/reason-text'
import type { ClientApprovalState, ClientSheetRow } from '@tajwal/contracts'
import type { ScreenDef } from '../../nav/screens'

/**
 * C-1 — بوابة العميل: الكشف اليومي (spec §2.10, §5; FR-WFL-2/3; PD-459, PD-472, PD-473).
 * Wired to `GET /portal/client/sheets/daily?department_id=&date=` and the shared
 * approval routes (`app/src/api/portal.ts`) — the module-level `SCOPED_DEPTS`/
 * `OUT_OF_SCOPE_DEPTS` demo and the `buildGridRows`/`siteById` fake-data reads are
 * deleted (`app/AGENTS.md`: a wired screen deletes its fake-data fallback, it does not
 * comment it out).
 *
 * ## The department picker's server source (PD-473)
 *
 * `GET /portal/client/departments` serves the session's OWN departments, already
 * narrowed server-side (`useClientDepartments`, `app/src/api/portal.ts`) — no
 * `GET /auth/me` scopes, no `GET /sites/{id}/departments`, no hard-coded site
 * (CONVENTIONS §6 forbids one; an earlier draft of this file had one and PD-473 is the
 * correction). An out-of-scope department is simply never one of the served rows, so
 * the prototype's whole "خارج نطاقك" section is gone, not merely hidden (PD-459). A
 * department whose `client_approval_enabled` is `false` has no client station on its
 * chain — the sheet it serves carries `station_id: null` (PD-472) and every act/reject/
 * batch control disables itself on that, the same as it does while the sheet is loading.
 *
 * ## The 403 (PD-459)
 *
 * A department the session does not hold answers `403 PermissionDenied` from the server
 * — reachable by editing the URL to a department the picker never offered. This screen
 * shows the server's own `message_ar` verbatim and renders no rows; it does not try to
 * pre-empt the request client-side, because the AUDITED refusal (PD-459: the server
 * writes an `audit_event` for the denied attempt too) only happens if the request is
 * actually sent.
 */

/** Yesterday (`yyyy-MM-dd`, the day whose sheet a rep opens in the morning), computed once
 *  off the clock — never a pinned date (CONVENTIONS §6). `?date=` overrides it. */
function yesterday(): string {
  return new Date(Date.now() - 86_400_000).toISOString().slice(0, 10)
}
const DEFAULT_DATE = yesterday()

const CLIENT_APPROVAL_STATE_LABEL: Record<ClientApprovalState, string> = {
  pending: 'معلّق',
  approved: 'معتمد',
  rejected: 'مرفوض',
  reopened: 'أُعيد فتحه',
  not_required: 'غير مطلوب',
}
const CLIENT_APPROVAL_STATE_TONE: Record<ClientApprovalState, Tone> = {
  pending: 'amber',
  approved: 'emerald',
  rejected: 'red',
  reopened: 'purple',
  not_required: 'slate',
}
/** `attendance_record.status` (spec §2.2) — a plain string on the wire, not a closed
 *  union this screen owns (§2.3: other subject kinds carry their own vocabulary). */
const RECORD_STATUS_LABEL: Record<string, string> = {
  captured: 'مُلتقَط',
  in_chain: 'ضمن سلسلة الاعتماد',
  approved: 'معتمد',
  reopened: 'أُعيد فتحه',
}

export default function Screen({ screen }: { screen: ScreenDef }) {
  const [searchParams] = useSearchParams()

  // PD-473: the session's own departments, already narrowed server-side.
  const departmentsQuery = useClientDepartments()
  const departments = useMemo(() => departmentsQuery.data?.rows ?? [], [departmentsQuery.data])

  const [manualDept, setManualDept] = useState<string | null>(() => searchParams.get('department_id'))
  const [date, setDate] = useState<string>(() => searchParams.get('date') ?? DEFAULT_DATE)
  const departmentId = manualDept ?? departments[0]?.id
  const selectedDepartment = departments.find((d) => d.id === departmentId)

  const sheetQuery = useClientSheet('daily', departmentId, date)
  const sheet = sheetQuery.data
  const rows = sheet?.rows ?? []
  const stationId = sheet?.station_id ?? undefined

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
  const [historyTarget, setHistoryTarget] = useState<ClientSheetRow | null>(null)

  const selectedRejectReason = reasonCodes.find((reason) => reason.id === rejectReasonCodeId)
  const rejectNoteTrimmed = rejectNote.trim()
  const rejectNoteRequired = selectedRejectReason?.requires_note === true
  const canReject =
    !!rejectTarget && !!stationId && !!rejectReasonCodeId && !reject.isPending &&
    (!rejectNoteRequired || reasonGiven(rejectNote))

  const historyQuery = useHistory('attendance_record', historyTarget?.attendance_record_id)

  // INV-9 / gate.md §2: the SERVER'S two numbers — never rows.length. N is
  // `pending_count − flagged_count` (this task's own defect (a): the button used to
  // read `total_row_count − flagged_count`, which counted rows that had not even
  // reached the client station yet, `client_approval: null`, toward "approvable").
  const approvableCount = sheet ? sheet.pending_count - sheet.flagged_count : 0
  const flaggedCount = sheet?.flagged_count ?? 0

  function openBatch() {
    batchApprove.reset()
    setBatchReason('')
    setBatchOpen(true)
  }
  function confirmBatch() {
    if (!departmentId || !reasonGiven(batchReason)) return
    batchApprove.mutate(
      {
        scope: { department_id: departmentId, date_from: date, date_to: date },
        filter: { exclude_flagged: true },
        expected_count: approvableCount,
        reason: batchReason.trim(),
        view_receipt_id: sheet?.view_receipt_id ?? undefined,
      },
      { onSuccess: () => setBatchOpen(false) },
    )
  }

  function approveRow(r: ClientSheetRow) {
    act.mutate({
      subject_kind: 'attendance_record',
      subject_ref: r.attendance_record_id,
      decision: 'approve',
      note: null,
    })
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

  const cols: Col<ClientSheetRow>[] = [
    {
      key: 'name', header: 'العامل', sticky: true, width: '210px',
      render: (r) => (
        <div className="min-w-0">
          <span className="font-bold text-slate-800 truncate">{r.person_display_name}</span>
        </div>
      ),
    },
    {
      key: 'hours', header: 'الساعات', sub: 'كما قدّمها تجوال', numeric: true, width: '90px',
      render: (r) => <Num value={r.payable_seconds / 3600} kind="hours" bold />,
      total: (rs) => <Num value={rs.reduce((a, x) => a + x.payable_seconds, 0) / 3600} kind="hours" tone="total" />,
    },
    {
      key: 'flag', header: 'الاستثناء', width: '220px',
      render: (r) => r.flags.length ? (
        <div className="space-y-0.5">
          {r.flags.map((f, i) => (
            <span key={i} className="flex items-center gap-1 text-[10px] font-bold text-amber-800">
              <AlertTriangle className="w-3 h-3 shrink-0 text-amber-600" /> {f.reason_ar}
            </span>
          ))}
        </div>
      ) : <span className="text-[10px] text-emerald-700 font-semibold">مطابق — لا استثناء</span>,
    },
    {
      key: 'status', header: 'حالة الاعتماد', width: '170px',
      render: (r) => (
        <div className="space-y-0.5">
          <Badge tone="blue">{RECORD_STATUS_LABEL[r.status] ?? r.status}</Badge>
          {r.client_approval === null ? (
            // No client_approval item yet — the record has not reached this station this
            // visit (spec §2.4). Never a synthesised "pending"/"not required" state.
            <Badge tone="slate">لم يصل بعد</Badge>
          ) : (
            <div className="flex items-center gap-1.5">
              <Badge tone={CLIENT_APPROVAL_STATE_TONE[r.client_approval.state]}>
                {CLIENT_APPROVAL_STATE_LABEL[r.client_approval.state]}
              </Badge>
              {r.client_approval.required_approvals > 1 && (
                // Deliberately NOT `<Num>` here (DS-11's own idiom): the ratio reads as
                // one phrase ("1 من 2") and a nested `.num` span for each digit would
                // split it across elements that no longer combine as one text node.
                <span className="text-[10px] font-bold text-blue-700 num">
                  {r.client_approval.received} من {r.client_approval.required_approvals}
                </span>
              )}
            </div>
          )}
        </div>
      ),
    },
    {
      key: 'action', header: 'إجراء', align: 'center', width: '120px',
      render: (r) => r.client_approval === null ? (
        // No item to act on yet (spec §2.4) — no act/reject controls at all, not merely
        // disabled ones.
        <span className="text-[10px] text-slate-400 text-center block">—</span>
      ) : (
        <div className="flex items-center justify-center gap-1.5">
          <IconButton
            touch icon={<CheckCircle2 className="w-4 h-4 text-emerald-600" />} title="اعتماد الصف"
            disabled={!stationId || act.isPending}
            onClick={(e) => { e.stopPropagation(); approveRow(r) }}
          />
          <IconButton
            touch icon={<XCircle className="w-4 h-4 text-red-600" />} title="رفض — يتطلب سبباً"
            disabled={!stationId}
            onClick={(e) => { e.stopPropagation(); openReject(r) }}
          />
        </div>
      ),
    },
  ]

  return (
    <Page
      screen={screen}
      icon={<Building2 className="w-4 h-4" />}
      contentClass="text-sm"
      toolbar={
        <>
          <Control label="اليوم">
            <div className="flex items-center gap-1">
              <IconButton touch icon={<ChevronRight className="w-4 h-4" />} onClick={() => setDate((d) => addDay(d, -1))} title="اليوم السابق" />
              <span className="num text-sm font-bold text-slate-800 px-1">{fmtDate(date)}</span>
              <IconButton touch icon={<ChevronLeft className="w-4 h-4" />} onClick={() => setDate((d) => addDay(d, 1))} title="اليوم التالي" />
            </div>
          </Control>
          <Control label="القسم">
            {/* Held static until the sheet has ALSO settled — not just the scope/
                department reads. Two separate visible updates (options appear, THEN
                the sheet arrives) is worse UX than one, and it is also what keeps this
                screen's own department resolution from being a second, EARLIER
                observable change the row data has to race. */}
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
            <KpiCard label="إجمالي أيام القسم" value={<Num value={sheet?.total_row_count ?? 0} kind="int" />} tone="blue" />
            <KpiCard label="قابلة للاعتماد" value={<Num value={approvableCount} kind="int" tone="good" />} tone="emerald" />
            <KpiCard label="مؤشَّرة — تستثنى من الاعتماد الجماعي" value={<Num value={flaggedCount} kind="int" />} tone="amber" />
            <KpiCard label="صفوف معروضة الآن" value={<Num value={rows.length} kind="int" />} tone="slate" />
          </div>

          <Card title="الكشف اليومي المقدَّم من تجوال" refId="§5.6 · FR-WFL-3" className="flex-1 min-h-[300px]" bodyClass="p-0 min-h-0" dense>
            <DataTable
              cols={cols}
              rows={rows}
              rowKey={(r) => r.attendance_record_id}
              onRowClick={(r) => setHistoryTarget(r)}
              rowTone={(r) => (r.flags.length ? 'warn' : r.status === 'approved' ? 'ok' : undefined)}
              footer
              countLabel="صف"
              touch
              empty={sheetQuery.isPending ? 'جارٍ تحميل الكشف…' : 'لا توجد صفوف'}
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
            <Button
              variant="primary" disabled={!reasonGiven(batchReason) || batchApprove.isPending}
              onClick={confirmBatch}
            >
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
        title={rejectTarget ? `رفض صف — ${rejectTarget.person_display_name}` : 'رفض'}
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
            اليوم <span className="num font-bold">{fmtDate(rejectTarget.entry_date)}</span> · الساعات المقدَّمة{' '}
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
          hint={rejectNoteRequired ? 'إلزامي لهذا السبب — ثلاثة أحرف على الأقل بعد المسح.' : 'يظهر هذا التوضيح في سجل التدقيق ويعود الصف محطة واحدة للخلف (§5.6).'}
          error={rejectNoteRequired && rejectNoteTrimmed !== '' && !reasonGiven(rejectNote) ? 'هذا السبب يتطلب بياناً من ثلاثة أحرف على الأقل بعد المسح.' : undefined}
        >
          <Textarea value={rejectNote} onChange={(e) => setRejectNote(e.target.value)} placeholder="اكتب توضيحاً…" rows={3} />
        </Field>
      </Modal>

      <Drawer
        open={!!historyTarget}
        onClose={() => setHistoryTarget(null)}
        title={historyTarget ? `سجل الاعتماد — ${historyTarget.person_display_name}` : 'سجل الاعتماد'}
        icon={<HistoryIcon className="w-4 h-4" />}
      >
        {historyQuery.isPending && <p className="text-[11px] text-slate-500">جارٍ التحميل…</p>}
        {historyQuery.isError && (
          <Callout tone="red" icon={<AlertTriangle className="w-3.5 h-3.5" />}>
            {historyQuery.error.messageAr || historyQuery.error.messageEn}
          </Callout>
        )}
        {historyQuery.data && (
          <Timeline
            items={historyQuery.data.rows.map((h) => ({
              time: fmtDateTime(h.at),
              title: h.decision === 'approve' ? 'اعتماد' : h.decision === 'reject' ? 'رفض' : h.decision,
              actor: h.acting_for_user_id ? (
                <span>نيابةً عن <b>{h.acting_for_display_name}</b> — {h.actor_display_name}</span>
              ) : h.actor_display_name,
              tone: h.decision === 'approve' ? 'emerald' : h.decision === 'reject' ? 'red' : 'slate',
              body: h.note ?? undefined,
            }))}
          />
        )}
      </Drawer>
    </Page>
  )
}

/** Local-calendar day arithmetic. `toISOString()` would shift the date in any
 *  UTC+ timezone (Asia/Amman included) and freeze the day navigation. */
function addDay(iso: string, delta: number): string {
  const d = new Date(iso + 'T00:00:00')
  d.setDate(d.getDate() + delta)
  const p = (v: number) => String(v).padStart(2, '0')
  return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}`
}
