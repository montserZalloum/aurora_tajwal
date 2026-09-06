import type { TravelMatrixService } from './index.js'
import { owedBy } from './not-implemented.js'

/** P3-T12a owns this file: the travel matrix. */

export function createTravelMatrixService(): TravelMatrixService {
  return owedBy('TravelMatrixService', 'P3-T12a')
}
