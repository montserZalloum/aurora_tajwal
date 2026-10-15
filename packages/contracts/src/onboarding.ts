/**
 * Field onboarding (E-7), bulk mobilization (E-8), person documents, disbursement
 * profiles and unresolved badge sightings (E-4).
 *
 * Migration `0104_person_adjacent.sql`; phase-1 spec §1.3, §2.4, and the onboarding,
 * mobilization, documents, disbursement and unresolved-badge rows of §4. The PRD names
 * these FIELDS (`FR-EMP-8`, `FR-EMP-9`) but gives them no entity, because the prototype
 * drew them as parts of the E-2 employee file. Four things here are not obvious.
 *
 * **A disbursement profile is DATED, so a `PUT` is a successor and never an edit**
 * (`FR-EMP-9`, §1.3). A man who moves from cash to a bank account in March must still be
 * explicable in February: phase 5's payment instruction reads the profile as-of the
 * settlement date, and a channel change that overwrote the row would rewrite last
 * month's payment file. The upsert payload therefore carries `valid_from` and no
 * `valid_to` — the server closes the predecessor at that date, which is also the only
 * way `EXCLUDE USING gist (person_id, daterange(valid_from, valid_to, '[)'))` stays
 * satisfiable under concurrent writes.
 *
 * **The per-channel fields are checked here, not by a `CHECK`.** The rule is per
 * channel, the channels will grow (the wallet channel is itself new — requirements
 * §4.6), and a constraint that has to be migrated every time a payment method is added
 * is a constraint people work around. `upsertDisbursementProfileSchema` carries it in a
 * `superRefine` that points at the field that is actually missing, so the E-2
 * disbursement tab can bind the error to an input instead of printing prose.
 *
 * **No bulk change without a preview** (CONVENTIONS §4). Commit carries the hash of the
 * preview the operator actually looked at; if the population moved underneath it —
 * somebody else created one of these people in the meantime — the hash no longer
 * matches and the commit is refused with `PreviewStale` (409). Case A6 is why: the
 * shutdown sheet went in as 456 rows of which 452 were real people, and the four
 * spelling variants were found by hand, months later, in an advances aggregation. A
 * bulk action that applies something other than what was previewed is worse than one
 * that fails.
 *
 * **A mobilization row matches on a national id or a passport, never on a name**
 * (INV-8, cases A5 and A6). `MOBILIZATION_MATCH_KEYS` has two members and no `name`,
 * exactly as `merge_candidate.matched_on` rejects the value `name` at the schema. The
 * four A6 rows are `duplicate_candidate` because their national id equalled a live
 * person's, and the differing spelling is what a human then SEES on the comparison — it
 * is not a number this file carries, so nothing here can be fed to a matcher.
 *
 * Document upload is multipart. This file types the METADATA; the bytes go to the
 * ObjectStore (phase 0) and `person_document` stores only its key (third meeting §5.5).
 */

import { z } from 'zod'
import { PERSON_STATUSES } from './identity.js'
import { pageQuerySchema } from './pagination.js'
import {
  ATTENDANCE_TYPES,
  dateString,
  id,
  nameAr,
  nameEn,
  patchOf,
  positiveMoneyString,
  reasonText,
  validitySchema,
  type PayRateKind,
} from './common.js'

/**
 * An instant on the wire: ISO-8601 with an offset. Business DATES are `dateString` and
 * are computed in Asia/Amman; these are transaction times off `timestamptz` columns.
 * Deliberately local to this module — it moves to `common.ts` the moment a second
 * phase-1 module needs it, and one definition is better than two that drift.
 */
const timestampString = z.iso.datetime({ offset: true })

/**
 * A national id or a passport number as it is typed on a tablet in the field. Loose on
 * shape and strict on presence: these two values are the ONLY keys a mobilization row
 * may match on (INV-8), so rejecting one for looking unusual would silently push a real
 * man into `new_person` and create the duplicate this system exists to prevent.
 */
const idDocumentValue = z.string().min(4).max(40)

/* ------------------------------------------------------------ disbursement profile */

/** `FR-EMP-9`, §1.3. Cheque and cash carry no instrument fields; the other three do. */
export const DISBURSEMENT_CHANNELS = ['bank', 'cash', 'exchange_house', 'wallet', 'cheque'] as const
export type DisbursementChannel = (typeof DISBURSEMENT_CHANNELS)[number]

/** An IBAN as printed: letters and digits, no spaces. Jordan's is 30 characters. */
export const ibanString = z
  .string()
  .min(15)
  .max(34)
  .regex(
    /^[A-Z]{2}\d{2}[A-Z0-9]{11,30}$/,
    'an IBAN with no spaces, e.g. "JO94CBJO0010000000000131000302"',
  )

/**
 * The beneficiary bank's BIC as it goes on the payment file: 8 or 11 characters. Named
 * apart from `lookups.ts`'s `swiftCode`, which is the BANK's own code — this one is per
 * person, because a man's account can sit at a branch the lookup row does not name.
 */
export const beneficiarySwift = z
  .string()
  .regex(/^[A-Z]{6}[A-Z0-9]{2}([A-Z0-9]{3})?$/, 'a BIC of 8 or 11 characters, e.g. "CBJOJOAX"')

/** A wallet MSISDN, digits with an optional leading `+`. Never formatted for display. */
export const walletPhone = z
  .string()
  .regex(/^\+?\d{7,20}$/, 'a phone number as digits, optionally with a leading +')

/**
 * `GET /persons/{id}/disbursement` — one dated profile row. Phase 5 reads the row whose
 * validity contains the settlement date, which is why `valid_to` is on the read shape
 * and not on the write shape.
 */
export const disbursementProfileSchema = z.object({
  id,
  person_id: id,
  channel: z.enum(DISBURSEMENT_CHANNELS),
  /** A lookup id, never free text — §7-7, asserted by `gates/p1/lookups.spec.ts`. */
  bank_id: id.nullable().default(null),
  iban: ibanString.nullable().default(null),
  /**
   * DERIVED from `bank.swift` when the row was written, never typed (0611). It is on the
   * read shape and not on the write shape for the reason `valid_to` is: the server owns
   * it. `null` is ordinary — several local banks are paid by IBAN alone and their lookup
   * row carries no BIC, which phase 5's `bankChannelDataSchema` already allows.
   */
  swift: beneficiarySwift.nullable().default(null),
  /** The beneficiary name as the bank holds it, which is often not the person's `name_en`. */
  account_name_en: nameEn,
  /** A lookup id, for the reason `bank_id` is one (0611) — I1 pays 346 of 456 men here. */
  exchange_house_id: id.nullable().default(null),
  /**
   * The house's name as of THIS row, derived from `exchange_house_id` the way `swift` is
   * derived from the bank. Phase 5 copies it into `payment_instruction.channel_data` and
   * never re-reads it (PD-375), so a house renamed in June must not rewrite May's file.
   * Rows written before 0611 carry the text with no id and keep resolving.
   */
  exchange_house: z.string().min(1).max(200).nullable().default(null),
  wallet_provider: z.string().min(1).max(120).nullable().default(null),
  wallet_phone: walletPhone.nullable().default(null),
  ...validitySchema.shape,
})
export type DisbursementProfile = z.infer<typeof disbursementProfileSchema>

/** `GET /persons/{id}/disbursement/history`. */
export const disbursementHistoryQuerySchema = z.strictObject({
  ...pageQuerySchema.shape,
})
export type DisbursementHistoryQuery = z.infer<typeof disbursementHistoryQuerySchema>

/**
 * `PUT /persons/{id}/disbursement` — creates a successor from `valid_from`, closing the
 * predecessor at the same date (`[from, to)`, so zero overlapping days). There is no
 * `valid_to`: an operator who could set one could also leave a gap, and a gap is a
 * settlement with no payment channel.
 *
 * TWO OF THE READ SHAPE'S FIELDS ARE ABSENT HERE AND THAT IS THE POINT (0611). `swift`
 * and `exchange_house` are DERIVED by the service from the chosen reference row —
 * `bank.swift` and `exchange_house.name_ar` — so the two instrument fields that decide
 * where money lands cannot be typed, transposed, or typed twice two different ways
 * (§7-7, L8's NBSP-polluted BICs). The payload names the REFERENCE; the server writes
 * the coordinates. A body that still carries `swift` or `exchange_house` has them
 * stripped and then refused on the field the form must fix — `bank_id` or
 * `exchange_house_id` — rather than silently stored.
 */
export const upsertDisbursementProfileSchema = z
  .object({
    channel: z.enum(DISBURSEMENT_CHANNELS),
    bank_id: id.nullable().default(null),
    iban: ibanString.nullable().default(null),
    account_name_en: nameEn,
    /** The house from the catalogue. Its NAME is derived server-side, never sent (0611). */
    exchange_house_id: id.nullable().default(null),
    wallet_provider: z.string().min(1).max(120).nullable().default(null),
    wallet_phone: walletPhone.nullable().default(null),
    /** The day the new channel starts. The predecessor is closed here, not deleted. */
    valid_from: dateString,
  })
  .superRefine((profile, ctx) => {
    const missing = (field: string, message: string) =>
      ctx.addIssue({ code: 'custom', message, path: [field] })
    if (profile.channel === 'bank') {
      if (!profile.bank_id) missing('bank_id', 'a bank transfer needs a bank from the lookup')
      if (!profile.iban) missing('iban', 'a bank transfer needs an IBAN')
    }
    if (profile.channel === 'wallet') {
      if (!profile.wallet_provider) missing('wallet_provider', 'a wallet needs its provider')
      if (!profile.wallet_phone) missing('wallet_phone', 'a wallet needs the phone it is held on')
    }
    if (profile.channel === 'exchange_house' && !profile.exchange_house_id) {
      missing('exchange_house_id', 'an exchange-house transfer needs the house from the lookup')
    }
  })
export type UpsertDisbursementProfileInput = z.infer<typeof upsertDisbursementProfileSchema>

/* --------------------------------------------------------------------- documents */

/** §1.3. `certificate` covers trade and safety certificates; `other` is the honest tail. */
export const DOCUMENT_KINDS = [
  'id_passport',
  'photo',
  'birth_cert',
  'certificate',
  'contract_scan',
  'other',
] as const
export type DocumentKind = (typeof DOCUMENT_KINDS)[number]

/** What the OCR stub reads off an id (spec §2.4); a real provider is a later adapter. */
export const OCR_SUGGESTION_FIELDS = [
  'name_ar',
  'national_id',
  'birth_date',
  'nationality',
] as const
export type OcrSuggestionField = (typeof OCR_SUGGESTION_FIELDS)[number]

/**
 * One suggested field. `confidence` exists so E-7 can make the engineer confirm a weak
 * reading before it becomes a person's national id; `accepted` records that he did.
 */
export const ocrSuggestionSchema = z.object({
  field: z.enum(OCR_SUGGESTION_FIELDS),
  value: z.string().min(1).max(200),
  /** Whole percent, 0–100. A suggestion is never a verdict, whatever the number says. */
  confidence: z.int().min(0).max(100),
  accepted: z.boolean().default(false),
})
export type OcrSuggestion = z.infer<typeof ocrSuggestionSchema>

/** The `ocr_fields` / `ocr_suggestions` jsonb: what a provider said, and which one. */
export const ocrSuggestionsSchema = z.object({
  /** The uploaded document these were read from. */
  document_id: id,
  /** `stub` until a real provider is adapted; the Civil Status API is a flag, not code. */
  provider: z.string().min(1).max(60).default('stub'),
  fields: z.array(ocrSuggestionSchema).default([]),
})
export type OcrSuggestions = z.infer<typeof ocrSuggestionsSchema>

/** `GET /persons/{id}/documents` — a row. Reads of it are audited (§7.3). */
export const personDocumentSchema = z.object({
  id,
  person_id: id,
  kind: z.enum(DOCUMENT_KINDS),
  /**
   * What the person who filed it called it (migration 0612). Six kinds are six drawers
   * and not six labels — «شهادة السلامة» and «رخصة القيادة» are both `certificate` — so a
   * table keyed on the kind alone shows one word twice. Null on every row written before
   * the column existed, and nothing invents one from the file name.
   */
  title: z.string().min(1).max(200).nullable().default(null),
  /** The ObjectStore key. The bytes live on a volume the database disk never sees. */
  object_key: z.string().min(1).max(512),
  content_type: z.string().min(3).max(120),
  uploaded_by: id,
  uploaded_at: timestampString,
  verified_by: id.nullable().default(null),
  verified_at: timestampString.nullable().default(null),
  ocr_fields: ocrSuggestionsSchema.nullable().default(null),
  expires_on: dateString.nullable().default(null),
  /** INV-10: a superseded document is archived, never deleted. */
  archived_at: timestampString.nullable().default(null),
})
export type PersonDocument = z.infer<typeof personDocumentSchema>

/** `GET /persons/{id}/documents`. */
export const personDocumentsQuerySchema = z.strictObject({
  ...pageQuerySchema.shape,
})
export type PersonDocumentsQuery = z.infer<typeof personDocumentsQuerySchema>

/**
 * The metadata half of `POST /persons/{id}/documents` and `POST /onboarding/{id}/documents`,
 * which are multipart. The bytes are the other part; `object_key` and `content_type` are
 * the server's to fill from the ObjectStore put and the part's own header, because a
 * client-declared content type is a claim and the stored object is the fact.
 */
export const uploadDocumentSchema = z.strictObject({
  kind: z.enum(DOCUMENT_KINDS),
  /**
   * Optional, and trimmed to null when the field was left blank. The parts of a multipart
   * body arrive as STRINGS, so an untouched input reaches here as `''` and not as an
   * absent key — and `''` would fail `person_document_title_not_blank` two layers down,
   * as a 500 on a field the operator simply did not fill in.
   */
  title: z
    .string()
    .max(200)
    .nullable()
    .default(null)
    .transform((value) => value?.trim() || null),
  /** Set for an id or a certificate that expires; the E-2 file warns before the date. */
  expires_on: dateString.nullable().default(null),
})
export type UploadDocumentInput = z.infer<typeof uploadDocumentSchema>

/* -------------------------------------------------------------------- onboarding */

/** §1.3. `approved` is what turns a draft into somebody who can be paid. */
export const ONBOARDING_STATUSES = ['in_progress', 'submitted', 'approved', 'rejected'] as const
export type OnboardingStatus = (typeof ONBOARDING_STATUSES)[number]
export const ONBOARDING_STATUS_LABEL_AR = {
  in_progress: 'قيد الإدخال',
  submitted: 'مُرسل للمراجعة',
  approved: 'معتمد',
  rejected: 'مرفوض',
} as const satisfies Record<OnboardingStatus, string>

/** Actions and entities named by onboarding's state and reason errors. */
export const ONBOARDING_ACTIONS = [
  'onboarding.reject',
  'document.archive',
  'unresolved_badge.dismiss',
  'update',
  'submit',
  'approve',
  'reject',
  'dismiss',
] as const
export type OnboardingAction = (typeof ONBOARDING_ACTIONS)[number]
export const ONBOARDING_ACTION_LABEL_AR = {
  'onboarding.reject': 'رفض المسودة',
  'document.archive': 'أرشفة المستند',
  'unresolved_badge.dismiss': 'إغلاق البلاغ',
  update: 'تعديل',
  submit: 'إرسال',
  approve: 'اعتماد',
  reject: 'رفض',
  dismiss: 'إغلاق',
} as const satisfies Record<OnboardingAction, string>

export const ONBOARDING_ENTITY_TYPES = [
  'onboarding_draft',
  'onboarding draft',
  'person_document',
  'unresolved_badge_sighting',
  'badge sighting',
] as const
export type OnboardingEntityType = (typeof ONBOARDING_ENTITY_TYPES)[number]
export const ONBOARDING_ENTITY_LABEL_AR = {
  onboarding_draft: 'مسودة الموظف',
  'onboarding draft': 'مسودة الموظف',
  person_document: 'مستند الشخص',
  unresolved_badge_sighting: 'بلاغ بطاقة غير معروفة',
  'badge sighting': 'بلاغ بطاقة غير معروفة',
} as const satisfies Record<OnboardingEntityType, string>

/**
 * `POST /onboarding` — creates the draft AND `person(status = draft)`. A draft cannot
 * hold a contract (the 0106 trigger) and does not appear in E-1 unless `include_drafts`.
 *
 * `hire_date` is required although almost nothing else is: case A10 is a corpus where
 * the hire date lived INSIDE the name string, so nobody could compute end of service.
 * A column that is sometimes absent becomes a column that is parsed out of a name.
 */
export const createOnboardingSchema = z.object({
  site_id: id,
  name_ar: nameAr,
  name_en: nameEn,
  national_id: idDocumentValue.nullable().default(null),
  passport_no: idDocumentValue.nullable().default(null),
  nationality_id: id.nullable().default(null),
  birth_date: dateString.nullable().default(null),
  hire_date: dateString,
  /** The same shape `POST /persons` takes, because this path creates the same row. */
  phone: z.string().max(40).nullable().default(null),
})
export type CreateOnboardingInput = z.infer<typeof createOnboardingSchema>

/**
 * `PUT /onboarding/{id}` — the engineer's corrections after OCR. Every field is optional
 * because a correction is a subset, and it is the same shape as create so the two cannot
 * drift into accepting different things. `patchOf`, not `.partial()`: a partial keeps the
 * defaults, so E-7's `{ site_id }` alone wiped the draft's national id, passport,
 * nationality, birth date and phone.
 */
export const updateOnboardingSchema = patchOf(createOnboardingSchema)
export type UpdateOnboardingInput = z.infer<typeof updateOnboardingSchema>

/**
 * `POST /onboarding/{id}/submit` — no body. The draft's own fields ARE the payload; a
 * strict empty object so a client that sends them here learns they were ignored rather
 * than believing it saved an edit.
 */
export const submitOnboardingSchema = z.strictObject({})
export type SubmitOnboardingInput = z.infer<typeof submitOnboardingSchema>

/**
 * `POST /onboarding/{id}/approve` — no body. Approval assigns the master job number and
 * moves the person to `probation` (§2.4); neither is the client's to choose, and a job
 * number the caller could name is a job number two callers can name.
 */
export const approveOnboardingSchema = z.strictObject({})
export type ApproveOnboardingInput = z.infer<typeof approveOnboardingSchema>

/**
 * `POST /onboarding/{id}/reject {reason}`. Mandatory, and mandatory in the sense §5.8
 * means it — `reasonText` has a floor, because the engineer on the far end has to know
 * what to photograph again. The DB says the same thing:
 * `CHECK (status <> 'rejected' OR rejection_reason IS NOT NULL)`.
 */
export const rejectOnboardingSchema = z.strictObject({ reason: reasonText })
export type RejectOnboardingInput = z.infer<typeof rejectOnboardingSchema>

/** `GET /onboarding?status=` — the HR review queue. */
export const onboardingListQuerySchema = z.strictObject({
  status: z.enum(ONBOARDING_STATUSES).optional(),
  site_id: id.optional(),
  ...pageQuerySchema.shape,
})
export type OnboardingListQuery = z.infer<typeof onboardingListQuerySchema>

/** An `onboarding_draft` row as the queue lists it. */
export const onboardingDraftSchema = z.object({
  id,
  person_id: id,
  /** Snapshot of the person label used by the review queue; the id remains the write key. */
  person_name_ar: nameAr.nullable().optional(),
  site_id: id,
  submitted_by: id,
  submitted_at: timestampString.nullable().default(null),
  status: z.enum(ONBOARDING_STATUSES).default('in_progress'),
  reviewed_by: id.nullable().default(null),
  reviewed_at: timestampString.nullable().default(null),
  rejection_reason: reasonText.nullable().default(null),
  ocr_suggestions: ocrSuggestionsSchema.nullable().default(null),
})
export type OnboardingDraft = z.infer<typeof onboardingDraftSchema>

/** E-7's same-name warning is evidence only; the id is never an automatic merge key. */
export const onboardingCandidateSchema = z.strictObject({
  id,
  name_ar: nameAr,
  master_job_number: z.string().nullable().optional(),
  status: z.enum(PERSON_STATUSES).optional(),
})
export type OnboardingCandidate = z.infer<typeof onboardingCandidateSchema>

export const onboardingCandidatesQuerySchema = z.strictObject({ name_ar: nameAr })

export const onboardingCandidatesResponseSchema = z.strictObject({
  rows: z.array(onboardingCandidateSchema),
  total_row_count: z.number().int().nonnegative(),
  totals: z.record(z.string(), z.unknown()),
})

/* ------------------------------------------------------------------ mobilization */

/** §1.3, §2.4. Computed server-side; a client never proposes an outcome. */
export const MOBILIZATION_OUTCOMES = [
  'new_person',
  'matched_existing',
  'duplicate_candidate',
  'invalid',
] as const
export type MobilizationOutcome = (typeof MOBILIZATION_OUTCOMES)[number]

/** §1.3. `previewed` is the only state a commit may start from. */
export const MOBILIZATION_BATCH_STATUSES = ['previewed', 'committed', 'abandoned'] as const
export type MobilizationBatchStatus = (typeof MOBILIZATION_BATCH_STATUSES)[number]
export const MOBILIZATION_BATCH_STATUS_LABEL_AR = {
  previewed: 'قيد المعاينة',
  committed: 'مثبّت',
  abandoned: 'متروك',
} as const satisfies Record<MobilizationBatchStatus, string>

/**
 * The whole set of keys a row may be decided by. There is no `name` member and there
 * never will be (INV-8, cases A5 and A6): سامي العموش appears twice under one spelling
 * and is two men, and four of A6's 456 rows are one man under two spellings. A name
 * decides nothing in either direction.
 */
export const MOBILIZATION_MATCH_KEYS = ['national_id', 'passport'] as const
export type MobilizationMatchKey = (typeof MOBILIZATION_MATCH_KEYS)[number]

/** Why the preview refused a row. §2.4 names the first three; the fourth is in-sheet. */
export const MOBILIZATION_INVALID_REASONS = [
  'no_id_document',
  'unknown_job_title',
  'start_date_too_old',
  'duplicate_row_in_batch',
  /**
   * No daily rate on a row that would otherwise be committed. `employment_contract.pay_rate`
   * is NOT NULL and `mobilizationRowSchema.daily_rate` is nullable, so such a row cannot
   * become a contract — and until this member existed the preview had no vocabulary to say
   * so, and the refusal happened at COMMIT instead. That breaks the rule the preview is for
   * (CONVENTIONS §4): the operator approved 456 outcomes and the commit produced a
   * different answer. Filling the rate from `job_title_grade_rate` was the other option and
   * is worse — a rate nobody saw in the preview is a rate nobody approved, and A9 is what
   * happens when a number arrives on a contract without a decision behind it (P1-FIX-14).
   */
  'no_pay_rate',
] as const
export type MobilizationInvalidReason = (typeof MOBILIZATION_INVALID_REASONS)[number]

/** §2.4: a start date before today − 60 days is `invalid`, not a backdated mobilization. */
export const MOBILIZATION_MAX_BACKDATE_DAYS = 60

/** §2.4: commit writes `daily_rate` as the contract's rate, denominated per day. */
export const MOBILIZATION_PAY_RATE_KIND: PayRateKind = 'daily'

/** The three gates a man passes before he is on site. Stored on the row and as tags. */
export const readinessSchema = z.strictObject({
  medical: z.boolean().default(false),
  safety: z.boolean().default(false),
  equipment: z.boolean().default(false),
})
export type Readiness = z.infer<typeof readinessSchema>

/**
 * One row of «كشف المباشرات» as it is pasted or typed (E-8).
 *
 * Both id fields are nullable ON PURPOSE. A row with neither is `invalid` with
 * `no_id_document`, and the operator sees it sitting in the preview with its reason —
 * whereas a schema that rejected it would drop it out of the sheet and let a 456-row
 * batch quietly become a 455-row batch. Being wrong in the open is the whole point of a
 * preview.
 */
export const mobilizationRowSchema = z.object({
  /** 1-based, the operator's own row number; the commit diff is keyed on it. */
  row_no: z.int().min(1),
  name_ar: nameAr,
  national_id: idDocumentValue.nullable().default(null),
  id_or_passport: idDocumentValue.nullable().default(null),
  job_title_id: id.nullable().default(null),
  grade_id: id.nullable().default(null),
  /** FR-EMP-15 step 1: optional BioTime work code saved on the contract at commit. */
  device_work_code: z.string().trim().max(60).nullable().default(null),
  /** A decimal string, never a JS number (INV-5); `NUMERIC(18,4)` on the row. */
  daily_rate: positiveMoneyString.nullable().default(null),
  start_date: dateString.nullable().default(null),
  readiness: readinessSchema.default({ medical: false, safety: false, equipment: false }),
  notes: z.string().max(1000).nullable().default(null),
})
export type MobilizationRow = z.infer<typeof mobilizationRowSchema>

/**
 * `POST /mobilization/batches` — the sheet plus where it lands. The batch, not the row,
 * carries site, work package and department, because a mobilization sheet is one crew
 * arriving at one place: putting them per row invites 456 chances to mistype a site.
 */
export const createMobilizationBatchSchema = z.object({
  site_id: id,
  work_package_id: id.nullable().default(null),
  department_id: id.nullable().default(null),
  /**
   * The batch default, copied onto every contract commit creates (§2.4). Required with
   * no default: how a man's attendance is counted decides how he is paid, and a silent
   * default is how a crew of شفتات becomes a crew of يوميات.
   */
  attendance_type: z.enum(ATTENDANCE_TYPES),
  /** A6's sheet was 456 rows. The cap is a paste guard, not a business limit. */
  rows: z.array(mobilizationRowSchema).min(1).max(2000),
})
export type CreateMobilizationBatchInput = z.infer<typeof createMobilizationBatchSchema>

/**
 * A previewed row: the submitted row plus what the server decided about it. `outcome`,
 * `matched_on`, `person_id` and `candidate_person_id` are server-computed — a client
 * that sends them is sending an opinion, and the preview is not an opinion.
 */
export const mobilizationRowPreviewSchema = mobilizationRowSchema
  .extend({
    outcome: z.enum(MOBILIZATION_OUTCOMES),
    invalid_reasons: z.array(z.enum(MOBILIZATION_INVALID_REASONS)).default([]),
    /**
     * Which id key decided this row. Carried in the batch's `preview` jsonb rather than
     * as a `mobilization_row` column, so the operator can see WHY a row was matched
     * without the answer ever being "the names looked alike".
     */
    matched_on: z.enum(MOBILIZATION_MATCH_KEYS).nullable().default(null),
    /** Set on `matched_existing`, and on every row once the batch is committed. */
    person_id: id.nullable().default(null),
    /** The matched person label is read-only evidence; matching still uses the id fields. */
    person_name_ar: nameAr.nullable().optional(),
    /** Set on `duplicate_candidate`: the live person this row's id already belongs to. */
    candidate_person_id: id.nullable().default(null),
    /** The duplicate candidate label is read-only evidence for the operator. */
    candidate_person_name_ar: nameAr.nullable().optional(),
    /** Filled by commit only. */
    contract_id: id.nullable().default(null),
  })
  .superRefine((row, ctx) => {
    const fail = (message: string, field: string) =>
      ctx.addIssue({ code: 'custom', message, path: [field] })
    if (row.outcome === 'invalid' && row.invalid_reasons.length === 0) {
      fail('an invalid row must say why — the operator fixes the sheet', 'invalid_reasons')
    }
    if (row.outcome !== 'invalid' && row.invalid_reasons.length > 0) {
      fail('only an invalid row carries reasons', 'invalid_reasons')
    }
    if (row.outcome === 'matched_existing') {
      if (!row.person_id) fail('a matched row must name the person it matched', 'person_id')
      if (!row.matched_on) {
        fail('a matched row must name the id key that matched it (INV-8)', 'matched_on')
      }
    }
    if (row.outcome === 'duplicate_candidate') {
      if (!row.candidate_person_id) {
        fail('a duplicate candidate must name the person it collides with', 'candidate_person_id')
      }
      if (!row.matched_on) {
        fail('a duplicate candidate is decided by an id, never by a name (INV-8)', 'matched_on')
      }
    }
    if ((row.outcome === 'new_person' || row.outcome === 'invalid') && row.matched_on) {
      fail('nothing matched, so no key may be named', 'matched_on')
    }
  })
export type MobilizationRowPreview = z.infer<typeof mobilizationRowPreviewSchema>

/** The four counts, one per `MOBILIZATION_OUTCOMES` member. */
export const mobilizationPreviewCountsSchema = z.strictObject({
  new_person: z.int().min(0),
  matched_existing: z.int().min(0),
  duplicate_candidate: z.int().min(0),
  invalid: z.int().min(0),
})
export type MobilizationPreviewCounts = z.infer<typeof mobilizationPreviewCountsSchema>

/**
 * The preview response, and what `GET /mobilization/batches/{id}` returns again.
 *
 * `preview_hash` is the operator's receipt. Commit sends it back; if the population
 * moved underneath the preview the hash no longer matches and the commit is refused
 * with `PreviewStale` (409). Case A6 is the argument: 456 rows, 452 real people, and
 * the four spelling variants were not found by the import at all — they were found by
 * hand, months later, in an advances aggregation, after eleven pairs had already been
 * merged by somebody reading names off a screen.
 */
export const mobilizationPreviewSchema = z
  .object({
    batch_id: id,
    site_id: id,
    work_package_id: id.nullable().default(null),
    department_id: id.nullable().default(null),
    attendance_type: z.enum(ATTENDANCE_TYPES),
    status: z.enum(MOBILIZATION_BATCH_STATUSES),
    rows: z.array(mobilizationRowPreviewSchema),
    counts: mobilizationPreviewCountsSchema,
    /** INV-9: the count is over the whole batch, not over what fitted on the screen. */
    total_row_count: z.int().min(0),
    /** Server-computed over the batch and the population it was previewed against. */
    preview_hash: z.string().min(16).max(128),
  })
  .superRefine((preview, ctx) => {
    const counted =
      preview.counts.new_person +
      preview.counts.matched_existing +
      preview.counts.duplicate_candidate +
      preview.counts.invalid
    if (counted !== preview.total_row_count) {
      ctx.addIssue({
        code: 'custom',
        message: 'the four counts must account for every row in the batch (INV-9)',
        path: ['counts'],
      })
    }
  })
export type MobilizationPreview = z.infer<typeof mobilizationPreviewSchema>

/**
 * `POST /mobilization/batches/{id}/commit {preview_hash}`. The hash of the preview the
 * operator actually saw — nothing else, because anything else in this body would be a
 * change that was never previewed.
 */
export const commitMobilizationBatchSchema = z.strictObject({
  preview_hash: z.string().min(16).max(128),
})
export type CommitMobilizationBatchInput = z.infer<typeof commitMobilizationBatchSchema>

/** What commit did with one row. A6: 452 committed, 4 left with their candidate id. */
export const mobilizationCommitRowSchema = z.object({
  row_no: z.int().min(1),
  outcome: z.enum(MOBILIZATION_OUTCOMES),
  /** False for `duplicate_candidate` and `invalid`: the row stays for a human to settle. */
  committed: z.boolean(),
  person_id: id.nullable().default(null),
  person_name_ar: nameAr.nullable().optional(),
  contract_id: id.nullable().default(null),
})
export type MobilizationCommitRow = z.infer<typeof mobilizationCommitRowSchema>

/** The commit response: the same counts, so the gate's row-by-row diff has both sides. */
export const mobilizationCommitResultSchema = z.object({
  batch_id: id,
  preview_hash: z.string().min(16).max(128),
  rows: z.array(mobilizationCommitRowSchema),
  counts: mobilizationPreviewCountsSchema,
  total_row_count: z.int().min(0),
})
export type MobilizationCommitResult = z.infer<typeof mobilizationCommitResultSchema>

/* ------------------------------------------------------ unresolved badge sightings */

/** §1.3. `foreign_candidate` is a badge that belongs to somebody else's payroll. */
export const SIGHTING_STATUSES = ['open', 'mapped', 'foreign_candidate', 'dismissed'] as const
export type SightingStatus = (typeof SIGHTING_STATUSES)[number]
export const SIGHTING_STATUS_LABEL_AR = {
  open: 'مفتوح',
  mapped: 'مربوط',
  foreign_candidate: 'مرشّح أجنبي',
  dismissed: 'مغلق',
} as const satisfies Record<SightingStatus, string>

/**
 * A badge `resolve()` could not place, kept as EVIDENCE rather than discarded or
 * auto-created (requirements §7-13: a badge is never turned into a person by a machine).
 * Phase 3's importer writes these rows from quarantined punches; phase 1 owns the table,
 * the E-4 screen and the three actions below.
 *
 * `raw_badge` and `device_serial` are typed loosely for the same reason the table exists:
 * a sighting that failed the schema is a punch nobody can account for.
 */
export const unresolvedBadgeSightingSchema = z.object({
  id,
  raw_badge: z.string().min(1).max(64),
  device_serial: z.string().min(1).max(64),
  site_id: id.nullable().default(null),
  first_seen_at: timestampString,
  last_seen_at: timestampString,
  /** How many punches are waiting behind this badge — E-4 sorts the queue by it. */
  punch_count: z.int().min(1).default(1),
  status: z.enum(SIGHTING_STATUSES).default('open'),
  resolved_person_id: id.nullable().default(null),
  resolved_by: id.nullable().default(null),
  resolved_at: timestampString.nullable().default(null),
})
export type UnresolvedBadgeSighting = z.infer<typeof unresolvedBadgeSightingSchema>

/** `GET /identity/unresolved-badges?site_id=&status=&raw_badge=&device_serial=`. */
export const unresolvedBadgeListQuerySchema = z.strictObject({
  site_id: id.optional(),
  /** `all` is used by E-4's contextual focus to explain a closed sighting. */
  status: z.enum([...SIGHTING_STATUSES, 'all'] as const).optional(),
  raw_badge: z.string().min(1).max(64).optional(),
  device_serial: z.string().min(1).max(64).optional(),
  ...pageQuerySchema.shape,
})
export type UnresolvedBadgeListQuery = z.infer<typeof unresolvedBadgeListQuerySchema>

/**
 * `POST /identity/unresolved-badges/{id}/map {person_id, valid_from, scope}` — creates a
 * `person_identifier` scoped to the sighting's site by default, or to its device when the
 * operator explicitly chooses the device-only exception.
 * `valid_from` is his choice and not `first_seen_at`, because a badge handed over last
 * Tuesday should not silently claim the punches of the man who carried it before
 * (`gates/p1/identity-resolution.spec.ts`: a reassigned badge does not capture the
 * previous holder's shift).
 */
export const mapBadgeSightingSchema = z.strictObject({
  person_id: id,
  valid_from: dateString,
  scope: z.enum(['site', 'device']).default('site'),
})
export type MapBadgeSightingInput = z.infer<typeof mapBadgeSightingSchema>

/**
 * What a new badge identifier did to the punches it now covers. Mapping a badge (E-4's
 * «ربط», or a manual `client_badge`/`biotime_id` identifier) re-resolves that badge's
 * quarantined punches at once — only that badge's stream in each batch that holds one —
 * so the person who maps is never sent to T-5 to re-run a whole batch.
 *
 * `batches_pending` are batches that could NOT be reprocessed now (in flight, failed,
 * superseded, or the pass itself failed) — they still need T-5's manual «إعادة تشغيل
 * الدفعة». `null` on a response means the pass never ran (no attendance module in the
 * process, or it crashed before naming a batch) and the punches are exactly as they were.
 */
export const badgeReprocessOutcomeSchema = z.object({
  /** Punches that were `quarantined`/`foreign_candidate` before and are `resolved` now. */
  punches_resolved: z.int().min(0),
  batches_reprocessed: z.array(id),
  batches_pending: z.array(id),
})
export type BadgeReprocessOutcome = z.infer<typeof badgeReprocessOutcomeSchema>

/** `POST …/{id}/map`'s answer: the mapped sighting, plus what the mapping reprocessed. */
export const mapBadgeSightingResultSchema = unresolvedBadgeSightingSchema.extend({
  reprocess: badgeReprocessOutcomeSchema.nullable(),
})
export type MapBadgeSightingResult = z.infer<typeof mapBadgeSightingResultSchema>

/**
 * `POST …/{id}/mark-foreign` — this badge is another company's, seen on our device. The
 * row stays `foreign_candidate` rather than being dismissed, because the same badge will
 * be back tomorrow and the count of how often is what gets a device moved.
 */
export const markForeignBadgeSightingSchema = z.strictObject({
  note: z.string().max(1000).nullable().default(null),
})
export type MarkForeignBadgeSightingInput = z.infer<typeof markForeignBadgeSightingSchema>

/**
 * `POST …/{id}/dismiss` — a human says these punches belong to nobody. A reason is
 * mandatory: dismissal is the one action here that ends the evidence, and «تم» on a
 * badge that punched forty times is the kind of record that is questioned a year later
 * with nobody left to ask.
 */
export const dismissBadgeSightingSchema = z.strictObject({ reason: reasonText })
export type DismissBadgeSightingInput = z.infer<typeof dismissBadgeSightingSchema>
