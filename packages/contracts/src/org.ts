/**
 * Org and commercial: clients, commercial contracts, sites, dated departments, work
 * packages and price lists (PRD §3.2.1, phase-1 spec §1.1 and §4, migrations
 * `0101_org.sql` and `0102_lookups_and_price_lists.sql`).
 *
 * These schemas are shaped by the DATING of the tables, not by the forms that post
 * them. Two conventions live side by side, both half-open `[from, to)` exactly as
 * PD-23 fixed it for targeting — a closed upper bound is how two "current" rows both
 * match on the same day:
 *
 *   **commercial_contract versions by SERIES.** A renewal or an effective-dated change is
 *   a NEW row with the same `series_id`, linked by `supersedes_commercial_contract_id`
 *   — never an edit, because the July invoice must still be explicable by the contract
 *   version that was live in July, and A-1's version timeline is a walk down that chain.
 *   So `commercialContractSuccessorSchema` is its own schema rather than a partial of the
 *   create payload: it carries `effective_from`; the client is inherited, and the optional
 *   contract number stays an editable label, not a lineage key.
 *
 *   **department is dated in place**, `opened_on`/`closed_on`, and a department that
 *   closes and comes back is a NEW row with the same code — case A2's Cementra
 *   التشدير / الشافطة / الغسيل. Closing is a sensitive action (§5.8), so the close
 *   payload's `reason` is `reasonText` and is not optional: "mandatory" has to mean
 *   something more than a non-empty string.
 *
 * Money and coordinates cross the wire as decimal STRINGS (INV-5). `unit_rate` and
 * `budget` because NUMERIC(18,4) does not survive a round trip through a JS number, and
 * `geo_lat`/`geo_lng` because NUMERIC(9,6) does not either — the coordinates are
 * informational here (phase 3's travel-time matrix keys on site PAIRS, not on a computed
 * distance), but a float that has already lost precision cannot be validated back into
 * shape afterwards.
 *
 * A `PUT` is a FULL REPLACEMENT, not a patch. §4 posts the same body to `POST` and to
 * `PUT`, the RHF forms submit the whole form anyway, and a partial schema would be the
 * worse of the two options: `.partial()` keeps each field's `.default()`, so a body that
 * simply did not mention `status` would write `active` over a contract that is `renewing`.
 * Each `update*Schema` is therefore the create shape under the name the API layer binds to
 * — a name the two can diverge under later. What a schema cannot see stays with the
 * service: that a row may not move between clients, and that a contract whose `valid_from`
 * has passed is amended by a successor rather than edited.
 *
 * Nothing here has a delete payload (INV-10): clients and sites archive, departments
 * close, price lists are superseded. An ACTIVE price list is immutable (A-4, the
 * `price-list-preview-diff` gate) — changing a rate means `clonePriceListSchema`, which
 * is INV-15's reasoning about activated rule sets applied to money a client has already
 * agreed to. The bulk item payload is therefore just the array: `?preview=true` is a
 * query parameter (CONVENTIONS §4, "no bulk change without a preview"), never a field in
 * the body that somebody can forget to send.
 */

import { z } from 'zod'

const optionalContractNumber = z.string().trim().max(100).transform((value) => value || null).nullable().optional()
import {
  code,
  dateString,
  id,
  nameAr,
  nameEn,
  positiveMoneyString,
  reasonText,
  validitySchema,
} from './common.js'
import { pageQuerySchema } from './pagination.js'
// The two 0701 commercial-parameter vocabularies live with the billing module's enums
// (spec §A.1). Type-only, so this does not make `org` depend on billing at runtime — the
// reverse (billing reads `HOUR_CLASSES`/`CORRECTION_POLICIES` from here) is the value edge.
import type { BillingInvoiceBasis, CostBasis } from './billing/enums.js'

// ------------------------------------------------------------------- closed sets

/**
 * The prototype's نشط | قيد التجديد | منتهٍ. `commercial_contract.status` carries the
 * IDENTICAL `CHECK` set in 0101, so contracts reuse this const rather than declaring a
 * second copy of the same three words that could drift from it.
 */
export const CLIENT_STATUSES = ['active', 'renewing', 'ended'] as const
export type ClientStatus = (typeof CLIENT_STATUSES)[number]

/** FR-ROS-5a(c): whether a special month bills as a value or as a ratio of the period. */
export const SPECIAL_MONTH_BILLING_FACES = ['value', 'ratio'] as const
export type SpecialMonthBillingFace = (typeof SPECIAL_MONTH_BILLING_FACES)[number]
export const SPECIAL_MONTH_BILLING_FACE_LABEL_AR = {
  value: 'قيمة مقطوعة عن الشهر',
  ratio: 'نسبة من المطلوب',
} as const satisfies Record<SpecialMonthBillingFace, string>

/**
 * PRD-INV-19 / DD-18. Phase 7 owns the behaviour; `null` on a contract means "not stated
 * here, fall back to the rule", which is why the field is nullable everywhere below.
 * Phase 7 appends `client_choice` (the commercial owner picks per correction, B-6) to the
 * two landed values; the order of the landed pair is unchanged.
 */
export const CORRECTION_POLICIES = ['credit_note', 'next_period_adjustment', 'client_choice'] as const
export type CorrectionPolicy = (typeof CORRECTION_POLICIES)[number]

export const WORK_PACKAGE_STATUSES = ['active', 'completed', 'suspended'] as const
export type WorkPackageStatus = (typeof WORK_PACKAGE_STATUSES)[number]

/** `active` is immutable (A-4): a rate change is a clone to a new draft, never an edit. */
export const PRICE_LIST_STATUSES = ['draft', 'active', 'superseded'] as const
export type PriceListStatus = (typeof PRICE_LIST_STATUSES)[number]

/**
 * The A-4 matrix axis: billing title × grade (or null for all grades) × hour class → rate.
 * Closed here and mapped onto by phase 7's classification buckets; a bucket with no
 * matching row is a billing gap the invoice run reports rather than prices at zero.
 */
export const HOUR_CLASSES = [
  'regular',
  'overtime',
  'overtime_holiday',
  'rest_pay',
  'holiday_unworked',
  'non_labor',
] as const
export type HourClass = (typeof HOUR_CLASSES)[number]

/** What the `?preview=true` diff says happened to one cell of the matrix. */
export const PRICE_LIST_ITEM_CHANGES = ['added', 'changed', 'removed'] as const
export type PriceListItemChange = (typeof PRICE_LIST_ITEM_CHANGES)[number]

// -------------------------------------------------------------- shared refinements

/**
 * The `CHECK (valid_to IS NULL OR valid_from < valid_to)` every dated table in 0101/0102
 * carries, in the one place the payloads share. Absent bounds pass: on a `PUT` patch the
 * pair may be half-present and the row the service merges into supplies the other half.
 */
const refineValidRange = (
  range: { valid_from?: string; valid_to?: string | null },
  ctx: z.RefinementCtx,
) => {
  if (range.valid_from === undefined || range.valid_to === undefined) return
  if (range.valid_to !== null && range.valid_to <= range.valid_from) {
    ctx.addIssue({
      code: 'custom',
      message: 'valid_to must be after valid_from — the range is half-open [from, to)',
      path: ['valid_to'],
    })
  }
}

/** Half a coordinate is not a point: latitude and longitude are set together or not at all. */
const refineGeoPair = (
  site: { geo_lat?: string | null; geo_lng?: string | null },
  ctx: z.RefinementCtx,
) => {
  const hasLat = site.geo_lat !== undefined && site.geo_lat !== null
  const hasLng = site.geo_lng !== undefined && site.geo_lng !== null
  if (hasLat !== hasLng) {
    ctx.addIssue({
      code: 'custom',
      message: 'geo_lat and geo_lng are set together or left out together',
      path: ['geo_lng'],
    })
  }
}

// ------------------------------------------------------------------------ client

export const createClientSchema = z.object({
  code,
  name_ar: nameAr,
  name_en: nameEn,
  /**
   * Free display labels on the CLIENT (the prototype's client chips). Unrelated to the
   * `tag` catalogue, whose applies_to is closed to person/contract/record/department
   * (PD-10): a tag that drives targeting is never a string in an array.
   */
  tags: z.array(z.string().min(1).max(60)).default([]),
  status: z.enum(CLIENT_STATUSES).default('active'),
})
export type CreateClientInput = z.infer<typeof createClientSchema>

/** A full-body replacement — see the note on `PUT` at the top of this file. */
export const updateClientSchema = createClientSchema
export type UpdateClientInput = z.infer<typeof updateClientSchema>

/** A row of `GET /clients`. `archived_at` rather than a delete (INV-10). */
export type ClientRow = {
  id: string
  legal_entity_id: string
  code: string
  name_ar: string
  name_en: string | null
  tags: readonly string[]
  status: ClientStatus
  archived_at: string | null
  created_by: string | null
  created_at: string
}

export const clientListQuerySchema = z.strictObject({
  status: z.enum(CLIENT_STATUSES).optional(),
  q: z.string().trim().min(1).max(200).optional(),
  include_archived: z.enum(['true', 'false']).optional(),
  ...pageQuerySchema.shape,
})
export type ClientListQuery = z.infer<typeof clientListQuerySchema>

// ------------------------------------------------------------ commercial contract

export const createCommercialContractSchema = z
  .object({
    client_id: id,
    contract_number: optionalContractNumber,
    ...validitySchema.shape,
    price_list_id: id.nullable().default(null),
    invoice_template_id: id.nullable().default(null),
    special_month_billing_face: z.enum(SPECIAL_MONTH_BILLING_FACES).default('value'),
    billable_default: z.boolean().default(true),
    /**
     * §5.8 "per contract": a client with a two-week shutdown crew and one with a five-year
     * contract do not need the same re-verification cadence. Copied onto the external user
     * link at invitation time, not read live (0105's comment).
     */
    external_reverify_days: z.int().min(1).max(3650).default(90),
    correction_policy: z.enum(CORRECTION_POLICIES).nullable().default(null),
    status: z.enum(CLIENT_STATUSES).default('active'),
  })
  .superRefine(refineValidRange)
export type CreateCommercialContractInput = z.infer<typeof createCommercialContractSchema>

/**
 * In-place `PUT` may change dated terms only while `valid_from` is still in the future.
 * After a contract starts, its optional contract-number label may still change; other
 * terms use a successor. The service owns that clock; the schema owns the shape.
 */
export const updateCommercialContractSchema = createCommercialContractSchema
export type UpdateCommercialContractInput = z.infer<typeof updateCommercialContractSchema>

/**
 * `POST /commercial-contracts/{id}/successor`: the CHANGED fields plus `effective_from`.
 *
 * Deliberately not a partial of the create payload. `client_id` is absent because a
 * successor inherits its owner and series, and `effective_from` is required because it does two things at once
 * — it closes the predecessor and opens this row.
 */
export const commercialContractSuccessorSchema = z
  .object({
    /** Closes the predecessor at this date and opens the successor on it. */
    effective_from: dateString,
    contract_number: optionalContractNumber,
    valid_to: dateString.nullable().optional(),
    price_list_id: id.nullable().optional(),
    invoice_template_id: id.nullable().optional(),
    special_month_billing_face: z.enum(SPECIAL_MONTH_BILLING_FACES).optional(),
    billable_default: z.boolean().optional(),
    external_reverify_days: z.int().min(1).max(3650).optional(),
    correction_policy: z.enum(CORRECTION_POLICIES).nullable().optional(),
    status: z.enum(CLIENT_STATUSES).optional(),
  })
  .superRefine((successor, ctx) => {
    const changed = Object.entries(successor).filter(
      ([field, value]) => field !== 'effective_from' && value !== undefined,
    )
    if (changed.length === 0) {
      ctx.addIssue({
        code: 'custom',
        message: 'a successor with no changed field is a version of nothing',
        path: ['effective_from'],
      })
    }
    if (
      successor.valid_to !== undefined &&
      successor.valid_to !== null &&
      successor.valid_to <= successor.effective_from
    ) {
      ctx.addIssue({
        code: 'custom',
        message: 'valid_to must be after effective_from',
        path: ['valid_to'],
      })
    }
  })
export type CommercialContractSuccessorInput = z.infer<typeof commercialContractSuccessorSchema>

/** A row of `GET /clients/{id}/commercial-contracts`; the chain renders A-1's timeline. */
export type CommercialContractRow = {
  id: string
  legal_entity_id: string
  client_id: string
  series_id: string
  contract_number: string | null
  valid_from: string
  valid_to: string | null
  price_list_id: string | null
  invoice_template_id: string | null
  /** Written by phase 2 (BR-22, FR-FRI-11); A-1 renders the face read-only until then. */
  holiday_recognition_policy_id: string | null
  special_month_billing_face: SpecialMonthBillingFace
  billable_default: boolean
  external_reverify_days: number
  /** The predecessor this row replaced — `null` on the first version of a code. */
  supersedes_commercial_contract_id: string | null
  /** Reserved for phase 7 (third meeting §4.4). No reader in phases 1–6. */
  quotation_id: string | null
  correction_policy: CorrectionPolicy | null
  /**
   * The seven commercial parameters phase 7's billing reads, added by migration 0701
   * (R-10). A-1 (the commercial side) is the writer; a successor carries them forward
   * (`commercial-contract.service.ts`). `billing_class_multipliers` is a JSON object of
   * decimal STRINGS (`{"overtime":"1.2500"}`), never JS numbers (INV-5); a class with no
   * key means §2.2 step 2 does not apply to it — never an implied 1.0.
   *
   * OPTIONAL in this hand-written type only: `CommercialContractRow` is also built as an
   * object literal by the A-1/A-3/A-4/A-8/R-9 screen fixtures (`app/test`), which predate
   * 0701 and are out of this task's scope. A row READ through the service's `COLUMNS`
   * always carries them (all NOT NULL with defaults in the DDL); the DDL, not this type,
   * is the nullability authority.
   */
  bills_rest_pay?: boolean
  billing_class_multipliers?: Record<string, string>
  cost_basis?: CostBasis
  tax_rate?: string
  currency?: string
  billing_invoice_basis?: BillingInvoiceBasis
  billing_terms_unconfirmed?: boolean
  status: ClientStatus
  created_by: string | null
  created_at: string
}

export const commercialContractListQuerySchema = z.strictObject({
  client: id.optional(),
  as_of: dateString.optional(),
  ...pageQuerySchema.shape,
})
export type CommercialContractListQuery = z.infer<typeof commercialContractListQuerySchema>

export const commercialContractVersionListQuerySchema = z.strictObject({
  ...pageQuerySchema.shape,
})
export type CommercialContractVersionListQuery = z.infer<typeof commercialContractVersionListQuerySchema>

// -------------------------------------------------------------------------- site

/**
 * NUMERIC(9,6) as a decimal string, bounded to the real range. A string because INV-5
 * forbids a float reaching a numeric column, and bounded because a transposed pair
 * (`lng` in `lat`) is the one coordinate error a range check actually catches.
 */
const latitudeString = z
  .string()
  .regex(/^-?(?:90(?:\.0{1,6})?|[0-8]?\d(?:\.\d{1,6})?)$/, 'a latitude as a decimal string')

const longitudeString = z
  .string()
  .regex(
    /^-?(?:180(?:\.0{1,6})?|1[0-7]\d(?:\.\d{1,6})?|\d{1,2}(?:\.\d{1,6})?)$/,
    'a longitude as a decimal string',
  )

export const createSiteSchema = z
  .object({
    client_id: id,
    code,
    name_ar: nameAr,
    name_en: nameEn,
    /** The human place name («الرشادية — الطفيلة»); the numbers below are optional next to it. */
    geo_label: z.string().max(200).nullable().default(null),
    geo_lat: latitudeString.nullable().default(null),
    geo_lng: longitudeString.nullable().default(null),
    /**
     * Asia/Amman everywhere. Present for completeness only — business dates are computed in
     * ONE helper (platform/time.ts, CONVENTIONS §3); this is not a second clock.
     */
    timezone: z.string().min(1).max(64).default('Asia/Amman'),
    /** `site_profile` (phase 0). Applying a profile is its own endpoint, not a field write. */
    profile_id: id.nullable().default(null),
    /** The prototype's display accent for the site chip. Free text: 0101 puts no CHECK on it. */
    tone: z.string().max(40).nullable().default(null),
  })
  .superRefine(refineGeoPair)
export type CreateSiteInput = z.infer<typeof createSiteSchema>

/** A full-body replacement — see the note on `PUT` at the top of this file. */
export const updateSiteSchema = createSiteSchema
export type UpdateSiteInput = z.infer<typeof updateSiteSchema>

export type SiteRow = {
  id: string
  legal_entity_id: string
  client_id: string
  code: string
  name_ar: string
  name_en: string | null
  geo_label: string | null
  geo_lat: string | null
  geo_lng: string | null
  timezone: string
  profile_id: string | null
  tone: string | null
  archived_at: string | null
  created_by: string | null
  created_at: string
}

// -------------------------------------------------------------------- department

export const createDepartmentSchema = z.object({
  site_id: id,
  name_ar: nameAr,
  name_en: nameEn,
  /**
   * No `closed_on` here on purpose: a department is opened by this payload and closed by
   * `closeDepartmentSchema`, which is a sensitive action with a reason attached to it.
   */
  opened_on: dateString,
  reopens_department_id: id.optional(),
  /**
   * The work in this department is not covered by the client's base commercial contract —
   * it bills against a work package instead (FR-BIL-9).
   */
  outside_base_contract: z.boolean().default(false),
  price_list_override_id: id.nullable().default(null),
  cost_centre: z.string().max(60).nullable().default(null),
})
export type CreateDepartmentInput = z.infer<typeof createDepartmentSchema>

/** A full-body replacement — see the note on `PUT` at the top of this file. */
export const updateDepartmentSchema = createDepartmentSchema.omit({ reopens_department_id: true })
export type UpdateDepartmentInput = z.infer<typeof updateDepartmentSchema>

/**
 * `POST /departments/{id}/close`. Sensitive (§5.8): the reason is mandatory and lands in
 * the audit event with the actor. Closing keeps every row that ever pointed at the
 * department — rostering needs the department that was live on the day, not the one that
 * is live now — and a department that reopens is a NEW row in the same explicit series.
 */
export const closeDepartmentSchema = z.object({
  closed_on: dateString,
  reason: reasonText,
})
export type CloseDepartmentInput = z.infer<typeof closeDepartmentSchema>

/** A row of `GET /sites/{id}/departments?as_of=`; closed ones stay listed with a badge. */
export type DepartmentRow = {
  id: string
  legal_entity_id: string
  site_id: string
  series_id: string
  name_ar: string
  name_en: string | null
  opened_on: string
  closed_on: string | null
  outside_base_contract: boolean
  price_list_override_id: string | null
  cost_centre: string | null
  /** Live contracts as of the list's `as_of` (A-2). Computed server-side, never stored. */
  headcount: number
  created_by: string | null
  created_at: string
}

export const departmentListQuerySchema = z.strictObject({
  site: id.optional(),
  as_of: dateString.optional(),
  include_closed: z.enum(['true', 'false']).optional(),
  ...pageQuerySchema.shape,
})
export type DepartmentListQuery = z.infer<typeof departmentListQuerySchema>

// ------------------------------------------------------------------ work package

export const createWorkPackageSchema = z
  .object({
    client_id: id,
    /**
     * Optional: the shutdown's settlement spanned two client entities (OMCO 866 / AMCO 66),
     * so a package does not always hang off exactly one commercial contract (FR-BIL-9).
     */
    commercial_contract_id: id.nullable().default(null),
    po_number: z.string().max(60).nullable().default(null),
    name: z.string().min(1).max(200),
    ...validitySchema.shape,
    status: z.enum(WORK_PACKAGE_STATUSES).default('active'),
    /** NUMERIC(18,4) as a string. Consumption against it is computed by phase 7, never stored. */
    budget: positiveMoneyString.nullable().default(null),
  })
  .superRefine(refineValidRange)
export type CreateWorkPackageInput = z.infer<typeof createWorkPackageSchema>

/** A full-body replacement — see the note on `PUT` at the top of this file. */
export const updateWorkPackageSchema = createWorkPackageSchema
export type UpdateWorkPackageInput = z.infer<typeof updateWorkPackageSchema>

/** `GET /work-packages?client=&contract=&status=&q=&page=&limit=`. */
export const workPackageListQuerySchema = z.strictObject({
  client: id.optional(),
  contract: id.optional(),
  status: z.enum(WORK_PACKAGE_STATUSES).optional(),
  /** Matches package name, PO number and the linked commercial-contract code. */
  q: z.string().trim().min(1).max(200).optional(),
  ...pageQuerySchema.shape,
})
export type WorkPackageListQuery = z.infer<typeof workPackageListQuerySchema>

export type WorkPackageRow = {
  id: string
  legal_entity_id: string
  client_id: string
  commercial_contract_id: string | null
  po_number: string | null
  name: string
  /** Joined display names for operator-facing selectors. */
  name_ar?: string
  client_name_ar?: string
  commercial_contract_code?: string | null
  commercial_contract_valid_from?: string | null
  commercial_contract_valid_to?: string | null
  valid_from: string
  valid_to: string | null
  status: WorkPackageStatus
  budget: string | null
  created_by: string | null
  created_at: string
}

// -------------------------------------------------------------------- price list

export const createPriceListSchema = z
  .object({
    commercial_contract_id: id,
    series_id: id.optional(),
    name_ar: nameAr.trim().min(1).optional(),
    ...validitySchema.shape,
    status: z.enum(PRICE_LIST_STATUSES).default('draft'),
  })
  .superRefine(refineValidRange)
export type CreatePriceListInput = z.infer<typeof createPriceListSchema>

/** Draft lists only: series and owner are fixed when the list is created. */
export const updatePriceListSchema = z.object({
  name_ar: nameAr.trim().min(1),
  ...validitySchema.shape,
  status: z.enum(PRICE_LIST_STATUSES),
}).superRefine(refineValidRange)
export type UpdatePriceListInput = z.infer<typeof updatePriceListSchema>

/**
 * `POST /price-lists/{id}/clone`. The only way to change an active list: the clone opens
 * as a `draft` at `valid_from` and the source is superseded when it activates. The clone
 * stays in its source's series.
 */
export const clonePriceListSchema = z.object({
  valid_from: dateString,
  name_ar: nameAr.trim().min(1).optional(),
})
export type ClonePriceListInput = z.infer<typeof clonePriceListSchema>

export type PriceListRow = {
  id: string
  legal_entity_id: string
  commercial_contract_id: string
  series_id: string
  name_ar: string
  valid_from: string
  valid_to: string | null
  status: PriceListStatus
  cloned_from_id: string | null
  created_by: string | null
  created_at: string
}

export const priceListListQuerySchema = z.strictObject({
  contract: id,
  as_of: dateString.optional(),
  ...pageQuerySchema.shape,
})
export type PriceListListQuery = z.infer<typeof priceListListQuerySchema>

export const priceListItemListQuerySchema = z.strictObject({
  ...pageQuerySchema.shape,
})
export type PriceListItemListQuery = z.infer<typeof priceListItemListQuerySchema>

export const siteListQuerySchema = z.strictObject({
  client: id.optional(),
  include_archived: z.enum(['true', 'false']).optional(),
  ...pageQuerySchema.shape,
})
export type SiteListQuery = z.infer<typeof siteListQuerySchema>

// --------------------------------------------------------------- price list items

export const priceListItemSchema = z.object({
  /** FR-BIL-1: what the client is billed for is not always what the man is called. */
  billing_title_id: id,
  /** null is A-4's «كل الدرجات» cell for this title and hour class. */
  grade_id: id.nullable(),
  hour_class: z.enum(HOUR_CLASSES),
  unit_rate: positiveMoneyString,
  uom: z.string().min(1).max(20).default('hour'),
})
export type PriceListItemInput = z.infer<typeof priceListItemSchema>

/**
 * `PUT /price-lists/{id}/items` — the whole matrix in one payload, and nothing else. The
 * preview flag is `?preview=true` on the query string (CONVENTIONS §4), so the body is
 * the array; the same body is posted twice, once for the diff and once to save it.
 *
 * The duplicate check mirrors the live unique key: NULL grade is the single all-grades
 * cell, not an unlimited set of empty cells. Two rows for one cell is a
 * unique violation at flush time — a 500 from a payload that a schema can refuse.
 */
export const priceListItemsSchema = z
  .array(priceListItemSchema)
  .min(1)
  .superRefine((items, ctx) => {
    const seen = new Set<string>()
    items.forEach((item, index) => {
      const cell = `${item.billing_title_id}|${item.grade_id ?? ''}|${item.hour_class}`
      if (seen.has(cell)) {
        ctx.addIssue({
          code: 'custom',
          message: `${cell} appears twice — one rate per title × grade (or all grades) × hour class`,
          path: [index, 'hour_class'],
        })
      }
      seen.add(cell)
    })
  })
export type PriceListItemsInput = z.infer<typeof priceListItemsSchema>

/** A row of `GET /price-lists/{id}/items`. */
export type PriceListItemRow = {
  price_list_id: string
  billing_title_id: string
  grade_id: string | null
  hour_class: HourClass
  unit_rate: string
  uom: string
}

/**
 * One line of the `?preview=true` diff A-4 shows before saving the matrix. `removed` rows
 * carry only a before, `added` rows only an after; unchanged cells are not lines.
 */
export type PriceListItemDiffRow = {
  billing_title_id: string
  grade_id: string | null
  hour_class: HourClass
  change: PriceListItemChange
  unit_rate_before: string | null
  unit_rate_after: string | null
}
