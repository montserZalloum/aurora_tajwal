/**
 * The A-6 lookups, the job titles and grades under them, and the effective-dated
 * DEFAULT rates a new contract form is prefilled from (phase-1 spec §1.4 and §4,
 * `FR-EMP-6`, PRD §3.2 table A-6, migration `0102_lookups_and_price_lists.sql`).
 *
 * Everything a screen offers as a dropdown lives in a table with its own editor.
 * Requirements §7-7 makes banks a LOOKUP rather than free text for a concrete
 * reason: a bank name typed twice, two different ways, is a payment file that
 * bounces on a spelling — and the same argument covers nationalities, contract
 * types, EXCHANGE HOUSES, allowance types, settlement categories and non-labour
 * kinds.
 *
 * The seven differ by three or four fields and share every rule that matters, so each
 * is declared once and then indexed by its URL segment in `LOOKUP_CREATE_SCHEMAS`,
 * `LOOKUP_UPDATE_SCHEMAS` and `LOOKUP_ROW_SCHEMAS` — the move
 * `TEMPLATE_PARAMETER_SCHEMAS` makes for rule kinds. One controller then serves the
 * whole `/lookups/{kind}` family and the A-6 screen iterates `LOOKUP_KINDS` instead
 * of importing seven modules; an eighth lookup is a row in a const, not a new file —
 * `exchange-houses` was exactly that, added in 0611 without a controller or a service.
 *
 * Two invariants shape the rest:
 *
 *   INV-10 — nothing is hard-deleted. Every lookup ARCHIVES (`archiveLookupSchema`),
 *   which is why no delete payload exists anywhere below, and why the read rows carry
 *   `usage_count`: whoever archives a row can see what still points at it first. The
 *   archived row keeps every historical reference resolving; the service refuses only
 *   NEW references to it.
 *
 *   INV-5 — money crosses the wire as a decimal string. `default_pay_rate` and
 *   `default_billing_rate` are `positiveMoneyString`, never JS numbers.
 */

import { z } from 'zod'
import type { ZodTypeAny } from 'zod'
import { pageQuerySchema } from './pagination.js'
import {
  PAY_RATE_KINDS,
  code,
  dateString,
  id,
  nameAr,
  nameEn,
  positiveMoneyString,
  reasonText,
  validitySchema,
} from './common.js'

// ------------------------------------------------------------------ shared

/**
 * What every lookup read row carries beyond its own fields (spec §4, "usage count in
 * the list"). `usage_count` is the number of live rows pointing at this one; it is on
 * the list rather than behind a second request because the archive action is offered
 * on the same row, and archiving a nationality forty people hold is a decision the
 * operator can only take with the forty in front of them.
 */
export const lookupRowMetaSchema = z.object({
  id,
  /** ISO-8601 instant, `null` while the row is live. INV-10: archived, never deleted. */
  archived_at: z.string().nullable(),
  usage_count: z.int().min(0),
})
export type LookupRowMeta = z.infer<typeof lookupRowMetaSchema>

/**
 * `POST /lookups/{kind}/{id}/archive`. The only way a lookup row leaves a dropdown.
 * The reason is optional because §5.8 does not list a lookup archive among the
 * sensitive actions that mandate one, but it is recorded when given: "who retired
 * «موسمي» and why" is the question asked six months later, not six minutes later.
 */
export const archiveLookupSchema = z.object({
  reason: reasonText.nullable().default(null),
})
export type ArchiveLookupInput = z.infer<typeof archiveLookupSchema>

// -------------------------------------------------------------- nationality

export const createNationalitySchema = z.object({
  code,
  name_ar: nameAr,
  name_en: nameEn,
})
export type CreateNationalityInput = z.infer<typeof createNationalitySchema>

/**
 * `code` is not editable on any lookup: it is the stable handle the seeds, the
 * customer's own sheets and every export join on, and a code that changes under a
 * historical reference is worse than a name spelled wrong. Fix a bad code by
 * archiving the row and creating its replacement.
 */
export const updateNationalitySchema = createNationalitySchema.omit({ code: true })
export type UpdateNationalityInput = z.infer<typeof updateNationalitySchema>

export const nationalityRowSchema = createNationalitySchema.extend(lookupRowMetaSchema.shape)
export type NationalityRow = z.infer<typeof nationalityRowSchema>

// ------------------------------------------------------------ contract type

/**
 * «أنواع العقود» (دائم · موسمي · مؤقت · تدريب). Distinct from the contract's
 * `attendance_type`, which is HOW the man is paid: that is a mandatory column on the
 * contract, checked against the four values, and never a lookup row and never a tag
 * (PD-10, third meeting §5.4).
 */
export const createContractTypeSchema = z.object({
  code,
  name_ar: nameAr,
  name_en: nameEn,
})
export type CreateContractTypeInput = z.infer<typeof createContractTypeSchema>

export const updateContractTypeSchema = createContractTypeSchema.omit({ code: true })
export type UpdateContractTypeInput = z.infer<typeof updateContractTypeSchema>

export const contractTypeRowSchema = createContractTypeSchema.extend(lookupRowMetaSchema.shape)
export type ContractTypeRow = z.infer<typeof contractTypeRowSchema>

// -------------------------------------------------------------------- bank

/**
 * A BIC is eight characters, or eleven with a branch suffix. Validated rather than
 * accepted as free text for the same reason the bank itself is a lookup: the SWIFT
 * code is what the payment file carries, and a transposed character in it is money
 * that leaves and does not arrive. `null` is allowed — several local banks are paid
 * by IBAN alone and the corpus has rows with no BIC at all.
 */
export const swiftCode = z
  .string()
  .regex(/^[A-Z]{6}[A-Z0-9]{2}([A-Z0-9]{3})?$/, 'a BIC: 8 or 11 upper-case letters and digits')
  .nullable()
  .default(null)

export const createBankSchema = z.object({
  code,
  name_ar: nameAr,
  name_en: nameEn,
  swift: swiftCode,
})
export type CreateBankInput = z.infer<typeof createBankSchema>

export const updateBankSchema = createBankSchema.omit({ code: true })
export type UpdateBankInput = z.infer<typeof updateBankSchema>

export const bankRowSchema = createBankSchema.extend(lookupRowMetaSchema.shape)
export type BankRow = z.infer<typeof bankRowSchema>

// ---------------------------------------------------------- allowance type

/**
 * What the line IS, which decides where phase 5 puts it — not what it is worth.
 *
 * `deduction` is the fourth member and the reason it exists is that half the customer's
 * catalogue is one: «البدلات والاستقطاعات» is five `AL-…` allowances and five `DD-…`
 * deductions (social security, the advance instalment, absence, an administrative
 * deduction, health insurance). Migration 0109 widened the CHECK for exactly that (PD-47)
 * and this enum did not follow, so `POST /lookups/allowance-types` refused at the
 * validation pipe what the database would have accepted — the write path for five of the
 * customer's ten rows was closed while both halves looked correct (P1-FIX-17).
 */
export const ALLOWANCE_TYPE_KINDS = ['allowance', 'reimbursement', 'bonus', 'deduction'] as const
export type AllowanceTypeKind = (typeof ALLOWANCE_TYPE_KINDS)[number]

/**
 * The catalogue only. No amount lives here: phase 5 prices allowances through the
 * `allowance_proration` rule kind (DD-14, shipped default tagged unconfirmed), so a
 * site that pays transport differently is a rule, not a second allowance type.
 */
export const createAllowanceTypeSchema = z.object({
  code,
  name_ar: nameAr,
  kind: z.enum(ALLOWANCE_TYPE_KINDS),
  /** Whether the amount enters the income-tax base. */
  taxable: z.boolean().default(false),
  /** Whether a partial month earns a partial amount; a lump-sum bonus does not. */
  prorated: z.boolean().default(true),
})
export type CreateAllowanceTypeInput = z.infer<typeof createAllowanceTypeSchema>

/**
 * `kind`, `taxable` and `prorated` stay editable: they are configuration a payroll
 * accountant corrects, and phase 5 reads them as of the run, not as of the row's
 * creation. Correcting one after a closed period is a re-open, which is phase 5's
 * gate to enforce — not something this schema can decide.
 */
export const updateAllowanceTypeSchema = createAllowanceTypeSchema.omit({ code: true })
export type UpdateAllowanceTypeInput = z.infer<typeof updateAllowanceTypeSchema>

export const allowanceTypeRowSchema = createAllowanceTypeSchema.extend(lookupRowMetaSchema.shape)
export type AllowanceTypeRow = z.infer<typeof allowanceTypeRowSchema>

// ----------------------------------------------------- settlement category

/**
 * `+1` adds to the settlement, `-1` deducts. A signed int rather than a boolean
 * because the sheets read «فئات المخالصة» as signed lines, and a boolean named
 * `is_deduction` inverts itself in somebody's head every time it is read.
 */
export const SETTLEMENT_SIGNS = [1, -1] as const
export type SettlementSign = (typeof SETTLEMENT_SIGNS)[number]

export const createSettlementCategorySchema = z.object({
  code,
  name_ar: nameAr,
  sign: z.literal(SETTLEMENT_SIGNS),
})
export type CreateSettlementCategoryInput = z.infer<typeof createSettlementCategorySchema>

/**
 * `sign` is editable, and it is the one field on any lookup here that changes the
 * meaning of a line rather than its label. Phase 5's `settlement_component` stores
 * its own signed amount, so flipping a category does not rewrite settled money — but
 * A-6 shows the usage count beside this field for a reason.
 */
export const updateSettlementCategorySchema = createSettlementCategorySchema.omit({ code: true })
export type UpdateSettlementCategoryInput = z.infer<typeof updateSettlementCategorySchema>

export const settlementCategoryRowSchema = createSettlementCategorySchema.extend(
  lookupRowMetaSchema.shape,
)
export type SettlementCategoryRow = z.infer<typeof settlementCategoryRowSchema>

// ---------------------------------------------------------- exchange house

/**
 * «شركات الصرافة» — the seventh lookup, and it exists for the reason `bank` does.
 *
 * The exchange house shipped as free text on `person_disbursement_profile`, against the
 * channel case I1 puts 346 of 456 shutdown rows on and case I6 puts 141,220 JOD through
 * with no coordinates at all. A house typed into a form cannot be archived when the
 * branch closes, cannot be counted before somebody archives it, and cannot be corrected
 * anywhere but row by row. Same columns as `nationality`: there is nothing a house
 * carries that a code and two names do not say.
 */
export const createExchangeHouseSchema = z.object({
  code,
  name_ar: nameAr,
  name_en: nameEn,
})
export type CreateExchangeHouseInput = z.infer<typeof createExchangeHouseSchema>

export const updateExchangeHouseSchema = createExchangeHouseSchema.omit({ code: true })
export type UpdateExchangeHouseInput = z.infer<typeof updateExchangeHouseSchema>

export const exchangeHouseRowSchema = createExchangeHouseSchema.extend(lookupRowMetaSchema.shape)
export type ExchangeHouseRow = z.infer<typeof exchangeHouseRowSchema>

// ------------------------------------------- SS and advance reasons (PD-571)

/**
 * «أسباب الضمان الاجتماعي» and «أسباب السلف» — two reason vocabularies the owner put under
 * A-6 (27 Sep 2026, PD-571) rather than A-21: plain code-and-name lists with nothing
 * domain-specific to carry, which is what a reference list is.
 *
 * Unlike the other seven they have no table of their own. They are `reason_code` rows in
 * the `ss` and `advance` domains, because the columns that point at them already point at
 * `reason_code` — `ss_assessment.warning_reason_code_id` (0508),
 * `advance_recovery.write_off_reason_code_id` (0507) — and so do `override.reason_code_id
 * NOT NULL` and `audit_event.reason_code_id` (0004), which a write-off fills with the same
 * id. A separate table would orphan the override ledger RP-3 reports over. Archive here
 * is `reason_code.retired_at`, surfaced as `archived_at` like every other row on this wire.
 */
export const createReasonListItemSchema = z.object({
  code,
  name_ar: nameAr,
  name_en: nameEn,
})
export type CreateReasonListItemInput = z.infer<typeof createReasonListItemSchema>

export const updateReasonListItemSchema = createReasonListItemSchema.omit({ code: true })
export type UpdateReasonListItemInput = z.infer<typeof updateReasonListItemSchema>

export const reasonListItemRowSchema = createReasonListItemSchema.extend(lookupRowMetaSchema.shape)
export type ReasonListItemRow = z.infer<typeof reasonListItemRowSchema>

/**
 * The `reason_code.domain` each reason-list kind is scoped to. A-21 does not offer these
 * domains: one vocabulary, one editor.
 */
export const LOOKUP_REASON_DOMAIN_BY_KIND = {
  'ss-reasons': 'ss',
  'advance-reasons': 'advance',
  'rules-reasons': 'rules',
} as const
export type ReasonLookupKind = keyof typeof LOOKUP_REASON_DOMAIN_BY_KIND

// --------------------------------------------------------- non-labour kind

/**
 * Phase 7's `non_labor_item.kind`. The catalogue is here because A-6 owns every
 * lookup editor; the items and their prices belong to billing.
 */
export const createNonLaborKindSchema = z.object({
  code,
  name_ar: nameAr,
})
export type CreateNonLaborKindInput = z.infer<typeof createNonLaborKindSchema>

export const updateNonLaborKindSchema = createNonLaborKindSchema.omit({ code: true })
export type UpdateNonLaborKindInput = z.infer<typeof updateNonLaborKindSchema>

export const nonLaborKindRowSchema = createNonLaborKindSchema.extend(lookupRowMetaSchema.shape)
export type NonLaborKindRow = z.infer<typeof nonLaborKindRowSchema>

// ----------------------------------------------------------- the family

/**
 * The URL segment of each lookup: `GET|POST|PUT /lookups/{kind}[/{id}]` and
 * `POST /lookups/{kind}/{id}/archive` (spec §4). Plural and dashed because that is
 * what the path is; the singular table name is `LOOKUP_ENTITY_BY_KIND`.
 */
export const LOOKUP_KINDS = [
  'nationalities',
  'contract-types',
  'banks',
  'exchange-houses',
  'allowance-types',
  'settlement-categories',
  'non-labor-kinds',
  'ss-reasons',
  'advance-reasons',
  'rules-reasons',
] as const
export type LookupKind = (typeof LOOKUP_KINDS)[number]

/** `?q=` — a blank or whitespace-only search is no filter at all, not a 422. */
const blankToUndefined = z
  .string()
  .trim()
  .max(200)
  .optional()
  .transform((value) => (value ? value : undefined))

/** `GET /lookups/{kind}?include_archived=&q=`. */
export const lookupListQuerySchema = z.strictObject({
  include_archived: z.enum(['true', 'false']).optional(),
  q: blankToUndefined,
  ...pageQuerySchema.shape,
})
export type LookupListQueryInput = z.infer<typeof lookupListQuerySchema>

/** A-5 list filters; all three routes share the same strict paging contract. */
export const jobTitleListQuerySchema = z.strictObject({
  include_archived: z.enum(['true', 'false']).optional(),
  billing_only: z.enum(['true', 'false']).optional(),
  q: blankToUndefined,
  ...pageQuerySchema.shape,
})
export type JobTitleListQueryInput = z.infer<typeof jobTitleListQuerySchema>

export const gradeListQuerySchema = z.strictObject({
  include_archived: z.enum(['true', 'false']).optional(),
  q: blankToUndefined,
  ...pageQuerySchema.shape,
})
export type GradeListQueryInput = z.infer<typeof gradeListQuerySchema>

export const rateListQuerySchema = z.strictObject({
  as_of: dateString.optional(),
  ...pageQuerySchema.shape,
})
export type RateListQueryInput = z.infer<typeof rateListQuerySchema>

/**
 * Segment → table, which is also the audit `entity_type`. The controller needs the
 * mapping to exist somewhere, and here it is checked against `LookupKind` by the
 * compiler rather than assembled from the segment by string surgery.
 */
export const LOOKUP_ENTITY_BY_KIND: Record<LookupKind, string> = {
  nationalities: 'nationality',
  'contract-types': 'contract_type',
  banks: 'bank',
  'exchange-houses': 'exchange_house',
  'allowance-types': 'allowance_type',
  'settlement-categories': 'settlement_category',
  'non-labor-kinds': 'non_labor_kind',
  'ss-reasons': 'reason_code',
  'advance-reasons': 'reason_code',
  'rules-reasons': 'reason_code',
}

/** The POST body for each kind, so one controller and one A-6 form serve all six. */
export const LOOKUP_CREATE_SCHEMAS: Record<LookupKind, ZodTypeAny> = {
  nationalities: createNationalitySchema,
  'contract-types': createContractTypeSchema,
  banks: createBankSchema,
  'exchange-houses': createExchangeHouseSchema,
  'allowance-types': createAllowanceTypeSchema,
  'settlement-categories': createSettlementCategorySchema,
  'non-labor-kinds': createNonLaborKindSchema,
  'ss-reasons': createReasonListItemSchema,
  'advance-reasons': createReasonListItemSchema,
  'rules-reasons': createReasonListItemSchema,
}

/** The PUT body for each kind. `code` is absent from all six on purpose. */
export const LOOKUP_UPDATE_SCHEMAS: Record<LookupKind, ZodTypeAny> = {
  nationalities: updateNationalitySchema,
  'contract-types': updateContractTypeSchema,
  banks: updateBankSchema,
  'exchange-houses': updateExchangeHouseSchema,
  'allowance-types': updateAllowanceTypeSchema,
  'settlement-categories': updateSettlementCategorySchema,
  'non-labor-kinds': updateNonLaborKindSchema,
  'ss-reasons': updateReasonListItemSchema,
  'advance-reasons': updateReasonListItemSchema,
  'rules-reasons': updateReasonListItemSchema,
}

/** The list/read row for each kind, every one of them carrying `usage_count`. */
export const LOOKUP_ROW_SCHEMAS: Record<LookupKind, ZodTypeAny> = {
  nationalities: nationalityRowSchema,
  'contract-types': contractTypeRowSchema,
  banks: bankRowSchema,
  'exchange-houses': exchangeHouseRowSchema,
  'allowance-types': allowanceTypeRowSchema,
  'settlement-categories': settlementCategoryRowSchema,
  'non-labor-kinds': nonLaborKindRowSchema,
  'ss-reasons': reasonListItemRowSchema,
  'advance-reasons': reasonListItemRowSchema,
  'rules-reasons': reasonListItemRowSchema,
}

// --------------------------------------------------------------- job title

/**
 * `is_billing_title` is `FR-BIL-1`: what the client is billed for is not always what
 * the man is called, and the contract carries both `job_title_id` and
 * `billing_title_id` because they routinely differ.
 *
 * `legal_entity_id` is deliberately not in the payload — the column defaults to the
 * single default entity (third meeting §2.4) and no screen offers a choice yet.
 */
export const createJobTitleSchema = z.object({
  code,
  name_ar: nameAr,
  name_en: nameEn,
  is_billing_title: z.boolean().default(false),
})
export type CreateJobTitleInput = z.infer<typeof createJobTitleSchema>

export const updateJobTitleSchema = createJobTitleSchema.omit({ code: true })
export type UpdateJobTitleInput = z.infer<typeof updateJobTitleSchema>

/**
 * `headcount` is computed from LIVE contracts, not from every contract ever written
 * (spec §4), so a title that carried thirty men last winter and none today reads
 * zero and can be archived without argument. `grade_count` is what A-5's matrix tab
 * sizes itself from.
 */
export const jobTitleRowSchema = createJobTitleSchema.extend({
  id,
  archived_at: z.string().nullable(),
  headcount: z.int().min(0),
  grade_count: z.int().min(0),
})
export type JobTitleRow = z.infer<typeof jobTitleRowSchema>

// ------------------------------------------------------------------- grade

/**
 * Grades are per title, never global: an LP welder at 40/day and an HP welder at
 * 80/day are one title at two grades, and the same letter means different things
 * under different titles. The title comes from the path
 * (`POST /job-titles/{id}/grades`), which is why it is not in the body.
 */
export const createGradeSchema = z.object({
  code,
  /** Optional: most grades in the corpus are a bare letter with nothing to add. */
  name_ar: nameAr.nullable().default(null),
  /** Display order within the title — grades are not alphabetical. */
  sort_order: z.int().default(0),
})
export type CreateGradeInput = z.infer<typeof createGradeSchema>

export const updateGradeSchema = createGradeSchema.omit({ code: true })
export type UpdateGradeInput = z.infer<typeof updateGradeSchema>

export const gradeRowSchema = createGradeSchema.extend({
  id,
  job_title_id: id,
  archived_at: z.string().nullable(),
  /** Live contracts at this grade — the same "can I archive this?" question. */
  headcount: z.int().min(0),
})
export type GradeRow = z.infer<typeof gradeRowSchema>

// -------------------------------------------- job title × grade default rate

/**
 * DEFAULTS, for prefilling a new contract form, and nothing else.
 *
 * The contract's own `pay_rate` is authoritative — «ممكن ميكانيكي يكون فيه أربعة
 * ريتات» — and a gate test (`title-rate-not-in-money-path.spec.ts`) scans
 * `api/src/money/**` and `api/src/operations/**` and FAILS on any reference to
 * `job_title_grade_rate`. No payroll- and no billing-facing read ever consults it.
 * It exists because `FR-EMP-6` asks for effective-dated rate changes and A-5 shows a
 * rate column; it must never become the place a payslip reads its rate from.
 *
 * Effective-dated per (title, grade): the range is half-open `[valid_from, valid_to)`
 * and the table's exclusion constraint rejects an overlap outright, so a new rate is
 * a successor row, not an edit. Case A8's arithmetic is the reason the bound is
 * exclusive — memo 29-4 means the old rate through 04-29 and the new one from 04-30,
 * zero overlapping days.
 *
 * `job_title_id` comes from the path (`POST /job-titles/{id}/rates`).
 */
export const createJobTitleGradeRateSchema = z
  .object({
    grade_id: id,
    ...validitySchema.shape,
    default_pay_rate_kind: z.enum(PAY_RATE_KINDS),
    /** A decimal string (INV-5). `Money.of()` is the only thing that parses it. */
    default_pay_rate: positiveMoneyString,
    /** Absent on a title nobody bills for; the price list is billing's real source. */
    default_billing_rate: positiveMoneyString.nullable().default(null),
  })
  .superRefine((rate, ctx) => {
    if (rate.valid_to !== null && rate.valid_to <= rate.valid_from) {
      ctx.addIssue({
        code: 'custom',
        message: 'valid_to must be after valid_from — the range is half-open [from, to)',
        path: ['valid_to'],
      })
    }
  })
export type CreateJobTitleGradeRateInput = z.infer<typeof createJobTitleGradeRateSchema>

/**
 * `GET /job-titles/{id}/rates?as_of=` returns these. Written out rather than derived
 * from the create schema because a refined schema has no `.extend()`.
 */
export const jobTitleGradeRateRowSchema = z.object({
  id,
  job_title_id: id,
  grade_id: id,
  valid_from: dateString,
  valid_to: dateString.nullable(),
  default_pay_rate_kind: z.enum(PAY_RATE_KINDS),
  default_pay_rate: positiveMoneyString,
  default_billing_rate: positiveMoneyString.nullable(),
})
export type JobTitleGradeRateRow = z.infer<typeof jobTitleGradeRateRowSchema>
