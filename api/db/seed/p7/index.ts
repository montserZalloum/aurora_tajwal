import { seedCheckoutSiteProfile } from '../site-profiles.js'
import { seedContractBillingTerms, seedInvoiceTemplates, seedNonLaborCatalogue, seedSvUnconfirmedRate } from './catalog.js'
import { attachSeededContractsToWalkPackages } from './contracts.js'
import { seedDailyWageWalkPriceCells } from './price-lists.js'
import { seedAcceptedQuotation, seedDraftAndSentQuotations } from './quotations.js'
import { loadBillingWalk } from './walk.js'
import { restoreLegacyOvertimeCloseWitness } from '../p5/walk.js'

/** Phase 7's deterministic commercial rows and, for seedAll, the approved billing walk (spec §6, R-14). */
export async function seedPhase7(options: { walk?: boolean } = {}): Promise<void> {
  await seedNonLaborCatalogue()
  await seedInvoiceTemplates()
  await seedContractBillingTerms()
  await seedSvUnconfirmedRate()
  await seedDailyWageWalkPriceCells()
  await seedCheckoutSiteProfile()
  await attachSeededContractsToWalkPackages()
  await seedDraftAndSentQuotations()
  await seedAcceptedQuotation()
  if (options.walk ?? false) {
    await loadBillingWalk()
    await restoreLegacyOvertimeCloseWitness()
  }
}
