import { useState } from 'react'
import { useSearchParams } from 'react-router-dom'
import { Plus, Workflow } from 'lucide-react'
import { useMe } from '../../api/auth'
import {
  useApprovalChainEditorOptions,
  useApprovalChainTree,
  useApprovalChains,
  useChainCoverage,
} from '../../api/approval-routing'
import { TESTIDS } from '../../testids'
import { Page } from '../../ui/Page'
import { Card, Callout } from '../../ui/Card'
import { Button } from '../../ui/Button'
import { Field } from '../../ui/Field'
import { SearchSelect } from '../../ui/SearchSelect'
import type { ApprovalChainWithStations, ChainCoverageRow } from '@tajwal/contracts'
import type { ScreenDef } from '../../nav/screens'
import { findDepartment, findSite, scopeNameOf, stationDrafts, type ScopeRef, type TreeNode } from './approval-chains/model'
import { ChainTree } from './approval-chains/ChainTree'
import { ChainDetail, type ChainAction } from './approval-chains/ChainDetail'
import { ChainEditor, type EditorState } from './approval-chains/ChainEditor'
import { EndOverrideDialog, RemoveOverrideDialog } from './approval-chains/OverrideDialogs'
import { CoveragePanel } from './approval-chains/CoveragePanel'

function nodeKeyOf(node: TreeNode): string {
  return node.kind === 'client' ? 'client' : `${node.kind}:${node.id}`
}

/**
 * A-14 «سلاسل الاعتماد» (PD-720). A client's inheritance tree on the left, the selected node's chain
 * on the right, and the coverage list of departments with no valid chain underneath. The selection
 * lives in the URL (`client`, `site`, `department`), so another screen can open a department's row.
 */
export default function Screen({ screen }: { screen: ScreenDef }) {
  const me = useMe()
  const canRead = me.data?.permissions.includes('workflow.approval_chain.read') === true
  const canUpdate = me.data?.permissions.includes('workflow.approval_chain.update') === true
  const canReadStats = me.data?.permissions.includes('workflow.approval.read') === true
  const [params, setParams] = useSearchParams()
  const clientParam = params.get('client') ?? ''
  const siteParam = params.get('site') ?? ''
  const departmentParam = params.get('department') ?? ''

  const optionsQuery = useApprovalChainEditorOptions(canRead)
  const coverageQuery = useChainCoverage(canRead)
  const coverageRows = coverageQuery.data?.rows ?? []
  // A department link may name only the department (payroll close): its client is the coverage row's.
  const clientId = clientParam || coverageRows.find((row) => row.department_id === departmentParam)?.client_id || ''
  const treeQuery = useApprovalChainTree(clientId || undefined, undefined)
  const chainsQuery = useApprovalChains(clientId || undefined, 1, 200)
  const chains = chainsQuery.data?.rows ?? []
  const tree = treeQuery.data
  const clientOptions = (optionsQuery.data?.clients ?? []).map((client) => ({ value: client.id, label: client.name_ar }))

  const requestedNode: TreeNode = departmentParam ? { kind: 'department', id: departmentParam } : siteParam ? { kind: 'site', id: siteParam } : { kind: 'client' }
  // A node the tree does not know falls back to the client, so a stale link never offers a wrong chain.
  const node: TreeNode = !tree ? { kind: 'client' }
    : requestedNode.kind === 'department' && findDepartment(tree, requestedNode.id) ? requestedNode
    : requestedNode.kind === 'site' && findSite(tree, requestedNode.id) ? requestedNode
    : { kind: 'client' }

  const [editor, setEditor] = useState<EditorState | null>(null)
  const [endState, setEndState] = useState<{ chain: ApprovalChainWithStations; replaces: 'site' | 'client' | null } | null>(null)
  const [removeState, setRemoveState] = useState<ApprovalChainWithStations | null>(null)
  const [notice, setNotice] = useState('')

  function setClient(id: string) {
    setParams(id ? { client: id } : {})
  }

  function selectNode(next: TreeNode, client = clientId) {
    const search = new URLSearchParams()
    if (client) search.set('client', client)
    if (next.kind === 'site') search.set('site', next.id)
    if (next.kind === 'department') search.set('department', next.id)
    setParams(search)
  }

  function scopeOf(kind: TreeNode['kind'], id: string, name: string): ScopeRef | null {
    return kind === 'client' ? { kind: 'client', id: clientId, name } : kind === 'site' ? { kind: 'site', id, name } : { kind: 'department', id, name }
  }

  // The client-level create, as the screen has always offered it beside the client picker.
  function createClientChain() {
    if (!tree) return
    const scope = scopeOf('client', clientId, tree.client.name_ar)
    if (scope) setEditor({ mode: 'create', clientId, scope, scopeChoices: [scope], prefill: null })
  }

  function handleAction(action: ChainAction) {
    if (!tree) return
    if (action.kind === 'fork') return setEditor({ mode: 'fork', chain: action.chain })
    if (action.kind === 'live') return setEditor({ mode: 'live', chain: action.chain })
    if (action.kind === 'end') return setEndState({ chain: action.chain, replaces: action.replaces })
    if (action.kind === 'remove') return setRemoveState(action.chain)
    const scope = scopeOf(action.node.kind, action.node.id, scopeNameOf(tree, action.node))
    if (!scope) return
    setEditor({
      mode: 'create',
      clientId,
      scope,
      scopeChoices: [scope],
      prefill: action.inherited ? stationDrafts(action.inherited, false) : null,
    })
  }

  // The coverage row names a department, a site and a client: the editor offers all three levels.
  function createForCoverage(row: ChainCoverageRow) {
    const scopeChoices: ScopeRef[] = [
      { kind: 'department', id: row.department_id, name: row.department_name_ar },
      { kind: 'site', id: row.site_id, name: row.site_name_ar },
      { kind: 'client', id: row.client_id, name: row.client_name_ar },
    ]
    setParams({ client: row.client_id, department: row.department_id })
    setEditor({ mode: 'create', clientId: row.client_id, scope: scopeChoices[0]!, scopeChoices, prefill: null })
  }

  function onSaved(chain: ApprovalChainWithStations) {
    setEditor(null)
    setNotice(chain.scope_kind === 'client' ? 'حُفظت سلسلة العميل.' : `حُفظت ${chain.name_ar}.`)
    if (chain.scope_kind === 'site') selectNode({ kind: 'site', id: chain.scope_ref })
    if (chain.scope_kind === 'department') selectNode({ kind: 'department', id: chain.scope_ref })
  }

  return (
    <Page screen={screen} icon={<Workflow className="w-4 h-4" />}>
      {optionsQuery.isError && <Callout tone="red" title="تعذّر تحميل خيارات السلاسل">{optionsQuery.error.messageAr || 'تعذّر الاتصال بالخادم'}</Callout>}
      {coverageQuery.isError && <Callout tone="amber" title="تعذّر تحميل تغطية الأقسام">{coverageQuery.error.messageAr || 'تعذّر الاتصال بالخادم'}</Callout>}
      {notice && <Callout tone="emerald" title={notice} />}

      <div className="grid grid-cols-1 xl:grid-cols-[minmax(0,2fr)_minmax(18rem,1fr)] gap-3">
        <Card title="سلاسل الاعتماد حسب العميل" bodyClass="space-y-3">
          <div className="flex flex-wrap items-end gap-3">
            <Field label="العميل" className="min-w-[18rem]">
              <SearchSelect
                data-testid={TESTIDS.a14.client}
                aria-label="العميل"
                value={clientId}
                options={clientOptions}
                onChange={(value) => { setNotice(''); setClient(value) }}
                emptyLabel="اختر العميل"
                clearable={false}
              />
            </Field>
            {canUpdate && clientId && tree && <Button data-testid={TESTIDS.a14.create} variant="primary" icon={<Plus className="w-4 h-4" />} onClick={createClientChain}>إنشاء سلسلة</Button>}
          </div>

          {!clientId ? (
            <p className="py-8 text-center text-sm text-slate-500">اختر عميلاً لعرض سلاسل الاعتماد.</p>
          ) : treeQuery.isError ? (
            <Callout tone="red" title="تعذّر تحميل سلاسل العميل">{treeQuery.error.messageAr || 'تعذّر الاتصال بالخادم'}</Callout>
          ) : !tree || chainsQuery.isPending ? (
            <p className="py-8 text-center text-sm text-slate-500">جارٍ تحميل السلاسل…</p>
          ) : (
            <div className="grid grid-cols-1 lg:grid-cols-[minmax(0,1fr)_minmax(0,1.3fr)] gap-3">
              <ChainTree tree={tree} selected={node} onSelect={(next) => { setNotice(''); selectNode(next) }} />
              <ChainDetail
                key={nodeKeyOf(node)}
                tree={tree}
                node={node}
                chains={chains}
                roles={optionsQuery.data?.roles ?? []}
                canUpdate={canUpdate}
                canReadStats={canReadStats}
                onAction={handleAction}
              />
            </div>
          )}
        </Card>

        <Card title="أقسام بلا سلسلة سارية" bodyClass="space-y-2">
          {coverageQuery.isPending ? (
            <p className="text-sm text-slate-500">جارٍ تحميل التغطية…</p>
          ) : (
            <CoveragePanel
              rows={coverageRows}
              canUpdate={canUpdate}
              onCreate={createForCoverage}
              onOpen={(row) => { setNotice(''); setParams({ client: row.client_id, department: row.department_id }) }}
            />
          )}
        </Card>
      </div>

      {editor && (
        <ChainEditor state={editor} canUpdate={canUpdate} onClose={() => setEditor(null)} onSaved={onSaved} />
      )}
      {endState && tree && (
        <EndOverrideDialog
          chain={endState.chain}
          replaces={endState.replaces}
          onClose={() => setEndState(null)}
          onDone={() => { setEndState(null); setNotice('أُنهي التخصيص من التاريخ المحدّد.') }}
        />
      )}
      {removeState && (
        <RemoveOverrideDialog
          chain={removeState}
          onClose={() => setRemoveState(null)}
          onDone={() => { setRemoveState(null); setNotice('حُذفت السلسلة الخاصة.') }}
        />
      )}
    </Page>
  )
}
