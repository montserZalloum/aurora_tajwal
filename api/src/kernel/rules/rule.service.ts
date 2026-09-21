import {
  DOMAIN_ERROR_CODES,
  DomainError,
  RULE_KINDS,
  RULE_KIND_LABEL_AR,
  RULE_SET_STATUS_LABEL_AR,
  SCOPE_NAME_BY_LEVEL,
  TARGETING_ATTRS,
  COMPLETENESS_PARAMETER_LABEL_AR,
  ruleFieldPathLabelAr,
  targetingAttrLabelAr,
  scopeLevelOf,
  targetingSchema,
  type FieldError,
  type RuleKind,
  type ScopeLevel,
  type Targeting,
} from '@tajwal/contracts'
import type { RuleRow, RuleSetRow, TemplateRow } from './index.js'

type JsonSchemaType = 'string' | 'boolean' | 'integer' | 'number' | 'array' | 'object'

const JSON_SCHEMA_TYPE_LABEL_AR = {
  string: 'نص',
  boolean: 'منطقي',
  integer: 'عدد صحيح',
  number: 'عدد',
  array: 'قائمة',
  object: 'كائن',
} satisfies Record<JsonSchemaType, string>

/**
 * Save-time validation for rules (spec §2.1, §4) — the checks that keep a rule
 * that reached the table well formed, so the resolver, the completeness check and
 * the dry run never see anything else:
 *
 *   - the targeting is in the CLOSED grammar (the same `targetingSchema` the A-10
 *     form validates with — one spelling of the grammar, not two);
 *   - `scope_level` equals `scopeLevelOf(targeting)`, so a person rule cannot be
 *     filed at system level to duck a conflict;
 *   - the parameters validate against the schema STORED ON THE TEMPLATE ROW —
 *     not the contracts source — because a new template version can add a
 *     parameter without a redeploy, and a draft adopting v2 must pass with it.
 *
 * Every failure is ValidationFailed (422) with `details.fields: FieldError[]`
 * (PD-24), every field named, so the editor can bind errors to inputs instead of
 * making an author fix one field per round trip.
 */

function validationFailed(fields: FieldError[]): DomainError {
  return new DomainError({
    code: DOMAIN_ERROR_CODES.ValidationFailed,
    status: 422,
    messageAr: `فشل التحقق من صحة القاعدة: ${fields.map((field) => ruleFieldPathLabelAr(field.path)).join('، ')}`,
    messageEn:
      'rule failed validation: ' +
      fields.map((field) => `${field.path}: ${field.message_en}`).join('; '),
    details: { fields },
  })
}

/** Every condition-shaped node in a raw targeting tree, with its dotted path. */
function collectConditions(
  node: unknown,
  path: string,
  found: Array<{ attr: unknown; path: string }>,
): void {
  if (typeof node !== 'object' || node === null || Array.isArray(node)) return
  const record = node as Record<string, unknown>
  if ('attr' in record) {
    found.push({ attr: record.attr, path })
    return
  }
  if (Array.isArray(record.all)) {
    record.all.forEach((child, index) => collectConditions(child, `${path}.all.${index}`, found))
  }
  if (Array.isArray(record.any)) {
    record.any.forEach((child, index) => collectConditions(child, `${path}.any.${index}`, found))
  }
  if ('not' in record) collectConditions(record.not, `${path}.not`, found)
}

/**
 * Parses raw JSON into a valid Targeting, or throws naming what is wrong.
 *
 * The attribute walk runs before the schema on purpose: a condition on an
 * attribute outside the closed set is THE failure this layer exists to report
 * well (an open set is how the completeness check loses the ability to enumerate
 * cohorts — third meeting §5.3), and it deserves a message that names the
 * attribute, not a generic enum complaint.
 */
export function assertValidTargeting(raw: unknown): Targeting {
  const conditions: Array<{ attr: unknown; path: string }> = []
  collectConditions(raw, 'targeting', conditions)
  const unknownAttributes: FieldError[] = []
  for (const { attr, path } of conditions) {
    if (typeof attr !== 'string' || !(TARGETING_ATTRS as readonly string[]).includes(attr)) {
      unknownAttributes.push({
        path: `${path}.attr`,
        code: 'unknown_attribute',
        message_en: `attribute ${JSON.stringify(attr)} is not in the closed targeting set (${TARGETING_ATTRS.join(', ')})`,
        message_ar: `${targetingAttrLabelAr(String(attr))} ليست ضمن مجموعة الاستهداف المغلقة`,
      })
    }
  }
  if (unknownAttributes.length > 0) throw validationFailed(unknownAttributes)

  const parsed = targetingSchema.safeParse(raw)
  if (!parsed.success) {
    throw validationFailed(
      parsed.error.issues.map((issue) => {
        const received =
          'input' in issue &&
          (typeof issue.input === 'string' ||
            typeof issue.input === 'number' ||
            typeof issue.input === 'boolean')
            ? ` (received ${JSON.stringify(issue.input)})`
            : ''
        return {
          path: ['targeting', ...issue.path.map(String)].join('.'),
          code: issue.code,
          message_en: `${issue.message}${received}`,
          message_ar: 'صياغة الاستهداف غير صالحة',
        }
      }),
    )
  }
  return parsed.data
}

/**
 * scope_level is DECLARED by the author and VALIDATED here: it must equal the
 * most specific scope attribute in the targeting. Resolution orders candidates by
 * (scope_level DESC, priority DESC), so a rule filed too low is silently demoted
 * below the rule it was meant to beat, and one filed too high outranks decisions
 * it should never shadow. The message names both levels by name — an author
 * reading "expected 6, got 0" has to find the table before they can fix anything.
 */
export function assertScopeMatches(declared: ScopeLevel, targeting: Targeting): void {
  const declaredName = SCOPE_NAME_BY_LEVEL[declared]
  if (declaredName === undefined) {
    throw validationFailed([
      {
        path: 'scope_level',
        code: 'out_of_range',
        message_en: `scope_level must be an integer between 0 (system) and 7 (record); got ${declared}`,
        message_ar: `مستوى النطاق يجب أن يكون بين 0 و 7؛ ورد ${declared}`,
      },
    ])
  }
  const implied = scopeLevelOf(targeting)
  if (implied !== declared) {
    throw validationFailed([
      {
        path: 'scope_level',
        code: 'scope_mismatch',
        message_en:
          `scope_level is declared as "${declaredName}" (${declared}) but the targeting implies ` +
          `"${SCOPE_NAME_BY_LEVEL[implied]}" (${implied}); the declared scope must equal the most ` +
          'specific scope attribute in the targeting',
        message_ar: `مستوى النطاق المُعلن "${declaredName}" لا يطابق نطاق الاستهداف "${SCOPE_NAME_BY_LEVEL[implied]}"`,
      },
    ])
  }
}

export function assertKnownKind(kind: string): asserts kind is RuleKind {
  if (!(RULE_KINDS as readonly string[]).includes(kind)) {
    throw validationFailed([
      {
        path: 'kind',
        code: 'unknown_kind',
        message_en: `kind ${JSON.stringify(kind)} is not one of the ${RULE_KINDS.length} registered rule kinds`,
        message_ar: 'نوع القاعدة المحدد غير مسجّل',
      },
    ])
  }
}

function matchesJsonType(type: string, value: unknown): boolean {
  switch (type) {
    case 'string':
      return typeof value === 'string'
    case 'boolean':
      return typeof value === 'boolean'
    case 'integer':
      return typeof value === 'number' && Number.isInteger(value)
    case 'number':
      return typeof value === 'number' && Number.isFinite(value)
    case 'array':
      return Array.isArray(value)
    case 'object':
      return typeof value === 'object' && value !== null && !Array.isArray(value)
    default:
      return true
  }
}

/**
 * Validates a rule's parameters against the template row's `parameter_schema`.
 * Unknown parameters are rejected when the schema is closed
 * (`additionalProperties: false`) — a parameter no template reads is a parameter
 * the author believes is doing something, and it will change nothing. Every bad
 * field is reported in one pass.
 *
 * Omitted parameters are NOT errors: guardrail 1 gives every parameter a default,
 * and the resolver merges the rule's parameters over the template's. Requiring a
 * restated default here would produce a copy that stops tracking the template.
 */
export function assertParametersValid(template: TemplateRow, parameters: unknown): void {
  if (typeof parameters !== 'object' || parameters === null || Array.isArray(parameters)) {
    throw validationFailed([
      {
        path: 'parameters',
        code: 'invalid_type',
        message_en: 'parameters must be an object keyed by parameter name',
        message_ar: 'يجب أن تكون المعاملات كائناً مفهرساً بأسماء المعاملات',
      },
    ])
  }
  const schema = template.parameterSchema as {
    properties?: Record<string, { type?: string }>
    additionalProperties?: unknown
  }
  const properties = schema.properties ?? {}
  const closed = schema.additionalProperties === false
  const templateName = `template ${template.kind}.${template.code} v${template.templateVersion}`

  const errors: FieldError[] = []
  for (const [key, value] of Object.entries(parameters)) {
    const property = properties[key]
    if (property === undefined) {
      if (closed) {
        errors.push({
          path: `parameters.${key}`,
          code: 'unknown_parameter',
          message_en: `parameter "${key}" is not declared by ${templateName}`,
          message_ar: `المعامل «${COMPLETENESS_PARAMETER_LABEL_AR[key as keyof typeof COMPLETENESS_PARAMETER_LABEL_AR] ?? 'المعامل'}» غير معرّف في هذا القالب`,
        })
      }
      continue
    }
    if (property.type !== undefined && !matchesJsonType(property.type, value)) {
      errors.push({
        path: `parameters.${key}`,
        code: 'invalid_type',
        message_en: `parameter "${key}" must be of type ${property.type} (${templateName})`,
        message_ar: `المعامل «${COMPLETENESS_PARAMETER_LABEL_AR[key as keyof typeof COMPLETENESS_PARAMETER_LABEL_AR] ?? 'المعامل'}» يجب أن يكون من نوع ${JSON_SCHEMA_TYPE_LABEL_AR[property.type as JsonSchemaType] ?? 'بيانات صالحة'}`,
      })
    }
  }
  if (errors.length > 0) throw validationFailed(errors)
}

/**
 * INV-15 at the service layer: a 409 with a code, raised BEFORE the write, so the
 * UI gets something it can turn into the «مقفل» locked state (DS-59) rather than
 * a bubbled-up Postgres restrict_violation. The trigger stays the backstop; this
 * is the polite front door. `dry_run_ready` is still writable — the freeze starts
 * at activation, same as the trigger.
 */
export function assertSetWritable(set: RuleSetRow): void {
  if (set.status === 'draft' || set.status === 'dry_run_ready') return
  throw new DomainError({
    code: DOMAIN_ERROR_CODES.RuleSetFrozen,
    status: 409,
    messageAr: `مجموعة القواعد بحالة ${RULE_SET_STATUS_LABEL_AR[set.status]} ولا يمكن تعديلها (INV-15) — انسخها إلى مسودة جديدة`,
    messageEn: `rule set ${set.id} is ${set.status} and immutable (INV-15); fork it instead`,
    details: { ruleSetId: set.id, status: set.status },
  })
}

/**
 * The whole save-time battery, in the order the failures should surface: a frozen
 * set refuses before any payload complaint (INV-15), then the kind, the targeting
 * grammar, the scope declaration, the template reference, and finally the
 * parameters. Returns the parsed targeting so the caller stores the normalised
 * tree, not the raw JSON.
 */
export function assertRuleSaveable(
  set: RuleSetRow,
  rule: Omit<RuleRow, 'ruleSetId'>,
  template: TemplateRow | undefined,
): Targeting {
  assertSetWritable(set)
  assertKnownKind(rule.kind)
  const targeting = assertValidTargeting(rule.targeting)
  assertScopeMatches(rule.scopeLevel, targeting)
  if (template === undefined) {
    throw validationFailed([
      {
        path: 'templateId',
        code: 'unknown_template',
        message_en:
          `the requested template does not exist (template reference ${rule.templateId}) — ` +
          'a rule must point at a registered template version',
        message_ar: 'القالب المطلوب غير موجود',
      },
    ])
  }
  if (template.kind !== rule.kind) {
    throw validationFailed([
      {
        path: 'templateId',
        code: 'kind_mismatch',
        message_en:
          `template ${template.kind}.${template.code} v${template.templateVersion} does not ` +
          `implement kind ${rule.kind}`,
        message_ar: `القالب ${RULE_KIND_LABEL_AR[template.kind]} لا ينفّذ نوع القاعدة ${RULE_KIND_LABEL_AR[rule.kind]}`,
      },
    ])
  }
  assertParametersValid(template, rule.parameters)
  return targeting
}
