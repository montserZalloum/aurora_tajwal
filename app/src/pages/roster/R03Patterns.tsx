import { useMemo, useState } from 'react'
import { Grid3x3, GitMerge, Layers, CheckCircle2, Filter, Users, ScanSearch } from 'lucide-react'
import { Page, Control, ControlSelect } from '../../ui/Page'
import { Card, KpiCard } from '../../ui/Card'
import { DataTable, type Col } from '../../ui/DataTable'
import { Num, Code } from '../../ui/Num'
import { Badge } from '../../ui/Badge'
import { Button } from '../../ui/Button'
import { Checkbox, Textarea, Field } from '../../ui/Field'
import { Modal } from '../../ui/Modal'
import { cn } from '../../lib/utils'
import { fmtDate } from '../../lib/format'
import { PATTERNS, CYCLES, ASSIGNMENTS, type Pattern } from '../../data/roster'
import { SITES, siteById } from '../../data/core'
import type { ScreenDef } from '../../nav/screens'

/** Arabic secondary header line. `DataTable`'s own `sub` slot is `num` + `tracking-wider`,
 *  which is Latin-only per PRD §6.0(4) — Arabic sub-labels go through this instead. */
const arSub = (main: string, sub: string) => (
  <>{main}<span className="block text-[9px] text-slate-400 font-normal">{sub}</span></>
)

type Slot = 'D' | 'N' | 'OFF'
const SLOT_STYLE: Record<Slot, string> = {
  D: 'bg-blue-100 text-blue-700 border-blue-300',
  N: 'bg-purple-100 text-purple-700 border-purple-300',
  OFF: 'bg-slate-100 text-slate-500 border-slate-300',
}

type Row = Pattern & { merged?: boolean; mergedReason?: string; mergedAt?: string }

const cycleOf = (code: string) => CYCLES.find((c) => c.code === code)!
const sequenceEqual = (a: Pattern, b: Pattern) => JSON.stringify(cycleOf(a.cycleCode).sequence) === JSON.stringify(cycleOf(b.cycleCode).sequence)

function SeqStrip({ seq, boundaryDay }: { seq: string[]; boundaryDay?: number }) {
  return (
    <div dir="ltr" className="flex gap-0.5 flex-wrap">
      {seq.map((s, i) => (
        <span key={i} className={cn('w-4 h-4 rounded-[2px] text-[8px] font-bold flex items-center justify-center border', SLOT_STYLE[s as Slot], boundaryDay !== undefined && i === boundaryDay - 1 && 'ring-2 ring-amber-500')}>
          {s === 'OFF' ? '·' : s}
        </span>
      ))}
    </div>
  )
}

function MiniPattern({ p }: { p: Pattern }) {
  const c = cycleOf(p.cycleCode)
  return (
    <div className="border border-slate-200 rounded p-2 space-y-1.5 min-w-0">
      <div className="flex items-center justify-between gap-1">
        <span className="text-[11px] font-bold text-slate-800 truncate">{p.name}</span>
        <Code className="text-[10px] text-slate-400 shrink-0">{p.code}</Code>
      </div>
      <div className="flex items-center gap-1.5 flex-wrap text-[10px]">
        <Badge tone={siteById(p.siteId).tone}>{siteById(p.siteId).name}</Badge>
        <span className="text-slate-500">{p.department ?? 'كل الأقسام'}</span>
      </div>
      <div className="flex items-center justify-between text-[10px] text-slate-500">
        <span>الدورة <Code className="text-slate-700 font-bold">{c.code}</Code></span>
        <span>الأعضاء <Num value={p.members} kind="int" bold /></span>
      </div>
      <SeqStrip seq={c.sequence} boundaryDay={c.boundaryDay} />
    </div>
  )
}

const TODAY = '2026-08-26'
const activeAssignments = (patternCode: string) =>
  ASSIGNMENTS.filter((a) => a.patternCode === patternCode && a.from <= TODAY && (a.to === null || a.to >= TODAY))

export default function Screen({ screen }: { screen: ScreenDef }) {
  const [patterns, setPatterns] = useState<Row[]>(PATTERNS)
  const [siteFilter, setSiteFilter] = useState('ALL')
  const [originFilter, setOriginFilter] = useState<'ALL' | Pattern['origin']>('ALL')
  const [dupOnly, setDupOnly] = useState(false)
  const [selectedCode, setSelectedCode] = useState(PATTERNS[0].code)
  const [merge, setMerge] = useState<{ open: boolean; code: string | null; reason: string; error: string | null }>({ open: false, code: null, reason: '', error: null })
  const [confirm, setConfirm] = useState<string | null>(null)

  const filtered = useMemo(() => patterns.filter((p) =>
    (siteFilter === 'ALL' || p.siteId === siteFilter)
    && (originFilter === 'ALL' || p.origin === originFilter)
    && (!dupOnly || Boolean(p.duplicateOf)),
  ), [patterns, siteFilter, originFilter, dupOnly])

  const dupGroups = useMemo(() => patterns.filter((p) => p.duplicateOf), [patterns])
  const generatedCount = patterns.filter((p) => p.origin === 'مولَّد').length
  const totalMembers = patterns.reduce((s, p) => s + p.members, 0)
  const selected = patterns.find((p) => p.code === selectedCode) ?? patterns[0]
  const selectedAssigned = activeAssignments(selected.code).length

  const openMerge = (code: string) => setMerge({ open: true, code, reason: '', error: null })
  const closeMerge = () => setMerge((m) => ({ ...m, open: false }))
  const confirmMerge = () => {
    if (!merge.reason.trim()) return setMerge((m) => ({ ...m, error: 'سبب الدمج إلزامي' }))
    const dup = patterns.find((p) => p.code === merge.code)
    if (!dup || !dup.duplicateOf) return
    setPatterns((prev) => prev.map((p) => {
      if (p.code === dup.code) return { ...p, merged: true, mergedReason: merge.reason.trim(), mergedAt: '2026-08-26' }
      if (p.code === dup.duplicateOf) return { ...p, members: p.members + dup.members }
      return p
    }))
    closeMerge()
    setConfirm(`تم دمج «${dup.name}» في «${patterns.find((p) => p.code === dup.duplicateOf)?.name}»`)
    setTimeout(() => setConfirm(null), 2600)
  }

  const cols: Col<Row>[] = [
    { key: 'code', header: 'الكود', width: '100px', render: (p) => <Code className="font-bold text-blue-700">{p.code}</Code> },
    {
      key: 'name', header: 'الاسم / القسم', width: '220px',
      render: (p) => (
        <div>
          <div className="font-bold text-slate-800">{p.name}</div>
          <div className="text-[10px] text-slate-400">{p.department ?? 'كل الأقسام'}</div>
        </div>
      ),
    },
    { key: 'site', header: 'الموقع', width: '110px', render: (p) => <Badge tone={siteById(p.siteId).tone}>{siteById(p.siteId).name}</Badge> },
    {
      key: 'period', header: 'الفترة الفعّالة', width: '150px',
      render: (p) => <span className="text-[11px]"><Code>{fmtDate(p.from)}</Code> {p.to ? <>– <Code>{fmtDate(p.to)}</Code></> : <span className="text-emerald-600 font-bold">— مستمر</span>}</span>,
    },
    { key: 'origin', header: 'المنشأ', width: '80px', align: 'center', render: (p) => <Badge tone={p.origin === 'مولَّد' ? 'blue' : 'purple'}>{p.origin}</Badge> },
    { key: 'cycle', header: 'الدورة', width: '90px', render: (p) => <Code className="font-bold">{p.cycleCode}</Code> },
    { key: 'members', header: arSub('الأعضاء', 'موظف'), numeric: true, width: '80px', render: (p) => <Num value={p.members} kind="int" bold />, total: (rows) => <Num value={rows.reduce((s, r) => s + r.members, 0)} kind="int" tone="total" /> },
    {
      key: 'status', header: 'الحالة', width: '130px',
      render: (p) => p.merged
        ? <Badge tone="slate">مدموج في <Code>{p.duplicateOf}</Code></Badge>
        : p.duplicateOf ? <Badge tone="amber" dot>تكرار — <Code>{p.duplicateOf}</Code></Badge> : <Badge tone="emerald">أصلي</Badge>,
    },
  ]

  return (
    <Page
      screen={screen}
      icon={<Grid3x3 className="w-4 h-4" />}
      actions={confirm ? <span className="text-emerald-600 text-[11px] font-bold flex items-center gap-1"><CheckCircle2 className="w-3.5 h-3.5" />{confirm}</span> : undefined}
      toolbar={
        <>
          <Control label="الموقع/القسم">
            <ControlSelect value={siteFilter} onChange={(e) => setSiteFilter(e.target.value)}>
              <option value="ALL">كل المواقع</option>
              {SITES.map((s) => <option key={s.id} value={s.id}>{s.name}</option>)}
            </ControlSelect>
          </Control>
          <Control label="المنشأ">
            <ControlSelect value={originFilter} onChange={(e) => setOriginFilter(e.target.value as typeof originFilter)}>
              <option value="ALL">الكل</option>
              <option value="مولَّد">مولَّد</option>
              <option value="مؤلَّف">مؤلَّف</option>
            </ControlSelect>
          </Control>
          <Control>
            <Checkbox label="تكرارات فقط" checked={dupOnly} onChange={(e) => setDupOnly(e.target.checked)} />
          </Control>
          <span className="text-[10px] text-slate-400 flex items-center gap-1 mr-auto"><Filter className="w-3 h-3" /><Num value={filtered.length} kind="int" bold /> من <Num value={patterns.length} kind="int" /> نمط</span>
        </>
      }
    >
      <div className="grid grid-cols-4 gap-3 shrink-0">
        <KpiCard label="عدد الأنماط" value={<Num value={patterns.length} kind="int" />} icon={<Grid3x3 className="w-4 h-4" />} tone="blue" context={<span><Num value={generatedCount} kind="int" /> مولَّد · <Num value={patterns.length - generatedCount} kind="int" /> مؤلَّف</span>} />
        <KpiCard label="إجمالي الأعضاء المُصرَّح بهم" value={<Num value={totalMembers} kind="int" />} icon={<Users className="w-4 h-4" />} tone="emerald" context="عبر كل الأنماط النشطة" />
        <KpiCard label="أزواج تكرار مكتشَفة" value={<Num value={dupGroups.length} kind="int" tone={dupGroups.length ? 'bad' : 'good'} />} icon={<Layers className="w-4 h-4" />} tone={dupGroups.length ? 'amber' : 'slate'} context="FR-ROS-9" />
        <KpiCard label="مدموج فعلياً" value={<Num value={patterns.filter((p) => p.merged).length} kind="int" />} icon={<GitMerge className="w-4 h-4" />} tone="purple" context="بعد المراجعة والتوثيق" />
      </div>

      <Card title="سجل الأنماط" icon={<Grid3x3 className="w-3.5 h-3.5" />} refId="FR-ROS-3c" dense bodyClass="flex-1 min-h-0 overflow-auto" className="min-h-[280px] flex-1">
        <DataTable cols={cols} rows={filtered} rowKey={(p) => p.code} onRowClick={(p) => setSelectedCode(p.code)} selectedKey={selectedCode} footer countLabel="نمط" />
      </Card>

      <Card title={`تفاصيل النمط المحدد — ${selected.name}`} icon={<ScanSearch className="w-3.5 h-3.5" />} refId="FR-ROS-3c" className="shrink-0">
        <div className="grid grid-cols-[1fr_auto] gap-3 items-center">
          <div className="space-y-1.5">
            <div className="flex items-center gap-2 flex-wrap text-[11px]">
              <Badge tone={siteById(selected.siteId).tone}>{siteById(selected.siteId).name}</Badge>
              <span className="text-slate-500">{selected.department ?? 'كل الأقسام'}</span>
              <span className="text-slate-400">— الدورة <Code className="text-slate-700 font-bold">{selected.cycleCode}</Code></span>
            </div>
            <SeqStrip seq={cycleOf(selected.cycleCode).sequence} boundaryDay={cycleOf(selected.cycleCode).boundaryDay} />
          </div>
          <div className="text-left shrink-0">
            <div className="micro">إسنادات نشطة ضمن عيّنة البيانات</div>
            <div className="flex items-center gap-1.5">
              <Num value={selectedAssigned} kind="int" bold tone={selectedAssigned > 0 ? 'good' : 'muted'} />
              <span className="text-[10px] text-slate-400">من أصل <Num value={selected.members} kind="int" className="mx-0.5" /> عضواً مُصرَّحاً</span>
            </div>
          </div>
        </div>
        <p className="text-[10px] text-slate-500 mt-1.5">العيّنة تغطي أول 60 موظفاً فقط في بيانات العرض؛ عدد الإسنادات الفعلي الكامل يظهر في R-5 (الجدول الزمني للإسناد).</p>
      </Card>

      <Card
        title="كاشف التكرار — أنماط تتحلّل إلى نفس تسلسل الأيام"
        icon={<Layers className="w-3.5 h-3.5" />}
        refId="FR-ROS-9"
        className="shrink-0"
        footer={<span className="text-[10px] text-slate-500">محسوب عن <span className="num font-bold text-slate-700">{dupGroups.length}</span> زوج تكرار</span>}
      >
        {dupGroups.length === 0 && <p className="text-[11px] text-slate-400">لا توجد أنماط متكررة ضمن البيانات الحالية.</p>}
        <div className="space-y-3">
          {dupGroups.map((dup) => {
            const master = patterns.find((p) => p.code === dup.duplicateOf)
            if (!master) return null
            const identical = sequenceEqual(dup, master)
            return (
              <div key={dup.code} className="border border-amber-200 bg-amber-50/40 rounded p-2.5 space-y-2">
                <div className="flex items-center justify-between gap-2">
                  <span className={cn('text-[10px] font-bold rounded px-1.5 py-0.5 border', identical ? 'bg-red-50 text-red-700 border-red-300' : 'bg-slate-50 text-slate-500 border-slate-300')}>
                    {identical ? 'متطابقتان خلية بخلية' : 'تسلسلان مختلفان'}
                  </span>
                  {dup.merged ? (
                    <Badge tone="slate">دُمج بتاريخ <Code>{fmtDate(dup.mergedAt!)}</Code> — «{dup.mergedReason}»</Badge>
                  ) : (
                    <Button variant="danger" icon={<GitMerge className="w-3.5 h-3.5" />} onClick={() => openMerge(dup.code)}>دمج في <Code>{master.code}</Code></Button>
                  )}
                </div>
                <div className="grid grid-cols-2 gap-2">
                  <MiniPattern p={dup} />
                  <MiniPattern p={master} />
                </div>
              </div>
            )
          })}
        </div>
      </Card>

      <Modal
        open={merge.open}
        onClose={closeMerge}
        title="دمج نمط مكرر"
        icon={<GitMerge className="w-4 h-4" />}
        refId="FR-ROS-9"
        footer={<><Button variant="ghost" onClick={closeMerge}>إلغاء</Button><Button variant="danger" onClick={confirmMerge}>تأكيد الدمج</Button></>}
      >
        <p className="text-[11px] text-slate-600">
          سيُنقل أعضاء «{patterns.find((p) => p.code === merge.code)?.name}» إلى النمط الأصلي، ويصبح هذا النمط سجلاً تاريخياً مدموجاً. هذا الإجراء يحتاج سبباً موثَّقاً.
        </p>
        <Field label="سبب الدمج" required error={merge.error ?? undefined}>
          <Textarea value={merge.reason} onChange={(e) => setMerge((m) => ({ ...m, reason: e.target.value, error: null }))} placeholder="مثال: تأكدنا من تطابق التسلسل خلية بخلية مع PT-JPMC-A1 بعد مراجعة السجلات" />
        </Field>
      </Modal>
    </Page>
  )
}
