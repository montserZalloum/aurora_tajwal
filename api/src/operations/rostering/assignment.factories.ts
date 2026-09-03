import type { AssignmentService } from './index.js'
import { owedBy } from './not-implemented.js'

/** P2-T06 owns this file: dated assignment segments, overlap, split and close. */

export function createAssignmentService(): AssignmentService {
  return owedBy('AssignmentService', 'P2-T06')
}
