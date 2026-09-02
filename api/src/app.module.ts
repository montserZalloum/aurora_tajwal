import { Module } from '@nestjs/common'
import { APP_FILTER, APP_GUARD, APP_INTERCEPTOR } from '@nestjs/core'
import { ConfigModule } from '@nestjs/config'
import { IdentityModule } from './kernel/identity/identity.module.js'
import { ContractModule } from './kernel/identity/contract.module.js'
import { ResolveModule } from './kernel/identity/resolve.module.js'
import { MergeModule } from './kernel/identity/merge/merge.module.js'
import { OnboardingModule } from './kernel/identity/onboarding/onboarding.module.js'
import { MobilizationModule } from './kernel/identity/onboarding/mobilization.module.js'
import { LookupsModule } from './kernel/lookups/lookups.module.js'
import { PriceListModule } from './kernel/org/price-list.module.js'
import { IamPhase1Module } from './kernel/iam/iam-phase1.module.js'
import { AuditController } from './kernel/audit/audit.controller.js'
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
  ],
  controllers: [
    HealthController,
    AuthController,
    OpenApiController,
    EventsController,
    ReasonCodeController,
    AuditController,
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
