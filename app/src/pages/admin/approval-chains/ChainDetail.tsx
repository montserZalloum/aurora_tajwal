import { useState } from 'react'
import { Plus, Save, Trash2, X } from 'lucide-react'
import { useApprovalStats } from '../../../api/workflow'
import type { ApprovalChainTreeResponse, ApprovalChainWithStations, ApprovalChainEditorOptions } from '@tajwal/contracts'
import { TESTIDS } from '../../../testids'
import { Callout } from '../../../ui/Card'
import { Button } from '../../../ui/Button'
import { Num } from '../../../ui/Num'
import { fmtDate } from '../../../lib/format'
import { CHAIN_SCOPE_LABEL_AR } from '../../../lib/approval-chain-scope'
import { chainById, hasOwnChain, nodeChainRef, replacedLevel, routeDestinations, scopeNameOf, stationDrafts, versionsOf, type TreeNode } from './model'

export type ChainAction =
  | { kind: 'fork'; chain: ApprovalChainWithStations }
  | { kind: 'live'; chain: ApprovalChainWithStations }
  | { kind: 'create-override'; node: Exclude<TreeNode, { kind: 'client' }>; inherited: ApprovalChainWithStations | null }
  | { kind: 'end'; chain: ApprovalChainWithStations; replaces: 'site' | 'client' | null }
  | { kind: 'remove'; chain: ApprovalChainWithStations }

/**
 * The right-hand pane for the selected tree node: the chain the node shows (its own or the inherited
 * one, labelled as inherited), its versions, its stations, and the actions the node allows.
 */
export function ChainDetail({ tree, node, chains, roles, canUpdate, canReadStats, onAction }: {
  tree: ApprovalChainTreeResponse
  node: TreeNode
  chains: ApprovalChainWithStations[]
  roles: ApprovalChainEditorOptions['roles']
  canUpdate: boolean
  canReadStats: boolean
  onAction: (action: ChainAction) => void
}) {
  const nodeRef = nodeChainRef(tree, node)
  const shown = chainById(chains, nodeRef?.id)
  const [selectedVersionId, setSelectedVersionId] = useState('')
  const versions = shown ? versionsOf(chains, { kind: shown.scope_kind, ref: shown.scope_ref }) : []
  const active = versions.find((version) => version.id === selectedVersionId) ?? versions.find((version) => version.id === nodeRef?.id) ?? versions.at(-1) ?? null
  const statsQuery = useApprovalStats(undefined, { enabled: canReadStats && active !== null })
  const roleName = (roleId: string) => roles.find((role) => role.id === roleId)?.name_ar ?? 'دور المحطة'
  const title = node.kind === 'client' ? tree.client.name_ar : scopeNameOf(tree, node)
  const levelLabel = node.kind === 'client' ? 'العميل' : node.kind === 'site' ? 'الموقع' : 'القسم'
  const own = hasOwnChain(tree, node)
  const inheritedFrom = shown && node.kind !== 'client' && shown.scope_kind !== node.kind ? shown : null
  const canEnd = node.kind !== 'client' && own && active !== null && active.scope_kind === node.kind && active.valid_to === null
  const canRemove = node.kind !== 'client' && own && active !== null && active.scope_kind === node.kind

  return (
    <div className="space-y-3" data-testid={TESTIDS.a14.detail} data-node-kind={node.kind}>
      <div>
        <div className="text-sm font-bold" data-testid={TESTIDS.a14.nodeTitle}>{levelLabel} «{title}»</div>
        {inheritedFrom && (
          <p data-testid={TESTIDS.a14.inheritedNote} className="mt-1 text-xs text-slate-600">
            تُعرض سلسلة مُورَثة من {CHAIN_SCOPE_LABEL_AR[inheritedFrom.scope_kind]}: «{inheritedFrom.name_ar}»
          </p>
        )}
      </div>

      {!shown && node.kind === 'client' && (
        <div className="rounded border border-dashed border-slate-300 p-6 text-center text-sm text-slate-500">
          <p data-testid={TESTIDS.a14.noChain}>لا توجد سلسلة اعتماد افتراضية لهذا العميل.</p>
        </div>
      )}

      {!shown && node.kind !== 'client' && (
        <Callout tone="red" title="بلا سلسلة اعتماد سارية" data-testid={TESTIDS.a14.noChain}>
          لا تُرسل كشوف {node.kind === 'department' ? 'هذا القسم' : 'أقسام هذا الموقع'} إلى الاعتماد قبل إعداد سلسلة له أو للمستوى الأعلى.
          {canUpdate && (
            <Button data-testid={TESTIDS.a14.createOverride} className="mt-2" variant="secondary" icon={<Plus className="h-4 w-4" />} onClick={() => onAction({ kind: 'create-override', node: node as Exclude<TreeNode, { kind: 'client' }>, inherited: null })}>إنشاء سلسلة خاصة</Button>
          )}
        </Callout>
      )}

      {shown && active && (
        <>
          {active.governed_department_count === 0 && (
            <Callout tone="slate" data-testid={TESTIDS.a14.governsNone}>لا تحكم هذه السلسلة أي قسم حالياً (كل الأقسام لها سلاسل خاصة)</Callout>
          )}
          <p className="text-sm font-semibold" data-testid={TESTIDS.a14.chainName}>{active.name_ar}</p>
          <ol className="grid grid-cols-1 gap-1 md:grid-cols-2" data-testid={TESTIDS.a14.versions}>
            {versions.map((version) => (
              <li key={version.id}>
                <button
                  type="button"
                  data-testid={TESTIDS.a14.version}
                  data-row-key={version.id}
                  aria-pressed={active.id === version.id}
                  className={`w-full rounded border p-2 text-start text-sm ${active.id === version.id ? 'border-blue-400 bg-blue-50' : 'border-slate-200 bg-white hover:bg-slate-50'}`}
                  onClick={() => setSelectedVersionId(version.id)}
                >
                  <span className="block font-semibold">سارية من {fmtDate(version.valid_from)}</span>
                  <span className="block text-xs text-slate-500">{version.valid_to ? `حتى ${fmtDate(version.valid_to)}` : 'سارية حالياً'}</span>
                </button>
              </li>
            ))}
          </ol>

          {active.warnings.includes('single_person_chain') && (
            <Callout tone="amber" title="تنبيه: شخص واحد مؤهل للمسار كله">
              قد يُحتسب اعتماد الشخص نفسه لأكثر من محطة متتابعة.
            </Callout>
          )}
          <ol className="space-y-2">
            {active.stations.map((station, index) => {
              const stats = statsQuery.data?.stations.find((stat) => stat.station_id === station.id)
              const next = routeDestinations(stationDrafts(active, false), index).map((destination) => roleName(destination.role_id))
              return (
                <li key={station.id} className="rounded border border-slate-200 bg-white p-3">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <strong>{roleName(station.role_id)}</strong>
                    <div className="flex flex-wrap gap-1.5">
                      <span className="rounded bg-slate-100 px-2 py-0.5 text-xs">{station.required ? 'مطلوبة' : 'يمكن تخطيها'}</span>
                      <span className="rounded bg-slate-100 px-2 py-0.5 text-xs">{station.allows_dual ? 'موافقتان' : station.rotating ? 'اعتماد بالتناوب' : 'اعتماد واحد'}</span>
                      {station.turnaround_sla_hours && <span className="rounded bg-amber-50 px-2 py-0.5 text-xs">المهلة {station.turnaround_sla_hours} ساعة</span>}
                      {stats && <span className="rounded bg-blue-50 px-2 py-0.5 text-xs">قيد الاعتماد: <Num value={stats.in_flight} kind="int" /></span>}
                      {stats && <span className="rounded bg-red-50 px-2 py-0.5 text-xs">تجاوزت المهلة: <Num value={stats.past_sla} kind="int" /></span>}
                    </div>
                  </div>
                  <p className="mt-2 text-xs text-slate-600">من {roleName(station.role_id)}: {next.length ? next.join(' · ') : 'لا توجد محطة تالية'}</p>
                  {station.station_kind === 'client_rep' && active.unstaffed_client_station_ids?.includes(station.id) && (
                    <p data-testid={TESTIDS.a14.unstaffedClientRepStationWarning} className="mt-2 rounded border border-amber-300 bg-amber-50 p-2 text-xs text-amber-900">
                      لا يوجد حساب نشط ومرتبط لممثل العميل وله نطاق بيانات يسمح له بالاعتماد لدى هذا العميل.
                    </p>
                  )}
                </li>
              )
            })}
          </ol>

          {canUpdate && (
            <div className="flex flex-wrap gap-2">
              {active.valid_to === null && <Button data-testid={TESTIDS.a14.editLive} variant="secondary" icon={<Save className="w-4 h-4" />} onClick={() => onAction({ kind: 'live', chain: active })}>تعديل خصائص المحطات الحالية</Button>}
              <Button data-testid={TESTIDS.a14.fork} variant="secondary" icon={<Save className="w-4 h-4" />} onClick={() => onAction({ kind: 'fork', chain: active })}>إنشاء إصدار جديد</Button>
              {canEnd && <Button data-testid={TESTIDS.a14.endOverride} variant="secondary" icon={<X className="w-4 h-4" />} onClick={() => onAction({ kind: 'end', chain: active, replaces: replacedLevel(tree, node) })}>إنهاء التخصيص</Button>}
              {canRemove && <Button data-testid={TESTIDS.a14.removeOverride} variant="ghost" icon={<Trash2 className="w-4 h-4" />} onClick={() => onAction({ kind: 'remove', chain: active })}>حذف السلسلة الخاصة</Button>}
              {!own && node.kind !== 'client' && <Button data-testid={TESTIDS.a14.createOverride} variant="secondary" icon={<Plus className="h-4 w-4" />} onClick={() => onAction({ kind: 'create-override', node: node as Exclude<TreeNode, { kind: 'client' }>, inherited: shown })}>إنشاء سلسلة خاصة</Button>}
            </div>
          )}
        </>
      )}
    </div>
  )
}
