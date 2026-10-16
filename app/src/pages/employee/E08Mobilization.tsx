import { useRef, useState } from 'react'
import {
  ClipboardList, Plus, Copy, Trash2, CircleCheck, CircleAlert, Send, Users, Wallet,
  Target, CalendarClock, ClipboardPaste, XCircle, FilePlus2,
} from 'lucide-react'
import { ATTENDANCE_TYPES, type AttendanceType, type MobilizationInvalidReason } from '@tajwal/contracts'
import { cn } from '../../lib/utils'
import { TESTIDS } from '../../testids'
import { Page, Control, ControlSelect, EmptyState } from '../../ui/Page'
import { Card, Callout, KpiCard } from '../../ui/Card'
import { DataTable, RowCount, type Col } from '../../ui/DataTable'
import { Badge } from '../../ui/Badge'
import { Button, IconButton } from '../../ui/Button'
import { Select, Input, Textarea } from '../../ui/Field'
import { Num, Code } from '../../ui/Num'
import { Modal } from '../../ui/Modal'
import { ApiError } from '../../api/client'
import { refusalOf } from '../../lib/api-errors'
import {
  useCommitMobilizationBatch, useCreateMobilizationBatch, useMobilizationBatch,
  type MobilizationCommitRow, type MobilizationPreview, type MobilizationRowInput,
  type MobilizationRowPreview,
} from '../../api/onboarding'
// The site, department, work-package and job-title pickers come from the SERVER, not from
// the prototype population (P1-FIX-27). What they hold are the ids this screen posts into
// `POST /mobilization/batches`, and a seed id sent into a real database is the failure this
// whole module exists to prevent: the preview would match nothing, or — worse — match
// something. The wiring lane flagged it and could not fix it, because these routes belong
// to two other lanes' modules and none of them existed yet.
import { useDepartments, useSites, useWorkPackages } from '../../api/org'
import { useJobTitles } from '../../api/lookups'
import { OPTION_PAGE } from '../../api/query-plumbing'
import type { ScreenDef } from '../../nav/screens'

/**
 * E-8 «كشف المباشرات» — FR-BIL-5, spec §2.4 and §5.
 *
 * The sheet goes out as a PREVIEW and creates nobody: `POST /mobilization/batches` returns
 * the four outcomes counted over every row, and `POST …/commit {preview_hash}` applies
 * exactly them or refuses with 409 `PreviewStale` and applies nothing. There is
 * deliberately no `PUT /mobilization/batches/{id}` and no way to edit a row after the
 * preview — *a batch whose rows changed is a batch whose preview is a lie*, and the fix
 * for a bad sheet is a NEW batch.
 *
 * Case A6 is the argument for all of it: 456 rows went in, 452 were real men, and the four
 * spelling variants were found by hand months later in an advances aggregation — by which
 * time eleven pairs had been merged by somebody reading names off a screen. A bulk action
 * that applies something other than what was previewed is worse than one that fails,
 * because 456 rows is more than anybody re-reads.
 *
 * Two rules run through every line below. **A row is decided by an id and never by a
 * name** (INV-8): `matched_on` has two members, `national_id` and `passport`, and the
 * screen says which one — an operator told the wrong one goes and looks at the wrong
 * column of his sheet. **A rate is a string** (INV-5): `daily_rate` is
 * `positiveMoneyString` over `NUMERIC(18,4)`, so "40.0000" is held, sent and totalled as
 * the string it was typed as; the totals row below adds them exactly, in integer
 * ten-thousandths, and never through a JS float.
 */

/* ── page-local ─────────────────────────────────────────────────────────────
   Nothing on this screen comes from `src/data` any more (P1-FIX-27). The site, department,
   work package and job title now come from `GET /api/sites`, `/api/sites/{id}/departments`,
   `/api/work-packages?client=` and `/api/job-titles`, which landed with the org and lookups
   wiring — and they had to, because what those pickers hold are the IDS this screen posts
   into `POST /mobilization/batches`. A seed id sent into a real database is the failure the
   whole module exists to prevent: the preview matches nothing, or worse, matches something.
   The SHEET — the fourteen invented men `makeRows(14)` used to pre-load — went earlier, for
   the same reason one step further along: that is the fake data this screen's primary
   action would have turned into people. */

const TARGET_HEADCOUNT = 456

type SheetRow = {
  /** React identity; the server is keyed on `row_no`, which is the operator's own. */
  key: string
  row_no: number
  name_ar: string
  national_id: string
  id_or_passport: string
  job_title_id: string
  device_work_code: string
  /** A decimal STRING from the first keystroke to the contract (INV-5). */
  daily_rate: string
  start_date: string
  readiness: { medical: boolean; safety: boolean; equipment: boolean }
  notes: string
}

/** `MOBILIZATION_OUTCOMES` in Arabic. «duplicate_candidate» is not a word to show anybody. */
const OUTCOME_TILES: { outcome: keyof MobilizationPreview['counts']; label: string; box: string }[] = [
  { outcome: 'new_person', label: 'أشخاص جدد', box: 'bg-emerald-50 border-emerald-300 text-emerald-800' },
  { outcome: 'matched_existing', label: 'مطابق لسجل قائم', box: 'bg-blue-50 border-blue-300 text-blue-800' },
  { outcome: 'duplicate_candidate', label: 'مرشّح تكرار', box: 'bg-amber-50 border-amber-300 text-amber-800' },
  { outcome: 'invalid', label: 'غير صالح', box: 'bg-red-50 border-red-300 text-red-800' },
]

const OUTCOME_BADGE: Record<MobilizationRowPreview['outcome'], { label: string; tone: 'emerald' | 'blue' | 'amber' | 'red' }> = {
  new_person: { label: 'شخص جديد', tone: 'emerald' },
  matched_existing: { label: 'مطابق لسجل قائم', tone: 'blue' },
  duplicate_candidate: { label: 'مرشّح تكرار', tone: 'amber' },
  invalid: { label: 'غير صالح', tone: 'red' },
}

/** What commit DID with the row — «أُنشئ» only where the server actually created a man. */
const COMMITTED_BADGE: Record<MobilizationRowPreview['outcome'], { label: string; tone: 'emerald' | 'blue' | 'amber' | 'red' }> = {
  new_person: { label: 'أُنشئ', tone: 'emerald' },
  matched_existing: { label: 'مطابق لسجل قائم', tone: 'blue' },
  duplicate_candidate: { label: 'مرشّح تكرار', tone: 'amber' },
  invalid: { label: 'غير صالح', tone: 'red' },
}

/** `MOBILIZATION_INVALID_REASONS`, all five, in the words the operator fixes the sheet by. */
const REASON_LABEL: Record<MobilizationInvalidReason, string> = {
  no_id_document: 'لا يوجد رقم وطني ولا جواز على الصف',
  unknown_job_title: 'المهنة غير معروفة في دليل المهن',
  start_date_too_old: 'تاريخ المباشرة أقدم من 60 يوماً',
  duplicate_row_in_batch: 'الصف مكرّر داخل الكشف نفسه',
  /** PD-54: `employment_contract.pay_rate` is NOT NULL, so this is refused HERE and not at commit. */
  no_pay_rate: 'لا يوجد أجر يومي — لا يمكن إنشاء عقد بلا أجر',
}

/** `MOBILIZATION_MATCH_KEYS`. There is no `name` member and there never will be (INV-8). */
const MATCH_LABEL: Record<'national_id' | 'passport', string> = {
  national_id: 'الرقم الوطني',
  passport: 'جواز السفر',
}

const RATE_SHAPE = /^\d+(\.\d{1,4})?$/

/**
 * The sheet's own daily-rate total, added exactly.
 *
 * `positiveMoneyString` allows four decimals and the column is `NUMERIC(18,4)`, so each
 * rate is scaled to integer ten-thousandths and summed as a `BigInt`. Nothing here parses
 * a rate into a float: `Number("40.0000") + Number("40.0000")` is the hazard INV-5 exists
 * to keep off this screen, and it is worse on a tablet because nobody is looking.
 */
function sumRates(rows: SheetRow[]): string {
  let total = 0n
  for (const row of rows) {
    const raw = row.daily_rate.trim()
    if (!RATE_SHAPE.test(raw)) continue
    const dot = raw.indexOf('.')
    const whole = dot === -1 ? raw : raw.slice(0, dot)
    const fraction = dot === -1 ? '' : raw.slice(dot + 1)
    total += BigInt(whole + (fraction + '0000').slice(0, 4))
  }
  const digits = total.toString().padStart(5, '0')
  return `${digits.slice(0, -4)}.${digits.slice(-4)}`
}

function ratedRows(rows: SheetRow[]): number {
  return rows.filter((row) => RATE_SHAPE.test(row.daily_rate.trim())).length
}

function ReadinessChip({ active, label, onClick, disabled }: { active: boolean; label: string; onClick: () => void; disabled?: boolean }) {
  return (
    <button
      onClick={onClick}
      disabled={disabled}
      className={cn(
        // DS-54 — field tablet: ≥44px touch target.
        'inline-flex items-center gap-1.5 rounded-full border px-3 py-2 text-xs font-bold transition min-h-[44px] disabled:opacity-50 disabled:cursor-not-allowed',
        active ? 'bg-emerald-100 border-emerald-300 text-emerald-700' : 'bg-slate-50 border-slate-300 text-slate-400',
      )}
    >
      {active ? <CircleCheck className="w-3.5 h-3.5" /> : <CircleAlert className="w-3.5 h-3.5" />}
      {label}
    </button>
  )
}

export default function Screen({ screen }: { screen: ScreenDef }) {
  const sitesQuery = useSites(undefined, OPTION_PAGE)
  const sites = sitesQuery.data?.rows ?? []
  // The default is the first site the SERVER sent, not a code this file knows. `SHD` was
  // the shutdown site in the prototype; on a real estate it may not exist, and a picker
  // whose value is not among its options is one an operator cannot correct.
  const [siteId, setSiteId] = useState('')
  const selectedSiteId = siteId || sites[0]?.id || ''
  const site = sites.find((s) => s.id === selectedSiteId)

  const departmentsQuery = useDepartments(selectedSiteId || undefined, {}, OPTION_PAGE)
  const departments = departmentsQuery.data?.rows ?? []
  const [department, setDepartment] = useState('')
  const selectedDepartment = department || departments[0]?.name_ar || ''

  const packagesQuery = useWorkPackages({ ...(site?.client_id ? { client: site.client_id } : {}), ...OPTION_PAGE })
  const sitePackages = packagesQuery.data?.rows ?? []
  const [workPackageId, setWorkPackageId] = useState('')
  const selectedWorkPackageId = workPackageId || sitePackages[0]?.id || ''
  const workPackage = sitePackages.find((w) => w.id === selectedWorkPackageId)

  const jobTitlesQuery = useJobTitles(OPTION_PAGE)
  const jobTitles = jobTitlesQuery.data?.rows ?? []
  // Required with NO default in `createMobilizationBatchSchema`: how a man's attendance is
  // counted decides how he is paid, so it is a control and not an assumption.
  const [attendanceType, setAttendanceType] = useState<AttendanceType>('يوميات')
  const [sheetDate, setSheetDate] = useState('2026-04-15')

  const [rows, setRows] = useState<SheetRow[]>([])
  const nextRowNo = useRef(1)
  const [paste, setPaste] = useState('')

  const [preview, setPreview] = useState<MobilizationPreview | null>(null)
  const [previewOpen, setPreviewOpen] = useState(false)
  const [commit, setCommit] = useState<Map<number, MobilizationCommitRow> | null>(null)
  const [notice, setNotice] = useState<string | null>(null)
  /** `details.batch_id` on a 409 is, in the service's own words, «what E-8 re-opens the batch on». */
  const [staleBatchId, setStaleBatchId] = useState<string | undefined>(undefined)

  const createBatch = useCreateMobilizationBatch()
  const commitBatch = useCommitMobilizationBatch()
  const staleBatch = useMobilizationBatch(staleBatchId)

  const locked = commit !== null

  function newRow(cell: Partial<SheetRow> = {}): SheetRow {
    const rowNo = nextRowNo.current
    nextRowNo.current += 1
    return {
      key: `row-${rowNo}`,
      row_no: rowNo,
      name_ar: '',
      national_id: '',
      id_or_passport: '',
      job_title_id: '',
      device_work_code: '',
      daily_rate: '',
      start_date: sheetDate,
      readiness: { medical: false, safety: false, equipment: false },
      notes: '',
      ...cell,
    }
  }

  function updateRow(key: string, patch: Partial<SheetRow>) {
    setRows((rs) => rs.map((r) => (r.key === key ? { ...r, ...patch } : r)))
  }

  /**
   * A copy is a NEW row: `(batch_id, row_no)` is the primary key, so two rows may never
   * leave under one number — the commit diff would then put one man's outcome on another.
   */
  function duplicateRow(row: SheetRow) {
    const copy = newRow({
      name_ar: row.name_ar,
      national_id: '',
      id_or_passport: '',
      job_title_id: row.job_title_id,
      device_work_code: row.device_work_code,
      daily_rate: row.daily_rate,
      start_date: row.start_date,
      readiness: { ...row.readiness },
      notes: row.notes,
    })
    setRows((rs) => {
      const index = rs.findIndex((x) => x.key === row.key)
      if (index < 0) return rs
      return [...rs.slice(0, index + 1), copy, ...rs.slice(index + 1)]
    })
  }

  /**
   * «paste/enter 20 rows»: the operator already has the sheet in his hand, in the column
   * order `screens.md` gives — الاسم، الرقم الوطني، الهوية/الجواز، المهنة، الأجر اليومي،
   * تاريخ المباشرة، ملاحظات. The rate is carried across as the STRING it was pasted as;
   * the job title stays empty unless he picks one from the lookup, because a silently
   * defaulted trade is a rate nobody chose (the preview answers `unknown_job_title`, which
   * is exactly what a preview is for).
   */
  function applyPaste() {
    const parsed = paste
      .split(/\r?\n/)
      .filter((line) => line.trim() !== '')
      .map((line) => {
        const cells = line.includes('\t') ? line.split('\t') : line.split(/\s*[,;]\s*/)
        const cell = (index: number) => (cells[index] ?? '').trim()
        return newRow({
          name_ar: cell(0),
          national_id: cell(1),
          id_or_passport: cell(2),
          daily_rate: cell(4),
          start_date: cell(5) || sheetDate,
          notes: cell(6),
        })
      })
    if (parsed.length === 0) return
    setRows((rs) => [...rs, ...parsed])
    setPaste('')
  }

  function sheetForTheWire(): MobilizationRowInput[] {
    return rows.map((row) => ({
      row_no: row.row_no,
      name_ar: row.name_ar.trim(),
      national_id: row.national_id.trim() || null,
      id_or_passport: row.id_or_passport.trim() || null,
      job_title_id: row.job_title_id || null,
      device_work_code: row.device_work_code.trim() || null,
      // `grade_id` has no control on this sheet and no lookup behind it yet; sending the
      // job title's seed grade would be a value nobody chose.
      grade_id: null,
      daily_rate: row.daily_rate.trim() || null,
      start_date: row.start_date || null,
      readiness: row.readiness,
      notes: row.notes.trim() || null,
    }))
  }

  function requestPreview() {
    if (rows.length === 0 || locked) return
    setNotice(null)
    createBatch
      .mutateAsync({
        // Site, work package and department sit on the BATCH and never on a row: a
        // mobilization sheet is one crew arriving at one place, and putting them per row
        // invites 456 chances to mistype a site.
        site_id: selectedSiteId,
        work_package_id: selectedWorkPackageId || null,
        // The seed departments are names, not ids; nothing is claimed to be saved that the
        // API has no id for (flagged for P1-T12's `/api/sites/{id}/departments`).
        department_id: null,
        attendance_type: attendanceType,
        rows: sheetForTheWire(),
      })
      .then((result) => {
        setPreview(result)
        setPreviewOpen(true)
      })
      .catch((error: unknown) => setNotice(refusalOf(error)))
  }

  function commitPreview() {
    if (!preview) return
    setNotice(null)
    commitBatch
      .mutateAsync({ batchId: preview.batch_id, previewHash: preview.preview_hash })
      .then((result) => {
        setCommit(new Map(result.rows.map((row) => [row.row_no, row])))
        setPreviewOpen(false)
      })
      .catch((error: unknown) => {
        setNotice(refusalOf(error))
        setPreviewOpen(false)
        if (error instanceof ApiError) {
          // Nothing was applied: the preview the operator is holding is void, and the
          // batch it names is re-read so he sees the state the batch is actually in
          // rather than the state his screen still believes.
          setPreview(null)
          const batchId = error.details['batch_id']
          if (typeof batchId === 'string') setStaleBatchId(batchId)
        }
      })
  }

  /** There is no reopen: the fix for a bad sheet is a new batch, which costs one paste. */
  function startAgain() {
    setRows([])
    nextRowNo.current = 1
    setPreview(null)
    setPreviewOpen(false)
    setCommit(null)
    setNotice(null)
    setStaleBatchId(undefined)
  }

  const attention = preview ? preview.rows.filter((row) => row.outcome !== 'new_person') : []
  const fullyReady = rows.filter((r) => r.readiness.medical && r.readiness.safety && r.readiness.equipment).length
  const progressPct = Math.min(100, +((rows.length / TARGET_HEADCOUNT) * 100).toFixed(1))

  const cols: Col<SheetRow>[] = [
    {
      key: 'name', header: 'الاسم', sticky: true, width: '190px',
      render: (r) => (
        <div className="min-w-[170px]">
          <Input data-testid={TESTIDS.e8.name} data-row-key={String(r.row_no)} value={r.name_ar} onChange={(e) => updateRow(r.key, { name_ar: e.target.value })} disabled={locked} placeholder="اسم العامل" className="text-sm font-bold" />
        </div>
      ),
    },
    {
      key: 'national_id', header: 'الرقم الوطني', numeric: true, width: '140px',
      render: (r) => <Input data-testid={TESTIDS.e8.nationalId} data-row-key={String(r.row_no)} numeric value={r.national_id} onChange={(e) => updateRow(r.key, { national_id: e.target.value })} disabled={locked} className="text-sm w-32" />,
    },
    {
      key: 'id_or_passport', header: 'الهوية / الجواز', numeric: true, width: '120px',
      render: (r) => <Input data-testid={TESTIDS.e8.idOrPassport} data-row-key={String(r.row_no)} numeric value={r.id_or_passport} onChange={(e) => updateRow(r.key, { id_or_passport: e.target.value })} disabled={locked} className="text-sm w-28" />,
    },
    {
      key: 'job', header: 'المهنة والدرجة', width: '190px',
      render: (r) => (
        <Select data-testid={TESTIDS.e8.jobTitle} data-row-key={String(r.row_no)} value={r.job_title_id} disabled={locked} onChange={(e) => updateRow(r.key, { job_title_id: e.target.value })} className="text-sm">
          <option value="">— بلا مهنة —</option>
          {jobTitles.map((j) => <option key={j.id} value={j.id}>{j.name_ar}</option>)}
        </Select>
      ),
    },
    {
      key: 'device_work_code', header: 'رمز العمل على الجهاز', width: '170px',
      render: (r) => (
        <Input
          data-testid={TESTIDS.e8.deviceWorkCode}
          data-row-key={String(r.row_no)}
          value={r.device_work_code}
          onChange={(e) => updateRow(r.key, { device_work_code: e.target.value })}
          disabled={locked}
          maxLength={60}
          className="text-sm w-36"
        />
      ),
    },
    {
      key: 'daily_rate', header: 'الأجر اليومي', sub: 'د.أ', numeric: true, width: '110px',
      total: (rs) => <Num value={sumRates(rs)} kind="money" tone="total" />,
      render: (r) => (
        // The value stays the STRING he typed: no `Number(e.target.value) || 0` anywhere
        // on this path, or "40.0000" redraws as "40" before it has left the tablet.
        <Input data-testid={TESTIDS.e8.dailyRate} data-row-key={String(r.row_no)} type="number" step="0.0001" min="0" numeric disabled={locked}
          value={r.daily_rate} onChange={(e) => updateRow(r.key, { daily_rate: e.target.value })}
          className="text-sm w-24" />
      ),
    },
    {
      key: 'start_date', header: 'تاريخ المباشرة', numeric: true, width: '130px',
      render: (r) => <Input data-testid={TESTIDS.e8.startDate} data-row-key={String(r.row_no)} type="date" numeric value={r.start_date} onChange={(e) => updateRow(r.key, { start_date: e.target.value })} disabled={locked} className="text-sm w-32" />,
    },
    {
      key: 'readiness', header: 'الجاهزية', width: '260px',
      render: (r) => (
        <div className="flex items-center gap-1 flex-wrap">
          <ReadinessChip active={r.readiness.medical} label="فحص طبي" onClick={() => updateRow(r.key, { readiness: { ...r.readiness, medical: !r.readiness.medical } })} disabled={locked} />
          <ReadinessChip active={r.readiness.safety} label="تدريب سلامة" onClick={() => updateRow(r.key, { readiness: { ...r.readiness, safety: !r.readiness.safety } })} disabled={locked} />
          <ReadinessChip active={r.readiness.equipment} label="معدات" onClick={() => updateRow(r.key, { readiness: { ...r.readiness, equipment: !r.readiness.equipment } })} disabled={locked} />
        </div>
      ),
    },
    {
      key: 'notes', header: 'ملاحظات', width: '170px',
      render: (r) => <Input value={r.notes} onChange={(e) => updateRow(r.key, { notes: e.target.value })} disabled={locked} placeholder="—" className="text-sm" />,
    },
    {
      key: 'outcome', header: 'نتيجة التثبيت', align: 'center', width: '150px',
      render: (r) => {
        const applied = commit?.get(r.row_no)
        if (!applied) return <span className="text-[11px] text-slate-400">—</span>
        const badge = COMMITTED_BADGE[applied.outcome]
        return (
          <div className="flex flex-col items-center gap-1">
            <Badge tone={badge.tone} dot>{badge.label}</Badge>
            <span className="text-[10px] text-slate-500">{applied.person_name_ar ?? r.name_ar}</span>
          </div>
        )
      },
    },
    {
      key: 'actions', header: 'إجراءات', align: 'center', width: '80px',
      render: (r) => (
        <div className="flex items-center justify-center gap-1">
          <IconButton touch icon={<Copy className="w-3.5 h-3.5" />} onClick={() => duplicateRow(r)} disabled={locked} title="تكرار الصف" />
          <IconButton touch icon={<Trash2 className="w-3.5 h-3.5 text-red-500" />} onClick={() => setRows((rs) => rs.filter((x) => x.key !== r.key))} disabled={locked} title="حذف الصف" />
        </div>
      ),
    },
  ]

  return (
    <Page
      screen={screen}
      icon={<ClipboardList className="w-4 h-4" />}
      actions={
        locked
          ? <Button data-testid={TESTIDS.e8.startAgain} variant="primary" touch icon={<FilePlus2 className="w-4 h-4" />} onClick={startAgain}>بدء كشف جديد</Button>
          : (
            <Button
              data-testid={TESTIDS.e8.preview} variant="primary" touch icon={<Send className="w-4 h-4" />}
              onClick={requestPreview} disabled={rows.length === 0 || createBatch.isPending}
            >
              معاينة الكشف
            </Button>
          )
      }
      toolbar={
        <>
          <Control label="الموقع" className="min-h-[44px] text-sm">
            <ControlSelect data-testid={TESTIDS.e8.site}
              className="text-sm" value={selectedSiteId} disabled={locked}
              onChange={(e) => {
                // The department and the package belong to the site; changing it clears
                // both back to «whatever the server sends for the new one» rather than
                // carrying a department of the old site into the new one's sheet.
                setSiteId(e.target.value)
                setDepartment('')
                setWorkPackageId('')
              }}
            >
              {sites.map((s) => <option key={s.id} value={s.id}>{s.name_ar}</option>)}
            </ControlSelect>
          </Control>
          <Control label="القسم" className="min-h-[44px] text-sm">
            <ControlSelect data-testid={TESTIDS.e8.department} className="text-sm" value={selectedDepartment} onChange={(e) => setDepartment(e.target.value)} disabled={locked}>
              {departments.map((d) => <option key={d.id} value={d.name_ar}>{d.name_ar}</option>)}
            </ControlSelect>
          </Control>
          <Control label="حزمة العمل" className="min-h-[44px] text-sm">
            <ControlSelect data-testid={TESTIDS.e8.workPackage} className="text-sm" value={selectedWorkPackageId} onChange={(e) => setWorkPackageId(e.target.value)} disabled={locked}>
              {sitePackages.map((w) => <option key={w.id} value={w.id}>{w.name} — {w.po_number ?? '—'}</option>)}
            </ControlSelect>
          </Control>
          <Control label="نوع الدوام" className="min-h-[44px] text-sm">
            <ControlSelect data-testid={TESTIDS.e8.attendanceType}
              className="text-sm" value={attendanceType} disabled={locked}
              onChange={(e) => setAttendanceType(e.target.value as AttendanceType)}
            >
              {ATTENDANCE_TYPES.map((a) => <option key={a} value={a}>{a}</option>)}
            </ControlSelect>
          </Control>
          <Control label="تاريخ المباشرة الافتراضي" className="min-h-[44px] text-sm">
            <input data-testid={TESTIDS.e8.sheetDate} type="date" value={sheetDate} onChange={(e) => setSheetDate(e.target.value)} disabled={locked} className="num text-sm font-bold bg-transparent border-0 focus:ring-0 focus:outline-none" />
          </Control>
          {locked && <Badge tone="slate" dot>مقفل — مثبّت على الخادم</Badge>}
        </>
      }
    >
      {notice && (
        <Callout className="shrink-0" tone="red" icon={<XCircle className="w-3.5 h-3.5" />} title="رُفض التثبيت — لم يُكتب شيء">
          <span>{notice}</span>
          <div className="mt-1">
            أعد المعاينة قبل أي تثبيت آخر؛ الكشف أمامك كما هو ولم يتغيّر منه شيء.
            {staleBatch.data && <> حالة الكشف على الخادم الآن: <strong>{staleBatch.data.status === 'committed' ? 'مثبّت' : staleBatch.data.status === 'abandoned' ? 'متروك' : 'معايَن'}</strong>.</>}
          </div>
        </Callout>
      )}

      <Callout className="shrink-0" tone="slate" title={`حشد ${site?.name_ar ?? '—'} — ${workPackage?.name ?? ''}`} icon={<CalendarClock className="w-3.5 h-3.5" />}>
        هذا الكشف هو الآلية التي عبّأت <Num value={TARGET_HEADCOUNT} kind="int" bold /> عاملاً لحشد الشت داون السابق («بينزلوا بيلاقوا بصمتهم جاهزة») — الحقول المطلوبة: الاسم، الرقم الوطني، الهوية/الجواز، المهنة والدرجة، الأجر اليومي، تاريخ المباشرة، الجاهزية، ملاحظات (FR-BIL-5). لا يُنشأ أحد قبل المعاينة، ولا يُثبَّت إلا ما عُوين بالضبط.
      </Callout>

      <div className="shrink-0 grid grid-cols-4 gap-3">
        <KpiCard label="عدد الأشخاص في الكشف" value={<Num value={rows.length} kind="int" bold />} icon={<Users className="w-4 h-4" />} tone="blue" context={<>من أصل <Num value={TARGET_HEADCOUNT} kind="int" /> مستهدَف لهذا الحشد</>} />
        <KpiCard label="إجمالي الأجر اليومي" value={<Num value={sumRates(rows)} kind="money" bold />} icon={<Wallet className="w-4 h-4" />} tone="emerald" context={<>د.أ/يوم — <RowCount n={ratedRows(rows)} label="صفاً يحمل أجراً" /></>} />
        <KpiCard
          label="جاهزون بالكامل"
          value={<><Num value={fullyReady} kind="int" bold /><span className="text-sm text-slate-400"> / </span><Num value={rows.length} kind="int" tone="muted" /></>}
          icon={<CircleCheck className="w-4 h-4" />} tone="amber" context="فحص طبي + تدريب سلامة + معدات"
        />
        <KpiCard label="نسبة الإنجاز من المستهدَف" value={<Num value={progressPct} kind="num" dp={1} suffix="%" bold />} icon={<Target className="w-4 h-4" />} tone="purple" context={<><Num value={Math.max(0, TARGET_HEADCOUNT - rows.length)} kind="int" /> عاملاً متبقٍ لبلوغ الحشد الكامل</>} />
      </div>

      {!locked && (
        <Card className="shrink-0" title="لصق الكشف كما هو" icon={<ClipboardPaste className="w-3.5 h-3.5" />} refId="FR-BIL-5"
          actions={<Button variant="secondary" touch icon={<ClipboardPaste className="w-4 h-4" />} onClick={applyPaste} disabled={paste.trim() === ''}>إدراج الصفوف</Button>}
          footer={<span className="text-[10px] text-slate-500">سطر لكل عامل، والأعمدة مفصولة بجدولة (Tab) بالترتيب: الاسم، الرقم الوطني، الهوية/الجواز، المهنة، الأجر اليومي، تاريخ المباشرة، ملاحظات.</span>}
        >
          <Textarea
            className="text-sm min-h-[72px]"
            value={paste}
            onChange={(e) => setPaste(e.target.value)}
            placeholder={'محمد أبو صعيليك\t9901000001\t\t\t40.0000\t2026-04-15'}
          />
        </Card>
      )}

      <Card className="shrink-0"
        title="كشف المباشرات" icon={<ClipboardList className="w-3.5 h-3.5" />} refId="FR-BIL-5" bodyClass="p-0"
        actions={!locked && <Button data-testid={TESTIDS.e8.addRow} variant="secondary" touch icon={<Plus className="w-4 h-4" />} onClick={() => setRows((rs) => [...rs, newRow()])}>إضافة صف</Button>}
        footer={
          locked
            ? <span className="text-[10px] text-slate-500">الكشف مقفل: لا يوجد تعديل على صف بعد التثبيت — علاج الكشف الخاطئ كشف جديد، لا تحرير كشف مُطبَّق.</span>
            : <span className="text-[10px] text-slate-500">لا يُنشئ زرّ «معاينة الكشف» أحداً: يُعيد الخادم النتائج الأربع محسوبة على كل صف، والتثبيت بعدها ببصمة المعاينة نفسها.</span>
        }
      >
        {rows.length === 0 ? (
          <EmptyState
            icon={<ClipboardList className="w-5 h-5" />}
            title="الكشف فارغ"
            hint="الصق الكشف الذي بين يديك أعلاه، أو أضف صفاً واحداً وابدأ بالإدخال. لا توجد أسماء جاهزة هنا — كل اسم في هذا الكشف يصير شخصاً."
          />
        ) : (
          <DataTable data-testid={TESTIDS.e8.table} rowTestId={TESTIDS.e8.row} cols={cols} rows={rows} rowKey={(r) => r.key} footer countLabel="عامل" touch />
        )}
      </Card>

      <Modal
        data-testid={TESTIDS.e8.previewDialog}
        open={previewOpen && preview !== null}
        onClose={() => setPreviewOpen(false)}
        title="معاينة كشف المباشرة — قبل التثبيت"
        icon={<Send className="w-4 h-4" />}
        refId="FR-BIL-5"
        width="max-w-4xl"
        footer={
          <>
            <Button variant="secondary" touch onClick={() => setPreviewOpen(false)}>إلغاء</Button>
            <Button data-testid={TESTIDS.e8.commit} variant="primary" touch icon={<CircleCheck className="w-4 h-4" />} onClick={commitPreview} disabled={commitBatch.isPending}>
              تثبيت الكشف
            </Button>
          </>
        }
      >
        {preview && (
          <>
            <div className="grid grid-cols-4 gap-2">
              {OUTCOME_TILES.map((tile) => (
                <div key={tile.outcome} className={cn('rounded border p-2', tile.box)}>
                  <div className="text-[10px] font-bold opacity-80 truncate">{tile.label}</div>
                  <div className="text-2xl font-bold leading-tight mt-0.5">
                    <Num value={preview.counts[tile.outcome]} kind="int" />
                  </div>
                </div>
              ))}
            </div>

            <div className="flex items-center justify-between gap-2 flex-wrap">
              <RowCount n={preview.total_row_count} label="صفاً في الكشف" />
              <span className="text-[10px] text-slate-500">بصمة المعاينة: <Code>{preview.preview_hash}</Code></span>
            </div>

            <Callout tone="blue">
              يُطبّق التثبيت هذه النتائج بالضبط ولا شيء غيرها. إذا تغيّرت البيانات بعد المعاينة رفض الخادم التثبيت ولم يكتب شيئاً — والصفوف التي تحتاج قراراً بشرياً تبقى على الكشف بلا إنشاء.
            </Callout>

            {attention.length === 0 ? (
              <p className="text-xs text-slate-600">كل صفوف الكشف جديدة ولا يحتاج أيٌّ منها قراراً بشرياً.</p>
            ) : (
              <div className="border border-slate-200 rounded overflow-hidden">
                <DataTable
                  cols={attentionCols}
                  rows={attention}
                  rowKey={(r) => r.row_no}
                  empty="—"
                />
              </div>
            )}
          </>
        )}
      </Modal>
    </Page>
  )
}

/**
 * The rows the preview hands back to a human: everything that is not a plain `new_person`.
 * The «الاسم» column is here so the operator can SEE the spelling he is being asked about —
 * it is not what decided anything, and the decision column names the id key that did
 * (INV-8, PD-41).
 */
const attentionCols: Col<MobilizationRowPreview>[] = [
  { key: 'row_no', header: 'الصف', numeric: true, width: '60px', render: (r) => <Num value={r.row_no} kind="int" /> },
  { key: 'name', header: 'الاسم', width: '170px', render: (r) => <span className="text-xs font-bold text-slate-800">{r.name_ar}</span> },
  {
    key: 'ident', header: 'الرقم الوطني / الجواز', numeric: true, width: '150px',
    render: (r) => <Code>{r.national_id ?? r.id_or_passport ?? '—'}</Code>,
  },
  {
    key: 'outcome', header: 'النتيجة', width: '130px',
    render: (r) => <Badge tone={OUTCOME_BADGE[r.outcome].tone} dot>{OUTCOME_BADGE[r.outcome].label}</Badge>,
  },
  {
    key: 'why', header: 'السبب / المفتاح الذي طابق', width: '320px',
    render: (r) => (
      <div className="space-y-1">
        {r.matched_on && (
          <div className="text-[11px] text-slate-700">
            طابق على <strong>{MATCH_LABEL[r.matched_on]}</strong>
            {(r.candidate_person_name_ar ?? r.person_name_ar) && (
              <> — الشخص القائم <span>{r.candidate_person_name_ar ?? r.person_name_ar}</span></>
            )}
          </div>
        )}
        {r.invalid_reasons.map((code) => (
          <div key={code} className="text-[11px] text-red-700">• {REASON_LABEL[code]}</div>
        ))}
      </div>
    ),
  },
]
