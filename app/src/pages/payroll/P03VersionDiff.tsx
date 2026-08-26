import { useState } from 'react'
import { GitCompare, TrendingUp, TrendingDown, Users, Wallet, Trophy } from 'lucide-react'
import { Page, Control, ControlSelect } from '../../ui/Page'
import { Card, KpiCard } from '../../ui/Card'
import { DataTable, RowCount, type Col } from '../../ui/DataTable'
import { Num, Code } from '../../ui/Num'
import { Badge, type Tone } from '../../ui/Badge'
import { Checkbox } from '../../ui/Field'
import { Segmented } from '../../ui/Tabs'
import { PAYSLIPS, siteById } from '../../data'
import { seeded } from '../../lib/utils'
import type { ScreenDef } from '../../nav/screens'

const DEPT_OPTIONS = Array.from(new Map(PAYSLIPS.map((p) => [`${p.siteId}::${p.department}`, { siteId: p.siteId, department: p.department }])).values())

type VerId = 'v1' | 'v2' | 'v3'
const VERSION_LABEL: Record<VerId, string> = { v1: 'الإصدار 1 — تدقيق', v2: 'الإصدار 2 — ما بعد التدقيق', v3: 'الإصدار 3 — الصرف' }

const REASONS = ['تغيير مجموعة قواعد', 'تسوية يدوية', 'مخالصة', 'إعادة فتح يوم'] as const
type Reason = typeof REASONS[number]
const REASON_TONE: Record<Reason, Tone> = {
  'تغيير مجموعة قواعد': 'blue', 'تسوية يدوية': 'amber', 'مخالصة': 'purple', 'إعادة فتح يوم': 'cyan',
}

type PairId = '12' | '23' | '13'
const PAIRS: { id: PairId; label: string; from: VerId; to: VerId }[] = [
  { id: '12', label: 'v1 ↔ v2', from: 'v1', to: 'v2' },
  { id: '23', label: 'v2 ↔ v3', from: 'v2', to: 'v3' },
  { id: '13', label: 'v1 ↔ v3', from: 'v1', to: 'v3' },
]

type LineDiff = {
  jobNo: string; name: string; department: string; siteId: string
  lineCode: string; lineLabel: string
  amounts: Record<VerId, number>
  reason12?: Reason; reason23?: Reason
}

/**
 * buildPayslip has no version axis, so the three versions are derived screen-locally:
 * v3 is the canonical/current PAYSLIPS amount (the payment version), and v1/v2 are
 * reconstructed by subtracting deterministic, seeded per-line deltas — v1→v2 changes
 * skew toward rule-set changes and manual adjustments (the audit stage), v2→v3
 * changes skew toward settlements and reopened days (the payment stage), per §5.5.9.
 */
function buildLineDiffs(dept: { siteId: string; department: string }): LineDiff[] {
  const payslips = PAYSLIPS.filter((p) => p.siteId === dept.siteId && p.department === dept.department)
  const out: LineDiff[] = []
  for (const p of payslips) {
    for (const l of p.lines) {
      const rnd = seeded(Number(p.jobNo) * 131 + l.code.length * 17 + l.code.charCodeAt(l.code.length - 1) * 7)
      const c12 = rnd() < 0.24
      const c23 = rnd() < 0.16
      const sign = l.kind === 'استقطاع' ? -1 : 1
      const r1 = rnd(), r2 = rnd()
      const d12 = c12 ? +(sign * (r1 < 0.5 ? -1 : 1) * (4 + r1 * 60)).toFixed(3) : 0
      const d23 = c23 ? +(sign * (r2 < 0.5 ? -1 : 1) * (3 + r2 * 45)).toFixed(3) : 0
      const v3 = l.amount
      const v2 = +(v3 - d23).toFixed(3)
      const v1 = +(v2 - d12).toFixed(3)
      out.push({
        jobNo: p.jobNo, name: p.name, department: p.department, siteId: p.siteId,
        lineCode: l.code, lineLabel: l.label,
        amounts: { v1, v2, v3 },
        reason12: c12 ? REASONS[Math.floor(r1 * 2)] : undefined,
        reason23: c23 ? REASONS[2 + Math.floor(r2 * 2)] : undefined,
      })
    }
  }
  return out
}

export default function Screen({ screen }: { screen: ScreenDef }) {
  const [dept, setDept] = useState(DEPT_OPTIONS[0])
  const [pairId, setPairId] = useState<PairId>('13')
  const [changedOnly, setChangedOnly] = useState(true)
  const [reasonFilter, setReasonFilter] = useState<'الكل' | Reason>('الكل')

  const pair = PAIRS.find((p) => p.id === pairId)!
  const rows = buildLineDiffs(dept)

  const reasonFor = (r: LineDiff): Reason | undefined => {
    if (pairId === '12') return r.reason12
    if (pairId === '23') return r.reason23
    return r.reason12 && r.reason23 && r.reason12 !== r.reason23 ? undefined : (r.reason23 ?? r.reason12)
  }
  const reasonLabel = (r: LineDiff): string => {
    if (pairId === '13' && r.reason12 && r.reason23 && r.reason12 !== r.reason23) return 'أسباب متعددة'
    return reasonFor(r) ?? '—'
  }

  const withDelta = rows.map((r) => ({ ...r, delta: +(r.amounts[pair.to] - r.amounts[pair.from]).toFixed(3), reason: reasonFor(r) }))
  const filtered = withDelta.filter((r) => (!changedOnly || r.delta !== 0) && (reasonFilter === 'الكل' || reasonLabel(r) === reasonFilter))

  // PRD-INV-9 — every aggregate on this screen is computed over the SAME filtered set
  // the table below shows, and declares its row count. A headline "total difference"
  // that ignores the reason filter is a SUBTOTAL over an amputated range.
  const changedJobs = new Set(filtered.filter((r) => r.delta !== 0).map((r) => r.jobNo))
  const totalDelta = filtered.reduce((a, r) => a + r.delta, 0)

  const byEmployee = new Map<string, { jobNo: string; name: string; delta: number; changedLines: number; reasons: Set<string> }>()
  for (const r of filtered) {
    const cur = byEmployee.get(r.jobNo) ?? { jobNo: r.jobNo, name: r.name, delta: 0, changedLines: 0, reasons: new Set<string>() }
    if (r.delta !== 0) {
      cur.delta = +(cur.delta + r.delta).toFixed(3)
      cur.changedLines += 1
      cur.reasons.add(reasonLabel(r))
    }
    byEmployee.set(r.jobNo, cur)
  }
  const rollup = Array.from(byEmployee.values()).filter((e) => e.changedLines > 0).sort((a, b) => Math.abs(b.delta) - Math.abs(a.delta))
  const biggestMovers = rollup.slice(0, 5)

  const cols: Col<typeof withDelta[number]>[] = [
    { key: 'emp', header: 'الموظف', sticky: true, render: (r) => <div><div className="font-bold text-slate-800">{r.name}</div><Code className="text-[10px] text-slate-400">{r.jobNo}</Code></div> },
    { key: 'line', header: 'البند', render: (r) => <div><div className="font-semibold">{r.lineLabel}</div><Code className="text-[9px] text-slate-400">{r.lineCode}</Code></div> },
    { key: 'before', header: 'قبل', sub: pair.from.toUpperCase(), numeric: true, render: (r) => <Num value={r.amounts[pair.from]} kind="money" /> },
    { key: 'after', header: 'بعد', sub: pair.to.toUpperCase(), numeric: true, render: (r) => <Num value={r.amounts[pair.to]} kind="money" /> },
    { key: 'delta', header: 'الفرق', numeric: true, render: (r) => <Num value={r.delta} kind="money" tone={r.delta > 0 ? 'good' : r.delta < 0 ? 'bad' : 'muted'} bold />, total: (rs) => <Num value={rs.reduce((a, x) => a + x.delta, 0)} kind="money" tone="total" /> },
    { key: 'reason', header: 'السبب', render: (r) => r.delta === 0 ? <span className="text-slate-300">—</span> : <Badge tone={(reasonLabel(r) as string) in REASON_TONE ? REASON_TONE[reasonLabel(r) as Reason] : 'slate'}>{reasonLabel(r)}</Badge> },
  ]

  const rollupCols: Col<typeof rollup[number]>[] = [
    { key: 'emp', header: 'الموظف', sticky: true, render: (r) => <div><div className="font-bold text-slate-800">{r.name}</div><Code className="text-[10px] text-slate-400">{r.jobNo}</Code></div> },
    { key: 'lines', header: 'بنود متغيّرة', numeric: true, render: (r) => <Num value={r.changedLines} kind="int" /> },
    { key: 'reasons', header: 'الأسباب', render: (r) => <div className="flex flex-wrap gap-1">{Array.from(r.reasons).map((rs) => <Badge key={rs} tone={(rs as string) in REASON_TONE ? REASON_TONE[rs as Reason] : 'slate'}>{rs}</Badge>)}</div> },
    { key: 'delta', header: `الفرق (${VERSION_LABEL[pair.from]} → ${VERSION_LABEL[pair.to]})`, numeric: true, render: (r) => <Num value={r.delta} kind="money" tone={r.delta > 0 ? 'good' : 'bad'} bold />, total: (rs) => <Num value={rs.reduce((a, x) => a + x.delta, 0)} kind="money" tone="total" /> },
  ]

  return (
    <Page
      screen={screen}
      icon={<GitCompare className="w-4 h-4" />}
      toolbar={
        <>
          <Control label="القسم">
            <ControlSelect value={`${dept.siteId}::${dept.department}`} onChange={(e) => { const f = DEPT_OPTIONS.find((d) => `${d.siteId}::${d.department}` === e.target.value); if (f) setDept(f) }}>
              {DEPT_OPTIONS.map((d) => <option key={`${d.siteId}::${d.department}`} value={`${d.siteId}::${d.department}`}>{siteById(d.siteId).name} — {d.department}</option>)}
            </ControlSelect>
          </Control>
          <Control label="المقارنة"><Segmented options={PAIRS.map((p) => ({ value: p.id, label: p.label }))} value={pairId} onChange={setPairId} /></Control>
          <Control label="السبب">
            <ControlSelect value={reasonFilter} onChange={(e) => setReasonFilter(e.target.value as 'الكل' | Reason)}>
              <option value="الكل">كل الأسباب</option>
              {REASONS.map((r) => <option key={r} value={r}>{r}</option>)}
            </ControlSelect>
          </Control>
          <Control><Checkbox checked={changedOnly} onChange={(e) => setChangedOnly(e.target.checked)} label="التغييرات فقط" /></Control>
        </>
      }
    >
      <div className="grid grid-cols-2 md:grid-cols-4 gap-3 shrink-0">
        <KpiCard label="موظفون تغيّرت كشوفهم" value={<Num value={changedJobs.size} kind="int" />} tone="blue" icon={<Users className="w-4 h-4" />} context={<RowCount n={new Set(rows.map((r) => r.jobNo)).size} label="موظف بالقسم" />} />
        <KpiCard label="إجمالي الفرق" value={<Num value={totalDelta} kind="money" tone={totalDelta > 0 ? 'good' : totalDelta < 0 ? 'bad' : 'plain'} />} tone={totalDelta >= 0 ? 'emerald' : 'red'} icon={totalDelta >= 0 ? <TrendingUp className="w-4 h-4" /> : <TrendingDown className="w-4 h-4" />} context={<RowCount n={filtered.length} label="بند بعد المرشّح" />} />
        <KpiCard label="بنود متغيّرة" value={<Num value={filtered.length} kind="int" />} tone="amber" icon={<Wallet className="w-4 h-4" />} context={<>من <Num value={withDelta.length} kind="int" bold /> بنداً بالقسم</>} />
        <KpiCard label="أكبر متحرّك" value={biggestMovers[0] ? <Num value={biggestMovers[0].delta} kind="money" tone={biggestMovers[0].delta > 0 ? 'good' : 'bad'} /> : '—'} tone="purple" icon={<Trophy className="w-4 h-4" />} context={biggestMovers[0]?.name} />
      </div>

      {biggestMovers.length > 0 && (
        <Card title="أكبر المتحرّكين" icon={<Trophy className="w-3.5 h-3.5" />} bodyClass="p-2.5">
          <div className="flex flex-wrap gap-2">
            {biggestMovers.map((m) => (
              <div key={m.jobNo} className="flex items-center gap-2 border border-slate-200 rounded px-2.5 py-1.5">
                <span className="text-[11px] font-semibold text-slate-700">{m.name}</span>
                <Code className="text-[9px] text-slate-400">{m.jobNo}</Code>
                <Num value={m.delta} kind="money" tone={m.delta > 0 ? 'good' : 'bad'} bold />
              </div>
            ))}
          </div>
        </Card>
      )}

      <Card className="shrink-0"
        title="تجميع حسب الموظف — كم بنداً تغيّر ولماذا"
        icon={<Users className="w-3.5 h-3.5" />}
        refId="§5.5.9"
        bodyClass="p-0"
        footer={<RowCount n={rollup.length} label="موظف متغيّر" />}
      >
        <DataTable cols={rollupCols} rows={rollup} rowKey={(r) => r.jobNo} footer countLabel="موظف متغيّر" />
      </Card>

      <Card className="shrink-0"
        title={`فروق البنود — ${dept.department} — ${VERSION_LABEL[pair.from]} مقابل ${VERSION_LABEL[pair.to]}`}
        refId="§5.5.9 · FR-PAY-9"
        bodyClass="p-0"
        footer={<RowCount n={filtered.length} label="بند" />}
      >
        <DataTable cols={cols} rows={filtered} rowKey={(r) => `${r.jobNo}-${r.lineCode}`} footer countLabel="بند" rowTone={(r) => (r.delta > 0 ? 'ok' : r.delta < 0 ? 'danger' : undefined)} />
      </Card>
    </Page>
  )
}
