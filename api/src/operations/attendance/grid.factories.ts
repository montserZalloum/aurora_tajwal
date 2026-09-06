import type { GridService } from './index.js'
import { owedBy } from './not-implemented.js'

/** P3-T11a owns this file: the grid read surface (`GET /attendance/grid`, `GET
 *  /attendance/person-month`) and, once T11b lands, the write methods. */

export function createGridService(): GridService {
  return owedBy('GridService', 'P3-T11a')
}
