import type {
  AllowanceTypeRow,
  ArchiveLookupInput,
  BankRow,
  ContractTypeRow,
  ExchangeHouseRow,
  CreateAllowanceTypeInput,
  CreateBankInput,
  CreateContractTypeInput,
  CreateExchangeHouseInput,
  CreateGradeInput,
  CreateJobTitleGradeRateInput,
  CreateJobTitleInput,
  CreateNationalityInput,
  CreateNonLaborKindInput,
  CreateSettlementCategoryInput,
  GradeRow,
  JobTitleGradeRateRow,
  JobTitleRow,
  LookupListTotals,
  LookupKind,
  NationalityRow,
  NonLaborKindRow,
  CreateReasonListItemInput,
  ReasonListItemRow,
  UpdateReasonListItemInput,
  SettlementCategoryRow,
  UpdateAllowanceTypeInput,
  UpdateBankInput,
  UpdateContractTypeInput,
  UpdateExchangeHouseInput,
  UpdateGradeInput,
  UpdateJobTitleInput,
  UpdateNationalityInput,
  UpdateNonLaborKindInput,
  UpdateSettlementCategoryInput,
} from '@tajwal/contracts'
import type { WriteContext } from '../../platform/db/repository.js'
import type { PageWindow } from '../../platform/http/pagination.js'

/**
 * kernel/lookups — the seven A-6 lookups, the job titles and grades under them, and the
 * effective-dated DEFAULT rates a new contract form is prefilled from (`FR-EMP-6`;
 * phase-1 spec §1.4 and §4; migration `0102_lookups_and_price_lists.sql`).
 *
 * Signatures fixed in P1-T02 so the gate specs can import the module today; the bodies
 * land in P1-T04.
 *
 * **One service over seven tables, not seven services.** They differ by three or four
 * columns and share every rule that matters, so `LookupService` is generic in
 * `K extends LookupKind` and the per-kind types are three maps below. Contracts already
 * indexes the payload SCHEMAS by the same key (`LOOKUP_CREATE_SCHEMAS` and its two
 * siblings) so one controller can validate all of them; those maps are `ZodTypeAny`-valued
 * and therefore carry no per-kind TYPE, which is the half that is missing here. An
 * eighth lookup is then a row in a const plus a line in each map — never a new file, and
 * never seven near-identical interfaces that drift one method at a time. `exchange-houses`
 * (0611) is the proof: a table, three schemas, three lines here, and no new service.
 *
 * Two invariants shape the rest:
 *
 *   **INV-10 — nothing is hard-deleted.** `archive()` sets `archived_at` and KEEPS the
 *   row, so every historical reference still resolves; what it blocks is a NEW reference,
 *   and that refusal is `assertReferenceable()`, called by whoever writes the foreign key
 *   (`person.nationality_id`, `employment_contract.contract_type_id`,
 *   `person_disbursement_profile.bank_id`). The same registry feeds the `usage_count` the
 *   list carries — one place, so the count on the archive dialog and the rule that
 *   refuses the next reference can never disagree about what a use is. An archive that
 *   blocks nothing is the whole failure mode.
 *
 *   **INV-5 — money crosses the wire as a decimal string.** `default_pay_rate` and
 *   `default_billing_rate` are strings on every row here; `Money.of()` is the only thing
 *   that reads one, and nothing in this module does arithmetic.
 *
 * `bank` is the reason the family exists at all (requirements §7-7, PRD §3.2.6): a
 * lookup, never free text, with a validated `swift`, because a bank name typed twice two
 * different ways is a payment file that bounces on a spelling. `exchange_house` joined it
 * in 0611 on the same argument against a larger number (I1: 346 of 456 shutdown rows;
 * I6: 141,220 JOD with no coordinates at all).
 *
 * Writes take a `WriteContext` for the same reason kernel/org's do: `Repository.
 * writeAudited` needs the actor, role, realm and request id to put the `audit_event` in
 * the same transaction (platform/db/repository.ts).
 */

// ------------------------------------------------------------ the six lookups

export type LookupListQuery = {
  /**
   * Archived rows are EXCLUDED by default and included when this is set.
   *
   * The two readings were left contradictory in the first draft of this file, and a
   * gate spec declined to legislate it, correctly. Settled here: the default list is the
   * set of values a form may still OFFER, and an archived row is by definition one it may
   * not — a screen that keeps offering a bank nobody may be paid through is the screen
   * that created the problem archiving exists to solve. The row itself is never gone
   * (INV-10); it stays reachable with `includeArchived`, carries its `archived_at` and its
   * usage count, and every EXISTING reference to it still resolves.
   */
  includeArchived?: boolean
  /** Matches code and names. A filter, never a join key (INV-8). */
  q?: string
}

/**
 * Segment → the row `GET /lookups/{kind}` returns, every one of them carrying
 * `archived_at` and `usage_count` through `lookupRowMetaSchema`.
 *
 * Written out rather than derived: `LOOKUP_ROW_SCHEMAS` is `Record<LookupKind,
 * ZodTypeAny>`, which is enough to VALIDATE all six from one controller and not enough
 * to TYPE one service across all six. Because the service indexes these maps by
 * `K extends LookupKind`, a seventh kind added to `LOOKUP_KINDS` without a row here
 * fails to compile — which is the point of writing them out by hand.
 */
export type LookupRowByKind = {
  nationalities: NationalityRow
  'contract-types': ContractTypeRow
  banks: BankRow
  'exchange-houses': ExchangeHouseRow
  'allowance-types': AllowanceTypeRow
  'settlement-categories': SettlementCategoryRow
  'non-labor-kinds': NonLaborKindRow
  'ss-reasons': ReasonListItemRow
  'advance-reasons': ReasonListItemRow
  'rules-reasons': ReasonListItemRow
  'leave-correction-reasons': ReasonListItemRow
}

/** The `POST` body per kind. */
export type LookupCreateByKind = {
  nationalities: CreateNationalityInput
  'contract-types': CreateContractTypeInput
  banks: CreateBankInput
  'exchange-houses': CreateExchangeHouseInput
  'allowance-types': CreateAllowanceTypeInput
  'settlement-categories': CreateSettlementCategoryInput
  'non-labor-kinds': CreateNonLaborKindInput
  'ss-reasons': CreateReasonListItemInput
  'advance-reasons': CreateReasonListItemInput
  'rules-reasons': CreateReasonListItemInput
  'leave-correction-reasons': CreateReasonListItemInput
}

/**
 * The `PUT` body per kind. `code` is absent from all six on purpose: it is the stable
 * handle the seeds, the customer's own sheets and every export join on, and a code that
 * changes under a historical reference is worse than a name spelled wrong. A bad code is
 * fixed by archiving the row and creating its replacement.
 */
export type LookupUpdateByKind = {
  nationalities: UpdateNationalityInput
  'contract-types': UpdateContractTypeInput
  banks: UpdateBankInput
  'exchange-houses': UpdateExchangeHouseInput
  'allowance-types': UpdateAllowanceTypeInput
  'settlement-categories': UpdateSettlementCategoryInput
  'non-labor-kinds': UpdateNonLaborKindInput
  'ss-reasons': UpdateReasonListItemInput
  'advance-reasons': UpdateReasonListItemInput
  'rules-reasons': UpdateReasonListItemInput
  'leave-correction-reasons': UpdateReasonListItemInput
}

/**
 * One column that points at one lookup. 0102 creates the six tables; the columns that
 * reference them live in 0103 and 0104 — and, for three of the six, in phases 5 and 7:
 * `allowance_type`, `settlement_category` and `non_labor_kind` have no referencing table
 * in this phase at all, and their honest usage count is zero until they get one. An
 * empty list for a kind is therefore a fact about the schedule, not a missing entry.
 */
export type LookupReference = {
  kind: LookupKind
  /** The referencing table, which is also its audit `entity_type`. */
  table: string
  /** The foreign-key column into the lookup, e.g. `nationality_id`. */
  column: string
  /**
   * The predicate that makes a reference LIVE, or `null` when every row counts. An
   * archived person does not hold a nationality in use, and an archive dialog that
   * reports rows nobody can reach teaches the operator to ignore the number.
   */
  liveWhere: string | null
}

export interface LookupReferenceRegistry {
  all(): readonly LookupReference[]
  forKind(kind: LookupKind): readonly LookupReference[]
}

export interface LookupService {
  /** Rows carry `usage_count` (spec §4) — the archive decision is taken on this list. */
  list<K extends LookupKind>(kind: K, query?: LookupListQuery): Promise<LookupRowByKind[K][]>
  listPage<K extends LookupKind>(
    kind: K,
    query: LookupListQuery,
    page: PageWindow,
  ): Promise<{
    rows: LookupRowByKind[K][]
    total_row_count: number
    totals: LookupListTotals
  }>
  get<K extends LookupKind>(kind: K, id: string): Promise<LookupRowByKind[K]>
  create<K extends LookupKind>(
    kind: K,
    input: LookupCreateByKind[K],
    ctx: WriteContext,
  ): Promise<LookupRowByKind[K]>
  update<K extends LookupKind>(
    kind: K,
    id: string,
    input: LookupUpdateByKind[K],
    ctx: WriteContext,
  ): Promise<LookupRowByKind[K]>
  /**
   * `POST /lookups/{kind}/{id}/archive` — the only way a row leaves a dropdown. Sets
   * `archived_at`, returns the row, deletes nothing. The reason is optional (§5.8 does
   * not list a lookup archive among the sensitive actions) but recorded when given: "who
   * retired «موسمي» and why" is asked six months later, not six minutes later.
   */
  archive<K extends LookupKind>(
    kind: K,
    id: string,
    input: ArchiveLookupInput,
    ctx: WriteContext,
  ): Promise<LookupRowByKind[K]>
  /**
   * `POST /lookups/{kind}/{id}/unarchive` — the way back. INV-10 kept the row, so
   * clearing `archived_at` is the whole of it; audited as `activate`, the verb the
   * account lifecycle already uses for the same reversal.
   */
  unarchive<K extends LookupKind>(
    kind: K,
    id: string,
    input: ArchiveLookupInput,
    ctx: WriteContext,
  ): Promise<LookupRowByKind[K]>
  /**
   * The other half of archiving: refuses a NEW reference to an archived row, with the
   * offending ids in the error details. Every service that writes a foreign key into a
   * lookup calls it — kernel/identity for `nationality_id` and `contract_type_id`,
   * person-adjacent writes for `bank_id` — so "archive blocks new references"
   * (`lookups.spec.ts`) is enforced in one place rather than remembered in five.
   *
   * For the two reason-list kinds (PD-571) it also refuses an id that is not a
   * `reason_code` of THAT kind's domain: the FK into `reason_code` accepts any domain, so
   * without this an OT or payroll code would be a valid SS acknowledgement.
   */
  assertReferenceable(kind: LookupKind, ids: readonly string[]): Promise<void>
}

// ------------------------------------------------------- job titles and grades

export type JobTitleListQuery = {
  includeArchived?: boolean
  /** A-5 filters the list down to the titles a client is billed for (`FR-BIL-1`). */
  billingOnly?: boolean
  q?: string
}

/**
 * Titles and grades in one service because a grade has no meaning without its title:
 * grades are per title, never global — an LP welder at 40/day and an HP welder at 80/day
 * are one title at two grades, and the same letter means different things under two
 * titles. The title always comes from the path (`POST /job-titles/{id}/grades`), which
 * is why it is a parameter here and not a field in the payload.
 *
 * `JobTitleRow.headcount` and `GradeRow.headcount` are computed from LIVE contracts, not
 * from every contract ever written, so a title that carried thirty men last winter and
 * none today reads zero and can be archived without an argument.
 */
export interface JobTitleService {
  listPage(query: JobTitleListQuery, page: PageWindow): Promise<{
    rows: JobTitleRow[]
    total_row_count: number
    totals: Record<string, never>
  }>
  get(id: string): Promise<JobTitleRow>
  create(input: CreateJobTitleInput, ctx: WriteContext): Promise<JobTitleRow>
  update(id: string, input: UpdateJobTitleInput, ctx: WriteContext): Promise<JobTitleRow>
  /** Archive, not delete (INV-10) — «تدريب التعبئة» is a job title and stays one (A7). */
  archive(id: string, input: ArchiveLookupInput, ctx: WriteContext): Promise<JobTitleRow>
  /** The way back: clears `archived_at`, audited as `activate`. Same input shape as `archive`. */
  unarchive(id: string, input: ArchiveLookupInput, ctx: WriteContext): Promise<JobTitleRow>
  grades(jobTitleId: string, query?: LookupListQuery): Promise<GradeRow[]>
  gradesPage(jobTitleId: string, query: LookupListQuery, page: PageWindow): Promise<{
    rows: GradeRow[]
    total_row_count: number
    totals: Record<string, never>
  }>
  createGrade(jobTitleId: string, input: CreateGradeInput, ctx: WriteContext): Promise<GradeRow>
  updateGrade(gradeId: string, input: UpdateGradeInput, ctx: WriteContext): Promise<GradeRow>
  /**
   * The title is a parameter for the same reason it is on `createGrade`: the route is
   * `/job-titles/{id}/grades/{gradeId}/archive`, and a grade id that lives under some
   * OTHER title is a not-found, not a write to a row the path never named.
   */
  archiveGrade(jobTitleId: string, gradeId: string, input: ArchiveLookupInput, ctx: WriteContext): Promise<GradeRow>
  unarchiveGrade(jobTitleId: string, gradeId: string, input: ArchiveLookupInput, ctx: WriteContext): Promise<GradeRow>
}

// --------------------------------------------- job title × grade default rates

export type DefaultRateListQuery = {
  jobTitleId: string
  /** `?as_of=`. Absent means today in Asia/Amman, computed in platform/time.ts. */
  asOf?: string
}

/**
 * A new rate CLOSES the row that was open on its `valid_from` and opens a successor from
 * it — 0102's exclusion constraint on (job_title_id, grade_id, daterange) refuses
 * anything that overlaps, so an edit in place is not available even by accident. Both
 * rows come back for the reason `ContractSuccession` does in kernel/org: the pair is the
 * assertion, and case A8's arithmetic is exactly this bound — memo 29-4 means the old
 * rate through 04-29 and the new one from 04-30, zero overlapping days.
 */
export type DefaultRateSuccession = {
  /** `null` on the first rate ever set for this (title, grade). */
  predecessor: JobTitleGradeRateRow | null
  successor: JobTitleGradeRateRow
}

/**
 * `job_title_grade_rate` is DEFAULTS, for prefilling a new contract form, and NOTHING
 * ELSE.
 *
 * The contract's own `pay_rate` is authoritative — «ممكن ميكانيكي يكون فيه أربعة ريتات»
 * — so this table is never the place a payslip, an invoice or a settlement reads a rate
 * from. `gates/p1/title-rate-not-in-money-path.spec.ts` scans `api/src/money/**` and
 * `api/src/operations/**` and fails on any reference to the table or to this module, and
 * case A2 spies on `createDefaultRateService()` to prove the two Atwil rates came off the
 * two contracts and not off a default.
 *
 * The ONE legitimate reader is `prefill()`, and its one legitimate caller is the
 * new-employment-contract form — screen E-3, served by P1-T06's contract endpoints. It
 * exists because `FR-EMP-6` asks for effective-dated rate changes and A-5 shows a rate
 * column; it must never become the place a payslip reads its rate from.
 */
export interface DefaultRateService {
  /** `GET /job-titles/{id}/rates?as_of=` — the A-5 matrix, one row per (grade, period). */
  listPage(query: DefaultRateListQuery, page: PageWindow): Promise<{
    rows: JobTitleGradeRateRow[]
    total_row_count: number
    totals: Record<string, never>
  }>
  create(
    jobTitleId: string,
    input: CreateJobTitleGradeRateInput,
    ctx: WriteContext,
  ): Promise<DefaultRateSuccession>
  /**
   * The rate live for this (title, grade) on `on`, or `undefined` when there is none —
   * which is ordinary, not an error: most titles never had a default, and the form leaves
   * the field empty for a human to fill rather than prefilling a zero somebody then
   * signs. Whatever comes back is a SUGGESTION the form writes into an editable field;
   * the contract stores its own rate and no later read comes back here for it.
   */
  prefill(query: {
    jobTitleId: string
    gradeId: string
    /** The contract's `effective_from`, so a form opened for a future start gets that day's rate. */
    on: string
  }): Promise<JobTitleGradeRateRow | undefined>
}

// ------------------------------------------------------------------ factories
//
// The gate specs call these; declaring them at all is what makes a failing test say
// "P1-T04 has not run" instead of "module not found". P1-T04 (this task) replaces the
// bodies with the service files it owns — landed in `lookups.factories.ts`, the same
// split `kernel/rules/index.ts` uses for its own `*.factories.ts` files.

export {
  createLookupService,
  createLookupReferenceRegistry,
  createJobTitleService,
  createDefaultRateService,
} from './lookups.factories.js'
