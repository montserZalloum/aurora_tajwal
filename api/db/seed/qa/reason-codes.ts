import { seedReasonCodes } from '../catalog.js'
import { loadPhase1ReasonCodes } from '../p1/reason-codes.js'
import { loadPayrollReasonCodes } from '../p5/reason-codes.js'
import { loadCloseReasonCodes, loadWorkflowReasonCodes } from '../p6/reason-codes.js'
import { loadMigrationReasonCodes } from '../p8/reason-codes.js'

/** Reuse each product reason-code loader; all are idempotent and avoid seeding business data. */
export async function ensureQaReasonCodeVocabularies(): Promise<void> {
  await seedReasonCodes()
  await loadPhase1ReasonCodes()
  await loadPayrollReasonCodes()
  await loadWorkflowReasonCodes()
  await loadCloseReasonCodes()
  await loadMigrationReasonCodes()
}
