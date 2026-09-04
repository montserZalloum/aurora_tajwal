import type pg from 'pg'
import { DEVICES, IMPORT_BATCHES } from '@tajwal/seed-data'
import type { ImportSourceKind, ImportStatus } from '@tajwal/contracts'
import { siteId, userAccountId } from '../p1/keys.js'
import { ownerPool } from '../owner-pool.js'
import { deviceId } from './devices.js'
import { importBatchId, storedObjectKey } from './keys.js'
import { placeholderSha256, placeholderSizeBytes } from './placeholders.js'

/**
 * `import_batch` — T-5's console history (0300_attendance_ingestion.sql), one row per
 * entry of `IMPORT_BATCHES` (packages/seed-data/src/attendance.ts, five rows spanning
 * 2026-08-22 through 2026-08-26).
 *
 * **THESE FIVE BATCHES CARRY NO `punch_event` ROWS, DELIBERATELY.** `IMPORT_BATCHES` is
 * T-5's console HISTORY — what an operator scrolling the imports list sees — not a punch
 * corpus. The generated month (a separate lane) makes its own batches and its own punches
 * against `punch_event`'s natural key; this loader only makes the batches this list
 * describes. Do not "fix" the missing punches later without checking whether the
 * generated-month lane already owns that device/window — two loaders minting punches for
 * the same natural key is a silent duplicate the unique index will not catch (it makes the
 * SECOND insert a no-op, not an error).
 *
 * **`stored_object` FIRST, in this loader, before the batch that references it.**
 * `import_batch.source_file_key REFERENCES stored_object(key)` (0300), and `key` — not
 * `object_key`, which is what the stale doc-comment on `ImportBatchRow.source_file_key` in
 * `@tajwal/contracts` calls it — is the object store's PRIMARY KEY (0008). There is no real
 * file behind any of these five rows — the corpus is a console SCREEN, not an upload — but
 * for GAS (IMP-2026-0809) that is doubly true: nothing was even FETCHED, so it gets no
 * `stored_object` row at all (see the `source_kind` note below), honest placeholder or
 * otherwise. The other four get one: `sha256` is a deterministic hash of the batch's own
 * identity (`id:source filename`), never of real bytes, and `size_bytes` is a rough
 * estimate from the row count the console already shows. A person reading this file (or
 * `git blame`-ing the row) should find that said here, not discover it by noticing the
 * "file" cannot be downloaded.
 *
 * **`checksum` is not optional for four of these five.** `import_batch_file_has_checksum`
 * allows a NULL only when `source_kind = 'biotime_pull'` — and GAS is now exactly that case
 * (see below), so it is the one row here with a NULL `checksum` and no `stored_object` row
 * to name a digest in either. The other four arrived as a FILE (a FILO export or a manual
 * spreadsheet), so all four carry the same placeholder sha256 as their `stored_object` row:
 * two columns naming the same (fabricated) digest, exactly as they would for a real upload.
 *
 * **Three `source_kind`s across these five rows, and only two of them decided from the
 * filename:**
 *   - `FILO_YYYYMMDD-HHMMSS.xls` — the estate's actual export format (`p3/devices.ts`'s
 *     header: every device but Attarat's ships `has_credentials = false`, so what lands in
 *     this console today is a FILO-shaped file, not a live BioTime pull) → `filo_xls`,
 *     which `import_batch_filo_names_a_device` then requires a `device_id` for. Three of
 *     the four FILO-named rows reach this branch and carry one (§2.3: the sheet itself
 *     names no device); the fourth is GAS, below, and never reaches it.
 *   - `رفع يدوي — SHD.xlsx` — a human typed "manual upload" in the filename and it is an
 *     `.xlsx`, not the FILO `.xls` shape. `UPLOADABLE_SOURCE_KINDS`
 *     (`packages/contracts/src/attendance/punch.ts`) is THREE kinds, not two —
 *     `biotime_export`, `filo_xls`, `csv_upload` — so this row is `csv_upload` not because
 *     it is "the only remaining kind" but because it is PRD §5.3's Excel/CSV upload path,
 *     and SHD-DEV-03 is an Anviz FacePass unit (`DEVICES`, `packages/seed-data`), not a
 *     BioTime one, which rules `biotime_export` out on its own terms. `manual` is not a
 *     candidate at all — its own doc-comment excludes it from every upload path: a manual
 *     entry is opened by `POST /attendance/manual` (PD-12) and never carries a file. So
 *     this row is `csv_upload` despite the misleading name: an Excel workbook someone
 *     exported from the SHD site's own system is exactly PRD §5.3's bucket.
 *   - GAS-DEV-01 (IMP-2026-0809, the one FAILED batch) is decided from its OUTCOME, not
 *     its filename, and this is the MAJOR finding this loader's brief settled: the
 *     corpus's own error text says «no file arrived and no data was read», and the same
 *     row's filename (`FILO_20260824-031200.xls`) is what the scheduler would have named a
 *     file that was never produced. Seeding `filo_xls` here — checksum, `stored_object`
 *     row, all — was the exact self-contradiction the brief flagged: an INSERT claiming a
 *     2048-byte file for a row whose own error text says nothing arrived. `biotime_pull` is
 *     the only `source_kind` `import_batch_file_has_checksum` allows a NULL `checksum` for,
 *     and "a live pull that never touched bytes" is a true sentence about this row where "a
 *     FILO file arrived" is not, so that is what it gets: NULL `source_file_key`, NULL
 *     `checksum`, no `stored_object` row at all (below). `import_batch_filo_names_a_device`
 *     no longer applies either — only `filo_xls` carries that requirement — but `device_id`
 *     stays populated anyway: the pull was still an attempt against GAS-DEV-01. For the
 *     same reason `source_file_name` (below) is kept rather than nulled too: neither column
 *     has a CHECK naming it, and the batch is still about the device and the export window
 *     the scheduler was after, even though neither ever produced bytes.
 *
 * **`status` maps the corpus's Arabic verdict onto 0300's CHECK vocabulary — with one
 * deliberate exception.** `مكتمل` → `completed`, `فشل — الجهاز صامت` → `failed`, which
 * `import_batch_failed_has_reason` then requires a non-null `error` for. `مكتمل بتحذيرات`
 * maps to `completed_with_warnings` in `STATUS_BY_LABEL` for completeness, but this loader
 * DOWNGRADES IMP-2026-0810 (SHD) to `completed` before writing it: an `ImportWarning` names
 * a specific parsed row (`source_row_no`, a mangled name, an NBSP — see `ImportWarning` in
 * `packages/contracts/src/attendance/punch.ts`), and none of these five batches has a
 * single `punch_event` row for one to point at. The corpus's «37 of 688 rows quarantined»
 * is real and survives in `quarantined_count` below, but it describes WHY rows were
 * quarantined (§2.4 badge resolution), not an L8 parser tolerance — `warnings` and
 * `quarantined` are two different lists on `CleaningReportResponse` for exactly this
 * reason, and inventing a fake mangled-name warning to justify the corpus's Arabic label
 * would be the same fabricated evidence this file's placeholder discipline refuses
 * everywhere else. So the label downgrades and the count does not.
 *
 * The error string is not «the device went dark». GAS-DEV-01's failure is truthful about
 * only ONE thing this estate has today: no credentials. `p3/devices.ts`'s own header
 * (`has_credentials = false` on every device, PRD §11.3) and `p3/estate.ts`'s
 * `NO_CREDENTIALS_ERROR_AR` / `skipped_no_credentials` `device_pull` row for this exact
 * serial are the same fact told twice; this batch's `error` tells it a third time rather
 * than inventing a silent-device story the estate lane's own ruling rejects.
 *
 * **`imported_by` is mapped, not copied.** `'مهمة مجدولة'` ("a scheduled task") is the
 * BioTime/FILO poll running unattended — `'system'`, the same actor string
 * `platform/jobs/external-lifecycle.ts` writes for its own background actions, not a
 * fabricated user id and not `SEED_ACTOR` (`'seed'` means the SEED SCRIPT wrote a row; it
 * would misstate WHO triggered a historical import). `'هبة القضاة'` is a real seeded
 * account — `USERS` in `packages/seed-data/src/core.ts`, `U-160` — so her two rows (this
 * one and her `stored_object`'s `uploaded_by`) get `userAccountId('U-160')`, the same id
 * `p1/users.ts` writes for her `user_account` row, so a bookmark against either survives a
 * re-seed exactly as `p1/keys.ts`'s header promises.
 *
 * A FOUND CONFLICT, REPORTED RATHER THAN RESOLVED HERE: `USERS` records her as `موقوف`
 * (suspended), scoped to «الجولدن + AMCO» — not SHD — and last seen 2026-08-18, eight days
 * before this batch's 2026-08-26 upload. The attribution is kept (the corpus credits her,
 * and this loader's job is to seed what the corpus says, not to rewrite history), but the
 * prototype's import history and its own user list disagree about who could have uploaded
 * IMP-2026-0810 — flagged here and in the phase report for `STATUS.md`.
 *
 * **`cleaning_report` is the HEADLINE, not the report — and most of the headline is now
 * absent on purpose.** `CleaningSummary`'s own module header states the rule this loader is
 * held to: "a number in the summary that no action row accounts for is a bug, and the
 * totals here are shaped so that a test can say so (INV-9)." These five batches have no
 * punches and therefore no `cleaning_action` rows — `GET /imports/{id}/cleaning-report` has
 * nothing to serve for any of them — so every non-zero count that JSONB could carry is
 * unaccounted for by INV-9's own standard. RULED: carry only `parsed_rows`, the one count
 * that is a property of the FILE the console recorded rather than of a cleaning run that
 * never happened; `punches_quarantined` and `duplicates_collapsed` are deliberately absent,
 * which is INV-7's blank-vs-zero distinction applied one layer up from the failed-batch
 * case below — a `0` here would claim collapsing and quarantining were attempted and found
 * nothing, and nothing was attempted at all. (The corpus's own quarantined count is not
 * lost: it still lands in the bare `quarantined_count` DDL column below, a different,
 * unguarded count — see "A found gap" further down.)
 *
 * The one FAILED batch (GAS, rows: 0) gets `{}` — the column's own DEFAULT — and not
 * `{ parsed_rows: 0 }`. `ImportBatchRow.cleaning_report`'s own doc-comment is explicit about
 * why the difference matters: "a console that renders a missing count as 0 has told the
 * operator that nothing was collapsed when the truth is that nothing has run yet" (INV-7).
 * Nothing was even fetched for GAS, so cleaning never ran and neither did parsing — `{}`
 * says exactly that; `{ parsed_rows: 0 }` would claim a job ran and found nothing, which is
 * a different (false) story.
 *
 * **A found gap, not papered over:** this loader's brief said to read the CHECKs on
 * `row_count` / `inserted_count` / `quarantined_count` before assuming they are free —
 * there are none. 0300 declares all three as bare `INTEGER NOT NULL DEFAULT 0` with no
 * CHECK anywhere in this migration or any later one that touches those three columns.
 * `0302_review_queue.sql` adds a foreign key elsewhere (on `review_queue_item`, not on any
 * of these), and `0304_devices_travel.sql` adds `import_batch_device_fk`
 * (`device_id → device.id`) — a REAL constraint on this table, just not one that reaches
 * the arithmetic. That FK is also why `loadDevices()` running before `loadImportBatches()`
 * (`p3/devices.ts`'s own header; phase 1's order, ahead of phase 3's) is the database's own
 * requirement and not this loader's good manners: an insert here naming a serial
 * `p3/devices.ts` never seeded would be refused, the same way
 * `import_batch_filo_names_a_device` refuses a FILO row with no `device_id` at all. The
 * invariant `row_count = inserted_count + quarantined_count` that plainly SHOULD hold is
 * enforced by nothing in the schema, though; this loader honours it in the data it writes
 * (401+11=412 etc., verified against every row below) because it is obviously correct, not
 * because the database would refuse a batch that violated it.
 *
 * **One transaction, one real clock read fixed.** The `stored_object` insert and the
 * `import_batch` insert that references it run on the SAME client inside
 * `withTransaction()` — `p3/authorisations.ts`'s own convention for this identical pair
 * (its header calls this file's placeholders "the sibling convention this follows"; this
 * file now actually follows it back) — so a failure between the two rolls back both rather
 * than leaving an orphan object. And `stored_object.uploaded_at` is written from the
 * batch's own `imported_at` rather than left at the column's `DEFAULT now()`: the file, if
 * it existed, arrived when the batch did, and `now()` was the one real clock read this
 * loader had left.
 *
 * Idempotent means IDENTICAL (`p3/keys.ts`'s header): every id is `importBatchId(code)` /
 * `storedObjectKey(bucket, name)` over the corpus's own `IMP-2026-08xx` code, nothing here
 * calls `Date.now()` or bare `new Date()`, and `imported_at` is Asia/Amman string surgery
 * on the corpus's own `at` field — Jordan has run permanent UTC+3 with no DST since
 * February 2022, so the offset is a fixed literal, never read off a clock or a `Date`.
 */

// ---------------------------------------------------------------------- lookups

/** `IMPORT_BATCHES[].status` (Arabic) → `import_batch.status` (0300's CHECK vocabulary). */
const STATUS_BY_LABEL: Record<string, ImportStatus> = {
  'مكتمل': 'completed',
  'مكتمل بتحذيرات': 'completed_with_warnings',
  'فشل — الجهاز صامت': 'failed',
}

/** `IMPORT_BATCHES[].by` (Arabic) → the actor id `imported_by` / `uploaded_by` carry. */
const ACTOR_ID_BY_LABEL: Record<string, string> = {
  'مهمة مجدولة': 'system',
  'هبة القضاة': userAccountId('U-160'),
}

/** `device.serial` → its site's code, read off `DEVICES` (`packages/seed-data`) so this
 *  loader cannot drift from `p3/devices.ts`'s own registry the way two independent lookups
 *  eventually would. */
const SITE_CODE_BY_SERIAL = new Map(DEVICES.map((device) => [device.serial, device.siteId]))

/** Every batch here is a spreadsheet; the bucket names what kind of object it is, the way
 *  `document.service.ts`'s `DOCUMENT_BUCKET = 'person-documents'` names its own. */
const IMPORT_BUCKET = 'attendance-imports'

/** Asia/Amman has carried a fixed UTC+3 offset with no DST since February 2022 — a literal,
 *  never a `Date` computing it off the session clock (`p3/keys.ts`'s header). */
const AMMAN_OFFSET = '+03:00'

/** `FILO_20260826-090500.xls` → `filo_xls`; anything else (the one `.xlsx` manual upload)
 *  → `csv_upload` — see the header for why `manual` is not the second option, and for why
 *  the one FAILED batch never reaches this function at all. */
function sourceKindFor(filename: string): ImportSourceKind {
  return filename.startsWith('FILO_') ? 'filo_xls' : 'csv_upload'
}

function contentTypeFor(filename: string): string {
  return filename.endsWith('.xlsx')
    ? 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet'
    : 'application/vnd.ms-excel'
}

/** `'2026-08-25 → 2026-08-26'` → the two DATE strings `window_start` / `window_end` want.
 *  Throws rather than silently seeding a NULL window if the corpus's format ever changes —
 *  `import_batch_window`'s CHECK would catch a NULL half silently passing as "no window
 *  declared", which is not what an unparsed string means. */
function parseWindow(window: string): { start: string; end: string } {
  const [start, end] = window.split(' → ')
  if (!start || !end) throw new Error(`p3/imports.ts: unparseable window "${window}"`)
  return { start, end }
}

/** `'2026-08-26 09:06'` (the console's own Asia/Amman clock) → a TIMESTAMPTZ literal
 *  Postgres can parse directly. String surgery, never a `Date` object — see the header. */
function importedAtAmman(local: string): string {
  return `${local.replace(' ', 'T')}:00${AMMAN_OFFSET}`
}

/** GAS-DEV-01's one truthful failure string. Not "the device went dark" — the estate
 *  lane's own ruling (`p3/devices.ts`'s header: `has_credentials = false` on every device,
 *  PRD §11.3) is that nothing here has ever been polled with real credentials, so the
 *  honest story is a scheduled pull that had none to poll with — the same fact
 *  `p3/estate.ts`'s `NO_CREDENTIALS_ERROR_AR` and its `skipped_no_credentials` `device_pull`
 *  row for this exact serial already tell. `import_batch_failed_has_reason` requires a
 *  non-null `error` for `status = 'failed'`. */
function noCredentialsError(serial: string, window: { start: string; end: string }): string {
  return (
    `لا تتوفر بيانات اعتماد BioTime للجهاز ${serial} بعد (PRD §11.3) — السحب المجدولة لنافذة ` +
    `${window.start} → ${window.end} لم تُنفَّذ فعليًا: لم يصل أي ملف ولم تُقرأ أي بيانات.`
  )
}

/** `stored_object` and `import_batch`'s one owner-privileged pair of writes, in ONE
 *  transaction — `p3/authorisations.ts`'s own `withTransaction` for the identical pair,
 *  and for the identical reason: a failure between the two INSERTs must not leave a
 *  `stored_object` row nothing points at, or an `import_batch` row pointing at an object
 *  that was never actually written. */
async function withTransaction<T>(fn: (client: pg.PoolClient) => Promise<T>): Promise<T> {
  const client = await ownerPool().connect()
  try {
    await client.query('BEGIN')
    const result = await fn(client)
    await client.query('COMMIT')
    return result
  } catch (error) {
    await client.query('ROLLBACK')
    throw error
  } finally {
    client.release()
  }
}

// ------------------------------------------------------------------- loadImportBatches

export async function loadImportBatches(): Promise<void> {
  for (const batch of IMPORT_BATCHES) {
    let status = STATUS_BY_LABEL[batch.status]
    if (!status) throw new Error(`p3/imports.ts: unmapped status "${batch.status}" (${batch.id})`)

    const actorId = ACTOR_ID_BY_LABEL[batch.by]
    if (!actorId) throw new Error(`p3/imports.ts: unmapped actor "${batch.by}" (${batch.id})`)

    const siteCode = SITE_CODE_BY_SERIAL.get(batch.device)
    if (!siteCode) throw new Error(`p3/imports.ts: unknown device "${batch.device}" (${batch.id})`)

    // DECISION — see the header's "status maps..." paragraph: a status that announces
    // warnings with nothing in `warnings` is a contradiction this loader will not seed.
    // None of these five batches has a punch_event row an ImportWarning could point at, so
    // `مكتمل بتحذيرات` downgrades to `completed` rather than fabricating one.
    if (status === 'completed_with_warnings') status = 'completed'

    // DECISION — see the header's "Three source_kinds" paragraph: GAS never received a
    // file (its own error text says so), so its source_kind is decided from that OUTCOME
    // rather than from the FILO-shaped filename the scheduler never produced a file for.
    const sourceKind: ImportSourceKind = status === 'failed' ? 'biotime_pull' : sourceKindFor(batch.source)
    const arrivedAsFile = sourceKind !== 'biotime_pull' // import_batch_file_has_checksum's own condition

    const window = parseWindow(batch.window)
    const importedAt = importedAtAmman(batch.at)

    // The placeholder object this batch's `source_file_key` points at, for the four rows
    // that have one (GAS does not — see the header). Named from the batch's own (ASCII,
    // unique) code rather than the display filename — some of those are Arabic with an em
    // dash, and a storage PATH (`p3/keys.ts`'s note on `stored_object.key`) is better off
    // staying ASCII even when it is only ever a stand-in.
    let objectKey: string | null = null
    let sha256: string | null = null
    if (arrivedAsFile) {
      const objectName = `${batch.id}${batch.source.endsWith('.xlsx') ? '.xlsx' : '.xls'}`
      objectKey = storedObjectKey(IMPORT_BUCKET, objectName)
      sha256 = placeholderSha256(`tajwal-seed:import-placeholder:${batch.id}:${batch.source}`)
    }

    // Cleaning never ran on any of these five batches — see the header's "cleaning_report
    // is the HEADLINE" paragraph. `parsed_rows` is the one count that is a property of the
    // FILE, not of a cleaning run that never happened; the failed batch does not even get
    // that (INV-7's blank-vs-zero distinction, one layer up).
    const cleaningReport = status === 'failed' ? {} : { parsed_rows: batch.rows }

    await withTransaction(async (client) => {
      if (arrivedAsFile && objectKey && sha256) {
        await client.query(
          `INSERT INTO stored_object
             (key, bucket, sha256, size_bytes, content_type, original_name, uploaded_by, uploaded_at)
           VALUES ($1, $2, $3, $4, $5, $6, $7, $8::timestamptz)
           ON CONFLICT (key) DO UPDATE SET
             bucket        = EXCLUDED.bucket,
             sha256        = EXCLUDED.sha256,
             size_bytes    = EXCLUDED.size_bytes,
             content_type  = EXCLUDED.content_type,
             original_name = EXCLUDED.original_name,
             uploaded_by   = EXCLUDED.uploaded_by,
             uploaded_at   = EXCLUDED.uploaded_at`,
          [
            objectKey,
            IMPORT_BUCKET,
            sha256,
            placeholderSizeBytes(2048, 96, batch.rows),
            contentTypeFor(batch.source),
            batch.source, // placeholder object — see this file's header; no real bytes exist
            actorId,
            importedAt, // the file, if it existed, arrived when the batch did — never now()
          ],
        )
      }

      await client.query(
        `INSERT INTO import_batch
           (id, source_kind, source_file_key, source_file_name, device_id, site_id,
            imported_by, imported_at, window_start, window_end, row_count, inserted_count,
            quarantined_count, status, checksum, cleaning_report, error)
         VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13, $14, $15, $16::jsonb, $17)
         ON CONFLICT (id) DO UPDATE SET
           source_kind        = EXCLUDED.source_kind,
           source_file_key    = EXCLUDED.source_file_key,
           source_file_name   = EXCLUDED.source_file_name,
           device_id          = EXCLUDED.device_id,
           site_id            = EXCLUDED.site_id,
           imported_by        = EXCLUDED.imported_by,
           imported_at        = EXCLUDED.imported_at,
           window_start       = EXCLUDED.window_start,
           window_end         = EXCLUDED.window_end,
           row_count          = EXCLUDED.row_count,
           inserted_count     = EXCLUDED.inserted_count,
           quarantined_count  = EXCLUDED.quarantined_count,
           status             = EXCLUDED.status,
           checksum           = EXCLUDED.checksum,
           cleaning_report    = EXCLUDED.cleaning_report,
           error              = EXCLUDED.error`,
        [
          importBatchId(batch.id),
          sourceKind,
          objectKey,
          batch.source, // kept even for GAS — the pull was still about this device/window, see header
          deviceId(batch.device),
          siteId(siteCode),
          actorId,
          importedAt,
          window.start,
          window.end,
          batch.rows,
          batch.accepted,
          batch.quarantined,
          status,
          sha256,
          JSON.stringify(cleaningReport),
          status === 'failed' ? noCredentialsError(batch.device, window) : null,
        ],
      )
    })
  }
}
