import { useState } from 'react'
import { Fingerprint, AlertTriangle, UserPlus, ShieldAlert, CheckCircle2, Link2 } from 'lucide-react'
import { Page, Control, ControlSelect } from '../../ui/Page'
import { Card, Callout, KpiCard } from '../../ui/Card'
import { DataTable } from '../../ui/DataTable'
import { Num, Code } from '../../ui/Num'
import { Badge, RefTag } from '../../ui/Badge'
import { Button, IconButton } from '../../ui/Button'
import { Stat } from '../../ui/Field'
import { Modal } from '../../ui/Modal'
import { Segmented } from '../../ui/Tabs'
import type { ScreenDef } from '../../nav/screens'
import { EMPLOYEES, UNRESOLVED_BADGES, employeeByJobNo, employeesBySite } from '../../data/employees'
import { SITES, siteById } from '../../data/core'
import { DEVICES } from '../../data/attendance'
import { cn } from '../../lib/utils'
import { fmtDate } from '../../lib/format'

type UnresolvedBadge = (typeof UNRESOLVED_BADGES)[number]

type BadgeRow = {
  key: string
  badge: string
  device: string
  siteId: string
  jobNo: string
  name: string
  jobTitle: string
  department: string
  from: string
  to: string | null
  deviceKnown: boolean
  conflict: boolean
}

/** Join EMPLOYEES.badges[] × DEVICES — the identity chain resolve() walks per punch (PRD §3.5). */
function buildBadgeRows(): BadgeRow[] {
  const rows: BadgeRow[] = []
  for (const e of EMPLOYEES) {
    e.badges.forEach((b, i) => {
      rows.push({
        key: `${e.jobNo}-${i}`,
        badge: b.badge,
        device: b.device,
        siteId: b.device.split('-DEV-')[0],
        jobNo: e.jobNo,
        name: e.name,
        jobTitle: e.jobTitle,
        department: e.department,
        from: b.from,
        to: b.to,
        deviceKnown: DEVICES.some((d) => d.serial === b.device),
        conflict: false,
      })
    })
  }
  return rows
}

const BASE_ROWS = buildBadgeRows()

/** Screen-local demonstration of §3.5's `ambiguous_badge` case — a badge two people
 *  resolve to with overlapping validity — is how attendance gets mis-attributed. */
const CEM_STAFF = employeesBySite('CEM')
const CONFLICT_BADGE = '3050'
const CONFLICT_DEVICE = 'CEM-DEV-01'
const CONFLICT_ROWS: BadgeRow[] = [
  {
    key: 'conflict-a', badge: CONFLICT_BADGE, device: CONFLICT_DEVICE, siteId: 'CEM',
    jobNo: CEM_STAFF[2].jobNo, name: CEM_STAFF[2].name, jobTitle: CEM_STAFF[2].jobTitle,
    department: CEM_STAFF[2].department, from: '2026-05-01', to: null, deviceKnown: true, conflict: true,
  },
  {
    key: 'conflict-b', badge: CONFLICT_BADGE, device: CONFLICT_DEVICE, siteId: 'CEM',
    jobNo: CEM_STAFF[9].jobNo, name: CEM_STAFF[9].name, jobTitle: CEM_STAFF[9].jobTitle,
    department: CEM_STAFF[9].department, from: '2026-06-15', to: null, deviceKnown: true, conflict: true,
  },
]
const ALL_ROWS: BadgeRow[] = [...BASE_ROWS, ...CONFLICT_ROWS]
const CONFLICT_COUNT = ALL_ROWS.filter((r) => r.conflict).length
const UNKNOWN_DEVICE_COUNT = ALL_ROWS.filter((r) => !r.deviceKnown).length

export default function Screen({ screen }: { screen: ScreenDef }) {
  const [search, setSearch] = useState('')
  const [siteFilter, setSiteFilter] = useState('all')
  const [statusFilter, setStatusFilter] = useState<'all' | 'active' | 'conflict'>('all')
  const [unresolved, setUnresolved] = useState<UnresolvedBadge[]>(UNRESOLVED_BADGES)
  const [toast, setToast] = useState<React.ReactNode>(null)
  const [assignTarget, setAssignTarget] = useState<UnresolvedBadge | null>(null)
  const [selectedCandidate, setSelectedCandidate] = useState<string | null>(null)

  function flash(msg: React.ReactNode) {
    setToast(msg)
    window.setTimeout(() => setToast(null), 2800)
  }

  const filtered = ALL_ROWS.filter((r) => {
    if (siteFilter !== 'all' && r.siteId !== siteFilter) return false
    if (statusFilter === 'conflict' && !r.conflict) return false
    if (statusFilter === 'active' && r.conflict) return false
    if (search.trim() && !(r.badge.includes(search) || r.jobNo.includes(search) || r.name.includes(search))) return false
    return true
  })

  function openAssign(b: UnresolvedBadge) {
    setAssignTarget(b)
    setSelectedCandidate(null)
  }

  function confirmAssign() {
    if (!assignTarget || !selectedCandidate) return
    const emp = employeeByJobNo(selectedCandidate)
    setUnresolved((prev) => prev.filter((u) => u.badge !== assignTarget.badge))
    flash(
      <>
        تم إسناد البطاقة <Code className="font-bold">{assignTarget.badge}</Code> إلى {emp?.name ?? ''}{' '}
        <Code>{selectedCandidate}</Code>.
      </>,
    )
    setAssignTarget(null)
  }

  const candidates = assignTarget ? employeesBySite(assignTarget.site).slice(0, 5) : []

  return (
    <Page
      screen={screen}
      icon={<Fingerprint className="w-4 h-4" />}
      toolbar={
        <>
          <Control label="بحث">
            <input
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              placeholder="بطاقة، اسم، رقم وظيفي…"
              className="text-xs bg-transparent border-0 focus:ring-0 focus:outline-none text-slate-800 p-0 w-40"
            />
          </Control>
          <Control label="الموقع">
            <ControlSelect value={siteFilter} onChange={(e) => setSiteFilter(e.target.value)}>
              <option value="all">كل المواقع</option>
              {SITES.map((s) => <option key={s.id} value={s.id}>{s.name}</option>)}
            </ControlSelect>
          </Control>
          <Segmented
            value={statusFilter}
            onChange={setStatusFilter}
            options={[
              { value: 'all', label: 'الكل' },
              { value: 'active', label: 'سارية' },
              { value: 'conflict', label: 'تعارض' },
            ]}
          />
        </>
      }
    >
      {toast && <Callout tone="emerald" icon={<CheckCircle2 className="w-4 h-4" />}>{toast}</Callout>}

      <div className="shrink-0 grid grid-cols-2 lg:grid-cols-4 gap-3">
        <KpiCard
          label="إجمالي البطاقات المرتبطة" tone="blue" icon={<Link2 className="w-4 h-4" />}
          value={<Num value={ALL_ROWS.length} kind="int" />} context={`عبر ${SITES.length} مواقع`}
        />
        <KpiCard
          label="بطاقات سارية" tone="emerald" icon={<CheckCircle2 className="w-4 h-4" />}
          value={<Num value={ALL_ROWS.length - CONFLICT_COUNT} kind="int" tone="good" />} context="صلاحية مفتوحة، بلا تعارض"
        />
        <KpiCard
          label="بطاقات غير محلولة" tone="amber" icon={<ShieldAlert className="w-4 h-4" />}
          value={<Num value={unresolved.length} kind="int" tone="bad" />} context="شوهدت على جهاز بلا مطابقة"
        />
        <KpiCard
          label="تعارض صلاحية" tone="red" icon={<AlertTriangle className="w-4 h-4" />}
          value={<Num value={CONFLICT_COUNT} kind="int" tone="bad" />} context={`+ ${UNKNOWN_DEVICE_COUNT} جهاز غير مسجَّل`}
        />
      </div>

      <Callout className="shrink-0"
        tone="red" icon={<AlertTriangle className="w-4 h-4" />}
        title="بطاقة مُعاد استخدامها بين موظفين" right={<RefTag>§3.5 / PRD-INV-8</RefTag>}
      >
        البطاقة <Code>{CONFLICT_BADGE}</Code> على الجهاز <Code>{CONFLICT_DEVICE}</Code> تُطابق أكثر من موظف بفترات صلاحية متداخلة —
        هذا بالضبط السبب الذي يُنسَب فيه دوام موظف إلى موظف آخر. عند الحل يُصنَّف الترقيم <Code>ambiguous_badge</Code> ويُحجز في قائمة
        المراجعة (لا يُنشأ أي إسناد تلقائي — §7-13)، حتى يُحسم يدوياً أي الموظفين هو صاحب كل بصمة في هذه الفترة.
      </Callout>

      <Card className="shrink-0" title="خريطة البطاقات ← الجهاز/الموقع ← الرقم الوظيفي" icon={<Link2 className="w-3.5 h-3.5" />} refId="FR-EMP-1" bodyClass="p-0">
        <DataTable
          cols={[
            { key: 'badge', header: 'البطاقة', numeric: true, render: (r) => <Code className="font-bold">{r.badge}</Code> },
            {
              key: 'device', header: 'الجهاز / الموقع',
              render: (r) => (
                <div>
                  <div className="flex items-center gap-1.5"><Code>{r.device}</Code>{!r.deviceKnown && <Badge tone="amber">جهاز غير مسجّل</Badge>}</div>
                  <div className="text-[10px] text-slate-400">{siteById(r.siteId).name}</div>
                </div>
              ),
            },
            {
              key: 'emp', header: 'الموظف',
              render: (r) => <div><span className="font-semibold text-slate-800">{r.name}</span> <Code className="text-slate-400">{r.jobNo}</Code></div>,
            },
            {
              key: 'role', header: 'المسمى / القسم',
              render: (r) => <div><div>{r.jobTitle}</div><div className="text-[10px] text-slate-400">{r.department}</div></div>,
            },
            {
              key: 'validity', header: 'فترة الصلاحية', align: 'center',
              render: (r) => <span className="text-[11px]"><span className="num">{fmtDate(r.from)}</span> → {r.to ? <span className="num">{fmtDate(r.to)}</span> : 'مستمر'}</span>,
            },
            {
              key: 'status', header: 'الحالة', align: 'center',
              render: (r) => (r.conflict ? <Badge tone="red">تعارض صلاحية</Badge> : <Badge tone="emerald">ساري</Badge>),
            },
          ]}
          rows={filtered}
          rowKey={(r) => r.key}
          rowTone={(r) => (r.conflict ? 'danger' : !r.deviceKnown ? 'warn' : undefined)}
          footer
          countLabel="ربط"
        />
      </Card>

      <Card className="shrink-0"
        title="بطاقات غير محلولة — شوهدت على جهاز ولم تُطابق أي موظف" icon={<ShieldAlert className="w-3.5 h-3.5" />}
        refId="PRD-INV-8" bodyClass="p-0"
      >
        <DataTable
          cols={[
            { key: 'badge', header: 'البطاقة', numeric: true, render: (r) => <Code className="font-bold">{r.badge}</Code> },
            {
              key: 'device', header: 'الجهاز / الموقع',
              render: (r) => <div><Code>{r.device}</Code><div className="text-[10px] text-slate-400">{siteById(r.site).name}</div></div>,
            },
            { key: 'first', header: 'أول ظهور', render: (r) => <span className="num text-[11px]">{r.firstSeen}</span> },
            { key: 'last', header: 'آخر ظهور', render: (r) => <span className="num text-[11px]">{r.lastSeen}</span> },
            {
              key: 'punches', header: 'عدد البصمات', numeric: true,
              render: (r) => <Num value={r.punches} kind="int" />,
              total: (rows) => <Num value={rows.reduce((s, r) => s + r.punches, 0)} kind="int" tone="total" />,
            },
            {
              key: 'action', header: '', align: 'center',
              render: (r) => <IconButton icon={<UserPlus className="w-3.5 h-3.5" />} title="إسناد إلى موظف" onClick={() => openAssign(r)} />,
            },
          ]}
          rows={unresolved}
          rowKey={(r) => r.badge}
          footer
          countLabel="بطاقة غير محلولة"
          empty="لا توجد بطاقات غير محلولة حالياً"
        />
      </Card>

      <Modal
        open={!!assignTarget}
        onClose={() => setAssignTarget(null)}
        title={assignTarget ? `إسناد البطاقة ${assignTarget.badge} إلى موظف` : ''}
        icon={<UserPlus className="w-4 h-4 text-blue-400" />}
        refId={assignTarget?.device}
        footer={
          <>
            <span className="text-[10px] text-slate-500 ml-auto">الإسناد يفتح فترة صلاحية جديدة من اليوم ولا يمسّ أي سجل تاريخي.</span>
            <Button variant="secondary" onClick={() => setAssignTarget(null)}>إلغاء</Button>
            <Button variant="primary" disabled={!selectedCandidate} icon={<CheckCircle2 className="w-3.5 h-3.5" />} onClick={confirmAssign}>
              تأكيد الإسناد
            </Button>
          </>
        }
      >
        {assignTarget && (
          <>
            <div className="grid grid-cols-4 gap-2">
              <Stat label="الجهاز" value={<Code>{assignTarget.device}</Code>} />
              <Stat label="الموقع" value={siteById(assignTarget.site).name} />
              <Stat label="أول ظهور" value={<span className="num">{assignTarget.firstSeen}</span>} />
              <Stat label="عدد البصمات" value={<Num value={assignTarget.punches} kind="int" />} />
            </div>
            <div>
              <div className="text-[10px] font-bold text-slate-500 mb-1">مرشحون من نفس الموقع</div>
              <div className="space-y-1 max-h-56 overflow-y-auto">
                {candidates.map((emp) => (
                  <label
                    key={emp.jobNo}
                    className={cn(
                      'flex items-center gap-2 border rounded p-2 cursor-pointer transition',
                      selectedCandidate === emp.jobNo ? 'border-blue-400 bg-blue-50' : 'border-slate-200 hover:bg-slate-50',
                    )}
                  >
                    <input
                      type="radio" name="candidate" checked={selectedCandidate === emp.jobNo}
                      onChange={() => setSelectedCandidate(emp.jobNo)} className="w-3.5 h-3.5 text-blue-600"
                    />
                    <div className="min-w-0">
                      <div className="font-bold text-slate-800 flex items-center gap-1.5">
                        {emp.name} <Code className="text-slate-400 font-normal">{emp.jobNo}</Code>
                      </div>
                      <div className="text-[10px] text-slate-500">{emp.jobTitle} — {emp.department}</div>
                    </div>
                  </label>
                ))}
              </div>
            </div>
          </>
        )}
      </Modal>
    </Page>
  )
}
