import type { ProjectionService } from '../index.js'
import { owedBy } from '../not-implemented.js'

/**
 * P2-T09 owns this file, and it sits inside `projections/` rather than beside the other
 * six lane factories for one reason: this is the only namespace in the repository where
 * the words `required_hours` / `matloob` / `target_hours` / `mandatory_hours` may appear
 * (CONVENTIONS §3, PRD-INV-2's third mechanism). `pnpm lint:money` rejected the first
 * draft of this file at the rostering root for naming the column in a comment — which is
 * the CI grep doing exactly what INV-2 asks of it.
 */

export function createProjectionService(): ProjectionService {
  return owedBy('ProjectionService', 'P2-T09')
}
