import type { SemanticFieldRow } from '@tajwal/contracts'
import type { ScopeContext } from '../../kernel/iam/index.js'

/**
 * The ONE field-visibility resolution for the reporting surface (R-10/W3-4).
 * `/semantic-fields`, the query builder, the definition validator and the exporters
 * all read a field's effective state through this function — a caller's
 * `fieldVisibility[entity][field]`, defaulting to visible when the field carries no
 * binding. Hidden fields are dropped, masked fields are projected to the mask.
 */
export function visibilityOf(field: SemanticFieldRow, ctx: ScopeContext): 'visible' | 'masked' | 'hidden' {
  if (!field.visibility_entity || !field.visibility_field) return 'visible'
  return ctx.fieldVisibility?.[field.visibility_entity]?.[field.visibility_field] ?? 'visible'
}
