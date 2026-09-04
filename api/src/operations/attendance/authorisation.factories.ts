import type { OvertimeAuthorizationService } from './index.js'
import type { OvertimeCoverageReader } from '@tajwal/contracts'
import { owedBy } from './not-implemented.js'

/** P3-T10 owns this file: overtime authorisation, the coverage reader and the gate-from date. */

export function createOvertimeAuthorizationService(): OvertimeAuthorizationService {
  return owedBy('OvertimeAuthorizationService', 'P3-T10')
}

export function createOvertimeCoverageReader(): OvertimeCoverageReader {
  return owedBy('OvertimeCoverageReader', 'P3-T10')
}
