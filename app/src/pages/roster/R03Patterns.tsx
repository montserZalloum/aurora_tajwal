import { useState } from 'react'
import { Grid3x3, GitMerge, AlertTriangle, Filter, UserRound } from 'lucide-react'
import { Page, Control, ControlSelect } from '../../ui/Page'
import { Card, KpiCard, Callout } from '../../ui/Card'
import { DataTable, RowCount, type Col } from '../../ui/DataTable'
import { Pager } from '../../ui/Pager'
import { Num, Code } from '../../ui/Num'
import { Badge } from '../../ui/Badge'
import { Button } from '../../ui/Button'
import { Field, Textarea } from '../../ui/Field'
import { Modal } from '../../ui/Modal'
import { fmtDate } from '../../lib/format'
import { useMarkPatternDuplicate, usePatternDuplicates, usePatterns } from '../../api/rostering'
import type { DuplicateCandidate, PatternRow } from '../../api/rostering'
import { useSites } from '../../api/org'
import type { ScreenDef } from '../../nav/screens'
import { usePage } from '../../api/query-plumbing'

/**
 * R-3 «سجل الأنماط» — wired to `app/src/api/rostering.ts` (P2-T12; phase-2 spec §4, §5,
 * §2.7; gate.md §3 check 4; BR-14, FR-ROS-9).
 *
 * BR-14: a pattern code is not a key. Identity is `(code, site/department, period)`, so
 * «الفترة» is the first, mandatory control — a query without one is `422
 * PatternScopeRequired`, shown here rather than swallowed into an empty table. The
 * duplicates finder PROPOSES a pair whose days are cell-for-cell identical; marking one
 * sets `dedup_of_pattern_id` and moves NOTHING — no assignment, no member, no hours.
 */

export default function Screen({ screen }: { screen: ScreenDef }) {
  const [period, setPeriod] = useState('')
  const [siteFilter, setSiteFilter] = useState('')
  const { page, limit, setPage, resetPage } = usePage()

  const sitesQuery = useSites()
  const sites = sitesQuery.data?.rows ?? []
  const siteNameOf = (id: string) => sites.find((s) => s.id === id)?.name_ar ?? '—'

  const patternsQuery = usePatterns({ period, site: siteFilter || undefined, page, limit })
  const patterns = patternsQuery.data?.rows ?? []
  const patternOf = (id: string) => patterns.find((p) => p.id === id)

  const duplicatesQuery = usePatternDuplicates({ period, site: siteFilter || undefined })
  const duplicates = duplicatesQuery.data?.rows ?? []

  const markDuplicate = useMarkPatternDuplicate()
  const patternNameOf = (id: string, projected?: string | null) =>
    projected ?? patternOf(id)?.name_ar ?? '—'

  const generatedCount = patternsQuery.data?.totals.generated_count ?? 0
  const personalCount = patternsQuery.data?.totals.personal_count ?? 0
  const totalHours = (patternsQuery.data?.totals.period_seconds_total ?? 0) / 3600
  const duplicateCount = duplicatesQuery.data?.total_row_count ?? 0

  // ── mark a duplicate — a note a human leaves, nothing is merged (FR-ROS-9) ──
  const [markTarget, setMarkTarget] = useState<DuplicateCandidate | null>(null)
  const [markReason, setMarkReason] = useState('')

  function openMark(candidate: DuplicateCandidate) {
    markDuplicate.reset()
    setMarkReason('')
    setMarkTarget(candidate)
  }

  function confirmMark() {
    if (!markTarget) return
    markDuplicate.mutate(
      { id: markTarget.roster_pattern_id, otherId: markTarget.duplicate_of_pattern_id, reason: markReason.trim() || null },
      { onSuccess: () => setMarkTarget(null) },
    )
  }

  const cols: Col<PatternRow>[] = [
    { key: 'code', header: 'الكود', width: '90px', render: (p) => <Code className="font-bold text-blue-700">{p.code}</Code> },
    {
      key: 'name', header: 'الاسم', width: '220px',
      render: (p) => (
        <div className="flex items-center gap-1.5">
          <span className="font-bold text-slate-800">{p.name_ar}</span>
          {p.person_id && <Badge tone="purple">شخصي</Badge>}
        </div>
      ),
    },
    { key: 'site', header: 'الموقع', width: '130px', render: (p) => <Badge tone="blue">{siteNameOf(p.scope_site_id)}</Badge> },
    {
      key: 'period', header: 'الفترة الفعّالة', width: '150px',
      render: (p) => <span className="text-[11px]"><Code>{fmtDate(p.period_start)}</Code> – <Code>{fmtDate(p.period_end)}</Code></span>,
    },
    {
      key: 'origin', header: 'المنشأ', width: '80px', align: 'center',
      render: (p) => <Badge tone={p.authored ? 'purple' : 'blue'}>{p.authored ? 'مؤلَّف' : 'مولَّد'}</Badge>,
    },
    {
      key: 'hours', header: 'ساعات الفترة', sub: 'ساعة', numeric: true, width: '90px',
      render: (p) => <Num value={p.period_seconds / 3600} kind="hours" bold />,
    },
    {
      key: 'workdays', header: 'أيام العمل', numeric: true, width: '80px',
      // A leading space: `.textContent` concatenates cells with no gap, and the previous
      // ("ساعات الفترة") cell ends in a digit too — without this "200.0" + "25" reads as
      // one glued number, "200.025", to any digit-boundary check.
      render: (p) => <>{' '}<Num value={p.work_days} kind="int" bold /></>,
    },
    {
      key: 'status', header: 'الحالة', width: '150px',
      render: (p) => p.dedup_of_pattern_id
        ? (() => {
          const duplicate = patternOf(p.dedup_of_pattern_id)
          return <Badge tone="amber" dot>تكرار — {patternNameOf(p.dedup_of_pattern_id, duplicate?.name_ar)}{duplicate?.code && <Code className="mr-1">{duplicate.code}</Code>}</Badge>
        })()
        : <Badge tone="emerald">أصلي</Badge>,
    },
  ]

  return (
    <Page
      screen={screen}
      icon={<Grid3x3 className="w-4 h-4" />}
      toolbar={
        <>
          <Control label="الفترة">
            <input
              type="month"
              value={period}
              onChange={(e) => { resetPage(); setPeriod(e.target.value) }}
              className="num text-[11px] font-bold bg-transparent border-0 focus:ring-0 focus:outline-none text-slate-800 p-0 cursor-pointer"
            />
          </Control>
          <Control label="الموقع">
            <ControlSelect value={siteFilter} onChange={(e) => { resetPage(); setSiteFilter(e.target.value) }}>
              <option value="">كل المواقع</option>
              {sites.map((s) => <option key={s.id} value={s.id}>{s.name_ar}</option>)}
            </ControlSelect>
          </Control>
          <span className="text-[10px] text-slate-400 flex items-center gap-1 mr-auto"><Filter className="w-3 h-3" />BR-14 — الفترة إلزامية لتحديد هوية النمط</span>
        </>
      }
    >
      <div className="grid grid-cols-4 gap-3 shrink-0">
        <KpiCard label="عدد الأنماط" value={<Num value={patternsQuery.data?.total_row_count ?? 0} kind="int" />} icon={<Grid3x3 className="w-4 h-4" />} tone="blue" context={<span><Num value={generatedCount} kind="int" /> مولَّد · <Num value={patternsQuery.data?.totals.personal_count ?? 0} kind="int" /> شخصي</span>} />
        <KpiCard label="إجمالي ساعات الفترة" value={<Num value={totalHours} kind="hours" />} icon={<Grid3x3 className="w-4 h-4" />} tone="cyan" context="على كامل الفترة" />
        <KpiCard label="أزواج تكرار مكتشفة" value={<Num value={duplicateCount} kind="int" tone={duplicateCount ? 'bad' : 'good'} />} icon={<GitMerge className="w-4 h-4" />} tone={duplicateCount ? 'amber' : 'slate'} context="FR-ROS-9" />
        <KpiCard label="أنماط شخصية" value={<Num value={personalCount} kind="int" />} icon={<UserRound className="w-4 h-4" />} tone="purple" context="مُسنَدة لشخص واحد (B4)" />
      </div>

      <Card
        title="سجل الأنماط" icon={<Grid3x3 className="w-3.5 h-3.5" />} refId="BR-14" dense bodyClass="flex-1 min-h-0 overflow-auto"
        className="min-h-[280px] flex-1"
        footer={patternsQuery.data && (
          <div className="flex items-center justify-between gap-3">
            <RowCount n={patternsQuery.data.total_row_count} label="نمط" />
            <Pager page={page} limit={limit} totalRowCount={patternsQuery.data.total_row_count} onPage={setPage} />
          </div>
        )}
      >
        {patternsQuery.isError ? (
          <Callout tone="red" icon={<AlertTriangle className="w-3.5 h-3.5" />} title="تعذّر تحميل الأنماط" className="m-3">
            {patternsQuery.error.messageAr || patternsQuery.error.messageEn}
          </Callout>
        ) : (
          <DataTable
            cols={cols}
            rows={patterns}
            rowKey={(p) => p.id}
            totals={patternsQuery.data?.totals}
            totalRowCount={patternsQuery.data?.total_row_count}
            footer
            countLabel="نمط"
            empty={period ? 'لا توجد أنماط لهذه الفترة' : 'اختر الفترة لعرض الأنماط (BR-14)'}
          />
        )}
      </Card>

      <Card
        title="كاشف التكرار — أنماط تتحلّل إلى نفس تسلسل الأيام"
        icon={<GitMerge className="w-3.5 h-3.5" />}
        refId="FR-ROS-9"
        className="shrink-0"
        footer={<RowCount n={duplicatesQuery.data?.total_row_count ?? 0} label="زوج تكرار" />}
      >
        {duplicatesQuery.isError ? (
          <Callout tone="red" icon={<AlertTriangle className="w-3.5 h-3.5" />} title="تعذّر تحميل مكتشِف التكرار">
            {duplicatesQuery.error.messageAr || duplicatesQuery.error.messageEn}
          </Callout>
        ) : duplicates.length === 0 ? (
          <p className="text-[11px] text-slate-400">لا توجد أنماط متكررة ضمن هذه الفترة.</p>
        ) : (
          <div className="space-y-2">
            {duplicates.map((d) => {
              const patternName = patternNameOf(d.roster_pattern_id, d.pattern_name_ar)
              const duplicateName = patternNameOf(d.duplicate_of_pattern_id, d.duplicate_of_pattern_name_ar)
              return (
              <div key={d.roster_pattern_id} className="border border-amber-200 bg-amber-50/40 rounded p-2.5 flex items-center justify-between gap-3 flex-wrap">
                <div className="text-[11px] text-slate-700">
                  {/* A leading space: this block's own `.textContent` otherwise runs
                      straight into whatever precedes it with no gap — the card's own
                      "FR-ROS-9" refId badge for the first pair, the previous pair's
                      "تعليم كتكرار — A3" button for every pair after it — gluing a code
                      onto a digit or onto the code before it. */}
                  {' '}<span className="font-bold text-slate-800">{patternName}</span> <Code className="text-blue-700">{d.code}</Code>
                  <span className="text-slate-500 mx-1">يطابق خلية بخلية</span>
                  <span className="font-bold text-slate-800">{duplicateName}</span> <Code className="text-blue-700">{d.duplicate_of_code}</Code>
                  <span className="text-slate-400 mx-1">— يمسّ <Num value={d.assignment_count} kind="int" bold className="mx-0.5" /> إسناداً لو أُدمِج أحد النمطين يوماً</span>
                </div>
                <Button variant="secondary" icon={<GitMerge className="w-3.5 h-3.5" />} onClick={() => openMark(d)}>
                  تعليم كتكرار — {patternName} <Code>{d.code}</Code>
                </Button>
              </div>
              )
            })}
          </div>
        )}
      </Card>

      <Modal
        open={!!markTarget}
        onClose={() => setMarkTarget(null)}
        title="تعليم نمط كتكرار"
        icon={<GitMerge className="w-4 h-4" />}
        refId="FR-ROS-9"
        footer={
          <>
            <Button variant="ghost" onClick={() => setMarkTarget(null)}>إلغاء</Button>
            <Button variant="primary" onClick={confirmMark} disabled={markDuplicate.isPending}>تعليم</Button>
          </>
        }
      >
        {markDuplicate.isError && (
          <Callout tone="red" icon={<AlertTriangle className="w-3.5 h-3.5" />} title="تعذّر تعليم التكرار">
            {markDuplicate.error.messageAr || markDuplicate.error.messageEn}
          </Callout>
        )}
        <p className="text-[11px] text-slate-600 leading-relaxed">
          سيُعلَّم {patternNameOf(markTarget?.roster_pattern_id ?? '', markTarget?.pattern_name_ar)} <Code>{markTarget?.code}</Code> كتكرار من {patternNameOf(markTarget?.duplicate_of_pattern_id ?? '', markTarget?.duplicate_of_pattern_name_ar)} <Code>{markTarget?.duplicate_of_code}</Code> — هذا سجل `dedup_of_pattern_id` وحده،
          لا يُنقل أي إسناد ولا يُدمَج نمط في آخر. الدمج قرار عن من يعمل ماذا؛ التكرار ملاحظة يتركها إنسان للإنسان التالي (FR-ROS-9).
        </p>
        <Field label="سبب (اختياري)" hint="يُحفظ مع الملاحظة إن أُدخل">
          <Textarea value={markReason} onChange={(e) => setMarkReason(e.target.value)} placeholder="مثال: تأكدنا من تطابق التسلسل خلية بخلية بعد مراجعة السجلات" />
        </Field>
      </Modal>
    </Page>
  )
}
