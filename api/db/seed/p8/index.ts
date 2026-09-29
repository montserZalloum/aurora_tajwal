import { closeP8SeedPeriod } from './close-period.js'
import { loadMigrationReasonCodes } from './reason-codes.js'
import { seedReportTemplates } from './templates.js'
import { seedP8Users } from './users.js'
import { seedSemanticFields } from './semantic-fields.js'

export async function seedPhase8(): Promise<void> {
  await loadMigrationReasonCodes()
  await seedSemanticFields()
  await seedReportTemplates()
  await seedP8Users()
  await closeP8SeedPeriod()
}
