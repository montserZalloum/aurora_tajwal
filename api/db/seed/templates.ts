import { z } from 'zod'
import {
  NOT_IMPLEMENTED_TEMPLATE,
  RULE_KINDS,
  TEMPLATE_PARAMETER_SCHEMAS,
  type RuleKind,
} from '@tajwal/contracts'
import { ownerPool } from './owner-pool.js'
import { seedId } from './ids.js'

/**
 * `rule_template` (spec §6 item 8): one row per kind, all twenty-four, every
 * parameter carrying a default (guardrail 1). `parameter_schema` is JSON Schema
 * generated from the Zod schema in `packages/contracts/src/rules/templates/` via
 * Zod 4's native `z.toJSONSchema()` — the same conversion the migration's own
 * comment on `rule_template.parameter_schema` names as the source of truth, done
 * here because the seed is the only writer this table ever has (migration 0006
 * leaves the app role SELECT-only on it, `template.service.ts`'s header).
 *
 * `code` is `'monthly'` for `pay_model` — matching `P0_IMPLEMENTED_TEMPLATE`
 * (`'pay_model.monthly'`) exactly — and `'default'` for the other twenty-three,
 * which have exactly one template version each in P0 and no second code to
 * distinguish. `implementation_key` is `NOT_IMPLEMENTED_TEMPLATE` for all but
 * `pay_model`, which resolves to the real evaluator `dry-run/monthly-evaluator.ts`
 * implements — the dry runner's own skip detection keys off exactly that sentinel.
 *
 * VERSIONED EVOLUTION (migration 0006's `supersedes_template_id` model). A template
 * change is a NEW ROW, never an UPDATE: the resolver joins `rule_template` on the
 * RULE's own `template_id`, so an activated set keeps resolving against the version it
 * was activated with and a template change cannot retroactively alter a paid number
 * (AD-2). `HISTORICAL_TEMPLATE_SCHEMAS` freezes every version published before the
 * current code and `CURRENT_TEMPLATE_VERSION` names the current one; the seed inserts
 * the chain oldest-first, so `supersedes_template_id` resolves and an EXISTING database
 * that already holds v1 is left untouched while the new version is added beside it.
 * This is what replaced the in-place update of `classification_source` v1 (phase-4
 * PD-346 companion). `templateId(kind)` returns the CURRENT version, so rules authored
 * by the seed adopt it; an ACTIVE set from an older database keeps its version (INV-15).
 * Only `classification_source` has more than one version today; do not version a
 * template that has not changed.
 */

const TEMPLATE_CODE: Partial<Record<RuleKind, string>> = { pay_model: 'monthly' }
const IMPLEMENTATION_KEY: Partial<Record<RuleKind, string>> = { pay_model: 'MonthlyPayModel' }

/**
 * The parameter schemas of every FROZEN historical version, keyed by kind then version.
 * These are literals, not `z.toJSONSchema()` calls: the Zod schema that produced them no
 * longer exists, and re-deriving a published version from today's code is exactly the
 * mutation migration 0006 forbids. `classification_source` v1 is the schema before
 * `standard_day_hours` / `checkout_bands` / `weekday_as_holiday` were added.
 */
const HISTORICAL_TEMPLATE_SCHEMAS: Partial<Record<RuleKind, Record<number, unknown>>> = {
  classification_source: {
    1: {
      type: 'object',
      $schema: 'https://json-schema.org/draft/2020-12/schema',
      required: ['enabled', 'source'],
      properties: {
        source: {
          enum: ['roster_comparison', 'checkout_threshold', 'calendar'],
          type: 'string',
          default: 'roster_comparison',
        },
        enabled: { type: 'boolean', default: true },
      },
      additionalProperties: false,
    },
  },
}

/** The version the seed authors rules against; a kind absent here is still at v1. */
const CURRENT_TEMPLATE_VERSION: Partial<Record<RuleKind, number>> = {
  classification_source: 2,
}

/** `packages/contracts/src/rules/templates/*.ts`'s Arabic names for the A-10 editor. */
const KIND_NAME_AR: Record<RuleKind, string> = {
  pay_model: 'نموذج الأجر',
  rest_proration: 'تناسب يوم الراحة',
  ph_multiplier: 'معامل العطلة الرسمية',
  rest_day_multiplier: 'معامل يوم الراحة',
  holiday_allowance: 'بدل العطلة الرسمية',
  ot_rule: 'قاعدة الإضافي',
  ot_authorization: 'اعتماد الإضافي',
  rounding: 'تقريب الوقت',
  allowance_proration: 'تناسب البدل',
  ss_policy: 'سياسة الضمان الاجتماعي',
  ss_allocation: 'توزيع اشتراك الضمان',
  leave_policy: 'سياسة الإجازات',
  qualifying_day: 'يوم الاستحقاق',
  grace_policy: 'سياسة السماحية',
  transition_day: 'يوم الانتقال',
  midnight_ph: 'عبور منتصف الليل / العطلة',
  billing_recognition: 'اعتراف الفوترة',
  billing_ot: 'إضافي الفوترة',
  fingerprint_exempt_policy: 'سياسة الإعفاء من البصمة',
  queue_sla: 'اتفاقية مستوى خدمة الطابور',
  correction_policy: 'سياسة تصحيح الفاتورة',
  income_tax: 'ضريبة الدخل',
  eos: 'مكافأة نهاية الخدمة',
  classification_source: 'مصدر التصنيف',
}

/**
 * The deterministic id of one template VERSION. v1 keeps the original id — every
 * pre-P4 database holds its row under it — and later versions append `:v<n>`.
 */
export const templateIdFor = (kind: RuleKind, version: number): string =>
  version === 1 ? seedId('rule_template', kind) : seedId('rule_template', `${kind}:v${version}`)

/** The CURRENT version of a kind's template — what a newly authored rule points at. */
export const templateId = (kind: RuleKind): string =>
  templateIdFor(kind, CURRENT_TEMPLATE_VERSION[kind] ?? 1)

export async function seedRuleTemplates(): Promise<void> {
  const pool = ownerPool()
  for (const kind of RULE_KINDS) {
    const code = TEMPLATE_CODE[kind] ?? 'default'
    const implementationKey = IMPLEMENTATION_KEY[kind] ?? NOT_IMPLEMENTED_TEMPLATE
    const currentVersion = CURRENT_TEMPLATE_VERSION[kind] ?? 1
    const historical = HISTORICAL_TEMPLATE_SCHEMAS[kind] ?? {}

    // Oldest first, so each `supersedes_template_id` names a row that already exists.
    // `ON CONFLICT DO NOTHING` never mutates a published version: an existing database
    // keeps its v1 row and gains the current version beside it.
    let previousId: string | null = null
    for (let version = 1; version <= currentVersion; version++) {
      const parameterSchema =
        version === currentVersion
          ? z.toJSONSchema(TEMPLATE_PARAMETER_SCHEMAS[kind])
          : historical[version]
      if (parameterSchema === undefined) {
        throw new Error(
          `seed: no parameter schema registered for ${kind} v${version} — every superseded ` +
            'version must stay frozen in HISTORICAL_TEMPLATE_SCHEMAS, never be re-derived',
        )
      }
      const id = templateIdFor(kind, version)
      await pool.query(
        `INSERT INTO rule_template
           (id, kind, code, name_ar, template_version, parameter_schema, implementation_key,
            supersedes_template_id)
         VALUES ($1, $2, $3, $4, $5, $6::jsonb, $7, $8)
         ON CONFLICT (id) DO NOTHING`,
        [
          id,
          kind,
          code,
          KIND_NAME_AR[kind],
          version,
          JSON.stringify(parameterSchema),
          implementationKey,
          previousId,
        ],
      )
      previousId = id
    }
  }
}
