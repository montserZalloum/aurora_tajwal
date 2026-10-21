import { CONTRACT_OVERLAP_CODES } from '@tajwal/contracts'
import type {
  AmendContractAllowanceInput,
  AmendContractInput,
  AttendanceType,
  CloseContractInput,
  ContractAllowanceReadRow,
  ContractOverlapCode,
  CreateContractAllowanceInput,
  CreateContractInput,
  CreateIdentifierInput,
  CreatePersonInput,
  CorrectContractDeviceWorkCodeInput,
  EmploymentContractRow,
  EndContractAllowanceInput,
  VoidContractAllowanceInput,
  MergeCandidateRow,
  MergeCandidateStatus,
  MergeExecuteInput,
  MergeMatchSignal,
  MergeMoverPreview,
  MergePreviewInput,
  MergePreviewResult,
  PersonIdentifierRow,
  CreatedIdentifierRow,
  PersonListRow,
  PersonRow,
  PersonStatus,
  ResolveResult,
  SetPrimaryContractInput,
  UpdateIdentifierValidityInput,
  UpdatePersonInput,
} from '@tajwal/contracts'
import type { Tx } from '../../platform/db/tx.js'
import type { ScopeContext, ScopeKind } from '../iam/index.js'
import { PgIdentifierService } from './identifier.service.js'
import { PgPersonService } from './person.service.js'

/**
 * kernel/identity — persons, the four identifier chains, employment contracts,
 * resolution and merge (PRD §3.2.2 and §3.5, spec §1.2 and §2.1–§2.3, migration
 * `api/db/migrations/0103_identity.sql`).
 *
 * A person is not a row in a payroll sheet. He is one master job number with four
 * parallel identifier chains (case A1: حسام is 82308 internally, TB121 on the Attarat
 * device, BioTime 12 at Maintenance), as many concurrent contracts as the work needs
 * (A2, A3), and a history that survives being merged with his own duplicate (A5, A6).
 * 0103 closes each of those with a constraint; the shapes below exist so that no method
 * can be written which needs the constraint to be looser than it is.
 *
 * Four of them carry the phase:
 *
 *   **The search joins on ids and never on a name.** `PersonListQuery.q` matches a job
 *   number by PREFIX, a national id EXACTLY and a name by CONTAINS — and the name is a
 *   FILTER over rows already joined on ids, never a join key (INV-8). A5 is why: سامي
 *   العموش is two men with one identical name string, and a name-keyed join showed one of
 *   them while الدوام read the other man's hours. `q = 'سامي العموش'` returns BOTH, with
 *   `total_row_count = 2`.
 *
 *   **A duplicate is evidence, not a verdict.** `PersonService.create()` answers 409
 *   `DuplicateNationalId` carrying the id of the person already holding it, and merges
 *   nothing (0103's header, INV-8's spirit: a machine may present evidence and may not
 *   reach a verdict). The merge itself is `MergeService`, with a preview a human read.
 *
 *   **A rate change is a new row.** `ContractService` has `amend` and `close` and
 *   deliberately no `update`: A8's one undated memo was never split and a man was paid the
 *   wrong rate for a month, and A9's hand-written 20 against a contract rate of 40 is an
 *   `override` with a reason and an approver (kernel/audit), never an edit. The absence of
 *   the method is the refusal.
 *
 *   **Validity is evaluated on the entry date, not on `punched_at`.** See
 *   `IdentityResolver.resolve` — the reason is written out there, because it is the one
 *   place in this file where the obvious implementation is the wrong one.
 *
 * Money and rates are decimal STRINGS everywhere (INV-5); every payload type is imported
 * from '@tajwal/contracts' rather than restated, so the DDL, the schema and the service
 * cannot drift apart field by field.
 *
 * Signatures fixed here; bodies land in P1-T05 (persons, identifiers, scoped reads,
 * search), P1-T06 (employment contracts), P1-T07 (resolution and `ContractCohortSource`)
 * and P1-T08 (merge). Field onboarding and bulk mobilization are the same module's
 * `onboarding/` and `mobilization/` subtrees (P1-T10) and are declared there.
 */

/**
 * The service-layer list shape. It keeps the HTTP name `total_row_count` — unlike
 * `DryRunReport.rowCount` (PD-30) — because `AuditWriter.query()` already returns it under
 * that name, and because the promise the name makes is the one this layer has to keep: the
 * count spans the whole filtered set WITHIN the caller's scope and never the page
 * (CONVENTIONS §4, INV-9). `scoped-external-rep.spec.ts` asserts exactly that: a rep scoped
 * to CL-02 gets CL-02's count, not the estate's.
 */
export type ListResult<T> = { rows: T[]; total_row_count: number }

// ------------------------------------------------------------------ P1-T05

export type PersonListQuery = {
  /**
   * E-1's one search box (F3). Three matches, each of them on an id, plus the name as a
   * narrowing filter: job number by PREFIX (`823` finds 82308 — the F3 flow types digits
   * as it reads them off a sheet), national id EXACTLY (a partial national id is evidence
   * of nothing), name by CONTAINS. The JOIN is on ids; the name only narrows rows already
   * joined (INV-8, A5).
   */
  q?: string
  /**
   * The endpoint table's `?scope=` — a narrowing INSIDE the caller's granted scopes, never
   * a widening of them. `scoped()` still appends the mandatory predicate from the
   * `ScopeContext`, so a rep who names a client he was not granted gets no rows rather
   * than somebody else's.
   */
  scope?: { kind: ScopeKind; ref: string }
  /** A person is visible at a site when a contract is live today or overlaps the optional window. */
  site?: string
  /** A17 may narrow a person picker to one department. */
  department?: string
  /** Optional authorization-window overlap probe used by A17's historical picker. */
  contract_window_from?: string
  contract_window_to?: string
  attendance_type?: AttendanceType
  status?: PersonStatus
  /** Contract-level membership (`tag_membership(subject_kind = 'contract')`, PD-10). */
  tag?: string
  /**
   * Drafts are excluded by default (FR-EMP-8): a person field onboarding created and HR
   * has not approved is not yet a member of the workforce E-1 lists, and 0106's trigger
   * refuses him a contract until he is.
   */
  include_drafts?: boolean
  limit: number
  offset: number
}

/**
 * The `details` of the 409 `DuplicateNationalId`. It names the LIVE holder so E-1's form
 * can offer «هل هو نفس الشخص؟» with a link to his file and a route into E-5 — which is the
 * whole difference between refusing a duplicate and hiding one. P1-T05 adds the code
 * itself to `DOMAIN_ERROR_CODES`; the shape is fixed here so the form can bind it today.
 */
export type DuplicateNationalIdDetails = {
  national_id: string
  /** The person `person_national_id_live` already covers. Offered, never merged. */
  candidate_person_id: string
}

export interface PersonService {
  /**
   * E-1. A scoped list of people, returned without a read-audit write (PD-620).
   */
  list(query: PersonListQuery, ctx: ScopeContext): Promise<ListResult<PersonListRow>>
  /**
   * Unaudited for every reader (PD-620), and projected through `ctx.fieldVisibility` BEFORE the row
   * leaves the service: a national id a supervisor may not see never reaches the
   * serialiser, let alone the client (PD-26).
   */
  get(id: string, ctx: ScopeContext): Promise<PersonRow>
  /**
   * E-1's F3 lookup by master job number. FOLLOWS `person.merged_into_person_id` — however
   * many merges deep — and sets `merged: true` on the row it lands on, which is what puts
   * the «مدموج» badge on the survivor's file (FR-EMP-5, 0103). A merged job number is
   * never a 404: the number is on paper the client is still holding.
   */
  byJobNumber(jobNumber: string, ctx: ScopeContext): Promise<PersonRow>
  /**
   * 409 `DuplicateNationalId` with `DuplicateNationalIdDetails` when the national id is
   * live on somebody else — never an auto-merge and never a quiet second row.
   *
   * The master job number is assigned HERE for a direct HR creation (and by
   * `POST /onboarding/{id}/approve` for a promoted draft), never reused and never edited;
   * the matching `internal_reference` identifier is written in the SAME transaction, so
   * the four chains are uniform from the first row (§2.2).
   */
  create(input: CreatePersonInput, ctx: ScopeContext): Promise<PersonRow>
  /** `hire_date` may be CORRECTED but never cleared — A10's whole point (FR-MIG-2). */
  update(
    id: string,
    input: UpdatePersonInput,
    ctx: ScopeContext,
    audit?: { action?: 'update' | 'apply'; reasonCodeId?: string | null },
  ): Promise<PersonRow>
  /**
   * `status = 'archived'` with `archived_at`; the row stays (INV-10). Archiving is also
   * what frees a national id for the survivor, because `person_national_id_live` excludes
   * archived rows — which is why a merge archives rather than deletes. `reason` lands on
   * the audit event: an archived man is somebody who stopped appearing in every list.
   */
  archive(id: string, reason: string, ctx: ScopeContext): Promise<PersonRow>
}

export interface IdentifierService {
  /** One row per chain per PERIOD — never one per person (A1, E-4). */
  listFor(personId: string, ctx: ScopeContext): Promise<PersonIdentifierRow[]>
  listForPage(
    personId: string,
    ctx: ScopeContext,
    page: { page: number; limit: number; offset: number },
  ): Promise<{
    rows: PersonIdentifierRow[]
    total_row_count: number
    totals: { live_count: number }
  }>
  /**
   * 409 from `person_identifier_one_live_owner` on a live duplicate within the same
   * `(kind, value, scope, period)` — and only that far. The same badge digits on a
   * DIFFERENT device may belong to somebody else, which is how the client's hardware
   * works and not a constraint gap (A1).
   */
  create(
    personId: string,
    input: CreateIdentifierInput,
    ctx: ScopeContext,
    requestId?: string,
  ): Promise<CreatedIdentifierRow>
  /**
   * VALIDITY ONLY. A badge's kind, value or scope are never edited: changing them in place
   * would rewrite history for every punch already resolved through this row. Reassigning a
   * badge is closing this row and opening a new one — which is precisely what lets the
   * previous holder's 07-31 → 08-01 night shift keep resolving to him.
   */
  updateValidity(
    id: string,
    input: UpdateIdentifierValidityInput,
    ctx: ScopeContext,
  ): Promise<PersonIdentifierRow>
}

// ------------------------------------------------------------------ P1-T06

/**
 * Overlaps that are LEGAL and therefore reported rather than refused. A same
 * (site, department, title) overlap is not in this set: that one is a data-entry error and
 * comes back as a 409 from `employment_contract_no_same_post_overlap`, never as a warning.
 *
 * The member list is `CONTRACT_OVERLAP_CODES` and not a second copy of it: the write's
 * `warnings[]` and the read's `overlaps[]` (`EmploymentContractRow`) report the SAME
 * overlap, one at the moment of the save and one for as long as the rows live, and two
 * hand-kept copies of one vocabulary drift on the day a third kind is added.
 */
export const CONTRACT_WARNING_CODES = CONTRACT_OVERLAP_CODES
export type ContractWarningCode = ContractOverlapCode

/**
 * E-3's amber `Callout`. It names the OTHER contract rather than saying "an overlap
 * exists", because the reviewer's question is always «مع أي عقد؟» — عتويل holds two at one
 * site with different titles (A2) and زيد a شهري and a يوميات at two sites on the same day
 * (A3), and both are the normal case (FR-EMP-2).
 */
export type ContractWarning = {
  code: ContractWarningCode
  contract_id: string
  site_id: string
  message_ar: string
}

/** A contract write and what it wants a human to look at. Warnings never block a save. */
export type ContractWriteResult = {
  contract: EmploymentContractRow
  warnings: readonly ContractWarning[]
}

/** Case A8's ordinary close-plus-successor result. */
export type ContractAmendResult = {
  closed: EmploymentContractRow
  successor: EmploymentContractRow
  warnings: readonly ContractWarning[]
}

/** N-6's explicit first-day correction result: the original row remains the same row. */
export type ContractRateCorrectionResult = {
  kind: 'correction'
  before: EmploymentContractRow
  corrected: EmploymentContractRow
  warnings: readonly ContractWarning[]
}

export type ContractDeviceWorkCodeReprocessOutcome = {
  candidates: number
  attributed: number
  attributed_by_step: Partial<Record<'work_code' | 'roster_window' | 'sole_active_contract', number>>
  protected: number
  pending: number
}

export type ContractDeviceWorkCodeCorrectionResult = {
  kind: 'device_work_code_correction'
  before: EmploymentContractRow
  corrected: EmploymentContractRow
  reprocessing: ContractDeviceWorkCodeReprocessOutcome
}

export type ContractDeviceWorkCodeHistoryEntry = {
  audit_id: string
  previous_code: string | null
  new_code: string | null
  actor_id: string | null
  actor_display_name: string | null
  corrected_at: string
  reason: string
}

/**
 * An allowance amendment is the SAME close-plus-successor shape as a contract amendment
 * (A8, DD-9): the closed window's `valid_to` and the successor's `valid_from` are one
 * value, so the two share zero days and a changed amount is a new window, never an edit
 * (AD-2). Returning both lets E-3 render the allowance timeline without a second read.
 */
export type ContractAllowanceAmendResult = {
  closed: ContractAllowanceReadRow
  successor: ContractAllowanceReadRow
}

export type ContractListQuery = {
  person_id?: string
  site_id?: string
  department_id?: string
  work_package_id?: string
  /** Live on this date, `[effective_from, effective_to)`. Defaults to today. */
  as_of?: string
  limit: number
  offset: number
}

/**
 * There is deliberately NO general `update()`. A title, grade or ordinary rate change is
 * `amend` — dated, close plus successor — with N-6's narrow audited correction from the
 * row's original first day while its period is open. A one-off deviation from the
 * contract's rate is an `override` in kernel/audit, with a computed value, an applied value,
 * a reason code and an approver (A9: نورالدين's 40/day paid at 20).
 */
export interface ContractService {
  /**
   * `GET /persons/{id}/contracts?as_of=`. Every contract live on the date, with its site,
   * department, title, grade, attendance type, rates, OT eligibility and contract tags
   * joined from `tag_membership` at query time. `asOf` defaults to today.
   *
   * These two read paths, and only these two, also carry `overlaps[]` — the OTHER stored
   * contracts of the same man whose period intersects the row's. It is computed from the
   * rows on disk, so E-3's «عقد متداخل» badge is the same the day after the save as it was
   * during it; `warnings[]` on the write is the same fact with a one-response lifetime.
   */
  forPerson(
    personId: string,
    asOf: string | undefined,
    ctx: ScopeContext,
  ): Promise<EmploymentContractRow[]>
  forPersonPage(
    personId: string,
    asOf: string | undefined,
    ctx: ScopeContext,
    page: { page: number; limit: number; offset: number },
  ): Promise<{
    rows: EmploymentContractRow[]
    total_row_count: number
    totals: { active_count: number }
  }>
  /** The same rows read from the org side — a site's or a department's live headcount (A3). */
  list(query: ContractListQuery, ctx: ScopeContext): Promise<ListResult<EmploymentContractRow>>
  /**
   * Many concurrent contracts per person is the NORMAL case (FR-EMP-2). Only a same
   * (site, department, title) overlap is refused, and by the EXCLUDE constraint rather
   * than by a service check, so a path that forgets to look still cannot insert it; the
   * 409 carries the overlapping row's id. 0106's trigger refuses a `draft` person outright.
   */
  create(
    personId: string,
    input: CreateContractInput,
    ctx: ScopeContext,
  ): Promise<ContractWriteResult>
  /**
   * Ordinary amendment: close + successor in ONE transaction (FR-EMP-6, A8).
   */
  amend(
    contractId: string,
    input: Omit<AmendContractInput, 'correction_from_start'>,
    ctx: ScopeContext,
  ): Promise<ContractAmendResult>
  /** N-6's explicit, audited pay-rate-only correction from the row's original first day. */
  correctRateFromStart(
    contractId: string,
    input: AmendContractInput & { correction_from_start: true },
    ctx: ScopeContext,
  ): Promise<ContractRateCorrectionResult>
  /** An audited administrative update to the device work code on the same contract row. */
  correctDeviceWorkCode(
    contractId: string,
    input: CorrectContractDeviceWorkCodeInput,
    ctx: ScopeContext,
  ): Promise<ContractDeviceWorkCodeCorrectionResult>
  /** The readable subset of the append-only audit trail for device-code corrections. */
  deviceWorkCodeHistory(
    contractId: string,
    ctx: ScopeContext,
  ): Promise<ContractDeviceWorkCodeHistoryEntry[]>
  /**
   * `effective_to` is the first day the contract is NOT live, the same half-open `[from,
   * to)` as everywhere. The reason is a `reason_code` row and not free text, so offboarding
   * reasons stay countable.
   */
  close(
    contractId: string,
    input: CloseContractInput,
    ctx: ScopeContext,
  ): Promise<EmploymentContractRow>
  /**
   * Moves `is_primary` and the `person.primary_contract_id` mirror together, under
   * `employment_contract_one_primary`. Audited (§2.2): phase 5's `ss_allocation` falls back
   * on this choice when the primary is inactive in a month, so "who moved it" is a
   * question that gets asked about money later.
   */
  setPrimary(
    contractId: string,
    input: SetPrimaryContractInput,
    ctx: ScopeContext,
  ): Promise<EmploymentContractRow>

  /**
   * E2E-R02-003 — the recurring allowances a contract carries (0513/0736). Every window,
   * ended ones included, so E-3 can show the allowance timeline as it shows the contract
   * timeline. This pay-data read remains scoped and unaudited (PD-620).
   */
  listAllowances(contractId: string, ctx: ScopeContext): Promise<ContractAllowanceReadRow[]>
  /**
   * Adds one recurring allowance: the operator's `scope` (the §2.8 formula — general /
   * personal / purpose), amount, effective window and note. `reason` is REQUIRED and
   * audited (§7). An overlapping window of the SAME scope on the same contract is a 409
   * (0736's `contract_allowance_scope_no_overlap`); a change effective inside a closed
   * month is refused `PeriodClosed`, exactly like a contract amendment (E2E-013/PD-565).
   */
  createAllowance(
    contractId: string,
    input: CreateContractAllowanceInput,
    ctx: ScopeContext,
  ): Promise<ContractAllowanceReadRow>
  /**
   * Close plus successor on ONE transaction, the contract amendment's own shape (A8,
   * DD-9): a changed amount is a new window, never an edit (AD-2).
   */
  amendAllowance(
    contractId: string,
    allowanceId: string,
    input: AmendContractAllowanceInput,
    ctx: ScopeContext,
  ): Promise<ContractAllowanceAmendResult>
  /**
   * Ends a window at `effective_to` — the first day it is NOT live, `[from, to)` (PD-39).
   */
  endAllowance(
    contractId: string,
    allowanceId: string,
    input: EndContractAllowanceInput,
    ctx: ScopeContext,
  ): Promise<ContractAllowanceReadRow>
  /** Voids a mis-keyed row with a mandatory reason while its affected payroll is still open. */
  voidAllowance(
    contractId: string,
    allowanceId: string,
    input: VoidContractAllowanceInput,
    ctx: ScopeContext,
  ): Promise<ContractAllowanceReadRow>
}

// ------------------------------------------------------------------ P1-T07

/**
 * BR-5's provisional entry date, as a callback the CALLER supplies: given the punch, the
 * business date (Asia/Amman, `yyyy-MM-dd`) of the pending in-punch of the same shift, or
 * `undefined` when no in-punch is pending — in which case the punch's own local date is the
 * entry date.
 *
 * A callback rather than a query because the pairing state is phase 3's (it does not exist
 * yet, and when it does it belongs to the importer, not here); `POST /identity/resolve`
 * hands over the body's `pending_in_entry_date`, and this phase's tests supply it directly.
 * The resolver's own signature does not change when phase 3 lands.
 */
export type PendingInPunchLookup = (punch: {
  device_serial: string
  raw_badge: string
  punched_at: string
}) => Promise<string | undefined>

export type ResolverDeps = { pendingInPunch: PendingInPunchLookup }

export interface IdentityResolver {
  /**
   * PRD §3.5 / spec §2.1, behaviour verbatim. Candidates are `person_identifier` rows of
   * kind `client_badge` or `biotime_id` whose `value` is the raw badge and whose scope
   * matches the device or the site; exactly one resolves (following
   * `person.merged_into_person_id`, so a merged man's old badge still resolves — to the
   * survivor), none quarantines as `unknown_badge`, and two or more quarantine as
   * `ambiguous_badge` naming EVERY candidate. Neither quarantine ever creates a person
   * (§7-13), and neither reads a name or a client-department string (INV-8): a department
   * string is evidence into a queue, never a status.
   *
   * `site_id` is a parameter because a BioTime export carries no site identity at all —
   * only the device serial. Until phase 3 creates `device`, the caller passes the site it
   * registered the device under; the signature is the same afterwards (§2.1's PLAN note).
   *
   * **Validity is evaluated on the ENTRY DATE, not on `punched_at`.** Two real punches say
   * why: the 06:00 out-punch of a night shift whose badge validity expires at that midnight
   * must still resolve, because the man entered the day before and one shift cannot have
   * two owners; and a badge reassigned on the 1st must NOT capture the previous holder's
   * 07-31 → 08-01 shift, because the shift belongs to the day it started. Evaluating on
   * `punched_at` gets both of those wrong, and both look like ordinary rows afterwards.
   */
  resolve(
    deviceSerial: string,
    siteId: string,
    rawBadge: string,
    punchedAt: string,
  ): Promise<ResolveResult>
}

// ------------------------------------------------------------------ P1-T08

/**
 * §2.3's weights, as decimal STRINGS: `score` is `NUMERIC(5, 2)` at rest and a string on the
 * wire, and a float that has already lost precision cannot be recovered. The score is the
 * sum of the weights of `matched_on` and of NOTHING else — a name may be computed and shown
 * beside the pair for a human to look at, and may never enter `matched_on` or the score
 * (INV-8, A5; `merge_candidate_matched_on_is_evidence` refuses it at the schema).
 */
export const MERGE_SIGNAL_WEIGHTS: Readonly<Record<MergeMatchSignal, string>> = {
  national_id: '0.60',
  passport_no: '0.50',
  identifier_value: '0.40',
  birth_date_phone: '0.30',
}

/** At or above ⇒ `pending` (a human is asked); below ⇒ `weak` (it waits in the list). */
export const MERGE_CANDIDATE_THRESHOLD = '0.70'

export type MergeCandidateQuery = {
  status?: MergeCandidateStatus
  limit: number
  offset: number
}

/**
 * What a scan did, not merely what it found. `scanned` is reported so an empty result reads
 * as «لا يوجد تطابق» rather than as a job that never ran — A6's 456 rows against 452 real
 * men is the case where the difference matters.
 */
export type MergeScanReport = {
  scanned: number
  created: number
  updated: number
  rows: readonly MergeCandidateRow[]
}

/**
 * One mover's half of the preview: `MergeMoverPreview`'s `{entity, count, sample}` plus the
 * rows that cannot simply be repointed. Two live identifiers with the same
 * `(kind, value, scope)` are the standing example: the merged man's is CLOSED at the merge
 * date, never dropped, because a dropped identifier is a punch that stops resolving.
 */
export type MoverPreview = MergeMoverPreview & {
  conflicts: readonly { reason: string; sample: readonly string[] }[]
}

/**
 * One table's worth of "history moves, nothing is lost" (FR-EMP-5). A phase that adds a
 * table with a `person_id` column registers one of these; `gates/p1/movers-registered.spec.ts`
 * diffs the registry against `information_schema.columns` and fails that phase's OWN gate
 * when it forgets — months before a merge quietly leaves rows pointing at an archived man.
 */
export interface Mover {
  /** The name E-5 shows and the key under which `person_merge.moved` records the count. */
  readonly entity: string
  /**
   * Declared as DATA rather than hidden inside `move()`, because the gate reads it: the
   * registry is the list of covered tables, and a second hand-written list could only ever
   * drift from it.
   */
  readonly table: string
  /**
   * The columns carrying a person key on this table — usually just `person_id`, but
   * `mobilization_row` carries `candidate_person_id` as well and both must move together:
   * a batch row still pointing at a man who has been merged away is the duplicate the
   * system was already told about and is still showing, which is precisely what A6 found
   * by hand months later.
   *
   * PLURAL, and that is the correction (P1-FIX-10). It was one column, which made
   * `covered()` structurally incapable of holding both of `mobilization_row`'s — so
   * `movers-registered.spec.ts` asked for a second column it could never be given while
   * asking, in the same file, for one mover per table. Two of its own assertions could not
   * both pass. A mover moves a TABLE; how many of that table's columns point at a person
   * is a fact about the schema, not about the registry.
   */
  readonly personColumns: readonly string[]
  /** What WOULD move: a count, a sample of ids so a reviewer sees rows, and the conflicts. */
  preview(mergedPersonId: string, survivorPersonId: string): Promise<MoverPreview>
  /**
   * Moves the rows and returns how many. The `Tx` is a parameter rather than something
   * fetched from the ambient transaction, so a mover cannot be run outside the merge's one
   * transaction; the same transaction writes `person_merge.moved`, which is why the record
   * cannot disagree with the result (0103).
   */
  move(mergedPersonId: string, survivorPersonId: string, tx: Tx, ctx?: ScopeContext): Promise<number>
}

/**
 * How a phase registers a mover: its own module calls `moverRegistry().register(...)` at
 * import time, and `api/src/kernel/identity/merge/movers.ts` imports that module — one
 * import site, so "is it registered?" is answered by reading one file. Phase 1 registers
 * identifiers, contracts, tag memberships, documents, disbursement profiles, onboarding
 * drafts and `user_account.person_id`; later phases add attendance, classification,
 * payslips, advances and leave.
 */
export interface MoverRegistry {
  /**
   * Refuses a second mover for the same table: two movers over one table would move the
   * rows twice and record two different counts for the same move.
   */
  register(mover: Mover): void
  all(): readonly Mover[]
  /** The `(table, column)` pairs claimed, for the gate's diff against the catalog. */
  covered(): readonly { table: string; column: string }[]
}

/** The `person_merge` row a merge leaves, with both files as they now stand. */
export type MergeResult = {
  id: string
  survivor: PersonRow
  /** Now `status = 'archived'` with `merged_into_person_id` pointing at the survivor. */
  merged: PersonRow
  /** Per mover entity, how many rows moved — the JSONB written in the same transaction. */
  moved: Readonly<Record<string, number>>
}

export interface MergeService {
  candidates(query: MergeCandidateQuery, ctx: ScopeContext): Promise<ListResult<MergeCandidateRow>>
  /** Rescores the live population and upserts one candidate per unordered pair. */
  scan(ctx: ScopeContext): Promise<MergeScanReport>
  /**
   * Mandatory before an execute, and the reason E-5 exists: per registered `Mover`, what
   * would move, with counts and a sample, plus the conflicts. Its `preview_hash` is what
   * `execute` carries back.
   */
  preview(input: MergePreviewInput, ctx: ScopeContext): Promise<MergePreviewResult>
  /**
   * ONE transaction: every `Mover.move()`, the merged row's `status = 'archived'` and
   * `merged_into_person_id`, the `person_merge` row with `moved`, and
   * `audit_event(action = merge)`. `input.reason_code_id` is mandatory (§5.8;
   * `person_merge.reason_code_id` is NOT NULL), and `input.preview_hash` is required: an
   * execute without one is a 409, and one whose hash no longer matches the recomputed
   * preview is a 409 too. Nobody merges two files having seen a picture of a third.
   */
  execute(input: MergeExecuteInput, ctx: ScopeContext): Promise<MergeResult>
  /** `status = 'dismissed'` with the reviewer and the reason. The row is kept (INV-10). */
  dismiss(candidateId: string, reason: string, ctx: ScopeContext): Promise<MergeCandidateRow>
}

// ------------------------------------------------------------------ factories
//
// The gate specs call these today and get a throw naming the task that owes them a body —
// which is what makes a red test say "P1-T06 has not run" rather than "module not found".
// Each implementer replaces its own factory's body with a delegation to the files its task
// owns (P1-T05: `person.*`, `identifier.*`, `search.ts`; P1-T06: `contract.*`; P1-T07:
// `resolve.ts`, `cohort-source.ts`; P1-T08: `merge/*`), so four lanes running at once never
// edit each other's code.

export function createPersonService(): PersonService {
  return new PgPersonService()
}

export function createIdentifierService(): IdentifierService {
  return new PgIdentifierService()
}

// P1-T06, P1-T07 and P1-T08 keep their factories in per-lane `*.factories.ts` files —
// the precedent `kernel/org/org.factories.ts` set — so three lanes landing in one working
// tree never edit one block. This file changes by exactly one re-export line per lane.

export { createContractService } from './contract.factories.js'
export { contractChangeHooks } from './contract-change-hooks.js'
export type { ContractChangeEvent } from './contract-change-hooks.js'
export { deviceWorkCodeCorrectionHooks } from './device-work-code-correction-hooks.js'
export type {
  DeviceWorkCodeCorrectionEvent,
  DeviceWorkCodeCorrectionHookResult,
} from './device-work-code-correction-hooks.js'
export { contractDaysMovedHooks } from './contract-days-moved-hooks.js'
export type { ContractDaysMovedEvent } from './contract-days-moved-hooks.js'
export { createContractCohortSource, createIdentityResolver } from './resolve.factories.js'
export { createMergeService, moverRegistry } from './merge.factories.js'

export { contractScopeClause, personInScopeClause, personScopeColumns } from './person.repository.js'
export type { PersonVisibility } from './person.repository.js'

// The runtime targeting subject (attendance-policy review, 24 Sep 2026): every resolution
// about a contract or a record on a date builds its subject here, from the same derivation
// the completeness check's cohort source uses.
export { contractSubject, contractSubjects, recordSubject, recordSubjects } from './rule-subject.js'
export type { ContractSubjectKey, SubjectPlacement } from './rule-subject.js'

// The E-7 onboarding-submitted hook point, re-exported from the module's own
// `onboarding/` barrel so the workflow module's subscription reaches it through
// this one import — the same public surface `deviceAlertHooks` has on
// `operations/attendance/index.ts` (workflow → identity, CONVENTIONS §1).
export { onboardingSubmittedHooks } from './onboarding/onboarding-hooks.js'
export { badgeMappedHooks } from './onboarding/badge-mapped-hooks.js'
export { readFinancialAccount, registerFinancialAccountReader } from './financial-account-reader.js'
export type { FinancialAccountReader, FinancialAccountReadState } from './financial-account-reader.js'
export type { BadgeMappedEvent } from './onboarding/badge-mapped-hooks.js'
export type { OnboardingSubmittedEvent } from './onboarding/onboarding-hooks.js'
