import { useDeferredValue, useMemo, useState } from 'react'
import { PenLine, AlertTriangle, CheckCircle2, ListChecks } from 'lucide-react'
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
  Hours,
  type AdjustRecordInput,
  type AttendanceWriteResult,
  type GridContractRow,
  type GridPersonGroup,
  type PayableAdjustmentStep,
  type SecondsObject,
} from '@tajwal/contracts'
import { useAdjust, useGrid } from '../../api/attendance'
import { useDepartments, useSites } from '../../api/org'
import { useReasonCodes } from '../../api/identity'
import { ApiError } from '../../api/client'
import { fmtDateTime, MONTHS_AR } from '../../lib/format'

/**
 * T-8 — إدخال التعديلات والتجاوزات (`docs/screens.md:106`: «From → to, reason code,
 * note, ceiling check, actor»). WIRED (P3-T15 lane B).
 *
 * A standalone adjustment form over `PUT /attendance/{id}` (`adjustRecordSchema`,
 * record.ts:422-519). The screen has no grid of its own — the record it adjusts, and
 * the `expected_version` §2.15 demands, come from the DEPARTMENT GRID for the current
 * month (`useGrid`): picking an employee and a day reads `GridCell.record_id` /
 * `GridCell.version` off that day's cell. A day with no record cannot be adjusted
 * here — the button is disabled and says why («لا سجل لهذا اليوم — أدخله من
 * T-1/T-2»); a cell whose `version` is null REFUSES the commit rather than
 * defaulting it (PD-288 — a defaulted concurrency token is last-writer-wins on
 * money-bearing data).
 *
 * THE CEILING IS THE SERVER'S 422, never a client constant (record.ts:414-421):
 * BR-16's `discretion_ceiling_hours` is resolved per scope from `grace_policy` and
 * compared against `to_seconds − device_seconds`, a number this form never holds. The
 * prototype's `WARN_CEILING`/`BLOCK_CEILING` client arithmetic is deleted; a 422 comes
 * back as `DiscretionCeilingExceededDetails` and its `messageAr` renders under the
 * form.
 *
 * The log («سجل التعديلات») renders the LAST WRITE RESULT's `payable.adjustments` —
 * the FULL ordered trace for the record (record.ts:605-643: "Step 3, in `at` order"),
 * prior steps included, with `reason_code_ar` / `actor_name_ar` denormalised onto
 * every step precisely so no lookup round-trip exists. `GET /api/attendance/{id}`
 * (the "recent adjustments" read) has NO contract (PD-145 — `spec.md` §4's row says
 * so itself), so none is called and none is invented: a muted line says where the
 * full history will come from. The session's earlier write results are kept in a
 * local map keyed by record id, so returning to a record already saved this session
 * re-shows its trace without a fetch.
 */

/** The period T-8 operates on — the open one. Hardcoded the way T-3's week start is
 *  (PD-125's seeded آب 2026); a «current period» endpoint has no contract yet. */
const PERIOD = '2026-08'
const PERIOD_LABEL = `${MONTHS_AR[7] ?? 'آب'} 2026`

/** `adjustRecordSchema.kind` excludes 'grace' (record.ts:424) — grace is what the RULE does. */
type AdjustmentWriteKind = AdjustRecordInput['kind']
const ADJUST_KIND_OPTIONS = ADJUSTMENT_KINDS.filter((k): k is AdjustmentWriteKind => k !== 'grace')
const ADJUST_KIND_LABEL: Record<AdjustmentWriteKind, string> = {
  correction: 'تصحيح',
  discretion: 'تقدير (BR-16)',
  repair: 'إصلاح',
}
/** The trace can carry a rule-driven `grace` step — label it too. */
const STEP_KIND_LABEL: Record<(typeof ADJUSTMENT_KINDS)[number], string> = {
  grace: 'سماح',
  ...ADJUST_KIND_LABEL,
}

/** The reason-code domain «تعديل دوام» maps to (PD-286 — `api/db/seed/catalog.ts:38`). */
const ADJUST_REASON_DOMAIN = 'attendance_correction'

/**
 * `{ seconds }` → the display string, through the contracts' own decimal walk
 * (`Hours.fromSeconds` → `toDecimalHours` → one decimal place) — never
 * `seconds / 3600` float arithmetic (INV-5; `pnpm lint:money` enforces).
 */
function hoursDisplay(s: SecondsObject): string {
  return Hours.fromSeconds(s.seconds).toDecimalHours().toDecimalPlaces(1).toString()
}

type RowEntry = { group: GridPersonGroup; row: GridContractRow }

export default function Screen({ screen }: { screen: ScreenDef }) {
  const [siteId, setSiteId] = useState('')
  const [departmentId, setDepartmentId] = useState('')
  const [contractId, setContractId] = useState('')
  const [day, setDay] = useState(1)
  const [toValue, setToValue] = useState('')
  const [reasonCode, setReasonCode] = useState('')
  const [kind, setKind] = useState<AdjustmentWriteKind>('correction')
  const [note, setNote] = useState('')
  const [saveError, setSaveError] = useState<string | null>(null)
  const [confirmed, setConfirmed] = useState(false)
  /** This session's write results, keyed by record id — the log's only source. */
  const [writes, setWrites] = useState<Record<string, AttendanceWriteResult>>({})
  const [lastWriteId, setLastWriteId] = useState<string | null>(null)

  // ── the wired toolbar catalogues (PD-286): first site / first department ──
  const sitesQuery = useSites()
  const sites = useMemo(() => sitesQuery.data?.rows ?? [], [sitesQuery.data])
  const effectiveSiteId = siteId || sites[0]?.id || ''
  const departmentsQuery = useDepartments(effectiveSiteId || undefined)
  const departments = useMemo(() => departmentsQuery.data?.rows ?? [], [departmentsQuery.data])
  const effectiveDepartmentId = departmentId || departments[0]?.id || ''
  const reasonCodesQuery = useReasonCodes(ADJUST_REASON_DOMAIN)
  const reasonRows = useMemo(() => reasonCodesQuery.data?.rows ?? [], [reasonCodesQuery.data])
  const catalogueError: ApiError | null = sitesQuery.error ?? departmentsQuery.error ?? null
  const reasonCodesError: string | null = reasonCodesQuery.isError
    ? `تعذّر تحميل رموز السبب — ${reasonCodesQuery.error.messageAr || reasonCodesQuery.error.messageEn || 'خطأ غير متوقع'}`
    : reasonCodesQuery.isSuccess && reasonRows.length === 0
      ? `تعذّر تحميل رموز السبب — لا رموز في النطاق ${ADJUST_REASON_DOMAIN}`
      : null

  /** Deferred, exactly as T-3 — the grid request must not leave inside the commit
   *  that paints the department option. */
  const deferredDepartmentId = useDeferredValue(effectiveDepartmentId)

  const gridQuery = useGrid({ department: deferredDepartmentId || undefined, period: PERIOD, exceptionsOnly: false })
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
  /** «من» is the cell's own payable string, display only — never re-derived here. */
  const fromText = cell?.hours ?? null

  const adjust = useAdjust()

  const noteTrimmed = note.trim()
  /** `discretion` carries a note by CHECK (record.ts:510-518); a `requires_note`
   *  reason asks for one too. The refusal is the schema's — the form just shows it. */
  const noteMandatory =
    kind === 'discretion' || reasonRows.find((r) => r.id === reasonCode)?.requires_note === true
  const canSubmit =
    !!contractId && !!cell?.record_id && !!reasonCode && !adjust.isPending && (!noteMandatory || noteTrimmed !== '')

  function resetForm() {
    setContractId('')
    setDay(1)
    setToValue('')
    setReasonCode('')
    setKind('correction')
    setNote('')
    setSaveError(null)
  }

  function onEmployeeChange(nextContractId: string) {
    setConfirmed(false)
    const entry = flatRows.find((e) => e.row.employment_contract_id === nextContractId)
    setContractId(nextContractId)
    setDay(1)
    setToValue(entry?.row.cells[0]?.hours ?? '')
    setSaveError(null)
  }
  function onDayChange(nextDay: number) {
    setConfirmed(false)
    setDay(nextDay)
    setToValue(selectedEntry?.row.cells[nextDay - 1]?.hours ?? '')
    setSaveError(null)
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
    adjust.mutate(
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
        onSuccess: (result) => {
          setWrites((prev) => ({ ...prev, [result.record.id]: result }))
          setLastWriteId(result.record.id)
          setConfirmed(true)
        },
        // BR-16's ceiling is the server's 422 (`DiscretionCeilingExceededDetails`) —
        // whatever the refusal, its Arabic message renders under the form.
        onError: (err) => {
          setConfirmed(false)
          setSaveError(err.messageAr || err.messageEn || 'تعذّر حفظ التعديل')
        },
      },
    )
  }

  /** The log shows the trace of the record the form is on when this session already
   *  saved it — otherwise the latest save's. The full ordered trace, never a delta. */
  const shownWrite = (cell?.record_id && writes[cell.record_id]) || (lastWriteId ? writes[lastWriteId] : null) || null
  const steps = shownWrite?.payable.adjustments ?? []

  const logCols: Col<PayableAdjustmentStep>[] = [
    { key: 'ordinal', header: '#', width: '36px', align: 'center', render: (s) => <Num kind="int" value={s.ordinal} tone="muted" /> },
    { key: 'kind', header: 'النوع', width: '96px', render: (s) => <Badge tone={s.kind === 'grace' ? 'slate' : s.kind === 'discretion' ? 'purple' : 'blue'}>{STEP_KIND_LABEL[s.kind]}</Badge> },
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
    { key: 'ceiling', header: 'السقف', width: '88px', align: 'center', render: (s) => s.above_ceiling ? <Badge tone="red" dot>فوق السقف</Badge> : <Badge tone="slate">ضمن السقف</Badge> },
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
          <Control label="الفترة"><span className="num text-xs font-bold text-slate-800">{PERIOD_LABEL}</span></Control>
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
        <Card title="تسجيل تعديل مسبَّب" icon={<PenLine className="w-3.5 h-3.5" />} refId="FR-ATT-11" className="lg:overflow-y-auto">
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

            <div className="grid grid-cols-2 gap-2 items-start">
              <ReadOnly
                label="من (الحالي)"
                value={fromText !== null ? <span className="num font-bold">{fromText} h</span> : <span className="text-slate-400 text-[11px]">بلا سجل</span>}
              />
              <Field label="إلى (الجديد)" required>
                <Input type="number" step="0.25" numeric disabled={!contractId} className="min-h-[44px] text-sm" value={toValue} onChange={(e) => setToValue(e.target.value)} />
              </Field>
            </div>

            {contractId && cell && cell.record_id === null && (
              <Callout tone="amber" title="لا سجل لهذا اليوم" icon={<AlertTriangle className="w-3.5 h-3.5" />}>
                لا سجل لهذا اليوم — أدخله من T-1/T-2. التعديل يعمل على سجل موجود فقط.
              </Callout>
            )}

            <Field label="رمز السبب" required refId="REASON_CODES">
              <Select className="min-h-[44px] text-sm" value={reasonCode} disabled={!contractId} onChange={(e) => setReasonCode(e.target.value)}>
                <option value="">— اختر السبب —</option>
                {reasonRows.map((r) => <option key={r.id} value={r.id}>{r.name_ar}{r.requires_note ? ' (يتطلب ملاحظة)' : ''}</option>)}
              </Select>
            </Field>

            <Field label="نوع التعديل" required hint="السماح (grace) آلي تحسبه القاعدة — لا يُدخل يدوياً (FR-ATT-14)">
              <Select className="min-h-[44px] text-sm" value={kind} disabled={!contractId} onChange={(e) => setKind(e.target.value as AdjustmentWriteKind)}>
                {ADJUST_KIND_OPTIONS.map((k) => <option key={k} value={k}>{ADJUST_KIND_LABEL[k]}</option>)}
              </Select>
            </Field>

            <Field
              label="ملاحظة حرة"
              hint={noteMandatory ? 'إلزامية لهذا النوع/السبب (BR-16)' : 'اختياري — تفاصيل إضافية للمدقق'}
              error={noteMandatory && noteTrimmed === '' ? 'هذا التعديل يتطلب ملاحظة موثّقة قبل الحفظ.' : undefined}
            >
              <Textarea className="min-h-[64px] text-sm" value={note} onChange={(e) => setNote(e.target.value)} placeholder="مثال: تأكيد شفهي من مهندس القسم بعد اطلاع على السجل الورقي" />
            </Field>

            <div className="flex items-center gap-2 pt-1">
              <Button
                variant="primary" touch icon={<CheckCircle2 className="w-4 h-4" />}
                disabled={!canSubmit}
                title={contractId && cell && cell.record_id === null ? 'لا سجل لهذا اليوم — أدخله من T-1/T-2' : undefined}
                onClick={handleSubmit}
              >
                {adjust.isPending ? 'جارٍ الحفظ…' : 'حفظ التعديل المسبَّب'}
              </Button>
              <Button variant="ghost" touch onClick={resetForm}>مسح</Button>
            </div>
            {saveError && (
              <Callout tone="red" title="تعذّر حفظ التعديل" icon={<AlertTriangle className="w-3.5 h-3.5" />}>
                {saveError}
              </Callout>
            )}
            {confirmed && !saveError && (
              <Callout tone="emerald" icon={<CheckCircle2 className="w-3.5 h-3.5" />}>
                تم حفظ التعديل وربطه بسجل التدقيق — التتبّع الكامل في الجدول.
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
          footer={
            <span className="text-slate-400">
              السجل الكامل يظهر بعد إنشاء واجهة GET /attendance/{'{id}'} (PD-145) — ما يظهر هنا هو تتبّع آخر كتابة ناجحة في هذه الجلسة، بخطواته السابقة كاملةً.
            </span>
          }
        >
          {steps.length === 0 ? (
            <div className="p-4 text-[11px] text-slate-500">
              لا تعديلات موثّقة في هذه الجلسة بعد — أول حفظ ناجح يعرض تتبّع السجل الكامل (payable.adjustments) هنا.
            </div>
          ) : (
            <DataTable
              touch
              cols={logCols}
              rows={steps as PayableAdjustmentStep[]}
              rowKey={(s) => s.attendance_adjustment_id}
              footer
              countLabel="خطوة"
              empty="لا خطوات"
              rowTone={(s) => (s.above_ceiling ? 'danger' : undefined)}
            />
          )}
        </Card>
      </div>
    </Page>
  )
}
