import { useMemo, useState } from 'react'
import {
  Workflow, ChevronLeft, Users2, UserCheck, Repeat, Building2, Landmark, ShieldCheck,
  AlertTriangle, CheckCircle2, Pencil, Save, Globe2,
} from 'lucide-react'
import { Page, Control, EmptyState } from '../../ui/Page'
import { Card, Callout, KpiCard } from '../../ui/Card'
import { Badge, type Tone } from '../../ui/Badge'
import { Button } from '../../ui/Button'
import { Toggle, Select, Input } from '../../ui/Field'
import { Modal } from '../../ui/Modal'
import { Num } from '../../ui/Num'
import { Pager } from '../../ui/Pager'
import {
  useApprovalStats, useChains, useForkChain, useUpdateStation,
  STATION_KIND_AR,
  type ApprovalChainWithStations, type ApprovalStationRow, type StationKind,
} from '../../api/workflow'
import { useRoles } from '../../api/users'
import { businessToday } from '../../lib/business-date'
import { useFlash } from '../../lib/use-flash'
import type { ScreenDef } from '../../nav/screens'
import { usePage } from '../../api/query-plumbing'

/**
 * A-14 «سلاسل الاعتماد» — wired (P6-T12) against `app/src/api/workflow.ts` and
 * `api/src/surfaces/workflow/{approval,escalation}.controller.ts` (spec §4, §5).
 *
 * The prototype's `CHAINS`/`INFLIGHT` module-level fake arrays and `SITES`/`CLIENTS`
 * picker are gone (CONVENTIONS §6 — deleted, never hidden): the chain picker is built
 * from the SERVED `GET /approval-chains` list, station role names resolve through
 * `GET /roles` (`approval_station.role_id` carries no display name on the wire), and
 * the dual/rotating/single mode («فرد/مزدوج/دوّار») is computed from the served
 * `allows_dual`/`rotating` booleans — never a fake `mode` field. The in-flight/stuck
 * KPI row that used to count the local `INFLIGHT` array now reads `GET
 * /approvals/stats?department_id=` (INV-9 — a served aggregate, never `rows.length`).
 *
 * Toggling client approval never PATCHes the live chain — `client_approval_enabled`
 * is dated (`approval_chain.valid_from`), so the toggle explains the fork and PUTs
 * `{client_approval_enabled, valid_from}` through `useForkChain`; a 409 `ChainOverlap`
 * renders its `message_ar` verbatim, never a generic failure.
 */

type ApproverMode = 'فرد' | 'مزدوج' | 'دوّار'

function modeOf(station: Pick<ApprovalStationRow, 'allows_dual' | 'rotating'>): ApproverMode {
  if (station.rotating) return 'دوّار'
  if (station.allows_dual) return 'مزدوج'
  return 'فرد'
}

const MODE_TONE: Record<ApproverMode, Tone> = { 'فرد': 'slate', 'مزدوج': 'purple', 'دوّار': 'cyan' }

const STATION_KIND_TONE: Record<StationKind, Tone> = {
  preparer: 'slate', supervisor: 'blue', client_rep: 'cyan', hr: 'amber', payroll_intake: 'emerald', custom: 'purple',
}
const STATION_KIND_ICON: Record<StationKind, React.ReactNode> = {
  preparer: <Users2 className="w-3.5 h-3.5" />,
  supervisor: <ShieldCheck className="w-3.5 h-3.5" />,
  client_rep: <UserCheck className="w-3.5 h-3.5" />,
  hr: <Users2 className="w-3.5 h-3.5" />,
  payroll_intake: <Landmark className="w-3.5 h-3.5" />,
  custom: <Building2 className="w-3.5 h-3.5" />,
}

/** A station's LOCAL edit draft — mirrors `updateStationSchema`'s five fields, with
 *  `mode` standing in for `allows_dual`/`rotating` (the xor the schema enforces). */
type StationEdit = {
  roleId: string
  mode: ApproverMode
  turnaroundSlaHours: number | ''
  escalatesToRoleId: string
}

function editFrom(station: ApprovalStationRow): StationEdit {
  return {
    roleId: station.role_id,
    mode: modeOf(station),
    turnaroundSlaHours: station.turnaround_sla_hours ?? '',
    escalatesToRoleId: station.escalates_to_role_id ?? '',
  }
}

export default function Screen({ screen }: { screen: ScreenDef }) {
  // ── the served chains — no more local CHAINS array ─────────────────────────
  const { page, limit, setPage } = usePage()
  const chainsQuery = useChains({ page, limit })
  const chains = chainsQuery.data?.rows ?? []
  const [selectedChainId, setSelectedChainId] = useState<string | null>(null)
  const selectedChain: ApprovalChainWithStations | null =
    chains.find((c) => c.id === selectedChainId) ?? chains[0] ?? null

  // ── station role names resolve through GET /roles — no more fake pools ─────
  const rolesQuery = useRoles({ page: 1, limit: 500 })
  const roles = rolesQuery.data?.rows ?? []
  const roleNameById = useMemo(() => {
    const map = new Map<string, string>()
    for (const role of roles) map.set(role.id, role.name_ar)
    return map
  }, [roles])
  const roleNameOf = (id: string | null): string | null => (id ? (roleNameById.get(id) ?? '—') : null)

  // ── the KPI row — GET /approvals/stats?department_id= (INV-9) ──────────────
  const departmentId = selectedChain?.scope_kind === 'department' ? selectedChain.scope_ref : undefined
  // Held off the wire until the chain list has settled — firing unfiltered while
  // `departmentId` is still unresolved would send that as the FIRST stats call.
  const statsQuery = useApprovalStats(departmentId, { enabled: !chainsQuery.isPending })
  const stats = statsQuery.data ?? null
  const inFlight = stats ? stats.stations.reduce((a, s) => a + s.in_flight, 0) : null
  const pastSla = stats ? stats.stations.reduce((a, s) => a + s.past_sla, 0) : null
  const slaBreaches = stats ? stats.departments.reduce((a, d) => a + d.sla_breaches, 0) : null
  const blockingItems = stats ? stats.departments.reduce((a, d) => a + d.blocking_queue_items, 0) : null

  const stations = useMemo(
    () => (selectedChain ? [...selectedChain.stations].sort((a, b) => a.sequence - b.sequence) : []),
    [selectedChain],
  )

  const { message: flash, flash: notify } = useFlash()

  // ── editing a station — PUT /approval-chains/{id}/stations/{sid} ───────────
  const [editMode, setEditMode] = useState(false)
  const [stationEdits, setStationEdits] = useState<Record<string, StationEdit>>({})
  const editOf = (station: ApprovalStationRow): StationEdit => stationEdits[station.id] ?? editFrom(station)
  const setEditOf = (stationId: string, next: StationEdit) =>
    setStationEdits((prev) => ({ ...prev, [stationId]: next }))

  const updateStation = useUpdateStation()
  function saveStation(chainId: string, station: ApprovalStationRow) {
    const edit = editOf(station)
    updateStation.mutate(
      {
        chainId,
        stationId: station.id,
        body: {
          role_id: edit.roleId,
          allows_dual: edit.mode === 'مزدوج',
          rotating: edit.mode === 'دوّار',
          turnaround_sla_hours: edit.turnaroundSlaHours === '' ? null : Number(edit.turnaroundSlaHours),
          escalates_to_role_id: edit.escalatesToRoleId || null,
        },
      },
      {
        onSuccess: () => {
          setStationEdits((prev) => {
            const next = { ...prev }
            delete next[station.id]
            return next
          })
        },
      },
    )
  }
  function toggleEditMode() {
    if (!editMode) {
      setEditMode(true)
      return
    }
    // Saving: only stations actually touched carry a local draft — everything else
    // never leaves the browser unchanged.
    if (selectedChain) {
      for (const station of stations) {
        if (stationEdits[station.id]) saveStation(selectedChain.id, station)
      }
    }
    setEditMode(false)
    notify('تم إرسال تعديلات السلسلة')
  }

  // ── the client-approval toggle — forks a DATED chain, never a PATCH ─────────
  const forkChain = useForkChain()
  const [forkOpen, setForkOpen] = useState(false)
  const [forkTarget, setForkTarget] = useState<boolean | null>(null)
  const [todayIso] = useState(() => businessToday())
  const [forkDate, setForkDate] = useState(todayIso)

  function openFork() {
    if (!selectedChain) return
    setForkTarget(!selectedChain.client_approval_enabled)
    setForkDate(todayIso)
    forkChain.reset()
    setForkOpen(true)
  }
  function confirmFork() {
    if (!selectedChain || forkTarget === null || !forkDate || forkChain.isPending) return
    forkChain.mutate(
      {
        id: selectedChain.id,
        body: {
          client_approval_enabled: forkTarget,
          valid_from: forkDate,
          stations: selectedChain.stations.map((station) => ({
            sequence: station.sequence,
            role_id: station.role_id,
            station_kind: station.station_kind,
            required: station.required,
            allows_dual: station.allows_dual,
            rotating: station.rotating,
            turnaround_sla_hours: station.turnaround_sla_hours,
            escalates_to_role_id: station.escalates_to_role_id,
          })),
        },
      },
      {
        onSuccess: () => {
          notify(forkTarget ? 'تم تفعيل اعتماد العميل عبر سلسلة جديدة مؤرَّخة' : 'تم تعطيل اعتماد العميل عبر سلسلة جديدة مؤرَّخة')
          setForkOpen(false)
        },
      },
    )
  }

  const loading = chainsQuery.isPending
  const failed = chainsQuery.isError

  return (
    <Page
      screen={screen}
      icon={<Workflow className="w-4 h-4" />}
      toolbar={
        chains.length > 0 && selectedChain ? (
          <>
            <Control label="السلسلة">
              <select
                value={selectedChain.id}
                onChange={(e) => setSelectedChainId(e.target.value)}
                className="text-xs font-bold bg-transparent border-0 focus:ring-0 p-0 cursor-pointer"
              >
                {chains.map((c) => <option key={c.id} value={c.id}>{c.name_ar}</option>)}
              </select>
            </Control>
            <Toggle
              checked={selectedChain.client_approval_enabled}
              onChange={() => openFork()}
              label="اعتماد العميل مفعّل"
              className="mr-1"
            />
            <span className="text-[11px] text-slate-500 mr-auto">
              <Num value={chainsQuery.data?.total_row_count ?? 0} kind="int" bold /> سلسلة معرَّفة
              <Pager
                page={page}
                limit={limit}
                totalRowCount={chainsQuery.data?.total_row_count ?? 0}
                onPage={setPage}
              />
            </span>
          </>
        ) : undefined
      }
    >
      {flash && <Callout tone="emerald" icon={<CheckCircle2 className="w-3.5 h-3.5" />}>{flash}</Callout>}

      {failed && (
        <Callout tone="red" title="تعذّر تحميل سلاسل الاعتماد" icon={<AlertTriangle className="w-3.5 h-3.5" />}>
          {chainsQuery.error.messageAr || chainsQuery.error.messageEn || 'تعذّر الاتصال بالخادم'}
          {chainsQuery.error.traceId && <span className="block num text-[10px] mt-1 opacity-70">trace: {chainsQuery.error.traceId}</span>}
        </Callout>
      )}

      {statsQuery.isError && (
        <Callout tone="amber" title="تعذّر تحميل مؤشرات السلسلة" icon={<AlertTriangle className="w-3.5 h-3.5" />}>
          {statsQuery.error.messageAr || statsQuery.error.messageEn || 'تعذّر الاتصال بالخادم'}
        </Callout>
      )}

      {updateStation.isError && (
        <Callout tone="red" title="تعذّر حفظ تعديل المحطة" icon={<AlertTriangle className="w-3.5 h-3.5" />}>
          {updateStation.error.messageAr || updateStation.error.messageEn || 'تعذّر الاتصال بالخادم'}
        </Callout>
      )}

      <div className="grid grid-cols-4 gap-3 shrink-0">
        <KpiCard label="قيد الاعتماد الآن" value={inFlight === null ? '…' : <Num value={inFlight} kind="int" />} icon={<Workflow className="w-4 h-4" />} tone="blue" context="عبر محطات السلسلة المختارة" />
        <KpiCard label="متجاوزة هدف المحطة" value={pastSla === null ? '…' : <Num value={pastSla} kind="int" tone={pastSla ? 'bad' : 'auto'} />} icon={<AlertTriangle className="w-4 h-4" />} tone="red" context="تجاوزت turnaround_sla_hours" />
        <KpiCard label="خروق مهلة القسم" value={slaBreaches === null ? '…' : <Num value={slaBreaches} kind="int" tone={slaBreaches ? 'bad' : 'auto'} />} icon={<Repeat className="w-4 h-4" />} tone="amber" context="GET /approvals/stats" />
        <KpiCard label="بنود تحجب المراجعة" value={blockingItems === null ? '…' : <Num value={blockingItems} kind="int" />} icon={<UserCheck className="w-4 h-4" />} tone="cyan" context="blocking_queue_items" />
      </div>

      {loading ? (
        <Card className="min-h-0 flex-1"><p className="text-[11px] text-slate-400">جارٍ تحميل سلاسل الاعتماد…</p></Card>
      ) : chains.length === 0 ? (
        <Card className="min-h-0 flex-1">
          <EmptyState icon={<Workflow className="w-5 h-5" />} title="لا سلاسل اعتماد معرَّفة بعد" hint="لا توجد أي سلسلة محفوظة لهذا الكيان القانوني" />
        </Card>
      ) : selectedChain && (
        <Card
          className="shrink-0"
          title={<>سلسلة الاعتماد — {selectedChain.name_ar}</>}
          icon={<Workflow className="w-3.5 h-3.5" />}
          refId="FR-WFL-1 / FR-WFL-2"
          actions={
            <Button
              variant={editMode ? 'success' : 'secondary'}
              icon={editMode ? <Save className="w-3.5 h-3.5" /> : <Pencil className="w-3.5 h-3.5" />}
              onClick={toggleEditMode}
            >
              {editMode ? 'حفظ التعديلات' : 'تحرير السلسلة'}
            </Button>
          }
        >
          {editMode && rolesQuery.truncated && (
            <div className="mb-2 text-[10px] text-amber-700">القائمة مقتطعة — ضيّق البحث</div>
          )}
          <div className="flex items-stretch gap-1 overflow-x-auto pb-2">
            {stations.map((station, i) => {
              const edit = editOf(station)
              const roleName = roleNameOf(station.role_id)
              return (
                <div key={station.id} className="flex items-stretch shrink-0">
                  <div className="w-52 border border-slate-200 rounded p-2.5 flex flex-col gap-1.5 bg-white shadow-sm">
                    <div className="flex items-center justify-between">
                      <span className="flex items-center gap-1.5">
                        <span className="w-5 h-5 rounded-full bg-slate-800 text-white text-[10px] font-bold flex items-center justify-center num shrink-0">{station.sequence}</span>
                        <Badge tone={STATION_KIND_TONE[station.station_kind]} className="gap-1">
                          {STATION_KIND_ICON[station.station_kind]}{STATION_KIND_AR[station.station_kind]}
                        </Badge>
                      </span>
                      {station.is_external && <Badge tone="cyan"><Globe2 className="w-2.5 h-2.5" />خارجي</Badge>}
                    </div>

                    {editMode ? (
                      <Select value={edit.roleId} onChange={(e) => setEditOf(station.id, { ...edit, roleId: e.target.value })} className="text-[11px] py-1">
                        {roles.map((r) => <option key={r.id} value={r.id}>{r.name_ar}</option>)}
                      </Select>
                    ) : (
                      <div className="text-[11px] text-slate-700 font-semibold leading-relaxed">{roleName ?? '…'}</div>
                    )}

                    {editMode ? (
                      <Select value={edit.mode} onChange={(e) => setEditOf(station.id, { ...edit, mode: e.target.value as ApproverMode })} className="text-[11px] py-1">
                        <option value="فرد">فرد</option>
                        <option value="مزدوج">مزدوج</option>
                        <option value="دوّار">دوّار</option>
                      </Select>
                    ) : (
                      <div className="flex items-center gap-1.5 flex-wrap">
                        <Badge tone={MODE_TONE[modeOf(station)]}>{modeOf(station)}</Badge>
                      </div>
                    )}

                    <div className="text-[10px] text-slate-500 mt-auto pt-1 border-t border-slate-100 space-y-1">
                      {editMode ? (
                        <div className="flex items-center gap-1">
                          الهدف:
                          <Input
                            type="number"
                            numeric
                            min={1}
                            value={edit.turnaroundSlaHours}
                            onChange={(e) => setEditOf(station.id, { ...edit, turnaroundSlaHours: e.target.value === '' ? '' : Number(e.target.value) })}
                            className="w-16 text-left"
                          />
                          <span>س</span>
                        </div>
                      ) : (
                        <div>الهدف: <Num value={station.turnaround_sla_hours ?? 0} kind="hours" bold className="text-slate-700" suffix=" س" /></div>
                      )}
                      {editMode ? (
                        <Select value={edit.escalatesToRoleId} onChange={(e) => setEditOf(station.id, { ...edit, escalatesToRoleId: e.target.value })} className="text-[10px] py-1">
                          <option value="">— لا تصعيد —</option>
                          {roles.map((r) => <option key={r.id} value={r.id}>{r.name_ar}</option>)}
                        </Select>
                      ) : (
                        <div>يتصعّد إلى {roleNameOf(station.escalates_to_role_id) ?? '—'}</div>
                      )}
                    </div>
                  </div>
                  {i < stations.length - 1 && (
                    <div className="flex items-center text-slate-300 shrink-0 px-0.5"><ChevronLeft className="w-5 h-5" /></div>
                  )}
                </div>
              )
            })}
          </div>
          {!selectedChain.client_approval_enabled && (
            <Callout tone="slate" icon={<Users2 className="w-3.5 h-3.5" />} className="mt-2">
              اعتماد العميل معطَّل لهذه السلسلة — محطة «ممثل العميل»، إن وُجدت، تُتخطّى تلقائياً.
            </Callout>
          )}
        </Card>
      )}

      <Modal
        open={forkOpen}
        onClose={() => setForkOpen(false)}
        title={forkTarget ? 'تفعيل اعتماد العميل' : 'تعطيل اعتماد العميل'}
        icon={<UserCheck className="w-4 h-4" />}
        width="max-w-md"
        footer={
          <>
            <Button variant="secondary" onClick={() => setForkOpen(false)}>إلغاء</Button>
            <Button variant="primary" onClick={confirmFork} disabled={forkChain.isPending || !forkDate}>تأكيد</Button>
          </>
        }
      >
        <Callout tone="amber" icon={<AlertTriangle className="w-3.5 h-3.5" />}>
          هذا التبديل لا يعدّل السلسلة الحالية — سيُنشئ <strong>سلسلة جديدة مؤرَّخة</strong> اعتباراً من التاريخ أدناه؛
          السلاسل الجارية الآن تكمل مسارها على السلسلة التي بدأت عليها (§2.1).
        </Callout>
        <label className="block">
          <span className="lbl">سارية اعتباراً من</span>
          <Input type="date" numeric value={forkDate} onChange={(e) => setForkDate(e.target.value)} className="mt-1" />
        </label>
        {forkChain.isError && (
          <Callout tone="red" title="تعذّر إنشاء السلسلة الجديدة" icon={<AlertTriangle className="w-3.5 h-3.5" />}>
            {forkChain.error.messageAr || forkChain.error.messageEn || 'تعذّر الاتصال بالخادم'}
            {forkChain.error.traceId && <span className="block num text-[10px] mt-1 opacity-70">trace: {forkChain.error.traceId}</span>}
          </Callout>
        )}
      </Modal>
    </Page>
  )
}
