import type { ApprovalChainRef, ApprovalChainTreeResponse } from '@tajwal/contracts'
import { TESTIDS } from '../../../testids'
import { Badge, type Tone } from '../../../ui/Badge'
import { fmtDate } from '../../../lib/format'
import type { TreeNode } from './model'

function validityAr(chain: ApprovalChainRef): string {
  return `سارية من ${fmtDate(chain.valid_from)}${chain.valid_to ? ` حتى ${fmtDate(chain.valid_to)}` : ''}`
}

function nodeKey(node: TreeNode): string {
  return node.kind === 'client' ? 'client' : `${node.kind}:${node.id}`
}

type Badged = { text: string; tone: Tone }

function NodeButton({ node, selected, onSelect, title, subtitle, badges, className }: {
  node: TreeNode
  selected: boolean
  onSelect: (node: TreeNode) => void
  title: string
  subtitle?: string
  badges: Badged[]
  className?: string
}) {
  return (
    <button
      type="button"
      data-testid={TESTIDS.a14.treeNode}
      data-row-key={nodeKey(node)}
      data-node-kind={node.kind}
      aria-pressed={selected}
      onClick={() => onSelect(node)}
      className={`w-full rounded border p-2 text-start text-sm ${selected ? 'border-blue-400 bg-blue-50' : 'border-slate-200 bg-white hover:bg-slate-50'} ${className ?? ''}`}
    >
      <span className="block font-semibold">{title}</span>
      {subtitle && <span className="block text-xs text-slate-500">{subtitle}</span>}
      {badges.length > 0 && (
        <span className="mt-1 flex flex-wrap gap-1">
          {badges.map((badge) => <Badge key={badge.text} tone={badge.tone} data-testid={TESTIDS.a14.nodeBadge}>{badge.text}</Badge>)}
        </span>
      )}
    </button>
  )
}

/**
 * The inheritance tree of one client (PD-720 §5): the client's default chain, then each site
 * (own chain or inherited), then each department (its effective chain and what it replaces).
 */
export function ChainTree({ tree, selected, onSelect }: {
  tree: ApprovalChainTreeResponse
  selected: TreeNode
  onSelect: (node: TreeNode) => void
}) {
  const clientChain = tree.client.chain
  const isSelected = (node: TreeNode) => nodeKey(node) === nodeKey(selected)
  return (
    <div className="space-y-2" data-testid={TESTIDS.a14.tree}>
      <NodeButton
        node={{ kind: 'client' }}
        selected={isSelected({ kind: 'client' })}
        onSelect={onSelect}
        title={tree.client.name_ar}
        subtitle={clientChain ? `${clientChain.name_ar} · ${clientChain.station_count} محطات · ${validityAr(clientChain)}` : undefined}
        badges={clientChain ? [] : [{ text: 'لا توجد سلسلة افتراضية للعميل', tone: 'red' }]}
      />
      {tree.sites.map((site) => (
        <div key={site.id} className="ms-4 space-y-2 border-s-2 border-slate-200 ps-3">
          <NodeButton
            node={{ kind: 'site', id: site.id }}
            selected={isSelected({ kind: 'site', id: site.id })}
            onSelect={onSelect}
            title={site.name_ar}
            badges={siteBadges(site, clientChain)}
          />
          {site.departments.map((department) => (
            <div key={department.id} className="ms-4">
              <NodeButton
                node={{ kind: 'department', id: department.id }}
                selected={isSelected({ kind: 'department', id: department.id })}
                onSelect={onSelect}
                title={department.name_ar}
                badges={departmentBadges(department)}
              />
            </div>
          ))}
        </div>
      ))}
    </div>
  )
}

function siteBadges(site: ApprovalChainTreeResponse['sites'][number], clientChain: ApprovalChainRef | null): Badged[] {
  if (site.own_chain) {
    const replaces = site.overrides === 'client' ? [{ text: 'تحل محل سلسلة العميل', tone: 'amber' as const }] : []
    return [{ text: 'سلسلة خاصة بالموقع', tone: 'blue' }, ...replaces]
  }
  return clientChain ? [{ text: 'تتبع سلسلة العميل', tone: 'slate' }] : [{ text: 'بلا سلسلة', tone: 'red' }]
}

function departmentBadges(department: ApprovalChainTreeResponse['sites'][number]['departments'][number]): Badged[] {
  const badges: Badged[] = []
  if (department.own_chain) {
    badges.push({ text: 'سلسلة خاصة بالقسم', tone: 'blue' })
    if (department.overrides === 'site') badges.push({ text: 'تحل محل سلسلة الموقع', tone: 'amber' })
    if (department.overrides === 'client') badges.push({ text: 'تحل محل سلسلة العميل', tone: 'amber' })
  } else if (department.effective.source === 'site') {
    badges.push({ text: 'تتبع سلسلة الموقع', tone: 'slate' })
  } else if (department.effective.source === 'client') {
    badges.push({ text: 'تتبع سلسلة العميل', tone: 'slate' })
  } else {
    badges.push({ text: 'بلا سلسلة', tone: 'red' })
  }
  if (department.effective.chain && !department.effective.valid) badges.push({ text: 'السلسلة المطبّقة غير صالحة', tone: 'red' })
  return badges
}
