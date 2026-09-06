import type { PunchSource, PunchSourceResult, PunchSourceWindow } from '@tajwal/contracts'
import { parseBioTimeText, type ParsedFile } from './biotime-export.parser.js'

/**
 * The `csv_upload` `PunchSource` — `spec.md §2.2` gives a manual CSV upload the SAME
 * ten-column BioTime contract a real export carries, so this file is a thin wrapper: bytes
 * to a UTF-8 string, then `parseBioTimeText`'s shared reading of the format. It exists as
 * its own file — rather than a function inside the BioTime parser — because `gate.md` §2a
 * and `DECISIONS.md` (PD-142) both name it, and because a future `.xls`/pull source will
 * hand the same `ParsedFile` shape to the same `PunchSourceRunner`.
 */

export function parseCsvUpload(bytes: Uint8Array | Buffer): ParsedFile {
  const text = Buffer.from(bytes).toString('utf8')
  return parseBioTimeText(text)
}

/**
 * `listPunches(window)` ignores `window`: a byte-based source already holds everything it
 * will ever hold, and the declared-window CHECK (`ingestion/import.service.ts`, over
 * `IngestContext.declaredWindow`) is what filters what actually lands, not this port.
 */
export function createCsvUploadSource(bytes: Uint8Array | Buffer): PunchSource {
  return {
    kind: 'csv_upload',
    async listPunches(_window: PunchSourceWindow): Promise<PunchSourceResult> {
      return parseCsvUpload(bytes).result
    },
  }
}
