import { z } from 'zod'
import { dateString, id, periodString, reasonText } from '../common.js'
import { pageQuerySchema } from '../pagination.js'
import { otAuthorizationStatus, otScopeKind } from './enums.js'
import type {
  OtAuthorizationStatus,
  OtCoverageReason,
  OtPolicyMode,
  OtScopeKind,
  QueueStatus,
} from './enums.js'

/**
 * Overtime authorisation (`FR-ATT-6` [C], PRD §5.3.8, third meeting §1.2, spec §1.2 and
 * §2.14) and the coverage function phase 4 prices against.
 *
 * THE WHOLE TABLE IS NEW IN v1.1 AND ITS ABSENCE HAD A PRICE. Without it every overtime
 * hour in the system is ungated, and the corpus says what that is worth at the observed
 * rate: 2,586 hours at Cementra and 385.5 at JPMC across two months, none of them carrying
 * an authorisation. «الوقت الإضافي يُعتمد فقط بمستند مساند» — overtime is approved ONLY
 * with an attached supporting document — which is why `document_key` is `NOT NULL` in 0303
 * (PRD-INV-21) and why the create payload below is deliberately NOT self-sufficient: the
 * document is the other half of the multipart request and nothing in a Zod object can hold
 * it. See `CreateAuthorizationRequest`.
 *
 * FOUR QUANTITIES, THREE REPRESENTATIONS, NO JS NUMBERS FOR ANY OF THEM:
 *
 *   `hours_ceiling`   decimal HOURS as a string, 2 dp — it mirrors `NUMERIC(10,2)` and it
 *                     is what A-17's «سقف الساعات» field types. Stored, never derived.
 *   `consumed`        integer SECONDS (`consumed_seconds` in 0303), because it is written
 *                     by arithmetic — phase 4's classify adds to it hour by hour — and
 *                     arithmetic in decimal hours is where a float gets in (INV-5).
 *   `remaining`       integer SECONDS, for the same reason, and `null` when the
 *                     authorisation carries no ceiling at all.
 *   `overtime`        integer seconds, what phase 4 is asking about.
 *
 * The conversion between the first and the rest is EXACT and that is not luck: two decimal
 * places of an hour is a whole multiple of 36 seconds, so `hours_ceiling × 3600` is always
 * an integer — the same arithmetic 0303's `ceiling_not_exceeded` CHECK does in the database.
 *
 * NOTHING HERE PRICES ANYTHING. `cover()` answers whether hours are covered and by what;
 * what an overtime hour is then WORTH is `ot_rule`, phase 4. Keeping the two apart is what
 * lets the parallel run evaluate 2,971 historical hours with the gate off (PD-13) without
 * touching a single rate.
 */

/* ------------------------------------------------------------------- primitives */

/**
 * A ceiling in decimal hours, at most two places — exactly `NUMERIC(10,2)`, exactly what
 * round-trips through the column without Postgres quietly re-scaling it.
 *
 * EIGHT integer digits, and that bound is the other half of «exactly `NUMERIC(10,2)`»:
 * precision 10 minus scale 2 leaves 99999999.99 as the largest value the column can hold,
 * so an unbounded `\d+` here accepts a ceiling the INSERT then refuses with a 22003 — after
 * the document has already been stored, which is the late failure the `person_day`
 * refinement below exists to prevent.
 *
 * NOT `hoursString` from `enums.js`: that one allows ONE decimal place because the grid
 * renders «11.5», and a 15-minute ceiling («0.25») or a 7¾-hour one would fail validation
 * on the way in and be unrepresentable on the way out. NOT `secondsObject` either, because
 * the stored column is hours and a schema that took seconds would make the API and the
 * database disagree about what the number means — the one disagreement `Hours` exists to
 * prevent.
 */
export const ceilingHoursString = z
  .string()
  .regex(
    /^\d{1,8}(\.\d{1,2})?$/,
    'a ceiling in decimal hours, at most 8 digits and 2 places, e.g. "7.75"',
  )
  // 0303 CHECKs `hours_ceiling > 0`. Tested on the STRING and not on a parsed number: this
  // file is money-adjacent, and a `parseFloat` written to compare a decimal is the same
  // `parseFloat` somebody later reuses to add two of them.
  .refine((hours) => !/^0(\.0{1,2})?$/.test(hours), 'a ceiling of zero is a ban, not a ceiling')

/**
 * What each `scope_kind`'s `scope_ref` NAMES. 0303 stores `scope_ref` as one untyped `TEXT`
 * with no foreign key — five nullable FKs of which exactly one may be set is a constraint
 * nobody writes and everybody assumes — so the typing lives here, and the service resolves
 * the reference through this table rather than through a `switch` somebody can forget a
 * branch of.
 *
 * The person kinds name a PERSON, not a contract: third meeting §1.2 lists «الشخص» and
 * «العقد» as separate fields, and A-17 selects an employee by job number. A man with two
 * contracts in two departments is still covered for one of them only, because
 * `department_id` narrows every scope — see `cover()`.
 */
export const OT_SCOPE_REF_TARGET = {
  person_day: 'person',
  person_period: 'person',
  contract_period: 'employment_contract',
  department_period: 'department',
  work_package: 'work_package',
} as const satisfies Record<
  OtScopeKind,
  'person' | 'employment_contract' | 'department' | 'work_package'
>

/**
 * Which authorisation wins when several cover the same hours — a retroactive person-day on
 * top of a standing department-period is the ordinary case, not the exotic one, and 0303
 * has no unique constraint that would stop it.
 *
 * NARROWEST FIRST, and it must be deterministic rather than merely reasonable: `cover()`
 * DECREMENTS a ceiling, so an order that varies between two calls spends the wrong
 * authorisation's hours and the second run of the same month reconciles differently from
 * the first. Ties inside one specificity break on `authorised_at` then `id`.
 */
export const OT_SCOPE_SPECIFICITY = {
  person_day: 0,
  person_period: 1,
  contract_period: 2,
  work_package: 3,
  department_period: 4,
} as const satisfies Record<OtScopeKind, number>

/**
 * The multipart part name of the «مستند مساند», shared by A-17's `FormData.append` and the
 * controller's file interceptor. A part name that is a literal in two files is a 422 the
 * first time somebody types `file` on one side and `document` on the other.
 */
export const AUTHORIZATION_DOCUMENT_PART = 'document'

/* ------------------------------------------------------------------ create (multipart) */

/**
 * The FIELD half of multipart `POST /overtime-authorizations` (spec §4).
 *
 * ⚠️ THE DOCUMENT IS NOT IN THIS OBJECT AND ITS ABSENCE IS NOT AN OMISSION. The «مستند
 * مساند» is the file part of the same request; Zod validates fields, not bytes. A caller
 * who validates against this schema and posts what it accepted has posted an authorisation
 * the database will refuse (`document_key NOT NULL`, PRD-INV-21) — so the controller must
 * assemble `CreateAuthorizationRequest` below, which cannot be constructed without the
 * document, and reject a request missing the `AUTHORIZATION_DOCUMENT_PART` part with 422
 * BEFORE the transaction opens. `inv-21.spec.ts` asserts both halves: the API's 422 and the
 * database's refusal of the same INSERT.
 *
 * EVERY FIELD IS A STRING, deliberately. A multipart part has no type — `hours_ceiling`
 * arrives as text whatever the client believed it was sending — so the schema takes text
 * and the decimal never passes through a JS number on the way to `NUMERIC(10,2)` (INV-5).
 *
 * AND EVERY OPTIONAL FIELD IS `.optional()`, NOT `.nullable().default(null)` — the same
 * rule `createImportSchema` states for `POST /imports`, the other multipart endpoint in
 * this phase. A multipart form has no way to say null, only to omit the field, so a schema
 * that demanded the word «null» would be a schema A-17's `FormData` cannot satisfy: the
 * one thing it can send for an untouched «سقف الساعات» is the empty string, which the
 * ceiling regex refuses. Omitted is uncapped; the column is what carries the NULL.
 *
 * `requested_by` («المفوَّض عليه») is the man the hours are FOR; the authoriser
 * («المفوِّض») is the session and is never in the body — a payload that carried both would
 * let a caller nominate himself as the other party. §7.3's segregation of duties is checked
 * in `api/src/operations/attendance/overtime-authorization.controller.ts`, which compares
 * `requested_by` against `requestScope(request).principal.userAccountId` and refuses with
 * 409 before any object is stored; 0303's `overtime_authorization_segregation` CHECK
 * (`requested_by <> authorised_by`) is the second line, because the one control that stops
 * a supervisor approving his own overtime cannot live only in the code that would be
 * bypassing it.
 */
export const createAuthorizationSchema = z
  .strictObject({
    scope_kind: otScopeKind,
    /** Typed by `scope_kind` — see `OT_SCOPE_REF_TARGET`; the service resolves the FK. */
    scope_ref: id,
    /**
     * Third meeting §1.2: recognition is configured PER DEPARTMENT, so an authorisation
     * that named no department could not be checked against the department's own
     * `ot_authorization` mode. Required even for a person scope, which is why 0303 has it
     * `NOT NULL` and why spec §8 lists it as a deviation from PRD §3.2.4.
     */
    department_id: id,
    from_date: dateString,
    to_date: dateString,
    /**
     * OPTIONAL, and the API is right where A-17's prototype is wrong: its footer refuses to
     * submit unless `ceilingHours > 0`. An open authorisation — «the shutdown window, all of
     * it» — is a real instrument, and forcing a made-up number produces a ceiling nobody
     * meant that phase 4 then enforces. OMITTED = uncapped — it lands as the column's NULL,
     * and `cover()` says so by returning `remaining: null` rather than a large number.
     */
    hours_ceiling: ceilingHoursString.optional(),
    reason_code_id: id,
    requested_by: id,
    /**
     * 0303's `note` column. It is here because it can be set NOWHERE ELSE: the app role's
     * UPDATE grant covers only `status`, `revoked_*` and `consumed_seconds`, so a note not
     * written at INSERT is a note this authorisation can never carry.
     */
    note: reasonText.optional(),
  })
  .superRefine((auth, ctx) => {
    if (auth.to_date < auth.from_date) {
      ctx.addIssue({
        code: 'custom',
        message: 'to_date must not precede from_date',
        path: ['to_date'],
      })
    }
    // 0303's `person_day_is_one_day` CHECK, restated so RHF marks the field instead of the
    // user meeting a 23514 after the document has already been uploaded. A person_day that
    // spans a week is a period authorisation wearing the wrong kind, and `cover()` would
    // silently cover every day of it.
    if (auth.scope_kind === 'person_day' && auth.to_date !== auth.from_date) {
      ctx.addIssue({
        code: 'custom',
        message: 'a person_day authorisation covers exactly one day: to_date must equal from_date',
        path: ['to_date'],
      })
    }
  })
export type CreateAuthorizationInput = z.infer<typeof createAuthorizationSchema>

/** The complete payload available to A-17's requester picker. */
export const otRequesterOptionSchema = z.strictObject({
  id,
  display_name: z.string(),
})

/** `GET /overtime-authorizations/requester-options` — only picker rows, never IAM accounts. */
export const otRequesterOptionsResponseSchema = z.strictObject({
  rows: z.array(otRequesterOptionSchema),
})
export type OtRequesterOption = z.infer<typeof otRequesterOptionSchema>
export type OtRequesterOptionsResponse = z.infer<typeof otRequesterOptionsResponseSchema>

/** What the controller has after parsing the multipart request. */
export type AuthorizationDocumentPart = {
  /** The original filename, kept for `stored_object.original_name` and A-17's list. */
  filename: string
  /** The part's own header. The STORED object's type is the fact; this is the claim. */
  content_type: string
  byte_size: number
}

/**
 * The complete create request — the shape the service takes, and the reason the missing
 * document cannot be missed.
 *
 * `document` is REQUIRED and not nullable: a `CreateAuthorizationRequest` without one does
 * not typecheck, so the 422 in the controller is a guard on untyped input and never a
 * branch the service has to remember. Ordering inside the one transaction is 0303's own:
 * the object is written to the store FIRST and the row SECOND, so a failed store leaves no
 * row and a rolled-back row leaves an unreferenced object — the recoverable half of the two.
 *
 * `authorised_by` comes from the session, never from the body (see the schema's note on
 * §7.3). `Idempotency-Key` is ACCEPTED like every mutating endpoint and MUST NOT be
 * required — CONVENTIONS §4 says «accepts», `IdempotencyInterceptor` implements exactly
 * that, and PD-97 settled it. This block said «mandatory» until sub-wave B corrected it; it
 * was the only «mandatory» for this header anywhere in `packages/contracts`, and a lane
 * implementing it would have refused a legal request with no other document behind the
 * refusal. The field below is non-optional because the CONTROLLER always fills it — from
 * the header when it is present and the empty string when it is not — not because a caller
 * must send one.
 *
 * The header still carries extra weight here, which is why it is worth naming at all:
 * nothing in 0303 prevents two identical authorisations for the same scope and period
 * (carried-forward 35), so a replayed submit is the only thing standing between a flaky
 * connection and a doubled ceiling. That is an argument for a client to send one, not for
 * the server to demand it.
 */
export type CreateAuthorizationRequest = {
  body: CreateAuthorizationInput
  document: AuthorizationDocumentPart
  authorised_by: string
  idempotency_key: string
}

/* ------------------------------------------------------------------------- revoke */

/**
 * `POST /overtime-authorizations/{id}/revoke`.
 *
 * Revocation is a STATUS CHANGE (INV-10, and the app role has no DELETE grant on the
 * table). What an auditor reads a year later — the document, the scope, the period, the two
 * actors — is immutable by grant; only the revocation fields and `consumed_seconds` move.
 *
 * `note` is optional and DOES NOT LAND ON THE ROW: 0303 has one `note` column, writable only
 * at INSERT, and the UPDATE grant does not include it. The revocation note belongs to the
 * `audit_event` for the revoke action, alongside the actor and the reason code, and the
 * service must write it there — a note the API accepts and drops is worse than one it
 * refuses.
 */
export const revokeAuthorizationSchema = z.strictObject({
  /** 0303 stores it as `revoke_reason_code_id`; `revoked_is_complete` CHECKs it present. */
  reason_code_id: id,
  note: reasonText.nullable().default(null),
})
export type RevokeAuthorizationInput = z.infer<typeof revokeAuthorizationSchema>

/* -------------------------------------------------------------------------- lists */

/**
 * `GET /overtime-authorizations?scope=&period=` (spec §4).
 *
 * The spec's single `scope=` is expanded into a KIND and a REF, because the one parameter
 * carries two different questions on the two endpoints in that row — A-17's «النطاق»
 * dropdown filters by `scope_kind`, while `/overtime/unauthorised?scope=` means the
 * caller's data scope — and packing either into one `kind:ref` string would make a second
 * encoding for a value the rest of the API passes as two typed fields.
 *
 * `period` OVERLAPS rather than contains: an authorisation running 2026-08-15 → 2026-09-15
 * belongs on both months' screens. A containment filter would hide exactly the
 * authorisations that straddle a close, which are the ones somebody is looking for.
 */
export const listAuthorizationsQuerySchema = z
  .strictObject({
    scope_kind: otScopeKind.optional(),
    scope_ref: id.optional(),
    department: id.optional(),
    site: id.optional(),
    status: otAuthorizationStatus.optional(),
    period: periodString.optional(),
    /** The pagination convention phase 1 settled on and `listImportsQuerySchema` follows.
     *  It is what makes the response's `total_row_count` mean anything: without a window
     *  the count is always `rows.length`, and INV-9 exists precisely because it is not. */
    ...pageQuerySchema.shape,
  })
  .superRefine((query, ctx) => {
    // A ref without its kind is not a filter: the same string could be a person, a contract
    // or a work package, and the untyped `scope_ref` column would match all three.
    if (query.scope_ref !== undefined && query.scope_kind === undefined) {
      ctx.addIssue({
        code: 'custom',
        message: 'scope_ref means nothing without scope_kind — the reference is typed by the kind',
        path: ['scope_kind'],
      })
    }
  })
export type ListAuthorizationsQuery = z.infer<typeof listAuthorizationsQuerySchema>

/**
 * `GET /overtime/unauthorised?scope=&period=` — spec §2.14: «the queue kind filtered to the
 * caller's scope», i.e. `review_queue_item` where `kind = 'unauthorised_overtime'`, not a
 * second store of the same fact.
 *
 * `period` is REQUIRED. This list is what P-11 reads to refuse a close («بيبين بس يكون غير
 * مفوّض، وبسكّر عليك الإقفال»), the close is per department × month, and an outstanding list
 * with no month is a number nobody can act on.
 *
 * `blocks_close` and `page` coerce HERE, in the schema (PD-345 — PD-294/PD-303's rule,
 * applied where P3-T28's falsifier found it missing): both arrive as STRINGS on a URL and
 * `zodBody` does no coercion, so a bare `z.boolean()`/`z.int()` would 422 every valid
 * request. The shapes are `queueQuerySchema`'s exactly (`queue.ts:490-504`): the boolean
 * takes «true»/«1» and «false»/«0», the int takes a string of decimal digits to `Number(v)`,
 * and anything else passes THROUGH for Zod to refuse with the same 422.
 */
export const unauthorisedOvertimeQuerySchema = z.strictObject({
  period: periodString,
  department: id.optional(),
  site: id.optional(),
  person: id.optional(),
  contract: id.optional(),
  /** Only the items that actually hold the close open — P-11's own filter. */
  blocks_close: z.preprocess(
    (v) => (v === undefined ? undefined : v === 'true' || v === '1' ? true : v === 'false' || v === '0' ? false : v),
    z.boolean().optional(),
  ),
  /** Paged like every other list; the totals stay over the whole filtered set. */
  ...pageQuerySchema.shape,
})
export type UnauthorisedOvertimeQuery = z.infer<typeof unauthorisedOvertimeQuerySchema>

/* --------------------------------------------------------------------------- rows */

/**
 * One `overtime_authorization` row (0303), column for column — plus four fields that are
 * NOT columns and say so where they sit: `remaining` (derived), `document_name` and
 * `document_size_bytes` (joined from `stored_object`) and `reason_code_name_ar` (joined).
 *
 * `consumed` is the table's `consumed_seconds` under the name every duration crosses the
 * wire with (`{ seconds }`, CONVENTIONS §3). It is written by phase 4's classify, never by
 * a client, and 0303's `ceiling_not_exceeded` CHECK is what makes a ceiling a ceiling
 * rather than a note: the excess cannot be recorded here, so `cover()` clamps and the
 * remainder becomes an `unauthorised_overtime` item.
 *
 * `document_key` is the object key, never a URL: documents are served through a signed
 * short-lived URL (spec §7), so a key that arrived in a list response is not a link somebody
 * can forward.
 */
export type OvertimeAuthorizationRow = {
  id: string
  legal_entity_id: string
  scope_kind: OtScopeKind
  scope_ref: string
  department_id: string
  from_date: string
  to_date: string
  /** Decimal hours, 2 dp, or `null` for uncapped. See the module note on the four quantities. */
  hours_ceiling: string | null
  consumed: { seconds: number }
  /** `null` exactly when `hours_ceiling` is: uncapped, not exhausted. */
  remaining: { seconds: number } | null
  document_key: string
  /** `stored_object.original_name`, nullable there and so nullable here — an object stored
   *  without one is «مستند» with no name, not a row A-17 may not see. */
  document_name: string | null
  /** `stored_object.size_bytes`, so A-17's list can say how big the «مستند مساند» is before
   *  anyone spends a signed URL on it. BYTES — not a duration and not money, which is why a
   *  JS number is the right carrier here and nowhere else in this file. */
  document_size_bytes: number
  reason_code_id: string
  reason_code_name_ar: string
  requested_by: string
  requested_by_display_name?: string | null
  authorised_by: string
  authorised_by_display_name?: string | null
  authorised_at: string
  note: string | null
  status: OtAuthorizationStatus
  revoked_by: string | null
  revoked_at: string | null
  revoke_reason_code_id: string | null
  created_at: string
}

/**
 * `GET /overtime-authorizations` (INV-9: rows, the count over the FULL set, and totals
 * computed server-side).
 *
 * `ceiling_hours` sums only the capped rows and `uncapped_count` says how many were left
 * out. A total that silently omits the uncapped authorisations is the shape of number that
 * gets read as «400 hours are authorised this month» when the real answer is «400 plus
 * whatever the shutdown window turns out to need».
 */
export type OvertimeAuthorizationListResponse = {
  rows: readonly OvertimeAuthorizationRow[]
  total_row_count: number
  totals: {
    /** Σ `hours_ceiling` over the rows that have one — decimal hours, 2 dp, as a string. */
    ceiling_hours: string
    uncapped_count: number
    consumed: { seconds: number }
    authorised_count: number
    revoked_count: number
    expired_count: number
  }
}

/**
 * One outstanding hour-block on `GET /overtime/unauthorised` — the queue item, the record it
 * is about, and the quantity.
 *
 * `unauthorised` comes from phase 4's `day_classification.unauthorised_overtime_hours`
 * (PRD §3.2.5) and from nowhere else. A-17's prototype synthesises the column with a local
 * formula (`unauthorisedHours(item, i)`); a number the screen computes is a number that
 * disagrees with the close gate that blocks on it.
 *
 * PHASE 3 SHIPS THIS ENDPOINT EMPTY, and that is correct rather than unfinished: the
 * `unauthorised_overtime` detector is phase 4's (spec §2.13), so until classification lands
 * the honest answer is zero rows with a real `total_row_count` of 0.
 */
export type UnauthorisedOvertimeRow = {
  queue_item_id: string
  attendance_record_id: string
  /**
   * The four identity fields come from the RECORD, not from the queue item's own nullable
   * copies (0302 leaves `site_id`, `department_id` and `person_id` nullable because most
   * kinds are about a punch, not a day). `attendance_record` is where their nullability is
   * decided: `person_id`, `site_id` and `employment_contract_id` are `NOT NULL` there —
   * attribution is what CREATES the record, and its `UNIQUE (person_id,
   * employment_contract_id, entry_date)` could not exist otherwise — and `department_id`
   * is NOT.
   */
  person_id: string
  person_name_ar: string
  employment_contract_id: string
  /** Nullable in 0301, so nullable here. A record with no department is exactly the one no
   *  `ot_authorization` rule and no authorisation can be matched to — see `CoverageSubject`. */
  department_id: string | null
  department_name_ar: string | null
  site_id: string
  entry_date: string
  unauthorised: { seconds: number }
  /** Why it is outstanding. NARROWED by the outcome table below, not merely documented as
   *  narrow: a covered reason on an outstanding row is a queue item that should not exist. */
  reason: OtUnauthorisedReason
  policy: OtPolicyMode
  /** The exhausted authorisation, when there was one; `null` when nothing matched at all. */
  authorization_id: string | null
  /** `detected_at + queue_sla.due_after_hours`, and NULLABLE in 0302 like every other queue
   *  item's: `null` means no `queue_sla` rule resolved — a gap for the completeness report,
   *  never a due date of «never». Typed as `ReviewQueueItemRow.due_at` types it. */
  due_at: string | null
  /** Resolved from `queue_sla` at detection; `true` by default for this kind (PRD §4.3). */
  blocks_close: boolean
  status: QueueStatus
  assigned_to: string | null
}

export type UnauthorisedOvertimeListResponse = {
  rows: readonly UnauthorisedOvertimeRow[]
  total_row_count: number
  totals: {
    unauthorised: { seconds: number }
    /** Distinct contracts behind the rows — the men somebody has to go and talk to. */
    contract_count: number
    /** The subset holding the close open. P-11 lists these by owner; the rest are advisory. */
    blocking_count: number
  }
  /** Money-adjacent: phase 4 priced these hours and CONVENTIONS §4 wants the trace. */
  trace_id?: string
}

/* ------------------------------------------------------------------------ coverage */

/**
 * What `cover()` reads off an attendance record. A structural argument rather than the row
 * type, because phase 4 calls it with a record that has already been through the midnight
 * split and is not always a stored row yet.
 *
 * NULLABILITY IS 0301'S, FIELD BY FIELD, and the two that matter run opposite ways.
 * `employment_contract_id` is `NOT NULL` on `attendance_record` — attribution is what
 * creates the record, and the table's `UNIQUE (person_id, employment_contract_id,
 * entry_date)` could not exist if the column were open — so a `contract_period`
 * authorisation always has something to match against. (§1.1's nullable
 * `employment_contract_id` is on `punch_pair`, upstream of this type.) `department_id` IS
 * nullable there, and that one is load-bearing: `cover()` requires the record's department
 * to equal the authorisation's for EVERY kind, so a record carrying no department matches
 * nothing and resolves through the `not_recognised`/`no_authorisation` path. Typing it
 * `string` would only move that case to a `!` in the caller.
 */
export type CoverageSubject = {
  attendance_record_id: string
  person_id: string
  employment_contract_id: string
  department_id: string | null
  work_package_id: string | null
  /** BR-5's date: the date of the first entry punch, Asia/Amman. The GATE compares this one. */
  entry_date: string
  /** BR-21. `false` records the hours and grants nothing — see `not_recognised` below. */
  overtime_eligible: boolean
  /** The overtime being tested for cover, in integer seconds. */
  overtime: { seconds: number }
}

/**
 * What each `reason` MEANS for the hours — the three outcomes phase 4 has to tell apart.
 *
 * `reason` alone is not enough to act on, and the difference is money: a department resolved
 * to `not_required` prices its overtime WITHOUT cover (spec §2.14) while a contract with
 * `overtime_eligible = false` prices it at nothing (BR-21), and both of those are «no
 * authorisation exists». So the mapping is a table rather than a comment, and
 * `satisfies Record<OtCoverageReason, …>` makes a reason added in a later phase a compile
 * error until somebody says which of the three it is.
 *
 *   `covered`        the hours carry the overtime premium; no queue item.
 *   `unauthorised`   the hours exist and the premium is withheld pending an authorisation;
 *                    phase 4 raises `unauthorised_overtime`, which blocks the close.
 *   `not_recognised` the hours are recorded and grant nothing, and this is NOT a control
 *                    failure — nothing to authorise, so no queue item and no block.
 */
export const OT_COVERAGE_OUTCOME = {
  pre_gate_date: 'covered',
  department_not_required: 'covered',
  below_threshold: 'covered',
  authorised: 'covered',
  ceiling_exhausted: 'unauthorised',
  no_authorisation: 'unauthorised',
  contract_not_eligible: 'not_recognised',
} as const satisfies Record<OtCoverageReason, 'covered' | 'unauthorised' | 'not_recognised'>
export type OtCoverageOutcome = (typeof OT_COVERAGE_OUTCOME)[OtCoverageReason]

/**
 * The reasons whose outcome is `unauthorised` — READ OFF the table above, never listed
 * again. `GET /overtime/unauthorised` returns rows that are outstanding by definition, so a
 * covered reason on one of them is a queue item that should not have been raised; a second
 * hand-written list of the two names is what would keep the queue's type saying so on the
 * day somebody re-classifies one of them.
 */
export type OtUnauthorisedReason = {
  [R in OtCoverageReason]: (typeof OT_COVERAGE_OUTCOME)[R] extends 'unauthorised' ? R : never
}[OtCoverageReason]

/**
 * What the per-department `ot_authorization` rule resolved to for one record, before any
 * authorisation is looked at. Spec §2.14's `resolvePolicy(record)`.
 *
 * THE GATE HAS A DATE (PD-13, third meeting §5.1). When
 * `legal_entity.ot_authorization_gate_from` is NULL the gate is OFF EVERYWHERE — pre-go-live
 * is the normal state of this column, not an edge case — and when it is set, a record whose
 * `entry_date` falls before it resolves `not_required` with reason `pre_gate_date`. That is
 * an exemption that SAYS SO, which is the difference between a parallel run that reconciles
 * and a control that was quietly skipped: the corpus months carry 2,971 hours the customer
 * actually paid and no authorisation for any of them.
 *
 * The gate is evaluated on `entry_date` and not on the priced date, per spec §2.14. For a
 * shift that starts before midnight on the day the gate opens, both halves are therefore
 * exempt — the shift is one act of work and splitting its exemption would produce two
 * different answers for one night.
 */
export type OvertimePolicyResolution = {
  policy: OtPolicyMode
  reason: OtCoverageReason
  /** The `ot_authorization` rule that resolved, for `<WhyThisNumber>`; null when pre-gate. */
  rule_id: string | null
  /**
   * `required_above_threshold`'s `threshold_hours_per_period`, converted once, here — as
   * seconds, so the comparison against a record's overtime never runs in decimal hours.
   * `null` for the other two modes.
   */
  threshold: { seconds: number } | null
}

/**
 * The answer phase 4 prices against. Spec §2.14: «`cover(record, date)` →
 * `{policy, remaining_hours, authorization_id}`», plus the `reason` the trace needs.
 *
 * `remaining` is `null` for an UNCAPPED authorisation and for every outcome with no
 * authorisation behind it. It is never a large sentinel number: `Number.MAX_SAFE_INTEGER`
 * as «unlimited» is a value that eventually gets subtracted from.
 */
export type OvertimeCoverage = OvertimePolicyResolution & {
  outcome: OtCoverageOutcome
  /** The authorisation that covered the hours, or the exhausted one; null when none matched. */
  authorization_id: string | null
  /** Ceiling minus `consumed_seconds` on that authorisation, in integer seconds. */
  remaining: { seconds: number } | null
  /** The part of `record.overtime` this call covers — less than asked when the ceiling ran out. */
  covered: { seconds: number }
  /** `record.overtime` minus `covered`; what becomes an `unauthorised_overtime` item. */
  uncovered: { seconds: number }
  trace_id?: string
}

/**
 * What phase 4 calls (spec §2.14). Implemented in the attendance module and exposed through
 * its `index.ts`; classification never reads `overtime_authorization` itself, or the
 * ordering rule below would exist in two places.
 *
 * `cover(record, date)` takes the date SEPARATELY from the record because they are not
 * always the same day: the midnight split attributes one record's hours to two calendar
 * dates, and it is the priced date that must fall inside the authorisation's
 * `from_date`–`to_date`. The gate, by contrast, is judged on `record.entry_date` — see
 * `OvertimePolicyResolution`.
 *
 * The search: authorisations with `status = 'authorised'`, whose period contains `date`,
 * whose `department_id` equals the record's — recognition is per department (third meeting
 * §1.2), so a person-scoped authorisation does NOT follow a man into his second contract in
 * another department — and whose scope contains the record per `OT_SCOPE_REF_TARGET`,
 * ordered by `OT_SCOPE_SPECIFICITY`, then `authorised_at`, then `id`.
 */
export interface OvertimeCoverageReader {
  resolvePolicy(record: CoverageSubject): Promise<OvertimePolicyResolution>
  cover(record: CoverageSubject, date: string): Promise<OvertimeCoverage>
}

/* ----------------------------------------------------------- legal-entity gate config */

/**
 * `legal_entity.ot_authorization_gate_from` (0303, PD-13).
 *
 * A configuration type and not a form: phase 3 ships NO endpoint that sets this date. The
 * write lands with phase 5's `PUT /payroll/settings`, and until then the value arrives by
 * migration or seed.
 *
 * THERE IS ONE LEGAL ENTITY, AND THE SEED SWITCHES ITS GATE ON. This block said «TAJWAL's is
 * NULL, the corpus legal entity's is 2026-08-01 so the parallel-run months evaluate with the
 * gate off», and that was wrong twice (PD-158). There is no «corpus legal entity» to hold a
 * second date: migration 0003 created the one `legal_entity` row and a second is
 * structurally impossible (`legal_entity_one_default`). And the seed UPDATEs TAJWAL'S OWN
 * row to `2026-08-01` (`loadAttendanceSettings()`, PD-125), which switches the gate ON for
 * August — the seeded month, every seeded punch and record, and the month T-1 opens on.
 * NULL is the pre-go-live DEFAULT, not the seeded state. A spec that assumes either value
 * instead of setting it is nondeterministic on file order — `setup.ts` preserves
 * `legal_entity` from truncation and therefore never restores a column — which is what
 * PD-148's set-run-restore helper exists for.
 *
 * `set_by`/`set_at` are read from the `audit_event`, not from columns 0303 declares: moving
 * this date is the moment 2,971 corpus hours stop being exempt, and «audited» has to mean
 * somebody's name is on it.
 */
export type OtAuthorizationGateConfig = {
  legal_entity_id: string
  /** `null` = the gate is off everywhere. The pre-go-live state, and the default. */
  ot_authorization_gate_from: string | null
  set_by: string | null
  set_at: string | null
}

/* --------------------------------------------------------- completeness reporting */

/**
 * A department whose `ot_authorization` rule resolves to `not_required`, as it appears on
 * the completeness report (spec §3: «`not_required` is listed as a reported choice»).
 *
 * IT IS A WARNING AND NOT AN ERROR, and it is REPORTED rather than hidden. `not_required` is
 * a legal configuration — the client asked for it in as many words, «أي واحد بطلع نص ساعة
 * زيادة بصير بده إضافة، بصير معقّدة» — so refusing to activate a rule set that contains one
 * would be the system arguing with its owner. But a control switched off in one department
 * and on in twelve is exactly the fact that disappears between one activation and the next
 * audit, so it appears on the report every time, with the hours it let through beside it.
 * `gate.md:111` (§3's manual item 8) checks this from the other end: A-17's outstanding list
 * is empty for a department set to `not_required` in A-10. (Phase-3 `gate.md` has no §8; the
 * earlier citation to one was wrong.)
 *
 * PD-145: this type is returned by `GET /api/overtime-authorizations/policy-report?period=`,
 * which was added to `spec.md` §4 in P3-T03a. It had no row there — the type was fully
 * declared and nothing produced it, which made `per-department-policy.spec.ts`'s
 * «`not_required` appears on the completeness report» unwritable as HTTP.
 */
export type OtPolicyNotRequiredFinding = {
  severity: 'warning'
  department_id: string
  department_name_ar: string
  /** `not_required` BY CONSTRUCTION, and narrowed to say so: this section of the report is
   *  the `not_required` departments, and a finding typed to admit `required` is a finding a
   *  future writer can put a compliant department into. Carried at all so the row reads
   *  without its heading. */
  mode: Extract<OtPolicyMode, 'not_required'>
  rule_id: string
  period: string
  contract_count: number
  /**
   * Overtime that priced WITHOUT cover in the period because of this choice, in integer
   * seconds. The number is the argument: «switched off» costs nothing to read, «switched off
   * and 214 hours went through it» is a decision somebody re-makes.
   */
  overtime_without_cover: { seconds: number }
  /** The A-10 deep link (third meeting §4.3): a finding you cannot navigate to is noise. */
  fix_link: string
}

/**
 * `GET /overtime-authorizations/policy-report?period=` — the query, added by the
 * orchestrator's pre-wave commit for sub-wave B rather than by the P3-T10 lane.
 *
 * IT DID NOT EXIST, AND IT IS THE ONE CONTRACT GAP THAT LANE HAD. PD-145 added the §4 row
 * and declared `otPolicyReport()` on the attendance barrel, but no request schema was
 * written for it — and `packages/contracts` is off limits to every lane in a fan-out,
 * because `@tajwal/contracts` resolves through `dist/` and three lanes rebuilding one
 * composite `tsc -b` output at once is the shared-build hazard phase 3 already paid for
 * twice. So it lands here.
 *
 * NO `page`, unlike its sibling `unauthorisedOvertimeQuerySchema`. The report is a
 * COMPLETENESS check over a rule set — the reader is asking «what did I leave switched
 * off», and an answer split across pages is an answer that can be read as complete while
 * being partial. `per-department-policy.spec.ts:513` pins `total_row_count === rows.length`
 * for that reason. INV-9's row count stays on the response because the count is the point.
 */
export const otPolicyReportQuerySchema = z.strictObject({
  period: periodString,
})
export type OtPolicyReportQuery = z.infer<typeof otPolicyReportQuerySchema>

/**
 * The `not_required` section of the completeness report (INV-9 like every other list — the
 * totals are computed over the FULL set server-side and carry their row count, because
 * «three departments» and «three departments out of thirteen» are different findings).
 */
export type OtPolicyReportResponse = {
  rows: readonly OtPolicyNotRequiredFinding[]
  total_row_count: number
  totals: {
    /** Departments resolving `not_required`, out of `department_count` evaluated. */
    not_required_count: number
    department_count: number
    overtime_without_cover: { seconds: number }
  }
}
