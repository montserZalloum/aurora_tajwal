import { useEffect, useState } from 'react'
import {
  Play, Loader2, ShieldAlert, Users, Wallet, Ban, Link2Off, HelpCircle, ArrowLeft, CheckCircle2, Lock,
} from 'lucide-react'
import { Page, Control, ControlSelect } from '../../ui/Page'
import { Card, KpiCard, Callout } from '../../ui/Card'
import { DataTable, RowCount, type Col } from '../../ui/DataTable'
import { Num, Code } from '../../ui/Num'
import { Badge, RefTag, type Tone } from '../../ui/Badge'
import { Button } from '../../ui/Button'
import { WhyThisNumber } from '../../ui/Trace'
import type { TraceStep } from '../../ui/Trace'
import { PAYSLIPS, siteById, EMPLOYEES, CYCLE_MATRIX, type Payslip } from '../../data'
import { seeded } from '../../lib/utils'
import type { ScreenDef } from '../../nav/screens'

// ── run control options — screen-local, deterministic ───────────────────────
const DEPT_OPTIONS = Array.from(new Map(PAYSLIPS.map((p) => [`${p.siteId}::${p.department}`, { siteId: p.siteId, department: p.department }])).values())

const RULE_SET_OPTIONS = [
  { version: 7, label: 'الإصدار 7 — قيد المراجعة (تجريبي)' },
  { version: 6, label: 'الإصدار 6 — نشط' },
  { version: 5, label: 'الإصدار 5 — مؤرشف' },
] as const

// ── blocked/error taxonomy — layered on PAYSLIPS + screen-local synthetic rows ─
type BlockKind = 'صافي سالب' | 'خرق استمرارية' | 'قاعدة مفقودة' | 'موقف للصرف'
const KIND_TONE: Record<BlockKind, Tone> = {
  'صافي سالب': 'red', 'خرق استمرارية': 'orange', 'قاعدة مفقودة': 'purple', 'موقف للصرف': 'slate',
}
type BlockedRow = { id: string; jobNo: string; name: string; kind: BlockKind; rule: string; detail: string; amount: number; fixScreen: string }

const KIND_LEGEND: { kind: BlockKind; rule: string; meaning: string }[] = [
  { kind: 'صافي سالب', rule: 'BR-9e', meaning: 'استقطاع مستحَق قانوناً يتجاوز مستحقات الشهر — يُحجب ولا يُحتسَب بالسالب أبداً، وتُفتح دورة قرار (ترحيل / تحمّل صاحب العمل / إيقاف موثَّق)' },
  { kind: 'خرق استمرارية', rule: 'BR-21', meaning: 'رابط تصنيف مفقود بين البصمة وساعات اليوم — كان عموداً يُقرأ أحياناً، وأصبح حاجباً صلباً بعد أن أخفى 1,185 د.أ عند JPMC' },
  { kind: 'قاعدة مفقودة', rule: '§4.6', meaning: 'مسمى أو موقع أو نوع دوام بلا قالب احتساب نشِط — التشغيل لا يخترع قيمة صفرية بديلاً' },
  { kind: 'موقف للصرف', rule: 'FR-PAY-17(b)', meaning: 'الصافي محتسَب وصحيح، لكنه يُحوَّل لحساب أمانات ولا يدخل ملف الدفع حتى رفع الإيقاف' },
]

function netTrace(p: Payslip): TraceStep[] {
  return [
    { layer: 'مدخل', label: 'إجمالي الاستحقاقات', detail: `${p.lines.filter((l) => l.kind === 'استحقاق').length} بند استحقاق`, value: p.gross },
    { layer: 'قالب', label: 'إجمالي الاستقطاعات', detail: `${p.lines.filter((l) => l.kind === 'استقطاع').length} بند استقطاع، منها الضمان الاجتماعي`, value: -p.deductions },
    { layer: 'ناتج', label: 'الصافي', value: p.net },
  ]
}

/** BR-9e / FR-PAY-17(b) — already encoded on the shared payslip (negative net + «موقف»). */
function fromPayslips(dept: { siteId: string; department: string }): BlockedRow[] {
  const rows = PAYSLIPS.filter((p) => p.siteId === dept.siteId && p.department === dept.department)
  const out: BlockedRow[] = []
  for (const p of rows) {
    if (p.held) {
      out.push({ id: `${p.jobNo}-held`, jobNo: p.jobNo, name: p.name, kind: 'موقف للصرف', rule: 'FR-PAY-17(b)', detail: p.blockReason ?? 'الموظف موقف للصرف — الصافي يُحوَّل لحساب الأمانات', amount: p.net, fixScreen: 'P-10 — الصرف' })
    } else if (p.net < 0) {
      out.push({ id: `${p.jobNo}-neg`, jobNo: p.jobNo, name: p.name, kind: 'صافي سالب', rule: 'BR-9e', detail: p.blockReason ?? 'صافٍ سالب — محجوب هيكلياً حتى قرار مسبَّب', amount: p.net, fixScreen: 'P-7 — تسويات وفروقات' })
    }
  }
  return out
}

/** BR-21 — continuity is a hard block, not a column; JPMC's deleted OT link cost 1,185 JOD unpaid for seven months. */
function continuityRows(dept: { siteId: string; department: string }): BlockedRow[] {
  const site = siteById(dept.siteId)
  const pool = EMPLOYEES.filter((e) => e.siteId === dept.siteId && e.department === dept.department)
  if (pool.length === 0) return []
  const rnd = seeded(dept.department.length * 71 + dept.siteId.charCodeAt(0) * 19)
  const n = dept.siteId === 'JPMC' ? 1 + Math.floor(rnd() * 2) : rnd() < 0.35 ? 1 : 0
  const out: BlockedRow[] = []
  for (let i = 0; i < n; i++) {
    const e = pool[Math.floor(rnd() * pool.length)]
    const isNamedCase = dept.siteId === 'JPMC' && i === 0
    out.push({
      id: `${e.jobNo}-cont-${i}`, jobNo: e.jobNo, name: e.name, kind: 'خرق استمرارية', rule: 'BR-21',
      detail: isNamedCase
        ? `رابط الإضافي محذوف بين البصمة والتصنيف — نمط ${site.name} نفسه الذي أخفى 1,185 د.أ غير مدفوعة سبعة أشهر متتالية قبل أن يصبح الفحص حاجباً`
        : 'ساعات اليوم لا تُجمَع إلى إجمالي اليوم — رابط تصنيف مفقود بين البصمة والتوزيع',
      amount: isNamedCase ? 1185.000 : +(30 + rnd() * 210).toFixed(3),
      fixScreen: 'T-6 — مدقّق البصمات',
    })
  }
  return out
}

/** §4.6 — configuration completeness: a cohort with no rule resolved for it. */
function missingRuleRows(dept: { siteId: string; department: string }): BlockedRow[] {
  const pool = EMPLOYEES.filter((e) => e.siteId === dept.siteId && e.department === dept.department)
  if (pool.length === 0) return []
  const rnd = seeded(dept.department.length * 53 + dept.siteId.charCodeAt(0) * 31 + 909)
  if (rnd() > 0.4) return []
  const e = pool[Math.floor(rnd() * pool.length)]
  return [{
    id: `${e.jobNo}-rule`, jobNo: e.jobNo, name: e.name, kind: 'قاعدة مفقودة', rule: '§4.6',
    detail: `لا توجد قاعدة محتسَبة لمسمى «${e.jobTitle}» ضمن هذا الموقع — الفئة غير مغطاة بأي قالب نشِط`,
    amount: 0, fixScreen: 'A-12 — اكتمال الإعدادات',
  }]
}

export default function Screen({ screen }: { screen: ScreenDef }) {
  const [dept, setDept] = useState(DEPT_OPTIONS[0])
  const [ruleSet, setRuleSet] = useState<number>(RULE_SET_OPTIONS[1].version)
  const [run, setRun] = useState<'idle' | 'running' | 'done'>('idle')

  useEffect(() => {
    if (run !== 'running') return
    const t = window.setTimeout(() => setRun('done'), 900)
    return () => window.clearTimeout(t)
  }, [run])

  const changeDept = (key: string) => {
    const found = DEPT_OPTIONS.find((d) => `${d.siteId}::${d.department}` === key)
    if (found) { setDept(found); setRun('idle') }
  }

  // DS-59 — a department whose accounting period is already closed reads as locked at a
  // glance (dark header + «مقفل» badge + disabled action), never as an error on click.
  const cycle = CYCLE_MATRIX.find((c) => c.siteId === dept.siteId && c.department === dept.department)
  const locked = cycle?.state === 'مقفل'
  const showResults = locked || run === 'done'

  const results = PAYSLIPS.filter((p) => p.siteId === dept.siteId && p.department === dept.department)
  const blocked: BlockedRow[] = [...fromPayslips(dept), ...continuityRows(dept), ...missingRuleRows(dept)]

  const totalNet = results.reduce((a, p) => a + p.net, 0)
  const continuityLoss = blocked.filter((b) => b.kind === 'خرق استمرارية').reduce((a, b) => a + b.amount, 0)

  const resCols: Col<Payslip>[] = [
    { key: 'emp', header: 'الموظف', sticky: true, render: (p) => <div><div className="font-bold text-slate-800">{p.name}</div><Code className="text-[10px] text-slate-400">{p.jobNo}</Code></div> },
    { key: 'gross', header: 'الإجمالي', numeric: true, render: (p) => <Num value={p.gross} kind="money" />, total: (rs) => <Num value={rs.reduce((a, r) => a + r.gross, 0)} kind="money" tone="total" /> },
    { key: 'ded', header: 'الاستقطاعات', numeric: true, render: (p) => <Num value={p.deductions} kind="money" />, total: (rs) => <Num value={rs.reduce((a, r) => a + r.deductions, 0)} kind="money" tone="total" /> },
    { key: 'net', header: 'الصافي', numeric: true, render: (p) => <WhyThisNumber value={p.net} kind="money" steps={netTrace(p)} />, total: (rs) => <Num value={rs.reduce((a, r) => a + r.net, 0)} kind="money" tone="total" /> },
    { key: 'status', header: 'الحالة', render: (p) => <Badge tone={p.status === 'محجوبة' ? 'red' : p.status === 'معتمدة' ? 'emerald' : 'slate'}>{p.status}</Badge> },
  ]

  const blkCols: Col<BlockedRow>[] = [
    { key: 'emp', header: 'الموظف', sticky: true, render: (b) => <div><div className="font-bold text-slate-800">{b.name}</div><Code className="text-[10px] text-slate-400">{b.jobNo}</Code></div> },
    { key: 'kind', header: 'الفئة', render: (b) => <Badge tone={KIND_TONE[b.kind]}>{b.kind}</Badge> },
    { key: 'rule', header: 'القاعدة الحاجبة', render: (b) => <RefTag>{b.rule}</RefTag> },
    { key: 'detail', header: 'التفصيل', width: '320px', render: (b) => <span className="text-[11px] text-slate-600 leading-snug">{b.detail}</span> },
    { key: 'amount', header: 'القيمة المتأثرة', numeric: true, render: (b) => b.amount ? <Num value={b.amount} kind="money" tone="bad" bold /> : <span className="text-slate-300">—</span>, total: (rs) => <Num value={rs.reduce((a, r) => a + r.amount, 0)} kind="money" tone="total" /> },
    { key: 'fix', header: 'الشاشة المقترحة', render: (b) => <span className="inline-flex items-center gap-1 text-[10px] font-bold text-blue-700"><ArrowLeft className="w-3 h-3" />{b.fixScreen}</span> },
  ]

  return (
    <Page
      screen={screen}
      icon={<Play className="w-4 h-4" />}
      toolbar={
        <>
          <Control label="القسم">
            <ControlSelect value={`${dept.siteId}::${dept.department}`} onChange={(e) => changeDept(e.target.value)}>
              {DEPT_OPTIONS.map((d) => <option key={`${d.siteId}::${d.department}`} value={`${d.siteId}::${d.department}`}>{siteById(d.siteId).name} — {d.department}</option>)}
            </ControlSelect>
          </Control>
          <Control label="الشهر"><span className="text-xs font-bold text-slate-700">آب <span className="num">2026</span></span></Control>
          <Control label="إصدار مجموعة القواعد">
            <ControlSelect value={ruleSet} onChange={(e) => { setRuleSet(Number(e.target.value)); setRun('idle') }}>
              {RULE_SET_OPTIONS.map((r) => <option key={r.version} value={r.version}>{r.label}</option>)}
            </ControlSelect>
          </Control>
        </>
      }
      actions={
        <>
          {locked && <Badge tone="slate" dot>مقفل</Badge>}
          <Button variant="primary" icon={run === 'running' ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : locked ? <Lock className="w-3.5 h-3.5" /> : <Play className="w-3.5 h-3.5" />} disabled={run === 'running' || locked} onClick={() => setRun('running')}>
            {run === 'running' ? 'جارٍ الاحتساب…' : locked ? 'الاحتساب مقفل' : 'احتساب الرواتب'}
          </Button>
        </>
      }
    >
      {locked && (
        <div className="bg-slate-800 text-white rounded border border-slate-700 px-3 py-2 flex items-center justify-between gap-2 shrink-0">
          <span className="flex items-center gap-2 text-xs font-bold">
            <Lock className="w-4 h-4 shrink-0" />
            {dept.department} — {siteById(dept.siteId).name} — الفترة المحاسبية مقفلة لشهر آب 2026. النتائج أدناه هي النسخة المجمَّدة (v3) للقراءة فقط.
          </span>
          <span className="flex items-center gap-1.5 shrink-0">
            <Badge tone="slate">مقفل</Badge>
            <span className="text-[10px] text-slate-300">التصحيح عبر فروقات (P-7) أو إعادة فتح مسبَّبة (P-11)</span>
          </span>
        </div>
      )}

      {!locked && run === 'idle' && (
        <Callout tone="blue" icon={<HelpCircle className="w-3.5 h-3.5" />} title="بانتظار التشغيل">
          اختر القسم وإصدار مجموعة القواعد ثم اضغط «احتساب الرواتب» — التشغيل ينتج نسخة قابلة للتدقيق (§5.5.9) ولا يُعتمد تلقائياً.
        </Callout>
      )}
      {!locked && run === 'running' && (
        <Callout tone="blue" icon={<Loader2 className="w-3.5 h-3.5 animate-spin" />} title={`جارٍ احتساب ${dept.department} — ${siteById(dept.siteId).name}`}>
          <div className="h-1.5 bg-blue-100 rounded overflow-hidden mt-1 mb-1"><div className="h-full bg-blue-600 animate-pulse w-2/3" /></div>
          تطبيق {RULE_SET_OPTIONS.find((r) => r.version === ruleSet)?.label} على <Num value={results.length} kind="int" /> كشفاً…
        </Callout>
      )}

      {showResults && (
        <>
          <div className="grid grid-cols-2 md:grid-cols-4 gap-3 shrink-0">
            <KpiCard label="كشوف محتسَبة" value={<Num value={results.length} kind="int" />} tone="blue" icon={<Users className="w-4 h-4" />} context={`${siteById(dept.siteId).name} — ${dept.department}`} />
            <KpiCard label="صافي الرواتب" value={<Num value={totalNet} kind="money" tone="total" />} tone="emerald" icon={<Wallet className="w-4 h-4" />} context={<RowCount n={results.length} label="كشف بهذا التشغيل" />} />
            <KpiCard label="محجوب عن الصرف" value={<Num value={blocked.length} kind="int" tone={blocked.length ? 'bad' : 'plain'} />} tone="red" icon={<Ban className="w-4 h-4" />} context={<RowCount n={results.length} label="كشف مفحوص" />} />
            <KpiCard label="خسارة استمرارية غير مدفوعة" value={<Num value={continuityLoss} kind="money" tone={continuityLoss ? 'bad' : 'plain'} />} tone="orange" icon={<Link2Off className="w-4 h-4" />} context={<RowCount n={blocked.filter((b) => b.kind === 'خرق استمرارية').length} label="خرق استمرارية" />} />
          </div>

          <Card title="نتائج التشغيل — لكل موظف" refId="§5.5.9" bodyClass="p-0" footer={<RowCount n={results.length} label="كشف" />}>
            <DataTable cols={resCols} rows={results} rowKey={(p) => p.id} footer countLabel="كشف" rowTone={(p) => (p.status === 'محجوبة' ? 'danger' : undefined)} />
          </Card>

          <Card
            title="قائمة الأخطاء والحجب — القسم الحاسم في هذه الشاشة"
            icon={<ShieldAlert className="w-3.5 h-3.5" />}
            refId="BR-9e · BR-21 · §4.6"
            bodyClass="p-0"
            footer={blocked.length ? <RowCount n={blocked.length} label="حالة محجوبة" /> : undefined}
          >
            {blocked.length === 0 ? (
              <div className="p-4 flex items-center gap-2 text-[11px] text-emerald-700"><CheckCircle2 className="w-4 h-4" /> لا حالات محجوبة لهذا القسم في هذا التشغيل.</div>
            ) : (
              <DataTable cols={blkCols} rows={blocked} rowKey={(b) => b.id} footer countLabel="حالة محجوبة" rowTone={() => 'danger'} />
            )}
          </Card>

          <Card title="دليل فئات الحجب — لماذا لا يُحسب النظام قيمة بدلاً منها" bodyClass="p-0">
            <DataTable
              cols={[
                { key: 'kind', header: 'الفئة', render: (r) => <Badge tone={KIND_TONE[r.kind]}>{r.kind}</Badge> },
                { key: 'rule', header: 'القاعدة', render: (r) => <RefTag>{r.rule}</RefTag> },
                { key: 'meaning', header: 'لماذا يُحجب لا يُقدَّر', render: (r) => <span className="text-[11px] text-slate-600 leading-relaxed">{r.meaning}</span> },
              ]}
              rows={KIND_LEGEND}
              rowKey={(r) => r.kind}
            />
          </Card>
        </>
      )}
    </Page>
  )
}
