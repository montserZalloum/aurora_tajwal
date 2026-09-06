import type { PunchSource, PunchSourceResult, PunchSourceWindow } from '@tajwal/contracts'
import { parseBioTimeText } from './biotime-export.parser.js'
import { createCsvUploadSource } from './csv-upload.parser.js'

/**
 * `spec.md` §2.2's `PunchSource` list: `BioTimeExportFile`, `BioTimeApi`, `FiloXlsFile`
 * (P3-T06's), `CsvUpload`. This file is the two T05 owns, plus the `BioTimeApi` stub.
 */

export function createBioTimeExportFileSource(bytes: Uint8Array | Buffer): PunchSource {
  return {
    kind: 'biotime_export',
    async listPunches(_window: PunchSourceWindow): Promise<PunchSourceResult> {
      return parseBioTimeText(Buffer.from(bytes).toString('utf8')).result
    },
  }
}

export { createCsvUploadSource }

/**
 * Raised by `BioTimeApi.listPunches()` when the device has no credentials configured — every
 * seeded device today (`api/db/seed/p3/devices.ts`, `ensureDeviceFixture`), so this is the
 * ONLY outcome this stub can ever produce. `spec.md` §2.2 / §8: *"credentials pending —
 * `device_pull.status = skipped_no_credentials`, an alert is raised, never a fake success."*
 * P3-T12 owns the pull job that catches this and writes that status; nothing in this lane's
 * own spec files asserts this class's shape, so it stays a plain, named `Error` subclass.
 */
export class NoCredentialsError extends Error {
  constructor(serial: string) {
    super(`device ${serial} has no BioTime API credentials configured (has_credentials = false)`)
    this.name = 'NoCredentialsError'
  }
}

/**
 * The permanent BioTime-pull STUB (spec.md §2.2, §8). It has no credentials path at all —
 * `has_credentials` is hardcoded `false` on every device this phase seeds — so it reports
 * that fact rather than ever returning a plausible empty `PunchSourceResult`: *"never a fake
 * success"* is `spec.md`'s own wording, and an empty successful result IS the fake success.
 * A real BioTime credentials integration is a later adapter behind the same `kind:
 * 'biotime_pull'` and is deliberately not built here.
 */
export function createBioTimeApiSource(device: {
  id: string
  serial: string
  has_credentials: boolean
}): PunchSource {
  return {
    kind: 'biotime_pull',
    async listPunches(_window: PunchSourceWindow): Promise<PunchSourceResult> {
      if (!device.has_credentials) throw new NoCredentialsError(device.serial)
      throw new Error(
        `BioTimeApi: device ${device.serial} reports credentials but no real API integration ` +
          'exists yet — a later adapter, not this stub, is what would reach it',
      )
    },
  }
}
