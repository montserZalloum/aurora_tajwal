import { useEffect, useMemo, useRef, useState } from 'react'
import { Fingerprint, Clock3, ArrowLeftRight, HelpCircle, Wrench, History as HistoryIcon, CheckCircle2 } from 'lucide-react'
import { Page, Control, Timeline } from '../../ui/Page'
import { Card, Callout, KpiCard } from '../../ui/Card'
import { DataTable, type Col } from '../../ui/DataTable'
import { Badge } from '../../ui/Badge'
import { Num, Code } from '../../ui/Num'
import { Button } from '../../ui/Button'
import { Field, Input, Select } from '../../ui/Field'
import { cn } from '../../lib/utils'
import {
  EMPLOYEES, FEATURED, employeeByJobNo, buildPunches, REASON_CODES, USERS,
  type Punch,
} from '../../data'
import type { ScreenDef } from '../../nav/screens'

/* ── page-local helpers ─────────────────────────────────────────────────── */

const PERSON_POOL = EMPLOYEES.filter((e) => !e.fingerprintExempt)
const CURRENT_USER = USERS.find((u) => u.role === 'محاسب رواتب')?.name ?? 'أحمد الرياحي'

const STATE_TONE: Record<Punch['state'], 'emerald' | 'red' | 'amber' | 'blue'> = {
  'مقترن': 'emerald', 'يتيم': 'red', 'مكرّر': 'amber', 'مُصلح': 'blue',
}
const STATE_DOT: Record<Punch['state'], string> = {
  'مقترن': 'bg-emerald-500', 'يتيم': 'bg-red-500', 'مكرّر': 'bg-amber-500', 'مُصلح': 'bg-blue-500',
}
const DIR_TONE: Record<Punch['direction'], 'cyan' | 'slate'> = { 'دخول': 'cyan', 'خروج': 'slate', 'غير محدد': 'slate' }

const timeOf = (ts: string) => ts.slice(11)
const hoursBetween = (a: string, b: string) =>
  (new Date(b.replace(' ', 'T')).getTime() - new Date(a.replace(' ', 'T')).getTime()) / 3_600_000
const minutesOfDay = (ts: string) => {
  const [h, m] = ts.slice(11, 16).split(':').map(Number)
  return h * 60 + m
}

type PairVerdict = 'مقترن' | 'مُصلح' | 'مرفوض' | 'مستبعد' | 'معلّق'
type Pair = { id: string; inP?: Punch; outP?: Punch; verdict: PairVerdict; reason: React.ReactNode; ruleRef: string; spanHours?: number }

/** FR-ATT-3 — deterministic re-derivation of the pairing decision from each punch's own state. */
function buildPairs(punches: Punch[]): Pair[] {
  const out: Pair[] = []
  for (let i = 0; i < punches.length; i += 2) {
    const a = punches[i]
    const b = punches[i + 1]
    if (!b) {
      out.push({
        id: a.id, inP: a, verdict: 'معلّق', ruleRef: 'FR-ATT-3',
        reason: <>دخول بلا خروج مقابل حتى نهاية اليوم — لا يزال بانتظار بصمة تالية ضمن نافذة <Num kind="hours" value={20} bold /> ساعة.</>,
      })
      continue
    }
    if (a.state === 'مكرّر' || b.state === 'مكرّر') {
      out.push({
        id: `${a.id}-${b.id}`, inP: a, outP: b, verdict: 'مستبعد', ruleRef: 'FR-ATT-3',
        reason: <>بصمة بنفس الحالة تكررت ضمن نافذة <Num kind="int" value={3} bold /> دقائق — استُبعدت قبل محاولة الاقتران.</>,
      })
      continue
    }
    if (a.state === 'يتيم' || b.state === 'يتيم') {
      out.push({
        id: `${a.id}-${b.id}`, inP: a, outP: b, verdict: 'مرفوض', ruleRef: 'FR-ATT-3 · Q-ORPHAN',
        reason: 'لا يوجد طرف مقابل موثوق ضمن نافذة المطابقة — أُحيلت لطابور المراجعة بدل الإسقاط.',
      })
      continue
    }
    const span = hoursBetween(a.ts, b.ts)
    const repaired = a.state === 'مُصلح' || b.state === 'مُصلح'
    out.push({
      id: `${a.id}-${b.id}`, inP: a, outP: b,
      verdict: repaired ? 'مُصلح' : span > 20 ? 'مرفوض' : 'مقترن',
      ruleRef: repaired ? 'FR-ATT-3 · إصلاح آلي' : span > 20 ? 'Q-SPAN20' : 'FR-ATT-3 · اقتران مدرك للروستر',
      reason: repaired
        ? <>أُصلحت آلياً وفق قاعدة «أقدم دخول معلّق ضمن <Num kind="hours" value={20} bold /> ساعة» ثم أُقرنت.</>
        : span > 20
          ? <>الامتداد بين الدخول والخروج يتجاوز <Num kind="hours" value={20} bold /> ساعة — يُرفض الاقتران التلقائي ويُحال لطابور الامتداد.</>
          : 'مطابقة تلقائية — تسلسل دخول/خروج صحيح وضمن نافذة المطابقة المعتمدة.',
      spanHours: +span.toFixed(2),
    })
  }
  return out
}

type ManualPair = { id: string; inId: string; outId: string; reasonCode: string; at: string }

export default function Screen({ screen }: { screen: ScreenDef }) {
  const [jobNo, setJobNo] = useState(FEATURED.jobNo)
  const [personQuery, setPersonQuery] = useState('')
  const [date, setDate] = useState('2026-08-18')
  const [openTrace, setOpenTrace] = useState<string | null>(null)
  const [manualIn, setManualIn] = useState('')
  const [manualOut, setManualOut] = useState('')
  const REASON_OPTS = REASON_CODES.filter((r) => r.applies === 'تعديل دوام')
  const [manualReason, setManualReason] = useState(REASON_OPTS[0]?.code ?? '')
  const [manualPairs, setManualPairs] = useState<ManualPair[]>([])
  /** Monotonic — ids stay unique and deterministic (no Date.now() anywhere). */
  const manualSeq = useRef(0)
  const [flash, setFlash] = useState<string | null>(null)

  useEffect(() => {
    if (!flash) return
    const t = setTimeout(() => setFlash(null), 2600)
    return () => clearTimeout(t)
  }, [flash])

  const person = employeeByJobNo(jobNo) ?? FEATURED
  const personMatches = useMemo(() => {
    const q = personQuery.trim()
    if (!q) return PERSON_POOL
    return PERSON_POOL.filter((e) => e.name.includes(q) || e.jobNo.includes(q))
  }, [personQuery])

  const punches = useMemo(() => buildPunches(jobNo, date), [jobNo, date])
  const pairs = useMemo(() => buildPairs(punches), [punches])

  const counts = useMemo(() => ({
    total: punches.length,
    paired: punches.filter((p) => p.state === 'مقترن').length,
    orphan: punches.filter((p) => p.state === 'يتيم').length,
    dup: punches.filter((p) => p.state === 'مكرّر').length,
    repaired: punches.filter((p) => p.state === 'مُصلح').length,
  }), [punches])

  const daySpan = punches.length >= 2 ? hoursBetween(punches[0].ts, punches[punches.length - 1].ts) : 0

  const repairAudit = punches
    .filter((p) => p.repairedBy)
    .map((p) => ({
      time: timeOf(p.ts),
      title: 'إصلاح بصمة تلقائي',
      actor: p.repairedBy,
      body: `بصمة ${p.direction} على ${p.device} — أُعيدت حالتها إلى «مُصلح» ضمن محرك التنظيف (FR-ATT-3).`,
      tone: 'blue' as const,
    }))
  const manualAudit = manualPairs.map((mp) => {
    const inP = punches.find((p) => p.id === mp.inId)
    const outP = punches.find((p) => p.id === mp.outId)
    const reason = REASON_CODES.find((r) => r.code === mp.reasonCode)
    return {
      time: mp.at.slice(11),
      title: 'اقتران يدوي',
      actor: CURRENT_USER,
      body: `${inP ? timeOf(inP.ts) : '—'} ← ${outP ? timeOf(outP.ts) : '—'} — السبب: ${reason?.label ?? mp.reasonCode}`,
      tone: 'amber' as const,
    }
  })
  const auditItems = [...manualAudit, ...repairAudit]

  const inCandidates = punches.filter((p) => p.direction === 'دخول')
  const outCandidates = punches.filter((p) => p.direction === 'خروج')

  const punchCols: Col<Punch>[] = [
    { key: 'device', header: 'الجهاز', render: (p) => <Code>{p.device}</Code> },
    { key: 'time', header: 'الوقت (بالثانية)', numeric: true, render: (p) => <Code className="font-bold">{timeOf(p.ts)}</Code> },
    { key: 'dir', header: 'الاتجاه', render: (p) => <Badge tone={DIR_TONE[p.direction]}>{p.direction}</Badge> },
    { key: 'badge', header: 'البطاقة', render: (p) => <Code>{p.badge}</Code> },
    { key: 'state', header: 'الحالة', render: (p) => <Badge tone={STATE_TONE[p.state]} dot>{p.state}</Badge> },
    { key: 'repair', header: 'أُصلحت بواسطة', render: (p) => p.repairedBy ? <span className="text-[11px] text-blue-700 font-semibold">{p.repairedBy}</span> : <span className="text-slate-300">—</span> },
  ]

  function submitManualPair() {
    if (!manualIn || !manualOut) { setFlash('اختر بصمة دخول وبصمة خروج أولاً'); return }
    const now = date + ' ' + timeOf(punches[0]?.ts ?? '2026-01-01 00:00:00')
    manualSeq.current += 1
    const id = `MP-${manualSeq.current}`
    setManualPairs((prev) => [...prev, { id, inId: manualIn, outId: manualOut, reasonCode: manualReason, at: now }])
    setFlash('تم تسجيل الاقتران اليدوي وإضافته لسجل التدقيق')
    setManualIn(''); setManualOut('')
  }

  return (
    <Page
      screen={screen}
      icon={<Fingerprint className="w-4 h-4" />}
      toolbar={
        <>
          <Control label="بحث">
            <Input value={personQuery} onChange={(e) => setPersonQuery(e.target.value)} placeholder="اسم أو رقم وظيفي…" className="w-40 !border-0 !p-0 focus:!ring-0 bg-transparent" />
          </Control>
          <Control label="الموظف">
            <select
              value={jobNo}
              onChange={(e) => setJobNo(e.target.value)}
              className="text-xs font-bold bg-transparent border-0 focus:ring-0 focus:outline-none text-slate-800 p-0 cursor-pointer max-w-[220px]"
            >
              {(personMatches.some((e) => e.jobNo === jobNo) ? personMatches : [person, ...personMatches]).map((e) => (
                <option key={e.jobNo} value={e.jobNo}>{e.jobNo} — {e.name}</option>
              ))}
            </select>
          </Control>
          <Control label="التاريخ">
            <Input type="date" value={date} onChange={(e) => setDate(e.target.value)} className="!border-0 !p-0 focus:!ring-0 bg-transparent num font-bold" />
          </Control>
          <span className="text-[11px] text-slate-500">
            {person.siteId} · {person.department} · {person.jobTitle}
          </span>
          {flash && <Badge tone="emerald" dot className="mr-auto animate-fadeIn"><CheckCircle2 className="w-3 h-3" />{flash}</Badge>}
        </>
      }
    >
      <div className="shrink-0 grid grid-cols-3 lg:grid-cols-6 gap-2">
        <KpiCard label="إجمالي البصمات" value={<Num kind="int" value={counts.total} />} tone="slate" icon={<Fingerprint className="w-4 h-4" />} />
        <KpiCard label="مقترنة" value={<Num kind="int" value={counts.paired} tone="good" />} tone="emerald" />
        <KpiCard label="يتيمة" value={<Num kind="int" value={counts.orphan} tone={counts.orphan ? 'bad' : 'plain'} />} tone="red" />
        <KpiCard label="مكرّرة" value={<Num kind="int" value={counts.dup} />} tone="amber" />
        <KpiCard label="مُصلحة" value={<Num kind="int" value={counts.repaired} />} tone="blue" />
        <KpiCard label="امتداد اليوم" value={<Num kind="hours" value={daySpan} />} tone="purple" context="أول دخول ← آخر خروج" />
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
          {punches.map((p) => {
            const pct = (minutesOfDay(p.ts) / 1440) * 100
            return (
              <button
                key={p.id}
                title={`${p.direction} ${timeOf(p.ts)} — ${p.state}`}
                style={{ left: `${pct}%` }}
                className="absolute top-1/2 -translate-y-1/2 -translate-x-1/2 flex flex-col items-center gap-0.5 group"
              >
                <span className={cn('block w-2.5 h-2.5 rounded-full border-2 border-white shadow', STATE_DOT[p.state])} />
                <span className="opacity-0 group-hover:opacity-100 transition text-[9px] num bg-slate-800 text-white rounded px-1 py-0.5 whitespace-nowrap absolute top-4">
                  {timeOf(p.ts)} · {p.direction}
                </span>
              </button>
            )
          })}
        </div>
        <div className="flex items-center gap-3 mt-6 text-[10px] text-slate-500">
          {(Object.keys(STATE_DOT) as Punch['state'][]).map((s) => (
            <span key={s} className="flex items-center gap-1"><span className={cn('w-2 h-2 rounded-full', STATE_DOT[s])} />{s}</span>
          ))}
        </div>
      </Card>

      <Card className="shrink-0" title="البصمات الخام" icon={<Fingerprint className="w-4 h-4" />} refId="FR-ATT-1/2" dense>
        <DataTable cols={punchCols} rows={punches} rowKey={(p) => p.id} rowTone={(p) => p.state === 'يتيم' ? 'danger' : p.state === 'مكرّر' ? 'warn' : p.state === 'مُصلح' ? 'info' : undefined} footer countLabel="بصمة" />
      </Card>

      <Card className="shrink-0" title="قرارات الاقتران" icon={<ArrowLeftRight className="w-4 h-4" />} refId="FR-ATT-3">
        <div className="space-y-2">
          {pairs.map((pr) => (
            <div key={pr.id} className={cn('border rounded p-2', pr.verdict === 'مرفوض' ? 'border-red-200 bg-red-50/40' : pr.verdict === 'مُصلح' ? 'border-blue-200 bg-blue-50/30' : pr.verdict === 'معلّق' ? 'border-slate-200 bg-slate-50' : pr.verdict === 'مستبعد' ? 'border-amber-200 bg-amber-50/30' : 'border-emerald-200 bg-emerald-50/30')}>
              <div className="flex items-center gap-3 flex-wrap">
                <span className="text-[11px] font-semibold text-slate-700">
                  دخول <Code className="font-bold">{pr.inP ? timeOf(pr.inP.ts) : '—'}</Code>
                  <ArrowLeftRight className="w-3 h-3 inline mx-1 text-slate-400" />
                  خروج <Code className="font-bold">{pr.outP ? timeOf(pr.outP.ts) : '—'}</Code>
                </span>
                {pr.spanHours !== undefined && <span className="text-[10px] text-slate-500">المدة <Num kind="hours" value={pr.spanHours} bold /></span>}
                <Badge tone={pr.verdict === 'مقترن' ? 'emerald' : pr.verdict === 'مُصلح' ? 'blue' : pr.verdict === 'معلّق' ? 'slate' : pr.verdict === 'مستبعد' ? 'amber' : 'red'}>{pr.verdict}</Badge>
                <button onClick={() => setOpenTrace((o) => o === pr.id ? null : pr.id)} className="mr-auto flex items-center gap-1 text-[10px] text-slate-400 hover:text-blue-600 transition">
                  <HelpCircle className="w-3.5 h-3.5" /> لماذا هذا الاقتران؟
                </button>
              </div>
              {openTrace === pr.id && (
                <div className="mt-2 bg-white border border-slate-200 rounded p-2 flex items-start gap-2 text-[11px]">
                  <span className="text-[9px] font-bold rounded px-1.5 py-0.5 shrink-0 mt-0.5 border bg-slate-50 text-slate-600 border-slate-200">{pr.ruleRef}</span>
                  <span className="text-slate-700 leading-relaxed">{pr.reason}</span>
                </div>
              )}
            </div>
          ))}
          {manualPairs.map((mp) => {
            const inP = punches.find((p) => p.id === mp.inId)
            const outP = punches.find((p) => p.id === mp.outId)
            const reason = REASON_CODES.find((r) => r.code === mp.reasonCode)
            return (
              <div key={mp.id} className="border border-blue-300 bg-blue-50/40 rounded p-2">
                <div className="flex items-center gap-3 flex-wrap">
                  <span className="text-[11px] font-semibold text-slate-700">
                    دخول <Code className="font-bold">{inP ? timeOf(inP.ts) : '—'}</Code>
                    <ArrowLeftRight className="w-3 h-3 inline mx-1 text-slate-400" />
                    خروج <Code className="font-bold">{outP ? timeOf(outP.ts) : '—'}</Code>
                  </span>
                  <Badge tone="blue">يدوي</Badge>
                  <span className="text-[10px] text-slate-500 mr-auto">السبب: {reason?.label}</span>
                </div>
              </div>
            )
          })}
        </div>
      </Card>

      <Card className="shrink-0" title="اقتران يدوي" icon={<Wrench className="w-4 h-4" />} refId="FR-ATT-3">
        <div className="flex flex-wrap items-end gap-2">
          <Field label="بصمة الدخول" className="w-48">
            <Select value={manualIn} onChange={(e) => setManualIn(e.target.value)}>
              <option value="">اختر…</option>
              {inCandidates.map((p) => <option key={p.id} value={p.id}>{timeOf(p.ts)} — {p.device} ({p.state})</option>)}
            </Select>
          </Field>
          <Field label="بصمة الخروج" className="w-48">
            <Select value={manualOut} onChange={(e) => setManualOut(e.target.value)}>
              <option value="">اختر…</option>
              {outCandidates.map((p) => <option key={p.id} value={p.id}>{timeOf(p.ts)} — {p.device} ({p.state})</option>)}
            </Select>
          </Field>
          <Field label="سبب التعديل" className="w-56">
            <Select value={manualReason} onChange={(e) => setManualReason(e.target.value)}>
              {REASON_OPTS.map((r) => <option key={r.code} value={r.code}>{r.code} — {r.label}</option>)}
            </Select>
          </Field>
          <Button variant="primary" onClick={submitManualPair}>تنفيذ الاقتران اليدوي</Button>
        </div>
        <Callout tone="slate" className="mt-2">
          الاقتران اليدوي يُسجَّل بواسطة <strong>{CURRENT_USER}</strong> مع سبب إلزامي، ويظهر فوراً في قرارات الاقتران وسجل التدقيق أدناه — لا تصحيح صامت (FR-ATT-3).
        </Callout>
      </Card>

      <Card className="shrink-0" title="سجل الإصلاحات والتدقيق" icon={<HistoryIcon className="w-4 h-4" />} refId="FR-ATT-12">
        {auditItems.length === 0
          ? <p className="text-[11px] text-slate-400 py-4 text-center">لا إصلاحات ولا اقترانات يدوية مسجّلة على بصمات هذا اليوم.</p>
          : <Timeline items={auditItems} />}
      </Card>
    </Page>
  )
}
