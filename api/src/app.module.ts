import { Module } from '@nestjs/common'
import { APP_FILTER, APP_GUARD, APP_INTERCEPTOR } from '@nestjs/core'
import { ConfigModule } from '@nestjs/config'
import { IdentityModule } from './kernel/identity/identity.module.js'
import { ContractModule } from './kernel/identity/contract.module.js'
import { ResolveModule } from './kernel/identity/resolve.module.js'
import { MergeModule } from './kernel/identity/merge/merge.module.js'
import { OnboardingModule } from './kernel/identity/onboarding/onboarding.module.js'
import { MobilizationModule } from './kernel/identity/onboarding/mobilization.module.js'
import { RosteringGeneratorModule } from './operations/rostering/rostering-generator.module.js'
import { RosteringPatternModule } from './operations/rostering/rostering-pattern.module.js'
import { RosteringAssignmentModule } from './operations/rostering/rostering-assignment.module.js'
import { RosteringCalendarModule } from './operations/rostering/rostering-calendar.module.js'
import { RosteringDeclarationModule } from './operations/rostering/rostering-declaration.module.js'
import { RosteringProjectionModule } from './operations/rostering/rostering-projection.module.js'
import { RosteringFlipModule } from './operations/rostering/rostering-flip.module.js'
import { RosteringCoverageExceptionModule } from './operations/rostering/rostering-coverage-exception.module.js'
import { AttendanceImportModule } from './operations/attendance/attendance-import.module.js'
import { AttendanceQueueModule } from './operations/attendance/attendance-queue.module.js'
import { AttendanceAuthorisationModule } from './operations/attendance/attendance-authorisation.module.js'
import { AttendanceGridModule } from './operations/attendance/attendance-grid.module.js'
import { AttendanceDeviceModule } from './operations/attendance/attendance-device.module.js'
import { ClassificationModule } from './operations/classification/classification.module.js'
import { PayrollRunModule } from './money/payroll/payroll-run.module.js'
import { PayrollPeriodModule } from './money/payroll/payroll-period.module.js'
import { PayrollLeaveModule } from './money/payroll/payroll-leave.module.js'
import { PayrollComponentModule } from './money/payroll/payroll-component.module.js'
import { PayrollAdvanceModule } from './money/payroll/payroll-advance.module.js'
import { PayrollSsTaxModule } from './money/payroll/payroll-ss-tax.module.js'
import { PayrollTransferModule } from './money/payroll/payroll-transfer.module.js'
import { PayrollOverrideModule } from './money/payroll/payroll-override.module.js'
import { PayCycleModule } from './money/payroll/pay-cycle.module.js'
import { BillingQuotationModule } from './money/billing/billing-quotation.module.js'
import { DisbursementModule } from './money/disbursement/disbursement.module.js'
import { BillingCatalogModule } from './money/billing/billing-catalog.module.js'
import { BillingInvoiceModule } from './money/billing/billing-invoice.module.js'
import { BillingRunModule } from './money/billing/billing-run.module.js'
import { BillingReconciliationModule } from './money/billing/billing-reconciliation.module.js'
import { BillingProfitabilityModule } from './money/billing/billing-profitability.module.js'
import { BillingCorrectionsModule } from './money/billing/billing-corrections.module.js'
import { SyncModule } from './surfaces/sync/sync.module.js'
import { WorkflowModule } from './surfaces/workflow/workflow.module.js'
import { PortalsModule } from './surfaces/portals/portals.module.js'
import { MigrationModule } from './surfaces/migration/migration.module.js'
import { ReportingModule } from './surfaces/reporting/reporting.module.js'
import { LookupsModule } from './kernel/lookups/lookups.module.js'
import { PriceListModule } from './kernel/org/price-list.module.js'
import { IamPhase1Module } from './kernel/iam/iam-phase1.module.js'
import { AuditController } from './kernel/audit/audit.controller.js'
import { AuditExplorerController } from './kernel/audit/explorer.controller.js'
import { OverrideController } from './kernel/audit/override.controller.js'
import { ReasonCodeController } from './kernel/audit/reason-code.controller.js'
import { UserController } from './kernel/iam/user.controller.js'
import { DryRunReportController } from './kernel/rules/dry-run-report.controller.js'
import { AuthController } from './kernel/iam/auth.controller.js'
import { CompletenessReportController } from './kernel/rules/completeness-report.controller.js'
import { RuleSetController } from './kernel/rules/rule-set.controller.js'
import { RuleTemplateController } from './kernel/rules/rule-template.controller.js'
import { SiteProfileController } from './kernel/rules/site-profile.controller.js'
import { TagController, TraceController } from './kernel/rules/tag.controller.js'
import { ClientController } from './kernel/org/client.controller.js'
import { CommercialContractController } from './kernel/org/commercial-contract.controller.js'
import { SiteController } from './kernel/org/site.controller.js'
import { DepartmentController } from './kernel/org/department.controller.js'
import { WorkPackageController } from './kernel/org/work-package.controller.js'
import { ErrorEnvelopeFilter } from './platform/http/error-envelope.filter.js'
import { HealthController } from './platform/http/health.controller.js'
import { IdempotencyInterceptor } from './platform/http/idempotency.interceptor.js'
import { OpenApiController } from './platform/http/openapi.controller.js'
import { SessionGuard } from './platform/http/session.guard.js'
import { PermissionGuard } from './platform/http/permission.guard.js'
import { EventsController } from './platform/sse.js'

/**
 * The modular monolith's root (PRD §2.3). Modules are added phase by phase:
 * P0 brings platform, kernel/rules, kernel/audit, kernel/iam and kernel/org's
 * `legal_entity`. The dependency law — one `index.ts` per module, no cross-module
 * foreign keys except to identity and org, `classification` never imports
 * `payroll` — is enforced in CI (CONVENTIONS.md §1).
 *
 * The platform chain (CONVENTIONS §4) is registered here, as `APP_*` providers,
 * rather than with `app.useGlobalGuards()`/etc. in `main.ts`: providers on this
 * module are picked up identically by `NestFactory.create(AppModule)` and by
 * `Test.createTestingModule({ imports: [AppModule] })` (api/test/support/app.ts)
 * without either caller having to remember the wiring by hand. `SessionGuard`
 * runs first (route-level `@Public()` skips it for `/health` and
 * `/openapi.json`), then `IdempotencyInterceptor`, then `ErrorEnvelopeFilter`
 * catches whatever any of the above — or a handler — throws.
 */
@Module({
  // Each phase-1 lane ships its controllers as its OWN Nest module rather than adding them
  // to the list below, so that lanes working in one tree never collide on this file. The
  // orchestrator registers every lane's module here once, before the wave starts — empty
  // to begin with — and the lane owns only what is inside its own module file.
  //   IdentityModule   P1-T05 persons · identifiers        ContractModule   P1-T06
  //   ResolveModule    P1-T07 resolve · sightings          MergeModule      P1-T08
  //   LookupsModule    P1-T04 A-6 catalogue · A-5 titles   PriceListModule  P1-T04
  //   IamPhase1Module  P1-T09 A-13 · A-18 · delegations    OnboardingModule P1-T10a
  //   MobilizationModule P1-T10b bulk mobilization
  //
  //   Phase 2 registers its seven lane modules here EMPTY, before wave 1 starts, so that
  //   five lanes running at once never touch this file at all:
  //   RosteringGeneratorModule   P2-T04 shift types · cycles · generate · slices
  //   RosteringPatternModule     P2-T05 patterns · days · duplicates
  //   RosteringAssignmentModule  P2-T06 dated assignment segments
  //   RosteringCalendarModule    P2-T07 holidays · recognition · special periods
  //   RosteringDeclarationModule P2-T08 client declaration · mapping · variance
  //   RosteringProjectionModule  P2-T09 required-hours · roster-hours · transition-days
  //   RosteringFlipModule        P2-T10 flip preview · confirm · events
  //   RosteringCoverageExceptionModule  0745 temporary coverage exceptions (R-12)
  //
  //   Phase 3 registers SIX modules here EMPTY, before wave 1 starts, for the same reason.
  //   An empty module registers no controller and therefore no route, so every phase-3 path
  //   still answers 404 in the real error envelope — which is the correct red for the
  //   fifty-one spec files that assert against HTTP, and what makes registering them now
  //   safe. T06, T07 and T08 get no module: they own no HTTP surface of their own.
  //   AttendanceImportModule        P3-T05 imports · cleaning report · punches
  //   AttendanceQueueModule         P3-T09 «إجراءات تحت التحقق» and its SLA actions
  //   AttendanceAuthorisationModule P3-T10 overtime authorisation · policy report
  //   AttendanceGridModule          P3-T11 T-1 grid · manual entry · paste · المقترح
  //   AttendanceDeviceModule        P3-T12 devices · pulls · health · travel matrix
  //   SyncModule                    P3-T13 reference slice · outbox · daily sheets (PD-145)
  //
  //   Phase 5 registers TEN modules here EMPTY, before wave 1 starts, for the same reason
  //   (`ORCHESTRATION.md` §2.3). An empty module registers no controller and therefore no
  //   route, so every phase-5 path still answers 404 in the real error envelope — which is
  //   the correct red for the specs that assert against HTTP, and what makes registering
  //   them now safe. T06, T07, T09 and T12 own no HTTP surface of their own and get none.
  //   PayrollRunModule        P5-T05 runs · payslips · trace · person assembly
  //   PayrollPeriodModule     P5-T15 periods · close/reopen · settings
  //   PayrollLeaveModule      P5-T08 leave types · balances · requests
  //   PayrollComponentModule  P5-T09 settlement components
  //   PayrollAdvanceModule    P5-T11 advance windows · advances · recovery
  //   PayrollSsTaxModule      P5-T10/T12 ss-assessments · wage bounds · tax brackets · EOS
  //   PayrollTransferModule   P5-T14 internal transfers
  //   PayrollOverrideModule   P5-T16 override preview/propose/approve/apply/void
  //   PayCycleModule          P5-T17 pay cycles · halves · close-by-decision
  //   DisbursementModule      P5-T13 settlements · payment files · hold/release
  //
  //   Phase 6 registers TWO modules here EMPTY, before wave 1 starts (P6-T02a,
  //   ORCHESTRATION §2.3). An empty module registers no controller and therefore no
  //   route, so every phase-6 path still answers 404 in the real error envelope — the
  //   correct red for the M-file specs that assert against HTTP (§2.5 A "red for the
  //   right reason": a controller registered now with a throwing factory would answer
  //   500, not 404). Delegation CRUD (`/delegations`) stays on `IamPhase1Module`
  //   (landed phase 1, PD-450) — neither module below duplicates it.
  //   WorkflowModule  P6-T03 approval-chains/act/reject/history/queue · P6-T05 batch ·
  //                    P6-T08 notifications · P6-T09 stats/queue-slas · P6-T11 close-policy
  //   PortalsModule   P6-T10 client sheets · employee me/*
  imports: [
    ConfigModule.forRoot({ isGlobal: true }),
    IdentityModule,
    ContractModule,
    ResolveModule,
    MergeModule,
    OnboardingModule,
    MobilizationModule,
    LookupsModule,
    PriceListModule,
    IamPhase1Module,
    RosteringGeneratorModule,
    RosteringPatternModule,
    RosteringAssignmentModule,
    RosteringCalendarModule,
    RosteringDeclarationModule,
    RosteringProjectionModule,
    RosteringFlipModule,
    RosteringCoverageExceptionModule,
    AttendanceImportModule,
    AttendanceQueueModule,
    AttendanceAuthorisationModule,
    AttendanceGridModule,
    AttendanceDeviceModule,
    ClassificationModule,
    SyncModule,
    PayrollRunModule,
    PayrollPeriodModule,
    PayrollLeaveModule,
    PayrollComponentModule,
    PayrollAdvanceModule,
    PayrollSsTaxModule,
    PayrollTransferModule,
    PayrollOverrideModule,
    PayCycleModule,
    BillingQuotationModule,
    DisbursementModule,
    BillingCatalogModule,
    BillingInvoiceModule,
    BillingRunModule,
    BillingReconciliationModule,
    BillingProfitabilityModule,
    BillingCorrectionsModule,
    WorkflowModule,
    PortalsModule,
    MigrationModule,
    ReportingModule,
  ],
  controllers: [
    HealthController,
    AuthController,
    OpenApiController,
    EventsController,
    ReasonCodeController,
    AuditController,
    AuditExplorerController,
    OverrideController,
    UserController,
    CompletenessReportController,
    RuleSetController,
    RuleTemplateController,
    TagController,
    TraceController,
    SiteProfileController,
    DryRunReportController,
    ClientController,
    CommercialContractController,
    SiteController,
    DepartmentController,
    WorkPackageController,
  ],
  providers: [
    { provide: APP_GUARD, useClass: SessionGuard },
    // Order matters and is the point: SessionGuard proves WHO, PermissionGuard proves
    // WHAT, and Nest runs APP_GUARD providers in declaration order. Registered in
    // P1-FIX-01, after gates/p1/scoped-external-rep.spec.ts found that nothing had ever
    // proved the second half — `can()` was implemented, matrix-tested 1,196 ways, and
    // called by no controller, so every phase-0 endpoint answered any authenticated
    // session of either realm.
    { provide: APP_GUARD, useClass: PermissionGuard },
    { provide: APP_INTERCEPTOR, useClass: IdempotencyInterceptor },
    { provide: APP_FILTER, useClass: ErrorEnvelopeFilter },
  ],
})
export class AppModule {}
