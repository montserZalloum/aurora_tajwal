import { useState } from 'react'
import {
  MapPinned, Plus, Search, Building2, Users, MapPin, History, CheckCircle2, XCircle, DoorClosed,
} from 'lucide-react'
import { Page, Control, ControlSelect, Timeline, EmptyState } from '../../ui/Page'
import { Card, Callout } from '../../ui/Card'
import { DataTable, type Col, RowCount } from '../../ui/DataTable'
import { Badge, StatusDot } from '../../ui/Badge'
import { Num, Code } from '../../ui/Num'
import { Button } from '../../ui/Button'
import { Field, Input, Toggle, Stat, ReadOnly } from '../../ui/Field'
import { Segmented } from '../../ui/Tabs'
import { Drawer, Modal } from '../../ui/Modal'
import { fmtDate } from '../../lib/format'
import { SITES, type Site } from '../../data'
import type { ScreenDef } from '../../nav/screens'

/* ── page-local fake data: departments as a dated entity ──────────────────── */

type Department = {
  key: string
  siteId: string
  name: string
  costCentre: string
  openDate: string
  closeDate: string | null
  outsideBaseContract: boolean
  priceOverride: number | null
  headcount: number
}

const OPEN_MONTHS = ['01', '03', '04', '06', '07', '09', '10', '12']

const DEPARTMENTS: Department[] = SITES.flatMap((s, si) =>
  s.departments.map((name, di) => {
    const idx = si * 7 + di
    const year = 2021 + ((si + di) % 5)
    const month = OPEN_MONTHS[idx % OPEN_MONTHS.length]
    const outside = idx % 6 === 0
    const closed = idx % 11 === 3 && di === s.departments.length - 1
    return {
      key: `${s.id}::${name}`,
      siteId: s.id,
      name,
      costCentre: `CC-${s.id}-${String(di + 1).padStart(2, '0')}`,
      openDate: `${year}-${month}-01`,
      closeDate: closed ? '2026-05-31' : null,
      outsideBaseContract: outside,
      priceOverride: outside ? +(2.8 + (idx % 6) * 0.35).toFixed(3) : null,
      headcount: Math.max(4, Math.round(s.headcount / s.departments.length) + ((idx % 5) - 2) * 4),
    }
  }),
)

/** A second dated event per department — the amendment that changed its terms. */
function historyOf(d: Department) {
  const items: { time: string; title: string; body?: React.ReactNode; tone: 'blue' | 'amber' | 'emerald' | 'slate' }[] = [
    { time: fmtDate(d.openDate), title: 'فتح القسم', body: <span>مركز التكلفة <Code>{d.costCentre}</Code></span>, tone: 'slate' },
  ]
  if (d.outsideBaseContract) {
    items.push({ time: fmtDate(d.openDate), title: 'تصنيف خارج العقد الأساسي', body: 'يُسعّر بتجاوز سعر مستقل عن قائمة العقد', tone: 'amber' })
  }
  if (d.closeDate) {
    items.push({ time: fmtDate(d.closeDate), title: 'إغلاق القسم', body: 'أُعيد توزيع القوى العاملة على أقسام أخرى', tone: 'slate' })
  } else {
    items.push({ time: 'ساري', title: 'الوضع الحالي', body: <span><Num value={d.headcount} kind="int" bold /> موظف مسجّل</span>, tone: 'emerald' })
  }
  return items
}

const PROFILE_OPTIONS = ['الكل', 'شهري ثابت', 'شفتات دوّارة', 'يوميات', 'مقطوع'] as const
type ProfileFilter = (typeof PROFILE_OPTIONS)[number]

export default function Screen({ screen }: { screen: ScreenDef }) {
  const [query, setQuery] = useState('')
  const [profile, setProfile] = useState<ProfileFilter>('الكل')
  const [selectedSiteId, setSelectedSiteId] = useState(SITES[0].id)
  const [deptStatus, setDeptStatus] = useState<'الكل' | 'مفتوحة' | 'مغلقة'>('الكل')
  const [drawerDept, setDrawerDept] = useState<Department | null>(null)
  const [overrides, setOverrides] = useState<Record<string, { outside?: boolean; price?: number }>>({})
  const [flash, setFlash] = useState<string | null>(null)
  const [newOpen, setNewOpen] = useState(false)

  const [dName, setDName] = useState('')
  const [dOpen, setDOpen] = useState('')
  const [dOutside, setDOutside] = useState(false)
  const [dPrice, setDPrice] = useState('')
  const [dHeadcount, setDHeadcount] = useState('')
  const [extraDepts, setExtraDepts] = useState<Department[]>([])

  function showFlash(msg: string) {
    setFlash(msg)
    window.setTimeout(() => setFlash(null), 2800)
  }

  const filteredSites = SITES.filter((s) => {
    const q = query.trim()
    const matchesQ = !q || s.name.includes(q) || s.nameEn.toLowerCase().includes(q.toLowerCase()) || s.geo.includes(q)
    const matchesProfile = profile === 'الكل' || s.profile === profile
    return matchesQ && matchesProfile
  })

  const selectedSite = SITES.find((s) => s.id === selectedSiteId) ?? SITES[0]
  const allDepts = [...DEPARTMENTS, ...extraDepts]
  const siteDepts = allDepts.filter((d) => d.siteId === selectedSite.id).filter((d) => {
    if (deptStatus === 'مفتوحة') return !d.closeDate
    if (deptStatus === 'مغلقة') return !!d.closeDate
    return true
  })

  function effOutside(d: Department) { return overrides[d.key]?.outside ?? d.outsideBaseContract }
  function effPrice(d: Department) { return overrides[d.key]?.price ?? d.priceOverride }

  function saveDrawer(d: Department, outside: boolean, price: string) {
    setOverrides((prev) => ({ ...prev, [d.key]: { outside, price: outside ? (Number(price) || 0) : undefined } }))
    showFlash(`تم حفظ إعدادات قسم «${d.name}»`)
    setDrawerDept(null)
  }

  function submitNewDept() {
    if (!dName || !dOpen) return
    const key = `${selectedSite.id}::${dName}::new${extraDepts.length}`
    setExtraDepts((prev) => [...prev, {
      key, siteId: selectedSite.id, name: dName,
      costCentre: `CC-${selectedSite.id}-${String(siteDepts.length + 1).padStart(2, '0')}`,
      openDate: dOpen, closeDate: null,
      outsideBaseContract: dOutside, priceOverride: dOutside ? (Number(dPrice) || 0) : null,
      headcount: Number(dHeadcount) || 0,
    }])
    setNewOpen(false)
    showFlash(`تم فتح قسم جديد «${dName}» في ${selectedSite.name} اعتباراً من ${fmtDate(dOpen)}`)
    setDName(''); setDOpen(''); setDOutside(false); setDPrice(''); setDHeadcount('')
  }

  const siteCols: Col<Site>[] = [
    {
      key: 'name', header: 'الموقع', sticky: true,
      render: (s) => (
        <div className="flex items-center gap-2 min-w-0">
          <StatusDot tone={s.tone} />
          <div className="min-w-0">
            <div className="font-bold text-slate-800 truncate">{s.name}</div>
            <div className="text-[10px] text-slate-400 num truncate">{s.nameEn} · {s.id}</div>
          </div>
        </div>
      ),
    },
    { key: 'profile', header: 'البروفايل', render: (s) => <Badge tone={s.tone}>{s.profile}</Badge> },
    { key: 'geo', header: 'الموقع الجغرافي', render: (s) => <span className="text-[11px] text-slate-600">{s.geo}</span> },
    { key: 'headcount', header: 'القوى العاملة', numeric: true, render: (s) => <Num value={s.headcount} kind="int" bold />, total: (rows) => <Num value={rows.reduce((a, r) => a + r.headcount, 0)} kind="int" tone="total" /> },
    { key: 'depts', header: 'الأقسام', numeric: true, render: (s) => <Num value={s.departments.length} kind="int" /> },
  ]

  const deptCols: Col<Department>[] = [
    {
      key: 'name', header: 'القسم', sticky: true,
      render: (d) => (
        <div>
          <div className="font-semibold text-slate-800">{d.name}</div>
          <div className="text-[10px] text-slate-400 num">{d.costCentre}</div>
        </div>
      ),
    },
    { key: 'open', header: 'فتح القسم', render: (d) => <Code>{fmtDate(d.openDate)}</Code> },
    {
      key: 'close', header: 'إغلاق القسم',
      render: (d) => d.closeDate
        ? <span className="flex items-center gap-1 text-red-600 font-semibold"><DoorClosed className="w-3 h-3" /><Code>{fmtDate(d.closeDate)}</Code></span>
        : <Badge tone="emerald" dot>مفتوح</Badge>,
    },
    {
      key: 'outside', header: 'خارج العقد الأساسي', align: 'center',
      render: (d) => effOutside(d)
        ? <Badge tone="orange" dot>نعم</Badge>
        : <span className="text-slate-300">—</span>,
    },
    {
      key: 'price', header: 'تجاوز السعر', numeric: true,
      render: (d) => effOutside(d) && effPrice(d) ? <Num value={effPrice(d)!} kind="money" tone="total" /> : <span className="text-slate-300">قائمة العقد</span>,
    },
    { key: 'hc', header: 'القوى العاملة', numeric: true, render: (d) => <Num value={d.headcount} kind="int" /> },
  ]

  const outsideCount = siteDepts.filter(effOutside).length

  return (
    <Page
      screen={screen}
      icon={<MapPinned className="w-4 h-4" />}
      actions={<Button variant="primary" icon={<Plus className="w-3.5 h-3.5" />} onClick={() => setNewOpen(true)}>قسم جديد</Button>}
      toolbar={
        <>
          <Control label="بحث">
            <Search className="w-3 h-3 text-slate-400" />
            <input value={query} onChange={(e) => setQuery(e.target.value)} placeholder="اسم الموقع، الموقع الجغرافي…" className="text-xs bg-transparent border-0 focus:ring-0 focus:outline-none w-44" />
          </Control>
          <Control label="البروفايل">
            <ControlSelect value={profile} onChange={(e) => setProfile(e.target.value as ProfileFilter)}>
              {PROFILE_OPTIONS.map((p) => <option key={p} value={p}>{p}</option>)}
            </ControlSelect>
          </Control>
          <span className="text-[10px] text-slate-400 mr-auto"><Num value={filteredSites.length} kind="int" /> / <Num value={SITES.length} kind="int" /> موقع</span>
          {flash && <Callout tone="emerald" className="py-1 px-2"><span className="text-[11px] font-semibold">{flash}</span></Callout>}
        </>
      }
    >
      <div className="flex gap-3 flex-1 min-h-0 items-start">
        <Card title="المواقع" icon={<MapPinned className="w-3.5 h-3.5" />} refId="§3.2.1" className="w-[420px] shrink-0" bodyClass="p-0">
          {filteredSites.length === 0
            ? <EmptyState title="لا توجد مواقع مطابقة" hint="جرّب تعديل البحث أو مرشّح البروفايل." />
            : <DataTable cols={siteCols} rows={filteredSites} rowKey={(s) => s.id} onRowClick={(s) => setSelectedSiteId(s.id)} selectedKey={selectedSiteId} footer countLabel="موقع" />}
        </Card>

        <div className="flex-1 min-w-0 space-y-3">
          <Card
            title={<span className="flex items-center gap-2"><StatusDot tone={selectedSite.tone} />{selectedSite.name}</span>}
            icon={<Building2 className="w-3.5 h-3.5" />}
            refId="§3.2.1"
            actions={<Badge tone={selectedSite.tone}>{selectedSite.profile}</Badge>}
          >
            <div className="grid grid-cols-5 gap-3">
              <Stat label="العميل" value={<Code>{selectedSite.client}</Code>} />
              <Stat label="الموقع الجغرافي" value={<span className="flex items-center gap-1"><MapPin className="w-3 h-3 text-slate-400" />{selectedSite.geo}</span>} />
              <Stat label="القوى العاملة" value={<Num value={selectedSite.headcount} kind="int" bold />} />
              <Stat label="عدد الأقسام" value={<Num value={siteDepts.length} kind="int" />} />
              <Stat label="خارج العقد الأساسي" value={<Num value={outsideCount} kind="int" tone={outsideCount > 0 ? 'bad' : 'plain'} />} />
            </div>
          </Card>

          <Card
            title={<span className="flex items-center gap-2">الأقسام<Badge tone="slate">كيان مؤرَّخ</Badge></span>}
            icon={<Users className="w-3.5 h-3.5" />}
            refId="§3.2.1"
            actions={
              <Segmented
                value={deptStatus} onChange={setDeptStatus}
                options={[{ value: 'الكل', label: 'الكل' }, { value: 'مفتوحة', label: 'مفتوحة' }, { value: 'مغلقة', label: 'مغلقة' }]}
              />
            }
            bodyClass="p-0"
            footer={<RowCount n={siteDepts.length} label="قسم" />}
          >
            {siteDepts.length === 0
              ? <EmptyState title="لا توجد أقسام مطابقة" />
              : <DataTable cols={deptCols} rows={siteDepts} rowKey={(d) => d.key} onRowClick={setDrawerDept} selectedKey={drawerDept?.key} />}
          </Card>

          {outsideCount > 0 && (
            <Callout tone="amber" icon={<XCircle className="w-3.5 h-3.5" />} title="أقسام مسعّرة خارج العقد الأساسي">
              <Num value={outsideCount} kind="int" bold /> من <Num value={siteDepts.length} kind="int" /> قسم في {selectedSite.name} يُسعّر بتجاوز سعر مستقل عن قائمة أسعار العقد — راجع التسعير في «قوائم الأسعار» (A-4).
            </Callout>
          )}
        </div>
      </div>

      <Drawer open={!!drawerDept} onClose={() => setDrawerDept(null)} title={drawerDept ? `قسم — ${drawerDept.name}` : ''} icon={<Building2 className="w-4 h-4" />}>
        {drawerDept && <DeptDetail key={drawerDept.key} dept={drawerDept} outside={effOutside(drawerDept)} price={effPrice(drawerDept)} onSave={saveDrawer} />}
      </Drawer>

      <Modal
        open={newOpen} onClose={() => setNewOpen(false)}
        title={`قسم جديد — ${selectedSite.name}`} icon={<Plus className="w-4 h-4" />}
        footer={<>
          <Button variant="ghost" onClick={() => setNewOpen(false)}>إلغاء</Button>
          <Button variant="primary" icon={<Plus className="w-3.5 h-3.5" />} onClick={submitNewDept} disabled={!dName || !dOpen}>حفظ القسم</Button>
        </>}
      >
        <div className="grid grid-cols-2 gap-3">
          <Field label="اسم القسم" required><Input value={dName} onChange={(e) => setDName(e.target.value)} /></Field>
          <Field label="تاريخ الفتح" required><Input type="date" numeric value={dOpen} onChange={(e) => setDOpen(e.target.value)} /></Field>
          <Field label="القوى العاملة المتوقعة"><Input type="number" numeric value={dHeadcount} onChange={(e) => setDHeadcount(e.target.value)} /></Field>
          <div className="flex items-end"><Toggle checked={dOutside} onChange={setDOutside} label="خارج العقد الأساسي" /></div>
          {dOutside && <Field label="سعر التجاوز (د.أ/ساعة)" className="col-span-2"><Input type="number" step="0.001" numeric value={dPrice} onChange={(e) => setDPrice(e.target.value)} /></Field>}
        </div>
      </Modal>
    </Page>
  )
}

function DeptDetail({
  dept, outside, price, onSave,
}: {
  dept: Department
  outside: boolean
  price: number | null
  onSave: (d: Department, outside: boolean, price: string) => void
}) {
  const [localOutside, setLocalOutside] = useState(outside)
  const [localPrice, setLocalPrice] = useState(price ? String(price) : '')
  return (
    <>
      <div className="grid grid-cols-2 gap-3">
        <ReadOnly label="مركز التكلفة" value={<Code>{dept.costCentre}</Code>} />
        <ReadOnly label="الموقع" value={dept.siteId} />
        <ReadOnly label="تاريخ الفتح" value={<Code>{fmtDate(dept.openDate)}</Code>} />
        <ReadOnly label="تاريخ الإغلاق" value={dept.closeDate ? <Code>{fmtDate(dept.closeDate)}</Code> : <Badge tone="emerald" dot>مفتوح</Badge>} />
      </div>
      <Field label="خارج العقد الأساسي">
        <Toggle checked={localOutside} onChange={setLocalOutside} label="يُسعّر بتجاوز سعر مستقل" />
      </Field>
      {localOutside && (
        <Field label="سعر التجاوز (د.أ/ساعة)" hint="يتجاوز سعر قائمة الأسعار الافتراضية لهذا القسم فقط">
          <Input type="number" step="0.001" numeric value={localPrice} onChange={(e) => setLocalPrice(e.target.value)} />
        </Field>
      )}
      <div>
        <div className="lbl mb-1 flex items-center gap-1"><History className="w-3 h-3" />السجل المؤرَّخ</div>
        <Timeline items={historyOf(dept)} />
      </div>
      <div className="flex justify-end gap-2 pt-2 border-t border-slate-100">
        <Button variant="primary" icon={<CheckCircle2 className="w-3.5 h-3.5" />} onClick={() => onSave(dept, localOutside, localPrice)}>حفظ التغييرات</Button>
      </div>
    </>
  )
}
