import type { TravelMatrixService } from './index.js'
import { PgTravelMatrixService } from './devices/travel-matrix.service.js'

/** P3-T12a owns this file: the travel matrix. */

export function createTravelMatrixService(): TravelMatrixService {
  return new PgTravelMatrixService()
}
