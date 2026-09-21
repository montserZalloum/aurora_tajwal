import { useMemo, useState } from 'react'
import { AlertTriangle, ArrowLeftRight, Info, Lock } from 'lucide-react'
import { Page, Control } from '../../ui/Page'
import { Card, KpiCard, Callout } from '../../ui/Card'
import { DataTable, RowCount, type Col } from '../../ui/DataTable'
import { Pager } from '../../ui/Pager'
import { Num, Code } from '../../ui/Num'
import { Badge, RefTag } from '../../ui/Badge'
import { ReadOnly, Stat } from '../../ui/Field'
import { fmtDate, dayOfWeekAr } from '../../lib/format'
import { useTransitionDays, TRANSITION_DAY_RULES, type TransitionDayRow } from '../../api/rostering'
// `TransitionDayRule` is not re-exported by `app/src/api/rostering.ts` (unlike every
// other enum type on this surface) — imported from the contracts package directly, the
// way `R02Cycles.tsx` already does for the same type. Reported in the wiring notes.
import { FLIP_SCOPE_KIND_LABEL_AR, type TransitionDayRule } from '@tajwal/contracts'
import { usePersons } from '../../api/identity'
import type { ScreenDef } from '../../nav/screens'
import { usePage } from '../../api/query-plumbing'

/**
 * R-11 «أيام الانتقال» — wired to `GET /transition-days` (phase-2 spec §4/§5, gate.md §3
 * check 7). Read-only BY CONSTRUCTION: the application role holds `SELECT` and `INSERT` on
 * `transition_day_override` and no `UPDATE`, no `DELETE`, and the one `INSERT` runs inside
 * a flip confirm and nowhere else. A wrong flip is corrected by a LATER FLIP — the only
 * thing that leaves the first one visible — so this screen offers no edit, no archive and
 * no delete control anywhere: the grant for any of the three is simply not there.
 *
 * A day's SIZE (a whole 6+6 split, a whole transfer, a double shift, an enforced rest) is
 * read off the two halves the flip actually stored — `outgoing_seconds` / `incoming_seconds`
 * — never off `rule_applied` alone: the same rule (`split_at_handover`) produces a genuine
 * split on one boundary and a whole transfer on another, one-sided-ly, depending only on
 * where the handover moment sits inside the outgoing shift's window (migration 0207).
 */

const RULE_LABEL: Record<TransitionDayRule, string> = {
  split_at_handover: 'تقسيم 6/6 على حد الدورة',
  double_shift: 'وردية مضاعفة',
  enforced_rest: 'راحة إجبارية',
}
const RULE_TONE: Record<TransitionDayRule, 'red' | 'purple' | 'slate'> = {
  split_at_handover: 'red', double_shift: 'purple', enforced_rest: 'slate',
}

/** PD-99 / migration 0207: two crews genuinely shared the day. Never the rule name. */
const isSplit = (t: TransitionDayRow) => t.outgoing_seconds > 0 && t.incoming_seconds > 0
/** The other edge of the same rule: the day's whole twelve hours went to ONE side. */
const isWholeTransfer = (t: TransitionDayRow) =>
  t.outgoing_seconds + t.incoming_seconds > 0 && (t.outgoing_seconds === 0 || t.incoming_seconds === 0)

const YEAR_MONTH_FLOOR = '2026-06'

function halvesCell(t: TransitionDayRow) {
  return (
    <span className="inline-flex items-center gap-1">
      <Num kind="hours" value={t.outgoing_seconds / 3600} />
      <span className="text-slate-400">+</span>
      <Num kind="hours" value={t.incoming_seconds / 3600} />
      {isWholeTransfer(t) && <Badge tone="blue">تحويل كامل</Badge>}
    </span>
  )
}

export default function Screen({ screen }: { screen: ScreenDef }) {
  const [period, setPeriod] = useState(YEAR_MONTH_FLOOR)
  const [ruleFilter, setRuleFilter] = useState<'all' | TransitionDayRule>('all')
  const [selectedId, setSelectedId] = useState<string | null>(null)
  const { page, limit, setPage, resetPage } = usePage()

  const transitionQuery = useTransitionDays({ period, rule: ruleFilter === 'all' ? undefined : ruleFilter, page, limit })
  const personsQuery = usePersons({})

  const nameById = useMemo(() => {
    const map = new Map<string, { name: string; jobNumber: string | undefined }>()
    for (const p of personsQuery.data?.rows ?? []) map.set(p.id, { name: p.name_ar, jobNumber: p.master_job_number ?? undefined })
    return map
  }, [personsQuery.data])

  const rows = transitionQuery.data?.rows ?? []
  const filteredRows = ruleFilter === 'all' ? rows : rows.filter((row) => row.rule_applied === ruleFilter)
  const totalRowCount = ruleFilter === 'all' ? transitionQuery.data?.total_row_count ?? 0 : filteredRows.length
  const affectedPeople = transitionQuery.data?.totals.affected_people_count ?? 0
  const flipCount = transitionQuery.data?.totals.flip_count ?? 0

  const selected = filteredRows.find((t) => t.id === selectedId) ?? null
  const patternLabel = (name: string | null | undefined, code: string | null | undefined) =>
    name ? `${name}${code ? ` · ${code}` : ''}` : code ? `— · ${code}` : '—'
  const flipLabel = (t: TransitionDayRow) => {
    const scope = t.flip_scope_kind ? FLIP_SCOPE_KIND_LABEL_AR[t.flip_scope_kind] : 'قلب'
    const pattern = t.flip_pattern_name_ar ?? patternLabel(t.incoming_pattern_name_ar, t.incoming_pattern_code)
    return (
      <>
        {scope} · {pattern} · {fmtDate(t.flip_effective_from ?? t.date)}{' '}
        <Code>معرّف القلب: {t.flip_event_id}</Code>
      </>
    )
  }

  const cols: Col<TransitionDayRow>[] = [
    {
      key: 'date', header: 'التاريخ',
      render: (t) => (
        <span className="flex flex-col">
          <Code>{fmtDate(t.date)}</Code>
          <span className="text-[9px] text-slate-400 font-semibold">{dayOfWeekAr(t.date)}</span>
        </span>
      ),
    },
    {
      key: 'person', header: 'الموظف',
      render: (t) => {
        const person = nameById.get(t.person_id)
        return (
          <span className="flex items-center gap-1">
            {t.person_name_ar ?? person?.name ?? '—'}
            {person?.jobNumber && <Code className="text-slate-400 text-[9px]">{person.jobNumber}</Code>}
          </span>
        )
      },
    },
    { key: 'out', header: 'النمط الخارج', render: (t) => <Badge tone="slate">{patternLabel(t.outgoing_pattern_name_ar, t.outgoing_pattern_code)}</Badge> },
    { key: 'in', header: 'النمط الداخل', render: (t) => <Badge tone="blue">{patternLabel(t.incoming_pattern_name_ar, t.incoming_pattern_code)}</Badge> },
    { key: 'halves', header: 'الانقسام (خارج + داخل)', render: halvesCell },
    {
      key: 'total', header: 'إجمالي اليوم', numeric: true,
      render: (t) => <Num kind="hours" value={t.seconds / 3600} tone={t.seconds === 0 ? 'muted' : 'auto'} bold />,
    },
    { key: 'rule', header: 'القاعدة المطبّقة', render: (t) => <Badge tone={RULE_TONE[t.rule_applied]}>{RULE_LABEL[t.rule_applied]}</Badge> },
    { key: 'flip', header: 'القلب المولّد', render: (t) => <span className="text-slate-600">{flipLabel(t)}</span> },
  ]

  return (
    <Page
      screen={screen}
      icon={<ArrowLeftRight className="w-4 h-4" />}
      toolbar={
        <>
          <Control label="الشهر">
            <input
              type="month"
              value={period}
              onChange={(e) => { resetPage(); setPeriod(e.target.value) }}
              className="text-xs font-bold bg-transparent border-0 focus:ring-0 focus:outline-none text-slate-800 p-0 cursor-pointer"
            />
          </Control>
          <Control label="القاعدة المطبّقة">
            <select
              className="text-xs font-bold bg-transparent border-0 focus:ring-0 focus:outline-none text-slate-800 p-0 cursor-pointer"
              value={ruleFilter}
              onChange={(e) => { resetPage(); setRuleFilter(e.target.value as 'all' | TransitionDayRule) }}
            >
              <option value="all">كل القواعد</option>
              {TRANSITION_DAY_RULES.map((r) => <option key={r} value={r}>{RULE_LABEL[r]}</option>)}
            </select>
          </Control>
          {transitionQuery.isFetching && <span className="text-[10px] text-slate-400 mr-auto">جارٍ التحميل…</span>}
        </>
      }
    >
      {transitionQuery.isError && (
        <Callout tone="red" icon={<AlertTriangle className="w-3.5 h-3.5" />} title="تعذّر تحميل أيام الانتقال" className="shrink-0">
          {transitionQuery.error.messageAr || transitionQuery.error.messageEn}
        </Callout>
      )}

      <div className="shrink-0 grid grid-cols-2 md:grid-cols-3 gap-3">
        <KpiCard label="صفوف الانتقال" value={<Num kind="int" value={totalRowCount} />} tone="blue" icon={<ArrowLeftRight className="w-4 h-4" />} context="مولَّدة بالكامل من القلب" />
        <KpiCard label="الموظفون المتأثرون" value={<Num kind="int" value={affectedPeople} />} tone="purple" />
        <KpiCard label="عدد القلبات المولِّدة" value={<Num kind="int" value={flipCount} />} tone="slate" />
      </div>

      <Callout className="shrink-0"
        tone="amber"
        icon={<Lock className="w-3.5 h-3.5" />}
        title="مولَّد تلقائياً — سجل تدقيق حد 6 الساعات"
        right={<RefTag>FR-ROS-6a · §5.2.2</RefTag>}
      >
        هذه الصفوف يكتبها <b>قلب الروستر</b> تلقائياً عند تأكيده، ولا تُعدَّل يدوياً أبداً — لا توجد أي أداة تعديل أو أرشفة أو حذف في هذه الشاشة، ولا يملك دور التطبيق صلاحية الكتابة فوقها.
        صف كان خطأً يُصحَّح بقلب لاحق يُنشئ صفاً جديداً، لا بتعديل هذا الصف — وهو ما يُبقي الصف الأول ظاهراً ليشرح كيف احتُسب ذلك اليوم يوم كُتب.
      </Callout>

      <Card
        title="صفوف الانتقال"
        icon={<ArrowLeftRight className="w-3.5 h-3.5" />}
        refId="FR-ROS-6"
        footer={transitionQuery.data && (
          <div className="flex items-center justify-between gap-3">
            <RowCount n={totalRowCount} label="صف انتقال" />
            <Pager page={page} limit={limit} totalRowCount={totalRowCount} onPage={setPage} />
          </div>
        )}
      >
        <DataTable
          cols={cols}
          rows={[...filteredRows]}
          rowKey={(t) => t.id}
          onRowClick={(t) => setSelectedId(t.id)}
          selectedKey={selectedId ?? undefined}
          rowTone={(t) => (isSplit(t) ? 'warn' : t.seconds === 0 ? 'muted' : undefined)}
          totals={transitionQuery.data?.totals}
          totalRowCount={totalRowCount}
          footer
          countLabel="صف انتقال"
          empty={transitionQuery.isPending ? 'جارٍ التحميل…' : 'لا توجد أيام انتقال لهذا الشهر'}
        />
      </Card>

      <Card className="shrink-0"
        title="تفاصيل الصف المحدَّد"
        icon={<Info className="w-3.5 h-3.5" />}
        actions={selected ? <Badge tone="slate" dot>مولَّد — للقراءة فقط</Badge> : undefined}
      >
        {!selected ? (
          <p className="text-[11px] text-slate-400">اضغط على أي صف في الجدول أعلاه لعرض تفاصيله هنا — بدون أي إمكانية تعديل.</p>
        ) : (
          <div className="grid grid-cols-2 md:grid-cols-3 gap-2">
            <Stat label="التاريخ" value={<span className="flex items-center gap-1"><Code>{fmtDate(selected.date)}</Code><span className="text-[10px] text-slate-400">({dayOfWeekAr(selected.date)})</span></span>} />
            <Stat label="الموظف" value={selected.person_name_ar ?? nameById.get(selected.person_id)?.name ?? '—'} />
            <Stat label="النمط الخارج → الداخل" value={<span className="flex items-center gap-1"><span>{patternLabel(selected.outgoing_pattern_name_ar, selected.outgoing_pattern_code)}</span><span className="text-slate-300">→</span><span>{patternLabel(selected.incoming_pattern_name_ar, selected.incoming_pattern_code)}</span></span>} />
            <Stat label="الانقسام" value={halvesCell(selected)} />
            <Stat label="القاعدة المطبّقة" value={RULE_LABEL[selected.rule_applied]} />
            <Stat label="القلب المولّد" value={flipLabel(selected)} />
            <ReadOnly label="لحظة القلب" value={selected.cutover_moment ?? '—'} />
          </div>
        )}
      </Card>
    </Page>
  )
}
