import { CURRENT_PERIOD, DEVICES } from '@tajwal/seed-data'
import { appPool } from '../../../src/platform/db/pool.js'
import type { RoleCode } from '../../../test/authz/matrix.js'
import { ROLE_ID } from '../access-control.js'
import { departmentCode } from '../p1/org.js'
import { departmentId, siteId } from '../p1/keys.js'
import { ownerPool } from '../owner-pool.js'
import { deviceId } from './devices.js'
import { SEED_ACTOR, deviceAlertId, deviceAlertRuleId, devicePullId, syncDeviceClientId } from './keys.js'

/**
 * `device_alert_rule`, `device_pull`, `device_alert`, `travel_time_matrix`,
 * `sync_device_client`, and the two `legal_entity` columns 0303/0305 added — everything
 * phase 3's estate needs that is not the device registry itself (`p3/devices.ts` already
 * seeded `device`, one migration and one dependency order earlier).
 *
 * WITHOUT THIS FILE T-12 IS A BLANK SCREEN AND A-20 HAS NOTHING TO EDIT. `GET
 * /devices/health` has no `device_alert_rule` to resolve `silent_hours` against, no
 * `device_pull` to compute `silent_since` from, and no open `device_alert` to list —
 * the ten devices `p3/devices.ts` seeded would all read as freshly enrolled and silent
 * about it, which is not the estate gate.md §3 item 10 asks a person to walk through
 * («the GAS device is silent; the alert shows silent-since»). `travel_time_matrix`
 * empty means A-20 has 28 blank rows and `geographic-implausibility.spec.ts` has
 * nothing to compare a punch pair against. `ot_authorization_gate_from` unset means
 * `gate-from-date.spec.ts` cannot tell a pre-gate July record from a post-gate
 * September one, because there is no gate.
 *
 * ONE CLOCK CONVENTION, SHARED WITH `p3/imports.ts` AND `p3/month.ts`: every
 * `packages/seed-data` clock literal in this file (`DEVICES[].lastPull`, and
 * `ESTATE_SNAPSHOT_AT`'s own `'2026-08-26 09:05'`) is a person-in-Jordan's wall clock,
 * Asia/Amman — converted through a fixed `+03:00` offset (`ammanLiteral()` below), never
 * read as a naive UTC literal. Jordan has run permanent UTC+3 with no DST since October
 * 2022 (the same fact `month.ts`'s `ammanInstant()` header cites), so the offset is a
 * literal, never a tz-database lookup. Two loaders reading the identical fixture string
 * through two different conventions is how one real-world event lands in the database
 * twice, three hours apart — which is exactly the bug this file carried before this pass
 * (`device_pull.started_at`/`finished_at` were cast as naive-UTC while `imports.ts` read
 * the same clock strings as Asia/Amman).
 *
 * Same discipline as every phase-3 loader (`p3/keys.ts`'s header): no `ulid()`, no
 * `Date.now()`, no bare `new Date()`. Every timestamp below is either a literal lifted
 * straight from `packages/seed-data` and run through `ammanLiteral()`, or arithmetic
 * performed ON one of those already-converted instants — `plusHours()` below adds to an
 * explicit instant, it never asks the machine running `pnpm db:seed` what day it thinks
 * it is.
 *
 * EVERY WRITE BELOW IS `ON CONFLICT ... DO UPDATE`, not `DO NOTHING`. A re-seed of an
 * already-seeded database has to land the current values, not freeze whatever the first
 * run wrote — and the values here include the contested ones (the travel constants,
 * `silent_hours`). The one exception is `travel_time_matrix.source`: an operator can
 * hand-edit a cell through A-20, and a re-seed must not clobber that edit with a
 * recomputed value — `loadTravelMatrix()`'s own comment says how.
 */

// --------------------------------------------------------------------- shared constants

const pad2 = (n: number): string => String(n).padStart(2, '0')

/** The first instant of the seeded period, in Asia/Amman (UTC+3 year-round — Jordan
 *  dropped DST in 2022), expressed as the UTC instant the database actually stores.
 *  `06:00` local is «before the shift starts», a plausible moment for a standing
 *  condition (no BioTime credentials yet) to already have been true since. Computed by
 *  hand rather than through `ammanLiteral()` below because there is no seed-data literal
 *  to convert here — `CURRENT_PERIOD` is a `{year, month}`, not a clock string. */
const PERIOD_START = `${CURRENT_PERIOD.year}-${pad2(CURRENT_PERIOD.month)}-01T03:00:00Z`

/** Asia/Amman has run a fixed UTC+3 with no DST since October 2022 (this file's header;
 *  the same fact `imports.ts` and `month.ts` build their own Amman conversions from) — a
 *  literal offset, never a tz-database read. */
const AMMAN_OFFSET = '+03:00'

/** `DEVICES[].lastPull`'s own shape (`'YYYY-MM-DD HH:MM'`, no offset) → a TIMESTAMPTZ
 *  literal Postgres can parse directly, read as Asia/Amman rather than as the naive-UTC
 *  the session timezone would otherwise hand it (`platform/db/pool.ts` pins the session
 *  to UTC, which is exactly what let the old naive cast silently mean the wrong thing).
 *  String surgery, never a `Date` object — the same convention `imports.ts`'s
 *  `importedAtAmman()` uses for the identical fixture shape, named differently here only
 *  because this file also converts `ESTATE_SNAPSHOT_AT`, which `imports.ts` has no
 *  equivalent of. */
function ammanLiteral(local: string): string {
  return `${local.replace(' ', 'T')}:00${AMMAN_OFFSET}`
}

/**
 * `packages/seed-data`'s own snapshot instant: the freshest `DEVICES[].lastPull` in the
 * whole estate (CEM-DEV-01 and CEM-DEV-02 both read `2026-08-26 09:05`, Asia/Amman —
 * `ammanLiteral()` above, not a bare `Z`). Reusing it here — for the sync tablets'
 * `last_seen_at` and the travel matrix's `updated_at` — is what keeps the seed reading
 * as ONE estate observed at one moment rather than two unrelated fixtures that happen to
 * share a year.
 */
const ESTATE_SNAPSHOT_AT = ammanLiteral('2026-08-26 09:05')

/** An already-converted instant, `hours` later — `Date.parse` on an EXPLICIT ISO
 *  instant (an `ammanLiteral()` output, or `PERIOD_START` itself), never the
 *  zero-argument `Date` form. By the time a caller reaches this function the timezone
 *  question is already answered; this is pure arithmetic on a UTC instant, not a second
 *  guess at what offset the input was in. */
function plusHours(instant: string, hours: number): string {
  return new Date(Date.parse(instant) + hours * 3_600_000).toISOString()
}

/**
 * FINDING (settling the brief's own question), RULED BY THE ORCHESTRATOR. PRD §5.8's
 * ten roles have no `operations` — spec §6 says "silent 6 h → operations" and that
 * word names nobody in the role table.
 *
 * `project_manager` is the mapping used below, on the one ground that survives
 * scrutiny: a silent device is a whole-estate operational failure, not one
 * department's — or one site's — HR or payroll matter, so the role that hears about it
 * should be the one that owns cost-and-continuity across the estate.
 *
 * Two EARLIER defences of the same conclusion did NOT survive review and are not
 * repeated here. (1) `accounts.ts` maps «محاسب فوترة» (billing accountant) onto
 * `project_manager` — a different domain, and mapping one Arabic job title onto a role
 * proves nothing about mapping an undefined spec word onto one. (2) "the rule is
 * legal-entity-wide (`site_id NULL` below), so the escalation target should be too, and
 * `site_manager`/`site_supervisor` are per-site by construction" does not follow:
 * `escalates_to_role_id` names a ROLE CODE, not a scoped person or a specific site's
 * occurrence of one — a site-scoped role is not itself narrowed to one site by being
 * named in an entity-wide rule.
 *
 * This is a seed-time judgment call, not something any gate asserts by value — the
 * orchestrator's choice, pending the customer naming the actual role.
 */
const OPERATIONS_ROLE: RoleCode = 'project_manager'

// ------------------------------------------------------------- loadDeviceAlertRules()

const SILENT_HOURS = 6

/** `device_alert_rule` — spec §6's one line: "silent 6 h → operations". `site_id NULL`
 *  is the entity-wide default the migration's `UNIQUE NULLS NOT DISTINCT
 *  (legal_entity_id, site_id)` exists to keep singular; no per-site override is seeded
 *  because nothing in the corpus or the spec asks for one yet. */
export async function loadDeviceAlertRules(): Promise<void> {
  await ownerPool().query(
    `INSERT INTO device_alert_rule
       (id, legal_entity_id, site_id, silent_hours, escalates_to_role_id, enabled, created_at)
     VALUES ($1, default_legal_entity_id(), NULL, $2, $3, true, $4::timestamptz)
     ON CONFLICT (id) DO UPDATE SET
       silent_hours         = EXCLUDED.silent_hours,
       escalates_to_role_id = EXCLUDED.escalates_to_role_id,
       enabled              = EXCLUDED.enabled`,
    [deviceAlertRuleId('legal_entity'), SILENT_HOURS, ROLE_ID(OPERATIONS_ROLE), PERIOD_START],
  )
}

// -------------------------------------------------------- loadDevicePullsAndAlerts()

/**
 * ATR-DEV-01's `connection = 'client_device'` (`p3/devices.ts`'s own `CLIENT_DEVICE_
 * SERIALS`, not re-exported — redeclared here rather than reached into that file's
 * internals). Its export arrives as a FILE (FR-ATT-2); nothing ever polls it, so it
 * never writes a `device_pull` at all. CARRIED-FORWARD ITEM 37(a), left live on
 * purpose: this loader does not invent a `silent_since` for a device that has no
 * `last succeeded` to measure from, and it does not manufacture a pull row just so
 * one exists. REPORTED, not fixed: a `client_device`/`export_file` device never gets
 * a `device_pull` row at all under 0304's current shape, so `silent_since` (defined
 * as "now minus the last succeeded finish") would grow from enrolment forever on a
 * device that is behaving exactly as designed — ATR-DEV-01 is that gap made concrete.
 */
const NEVER_POLLED_SERIALS = new Set(['ATR-DEV-01'])

/** RULED: no credentials is the true story for the WHOLE estate (PRD §11.3;
 *  `p3/devices.ts` sets `has_credentials = false` on every row, GAS-DEV-01 included) —
 *  said plainly, the same message every polled device gets, with no special case for
 *  GAS. `imports.ts`'s `فشل — الجهاز صامت` batch at the same clock is the sibling loader
 *  being asked to align its own error text to this same story; not this file's fix. */
const NO_CREDENTIALS_ERROR_AR = 'بيانات اعتماد BioTime غير متوفرة لهذا الجهاز بعد — PRD §11.3'

/**
 * `device_pull` and `device_alert`, told HONESTLY against a fact the brief underlines
 * and `p3/devices.ts`'s header already states: `has_credentials = false` on all ten
 * devices. The migration's own comment on `device.has_credentials` is explicit about
 * what that means for a pull row — "It never records a successful pull of zero
 * punches" — and it means more than that: the scheduler in §2.16 checks credentials
 * BEFORE it ever reaches the device, so `'failed'` (a status that presupposes a
 * connection was attempted) is exactly as fake as `'succeeded'` here. Every seeded
 * pull for a polled device is `skipped_no_credentials`. `window_start`/`window_end`
 * stay NULL — §2.2's window is computed for the request that fetches punches, and a
 * skip never reaches that step, so a window on a skipped pull would claim a plan the
 * job never made.
 *
 * FINDING. `DEVICES`' own `punches24h` and `failures` fields describe an estate that
 * HAS been successfully pulling for a while (296 punches in the last day, 7 recent
 * failures on JPMC-DEV-02) — a story only possible with working credentials. That
 * story and `has_credentials = false` cannot both be seeded literally; the schema
 * side is the one this loader trusts (it is what `GET /devices/health` will actually
 * compute against), so `punches24h`/`failures`/`silentHours` are carried into
 * `device_alert.detail` as narrative context rather than into `device_pull.punch_count`,
 * which the `device_pull_count_only_on_success` CHECK would refuse for anything but a
 * `'succeeded'` row anyway.
 *
 * THE SILENCE STORY IS ONE STORY (RULED, replacing a two-tier version this loader used
 * to seed). Every `device_pull` this loader writes is `skipped_no_credentials` — no
 * device has EVER succeeded under the rows this loader actually writes — so by
 * `device_pull`'s own definition of `silent_since` ("now minus the last succeeded
 * finish") all nine polled devices have been silent since before the period, not just
 * the two (GAS-DEV-01, JPMC-DEV-02) whose narrative `silentHours` happens to exceed the
 * rule's threshold. Seeding `silent` only for those two would show T-12 seven healthy
 * devices on evidence the database does not contain. So BOTH alert kinds are now
 * mechanical and universal for every polled device: `no_credentials` at `PERIOD_START`
 * (a standing condition true before this seed's snapshot begins), and `silent` at
 * `PERIOD_START` plus the rule's own `SILENT_HOURS` (the moment the threshold is
 * crossed, given no device has a last-succeeded finish to count from at all — the same
 * instant for all nine, not each device's own `lastPull`). `DEVICES[].silentHours` —
 * the seed-data's own narrative number, wildly different across devices (0 to 54) — is
 * kept OUT of whether the alert exists and IN `detail.silent_hours`, which is the
 * per-device story T-12's alert card actually shows.
 *
 * REPORTED, not fixed — two model gaps this exposes (carried-forward item 37):
 *   (a) see `NEVER_POLLED_SERIALS`'s own comment: a `client_device`/`export_file`
 *       device never writes a pull at all, so `silent_since` has no floor to measure
 *       from and would grow forever on a device behaving correctly.
 *   (b) `has_credentials = false` raises BOTH `no_credentials` and `silent` for ONE
 *       condition. They are not two independent facts about a device — one boolean
 *       column is standing in for both "we were never given a password" and "we have
 *       heard nothing from it," and 0304 has no way to tell those apart from a pull
 *       row alone. A device with real credentials that then went dark, and a device
 *       that has simply never been onboarded, would raise the identical pair today.
 */
export async function loadDevicePullsAndAlerts(): Promise<void> {
  const pool = ownerPool()
  const roleId = ROLE_ID(OPERATIONS_ROLE)

  // The instant the rule's own threshold is crossed, counted from `PERIOD_START` — not
  // from any one device's `lastPull` — because every polled device has been silent
  // since before the seeded period began (see the doc comment above). One instant,
  // shared by all nine; the per-device story lives in `detail`, not in this timestamp.
  const silentRaisedAt = plusHours(PERIOD_START, SILENT_HOURS)

  const pullIds: string[] = []
  const pullDeviceIds: string[] = []
  const pullStartedAts: string[] = []
  const pullErrors: string[] = []

  const alertIds: string[] = []
  const alertDeviceIds: string[] = []
  const alertKinds: string[] = []
  const alertDetails: string[] = []
  const alertRaisedAts: string[] = []

  for (const device of DEVICES) {
    if (NEVER_POLLED_SERIALS.has(device.serial)) continue

    const id = deviceId(device.serial)
    const startedAt = ammanLiteral(device.lastPull)
    const detail = JSON.stringify({
      status: device.status,
      punches_24h: device.punches24h,
      failures: device.failures,
      silent_hours: device.silentHours,
      last_pull_at: startedAt,
    })

    pullIds.push(devicePullId(device.serial, startedAt))
    pullDeviceIds.push(id)
    pullStartedAts.push(startedAt)
    pullErrors.push(NO_CREDENTIALS_ERROR_AR)

    alertIds.push(deviceAlertId(device.serial, 'no_credentials'))
    alertDeviceIds.push(id)
    alertKinds.push('no_credentials')
    alertDetails.push(detail)
    alertRaisedAts.push(PERIOD_START)

    alertIds.push(deviceAlertId(device.serial, 'silent'))
    alertDeviceIds.push(id)
    alertKinds.push('silent')
    alertDetails.push(detail)
    alertRaisedAts.push(silentRaisedAt)
  }

  if (pullIds.length === 0) return

  // 9 rows, one round trip: `unnest` over parallel arrays rather than one INSERT per
  // device (the house pattern — `p1/persons.ts`, `p3/month.ts`).
  await pool.query(
    `INSERT INTO device_pull
       (id, device_id, started_at, finished_at, status, punch_count, window_start,
        window_end, error, import_batch_id)
     SELECT r.id, r.device_id, r.started_at, r.started_at, 'skipped_no_credentials', 0,
            NULL, NULL, r.error, NULL
       FROM unnest($1::text[], $2::text[], $3::timestamptz[], $4::text[])
            AS r(id, device_id, started_at, error)
     ON CONFLICT (id) DO UPDATE SET
       status      = EXCLUDED.status,
       error       = EXCLUDED.error,
       started_at  = EXCLUDED.started_at,
       finished_at = EXCLUDED.finished_at`,
    [pullIds, pullDeviceIds, pullStartedAts, pullErrors],
  )

  // 18 rows (both kinds, all nine devices), one round trip. `notified_role_id` is the
  // same for every row so it rides in as a plain scalar ($6) beside the unnested columns
  // rather than being repeated into a tenth array.
  await pool.query(
    `INSERT INTO device_alert (id, device_id, kind, detail, raised_at, notified_role_id)
     SELECT r.id, r.device_id, r.kind, r.detail::jsonb, r.raised_at, $6
       FROM unnest($1::text[], $2::text[], $3::text[], $4::text[], $5::timestamptz[])
            AS r(id, device_id, kind, detail, raised_at)
     ON CONFLICT (id) DO UPDATE SET
       detail           = EXCLUDED.detail,
       raised_at        = EXCLUDED.raised_at,
       notified_role_id = EXCLUDED.notified_role_id`,
    [alertIds, alertDeviceIds, alertKinds, alertDetails, alertRaisedAts, roleId],
  )
}

// ------------------------------------------------------------------- loadTravelMatrix()

/** Earth's mean radius — a fact, not a choice, kept beside the two that are. */
const EARTH_RADIUS_KM = 6371
/**
 * Straight-line ÷ road-distance for Jordan's inter-site legs: two-lane desert highway
 * between industrial sites, not a city grid. 1.35 is a planning-grade rule of thumb
 * (real road distance typically runs 25–40 % over great-circle on this kind of route),
 * NOT a measurement — nobody has driven Shidiya to Sahab for this seed. It is exactly
 * the sort of assumption phase 3's geographic-implausibility detector treats as a
 * floor, not a fact: `travel_minimum_minutes()`'s own comment calls the matrix a
 * MINIMUM, and A-20 lets an operator overwrite any cell with `source = 'edited'`.
 *
 * RULED (gate.md §2a, `travel-matrix-symmetric.spec.ts:30-40`, `geographic-implausibility
 * .spec.ts:36-40` — never "PD-150", DECISIONS PD-224): `ROAD_FACTOR` × `AVG_ROAD_SPEED_KMH`
 * below stands as-is — this exact pair reproduces spec §6's 270-minute Shidiya↔Sahab figure
 * exactly. Shidiya↔Attarat's computed 184 against the document's 148 is a RECORDED
 * discrepancy (PD-123), not a bug to tune either constant away. Do not touch either
 * constant, or the coordinates they're applied to, without a new ruling.
 */
const ROAD_FACTOR = 1.35
/** Average sustained road speed for this route class, including the unavoidable slow
 *  sections (site gates, town crossings). Also an assumption, also editable — and also
 *  covered by PD-123 above; not to be tuned to close the Shidiya↔Attarat gap. */
const AVG_ROAD_SPEED_KMH = 65

/**
 * Haversine great-circle distance between two WGS-84 points, run through the two
 * assumptions above, rounded to whole minutes with a floor of one (A-20 / FR-ATT-5,
 * spec §6). Exported — deliberately one more name than the "export exactly these"
 * instruction's literal five — because the brief asks for this specific formula to be
 * independently nameable and commented; `EARTH_RADIUS_KM`, `ROAD_FACTOR` and
 * `AVG_ROAD_SPEED_KMH` stay module-private, which is the narrowest reading that still
 * satisfies both sentences of the brief. Flagged in the report rather than resolved
 * silently either way.
 */
const toRad = (deg: number): number => (deg * Math.PI) / 180

export function computeTravelMinutes(latA: number, lngA: number, latB: number, lngB: number): number {
  const dLat = toRad(latB - latA)
  const dLng = toRad(lngB - lngA)
  const h = Math.sin(dLat / 2) ** 2 + Math.cos(toRad(latA)) * Math.cos(toRad(latB)) * Math.sin(dLng / 2) ** 2
  const centralAngle = 2 * Math.atan2(Math.sqrt(h), Math.sqrt(1 - h))
  const roadKm = EARTH_RADIUS_KM * centralAngle * ROAD_FACTOR
  const rawMinutes = (roadKm / AVG_ROAD_SPEED_KMH) * 60
  return Math.max(1, Math.round(rawMinutes))
}

type SiteGeoRow = { id: string; geo_lat: string | null; geo_lng: string | null }

/**
 * `travel_time_matrix` — every unordered pair of the seed sites (C(n,2) rows),
 * `source = 'computed'`. Coordinates come from a `SELECT ... FROM site`, not from
 * `packages/seed-data`'s `SITES`, exactly as the brief insists: P3-T04 is what wrote
 * `site.geo_lat`/`geo_lng` (`p1/org.ts`), and reading them back from the row that
 * loader produced is the only way this matrix and that table cannot silently
 * disagree about a coordinate `p1/org.ts` changes later. `LEAST`/`GREATEST` in the
 * SQL — not a JS `.sort()` on the two ids — is what actually satisfies
 * `site_a_id < site_b_id`: it is Postgres's own comparison that the CHECK evaluates,
 * so it is Postgres's own comparison that orders the pair, batched or not.
 *
 * The guard below checks for AT LEAST ONE site with coordinates, not for exactly
 * eight: a guard that aborts the seed the day a ninth site is added is a guard
 * against the wrong thing. The real precondition — every site actually HAS a
 * coordinate — stays a hard guard, because a silently skipped site is a matrix with a
 * hole `geographic-implausibility.spec.ts` cannot tell from "not evaluated yet".
 *
 * `DO UPDATE`, CONDITIONALLY: A-20 lets an operator flip a cell to `source = 'edited'`
 * with their own `minimum_minutes`. A re-seed recomputing every pair would silently
 * overwrite that operator judgment with a formula's guess the next time `pnpm db:seed`
 * runs — so the `WHERE` clause on the `DO UPDATE` only fires while the EXISTING row is
 * still `'computed'`; an edited row is left alone, same as if this loader had used
 * `DO NOTHING` for that one row and `DO UPDATE` for every other.
 */
export async function loadTravelMatrix(): Promise<void> {
  const { rows } = await appPool().query<SiteGeoRow>(`SELECT id, geo_lat, geo_lng FROM site ORDER BY id`)
  if (rows.length === 0) {
    throw new Error('travel matrix: no sites found — did p1/org.ts run first?')
  }
  for (const row of rows) {
    if (row.geo_lat == null || row.geo_lng == null) {
      throw new Error(`travel matrix: site ${row.id} has no geo_lat/geo_lng — p1/org.ts should have set it`)
    }
  }

  const siteAIds: string[] = []
  const siteBIds: string[] = []
  const minutes: number[] = []
  for (let i = 0; i < rows.length; i++) {
    for (let j = i + 1; j < rows.length; j++) {
      const a = rows[i]
      const b = rows[j]
      if (!a || !b) continue // unreachable given the loop bounds; narrows for tsc's benefit
      siteAIds.push(a.id)
      siteBIds.push(b.id)
      minutes.push(computeTravelMinutes(Number(a.geo_lat), Number(a.geo_lng), Number(b.geo_lat), Number(b.geo_lng)))
    }
  }
  if (siteAIds.length === 0) return

  await ownerPool().query(
    `INSERT INTO travel_time_matrix (site_a_id, site_b_id, minimum_minutes, source, updated_by, updated_at)
     SELECT LEAST(r.a, r.b), GREATEST(r.a, r.b), r.minutes, 'computed', $4, $5::timestamptz
       FROM unnest($1::text[], $2::text[], $3::int[]) AS r(a, b, minutes)
     ON CONFLICT (site_a_id, site_b_id) DO UPDATE SET
       minimum_minutes = EXCLUDED.minimum_minutes,
       source          = EXCLUDED.source,
       updated_at      = EXCLUDED.updated_at
     WHERE travel_time_matrix.source = 'computed'`,
    [siteAIds, siteBIds, minutes, SEED_ACTOR, ESTATE_SNAPSHOT_AT],
  )
}

// -------------------------------------------------------------------- loadSyncClients()

/**
 * Two `sync_device_client` rows — one per site family the offline gate needs a live
 * tablet story for (T-10/T-11): a Phosphate shift department (rotating shifts, the
 * hardest offline case) and a Shutdown department (the highest-headcount site in the
 * estate). Kept to exactly two, as asked; every other department goes without one,
 * which is the honest state of a tablet ROLLOUT rather than a fully-provisioned site.
 */
const SYNC_CLIENTS = [
  { site: 'JPMC', deptIndex: 0, label: 'جهاز لوحي — الفوسفات (التعدين — شفت A)' },
  { site: 'SHD', deptIndex: 0, label: 'جهاز لوحي — الشت داون (السقالات)' },
] as const

export async function loadSyncClients(): Promise<void> {
  for (const client of SYNC_CLIENTS) {
    const deptCode = departmentCode(client.site, client.deptIndex)
    // Keyed on (site, department code), NOT on `client.label` — an Arabic display
    // string T-10's own provisioning screen lets an operator rename. Keying the id off
    // it would mint a second tablet the day the label changes and orphan every
    // `sync_outbox_receipt` row already pointing at the first one's id
    // (`p3/keys.ts`'s `syncDeviceClientId` comment has the full argument).
    await ownerPool().query(
      `INSERT INTO sync_device_client
         (id, legal_entity_id, site_id, department_id, label, enrolled_at, last_seen_at)
       VALUES ($1, default_legal_entity_id(), $2, $3, $4, $5::timestamptz, $6::timestamptz)
       ON CONFLICT (id) DO UPDATE SET
         site_id       = EXCLUDED.site_id,
         department_id = EXCLUDED.department_id,
         label         = EXCLUDED.label,
         enrolled_at   = EXCLUDED.enrolled_at,
         last_seen_at  = EXCLUDED.last_seen_at`,
      [
        syncDeviceClientId(client.site, deptCode),
        siteId(client.site),
        departmentId(client.site, deptCode),
        client.label,
        PERIOD_START,
        ESTATE_SNAPSHOT_AT,
      ],
    )
  }
}

// --------------------------------------------------------------- loadAttendanceSettings()

/**
 * The overtime gate's go-live date (PD-13, migration 0303) — **1 August 2026, and not
 * `gate.md` §2's stated 2026-09-01** (PD-125, recorded as a §2a correction rather than
 * edited in place).
 *
 * `gate.md`'s requirement for `gate-from-date.spec.ts` is that a July `entry_date`
 * resolves `not_required` / `pre_gate_date` and a September one `required`. Both hold
 * for either date — July is before 1 August and September is after it — so the row's
 * own two cases can still be written verbatim.
 *
 * What does NOT hold for 2026-09-01 is the demo. `CURRENT_PERIOD` is آب 2026: the
 * seeded month, every punch, every pair, every record, and the month T-1 opens on. A
 * gate on 1 September puts **every day the demo has data before it**, so FR-ATT-6 is
 * switched off exactly where somebody would look for it, and the eight authorisations
 * seeded nine steps later demonstrate a control that is inert for all of them — step 1
 * of `seedPhase3()` disabling what step 9 seeds. One month back is the smallest change
 * that leaves the gate's own assertions true and puts the control where the data is.
 *
 * It stays a LITERAL rather than `CURRENT_PERIOD`-derived arithmetic: the gate is a
 * go-live decision, not a rolling offset, and "current period − 0 months" would move
 * it silently every time the seeded period does.
 */
const OT_AUTHORIZATION_GATE_FROM = '2026-08-01'

/** §7.2's default window, restated explicitly rather than left to ride 0305's column
 *  default — so a reader of this seed sees the decision, not an absence of one. */
const SYNC_STALENESS_WINDOW_DAYS = 7

/**
 * Two `legal_entity` columns, both phase-3 additions (0303, 0305) on a phase-0 table —
 * `UPDATE`, not `INSERT`, because migration 0003 already created the one row and a
 * second is structurally impossible (`legal_entity_one_default`). An `UPDATE` to a
 * fixed literal is re-runnable by construction: the second run writes the same value
 * the first run left, which is what "idempotent" asks for here without needing an
 * `ON CONFLICT` clause at all.
 */
export async function loadAttendanceSettings(): Promise<void> {
  await appPool().query(
    `UPDATE legal_entity
        SET ot_authorization_gate_from = $1::date,
            sync_staleness_window_days = $2
      WHERE id = default_legal_entity_id()`,
    [OT_AUTHORIZATION_GATE_FROM, SYNC_STALENESS_WINDOW_DAYS],
  )
}
