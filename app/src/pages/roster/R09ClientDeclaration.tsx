import { useState } from 'react'
import {
  FileInput, RefreshCw, Link2, Unlink, AlertTriangle, CheckCircle2,
  GitCompare, FileClock, Users, Info,
} from 'lucide-react'
import { Page } from '../../ui/Page'
import { Card, Callout, KpiCard } from '../../ui/Card'
import { DataTable, type Col, RowCount } from '../../ui/DataTable'
import { Num, Code } from '../../ui/Num'
import { Badge, RefTag } from '../../ui/Badge'
import { Button } from '../../ui/Button'
import { Select, Stat } from '../../ui/Field'
import { cn, seeded, pick } from '../../lib/utils'
import { fmtDate, isoDay } from '../../lib/format'
import { SITES, PATTERNS, CYCLES, employeesByDept } from '../../data'
import type { ScreenDef } from '../../nav/screens'

/** Arabic secondary header line. `DataTable`'s own `sub` slot is `num` + `tracking-wider`,
 *  which is Latin-only per PRD §6.0(4) — Arabic sub-labels go through this instead. */
const arSub = (main: string, sub: string) => (
  <>{main}<span className="block text-[9px] text-slate-400 font-normal">{sub}</span></>
)

const SITE_ID = 'JPMC'
const DEPT = 'الصيانة المركزية'
/** النمط المُسنَد فعلياً داخلياً لكامل القسم — بصرف النظر عن الرمز الذي يعلنه العميل لكل عامل. */
const INTERNAL_PATTERN = 'PT-JPMC-A3'
const YEAR = 2026, MONTH = 8
const WINDOW_DAYS = 14

type Slot = 'D' | 'N' | 'OFF'
type ClientToken = { token: string; label: string; sequence: Slot[]; mappedPattern: string | null }

/** سلاسل الدوام كما يكتبها العميل حرفياً في ملفه («12*2»، «6*1») — §5.2.5 / FR-ROS-8. */
const CLIENT_TOKENS: ClientToken[] = [
  { token: '12*2 D', label: 'منصب 12 ساعة نهاري بطاقمين — 4 عمل / 4 راحة', sequence: ['D', 'D', 'D', 'D', 'OFF', 'OFF', 'OFF', 'OFF'], mappedPattern: 'PT-JPMC-A3' },
  { token: '12*2 N', label: 'منصب 12 ساعة ليلي بطاقمين — 4 عمل / 4 راحة', sequence: ['N', 'N', 'N', 'N', 'OFF', 'OFF', 'OFF', 'OFF'], mappedPattern: 'PT-JPMC-A2' },
  { token: '12*7', label: '12 ساعة — 7 أيام عمل مقابل 7 راحة', sequence: ['D', 'D', 'D', 'D', 'D', 'D', 'D', 'OFF', 'OFF', 'OFF', 'OFF', 'OFF', 'OFF', 'OFF'], mappedPattern: 'PT-JPMC-B1' },
  { token: '8*5', label: 'يوميات 8 ساعات — 5 عمل / يومان راحة', sequence: ['D', 'D', 'D', 'D', 'D', 'OFF', 'OFF'], mappedPattern: null },
  { token: '6*1', label: '6 أيام عمل مقابل يوم راحة واحد', sequence: ['D', 'D', 'D', 'D', 'D', 'D', 'OFF'], mappedPattern: null },
  { token: 'ON-CALL', label: 'طاقم احتياط — عند الطلب', sequence: ['OFF', 'OFF', 'D', 'OFF', 'OFF', 'OFF', 'D'], mappedPattern: null },
]

const QUARANTINED = [
  { ref: 'MAINT-041', reason: 'رقم موظف غير معروف لدى النظام' },
  { ref: 'MAINT-052', reason: 'رمز مناوبة فارغ في ملف العميل' },
  { ref: 'MAINT-058', reason: 'تكرار نفس الرقم في صفين مختلفين' },
]

const CLIENT_REP = 'م. زياد حدادين — ممثل العميل'
const FILE_NAME = 'JPMC_Maintenance_ClientRoster_Aug2026.xlsx'
const IMPORTED_AT = '2026-08-24 10:15'

function internalSlot(dateISO: string): Slot {
  const pat = PATTERNS.find((p) => p.code === INTERNAL_PATTERN)!
  const cycle = CYCLES.find((c) => c.code === pat.cycleCode)!
  const anchor = new Date(pat.from + 'T00:00:00').getTime()
  const idx = Math.round((new Date(dateISO + 'T00:00:00').getTime() - anchor) / 86400000)
  return cycle.sequence[((idx % cycle.sequence.length) + cycle.sequence.length) % cycle.sequence.length] as Slot
}

/** رمز العميل المعلن ليوم معيّن، بإزاحة طور لكل عامل وانحراف طفيف يحاكي فوضى ملف العميل الحقيقي. */
function clientSlot(token: ClientToken, dateISO: string, jobNo: string): Slot {
  const anchor = new Date('2026-01-01T00:00:00').getTime()
  const idx = Math.round((new Date(dateISO + 'T00:00:00').getTime() - anchor) / 86400000)
  const phase = Number(jobNo) % token.sequence.length
  const n = token.sequence.length
  let slot = token.sequence[((idx + phase) % n + n) % n]
  const drift = seeded(Number(jobNo) * 97 + idx)()
  if (drift < 0.09) slot = slot === 'OFF' ? 'D' : 'OFF'
  return slot
}

const SLOT_STYLE: Record<Slot, string> = {
  D: 'bg-blue-50 text-blue-700 border-blue-200',
  N: 'bg-purple-50 text-purple-700 border-purple-200',
  OFF: 'bg-slate-50 text-slate-400 border-slate-200',
}

export default function Screen({ screen }: { screen: ScreenDef }) {
  const site = SITES.find((s) => s.id === SITE_ID)!
  const rows = employeesByDept(SITE_ID, DEPT).map((e) => ({
    e, token: pick(seeded(Number(e.jobNo) * 13 + 7), CLIENT_TOKENS),
  }))

  const days = Array.from({ length: WINDOW_DAYS }, (_, i) => i + 1)
  const dates = days.map((d) => isoDay(YEAR, MONTH, d))

  const [mapping, setMapping] = useState<Record<string, string>>(
    Object.fromEntries(CLIENT_TOKENS.map((t) => [t.token, t.mappedPattern ?? ''])),
  )
  const unmappedCount = CLIENT_TOKENS.filter((t) => !mapping[t.token]).length

  const [reimporting, setReimporting] = useState(false)
  const [reimportedNote, setReimportedNote] = useState<string | null>(null)
  function reimport() {
    setReimporting(true); setReimportedNote(null)
    setTimeout(() => { setReimporting(false); setReimportedNote('تمت إعادة الاستيراد بنجاح — لا تغييرات جوهرية عن آخر نسخة') }, 700)
  }

  type DiffRow = { key: string; jobNo: string; name: string; date: string; client: Slot; internal: Slot }
  const diffRows: DiffRow[] = rows.flatMap(({ e, token }) =>
    dates.flatMap((date) => {
      const c = clientSlot(token, date, e.jobNo)
      const i = internalSlot(date)
      return c === i ? [] : [{ key: `${e.jobNo}-${date}`, jobNo: e.jobNo, name: e.name, date, client: c, internal: i }]
    }),
  )
  const totalCells = rows.length * dates.length
  const matchRate = totalCells ? +(100 - (diffRows.length / totalCells) * 100).toFixed(1) : 100

  const diffCols: Col<DiffRow>[] = [
    { key: 'name', header: arSub('الموظف', 'الرقم الوظيفي'), sticky: true, render: (r) => (
      <div><div className="font-bold text-slate-800">{r.name}</div><Code className="text-slate-400">{r.jobNo}</Code></div>
    ) },
    { key: 'date', header: 'التاريخ', render: (r) => <Code>{fmtDate(r.date)}</Code> },
    { key: 'client', header: 'إعلان العميل', render: (r) => <Badge tone={r.client === 'OFF' ? 'slate' : r.client === 'N' ? 'purple' : 'blue'}>{r.client}</Badge> },
    { key: 'internal', header: 'الإسناد الداخلي', render: (r) => <Badge tone={r.internal === 'OFF' ? 'slate' : r.internal === 'N' ? 'purple' : 'blue'}>{r.internal}</Badge> },
  ]

  return (
    <Page screen={screen} icon={<FileInput className="w-4 h-4" />}>
      <Callout className="shrink-0" tone="blue" title="خطة العميل مقابل الإسناد الداخلي — كائنان منفصلان بقصد" icon={<Info className="w-4 h-4" />} right={<RefTag>BR-24</RefTag>}>
        خطة العميل ({site.name} — قسم {DEPT}) التزام تغطية بمفردات العميل الخاصة، بينما الإسناد الداخلي عقد توظيف. الاثنان صحيحان ويُتوقَّع أن يختلفا هيكلياً — طبقة الترجمة (<RefTag className="align-middle">FR-ROS-8</RefTag>) خريطة مقصودة الفجوة وليست تسوية.
      </Callout>

      <div className="shrink-0 grid grid-cols-2 md:grid-cols-4 gap-2">
        <KpiCard label="عمال في الملف المستورد" value={<Num value={rows.length} kind="int" />} icon={<Users className="w-4 h-4" />} tone="purple" context={DEPT} />
        <KpiCard label="رموز غير مربوطة" value={<Num value={unmappedCount} kind="int" tone={unmappedCount > 0 ? 'bad' : 'good'} />} icon={<Unlink className="w-4 h-4" />} tone={unmappedCount > 0 ? 'red' : 'emerald'} />
        <KpiCard label="أيام مختلفة ضمن نافذة العرض" value={<Num value={diffRows.length} kind="int" tone={diffRows.length > 0 ? 'bad' : 'good'} />} icon={<GitCompare className="w-4 h-4" />} tone="amber" context={<span>من <Num value={totalCells} kind="int" /> خلية · <Num value={WINDOW_DAYS} kind="int" /> يوماً</span>} />
        <KpiCard label="نسبة التطابق" value={<Num value={matchRate} kind="num" dp={1} suffix="%" />} icon={<CheckCircle2 className="w-4 h-4" />} tone={matchRate > 85 ? 'emerald' : 'amber'} />
      </div>

      <Card className="shrink-0" title="معلومات الاستيراد" icon={<FileClock className="w-4 h-4" />} actions={
        <Button variant="secondary" onClick={reimport} disabled={reimporting} icon={<RefreshCw className={cn('w-3.5 h-3.5', reimporting && 'animate-spin')} />}>
          {reimporting ? 'جارٍ إعادة الاستيراد…' : 'إعادة استيراد'}
        </Button>
      }>
        <div className="grid grid-cols-2 md:grid-cols-4 gap-3">
          <Stat label="اسم الملف" value={<Code>{FILE_NAME}</Code>} />
          <Stat label="تاريخ الاستيراد" value={<Code>{IMPORTED_AT}</Code>} />
          <Stat label="بواسطة" value={CLIENT_REP} />
          <Stat label="الصفوف" value={<span><Num value={rows.length + QUARANTINED.length} kind="int" bold /> مستوردة · <Num value={rows.length} kind="int" tone="good" /> مقبولة · <Num value={QUARANTINED.length} kind="int" tone="bad" /> موقوفة</span>} />
        </div>
        {reimportedNote && <div className="mt-2 text-[11px] text-emerald-700 bg-emerald-50 border border-emerald-200 rounded px-2 py-1 inline-flex items-center gap-1"><CheckCircle2 className="w-3.5 h-3.5" />{reimportedNote}</div>}
        <div className="mt-3 border-t border-slate-100 pt-2">
          <div className="micro mb-1">صفوف موقوفة عن الاستيراد</div>
          <ul className="space-y-1">
            {QUARANTINED.map((q) => (
              <li key={q.ref} className="flex items-center gap-2 text-[11px] text-slate-600">
                <AlertTriangle className="w-3 h-3 text-amber-500 shrink-0" /><Code className="text-slate-500">{q.ref}</Code> — {q.reason}
              </li>
            ))}
          </ul>
        </div>
      </Card>

      <Card className="shrink-0" title="جدول الربط — رموز العميل ↔ الأنماط الداخلية" icon={<Link2 className="w-4 h-4" />} refId="FR-ROS-8" dense footer={<RowCount n={CLIENT_TOKENS.length} label="رمز" />}>
        <DataTable
          cols={[
            { key: 'token', header: 'رمز العميل', render: (t: ClientToken) => <div><Code className="font-bold">{t.token}</Code><div className="text-[10px] text-slate-500">{t.label}</div></div> },
            { key: 'used', header: 'عدد العمال', numeric: true, render: (t: ClientToken) => <Num value={rows.filter((r) => r.token.token === t.token).length} kind="int" /> },
            { key: 'pattern', header: 'يقابله النمط الداخلي', render: (t: ClientToken) => (
              <Select value={mapping[t.token]} onChange={(ev) => setMapping((m) => ({ ...m, [t.token]: ev.target.value }))} className="max-w-[220px]">
                <option value="">— غير مربوط —</option>
                {PATTERNS.filter((p) => p.siteId === SITE_ID).map((p) => <option key={p.code} value={p.code}>{p.code} — {p.name}</option>)}
              </Select>
            ) },
            { key: 'status', header: 'الحالة', render: (t: ClientToken) => mapping[t.token]
              ? <Badge tone="emerald" dot><Link2 className="w-2.5 h-2.5" />مربوط</Badge>
              : <Badge tone="red" dot><Unlink className="w-2.5 h-2.5" />غير مربوط</Badge> },
          ]}
          rows={CLIENT_TOKENS}
          rowKey={(t) => t.token}
        />
        <div className="px-1 pt-2 text-[10px] text-slate-400 flex items-center gap-1">
          <Info className="w-3 h-3" />النمط الداخلي المُسنَد فعلياً لكل القسم هو <Code className="mx-0.5">{INTERNAL_PATTERN}</Code> — نسخة مكرّرة عن <Code className="mx-0.5">PT-JPMC-A1</Code> عبر أداة دمج الأنماط (<RefTag>FR-ROS-9</RefTag>).
        </div>
      </Card>

      <Card className="shrink-0"
        title={<span>الشبكة المستوردة من العميل — أول <span className="num font-bold">{WINDOW_DAYS}</span> يوماً من الشهر · اليوم <span className="num font-bold">1</span> إلى اليسار</span>}
        icon={<FileInput className="w-4 h-4" />}
        refId="§6.0(3)"
        dense
        footer={<RowCount n={rows.length} label="عامل" />}
      >
        <div className="w-full overflow-auto">
          <table dir="ltr" className="border-collapse text-[11px]">
            <thead className="sticky top-0 z-20">
              <tr className="bg-slate-50 border-b border-slate-200">
                {days.map((d) => (
                  <th key={d} className="w-8 p-1 text-center font-semibold text-slate-500 text-[9px] border-b border-slate-200 bg-slate-50">
                    <Code>{d}</Code>
                  </th>
                ))}
                <th className="p-2 text-right font-semibold text-slate-600 sticky right-0 z-30 bg-slate-50 shadow-[-1px_0_0_0_#e2e8f0] whitespace-nowrap">الموظف / الرمز المعلن</th>
              </tr>
            </thead>
            <tbody>
              {rows.map(({ e, token }) => (
                <tr key={e.jobNo} className="border-b border-slate-100 hover:bg-slate-50">
                  {dates.map((date) => {
                    const c = clientSlot(token, date, e.jobNo)
                    const mismatch = c !== internalSlot(date)
                    return (
                      <td key={date} className={cn('p-0.5 text-center')}>
                        <span className={cn('inline-flex items-center justify-center w-6 h-6 rounded border font-bold num', SLOT_STYLE[c], mismatch && 'ring-2 ring-red-400')}>
                          {c === 'OFF' ? '—' : c}
                        </span>
                      </td>
                    )
                  })}
                  <td className="p-2 sticky right-0 z-10 bg-white whitespace-nowrap text-right shadow-[-1px_0_0_0_#e2e8f0]">
                    <div className="font-bold text-slate-800">{e.name} <Code className="text-slate-400 font-normal">({e.jobNo})</Code></div>
                    <Code className="text-slate-500 text-[10px]">{token.token}</Code>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
        <div className="px-1 pt-2 text-[10px] text-slate-400 flex items-center gap-2 flex-wrap">
          <span className="inline-flex items-center gap-1"><span className={cn('w-3 h-3 rounded border', SLOT_STYLE.D)} />D نهاري</span>
          <span className="inline-flex items-center gap-1"><span className={cn('w-3 h-3 rounded border', SLOT_STYLE.N)} />N ليلي</span>
          <span className="inline-flex items-center gap-1"><span className={cn('w-3 h-3 rounded border', SLOT_STYLE.OFF)} />— راحة</span>
          <span className="inline-flex items-center gap-1"><span className="w-3 h-3 rounded border-2 border-red-400" />يختلف عن الإسناد الداخلي</span>
        </div>
      </Card>

      <Card className="shrink-0" title="الفروقات بين إعلان العميل والإسناد الداخلي" icon={<GitCompare className="w-4 h-4" />} refId="BR-24" dense footer={<RowCount n={diffRows.length} label="يوم مختلف" />}>
        {diffRows.length === 0
          ? <div className="p-4 text-center text-slate-400 text-xs">لا فروقات ضمن نافذة العرض الحالية</div>
          : <DataTable cols={diffCols} rows={diffRows} rowKey={(r) => r.key} footer countLabel="يوم مختلف" />}
      </Card>
    </Page>
  )
}
