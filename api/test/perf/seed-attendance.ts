/** P3-T20 generated benchmark input; generated data is never committed. */
export type AttendancePerfDataset = {
  legalEntityId: string
  deviceId: string
  deviceSerial: string
  period: string
  contractIds: string[]
  bytes: Buffer
  filename: string
  history: Array<{ month: string; rows: number }>
  expected: {
    parsedRows: number
    physicalRows: number
    pairs: number
    markerBadge: string
    markerSourceRow: number
  }
}

/**
 * Reuse the canonical 456-person shutdown cohort, add the remaining import population
 * and 36 historical months. Every incoming person has a site-scoped badge and an
 * employed contract. One 08:00–16:00 pair per person/day plus one later 08:01 duplicate
 * check-in. History is backdrop only: no incoming import outcomes are seeded.
 */
export async function seedAttendancePerfDataset(): Promise<AttendancePerfDataset> {
  throw new Error('P3-T20: generate the 80k import input and three-year punch history')
}
