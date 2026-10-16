/**
 * Identity — persons, the four identifier chains, employment contracts, resolution and
 * merge (PRD §3.2.2 and §3.5, phase-1 spec §1.2 and §2.1–§2.3, migration
 * `api/db/migrations/0103_identity.sql`).
 *
 * A person is not a row in a payroll sheet. He is one master job number with four
 * parallel identifier chains (case A1: حسام is 82308 internally, TB121 on the Attarat
 * device, BioTime 12 at Maintenance), as many concurrent contracts as the work needs
 * (A2, A3), and a history that survives being merged with his own duplicate (A5, A6).
 * Every one of those was a real defect in the customer's spreadsheets. Each is closed by
 * a constraint in 0103 and by a shape here, and the two must agree field for field —
 * a schema that admits what the database rejects only moves the failure later.
 *
 * Four things this file exists to make impossible:
 *
 *   **A date inside a name.** Tadamon kept hire dates in the name string, so end of
 *   service could not be computed for anybody (FR-MIG-2, case A10). `hire_date` is
 *   required, and `createPersonSchema` REJECTS a `name_ar` carrying a date-like token
 *   with the issue pointed at `hire_date` — the field the value belongs in.
 *
 *   **An undated amendment.** A8's one undated memo was never split, so a man was paid
 *   the wrong rate for a month. `amendContractSchema` requires `effective_from`: a 422,
 *   never a silent split at today's date. Ordinary amendments use a successor; N-6's
 *   explicit, reason-required option permits only an audited pay-rate correction from the
 *   row's original first day while its period remains financially open. `effective_from`
 *   is the FIRST DAY AT THE NEW RATE for ordinary amendments (DD-9: the memo day is paid
 *   at the old rate), so the API takes an unambiguous date and E-3 derives memo + 1.
 *
 *   **A name used as evidence.** `matched_on` admits only MERGE_MATCH_SIGNALS, and a name
 *   is not among them (INV-8, case A5: سامي العموش appears twice with the identical name
 *   string and two different national ids — two men). Name similarity may be computed for
 *   DISPLAY and may never reach `matched_on` or `score`.
 *
 *   **A rate as a float.** Every amount is a decimal STRING (INV-5): `"1.2500"` and
 *   `"2.2500"` are عتويل's two live hourly rates (A2), `"40.0000"` is نورالدين's daily
 *   rate (A9). A float that has already lost precision cannot be recovered later.
 *
 * `attendance_type` is mandatory on the contract and is never a tag (PD-10, third meeting
 * §5.4), and a masked field is `'•••'` with a sibling `_masked` map (PD-26). The read
 * types say both out loud, so a client cannot mistake "you may not see this" for "this is
 * not recorded".
 */

import { z } from 'zod'
import {
  ATTENDANCE_TYPES,
  PAY_RATE_KINDS,
  type AttendanceType,
  type PayRateKind,
  PAY_RATE_KIND_LABEL_AR,
  dateString,
  overtimeEligibilityAllowed,
  requiredPayRateKind,
  id,
  nameAr,
  nameEn,
  patchOf,
  positiveMoneyString,
  reasonText,
  validitySchema,
} from './common.js'
import type { FieldError } from './errors.js'
import type { BadgeReprocessOutcome } from './onboarding.js'
import { pageQuerySchema } from './pagination.js'
import type { ContractAllowanceScope } from './payroll/rows.js'

// ------------------------------------------------------------------ closed sets

/**
 * `draft` = created by field onboarding or bulk mobilization and not yet approved by HR
 * (FR-EMP-8). A trigger rejects an employment contract for a draft person; phase 5 refuses
 * payment instructions for one.
 */
export const PERSON_STATUSES = ['draft', 'probation', 'active', 'suspended', 'archived'] as const
export type PersonStatus = (typeof PERSON_STATUSES)[number]

export const PERSON_GENDERS = ['male', 'female'] as const
export type PersonGender = (typeof PERSON_GENDERS)[number]

/**
 * The four parallel chains plus the national id (FR-EMP-1, case A1). Uniqueness holds only
 * within `(kind, scope, period)` — the same digits belong to different people on different
 * devices, and BioTime ids 8–68 are a disjoint space from job numbers. That is how the
 * client's hardware works; it is not a defect to be normalised away.
 */
export const IDENTIFIER_KINDS = [
  'internal_reference',
  'client_badge',
  'biotime_id',
  'statement_serial',
  'national_id',
] as const
export type IdentifierKind = (typeof IDENTIFIER_KINDS)[number]

export const CONTRACT_STATUSES = ['active', 'ended', 'suspended'] as const
export type ContractStatus = (typeof CONTRACT_STATUSES)[number]

/** E-5's review states. `merged` is terminal and carries the `merge_id` that closed it. */
export const MERGE_CANDIDATE_STATUSES = [
  'pending',
  'weak',
  'confirmed',
  'dismissed',
  'merged',
] as const
export type MergeCandidateStatus = (typeof MERGE_CANDIDATE_STATUSES)[number]

/**
 * The only admissible reasons for proposing a merge (INV-8, case A5). A NAME is not a
 * signal and is deliberately not expressible here: two men share the identical `name_ar`
 * سامي العموش and differ only by national id, and a scanner that scored on name similarity
 * would propose merging them.
 *
 * The database backs this up rather than trusting the service:
 * `merge_candidate_matched_on_is_evidence` CHECKs `matched_on <@ ARRAY[...]` with exactly
 * these four values, so `name` is refused at the schema — not by the UI, not by the
 * service, by the database.
 */
export const MERGE_MATCH_SIGNALS = [
  'national_id',
  'passport_no',
  'birth_date_phone',
  'identifier_value',
] as const
export type MergeMatchSignal = (typeof MERGE_MATCH_SIGNALS)[number]

/** The three outcomes of §2.1. Two of them are quarantines, and neither creates a person. */
export const RESOLVE_STATUSES = ['resolved', 'unknown_badge', 'ambiguous_badge'] as const
export type ResolveStatus = (typeof RESOLVE_STATUSES)[number]

/** `GET /persons` — the filter keys are deliberately closed at the HTTP boundary. */
export const personListQuerySchema = z.strictObject({
  q: z.string().trim().min(1).max(200).optional(),
  scope: z.string().min(1).optional(),
  site: id.optional(),
  department: id.optional(),
  contract_window_from: dateString.optional(),
  contract_window_to: dateString.optional(),
  attendance_type: z.enum(ATTENDANCE_TYPES).optional(),
  status: z.enum(PERSON_STATUSES).optional(),
  tag: id.optional(),
  include_drafts: z.enum(['true', 'false']).optional(),
  ...pageQuerySchema.shape,
}).superRefine((query, context) => {
  if ((query.contract_window_from === undefined) !== (query.contract_window_to === undefined)) {
    context.addIssue({
      code: 'custom',
      path: [query.contract_window_from === undefined ? 'contract_window_from' : 'contract_window_to'],
      message: 'contract window requires both start and end dates',
    })
  }
  if (
    query.contract_window_from !== undefined &&
    query.contract_window_to !== undefined &&
    query.contract_window_from > query.contract_window_to
  ) {
    context.addIssue({
      code: 'custom',
      path: ['contract_window_to'],
      message: 'contract window end must be on or after its start',
    })
  }
})
export type PersonListQueryInput = z.infer<typeof personListQuerySchema>

/** `GET /persons/{id}/financial-account` — the scoped E-6 read envelope. */
const financialAccountListEnvelopeSchema = z.strictObject({
  rows: z.array(z.unknown()),
  total_row_count: z.int().nonnegative(),
  totals: z.record(z.string(), z.string()),
})

export const financialAccountSuspenseSchema = z.strictObject({
  balance: z.string(),
  opened_at: z.string().nullable(),
  /** Resolved by the server from the entity's reason-code catalogue. */
  reason_name_ar: nameAr.nullable(),
  held: z.boolean(),
})

export const financialAccountResponseSchema = z.strictObject({
  person_id: id,
  person_name_ar: nameAr,
  master_job_number: z.string().nullable(),
  as_of: dateString,
  current_advance: z.unknown().nullable(),
  advances: financialAccountListEnvelopeSchema,
  ledger: financialAccountListEnvelopeSchema,
  leave: financialAccountListEnvelopeSchema,
  suspense: financialAccountSuspenseSchema,
  _masked: z.strictObject({ suspense_balance: z.literal(true).optional() }).optional(),
  trace_id: z.string().min(1),
})
export type FinancialAccountResponse = z.infer<typeof financialAccountResponseSchema>

/** `GET /persons/{id}/identifiers`. */
export const personIdentifierListQuerySchema = z.strictObject({
  ...pageQuerySchema.shape,
})
export type PersonIdentifierListQuery = z.infer<typeof personIdentifierListQuerySchema>

/** `GET /persons/{id}/contracts?as_of=`. */
export const personContractListQuerySchema = z.strictObject({
  as_of: dateString.optional(),
  ...pageQuerySchema.shape,
})
export type PersonContractListQuery = z.infer<typeof personContractListQuerySchema>

/** `GET /employment-contracts/work-package-options?site_id=&effective_from=` (E-3). */
export const employmentContractWorkPackageOptionsQuerySchema = z.strictObject({
  site_id: id,
  effective_from: dateString,
})
export type EmploymentContractWorkPackageOptionsQuery = z.infer<typeof employmentContractWorkPackageOptionsQuerySchema>

/** Narrow E-3 picker row. Commercial budgets and other work-package fields are intentionally absent. */
export const employmentContractWorkPackageOptionSchema = z.strictObject({
  id,
  name_ar: nameAr,
  client_name_ar: nameAr,
  commercial_contract_code: z.string().min(1),
  valid_from: dateString,
  valid_to: dateString.nullable(),
  commercial_contract_valid_from: dateString,
  commercial_contract_valid_to: dateString.nullable(),
})
export type EmploymentContractWorkPackageOption = z.infer<typeof employmentContractWorkPackageOptionSchema>
export type EmploymentContractWorkPackageOptionsResponse = { rows: EmploymentContractWorkPackageOption[] }

/** The org-side contract list has the same date filter and a closed key set. */
export const contractListQuerySchema = z.strictObject({
  as_of: dateString.optional(),
  ...pageQuerySchema.shape,
})
export type ContractListQueryInput = z.infer<typeof contractListQuerySchema>

/** `GET /identity/merge-candidates?status=`. */
export const mergeCandidateListQuerySchema = z.strictObject({
  status: z.enum(MERGE_CANDIDATE_STATUSES).optional(),
  ...pageQuerySchema.shape,
})
export type MergeCandidateListQuery = z.infer<typeof mergeCandidateListQuerySchema>

/**
 * `GET /contracts/exempt-conflicts?on=` — PD-673 R9 / study §12.0b **Detect**.
 *
 * `on` is the date the exempt predicate is evaluated ON, and it is not decoration: the
 * predicate is dated (§12.0 — the policy that resolves for a contract on a date is what
 * makes it exempt), so a cohort that was correct last month and conflicts this month only
 * answers when the caller says which day to ask about. Defaults to today server-side.
 */
export const exemptConflictListQuerySchema = z.strictObject({
  on: dateString.optional(),
})
export type ExemptConflictListQuery = z.infer<typeof exemptConflictListQuerySchema>

/**
 * One configuration conflict (§12.0): the person carries `fingerprint_exempt` while the
 * dated predicate fails on the contract. `reason` is the §12.0 clause that failed, and
 * `not_flagged` is deliberately not among the values a row can carry — a person who is
 * not flagged is not a conflict.
 */
export const EXEMPT_CONFLICT_REASONS = ['pay_not_monthly', 'policy_not_fixed', 'policy_missing_on_date'] as const
export const exemptConflictRowSchema = z.strictObject({
  person_id: id,
  person_name_ar: z.string(),
  master_job_number: z.string().nullable(),
  employment_contract_id: id,
  pay_rate_kind: z.string(),
  reason: z.enum(EXEMPT_CONFLICT_REASONS),
  effective_from: dateString,
  effective_to: dateString.nullable(),
})
export type ExemptConflictRowShape = z.infer<typeof exemptConflictRowSchema>

/** The whole list in one envelope — a data-quality report, not a paged table. */
export const exemptConflictListResponseSchema = z.strictObject({
  on: dateString,
  rows: z.array(exemptConflictRowSchema),
  total_row_count: z.number().int().nonnegative(),
})
export type ExemptConflictListResponse = z.infer<typeof exemptConflictListResponseSchema>

// --------------------------------------------------------------------- masking

/**
 * PD-26. A masked field is the literal `'•••'` — never `null`, because a null still tells
 * the client the field exists and lets it branch on the value's absence. A HIDDEN field's
 * key is absent entirely, which is why every maskable field below is an OPTIONAL property:
 * the client type has to admit that the key may simply not be there.
 */
export type MaskedValue = '•••'

/** A field the projector may return as `'•••'` instead of its value. */
export type Maskable<T> = T | MaskedValue

/**
 * The sibling marker: `{ national_id: true }`. A map rather than a list because
 * `row._masked?.national_id` is the natural check and a map can later carry WHY a field
 * was masked. Hidden fields are named nowhere — mentioning one would confirm it exists.
 */
export type MaskedMap<F extends string> = Partial<Record<F, true>>

/** The person fields the authorisation matrix carries a visibility row for (spec §2.5). */
export const MASKABLE_PERSON_FIELDS = [
  'national_id',
  'passport_no',
  'birth_date',
  'ss_registered_wage',
] as const
export type MaskablePersonField = (typeof MASKABLE_PERSON_FIELDS)[number]

/** The contract fields with a visibility row: both rates (spec §2.5). */
export const MASKABLE_CONTRACT_FIELDS = ['pay_rate', 'billing_rate'] as const
export type MaskableContractField = (typeof MASKABLE_CONTRACT_FIELDS)[number]

// ---------------------------------------------------------------------- person

/**
 * Case A10, at the form. «رجب عبد الحميد سليمان 10-6-2026» is a real Tadamon row: the hire
 * date lived inside the name, so nobody could compute end of service. Any `d-m-yyyy` token
 * anywhere in the name is enough to stop the save.
 */
const DATE_IN_NAME = /\d{1,2}-\d{1,2}-\d{4}/

const carriesDateToken = (name: string | undefined): boolean =>
  name !== undefined && DATE_IN_NAME.test(name)

/**
 * Pointed at `hire_date` and not at `name_ar`, because the useful instruction is where the
 * value BELONGS, not merely that the name is wrong.
 */
const DATE_IN_NAME_MESSAGE =
  'the name carries a date («10-6-2026»); a hire date belongs in the hire-date field, ' +
  'not inside the name'

/**
 * `master_job_number` is absent on purpose: it is assigned on promotion from draft (or on
 * direct HR creation), never reused, never edited, and written as an
 * `internal_reference` identifier in the same transaction so the four chains are uniform.
 * `status` is absent for the same reason — HR creation and field onboarding start a person
 * in different states, and neither is the caller's to choose.
 */
const personFields = z.object({
  name_ar: nameAr,
  name_en: nameEn,
  /** UNIQUE among live persons: a duplicate is a 409 OFFERING a merge candidate, never an
   *  automatic merge (INV-8's spirit — a machine may present evidence, not reach a verdict). */
  national_id: z.string().min(1).max(40).nullable().default(null),
  passport_no: z.string().min(1).max(40).nullable().default(null),
  nationality_id: id.nullable().default(null),
  /** REQUIRED (FR-MIG-2, case A10): end of service cannot be computed without it. */
  hire_date: dateString,
  birth_date: dateString.nullable().default(null),
  gender: z.enum(PERSON_GENDERS).nullable().default(null),
  /** On the PERSON, not the contract (requirements §13 IR-1): one subscription per person,
   *  however many contracts he holds. Sensitive — masked for supervisory roles. */
  ss_registered_wage: positiveMoneyString.nullable().default(null),
  ss_enrolled: z.boolean().default(false),
  /** The SSC enrolment date (0513, PD-372): the EOS enrolled/unenrolled split keys on it.
   *  NULL with `ss_enrolled` reads as «enrolled, date unknown» (QA-157). */
  ss_enrolled_from: dateString.nullable().default(null),
  ss_number: z.string().max(40).nullable().default(null),
  /** FR-EMP-11. A TARGETING ATTRIBUTE only; what it does to pay is a rule (phase 5). */
  fingerprint_exempt: z.boolean().default(false),
  phone: z.string().max(40).nullable().default(null),
  notes: z.string().max(2000).nullable().default(null),
})

export const createPersonSchema = personFields.superRefine((person, ctx) => {
  if (carriesDateToken(person.name_ar)) {
    ctx.addIssue({ code: 'custom', message: DATE_IN_NAME_MESSAGE, path: ['hire_date'] })
  }
})
export type CreatePersonInput = z.infer<typeof createPersonSchema>

/**
 * A partial of the same fields — including `hire_date`, which may be CORRECTED but never
 * cleared. The A10 check runs here too: a name pasted into an edit form is the same hazard
 * as a name pasted into a create form.
 */
/** `patchOf`, not `.partial()`: a partial keeps the defaults and every E-2 save wiped the
 *  SS pot it never sent (E2E-007). */
const personPatchFields = patchOf(personFields)

/**
 * The person fields payroll keys on (QA-165): the SS pot and enrolment (BR-9d, PD-372), the
 * hire date EOS keys on, and the fingerprint exemption that changes what is paid
 * (FR-EMP-11). CHANGING one is a reasoned edit (BR-16) — `PUT /persons/{id}` answers 422
 * `ReasonRequired` without `reason`, and the reason is the audit event's.
 */
export const REASONED_PERSON_FIELDS = [
  'ss_registered_wage',
  'ss_enrolled',
  'ss_enrolled_from',
  'hire_date',
  'fingerprint_exempt',
] as const
export type ReasonedPersonField = (typeof REASONED_PERSON_FIELDS)[number]

export const updatePersonSchema = personPatchFields.extend({
  /** Required when a `REASONED_PERSON_FIELDS` member changes; ignored otherwise. */
  reason: reasonText.optional(),
}).superRefine((person, ctx) => {
  if (carriesDateToken(person.name_ar)) {
    ctx.addIssue({ code: 'custom', message: DATE_IN_NAME_MESSAGE, path: ['hire_date'] })
  }
})
export type UpdatePersonInput = z.infer<typeof updatePersonSchema>

// ------------------------------------------------------------------ identifier

/**
 * `POST /persons/{id}/identifiers`. The person is in the path. Client badges can be
 * site-wide or explicitly device-specific; device mappings override site mappings.
 * A live duplicate within the same effective scope and period is a 409.
 */
export const createIdentifierSchema = z
  .object({
    kind: z.enum(IDENTIFIER_KINDS),
    value: z.string().min(1).max(120),
    /** The serial as the BioTime export carries it — the export has no site identity at
     *  all. Phase 3 creates `device` and adds the foreign key in its own migration. */
    scope_device_serial: z.string().max(120).nullable().default(null),
    scope_site_id: id.nullable().default(null),
    /** Where the mapping came from: an import file, E-4's badge screen, a mobilization batch. */
    source: z.string().max(200).nullable().default(null),
    ...validitySchema.shape,
  })
  .superRefine((identifier, ctx) => {
    if (identifier.valid_to !== null && !(identifier.valid_from < identifier.valid_to)) {
      ctx.addIssue({
        code: 'custom',
        message: 'the range is half-open [from, to): valid_to must be after valid_from',
        path: ['valid_to'],
      })
    }
  })
export type CreateIdentifierInput = z.infer<typeof createIdentifierSchema>

/**
 * `PUT /identifiers/{id}` — VALIDITY ONLY. A badge's kind, value or scope are never edited:
 * changing them in place would rewrite history for every punch already resolved through
 * this row. Closing the row and opening a new one is the only way to reassign a badge, and
 * that is what makes the 07-31 → 08-01 night shift of the previous holder resolve correctly.
 */
export const updateIdentifierValiditySchema = z
  .object({ ...validitySchema.shape })
  .superRefine((validity, ctx) => {
    if (validity.valid_to !== null && !(validity.valid_from < validity.valid_to)) {
      ctx.addIssue({
        code: 'custom',
        message: 'the range is half-open [from, to): valid_to must be after valid_from',
        path: ['valid_to'],
      })
    }
  })
export type UpdateIdentifierValidityInput = z.infer<typeof updateIdentifierValiditySchema>

// ---------------------------------------------------------- employment contract

/**
 * The two cross-field rules the client settled in the call of 21 Sep, in the one place
 * both the pipe and the service read them from.
 *
 * They are NOT a `CHECK` on `employment_contract`. A constraint is retroactive by
 * construction — it would have to be true of every row already written, and the seed
 * alone carries مقطوع contracts with `overtime_eligible = true`. The client asked for the
 * rule on new and amended contracts with the historical rows reported, not corrected, so
 * the rule lives where writes pass and the table keeps its history.
 *
 * `path` is a field the form can bind: E-3 puts the refusal under the box that is wrong,
 * never as a form-wide «تعذّر الحفظ» over eleven inputs.
 */
export function contractShapeIssues(contract: {
  attendance_type: AttendanceType
  pay_rate_kind: PayRateKind
  overtime_eligible: boolean
}): FieldError[] {
  const issues: FieldError[] = []
  const required = requiredPayRateKind(contract.attendance_type)
  if (required !== undefined && contract.pay_rate_kind !== required) {
    issues.push({
      path: 'pay_rate_kind',
      code: 'pay_rate_kind_mismatch',
      message_ar:
        `عقد «${contract.attendance_type}» يُسعَّر لكل ` +
        `${PAY_RATE_KIND_LABEL_AR[required]} وليس لكل ` +
        `${PAY_RATE_KIND_LABEL_AR[contract.pay_rate_kind]}`,
      message_en:
        `a ${contract.attendance_type} contract is priced per ${required}, not per ` +
        `${contract.pay_rate_kind}`,
    })
  }
  if (contract.overtime_eligible && !overtimeEligibilityAllowed(contract.attendance_type)) {
    issues.push({
      path: 'overtime_eligible',
      code: 'overtime_not_allowed_for_attendance_type',
      message_ar: `عقد «${contract.attendance_type}» غير مؤهل للعمل الإضافي`,
      message_en: `a ${contract.attendance_type} contract is never eligible for overtime`,
    })
  }
  return issues
}

/**
 * `POST /persons/{id}/contracts`. Many concurrent contracts per person is the NORMAL case
 * (FR-EMP-2), not an exception: عتويل holds two at one site with different titles (A2) and
 * زيد holds a شهري and a يوميات at two sites on the same day (A3). Only a same
 * (site, department, title) overlap is rejected, by `employment_contract_no_same_post_overlap`;
 * everything wider is legal and produces E-3's amber warning in `warnings[]`.
 *
 * `supersedes_contract_id` is absent from the payload: it is written by `amend`, which is
 * the only thing allowed to create a successor.
 */
export const createContractSchema = z
  .object({
    site_id: id,
    department_id: id.nullable().default(null),
    work_package_id: id.nullable().default(null),
    job_title_id: id,
    grade_id: id.nullable().default(null),
    contract_type_id: id.nullable().default(null),
    /** MANDATORY here and never a tag (PD-10). The four values are the customer's own terms,
     *  stored as written — a translation layer would be one more place for شفتات and يوميات
     *  to be confused with each other. */
    attendance_type: z.enum(ATTENDANCE_TYPES),
    effective_from: dateString,
    effective_to: dateString.nullable().default(null),
    pay_rate_kind: z.enum(PAY_RATE_KINDS),
    /** A decimal STRING: `"1.2500"`, `"2.2500"` (A2), `"40.0000"` (A9). Rates live HERE and
     *  nowhere else — «ممكن ميكانيكي يكون فيه أربعة ريتات» — and `job_title_grade_rate`
     *  only prefills this form. */
    pay_rate: positiveMoneyString,
    /** FR-BIL-1: what the client is billed for may not be the internal title. */
    billing_title_id: id.nullable().default(null),
    billing_rate: positiveMoneyString.nullable().default(null),
    overtime_eligible: z.boolean().default(true),
    /** Exactly one live contract per person carries this; it mirrors
     *  `person.primary_contract_id`. */
    is_primary: z.boolean().default(false),
    pay_model_override_id: id.nullable().default(null),
    /** FR-EMP-15 step 1: the BioTime Work Code that attributes a punch to THIS contract
     *  rather than to the person's other one. Phase 3 consumes it. */
    device_work_code: z.string().trim().min(1).max(60).nullable().default(null),
  })
  .superRefine((contract, ctx) => {
    if (contract.effective_to !== null && !(contract.effective_from < contract.effective_to)) {
      ctx.addIssue({
        code: 'custom',
        message: 'the range is half-open [from, to): effective_to must be after effective_from',
        path: ['effective_to'],
      })
    }
    for (const issue of contractShapeIssues(contract)) {
      ctx.addIssue({ code: 'custom', message: issue.message_en, path: [issue.path] })
    }
  })
export type CreateContractInput = z.infer<typeof createContractSchema>

/**
 * What an amendment may change. `strictObject` here and not elsewhere: an unrecognised key
 * in `changes` must be a 422 and never be quietly stripped, because a stripped key is an
 * amendment the user believes he made and the successor row does not carry.
 *
 * `site_id` is not amendable. A move to another site is a close plus a new contract — the
 * overlap constraint is scoped per (person, site, department, title), so a successor at a
 * different site is a different post, not a version of this one.
 */
export const contractChangesSchema = z
  .strictObject({
    department_id: id.nullable(),
    work_package_id: id.nullable(),
    job_title_id: id,
    grade_id: id.nullable(),
    contract_type_id: id.nullable(),
    attendance_type: z.enum(ATTENDANCE_TYPES),
    pay_rate_kind: z.enum(PAY_RATE_KINDS),
    pay_rate: positiveMoneyString,
    billing_title_id: id.nullable(),
    billing_rate: positiveMoneyString.nullable(),
    overtime_eligible: z.boolean(),
    device_work_code: z.string().trim().min(1).max(60).nullable(),
    pay_model_override_id: id.nullable(),
  })
  .partial()
export type ContractChanges = z.infer<typeof contractChangesSchema>

/**
 * `POST /contracts/{id}/amend` — close plus successor in ONE transaction (case A8,
 * FR-EMP-6).
 *
 * `effective_from` is REQUIRED, and that is the whole point of the schema. A8's undated
 * memo («فني سقايل» with no date) was never split in the source system, so a rate change
 * silently applied to the whole month. Here an amendment without a date is a 422 — never a
 * silent split at today's date. The N-6/G-43 correction is explicitly flagged and may
 * name only `pay_rate`, `work_package_id`, and/or `grade_id` at the contract's own original
 * `effective_from`, while that affected
 * period remains financially open.
 *
 * The date is the FIRST DAY AT THE NEW RATE (DD-9's shipped default pays the memo day at
 * the OLD rate), so memo 2026-04-29 ⇒ `effective_from = 2026-04-30`: the predecessor closes
 * at 2026-04-30 and `[from, to)` leaves the two rows zero overlapping days.
 */
export const amendContractSchema = z
  .object({
    effective_from: dateString,
    changes: contractChangesSchema,
    /** N-6/G-43 path: correct pay rate, work package, and/or grade from the original first day. */
    correction_from_start: z.literal(true).optional(),
    /**
     * REQUIRED. Spec §7 lists «contract amendment» among the sensitive operations whose
     * reason is mandatory, and `identity.contract.amend` is in `SENSITIVE_PERMISSIONS`,
     * which makes the audit writer answer 422 without one anyway. Leaving it optional
     * here would only move that refusal from the validation pipe — where it arrives as a
     * field error the form can bind — to the write path, where it arrives as a bare 422
     * against no field at all. The endpoint table's `{effective_from, changes}` is a
     * shorthand for the two fields the CASE is about, not an exhaustive body.
     */
    reason: reasonText,
  })
  .superRefine((amendment, ctx) => {
    if (Object.values(amendment.changes).every((value) => value === undefined)) {
      ctx.addIssue({
        code: 'custom',
        message: 'an amendment must change something; name at least one field',
        path: ['changes'],
      })
    }
    if (amendment.correction_from_start) {
      const changedKeys = Object.keys(amendment.changes).filter(
        (key) => amendment.changes[key as keyof ContractChanges] !== undefined,
      )
      const correctableFromStart = new Set(['pay_rate', 'work_package_id', 'grade_id'])
      if (changedKeys.some((key) => !correctableFromStart.has(key))) {
        ctx.addIssue({
          code: 'custom',
          message: 'a first-day correction may change only pay rate, work package, and grade',
          path: ['changes'],
        })
      }
      if (changedKeys.length === 0) {
        ctx.addIssue({
          code: 'custom',
          message: 'a first-day correction must change at least one correctable field',
          path: ['changes'],
        })
      }
    }
  })
export type AmendContractInput = z.infer<typeof amendContractSchema>

/** An administrative device-code correction changes no contract dates or pay terms. */
export const correctContractDeviceWorkCodeSchema = z.object({
  device_work_code: z.string().trim().min(1).max(60),
  reason: reasonText.trim(),
})
export type CorrectContractDeviceWorkCodeInput = z.infer<typeof correctContractDeviceWorkCodeSchema>

/**
 * `POST /contracts/{id}/close`. `effective_to` is the first day the contract is NOT live —
 * the same half-open `[from, to)` as everywhere else. The reason is a code from the
 * `reason_code` lookup and not free text, so offboarding reasons stay countable.
 */
export const closeContractSchema = z.object({
  effective_to: dateString,
  reason_code_id: id,
  note: reasonText.nullable().default(null),
})
export type CloseContractInput = z.infer<typeof closeContractSchema>

/**
 * `POST /contracts/{id}/set-primary`. The contract is in the path; the body carries only
 * the audit note, because the change is audited (spec §2.2) and phase 5's `ss_allocation`
 * falls back on this choice when the primary is inactive in a month.
 */
export const setPrimaryContractSchema = z.strictObject({
  note: reasonText.nullable().default(null),
})
export type SetPrimaryContractInput = z.infer<typeof setPrimaryContractSchema>

// ------------------------------------------------------- contract allowances (E-3)
//
// The recurring allowance a contract carries (E2E-R02-003). The AMOUNT lives on
// `contract_allowance` (0513, PD-371), priced by the §2.8 formula its `scope` selects;
// these schemas are the E-3 write path that 0513 left out, so the customer's recurring
// allowance (Run 02: general 50/50/50/0, personal 50) can be entered instead of folded
// into the basic rate.
//
// The operator's «type» IS the `scope`, and it is the model's own §2.8 vocabulary:
//
//   general  — prorated by worked days ÷ pattern days (DD-14);
//   personal — never prorated (PRD §5.5.5);
//   purpose  — per definition (the phase treats it as a flat amount, as personal).
//
// `bonus` is deliberately NOT offered here. 0513 requires a reason CODE on a bonus row
// (`contract_allowance_bonus_is_reasoned`) and a bonus is a one-off researched grant,
// not a recurring contract allowance; E-3's reasoned amendment is the wrong shape for it.
// The read type below still admits it, because a fixture or an import may have written one.

export const CONTRACT_ALLOWANCE_SCOPE_TYPES = ['general', 'personal', 'purpose'] as const
export type ContractAllowanceScopeType = (typeof CONTRACT_ALLOWANCE_SCOPE_TYPES)[number]

/**
 * The product's own words for the §2.8 formula, so the E-3 select reads as payroll reads
 * it. `purpose` is «بحسب الغرض» — the allowance is defined by what it is paid for.
 */
export const CONTRACT_ALLOWANCE_SCOPE_LABEL_AR = {
  general: 'بدل عام',
  personal: 'بدل شخصي',
  purpose: 'بدل بحسب الغرض',
} as const satisfies Record<ContractAllowanceScopeType, string>

/**
 * A positive decimal STRING (INV-5) with up to 4 places — the column's own scale
 * (`NUMERIC(18,4)`). Zero is refused: an allowance row of nothing is not a grant, and the
 * closed form has no way to say «this is an end» other than `valid_to`.
 */
const allowanceAmount = z
  .string()
  .regex(/^\d+(\.\d{1,4})?$/, 'a positive decimal string with up to 4 places, e.g. "50.0000"')
  .refine((value) => !/^0+(\.0*)?$/.test(value), 'the amount must be greater than 0')

/** AD-2/PD-39's half-open range, on the allowance's own dates. */
const allowanceRangeIssue = (
  allowance: { valid_from: string; valid_to: string | null },
  ctx: z.RefinementCtx,
): void => {
  if (allowance.valid_to !== null && !(allowance.valid_from < allowance.valid_to)) {
    ctx.addIssue({
      code: 'custom',
      message: 'the range is half-open [from, to): valid_to must be after valid_from',
      path: ['valid_to'],
    })
  }
}

/**
 * `POST /contracts/{id}/allowances`. `reason` is REQUIRED — like `amendContractSchema`,
 * and for the same §7 reason: the write changes what a man is paid and is audited.
 */
export const createContractAllowanceSchema = z
  .object({
    scope: z.enum(CONTRACT_ALLOWANCE_SCOPE_TYPES),
    amount: allowanceAmount,
    valid_from: dateString,
    valid_to: dateString.nullable().default(null),
    note: z.string().trim().max(1000).nullable().default(null),
    reason: reasonText,
  })
  .superRefine(allowanceRangeIssue)
export type CreateContractAllowanceInput = z.infer<typeof createContractAllowanceSchema>

/**
 * `POST /contracts/{id}/allowances/{allowanceId}/amend` — close plus successor on ONE
 * transaction, the same effective-dated shape as a contract amendment (A8, DD-9): the
 * closed row's `valid_to` and the successor's `valid_from` are the SAME value, so the two
 * share zero days and a rate change is a new window, never an in-place edit (AD-2).
 */
export const amendContractAllowanceSchema = z
  .object({
    effective_from: dateString,
    changes: z
      .strictObject({
        scope: z.enum(CONTRACT_ALLOWANCE_SCOPE_TYPES),
        amount: allowanceAmount,
        note: z.string().trim().max(1000).nullable(),
      })
      .partial(),
    reason: reasonText,
  })
  .superRefine((amendment, ctx) => {
    if (Object.values(amendment.changes).every((value) => value === undefined)) {
      ctx.addIssue({
        code: 'custom',
        message: 'an amendment must change something; name at least one field',
        path: ['changes'],
      })
    }
  })
export type AmendContractAllowanceInput = z.infer<typeof amendContractAllowanceSchema>

/**
 * `POST /contracts/{id}/allowances/{allowanceId}/end`. `effective_to` is the first day the
 * allowance is NOT live — the same half-open `[from, to)` as every other dated row, so an
 * allowance that ends with March is `2026-04-01` and 31 March is still paid.
 */
export const endContractAllowanceSchema = z.object({
  effective_to: dateString,
  reason: reasonText,
})
export type EndContractAllowanceInput = z.infer<typeof endContractAllowanceSchema>

/** `POST /contracts/{id}/allowances/{allowanceId}/void`; the complete transition is audited. */
export const voidContractAllowanceSchema = z.object({ reason: reasonText })
export type VoidContractAllowanceInput = z.infer<typeof voidContractAllowanceSchema>

// ------------------------------------------------------------------- resolution

/**
 * A punch instant as the device reports it — `yyyy-MM-ddTHH:mm[:ss]`, with an optional
 * offset. Business dates are Asia/Amman (CONVENTIONS §3), and BioTime exports a local
 * wall-clock stamp with no zone at all, which is why the offset is optional rather than
 * required. Local to this module: `punched_at` is the only timestamp phase 1 accepts.
 */
const punchedAtString = z
  .string()
  .regex(
    /^\d{4}-\d{2}-\d{2}[T ]\d{2}:\d{2}(:\d{2}(\.\d{1,6})?)?(Z|[+-]\d{2}:\d{2})?$/,
    'a timestamp as yyyy-MM-ddTHH:mm[:ss] with an optional offset',
  )

/**
 * `POST /identity/resolve` (§2.1, PRD §3.5). Used by phase 3's importer; tested here.
 *
 * `site_id` is explicit because a BioTime export carries NO site identity — only the device
 * serial — and until phase 3 creates `device` the caller supplies the site it registered the
 * device under. The signature does not change when it does.
 */
export const resolveIdentitySchema = z.object({
  device_serial: z.string().min(1).max(120),
  site_id: id,
  raw_badge: z.string().min(1).max(120),
  punched_at: punchedAtString,
  /**
   * BR-5's entry date for an OUT-punch: the date of the pending in-punch of the same shift.
   * Absent when no in-punch is pending, in which case the punch's own local date is used.
   * Validity is evaluated on the ENTRY DATE and never on `punched_at` — that is what lets
   * the 06:00 out-punch of a night shift resolve when the badge expired at midnight, and
   * what stops a badge reassigned on the 1st from capturing the previous holder's
   * month-crossing shift.
   */
  pending_in_entry_date: dateString.optional(),
})
export type ResolveIdentityInput = z.infer<typeof resolveIdentitySchema>

/**
 * The result, discriminated on `status` so a caller cannot read `person_id` off a
 * quarantine. Neither quarantine ever creates a person (§7-13): an unknown badge is a row
 * in E-4's list, and an ambiguous one names every candidate identifier rather than picking
 * the lowest id. The resolver reads no name and no client-department string (INV-8).
 */
export const resolveResultSchema = z.discriminatedUnion('status', [
  z.object({
    status: z.literal('resolved'),
    /** Already followed through `person.merged_into_person_id`: a merged man's old badge
     *  still resolves, to the survivor (FR-EMP-5). */
    person_id: id,
    identifier_id: id,
  }),
  z.object({ status: z.literal('unknown_badge') }),
  z.object({
    status: z.literal('ambiguous_badge'),
    /** Two or more live owners in the same scope. Every one of them, so the human deciding
     *  sees the whole conflict. */
    identifier_ids: z.array(id).min(2),
  }),
])
export type ResolveResult = z.infer<typeof resolveResultSchema>

// ------------------------------------------------------------------------ merge

/**
 * `person_merge_distinct` refuses a merge of a person with himself, and a survivor outside
 * the pair is meaningless — the merged row's `merged_into_person_id` has to point at one of
 * the two. Both are checked here so the form can mark the offending field.
 */
const mergePairIssues = (
  merge: { a: string; b: string; survivor: string },
): { message: string; path: [string] }[] => {
  const issues: { message: string; path: [string] }[] = []
  if (merge.a === merge.b) {
    issues.push({ message: 'a and b are the same person', path: ['b'] })
  }
  if (merge.survivor !== merge.a && merge.survivor !== merge.b) {
    issues.push({
      message: 'the survivor must be one of the two persons merged',
      path: ['survivor'],
    })
  }
  return issues
}

/**
 * `POST /persons/merge/preview`. Mandatory before an execute: it lists, per registered
 * `Mover`, what would move, and its hash is what `mergeExecuteSchema` carries back.
 */
export const mergePreviewSchema = z
  .object({ a: id, b: id, survivor: id })
  .superRefine((merge, ctx) => {
    for (const issue of mergePairIssues(merge)) ctx.addIssue({ code: 'custom', ...issue })
  })
export type MergePreviewInput = z.infer<typeof mergePreviewSchema>

/**
 * `POST /persons/merge` — sensitive, audited, and irreversible in one transaction.
 *
 * `preview_hash` is required: an execute without it is a 409, and one whose hash no longer
 * matches the computed preview is a 409 too. Nobody merges two files having seen a picture
 * of a third. `reason_code_id` is required because §5.8 makes a merge's reason mandatory,
 * and `person_merge.reason_code_id` is NOT NULL.
 */
export const mergeExecuteSchema = z
  .object({
    a: id,
    b: id,
    survivor: id,
    reason_code_id: id,
    // Trimmed BEFORE the floor: the sensitive-audit writer refuses a blank reason, and a
    // note of spaces around one letter is blank once the writer has it.
    note: z.string().trim().min(3).max(1000),
    preview_hash: z.string().min(1).max(128),
  })
  .superRefine((merge, ctx) => {
    for (const issue of mergePairIssues(merge)) ctx.addIssue({ code: 'custom', ...issue })
  })
export type MergeExecuteInput = z.infer<typeof mergeExecuteSchema>

/** What one registered `Mover` would move, with a sample so the reviewer sees actual rows. */
export type MergeMoverPreview = {
  /** The mover's entity name — `identifiers`, `contracts`, `tag_memberships`, `documents`… */
  entity: string
  count: number
  sample: readonly string[]
}

/**
 * The preview E-5 renders. `conflicts` is the honest half: two live identifiers with the
 * same `(kind, value, scope)` cannot both survive, so the merged man's is CLOSED at the
 * merge date — never dropped, because a dropped identifier is a punch that stops resolving.
 */
export type MergePreviewResult = {
  a: string
  b: string
  survivor: string
  movers: readonly MergeMoverPreview[]
  conflicts: readonly { entity: string; reason: string; sample: readonly string[] }[]
  /** Echoed back by `mergeExecuteSchema.preview_hash`. */
  preview_hash: string
}

// ------------------------------------------------------------------- read models

/** `GET /persons` — E-1's list row, plus `total_row_count` on the envelope. */
export type PersonListRow = {
  id: string
  master_job_number: string | null
  name_ar: string
  status: PersonStatus
  /** Every site the person holds a live contract at (A3, A4: one man, two sites). */
  sites: readonly string[]
  attendance_types: readonly AttendanceType[]
  tags: readonly string[]
  /** True when the row was reached through the merge redirect — E-1's «مدموج» badge. */
  merged: boolean
}

/**
 * `GET /persons/{id}`. The four sensitive keys are OPTIONAL and their values `Maskable`,
 * which is the type-level statement of PD-26: a supervisory role sees `'•••'` with the key
 * named in `_masked`, an external client rep does not see the key at all, and no client can
 * tell "hidden from you" from "never recorded" — deliberately.
 */
export type PersonRow = {
  id: string
  legal_entity_id: string
  master_job_number: string | null
  name_ar: string
  name_en: string | null
  national_id?: Maskable<string | null>
  passport_no?: Maskable<string | null>
  nationality_id: string | null
  hire_date: string
  birth_date?: Maskable<string | null>
  gender: PersonGender | null
  status: PersonStatus
  /** A decimal string, `NUMERIC(18,4)` at rest. Sensitive; masked for supervisory roles. */
  ss_registered_wage?: Maskable<string | null>
  ss_enrolled: boolean
  /** `yyyy-MM-dd`; the SSC enrolment date (PD-372). */
  ss_enrolled_from: string | null
  ss_number: string | null
  fingerprint_exempt: boolean
  primary_contract_id: string | null
  phone: string | null
  notes: string | null
  /** The redirect. Set only on an archived, merged person. */
  merged_into_person_id: string | null
  /** True when this lookup FOLLOWED the redirect to get here (E-1's «مدموج» badge). */
  merged: boolean
  archived_at: string | null
  created_at: string
  /** Absent when nothing was masked for this caller (PD-26). */
  _masked?: MaskedMap<MaskablePersonField>
}

/** `GET /persons/{id}/identifiers`. One row per chain per period — never one per person. */
export type PersonIdentifierRow = {
  id: string
  person_id: string
  kind: IdentifierKind
  value: string
  scope_device_serial: string | null
  scope_site_id: string | null
  valid_from: string
  valid_to: string | null
  source: string | null
  created_at: string
}

/**
 * `POST /persons/{id}/identifiers`'s answer. A resolver kind (`client_badge`/`biotime_id`)
 * re-resolves the quarantined punches it now covers at once, and `reprocess` says what that
 * did (`BadgeReprocessOutcome`); every other kind, and a resolver kind that covers nothing,
 * answers an outcome with nothing in it. `null` when the pass never ran.
 */
export type CreatedIdentifierRow = PersonIdentifierRow & { reprocess: BadgeReprocessOutcome | null }

/**
 * The two overlaps that are LEGAL and therefore REPORTED rather than refused, and the
 * SAME closed set a contract write answers with in `warnings[]`
 * (`CONTRACT_WARNING_CODES`, `api/src/kernel/identity/index.ts`, whose member list is
 * this one). It lives here because the two now have two lifetimes and one meaning: the
 * warning is what the server says at the moment of the save, and `overlaps[]` below is
 * what the stored rows still say a month later — E-3's amber strip disappears on the
 * next reload and the row badge does not, and a reviewer who was told two different
 * words for one fact will reconcile them by believing neither.
 *
 * A same (site, department, title) overlap is deliberately NOT a member: that one is a
 * data-entry error and comes back as a 409 from
 * `employment_contract_no_same_post_overlap`, never as a code a row may carry.
 */
export const CONTRACT_OVERLAP_CODES = ['overlap_same_site', 'overlap_other_site'] as const
export type ContractOverlapCode = (typeof CONTRACT_OVERLAP_CODES)[number]

/**
 * The badge's own words. Here rather than in the app for `PAY_RATE_KIND_LABEL_AR`'s
 * reason: the API's warning sentence and the screen's badge describe one overlap, so
 * «نفس الموقع» has to mean «نفس الموقع» in both.
 */
export const CONTRACT_OVERLAP_LABEL_AR = {
  overlap_same_site: 'عقد متداخل — نفس الموقع',
  overlap_other_site: 'عقد متداخل — موقع آخر',
} as const satisfies Record<ContractOverlapCode, string>

/**
 * ONE other contract of the same person whose `[from, to)` intersects this row's —
 * `overlaps[]`'s element, and the answer to «مع أي عقد؟». It names the other row the way
 * a human reads a contract (site, department, title, period) and not by id alone,
 * because the id is a wire key and the reviewer is looking at a man's file.
 *
 * FR-EMP-2: many concurrent contracts per person is the NORMAL case. This is an
 * INDICATOR, never a defect list — عتويل (A2) carries two of these permanently and
 * nothing about his file is wrong.
 */
export type ContractOverlapRef = {
  contract_id: string
  code: ContractOverlapCode
  site_id: string
  site_name_ar: string | null
  department_name_ar: string | null
  job_title_ar: string | null
  effective_from: string
  effective_to: string | null
}

/**
 * `GET /persons/{id}/contracts?as_of=`. Both rates are decimal strings and both are
 * maskable. `tags` is joined from `tag_membership(subject_kind = 'contract')` at query
 * time: the PRD's `tags[]` array column was deliberately not created, because a
 * denormalised second copy could only ever drift from the tag screen.
 */
export type EmploymentContractRow = {
  id: string
  legal_entity_id: string
  person_id: string
  /** Joined display fields for operator-facing contract rows; the ids remain for writes and lookup keys. */
  person_name_ar?: string | null
  site_id: string
  site_name_ar?: string | null
  department_id: string | null
  department_name_ar?: string | null
  work_package_id: string | null
  work_package_name_ar?: string | null
  work_package_client_name_ar?: string | null
  work_package_commercial_contract_name?: string | null
  job_title_id: string
  job_title_ar?: string | null
  grade_id: string | null
  contract_type_id: string | null
  attendance_type: AttendanceType
  effective_from: string
  effective_to: string | null
  pay_rate_kind: PayRateKind
  pay_rate?: Maskable<string>
  billing_title_id: string | null
  billing_rate?: Maskable<string | null>
  overtime_eligible: boolean
  is_primary: boolean
  pay_model_override_id: string | null
  device_work_code: string | null
  /** The predecessor an `amend` closed to open this row (case A8). */
  supersedes_contract_id: string | null
  status: ContractStatus
  closed_reason_code_id: string | null
  tags: readonly string[]
  created_at: string
  /**
   * Every OTHER stored contract of this person whose period intersects this row's,
   * computed from the rows on disk at READ time rather than carried over from a write's
   * `warnings[]` — which is what lets E-3's row badge survive a reload. Absent (not `[]`)
   * on the read paths that do not compute it, so «no overlap» and «not asked» stay apart.
   */
  overlaps?: readonly ContractOverlapRef[]
  _masked?: MaskedMap<MaskableContractField>
}

/**
 * One recurring allowance a contract carries (0513/0736, E2E-R02-003), as E-3 reads and
 * shows it. `scope` is the §2.8 formula and 0513 also allows `bonus`; E-3 writes only the
 * three of `CONTRACT_ALLOWANCE_SCOPE_TYPES`. `amount` is a decimal STRING to the pixel
 * (INV-5). `note` is the free text the operator entered, shown beside the row; the write's
 * reason lives on the audit event, not here.
 */
export type ContractAllowanceReadRow = {
  id: string
  employment_contract_id: string
  /** NULL for an E-3 row with no A-6 catalogue link (0736). */
  allowance_type_id: string | null
  scope: ContractAllowanceScope
  amount: string
  valid_from: string
  valid_to: string | null
  note: string | null
  created_by: string | null
  created_at: string
  /** Voiding keeps the dated row for audit and excludes it from payroll. */
  voided_at: string | null
  voided_by: string | null
  void_reason: string | null
}

/**
 * `GET /persons/merge-candidates`. `score` is a decimal string like every other numeric on
 * the wire, so 0.70 stays 0.70. It is the sum of the weights of `matched_on` and of nothing
 * else: name similarity may be shown beside this row but never contributes to the score and
 * never enters `matched_on` (INV-8, case A5).
 */
export type MergeCandidateRow = {
  id: string
  person_a_id: string
  person_b_id: string
  score: string
  matched_on: readonly MergeMatchSignal[]
  status: MergeCandidateStatus
  detected_at: string
  reviewed_by: string | null
  reviewed_at: string | null
  /** Set when this candidate ended in a merge; points at the `person_merge` row. */
  merge_id: string | null
}
