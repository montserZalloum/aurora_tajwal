import { useMemo, useState } from 'react'
import {
  Workflow, ChevronLeft, MoveLeft, MoveRight, Plus, X, Users2, UserCheck, Repeat,
  Building2, Landmark, ShieldCheck, AlertTriangle, CheckCircle2, Pencil, Save,
} from 'lucide-react'
import { Page, Control } from '../../ui/Page'
import { Card, Callout, KpiCard } from '../../ui/Card'
import { Badge } from '../../ui/Badge'
import { Button, IconButton } from '../../ui/Button'
import { Toggle, Select } from '../../ui/Field'
import { DataTable, type Col } from '../../ui/DataTable'
import { Num } from '../../ui/Num'
import { SITES, CLIENTS, clientById, type Tone } from '../../data/core'
import { seeded, pick, cn } from '../../lib/utils'
import type { ScreenDef } from '../../nav/screens'

// ── Fake data — module-level, deterministic (AGENTS.md) ─────────────────────

const STATION_ROLES = ['مشرف الموقع', 'مهندس القسم', 'محاسب الرواتب', 'ممثل العميل', 'المدير المالي'] as const
type StationRole = (typeof STATION_ROLES)[number]

type ApproverMode = 'فرد' | 'مزدوج' | 'دوّار'

type Station = {
  role: StationRole
  mode: ApproverMode
  approvers: string[]
  external: boolean
  slaHours: number
  escalatesTo: string
}

type Chain = { key: string; siteId: string; clientId: string; department: string; stations: Station[] }

const SUPERVISOR_POOL = ['سامي العبادي', 'ماهر الحياري', 'رامي أبو زيد', 'نضال السرحان']
const ENGINEER_POOL = ['م. خلدون المجالي', 'م. عاطف الدروبي', 'م. باسل عتويل']
const PAYROLL_POOL = ['أحمد الرياحي', 'فادي النسور']
const CFO_POOL = ['وائل قطيشات', 'هاني الزعبي']
const CLIENT_REP_POOL: Record<string, string[]> = {
  'CL-01': ['رنا الحوامدة'],
  'CL-02': ['م. زياد حدادين', 'دانا الخصاونة'],
  'CL-03': [],
  'CL-04': ['خالد أبو غزالة'],
  'CL-05': ['ليلى العموش'],
  'CL-06': ['سليم بني هاني'],
  'CL-07': ['نور السعودي'],
}

const ROLE_TONE: Record<StationRole, Tone> = {
  'مشرف الموقع': 'blue', 'مهندس القسم': 'purple', 'محاسب الرواتب': 'amber',
  'ممثل العميل': 'cyan', 'المدير المالي': 'emerald',
}
const ROLE_ICON: Record<StationRole, React.ReactNode> = {
  'مشرف الموقع': <ShieldCheck className="w-3.5 h-3.5" />, 'مهندس القسم': <Building2 className="w-3.5 h-3.5" />,
  'محاسب الرواتب': <Landmark className="w-3.5 h-3.5" />, 'ممثل العميل': <UserCheck className="w-3.5 h-3.5" />,
  'المدير المالي': <Landmark className="w-3.5 h-3.5" />,
}

function buildStations(site: (typeof SITES)[number], dept: string, di: number, clientId: string): Station[] {
  const rnd = seeded(site.id.charCodeAt(0) * 131 + di * 17 + dept.length * 7)
  const dualEngineer = rnd() < 0.3
  const rotatingSupervisor = site.profile === 'شفتات دوّارة' || site.profile === 'مقطوع'
  const repPool = CLIENT_REP_POOL[clientId] ?? []
  return [
    {
      role: 'مشرف الموقع', mode: rotatingSupervisor ? 'دوّار' : 'فرد',
      approvers: rotatingSupervisor ? [pick(rnd, SUPERVISOR_POOL), pick(rnd, SUPERVISOR_POOL)] : [pick(rnd, SUPERVISOR_POOL)],
      external: false, slaHours: rotatingSupervisor ? 12 : 16, escalatesTo: 'مهندس القسم',
    },
    {
      role: 'مهندس القسم', mode: dualEngineer ? 'مزدوج' : 'فرد',
      approvers: dualEngineer ? [ENGINEER_POOL[0], ENGINEER_POOL[1]] : [pick(rnd, ENGINEER_POOL)],
      external: false, slaHours: 16, escalatesTo: 'مدير العمليات',
    },
    { role: 'محاسب الرواتب', mode: 'فرد', approvers: [pick(rnd, PAYROLL_POOL)], external: false, slaHours: 12, escalatesTo: 'مدير الرواتب' },
    {
      role: 'ممثل العميل', mode: repPool.length > 1 ? 'مزدوج' : 'فرد',
      approvers: repPool.length ? repPool : ['— لا يوجد ممثل مسجَّل'],
      external: true, slaHours: 24, escalatesTo: 'المالك التجاري',
    },
    { role: 'المدير المالي', mode: 'فرد', approvers: [pick(rnd, CFO_POOL)], external: false, slaHours: 8, escalatesTo: 'الرئيس التنفيذي' },
  ]
}

const CHAINS: Chain[] = SITES.flatMap((site) =>
  site.departments.map((dept, di) => ({
    key: `${site.id}::${dept}`, siteId: site.id, clientId: site.client, department: dept,
    stations: buildStations(site, dept, di, site.client),
  })),
)

type InFlight = { id: string; siteId: string; department: string; stationIdx: number; subject: string; enteredAt: string; ageHours: number }

const INFLIGHT: InFlight[] = (() => {
  const rnd = seeded(778899)
  const out: InFlight[] = []
  let n = 0
  for (const site of SITES) {
    for (const dept of site.departments) {
      if (rnd() > 0.6) continue
      n++
      const stationIdx = Math.floor(rnd() * 5)
      out.push({
        id: `WF-2026-${String(100 + n)}`, siteId: site.id, department: dept, stationIdx,
        subject: `كشف دوام آب 2026 — ${dept}`,
        enteredAt: `2026-08-${String(20 + Math.floor(rnd() * 6)).padStart(2, '0')} ${String(6 + Math.floor(rnd() * 10)).padStart(2, '0')}:${String(Math.floor(rnd() * 60)).padStart(2, '0')}`,
        ageHours: Math.floor(rnd() * 60),
      })
    }
  }
  return out
})()

const MODE_TONE: Record<ApproverMode, Tone> = { 'فرد': 'slate', 'مزدوج': 'purple', 'دوّار': 'cyan' }

export default function Screen({ screen }: { screen: ScreenDef }) {
  const [clientId, setClientId] = useState(CLIENTS[0].id)
  const sitesForClient = useMemo(() => SITES.filter((s) => s.client === clientId), [clientId])
  const [siteId, setSiteId] = useState(sitesForClient[0]?.id ?? SITES[0].id)
  const site = SITES.find((s) => s.id === siteId) ?? SITES[0]
  const [department, setDepartment] = useState(site.departments[0])
  const [editMode, setEditMode] = useState(false)
  const [overrides, setOverrides] = useState<Record<string, Station[]>>({})
  const [clientApprovalOn, setClientApprovalOn] = useState<Record<string, boolean>>(
    () => Object.fromEntries(CLIENTS.map((c) => [c.id, c.clientApproval])),
  )
  const [addRole, setAddRole] = useState<StationRole>('المدير المالي')
  const [flash, setFlash] = useState<string | null>(null)

  const notify = (msg: string) => { setFlash(msg); window.setTimeout(() => setFlash((cur) => (cur === msg ? null : cur)), 2600) }

  const onPickClient = (id: string) => {
    setClientId(id)
    const s = SITES.find((x) => x.client === id) ?? SITES[0]
    setSiteId(s.id)
    setDepartment(s.departments[0])
  }
  const onPickSite = (id: string) => {
    setSiteId(id)
    const s = SITES.find((x) => x.id === id) ?? site
    setDepartment(s.departments[0])
  }

  const chainKey = `${siteId}::${department}`
  const baseChain = CHAINS.find((c) => c.key === chainKey) ?? CHAINS[0]
  const stations = overrides[chainKey] ?? baseChain.stations
  const client = clientById(clientId)
  const repEnabled = clientApprovalOn[clientId] ?? client.clientApproval

  const setStations = (next: Station[]) => setOverrides((prev) => ({ ...prev, [chainKey]: next }))
  const moveStation = (i: number, dir: -1 | 1) => {
    const j = i + dir
    if (j < 0 || j >= stations.length) return
    const next = stations.slice()
    ;[next[i], next[j]] = [next[j], next[i]]
    setStations(next)
    notify('تم تغيير ترتيب السلسلة')
  }
  const removeStation = (i: number) => {
    const removed = stations[i]
    setStations(stations.filter((_, idx) => idx !== i))
    notify(`تمت إزالة محطة «${removed.role}» من السلسلة`)
  }
  const missingRoles = STATION_ROLES.filter((r) => !stations.some((s) => s.role === r))
  const effectiveAddRole = missingRoles.includes(addRole) ? addRole : missingRoles[0]
  const addStation = () => {
    if (!effectiveAddRole || stations.some((s) => s.role === effectiveAddRole)) return
    setStations([...stations, { role: effectiveAddRole, mode: 'فرد', approvers: ['— بانتظار التعيين'], external: effectiveAddRole === 'ممثل العميل', slaHours: 16, escalatesTo: 'مدير العمليات' }])
    notify(`تمت إضافة محطة «${effectiveAddRole}»`)
  }

  const inflightRows = INFLIGHT.map((f) => {
    const ch = CHAINS.find((c) => c.siteId === f.siteId && c.department === f.department)
    const st = ch?.stations[f.stationIdx]
    const sla = st?.slaHours ?? 24
    return { ...f, station: st, sla, stuck: f.ageHours > sla, site: SITES.find((s) => s.id === f.siteId)! }
  })
  const stuckCount = inflightRows.filter((r) => r.stuck).length
  const avgAge = inflightRows.length ? Math.round(inflightRows.reduce((a, r) => a + r.ageHours, 0) / inflightRows.length) : 0
  const clientsEnabledCount = CLIENTS.filter((c) => (clientApprovalOn[c.id] ?? c.clientApproval)).length

  const cols: Col<(typeof inflightRows)[number]>[] = [
    {
      key: 'dept', header: 'القسم / الموقع', sticky: true,
      render: (r) => (
        <div className="min-w-0">
          <div className="font-bold truncate">{r.department}</div>
          <Badge tone={r.site.tone} className="mt-0.5">{r.site.name}</Badge>
        </div>
      ),
    },
    { key: 'subject', header: 'الموضوع', render: (r) => <span className="text-slate-600">{r.subject}</span> },
    {
      key: 'station', header: 'المحطة الحالية',
      render: (r) => r.station ? <Badge tone={ROLE_TONE[r.station.role]} className="gap-1">{ROLE_ICON[r.station.role]}{r.station.role}</Badge> : '—',
    },
    { key: 'actor', header: 'المسؤول', render: (r) => r.station?.approvers.join(' / ') ?? '—' },
    { key: 'age', header: 'العمر', numeric: true, render: (r) => <Num value={r.ageHours} kind="hours" tone={r.stuck ? 'bad' : 'plain'} suffix=" س" /> },
    { key: 'sla', header: 'الهدف', numeric: true, render: (r) => <Num value={r.sla} kind="hours" tone="muted" suffix=" س" /> },
    {
      key: 'status', header: 'الحالة',
      render: (r) => r.stuck
        ? <Badge tone="red" dot><AlertTriangle className="w-2.5 h-2.5" />متعثرة</Badge>
        : <Badge tone="emerald" dot><CheckCircle2 className="w-2.5 h-2.5" />ضمن الهدف</Badge>,
    },
    { key: 'esc', header: 'يتصعّد إلى', render: (r) => <span className="text-slate-500">{r.station?.escalatesTo ?? '—'}</span> },
  ]

  return (
    <Page
      screen={screen}
      icon={<Workflow className="w-4 h-4" />}
      toolbar={
        <>
          <Control label="العميل">
            <select value={clientId} onChange={(e) => onPickClient(e.target.value)} className="text-xs font-bold bg-transparent border-0 focus:ring-0 p-0 cursor-pointer">
              {CLIENTS.map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}
            </select>
          </Control>
          <Control label="الموقع">
            <select value={siteId} onChange={(e) => onPickSite(e.target.value)} className="text-xs font-bold bg-transparent border-0 focus:ring-0 p-0 cursor-pointer">
              {sitesForClient.map((s) => <option key={s.id} value={s.id}>{s.name}</option>)}
            </select>
          </Control>
          <Control label="القسم">
            <select value={department} onChange={(e) => setDepartment(e.target.value)} className="text-xs font-bold bg-transparent border-0 focus:ring-0 p-0 cursor-pointer">
              {site.departments.map((d) => <option key={d} value={d}>{d}</option>)}
            </select>
          </Control>
          <Toggle checked={repEnabled} onChange={(v) => { setClientApprovalOn((prev) => ({ ...prev, [clientId]: v })); notify(v ? `تم تفعيل اعتماد العميل — ${client.name}` : `تم تعطيل اعتماد العميل — ${client.name}`) }} label="اعتماد العميل مفعّل" className="mr-1" />
          <span className="text-[11px] text-slate-500 mr-auto">
            <Num value={CHAINS.length} kind="int" bold /> سلسلة معرَّفة عبر <Num value={SITES.length} kind="int" /> مواقع
          </span>
        </>
      }
    >
      {flash && (
        <Callout tone="emerald" icon={<CheckCircle2 className="w-3.5 h-3.5" />}>{flash}</Callout>
      )}

      <div className="grid grid-cols-4 gap-3 shrink-0">
        <KpiCard label="سلاسل جارية الآن" value={<Num value={INFLIGHT.length} kind="int" />} icon={<Workflow className="w-4 h-4" />} tone="blue" context="عبر كل المواقع والأقسام" />
        <KpiCard label="سلاسل متعثرة" value={<Num value={stuckCount} kind="int" tone={stuckCount ? 'bad' : 'auto'} />} icon={<AlertTriangle className="w-4 h-4" />} tone="red" context="تجاوزت هدف المحطة الحالية" />
        <KpiCard label="متوسط عمر السلسلة" value={<Num value={avgAge} kind="hours" suffix=" س" />} icon={<Repeat className="w-4 h-4" />} tone="amber" context="منذ آخر دخول محطة" />
        <KpiCard label="عملاء اعتماد العميل مفعّل" value={<Num value={clientsEnabledCount} kind="int" />} icon={<UserCheck className="w-4 h-4" />} tone="cyan" context={<span>من أصل <Num value={CLIENTS.length} kind="int" /> عملاء</span>} />
      </div>

      <Card className="shrink-0"
        title={<>سلسلة الاعتماد — {department} · {site.name}</>}
        icon={<Workflow className="w-3.5 h-3.5" />}
        refId="FR-WFL-1 / FR-WFL-2"
        actions={
          <Button variant={editMode ? 'success' : 'secondary'} icon={editMode ? <Save className="w-3.5 h-3.5" /> : <Pencil className="w-3.5 h-3.5" />} onClick={() => { setEditMode((v) => !v); if (editMode) notify('تم حفظ ترتيب السلسلة') }}>
            {editMode ? 'حفظ التعديلات' : 'تحرير السلسلة'}
          </Button>
        }
      >
        <div className="flex items-stretch gap-1 overflow-x-auto pb-2">
          {stations.map((st, i) => {
            const skipped = st.role === 'ممثل العميل' && !repEnabled
            return (
              <div key={`${st.role}-${i}`} className="flex items-stretch shrink-0">
                <div className={cn('w-48 border rounded p-2.5 flex flex-col gap-1.5 bg-white', skipped ? 'border-dashed border-slate-300 opacity-50' : 'border-slate-200 shadow-sm')}>
                  <div className="flex items-center justify-between">
                    <span className="flex items-center gap-1.5">
                      <span className="w-5 h-5 rounded-full bg-slate-800 text-white text-[10px] font-bold flex items-center justify-center num shrink-0">{i + 1}</span>
                      <Badge tone={ROLE_TONE[st.role]} className="gap-1">{ROLE_ICON[st.role]}{st.role}</Badge>
                    </span>
                    {st.external && <Badge tone="cyan">خارجي</Badge>}
                  </div>
                  <div className="text-[11px] text-slate-700 font-semibold leading-relaxed">{st.approvers.join(' / ')}</div>
                  <div className="flex items-center gap-1.5 flex-wrap">
                    <Badge tone={MODE_TONE[st.mode]}>{st.mode}</Badge>
                    {skipped && <Badge tone="slate">متخطّاة — العميل غير مفعّل</Badge>}
                  </div>
                  <div className="text-[10px] text-slate-500 mt-auto pt-1 border-t border-slate-100">
                    الهدف: <Num value={st.slaHours} kind="hours" bold className="text-slate-700" suffix=" س" /> · يتصعّد إلى {st.escalatesTo}
                  </div>
                  {editMode && (
                    <div className="flex items-center justify-between gap-1 pt-1">
                      <IconButton icon={<MoveLeft className="w-3.5 h-3.5" />} disabled={i === stations.length - 1} onClick={() => moveStation(i, 1)} title="تأخير المحطة" />
                      <IconButton icon={<MoveRight className="w-3.5 h-3.5" />} disabled={i === 0} onClick={() => moveStation(i, -1)} title="تقديم المحطة" />
                      <IconButton icon={<X className="w-3.5 h-3.5" />} onClick={() => removeStation(i)} className="text-red-600 border-red-200 hover:bg-red-50" title="إزالة المحطة" />
                    </div>
                  )}
                </div>
                {i < stations.length - 1 && (
                  <div className="flex items-center text-slate-300 shrink-0 px-0.5"><ChevronLeft className="w-5 h-5" /></div>
                )}
              </div>
            )
          })}
          {editMode && missingRoles.length > 0 && (
            <div className="w-52 border border-dashed border-slate-300 rounded p-2.5 flex flex-col gap-2 justify-center items-center shrink-0">
              <Select value={effectiveAddRole} onChange={(e) => setAddRole(e.target.value as StationRole)} className="w-full">
                {missingRoles.map((r) => <option key={r} value={r}>{r}</option>)}
              </Select>
              <Button variant="secondary" icon={<Plus className="w-3.5 h-3.5" />} onClick={addStation} className="w-full">إضافة محطة</Button>
            </div>
          )}
        </div>
        {!repEnabled && (
          <Callout tone="slate" icon={<Users2 className="w-3.5 h-3.5" />} className="mt-2">
            اعتماد العميل معطَّل لهذا العميل — تُتخطّى محطة «ممثل العميل» تلقائياً وتنتقل السلسلة من مهندس القسم مباشرة إلى محاسب الرواتب (§5.6).
          </Callout>
        )}
      </Card>

      <Card title="السلاسل الجارية حالياً — أين تتعثر" icon={<Repeat className="w-3.5 h-3.5" />} refId="§5.6" bodyClass="p-0" className="min-h-0 flex-1" footer={<span className="text-[10px] text-slate-500">تُحسب «متعثرة» عند تجاوز عمر السلسلة في محطتها الحالية هدف تلك المحطة الزمني.</span>}>
        <DataTable
          cols={cols}
          rows={inflightRows}
          rowKey={(r) => r.id}
          rowTone={(r) => (r.stuck ? 'danger' : undefined)}
          footer
          countLabel="سلسلة جارية"
        />
      </Card>
    </Page>
  )
}
