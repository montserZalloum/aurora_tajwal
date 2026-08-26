import { useRef, useState } from 'react'
import {
  ClipboardList, Plus, Copy, Trash2, CircleCheck, CircleAlert, Send, Users, Wallet,
  Target, Unlock, CalendarClock,
} from 'lucide-react'
import { cn, seeded, pick } from '../../lib/utils'
import { Page, Control, ControlSelect } from '../../ui/Page'
import { Card, Callout, KpiCard } from '../../ui/Card'
import { DataTable, type Col } from '../../ui/DataTable'
import { Badge } from '../../ui/Badge'
import { Button, IconButton } from '../../ui/Button'
import { Select, Input } from '../../ui/Field'
import { Num, Code } from '../../ui/Num'
import { Modal } from '../../ui/Modal'
import { SITES, JOB_TITLES, WORK_PACKAGES, siteById } from '../../data'
import type { ScreenDef } from '../../nav/screens'

/* ── page-local fake data (FR-BIL-5 — كشف المباشرات / bulk mobilization) ── */

type Readiness = { medical: boolean; safety: boolean; equipment: boolean }
type MobRow = {
  id: string
  name: string
  nationalId: string
  idPassport: string
  jobCode: string
  wage: number
  startDate: string
  readiness: Readiness
  notes: string
  permanent: boolean
}

const F_NAMES = ['محمد', 'أحمد', 'خالد', 'رامي', 'نضال', 'فادي', 'مهند', 'أنس', 'باسل', 'جمال', 'سليمان', 'عدنان', 'هيثم', 'وسيم', 'إياد']
const L_NAMES = ['أبو صعيليك', 'الخطيب', 'بني عطا', 'الزيود', 'السميرات', 'الطوالبة', 'الجبور', 'الشرايري', 'الدلابيح', 'الرواشدة', 'الفقهاء', 'النعيمي']

function makeRows(n: number): MobRow[] {
  const rnd = seeded(20260413)
  return Array.from({ length: n }, (_, i) => {
    const jt = pick(rnd, JOB_TITLES)
    return {
      id: `MOB-${i + 1}`,
      name: `${pick(rnd, F_NAMES)} ${pick(rnd, L_NAMES)}`,
      nationalId: String(9900000000 + Math.floor(rnd() * 99999999)),
      idPassport: rnd() > 0.3 ? String(20000000 + Math.floor(rnd() * 9999999)) : `P-${1000000 + Math.floor(rnd() * 899999)}`,
      jobCode: jt.code,
      wage: +(jt.costRate * 8).toFixed(3),
      startDate: `2026-04-${String(13 + (i % 5)).padStart(2, '0')}`,
      readiness: { medical: rnd() > 0.25, safety: rnd() > 0.3, equipment: rnd() > 0.35 },
      notes: rnd() < 0.15 ? 'بانتظار تسليم معدات السلامة' : '',
      permanent: rnd() < 0.12,
    }
  })
}

const INITIAL_ROWS = makeRows(14)
const TARGET_HEADCOUNT = 456
const SUPERVISORS = ['م. رامي أبو صعيليك — مشرف حشد', 'ماهر الدلابيح — مشرف حشد', 'م. هبة الرواشدة — منسقة تعبئة']

function ReadinessChip({ active, label, onClick, disabled }: { active: boolean; label: string; onClick: () => void; disabled?: boolean }) {
  return (
    <button
      onClick={onClick}
      disabled={disabled}
      className={cn(
        // DS-54 — field tablet: ≥44px touch target.
        'inline-flex items-center gap-1.5 rounded-full border px-3 py-2 text-xs font-bold transition min-h-[44px] disabled:opacity-50 disabled:cursor-not-allowed',
        active ? 'bg-emerald-100 border-emerald-300 text-emerald-700' : 'bg-slate-50 border-slate-300 text-slate-400',
      )}
    >
      {active ? <CircleCheck className="w-3.5 h-3.5" /> : <CircleAlert className="w-3.5 h-3.5" />}
      {label}
    </button>
  )
}

export default function Screen({ screen }: { screen: ScreenDef }) {
  const [siteId, setSiteId] = useState('SHD')
  const site = siteById(siteId)
  const [department, setDepartment] = useState(site.departments[0])
  const shdPackages = WORK_PACKAGES.filter((w) => w.clientId === site.client)
  const [workPackageId, setWorkPackageId] = useState(shdPackages.find((w) => w.title.includes('الشت داون'))?.id ?? shdPackages[0]?.id ?? '')
  const workPackage = shdPackages.find((w) => w.id === workPackageId) ?? shdPackages[0]
  const [sheetDate, setSheetDate] = useState('2026-04-15')
  const [supervisor, setSupervisor] = useState(SUPERVISORS[0])

  const [rows, setRows] = useState<MobRow[]>(INITIAL_ROWS)
  const nextId = useRef(INITIAL_ROWS.length + 1)
  const [locked, setLocked] = useState(false)
  const [confirmOpen, setConfirmOpen] = useState(false)
  const [flash, setFlash] = useState<React.ReactNode>(null)

  function showFlash(msg: React.ReactNode) {
    setFlash(msg)
    window.setTimeout(() => setFlash(null), 3200)
  }

  function updateRow(id: string, patch: Partial<MobRow>) {
    setRows((rs) => rs.map((r) => (r.id === id ? { ...r, ...patch } : r)))
  }
  function toggleReadiness(id: string, key: keyof Readiness) {
    setRows((rs) => rs.map((r) => (r.id === id ? { ...r, readiness: { ...r.readiness, [key]: !r.readiness[key] } } : r)))
  }
  function addRow() {
    setRows((rs) => [...rs, {
      id: `MOB-${nextId.current++}`, name: '', nationalId: '', idPassport: '',
      jobCode: JOB_TITLES[0].code, wage: +(JOB_TITLES[0].costRate * 8).toFixed(3), startDate: sheetDate,
      readiness: { medical: false, safety: false, equipment: false }, notes: '', permanent: false,
    }])
  }
  function duplicateRow(id: string) {
    setRows((rs) => {
      const idx = rs.findIndex((r) => r.id === id)
      if (idx < 0) return rs
      const copy: MobRow = { ...rs[idx], id: `MOB-${nextId.current++}`, name: `${rs[idx].name} (نسخة)` }
      return [...rs.slice(0, idx + 1), copy, ...rs.slice(idx + 1)]
    })
  }
  function removeRow(id: string) {
    setRows((rs) => rs.filter((r) => r.id !== id))
  }

  const totalPeople = rows.length
  const totalDailyCost = rows.reduce((s, r) => s + r.wage, 0)
  const fullyReady = rows.filter((r) => r.readiness.medical && r.readiness.safety && r.readiness.equipment).length
  const progressPct = Math.min(100, +((totalPeople / TARGET_HEADCOUNT) * 100).toFixed(1))

  function confirmSubmit() {
    setLocked(true)
    setConfirmOpen(false)
    showFlash(<>تم إرسال كشف المباشرة (<Num value={totalPeople} kind="int" bold /> عاملاً) للاعتماد.</>)
  }
  function reopen() {
    setLocked(false)
    showFlash('تمت إعادة فتح الكشف بموجب RC-09 — إعادة فتح كشف مقفل.')
  }

  const cols: Col<MobRow>[] = [
    {
      key: 'name', header: 'الاسم', sticky: true, width: '190px',
      render: (r) => (
        <div className="min-w-[170px]">
          <Input value={r.name} onChange={(e) => updateRow(r.id, { name: e.target.value })} disabled={locked} placeholder="اسم العامل" className="text-sm font-bold" />
          <button onClick={() => !locked && updateRow(r.id, { permanent: !r.permanent })} className="mt-1" disabled={locked}>
            <Badge tone={r.permanent ? 'blue' : 'slate'} dot>{r.permanent ? 'دائم — منقول (يُدفع لا يُفوتر)' : 'تعبئة جديدة'}</Badge>
          </button>
        </div>
      ),
    },
    {
      key: 'nationalId', header: 'الرقم الوطني', numeric: true, width: '140px',
      render: (r) => <Input numeric value={r.nationalId} onChange={(e) => updateRow(r.id, { nationalId: e.target.value })} disabled={locked} className="text-sm w-32" />,
    },
    {
      key: 'idPassport', header: 'الهوية / الجواز', numeric: true, width: '120px',
      render: (r) => <Input numeric value={r.idPassport} onChange={(e) => updateRow(r.id, { idPassport: e.target.value })} disabled={locked} className="text-sm w-28" />,
    },
    {
      key: 'job', header: 'المهنة والدرجة', width: '190px',
      render: (r) => (
        <Select
          value={r.jobCode} disabled={locked}
          onChange={(e) => {
            const nj = JOB_TITLES.find((j) => j.code === e.target.value) ?? JOB_TITLES[0]
            updateRow(r.id, { jobCode: nj.code, wage: +(nj.costRate * 8).toFixed(3) })
          }}
          className="text-sm"
        >
          {JOB_TITLES.map((j) => <option key={j.code} value={j.code}>{j.name} — {j.grade}</option>)}
        </Select>
      ),
    },
    {
      key: 'wage', header: 'الأجر اليومي', sub: 'د.أ', numeric: true, width: '110px',
      total: (rs) => <Num value={rs.reduce((s, r) => s + r.wage, 0)} kind="money" tone="total" />,
      render: (r) => (
        <Input
          type="number" step="0.001" numeric disabled={locked}
          value={r.wage} onChange={(e) => updateRow(r.id, { wage: Number(e.target.value) || 0 })}
          className="text-sm w-24"
        />
      ),
    },
    {
      key: 'startDate', header: 'تاريخ المباشرة', numeric: true, width: '130px',
      render: (r) => <Input type="date" numeric value={r.startDate} onChange={(e) => updateRow(r.id, { startDate: e.target.value })} disabled={locked} className="text-sm w-32" />,
    },
    {
      key: 'readiness', header: 'الجاهزية', width: '260px',
      render: (r) => (
        <div className="flex items-center gap-1 flex-wrap">
          <ReadinessChip active={r.readiness.medical} label="فحص طبي" onClick={() => toggleReadiness(r.id, 'medical')} disabled={locked} />
          <ReadinessChip active={r.readiness.safety} label="تدريب سلامة" onClick={() => toggleReadiness(r.id, 'safety')} disabled={locked} />
          <ReadinessChip active={r.readiness.equipment} label="معدات" onClick={() => toggleReadiness(r.id, 'equipment')} disabled={locked} />
        </div>
      ),
    },
    {
      key: 'notes', header: 'ملاحظات', width: '170px',
      render: (r) => <Input value={r.notes} onChange={(e) => updateRow(r.id, { notes: e.target.value })} disabled={locked} placeholder="—" className="text-sm" />,
    },
    {
      key: 'actions', header: 'إجراءات', align: 'center', width: '80px',
      render: (r) => (
        <div className="flex items-center justify-center gap-1">
          <IconButton touch icon={<Copy className="w-3.5 h-3.5" />} onClick={() => duplicateRow(r.id)} disabled={locked} title="تكرار الصف" />
          <IconButton touch icon={<Trash2 className="w-3.5 h-3.5 text-red-500" />} onClick={() => removeRow(r.id)} disabled={locked} title="حذف الصف" />
        </div>
      ),
    },
  ]

  return (
    <Page
      screen={screen}
      icon={<ClipboardList className="w-4 h-4" />}
      actions={
        locked
          ? <Button variant="secondary" touch icon={<Unlock className="w-4 h-4" />} onClick={reopen}>إعادة فتح الكشف (RC-09)</Button>
          : <Button variant="primary" touch icon={<Send className="w-4 h-4" />} onClick={() => setConfirmOpen(true)} disabled={rows.length === 0}>إرسال الكشف للاعتماد</Button>
      }
      toolbar={
        <>
          <Control label="الموقع" className="min-h-[44px] text-sm">
            <ControlSelect
              className="text-sm"
              value={siteId}
              onChange={(e) => {
                const ns = siteById(e.target.value)
                setSiteId(ns.id)
                setDepartment(ns.departments[0])
                const nPkgs = WORK_PACKAGES.filter((w) => w.clientId === ns.client)
                setWorkPackageId(nPkgs.find((w) => w.title.includes('الشت داون'))?.id ?? nPkgs[0]?.id ?? '')
              }}
              disabled={locked}
            >
              {SITES.map((s) => <option key={s.id} value={s.id}>{s.name}</option>)}
            </ControlSelect>
          </Control>
          <Control label="القسم" className="min-h-[44px] text-sm">
            <ControlSelect className="text-sm" value={department} onChange={(e) => setDepartment(e.target.value)} disabled={locked}>
              {site.departments.map((d) => <option key={d} value={d}>{d}</option>)}
            </ControlSelect>
          </Control>
          <Control label="حزمة العمل" className="min-h-[44px] text-sm">
            <ControlSelect className="text-sm" value={workPackageId} onChange={(e) => setWorkPackageId(e.target.value)} disabled={locked}>
              {shdPackages.map((w) => <option key={w.id} value={w.id}>{w.title} — {w.poNumber}</option>)}
            </ControlSelect>
          </Control>
          <Control label="تاريخ الكشف" className="min-h-[44px] text-sm">
            <input type="date" value={sheetDate} onChange={(e) => setSheetDate(e.target.value)} disabled={locked} className="num text-sm font-bold bg-transparent border-0 focus:ring-0 focus:outline-none" />
          </Control>
          <Control label="المشرف" className="min-h-[44px] text-sm">
            <ControlSelect className="text-sm" value={supervisor} onChange={(e) => setSupervisor(e.target.value)} disabled={locked}>
              {SUPERVISORS.map((s) => <option key={s} value={s}>{s}</option>)}
            </ControlSelect>
          </Control>
          {locked && <Badge tone="slate" dot>مقفل — أُرسل للاعتماد</Badge>}
          {flash && <Callout tone="emerald" className="py-1 px-2 mr-auto"><span className="text-[11px] font-semibold">{flash}</span></Callout>}
        </>
      }
    >
      <Callout className="shrink-0" tone="slate" title={`حشد ${site.name} — ${workPackage?.title ?? ''}`} icon={<CalendarClock className="w-3.5 h-3.5" />}>
        هذا الكشف هو الآلية التي عبّأت <Num value={TARGET_HEADCOUNT} kind="int" bold /> عاملاً لحشد الشت داون السابق («بينزلوا بيلاقوا بصمتهم جاهزة») — الحقول المطلوبة: الاسم، الرقم الوطني، الهوية/الجواز، المهنة والدرجة، الأجر اليومي، تاريخ المباشرة، الجاهزية، ملاحظات (FR-BIL-5).
      </Callout>

      <div className="shrink-0 grid grid-cols-4 gap-3">
        <KpiCard label="عدد الأشخاص في الكشف" value={<Num value={totalPeople} kind="int" bold />} icon={<Users className="w-4 h-4" />} tone="blue" context={<>من أصل <Num value={TARGET_HEADCOUNT} kind="int" /> مستهدَف لهذا الحشد</>} />
        <KpiCard label="إجمالي الأجر اليومي" value={<Num value={totalDailyCost} kind="money" bold />} icon={<Wallet className="w-4 h-4" />} tone="emerald" context="د.أ لكل يوم مباشرة" />
        <KpiCard
          label="جاهزون بالكامل"
          value={<><Num value={fullyReady} kind="int" bold /><span className="text-sm text-slate-400"> / </span><Num value={totalPeople} kind="int" tone="muted" /></>}
          icon={<CircleCheck className="w-4 h-4" />} tone="amber" context="فحص طبي + تدريب سلامة + معدات"
        />
        <KpiCard label="نسبة الإنجاز من المستهدَف" value={<Num value={progressPct} kind="num" dp={1} suffix="%" bold />} icon={<Target className="w-4 h-4" />} tone="purple" context={<><Num value={Math.max(0, TARGET_HEADCOUNT - totalPeople)} kind="int" /> عاملاً متبقٍ لبلوغ الحشد الكامل</>} />
      </div>

      <Card className="shrink-0"
        title="كشف المباشرات" icon={<ClipboardList className="w-3.5 h-3.5" />} refId="FR-BIL-5" bodyClass="p-0"
        actions={!locked && <Button variant="secondary" touch icon={<Plus className="w-4 h-4" />} onClick={addRow}>إضافة صف</Button>}
        footer={<span className="text-[10px] text-slate-500">اضغط على شارة «تعبئة جديدة» بجانب الاسم للتبديل إلى «دائم» — الدائم يُدفع من الحشد ولا يُفوتر على حزمة عمل منفصلة (§5.7.5).</span>}
      >
        <DataTable cols={cols} rows={rows} rowKey={(r) => r.id} footer countLabel="عامل" touch />
      </Card>

      <Modal
        open={confirmOpen} onClose={() => setConfirmOpen(false)} title="تأكيد إرسال كشف المباشرة" icon={<Send className="w-4 h-4" />} refId="FR-BIL-5"
        footer={<>
          <Button variant="secondary" touch onClick={() => setConfirmOpen(false)}>إلغاء</Button>
          <Button variant="primary" touch icon={<Send className="w-4 h-4" />} onClick={confirmSubmit}>تأكيد الإرسال</Button>
        </>}
      >
        <p className="text-xs text-slate-600 leading-relaxed">سيؤدي التأكيد إلى إنشاء العناصر التالية وإرسالها لاعتماد الموارد البشرية — الجميع يبقى ملفاً مؤقتاً حتى الاعتماد:</p>
        <ul className="text-sm space-y-2 bg-slate-50 border border-slate-200 rounded p-3">
          <li>• <Num value={totalPeople} kind="int" bold /> سجل موظف مؤقت جديد، مُسنَد إلى <strong>{site.name} / {department}</strong></li>
          <li>• <Num value={totalPeople} kind="int" bold /> عقد بأجر يومي، بإجمالي <Num value={totalDailyCost} kind="money" bold /> د.أ/يوم ضمن حزمة <Code>{workPackage?.poNumber}</Code></li>
          <li>• سجلات الجاهزية (فحص طبي/تدريب سلامة/معدات) لكل شخص كما أُدخلت أعلاه</li>
          <li>• <Num value={rows.length - fullyReady} kind="int" tone={rows.length - fullyReady > 0 ? 'bad' : 'good'} bold /> شخصاً بجاهزية غير مكتملة سيُنقلون لقائمة متابعة الموارد البشرية</li>
        </ul>
      </Modal>
    </Page>
  )
}
