import { useMemo, useState } from 'react'
import { ArrowLeftRight, GitBranch, Info } from 'lucide-react'
import { Page, Control, ControlSelect } from '../../ui/Page'
import { Card, KpiCard, Callout } from '../../ui/Card'
import { DataTable, RowCount, type Col } from '../../ui/DataTable'
import { Num, Code } from '../../ui/Num'
import { Badge, RefTag } from '../../ui/Badge'
import { ReadOnly, Stat } from '../../ui/Field'
import type { ScreenDef } from '../../nav/screens'
import { TRANSITION_DAYS, PATTERNS, employeesBySite, type TransitionDay } from '../../data'
import { fmtDate, fmtDateTime, dayOfWeekAr } from '../../lib/format'

/** Arabic secondary header line. `DataTable`'s own `sub` slot is `num` + `tracking-wider`,
 *  which is Latin-only per PRD §6.0(4) — Arabic sub-labels go through this instead. */
const arSub = (main: string, sub: string) => (
  <>{main}<span className="block text-[9px] text-slate-400 font-normal">{sub}</span></>
)

/** R-11 — أيام الانتقال. Read-only, generated. PRD §5.2.2 / FR-ROS-6a / v1.1 note — the
 *  audit trail for the 6-hour boundary day. `transition_day_override` rows never edited by hand. */

// ---- module-level fake data (screen-specific, deterministic) --------------
// A second, full-transfer flip (B1's rule leaves the boundary day whole — no split).
const G2_EMPLOYEES = employeesBySite('JPMC').slice(8, 16)
const EXTRA_FLIP_2: TransitionDay[] = G2_EMPLOYEES.map((e) => ({
  id: `TD-EXTRA2-${e.jobNo}`,
  jobNo: e.jobNo,
  name: e.name,
  date: '2026-03-02',
  outgoingPattern: 'PT-JPMC-B1',
  incomingPattern: 'PT-JPMC-A1',
  hours: 12,
  rule: 'ساعات كاملة لليوم الداخل',
  generatedBy: 'قلب روستر FLIP-2026-021',
  at: '2026-02-28 09:05',
}))

// A third, mixed flip — demonstrates double_shift (18h) and enforced_rest (0h) alongside the split.
const G3_EMPLOYEES = employeesBySite('JPMC').slice(16, 20)
const G3_RULES: { rule: string; hours: number }[] = [
  { rule: 'وردية مضاعفة 18 ساعة', hours: 18 },
  { rule: 'تقسيم 6/6 على حد الدورة', hours: 6 },
  { rule: 'تقسيم 6/6 على حد الدورة', hours: 6 },
  { rule: 'راحة إجبارية', hours: 0 },
]
const EXTRA_FLIP_3: TransitionDay[] = G3_EMPLOYEES.map((e, i) => ({
  id: `TD-EXTRA3-${e.jobNo}`,
  jobNo: e.jobNo,
  name: e.name,
  date: '2026-07-10',
  outgoingPattern: 'PT-JPMC-A2',
  incomingPattern: 'PT-JPMC-B1',
  hours: G3_RULES[i % G3_RULES.length].hours,
  rule: G3_RULES[i % G3_RULES.length].rule,
  generatedBy: 'قلب روستر FLIP-2026-030',
  at: '2026-07-08 15:40',
}))

const ALL_TRANSITION_DAYS: TransitionDay[] = [...TRANSITION_DAYS, ...EXTRA_FLIP_2, ...EXTRA_FLIP_3]
const RULE_KINDS = Array.from(new Set(ALL_TRANSITION_DAYS.map((t) => t.rule)))
const NOMINAL_DAY_HOURS = 12

function patternFor(code: string) {
  return PATTERNS.find((p) => p.code === code)
}

function ruleTone(rule: string): 'red' | 'purple' | 'slate' | 'emerald' {
  if (rule.includes('تقسيم')) return 'red'
  if (rule.includes('مضاعفة')) return 'purple'
  if (rule.includes('راحة')) return 'slate'
  return 'emerald'
}

export default function Screen({ screen }: { screen: ScreenDef }) {
  const [ruleFilter, setRuleFilter] = useState('all')
  const [selectedId, setSelectedId] = useState<string | null>(null)

  const filteredRows = useMemo(
    () => (ruleFilter === 'all' ? ALL_TRANSITION_DAYS : ALL_TRANSITION_DAYS.filter((t) => t.rule === ruleFilter)),
    [ruleFilter],
  )

  const groups = useMemo(() => {
    const map = new Map<string, TransitionDay[]>()
    for (const t of filteredRows) {
      const arr = map.get(t.generatedBy)
      if (arr) arr.push(t); else map.set(t.generatedBy, [t])
    }
    return Array.from(map.entries())
      .map(([flip, rows]) => ({
        flip,
        rows,
        date: rows[0].date,
        people: new Set(rows.map((r) => r.jobNo)).size,
        splitDays: rows.filter((r) => r.rule.includes('تقسيم')).length,
        totalHours: rows.reduce((s, r) => s + r.hours, 0),
        totalDelta: rows.reduce((s, r) => s + (r.hours - NOMINAL_DAY_HOURS), 0),
      }))
      .sort((a, b) => a.date.localeCompare(b.date))
  }, [filteredRows])

  const selected = ALL_TRANSITION_DAYS.find((t) => t.id === selectedId) ?? null

  const cols: Col<TransitionDay>[] = [
    {
      key: 'date', header: arSub('التاريخ', 'اليوم'),
      render: (t) => (<span className="flex flex-col"><Code>{fmtDate(t.date)}</Code><span className="text-[9px] text-slate-400 font-semibold">{dayOfWeekAr(t.date)}</span></span>),
    },
    { key: 'emp', header: 'الموظف', render: (t) => (<span className="flex items-center gap-1">{t.name} <Code className="text-slate-400 text-[9px]">{t.jobNo}</Code></span>) },
    { key: 'out', header: 'النمط الخارج', render: (t) => <Badge tone="slate">{patternFor(t.outgoingPattern)?.name ?? t.outgoingPattern}</Badge> },
    { key: 'in', header: 'النمط الداخل', render: (t) => <Badge tone="blue">{patternFor(t.incomingPattern)?.name ?? t.incomingPattern}</Badge> },
    {
      key: 'hours', header: 'الساعات المحتسبة', numeric: true,
      render: (t) => <Num kind="hours" value={t.hours} tone={t.hours === 0 ? 'muted' : 'auto'} />,
      total: (rows) => <Num kind="hours" value={rows.reduce((s, r) => s + r.hours, 0)} tone="total" bold />,
    },
    {
      key: 'delta', header: 'الفرق عن اليوم القياسي (12س)', numeric: true,
      render: (t) => <Num kind="hours" value={t.hours - NOMINAL_DAY_HOURS} tone={t.hours - NOMINAL_DAY_HOURS < 0 ? 'bad' : t.hours - NOMINAL_DAY_HOURS > 0 ? 'good' : 'muted'} />,
      total: (rows) => <Num kind="hours" value={rows.reduce((s, r) => s + (r.hours - NOMINAL_DAY_HOURS), 0)} tone="total" bold />,
    },
    { key: 'rule', header: 'القاعدة المطبّقة', render: (t) => <Badge tone={ruleTone(t.rule)}>{t.rule}</Badge> },
    { key: 'flip', header: 'القلب المولّد', render: (t) => <Code className="text-slate-500">{t.generatedBy}</Code> },
    { key: 'at', header: 'وقت التوليد', render: (t) => <span className="num text-[10px] text-slate-500">{fmtDateTime(t.at)}</span> },
  ]

  return (
    <Page
      screen={screen}
      icon={<ArrowLeftRight className="w-4 h-4" />}
      toolbar={
        <Control label="القاعدة المطبّقة">
          <ControlSelect value={ruleFilter} onChange={(e) => setRuleFilter(e.target.value)}>
            <option value="all">كل القواعد</option>
            {RULE_KINDS.map((r) => <option key={r} value={r}>{r}</option>)}
          </ControlSelect>
        </Control>
      }
    >
      <div className="shrink-0 grid grid-cols-2 md:grid-cols-4 gap-3">
        <KpiCard label="صفوف الانتقال" value={<Num kind="int" value={filteredRows.length} />} tone="blue" icon={<ArrowLeftRight className="w-4 h-4" />} context={<span>من أصل <Num kind="int" value={ALL_TRANSITION_DAYS.length} /> — مولَّدة بالكامل</span>} />
        <KpiCard label="الموظفون المتأثرون" value={<Num kind="int" value={new Set(filteredRows.map((t) => t.jobNo)).size} />} tone="purple" />
        <KpiCard label="أيام الانقسام 6/6" value={<Num kind="int" value={filteredRows.filter((t) => t.rule.includes('تقسيم')).length} />} tone="amber" context="حد الدورة — تقسيم 6/6" />
        <KpiCard label="عدد القلبات المولِّدة" value={<Num kind="int" value={groups.length} />} tone="slate" icon={<GitBranch className="w-4 h-4" />} />
      </div>

      <Callout className="shrink-0"
        tone="amber"
        icon={<Info className="w-3.5 h-3.5" />}
        title="مولَّد تلقائياً — سجل تدقيق حد 6 الساعات"
        right={<RefTag>FR-ROS-6a · §5.2.2</RefTag>}
      >
        هذه الصفوف يكتبها <b>قلب الروستر</b> تلقائياً عند تنفيذه، وتُقرأ أولاً عند احتساب المطلوب لليوم الحدّي — ولا تُعدَّل يدوياً أبداً
        (لا توجد أي أداة تعديل في هذه الشاشة). حُفظت كحقيقة مخزَّنة تحديداً لأن يوم الانتقال المنقسم 6/6 كان يفقد 6 ساعات من المطلوب
        في كل قلب قبل هذا التخزين — وهي اليوم السجل الوحيد القادر على إثبات كيف احتُسبت تلك الساعات الست.
      </Callout>

      {groups.map((g) => (
        <Card
          key={g.flip}
          title={<span className="flex items-center gap-2"><Code>{g.flip}</Code><Badge tone="slate" dot>مولَّد</Badge></span>}
          icon={<GitBranch className="w-3.5 h-3.5" />}
          refId="FR-ROS-6"
          actions={<span className="text-[10px] text-slate-400">تاريخ التنفيذ: <Code className="text-slate-500">{fmtDate(g.date)}</Code></span>}
        >
          <div className="grid grid-cols-2 md:grid-cols-4 gap-2 mb-3">
            <Stat label="عدد الأشخاص المتأثرين" value={<Num kind="int" value={g.people} />} />
            <Stat label="أيام الانقسام" value={<Num kind="int" value={g.splitDays} />} />
            <Stat label="إجمالي الساعات المحتسبة" value={<Num kind="hours" value={g.totalHours} />} />
            <Stat label="إجمالي فرق الساعات (عن 12س)" value={<Num kind="hours" value={g.totalDelta} tone={g.totalDelta < 0 ? 'bad' : g.totalDelta > 0 ? 'good' : 'muted'} />} />
          </div>
          <DataTable
            cols={cols}
            rows={g.rows}
            rowKey={(t) => t.id}
            onRowClick={(t) => setSelectedId(t.id)}
            selectedKey={selectedId ?? undefined}
            rowTone={(t) => (t.rule.includes('تقسيم') ? 'warn' : t.hours === 0 ? 'muted' : undefined)}
            footer
            countLabel="صف انتقال"
          />
        </Card>
      ))}

      <Card className="shrink-0"
        title="تفاصيل الصف المحدَّد"
        icon={<Info className="w-3.5 h-3.5" />}
        actions={selected ? <Badge tone="slate" dot>مولَّد — للقراءة فقط</Badge> : undefined}
      >
        {!selected ? (
          <p className="text-[11px] text-slate-400">اضغط على أي صف في الجداول أعلاه لعرض تفاصيله هنا — بدون أي إمكانية تعديل.</p>
        ) : (
          <div className="grid grid-cols-2 md:grid-cols-3 gap-2">
            <ReadOnly label="التاريخ" value={<span className="flex items-center gap-1"><Code>{fmtDate(selected.date)}</Code><span className="text-[10px] text-slate-400">({dayOfWeekAr(selected.date)})</span></span>} />
            <ReadOnly label="الموظف" value={selected.name} />
            <ReadOnly label="الرقم الوظيفي" value={<Code>{selected.jobNo}</Code>} />
            <ReadOnly label="النمط الخارج" value={patternFor(selected.outgoingPattern)?.name ?? selected.outgoingPattern} />
            <ReadOnly label="النمط الداخل" value={patternFor(selected.incomingPattern)?.name ?? selected.incomingPattern} />
            <ReadOnly label="الساعات المحتسبة" value={<Num kind="hours" value={selected.hours} />} />
            <ReadOnly label="القاعدة المطبّقة" value={selected.rule} />
            <ReadOnly label="القلب المولّد" value={<Code>{selected.generatedBy}</Code>} />
            <ReadOnly label="وقت التوليد" value={<span className="num">{fmtDateTime(selected.at)}</span>} />
          </div>
        )}
      </Card>

      <RowCount className="shrink-0" n={filteredRows.length} label="صف انتقال ظاهر ضمن الفلتر الحالي" />
    </Page>
  )
}
