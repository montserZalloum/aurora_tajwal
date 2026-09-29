import type {
  ClientRow,
  ClientStatus,
  ClonePriceListInput,
  CloseDepartmentInput,
  CommercialContractRow,
  CommercialContractSuccessorInput,
  CreateClientInput,
  CreateCommercialContractInput,
  CreateDepartmentInput,
  CreatePriceListInput,
  CreateSiteInput,
  CreateWorkPackageInput,
  DepartmentRow,
  DepartmentListTotals,
  PriceListItemDiffRow,
  PriceListItemRow,
  PriceListItemListTotals,
  PriceListItemsInput,
  PriceListRow,
  SiteRow,
  UpdateClientInput,
  UpdateCommercialContractInput,
  UpdateDepartmentInput,
  UpdatePriceListInput,
  UpdateSiteInput,
  UpdateWorkPackageInput,
  WorkPackageRow,
  WorkPackageListTotals,
  WorkPackageStatus,
} from '@tajwal/contracts'
import type { WriteContext } from '../../platform/db/repository.js'
import type { ScopeContext } from '../iam/index.js'
import type { ListResponse, PageWindow } from '../../platform/http/pagination.js'
import { PgPriceListService } from './price-list.service.js'

/**
 * kernel/org — clients, commercial contracts, sites, dated departments, work packages
 * and price lists (PRD §3.2.1; phase-1 spec §1.1 and §4; migrations `0101_org.sql` and
 * `0102_lookups_and_price_lists.sql`).
 *
 * Signatures fixed in P1-T02 so the gate specs can import this module today; the bodies
 * land in P1-T03 (the five entities) and P1-T04 (price lists). `legal_entity` (0003)
 * belongs to this module too and has no service. HTTP writes use the staff caller's
 * legal entity; in-process writes without one retain the seeded default. No screen
 * offers an entity choice (third meeting §2.4).
 *
 * Nothing here is a lookup list. All five entities are DATED, in one of the two
 * conventions 0101 puts side by side, both half-open `[from, to)`:
 *
 *   **commercial_contract versions by SUCCESSOR ROWS.** A renewal or an effective-dated
 *   change is a new row with the same code, linked by
 *   `supersedes_commercial_contract_id` — never an edit, because the July invoice must
 *   still be explicable by the contract version that was live in July, and A-1's version
 *   timeline is a walk down that chain. So `update()` is refused once `valid_from` has
 *   passed, and `createSuccessor()` returns BOTH rows (`ContractSuccession`).
 *
 *   **department is dated in place**, `opened_on`/`closed_on`. `close()` sets `closed_on`
 *   and KEEPS the row, with every reference that ever pointed at it still resolving;
 *   rostering (phase 2) needs the department that was live on the day, not the one that
 *   is live now. There is deliberately no `reopen()`: a department that comes back is a
 *   NEW row with the same code and a later `opened_on` (case A2, Cementra's
 *   التشدير / الشافطة / الغسيل), so `create()` again is the whole operation.
 *
 * Row and payload types come from '@tajwal/contracts' and are snake_case, because they
 * are the wire. Declared here is only what the SERVER owns — the list queries, the
 * successor pair and the price-list diff — and those are camelCase, the service layer's
 * own convention. It is the same two-names-one-number split rules/index.ts records for
 * `rowCount` / `total_row_count`: both are right at their layer, neither is a typo to be
 * "fixed" into the other.
 *
 * No delete anywhere (INV-10): clients archive, departments close, price lists are
 * superseded. An ACTIVE price list is immutable (A-4, `price-list-preview-diff.spec.ts`)
 * — INV-15's reasoning about activated rule sets applied to money a client has already
 * agreed to, since editing an active list in place silently reprices invoices already
 * issued.
 *
 * Work packages are the reference pageable org list: the server owns the page window,
 * full-set totals and the search predicate so A-3 never reconciles a client PO against
 * only the rows that happened to fit in the browser.
 *
 * Writes take a `WriteContext`, not an actor id. Every business write goes through
 * `Repository.writeAudited`, which needs the actor, the role, the realm and the request
 * id to put an `audit_event` in the same transaction (platform/db/repository.ts): a
 * method that took only `by: string` could not audit itself.
 */

// ------------------------------------------------------------------ queries

/**
 * The `?as_of=` every dated list takes. Absent means today in Asia/Amman, computed in
 * platform/time.ts (CONVENTIONS §3) — a module that decides its own "today" is a second
 * clock, and `site.timezone` exists for completeness rather than as one.
 */
export type AsOfQuery = {
  asOf?: string
}

export type ClientListQuery = {
  status?: ClientStatus
  /** Matches code and both names. A FILTER only — never a join key (INV-8). */
  q?: string
  /** Archived clients keep their history resolving, so A-1 can still show them. */
  includeArchived?: boolean
}

export type SiteListQuery = {
  clientId?: string
  includeArchived?: boolean
}

/**
 * Billing pickers may omit `clientId` to list contracts across clients. With `asOf`,
 * each chain contributes at most its live row; without it A-1 can show the whole history.
 */
export type CommercialContractListQuery = AsOfQuery & {
  clientId?: string
}

/**
 * `GET /sites/{id}/departments?as_of=` (site-scoped, `SiteController`) and
 * `GET /departments?site=&as_of=` (flat, `DepartmentController` — a data-scope picker
 * needs to resolve a department by id across every site, not just one). `asOf` picks the
 * departments live on the date; `includeClosed` widens to every row the site ever had,
 * because A-2 lists a closed department with a «مغلق» badge rather than hiding it.
 */
export type DepartmentListQuery = AsOfQuery & {
  /** Omitted only by the flat route — every other caller scopes to one site. */
  siteId?: string
  includeClosed?: boolean
}

export type WorkPackageListQuery = {
  clientId?: string
  commercialContractId?: string
  status?: WorkPackageStatus
  q?: string
}

export type PriceListListQuery = AsOfQuery & {
  commercialContractId: string
}

// ------------------------------------------------------------------ P1-T03

export interface ClientService {
  listPage(query: ClientListQuery, page: PageWindow, scope?: ScopeContext): Promise<{
    rows: ClientRow[]
    total_row_count: number
    totals: Record<string, never>
  }>
  get(id: string, scope?: ScopeContext): Promise<ClientRow>
  create(input: CreateClientInput, ctx: WriteContext): Promise<ClientRow>
  /** A full-body replacement, not a patch — see the note on `PUT` in contracts/org.ts. */
  update(id: string, input: UpdateClientInput, ctx: WriteContext): Promise<ClientRow>
  /**
   * Sets `archived_at` and keeps the row (INV-10). §4 gives the call no body and §5.8
   * does not list it among the sensitive operations, so unlike `DepartmentService.close`
   * it carries no mandatory reason — `ctx.reason` records one when the caller has it.
   */
  archive(id: string, ctx: WriteContext): Promise<ClientRow>
  /**
   * The way back (INV-10 cuts both ways): clears `archived_at`, and the audit trail
   * records an `activate` so the two moves are told apart — the same verb A-13's
   * `reactivate` writes for an account and `JobTitleService.unarchive` for a title.
   */
  unarchive(id: string, ctx: WriteContext): Promise<ClientRow>
}

/**
 * What `createSuccessor` writes: two rows, one transaction. Returned as a PAIR because
 * the thing worth asserting is the join between them — `predecessor.valid_to` equals
 * `successor.valid_from`, so the half-open `[from, to)` pair has zero overlapping days
 * (`org-crud-dated.spec.ts`). A service that returned only the new row would leave the
 * gate asserting the absence of an exclusion-constraint error instead of the presence of
 * a chain.
 */
export type ContractSuccession = {
  predecessor: CommercialContractRow
  successor: CommercialContractRow
}

export interface CommercialContractService {
  listPage(query: CommercialContractListQuery, page: PageWindow, legalEntityId?: string): Promise<{
    rows: CommercialContractRow[]
    total_row_count: number
    totals: Record<string, never>
  }>
  get(id: string, legalEntityId?: string): Promise<CommercialContractRow>
  /**
   * A-1's version timeline: every row sharing this row's `(client_id, code)`, oldest
   * first, walked through `supersedes_commercial_contract_id`.
   */
  versions(id: string, legalEntityId?: string): Promise<CommercialContractRow[]>
  versionsPage(id: string, page: PageWindow, legalEntityId?: string): Promise<{
    rows: CommercialContractRow[]
    total_row_count: number
    totals: Record<string, never>
  }>
  create(input: CreateCommercialContractInput, ctx: WriteContext): Promise<CommercialContractRow>
  /**
   * In-place `PUT`, legal ONLY while `valid_from` is still in the future. A contract
   * that has STARTED is amended by `createSuccessor`, never edited, and the attempt is
   * refused with a 409 (`org-crud-dated.spec.ts`). The service owns that clock; the
   * schema owns the shape. The error code lands with P1-T03 — phase 0 shipped only the
   * rule-engine halts in `DOMAIN_ERROR_CODES`.
   */
  update(
    id: string,
    input: UpdateCommercialContractInput,
    ctx: WriteContext,
  ): Promise<CommercialContractRow>
  /**
   * Closes the predecessor at `effective_from` and opens the successor on it, in one
   * transaction. 0101's `EXCLUDE USING gist` on (client_id, code, daterange) is the
   * backstop: a successor that would overlap is a 409 naming the row it collides with,
   * not a second live version of one contract.
   */
  createSuccessor(
    id: string,
    input: CommercialContractSuccessorInput,
    ctx: WriteContext,
  ): Promise<ContractSuccession>
}

export interface SiteService {
  listPage(query: SiteListQuery, page: PageWindow, scope?: ScopeContext): Promise<{
    rows: SiteRow[]
    total_row_count: number
    totals: Record<string, never>
  }>
  get(id: string, scope?: ScopeContext): Promise<SiteRow>
  create(input: CreateSiteInput, ctx: WriteContext): Promise<SiteRow>
  update(id: string, input: UpdateSiteInput, ctx: WriteContext): Promise<SiteRow>
  /**
   * `site.archived_at` exists in 0101 and §4 lists no path that writes it in this phase.
   * `includeArchived` is on the list query anyway, so the day a screen asks for the
   * action it is one method here and not a schema change. Applying a `site_profile` is
   * its own endpoint (`POST /site-profiles/{id}/apply`, kernel/rules), never a field
   * write through `update`.
   */
  archive(id: string, ctx: WriteContext): Promise<SiteRow>
}

export interface DepartmentService {
  /** Rows carry the as-of `headcount` A-2 shows; it is computed, never stored. */
  listPage(query: DepartmentListQuery, page: PageWindow, scope?: ScopeContext): Promise<{
    rows: DepartmentRow[]
    total_row_count: number
    totals: DepartmentListTotals
  }>
  get(id: string, scope?: ScopeContext): Promise<DepartmentRow>
  /**
   * Also the way a department REOPENS: same `site_id` and `code`, a later `opened_on`.
   * The exclusion constraint accepts it precisely because the earlier row is closed, and
   * the two rows are distinct history rather than one row edited back to life.
   */
  create(input: CreateDepartmentInput, ctx: WriteContext): Promise<DepartmentRow>
  update(id: string, input: UpdateDepartmentInput, ctx: WriteContext): Promise<DepartmentRow>
  /**
   * Sensitive (§5.8): the reason is mandatory in the payload and lands in the audit event
   * with the actor. Sets `closed_on` and RETURNS THE ROW — nothing is deleted, nothing
   * that pointed at the department stops resolving, and the gate asserts exactly that.
   */
  close(id: string, input: CloseDepartmentInput, ctx: WriteContext): Promise<DepartmentRow>
}

export interface WorkPackageService {
  list(query: WorkPackageListQuery, page: PageWindow, scope?: ScopeContext): Promise<ListResponse<WorkPackageRow, WorkPackageListTotals>>
  get(id: string, scope?: ScopeContext): Promise<WorkPackageRow>
  /**
   * `commercial_contract_id` is optional (FR-BIL-9): the shutdown's settlement spanned
   * two client entities (OMCO 866 / AMCO 66), so a package does not always hang off
   * exactly one contract. `budget` is a decimal string; consumption against it is phase
   * 7's computation and is never stored.
   */
  create(input: CreateWorkPackageInput, ctx: WriteContext): Promise<WorkPackageRow>
  update(id: string, input: UpdateWorkPackageInput, ctx: WriteContext): Promise<WorkPackageRow>
}

// ------------------------------------------------------------------ P1-T04

/**
 * `PUT /price-lists/{id}/items` runs in one of two modes, and the mode is
 * `?preview=true` on the query string (CONVENTIONS §4, "no bulk change without a
 * preview") rather than a field in the body somebody can forget to send. A named pair
 * beats a boolean parameter here: `replaceItems(id, items, 'preview', ctx)` cannot be
 * misread at the call site the way a bare `false` can.
 */
export const PRICE_LIST_WRITE_MODES = ['preview', 'apply'] as const
export type PriceListWriteMode = (typeof PRICE_LIST_WRITE_MODES)[number]

/**
 * What the bulk item write returns in BOTH modes — the same computation, saved or not.
 * In `preview` mode it is computed and returned BEFORE anything is written, which is
 * what A-4's diff modal shows and what `price-list-preview-diff.spec.ts` asserts by
 * re-reading the items afterwards and finding them unchanged.
 *
 * `added` / `changed` / `removed` are separate arrays rather than one list filtered on
 * `change`, because those three counts are the sentence the modal leads with and the
 * gate reads three lengths, not a grouping.
 */
export type PriceListItemsDiff = {
  priceListId: string
  /** Which mode produced it. `'preview'` is the promise that nothing was written. */
  mode: PriceListWriteMode
  added: PriceListItemDiffRow[]
  changed: PriceListItemDiffRow[]
  removed: PriceListItemDiffRow[]
  /** Cells the payload repeats unchanged: a count, because the modal lists only movement. */
  unchangedCount: number
}

/**
 * The billing quotation acceptance seam: a new dated version carries the existing
 * list and then applies the title/grade and person-specific rows in one transaction.
 * `person_id` is deliberately part of this API; it is the distinction R-9 adds to
 * the live price-list key and must not be flattened into A-4's matrix.
 */
export type PriceListAcceptanceItem = {
  billing_title_id: string
  grade_id: string
  person_id: string | null
  hour_class: PriceListItemRow['hour_class']
  unit_rate: string
  uom: string
}

export type PriceListAcceptanceInput = {
  valid_from: string
  valid_to: string | null
  items: readonly PriceListAcceptanceItem[]
  /** Required only when an acceptance creates a contract's first list. */
  commercial_contract_id?: string
  /** The lineage code for a first list; existing versions keep the source code. */
  code?: string
}

export interface PriceListService {
  listPage(query: PriceListListQuery, page: PageWindow, scope?: ScopeContext): Promise<{
    rows: PriceListRow[]
    total_row_count: number
    totals: Record<string, never>
  }>
  get(id: string, scope?: ScopeContext): Promise<PriceListRow>
  /** The A-4 matrix as rows: billing title × grade × hour class → rate. */
  items(id: string): Promise<PriceListItemRow[]>
  itemsPage(id: string, page: PageWindow, scope?: ScopeContext): Promise<{
    rows: PriceListItemRow[]
    total_row_count: number
    totals: PriceListItemListTotals
  }>
  create(input: CreatePriceListInput, ctx: WriteContext): Promise<PriceListRow>
  /**
   * Draft lists only. There is no separate `activate`: `status` is a field on the update
   * payload, and setting it to `active` is the LAST write a list accepts — every later
   * `update` and `replaceItems` on it is a 409. That is the immutability A-4 and the
   * gate turn on.
   */
  update(id: string, input: UpdatePriceListInput, ctx: WriteContext): Promise<PriceListRow>
  /**
   * The only way to change an active list. The clone opens as a `draft` carrying the
   * requested `valid_from` and `cloned_from_id`, with every item copied; the source is
   * superseded when the clone activates. `code` is optional because a clone normally
   * keeps the code it came from — `(code, valid_from)` is what tells two versions apart.
   */
  clone(id: string, input: ClonePriceListInput, ctx: WriteContext): Promise<PriceListRow>
  /** Clone a dated source (or create the first version) and apply quotation rows. */
  cloneAndApply(
    id: string | null,
    input: PriceListAcceptanceInput,
    ctx: WriteContext,
  ): Promise<PriceListRow>
  /**
   * The whole matrix in one payload. `mode: 'preview'` computes the diff and writes
   * nothing; `mode: 'apply'` writes it and returns the same diff, so the client can show
   * what it just did without asking again. An ACTIVE list refuses both modes' writes —
   * the preview of a change that cannot be saved is a worse answer than the refusal.
   */
  replaceItems(
    id: string,
    items: PriceListItemsInput,
    mode: PriceListWriteMode,
    ctx: WriteContext,
  ): Promise<PriceListItemsDiff>
}

// ------------------------------------------------------------------ factories
//
// The gate specs call these; declaring them at all is what makes a failing test say
// "P1-T03/P1-T04 has not run" instead of "module not found". Phase 0's rules module
// kept its factories in per-lane `*.factories.ts` files so two lanes never edited one
// file; P1-T03's five (the entities) now follow that precedent too — the bodies live in
// `org.factories.ts` — so this file changes by exactly one re-export line per lane
// rather than by the five throwing bodies P1-T04 also has to leave untouched.

export { createClientService, createCommercialContractService, createDepartmentService, createSiteService, createWorkPackageService } from './org.factories.js'

export function createPriceListService(): PriceListService {
  return new PgPriceListService()
}
