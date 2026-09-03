import type { ProjectionService } from '../index.js'
import { requiredHours, rosterHours, transitionDays } from './read.js'

/**
 * P2-T09 owns this file, and it sits inside `projections/` rather than beside the other
 * six lane factories for one reason: this is the only namespace in the repository where
 * the words `required_hours` / `matloob` / `target_hours` / `mandatory_hours` may appear
 * (CONVENTIONS §3, PRD-INV-2's third mechanism). `pnpm lint:money` rejected the first
 * draft of this file at the rostering root for naming the column in a comment — which is
 * the CI grep doing exactly what INV-2 asks of it.
 *
 * READ ONLY, and the absence of a create/update/delete method here is the service-layer
 * half of PRD-INV-2's first mechanism: `read.ts` never accepts a `RequiredHours` or
 * `RosterHours` value from a caller, only ever computes and returns one.
 */

export function createProjectionService(): ProjectionService {
  return { requiredHours, rosterHours, transitionDays }
}
