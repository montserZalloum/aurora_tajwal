import { useMemo, useState } from 'react'
import { PenLine, AlertTriangle, CheckCircle2, ListChecks } from 'lucide-react'
import { Link } from 'react-router-dom'
import { Page, Control, ControlSelect } from '../../ui/Page'
import { Card, Callout } from '../../ui/Card'
import { DataTable, type Col } from '../../ui/DataTable'
import { Num, Code } from '../../ui/Num'
import { Badge } from '../../ui/Badge'
import { Button } from '../../ui/Button'
import { Field, Input, Select, Textarea, ReadOnly } from '../../ui/Field'
import type { ScreenDef } from '../../nav/screens'
import {
  ADJUSTMENT_KINDS,
  DOMAIN_ERROR_CODES,
  Hours,
  type AttendanceRecordDetailResponse,
  type GridContractRow,
  type GridPersonGroup,
  type PostAdjustmentInput,
  type SecondsObject,
} from '@tajwal/contracts'
import {
  useAttendanceRecordDetail,
  useGrid,
  usePostAdjustment,
  ADJUSTMENT_KIND_AR,
} from '../../api/attendance'
import type { ApiError } from '../../api/client'
import { useMe } from '../../api/auth'
import { fmtDateTime } from '../../lib/format'
import { BUSINESS_TIMEZONE } from '../../lib/business-date'
import { segmentOriginLabel } from '../../lib/segment-origin'
import { useRememberedPeriod } from '../../lib/remembered-choice'
import { MonthPicker } from '../../ui/MonthPicker'
import { useReasonCatalogue } from './useReasonCatalogue'
import { useSiteDepartmentScope } from './site-department-scope'
import { TESTIDS } from '../../testids'
import { manualWriteErrorMessage } from './manual-write-messages'

/**
 * T-8 — التعديلات (PD-673 R8, study §14/§20). It is NOT the hours «from → to» correction
 * form any more: it is the ADJUSTMENTS screen, and it performs exactly TWO acts over
 * `POST /attendance/{id}/adjustments` (`postAdjustmentSchema`, record.ts:656-687) —
 *
 *   **discretion ↑**  a raise, inside BR-16's ceiling, with a reason code AND a note;
 *   **approved_reduction ↓** a cut, with a reason code and the approving person.
 *
 * The hours-only `correction` kind is NOT here. A correction of *what happened* is a SEGMENT
 * change and it happens on T-6 (R8); `PUT /attendance/{id}` (`useAdjust`) is the retired arm
 * T-1/T-2/T-3/T-16 have all left — every one of them posts R8's `POST /{id}/adjustments`
 * instead, and this screen never calls the retired one either.
 *
 * The screen has no grid of its own — the record it adjusts, and the `expected_version` §2.15
 * demands, come from the DEPARTMENT GRID for the current month (`useGrid`): picking an
 * employee and a day reads `GridCell.record_id` / `GridCell.version` / `GridCell.segments`
 * off that day's cell. A day with no record cannot be adjusted here — the button is disabled
 * and says why («لا سجل لهذا اليوم»); a cell whose `version` is null REFUSES the commit
 * rather than defaulting it (PD-288).
 *
 * THE CEILING IS THE SERVER'S, NEVER A CLIENT CONSTANT. `postAdjustmentSchema` carries no
 * ceiling and this file holds none: BR-16's `grace_policy` ceiling arrives in the 422
 * `details` (`ceiling_seconds` / `discretion_ceiling_hours`, record.ts:694-709) and is shown
 * from THERE, so the number on screen is the one the server is enforcing.
 *
 * 409 `SegmentConflictOpen` is R8's FIRST RULE (conflict-resolution.service.ts:1116): no
 * adjustment on a day whose device segment is held by an open conflict, because the raise is
 * measured against a base the conflict is about to change. The refusal is explained in Arabic
 * and LINKS TO T-6, where the conflict is settled — never to this screen.
 *
 * The log reads GET /attendance/{id} (PD-145) for the selected grid cell. Its adjustment
 * rows are persisted evidence in (at, seq) order, including rows written before this browser
 * session or by another operator — including `correction` rows from the other screens, which
 * is why every kind in `ADJUSTMENT_KINDS` stays labelled here even though only two of them
 * can be POSTED. A successful write refetches that record's ledger.
 */

/** The trace can carry a rule-driven `grace` step — label it too. */
const STEP_KIND_LABEL: Record<(typeof ADJUSTMENT_KINDS)[number], string> = {
  grace: 'سماح',
  // PD-673 R8 retired `correction` as a WRITABLE kind, so it is no longer in the shared write
  // labels — but rows written by the older screens are still evidence in this ledger, and the
  // log must keep naming them in words.
  correction: 'تصحيح',
  ...ADJUSTMENT_KIND_AR,
}

/** The reason-code domain «تعديل دوام» maps to (PD-286 — `api/db/seed/catalog.ts:38`). */
const ADJUST_REASON_DOMAIN = 'attendance_correction'

/**
 * The TWO acts, and only the two (`postAdjustmentSchema.kind` is the enum
 * `['discretion', 'approved_reduction']`, record.ts:658). A kind is not a label the server
 * trusts — it CHECKS it against the numbers — so the Arabic has to say which one it is:
 * «رفع» for the raise, «خفض» for the cut.
 */
const ACTS: readonly PostAdjustmentInput['kind'][] = ['discretion', 'approved_reduction']
const ACT_AR: Record<PostAdjustmentInput['kind'], string> = {
  discretion: 'رفع الساعات (تقدير)',
  approved_reduction: 'خفض الساعات (تخفيض معتمد)',
}

/**
 * Where a segment's time CAME FROM, in end-user Arabic — the SHARED vocabulary
 * (`lib/segment-origin.ts`), the same four words T-1, T-4, T-6 and the portals use, because
 * the screens must not disagree about a segment. Segments here are CONTEXT for a raise or a
 * cut; they are never edited here.
 */
function originLabel(origin: string): string {
  return segmentOriginLabel(origin)
}

/** `HH:mm` from an ISO instant — formatting only (CONVENTIONS §3: Asia/Amman, always). */
const BUSINESS_HM = new Intl.DateTimeFormat('en-GB', {
  timeZone: BUSINESS_TIMEZONE, hour: '2-digit', minute: '2-digit', hour12: false,
})
function clock(iso: string): string {
  return BUSINESS_HM.format(new Date(iso))
}

/**
 * `{ seconds }` → the display string, through the contracts' own decimal walk
 * (`Hours.fromSeconds` → `toDecimalHours` → one decimal place) — never
 * `seconds / 3600` float arithmetic (INV-5; `pnpm lint:money` enforces).
 */
function hoursDisplay(s: SecondsObject): string {
  return Hours.fromSeconds(s.seconds).toDecimalHours().toDecimalPlaces(1).toString()
}

/** The 409 R8 throws when the day is held by an open conflict (`OpenSegmentConflictDetails`). */
function isOpenConflict(err: ApiError): boolean {
  return err.status === 409 && err.code === DOMAIN_ERROR_CODES.SegmentConflictOpen
}

/**
 * The refusals, CHOSEN BY ERROR CODE, never by `messageEn` (brief: «Arabic messages chosen by
 * error CODE, never messageEn»). `manualWriteErrorMessage` keeps owning the codes the
 * manual-entry surfaces already speak for (overlap, 24h, period closed, contract); the codes
 * below are this endpoint's own and are decided here.
 */
function adjustmentErrorMessage(err: ApiError, ceilingHours: string | null): string {
  if (isOpenConflict(err)) {
    return 'يوجد تعارض بين الحضور المعتمد وبصمة الجهاز على هذا اليوم. سِدّه من فاحص البصمات أولاً، ثم عد إلى هنا.'
  }
  switch (err.code) {
    case DOMAIN_ERROR_CODES.DiscretionCeilingExceeded:
      return ceilingHours === null
        ? 'الرفع أكبر من السقف المسموح للسماح. انظر السقف المعروض تحت الحقل.'
        : `الرفع أكبر من السقف المسموح للسماح وهو ${ceilingHours} ساعة. انظر السقف المعروض تحت الحقل وراجع سبب الرفع.`
    case DOMAIN_ERROR_CODES.DiscretionCeilingExceededOnResolution:
      return 'الرفع المسجَّل على هذا اليوم صار أعلى من السقف بعد تصحيح البصمة. راجعه من فاحص البصمات.'
    case DOMAIN_ERROR_CODES.SegmentExceedsEvidence:
      return 'الوقت المطلوب أكبر من دليل البصمة المتاح لهذا اليوم. راجع البصمة في فاحص البصمات.'
    case DOMAIN_ERROR_CODES.AttendanceRecordVersionConflict:
      return 'تغيّر هذا السجل أثناء الحفظ. أعد تحميل الشبكة وتأكد من ساعات اليوم قبل الحفظ مرة أخرى.'
    default:
      return manualWriteErrorMessage(err, 'تعذّر حفظ التعديل')
  }
}

type RowEntry = { group: GridPersonGroup; row: GridContractRow }

export default function Screen({ screen }: { screen: ScreenDef }) {
  const [siteId, setSiteId] = useState('')
  const [departmentId, setDepartmentId] = useState('')
  /** G-12: the last month chosen here, else the business month — never a fixed seed month. */
  const [period, setPeriod] = useRememberedPeriod('tajwal.t8.period')
  const [contractId, setContractId] = useState('')
  const [day, setDay] = useState(1)
  const [toValue, setToValue] = useState('')
  const [reasonCode, setReasonCode] = useState('')
  const [kind, setKind] = useState<PostAdjustmentInput['kind']>('discretion')
  const [note, setNote] = useState('')
  const [saveError, setSaveError] = useState<string | null>(null)
  const [confirmed, setConfirmed] = useState(false)
  /** BR-16's ceiling, in the `grace_policy` decimal string the SERVER sent — never a constant here. */
  const [ceilingHours, setCeilingHours] = useState<string | null>(null)
  const [conflictOpen, setConflictOpen] = useState(false)

  // ── the wired toolbar catalogues (PD-286): first site / first department ──
  const {
    sites,
    departments,
    effectiveSiteId,
    effectiveDepartmentId,
    deferredDepartmentId,
    catalogueError,
  } = useSiteDepartmentScope({ siteId, departmentId })
  const { rows: reasonRows, error: reasonCodesError } = useReasonCatalogue(ADJUST_REASON_DOMAIN)
  const me = useMe()
  const permissions = me.data?.permissions ?? []
  /** The screen itself is gated on this permission (`screens.ts`); the form is gated too, so a
   *  revoked permission never renders a control that would answer 403. */
  const canAdjust = permissions.includes('attendance.adjustment.create')
  /** T-6's screen permission: the refusal link is hidden rather than offered to someone who
   *  would land on a screen gate. */
  const canOpenPunchInspector = permissions.includes('attendance.punch.manage')
  /** The approving person of a reduction is the ACTOR the server stamps
   *  (`conflict-resolution.service.ts:1290-1300`), so it is read from the session, not typed. */
  const approverName = me.data?.user.display_name ?? null

  const gridQuery = useGrid({ department: deferredDepartmentId || undefined, period, exceptionsOnly: false })
  const grid = gridQuery.data ?? null

  const flatRows = useMemo<RowEntry[]>(() => {
    const out: RowEntry[] = []
    for (const group of grid?.groups ?? []) {
      for (const row of group.rows) out.push({ group, row })
    }
    return out
  }, [grid])

  const daysInMonth = grid?.days_in_month ?? 0

  const selectedEntry = flatRows.find((e) => e.row.employment_contract_id === contractId) ?? null
  const cell = selectedEntry?.row.cells[day - 1] ?? null
  /** The day's approved hours, display only — never re-derived here, and never an input. */
  const hoursNow = cell?.hours ?? null
  /** PD-673 R1: the EFFECTIVE segments of the selected day, read-only context. */
  const segments = cell?.segments ?? []

  const post = usePostAdjustment()
  const detail = useAttendanceRecordDetail(cell?.record_id ?? undefined)

  const noteTrimmed = note.trim()
  /** BR-16: a `discretion` carries a note BY CHECK (postAdjustmentSchema's superRefine); a
   *  `requires_note` reason asks for one too. The refusal is the schema's — the form just shows it. */
  const noteMandatory =
    kind === 'discretion' || reasonRows.find((r) => r.id === reasonCode)?.requires_note === true
  const canSubmit =
    !!contractId && !!cell?.record_id && !!reasonCode && !post.isPending && (!noteMandatory || noteTrimmed !== '')

  function resetForm() {
    setContractId('')
    setDay(1)
    setToValue('')
    setReasonCode('')
    setKind('discretion')
    setNote('')
    setSaveError(null)
    setConfirmed(false)
    setCeilingHours(null)
    setConflictOpen(false)
  }

  function onEmployeeChange(nextContractId: string) {
    setConfirmed(false)
    const entry = flatRows.find((e) => e.row.employment_contract_id === nextContractId)
    setContractId(nextContractId)
    setDay(1)
    setToValue(entry?.row.cells[0]?.hours ?? '')
    setSaveError(null)
    setCeilingHours(null)
    setConflictOpen(false)
  }
  function onDayChange(nextDay: number) {
    setConfirmed(false)
    setDay(nextDay)
    setToValue(selectedEntry?.row.cells[nextDay - 1]?.hours ?? '')
    setSaveError(null)
    setCeilingHours(null)
    setConflictOpen(false)
  }

  function handleSubmit() {
    if (!canSubmit || !cell) return
    if (cell.record_id === null) return // the button is disabled then — this is belt-and-braces
    // PD-288: `expected_version` is never defaulted — a null version refuses the commit.
    if (cell.version === null) { setSaveError('نسخة السجل غير معروفة — أعد تحميل الشبكة'); return }
    let toSeconds: SecondsObject
    try {
      // The one sanctioned conversion — never Number()/parseFloat on an hours value.
      toSeconds = Hours.fromDecimalHours(toValue.trim()).toJSON()
    } catch {
      setSaveError('قيمة ساعات غير صالحة — أدخل وقتاً عشرياً مثل 8 أو 7.5')
      return
    }
    if (toSeconds.seconds < 0 || toSeconds.seconds > 86_400) {
      setSaveError('القيمة يجب أن تكون بين 0 و 24 ساعة')
      return
    }
    setSaveError(null)
    setConflictOpen(false)
    post.mutate(
      {
        id: cell.record_id,
        body: {
          kind,
          to_seconds: toSeconds,
          reason_code_id: reasonCode,
          note: noteTrimmed === '' ? null : noteTrimmed,
          override_id: null,
          expected_version: cell.version,
        },
      },
      {
        onSuccess: () => {
          void detail.refetch()
          setConfirmed(true)
          setCeilingHours(null)
        },
        // The refusals are the server's arithmetic; the Arabic is ours, chosen by code, and the
        // BR-16 ceiling is whatever `details` carried — never a constant in this file.
        onError: (err) => {
          setConfirmed(false)
          const details = err.details as { discretion_ceiling_hours?: unknown } | undefined
          const ceiling = typeof details?.discretion_ceiling_hours === 'string' ? details.discretion_ceiling_hours : null
          setCeilingHours(ceiling)
          setConflictOpen(isOpenConflict(err))
          setSaveError(adjustmentErrorMessage(err, ceiling))
        },
      },
    )
  }

  const steps = detail.data?.adjustments ?? []

  type HistoryStep = AttendanceRecordDetailResponse['adjustments'][number]
  const logCols: Col<HistoryStep>[] = [
    { key: 'ordinal', header: '#', width: '36px', align: 'center', render: (s) => <Num kind="int" value={s.ordinal} tone="muted" /> },
    { key: 'kind', header: 'النوع', width: '96px', render: (s) => <Badge tone={s.kind === 'grace' ? 'slate' : s.kind === 'discretion' ? 'purple' : s.kind === 'approved_reduction' ? 'amber' : 'blue'}>{STEP_KIND_LABEL[s.kind]}</Badge> },
    {
      key: 'fromto', header: 'من ← إلى', numeric: true, render: (s) => (
        <span className="flex items-center justify-end gap-1">
          <span className="num text-slate-500">{hoursDisplay(s.from_seconds)}</span>
          <span className="text-slate-300">←</span>
          <span className="num font-bold text-slate-800">{hoursDisplay(s.to_seconds)}</span>
        </span>
      ),
    },
    { key: 'reason', header: 'السبب', render: (s) => s.reason_code_ar ? <span className="text-[11px] text-slate-700">{s.reason_code_ar}</span> : <span className="text-slate-300">—</span> },
    { key: 'actor', header: 'الفاعل', render: (s) => s.actor_name_ar ? <span className="text-[11px] font-semibold text-slate-700">{s.actor_name_ar}</span> : <span className="text-slate-300">—</span> },
    { key: 'at', header: 'الوقت', width: '110px', render: (s) => <span className="num text-[10px] text-slate-400">{fmtDateTime(s.at)}</span> },
    { key: 'note', header: 'الملاحظة', render: (s) => <span className="text-[11px] text-slate-600 line-clamp-2">{s.note || '—'}</span> },
  ]

  return (
    <Page
      screen={screen}
      icon={<PenLine className="w-4 h-4" />}
      toolbar={
        <>
          <Control label="الموقع">
            <ControlSelect value={effectiveSiteId} onChange={(e) => { setSiteId(e.target.value); setDepartmentId(''); setContractId('') }}>
              {sites.map((s) => <option key={s.id} value={s.id}>{s.name_ar}</option>)}
            </ControlSelect>
          </Control>
          <Control label="القسم">
            <ControlSelect value={effectiveDepartmentId} onChange={(e) => { setDepartmentId(e.target.value); setContractId('') }}>
              {departments.map((d) => <option key={d.id} value={d.id}>{d.name_ar}</option>)}
            </ControlSelect>
          </Control>
          <Control label="الفترة">
            <MonthPicker value={period} onChange={(p) => { setPeriod(p); setContractId(''); setDay(1) }} />
          </Control>
        </>
      }
    >
      {catalogueError && (
        <Callout tone="red" title="تعذّر تحميل دليل المواقع/الأقسام" icon={<AlertTriangle className="w-3.5 h-3.5" />} className="shrink-0">
          {catalogueError.messageAr || catalogueError.messageEn || 'تعذّر الاتصال بالخادم'}
          {catalogueError.traceId && <span className="block num text-[10px] mt-1 opacity-70">trace: {catalogueError.traceId}</span>}
        </Callout>
      )}
      {reasonCodesError && (
        <Callout tone="amber" title="دليل رموز السبب" icon={<AlertTriangle className="w-3.5 h-3.5" />} className="shrink-0">
          {reasonCodesError}
        </Callout>
      )}
      {gridQuery.isError && !grid && (
        <Callout tone="red" title="تعذّر تحميل شبكة الدوام" icon={<AlertTriangle className="w-3.5 h-3.5" />} className="shrink-0">
          {gridQuery.error.messageAr || gridQuery.error.messageEn || 'تعذّر الاتصال بالخادم'}
          {gridQuery.error.traceId && <span className="block num text-[10px] mt-1 opacity-70">trace: {gridQuery.error.traceId}</span>}
        </Callout>
      )}

      <div className="grid grid-cols-1 lg:grid-cols-[420px_1fr] gap-3 flex-1 min-h-0">
        <Card title="رفع أو خفض ساعات يوم" icon={<PenLine className="w-3.5 h-3.5" />} refId="FR-ATT-11" className="lg:overflow-y-auto">
          <div className="space-y-3">
            <div className="grid grid-cols-2 gap-2">
              <Field label="الموظف" required>
                <Select className="min-h-[44px] text-sm" value={contractId} disabled={gridQuery.isPending && !grid} onChange={(e) => onEmployeeChange(e.target.value)}>
                  <option value="">— اختر الموظف —</option>
                  {flatRows.map((e) => (
                    <option key={e.row.employment_contract_id} value={e.row.employment_contract_id}>
                      {e.group.name_ar} — {e.row.job_title_ar} (#{e.group.job_no ?? '—'})
                    </option>
                  ))}
                </Select>
              </Field>
              <Field label="اليوم" required>
                <Select className="min-h-[44px] text-sm num" value={day} disabled={!contractId} onChange={(e) => onDayChange(Number(e.target.value))}>
                  {Array.from({ length: Math.max(daysInMonth, 1) }, (_, i) => i + 1).map((d) => (
                    <option key={d} value={d}>{d}</option>
                  ))}
                </Select>
              </Field>
            </div>

            {selectedEntry && (
              <div className="flex items-center justify-between gap-2 bg-slate-50 border border-slate-200 rounded p-2">
                <div className="min-w-0">
                  <div className="text-xs font-bold text-slate-800 truncate">{selectedEntry.group.name_ar}</div>
                  <div className="text-[10px] text-slate-500 truncate">{selectedEntry.row.job_title_ar}{selectedEntry.group.job_no !== null && <> — <Code>{selectedEntry.group.job_no}</Code></>}</div>
                </div>
                <Badge tone="purple">{selectedEntry.row.attendance_type}</Badge>
              </div>
            )}

            {/* PD-673 R1 — the day's effective segments, READ ONLY. They are the context a
                supervisor needs before raising or cutting hours; correcting what happened is a
                segment change and happens on T-6, never here. */}
            {contractId && cell && segments.length > 0 && (
              <div data-testid={TESTIDS.t8.segments} className="border border-slate-200 rounded divide-y divide-slate-100">
                <div className="px-2 py-1 text-[10px] font-bold text-slate-500 bg-slate-50">أوقات الحضور المعتمدة لهذا اليوم</div>
                {segments.map((segment) => (
                  <div
                    key={segment.pair_id}
                    data-testid={TESTIDS.t8.segment(segment.pair_id)}
                    data-row-key={segment.pair_id}
                    className="flex items-center justify-between gap-2 px-2 py-1 text-[11px] text-slate-700"
                  >
                    <span dir="ltr" className="num">
                      {clock(segment.in_at)} ← {clock(segment.out_at)}
                      {segment.crosses_midnight && <span className="num text-slate-400"> (حتى اليوم التالي)</span>}
                    </span>
                    <span className="text-slate-500">{originLabel(segment.origin)}</span>
                  </div>
                ))}
              </div>
            )}

            <ReadOnly
              label="الساعات المعتمدة الآن"
              value={hoursNow !== null ? <span className="num font-bold">{hoursNow} ساعة</span> : <span className="text-slate-400 text-[11px]">بلا سجل</span>}
            />
            <Field label="الساعات بعد التعديل" required>
              <Input
                data-testid={TESTIDS.t8.to} type="number" step="0.25" numeric disabled={!contractId}
                className="min-h-[44px] text-sm" value={toValue} onChange={(e) => setToValue(e.target.value)}
              />
            </Field>

            {contractId && cell && cell.record_id === null && (
              <Callout tone="amber" title="لا سجل لهذا اليوم" icon={<AlertTriangle className="w-3.5 h-3.5" />}>
                لا سجل لهذا اليوم — أدخله من شاشة الشبكة أو الكشف اليومي. التعديل يعمل على سجل موجود فقط.
              </Callout>
            )}

            <Field label="نوع التعديل" required hint="رفع أو خفض فقط. تصحيح ما حدث في حضور اليوم يبقى في فاحص البصمات.">
              <Select data-testid={TESTIDS.t8.kind} className="min-h-[44px] text-sm" value={kind} disabled={!contractId} onChange={(e) => setKind(e.target.value as PostAdjustmentInput['kind'])}>
                {ACTS.map((act) => <option key={act} value={act}>{ACT_AR[act]}</option>)}
              </Select>
            </Field>

            <Field label="رمز السبب" required refId="REASON_CODES">
              <Select data-testid={TESTIDS.t8.reason} className="min-h-[44px] text-sm" value={reasonCode} disabled={!contractId} onChange={(e) => setReasonCode(e.target.value)}>
                <option value="">— اختر السبب —</option>
                {reasonRows.map((r) => <option key={r.id} value={r.id}>{r.name_ar}{r.requires_note ? ' (يتطلب ملاحظة)' : ''}</option>)}
              </Select>
            </Field>

            {/* The approving person of a reduction is the person saving it — the server stamps the
                actor (`conflict-resolution.service.ts:1290-1300`) — so it is SHOWN, never asked. */}
            {kind === 'approved_reduction' && (
              <ReadOnly
                label="المعتمد للخفض"
                value={
                  <span data-testid={TESTIDS.t8.approver}>
                    {approverName ?? <span className="text-slate-400 text-[11px">أنت</span>}
                  </span>
                }
              />
            )}

            <Field
              label="ملاحظة حرة"
              hint={noteMandatory ? 'إلزامية لهذا النوع/السبب' : 'اختياري — تفاصيل إضافية للمدقق'}
              error={noteMandatory && noteTrimmed === '' ? 'هذا التعديل يتطلب ملاحظة موثّقة قبل الحفظ.' : undefined}
            >
              <Textarea data-testid={TESTIDS.t8.note} className="min-h-[64px] text-sm" value={note} onChange={(e) => setNote(e.target.value)} placeholder="مثال: تأكيد شفهي من مهندس القسم بعد اطلاع على السجل الورقي" />
            </Field>

            {canAdjust ? (
              <div className="flex items-center gap-2 pt-1">
                <Button
                  data-testid={TESTIDS.t8.save}
                  variant="primary" touch icon={<CheckCircle2 className="w-4 h-4" />}
                  disabled={!canSubmit}
                  title={contractId && cell && cell.record_id === null ? 'لا سجل لهذا اليوم — أدخله من شاشة الشبكة' : undefined}
                  onClick={handleSubmit}
                >
                  {post.isPending ? 'جارٍ الحفظ…' : 'حفظ التعديل'}
                </Button>
                <Button data-testid={TESTIDS.t8.clear} variant="ghost" touch onClick={resetForm}>مسح</Button>
              </div>
            ) : (
              <Callout tone="amber" title="لا تملك صلاحية التعديل" icon={<AlertTriangle className="w-3.5 h-3.5" />}>
                رفع أو خفض ساعات الحضور يحتاج صلاحية تعديل الدوام. يمكنك قراءة سجل التعديلات على اليسار.
              </Callout>
            )}

            {ceilingHours !== null && (
              <Callout data-testid={TESTIDS.t8.ceiling} tone="amber" title="سقف السماح" icon={<AlertTriangle className="w-3.5 h-3.5" />}>
                سقف الرفع المسموح على هذا اليوم <span className="num font-bold">{ceilingHours}</span> ساعة. الرفع يُحسب على ساعات البصمة المعتمدة لهذا اليوم.
              </Callout>
            )}

            {saveError && (
              <Callout data-testid={TESTIDS.t8.error} tone="red" title="تعذّر حفظ التعديل" icon={<AlertTriangle className="w-3.5 h-3.5" />}>
                <span>{saveError}</span>
                {conflictOpen && canOpenPunchInspector && (
                  <Link data-testid={TESTIDS.t8.conflictLink} to="/attendance/punch-inspector" className="block mt-1 underline text-xs">
                    افتح فاحص البصمات لهذه المشكلة
                  </Link>
                )}
              </Callout>
            )}
            {confirmed && !saveError && (
              <Callout data-testid={TESTIDS.t8.confirmed} tone="emerald" icon={<CheckCircle2 className="w-3.5 h-3.5" />}>
                تم حفظ التعديل وربطه بسجل التدقيق — سجل التعديلات في الجدول.
              </Callout>
            )}
          </div>
        </Card>

        <Card
          title="سجل التعديلات"
          icon={<ListChecks className="w-3.5 h-3.5" />}
          refId="G2"
          bodyClass="p-0"
          className="flex-1 min-h-0"
        >
          {cell?.record_id && detail.isPending ? (
            <div className="p-4 text-[11px] text-slate-500">جارٍ تحميل سجل التعديلات…</div>
          ) : detail.isError ? (
            <div className="p-4 text-[11px] text-red-600">{detail.error.messageAr || detail.error.messageEn || 'تعذّر تحميل سجل التعديلات'}</div>
          ) : steps.length === 0 ? (
            <div className="p-4 text-[11px] text-slate-500">
              لا تعديلات موثّقة لهذا السجل.
            </div>
          ) : (
            <DataTable
              touch
              cols={logCols}
              rows={steps}
              rowKey={(s) => s.attendance_adjustment_id}
              footer
              countLabel="خطوة"
              empty="لا خطوات"
            />
          )}
        </Card>
      </div>
    </Page>
  )
}
