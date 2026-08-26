import { useState } from 'react'
import { Route, RotateCcw, CheckCircle2, Info, MapPinned } from 'lucide-react'
import { Page } from '../../ui/Page'
import { Card, KpiCard, Callout } from '../../ui/Card'
import { DataTable, RowCount, type Col } from '../../ui/DataTable'
import { Num, Code } from '../../ui/Num'
import { Badge, RefTag } from '../../ui/Badge'
import { Button } from '../../ui/Button'
import { cn } from '../../lib/utils'
import { fmtDateTime } from '../../lib/format'
import { SITES, siteById, EMPLOYEES, type Site, type Tone } from '../../data'
import type { ScreenDef } from '../../nav/screens'

// ── Screen-local fake data (A-20) ────────────────────────────────────────────

function pairKey(a: string, b: string) {
  return [a, b].sort().join('|')
}

/** Symmetric minimum drive time in minutes, derived from `site.geo` — the anchors match
 *  the corpus's own field-supervisor note («Shidiya 4.5h, Attarat 2.25h drive»). Sites sharing
 *  a compound (CEM/SHD) or a city (GLD/AMCO) are deliberately short. */
const PAIR_MINUTES: [string, string, number][] = [
  ['CEM', 'JPMC', 120], ['CEM', 'GLD', 150], ['CEM', 'GAS', 200], ['CEM', 'TAD', 130], ['CEM', 'AMCO', 150], ['CEM', 'ATR', 75], ['CEM', 'SHD', 8],
  ['JPMC', 'GLD', 90], ['JPMC', 'GAS', 180], ['JPMC', 'TAD', 270], ['JPMC', 'AMCO', 90], ['JPMC', 'ATR', 110], ['JPMC', 'SHD', 120],
  ['GLD', 'GAS', 220], ['GLD', 'TAD', 210], ['GLD', 'AMCO', 20], ['GLD', 'ATR', 120], ['GLD', 'SHD', 150],
  ['GAS', 'TAD', 150], ['GAS', 'AMCO', 220], ['GAS', 'ATR', 180], ['GAS', 'SHD', 200],
  ['TAD', 'AMCO', 210], ['TAD', 'ATR', 135], ['TAD', 'SHD', 130],
  ['AMCO', 'ATR', 120], ['AMCO', 'SHD', 150],
  ['ATR', 'SHD', 75],
]
const DEFAULT_MINUTES: Record<string, number> = Object.fromEntries(PAIR_MINUTES.map(([a, b, m]) => [pairKey(a, b), m]))

function diffMinutes(a: string, b: string): number {
  return Math.round(Math.abs(new Date(a.replace(' ', 'T')).getTime() - new Date(b.replace(' ', 'T')).getTime()) / 60000)
}

type Detection = {
  id: string
  jobNo: string
  name: string
  siteA: string
  tsA: string
  siteB: string
  tsB: string
  requiredMinutes: number
  gapMinutes: number
  flagged: boolean
  status: 'قيد المراجعة' | 'أُغلق — تبديل بطاقة' | 'أُغلق — انحراف ساعة الجهاز' | 'غير مُعلَّم'
}

const RAW_DETECTIONS: { e: (typeof EMPLOYEES)[number]; siteA: string; tsA: string; siteB: string; tsB: string; status: Detection['status'] }[] = [
  { e: EMPLOYEES[18], siteA: 'CEM', tsA: '2026-08-14 14:02', siteB: 'ATR', tsB: '2026-08-14 14:41', status: 'قيد المراجعة' },
  { e: EMPLOYEES[64], siteA: 'JPMC', tsA: '2026-08-09 08:15', siteB: 'TAD', tsB: '2026-08-09 09:50', status: 'قيد المراجعة' },
  { e: EMPLOYEES[97], siteA: 'GLD', tsA: '2026-08-20 17:00', siteB: 'AMCO', tsB: '2026-08-20 17:20', status: 'غير مُعلَّم' },
  { e: EMPLOYEES[133], siteA: 'ATR', tsA: '2026-08-05 09:00', siteB: 'GAS', tsB: '2026-08-05 10:15', status: 'أُغلق — تبديل بطاقة' },
  { e: EMPLOYEES[5], siteA: 'CEM', tsA: '2026-08-22 06:00', siteB: 'SHD', tsB: '2026-08-22 06:12', status: 'غير مُعلَّم' },
  { e: EMPLOYEES[210], siteA: 'JPMC', tsA: '2026-08-11 13:30', siteB: 'GLD', tsB: '2026-08-11 14:40', status: 'أُغلق — انحراف ساعة الجهاز' },
]

/** Verdicts resolve against the *live* matrix, so editing a cell moves the table below. */
function buildDetections(minutes: Record<string, number>): Detection[] {
  return RAW_DETECTIONS.map((r, i) => {
    const required = minutes[pairKey(r.siteA, r.siteB)] ?? 0
    const gap = diffMinutes(r.tsA, r.tsB)
    return {
      id: `GEO-${i + 1}`, jobNo: r.e.jobNo, name: r.e.name,
      siteA: r.siteA, tsA: r.tsA, siteB: r.siteB, tsB: r.tsB,
      requiredMinutes: required, gapMinutes: gap, flagged: gap < required, status: r.status,
    }
  })
}

const DOT: Record<Tone, string> = {
  blue: 'bg-blue-500', emerald: 'bg-emerald-500', amber: 'bg-amber-500', purple: 'bg-purple-500',
  cyan: 'bg-cyan-500', orange: 'bg-orange-500', pink: 'bg-pink-500', red: 'bg-red-500', slate: 'bg-slate-400',
}

export default function Screen({ screen }: { screen: ScreenDef }) {
  const [minutes, setMinutes] = useState<Record<string, number>>(DEFAULT_MINUTES)
  const [selectedPair, setSelectedPair] = useState<[string, string] | null>(null)
  const [toast, setToast] = useState<string | null>(null)

  const flash = (msg: string) => { setToast(msg); window.setTimeout(() => setToast(null), 2400) }

  function getPair(a: string, b: string) { return minutes[pairKey(a, b)] ?? 0 }
  function setPair(a: string, b: string, v: number) {
    setMinutes((prev) => ({ ...prev, [pairKey(a, b)]: Math.max(0, v) }))
  }
  function resetDefaults() {
    setMinutes(DEFAULT_MINUTES)
    flash('تمت استعادة القيم الافتراضية')
  }

  const detections = buildDetections(minutes)

  /** Live nearest/farthest pair — recomputed from `minutes`, so edits move these tiles. */
  let nearest = { a: SITES[0].id, b: SITES[1].id, m: Infinity }
  let farthest = { a: SITES[0].id, b: SITES[1].id, m: -Infinity }
  for (let i = 0; i < SITES.length; i++) {
    for (let j = i + 1; j < SITES.length; j++) {
      const m = getPair(SITES[i].id, SITES[j].id)
      if (m < nearest.m) nearest = { a: SITES[i].id, b: SITES[j].id, m }
      if (m > farthest.m) farthest = { a: SITES[i].id, b: SITES[j].id, m }
    }
  }

  const cols: Col<Site>[] = [
    {
      key: 'name', header: 'الموقع', sticky: true, width: '170px',
      render: (r) => (
        <div className="flex items-center gap-1.5">
          <span className={cn('w-2 h-2 rounded-full shrink-0', DOT[r.tone])} />
          <div className="min-w-0">
            <div className="font-bold text-slate-800 truncate">{r.name}</div>
            <div className="text-[9px] text-slate-400 truncate">{r.geo}</div>
          </div>
        </div>
      ),
    },
    ...SITES.map((c): Col<Site> => ({
      key: c.id,
      header: c.id,
      align: 'center',
      width: '68px',
      render: (r) => {
        if (r.id === c.id) return <span className="text-slate-300">—</span>
        const active = selectedPair && ((selectedPair[0] === r.id && selectedPair[1] === c.id) || (selectedPair[0] === c.id && selectedPair[1] === r.id))
        return (
          <input
            type="number"
            value={getPair(r.id, c.id)}
            onChange={(e) => setPair(r.id, c.id, +e.target.value || 0)}
            className={cn(
              'num w-14 text-center text-[11px] font-bold border rounded px-1 py-0.5 bg-white',
              'focus:outline-none focus:ring-1 focus:ring-blue-500 focus:border-blue-500',
              active ? 'border-blue-400 ring-1 ring-blue-300 bg-blue-50' : 'border-slate-200',
            )}
          />
        )
      },
    })),
  ]

  const detCols: Col<Detection>[] = [
    { key: 'jobNo', header: 'الرقم الوظيفي', width: '80px', render: (d) => <Code>{d.jobNo}</Code> },
    { key: 'name', header: 'الموظف', render: (d) => d.name },
    {
      key: 'a', header: 'الموقع الأول', render: (d) => (
        <div><div className="font-bold text-slate-700">{siteById(d.siteA).name}</div><div className="num text-[9px] text-slate-400">{fmtDateTime(d.tsA)}</div></div>
      ),
    },
    {
      key: 'b', header: 'الموقع الثاني', render: (d) => (
        <div><div className="font-bold text-slate-700">{siteById(d.siteB).name}</div><div className="num text-[9px] text-slate-400">{fmtDateTime(d.tsB)}</div></div>
      ),
    },
    { key: 'gap', header: 'الفارق الفعلي', numeric: true, render: (d) => <Num value={d.gapMinutes} kind="int" suffix=" د" tone={d.flagged ? 'bad' : 'auto'} bold /> },
    { key: 'req', header: 'أدنى زمن مطلوب', numeric: true, render: (d) => <Num value={d.requiredMinutes} kind="int" suffix=" د" tone="muted" /> },
    { key: 'class', header: 'التصنيف', render: (d) => (d.flagged ? <Badge tone="red">استحالة جغرافية</Badge> : <Badge tone="slate">ضمن الحدود المعقولة</Badge>) },
    {
      key: 'status', header: 'الحالة', render: (d) => (
        <Badge tone={d.status === 'قيد المراجعة' ? 'amber' : d.status === 'غير مُعلَّم' ? 'slate' : 'emerald'}>{d.status}</Badge>
      ),
    },
  ]

  const flaggedCount = detections.filter((d) => d.flagged).length
  const pairCount = SITES.length * (SITES.length - 1) / 2

  return (
    <Page
      screen={screen}
      icon={<Route className="w-4 h-4" />}
      actions={
        <>
          {toast && <span className="text-emerald-600 text-xs font-bold flex items-center gap-1"><CheckCircle2 className="w-4 h-4" />{toast}</span>}
          <Button variant="secondary" icon={<RotateCcw className="w-3.5 h-3.5" />} onClick={resetDefaults}>استعادة القيم الافتراضية</Button>
        </>
      }
    >
      <Callout className="shrink-0" tone="blue" icon={<Info className="w-3.5 h-3.5" />} title="تغذّي فحص الاستحالة، ولا تحظر أي بصمة" right={<RefTag>FR-ATT-5</RefTag>}>
        زوج من البصمات لموظف واحد في موقعين بفارق زمني أقصر من أدنى زمن تنقّل بينهما يُرفَع كتنبيه <b>استحالة جغرافية</b> إلى طابور المراجعة —
        سجلان جنبًا إلى جنب لبشري يقرر، وليس رفضًا آليًا؛ فقد يكون تبديل بطاقة أو انحراف ساعة جهاز، وقد يكون خطأً بريئًا. المواقع بلا إحداثيات
        لا تشارك في الفحص أساسًا. هذه المصفوفة <b>بيانات لا قاعدة برمجية</b> — حالة قطرانة (موقعان متجاوران فعليًا بفارق قصير) هي بالضبط التجاوُر
        المعقول الذي يجب ألا يُعلَّم خطأً، ولهذا كل خلية هنا قابلة للتعديل يدويًا حسب واقع الجغرافيا لا افتراض عام.
      </Callout>

      <div className="shrink-0 grid grid-cols-3 md:grid-cols-6 gap-3">
        <KpiCard label="عدد المواقع" value={<Num value={SITES.length} kind="int" />} icon={<MapPinned className="w-4 h-4" />} tone="blue" context="تشارك جميعها بإحداثيات" />
        <KpiCard label="أزواج المصفوفة" value={<Num value={pairCount} kind="int" />} icon={<Route className="w-4 h-4" />} tone="slate" context="متماثلة — تعديل خلية يُحدّث نظيرتها" />
        <KpiCard
          label="أقرب زوج مواقع"
          value={<Num value={nearest.m} kind="int" suffix=" د" />}
          icon={<Route className="w-4 h-4" />} tone="emerald"
          context={`${siteById(nearest.a).name} ↔ ${siteById(nearest.b).name}`}
        />
        <KpiCard
          label="أبعد زوج مواقع"
          value={<Num value={farthest.m} kind="int" suffix=" د" />}
          icon={<Route className="w-4 h-4" />} tone="purple"
          context={`${siteById(farthest.a).name} ↔ ${siteById(farthest.b).name}`}
        />
        <KpiCard label="حالات مكتشفة هذا الشهر" value={<Num value={detections.length} kind="int" />} icon={<Info className="w-4 h-4" />} tone="amber" context="آب 2026" />
        <KpiCard label="مؤكَّدة استحالة" value={<Num value={flaggedCount} kind="int" tone="bad" />} icon={<Info className="w-4 h-4" />} tone="red" context="تحتاج قرار بشري" />
      </div>

      <Card className="shrink-0" title="مصفوفة أدنى زمن تنقّل (دقيقة)" refId="FR-ATT-5" dense footer={<span className="text-[11px] text-slate-500">القطر فارغ عمدًا (نفس الموقع) — تعديل أي خلية يُحدِّث نظيرتها المتماثلة تلقائيًا. <RowCount n={SITES.length} label="موقع" className="mr-1" /></span>}>
        <DataTable cols={cols} rows={SITES} rowKey={(s) => s.id} />
      </Card>

      <Callout className="shrink-0" tone="slate" icon={<MapPinned className="w-3.5 h-3.5" />} title="ملاحظة جغرافية — موقعان مشتركا الإحداثية">
        <b>سمنترا (CEM)</b> و<b>الشت داون (SHD)</b> يقعان على نفس المجمّع الصناعي في الرشادية — الطفيلة، فأدنى زمن تنقّل بينهما
        <Num value={getPair('CEM', 'SHD')} kind="int" suffix=" دقيقة" bold className="mx-1" /> فقط، لا أكثر من عبور بوابة. وبالمثل
        <b> المثلث الذهبي (GLD)</b> و<b>AMCO</b> كلاهما في العقبة، بفارق
        <Num value={getPair('GLD', 'AMCO')} kind="int" suffix=" دقيقة" bold className="mx-1" /> فقط. أي مصفوفة عامة تفترض «نفس الشركة = موقع بعيد»
        كانت ستُنتج إنذارات كاذبة يوميًا لهؤلاء الموظفين — وهذا بالضبط سبب كون المصفوفة بيانات مُدخَلة يدويًا لا قاعدة عامة.
      </Callout>

      <Card className="shrink-0" title="تنبيهات الاستحالة الجغرافية الناتجة" refId="FR-ATT-5 · §5.3.5" dense footer={<RowCount n={detections.length} label="حالة" />}>
        <DataTable
          cols={detCols}
          rows={detections}
          rowKey={(d) => d.id}
          onRowClick={(d) => setSelectedPair([d.siteA, d.siteB])}
          selectedKey={selectedPair ? detections.find((d) => d.siteA === selectedPair[0] && d.siteB === selectedPair[1])?.id : undefined}
          rowTone={(d) => (d.flagged ? 'danger' : 'muted')}
        />
      </Card>
    </Page>
  )
}
