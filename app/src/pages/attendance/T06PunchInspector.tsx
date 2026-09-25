import { useMemo, useState } from 'react'
import { Fingerprint, Clock3, ArrowLeftRight, HelpCircle, Wrench, History as HistoryIcon, CheckCircle2, AlertTriangle, MoonStar } from 'lucide-react'
import { Page, Control, Timeline } from '../../ui/Page'
import { Card, Callout, KpiCard } from '../../ui/Card'
import { DataTable, RowCount, type Col } from '../../ui/DataTable'
import { Pager } from '../../ui/Pager'
import { Badge, type Tone } from '../../ui/Badge'
import { Num, Code } from '../../ui/Num'
import { Button } from '../../ui/Button'
import { Field, Input, Select } from '../../ui/Field'
import { cn } from '../../lib/utils'
import { fmtDate } from '../../lib/format'
import { Hours } from '@tajwal/contracts'
import type { CleaningState, PairConfidence, PairingMethod, PunchState } from '@tajwal/contracts'
import { usePunches, useUnresolvedPunches, useManualPair, type PunchEventRow } from '../../api/punches'
import { usePersons } from '../../api/identity'
import { ApiError } from '../../api/client'
import type { ScreenDef } from '../../nav/screens'
import { useReasonCatalogue } from './useReasonCatalogue'
import { useFlash } from '../../lib/use-flash'
import { usePage } from '../../api/query-plumbing'
import { useRememberedDay } from '../../lib/remembered-choice'

/**
 * T-6 — فاحص البصمات (`docs/screens.md:104`). WIRED (P3-T16): `GET /api/punches` (a
 * person's day of raw punches AND the pairs the server already decided) and
 * `POST /api/punches/pair` (a supervisor's manual repair, PD-135's `manual_pair` — never
 * PD-12's `/attendance/manual`).
 *
 * BR-5 — a shift that crosses midnight renders ONCE, on its entry day, from the server's
 * own `PunchPairRow`, never re-derived locally: ناجح's 31-07 17:44 → 01-08 06:00 shift is
 * ONE pair (`c3-midnight-month-crossing.spec.ts`), and this screen never re-runs the
 * pairing state machine over `rows[]` to find out — it renders `response.pairs` verbatim.
 *
 * §2.5 — cleaning is never silent: `include_cleaned=true` on every request (`punch.ts:
 * 479-487`) so the collapsed/discarded punches stay on screen, distinctly marked, never
 * shown under the server's raw English `cleaning_state`/`pairing_method` vocabulary.
 *
 * The day axis stays LTR inside the RTL page (`app/AGENTS.md:28-29`) — the 24-hour
 * timeline is the ONLY `dir="ltr"` element this screen renders.
 */

const AMMAN_HM = new Intl.DateTimeFormat('en-GB', { timeZone: 'Asia/Amman', hour: '2-digit', minute: '2-digit', hour12: false })
/** Formatting, never arithmetic (CONVENTIONS §3 — Asia/Amman, regardless of the runner's own TZ). */
function hm(iso: string): string {
  return AMMAN_HM.format(new Date(iso))
}
function minutesOfDay(iso: string): number {
  const [h, m] = hm(iso).split(':').map(Number)
  return (h ?? 0) * 60 + (m ?? 0)
}

const PUNCH_STATE_LABEL: Record<PunchState, string> = { check_in: 'دخول', check_out: 'خروج' }
const PUNCH_STATE_TONE: Record<PunchState, Tone> = { check_in: 'cyan', check_out: 'slate' }

/** §2.5 — the three `CLEANING_STATES`; never the raw English word on screen. */
const CLEANING_STATE_LABEL: Record<CleaningState, string> = {
  kept: 'معتمدة',
  collapsed_duplicate: 'مطوية كتكرار',
  discarded_noise: 'مستبعدة كضجيج',
}
const CLEANING_STATE_DOT: Record<CleaningState, string> = {
  kept: 'bg-emerald-500',
  collapsed_duplicate: 'bg-amber-500',
  discarded_noise: 'bg-red-500',
}
/** Two DIFFERENT reasons a punch leaves `kept` must render as two different row tones. */
const CLEANING_STATE_ROW_TONE: Record<CleaningState, 'warn' | 'danger' | undefined> = {
  kept: undefined,
  collapsed_duplicate: 'warn',
  discarded_noise: 'danger',
}

const PAIRING_METHOD_LABEL: Record<PairingMethod, string> = {
  state_machine: 'آلي — تسلسل الحالة',
  roster_window: 'آلي — نافذة الروستر',
  filo_row: 'FILO — صف واحد',
  filo_night_repair: 'FILO — إصلاح ليلي',
  manual: 'يدوي — إدخال وقت',
  manual_pair: 'يدوي — اقتران بصمتين',
  suggested: 'مقترح مقبول',
  offline: 'مزامنة غير متصلة',
}
const PAIR_CONFIDENCE_LABEL: Record<PairConfidence, string> = {
  machine: 'ثقة آلية',
  roster_assisted: 'مدعومة بالروستر',
  manual: 'ثقة يدوية',
}

/** The reason-code domain «تعديل دوام» (PD-286 — `api/db/seed/catalog.ts:38`), same as T-1/T-2/T-8. */
const REASON_DOMAIN = 'attendance_correction'

export default function Screen({ screen }: { screen: ScreenDef }) {
  const [search, setSearch] = useState('')
  const [personId, setPersonId] = useState('')
  const [date, setDate] = useRememberedDay('tajwal.t6.date') // G-12: last day chosen, else today
  const [openTrace, setOpenTrace] = useState<string | null>(null)

  const [manualIn, setManualIn] = useState('')
  const [manualOut, setManualOut] = useState('')
  const [manualReason, setManualReason] = useState('')
  const [manualNote, setManualNote] = useState('')
  const [manualError, setManualError] = useState<string | null>(null)

  const { message: toast, flash } = useFlash()
  const { page, limit, setPage, resetPage } = usePage()

  // ── the wired toolbar catalogues ─────────────────────────────────────────
  const personsQuery = usePersons({ q: search || undefined })
  const persons = useMemo(() => personsQuery.data?.rows ?? [], [personsQuery.data])
  const effectivePersonId = personId || persons[0]?.id || ''
  const { rows: reasonRows, error: reasonCodesError } = useReasonCatalogue(REASON_DOMAIN)
  const catalogueError: ApiError | null = personsQuery.error ?? null

  // ── the day's punches (both are required — punch.ts:471-492) ────────────
  const punchesQuery = usePunches({ person: effectivePersonId || undefined, date, includeCleaned: true })
  // The person's one-day table remains bounded; this separate queue is the paged work list.
  const unresolvedQuery = useUnresolvedPunches({ period: date.slice(0, 7), page, limit })
  const data = punchesQuery.data ?? null
  // The manual-pairing form and the rest of the shell render immediately — the toolbar's
  // catalogue reads and this query all still race the same mount, and a supervisor should
  // never lose the "بصمة الدخول"/"بصمة الخروج" pickers behind a loading gate while they settle.
  const rows = useMemo(() => data?.rows ?? [], [data])
  const pairs = useMemo(() => data?.pairs ?? [], [data])
  const totals = data?.totals ?? { kept: 0, collapsed_duplicate: 0, discarded_noise: 0, unpaired: 0, device_time: { seconds: 0 } }

  const manualPair = useManualPair()

  // A punch the server already paired — as either end, by any method — is never offered again
  // (`punch_pair_one_per_in_event`/`_out_event`; `manualPair` refuses it with a 422).
  const pairedIds = useMemo(() => {
    const ids = new Set<string>()
    for (const pair of pairs) {
      if (pair.in_event_id !== null) ids.add(pair.in_event_id)
      if (pair.out_event_id !== null) ids.add(pair.out_event_id)
    }
    return ids
  }, [pairs])
  const inCandidates = useMemo(() => rows.filter((p) => p.punch_state === 'check_in' && !pairedIds.has(p.id)), [rows, pairedIds])
  const outCandidates = useMemo(() => rows.filter((p) => p.punch_state === 'check_out' && !pairedIds.has(p.id)), [rows, pairedIds])

  // §2.5's «no audit endpoint has a contract» — pairs.pairing_method !== 'state_machine'
  // are the repair history this screen CAN show (spec.md:467, no second endpoint needed).
  const repairHistory = useMemo(() => pairs.filter((p) => p.pairing_method !== 'state_machine'), [pairs])

  function submitManualPair() {
    if (manualPair.isPending) return
    if (!manualIn || !manualOut) { setManualError('اختر بصمة دخول وبصمة خروج أولاً'); return }
    const reason = manualReason || reasonRows[0]?.id || ''
    if (!reason) { setManualError('اختر رمز السبب'); return }
    setManualError(null)
    manualPair.mutate(
      {
        // PD-135: two REAL events → manual_pair (never /attendance/manual's typed entry).
        in_event_id: manualIn,
        out_event_id: manualOut,
        out_at: null,
        reason_code_id: reason,
        note: manualNote.trim() === '' ? null : manualNote.trim(),
      },
      {
        onSuccess: () => {
          setManualIn('')
          setManualOut('')
          setManualNote('')
          flash('تم تسجيل الاقتران اليدوي وربطه بسجل التدقيق')
        },
        onError: (err) => setManualError(err.messageAr || err.messageEn || 'تعذّر تنفيذ الاقتران اليدوي'),
      },
    )
  }

  const punchCols: Col<PunchEventRow>[] = [
    { key: 'device', header: 'الجهاز', render: (p) => <Code>{p.device_serial}</Code> },
    { key: 'time', header: 'الوقت', numeric: true, render: (p) => <Code className="font-bold">{hm(p.punched_at)}</Code> },
    { key: 'dir', header: 'الاتجاه', render: (p) => <Badge tone={PUNCH_STATE_TONE[p.punch_state]}>{PUNCH_STATE_LABEL[p.punch_state]}</Badge> },
    { key: 'badge', header: 'البطاقة', render: (p) => <Code>{p.raw_badge}</Code> },
    { key: 'state', header: 'الحالة', render: (p) => <Badge tone={p.cleaning_state === 'kept' ? 'emerald' : p.cleaning_state === 'collapsed_duplicate' ? 'amber' : 'red'} dot>{CLEANING_STATE_LABEL[p.cleaning_state]}</Badge> },
  ]

  return (
    <Page
      screen={screen}
      icon={<Fingerprint className="w-4 h-4" />}
      toolbar={
        <>
          <Control label="بحث">
            <Input value={search} onChange={(e) => { resetPage(); setSearch(e.target.value) }} placeholder="اسم أو رقم وظيفي…" className="w-40 !border-0 !p-0 focus:!ring-0 bg-transparent" />
          </Control>
          <Control label="الموظف">
            <select
              value={effectivePersonId}
              onChange={(e) => { resetPage(); setPersonId(e.target.value) }}
              className="text-xs font-bold bg-transparent border-0 focus:ring-0 focus:outline-none text-slate-800 p-0 cursor-pointer max-w-[220px]"
            >
              {persons.map((p) => (
                <option key={p.id} value={p.id}>{p.master_job_number ?? '—'} — {p.name_ar}</option>
              ))}
            </select>
          </Control>
          <Control label="التاريخ">
            <Input type="date" value={date} onChange={(e) => { if (e.target.value) { resetPage(); setDate(e.target.value) } }} className="!border-0 !p-0 focus:!ring-0 bg-transparent num font-bold" />
          </Control>
          {toast && <Badge tone="emerald" dot className="mr-auto animate-fadeIn"><CheckCircle2 className="w-3 h-3" />{toast}</Badge>}
        </>
      }
    >
      {catalogueError && (
        <Callout tone="red" title="تعذّر تحميل دليل الموظفين" icon={<AlertTriangle className="w-3.5 h-3.5" />}>
          {catalogueError.messageAr || catalogueError.messageEn || 'تعذّر الاتصال بالخادم'}
        </Callout>
      )}

      {punchesQuery.isError && !data && (
        <Callout tone="red" title="تعذّر تحميل بصمات اليوم" icon={<AlertTriangle className="w-3.5 h-3.5" />}>
          {punchesQuery.error.messageAr || punchesQuery.error.messageEn || 'تعذّر الاتصال بالخادم'}
          {punchesQuery.error.traceId && <span className="block num text-[10px] mt-1 opacity-70">trace: {punchesQuery.error.traceId}</span>}
        </Callout>
      )}

      {!data && !punchesQuery.isError && (
        <p className="text-[11px] text-slate-400 shrink-0">جارٍ تحميل بصمات اليوم…</p>
      )}

      {/* Nothing below is a fact until the day has answered: a 404 or a pending read renders
          neither a zero KPI nor «لا اقترانات» (INV-7 — a zero is a claim, an absence is not). */}
      {data && (<>
      <div className="shrink-0 grid grid-cols-3 lg:grid-cols-5 gap-2">
            <KpiCard label="معتمدة" value={<Num kind="int" value={totals.kept} tone="good" />} tone="emerald" icon={<Fingerprint className="w-4 h-4" />} />
            <KpiCard label="مطوية كتكرار" value={<Num kind="int" value={totals.collapsed_duplicate} />} tone="amber" />
            <KpiCard label="مستبعدة كضجيج" value={<Num kind="int" value={totals.discarded_noise} />} tone="red" />
            <KpiCard label="غير مقترنة" value={<Num kind="int" value={totals.unpaired} tone={totals.unpaired ? 'bad' : 'plain'} />} tone="purple" />
            <KpiCard label="زمن الجهاز" value={<span className="num">{Hours.fromSeconds(totals.device_time.seconds).toDecimalHours().toDecimalPlaces(1).toString()}</span>} tone="slate" context="Σ أزواج اليوم المغلقة" />
          </div>

          <Card className="shrink-0" title="الخط الزمني — 24 ساعة" icon={<Clock3 className="w-4 h-4" />} refId="PRD §6.0(3)">
            <div dir="ltr" className="relative h-16 mx-1 bg-slate-50 rounded border border-slate-200">
              <div className="absolute inset-0 flex">
                {Array.from({ length: 25 }).map((_, h) => (
                  <div key={h} className="flex-1 border-r border-slate-100 last:border-r-0 relative">
                    {h % 2 === 0 && <span className="absolute -bottom-4 -translate-x-1/2 text-[9px] text-slate-400 num">{String(h).padStart(2, '0')}</span>}
                  </div>
                ))}
              </div>
              {pairs.map((pair) => {
                const start = minutesOfDay(pair.in_at)
                const end = pair.out_at ? minutesOfDay(pair.out_at) : start
                // BR-5: a pair that crosses midnight is drawn from its check-in to the END of
                // this day (the rest of it belongs to the next day's paper) — never from the
                // out-time to the in-time, which is exactly the hours NOT worked.
                const crosses = pair.crosses_midnight || end < start
                const left = start
                const width = Math.max(crosses ? 1440 - start : end - start, 4)
                return (
                  <div
                    key={pair.id}
                    className="absolute top-1/2 -translate-y-1/2 h-2 bg-blue-200/70 rounded"
                    style={{ left: `${(left / 1440) * 100}%`, width: `${(width / 1440) * 100}%` }}
                  />
                )
              })}
              {rows.map((p) => {
                const pct = (minutesOfDay(p.punched_at) / 1440) * 100
                return (
                  <button
                    key={p.id}
                    title={`${hm(p.punched_at)} — ${PUNCH_STATE_LABEL[p.punch_state]}`}
                    style={{ left: `${pct}%` }}
                    className="absolute top-1/2 -translate-y-1/2 -translate-x-1/2 flex flex-col items-center gap-0.5 group"
                  >
                    <span className={cn('block w-2.5 h-2.5 rounded-full border-2 border-white shadow', CLEANING_STATE_DOT[p.cleaning_state])} />
                    <span className="opacity-0 group-hover:opacity-100 transition text-[9px] num bg-slate-800 text-white rounded px-1 py-0.5 whitespace-nowrap absolute top-4">
                      {hm(p.punched_at)} · {PUNCH_STATE_LABEL[p.punch_state]}
                    </span>
                  </button>
                )
              })}
            </div>
            <div className="flex items-center gap-3 mt-6 text-[10px] text-slate-500">
              {(Object.keys(CLEANING_STATE_DOT) as CleaningState[]).map((s) => (
                <span key={s} className="flex items-center gap-1"><span className={cn('w-2 h-2 rounded-full', CLEANING_STATE_DOT[s])} />{CLEANING_STATE_LABEL[s]}</span>
              ))}
            </div>
          </Card>

          <Card className="shrink-0" title="البصمات الخام" icon={<Fingerprint className="w-4 h-4" />} refId="FR-ATT-1/2" dense>
            <DataTable
              cols={punchCols} rows={rows as PunchEventRow[]} rowKey={(p) => p.id}
              rowTone={(p) => CLEANING_STATE_ROW_TONE[p.cleaning_state]}
              footer countLabel="بصمة"
            />
          </Card>

          <Card
            className="shrink-0" title="البصمات غير المحسومة" icon={<HelpCircle className="w-4 h-4" />} refId="FR-ATT-2" dense
            footer={unresolvedQuery.data && (
              <div className="flex items-center justify-between gap-3">
                <RowCount n={unresolvedQuery.data.total_row_count} label="بصمة" />
                <Pager page={page} limit={limit} totalRowCount={unresolvedQuery.data.total_row_count} onPage={setPage} />
              </div>
            )}
          >
            {unresolvedQuery.isError ? (
              <Callout tone="red" title="تعذّر تحميل البصمات غير المحسومة" icon={<AlertTriangle className="w-3.5 h-3.5" />}>
                {unresolvedQuery.error.messageAr || unresolvedQuery.error.messageEn || 'تعذّر الاتصال بالخادم'}
              </Callout>
            ) : (
              <DataTable
                cols={punchCols}
                rows={(unresolvedQuery.data?.rows ?? []) as PunchEventRow[]}
                rowKey={(p) => p.id}
                rowTone={(p) => CLEANING_STATE_ROW_TONE[p.cleaning_state]}
                totals={unresolvedQuery.data?.totals}
                totalRowCount={unresolvedQuery.data?.total_row_count}
                footer
                countLabel="بصمة"
              />
            )}
          </Card>

          <Card className="shrink-0" title="قرارات الاقتران" icon={<ArrowLeftRight className="w-4 h-4" />} refId="FR-ATT-3 · BR-5">
            <div className="space-y-2">
              {pairs.length === 0 && (
                <p className="text-[11px] text-slate-400 text-center py-4">لا اقترانات لهذا اليوم</p>
              )}
              {pairs.map((pair) => (
                <div key={pair.id} className="border rounded p-2 border-slate-200 bg-slate-50/40">
                  <div className="flex items-center gap-3 flex-wrap">
                    <span className="text-[11px] font-semibold text-slate-700">
                      دخول <Code className="font-bold">{pair.in_at ? hm(pair.in_at) : '—'}</Code>
                      <ArrowLeftRight className="w-3 h-3 inline mx-1 text-slate-400" />
                      خروج <Code className="font-bold">{pair.out_at ? hm(pair.out_at) : '—'}</Code>
                    </span>
                    <span className="num text-[10px] text-slate-500">{fmtDate(pair.entry_date)}</span>
                    <Badge tone="blue">{PAIRING_METHOD_LABEL[pair.pairing_method]}</Badge>
                    <Badge tone="slate">{PAIR_CONFIDENCE_LABEL[pair.confidence]}</Badge>
                    {pair.crosses_midnight && (
                      <span title="يعبر منتصف الليل"><MoonStar className="w-3.5 h-3.5 text-indigo-500" /></span>
                    )}
                    <span className="text-[10px] text-slate-500">
                      {pair.duration_seconds !== null ? <Num kind="int" value={pair.duration_seconds} suffix=" ث" /> : <span className="text-slate-300">—</span>}
                    </span>
                    <button onClick={() => setOpenTrace((o) => o === pair.id ? null : pair.id)} className="mr-auto flex items-center gap-1 text-[10px] text-slate-400 hover:text-blue-600 transition">
                      <HelpCircle className="w-3.5 h-3.5" /> لماذا هذا الاقتران؟
                    </button>
                  </div>
                  {openTrace === pair.id && (
                    <div className="mt-2 bg-white border border-slate-200 rounded p-2 flex items-start gap-2 text-[11px]">
                      <span className="text-[9px] font-bold rounded px-1.5 py-0.5 shrink-0 mt-0.5 border bg-slate-50 text-slate-600 border-slate-200">{PAIRING_METHOD_LABEL[pair.pairing_method]}</span>
                      <span className="text-slate-700 leading-relaxed">{PAIR_CONFIDENCE_LABEL[pair.confidence]} — {pair.note ?? 'لا ملاحظة مرفقة'}</span>
                    </div>
                  )}
                </div>
              ))}
            </div>
          </Card>
      </>)}

          <Card className="shrink-0" title="اقتران يدوي" icon={<Wrench className="w-4 h-4" />} refId="FR-ATT-3 · PD-135">
            <div className="flex flex-wrap items-end gap-2">
              <Field label="بصمة الدخول" className="w-48">
                <Select value={manualIn} onChange={(e) => setManualIn(e.target.value)}>
                  <option value="">اختر…</option>
                  {inCandidates.map((p) => <option key={p.id} value={p.id}>{hm(p.punched_at)} — {CLEANING_STATE_LABEL[p.cleaning_state]}</option>)}
                </Select>
              </Field>
              <Field label="بصمة الخروج" className="w-48">
                <Select value={manualOut} onChange={(e) => setManualOut(e.target.value)}>
                  <option value="">اختر…</option>
                  {outCandidates.map((p) => <option key={p.id} value={p.id}>{hm(p.punched_at)} — {CLEANING_STATE_LABEL[p.cleaning_state]}</option>)}
                </Select>
              </Field>
              <Field label="سبب التعديل" className="w-56">
                <Select value={manualReason || reasonRows[0]?.id || ''} onChange={(e) => setManualReason(e.target.value)}>
                  {reasonRows.map((r) => <option key={r.id} value={r.id}>{r.name_ar}</option>)}
                </Select>
                {reasonCodesError && <p className="text-[10px] text-red-600 mt-1">{reasonCodesError}</p>}
              </Field>
              <Field label="ملاحظة" className="w-56">
                <Input value={manualNote} onChange={(e) => setManualNote(e.target.value)} placeholder="اختياري" />
              </Field>
              <Button variant="primary" onClick={submitManualPair} disabled={manualPair.isPending || reasonCodesError !== null}>{manualPair.isPending ? 'جارٍ التنفيذ…' : 'تنفيذ الاقتران اليدوي'}</Button>
            </div>
            {manualError && (
              <Callout tone="red" title="تعذّر تنفيذ الاقتران" icon={<AlertTriangle className="w-3.5 h-3.5" />} className="mt-2">{manualError}</Callout>
            )}
            <Callout tone="slate" className="mt-2">
              الاقتران اليدوي يُسجَّل مع سبب إلزامي، ويظهر فوراً في قرارات الاقتران أعلاه — لا تصحيح صامت (FR-ATT-3، PD-135).
            </Callout>
          </Card>

          <Card className="shrink-0" title="سجل الإصلاحات والتدقيق" icon={<HistoryIcon className="w-4 h-4" />} refId="FR-ATT-12">
            {repairHistory.length === 0 ? (
              <p className="text-[11px] text-slate-400 py-4 text-center">لا إصلاحات ولا اقترانات يدوية مسجّلة على بصمات هذا اليوم.</p>
            ) : (
              <Timeline
                items={repairHistory.map((p) => ({
                  time: p.out_at ? hm(p.out_at) : hm(p.in_at),
                  title: PAIRING_METHOD_LABEL[p.pairing_method],
                  actor: p.created_by ?? undefined,
                  body: p.note ?? undefined,
                  tone: 'amber' as const,
                }))}
              />
            )}
            <p className="text-[10px] text-slate-400 mt-2">لا واجهة تدقيق مخصَّصة لهذا السجل بعد — هذه القائمة مبنية من أزواج اليوم غير الآلية (spec.md:467).</p>
          </Card>
    </Page>
  )
}
