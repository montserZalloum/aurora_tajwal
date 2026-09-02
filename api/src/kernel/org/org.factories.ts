import type {
  ClientService,
  CommercialContractService,
  DepartmentService,
  SiteService,
  WorkPackageService,
} from './index.js'
import { PgClientService } from './client.service.js'
import { PgCommercialContractService } from './commercial-contract.service.js'
import { PgSiteService } from './site.service.js'
import { PgDepartmentService } from './department.service.js'
import { PgWorkPackageService } from './work-package.service.js'

/**
 * P1-T03's five factories, split out of `index.ts` the way `kernel/rules/index.ts`
 * splits `createRuleSetService` into `authoring.factories.ts` — so that `index.ts`
 * itself stays a single line of re-export per lane and two lanes editing this module
 * at once (P1-T04's `createPriceListService`) never touch the same lines of it.
 *
 * Each factory is a fresh instance per call, the same convention
 * `RuleSetController` documents for its own factories: none of these services hold
 * per-request state, so there is nothing a singleton would buy and one more reason
 * for a not-yet-landed dependency to crash the DI container at bootstrap.
 */

export function createClientService(): ClientService {
  return new PgClientService()
}

export function createCommercialContractService(): CommercialContractService {
  return new PgCommercialContractService()
}

export function createSiteService(): SiteService {
  return new PgSiteService()
}

export function createDepartmentService(): DepartmentService {
  return new PgDepartmentService()
}

export function createWorkPackageService(): WorkPackageService {
  return new PgWorkPackageService()
}
