import type {
  AssignmentRow,
  CloseAssignmentInput,
  CreateCycleInput,
  CreateHolidayCalendarInput,
  CreateHolidayInput,
  CreatePatternInput,
  CreateShiftTypeInput,
  CreateSpecialPeriodInput,
  CycleRow,
  DeclarationImportPreview,
  DeclarationRow,
  DuplicateCandidate,
  FlipEventRow,
  FlipPreviewInput,
  FlipPreviewReport,
  GenerateInput,
  GenerateSummary,
  GeneratedCyclePattern,
  HolidayCalendarRow,
  HolidayConfirmationInput,
  HolidayConfirmationResponse,
  HolidayDateImpactQuery,
  HolidayImpact,
  HolidayRow,
  ImportDeclarationInput,
  ListAssignmentsQuery,
  ListCyclesQuery,
  ListDeclarationsQuery,
  ListFlipsQuery,
  ListHolidayCalendarsQuery,
  ListHolidaysQuery,
  Hours,
  ListSpecialPeriodsQuery,
  ListShiftTypesQuery,
  ListTransitionDaysQuery,
  ListPatternsQuery,
  PatternDayRow,
  PatternRow,
  PutAssignmentInput,
  PutAssignmentResult,
  PutHolidayRecognitionInput,
  PutPatternDaysInput,
  RequiredHoursQuery,
  RequiredHoursResponse,
  RosterHoursQuery,
  RosterHoursResponse,
  ShiftTypeRow,
  SliceInput,
  SpecialPeriodRow,
  TransitionDayRow,
  VarianceQuery,
  VarianceRow,
} from '@tajwal/contracts'
import type { ScopeContext } from '../../kernel/iam/index.js'
import type { Tx } from '../../platform/db/tx.js'
import type { WriteContext } from '../../platform/db/repository.js'
import type { VarianceMonthRow, VarianceReadQuery } from './variance.js'
import { generatePatternsFromCycle } from './generator/yearly-plan.js'
import { sliceYearlyPlanFromPattern } from './generator/slices.js'
import type { RowIdSource } from './row-ids.js'

/**
 * operations/rostering — the module's PUBLIC API (PRD §2.3, CONVENTIONS §1).
 *
 * Shift types · cycles and the generator · patterns · dated assignment segments · flips
 * and their transition days · holidays · special periods · the client's declared roster ·
 * and the two projections. Everything another module may call goes through this file;
 * nothing outside `operations/rostering/` imports one of its internals.
 *
 * WHY THE SIGNATURES ARE HERE BEFORE THE IMPLEMENTATIONS. The orchestrator writes the
 * contracts and the failing tests; the lanes make the tests green (ORCHESTRATION §1).
 * Phase 1's tests-red commit set the standard the hard way — «every one red, none of them
 * red because it fails to compile» — so the interfaces and the factory signatures land
 * with the specs, and each factory below throws until its task replaces it. A stub that
 * THROWS is the opposite of the failure this project keeps hitting: a control that is
 * present, green and doing nothing.
 *
 * Three interfaces here are not stubs and never will be. `AbsenceSource`,
 * `ApprovalReopenSource` and `PayImpactEvaluator` are the seams to phases 3, 6 and 5, and
 * their phase-2 implementations are HONEST NO-OPS: they return nothing and they SAY SO, by
 * name, in every response that carries them. An empty re-open list reads as «nothing will
 * re-open»; an empty list beside `source: 'NoApprovals'` reads as «nothing can be known
 * yet», which is the true statement and the one R-6 shows the person confirming the flip.
 */

// ------------------------------------------------------------------ the seams

/**
 * FR-ROS-4, case E10 — «المطلوب 168 → 160 around the Eid block».
 *
 * A man who was absent beside a public holiday is not short the hours the holiday
 * demanded of nobody, so المطلوب is reduced. Absences exist from phase 3; until then this
 * returns zero and the projection response names the source that returned it.
 */
export interface AbsenceSource {
  readonly name: string
  phAdjacentReduction(employmentContractId: string, period: string): Promise<Hours>
}

/**
 * PRD §5.2.2 — «every touched approved day re-enters approval at its first station».
 *
 * The flip preview lists the days that will re-open; the confirm re-opens them. Approvals
 * exist from phases 3 and 6. Phase 2 ships the interface, calls it with the real contract
 * and range, and reports what it returned.
 */
export interface ApprovalReopenSource {
  readonly name: string
  touchedApprovedDays(
    employmentContractId: string,
    from: string,
  ): Promise<ReadonlyArray<{ employment_contract_id: string; date: string; station: string }>>
  reopen(employmentContractId: string, from: string, flipEventId: string): Promise<number>
}

/**
 * FR-ROS-6's pay impact, INDICATIVE until phase 5 (spec §8).
 *
 * PRD §5.2.2 asks for «instant recalculation of pay impact» and means the exact number.
 * Phase 2 cannot produce it — the pay models arrive in phase 5 and phase 0 implements one
 * template — so this returns the phase-0 `DryRunEvaluator`'s answer where a template
 * exists and `not_computed` where none does. «Not computed» and «no change» are
 * structurally different answers, and a screen that conflates them tells somebody a flip
 * is free.
 */
export interface PayImpactEvaluator {
  readonly name: string
  indicative(
    employmentContractId: string,
    periods: readonly string[],
    before: { rosterPatternId: string },
    after: { rosterPatternId: string },
  ): Promise<
    ReadonlyArray<{
      employment_contract_id: string
      period: string
      status: 'indicative' | 'not_computed'
      amount_before: string | null
      amount_after: string | null
      delta: string | null
      reason: string | null
    }>
  >
}

/** Phase 2's absence source: there are no absences yet, and it says which source said so. */
export const NoAbsences: AbsenceSource = {
  name: 'NoAbsences',
  async phAdjacentReduction(): Promise<Hours> {
    const { Hours: HoursValue } = await import('@tajwal/contracts')
    return HoursValue.zero()
  },
}

/** Phase 2's approval source: nothing to re-open, and the name is part of the answer. */
export const NoApprovals: ApprovalReopenSource = {
  name: 'NoApprovals',
  async touchedApprovedDays() {
    return []
  },
  async reopen() {
    return 0
  },
}

// -------------------------------------------------------------- service surfaces

export type ListResult<T> = { rows: T[]; total_row_count: number; totals: Record<string, unknown> }

export interface ShiftTypeService {
  list(ctx: ScopeContext, query: ListShiftTypesQuery): Promise<ListResult<ShiftTypeRow>>
  get(id: string, ctx: ScopeContext): Promise<ShiftTypeRow>
  create(input: CreateShiftTypeInput, ctx: WriteContext): Promise<ShiftTypeRow>
  update(id: string, input: CreateShiftTypeInput, ctx: WriteContext): Promise<ShiftTypeRow>
  retire(id: string, ctx: WriteContext): Promise<ShiftTypeRow>
  unretire(id: string, ctx: WriteContext): Promise<ShiftTypeRow>
}

export interface CycleService {
  list(ctx: ScopeContext, query: ListCyclesQuery): Promise<ListResult<CycleRow>>
  get(id: string, ctx: ScopeContext): Promise<CycleRow>
  create(input: CreateCycleInput, ctx: WriteContext): Promise<CycleRow>
  update(id: string, input: CreateCycleInput, ctx: WriteContext): Promise<CycleRow>
  /** Idempotent per (cycle, range, generator_version, crew_offset); returns its summary first. */
  generate(id: string, input: GenerateInput, ctx: WriteContext): Promise<GenerateSummary>
  /** PD-628: the live generated snapshots of the cycle — R-2's «generated» state. */
  generatedPatterns(id: string, ctx: ScopeContext): Promise<GeneratedCyclePattern[]>
}

export interface PatternService {
  /** BR-14: `period` is mandatory, and a bare code is `422 PatternScopeRequired`. */
  list(ctx: ScopeContext, query: ListPatternsQuery): Promise<ListResult<PatternRow>>
  get(id: string, ctx: ScopeContext): Promise<PatternRow>
  create(input: CreatePatternInput, ctx: WriteContext): Promise<PatternRow>
  update(id: string, input: CreatePatternInput, ctx: WriteContext): Promise<PatternRow>
  days(id: string, ctx: ScopeContext, range?: { from?: string; to?: string }): Promise<PatternDayRow[]>
  /** Authored patterns only — a generated pattern's days are `409 GeneratedPattern`. */
  putDays(id: string, input: PutPatternDaysInput, ctx: WriteContext): Promise<PatternDayRow[]>
  slices(id: string, input: SliceInput, ctx: WriteContext): Promise<PatternRow[]>
  duplicates(ctx: ScopeContext, query: { site?: string; period: string }): Promise<DuplicateCandidate[]>
  markDuplicateOf(id: string, otherId: string, ctx: WriteContext): Promise<PatternRow>
}

export interface AssignmentService {
  list(ctx: ScopeContext, query: ListAssignmentsQuery): Promise<ListResult<AssignmentRow>>
  /** A date inside an existing segment SPLITS it and returns both (R-5's drag). */
  put(input: PutAssignmentInput, ctx: WriteContext): Promise<PutAssignmentResult>
  close(id: string, input: CloseAssignmentInput, ctx: WriteContext): Promise<AssignmentRow>
}

export interface FlipService {
  preview(input: FlipPreviewInput, ctx: WriteContext): Promise<FlipPreviewReport>
  confirm(previewId: string, reason: string, ctx: WriteContext): Promise<FlipEventRow>
  list(ctx: ScopeContext, query: ListFlipsQuery): Promise<ListResult<FlipEventRow>>
  get(id: string, ctx: ScopeContext): Promise<FlipEventRow>
}

/**
 * READ ONLY, and the absence of a write method is the API-level half of PRD-INV-2.
 *
 * There is no `put`, no `set`, and no method anywhere in this module that takes a
 * `RequiredHours` or a `RosterHours` as an argument. `inv-02-no-write-path.spec.ts` scans
 * for exactly that and attempts the database write besides.
 */
export interface ProjectionService {
  requiredHours(ctx: ScopeContext, query: RequiredHoursQuery): Promise<ListResult<RequiredHoursResponse>>
  rosterHours(ctx: ScopeContext, query: RosterHoursQuery): Promise<ListResult<RosterHoursResponse>>
  transitionDays(ctx: ScopeContext, query: ListTransitionDaysQuery): Promise<ListResult<TransitionDayRow>>
}

export interface SpecialPeriodService {
  list(ctx: ScopeContext, query: ListSpecialPeriodsQuery): Promise<ListResult<SpecialPeriodRow>>
  create(input: CreateSpecialPeriodInput, ctx: WriteContext): Promise<SpecialPeriodRow>
  update(id: string, input: CreateSpecialPeriodInput, ctx: WriteContext): Promise<SpecialPeriodRow>
}

export interface HolidayService {
  calendars(ctx: ScopeContext, query: ListHolidayCalendarsQuery): Promise<ListResult<HolidayCalendarRow>>
  createCalendar(input: CreateHolidayCalendarInput, ctx: WriteContext): Promise<HolidayCalendarRow>
  list(ctx: ScopeContext, query: ListHolidaysQuery): Promise<ListResult<HolidayRow>>
  create(input: CreateHolidayInput, ctx: WriteContext): Promise<HolidayRow>
  update(id: string, input: CreateHolidayInput, ctx: WriteContext): Promise<HolidayRow>
  /** FR-FRI-11's second level: the per-client BILLING recognition, one row per contract. */
  setRecognition(id: string, input: PutHolidayRecognitionInput, ctx: WriteContext): Promise<HolidayRow>
  /**
   * Archival, never deletion (INV-10) — and the reason it is on this interface at all:
   * `gate.md` §2 requires «removing it (archival) restores», so a holiday entered in error
   * has to be able to stop converting pattern days without the calendar losing the fact
   * that somebody once thought it was a holiday. `POST /holidays/{id}/archive`.
   */
  archive(id: string, ctx: WriteContext): Promise<HolidayRow>
  /**
   * The way back from `archive` (`POST /holidays/{id}/unarchive`), the convention job titles
   * and clients already follow: same permission, `activate` on the audit trail. It is the only
   * way back because `holiday_one_per_date` is not partial — an archived date cannot be
   * re-created. Re-converts the date's pattern days; locked by paid payroll like a create.
   */
  unarchive(id: string, ctx: WriteContext): Promise<HolidayRow>
  /**
   * A-8 (PD-482). Confirmation is per BLOCK and only ever by an explicit act: any member id
   * selects its whole block, the blocks are written together in one transaction and each
   * row gets its own audit event. `POST /holidays/confirm` never refuses for paid payroll —
   * confirming cannot undo money — while `POST /holidays/unconfirm` is locked by it.
   */
  confirm(input: HolidayConfirmationInput, ctx: WriteContext): Promise<HolidayConfirmationResponse>
  unconfirm(input: HolidayConfirmationInput, ctx: WriteContext): Promise<HolidayConfirmationResponse>
  /**
   * How far a change to the block of `{id}` has already travelled — the warning A-8 shows
   * before an edit, an archive or an unconfirm, and the detail payload of
   * `HolidayInPaidPayroll`. Computed live, never stored. `GET /holidays/{id}/impact`.
   */
  impact(id: string, ctx: ScopeContext): Promise<HolidayImpact>
  /**
   * The same walk over dates that carry NO holiday row yet — what a block WOULD touch if
   * it were created on them. The new-holiday form asks it so a date inside PAID payroll is
   * refused on screen, as a whole block, before `POST /holidays` refuses the first day.
   * `GET /holidays/impact?calendar_id=&dates=`.
   */
  dateImpact(query: HolidayDateImpactQuery, ctx: ScopeContext): Promise<HolidayImpact>
}

export interface DeclarationService {
  /** Parses and returns the diff and the unmapped codes; writes only with `confirm`. */
  import(input: ImportDeclarationInput, confirm: boolean, ctx: WriteContext): Promise<DeclarationImportPreview>
  list(ctx: ScopeContext, query: ListDeclarationsQuery): Promise<ListResult<DeclarationRow>>
  setMapping(id: string, mappedPatternId: string | null, ctx: WriteContext): Promise<DeclarationRow>
  /** Heads and seconds. The priced column is phase 7 and this response has no field for it. */
  variance(ctx: ScopeContext, query: VarianceQuery): Promise<ListResult<VarianceRow>>
  /**
   * The month row plus payroll's roster seconds split by day, for the fixed report's calendar strip
   * (T10b). `departmentIds` is applied in SQL on both sides; omitted, the read is `variance()`'s set.
   */
  varianceMonth(
    ctx: ScopeContext,
    query: VarianceReadQuery,
    departmentIds?: readonly string[],
  ): Promise<VarianceMonthRow[]>
}

// --------------------------------------------------------------- free functions

/**
 * What a refresh is asked to recompute. Contracts × periods, both explicit.
 *
 * `absenceReductionSeconds` is keyed `<employment_contract_id>:<period>` (P3-T00c, migration
 * 0297). It was keyed by contract alone, which carried no period even though `periods` may
 * hold several, and 0207's walk subtracted that one number from every (contract, period,
 * face) row it emitted — one month's hours off a month nobody was absent in. Nothing was
 * wrong while `NoAbsences` returned zero for everyone, which is exactly why it survived a
 * phase: every landed assertion passed whichever way the key was shaped. P2-FIX-06 made it
 * a refusal so phase 3 would meet an error rather than a wrong number; this is the fix that
 * refusal was holding the place for.
 *
 * BUILD THE KEY WITH `absenceReductionKey()` (`projections/absence-source.ts`), never by
 * hand. A key the SQL cannot find is a reduction that silently does not apply — `->>` on an
 * absent key is NULL and `COALESCE` makes it zero — so `refreshProjection` refuses a
 * malformed or out-of-scope key rather than let it vanish.
 */
export type RefreshScope = {
  contractIds: readonly string[]
  periods: readonly string[]
  /**
   * FR-ROS-4's reduction per (contract, period), in seconds, keyed
   * `<employment_contract_id>:<period>`. All-zero until phase 3 wires a real
   * `AbsenceSource` in place of `NoAbsences`.
   */
  absenceReductionSeconds?: Readonly<Record<string, number>>
}

/**
 * Recomputes `rostering_projection` for a scope, INSIDE the caller's transaction.
 *
 * The transaction handle is a parameter and not an ambient lookup because PRD-INV-2's
 * second mechanism is that the refresh runs inside the payroll run's own snapshot — that
 * is what makes a stale المطلوب unable to reach money — and a function that could open its
 * own transaction would satisfy every test of the first mechanism and defeat this one.
 * Called with no transaction in scope it throws `TransactionRequired` (500).
 *
 * Returns the number of `(contract, period, face)` rows written.
 */
export async function refreshRosteringProjection(tx: Tx, scope: RefreshScope): Promise<number> {
  const { refreshProjection } = await import('./projections/refresh.js')
  return await refreshProjection(tx, scope)
}

/**
 * THE ROSTER AT DAY GRAIN (PD-118, migration 0299) — phase 3's four callers, one answer.
 *
 * `refreshRosteringProjection` above is the MONTH. Suggested fill, `out_of_roster`,
 * roster-aware pairing and T-13/T-14 all need the DAY, and phase 2's handoff named what
 * happens if this module does not offer one: phase 3 writes a fourth implementation of the
 * override-first precedence, and carried-forward item 22 is already the record of two
 * implementations of it agreeing today with nothing to notice them parting.
 *
 * So these are not a reimplementation. `rostering_day()` is `rostering_projection_walk()`
 * with its own `breakdown` array expanded — the same statement, read one row narrower.
 */
export { absenceReductionKey, parseAbsenceReductionKey } from './projections/absence-source.js'

/** 0735 — the cycle cache every cycle-backed assignment reads through `pattern_day`. */
export { cacheHorizon, ensureCycleCoverage, refreshCycleCache } from './generator/cycle-cache.js'

export {
  isOutOfRoster,
  rosterDay,
  rosterDays,
  suggestedSeconds,
  suggestedSecondsFor,
} from './projections/roster-day.js'
export type { RosterDay, RosterDaySource } from './projections/roster-day.js'
export type { VarianceMonthRow, VarianceReadQuery } from './variance.js'

/**
 * The refresh queue's consumer registry (PD-118's sibling, PD-117, migration 0298).
 *
 * Exported from this module rather than reached for directly because the queue is
 * rostering's table: the attendance module drains it for its OWN consumer — a stale
 * `out_of_roster` is dirtied by exactly the events a stale projection is — and it does so
 * through this surface so that neither module reimplements the anti-join.
 */
export {
  REFRESH_CONSUMERS,
  drainRefreshQueue,
  markRefreshConsumed,
  outstandingRefreshPairs,
  registerRefreshDrainHook,
  unregisterRefreshDrainHook,
} from './projections/drain.js'
export type { RefreshConsumer, RefreshPair } from './projections/drain.js'

/**
 * The holiday recognition hook point (P4-FIX-12c, spec §2.9, PD-349).
 *
 * `setRecognition()` writes `client_holiday_recognition` and nothing the refresh queue can
 * see, so it cannot ride the (contract, period) fan-out; it declares this registry instead
 * and `operations/classification` registers the one consumer at boot — the same shape as
 * the attendance write subscription above. Re-exported here because a module that wants to
 * subscribe goes through this barrel (CONVENTIONS §1).
 */
export { holidayRecognitionHooks } from './holiday-hooks.js'
export type { HolidayRecognitionEvent } from './holiday-hooks.js'

/**
 * P6-T04 ADDITIVE — the flip's own re-open trigger (FR-ROS-6, spec §2.2's last bullet).
 * NOT `ApprovalReopenSource` above, which a landed phase-2 gate pins to `NoApprovals` —
 * see `flip/reopen-hooks.ts`'s own header for why this is a separate registry. Re-exported
 * here for the same reason `holidayRecognitionHooks` is: a module that wants to subscribe
 * goes through this barrel (CONVENTIONS §1).
 */
export { flipHooks } from './flip/reopen-hooks.js'
export type { FlipReopenEvent } from './flip/reopen-hooks.js'

/**
 * 0745 — the bounded twin of `flipHooks`: fired with the EXACT dates whose effective roster
 * changed (a coverage exception approved or revoked, an assignment edit), so a subscriber
 * reopens only those days. See `coverage-exception/hooks.ts`.
 */
export { rosterDaysChangedHooks } from './coverage-exception/hooks.js'
export type { RosterDaysChangedEvent } from './coverage-exception/hooks.js'

export type GenerateRequest = {
  cycleId: string
  from: string
  to: string
  periodKind: 'yearly_plan' | 'monthly_slice' | 'date_range'
  crewOffsets: readonly number[]
  patternCodes: readonly string[]
  generatorVersion?: number
  /** Where new pattern ids come from. `pnpm db:seed` only (PD-100); HTTP omits it. */
  ids?: RowIdSource
}

/**
 * FR-ROS-3a. One generated `roster_pattern` per crew offset, plus its `pattern_day` rows.
 *
 * The pure boundary-day arithmetic lives in `generator/boundary.ts` (PD-69), the pure
 * cycle-to-days expansion in `generator/cycle.ts` (PD-73's corrected shape), and the DB
 * orchestration — idempotent identity, the set-oriented upsert, the summary — in
 * `generator/yearly-plan.ts`, which this and `CycleService.generate()` both call so that
 * `pnpm db:seed` and the HTTP path run the exact same generator.
 */
export async function generateFromCycle(request: GenerateRequest): Promise<GenerateSummary> {
  return generatePatternsFromCycle({
    cycleId: request.cycleId,
    from: request.from,
    to: request.to,
    periodKind: request.periodKind,
    crewOffsets: request.crewOffsets,
    patternCodes: request.patternCodes,
    generatorVersion: request.generatorVersion,
    ids: request.ids,
  })
}

/** Cuts monthly slices out of a yearly plan. Both are patterns with BR-14 identity. */
export async function sliceYearlyPlan(request: {
  patternId: string
  months: readonly string[]
  /** Where new slice ids come from. `pnpm db:seed` only (PD-100); HTTP omits it. */
  ids?: RowIdSource
}): Promise<PatternRow[]> {
  return sliceYearlyPlanFromPattern(request)
}

// ------------------------------------------------------------------- the factories
//
// One factories file per lane, re-exported here once by the orchestrator before the wave
// starts (`kernel/org/org.factories.ts` is phase 1's precedent). A controller imports its
// service factory from THIS file; the lane replaces only the body of its own
// `*.factories.ts`. Nothing in a wave has a reason to edit this barrel.

export { createShiftTypeService, createCycleService } from './generator.factories.js'
export { createPatternService } from './pattern.factories.js'
export { createAssignmentService } from './assignment.factories.js'
export { createHolidayService, createSpecialPeriodService } from './calendar.factories.js'
export { createDeclarationService } from './declaration.factories.js'
export { createProjectionService } from './projections/projection.factories.js'
export { createFlipService } from './flip.factories.js'
export { createCoverageExceptionService } from './coverage-exception/service.js'
export type { CoverageExceptionService } from './coverage-exception/service.js'

/** The id seam (PD-100). Declared in its own file so the write paths can import it. */
export { UlidRowIds, type RowIdSource } from './row-ids.js'
