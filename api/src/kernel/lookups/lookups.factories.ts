import { PgDefaultRateService } from './default-rate.service.js'
import { PgJobTitleService } from './job-title.service.js'
import { PgLookupReferenceRegistry, PgLookupService } from './lookup-catalogue.service.js'
import type { DefaultRateService, JobTitleService, LookupReferenceRegistry, LookupService } from './index.js'

/** P1-T04: the six A-6 lookups, job titles and grades, and the default rate matrix. */

export function createLookupService(): LookupService {
  return new PgLookupService()
}

export function createLookupReferenceRegistry(): LookupReferenceRegistry {
  return new PgLookupReferenceRegistry()
}

export function createJobTitleService(): JobTitleService {
  return new PgJobTitleService()
}

export function createDefaultRateService(): DefaultRateService {
  return new PgDefaultRateService()
}
