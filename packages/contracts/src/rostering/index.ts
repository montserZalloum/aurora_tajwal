/**
 * Rostering contracts (phase 2) — shift types, cycles and the generator, patterns and
 * their days, dated assignment segments, the flip, special periods, holidays, the client's
 * declared roster, and the two projections.
 *
 * One barrel, re-exported wholesale from the package root the way `rules/templates` is,
 * because the root barrel is hand-maintained and a file that is not listed in it is
 * invisible to every consumer without a compile error to say so.
 *
 * Nothing in here writes a projection. `projection.ts` has no create or update schema at
 * all, and that absence is the API-level half of PRD-INV-2.
 */

export {
  boundarySplit,
  createShiftTypeSchema,
  listShiftTypesQuerySchema,
  offsetSeconds,
  updateShiftTypeSchema,
} from './shift-type.js'
export type { CreateShiftTypeInput, ListShiftTypesQuery, ShiftTypeRow, UpdateShiftTypeInput } from './shift-type.js'

export {
  PLAIN_REST,
  boundaryDayWindow,
  cycleAddDays,
  cycleDaysBetween,
  cycleEachDate,
  entryDay,
  exitDay,
  expandCycle,
  interiorDay,
} from './cycle-expansion.js'
export type {
  BoundaryDayShape,
  CycleSegmentInput,
  CycleShiftWindow,
  ExpandCycleOptions,
  GeneratedDay,
} from './cycle-expansion.js'

export {
  TRANSITION_DAY_RULE_LABEL_AR,
  TRANSITION_DAY_RULES,
  createCycleSchema,
  cycleSegmentSchema,
  generateSchema,
  listCyclesQuerySchema,
  updateCycleSchema,
} from './cycle.js'
export type {
  CreateCycleInput,
  CycleRow,
  CycleSegment,
  GenerateInput,
  GenerateSummary,
  GeneratedCyclePattern,
  ListCyclesQuery,
  TransitionDayRule,
  UpdateCycleInput,
} from './cycle.js'

export {
  BOUNDARY_ROLE_LABEL_AR,
  BOUNDARY_ROLES,
  DAY_KINDS,
  PERIOD_KINDS,
  STORED_PERIOD_KINDS,
  createPatternSchema,
  listPatternDuplicatesQuerySchema,
  listPatternsQuerySchema,
  markDuplicateSchema,
  patternDayRowSchema,
  patternDaysResponseSchema,
  patternFitsDepartment,
  patternListResponseSchema,
  patternRowSchema,
  putPatternDaysSchema,
  sliceSchema,
  updatePatternSchema,
} from './pattern.js'
export type {
  BoundaryRole,
  CreatePatternInput,
  DayKind,
  DuplicateCandidate,
  ListPatternsQuery,
  ListPatternDuplicatesQuery,
  MarkDuplicateInput,
  PatternDayRow,
  PatternRow,
  PeriodKind,
  PutPatternDaysInput,
  StoredPeriodKind,
  SliceInput,
  UpdatePatternInput,
} from './pattern.js'

export {
  closeAssignmentSchema,
  listAssignmentsQuerySchema,
  putAssignmentSchema,
} from './assignment.js'
export type {
  AssignmentOverlapDetails,
  AssignmentRow,
  CloseAssignmentInput,
  ListAssignmentsQuery,
  PutAssignmentInput,
  PutAssignmentResult,
} from './assignment.js'

export {
  FLIP_REOPEN_SOURCE_LABEL_AR,
  FLIP_REOPEN_SOURCES,
  FLIP_SCOPE_KIND_LABEL_AR,
  FLIP_SCOPE_KINDS,
  confirmFlipSchema,
  cutoverMomentSchema,
  flipPreviewReportSchema,
  flipTouchedSheetSchema,
  flipPreviewSchema,
  listFlipsQuerySchema,
  listTransitionDaysQuerySchema,
} from './flip.js'
export type {
  ConfirmFlipInput,
  FlipEventRow,
  FlipHoursDelta,
  FlipPayImpact,
  FlipPreviewInput,
  FlipPreviewReport,
  FlipReopenSource,
  FlipScopeKind,
  ListFlipsQuery,
  ListTransitionDaysQuery,
  TransitionDayPreview,
  TransitionDayRow,
} from './flip.js'

export {
  ADJUST_KIND_LABEL_AR,
  ADJUST_KINDS,
  SPECIAL_PERIOD_SCOPE_KIND_LABEL_AR,
  SPECIAL_PERIOD_SCOPE_KINDS,
  adjustValue,
  createSpecialPeriodSchema,
  listSpecialPeriodsQuerySchema,
  updateSpecialPeriodSchema,
} from './special-period.js'
export type {
  AdjustKind,
  CreateSpecialPeriodInput,
  ListSpecialPeriodsQuery,
  SpecialPeriodOverlapDetails,
  SpecialPeriodRow,
  SpecialPeriodScopeKind,
  UpdateSpecialPeriodInput,
} from './special-period.js'

export {
  BILLING_TREATMENTS,
  HOLIDAY_CALENDAR_CONFIRMATION_STATUSES,
  HOLIDAY_IMPACT_TIERS,
  createHolidayCalendarSchema,
  createHolidaySchema,
  holidayConfirmationSchema,
  holidayDateImpactQuerySchema,
  listHolidayCalendarsQuerySchema,
  listHolidaysQuerySchema,
  putHolidayRecognitionSchema,
  updateHolidaySchema,
} from './holiday.js'
export type {
  BillingTreatment,
  CreateHolidayCalendarInput,
  CreateHolidayInput,
  HolidayCalendarConfirmationStatus,
  HolidayConfirmationInput,
  HolidayConfirmationResponse,
  HolidayDateImpactQuery,
  HolidayImpact,
  HolidayImpactTier,
  ListHolidayCalendarsQuery,
  ListHolidaysQuery,
  HolidayCalendarRow,
  HolidayRow,
  PutHolidayRecognitionInput,
  UpdateHolidayInput,
} from './holiday.js'

export {
  dutyString,
  importDeclarationSchema,
  listDeclarationsQuerySchema,
  putDeclarationMappingSchema,
  varianceQuerySchema,
} from './declaration.js'
export type {
  DeclarationImportPreview,
  DeclarationRow,
  ImportDeclarationInput,
  ListDeclarationsQuery,
  PutDeclarationMappingInput,
  VarianceQuery,
  VarianceRow,
} from './declaration.js'

export { ROSTER_DAY_SOURCES, requiredHoursQuerySchema, rosterHoursQuerySchema } from './projection.js'
export type {
  BreakdownEntry,
  RosterDaySource,
  RequiredHoursQuery,
  RequiredHoursResponse,
  RosterHoursQuery,
  RosterHoursResponse,
} from './projection.js'

export { asRequiredHours, asRosterHours, unbrand } from './hours.js'
export type { RequiredHours, RosterHours } from './hours.js'

export {
  COVERAGE_DAY_KINDS,
  COVERAGE_EXCEPTION_MAX_DAY_SECONDS,
  COVERAGE_EXCEPTION_MAX_WINDOW_DAYS,
  COVERAGE_EXCEPTION_STATUS_LABEL_AR,
  COVERAGE_EXCEPTION_STATUSES,
  coverageExceptionDayInputSchema,
  coverageExceptionDraftSchema,
  createCoverageExceptionSchema,
  decideCoverageExceptionSchema,
  listCoverageExceptionsQuerySchema,
  proposeCoverageExceptionSchema,
  rejectCoverageExceptionSchema,
  revokeCoverageExceptionSchema,
} from './coverage-exception.js'
export type {
  CoverageBaselineDay,
  CoverageDayKind,
  CoverageExceptionDayInput,
  CoverageExceptionDayPreview,
  CoverageExceptionDayRow,
  CoverageExceptionDraft,
  CoverageExceptionIssue,
  CoverageExceptionPreview,
  CoverageExceptionRow,
  CoverageExceptionStatus,
  CoverageProposedDay,
  CoverageWindow,
  CreateCoverageExceptionInput,
  DecideCoverageExceptionInput,
  ListCoverageExceptionsQuery,
  ProposeCoverageExceptionInput,
  RejectCoverageExceptionInput,
  RevokeCoverageExceptionInput,
} from './coverage-exception.js'
