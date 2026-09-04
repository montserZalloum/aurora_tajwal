import type { PunchSourceRunner } from './index.js'
import { owedBy } from './not-implemented.js'

/** P3-T05 owns this file: the BioTime export importer, its evidence, and the `PunchSource` port. */

export function createPunchSourceRunner(): PunchSourceRunner {
  return owedBy('PunchSourceRunner', 'P3-T05')
}
