import { useMemo, useState } from 'react'
import { FileSignature, Printer, AlertTriangle, MoonStar } from 'lucide-react'
import { Page, Control, ControlSelect, EmptyState } from '../../ui/Page'
import { Card, Callout } from '../../ui/Card'
import { DataTable, RowCount, type Col } from '../../ui/DataTable'
import { Pager } from '../../ui/Pager'
import { Code } from '../../ui/Num'
import { Badge, StatusDot } from '../../ui/Badge'
import { Button } from '../../ui/Button'
import { Stat } from '../../ui/Field'
import type { ScreenDef } from '../../nav/screens'
import type { AttendanceDayKind, SegmentOrigin } from '@tajwal/contracts'
import {
  useDailySheetPrint,
  useDailySheets,
  type DailySheetPrintRow,
  type DailySheetSignature,
  type DailySheetStatus,
} from '../../api/sheets'
import { cn } from '../../lib/utils'
import { fmtDate, fmtDateTime } from '../../lib/format'
import { KIND_TINT } from './cell-styles'
import { usePage } from '../../api/query-plumbing'

/**
 * T-9 — الكشف اليومي الموقَّع، مطبوعاً (gate.md:138; docs/screens.md:107;
 * spec.md:470; PD-145). WIRED (P3-T15) against `sync.ts`'s contracts.
 *
 * This screen is the SIGNED ARTEFACT, not the signing act: it asks
 * `GET /daily-sheets/{id}/print` for a `DailySheetPrintView` (sync.ts:899-931)
 * and renders what comes back — header, rows, totals, both signature blocks.
 * The prototype's `buildSheetRows()` / `synthTimes()` over packages/seed-data,
 * its browser-computed basic/OT/holiday split (sync.ts:829-831 deletes exactly
 * that: «a printed number the client invented is a number somebody will be
 * asked to defend in front of the client»), the two `useState` signature
 * booleans, the in-page «توقيع الآن» modal and `regenerate` are all DELETED —
 * signing belongs to T-2 (lane B), never to this screen.
 *
 * BOTH SIGNATURE BLOCKS ARE ALWAYS PRESENT (sync.ts:893-897): the client's
 * block is pending through phase 3, and it renders PENDING — dashed rule,
 * «بانتظار التوقيع», no date line — because a printed sheet with one signature
 * block reads as a sheet that needs one signature, and this sheet needs two.
 *
 * A printed page has no «show more»: every fetched row renders at once, with
 * nothing hover-only and nothing collapsed.
 *
 * THE SERVER SIDE LANDED under P3-T27 (9 Sep 2026, PD-322…PD-326). A failed
 * call still renders as an `ApiError` callout with `messageAr` + trace id —
 * never a crash, never a fabricated sheet.
 *
 * ## PD-673 R1 / §20 — THE TIMES COLUMN IS SEGMENTS, NOT ONE PAIR (WS-E3)
 *
 * `in_at`/`out_at` on a row are ONE pair — MIN in, MAX out — and on a SPLIT day
 * that is not what happened: 08:00–12:00 and 14:00–18:00 collapse into
 * «08:00 – 18:00», ten hours the supervisor never worked and a client
 * representative is being asked to sign. So the row prints `segments`, one per
 * line, each with the origin that says WHO vouched for it (§10): «من الجهاز»,
 * «مصلح», «يدوي», «مقترح من الروستر — اعتمده المشرف». Chosen by the enum VALUE
 * (`SEGMENT_ORIGIN_AR`) and never by a server `messageEn`: the vocabulary on a
 * signed sheet is this screen's, not the API's.
 *
 * THE THREE EMPTY CASES ARE THREE DIFFERENT ANSWERS, which is the whole point
 * (PD-325's «an empty pair with no explanation reads as data that went missing»):
 *
 *   · `contract_exempt` → «معفى من البصمة». A fixed-pay exempt contract needs
 *     no segments (§12.0), so before this field it printed the same blank cell
 *     as an absent worker — a claim, and a false one: the day WAS checked.
 *   · a record with no clocks and no segments → «بلا أوقات». ONLY a legacy
 *     totals-only capture (R4) says this; no product path writes one any more.
 *   · no record at all → «—» and nothing else. The day kind is already beside
 *     the name as a badge (غياب / إجازة / عطلة), so this cell says only that
 *     there is no attendance to print.
 *
 * ADJUSTMENTS ARE NOT SEGMENTS. `adjusted`/`note` print as their own labelled
 * line («تسوية: …»), never folded into a clock pair — an adjustment changes
 * what was PAID, not when the person was in and out.
 */

const DEFAULT_DATE = '2026-08-18'

/**
 * T-9's own selectors. `app/src/testids.ts` carries no `t9` block — this screen is
 * read-only and its selectors are quoted here rather than re-exported — so they
 * follow the house shape of a screen-local block: English business keys, values
 * prefixed with the screen token.
 */
const T9 = {
  row: 't9-row',
  segment: 't9-segment',
  exempt: 't9-exempt',
  legacyNoTimes: 't9-legacy-no-times',
  absent: 't9-absent',
  adjustment: 't9-adjustment',
} as const

/** `daily_sheet.status` → Arabic label for the picker and the sheet's status line. */
const STATUS_LABEL: Record<DailySheetStatus, string> = {
  open: 'مفتوح',
  supervisor_signed: 'موقَّع من المشرف',
  client_signed: 'موقَّع من العميل',
  locked: 'مقفل',
}

/**
 * `SegmentOrigin` → the words printed beside that segment. PD-673 R1: an origin
 * «is shown wherever the segment is shown», and study §10 says the answer to
 * «من أين جاءت الساعات؟» is not a pairing rule's internal vocabulary.
 *
 * Keyed by the enum VALUE over the CLOSED list — `satisfies Record<SegmentOrigin, string>`
 * makes a fifth origin a COMPILE error here rather than a blank cell on a signed
 * sheet. The API sends no label for a segment and this screen reads no server
 * `messageEn`: the paper's vocabulary belongs to the paper.
 */
const SEGMENT_ORIGIN_AR = {
  device: 'من الجهاز',
  device_repaired: 'مصلح',
  supervisor_typed: 'يدوي',
  roster_suggestion_accepted: 'مقترح من الروستر — اعتمده المشرف',
} satisfies Record<SegmentOrigin, string>

/** BR-5 / PD-673 R1 — a segment that ends on the next calendar day says SO, in words. */
const NEXT_DAY_MARK = 'ينتهي في اليوم التالي'

/**
 * THE TIMES CELL — one printed column replacing this screen's former الدخول/الخروج pair.
 *
 * Three branches, and the ORDER is the argument: segments are what happened, so they
 * answer first; the legacy scalars are only consulted when there are none (a pre-cut-over
 * row whose hours live on the record rather than on a segment — R4 keeps those readable);
 * and «بلا أوقات» is the LAST words about a record, because the only thing left to say
 * is that it carries totals and no instants.
 *
 *   1. `contract_exempt` (PD-673 R9) — «معفى من البصمة», and nothing else on the cell.
 *      An exempt contract needs no segments by definition (§12.0), so this branch is what
 *      keeps it from reading as an empty cell; and any stray segments it happens to hold
 *      are NOT attendance (R7's carve-out), so printing them beside it would invite the
 *      signer to vouch for hours the person is not paid on.
 *   2. `segments` (PD-673 R1) — one line per segment, `08:00 – 12:00 · من الجهاز`, in the
 *      SERVER's order (`loadEffectiveSegments` sorts by `in_at`), each with its origin and
 *      «ينتهي في اليوم التالي» when it crosses. A split day prints every line.
 *   3. the legacy scalars `in_at`/`out_at` — a pre-cut-over row, one pair.
 *   4. a record with neither — «بلا أوقات», the legacy totals-only capture (R4).
 *   5. no record at all — «—». The day kind is already a badge beside the name, and a bare
 *      dash here says «nothing to print» without claiming anything about why.
 */
function TimesCell({ row }: { row: DailySheetPrintRow }) {
  if (row.contract_exempt) {
    return (
      <span className="text-[10px] font-bold text-slate-600" data-testid={T9.exempt}>
        معفى من البصمة
      </span>
    )
  }
  if (row.segments.length > 0) {
    return (
      <div className="space-y-0.5">
        {row.segments.map((segment, index) => (
          <div
            key={`${segment.in_at}-${segment.out_at}-${index}`}
            className="num whitespace-nowrap"
            data-testid={T9.segment}
          >
            <span className="font-bold text-slate-800">
              {segment.in_at} – {segment.out_at}
            </span>
            <span className="text-slate-400"> · </span>
            <span className="font-sans text-[10px] text-slate-600">
              {SEGMENT_ORIGIN_AR[segment.origin]}
            </span>
            {segment.crosses_midnight && (
              <span className="font-sans text-[9px] text-indigo-600"> · {NEXT_DAY_MARK}</span>
            )}
          </div>
        ))}
      </div>
    )
  }
  if (row.in_at !== null && row.out_at !== null) {
    return (
      <span className="num font-bold text-slate-800 whitespace-nowrap">
        {row.in_at} – {row.out_at}
        {row.crosses_midnight && (
          <span className="font-sans text-[9px] text-indigo-600"> · {NEXT_DAY_MARK}</span>
        )}
      </span>
    )
  }
  // A record that carries totals and no instants — the only shape «بلا أوقات» describes.
  if (row.record_id !== null) {
    return (
      <span className="text-[10px] text-slate-400" data-testid={T9.legacyNoTimes}>
        بلا أوقات
      </span>
    )
  }
  return (
    <span className="text-slate-300" data-testid={T9.absent}>
      —
    </span>
  )
}


/** Non-عمل kinds carry a badge beside the name so the paper says what the day was. */
const KIND_BADGE: Partial<Record<AttendanceDayKind, string>> = {
  'غياب': 'غياب',
  'إجازة معتمدة': 'إجازة',
  'عطلة رسمية': 'عطلة رسمية',
  'راحة': 'راحة',
  'جمعة': 'جمعة',
  'خارج الروستر': 'خارج الروستر',
}

/** The five phase-4 hour buckets (sync.ts:817-818) — «—» while null, never 0. */
const PHASE4_COLS: { key: 'basic' | 'ot_authorised' | 'ot_unauthorised' | 'rest' | 'holiday'; header: string }[] = [
  { key: 'basic', header: 'أساسي' },
  { key: 'ot_authorised', header: 'إض. مفوَّض' },
  { key: 'ot_unauthorised', header: 'إض. غ.مفوَّض' },
  { key: 'rest', header: 'راحة' },
  { key: 'holiday', header: 'عطلة' },
]

/** One signature block, from the server's own `DailySheetSignature` (sync.ts:877-883). */
function SignatureBlock({
  heading,
  party,
  signature,
}: {
  heading: string
  party: 'blue' | 'emerald'
  signature: DailySheetSignature
}) {
  // `signed_at === null` IS the pending state (sync.ts:872-876) — there is no third literal.
  const signedAt = signature.signed_at
  const signed = signedAt !== null
  return (
    <div className={cn('border rounded p-3', signed ? (party === 'blue' ? 'border-blue-300 bg-blue-50/40' : 'border-emerald-300 bg-emerald-50/40') : 'border-slate-300 border-dashed')}>
      <div className="text-[10px] font-bold text-slate-500 mb-2">{heading}</div>
      {signed ? (
        <>
          <div className={cn('text-sm font-bold', party === 'blue' ? 'text-blue-900' : 'text-emerald-900')} style={{ fontFamily: 'cursive' }}>{signature.signed_by_name_ar}</div>
          <div className="text-[10px] text-slate-500 mt-0.5">{signature.signed_by_title_ar}</div>
          <div className="h-8 border-b border-slate-300 mt-2" />
          <div className="text-[10px] text-slate-400 mt-1">تاريخ التوقيع: <span className="num">{fmtDate(signedAt)}</span></div>
        </>
      ) : (
        // Pending renders the dashed rule and «بانتظار التوقيع» — never blank, never a
        // date line, and no sign button: the signing act is T-2's, not this screen's.
        <div className="h-14 border-b border-dashed border-slate-300 flex items-end justify-center pb-1 text-[10px] text-slate-300">بانتظار التوقيع</div>
      )}
    </div>
  )
}

export default function Screen({ screen }: { screen: ScreenDef }) {
  const [date, setDate] = useState(DEFAULT_DATE)
  const [selectedId, setSelectedId] = useState('')
  const { page, limit, setPage, resetPage } = usePage()

  // ── the wired data: the day's sheets, then the chosen sheet's print view ──
  const listQuery = useDailySheets({ date, page, limit })
  const sheets = useMemo(() => listQuery.data?.rows ?? [], [listQuery.data])
  // Auto-select the day's first sheet; a stale pick from a previous date falls back to it too.
  const effectiveSheetId = sheets.some((s) => s.id === selectedId) ? selectedId : sheets[0]?.id
  const printQuery = useDailySheetPrint(effectiveSheetId)
  const view = printQuery.data ?? null

  const fetchError = listQuery.error ?? printQuery.error ?? null

  const cols: Col<DailySheetPrintRow>[] = [
    { key: 'idx', header: '#', align: 'center', width: '28px', render: (_r, i) => <span className="text-slate-400">{i + 1}</span> },
    { key: 'jobNo', header: 'الرقم الموحد', width: '76px', render: (r) => <Code className="text-blue-700 font-bold">{r.job_no}</Code> },
    {
      key: 'name', header: 'الاسم والمسمى الوظيفي',
      render: (r) => (
        <div>
          <div className="font-bold text-slate-800 flex items-center gap-1.5">
            <span>{r.name_ar}</span>
            {KIND_BADGE[r.kind] && <Badge tone={r.kind === 'غياب' ? 'red' : r.kind === 'إجازة معتمدة' ? 'blue' : 'slate'}>{KIND_BADGE[r.kind]}</Badge>}
            {r.out_of_roster && <Badge tone="purple">خارج الروستر</Badge>}
            {r.stale_reference && <Badge tone="amber" >مرجع قديم (تزامن لاحق)</Badge>}
          </div>
          <div className="text-[10px] text-slate-500">{r.job_title_ar ?? '—'}</div>
        </div>
      ),
    },
    {
      // ONE column for the whole day's attendance (PD-673 R1, §20): the former الدخول/الخروج
      // pair could only ever hold ONE pair, so a split day lost an interval on paper.
      key: 'times', header: 'الأوقات', width: '132px',
      render: (r) => <TimesCell row={r} />,
    },
    {
      key: 'hours', header: 'الساعات', align: 'center', width: '84px',
      // INV-7 crosses the print boundary: null is NO RECORD and prints nothing;
      // '0' is a recorded zero and prints its own string. Never a reformat.
      total: () => (view ? <span className="num">{view.totals.actual}</span> : null),
      render: (r) => (
        <span className={cn('relative inline-flex min-w-[36px] min-h-[24px] items-center justify-center rounded px-1', KIND_TINT[r.kind])}>
          {r.adjusted && (
            <span className="absolute top-0 right-0 w-0 h-0 border-t-[7px] border-l-[7px] border-t-amber-600 border-l-transparent" />
          )}
          {r.crosses_midnight && <MoonStar className="absolute bottom-0 left-0 w-2.5 h-2.5 text-indigo-500" />}
          {r.hours !== null && <span className="num font-bold">{r.hours}</span>}
        </span>
      ),
    },
    ...PHASE4_COLS.map((c): Col<DailySheetPrintRow> => ({
      key: c.key, header: c.header, align: 'center', width: '72px',
      total: () => {
        const value = view?.totals[c.key]
        return value === null || value === undefined ? <span className="text-slate-300">—</span> : <span className="num">{value}</span>
      },
      render: (r) => (r[c.key] === null ? <span className="text-slate-300">—</span> : <span className="num">{r[c.key]}</span>),
    })),
    {
      key: 'source', header: 'المصدر', align: 'center', width: '64px',
      // FR-ATT-11's legend, printed: the signer is entitled to see which hours a
      // machine recorded and which a supervisor typed.
      render: (r) => (r.source === null ? <span className="text-slate-300">—</span> : <span className="text-[10px] font-semibold text-slate-600">{r.source}</span>),
    },
    {
      // §2.8's adjustment, printed as an ADJUSTMENT: the note alone reads as a stray remark,
      // and a note typed into this cell must never be mistaken for a clock or a segment.
      // `adjusted` is the flag (any non-`grace` adjustment — grace adds no hours), so a row
      // with `note: null` and `adjusted: true` still says «تسوية» rather than nothing.
      key: 'note', header: 'ملاحظة',
      render: (r) => (
        <span className="text-[10px] text-slate-500" data-testid={r.adjusted ? T9.adjustment : undefined}>
          {r.adjusted ? `تسوية${r.note ? `: ${r.note}` : ''}` : ''}
        </span>
      ),
    },
  ]

  return (
    <Page
      screen={screen}
      icon={<FileSignature className="w-4 h-4" />}
      actions={(
        <Button variant="secondary" touch icon={<Printer className="w-4 h-4" />} onClick={() => window.print()}>طباعة</Button>
      )}
      toolbar={(
        <>
          <Control label="التاريخ">
            <input
              type="date"
              value={date}
              onChange={(e) => { resetPage(); setDate(e.target.value); setSelectedId('') }}
              className="num text-xs font-bold bg-transparent border-0 focus:ring-0 focus:outline-none text-slate-800 cursor-pointer"
            />
          </Control>
          <Control label="الكشف">
            <ControlSelect
              value={effectiveSheetId ?? ''}
              onChange={(e) => setSelectedId(e.target.value)}
              disabled={sheets.length === 0}
            >
              {sheets.map((s) => (
                <option key={s.id} value={s.id}>
                  {s.site_name_ar} · {s.department_name_ar} · {STATUS_LABEL[s.status]}
                </option>
              ))}
            </ControlSelect>
          </Control>
          {view && <Badge tone="slate">{STATUS_LABEL[view.sheet.status]}</Badge>}
          <span className="mr-auto flex items-center gap-2">
            <RowCount n={listQuery.data?.total_row_count ?? 0} label="كشف" />
            <Pager page={page} limit={limit} totalRowCount={listQuery.data?.total_row_count ?? 0} onPage={setPage} />
          </span>
        </>
      )}
    >
      {listQuery.isPending ? (
        <div className="flex-1 min-h-0 p-2 space-y-1.5 animate-pulse">
          {Array.from({ length: 6 }).map((_, i) => <div key={i} className="h-11 bg-slate-100 rounded" />)}
        </div>
      ) : fetchError ? (
        <Callout tone="red" title="تعذّر تحميل الكشف الموقَّع" icon={<AlertTriangle className="w-3.5 h-3.5" />}>
          {fetchError.messageAr || fetchError.messageEn || 'تعذّر الاتصال بالخادم'}
          {fetchError.traceId && <span className="block num text-[10px] mt-1 opacity-70">trace: {fetchError.traceId}</span>}
        </Callout>
      ) : sheets.length === 0 ? (
        <EmptyState
          icon={<FileSignature className="w-4 h-4" />}
          title="لا كشف لهذا اليوم"
          hint="لم يُنشئ الخادم كشفاً يومياً لأي قسم في هذا التاريخ — جرّب تاريخاً آخر."
        />
      ) : printQuery.isPending || !view ? (
        <div className="flex-1 min-h-0 p-2 space-y-1.5 animate-pulse">
          {Array.from({ length: 6 }).map((_, i) => <div key={i} className="h-11 bg-slate-100 rounded" />)}
        </div>
      ) : (
        <>
          <Card className="shrink-0" title="حالة الاعتماد والتوقيع الثنائي" icon={<FileSignature className="w-3.5 h-3.5" />} refId="FR-ATT-7" bodyClass="p-2.5">
            <div className="flex flex-wrap items-center gap-4">
              {/* The row unit is a CONTRACT (sync.ts:772-777): `total_row_count` is
                  «عدد العقود»; the headcount figure is `totals.headcount_present`. */}
              <Stat label="عدد العقود" value={<span className="num">{view.total_row_count}</span>} />
              <div className="h-6 w-px bg-slate-200" />
              <Stat label="عدد العاملين الحاضرين" value={<span className="num text-emerald-600">{view.totals.headcount_present}</span>} />
              <Stat label="غياب" value={<span className="num text-red-500">{view.totals.absent_count}</span>} />
              <Stat label="استثناءات" value={<span className="num text-amber-700">{view.totals.exception_count}</span>} />
              <div className="h-6 w-px bg-slate-200" />
              <Stat label="مجموع الساعات (فعلي)" value={<span className="num">{view.totals.actual}</span>} />
              <div className="h-6 w-px bg-slate-200" />
              <div className="flex items-center gap-1.5"><StatusDot tone={view.signatures.supervisor.signed_at !== null ? 'blue' : 'slate'} /><span className="text-[10px] text-slate-500 font-semibold">تجوال</span><span className="text-[11px] font-bold">{view.signatures.supervisor.signed_at !== null ? 'موقَّع' : 'بانتظار'}</span></div>
              <div className="flex items-center gap-1.5"><StatusDot tone={view.signatures.client.signed_at !== null ? 'emerald' : 'slate'} /><span className="text-[10px] text-slate-500 font-semibold">العميل</span><span className="text-[11px] font-bold">{view.signatures.client.signed_at !== null ? 'موقَّع' : 'بانتظار'}</span></div>
            </div>
          </Card>

          <div className="text-center shrink-0">
            <span className="text-[10px] text-slate-400 font-semibold">معاينة الطباعة — مقاس A4</span>
          </div>

          {/* Print-preview framing: white A4-ish sheet on a slate ground. */}
          <div className="w-full max-w-[820px] mx-auto shrink-0">
            <div className="relative bg-white border border-slate-300 shadow-xl p-8" style={{ minHeight: 760 }}>
              <div className="relative text-center border-b-2 border-slate-800 pb-3 mb-3">
                <div className="text-sm font-extrabold text-slate-900">تجوال لخدمات القوى العاملة</div>
                <div className="text-xs font-bold text-slate-600 mt-0.5">كشف الحضور اليومي الموقَّع</div>
                <div className="text-[10px] text-slate-400 mt-1">{view.template?.name_ar ?? 'القالب الافتراضي'} · FR-ATT-7</div>
              </div>

              <div className="relative grid grid-cols-2 gap-x-6 gap-y-1 text-[11px] mb-4">
                <div>العميل: <strong className="text-slate-800">{view.client.name_ar}</strong></div>
                <div>الموقع: <strong className="text-slate-800">{view.site.name_ar}</strong></div>
                <div>القسم: <strong className="text-slate-800">{view.department.name_ar}</strong></div>
                <div>التاريخ: <span className="num font-bold">{fmtDate(view.sheet.sheet_date)}</span></div>
                <div>عدد العقود: <span className="num font-bold">{view.total_row_count}</span></div>
                <div>عدد العاملين الحاضرين: <span className="num font-bold">{view.totals.headcount_present}</span></div>
                <div>الحالة: <strong className="text-slate-800">{STATUS_LABEL[view.sheet.status]}</strong></div>
              </div>

              <div className="relative">
                <DataTable
                  touch
                  stickyHead={false}
                  cols={cols}
                  rows={[...view.rows]}
                  rowKey={(r) => r.employment_contract_id}
                  // `job_no` is the sheet's own business number (`person.master_job_number`)
                  // — a value the paper shows anyway, unlike the ULID the row is keyed by.
                  rowTestId={(r) => `${T9.row}-${r.job_no}`}
                  cellTestId={(r, col) => `${T9.row}-${r.job_no}-cell-${col.key}`}
                  footer
                  countLabel="عقد"
                  empty="لا صفوف في هذا الكشف"
                  className="border border-slate-200 rounded"
                />
              </div>

              <div className="relative mt-2 text-[9px] text-slate-400 leading-relaxed">
                المصدر: آلي = تسجيل الجهاز · مصلح = مُصلَح من بصمة · يدوي = إدخال المشرف · مقترح = تعبئة من المقترح · مرحّل = من كشف سابق (FR-ATT-11)
                · كل وردية تطبع سطراً مستقلاً بجانب مصدرها: من الجهاز أو مصلح أو يدوي أو مقترح من الروستر — اعتمده المشرف (PD-673)
                · «معفى من البصمة» = عقد بأجر ثابت لا تُقاس ساعاته بالجهاز · «بلا أوقات» = سجل قديم بمجموع فقط
                · علامة الزاوية = تعديل موثَّق (تسوية، وليست وردية) · الهلال = وردية تعبر منتصف الليل وتُحتسب مرة واحدة في يوم الدخول (BR-5)
              </div>

              <div className="relative grid grid-cols-2 gap-6 mt-6 pt-4 border-t border-slate-300">
                <SignatureBlock heading="تجوال — المشرف المسؤول" party="blue" signature={view.signatures.supervisor} />
                <SignatureBlock heading="العميل — المفوَّض بالاعتماد" party="emerald" signature={view.signatures.client} />
              </div>

              <div className="relative text-center text-[9px] text-slate-300 mt-4">
                أُنشئت هذه المعاينة في <span className="num">{fmtDateTime(view.generated_at)}</span> · كشف {fmtDate(view.sheet.sheet_date)} · {view.department.name_ar} · {view.site.name_ar} <Code>مرجع الكشف: {view.sheet.id}</Code> · FR-ATT-7
              </div>
            </div>
          </div>
        </>
      )}
    </Page>
  )
}
