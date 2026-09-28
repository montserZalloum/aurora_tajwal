import { Plus, ListTree, Trash2 } from 'lucide-react'
import { TARGETING_ATTRS } from '@tajwal/contracts'
import type { Condition, TargetingAttr, TargetingOp } from '@tajwal/contracts'
import { Select, Input } from '../../../ui/Field'
import { Button, IconButton } from '../../../ui/Button'
import { cn } from '../../../lib/utils'
import { GRADES } from '@tajwal/seed-data'
import { defaultValueFor, isListOp, operatorsForAttr } from './targeting'
import type { EditCondition, EditGroup, EditNode } from './targeting'
import { ATTR_LABEL_AR, OP_LABEL_AR } from './vocab'
import { TESTIDS } from '../../../testids'

/**
 * The Layer-1 targeting builder (spec §2.1, third meeting §4.2). Every attribute and
 * operator on screen is the closed set from `@tajwal/contracts` — `TARGETING_ATTRS`
 * for the «الخاصية» select, `operatorsForAttr` (mirroring `conditionSchema`) for
 * «العملية» — never a list invented here.
 *
 * RE-003: the VALUE each mapped attribute offers now comes from the live database
 * (`Catalogues`, built once in `A10RuleEditor.tsx` and threaded down here), not from
 * `@tajwal/seed-data` — `api/src/kernel/identity/rule-subject.ts`'s subject vector is
 * what actually gets compared against a saved condition at resolution time, and it
 * carries the real row id for every organisational attribute (`s.id`, `department_id`,
 * `client_id`, `job_title_id`, `nationality_id`) and the real CODE for `tag`
 * (`tagCodesLateralSql`'s `t.code`) — never a `@tajwal/seed-data` id or display name
 * that happens to read the same in Arabic. `person` gets its own picker («الأشخاص»)
 * over the live person register (`usePersons`, phase 1) for the same reason: the
 * compiler's `person` condition reads `subject.person_id`, which is `person.id`, not a
 * job number — a value a payroll accountant cannot check against the person they
 * meant to exclude on its own, which is why the picker still shows a name.
 *
 * `grade` is the one attribute still on the seed catalogue, and deliberately so:
 * grades are per JOB TITLE, never global (`useJobTitleGrades`, lookups.ts — "an LP
 * welder at 40/day and an HP welder at 80/day are one title at two grades"), and this
 * builder has no job_title condition to hang a scoped grade picker off. There is no
 * flat, title-independent grade list to fetch. Left as-is, noted here rather than
 * silently "fixed" into something that still does not match a real grade id.
 */

/** One option a mapped attribute's `<Select>` offers — the real database value, and
 *  the label a person reads. Built once, from live data, in `A10RuleEditor.tsx`. */
export type AttrOption = { value: string; label: string }

/** Every mapped attribute this builder can offer live options for. Absent (not merely
 *  empty) means "not loaded yet" — `ValueControl` falls back to a freeform text input
 *  rather than rendering a `<Select>` with nothing in it. */
export type Catalogues = {
  options: Partial<Record<TargetingAttr, AttrOption[]>>
  /** The person picker's own cohort — a dedicated control, not `optionsForAttr`. */
  persons: AttrOption[]
}

/** No shared data source names attendance types; kept as a local, deterministic
 *  constant per `app/AGENTS.md` ("define it as a module-level const inside your own
 *  page file" when the shared layer has nothing for it). */
const ATTENDANCE_TYPES = ['شهري', 'شفتات', 'يوميات', 'مقطوع']

function optionsForAttr(attr: TargetingAttr, catalogues: Catalogues): AttrOption[] | undefined {
  switch (attr) {
    case 'site': return catalogues.options.site
    case 'department': return catalogues.options.department
    case 'attendance_type': return ATTENDANCE_TYPES.map((a) => ({ value: a, label: a }))
    case 'job_title': return catalogues.options.job_title
    case 'grade': return GRADES.map((g) => ({ value: g, label: g }))
    case 'nationality': return catalogues.options.nationality
    case 'client': return catalogues.options.client
    case 'tag': return catalogues.options.tag
    default: return undefined
  }
}

function ValueControl({ cond, disabled, onChange, catalogues }: {
  cond: EditCondition
  disabled: boolean
  onChange: (value: Condition['value']) => void
  catalogues: Catalogues
}) {
  const { attr, op } = cond

  if (attr === 'person') {
    const multi = isListOp(op)
    const selectedIds = Array.isArray(cond.value) ? (cond.value as string[]) : []
    const scalarId = typeof cond.value === 'string' ? cond.value : ''
    return (
      <Select
        data-testid={TESTIDS.a10.conditionValue}
        aria-label="الأشخاص"
        multiple={multi}
        disabled={disabled}
        className={multi ? 'h-24 w-64' : 'w-64'}
        value={multi ? selectedIds : scalarId}
        onChange={(e) => {
          if (multi) onChange(Array.from(e.target.selectedOptions).map((o) => o.value))
          else onChange(e.target.value)
        }}
      >
        {!multi && <option value="">— اختر شخصاً —</option>}
        {catalogues.persons.map((person) => (
          <option key={person.value} value={person.value}>{person.label}</option>
        ))}
      </Select>
    )
  }

  if (attr === 'date_range') {
    const range = cond.value && typeof cond.value === 'object' && 'from' in (cond.value as object)
      ? (cond.value as { from: string; to: string | null })
      : { from: '', to: null }
    return (
      <span className="flex items-center gap-1.5">
        <Input
          data-testid={TESTIDS.a10.conditionFrom}
          type="date" numeric aria-label="من" disabled={disabled} value={range.from}
          onChange={(e) => onChange({ from: e.target.value, to: range.to })}
        />
        <span className="text-[10px] text-slate-400">إلى</span>
        <Input
          data-testid={TESTIDS.a10.conditionTo}
          type="date" numeric aria-label="إلى" disabled={disabled} value={range.to ?? ''}
          onChange={(e) => onChange({ from: range.from, to: e.target.value || null })}
        />
      </span>
    )
  }

  const options = optionsForAttr(attr, catalogues)

  if (isListOp(op)) {
    const values = Array.isArray(cond.value) ? (cond.value as string[]) : []
    if (options) {
      return (
        <div className="flex flex-wrap gap-1 max-w-md">
          {options.map((o) => {
            const checked = values.includes(o.value)
            return (
              <button
                data-testid={TESTIDS.a10.conditionOption}
                data-row-key={o.value}
                key={o.value}
                type="button"
                disabled={disabled}
                onClick={() => onChange(checked ? values.filter((v) => v !== o.value) : [...values, o.value])}
                className={cn(
                  'text-[10px] rounded-full px-2 py-0.5 border transition disabled:opacity-50 disabled:cursor-not-allowed',
                  checked ? 'bg-blue-600 text-white border-blue-600 font-bold' : 'bg-slate-50 text-slate-500 border-slate-300 hover:bg-slate-100',
                )}
              >
                {o.label}
              </button>
            )
          })}
        </div>
      )
    }
    return (
      <Input
        data-testid={TESTIDS.a10.conditionValue}
        aria-label="القيمة" disabled={disabled} value={values.join(', ')}
        placeholder="قيم مفصولة بفاصلة"
        onChange={(e) => onChange(e.target.value.split(',').map((v) => v.trim()).filter(Boolean))}
      />
    )
  }

  const scalar = typeof cond.value === 'string' || typeof cond.value === 'number' || typeof cond.value === 'boolean'
    ? String(cond.value)
    : ''
  if (options) {
    return (
      <Select data-testid={TESTIDS.a10.conditionValue} aria-label="القيمة" className="w-44" disabled={disabled} value={scalar} onChange={(e) => onChange(e.target.value)}>
        <option value="">— اختر —</option>
        {options.map((o) => <option key={o.value} value={o.value}>{o.label}</option>)}
      </Select>
    )
  }
  return <Input data-testid={TESTIDS.a10.conditionValue} aria-label="القيمة" disabled={disabled} value={scalar} onChange={(e) => onChange(e.target.value)} />
}

function ConditionRow({ cond, disabled, onUpdate, onRemove, catalogues }: {
  cond: EditCondition
  disabled: boolean
  onUpdate: (id: string, patch: Partial<EditCondition>) => void
  onRemove: (id: string) => void
  catalogues: Catalogues
}) {
  const ops = operatorsForAttr(cond.attr)

  function changeAttr(attr: TargetingAttr) {
    const op = operatorsForAttr(attr)[0]
    onUpdate(cond.id, { attr, op, value: defaultValueFor(attr, op) })
  }
  function changeOp(op: TargetingOp) {
    onUpdate(cond.id, { op, value: defaultValueFor(cond.attr, op) })
  }

  return (
    <div data-testid={TESTIDS.a10.conditionRow} data-row-key={cond.id} className="flex items-center gap-1.5 flex-wrap bg-white border border-slate-200 rounded px-2 py-1.5">
      <Select
        data-testid={TESTIDS.a10.conditionAttribute}
        className="w-40" aria-label="الخاصية" disabled={disabled} value={cond.attr}
        onChange={(e) => changeAttr(e.target.value as TargetingAttr)}
      >
        {TARGETING_ATTRS.map((a) => <option key={a} value={a}>{ATTR_LABEL_AR[a]}</option>)}
      </Select>
      <Select
        data-testid={TESTIDS.a10.conditionOperator}
        className="w-28" aria-label="العملية" disabled={disabled} value={cond.op}
        onChange={(e) => changeOp(e.target.value as TargetingOp)}
      >
        {ops.map((o) => <option key={o} value={o}>{OP_LABEL_AR[o]}</option>)}
      </Select>
      <ValueControl cond={cond} disabled={disabled} onChange={(value) => onUpdate(cond.id, { value })} catalogues={catalogues} />
      <IconButton
        data-testid={TESTIDS.a10.removeCondition}
        type="button" icon={<Trash2 className="w-3 h-3" />} disabled={disabled}
        onClick={() => onRemove(cond.id)} className="mr-auto"
      />
    </div>
  )
}

export function GroupBox({
  group, depth, disabled, onSetLogic, onAddCondition, onAddSubgroup, onRemove, onUpdateCondition, catalogues,
}: {
  group: EditGroup
  depth: number
  disabled: boolean
  onSetLogic: (id: string, logic: 'all' | 'any') => void
  onAddCondition: (groupId: string) => void
  onAddSubgroup: (groupId: string) => void
  onRemove: (id: string) => void
  onUpdateCondition: (id: string, patch: Partial<EditCondition>) => void
  catalogues: Catalogues
}) {
  return (
    <div data-testid={TESTIDS.a10.groupRow} data-row-key={group.id} className={cn('border rounded p-2 space-y-1.5', depth === 0 ? 'border-blue-200 bg-blue-50/30' : 'border-slate-300 bg-slate-50')}>
      <div className="flex items-center justify-between gap-2">
        <div className="flex items-center gap-1.5">
          {(['all', 'any'] as const).map((l) => (
            <button
              data-testid={l === 'all' ? TESTIDS.a10.groupAll : TESTIDS.a10.groupAny}
              data-row-key={group.id}
              key={l} type="button" disabled={disabled}
              onClick={() => onSetLogic(group.id, l)}
              className={cn(
                'text-[10px] font-bold rounded px-2 py-1 border transition disabled:opacity-50 disabled:cursor-not-allowed',
                group.logic === l ? 'bg-blue-600 text-white border-blue-600' : 'bg-white text-slate-500 border-slate-300 hover:bg-slate-100',
              )}
            >
              {l === 'all' ? 'و — AND' : 'أو — OR'}
            </button>
          ))}
          <span className="text-[10px] text-slate-400">تجمع الشروط أدناه</span>
        </div>
        {depth > 0 && <IconButton data-testid={TESTIDS.a10.removeGroup} type="button" icon={<Trash2 className="w-3 h-3" />} disabled={disabled} onClick={() => onRemove(group.id)} />}
      </div>

      <div className="space-y-1.5 pr-3 border-r-2 border-slate-200">
        {group.children.length === 0 && <div className="text-[10px] text-slate-400 py-1">لا توجد شروط — أضف شرطاً</div>}
        {group.children.map((child: EditNode) => (
          child.kind === 'condition'
            ? (
              <ConditionRow
                key={child.id} cond={child} disabled={disabled}
                onUpdate={onUpdateCondition} onRemove={onRemove} catalogues={catalogues}
              />
            )
            : (
              <GroupBox
                key={child.id} group={child} depth={depth + 1} disabled={disabled}
                onSetLogic={onSetLogic} onAddCondition={onAddCondition} onAddSubgroup={onAddSubgroup}
                onRemove={onRemove} onUpdateCondition={onUpdateCondition} catalogues={catalogues}
              />
            )
        ))}
      </div>

      <div className="flex items-center gap-2">
        <Button data-testid={TESTIDS.a10.addCondition} type="button" variant="ghost" icon={<Plus className="w-3 h-3" />} disabled={disabled} onClick={() => onAddCondition(group.id)}>إضافة شرط</Button>
        {depth === 0 && (
          <Button data-testid={TESTIDS.a10.addGroup} type="button" variant="ghost" icon={<ListTree className="w-3 h-3" />} disabled={disabled} onClick={() => onAddSubgroup(group.id)}>
            إضافة مجموعة فرعية
          </Button>
        )}
      </div>
    </div>
  )
}
