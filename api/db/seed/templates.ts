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
 */

const TEMPLATE_CODE: Partial<Record<RuleKind, string>> = { pay_model: 'monthly' }
const IMPLEMENTATION_KEY: Partial<Record<RuleKind, string>> = { pay_model: 'MonthlyPayModel' }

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

export const templateId = (kind: RuleKind): string => seedId('rule_template', kind)

export async function seedRuleTemplates(): Promise<void> {
  const pool = ownerPool()
  for (const kind of RULE_KINDS) {
    const schema = TEMPLATE_PARAMETER_SCHEMAS[kind]
    const parameterSchema = z.toJSONSchema(schema)
    const code = TEMPLATE_CODE[kind] ?? 'default'
    const implementationKey = IMPLEMENTATION_KEY[kind] ?? NOT_IMPLEMENTED_TEMPLATE

    await pool.query(
      `INSERT INTO rule_template
         (id, kind, code, name_ar, template_version, parameter_schema, implementation_key)
       VALUES ($1, $2, $3, $4, 1, $5::jsonb, $6)
       ON CONFLICT (id) DO NOTHING`,
      [templateId(kind), kind, code, KIND_NAME_AR[kind], JSON.stringify(parameterSchema), implementationKey],
    )
  }
}
