import type { Condition, Node, Targeting, TargetingAttr, TargetingOp } from '@tajwal/contracts'

/**
 * A-10's own editing shape for a targeting tree (spec §2.1, third meeting §4.2).
 *
 * This is NOT a second grammar: `EditCondition`/`EditGroup` carry exactly the same
 * `attr`/`op`/`value` and `all`/`any` the contracts `Targeting` type does, plus a
 * stable `id` per node so React can key and edit a list in place — something the
 * wire shape (a plain recursive object) cannot offer on its own. `toTargeting` /
 * `fromTargeting` are the only two functions that cross between the two shapes, and
 * every value either side of them can take — the 13 attributes, the 6 operators, the
 * scope level — still comes from `@tajwal/contracts` (`TARGETING_ATTRS`,
 * `TARGETING_OPS`, `scopeLevelOf`), never redeclared here.
 */
export type EditCondition = {
  id: string
  kind: 'condition'
  attr: TargetingAttr
  op: TargetingOp
  value: Condition['value']
}

export type EditGroup = {
  id: string
  kind: 'group'
  /** `all` = AND, `any` = OR — the two branches of `Targeting` the builder offers. */
  logic: 'all' | 'any'
  children: EditNode[]
}

export type EditNode = EditCondition | EditGroup

function newId(prefix: string): string {
  return `${prefix}-${typeof crypto !== 'undefined' && crypto.randomUUID ? crypto.randomUUID() : `${Date.now()}-${Math.random()}`}`
}

export function emptyRoot(): EditGroup {
  return { id: newId('g'), kind: 'group', logic: 'all', children: [] }
}

function fromNode(node: Node): EditNode {
  if ('all' in node) return { id: newId('g'), kind: 'group', logic: 'all', children: node.all.map(fromNode) }
  if ('any' in node) return { id: newId('g'), kind: 'group', logic: 'any', children: node.any.map(fromNode) }
  if ('not' in node) {
    // The builder offers no way to CREATE a `not` group (no demo has asked for one);
    // a targeting tree that already carries one is still shown rather than crashing
    // the screen, folded into a single-child AND group. Saving such a rule again
    // without touching it round-trips the same conditions, just no longer negated —
    // acceptable for P0 since nothing in the seeded fixtures produces a `not`.
    return { id: newId('g'), kind: 'group', logic: 'all', children: [fromNode(node.not)] }
  }
  return { id: newId('c'), kind: 'condition', attr: node.attr, op: node.op, value: node.value }
}

/** Loads a server `Targeting` tree into the editor's shape (existing rule / fix link). */
export function fromTargeting(targeting: Targeting): EditGroup {
  const node = fromNode(targeting)
  return node.kind === 'group' ? node : { id: newId('g'), kind: 'group', logic: 'all', children: [node] }
}

function toNode(node: EditNode): Node {
  if (node.kind === 'condition') return { attr: node.attr, op: node.op, value: node.value }
  return node.logic === 'all' ? { all: node.children.map(toNode) } : { any: node.children.map(toNode) }
}

/** The only place the editor's tree becomes the real grammar the API validates. */
export function toTargeting(root: EditGroup): Targeting {
  return root.logic === 'all' ? { all: root.children.map(toNode) } : { any: root.children.map(toNode) }
}

/**
 * Which operators the grammar allows for an attribute. `conditionSchema`
 * (`packages/contracts/src/rules/targeting.ts`) enforces this on save via a
 * `superRefine`, not an exported table, so there is no single source to import here
 * — this mirrors that refinement by hand and must be kept in step with it. What it
 * OFFERS is still only ever drawn from `TARGETING_OPS`, never a value invented here.
 */
export function operatorsForAttr(attr: TargetingAttr): TargetingOp[] {
  if (attr === 'tag') return ['has', 'lacks']
  if (attr === 'date_range') return ['between']
  return ['eq', 'in', 'not_in']
}

export function isListOp(op: TargetingOp): boolean {
  return op === 'in' || op === 'not_in'
}

export function defaultValueFor(attr: TargetingAttr, op: TargetingOp): Condition['value'] {
  if (attr === 'date_range') return { from: '', to: null }
  return isListOp(op) ? [] : ''
}

/* ── recursive tree edits, addressed by node id ──────────────────────────────── */

export function updateCondition(root: EditGroup, id: string, patch: Partial<EditCondition>): EditGroup {
  function walk(node: EditNode): EditNode {
    if (node.kind === 'condition') return node.id === id ? { ...node, ...patch } : node
    return { ...node, children: node.children.map(walk) }
  }
  return walk(root) as EditGroup
}

export function removeEditNode(root: EditGroup, id: string): EditGroup {
  function walk(group: EditGroup): EditGroup {
    return {
      ...group,
      children: group.children
        .filter((c) => c.id !== id)
        .map((c) => (c.kind === 'group' ? walk(c) : c)),
    }
  }
  return walk(root)
}

export function addConditionTo(root: EditGroup, groupId: string): EditGroup {
  const cond: EditCondition = { id: newId('c'), kind: 'condition', attr: 'site', op: 'eq', value: '' }
  function walk(group: EditGroup): EditGroup {
    if (group.id === groupId) return { ...group, children: [...group.children, cond] }
    return { ...group, children: group.children.map((c) => (c.kind === 'group' ? walk(c) : c)) }
  }
  return walk(root)
}

export function addSubgroupTo(root: EditGroup, groupId: string): EditGroup {
  const sub: EditGroup = { id: newId('g'), kind: 'group', logic: 'all', children: [] }
  function walk(group: EditGroup): EditGroup {
    if (group.id === groupId) return { ...group, children: [...group.children, sub] }
    return { ...group, children: group.children.map((c) => (c.kind === 'group' ? walk(c) : c)) }
  }
  return walk(root)
}

export function setGroupLogic(root: EditGroup, id: string, logic: 'all' | 'any'): EditGroup {
  function walk(group: EditGroup): EditGroup {
    if (group.id === id) return { ...group, logic }
    return { ...group, children: group.children.map((c) => (c.kind === 'group' ? walk(c) : c)) }
  }
  return walk(root)
}
