export type { TraceStep, TraceStepLayer } from './trace.js'
export { Dec, Hours, Money, MONEY_MAX_DECIMALS, truncate } from './money.js'
export type { DecimalValue, MoneyScale } from './money.js'

export { PAGE_LIMIT_DEFAULT, PAGE_LIMIT_MAX, pageQuerySchema } from './pagination.js'
export type { PageQuery } from './pagination.js'
export {
  auditListQuerySchema,
  overrideAuditListQuerySchema,
  reasonCodeListQuerySchema,
  reasonCodeListResponseSchema,
  attendanceCorrectionReasonsResponseSchema,
} from './audit.js'
export type { AuditListQuery, OverrideAuditListQuery, ReasonCodeListQuery, ReasonCodeListResponse, AttendanceCorrectionReasonsResponse } from './audit.js'

export {
  ListResponseSchema,
  advanceListTotalsSchema,
  assignmentListTotalsSchema,
  departmentListTotalsSchema,
  delegationListTotalsSchema,
  deviceHealthListTotalsSchema,
  externalUserListTotalsSchema,
  holidayListTotalsSchema,
  installmentListTotalsSchema,
  internalTransferListTotalsSchema,
  leaveRequestListTotalsSchema,
  lookupListTotalsSchema,
  notificationListTotalsSchema,
  payslipListTotalsSchema,
  patternListTotalsSchema,
  paymentListTotalsSchema,
  payrollPeriodListTotalsSchema,
  personContractListTotalsSchema,
  personIdentifierListTotalsSchema,
  priceListItemListTotalsSchema,
  reviewQueueListTotalsSchema,
  ruleSetListTotalsSchema,
  settlementComponentListTotalsSchema,
  siteProfileListTotalsSchema,
  specialPeriodListTotalsSchema,
  ssAssessmentListTotalsSchema,
  tagListTotalsSchema,
  transitionDayListTotalsSchema,
  userListTotalsSchema,
  workPackageListTotalsSchema,
} from './list-totals.js'
export type {
  AdvanceListTotals,
  AssignmentListTotals,
  DepartmentListTotals,
  DelegationListTotals,
  DeviceHealthListTotals,
  ExternalUserListTotals,
  HolidayListTotals,
  InstallmentListTotals,
  InternalTransferListTotals,
  LeaveRequestListTotals,
  LookupListTotals,
  NotificationListTotals,
  PayslipListTotals,
  PatternListTotals,
  PaymentListTotals,
  PayrollPeriodListTotals,
  PersonContractListTotals,
  PersonIdentifierListTotals,
  PriceListItemListTotals,
  ReviewQueueListTotals,
  RuleSetListTotals,
  SettlementComponentListTotals,
  SiteProfileListTotals,
  SpecialPeriodListTotals,
  SsAssessmentListTotals,
  TagListTotals,
  TransitionDayListTotals,
  UserListTotals,
  WorkPackageListTotals,
} from './list-totals.js'

export { REALMS, authMeResponseSchema, loginSchema } from './auth.js'
export type { AuthMeResponse, LoginInput, Realm } from './auth.js'
export {
  AUDIT_ACTIONS,
  AUDIT_ACTION_LABEL_AR,
  AUDIT_ENTITY_TYPES,
  AUDIT_ENTITY_TYPE_LABEL_AR,
  auditEntityLabelAr,
  queueAuditActionDetailAr,
} from './audit.js'
export type { AuditAction, AuditEntityType } from './audit.js'
export {
  IAM_GRANT_KINDS,
  IAM_GRANT_LABEL_AR,
  IAM_SENSITIVE_ACTIONS,
  IAM_SENSITIVE_ACTION_LABEL_AR,
} from './iam.js'
export type { IamGrantKind, IamSensitiveAction } from './iam.js'

export {
  AmbiguousRuleResolution,
  BlockingItems,
  BillingApprovalBasisChanged,
  ClassificationIncomplete,
  ApprovalChainIncomplete,
  ContinuityViolation,
  CrossContractOverlapUnresolved,
  DOMAIN_ERROR_CODES,
  DomainError,
  ExportGenerationFailed,
  ExportRowsChanged,
  ExportTooLarge,
  ExportVisibilityNarrower,
  FieldNotFilterable,
  FingerprintExemptRequiresFixedPay,
  HeldLines,
  InFlightSourceBeforeCutover,
  InstallmentsDoNotSum,
  InvoiceImmutable,
  NegativeNet,
  NegativeNetDecisionLocked,
  NoBillingRate,
  NoRuleResolves,
  OpeningBalanceAfterClose,
  OpeningBatchNotFound,
  OpeningBatchPosted,
  OpeningLeaveDoesNotCarry,
  OpenQueueItems,
  PasteDiffAlreadyApplied,
  PeriodClosed,
  PeriodProposed,
  PrintBundleMissing,
  ReportExportUnavailable,
  ReconciliationIncomplete,
  RosterExceedsNominal,
  SameActor,
  SecondApproverRequired,
  TaxBracketsMissing,
  UseCorrection,
} from './errors.js'
export type {
  ClassificationIncompleteDetails,
  CrossContractOverlapDetails,
  CrossContractOverlapPersonDay,
  DomainErrorCode,
  ErrorEnvelope,
  FieldError,
  FingerprintExemptOffendingContract,
} from './errors.js'

export { SCOPE_LEVELS, SCOPE_NAME_BY_LEVEL } from './rules/scope.js'
export type { ScopeLevel, ScopeName } from './rules/scope.js'

export {
  ATTR_SCOPE_LEVEL,
  TARGETING_ATTR_LABEL_AR,
  TARGETING_ATTRS,
  TARGETING_OPS,
  conditionSchema,
  conditionsOf,
  dateRangeSchema,
  nodeSchema,
  scopeLevelOf,
  targetingSchema,
} from './rules/targeting.js'
export type {
  Condition,
  Group,
  Node,
  Targeting,
  TargetingAttr,
  TargetingOp,
  TargetingSubject,
} from './rules/targeting.js'

export {
  KIND_IMPLEMENTED_IN,
  NOT_IMPLEMENTED_TEMPLATE,
  P0_IMPLEMENTED_TEMPLATE,
  RULE_KIND_LABEL_AR,
  RULE_KINDS,
} from './rules/kinds.js'
export type { RuleKind } from './rules/kinds.js'
export {
  COMPLETENESS_PARAMETER_LABEL_AR,
  COMPLETENESS_PARAMETER_NAMES,
  RULE_FIELD_LABEL_AR,
  ruleFieldPathLabelAr,
  ruleKindLabelAr,
  targetingAttrLabelAr,
} from './rules/labels.js'
export type { CompletenessParameterName } from './rules/labels.js'
export { RULE_SET_STATUS_LABEL_AR, RULE_SET_STATUSES } from './rules/status.js'
export type { RuleSetStatus } from './rules/status.js'
export {
  dryRunStartInputSchema,
  dryRunStartResponseSchema,
  dryRunJobResponseSchema,
  dryRunProgressEventSchema,
  dryRunReportResponseSchema,
} from './rules/dry-run-job.js'
export type { DryRunStartResponse, DryRunJobResponse, DryRunProgressEvent } from './rules/dry-run-job.js'

export {
  MONEY_PARAMETER_BOUNDS,
  moneyBoundPhraseAr,
  moneyBoundViolation,
  moneyParameterBound,
} from './rules/parameter-bounds.js'
export type { MoneyParameterBound } from './rules/parameter-bounds.js'

export {
  activationPreviewQuerySchema,
  dryRunReportQuerySchema,
  ruleSetActivationSchema,
  ruleSetListQuerySchema,
  ruleTemplateListQuerySchema,
  siteProfileCloneSchema,
  siteProfileListQuerySchema,
  tagListQuerySchema,
  tagMemberListQuerySchema,
} from './rules/queries.js'
export type {
  ActivationPreview,
  ActivationPreviewQuery,
  DryRunReportQuery,
  RuleSetActivationInput,
  RuleSetListQuery,
  RuleTemplateListQuery,
  SiteProfileCloneInput,
  SiteProfileListQuery,
  TagListQuery,
  TagMemberListQuery,
} from './rules/queries.js'

export {
  TAG_SUBJECT_KINDS,
  TAG_SYSTEM_KINDS,
  closeTagMembershipSchema,
  createTagMembershipSchema,
  createTagSchema,
  updateTagSystemKindSchema,
} from './rules/tags.js'
export type {
  CloseTagMembershipInput,
  CreateTagInput,
  CreateTagMembershipInput,
  TagSubjectKind,
  TagSystemKind,
  UpdateTagSystemKindInput,
} from './rules/tags.js'
export { TRACE_LAYER_BY_KIND, TRACE_STEP_KINDS, toDisplayTrace } from './rules/trace.js'
export type { ResolutionTrace, ResolutionTraceStep, TraceStepKind } from './rules/trace.js'

export {
  TEMPLATE_CURRENT_VERSION,
  TEMPLATE_PARAMETER_SCHEMAS,
  TEMPLATE_SCHEMAS_BY_CODE,
  DAILY_WAGE_DAY_DIVISORS,
  PAY_MODEL_CODES,
  PAY_MODEL_TEMPLATE_SCHEMAS,
  allowanceProrationParameters,
  billingOtParameters,
  billingRecognitionParameters,
  classificationSourceParameters,
  correctionPolicyParameters,
  EOS_WAGE_BASES,
  EOS_WAGE_BASE_LABEL_AR,
  eosParameters,
  fingerprintExemptPolicyParameters,
  fingerprintExemptPolicySeedParameters,
  gracePolicyParameters,
  holidayAllowanceParameters,
  incomeTaxParameters,
  absencePolicyParameters,
  INCOMPLETE_DAY_TREATMENTS,
  LATENESS_COUNT_MODES,
  latenessPolicyParameters,
  leavePolicyParameters,
  midnightPhParameters,
  otAuthorizationParameters,
  otRuleParameters,
  payModelAllOrProrateParameters,
  payModelDailyWageParameters,
  payModelFlatCycleParameters,
  payModelLumpSumParameters,
  payModelMonthlyParameters,
  payModelParameters,
  payModelParametersFor,
  payModelShiftsParameters,
  payTemplateSchemaFor,
  phMultiplierParameters,
  qualifyingDayParameters,
  QUEUE_KINDS_BLOCKING_CLOSE,
  queueSlaKindOverride,
  queueSlaParameters,
  resolveQueueSla,
  restDayMultiplierParameters,
  restProrationParameters,
  ROUNDING_APPLIED_AT,
  ROUNDING_GRANULARITIES,
  LEGACY_UNCONFIRMED_ROUNDING_DEFAULT_NOTE,
  isLegacyUnconfirmedSystemRoundingDefault,
  roundingParameters,
  ROUNDING_STEP_SECONDS,
  ssAllocationParameters,
  ssPolicyParameters,
  templateEnabled,
  templateMoney,
  templateSchemaFor,
  transitionDayParameters,
} from './rules/templates/index.js'
export type {
  AllowanceProrationParameters,
  BillingOtParameters,
  BillingRecognitionParameters,
  ClassificationSourceParameters,
  CorrectionPolicyParameters,
  EosParameters,
  EosWageBase,
  FingerprintExemptPolicyParameters,
  GracePolicyParameters,
  HolidayAllowanceParameters,
  IncomeTaxParameters,
  AbsencePolicyParameters,
  IncompleteDayTreatment,
  LatenessCountMode,
  LatenessPolicyParameters,
  LeavePolicyParameters,
  MidnightPhParameters,
  OtAuthorizationParameters,
  OtRuleParameters,
  PayModelAllOrProrateParameters,
  PayModelCode,
  PayModelDailyWageParameters,
  PayModelFlatCycleParameters,
  PayModelLumpSumParameters,
  PayModelMonthlyParameters,
  PayModelParameters,
  PayModelShiftsParameters,
  PhMultiplierParameters,
  QualifyingDayParameters,
  QueueSlaKindOverride,
  QueueSlaParameters,
  ResolvedQueueSla,
  RestDayMultiplierParameters,
  RestProrationParameters,
  RoundingAppliedAt,
  RoundingGranularity,
  RoundingParameters,
  SsAllocationParameters,
  SsPolicyParameters,
  TransitionDayParameters,
} from './rules/templates/index.js'

// ------------------------------------------------------------------ phase 1
//
// The resource contracts of the org, lookups, identity, onboarding and users modules
// (phase-1 spec §4). `common.ts` is the shared-primitive module these five build on;
// only the names that mean something on their own are re-exported here — `id`, `code`,
// `nameAr` and `nameEn` stay inside the package, because a schema called `id` in a
// consumer's import list is a schema nobody can read at the call site.

export {
  ATTENDANCE_TYPES,
  LUMP_SUM_ATTENDANCE_TYPE,
  PAY_RATE_KINDS,
  PAY_RATE_KIND_FOR_ATTENDANCE_TYPE,
  PAY_RATE_KIND_LABEL_AR,
  overtimeEligibilityAllowed,
  requiredPayRateKind,
  SS_EMPLOYEE_RATE,
  SS_EMPLOYER_RATE,
  SS_MIN_DAYS,
  dateString,
  moneyString,
  periodString,
  positiveMoneyString,
  reasonText,
  secondsObject,
  timeString,
  validitySchema,
} from './common.js'
export type { AttendanceType, PayRateKind, SecondsObject, Validity } from './common.js'

export {
  CLIENT_STATUSES,
  CORRECTION_POLICIES,
  HOUR_CLASSES,
  PRICE_LIST_ITEM_CHANGES,
  PRICE_LIST_STATUSES,
  SPECIAL_MONTH_BILLING_FACES,
  SPECIAL_MONTH_BILLING_FACE_LABEL_AR,
  WORK_PACKAGE_STATUSES,
  clientListQuerySchema,
  clonePriceListSchema,
  closeDepartmentSchema,
  commercialContractSuccessorSchema,
  commercialContractListQuerySchema,
  commercialContractVersionListQuerySchema,
  createClientSchema,
  createCommercialContractSchema,
  createDepartmentSchema,
  createPriceListSchema,
  createSiteSchema,
  createWorkPackageSchema,
  departmentListQuerySchema,
  priceListItemListQuerySchema,
  priceListListQuerySchema,
  priceListItemSchema,
  priceListItemsSchema,
  updateClientSchema,
  updateCommercialContractSchema,
  updateDepartmentSchema,
  updatePriceListSchema,
  updateSiteSchema,
  updateWorkPackageSchema,
  workPackageListQuerySchema,
  siteListQuerySchema,
} from './org.js'
export type {
  ClientRow,
  ClientStatus,
  ClientListQuery,
  ClonePriceListInput,
  CloseDepartmentInput,
  CommercialContractRow,
  CommercialContractListQuery,
  CommercialContractVersionListQuery,
  CommercialContractSuccessorInput,
  CorrectionPolicy,
  CreateClientInput,
  CreateCommercialContractInput,
  CreateDepartmentInput,
  CreatePriceListInput,
  CreateSiteInput,
  CreateWorkPackageInput,
  DepartmentRow,
  DepartmentListQuery,
  HourClass,
  PriceListItemChange,
  PriceListItemListQuery,
  PriceListItemDiffRow,
  PriceListItemInput,
  PriceListItemRow,
  PriceListItemsInput,
  PriceListRow,
  PriceListListQuery,
  PriceListStatus,
  SiteRow,
  SiteListQuery,
  SpecialMonthBillingFace,
  UpdateClientInput,
  UpdateCommercialContractInput,
  UpdateDepartmentInput,
  UpdatePriceListInput,
  UpdateSiteInput,
  UpdateWorkPackageInput,
  WorkPackageRow,
  WorkPackageStatus,
  WorkPackageListQuery,
} from './org.js'

export {
  ALLOWANCE_TYPE_KINDS,
  LOOKUP_CREATE_SCHEMAS,
  LOOKUP_ENTITY_BY_KIND,
  LOOKUP_KINDS,
  LOOKUP_REASON_DOMAIN_BY_KIND,
  LOOKUP_ROW_SCHEMAS,
  LOOKUP_UPDATE_SCHEMAS,
  SETTLEMENT_SIGNS,
  allowanceTypeRowSchema,
  archiveLookupSchema,
  bankRowSchema,
  gradeListQuerySchema,
  contractTypeRowSchema,
  exchangeHouseRowSchema,
  createAllowanceTypeSchema,
  createBankSchema,
  createContractTypeSchema,
  createGradeSchema,
  createJobTitleGradeRateSchema,
  createJobTitleSchema,
  createNationalitySchema,
  createExchangeHouseSchema,
  createNonLaborKindSchema,
  createSettlementCategorySchema,
  gradeRowSchema,
  jobTitleGradeRateRowSchema,
  jobTitleListQuerySchema,
  jobTitleRowSchema,
  lookupRowMetaSchema,
  lookupListQuerySchema,
  nationalityRowSchema,
  nonLaborKindRowSchema,
  createReasonListItemSchema,
  reasonListItemRowSchema,
  updateReasonListItemSchema,
  settlementCategoryRowSchema,
  swiftCode,
  updateAllowanceTypeSchema,
  updateBankSchema,
  updateContractTypeSchema,
  updateExchangeHouseSchema,
  updateGradeSchema,
  updateJobTitleSchema,
  updateNationalitySchema,
  updateNonLaborKindSchema,
  updateSettlementCategorySchema,
  rateListQuerySchema,
} from './lookups.js'
export type {
  AllowanceTypeKind,
  AllowanceTypeRow,
  ArchiveLookupInput,
  BankRow,
  ContractTypeRow,
  ExchangeHouseRow,
  CreateAllowanceTypeInput,
  CreateBankInput,
  CreateContractTypeInput,
  CreateGradeInput,
  CreateJobTitleGradeRateInput,
  CreateJobTitleInput,
  CreateNationalityInput,
  CreateExchangeHouseInput,
  CreateNonLaborKindInput,
  CreateSettlementCategoryInput,
  GradeRow,
  GradeListQueryInput,
  JobTitleGradeRateRow,
  JobTitleListQueryInput,
  JobTitleRow,
  LookupKind,
  LookupListQueryInput,
  LookupRowMeta,
  NationalityRow,
  NonLaborKindRow,
  CreateReasonListItemInput,
  ReasonListItemRow,
  ReasonLookupKind,
  UpdateReasonListItemInput,
  SettlementCategoryRow,
  SettlementSign,
  RateListQueryInput,
  UpdateAllowanceTypeInput,
  UpdateBankInput,
  UpdateContractTypeInput,
  UpdateExchangeHouseInput,
  UpdateGradeInput,
  UpdateJobTitleInput,
  UpdateNationalityInput,
  UpdateNonLaborKindInput,
  UpdateSettlementCategoryInput,
} from './lookups.js'

export {
  CONTRACT_ALLOWANCE_SCOPE_LABEL_AR,
  CONTRACT_ALLOWANCE_SCOPE_TYPES,
  CONTRACT_OVERLAP_CODES,
  CONTRACT_OVERLAP_LABEL_AR,
  CONTRACT_STATUSES,
  IDENTIFIER_KINDS,
  MASKABLE_CONTRACT_FIELDS,
  MASKABLE_PERSON_FIELDS,
  MERGE_CANDIDATE_STATUSES,
  MERGE_MATCH_SIGNALS,
  PERSON_GENDERS,
  PERSON_STATUSES,
  REASONED_PERSON_FIELDS,
  RESOLVE_STATUSES,
  amendContractAllowanceSchema,
  amendContractSchema,
  correctContractDeviceWorkCodeSchema,
  closeContractSchema,
  contractListQuerySchema,
  contractChangesSchema,
  contractShapeIssues,
  createContractAllowanceSchema,
  createContractSchema,
  createIdentifierSchema,
  createPersonSchema,
  endContractAllowanceSchema,
  exemptConflictListQuerySchema,
  exemptConflictListResponseSchema,
  exemptConflictRowSchema,
  employmentContractWorkPackageOptionSchema,
  employmentContractWorkPackageOptionsQuerySchema,
  EXEMPT_CONFLICT_REASONS,
  financialAccountResponseSchema,
  financialAccountSuspenseSchema,
  mergeExecuteSchema,
  mergePreviewSchema,
  mergeCandidateListQuerySchema,
  personContractListQuerySchema,
  personIdentifierListQuerySchema,
  personListQuerySchema,
  resolveIdentitySchema,
  resolveResultSchema,
  setPrimaryContractSchema,
  updateIdentifierValiditySchema,
  updatePersonSchema,
  voidContractAllowanceSchema,
} from './identity.js'
export type {
  AmendContractAllowanceInput,
  AmendContractInput,
  CorrectContractDeviceWorkCodeInput,
  CloseContractInput,
  ContractAllowanceReadRow,
  ContractAllowanceScopeType,
  ContractChanges,
  ContractListQueryInput,
  ContractOverlapCode,
  ContractOverlapRef,
  ContractStatus,
  CreateContractAllowanceInput,
  CreateContractInput,
  CreateIdentifierInput,
  CreatePersonInput,
  EmploymentContractRow,
  EndContractAllowanceInput,
  VoidContractAllowanceInput,
  ExemptConflictListQuery,
  ExemptConflictListResponse,
  ExemptConflictRowShape,
  EmploymentContractWorkPackageOption,
  EmploymentContractWorkPackageOptionsQuery,
  EmploymentContractWorkPackageOptionsResponse,
  FinancialAccountResponse,
  IdentifierKind,
  Maskable,
  MaskableContractField,
  MaskablePersonField,
  ReasonedPersonField,
  MaskedMap,
  MaskedValue,
  MergeCandidateRow,
  MergeCandidateListQuery,
  MergeCandidateStatus,
  MergeExecuteInput,
  MergeMatchSignal,
  MergeMoverPreview,
  MergePreviewInput,
  MergePreviewResult,
  PersonGender,
  PersonIdentifierRow,
  CreatedIdentifierRow,
  PersonIdentifierListQuery,
  PersonListRow,
  PersonListQueryInput,
  PersonRow,
  PersonStatus,
  ResolveIdentityInput,
  ResolveResult,
  ResolveStatus,
  SetPrimaryContractInput,
  UpdateIdentifierValidityInput,
  UpdatePersonInput,
} from './identity.js'

export {
  DISBURSEMENT_CHANNELS,
  DOCUMENT_KINDS,
  MOBILIZATION_BATCH_STATUSES,
  MOBILIZATION_BATCH_STATUS_LABEL_AR,
  MOBILIZATION_INVALID_REASONS,
  MOBILIZATION_MATCH_KEYS,
  MOBILIZATION_MAX_BACKDATE_DAYS,
  MOBILIZATION_OUTCOMES,
  MOBILIZATION_PAY_RATE_KIND,
  OCR_SUGGESTION_FIELDS,
  ONBOARDING_ACTION_LABEL_AR,
  ONBOARDING_ACTIONS,
  ONBOARDING_ENTITY_LABEL_AR,
  ONBOARDING_ENTITY_TYPES,
  ONBOARDING_STATUSES,
  ONBOARDING_STATUS_LABEL_AR,
  SIGHTING_STATUS_LABEL_AR,
  SIGHTING_STATUSES,
  approveOnboardingSchema,
  beneficiarySwift,
  commitMobilizationBatchSchema,
  createMobilizationBatchSchema,
  createOnboardingSchema,
  disbursementProfileSchema,
  disbursementHistoryQuerySchema,
  dismissBadgeSightingSchema,
  ibanString,
  badgeReprocessOutcomeSchema,
  mapBadgeSightingResultSchema,
  mapBadgeSightingSchema,
  markForeignBadgeSightingSchema,
  mobilizationCommitResultSchema,
  mobilizationCommitRowSchema,
  mobilizationPreviewCountsSchema,
  mobilizationPreviewSchema,
  mobilizationRowPreviewSchema,
  mobilizationRowSchema,
  ocrSuggestionSchema,
  ocrSuggestionsSchema,
  onboardingDraftSchema,
  onboardingCandidateSchema,
  onboardingCandidatesQuerySchema,
  onboardingCandidatesResponseSchema,
  onboardingListQuerySchema,
  personDocumentSchema,
  personDocumentsQuerySchema,
  readinessSchema,
  rejectOnboardingSchema,
  submitOnboardingSchema,
  unresolvedBadgeListQuerySchema,
  unresolvedBadgeSightingSchema,
  updateOnboardingSchema,
  uploadDocumentSchema,
  upsertDisbursementProfileSchema,
  walletPhone,
} from './onboarding.js'
export type {
  ApproveOnboardingInput,
  CommitMobilizationBatchInput,
  CreateMobilizationBatchInput,
  CreateOnboardingInput,
  DisbursementChannel,
  DisbursementProfile,
  DismissBadgeSightingInput,
  DocumentKind,
  MapBadgeSightingInput,
  MarkForeignBadgeSightingInput,
  MobilizationBatchStatus,
  MobilizationCommitResult,
  MobilizationCommitRow,
  MobilizationInvalidReason,
  MobilizationMatchKey,
  MobilizationOutcome,
  MobilizationPreview,
  MobilizationPreviewCounts,
  MobilizationRow,
  MobilizationRowPreview,
  OcrSuggestion,
  OcrSuggestionField,
  OcrSuggestions,
  OnboardingDraft,
  OnboardingCandidate,
  OnboardingAction,
  OnboardingEntityType,
  OnboardingListQuery,
  OnboardingStatus,
  PersonDocument,
  Readiness,
  RejectOnboardingInput,
  SightingStatus,
  SubmitOnboardingInput,
  UnresolvedBadgeListQuery,
  BadgeReprocessOutcome,
  MapBadgeSightingResult,
  UnresolvedBadgeSighting,
  UpdateOnboardingInput,
  UploadDocumentInput,
  UpsertDisbursementProfileInput,
  DisbursementHistoryQuery,
  PersonDocumentsQuery,
} from './onboarding.js'

export {
  ESS_ROLE_CODE,
  FIELD_VISIBILITIES,
  SCOPE_KINDS,
  USER_STATUSES,
  acceptInvitationSchema,
  createDelegationSchema,
  dataScopeGrantSchema,
  dataScopeRowSchema,
  deactivateUserSchema,
  delegationRowSchema,
  delegationsQuerySchema,
  externalRepRowSchema,
  externalUsersQuerySchema,
  fieldVisibilityRowSchema,
  fieldVisibilityQuerySchema,
  inviteUserSchema,
  linkUserPersonSchema,
  offboardUserSchema,
  reactivateUserSchema,
  reverifyUserSchema,
  revokeDelegationSchema,
  roleRowSchema,
  rolesQuerySchema,
  roleGrantSchema,
  scopeRefSchema,
  setFieldVisibilitySchema,
  setUserRolesSchema,
  setUserScopesSchema,
  userRoleRowSchema,
  userRowSchema,
  usersQuerySchema,
} from './users.js'
export type {
  AcceptInvitationInput,
  CreateDelegationInput,
  DataScopeGrant,
  DataScopeRow,
  DeactivateUserInput,
  DelegationRow,
  DelegationsQuery,
  ExternalRepRow,
  ExternalUsersQuery,
  FieldVisibility,
  FieldVisibilityRow,
  FieldVisibilityQuery,
  InviteUserInput,
  LinkUserPersonInput,
  OffboardUserInput,
  ReactivateUserInput,
  ReverifyUserInput,
  RevokeDelegationInput,
  RoleRow,
  RolesQuery,
  RoleGrant,
  ScopeKind,
  ScopeRef,
  SetFieldVisibilityInput,
  SetUserRolesInput,
  SetUserScopesInput,
  UserRoleRow,
  UserRow,
  UserStatus,
  UsersQuery,
} from './users.js'

// ------------------------------------------------------------------ phase 2
//
// Rostering (phase-2 spec §1 and §2): shift types with a handover moment, cycle
// definitions and the generator, patterns whose identity is (code, site/department,
// period), dated assignment segments, the flip and its transition day, special periods as
// dated windows, holidays on two levels, the client's declared roster, and the two
// projections.
//
// `rostering/index.ts` is re-exported wholesale, the way `rules/templates` is, because the
// surface is one module in the PRD's own terms and splitting it across eleven blocks here
// would only make the next phase's addition harder to see.
//
// Note what is NOT here: any schema that WRITES a projection. `RequiredHours` and
// `RosterHours` are distinct branded types on `Hours`, they are minted in exactly two
// functions, and `/required-hours`, `/roster-hours` and `/transition-days` are GET-only
// (PRD-INV-2, PRD-INV-22).

export * from './rostering/index.js'

// ------------------------------------------------------------------ phase 3
//
// Attendance (phase-3 spec §1 and §2): the two real punch exports and their cleaning, the
// pair with its EXACT seconds and its entry day, the record with what the machine said and
// what is payable, the T-1 grid at 456 × 31, the twenty-kind review queue with a due date
// and an escalation, overtime authorisation and the document that makes it exist, the
// device registry that gives a punch its site, and the offline outbox.
//
// Re-exported wholesale for `rostering`'s reason: the surface is one module in the PRD's
// own terms, and eight blocks here would only make phase 4's addition harder to see.
//
// Note what is NOT here, and what it costs to get it wrong. Nothing rounds: `punch_pair`
// carries a duration the database CHECKs against the two instants, and the ONE rounding in
// this phase is `payable_seconds`, which a trigger refuses to let anything but the payable
// layer move (PD-110). Nothing prices: the classification buckets and the
// authorised/unauthorised split are phase 4's, and the grid's row totals carry them as NULL
// so a screen renders «—» rather than a zero somebody could believe.

export * from './attendance/index.js'

// ------------------------------------------------------------------ phase 4
//
// Classification (phase-4 spec §1, §2.10 and §4): the BR-1 buckets in integer
// seconds with the continuity invariant asserted at the edge, the `DayInput` every
// classification source is handed, the closed vocabularies migrations 0400–0402
// CHECK against, the classification trace step kinds, and the wire schemas of the
// `/classification/*` endpoints — rows mirroring the DDL, the midnight decision,
// the run, and the summary that states its `total_row_count` (INV-9).
//
// Note what is NOT here: `Money`. Nothing in this module prices — the midnight
// choice is priced in multiplier-weighted hours and JOD arrives through phase 5's
// `ClassificationPricer` as an opaque payload (spec §8). The phase-3 banner above
// made the same promise for the buckets' inputs; this module keeps it for the
// buckets themselves.

export * from './classification/index.js'

// ------------------------------------------------------------------ phase 5
//
// Payroll (phase-5 spec §1 and §4): the closed vocabularies the DDL CHECKs, the row
// schemas mirroring migrations 0500–0511 column for column, the per-channel
// `channel_data` schemas, and the wire schemas of every payroll route. Money and rates
// cross the wire as decimal STRINGS, durations as integer seconds (INV-5);
// `net_payable` has its own 2-dp schema (PRD-INV-6); every list states its
// `total_row_count` (INV-9).
//
// Note what is NOT here: no evaluator, no price. The pay-model, SS, tax and EOS
// arithmetic is api/src's (T06–T17); this module describes the shapes it reads and
// writes, exactly as the classification module described its buckets before the
// pricer existed.

export * from './payroll/index.js'

// ------------------------------------------------------------------ phase 6
//
// Workflow and portals (phase-6 spec §1, §2 and §4): approval chains and stations, the
// one-subject act/reject path, bulk approval (approve-all-except-flagged), the
// client-station workflow steps are part of the shared daily-sheet chain, notifications (the only
// channel), close policy (owner/timing, never hard-coded), and the client/employee
// portal shapes. Row schemas mirror migrations 0601–0607 column for column; the
// advance/leave shapes the employee portal surfaces are phase 5's, reused unchanged.
//
// Note what is NOT here: no routes, no services, and no NEW `SameActor`/`BlockingItems`
// — PD-458 reuses phase 5's (`errors.ts`) for the close-policy segregation and blocker
// gate rather than naming second codes for the same two refusals.

export * from './workflow/index.js'

// ------------------------------------------------------------------ phase 7
//
// Billing (phase-7 spec §1, §2 and §4): the closed vocabularies migrations 0701–0708
// CHECK against, the row schemas mirroring those tables column for column (including the
// `invoice_template.layout` JSONB and the R-6 money columns), and the wire schemas of
// every billing route. Money and rates cross the wire as decimal STRINGS, durations as
// integer SECONDS (INV-5); every list states its `total_row_count` and `totals` (INV-9).
//
// Note what is NOT here: no resolver, no pricer, no truncation. `api/src/money/billing`
// owns the §2.2 rate precedence, the §2.3 bucket-to-class mapping and the ONE
// `amounts.ts` truncation file (R-6); this module describes only the shapes it reads and
// writes, exactly as the classification and payroll modules did before their services
// existed.

export * from './billing/index.js'

// ------------------------------------------------------------------ phase 8
//
// Reporting definitions and migration plans are public contract surfaces: table rows,
// validation schemas and request/response shapes stay shared by API and app.
export * from './reporting/index.js'
export * from './migration/index.js'
