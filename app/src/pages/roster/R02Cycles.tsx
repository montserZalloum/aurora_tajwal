import { useEffect, useMemo, useState } from 'react'
import { RefreshCw, ArrowLeftRight, RotateCcw, CheckCircle2, Info, Layers } from 'lucide-react'
import { Page, Control } from '../../ui/Page'
import { Card, Callout } from '../../ui/Card'
import { Num, Code } from '../../ui/Num'
import { Badge, RefTag } from '../../ui/Badge'
import { Button } from '../../ui/Button'
import { cn } from '../../lib/utils'
import { CYCLES, PATTERNS, type Cycle } from '../../data/roster'
import { siteById } from '../../data/core'
import type { ScreenDef } from '../../nav/screens'

type Slot = 'D' | 'N' | 'OFF'
const NEXT: Record<Slot, Slot> = { D: 'N', N: 'OFF', OFF: 'D' }
const SLOT_STYLE: Record<Slot, string> = {
  D: 'bg-blue-100 text-blue-700 border-blue-300',
  N: 'bg-purple-100 text-purple-700 border-purple-300',
  OFF: 'bg-slate-100 text-slate-500 border-slate-300',
}
const SLOT_LABEL: Record<Slot, string> = { D: 'صباحي', N: 'ليلي', OFF: 'راحة' }

const RULE_EXPLAIN: Record<Cycle['transitionRule'], string> = {
  'تقسيم 6/6': 'يوم الحد يُقسَّم تناسبياً: 6 ساعات لليوم الخارج و6 ساعات لليوم الداخل — الطريقة الافتراضية عند وقوع لحظة التسليم داخل نافذة الشفت التالي.',
  'ساعات كاملة لليوم الداخل': 'يوم الحد يُحتسب بالكامل على الشفت الداخل — لحظة التسليم تقع على حافة النافذة فينتقل اليوم كاملاً بلا تقسيم.',
  'ساعات كاملة لليوم الخارج': 'يوم الحد يُحتسب بالكامل على الشفت الخارج — الشفت التالي لا يبدأ إلا مع اليوم الذي يليه مباشرة.',
}

/** The sequence is the repeating block: a 21-day cycle may be declared as a 7-slot
 *  block repeated three times, so the projection walks `sequence.length`, not `cycle.length`. */
function projectDays(cycle: Cycle, sequence: Slot[], startISO: string, n = 28) {
  const start = new Date(startISO + 'T00:00:00')
  const WD = ['أحد', 'إثنين', 'ثلاثاء', 'أربعاء', 'خميس', 'جمعة', 'سبت']
  const period = sequence.length || cycle.length
  return Array.from({ length: n }, (_, i) => {
    const d = new Date(start.getTime() + i * 86400000)
    const pos = i % period
    const slot = sequence[pos] ?? 'OFF'
    const boundary = pos === (cycle.boundaryDay - 1) % period
    const hours = slot === 'OFF' ? 0 : boundary && cycle.transitionRule === 'تقسيم 6/6' ? 6 : 12
    return {
      i, date: d, iso: d.toISOString().slice(0, 10), wd: WD[d.getDay()], slot: slot as Slot, boundary, hours,
    }
  })
}

export default function Screen({ screen }: { screen: ScreenDef }) {
  const [cycles, setCycles] = useState<Cycle[]>(CYCLES)
  const [selectedCode, setSelectedCode] = useState(CYCLES[0].code)
  const [startDate, setStartDate] = useState('2026-01-01')
  const [confirm, setConfirm] = useState<string | null>(null)

  useEffect(() => {
    if (!confirm) return
    const t = setTimeout(() => setConfirm(null), 2400)
    return () => clearTimeout(t)
  }, [confirm])

  const selected = cycles.find((c) => c.code === selectedCode) ?? cycles[0]
  const original = CYCLES.find((c) => c.code === selectedCode)!
  const edited = JSON.stringify(selected.sequence) !== JSON.stringify(original.sequence)

  const cycleChip = (pos: number) => {
    setCycles((prev) => prev.map((c) => {
      if (c.code !== selectedCode) return c
      const seq = [...c.sequence] as Slot[]
      seq[pos] = NEXT[seq[pos] as Slot]
      return { ...c, sequence: seq }
    }))
  }
  const resetSeq = () => {
    setCycles((prev) => prev.map((c) => (c.code === selectedCode ? { ...c, sequence: [...original.sequence] } : c)))
  }
  const saveSeq = () => setConfirm(`تم حفظ تسلسل «${selected.name}»`)

  const projection = useMemo(() => projectDays(selected, selected.sequence as Slot[], startDate, 28), [selected, startDate])
  const patternsOf = useMemo(() => PATTERNS.filter((p) => p.cycleCode === selected.code), [selected])

  return (
    <Page
      screen={screen}
      icon={<RefreshCw className="w-4 h-4" />}
      actions={confirm ? <span className="text-emerald-600 text-[11px] font-bold flex items-center gap-1"><CheckCircle2 className="w-3.5 h-3.5" />{confirm}</span> : undefined}
    >
      <div className="grid grid-cols-1 xl:grid-cols-[380px_1fr] gap-3 flex-1 min-h-0">
        <Card title="تعريفات الدورات" icon={<RefreshCw className="w-3.5 h-3.5" />} refId="FR-ROS-3a" dense className="min-h-0" bodyClass="flex-1 min-h-0 overflow-auto" footer={
          <span className="text-[10px] text-slate-500">محسوب عن <span className="num font-bold text-slate-700">{cycles.length}</span> دورة</span>
        }>
          <ul className="divide-y divide-slate-100">
            {cycles.map((c) => (
              <li key={c.code}>
                <button
                  onClick={() => setSelectedCode(c.code)}
                  className={cn(
                    'w-full text-right p-2.5 flex flex-col gap-1.5 transition',
                    c.code === selectedCode ? 'bg-blue-50/70 ring-1 ring-inset ring-blue-300' : 'hover:bg-slate-50',
                  )}
                >
                  <div className="flex items-center justify-between gap-2">
                    <span className="text-[11px] font-bold text-slate-800">{c.name}</span>
                    <Code className="text-[10px] text-slate-400">{c.code}</Code>
                  </div>
                  <div className="flex items-center gap-2 flex-wrap text-[10px]">
                    <Badge tone={siteById(c.siteId).tone}>{siteById(c.siteId).name}</Badge>
                    <span className="text-slate-500">الطول <Num value={c.length} kind="int" bold className="mx-0.5" /> يوم</span>
                    <span className="text-slate-500">حد <Num value={c.boundaryDay} kind="int" bold className="mx-0.5" /></span>
                    {c.flipping ? <Badge tone="amber" dot>متبادلة</Badge> : <Badge tone="slate">ثابتة</Badge>}
                  </div>
                  <div dir="ltr" className="flex gap-0.5">
                    {c.sequence.map((s, i) => (
                      <span key={i} className={cn('w-4 h-4 rounded-[2px] text-[8px] font-bold flex items-center justify-center border', SLOT_STYLE[s as Slot], i === c.boundaryDay - 1 && 'ring-2 ring-amber-500')}>
                        {s === 'OFF' ? '·' : s}
                      </span>
                    ))}
                  </div>
                </button>
              </li>
            ))}
          </ul>
        </Card>

        <div className="flex flex-col gap-3 min-h-0 overflow-y-auto">
          <Card
            title={`محرر التسلسل — ${selected.name}`}
            icon={<ArrowLeftRight className="w-3.5 h-3.5" />}
            refId="FR-ROS-3a"
            actions={edited ? (
              <span className="flex items-center gap-1.5">
                <Button variant="ghost" icon={<RotateCcw className="w-3 h-3" />} onClick={resetSeq}>استرجاع</Button>
                <Button variant="primary" onClick={saveSeq}>حفظ التسلسل</Button>
              </span>
            ) : undefined}
          >
            <div className="space-y-2">
              <p className="text-[10px] text-slate-500">
                اضغط أي مربع يوم لتدوير قيمته: صباحي ← ليلي ← راحة. الحد يوم <Num value={selected.boundaryDay} kind="int" bold /> من أصل <Num value={selected.length} kind="int" bold />، ويظهر بإطار كهرماني.
                {selected.sequence.length < selected.length && (
                  <> التسلسل المعروض كتلة متكررة طولها <Num value={selected.sequence.length} kind="int" bold /> يوماً تتكرر داخل الدورة.</>
                )}
                {' '}اليوم <Num value={1} kind="int" bold /> إلى اليسار ويتصاعد يميناً (§6.0-3).
              </p>
              <div dir="ltr" className="flex flex-wrap gap-1.5">
                {selected.sequence.map((s, i) => (
                  <button
                    key={i}
                    onClick={() => cycleChip(i)}
                    title={`يوم ${i + 1} — ${SLOT_LABEL[s as Slot]}${i === selected.boundaryDay - 1 ? ' — يوم الحد' : ''}`}
                    className={cn(
                      'w-11 h-11 rounded flex flex-col items-center justify-center border text-[10px] font-bold transition hover:opacity-80',
                      SLOT_STYLE[s as Slot], i === selected.boundaryDay - 1 && 'ring-2 ring-amber-500 ring-offset-1',
                    )}
                  >
                    <span className="num text-[8px] opacity-60">{i + 1}</span>
                    <span>{s === 'OFF' ? 'OFF' : s}</span>
                  </button>
                ))}
              </div>
              <div className="flex items-center gap-3 text-[10px] pt-1">
                <span className="flex items-center gap-1"><span className="w-3 h-3 rounded-[2px] bg-blue-100 border border-blue-300" />صباحي (D)</span>
                <span className="flex items-center gap-1"><span className="w-3 h-3 rounded-[2px] bg-purple-100 border border-purple-300" />ليلي (N)</span>
                <span className="flex items-center gap-1"><span className="w-3 h-3 rounded-[2px] bg-slate-100 border border-slate-300" />راحة (OFF)</span>
                <span className="flex items-center gap-1"><span className="w-3 h-3 rounded-[2px] border-2 border-amber-500" />يوم الحد</span>
              </div>
            </div>
          </Card>

          <Callout tone="amber" icon={<Info className="w-3.5 h-3.5" />} title="قاعدة يوم الانتقال" right={<RefTag>§5.2.1</RefTag>}>
            {RULE_EXPLAIN[selected.transitionRule]}
          </Callout>

          <Card title="الأنماط المستخدِمة لهذه الدورة" icon={<Layers className="w-3.5 h-3.5" />} refId="FR-ROS-3c" className="shrink-0">
            {patternsOf.length === 0 ? (
              <p className="text-[11px] text-slate-400">لا يوجد نمط يستخدم هذه الدورة حالياً.</p>
            ) : (
              <div className="flex flex-wrap gap-1.5">
                {patternsOf.map((p) => (
                  <Badge key={p.code} tone={p.origin === 'مولَّد' ? 'blue' : 'purple'}>{p.name} · <Num value={p.members} kind="int" /> موظف</Badge>
                ))}
                <span className="text-[10px] text-slate-500 self-center mr-1">إجمالي الأعضاء عبر هذه الدورة: <Num value={patternsOf.reduce((s, p) => s + p.members, 0)} kind="int" bold className="mx-0.5" /></span>
              </div>
            )}
          </Card>

          <Card
            title="إسقاط 28 يوماً"
            icon={<RefreshCw className="w-3.5 h-3.5" />}
            actions={
              <Control label="من تاريخ">
                <input
                  type="date"
                  value={startDate}
                  onChange={(e) => setStartDate(e.target.value)}
                  className="num text-[11px] bg-transparent border-0 focus:ring-0 focus:outline-none text-slate-800 p-0 cursor-pointer"
                />
              </Control>
            }
            className="flex-1 min-h-0"
            bodyClass="flex-1 min-h-0 overflow-auto"
          >
            <div dir="ltr" className="grid grid-cols-7 gap-1.5">
              {projection.map((d) => (
                <div
                  key={d.i}
                  title={d.boundary ? `يوم حد — ${RULE_EXPLAIN[selected.transitionRule]}` : undefined}
                  className={cn(
                    'rounded border p-1.5 text-center', SLOT_STYLE[d.slot],
                    d.boundary && 'ring-2 ring-amber-500 ring-inset',
                  )}
                >
                  <div className="num text-[8px] opacity-60">{String(d.date.getDate()).padStart(2, '0')}/{String(d.date.getMonth() + 1).padStart(2, '0')}</div>
                  <div className="text-[10px] font-bold">{d.slot === 'OFF' ? '·' : d.slot}</div>
                  <div className="num text-[8px] font-semibold">{d.hours ? <Num value={d.hours} kind="hours" dp={0} /> : '—'}</div>
                  {d.boundary && <div className="text-[7px] font-bold text-amber-700 mt-0.5">حد</div>}
                </div>
              ))}
            </div>
          </Card>
        </div>
      </div>
    </Page>
  )
}
