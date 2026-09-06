import type { PunchSourceRunner } from './index.js'
import { createIngestRunner } from './ingestion/import.service.js'

/** P3-T05 owns this file: the BioTime export importer, its evidence, and the `PunchSource` port. */

export function createPunchSourceRunner(): PunchSourceRunner {
  return createIngestRunner()
}
