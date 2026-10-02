import {
  DOMAIN_ERROR_CODES,
  DomainError,
  RULE_KINDS,
  RULE_KIND_LABEL_AR,
  RULE_SET_STATUS_LABEL_AR,
  SCOPE_NAME_BY_LEVEL,
  TARGETING_ATTRS,
  COMPLETENESS_PARAMETER_LABEL_AR,
  moneyBoundPhraseAr,
  moneyBoundViolation,
  moneyParameterBound,
  ruleFieldPathLabelAr,
  targetingAttrLabelAr,
  scopeLevelOf,
  targetingSchema,
  type FieldError,
  type Node as TargetingNode,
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
    case 'null':
      return value === null
    default:
      return true
  }
}

/** The subset of JSON Schema (draft 2020-12) keywords `z.toJSONSchema()` emits for
 *  this codebase's rule-template parameter schemas — every keyword that shows up in
 *  `packages/contracts/src/rules/templates/*.ts` or `api/db/seed/templates.ts`'s
 *  frozen `HISTORICAL_TEMPLATE_SCHEMAS`, and nothing beyond that closed set. This is
 *  not a general-purpose JSON Schema validator (there is no dependency for one
 *  declared in `api/package.json` or `packages/contracts/package.json` — `ajv` sits
 *  in `node_modules` only as a transitive dependency of something else, so pulling
 *  it in here would be adding an undeclared dependency); it validates exactly the
 *  shapes these schemas produce. */
type JsonSchemaNode = {
  type?: string
  properties?: Record<string, JsonSchemaNode>
  required?: string[]
  additionalProperties?: JsonSchemaNode | boolean
  propertyNames?: JsonSchemaNode
  items?: JsonSchemaNode
  enum?: unknown[]
  const?: unknown
  pattern?: string
  minLength?: number
  maxLength?: number
  minimum?: number
  maximum?: number
  exclusiveMinimum?: number
  exclusiveMaximum?: number
  anyOf?: JsonSchemaNode[]
}

/** R2-005's leaf label: the innermost parameter name a path ends on, so a violation
 *  three levels deep (e.g. `parameters.brackets.0.rate`) names «المعدل», not the
 *  array's own «الشرائح» — `COMPLETENESS_PARAMETER_LABEL_AR` is already keyed by every
 *  leaf parameter name across all 26 kinds (labels.ts's own UX-001 fix), so this reuses
 *  it rather than adding a second label table. */
function parameterLeafLabelAr(pathKey: string): string {
  const leaf = pathKey.split('.').pop() ?? pathKey
  const label = COMPLETENESS_PARAMETER_LABEL_AR[leaf as keyof typeof COMPLETENESS_PARAMETER_LABEL_AR]
  return label === undefined ? 'المعامل' : `المعامل «${label}»`
}

/**
 * R2-005's business-bound layer: JSON Schema's `pattern` cannot express a decimal
 * string's sign or magnitude, so `MONEY_PARAMETER_BOUNDS` (shared with A-10's
 * generated form via `@tajwal/contracts`, so the client and server agree — see that
 * module's own docstring and PD-564) carries the floor/ceiling `templateMoney`'s
 * regex alone cannot.
 */
function checkMoneyBound(
  kind: RuleKind,
  pathKey: string,
  raw: string,
  path: string,
  errors: FieldError[],
): void {
  const bound = moneyParameterBound(kind, pathKey)
  if (bound === undefined) return
  const violation = moneyBoundViolation(bound, raw)
  if (violation === undefined) return
  errors.push({
    path,
    code: 'out_of_range',
    message_en: `parameter "${pathKey}" is out of range (${bound.reasonEn}); got ${raw}`,
    message_ar: `${parameterLeafLabelAr(pathKey)} يجب أن يكون ${moneyBoundPhraseAr(bound)}`,
  })
}

/**
 * Recursively validates one JSON Schema node (a property, an array's `items`, an
 * object's own shape, …) against one value. `path` is the FULL error path
 * (`parameters.brackets.0.rate`); `pathKey` is the semantic path used to look up
 * `COMPLETENESS_PARAMETER_LABEL_AR` and `MONEY_PARAMETER_BOUNDS` (array indices
 * excluded, so `parameters.brackets.0.rate` and `parameters.brackets.1.rate` both key
 * to `'brackets.rate'`).
 *
 * `required` is checked ONLY inside a nested object (an array item, a dictionary
 * value) — never at the root `parameters` object itself, where an omitted parameter
 * is guardrail 1's default, not an error (unchanged from before this fix; see this
 * file's own module docstring).
 */
function validateAgainstSchema(
  schema: JsonSchemaNode,
  value: unknown,
  path: string,
  pathKey: string,
  kind: RuleKind,
  errors: FieldError[],
): void {
  if (schema.anyOf !== undefined) {
    const branchResults = schema.anyOf.map((branch) => {
      const branchErrors: FieldError[] = []
      validateAgainstSchema(branch, value, path, pathKey, kind, branchErrors)
      return branchErrors
    })
    if (branchResults.some((branchErrors) => branchErrors.length === 0)) return
    const bestBranch =
      branchResults.find((branchErrors) => !branchErrors.some((error) => error.code === 'invalid_type')) ??
      branchResults[0]
    errors.push(...(bestBranch ?? []))
    return
  }

  if (schema.const !== undefined && value !== schema.const) {
    errors.push({
      path,
      code: 'invalid_value',
      message_en: `parameter "${pathKey}" must equal ${JSON.stringify(schema.const)}; got ${JSON.stringify(value)}`,
      message_ar: `${parameterLeafLabelAr(pathKey)} له قيمة ثابتة واحدة مسموحة`,
    })
    return
  }

  if (schema.enum !== undefined && !schema.enum.some((allowed) => allowed === value)) {
    errors.push({
      path,
      code: 'invalid_enum',
      message_en: `parameter "${pathKey}" must be one of ${schema.enum.map((v) => JSON.stringify(v)).join(', ')}; got ${JSON.stringify(value)}`,
      message_ar: `${parameterLeafLabelAr(pathKey)} له قيمة غير مسموحة`,
    })
    return
  }

  if (schema.type !== undefined && !matchesJsonType(schema.type, value)) {
    errors.push({
      path,
      code: 'invalid_type',
      message_en: `parameter "${pathKey}" must be of type ${schema.type}; got ${JSON.stringify(value)}`,
      message_ar: `${parameterLeafLabelAr(pathKey)} يجب أن يكون من نوع ${JSON_SCHEMA_TYPE_LABEL_AR[schema.type as JsonSchemaType] ?? 'بيانات صالحة'}`,
    })
    return
  }

  if (typeof value === 'string') {
    if (schema.pattern !== undefined && !new RegExp(schema.pattern).test(value)) {
      errors.push({
        path,
        code: 'pattern_mismatch',
        message_en: `parameter "${pathKey}" does not match the required pattern ${schema.pattern}; got ${JSON.stringify(value)}`,
        message_ar: `${parameterLeafLabelAr(pathKey)} لا يطابق الصيغة المطلوبة`,
      })
      return
    }
    if (schema.minLength !== undefined && value.length < schema.minLength) {
      errors.push({
        path,
        code: 'too_short',
        message_en: `parameter "${pathKey}" must be at least ${schema.minLength} character(s); got ${JSON.stringify(value)}`,
        message_ar: `${parameterLeafLabelAr(pathKey)} أقصر من الحد المطلوب`,
      })
      return
    }
    if (schema.maxLength !== undefined && value.length > schema.maxLength) {
      errors.push({
        path,
        code: 'too_long',
        message_en: `parameter "${pathKey}" must be at most ${schema.maxLength} character(s); got ${JSON.stringify(value)}`,
        message_ar: `${parameterLeafLabelAr(pathKey)} أطول من الحد المطلوب`,
      })
      return
    }
    checkMoneyBound(kind, pathKey, value, path, errors)
    return
  }

  if (typeof value === 'number') {
    if (schema.minimum !== undefined && value < schema.minimum) {
      errors.push({
        path,
        code: 'out_of_range',
        message_en: `parameter "${pathKey}" must be ≥ ${schema.minimum}; got ${value}`,
        message_ar: `${parameterLeafLabelAr(pathKey)} يجب أن لا يقل عن ${schema.minimum}`,
      })
    }
    if (schema.maximum !== undefined && value > schema.maximum) {
      errors.push({
        path,
        code: 'out_of_range',
        message_en: `parameter "${pathKey}" must be ≤ ${schema.maximum}; got ${value}`,
        message_ar: `${parameterLeafLabelAr(pathKey)} يجب أن لا يتجاوز ${schema.maximum}`,
      })
    }
    if (schema.exclusiveMinimum !== undefined && value <= schema.exclusiveMinimum) {
      errors.push({
        path,
        code: 'out_of_range',
        message_en: `parameter "${pathKey}" must be > ${schema.exclusiveMinimum}; got ${value}`,
        message_ar: `${parameterLeafLabelAr(pathKey)} يجب أن يكون أكبر من ${schema.exclusiveMinimum}`,
      })
    }
    if (schema.exclusiveMaximum !== undefined && value >= schema.exclusiveMaximum) {
      errors.push({
        path,
        code: 'out_of_range',
        message_en: `parameter "${pathKey}" must be < ${schema.exclusiveMaximum}; got ${value}`,
        message_ar: `${parameterLeafLabelAr(pathKey)} يجب أن يكون أصغر من ${schema.exclusiveMaximum}`,
      })
    }
    return
  }

  if (Array.isArray(value)) {
    if (schema.items !== undefined) {
      value.forEach((item, index) => {
        validateAgainstSchema(schema.items as JsonSchemaNode, item, `${path}.${index}`, pathKey, kind, errors)
      })
    }
    return
  }

  if (typeof value === 'object' && value !== null) {
    const record = value as Record<string, unknown>
    const properties = schema.properties ?? {}
    for (const [propKey, propSchema] of Object.entries(properties)) {
      const childPathKey = pathKey.length > 0 ? `${pathKey}.${propKey}` : propKey
      if (!(propKey in record)) {
        if (schema.required?.includes(propKey)) {
          errors.push({
            path: `${path}.${propKey}`,
            code: 'missing_parameter',
            message_en: `parameter "${childPathKey}" is required`,
            message_ar: `${parameterLeafLabelAr(childPathKey)} مطلوب`,
          })
        }
        continue
      }
      validateAgainstSchema(propSchema, record[propKey], `${path}.${propKey}`, childPathKey, kind, errors)
    }
    if (schema.additionalProperties === false) {
      for (const extraKey of Object.keys(record)) {
        if (extraKey in properties) continue
        errors.push({
          path: `${path}.${extraKey}`,
          code: 'unknown_parameter',
          message_en: `parameter "${extraKey}" is not declared`,
          message_ar: `${parameterLeafLabelAr(extraKey)} غير معرّف في هذا القالب`,
        })
      }
    } else if (schema.additionalProperties && typeof schema.additionalProperties === 'object') {
      for (const [extraKey, extraValue] of Object.entries(record)) {
        if (extraKey in properties) continue
        if (schema.propertyNames?.enum !== undefined && !schema.propertyNames.enum.includes(extraKey)) {
          errors.push({
            path: `${path}.${extraKey}`,
            code: 'unknown_parameter',
            message_en: `key "${extraKey}" is not one of ${JSON.stringify(schema.propertyNames.enum)}`,
            message_ar: `${parameterLeafLabelAr(extraKey)} غير معرّف في هذا القالب`,
          })
          continue
        }
        validateAgainstSchema(schema.additionalProperties, extraValue, `${path}.${extraKey}`, pathKey, kind, errors)
      }
    }
  }
}

/**
 * Validates a rule's parameters against the template row's `parameter_schema`
 * (R2-005). Unknown parameters are rejected when the schema is closed
 * (`additionalProperties: false`) — a parameter no template reads is a parameter
 * the author believes is doing something, and it will change nothing. Every
 * declared JSON Schema keyword the templates actually use is now enforced, not just
 * `type`: `pattern` (the money-shape regex — this is what refuses `"abc"`),
 * `enum`/`const`, `minimum`/`maximum`/`exclusiveMinimum`/`exclusiveMaximum` (already
 * declared on several kinds — `grace_policy`, `queue_sla`,
 * `classification_source.weekday_as_holiday` — and silently unchecked before this
 * fix), nested `required` (inside an array item or dictionary value; see
 * `validateAgainstSchema`'s own docstring for why the ROOT parameters object is
 * exempt), and nested `additionalProperties`/`propertyNames` for dictionary-shaped
 * parameters like `queue_sla.by_kind`. `MONEY_PARAMETER_BOUNDS` layers the business
 * bounds JSON Schema's `pattern` cannot express on top (a decimal string's sign and
 * magnitude) — see that constant's own docstring. Every bad field is reported in one
 * pass.
 *
 * Omitted TOP-LEVEL parameters are NOT errors: guardrail 1 gives every parameter a
 * default, and the resolver merges the rule's parameters over the template's.
 * Requiring a restated default here would produce a copy that stops tracking the
 * template.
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
  const schema = template.parameterSchema as JsonSchemaNode
  const properties = schema.properties ?? {}
  const closed = schema.additionalProperties === false
  const kind = template.kind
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
          message_ar: `${parameterLeafLabelAr(key)} غير معرّف في هذا القالب`,
        })
      }
      continue
    }
    validateAgainstSchema(property, value, `parameters.${key}`, key, kind, errors)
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
 * Whether the cohort this rule MATCHES is the exempt cohort.
 *
 * It is a SEARCH over the matched set, with `not` INVERTED, because the question §12.0b
 * asks is «who does this rule apply to», not «does the string appear anywhere»: a rule
 * whose targeting is `{not: {fingerprint_exempt eq true}}` applies to NON-exempt people,
 * and putting `standard` in front of them creates no conflict at all.
 *
 * Inside `all`/`any` the test is a `some` — a rule that mentions the cohort inside a
 * wider condition still puts `standard` in front of flagged people, which is the
 * configuration the warning exists for. A double `not` inverts twice and lands back on
 * the cohort, which is correct: `not (not exempt)` IS exempt.
 *
 * ## Why `'true'` IS `true` HERE, and why that is not a nicety
 * The leaf test takes the STRING as well as the BOOLEAN because the compiler treats them as
 * ONE condition — `rules/targeting.ts:48-51`: «Both halves of the compiler stringify before
 * comparing, so `{attr:'fingerprint_exempt', op:'eq', value:true}` and the same condition
 * written `value:'true'` are one condition — Postgres renders a boolean 'true'/'false',
 * which is exactly what `String(true)` gives in memory». So the two spellings ask the same
 * question of the same cohort, and a check that reads only one of them is not stricter —
 * it is answering a different question.
 *
 * **A-10 SAVES THE STRING, so reading only the boolean read the real save path as
 * non-exempt.** `ConditionBuilder.tsx:170` stores whatever its `<select>` handed back, and a
 * select's `e.target.value` is always a string; `conditionSchema` is a `z.union` of scalars
 * with no coercion, so `'true'` is a legal `value` and the boolean never reaches the server
 * from that screen. The mandatory-reason check then passed silently and §12.0b's
 * configuration conflict landed unwarned — the one failure mode a warning cannot survive.
 * `fingerprint_exempt` is the ONLY boolean in the vector (`rules/targeting.ts:37-46`), so
 * this is the only attribute where the two spellings can diverge at all; the client-side
 * twin of this function says the same and cites the same line
 * (`app/src/lib/exempt-conflicts.ts:80-107`).
 */
function targetsExemptCohort(node: TargetingNode): boolean {
  if ('all' in node) return node.all.some((child) => targetsExemptCohort(child))
  if ('any' in node) return node.any.some((child) => targetsExemptCohort(child))
  if ('not' in node) return !targetsExemptCohort(node.not)
  return node.attr === 'fingerprint_exempt' && node.op === 'eq' && (node.value === true || node.value === 'true')
}

/**
 * PD-673 R9 / study §12.0b A-9/A-10 — the rule-save half of the exempt predicate.
 *
 * A `fingerprint_exempt_policy` of `standard` that targets the exempt cohort is saved
 * only against a MANDATORY REASON, because it creates a configuration conflict (§12.0)
 * for EVERY flagged monthly contract on EVERY date the rule covers: the person is flagged
 * exempt, the contract is monthly, and `standard` is not `fixed_salary_no_premiums`, so
 * the predicate's third clause fails and the contract is attendance-based.
 *
 * ## Why a reason and not a refusal
 * Unlike E-2/E-3 this is a legitimate configuration, not a broken one — §12.0b puts it in
 * Prevent as a warning, and the operator may still intend it. So the save PROCEEDS and is
 * recorded with its reason; what is refused is saving it SILENTLY. The shape is the SS pot
 * warning's (`money/payroll/ss/assessment.service.ts:957-1009`): a missing
 * `reason_code_id` raises a domain error carrying `details.field`, and the caller's
 * `assertReferenceable('rules-reasons', …)` runs after this and is what makes the code a
 * real referenceable row rather than a free-text note.
 */
function assertExemptPolicyConflictReasoned(
  rule: Omit<RuleRow, 'ruleSetId'>,
  targeting: Targeting,
  reasonCodeId: string | null | undefined,
): void {
  if (rule.kind !== 'fingerprint_exempt_policy') return
  if (rule.parameters['policy'] === 'fixed_salary_no_premiums') return
  if (!targetsExemptCohort(targeting)) return
  if (reasonCodeId && reasonCodeId.trim() !== '') return
  throw new DomainError({
    code: DOMAIN_ERROR_CODES.ReasonRequired,
    status: 422,
    messageAr:
      'حفظ سياسة «standard» لفئة المعفى من البصمة يتطلب سبباً — فهي تُبقي كل عقد شهري معفى خارج شرط الأجر الشهري الثابت',
    messageEn:
      'saving a fingerprint_exempt_policy of `standard` for the exempt cohort requires a ' +
      'reason_code_id (PD-673 R9, study §12.0b A-9/A-10): the person flag, a monthly pay ' +
      'rate kind and a fixed_salary_no_premiums policy resolved on the date are ONE ' +
      'predicate, so `standard` leaves every flagged monthly contract a configuration ' +
      'conflict, attendance-based until corrected. Save it as fixed_salary_no_premiums, ' +
      'or give the reason this cohort is deliberately on `standard`.',
    details: {
      field: 'reason_code_id',
      kind: 'rules-reasons',
      warning: 'fingerprint_exempt_standard_on_exempt_cohort',
    },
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
  reasonCodeId?: string | null,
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
  assertExemptPolicyConflictReasoned(rule, targeting, reasonCodeId)
  return targeting
}
