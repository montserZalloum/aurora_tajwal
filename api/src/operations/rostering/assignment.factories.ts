import type { AssignmentService } from './index.js'
import { PgAssignmentService } from './assignment.service.js'

/** P2-T06 owns this file: dated assignment segments, overlap, split and close. */

export function createAssignmentService(): AssignmentService {
  return new PgAssignmentService()
}
