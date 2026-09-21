import type { ScopeName, TargetingOp } from '@tajwal/contracts'
export { TARGETING_ATTR_LABEL_AR as ATTR_LABEL_AR, RULE_KIND_LABEL_AR as KIND_LABEL_AR } from '@tajwal/contracts'

/**
 * Arabic vocabulary for A-10 — display strings only. Every VALUE these key off
 * (`TargetingAttr`, `TargetingOp`, `RuleKind`, `ScopeName`) is a closed set from
 * `@tajwal/contracts`; nothing here adds or removes a member of any of those sets,
 * it only names them for the screen.
 */
export const OP_LABEL_AR: Record<TargetingOp, string> = {
  eq: 'يساوي',
  in: 'ضمن قائمة',
  not_in: 'ليس ضمن',
  between: 'بين',
  has: 'يملك',
  lacks: 'لا يملك',
}

/** `ScopeName` → the word third meeting §4.2 and the prototype already use. */
export const SCOPE_LABEL_AR: Record<ScopeName, string> = {
  system: 'نظام',
  client: 'عميل',
  commercial_contract: 'عقد تجاري',
  site: 'موقع',
  department: 'قسم',
  period: 'فترة',
  person: 'شخص',
  record: 'سجل',
}
