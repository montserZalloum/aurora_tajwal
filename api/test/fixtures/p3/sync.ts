import { ownerPool } from '../../setup.js'
import { versionedRosterHash } from '../../../src/surfaces/sync/sync-support.js'
import { fixtureId, seedStoredObjectFixture } from '../p0/index.js'
import { seedOrgFixture } from '../p1/index.js'
import { placeholderSha256 } from '../../../db/seed/p3/placeholders.js'

/**
 * Phase-3 fixtures — the offline surface: the two `legal_entity` settings phase 3 hung off
 * a phase-0 table, the tablet a receipt is addressed to, and the reference slice it was
 * given.
 *
 * Three harness facts shape every builder below.
 *
 *   **Truncation is per TEST** (PD-147 — `api/test/setup.ts:123-126` registers
 *   `truncateAll()` in a `beforeEach`, not a `beforeAll`). Nothing here caches a row id
 *   across calls: the only cross-call state is the two default-id counters
 *   (`seededSyncDeviceClients`, `seededReferenceSlices`), and each only ever hands out a
 *   *fresh* id, so the tables vanishing underneath them costs nothing but a gap in the
 *   numbering.
 *
 *   **Every write goes through `ownerPool()`.** The app role has no INSERT grant on the
 *   append-only tables and no TRUNCATE (migration 0002), so a fixture that reached for
 *   `appPool()` would fail as `insufficient_privilege` inside somebody else's case.
 *
 *   **`legal_entity` is the one table truncation preserves** (`setup.ts:52`) and
 *   `ensureReferenceData()` re-inserts it `ON CONFLICT (code) DO NOTHING`
 *   (`setup.ts:76-89`), which means it never *restores a column*. That is the whole reason
 *   `setAttendanceSettings` exists — see its own comment.
 *
 * Anchors: PRD §7.2, FR-ATT-6/FR-ATT-7, phase-3 spec §1.3 and §2.15; migrations 0303
 * (`ot_authorization_gate_from`) and 0305 (`sync_staleness_window_days`,
 * `sync_device_client`, `sync_reference_slice`); PD-13, PD-125, PD-147, PD-148;
 * §A.2.16–§A.2.18 of the T03a shared-surface handoff.
 */

// ------------------------------------------------------- the two legal_entity settings

export type AttendanceSettings = {
  /**
   * `legal_entity.ot_authorization_gate_from` (`0303:27-28`), the date FR-ATT-6's
   * authorisation gate applies from. **NULL means the gate is off everywhere** and an
   * `entry_date` before it resolves `not_required` with trace reason `pre_gate_date`.
   * A `YYYY-MM-DD` string, because the column is a DATE and `platform/db/pool.ts:29`
   * deliberately keeps DATEs as strings on the way out.
   */
  otAuthorizationGateFrom: string | null
  /**
   * `legal_entity.sync_staleness_window_days` (`0305:87-89`), NOT NULL DEFAULT 7 with a
   * `CHECK (sync_staleness_window_days > 0)`. Past this age a reference slice is stale.
   */
  syncStalenessWindowDays: number
}

/** What a caller may change. An omitted key leaves that column exactly as it was. */
export type AttendanceSettingsPatch = {
  /** `undefined` = leave alone. `null` = turn the gate OFF. A `YYYY-MM-DD` string. */
  otAuthorizationGateFrom?: string | null
  /** `undefined` = leave alone. Must be a positive integer (the column's own CHECK). */
  syncStalenessWindowDays?: number
}

const ISO_DATE = /^\d{4}-\d{2}-\d{2}$/

/**
 * Sets either of phase 3's two `legal_entity` settings and returns **the values they had
 * before**, so the caller can put them back.
 *
 * WHY THIS IS NOT A CONVENIENCE. It closes a live cross-file state leak (PD-148).
 * `setup.ts:52` preserves `legal_entity` from truncation, and `setup.ts:76-89`'s
 * `ensureReferenceData()` re-inserts it `ON CONFLICT (code) DO NOTHING` — so it never
 * restores a column. `0303:27-28` gives `ot_authorization_gate_from` no DEFAULT (NULL until
 * something writes it) and `0305:87-89` gives `sync_staleness_window_days` NOT NULL
 * DEFAULT 7. `api/db/seed/p3/estate.ts:505-511` UPDATEs both, and it runs inside
 * `seedAll()`, which the landed `gates/p3/seed-idempotent.spec.ts` calls **per case**.
 * Once that file has run in a vitest process, every later file in the same process sees
 * the overtime gate ON at 2026-08-01 — so «NULL = the gate is off everywhere» is
 * nondeterministic on file order today, and a three-mode policy split silently
 * short-circuits to `pre_gate_date` for every July record.
 *
 * **No phase-3 spec may assume NULL and none may assume 2026-08-01.** Set what you need,
 * and prefer `withAttendanceSettings` so the restore cannot be forgotten.
 *
 * CONSTRAINTS THIS HELPER OWNS, so no caller can trip them:
 *   - `legal_entity_sync_staleness_window_days_check` (`0305:89`) — a non-integer or a
 *     value ≤ 0 is refused here, by name, rather than arriving as a bare `23514`.
 *   - A MALFORMED `otAuthorizationGateFrom` — it is shape-checked against `YYYY-MM-DD`
 *     before it reaches `$2::date`, so `'yesterday'`, `'2026/02/01'` and `'2026-2-1'` are
 *     refused here by name. That is a SHAPE check and nothing more: `'2026-02-30'` and
 *     `'2026-13-01'` both match the pattern, and a well-shaped impossible date still
 *     reaches the cast and still raises `22007 invalid_datetime_format` there. This helper
 *     does not own that case and does not claim to.
 *   - The row's existence. Migration 0003 creates exactly one `legal_entity` and
 *     `legal_entity_one_default` makes a second structurally impossible, so a missing row
 *     means a harness that has lost its reference data — said here rather than surfacing
 *     as an undefined read three lines later.
 *
 * Passing `{}` changes nothing and simply reads the two current values.
 *
 * The SELECT and the UPDATE are ONE statement: `UPDATE … RETURNING` returns the NEW row,
 * and the whole point of this helper is the OLD one. A data-modifying CTE always runs to
 * completion whether or not the outer query reads it, so `previous` is the pre-image by
 * construction rather than by a second round trip that could interleave.
 */
export async function setAttendanceSettings(
  settings: AttendanceSettingsPatch = {},
): Promise<AttendanceSettings> {
  const setsGate = settings.otAuthorizationGateFrom !== undefined
  const gateFrom = settings.otAuthorizationGateFrom ?? null
  if (setsGate && gateFrom !== null && !ISO_DATE.test(gateFrom)) {
    throw new Error(
      `setAttendanceSettings: otAuthorizationGateFrom must be YYYY-MM-DD or null, ` +
        `got ${JSON.stringify(gateFrom)}`,
    )
  }

  const setsWindow = settings.syncStalenessWindowDays !== undefined
  const windowDays = settings.syncStalenessWindowDays ?? null
  if (setsWindow && (!Number.isInteger(windowDays) || (windowDays as number) <= 0)) {
    throw new Error(
      `setAttendanceSettings: syncStalenessWindowDays must be a positive integer ` +
        `(legal_entity_sync_staleness_window_days_check, 0305:89), got ${String(windowDays)}`,
    )
  }

  const { rows } = await ownerPool().query<{
    ot_authorization_gate_from: string | null
    sync_staleness_window_days: number
  }>(
    `WITH previous AS (
       SELECT id,
              ot_authorization_gate_from::text AS ot_authorization_gate_from,
              sync_staleness_window_days
         FROM legal_entity
        WHERE id = default_legal_entity_id()
     ),
     updated AS (
       UPDATE legal_entity le
          SET ot_authorization_gate_from =
                CASE WHEN $1::boolean THEN $2::date ELSE le.ot_authorization_gate_from END,
              sync_staleness_window_days =
                CASE WHEN $3::boolean THEN $4::integer ELSE le.sync_staleness_window_days END
         FROM previous p
        WHERE le.id = p.id
       RETURNING le.id
     )
     SELECT p.ot_authorization_gate_from, p.sync_staleness_window_days
       FROM previous p
       JOIN updated u ON u.id = p.id`,
    [setsGate, gateFrom, setsWindow, windowDays],
  )

  const previous = rows[0]
  if (!previous) {
    throw new Error(
      'setAttendanceSettings: no legal_entity row for default_legal_entity_id() — the ' +
        'harness has lost the reference data migration 0003 created (setup.ts:76-89).',
    )
  }
  return {
    otAuthorizationGateFrom: previous.ot_authorization_gate_from,
    syncStalenessWindowDays: previous.sync_staleness_window_days,
  }
}

/**
 * Set, run, restore — the form every caller should reach for, because a set-only helper
 * leaks in the other direction and `legal_entity` is the one table truncation will not
 * clean up after it (PD-148).
 *
 * ```ts
 * await withAttendanceSettings({ otAuthorizationGateFrom: null }, async () => {
 *   const response = await app.get('/api/overtime-authorizations/policy?entry_date=2026-09-10')
 *   expect(response.body.decision).toBe('not_required')
 * })
 * ```
 *
 * **The restore runs even when `fn()` throws** — that is the entire contract, since the
 * throwing case is exactly the one that would otherwise poison every later file in the
 * process. The restore writes BOTH columns explicitly (the pre-image `setAttendanceSettings`
 * returned always carries both), so a partial patch is fully undone.
 *
 * If `fn()` and the restore both fail, both are reported: the case's own failure is what a
 * reader needs to see, and a swallowed restore failure is a leak nobody would find.
 */
export async function withAttendanceSettings<T>(
  settings: AttendanceSettingsPatch,
  fn: () => Promise<T>,
): Promise<T> {
  const previous = await setAttendanceSettings(settings)

  let outcome: { ok: true; value: T } | { ok: false; error: unknown }
  try {
    outcome = { ok: true, value: await fn() }
  } catch (error) {
    outcome = { ok: false, error }
  }

  try {
    await setAttendanceSettings(previous)
  } catch (restoreError) {
    if (outcome.ok) throw restoreError
    // The cause IS attached, in AggregateError's third argument below. The rule only
    // recognises the two-argument `new Error(message, { cause })` shape and does not know
    // that AggregateError takes (errors, message, options), so this is a false positive.
    // eslint-disable-next-line preserve-caught-error -- see above; the cause is on line 4 of this call
    throw new AggregateError(
      [outcome.error, restoreError],
      'withAttendanceSettings: fn() failed AND the settings could not be restored — ' +
        'every later file in this vitest process now sees the leaked legal_entity values.',
      { cause: outcome.error },
    )
  }

  if (!outcome.ok) throw outcome.error
  return outcome.value
}

// ----------------------------------------------------------------- sync_device_client

export type SyncDeviceClientFixture = {
  id: string
  label: string
  siteId: string
  /** NULL = the tablet is not scoped to one department. */
  departmentId: string | null
  /** The database's own `::text` rendering, which is how every service here serialises one. */
  enrolledAt: string
  /** Non-null on a RETIRED tablet. INV-10: retired, never deleted. */
  retiredAt: string | null
}

export type EnsureSyncDeviceClientOptions = {
  /** The primary key. Defaults to `n`'s deterministic fixture id. */
  id?: string
  /**
   * Which fixture client this is, when you want a SPECIFIC tablet without inventing an id.
   * Defaults to a per-call counter, never to a constant — see the counter below for why.
   */
  n?: number
  /**
   * Defaults to `seedOrgFixture()`'s site — the column is nullable, the helper is not.
   * Resolved only if the row actually has to be written.
   */
  siteId?: string
  /** Must already exist: `department_id` REFERENCES `department(id)` (`0305:110`). */
  departmentId?: string
  label?: string
  enrolledAt?: string
  /** Non-null makes a RETIRED tablet. */
  retiredAt?: string | null
  lastSeenAt?: string | null
  notes?: string | null
}

/**
 * The default id counter. A constant default id would be a silent aliasing bug, not a
 * convenience: with `ON CONFLICT (id) DO NOTHING` below, a second call that passed neither
 * `id` nor `n` would write nothing and the read-back would hand it the FIRST call's row —
 * its `label`, its `siteId`, its `enrolledAt`, its `retiredAt` — and the case would then
 * assert against a tablet it did not create. `offline-week` and `sync-replay-idempotent`
 * each need TWO distinct tablets, so that is the ordinary case, not the exotic one.
 * Following `seedUserFixture`'s `seededUsers` (`p0/index.ts:288-297`) and
 * `seedStoredObjectFixture`'s `seededStoredObjects` (`p0/index.ts:582`). An explicit `id`
 * or `n` still wins, which is what keeps the helper an `ensure*`. Truncation running per
 * TEST (PD-147) costs this nothing — it only ever hands out an id nobody has used.
 */
let seededSyncDeviceClients = 0

/**
 * A `sync_device_client` row (`0305:106`), idempotent on its id.
 *
 * WHY THIS IS NOT `ensureDeviceFixture`. `sync_device_client` is a different table from
 * `device`, and the distinction is the point: `device` is the biometric TERMINAL on a wall,
 * with a serial and a poll interval; this is a supervisor's TABLET — a PWA install that
 * holds an outbox and a disposable reference slice. `sync_outbox_receipt.device_client_id`
 * (`0305:172`) and `sync_reference_slice.issued_to` (`0305:151`) both REFERENCE it, while
 * the contract's `deviceClientId` (`packages/contracts/src/attendance/sync.ts:65`) is a bare
 * `z.string().min(8).max(128)` with no row behind it. `0305:99-104` records that the table
 * exists precisely because the id «named nothing» before: two tablets that both wrote
 * `"ipad"` shared one receipt history.
 *
 * **A RETIRED tablet is a first-class fixture.** Pass `retiredAt` and you get one, because
 * INV-10 is «retired, never deleted» and a retired tablet's receipts stay attributable —
 * which is a thing a spec has to be able to build a world for.
 *
 * CONSTRAINTS THIS HELPER OWNS:
 *   - `sync_device_client_retired_after_enrolled` (`0305:116`) — `retired_at IS NULL OR
 *     retired_at >= enrolled_at`. Pass `retiredAt` alone and `enrolled_at` is derived as
 *     thirty days before it, in SQL, so the check cannot be tripped by a fixture that only
 *     wanted a retired tablet. Pass both in the wrong order and you are told so by name,
 *     rather than by a bare `23514`.
 *   - `label NOT NULL` (`0305:111`) — defaulted.
 *   - `site_id` REFERENCES `site(id)` (`0305:109`) — a site is created when none is given
 *     AND the row does not already exist.
 *   - `legal_entity_id` is left to `default_legal_entity_id()`; nothing here writes it.
 *
 * PRE-CONDITION: a `departmentId`, if given, must already exist. Its foreign key is not
 * defaulted because a tablet's department is a decision the case is making.
 *
 * `ON CONFLICT (id) DO NOTHING` and then a read-back, matching `ensureDeviceFixture`
 * (`p3/index.ts:60`): a test that has already made this client with the properties it cares
 * about must not have them overwritten by an incidental call. The corollary is that a
 * SECOND call with the same id and different options changes nothing — the returned row is
 * always the one the database holds, so assert on the return rather than on the arguments.
 */
export async function ensureSyncDeviceClientFixture(
  options: EnsureSyncDeviceClientOptions = {},
): Promise<SyncDeviceClientFixture> {
  seededSyncDeviceClients += 1
  const n = options.n ?? seededSyncDeviceClients
  const id = options.id ?? fixtureId('SYNCDEVC', n)
  // The site is resolved LAZILY, and memoised, rather than awaited into a `const` above.
  // `seedOrgFixture()` writes a client, a commercial_contract, a site, two departments and
  // a work_package; eager resolution paid for all of that on EVERY call that omitted
  // `siteId` — including the ensure-again calls where the row already exists and the INSERT
  // does nothing at all. Two places may ask for it (the INSERT, and the site-less-row
  // fallback in the return), and the memo is what stops those seeding two orgs in one call.
  let resolvedSiteId = options.siteId
  const siteId = async (): Promise<string> =>
    (resolvedSiteId ??= (await seedOrgFixture()).siteId)
  const retiredAt = options.retiredAt ?? null
  const enrolledAt = options.enrolledAt ?? null

  // A best-effort pre-check on the ONE case the SQL below cannot rescue: the caller gave
  // both instants and put them in the wrong order. The CHECK is still the backstop for
  // anything `Date.parse` cannot read.
  if (enrolledAt !== null && retiredAt !== null) {
    const enrolled = Date.parse(enrolledAt)
    const retired = Date.parse(retiredAt)
    if (Number.isFinite(enrolled) && Number.isFinite(retired) && enrolled > retired) {
      throw new Error(
        `ensureSyncDeviceClientFixture: retiredAt (${retiredAt}) is before enrolledAt ` +
          `(${enrolledAt}) — sync_device_client_retired_after_enrolled (0305:116) refuses ` +
          'that row.',
      )
    }
  }

  // Probed before the INSERT, which is what makes the lazy site above actually lazy:
  // `ON CONFLICT (id) DO NOTHING` still has to be HANDED a `site_id` in order to throw it
  // away, so the row's existence has to be known before the parameters are built. The
  // conflict clause stays as the backstop — this is one runner on one database, but the
  // probe is a skip, never a guarantee.
  const existing = await ownerPool().query('SELECT 1 FROM sync_device_client WHERE id = $1', [
    id,
  ])
  if (existing.rowCount === 0) {
    await ownerPool().query(
      `INSERT INTO sync_device_client
         (id, legal_entity_id, site_id, department_id, label, enrolled_at, retired_at,
          last_seen_at, notes)
       VALUES ($1, default_legal_entity_id(), $2, $3, $4,
               -- retiredAt alone must not land before a now() enrolment.
               COALESCE($5::timestamptz, $6::timestamptz - INTERVAL '30 days', now()),
               $6::timestamptz, $7::timestamptz, $8)
       ON CONFLICT (id) DO NOTHING`,
      [
        id,
        await siteId(),
        options.departmentId ?? null,
        options.label ?? `جهاز لوحي تجريبي ${n}`,
        enrolledAt,
        retiredAt,
        options.lastSeenAt ?? null,
        options.notes ?? null,
      ],
    )
  }

  const { rows } = await ownerPool().query<{
    label: string
    site_id: string | null
    department_id: string | null
    enrolled_at: string
    retired_at: string | null
  }>(
    `SELECT label, site_id, department_id,
            enrolled_at::text AS enrolled_at,
            retired_at::text  AS retired_at
       FROM sync_device_client
      WHERE id = $1`,
    [id],
  )
  const client = rows[0]
  if (!client) {
    throw new Error(`ensureSyncDeviceClientFixture: no sync_device_client row for id ${id}`)
  }
  return {
    id,
    label: client.label,
    // The stored value wins: with DO NOTHING an echo of the argument could describe a row
    // the database does not hold. The fallback covers a pre-existing row somebody else made
    // site-less, which the column allows and this helper's return type does not.
    siteId: client.site_id ?? (await siteId()),
    departmentId: client.department_id,
    enrolledAt: client.enrolled_at,
    retiredAt: client.retired_at,
  }
}

// --------------------------------------------------------------- sync_reference_slice

export type ReferenceSliceFixture = {
  id: string
  /** The database's own `::text` rendering of `generated_at` — the age T-11 shows. */
  generatedAt: string
  rosterVersionHash: string
  /** NULL unless `withPayloadObject` was asked for. */
  payloadKey: string | null
  /** Read back from the row, not echoed: `site_id` is NOT NULL (`0305:135`). */
  siteId: string
  /** NULL = the whole site, the way a supervisor covering four departments gets one. */
  departmentId: string | null
  employeeCount: number
  coversFrom: string
  coversTo: string
  issuedTo: string | null
}

export type SeedReferenceSliceOptions = {
  /** REQUIRED and must already exist: `site_id` is NOT NULL REFERENCES `site(id)`. */
  siteId: string
  /** NULL (the default) = the whole site. One supervisor covering four departments. */
  departmentId?: string | null
  /**
   * The tablet this slice was issued to. The `sync_device_client` row is ENSURED for you
   * (see the note on the foreign key below), so this may name a client that does not exist
   * yet.
   */
  issuedTo?: string
  generatedAt?: string
  rosterVersionHash?: string
  coversFrom: string
  coversTo: string
  employeeCount?: number
  /** `true` writes a `stored_object` through p0's helper and points `payload_key` at it. */
  withPayloadObject?: boolean
  /** The primary key. Defaults to a fresh, deterministic id — see the counter below. */
  id?: string
}

/**
 * The default id counter. A slice is `seed*`, not `ensure*`: two slices in one test is the
 * ordinary case (a stale one and the refresh that replaced it), so the default id has to be
 * fresh per call rather than fixed. Following `seedStoredObjectFixture`'s `seededStoredObjects`
 * (`p0/index.ts:582`). Truncation running per TEST (PD-147) costs this nothing — it only
 * ever hands out an id nobody has used, and a gap in the numbering means nothing to anyone.
 */
let seededReferenceSlices = 0

/**
 * A `sync_reference_slice` row (`0305:131-153`) — what a tablet was given, and when.
 *
 * **THIS IS NOT `SyncReferenceSliceResponse`.** The table stores eleven columns:
 * `id, legal_entity_id, site_id, department_id, generated_at, payload_key,
 * roster_version_hash, employee_count, covers_from, covers_to, issued_to`. The five
 * collections a slice response carries (`employees`, `contracts`, `roster_days`,
 * `reason_codes`, `leave_days`) and every derived field on it (`age`, `age_days`, `stale`,
 * `staleness_window_days`, `warning_at_days`, `server_time`, the counts) are either computed
 * at read time or live in the object store behind `payload_key`. There is no «exact shape»
 * to insert, and a fixture that tried would be inventing columns.
 *
 * `roster_version_hash` DEFAULTS TO A FUNCTION OF THE SCOPE, which makes two slices cut for
 * the same site, department and window carry the SAME hash — that is «the roster did not
 * move», the negative control. A spec asserting that a re-validation on sync SAW the roster
 * move must pass an explicit, different `rosterVersionHash`; it is the comparison that makes
 * «re-validated» a comparison rather than a hope (`0305:141-145`).
 *
 * CONSTRAINTS THIS HELPER OWNS:
 *   - `sync_reference_slice_covers` (`0305:152`) — `CHECK (covers_from <= covers_to)`, and
 *     both are required arguments, so an inverted window is refused here by name.
 *   - `sync_reference_slice_employee_count_check` (`0305:146`) — `employee_count >= 0`.
 *   - `sync_reference_slice_issued_to_fkey` (`0305:151`) — `issued_to` REFERENCES
 *     `sync_device_client(id)`, so a named client is ENSURED through
 *     `ensureSyncDeviceClientFixture` before the slice is written. That is the one foreign
 *     key a caller would most plausibly forget, because the contract's `deviceClientId` is
 *     a bare string with no row behind it.
 *   - `sync_reference_slice_payload_key_fkey` (`0305:140`) — `payload_key` REFERENCES
 *     `stored_object(key)`. It is left NULL unless `withPayloadObject` is asked for, and
 *     when it is, p0's `seedStoredObjectFixture` writes the object FIRST.
 *   - `roster_version_hash NOT NULL` (`0305:145`) — defaulted.
 *   - `legal_entity_id` is left to `default_legal_entity_id()`.
 *
 * PRE-CONDITION: `siteId` and any `departmentId` must already exist. Both are decisions the
 * case is making — a slice is «the roster for THIS site» — so neither is invented here.
 */
export async function seedReferenceSliceFixture(
  options: SeedReferenceSliceOptions,
): Promise<ReferenceSliceFixture> {
  const { siteId, coversFrom, coversTo } = options
  // SHAPE FIRST, THEN ORDER. `coversFrom > coversTo` is a JS string comparison, so it is
  // only a date comparison while both operands are zero-padded `YYYY-MM-DD`: `'2026-9-1' >
  // '2026-10-01'` is TRUE lexicographically and false as dates, and an unpadded or
  // malformed window would slip past the guard and reach `$8::date` as somebody else's
  // error. `ISO_DATE` (line 61) is the same shape check `setAttendanceSettings` uses, with
  // the same limit: a well-shaped impossible date like `'2026-02-30'` still raises at the
  // cast, and this helper does not claim otherwise.
  for (const [name, value] of [
    ['coversFrom', coversFrom],
    ['coversTo', coversTo],
  ] as const) {
    if (!ISO_DATE.test(value)) {
      throw new Error(
        `seedReferenceSliceFixture: ${name} must be YYYY-MM-DD, got ${JSON.stringify(value)}`,
      )
    }
  }
  if (coversFrom > coversTo) {
    throw new Error(
      `seedReferenceSliceFixture: coversFrom (${coversFrom}) is after coversTo (${coversTo}) — ` +
        'sync_reference_slice_covers CHECK (covers_from <= covers_to) (0305:152) refuses ' +
        'that row.',
    )
  }

  const employeeCount = options.employeeCount ?? 0
  if (!Number.isInteger(employeeCount) || employeeCount < 0) {
    throw new Error(
      `seedReferenceSliceFixture: employeeCount must be a non-negative integer ` +
        `(sync_reference_slice_employee_count_check, 0305:146), got ${String(employeeCount)}`,
    )
  }

  seededReferenceSlices += 1
  const id = options.id ?? fixtureId('SYNCREFS', seededReferenceSlices)
  const departmentId = options.departmentId ?? null

  // The slice's own foreign keys, both satisfied before the INSERT rather than hoped for.
  const issuedTo = options.issuedTo
    ? (
        await ensureSyncDeviceClientFixture({
          id: options.issuedTo,
          siteId,
          departmentId: departmentId ?? undefined,
        })
      ).id
    : null

  const payloadKey = options.withPayloadObject
    ? (
        await seedStoredObjectFixture({
          bucket: 'sync-slices',
          key: `sync-slices/${id}.json`,
          contentType: 'application/json',
          originalName: `${id}.json`,
        })
      ).key
    : null

  const rosterVersionHash =
    // PD-673 R11: the version leads the value, so the DEFAULT is the CURRENT rule's hash and
    // a slice a fixture writes is one this build would accept. A bare digest — the shape this
    // helper used to write — is version 1 by `rosterHashVersion`'s own reading, and the replay
    // treats a version-1 slice as «must refresh», so a default that stayed bare would silently
    // re-validate every capture in every sync spec and turn a fixture detail into a behaviour.
    // A spec that needs the OLD rule passes `rosterVersionHash` explicitly, which is the only
    // honest way to say «this tablet was provisioned before the segment model».
    options.rosterVersionHash ??
      versionedRosterHash(
        placeholderSha256(
          `tajwal-fixture:roster-version:${siteId}:${departmentId ?? '*'}:${coversFrom}:${coversTo}`,
        ),
      )

  await ownerPool().query(
    `INSERT INTO sync_reference_slice
       (id, legal_entity_id, site_id, department_id, generated_at, payload_key,
        roster_version_hash, employee_count, covers_from, covers_to, issued_to)
     VALUES ($1, default_legal_entity_id(), $2, $3, COALESCE($4::timestamptz, now()), $5,
             $6, $7, $8::date, $9::date, $10)
     ON CONFLICT (id) DO NOTHING`,
    [
      id,
      siteId,
      departmentId,
      options.generatedAt ?? null,
      payloadKey,
      rosterVersionHash,
      employeeCount,
      coversFrom,
      coversTo,
      issuedTo,
    ],
  )

  // Read back for the same reason `ensureDeviceFixture` and `seedStoredObjectFixture` do:
  // with DO NOTHING, an echo of the arguments could describe a row the database never took.
  const { rows } = await ownerPool().query<{
    generated_at: string
    roster_version_hash: string
    payload_key: string | null
    site_id: string
    department_id: string | null
    employee_count: number
    covers_from: string
    covers_to: string
    issued_to: string | null
  }>(
    `SELECT generated_at::text AS generated_at,
            roster_version_hash, payload_key,
            site_id, department_id, employee_count,
            covers_from::text AS covers_from,
            covers_to::text   AS covers_to,
            issued_to
       FROM sync_reference_slice
      WHERE id = $1`,
    [id],
  )
  const slice = rows[0]
  if (!slice) {
    throw new Error(`seedReferenceSliceFixture: no sync_reference_slice row for id ${id}`)
  }
  return {
    id,
    generatedAt: slice.generated_at,
    rosterVersionHash: slice.roster_version_hash,
    payloadKey: slice.payload_key,
    // Scope and size come back from the ROW too, for the reason stated above: a caller that
    // reused an id would otherwise be handed the `siteId`, `departmentId` and
    // `employeeCount` it asked for while the database held the first caller's.
    siteId: slice.site_id,
    departmentId: slice.department_id,
    employeeCount: slice.employee_count,
    coversFrom: slice.covers_from,
    coversTo: slice.covers_to,
    issuedTo: slice.issued_to,
  }
}
