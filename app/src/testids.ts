/**
 * Stable selectors shared by the app, its Vitest guard, and the Playwright helpers.
 * Keep the values in English and name the business control, never its visible label.
 */
export type TestIdProps = {
  'data-testid'?: string
  'data-row-key'?: string
  'data-col-key'?: string
}

export function screenToken(screenId: string): string {
  return screenId.toLowerCase().replaceAll('-', '')
}

export function screenTestId(screenId: string): string {
  return `screen-${screenToken(screenId)}`
}

/** Stable child selector for a compound control; child names and values are English business keys. */
export function childTestId(parentTestId: string, child: string): string {
  return `${parentTestId}-${child}`
}

/** Stable option selector for a tab/segment whose value is a business key. */
export function optionTestId(parentTestId: string, value: string): string {
  return childTestId(parentTestId, `option-${value}`)
}

export const DIALOG_TESTIDS = { confirm: 'dialog-confirm', cancel: 'dialog-cancel' } as const

export const TESTIDS = {
  toast: 'toast',
  dialog: {
    ...DIALOG_TESTIDS,
    helpHint: 'dialog-help-hint',
    screenHelp: 'dialog-screen-help', invitationLink: 'dialog-invitation-link', tagMembership: 'dialog-tag-membership',
  },
  login: {
    screen: 'screen-login', realm: 'login-realm', username: 'login-username', password: 'login-password',
    submit: 'login-submit', error: 'login-error', devSuperAdmin: 'login-dev-super-admin', devHr: 'login-dev-hr',
  },
  a2: {
    clientFilter: 'a2-client-filter', siteSearch: 'a2-site-search', statusFilter: 'a2-status-filter',
    allDepartments: 'a2-status-all', openDepartments: 'a2-status-open', closedDepartments: 'a2-status-closed', error: 'a2-error',
    addSite: 'a2-add-site', row: 'a2-row', edit: 'a2-edit', departments: 'a2-departments',
    siteName: 'a2-site-name', client: 'a2-client', siteCode: 'a2-site-code', save: 'a2-save', cancel: 'a2-cancel',
    siteNameEn: 'a2-site-name-en', siteLocation: 'a2-site-location', siteLatitude: 'a2-site-latitude',
    siteLongitude: 'a2-site-longitude', siteProfile: 'a2-site-profile', departmentCloseDate: 'a2-department-close-date',
    departmentCloseReason: 'a2-department-close-reason', departmentCode: 'a2-department-code',
    departmentName: 'a2-department-name', departmentNameEn: 'a2-department-name-en', costCentre: 'a2-cost-centre',
    departmentOpenDate: 'a2-department-open-date', departmentOutsideContract: 'a2-department-outside-contract',
    newSiteDialog: 'dialog-new-site', newDepartmentDialog: 'dialog-new-department', closeDepartmentDialog: 'dialog-close-department',
    inspectorDialog: 'dialog-site-inspector', pricingOutsideContract: 'a2-pricing-outside-contract',
    pricingList: 'a2-pricing-list', closeInspector: 'a2-close-inspector', closeDepartment: 'a2-close-department', pager: 'a2-pager',
    changeProfile: 'a2-change-profile', profileDialog: 'dialog-site-profile', profileSelect: 'a2-profile-select',
    profileReason: 'a2-profile-reason', confirmProfile: 'a2-confirm-profile', cancelProfile: 'a2-cancel-profile',
  },
  a3: {
    create: 'a3-create', dialog: 'dialog-a3-create', client: 'a3-client', contract: 'a3-commercial-contract',
    name: 'a3-name', poNumber: 'a3-po-number', validFrom: 'a3-valid-from', validTo: 'a3-valid-to',
    budget: 'a3-budget', status: 'a3-status', submit: 'a3-submit',
  },
  a1: {
    row: 'a1-row', clientSearch: 'a1-client-search', addClient: 'a1-add-client', clientDialog: 'dialog-a1-client',
    clientCode: 'a1-client-code', clientNameAr: 'a1-client-name-ar', clientNameEn: 'a1-client-name-en',
    saveClient: 'a1-save-client', createContract: 'a1-create-contract', contractDialog: 'dialog-a1-contract',
    contractCode: 'a1-contract-code', contractValidFrom: 'a1-contract-valid-from',
    contractValidTo: 'a1-contract-valid-to', contractPriceList: 'a1-contract-price-list', saveContract: 'a1-save-contract',
    createSuccessor: 'a1-create-successor', successorDialog: 'dialog-a1-successor',
    successorEffectiveFrom: 'a1-successor-effective-from', saveSuccessor: 'a1-save-successor',
  },
  a4: {
    row: 'a4-row', activate: 'a4-activate', activationDialog: 'dialog-a4-activation',
    confirmActivation: 'a4-confirm-activation', grade: 'a4-grade',
  },
  a7: {
    create: 'a7-create', createDialog: 'dialog-a7-create', code: 'a7-code', name: 'a7-name',
    annualEntitlement: 'a7-annual-entitlement', accrualRule: 'a7-accrual-rule', createWindowKind: 'a7-create-window-kind',
    balanceCap: 'a7-balance-cap', carriesOver: 'a7-carries-over', expiresWithContractYear: 'a7-expires-with-contract-year',
    requiresDocument: 'a7-requires-document', countsTowardRest: 'a7-counts-toward-rest', directGrant: 'a7-direct-grant',
    saveType: 'a7-save-type', saveTiers: 'a7-save-tiers', addTier: 'a7-add-tier', tierFrom: 'a7-tier-from',
    tierTo: 'a7-tier-to', tierPercentage: 'a7-tier-percentage', tierCondition: 'a7-tier-condition',
    tierEvidence: 'a7-tier-evidence', tierRemove: 'a7-tier-remove', createAddTier: 'a7-create-add-tier',
    createTierFrom: 'a7-create-tier-from', createTierTo: 'a7-create-tier-to', createTierPercentage: 'a7-create-tier-percentage',
    createTierCondition: 'a7-create-tier-condition', createTierEvidence: 'a7-create-tier-evidence',
    createTierRemove: 'a7-create-tier-remove', createTierErrors: 'a7-create-tier-errors',
  },
  a8: {
    year: 'a8-year', calendar: 'a8-calendar', addCalendar: 'a8-add-calendar', addHoliday: 'a8-add-holiday',
    row: 'a8-row', holidayRow: 'a8-row', publicHolidayDay: (date: string) => `a8-public-holiday-day-${date}`,
    calendarYear: 'a8-calendar-year', holidayDate: 'a8-holiday-date', holidayName: 'a8-holiday-name',
    holidayType: 'a8-holiday-type', saveHoliday: 'a8-save-holiday', confirm: 'a8-confirm',
    archiveFilter: 'a8-archive-filter', search: 'a8-search', newCalendarDialog: 'dialog-new-calendar',
    newHolidayDialog: 'dialog-new-holiday', selectedConfirm: 'a8-confirm-selected', clearSelection: 'a8-clear-selection',
    holidayDays: 'a8-holiday-days', error: 'a8-error',
    archiveYear: 'a8-archive-year', archiveHoliday: 'a8-archive-holiday', confirmArchive: 'a8-confirm-archive',
    impactDialog: 'dialog-holiday-impact', selection: 'a8-select-holiday', selectAll: 'a8-select-all', treatment: 'a8-billing-treatment', cell: 'a8-cell',
    recognition: 'a8-recognition',
    pager: 'a8-pager', unarchive: 'a8-unarchive', unconfirm: 'a8-unconfirm', confirmBlock: 'a8-confirm-holiday', archive: 'a8-archive',
  },
  a9: {
    newRuleSet: 'a9-new-rule-set', row: 'a9-row', dryRunPeriod: 'a9-dry-run-period', dryRun: 'a9-dry-run', dryRunProgress: 'a9-dry-run-progress',
    compare: 'a9-compare', activate: 'a9-activate', retire: 'a9-retire', versionTabs: 'a9-version-tabs',
    activationReason: 'a9-activation-reason', effectiveFrom: 'a9-effective-from', recomputePreview: 'a9-recompute-preview', activationRefusal: 'a9-activation-refusal', confirmActivation: 'a9-confirm-activation',
    retirementReason: 'a9-retirement-reason', confirmRetirement: 'a9-confirm-retirement',
    newRuleSetDialog: 'dialog-new-rule-set', activationDialog: 'dialog-activate-rule-set', retirementDialog: 'dialog-retire-rule-set',
    fork: 'a9-fork', rebase: 'a9-rebase', pager: 'a9-pager', dryRunRow: 'a9-row', versionList: 'a9-version-list',
  },
  a10: {
    row: 'a10-row',
    ruleKind: 'a10-rule-kind', ruleSet: 'a10-rule-set', priority: 'a10-priority', name: 'a10-rule-name',
    description: 'a10-description', targetScope: 'a10-target-scope', conditionAttribute: 'a10-condition-attribute',
    conditionOperator: 'a10-condition-operator', conditionValue: 'a10-condition-value', addCondition: 'a10-add-condition',
    removeCondition: 'a10-remove-condition', addGroup: 'a10-add-group', parameters: 'a10-parameters',
    save: 'a10-save', archive: 'a10-archive', confirmArchive: 'a10-confirm-archive', cancelArchive: 'a10-cancel-archive',
    template: 'a10-template', notes: 'a10-notes', conditionRow: 'a10-row', groupRow: 'a10-row', error: 'a10-error',
    groupAll: 'a10-group-all', groupAny: 'a10-group-any', removeGroup: 'a10-remove-group', conditionOption: 'a10-condition-option',
    conditionFrom: 'a10-condition-from', conditionTo: 'a10-condition-to',
    parameterRow: 'a10-row', parameterCell: 'a10-cell', parameterValue: 'a10-parameter-value', parameterField: 'a10-parameter-field',
    addParameterRow: 'a10-add-parameter-row', removeParameterRow: 'a10-remove-parameter-row',
    archiveDialog: 'dialog-archive-rule',
    // PD-673 R9 / §12.0b A-9/A-10 — the warning and the reason it makes mandatory.
    exemptPolicyWarning: 'a10-exempt-policy-warning', exemptPolicyReason: 'a10-exempt-policy-reason',
  },
  a11: {
    row: 'a11-row', profileSearch: 'a11-profile-search', clone: 'a11-clone', parameters: 'a11-parameters',
    cloneName: 'a11-clone-name', cloneReason: 'a11-clone-reason', confirmClone: 'a11-confirm-clone',
    cancelClone: 'a11-cancel-clone', closeParameters: 'a11-close-parameters', cloneDialog: 'dialog-clone-profile',
    parametersDialog: 'dialog-profile-parameters', applyToSite: 'a11-apply-to-site', pager: 'a11-pager', error: 'a11-error',
    applyDialog: 'dialog-apply-profile', applySite: 'a11-apply-site', applyReason: 'a11-apply-reason',
    confirmApply: 'a11-confirm-apply', cancelApply: 'a11-cancel-apply',
  },
  a12: {
    categoryFilter: 'a12-category-filter', onlyBlocking: 'a12-only-blocking', row: 'a12-row',
    acknowledge: 'a12-acknowledge', rerun: 'a12-rerun', blockingCount: 'a12-blocking-count', openEditor: 'a12-open-editor', error: 'a12-error',
  },
  a13: {
    tabs: 'a13-tabs', usersTab: 'a13-users-tab', rolesTab: 'a13-roles-tab', grantsTab: 'a13-grants-tab',
    userSearch: 'a13-user-search', realmFilter: 'a13-realm-filter', invite: 'a13-invite', row: 'a13-row', userRow: 'a13-row',
    editGrants: 'a13-edit-grants', deactivate: 'a13-deactivate', reactivate: 'a13-reactivate',
    inviteName: 'a13-invite-name', inviteLogin: 'a13-invite-login', inviteEmail: 'a13-invite-email',
    inviteRole: 'a13-invite-role', submitInvite: 'a13-submit-invite', cancelInvite: 'a13-cancel-invite',
    invitePerson: 'a13-invite-person',
    linkPerson: 'a13-link-person', linkPersonPicker: 'a13-link-person-picker',
    linkPersonReason: 'a13-link-person-reason', confirmLinkPerson: 'a13-confirm-link-person',
    cancelLinkPerson: 'a13-cancel-link-person', linkPersonDialog: 'dialog-link-person',
    deactivateReason: 'a13-deactivate-reason', confirmDeactivate: 'a13-confirm-deactivate',
    reactivateReason: 'a13-reactivate-reason', confirmReactivate: 'a13-confirm-reactivate',
    statusFilter: 'a13-status-filter', fieldRole: 'a13-field-role', fieldVisibility: 'a13-field-visibility',
    fieldsReason: 'a13-fields-reason', saveFields: 'a13-save-fields', resendInvite: 'a13-resend-invite', error: 'a13-error',
    deactivateDialog: 'dialog-deactivate-user', reactivateDialog: 'dialog-reactivate-user', inviteDialog: 'dialog-invite-user', inviteError: 'a13-invite-error', linkPersonError: 'a13-link-person-error',
    pager: 'a13-pager', cancelDeactivate: 'a13-cancel-deactivate', cancelReactivate: 'a13-cancel-reactivate', cancelInviteButton: 'a13-cancel-invite',
    grantsDialog: 'dialog-a13-grants', grantRole: 'a13-grant-role', scopeKind: 'a13-scope-kind', scopeRef: 'a13-scope-ref',
    grantValidFrom: 'a13-grant-valid-from', grantValidTo: 'a13-grant-valid-to', grantReason: 'a13-grant-reason', saveGrants: 'a13-save-grants',
  },
  a17: {
    row: 'a17-row',
    createAuthorization: 'a17-create-authorization', authorizationRow: 'a17-row',
    unauthorisedRow: 'a17-row', targetMode: 'a17-target-mode', targetSite: 'a17-target-site',
    targetDepartment: 'a17-target-department', targetContract: 'a17-target-contract', targetPackage: 'a17-target-package',
    targetPerson: 'a17-target-person', validFrom: 'a17-valid-from', validTo: 'a17-valid-to',
    hourCeiling: 'a17-hour-ceiling', reason: 'a17-reason', reasonCode: 'a17-reason-code', note: 'a17-note', submit: 'a17-submit',
    revoke: 'a17-revoke', revokeReason: 'a17-revoke-reason', revokeNote: 'a17-revoke-note', confirmRevoke: 'a17-confirm-revoke',
    siteFilter: 'a17-site-filter', scopeFilter: 'a17-scope-filter', statusFilter: 'a17-status-filter', targetRequester: 'a17-requester',
    createDialog: 'dialog-create-authorization', revokeDialog: 'dialog-revoke-authorization', attachment: 'a17-attachment',
    pager: 'a17-pager', create: 'a17-create', cancelCreate: 'a17-cancel-create', cancelRevoke: 'a17-cancel-revoke', error: 'a17-error',
    reasonCodesLink: 'a17-reason-codes-link',
  },
  a19: {
    row: 'a19-row', stationRow: 'a19-row', slaHours: 'a19-sla-hours', escalationRole: 'a19-escalation-role',
    blocksClose: 'a19-blocks-close', save: 'a19-save', stationHours: 'a19-station-hours', stationRole: 'a19-station-escalation-role',
    overview: 'a19-queue-overview', pager: 'a19-pager', error: 'a19-error',
    ruleSetsLink: 'a19-rule-sets-link',
  },
  a21: {
    domainFilter: 'a21-domain-filter', addReason: 'a21-add-reason', row: 'a21-row',
    domain: 'a21-domain', customDomain: 'a21-custom-domain', code: 'a21-code', nameAr: 'a21-name-ar',
    nameEn: 'a21-name-en', requiresNote: 'a21-requires-note', requiresApproval: 'a21-requires-approval',
    save: 'a21-save', cancel: 'a21-cancel',
    error: 'a21-error', createDialog: 'dialog-create-reason-code', pager: 'a21-pager',
  },
  e1: {
    search: 'e1-search', siteFilter: 'e1-site-filter', statusFilter: 'e1-status-filter', addEmployee: 'e1-add-employee',
    row: 'e1-row', openEmployee: 'e1-open-employee', attendanceFilter: 'e1-attendance-filter', tagFilter: 'e1-tag-filter',
    pager: 'e1-pager', drawer: 'dialog-employee-summary', manageContracts: 'e1-manage-contracts', fullProfile: 'e1-full-profile', error: 'e1-error',
  },
  e2: {
    tabs: 'e2-tabs', row: 'e2-row', sectionTab: 'e2-section-tab', edit: 'e2-edit', save: 'e2-save', cancel: 'e2-cancel',
    contractRow: 'e2-row', tagRow: 'e2-row', addTag: 'e2-add-tag', endTag: 'e2-end-tag',
    editDialog: 'dialog-edit-employee', addTagDialog: 'dialog-add-tag', endTagDialog: 'dialog-end-tag',
    status: 'e2-status', changeReason: 'e2-change-reason', basicNameAr: 'e2-name-ar', basicNameEn: 'e2-name-en',
    nationalId: 'e2-national-id', passportNo: 'e2-passport-no', birthDate: 'e2-birth-date', hireDate: 'e2-hire-date',
    gender: 'e2-gender', nationality: 'e2-nationality', phone: 'e2-phone', manageContracts: 'e2-manage-contracts',
    contractsPager: 'e2-contracts-pager', ssEnrolled: 'e2-ss-enrolled', ssNumber: 'e2-ss-number', ssWage: 'e2-ss-wage',
    ssFrom: 'e2-ss-from', fingerprintExempt: 'e2-fingerprint-exempt', channel: 'e2-channel', channelFrom: 'e2-channel-from',
    bank: 'e2-bank', iban: 'e2-iban', accountName: 'e2-account-name', walletProvider: 'e2-wallet-provider',
    walletPhone: 'e2-wallet-phone', exchangeHouse: 'e2-exchange-house', identifiersPager: 'e2-identifiers-pager',
    documentTitle: 'e2-document-title', documentKind: 'e2-document-kind', documentExpires: 'e2-document-expires', error: 'e2-error',
    documentFile: 'e2-document-file', uploadDocument: 'e2-upload-document', documentsPager: 'e2-documents-pager',
    adminNotes: 'e2-admin-notes', tagSelect: 'e2-tag-select', tagDialog: 'dialog-employee-tag', downloadDocument: 'e2-download-document',
    // PD-673 R9 / §12.0b — the exempt flag's precondition, stated where the box is, and
    // the pre-save warning that predicts the 422 from the contracts this screen loads.
    exemptRequirement: 'e2-exempt-requirement', exemptWarning: 'e2-exempt-warning',
  },
  e3: {
    personSearch: 'e3-person-search', contractSearch: 'e3-contract-search', row: 'e3-row', link: 'e3-link',
    unlink: 'e3-unlink', confirmLink: 'e3-confirm-link', reason: 'e3-reason', addContract: 'e3-add-contract',
    asOf: 'e3-as-of', pager: 'e3-pager', primary: 'e3-primary', amend: 'e3-amend', close: 'e3-close',
    site: 'e3-site', department: 'e3-department', jobTitle: 'e3-job-title', grade: 'e3-grade', amendGrade: 'e3-amend-grade', contractGrade: 'e3-contract-grade', attendanceType: 'e3-attendance-type',
    workPackage: 'e3-work-package', workPackageHint: 'e3-work-package-hint', workPackageError: 'e3-work-package-error', amendWorkPackage: 'e3-amend-work-package',
    amendWorkPackageHint: 'e3-amend-work-package-hint', amendWorkPackageError: 'e3-amend-work-package-error', contractWorkPackage: 'e3-contract-work-package',
    payRate: 'e3-pay-rate', payRateKind: 'e3-pay-rate-kind', overtimeEligible: 'e3-overtime-eligible',
    effectiveFrom: 'e3-effective-from', effectiveTo: 'e3-effective-to', isPrimary: 'e3-is-primary',
    amendMemoDate: 'e3-amend-memo-date', amendEffectiveFrom: 'e3-amend-effective-from', amendPayRate: 'e3-amend-pay-rate', amendReason: 'e3-amend-reason',
    correctRateFromStart: 'e3-correct-rate-from-start', amendPayRateError: 'e3-amend-pay-rate-error',
    closeDate: 'e3-close-date', closeReason: 'e3-close-reason', closeNote: 'e3-close-note',
    submitAdd: 'e3-submit-add', submitAmend: 'e3-submit-amend', confirmClose: 'e3-confirm-close',
    addDialog: 'dialog-add-contract', amendDialog: 'dialog-amend-contract', closeDialog: 'dialog-close-contract',
    error: 'e3-error',
    // PD-673 R9 / §12.0b — the per-contract exempt verdict column and the data-quality
    // remediation list, both read from GET /contracts/exempt-conflicts on the same as_of.
    exemptVerdict: 'e3-exempt-verdict', exemptConflicts: 'e3-exempt-conflicts',
    exemptConflictRow: 'e3-exempt-conflict-row', exemptConflictsEmpty: 'e3-exempt-conflicts-empty',
    // E2E-R02-003 — recurring contract allowances.
    allowances: 'e3-allowances', allowancesDialog: 'dialog-e3-allowances', allowanceRow: 'e3-allowance-row',
    addAllowance: 'e3-add-allowance', allowanceScope: 'e3-allowance-scope', allowanceAmount: 'e3-allowance-amount',
    allowanceFrom: 'e3-allowance-from', allowanceTo: 'e3-allowance-to', allowanceNote: 'e3-allowance-note',
    allowanceReason: 'e3-allowance-reason', submitAllowance: 'e3-submit-allowance',
    allowanceAmend: 'e3-allowance-amend', allowanceAmendDialog: 'dialog-e3-allowance-amend',
    allowanceAmendMemoDate: 'e3-allowance-amend-memo-date', allowanceAmendEffectiveFrom: 'e3-allowance-amend-effective-from',
    allowanceAmendAmount: 'e3-allowance-amend-amount', allowanceAmendReason: 'e3-allowance-amend-reason',
    submitAllowanceAmend: 'e3-submit-allowance-amend', allowanceEnd: 'e3-allowance-end',
    allowanceEndDialog: 'dialog-e3-allowance-end', allowanceEndDate: 'e3-allowance-end-date',
    allowanceEndReason: 'e3-allowance-end-reason', confirmAllowanceEnd: 'e3-confirm-allowance-end',
    addAllowanceToggle: 'e3-add-allowance-toggle', addAllowanceScope: 'e3-add-allowance-scope',
    addAllowanceAmount: 'e3-add-allowance-amount', addAllowanceNote: 'e3-add-allowance-note',
    addAllowanceReason: 'e3-add-allowance-reason',
  },
  e4: {
    mapScopeSite: 'e4-map-scope-site', mapScopeDevice: 'e4-map-scope-device',
    manualScopeSite: 'e4-manual-scope-site', manualScopeDevice: 'e4-manual-scope-device',
  },
  e7: {
    candidates: 'e7-candidates', candidateRow: 'e7-candidate-row', continueNewPerson: 'e7-continue-new-person',
    row: 'e7-row', search: 'e7-search', draftName: 'e7-draft-name', jobTitle: 'e7-job-title',
    site: 'e7-site', department: 'e7-department', supervisor: 'e7-supervisor', submit: 'e7-submit',
    resubmit: 'e7-resubmit', approve: 'e7-approve', reject: 'e7-reject', error: 'e7-error',
    draftRow: 'e7-row', draftDialog: 'dialog-onboarding-draft', rejectDialog: 'dialog-reject-onboarding',
    queue: 'e7-queue', create: 'e7-create', backToQueue: 'e7-back-to-queue', step: 'e7-step', hireDate: 'e7-hire-date', status: 'e7-status',
    ocrRow: 'e7-row', ocrField: (field: string) => `e7-ocr-${field}`, editOcr: 'e7-edit-ocr',
    documentRow: 'e7-row', documentUpload: (kind: string) => `e7-document-${kind}`, confirmReject: 'e7-confirm-reject', rejectReason: 'e7-reject-reason', rejection: 'e7-rejection',
    reviewPanel: 'e7-review', resume: 'e7-resume', previousStep: 'e7-previous-step',
  },
  r1: {
    addShiftType: 'r1-add-shift-type', row: 'r1-row', name: 'r1-name', code: 'r1-code', save: 'r1-save',
    edit: 'r1-edit', archive: 'r1-archive', siteFilter: 'r1-site-filter', includeRetired: 'r1-include-retired',
    retire: 'r1-retire', reinstate: 'r1-reinstate', start: 'r1-start', end: 'r1-end', handover: 'r1-handover', handoverClear: 'r1-handover-clear',
    scopeSite: 'r1-scope-site', addDialog: 'dialog-add-shift-type', editDialog: 'dialog-edit-shift-type', reinstateDialog: 'dialog-reinstate-shift-type',
    pager: 'r1-pager', error: 'r1-error',
  },
  r2: {
    addCycle: 'r2-add-cycle', generateRangeNote: 'r2-generate-range-note', row: 'r2-row', name: 'r2-name', site: 'r2-site', cycleSearch: 'r2-cycle-search',
    cycleScope: 'r2-cycle-scope', sequenceCoverage: 'r2-sequence-coverage', save: 'r2-save', edit: 'r2-edit',
    addDialog: 'dialog-new-cycle', copyDialog: 'dialog-copy-cycle',
    segmentRow: 'r2-row', segmentShift: 'r2-segment-shift', segmentDays: 'r2-segment-days',
    removeSegment: 'r2-remove-segment', addSegment: 'r2-add-segment', transitionRule: 'r2-transition-rule',
    createDialog: 'dialog-create-cycle', createCode: 'r2-create-code', createName: 'r2-create-name',
    createSite: 'r2-create-site', createScope: 'r2-create-scope', createLength: 'r2-create-length', anchorDate: 'r2-anchor-date',
    projectFrom: 'r2-project-from', projectionDay: 'r2-projection-day', generate: 'r2-generate', generateDialog: 'dialog-generate-cycle',
    generateFrom: 'r2-generate-from', generateTo: 'r2-generate-to', periodKind: 'r2-period-kind', patternCode: 'r2-pattern-code',
    pager: 'r2-pager', openPatterns: 'r2-open-patterns', closeGenerate: 'r2-close-generate', previewRow: 'r2-row', error: 'r2-error',
    generatedState: 'r2-generated-state', generatedPatterns: 'r2-generated-patterns', generatedRow: 'r2-generated-row',
    regenerate: 'r2-regenerate', duplicateWarning: 'r2-duplicate-warning', useExisting: 'r2-use-existing', generateMode: 'r2-generate-mode',
  },
  r3: {
    row: 'r3-row', name: 'r3-name', shiftType: 'r3-shift-type', save: 'r3-save',
    edit: 'r3-edit', copyPattern: 'r3-copy-pattern', period: 'r3-period', siteFilter: 'r3-site-filter', clearCycle: 'r3-clear-cycle',
    pager: 'r3-pager', detailsDialog: 'dialog-pattern-details', openCycle: 'r3-open-cycle', duplicateRow: 'r3-row', error: 'r3-error',
    markDuplicate: 'r3-mark-duplicate', markDialog: 'dialog-mark-pattern-duplicate', markReason: 'r3-mark-reason', confirmMark: 'r3-confirm-mark',
    createDialog: 'dialog-create-pattern', cancelMark: 'r3-cancel-mark',
    addPattern: 'r3-add-pattern', editDialog: 'dialog-edit-pattern', editDays: 'r3-edit-days',
    daysDialog: 'dialog-edit-pattern-days', code: 'r3-code', site: 'r3-site', department: 'r3-department',
    nameEn: 'r3-name-en', periodKind: 'r3-period-kind', periodStart: 'r3-period-start', periodEnd: 'r3-period-end',
    dayDate: 'r3-day-date', dayKind: 'r3-day-kind', saveDay: 'r3-save-day', person: 'r3-person',
  },
  r5: {
    addAssignment: 'r5-add-assignment', row: 'r5-row', person: 'r5-person', site: 'r5-site',
    department: 'r5-department', contract: 'r5-contract', package: 'r5-package', validFrom: 'r5-valid-from',
    validTo: 'r5-valid-to', save: 'r5-save', endAssignment: 'r5-end-assignment',
    search: 'r5-search', patternFilter: 'r5-pattern-filter', monthZoom: 'r5-month-zoom',
    personInput: 'r5-person-input', personOption: 'r5-person-option', newContract: 'r5-new-contract',
    newPattern: 'r5-new-pattern', createValidFrom: 'r5-create-valid-from', splitDate: 'r5-split-date',
    splitPattern: 'r5-split-pattern', split: 'r5-split', closeDate: 'r5-close-date', close: 'r5-close',
    segment: 'r5-segment', error: 'r5-error', pager: 'r5-pager',
    assignmentDialog: 'dialog-new-assignment', detailsDialog: 'dialog-assignment-details', endDialog: 'dialog-end-assignment',
  },
  t1: {
    period: 't1-period', site: 't1-site', department: 't1-department', personSearch: 't1-person-search',
    row: 't1-row', cell: 't1-cell', dayDetail: 't1-day-detail', dayDetailWhy: 't1-day-detail-why',
    classificationTotals: 't1-classification-totals', error: 't1-error', exceptionsOnly: 't1-exceptions-only',
    density: 't1-density', legend: 't1-legend', export: 't1-export', closeDayDetail: 't1-close-day-detail',
    classificationRerun: 't1-classification-rerun', classificationCoverage: 't1-classification-coverage-callouts', classificationAction: 't1-classification-action',
    editPopover: 't1-edit-popover', editHours: 't1-edit-hours', editClockIn: 't1-edit-clock-in', editClockOut: 't1-edit-clock-out',
    editMode: 't1-edit-mode', editKind: 't1-edit-kind', editReason: 't1-edit-reason', editNote: 't1-edit-note',
    cancelEdit: 't1-cancel-edit', saveEdit: 't1-save-edit',
    // PD-673 §14 — the F2 editor is a SEGMENT editor: 1..n IN/OUT rows. The hours mode
    // (and with it `editMode`/`editHours` as a MODE) is gone; `editHours` survives as the
    // single hour-override input, because R8's adjustments endpoint is still a separate act.
    segmentList: 't1-segment-list', segmentRow: 't1-segment-row', segmentIn: 't1-segment-in',
    segmentOut: 't1-segment-out', segmentNextDay: 't1-segment-next-day', segmentRemove: 't1-segment-remove',
    segmentAdd: 't1-segment-add', segmentReadOnly: 't1-segment-read-only', segmentOrigin: 't1-segment-origin',
    editError: 't1-edit-error',
    cellSegments: 't1-cell-segments', cellExempt: 't1-cell-exempt', cellSplitMarker: 't1-cell-split-marker',
    cellCrossesMidnight: 't1-cell-crosses-midnight', pasteHelp: 't1-paste-help',
    editSource: 't1-edit-source', pasteReason: 't1-paste-reason', pasteNote: 't1-paste-note',
    pastePreviewRules: 't1-paste-preview-rules', pasteApply: 't1-paste-apply',
  },
  t2: {
    period: 't2-period', site: 't2-site', department: 't2-department', personSearch: 't2-person-search',
    row: 't2-row', cell: 't2-cell', save: 't2-save', submit: 't2-submit', error: 't2-error',
    previousDay: 't2-previous-day', date: 't2-date', nextDay: 't2-next-day', signOff: 't2-sign-off', status: 't2-status',
    hours: 't2-hours', acceptOutOfRoster: 't2-accept-out-of-roster', edit: 't2-edit',
    // PD-673 R1, study §20 (T-2): the touch segment row. `segmentIn`/`segmentOut` are the two
    // ≥44 px clocks of the INLINE row (a prefilled suggestion is accepted by Enter on either
    // of them); `segmentSheet` is the multi-segment editor, `segmentRow` one row inside it.
    segmentIn: 't2-segment-in', segmentOut: 't2-segment-out',
    segmentDisplay: 't2-segment-display', segmentEdit: 't2-segment-edit',
    segmentSheet: 'dialog-t2-segments', segmentRow: 't2-segment-row',
    segmentAdd: 't2-segment-add', segmentRemove: 't2-segment-remove',
    segmentEndsNextDay: 't2-segment-ends-next-day', segmentStartsNextDay: 't2-segment-starts-next-day',
    // A split day (§16/D7) holding 2+ periods: the inline pair is read-only and this strip is
    // the row's one act — Enter/tap opens the sheet carrying every period. The fast path writes
    // ONE segment and the server REPLACES the day's set, so offering it here would drop a period.
    segmentSplitOpen: 't2-segment-split-open',
    segmentSave: 'dialog-confirm', segmentCancel: 'dialog-cancel',
    exemptRow: 't2-exempt', deviceLink: 't2-device-link', conflictBadge: 't2-conflict',
    editDialog: 'dialog-edit-attendance', editHours: 't2-edit-hours', editReason: 't2-edit-reason', editNote: 't2-edit-note',
    // PD-673 R8: the row's hours act is `POST /attendance/{id}/adjustments`, and its KIND is the
    // supervisor's statement of intent (a raise / a cut) that the server checks against the numbers.
    editKind: 't2-edit-kind',
    manualReason: 't2-manual-reason', manualNote: 't2-manual-note',
    signOffDialog: 'dialog-sign-off-attendance', confirmSignOff: 't2-confirm-sign-off',
    approvalPath: 't2-approval-path', completedApproval: 't2-completed-approval', changes: 't2-changes', changesToggle: 't2-changes-toggle', unsignedDays: 't2-unsigned-days', route: 't2-route',
    readinessPanel: 't2-readiness', readinessBlocker: 't2-readiness-blocker', readinessLink: 't2-readiness-link', readinessReason: 't2-readiness-reason',
    routeDestination: 't2-route-destination-1', routeDestinationNext: 't2-route-destination-2',
  },
  /**
   * T-9 «الكشف الموقّع» — the signed-sheet print. The block was screen-local (T09SignedSheet.tsx)
   * until WS-E6 moved it here, so that ONE file names every screen's selectors: a spec that
   * reaches for `t9-row` finds it in the same place as `t2-row`, and a rename cannot leave a
   * second copy behind. The strings are unchanged.
   */
  t9: {
    row: 't9-row',
    /** One line per period (§16/D7): «08:00 – 12:00» with its origin beside it. */
    segment: 't9-segment',
    /** R9: a fixed-pay exempt contract-day prints «معفى من البصمة», never a blank line. */
    exempt: 't9-exempt',
    /** A day state that is not attendance (R10): absence, rest, leave. */
    absent: 't9-absent',
    /** R8/D3: an adjustment prints on its own line, «تسوية», never as attendance times. */
    adjustment: 't9-adjustment',
  },
  t16: {
    client: 't16-client', site: 't16-site', department: 't16-department', dateFrom: 't16-date-from', dateTo: 't16-date-to',
    station: 't16-station', changedOnly: 't16-changed-only', returnedTable: 't16-returned', waitingTable: 't16-waiting', row: 't16-row', open: 't16-open',
    sheetDialog: 'dialog-t16-sheet', workerRow: 't16-worker', approvalPath: 't16-approval-path', approveOpen: 't16-approve-open',
    changes: 't16-changes', changesToggle: 't16-changes-toggle',
    rejectOpen: 't16-reject-open', rejectReason: 't16-reject-reason', rejectNote: 't16-reject-note', route: 't16-route',
    routeDestinationNext: 't16-route-destination-2-input',
    history: 't16-history', historyRow: 't16-history-row', historyPrevious: 't16-history-previous', historyNext: 't16-history-next', batch: 't16-batch', batchRoute: 't16-batch-route',
    batchReason: 't16-batch-reason', batchDialog: 'dialog-t16-batch', approveDialog: 'dialog-t16-approve',
    rejectDialog: 'dialog-t16-reject', editWorker: 't16-edit-worker', editDialog: 'dialog-t16-edit',
    editHours: 't16-edit-hours', editReason: 't16-edit-reason', editNote: 't16-edit-note', previous: 't16-previous', next: 't16-next',
    // PD-673 R1, study §20 (T-16): the returned-sheet segment editor's own selectors, one id
    // per period so a split day (n segments on one day, §16) has a row to hang each pair on.
    // The strings are unchanged from the screen-local block WS-E6 moved here.
    workerSegments: 't16-worker-segments',
    segmentRow: 't16-segment-row',
    segmentIn: 't16-segment-in',
    segmentOut: 't16-segment-out',
    segmentAdd: 't16-segment-add',
    segmentRemove: 't16-segment-remove',
    segmentEndsNextDay: 't16-segment-ends-next-day',
    segmentStartsNextDay: 't16-segment-starts-next-day',
    // PD-673 R1, study §20 (T-16): a returned sheet is corrected with SEGMENTS, so the worker
    // dialog gets the same clock pair and the same «ينتهي في اليوم التالي» switch as T-2. The
    // `editHours` is the separate R8 adjustment action; attendance clocks are edited as segments.
    editSegmentIn: 't16-edit-segment-in', editSegmentOut: 't16-edit-segment-out',
    editSegments: 't16-edit-segments', editExempt: 't16-exempt',
  },
  c1: {
    date: 'c1-date', department: 'c1-department', batch: 'c1-batch', sheet: 'c1-sheet', row: 'c1-row', path: 'c1-approval-path',
    changes: 'c1-changes', changesToggle: 'c1-changes-toggle', approveOpen: 'c1-approve-open', rejectOpen: 'c1-reject-open', historyOpen: 'c1-history-open', workerTable: 'c1-worker-table', workerRow: 'c1-worker-row',
    approveDialog: 'dialog-c1-approve', route: 'c1-route', rejectDialog: 'dialog-c1-reject', rejectReason: 'c1-reject-reason', rejectNote: 'c1-reject-note',
    batchDialog: 'dialog-c1-batch', batchStation: 'c1-batch-station', batchRoute: 'c1-batch-route', batchReason: 'c1-batch-reason',
    history: 'c1-history', historyRow: 'c1-history-row',
    // PD-673 R1/D2 — the segments behind a worker row's hours, and each one's ORIGIN.
    workerSegments: 'c1-worker-segments', workerSegment: 'c1-worker-segment', workerSegmentOrigin: 'c1-worker-segment-origin',
  },
  c2: {
    date: 'c2-period', department: 'c2-department', batch: 'c2-batch', sheet: 'c2-sheet', row: 'c2-row', path: 'c2-approval-path',
    changes: 'c2-changes', changesToggle: 'c2-changes-toggle', approveOpen: 'c2-approve-open', rejectOpen: 'c2-reject-open', historyOpen: 'c2-history-open', workerTable: 'c2-worker-table', workerRow: 'c2-worker-row',
    approveDialog: 'dialog-c2-approve', route: 'c2-route', rejectDialog: 'dialog-c2-reject', rejectReason: 'c2-reject-reason', rejectNote: 'c2-reject-note',
    batchDialog: 'dialog-c2-batch', batchStation: 'c2-batch-station', batchRoute: 'c2-batch-route', batchReason: 'c2-batch-reason',
    history: 'c2-history', historyRow: 'c2-history-row',
    // PD-673 R1/D2 — the segments behind a worker row's hours, and each one's ORIGIN.
    workerSegments: 'c2-worker-segments', workerSegment: 'c2-worker-segment', workerSegmentOrigin: 'c2-worker-segment-origin',
  },
  a14: {
    client: 'a14-client', create: 'a14-create', createForClient: 'a14-create-for-client', versions: 'a14-versions',
    version: 'a14-version', detail: 'a14-detail', fork: 'a14-fork', editLive: 'a14-edit-live', dialog: 'dialog-a14-chain', save: 'a14-save', saveStation: 'a14-save-station',
    name: 'a14-name', validFrom: 'a14-valid-from', stations: 'a14-stations', station: 'a14-station',
    moveUp: 'a14-move-up', moveDown: 'a14-move-down', remove: 'a14-remove', kind: 'a14-kind', role: 'a14-role',
    required: 'a14-required', mode: 'a14-mode', sla: 'a14-sla', escalation: 'a14-escalation', preview: 'a14-preview',
    add: 'a14-add', coverageRow: 'a14-coverage-row',
  },
  t4: {
    personSearch: 't4-person-search', personSearchInput: 't4-person-search-input', personSearchOption: 't4-person-search-option',
    period: 't4-period', density: 't4-density', legend: 't4-legend', row: 't4-row', cell: 't4-cell',
    totalActual: 't4-total-actual', totalClassified: 't4-total-classified', totalMissing: 't4-total-missing',
    attendanceTotals: 't4-attendance-totals', stripAttendance: 't4-strip-attendance', stripBuckets: 't4-strip-buckets', error: 't4-error',
    classificationRerun: 't4-classification-rerun', classificationCoverage: 't4-classification-coverage-callouts', classificationAction: 't4-classification-action',
    monthTotals: 't4-month-totals', personDayClassification: 't4-person-day-classification', dayLateness: 't4-day-lateness', dayDetail: 't4-day-detail',
    overlapDetails: 't4-overlap-details', overlapFlag: 't4-overlap-flag', moneyBlocked: 't4-overlap-money-blocked',
    overlapSeconds: 't4-overlap-seconds', overlapActual: 't4-overlap-actual', summedSeconds: 't4-summed-seconds',
    overlapDates: 't4-overlap-dates', sameDateOverlapSeconds: 't4-same-date-overlap-seconds',
    crossDateOverlapSeconds: 't4-cross-date-overlap-seconds',
    correctedBadge: 't4-corrected-badge',
    approvalPath: 't4-approval-path', changes: 't4-changes', changesToggle: 't4-changes-toggle',
    // PD-673 §14 — the drawer's segment list, its origin, the on-demand superseded
    // evidence, and the day's state (exempt / incomplete reason / approved-vs-device conflict
    // / R6's open `unpaired_punch` or `orphan_out` — the fourth one is its own statement, not
    // an entry in the queue list).
    daySegments: 't4-day-segments', daySegment: 't4-day-segment', daySegmentOrigin: 't4-day-segment-origin',
    supersededToggle: 't4-superseded-toggle', supersededSegments: 't4-superseded-segments',
    dayState: 't4-day-state', dayExempt: 't4-day-exempt', dayConflict: 't4-day-conflict',
    dayOpenEvidence: 't4-day-open-evidence',
  },
  t5: { downloadReport: 't5-download-report' },
  t3: {
    reason: 't3-edit-reason', note: 't3-edit-note',
    // PD-673 R1, §20 (T-3): a week cell answers «WHEN was he here?», so it carries the day's
    // IN–OUT pair and a segment count for a split, beside the server's hours string.
    segmentCell: 't3-segment-cell', exemptCell: 't3-exempt-cell', segmentSheet: 'dialog-t3-segments',
    site: 't3-site', department: 't3-department', weekPrevious: 't3-week-previous', weekNext: 't3-week-next',
    weekRange: 't3-week-range', cell: 't3-cell',
  },
  t8: {
    screen: 'screen-t8',
    reason: 't8-reason', kind: 't8-kind', note: 't8-note', error: 't8-error',
    to: 't8-to', save: 't8-save', clear: 't8-clear', confirmed: 't8-confirmed',
    segments: 't8-segments', segment: (key: string) => `t8-segment-${key}`,
    approver: 't8-approver', ceiling: 't8-ceiling', conflictLink: 't8-conflict-link',
  },
  t10: {
    manualReason: 't10-manual-reason', manualNote: 't10-manual-note', signError: 't10-sign-error', rejectionReceipt: 't10-rejection-receipt',
    // PD-673 R1, study §20 (T-10): the offline row repeats T-2's touch segment row EXACTLY, so
    // the same three controls (accept inline / open the sheet / follow the device) carry the
    // same meaning on a queued row that may not have reached the server yet.
    segmentIn: 't10-segment-in', segmentOut: 't10-segment-out',
    segmentDisplay: 't10-segment-display', segmentEdit: 't10-segment-edit',
    segmentSheet: 'dialog-t10-segments', segmentRow: 't10-segment-row',
    segmentAdd: 't10-segment-add', segmentRemove: 't10-segment-remove',
    segmentEndsNextDay: 't10-segment-ends-next-day', exemptRow: 't10-exempt', deviceLink: 't10-device-link',
    // T-2's split-day strip, same strings' meaning: a two-period day never takes the one-pair
    // fast path, on the tablet any more than on the desk.
    segmentSplitOpen: 't10-segment-split-open',
  },
  t6: {
    screen: 'screen-t6', pairExisting: 't6-pair-existing', completeOut: 't6-complete-out', completeIn: 't6-complete-in',
    search: 't6-search', person: 't6-person', date: 't6-date', inPunch: 't6-in-punch', outPunch: 't6-out-punch',
    typedTime: 't6-typed-time', reason: 't6-reason', note: 't6-note', submit: 't6-submit', pairRow: 't6-pair-row',
    ambiguousQueueLink: 't6-ambiguous-queue-link',
    typedEndsNextDay: 't6-typed-ends-next-day',
    conflictPanel: 't6-conflict-panel', conflictDeviceSegment: 't6-conflict-device-segment',
    conflictApprovedSegment: 't6-conflict-approved-segment', conflictHourDelta: 't6-conflict-hour-delta',
    conflictApprovalState: 't6-conflict-approval-state', conflictChoice: (key: string) => `t6-conflict-choice-${key}`,
    conflictEditedIn: 't6-conflict-edited-in', conflictEditedOut: 't6-conflict-edited-out',
    conflictEditedEndsNextDay: 't6-conflict-edited-ends-next-day', conflictReason: 't6-conflict-reason',
    conflictNote: 't6-conflict-note', conflictSubmit: 't6-conflict-submit', conflictError: 't6-conflict-error',
    replaceToggle: 't6-replace-toggle', replaceIn: 't6-replace-in', replaceOut: 't6-replace-out',
    replaceEndsNextDay: 't6-replace-ends-next-day', replaceReason: 't6-replace-reason', replaceNote: 't6-replace-note',
    replaceSubmit: 't6-replace-submit', replaceError: 't6-replace-error', replaceFor: (key: string) => `t6-replace-for-${key}`,
    suggestPrefill: 't6-suggest-prefill',
    exemptNote: 't6-exempt-note',
  },
  t7: {
    screen: 'screen-t7',
    row: 't7-row', accept: 't7-accept', reject: 't7-reject', hold: 't7-hold', reason: 't7-reason',
    unauthorisedOvertime: 't7-unauthorised-overtime', a17Link: 't7-a17-link',
    midnightPhChoice: 't7-midnight-ph-choice', locked: 't7-midnight-ph-locked',
    candidate: (key: string) => `t7-midnight-ph-candidate-${key}`, weightedDelta: 't7-midnight-ph-weighted-delta',
    defaultMarker: 't7-midnight-ph-default', payloadReason: 't7-midnight-ph-reason', decide: 't7-midnight-ph-decide',
    blocksKind: 't7-blocks-kind', kind: 't7-kind', siteFilter: 't7-site-filter', assigneeFilter: 't7-assignee-filter',
    overdueOnly: 't7-overdue-only', pager: 't7-pager', detail: 't7-detail', backToList: 't7-back-to-list', candidateChoice: 't7-candidate-choice',
    identifierMappingLink: 't7-identifier-mapping-link', importBatchLink: 't7-import-batch-link', error: 't7-error',
    contractCandidate: 't7-contract-candidate', assignedContractConfirm: 't7-assigned-contract-confirm', repairRoute: 't7-repair-route',
    negativeNetPayslipLink: 't7-negative-net-payslip-link', overlapRepair: 't7-overlap-repair',
    overlapRepairT1: 't7-overlap-repair-t1', overlapRepairT6: 't7-overlap-repair-t6',
    segmentConflict: 't7-segment-conflict', segmentConflictT6: 't7-segment-conflict-t6',
    segmentCorrectionT6: 't7-segment-correction-t6',
    geographicRecordSubject: 't7-geographic-record-subject',
    assignee: 't7-assignee', resolve: 't7-resolve', defer: 't7-defer', escalate: 't7-escalate',
    resolutionRef: 't7-resolution-ref', confirmResolution: 't7-confirm-resolution', cancelResolution: 't7-cancel-resolution',
    deferDialog: 'dialog-defer-queue-item', deferUntil: 't7-defer-until', deferReason: 't7-defer-reason', deferNote: 't7-defer-note', confirmDefer: 't7-confirm-defer',
  },
  p1: {
    period: 'p1-period', site: 'p1-site', department: 'p1-department', row: 'p1-row', openPeriod: 'p1-open-period',
    siteFilter: 'p1-site-filter', lateOnly: 'p1-late-only', pager: 'p1-pager', drawer: 'dialog-p1-period', followQueue: 'p1-follow-queue', error: 'p1-error',
    prevMonths: 'p1-prev-months', nextMonths: 'p1-next-months',
  },
  p2: {
    period: 'p2-period', month: 'p2-month', periodRefusal: 'p2-period-refusal', versionKind: 'p2-version-kind', startRun: 'p2-start-run', runStatus: 'p2-run-status',
    row: 'p2-row', employeeRow: 'p2-row', error: 'p2-error', blocked: 'p2-blocked',
    results: 'p2-results', retry: 'p2-retry', classificationRefusal: 'p2-classification-incomplete-refusal',
    overrideDialog: 'dialog-p2-classification-override', overrideReason: 'p2-override-reason', overrideNote: 'p2-override-note',
    runsPager: 'p2-runs-pager', payslipsPager: 'p2-payslips-pager', cancelOverride: 'p2-cancel-override', overrideAgain: 'p2-override-again', readinessLink: 'p2-classification-readiness',
    queueItem: 'p2-queue-item',
    negativeNetDecision: 'p2-negative-net-decision', negativeNetDecisionDialog: 'dialog-p2-negative-net-decision',
    negativeNetChoice: 'p2-negative-net-choice', negativeNetNote: 'p2-negative-net-note', negativeNetEffect: 'p2-negative-net-effect',
    negativeNetPropose: 'p2-negative-net-propose', negativeNetRerun: 'p2-negative-net-rerun',
    overlapRefusal: 'p2-overlap-refusal',
    negativeNetDecisionStale: 'p2-negative-net-decision-stale',
    freeze: 'p2-freeze', freezeStatus: 'p2-freeze-status', freezeDialog: 'dialog-p2-freeze',
    freezeReason: 'p2-freeze-reason', confirmFreeze: 'p2-confirm-freeze', cancelFreeze: 'p2-cancel-freeze',
  },
  p3: {
    beforeVersion: 'p3-before-version', afterVersion: 'p3-after-version', row: 'p3-row', cell: 'p3-cell',
    differenceKind: 'p3-difference-kind', error: 'p3-error',
  },
  p4: {
    personSearch: 'p4-person-search', personSearchInput: 'p4-person-search-input', personSearchOption: 'p4-person-search-option',
    period: 'p4-period', version: 'p4-version', tabs: 'p4-tabs', tab: 'p4-tab', print: 'p4-print', row: 'p4-row', override: 'p4-override',
    currentVersion: 'p4-current-version', status: 'p4-status',
    overrideReason: 'p4-override-reason', overrideNote: 'p4-override-note', saveOverride: 'p4-save-override',
    appliedValue: 'p4-applied-value', approveOverride: 'p4-approve-override', voidOverride: 'p4-void-override', applyOverride: 'p4-apply-override',
    statusFilter: 'p4-override-status-filter', typeFilter: 'p4-override-type-filter', applyReason: 'p4-apply-reason',
    overrideRow: 'p4-row', overrideStrip: 'p4-row', confirmVoid: 'p4-confirm-void', voidReason: 'p4-void-reason', voidNote: 'p4-void-note', submitOverride: 'p4-submit-override',
    overrideDialog: 'dialog-p4-override', voidDialog: 'dialog-p4-void-override', printDialog: 'dialog-p4-print', error: 'p4-error', noPersons: 'p4-no-persons', overridePager: 'p4-override-pager',
    negativeNetDecision: 'p4-negative-net-decision', negativeNetApprove: 'p4-negative-net-approve',
    negativeNetApply: 'p4-negative-net-apply', negativeNetEffect: 'p4-negative-net-effect',
    negativeNetNote: 'p4-negative-net-note', negativeNetChoice: 'p4-negative-net-choice',
    negativeNetPropose: 'p4-negative-net-propose', negativeNetSuspended: 'p4-negative-net-suspended',
    negativeNetApplyReason: 'p4-negative-net-apply-reason',
    negativeNetDecisionButton: 'p4-negative-net-decision-button', negativeNetDecisionDialog: 'dialog-p4-negative-net-decision',
    negativeNetOverrideRow: 'p4-negative-net-override-row',
    negativeNetDecisionStale: 'p4-negative-net-decision-stale',
  },
  p6: {
    statusFilter: 'p6-status-filter', row: 'p6-row', request: 'p6-request',
    personSearch: 'p6-person-search', amount: 'p6-amount', submitRequest: 'p6-submit-request',
    approve: 'p6-approve', disburse: 'p6-disburse', error: 'p6-error',
    windowState: 'p6-window-state', windowOpen: 'p6-window-open', windowClosed: 'p6-window-closed', openWindow: 'p6-open-window', pager: 'p6-pager', review: 'p6-review', voucher: 'p6-voucher',
    installments: 'p6-installments', recovery: 'p6-recovery', requestDialog: 'dialog-p6-request', reviewDialog: 'dialog-p6-review',
    voucherDialog: 'dialog-p6-voucher', installmentsDialog: 'dialog-p6-installments', recoveryDialog: 'dialog-p6-recovery', windowDialog: 'dialog-p6-window',
    personInput: 'p6-person-input', personOption: 'p6-person-option', newAmount: 'p6-new-amount', approvedAmount: 'p6-approved-amount',
    submitReview: 'p6-submit-review', voucherNo: 'p6-voucher-no', saveVoucher: 'p6-save-voucher', stage: 'p6-recovery-stage',
    nextDue: 'p6-next-due', stageNote: 'p6-stage-note', saveStage: 'p6-save-stage', writeOffReason: 'p6-write-off-reason',
    writeOffApprover: 'p6-write-off-approver', submitWriteOff: 'p6-submit-write-off', windowScope: 'p6-window-scope',
    windowOpens: 'p6-window-opens', windowCloses: 'p6-window-closes', submitWindow: 'p6-submit-window',
    issueDate: 'p6-issue-date', firstDuePeriod: 'p6-first-due-period', scheduleMode: 'p6-schedule-mode',
    scheduleModeCount: 'p6-schedule-mode-option-count', scheduleModeFixed: 'p6-schedule-mode-option-fixed',
    instalmentCount: 'p6-instalment-count', fixedInstalment: 'p6-fixed-instalment',
    schedulePreview: 'p6-schedule-preview', scheduleRow: 'p6-schedule-row', scheduleTotal: 'p6-schedule-total',
    reschedule: 'p6-reschedule', rescheduleDialog: 'dialog-p6-reschedule',
    rescheduleFirstPeriod: 'p6-reschedule-first-period', rescheduleCount: 'p6-reschedule-count',
    rescheduleReason: 'p6-reschedule-reason', rescheduleNote: 'p6-reschedule-note',
    submitReschedule: 'p6-submit-reschedule',
  },
  p8: {
    period: 'p8-period', row: 'p8-row', acknowledge: 'p8-acknowledge', override: 'p8-override',
    reason: 'p8-reason', note: 'p8-note', saveOverride: 'p8-save-override',
    site: 'p8-site', warning: 'p8-warning', bounds: 'p8-bounds', pager: 'p8-pager', trace: 'p8-trace', error: 'p8-error',
    ackDrawer: 'dialog-p8-acknowledge', overrideDrawer: 'dialog-p8-override', traceDialog: 'dialog-p8-trace', boundsDialog: 'dialog-p8-wage-bounds',
    ackReason: 'p8-ack-reason', ackNote: 'p8-ack-note', confirmAck: 'p8-confirm-ack', overridePot: 'p8-override-pot',
    overrideBasis: 'p8-override-basis', closeDrawer: 'p8-close-drawer', traceClose: 'p8-close-trace', boundsClose: 'p8-close-bounds',
    boundFrom: 'p8-bound-from', boundCeiling: 'p8-bound-ceiling', boundFloor: 'p8-bound-floor', boundEmployeeRate: 'p8-bound-employee-rate',
    boundEmployerRate: 'p8-bound-employer-rate', saveBounds: 'p8-save-bounds',
  },
  p10: {
    scope: 'p10-scope', channelTabs: 'p10-channel-tabs', export: 'p10-export', row: 'p10-row',
    exportFormat: 'p10-export-format', release: 'p10-release', hold: 'p10-hold', holdReason: 'p10-hold-reason',
    recallReason: 'p10-recall-reason', confirmHold: 'p10-confirm-hold',
    editorDialog: 'dialog-p10-channel-editor', holdDialog: 'dialog-p10-hold', channelTab: 'p10-channel-tab',
    openEditor: 'p10-open-channel-editor', holdAll: 'p10-hold-all', releaseFirst: 'p10-release-first', pager: 'p10-pager', heldPager: 'p10-held-pager',
    channelField: (field: string) => `p10-channel-${field}`, saveChannel: 'p10-save-channel', cancelChannel: 'p10-cancel-channel', error: 'p10-error',
    exportFile: 'p10-download', transmitFile: 'p10-transmit-file', recall: 'p10-recall',
    voidFile: 'p10-void-file', voidFileEditor: 'p10-void-file-editor',
    noEligible: 'p10-no-eligible', staleFile: 'p10-stale-file', workflowGate: 'p10-workflow-gate',
    voidDialog: 'dialog-p10-void-file', voidReason: 'p10-void-reason', confirmVoid: 'p10-confirm-void',
  },
  p11: {
    period: 'p11-period', site: 'p11-site', department: 'p11-department', row: 'p11-row', status: 'p11-status',
    propose: 'p11-propose', approve: 'p11-approve', withdraw: 'p11-withdraw', withdrawReason: 'p11-withdraw-reason',
    confirmWithdraw: 'p11-confirm-withdraw', reopen: 'p11-reopen', reopenReason: 'p11-reopen-reason',
    override: 'p11-override', auditRow: 'p11-row', error: 'p11-error',
    paymentRunReadiness: 'p11-payment-run-readiness', classificationReadiness: 'p11-classification-readiness-panel',
    classificationRerun: 'p11-classification-rerun', classificationCoverage: 'p11-classification-coverage-callouts', classificationAction: 'p11-classification-action',
    withdrawDialog: 'dialog-withdraw-close', reopenDialog: 'dialog-reopen-close', overrideDialog: 'dialog-override-close-blocker',
    confirmReopen: 'p11-confirm-reopen', reopenNote: 'p11-reopen-note', confirmOverride: 'p11-confirm-override', overrideReason: 'p11-override-reason', overrideNote: 'p11-override-note',
    payrollRunLink: 'p11-payroll-run-link', classificationLink: 'p11-classification-link', auditPager: 'p11-audit-pager', periodsPager: 'p11-periods-pager',
    blockerRunLink: 'p11-blocker-run-link', blockerLink: 'p11-blocker-link',
    noChainSummary: 'p11-no-chain-summary',
    unapprovedDays: 'p11-unapproved-days', unapprovedDay: 'p11-unapproved-day',
    workflowGate: 'p11-workflow-gate',
  },
  p12: {
    person: 'p12-person', month: 'p12-month', assemble: 'p12-assemble',
    settle: 'p12-settle', slipRow: 'p12-slip-row', error: 'p12-error', runReadiness: 'p12-run-readiness',
  },
  s1: {
    tabs: 's1-tabs', requestLeave: 's1-request-leave', leaveType: 's1-leave-type', leaveStart: 's1-leave-start',
    leaveEnd: 's1-leave-end', leaveReason: 's1-leave-reason', submitLeave: 's1-submit-leave', row: 's1-row',
    previousMonth: 's1-previous-month', nextMonth: 's1-next-month', requestAdvance: 's1-request-advance', pager: 's1-pager',
    advanceDialog: 'dialog-s1-advance-request', advanceAmount: 's1-advance-amount', submitAdvance: 's1-submit-advance', error: 's1-error',
    identityTab: 's1-identity-tab', attendanceTab: 's1-attendance-tab', slipTab: 's1-slip-tab', advanceTab: 's1-advance-tab', leaveTab: 's1-leave-tab',
    // PD-673 R1/R9 — the employee's own segments, their ORIGIN, and the day's state.
    rowSegments: 's1-row-segments', rowSegment: 's1-row-segment', rowSegmentOrigin: 's1-row-segment-origin', rowDayStatus: 's1-row-day-status',
  },
  b1: {
    billingClassificationRefusal: 'b1-billing-classification-refusal',
    billingApprovalIncomplete: 'b1-billing-approval-incomplete',
    overlapRefusal: 'b1-overlap-refusal',
    acceptedUnauthorisedTraceStep: 'b1-accepted-unauthorised-trace-step',
  },
  r7: { dayCard: 'r7-day-card', dayDetail: 'r7-day-detail', month: 'r7-month', person: 'r7-person', row: 'r7-row' },
  r9: { previewKeptCodes: 'r9-preview-kept-codes', dialogKeptCodes: 'r9-dialog-kept-codes' },
  rp1: {
    root: 'rp1-root', tabs: 'rp1-build-tabs', preview: 'rp1-preview', error: 'rp1-error',
    filteredCallout: 'rp1-filtered-totals-callout',
    addGroup: 'rp1-add-group', addCondition: 'rp1-add-condition', groupBySelect: 'rp1-group-add',
    field: (key: string) => `rp1-field-${key}`, total: (key: string) => `rp1-total-${key}`,
    filterField: (group: number, condition: number) => `rp1-filter-field-${group}-${condition}`,
    filterOp: (group: number, condition: number) => `rp1-filter-op-${group}-${condition}`,
    filterValue: (group: number, condition: number) => `rp1-filter-value-${group}-${condition}`,
    templateName: 'rp1-template-name', save: 'rp1-save', reset: 'rp1-reset', confirmSave: 'rp1-confirm-save',
    publish: 'rp1-publish', fork: 'rp1-fork', status: 'rp1-template-status', actionError: 'rp1-action-error',
  },
  rp2: {
    tabs: 'rp2-tabs', catalog: (templateId: string) => `rp2-catalog-${templateId}`,
    review: (templateId: string) => `rp2-review-${templateId}`,
    period: 'rp2-period', run: 'rp2-run', progress: 'rp2-progress', rows: 'rp2-rows',
    previous: 'rp2-previous', next: 'rp2-next', rowCount: 'rp2-row-count',
    exportXlsx: 'rp2-export-xlsx', exportPdf: 'rp2-export-pdf',
    exportErrorXlsx: 'rp2-export-error-xlsx', exportErrorPdf: 'rp2-export-error-pdf',
    history: 'rp2-history', historyRow: 'rp2-history-row', schedules: 'rp2-schedules', newSchedule: 'rp2-new-schedule', noEmail: 'rp2-no-email',
    error: 'rp2-error',
  },
} as const

/** Core ids that must render without opening a modal or waiting on user input. */
export const REQUIRED_TESTIDS = {
  login: [TESTIDS.login.screen, TESTIDS.login.realm, TESTIDS.login.username, TESTIDS.login.password, TESTIDS.login.submit],
  a2: [TESTIDS.a2.siteSearch, TESTIDS.a2.departments],
  a8: [TESTIDS.a8.year, TESTIDS.a8.addCalendar, TESTIDS.a8.addHoliday],
  a9: [TESTIDS.a9.versionList],
  a10: [TESTIDS.a10.ruleKind, TESTIDS.a10.save],
  // A-11's per-profile «استنساخ» / «تطبيق على موقع» / «المعاملات» controls live on a
  // profile CARD, so none of them can render in the data-less smoke mount this map
  // guards — they are asserted by `test/pages/a11.spec.tsx` with the server's list.
  a11: [],
  a12: [TESTIDS.a12.categoryFilter, TESTIDS.a12.onlyBlocking],
  a13: [TESTIDS.a13.tabs, TESTIDS.a13.userSearch, TESTIDS.a13.invite],
  a17: [TESTIDS.a17.siteFilter],
  a19: [TESTIDS.a19.overview],
  a21: [TESTIDS.a21.domainFilter],
  e1: [TESTIDS.e1.search],
  e2: [TESTIDS.e2.tabs],
  e3: [TESTIDS.e3.addContract],
  e7: [TESTIDS.e7.draftName],
  r1: [TESTIDS.r1.addShiftType],
  r2: [TESTIDS.r2.addCycle],
  r3: [TESTIDS.r3.period, TESTIDS.r3.siteFilter],
  r5: [TESTIDS.r5.search],
  t1: [TESTIDS.t1.period],
  t2: [TESTIDS.t2.date],
  t4: [TESTIDS.t4.period],
  t7: [TESTIDS.t7.overdueOnly],
  p1: [TESTIDS.p1.siteFilter],
  p2: [TESTIDS.p2.period, TESTIDS.p2.versionKind, TESTIDS.p2.startRun],
  p3: [TESTIDS.p3.beforeVersion, TESTIDS.p3.afterVersion, TESTIDS.p3.differenceKind],
  p4: [TESTIDS.p4.noPersons],
  p6: [TESTIDS.p6.windowState, TESTIDS.p6.windowOpen, TESTIDS.p6.windowClosed, TESTIDS.p6.statusFilter, TESTIDS.p6.request],
  p8: [TESTIDS.p8.period],
  p10: [TESTIDS.p10.scope, TESTIDS.p10.export],
  p11: [TESTIDS.p11.period, TESTIDS.p11.status],
  s1: [TESTIDS.s1.tabs, TESTIDS.s1.identityTab, TESTIDS.s1.attendanceTab, TESTIDS.s1.slipTab, TESTIDS.s1.advanceTab, TESTIDS.s1.leaveTab],
} as const
