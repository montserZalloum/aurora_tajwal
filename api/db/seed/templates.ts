import { z } from 'zod'
import {
  NOT_IMPLEMENTED_TEMPLATE,
  PAY_MODEL_CODES,
  PAY_MODEL_TEMPLATE_SCHEMAS,
  RULE_KINDS,
  TEMPLATE_CURRENT_VERSION,
  TEMPLATE_PARAMETER_SCHEMAS,
  type PayModelCode,
  type RuleKind,
} from '@tajwal/contracts'
import { ownerPool } from './owner-pool.js'
import { seedId } from './ids.js'

/**
 * `rule_template`: one row per (kind, code, version), every parameter carrying a
 * default (guardrail 1). `parameter_schema` is JSON Schema generated from the Zod
 * schema in `packages/contracts/src/rules/templates/` via Zod 4's native
 * `z.toJSONSchema()` — the same conversion migration 0006 names as the source of truth,
 * done here because the seed is the only writer this table ever has.
 *
 * VERSIONED EVOLUTION (migration 0006's `supersedes_template_id` model; PD-358). A
 * template change is a NEW ROW, never an UPDATE: the resolver joins `rule_template` on
 * the RULE's own `template_id`, so an activated set keeps resolving against the version
 * it was activated with (AD-2). `HISTORICAL_TEMPLATE_SCHEMAS` freezes every version
 * published before the current code and `TEMPLATE_CURRENT_VERSION` (imported from the
 * contracts package, so the editor reads the same number) names the current one; the
 * seed inserts the chain oldest-first, so `supersedes_template_id` resolves and an
 * EXISTING database that already holds v1 is left untouched while the new version is
 * added beside it. `templateId(kind)` returns the CURRENT version.
 *
 * PHASE 5 (PD-358). Eleven kinds whose parameters or defaults changed get a v2 beside
 * the frozen v1: rest_proration, holiday_allowance, allowance_proration, ss_policy,
 * ss_allocation, leave_policy, fingerprint_exempt_policy, income_tax, eos, ot_rule and
 * queue_sla. `classification_source` was phase 4's v2. Every v1 key keeps its name,
 * type and default in v2, so a v1 rule's stored parameters still parse under the v2
 * schema (Zod fills the new keys from their defaults). `pay_model.monthly` stays at
 * v1 (PD-359); the five other pay-model codes are NEW CODES at v1.
 *
 * PHASE 7 (R-4). The four billing kinds whose schema changed get their phase-7 version
 * beside the frozen superseded one: `classification_source` v3 (phase 4's v2 is now
 * frozen), and `billing_ot`, `billing_recognition` and `correction_policy` each at v2.
 *
 * PD-546. `grace_policy` v2 adds `roster_mismatch_tolerance_hours` (the §2.13 detector's
 * band) beside the frozen phase-3 v1; every v1 key keeps its name, type and default.
 * `queue_sla` v3 is the exact pre-PD-661 schema; v4 adds the `cross_contract_overlap`
 * entry without changing the answer of rules that still point to v3. G-93 adds v5 for
 * `sick_leave_attendance_conflict`; v4 is frozen below and must never be regenerated from
 * the current contract schema.
 *
 * `code` is `'monthly'` for `pay_model.monthly` (matching `P0_IMPLEMENTED_TEMPLATE`),
 * `'default'` for the other non-pay-model kinds, and each of `PAY_MODEL_CODES` for the
 * pay models. `implementation_key` is `MonthlyPayModel` only for `monthly`; every other
 * phase-5 pay model is `NOT_IMPLEMENTED_TEMPLATE` until T06 lands its evaluator — the
 * dry runner's skip detection keys off exactly that sentinel.
 */

const PAY_MODEL_MONTHLY_IMPLEMENTATION = 'MonthlyPayModel'

/**
 * The Arabic display names, by kind and (for pay_model) by code. A-10 renders these.
 */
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
  lateness_policy: 'سياسة التأخير',
  absence_policy: 'سياسة الغياب',
}

/** The five new pay-model codes' Arabic names (PD-359); `monthly` uses `KIND_NAME_AR`. */
const PAY_MODEL_NAME_AR: Record<PayModelCode, string> = {
  monthly: KIND_NAME_AR.pay_model,
  shifts: 'نموذج الشفتات',
  daily_wage: 'نموذج اليوميات',
  lump_sum: 'نموذج المقطوع',
  all_or_prorate: 'الكل أو التناسب',
  flat_cycle: 'الدورة المقطوعة',
}

/**
 * The parameter schemas of every FROZEN historical version, keyed by kind then version.
 * These are literals, not `z.toJSONSchema()` calls: the Zod schema that produced them
 * no longer exists, and re-deriving a published version from today's code is exactly the
 * mutation migration 0006 forbids.
 *
 * `classification_source` v1 is the schema before `standard_day_hours` / `checkout_bands`
 * / `weekday_as_holiday` were added (phase 4) and v2 is the phase-4 shape before phase 7
 * pinned the band/override element shapes and added `night_bands`, `regular_hours`,
 * `calendar_base`, `partial_hour_unit` and `time_parsing`. `billing_ot`,
 * `billing_recognition` and `correction_policy` v1 are the pre-phase-7 one-value enums.
 * The eleven phase-5 v1 schemas are the pre-phase-5 surface, obtained with
 * `z.toJSONSchema()` BEFORE the Zod schemas were widened — byte-for-byte what a database
 * seeded by the phase-0 code holds.
 */
export const HISTORICAL_TEMPLATE_SCHEMAS: Partial<Record<RuleKind, Record<number, unknown>>> = {
  rest_day_multiplier: {
    1: {
      $schema: 'https://json-schema.org/draft/2020-12/schema',
      type: 'object',
      properties: {
        enabled: { default: true, type: 'boolean' },
        multiplier: { default: '1.5000', type: 'string', pattern: '^-?\\d+(\\.\\d{1,4})?$' },
      },
      required: ['enabled', 'multiplier'],
      additionalProperties: false,
    },
  },
  rounding: {
    1: {
      $schema: 'https://json-schema.org/draft/2020-12/schema',
      type: 'object',
      properties: {
        enabled: { type: 'boolean', default: true },
        granularity: {
          type: 'string',
          enum: ['exact_minutes', 'nearest_quarter', 'nearest_half', 'nearest_hour'],
          default: 'nearest_quarter',
        },
        applied_at: { type: 'string', enum: ['per_day', 'per_month_total'], default: 'per_day' },
      },
      required: ['enabled', 'granularity', 'applied_at'],
      additionalProperties: false,
    },
  },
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
    2: {
      $schema: 'https://json-schema.org/draft/2020-12/schema',
      type: 'object',
      properties: {
        enabled: { default: true, type: 'boolean' },
        source: {
          default: 'roster_comparison',
          type: 'string',
          enum: ['roster_comparison', 'checkout_threshold', 'calendar'],
        },
        standard_day_hours: {
          default: null,
          anyOf: [{ type: 'string', pattern: '^\\d+(\\.\\d{1,4})?$' }, { type: 'null' }],
        },
        checkout_bands: { default: [], type: 'array', items: {} },
        weekday_as_holiday: {
          default: [],
          type: 'array',
          items: { type: 'integer', minimum: 1, maximum: 7 },
        },
      },
      required: [
        'enabled',
        'source',
        'standard_day_hours',
        'checkout_bands',
        'weekday_as_holiday',
      ],
      additionalProperties: false,
    },
  },
  billing_ot: {
    1: {
      $schema: 'https://json-schema.org/draft/2020-12/schema',
      type: 'object',
      properties: {
        enabled: { default: true, type: 'boolean' },
        source: {
          default: 'from_classification',
          type: 'string',
          enum: ['from_classification'],
        },
      },
      required: ['enabled', 'source'],
      additionalProperties: false,
    },
  },
  billing_recognition: {
    1: {
      $schema: 'https://json-schema.org/draft/2020-12/schema',
      type: 'object',
      properties: {
        enabled: { default: true, type: 'boolean' },
        public_holiday: {
          default: 'recognised',
          type: 'string',
          enum: ['recognised', 'not_recognised'],
        },
      },
      required: ['enabled', 'public_holiday'],
      additionalProperties: false,
    },
  },
  correction_policy: {
    1: {
      $schema: 'https://json-schema.org/draft/2020-12/schema',
      type: 'object',
      properties: {
        enabled: { default: true, type: 'boolean' },
        policy: {
          default: 'next_period_adjustment',
          type: 'string',
          enum: ['next_period_adjustment'],
        },
      },
      required: ['enabled', 'policy'],
      additionalProperties: false,
    },
  },
  rest_proration: {
    1: {
      $schema: 'https://json-schema.org/draft/2020-12/schema',
      type: 'object',
      properties: {
        enabled: { default: true, type: 'boolean' },
        min_qualifying_days: {
          default: 0,
          type: 'integer',
          minimum: -9007199254740991,
          maximum: 9007199254740991,
        },
        weighting: { default: 'weekly', type: 'string', enum: ['weekly'] },
      },
      required: ['enabled', 'min_qualifying_days', 'weighting'],
      additionalProperties: false,
    },
  },
  holiday_allowance: {
    1: {
      $schema: 'https://json-schema.org/draft/2020-12/schema',
      type: 'object',
      properties: {
        enabled: { default: true, type: 'boolean' },
        bonus_multiplier: {
          default: '1.0000',
          type: 'string',
          pattern: '^-?\\d+(\\.\\d{1,4})?$',
        },
        source: { default: 'roster_hours_of_day', type: 'string', enum: ['roster_hours_of_day'] },
      },
      required: ['enabled', 'bonus_multiplier', 'source'],
      additionalProperties: false,
    },
  },
  allowance_proration: {
    1: {
      $schema: 'https://json-schema.org/draft/2020-12/schema',
      type: 'object',
      properties: {
        enabled: { default: true, type: 'boolean' },
        denominator: { default: 'pattern_days', type: 'string', enum: ['pattern_days'] },
        numerator: { default: 'worked_days', type: 'string', enum: ['worked_days'] },
      },
      required: ['enabled', 'denominator', 'numerator'],
      additionalProperties: false,
    },
  },
  ss_policy: {
    1: {
      $schema: 'https://json-schema.org/draft/2020-12/schema',
      type: 'object',
      properties: {
        enabled: { default: true, type: 'boolean' },
        min_distinct_days: {
          default: 16,
          type: 'integer',
          minimum: -9007199254740991,
          maximum: 9007199254740991,
        },
      },
      required: ['enabled', 'min_distinct_days'],
      additionalProperties: false,
    },
  },
  ss_allocation: {
    1: {
      $schema: 'https://json-schema.org/draft/2020-12/schema',
      type: 'object',
      properties: {
        enabled: { default: true, type: 'boolean' },
        strategy: { default: 'highest_wage', type: 'string', enum: ['highest_wage'] },
      },
      required: ['enabled', 'strategy'],
      additionalProperties: false,
    },
  },
  leave_policy: {
    1: {
      $schema: 'https://json-schema.org/draft/2020-12/schema',
      type: 'object',
      properties: {
        enabled: { default: true, type: 'boolean' },
        accrual_window: {
          default: 'per_contract_year',
          type: 'string',
          enum: ['per_contract_year'],
        },
        annual_tiers: {
          default: [
            { from_year: 1, to_year: 5, days: 14 },
            { from_year: 6, to_year: null, days: 21 },
          ],
          type: 'array',
          items: {
            type: 'object',
            properties: {
              from_year: {
                type: 'integer',
                minimum: -9007199254740991,
                maximum: 9007199254740991,
              },
              to_year: {
                anyOf: [
                  {
                    type: 'integer',
                    minimum: -9007199254740991,
                    maximum: 9007199254740991,
                  },
                  { type: 'null' },
                ],
              },
              days: {
                type: 'integer',
                minimum: -9007199254740991,
                maximum: 9007199254740991,
              },
            },
            required: ['from_year', 'to_year', 'days'],
            additionalProperties: false,
          },
        },
      },
      required: ['enabled', 'accrual_window', 'annual_tiers'],
      additionalProperties: false,
    },
  },
  fingerprint_exempt_policy: {
    1: {
      $schema: 'https://json-schema.org/draft/2020-12/schema',
      type: 'object',
      properties: {
        enabled: { default: true, type: 'boolean' },
        policy: { default: 'standard', type: 'string', enum: ['standard'] },
      },
      required: ['enabled', 'policy'],
      additionalProperties: false,
    },
  },
  income_tax: {
    1: {
      $schema: 'https://json-schema.org/draft/2020-12/schema',
      type: 'object',
      properties: {
        enabled: { default: true, type: 'boolean' },
        brackets: {
          default: [],
          type: 'array',
          items: {
            type: 'object',
            properties: {
              up_to: {
                anyOf: [
                  { type: 'string', pattern: '^-?\\d+(\\.\\d{1,4})?$' },
                  { type: 'null' },
                ],
              },
              rate: { type: 'string', pattern: '^-?\\d+(\\.\\d{1,4})?$' },
            },
            required: ['up_to', 'rate'],
            additionalProperties: false,
          },
        },
      },
      required: ['enabled', 'brackets'],
      additionalProperties: false,
    },
  },
  eos: {
    1: {
      $schema: 'https://json-schema.org/draft/2020-12/schema',
      type: 'object',
      properties: {
        enabled: { default: true, type: 'boolean' },
        months_per_year: {
          default: 1,
          type: 'integer',
          minimum: -9007199254740991,
          maximum: 9007199254740991,
        },
        wage_base: { default: 'last_basic_wage', type: 'string', enum: ['last_basic_wage'] },
        accrue_after_ssc_enrolment: { default: false, type: 'boolean' },
      },
      required: ['enabled', 'months_per_year', 'wage_base', 'accrue_after_ssc_enrolment'],
      additionalProperties: false,
    },
  },
  ot_rule: {
    1: {
      $schema: 'https://json-schema.org/draft/2020-12/schema',
      type: 'object',
      properties: {
        enabled: { default: true, type: 'boolean' },
        basic_denominator: { default: '1.0000', type: 'string', pattern: '^-?\\d+(\\.\\d{1,4})?$' },
        premium_denominator: {
          default: '1.0000',
          type: 'string',
          pattern: '^-?\\d+(\\.\\d{1,4})?$',
        },
        basic_hourly: { default: '1.0000', type: 'string', pattern: '^-?\\d+(\\.\\d{1,4})?$' },
        premium_flat_hourly: {
          default: '1.7500',
          type: 'string',
          pattern: '^-?\\d+(\\.\\d{1,4})?$',
        },
        ot_base_includes_allowances: { default: false, type: 'boolean' },
      },
      required: [
        'enabled',
        'basic_denominator',
        'premium_denominator',
        'basic_hourly',
        'premium_flat_hourly',
        'ot_base_includes_allowances',
      ],
      additionalProperties: false,
    },
  },
  queue_sla: {
    1: {
      $schema: 'https://json-schema.org/draft/2020-12/schema',
      type: 'object',
      properties: {
        enabled: { default: true, type: 'boolean' },
        due_after_hours: { default: 48, type: 'integer', minimum: 1, maximum: 720 },
        escalates_to_role: { default: 'department_head', type: 'string', minLength: 1 },
        blocks_close: { default: false, type: 'boolean' },
        by_kind: {
          default: {
            unauthorised_overtime: { blocks_close: true },
            negative_rest_gap: { blocks_close: true },
          },
          type: 'object',
          propertyNames: {
            type: 'string',
            enum: [
              'unpaired_punch',
              'orphan_out',
              'over_20h_span',
              'over_16h_person_day',
              'over_24h_person_day',
              'attribution_ambiguous',
              'unknown_badge',
              'ambiguous_badge',
              'foreign_candidate',
              'department_string_mismatch',
              'roster_mismatch',
              'punch_state_breach',
              'geographic_implausibility',
              'sync_conflict',
              'stale_reference_disagreement',
              'midnight_ph_choice',
              'unauthorised_overtime',
              'cross_statement_duplicate',
              'negative_rest_gap',
              'advance_recovery',
            ],
          },
          additionalProperties: {
            type: 'object',
            properties: {
              due_after_hours: { type: 'integer', minimum: 1, maximum: 720 },
              escalates_to_role: { type: 'string', minLength: 1 },
              blocks_close: { type: 'boolean' },
            },
            additionalProperties: false,
          },
        },
      },
      required: ['enabled', 'due_after_hours', 'escalates_to_role', 'blocks_close', 'by_kind'],
      additionalProperties: false,
    },
    2: {
      $schema: 'https://json-schema.org/draft/2020-12/schema',
      type: 'object',
      properties: {
        enabled: { default: true, type: 'boolean' },
        due_after_hours: { default: 48, type: 'integer', minimum: 1, maximum: 720 },
        escalates_to_role: { default: 'department_head', type: 'string', minLength: 1 },
        blocks_close: { default: false, type: 'boolean' },
        by_kind: {
          default: {
            unauthorised_overtime: { blocks_close: true },
            negative_rest_gap: { blocks_close: true },
            negative_net: { blocks_close: true },
            tax_brackets_missing: { blocks_close: true },
            roster_exceeds_nominal: { blocks_close: true },
          },
          type: 'object',
          propertyNames: {
            type: 'string',
            enum: [
              'unpaired_punch',
              'orphan_out',
              'over_20h_span',
              'over_16h_person_day',
              'over_24h_person_day',
              'attribution_ambiguous',
              'unknown_badge',
              'ambiguous_badge',
              'foreign_candidate',
              'department_string_mismatch',
              'roster_mismatch',
              'punch_state_breach',
              'geographic_implausibility',
              'sync_conflict',
              'stale_reference_disagreement',
              'midnight_ph_choice',
              'unauthorised_overtime',
              'cross_statement_duplicate',
              'negative_rest_gap',
              'advance_recovery',
              'negative_net',
              'tax_brackets_missing',
              'roster_exceeds_nominal',
              'cycle_window_breach',
              'ss_pot_divergence',
              'advance_reconciliation_gap',
              'billing_no_rate',
              'billing_correction_choice',
            ],
          },
          additionalProperties: {
            type: 'object',
            properties: {
              due_after_hours: { type: 'integer', minimum: 1, maximum: 720 },
              escalates_to_role: { type: 'string', minLength: 1 },
              blocks_close: { type: 'boolean' },
            },
            additionalProperties: false,
          },
        },
      },
      required: ['enabled', 'due_after_hours', 'escalates_to_role', 'blocks_close', 'by_kind'],
      additionalProperties: false,
    },
    3: {
      $schema: 'https://json-schema.org/draft/2020-12/schema',
      type: 'object',
      properties: {
        enabled: { default: true, type: 'boolean' },
        due_after_hours: { default: 48, type: 'integer', minimum: 1, maximum: 720 },
        escalates_to_role: { default: 'department_head', type: 'string', minLength: 1 },
        blocks_close: { default: false, type: 'boolean' },
        by_kind: {
          default: {
            unauthorised_overtime: { blocks_close: true },
            negative_rest_gap: { blocks_close: true },
            negative_net: { blocks_close: true },
            tax_brackets_missing: { blocks_close: true },
            roster_exceeds_nominal: { blocks_close: true },
            classification_missing: {
              escalates_to_role: 'payroll_accountant',
              due_after_hours: 24,
              blocks_close: true,
              notify_role: 'project_manager',
            },
          },
          type: 'object',
          propertyNames: {
            type: 'string',
            enum: [
              'unpaired_punch',
              'orphan_out',
              'over_20h_span',
              'over_16h_person_day',
              'over_24h_person_day',
              'attribution_ambiguous',
              'unknown_badge',
              'ambiguous_badge',
              'foreign_candidate',
              'department_string_mismatch',
              'roster_mismatch',
              'punch_state_breach',
              'geographic_implausibility',
              'sync_conflict',
              'stale_reference_disagreement',
              'midnight_ph_choice',
              'unauthorised_overtime',
              'cross_statement_duplicate',
              'negative_rest_gap',
              'advance_recovery',
              'negative_net',
              'tax_brackets_missing',
              'roster_exceeds_nominal',
              'cycle_window_breach',
              'ss_pot_divergence',
              'advance_reconciliation_gap',
              'billing_no_rate',
              'billing_correction_choice',
              'classification_missing',
            ],
          },
          additionalProperties: {
            type: 'object',
            properties: {
              due_after_hours: { type: 'integer', minimum: 1, maximum: 720 },
              escalates_to_role: { type: 'string', minLength: 1 },
              blocks_close: { type: 'boolean' },
              notify_role: { type: 'string', minLength: 1 },
            },
            additionalProperties: false,
          },
        },
      },
      required: ['enabled', 'due_after_hours', 'escalates_to_role', 'blocks_close', 'by_kind'],
      additionalProperties: false,
    },
    4: {
      $schema: 'https://json-schema.org/draft/2020-12/schema',
      type: 'object',
      properties: {
        enabled: { default: true, type: 'boolean' },
        due_after_hours: { default: 48, type: 'integer', minimum: 1, maximum: 720 },
        escalates_to_role: { default: 'department_head', type: 'string', minLength: 1 },
        blocks_close: { default: false, type: 'boolean' },
        by_kind: {
          default: {
            unauthorised_overtime: { blocks_close: true },
            negative_rest_gap: { blocks_close: true },
            negative_net: { blocks_close: true },
            tax_brackets_missing: { blocks_close: true },
            roster_exceeds_nominal: { blocks_close: true },
            classification_missing: {
              escalates_to_role: 'payroll_accountant',
              due_after_hours: 24,
              blocks_close: true,
              notify_role: 'project_manager',
            },
            cross_contract_overlap: { blocks_close: true },
          },
          type: 'object',
          propertyNames: {
            type: 'string',
            enum: [
              'unpaired_punch',
              'orphan_out',
              'over_20h_span',
              'over_16h_person_day',
              'over_24h_person_day',
              'attribution_ambiguous',
              'unknown_badge',
              'ambiguous_badge',
              'foreign_candidate',
              'department_string_mismatch',
              'roster_mismatch',
              'punch_state_breach',
              'geographic_implausibility',
              'sync_conflict',
              'stale_reference_disagreement',
              'midnight_ph_choice',
              'unauthorised_overtime',
              'cross_statement_duplicate',
              'negative_rest_gap',
              'advance_recovery',
              'negative_net',
              'tax_brackets_missing',
              'roster_exceeds_nominal',
              'cycle_window_breach',
              'ss_pot_divergence',
              'advance_reconciliation_gap',
              'billing_no_rate',
              'billing_correction_choice',
              'classification_missing',
              'cross_contract_overlap',
              'segment_conflict',
            ],
          },
          additionalProperties: {
            type: 'object',
            properties: {
              due_after_hours: { type: 'integer', minimum: 1, maximum: 720 },
              escalates_to_role: { type: 'string', minLength: 1 },
              blocks_close: { type: 'boolean' },
              notify_role: { type: 'string', minLength: 1 },
            },
            additionalProperties: false,
          },
        },
      },
      required: ['enabled', 'due_after_hours', 'escalates_to_role', 'blocks_close', 'by_kind'],
      additionalProperties: false,
    },
  },
  // PD-546: v1 is the phase-3 shape before `roster_mismatch_tolerance_hours` was added.
  grace_policy: {
    1: {
      $schema: 'https://json-schema.org/draft/2020-12/schema',
      type: 'object',
      properties: {
        enabled: { default: true, type: 'boolean' },
        lateness_grace_minutes: { default: 15, type: 'integer', minimum: 0, maximum: 240 },
        discretion_ceiling_hours: { default: '1.0000', type: 'string', pattern: '^\\d+(\\.\\d{1,4})?$' },
        first_day_back_allowance_enabled: { default: false, type: 'boolean' },
        duplicate_window_minutes: { default: 3, type: 'integer', minimum: 0, maximum: 120 },
        noise_pair_minutes: { default: 5, type: 'integer', minimum: 0, maximum: 120 },
        max_span_hours: { default: 20, type: 'integer', minimum: 1, maximum: 48 },
        pairing_window_hours: { default: 20, type: 'integer', minimum: 1, maximum: 48 },
      },
      required: [
        'enabled',
        'lateness_grace_minutes',
        'discretion_ceiling_hours',
        'first_day_back_allowance_enabled',
        'duplicate_window_minutes',
        'noise_pair_minutes',
        'max_span_hours',
        'pairing_window_hours',
      ],
      additionalProperties: false,
    },
  },
}

/**
 * The deterministic id of one template VERSION. v1 keeps the original id — every
 * pre-P4 database holds its row under it — and later versions append `:v<n>`.
 */
export const templateIdFor = (kind: RuleKind, version: number): string =>
  version === 1 ? seedId('rule_template', kind) : seedId('rule_template', `${kind}:v${version}`)

/** The CURRENT version of a kind's template — what a newly authored rule points at. */
export const templateId = (kind: RuleKind): string =>
  templateIdFor(kind, TEMPLATE_CURRENT_VERSION[kind] ?? 1)

/**
 * The deterministic id of a pay-model CODE row (PD-359). `monthly` keeps the kind's own
 * id; each of the five new codes gets its own (`pay_model:shifts`, …), all at v1 today.
 */
export const payModelTemplateId = (code: PayModelCode): string =>
  code === 'monthly'
    ? templateIdFor('pay_model', TEMPLATE_CURRENT_VERSION.pay_model)
    : seedId('rule_template', `pay_model:${code}`)

async function insertTemplateRow(row: {
  id: string
  kind: RuleKind
  code: string
  nameAr: string
  version: number
  parameterSchema: unknown
  implementationKey: string
  supersedesId: string | null
}): Promise<void> {
  // `ON CONFLICT DO NOTHING` never mutates a published version: an existing database
  // keeps its v1 row and gains the current version beside it.
  await ownerPool().query(
    `INSERT INTO rule_template
       (id, kind, code, name_ar, template_version, parameter_schema, implementation_key,
        supersedes_template_id)
     VALUES ($1, $2, $3, $4, $5, $6::jsonb, $7, $8)
     ON CONFLICT (id) DO NOTHING`,
    [
      row.id,
      row.kind,
      row.code,
      row.nameAr,
      row.version,
      JSON.stringify(row.parameterSchema),
      row.implementationKey,
      row.supersedesId,
    ],
  )
}

/** Every NON-pay_model kind: one code (`default`), versions 1..current. */
async function seedDefaultCodeTemplates(): Promise<void> {
  for (const kind of RULE_KINDS) {
    if (kind === 'pay_model') continue
    const currentVersion = TEMPLATE_CURRENT_VERSION[kind] ?? 1
    const historical = HISTORICAL_TEMPLATE_SCHEMAS[kind] ?? {}

    // Oldest first, so each `supersedes_template_id` names a row that already exists.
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
      await insertTemplateRow({
        id,
        kind,
        code: 'default',
        nameAr: KIND_NAME_AR[kind],
        version,
        parameterSchema,
        implementationKey: NOT_IMPLEMENTED_TEMPLATE,
        supersedesId: previousId,
      })
      previousId = id
    }
  }
}

/**
 * The `pay_model` kind: SIX codes. `monthly` runs the version chain (v1 today, PD-359);
 * the five new codes are each a v1 row with their own schema and the
 * `NotImplementedTemplate` sentinel until T06 lands the evaluators.
 */
async function seedPayModelTemplates(): Promise<void> {
  for (const code of PAY_MODEL_CODES) {
    const schema = PAY_MODEL_TEMPLATE_SCHEMAS[code]

    if (code !== 'monthly') {
      await insertTemplateRow({
        id: payModelTemplateId(code),
        kind: 'pay_model',
        code,
        nameAr: PAY_MODEL_NAME_AR[code],
        version: 1,
        parameterSchema: z.toJSONSchema(schema),
        // T06 lands the five evaluators: no longer the `NotImplementedTemplate` sentinel,
        // so the dry runner's skip detection stops skipping them (§3).
        implementationKey: `PayrollPayModel:${code}`,
        supersedesId: null,
      })
      continue
    }

    const currentVersion = TEMPLATE_CURRENT_VERSION.pay_model ?? 1
    const historical = HISTORICAL_TEMPLATE_SCHEMAS.pay_model ?? {}
    let previousId: string | null = null
    for (let version = 1; version <= currentVersion; version++) {
      const parameterSchema =
        version === currentVersion ? z.toJSONSchema(schema) : historical[version]
      if (parameterSchema === undefined) {
        throw new Error(
          `seed: no parameter schema registered for pay_model.monthly v${version} — every ` +
            'superseded version must stay frozen in HISTORICAL_TEMPLATE_SCHEMAS',
        )
      }
      const id = templateIdFor('pay_model', version)
      await insertTemplateRow({
        id,
        kind: 'pay_model',
        code: 'monthly',
        nameAr: PAY_MODEL_NAME_AR.monthly,
        version,
        parameterSchema,
        // `pay_model.monthly` is the one pay model with a real evaluator; the rest are
        // NOT_IMPLEMENTED_TEMPLATE until T06.
        implementationKey: PAY_MODEL_MONTHLY_IMPLEMENTATION,
        supersedesId: previousId,
      })
      previousId = id
    }
  }
}

export async function seedRuleTemplates(): Promise<void> {
  await seedDefaultCodeTemplates()
  await seedPayModelTemplates()
}
