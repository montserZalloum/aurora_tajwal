import { createHash } from 'node:crypto'
import {
  CLEANING_ACTIONS,
  CLEANING_RULES,
  type CleaningActionKind,
  type CleaningRule,
  type CleaningState,
  type DeviceConnection,
  type ImportSourceKind,
  type ImportStatus,
  type ImportWarning,
  type PairConfidence,
  type PairingMethod,
  type SegmentOrigin,
  type PunchPairRow,
  type PunchState,
  type ResolutionReason,
  type ResolutionStatus,
} from '@tajwal/contracts'
import { ownerPool } from '../../setup.js'
import { segmentOrigin } from '../../../src/operations/attendance/segments/origin.js'
import { placeholderSha256 } from '../../../db/seed/p3/placeholders.js'
import { seedRuleTemplates } from '../../../db/seed/templates.js'
import { seedSiteProfiles } from '../../../db/seed/site-profiles.js'
import { seedSystemRuleSet } from '../../../db/seed/system-rule-set.js'
import { seedId } from '../../../db/seed/ids.js'
import {
  activateSeededRuleSet,
  seedDraftRuleSet,
  seedStoredObjectFixture,
  type RuleSpec,
} from '../p0/index.js'
import {
  seedContractFixture,
  seedIdentifierFixture,
  seedLookupsFixture,
  seedPersonFixture,
} from '../p1/index.js'
import { TRANSACTION_JULY, ammanInstant, type BioTimePunch, type FiloRow } from '../corpus/index.js'

/**
 * Phase-3 fixtures — the barrel. The device registry, the rule layer, the ingestion tables
 * (`import_batch`, `punch_event`, `cleaning_action`, `punch_pair`), the corpus adapters, and
 * the one builder in the phase that never opens a database at all.
 *
 * ONE IMPORT SITE FOR THE WHOLE PHASE. `attendance-records.ts` (the payable-guard writers and
 * the four tables that hang off `attendance_record`) and `sync.ts` (the two `legal_entity`
 * settings, the tablet, the reference slice) are re-exported below, so every spec in the wave
 * writes `from '../fixtures/p3/index.js'` and no two of them disagree about where a helper
 * lives. The split is for REVIEW, not for consumers: three files nobody has to hold in one
 * screen, one surface.
 *
 * WHY PHASE 1'S FIXTURES REACH IN HERE. `person_identifier.scope_device_serial` has carried
 * a device serial since phase 1 and gained its FOREIGN KEY in migration 0304 (PD-115) —
 * phase 1 wrote the intent into that column's own comment and left the key out because
 * `device` did not exist. It exists now, and `test/setup.ts` truncates every business table
 * before each TEST, so a fixture scoping a badge to `ATR-DEV-01` inserts into an empty
 * `device` table and raises a foreign-key error two layers from the case it was writing.
 *
 * `ensureDeviceFixture` is therefore called by `seedIdentifierFixture` itself rather than by
 * its twenty callers. A helper every caller must remember is a helper somebody forgets, and
 * the forgetting shows up as a phase-1 case failing for a phase-3 reason. That makes
 * `p1/index.ts` ↔ `p3/index.ts` a genuine import cycle: p1 reaches here for the device, and
 * §A.2.8 below reaches into p1 for the person, the contract and the badge rather than writing
 * a second copy of three landed builders. It is safe because nothing in either module CALLS
 * across the cycle while the module is still evaluating — every use is inside a function body,
 * and `export function` bindings are hoisted, so whichever file a spec imports first finishes
 * initialising the other before any fixture runs.
 *
 * THE FOUR HOUSE RULES THAT SHAPE EVERY LINE BELOW.
 *
 *   **Every write goes through `ownerPool()`** (`api/test/setup.ts:29`). The app role has no
 *   INSERT grant on the append-only tables and no TRUNCATE (migration 0002), and `punch_event`
 *   narrows it further still — 0300's `DO $$` block leaves the app role SELECT + INSERT and a
 *   column-level UPDATE on six columns only (PD-107).
 *
 *   **No helper accepts a value a trigger owns.** Phase 3 has two, both on `attendance_record`
 *   (`0301:235-297` and `0301:308-336`), and both belong to `attendance-records.ts`. Nothing in
 *   THIS file is trigger-owned, but two columns are database-owned and are therefore never in a
 *   column list here: `punch_pair.crosses_midnight` is GENERATED (`0300:315-321`), and
 *   `punch_pair.duration_seconds` is COMPUTED by §A.2.9 from the two instants because
 *   `punch_pair_duration_is_exact` (`0300:343-349`) refuses anything else.
 *
 *   **Truncation is per TEST, not per file** (PD-147 — `setup.ts:123-126` registers
 *   `truncateAll()` in a `beforeEach`, 108 lines below a header that still says «before each
 *   test file»). So a `beforeAll` that imports 1,560 punches is gone before the second `it()`,
 *   and the six heavy corpus specs use one `it()` per import. Nothing here caches a row id
 *   across calls: the only module-level state is three counters that hand out FRESH ids, and a
 *   counter that only ever moves forward tolerates the tables vanishing underneath it.
 *
 *   **A helper that can raise a CHECK owns the CHECK.** A fixture error is the one failure mode
 *   P3-T03 is forbidden to produce — a red that says nothing about the code under test — so
 *   every helper's doc comment lists the constraints it satisfies by file and line, and every
 *   guard throws a NAMED error rather than letting Postgres answer with a five-digit SQLSTATE
 *   two layers from the case being written.
 *
 * Anchors: PRD §3.2.4, phase-3 spec §1.1/§2.2/§2.3/§2.5/§2.6; migrations 0300 (ingestion) and
 * 0304 (`device`, and the three foreign keys it back-fills); PD-106, PD-107, PD-128, PD-133,
 * PD-135, PD-138, PD-141, PD-142, PD-147; §A.2.1–§A.2.9 and §A.2.19 of
 * `docs/handoffs/2026-09-04-p3-t03a-shared-surface.md`.
 */

// ------------------------------------------------------------------ the rest of the phase
//
// `attendance-records.ts` owns §A.2.10–§A.2.15; `sync.ts` owns §A.2.16–§A.2.18. Re-exported
// here rather than imported directly by the specs, so that moving a helper between the three
// files later is not a 62-file edit.

export * from './attendance-records.js'
export * from './sync.js'
export * from './comparison.js'

// ------------------------------------------------------------------------- device registry

/** Deterministic, and derived from the serial: the same serial is the same device row. */
export function deviceFixtureId(serial: string): string {
  return `DEVF${createHash('sha256').update(`fixture-device:${serial}`).digest('hex').slice(0, 22)}`
}

/**
 * The site every fixture device hangs off, created if it is not already there.
 *
 * `device.site_id` is NOT NULL — the registry is what gives a punch its site, and a device
 * belonging to no site is the exact hole FR-ATT-1 closes — so a fixture device needs one.
 * It reuses the caller's site when given one, and otherwise makes a single shared fixture
 * site rather than one per device, because nothing in phase 1's cases turns on which site a
 * badge's device sits at.
 */
const FIXTURE_SITE_ID = 'SITEF-DEVICES'
const FIXTURE_CLIENT_ID = 'CLIF-DEVICES'

async function ensureFixtureSite(): Promise<string> {
  await ownerPool().query(
    `INSERT INTO client (id, code, name_ar, created_by)
     VALUES ($1, 'FIXDEV', 'عميل تجهيزات الاختبار', 'fixture')
     ON CONFLICT (id) DO NOTHING`,
    [FIXTURE_CLIENT_ID],
  )
  await ownerPool().query(
    `INSERT INTO site (id, client_id, code, name_ar, created_by)
     VALUES ($1, $2, 'FIXDEV', 'موقع تجهيزات الاختبار', 'fixture')
     ON CONFLICT (id) DO NOTHING`,
    [FIXTURE_SITE_ID, FIXTURE_CLIENT_ID],
  )
  return FIXTURE_SITE_ID
}

/**
 * A `device` row for one serial, idempotent on the serial.
 *
 * `ON CONFLICT (serial) DO NOTHING` rather than an upsert: a test that has already created
 * the device with the properties it cares about must not have them overwritten by an
 * incidental call from an identifier fixture.
 *
 * `connection` is the CHECK's own four values (`0304:43-44`,
 * `CHECK (connection IN ('pull', 'export_file', 'client_device', 'none'))`) and NOT a
 * `string`: a caller writing `'polled'` compiles, and arrives as a `23514` raised inside a
 * helper nobody thought they were testing. `DeviceConnection` comes from the contracts'
 * `DEVICE_CONNECTIONS` (`enums.ts:368`), which is the same list.
 */
export async function ensureDeviceFixture(
  serial: string,
  options: { siteId?: string; name?: string; connection?: DeviceConnection } = {},
): Promise<{ id: string; serial: string }> {
  const siteId = options.siteId ?? (await ensureFixtureSite())
  const id = deviceFixtureId(serial)
  await ownerPool().query(
    `INSERT INTO device (id, serial, name, site_id, badge_source, connection, has_credentials,
                         created_by)
     VALUES ($1, $2, $3, $4, 'device', $5, false, 'fixture')
     ON CONFLICT (serial) DO NOTHING`,
    [id, serial, options.name ?? serial, siteId, options.connection ?? 'pull'],
  )
  const { rows } = await ownerPool().query<{ id: string }>(
    'SELECT id FROM device WHERE serial = $1',
    [serial],
  )
  return { id: rows[0]?.id ?? id, serial }
}

// -------------------------------------------------------- §A.2.1 the corpus's three devices

/**
 * The three serials every C and L spec punches on.
 *
 * The two Phosphate ones are REAL and are the keys of `TRANSACTION_JULY.devices` — the July
 * export's own device table, `{BRMC220860113: 'Karaj', BRMC225360022: 'Restaurant'}`, carrying
 * 156 and 1,404 punches respectively. `ensureCorpusDevicesFixture` reads the NAMES out of the
 * corpus rather than repeating them here, and refuses to run if the corpus stops containing a
 * serial this constant names.
 *
 * **Attarat's is FICTIONAL, and that is the correct answer rather than a shortcut.**
 * `spec.md:457` tells the test to create the devices «with their real serials»; for Attarat
 * that instruction cannot be followed, because `0300:100-103` records — and the ten columns of
 * `FiloRow` confirm — that the FILO sheet carries no device identity at all. `ATR-DEV-01` is
 * therefore the estate's own name for it (`packages/seed-data/src/attendance.ts:289`,
 * `api/db/seed/p3/devices.ts:90`, `api/db/seed/p3/queue.ts:797,834`), and using ANY other
 * string here puts `c9`'s `subject_ref.device_serial` out of step with the seed's own
 * `foreign_candidate` rows.
 */
export const CORPUS_DEVICE_SERIALS = {
  karaj: 'BRMC220860113',
  restaurant: 'BRMC225360022',
  attarat: 'ATR-DEV-01',
} as const

export type CorpusDevicesFixture = {
  karaj: { id: string; serial: 'BRMC220860113' }
  restaurant: { id: string; serial: 'BRMC225360022' }
  attarat: { id: string; serial: 'ATR-DEV-01' }
}

export type EnsureCorpusDevicesOptions = {
  /** Where the two Phosphate readers sit. Defaults to the shared fixture site. */
  siteId?: string
  /**
   * Where Attarat's client device sits. Defaults to `siteId` — so a caller naming ONE site
   * gets all three devices there, and a caller that needs the two clients kept apart (c9,
   * inv-18) passes both.
   */
  attaratSiteId?: string
}

/**
 * The three `device` rows the corpus punches on, idempotent on serial.
 *
 * Built out of `ensureDeviceFixture` above and NOT out of new SQL: one INSERT for `device`
 * in this file means one place to fix when 0304 grows a column, and the serial→id derivation
 * (`deviceFixtureId`) stays the single answer to «which row is this serial's?».
 *
 * `connection` is the one property that differs. Attarat's is `client_device` — the customer's
 * device is polled and a CLIENT's device is not ours to reach; `0304:43-46` says the column
 * exists to keep «we cannot reach it» apart from «we have not been given the password», and
 * `device-pull-and-silence` asserts `DeviceSilence.state === 'not_polled'` for exactly this row
 * (PD-154). The two Phosphate readers keep `ensureDeviceFixture`'s `pull` default, matching
 * `api/db/seed/p3/devices.ts`'s own `CLIENT_DEVICE_SERIALS` set of one.
 *
 * CONSTRAINTS THIS HELPER OWNS:
 *   - `device.site_id` NOT NULL REFERENCES `site(id)` (`0304:35`) — a site is created when
 *     none is named, so a corpus spec never has to seed an org just to hold a serial.
 *   - `device_serial` UNIQUE (`0304:33`) — `ON CONFLICT (serial) DO NOTHING`, so calling this
 *     from three `beforeEach` blocks in one file costs three no-ops.
 *   - `punch_event_device_serial_fk` (`0304:85-86`) and `person_identifier_scope_device_fk`
 *     (`0304:76-78`) are the two keys that make this helper a PRE-CONDITION rather than a
 *     convenience: a punch or a device-scoped badge naming a serial with no row here is a
 *     foreign-key error, which is the loudness FR-ATT-1 asks for and a fixture error when it
 *     happens to a fixture.
 *
 * The returned ids are stable across calls and across tests, because they are derived from the
 * serial rather than allocated.
 */
export async function ensureCorpusDevicesFixture(
  options: EnsureCorpusDevicesOptions = {},
): Promise<CorpusDevicesFixture> {
  const phosphateSiteId = options.siteId
  const attaratSiteId = options.attaratSiteId ?? options.siteId

  const karaj = await ensureDeviceFixture(CORPUS_DEVICE_SERIALS.karaj, {
    siteId: phosphateSiteId,
    name: corpusDeviceName(CORPUS_DEVICE_SERIALS.karaj),
  })
  const restaurant = await ensureDeviceFixture(CORPUS_DEVICE_SERIALS.restaurant, {
    siteId: phosphateSiteId,
    name: corpusDeviceName(CORPUS_DEVICE_SERIALS.restaurant),
  })
  const attarat = await ensureDeviceFixture(CORPUS_DEVICE_SERIALS.attarat, {
    siteId: attaratSiteId,
    connection: 'client_device',
  })

  return {
    karaj: { id: karaj.id, serial: CORPUS_DEVICE_SERIALS.karaj },
    restaurant: { id: restaurant.id, serial: CORPUS_DEVICE_SERIALS.restaurant },
    attarat: { id: attarat.id, serial: CORPUS_DEVICE_SERIALS.attarat },
  }
}

/**
 * The device NAME the July export itself wrote for a serial.
 *
 * Read from the corpus rather than repeated, so that a regenerated `transaction-july.json`
 * that renamed a reader is a loud failure here instead of a `device.name` that quietly
 * disagrees with every `PunchEventRow.device_name` the same test asserts on.
 */
function corpusDeviceName(serial: string): string {
  const name = TRANSACTION_JULY.devices[serial]
  if (name === undefined) {
    throw new Error(
      `ensureCorpusDevicesFixture: TRANSACTION_JULY.devices has no entry for ${serial} — ` +
        `the corpus knows ${JSON.stringify(Object.keys(TRANSACTION_JULY.devices))}. ` +
        'CORPUS_DEVICE_SERIALS and the committed corpus have drifted apart.',
    )
  }
  return name
}

// ------------------------------------------------------------------ §A.2.2 the rule layer

/**
 * The phase-3 rule layer: every template, the four site profiles, and the ACTIVE system rule
 * set v1 — built, checked, dry-run and activated through the real activation service.
 *
 * **A three-line wrapper, not a new activation path**, and the three lines are the ones the
 * seed itself runs (`api/db/seed/index.ts:119-127`) and the ones the landed
 * `api/test/gates/p3/queue-sla-per-kind.spec.ts:55-57` already imports directly. Because it
 * goes through `seedSystemRuleSet()`, every `RULE_KINDS` entry is authored from
 * `TEMPLATE_PARAMETER_SCHEMAS[kind].parse({})` (`api/db/seed/rule-parameters.ts`) — so
 * `grace_policy` arrives with `duplicate_window_minutes = 3`, `noise_pair_minutes = 5`,
 * `lateness_grace_minutes = 15` and `discretion_ceiling_hours = '1.0000'`; `rounding` with its
 * granularity and its `applied_at`; and `queue_sla` with its 48 hours and its per-kind
 * `blocks_close` table (PD-122).
 *
 * **DO NOT build this on p0's `seedDraftRuleSet` + `defaultSchemaFor`.** `p0/index.ts:81`'s
 * `defaultSchemaFor(kind)` has branches for six rule kinds only; `grace_policy`, `rounding`,
 * `queue_sla` and `ot_authorization` all fall to its `default: break` and receive `{enabled}`
 * with `additionalProperties: false`. p0's own header says a spec storing a parameter no schema
 * knows about «should break here instead» — and it would, in every payable and every queue
 * spec at once. Three lanes proposed three names for this function
 * (`seedActiveAttendanceRuleSet`, `seedRealTemplatesAndActivate`, `seedActiveRuleSetFixture`);
 * they are one thing, and this is it.
 *
 * ORDER. §A.2.2 lists templates → site profiles → system set; the two call sites that have
 * actually shipped both run templates → SYSTEM SET → site profiles, and this follows them. The
 * system set's completeness check and dry run are the expensive, order-sensitive step, and
 * running the fixture in an order no landed code runs is a difference nobody would look for
 * when it starts mattering.
 *
 * CALL IT IN `beforeEach`, NEVER `beforeAll` (PD-147): `rule_set`, `rule` and `rule_template`
 * are all truncated before each test, so a `beforeAll` rule layer is present for the first case
 * of a file and gone for the second — a failure that reads like a bug in the code under test.
 *
 * COST. It authors, checks, dry-runs and activates 24 rules. That is the price of real
 * parameters; a spec that needs only ONE kind's parameters and no resolution is cheaper served
 * by p0's draft builders directly.
 */
export async function seedAttendanceRuleLayer(): Promise<void> {
  // A queue-SLA seed needs its default role code to exist. Preserve a fixture row
  // with the same code rather than colliding with its test-specific role id.
  await ownerPool().query(
    `INSERT INTO role (id, code, name_ar, realm, is_system)
     VALUES ($1, 'department_head', 'رئيس القسم', 'staff', true)
     ON CONFLICT (code) DO NOTHING`,
    [seedId('role', 'department_head')],
  )
  await seedRuleTemplates()
  await seedSystemRuleSet()
  await seedSiteProfiles()
}

// ------------------------------------------------- §A.2.3 superseding the active system set

export type SupersedeActiveSystemRuleSetOptions = {
  /** Passed to `activateSeededRuleSet`, whose own default is `2026-01-01`. */
  effectiveFrom?: string
  /** `rule_set.version`, NOT NULL CHECK (>= 1). Defaults to 2 — the incumbent is v1. */
  version?: number
  /**
   * The new set's id. Left undefined it falls through to p0's `seedDraftRuleSet`, whose own
   * default is `fixtureId('SET', version)` (`p0:186`) — ONE FIXED id per version, not a fresh
   * one per call. Two supersedes at the same `version` inside one test therefore collide on
   * `rule_set`'s primary key; the second one passes an id.
   */
  ruleSetId?: string
}

export type SupersededRuleSetFixture = {
  ruleSetId: string
  ruleIds: string[]
  /** The set that was active before, or `null` when there was no incumbent to supersede. */
  supersededId: string | null
}

/**
 * Replaces the ACTIVE `kind='system'` rule set with one carrying the rules a case needs:
 * marks the incumbent `superseded` (setting `superseded_by`) and then activates the
 * replacement, in that order.
 *
 * **MOST SPECS DO NOT NEED THIS AT ALL, and reaching for it by reflex is the failure this
 * comment exists to prevent.** Truncation is per TEST (PD-147), so a spec that never seeds the
 * rule layer has no incumbent to collide with and can author a draft and activate it directly.
 * PD-138 says so explicitly and names the case: `c7` uses `seedRuleTemplates()` +
 * `seedDraftRuleSet` + `activateSeededRuleSet` and no incumbent. Use THIS helper only where the
 * case needs the shipped rule layer to exist first — a real `queue_sla` table, a real
 * `grace_policy` — and then needs one parameter of it changed.
 *
 * WHY IT CANNOT BE «just activate a second set». `0006:77-78` is
 * `CREATE UNIQUE INDEX rule_set_one_active_system ON rule_set (legal_entity_id) WHERE status =
 * 'active' AND kind = 'system'` — a partial unique with NO date predicate. Two survey lanes
 * independently proposed «two effective-date windows» and «a new draft activated on top of
 * system-v1»; both raise `23505` at the second activation. Three corrections the caller needs:
 *   (a) the DRAFT raises nothing — the index is partial on `status='active'` — so authoring is
 *       legal and is the intended shape; the collision happens one step later;
 *   (b) `0006:144`'s freeze trigger does NOT forbid the supersede — `0006:131-135` deliberately
 *       omits `status`, `superseded_by` and the `effective_*` columns from its frozen tuple,
 *       and `inv-15.spec.ts:115-122` asserts the supersede must be allowed;
 *   (c) **the obvious escape is dead.** A `kind='site_profile'` set carries no such uniqueness,
 *       and `api/src/kernel/rules/resolver.ts:93` hard-filters `AND s.kind = 'system'` in the
 *       same predicate as `AND s.status = 'active'` — so a site-profile set's rules resolve for
 *       NOBODY, and a spec built on one asserts against a rule the engine never sees.
 *
 * This is not something T03a invented: `api/src/kernel/rules/dry-run/activation.service.ts:193-212`
 * has shipped supersede-then-activate since P0, with the same ordering and the same comment
 * («the new one cannot go live before the old one leaves»). PD-138 shrank this helper to a
 * wrapper over that shape.
 *
 * CONSTRAINTS THIS HELPER OWNS, all on the INCUMBENT's transition to `superseded`:
 *   - `rule_set_active_is_dated`, `rule_set_activated_is_attributed` and
 *     `rule_set_activation_needs_dry_run` (`0006:66-73`) all bind `superseded` as well as
 *     `active`. An incumbent that reached `active` legally already satisfies all three, and the
 *     UPDATE below touches none of the columns they read.
 *   - `rule_set_one_active_system` (`0006:77-78`) — the supersede runs first, so the index
 *     never sees two rows.
 *   - `superseded_by REFERENCES rule_set(id)` (`0006:56`) — the replacement draft is inserted
 *     BEFORE the incumbent points at it.
 *
 * A parameter override must be injected into the DRAFT, never after activation: `0006:144`'s
 * freeze makes a post-activation edit to `rule` a `restrict_violation` (INV-15). That is what
 * `rules` is for.
 */
export async function supersedeActiveSystemRuleSetFixture(
  rules: readonly RuleSpec[],
  options: SupersedeActiveSystemRuleSetOptions = {},
): Promise<SupersededRuleSetFixture> {
  const version = options.version ?? 2

  const { rows: incumbents } = await ownerPool().query<{ id: string }>(
    `SELECT id FROM rule_set WHERE kind = 'system' AND status = 'active'`,
  )
  const supersededId = incumbents[0]?.id ?? null

  const draft = await seedDraftRuleSet({
    id: options.ruleSetId,
    kind: 'system',
    version,
    name: `system v${version} (fixture)`,
    rules: [...rules],
  })

  // PD-351: the successor's start is read ONCE and used for BOTH the incumbent's closed
  // window and the successor's `effective_from`. Closing the incumbent without using the
  // successor's exact date would leave two system sets governing one date and trip
  // `rule_set_system_windows_disjoint` (0406). `activateSeededRuleSet`'s own default is
  // `2026-01-01`, so this mirrors it exactly rather than inventing a second default.
  const successorEffectiveFrom = options.effectiveFrom ?? '2026-01-01'

  if (supersededId !== null) {
    await ownerPool().query(
      `UPDATE rule_set SET status = 'superseded', superseded_by = $2, effective_to = $3::date
        WHERE id = $1`,
      [supersededId, draft.id, successorEffectiveFrom],
    )
  }

  await activateSeededRuleSet(draft.id, { effectiveFrom: successorEffectiveFrom })

  return { ruleSetId: draft.id, ruleIds: draft.ruleIds, supersededId }
}

// ---------------------------------------------------------------------- §A.2.4 import_batch

/**
 * Counters, not caches. Each hands out a FRESH value and never remembers a row, so a
 * truncation between two calls costs a gap in the numbering and nothing else (PD-147).
 */
let seededImportBatches = 0
let seededCleaningActions = 0

/** The actor every row written by this file is stamped with, so a stray row is greppable. */
const FIXTURE_ACTOR = 'fixture'

/** Deterministic, 26 characters, derived from the row's own natural key. */
function p3FixtureId(prefix: string, ...parts: readonly string[]): string {
  const digest = createHash('sha256').update(`${prefix}:${parts.join('|')}`).digest('hex')
  return `${prefix}${digest.toUpperCase()}`.slice(0, 26)
}

export type ImportBatchFixture = {
  id: string
  /** What was written, so a second batch in the same test can be given a different one. */
  checksum: string | null
  /** `stored_object.key`, non-null only when `withStoredObject` was asked for. */
  objectKey: string | null
}

export type SeedImportBatchOptions = {
  id?: string
  /** Default `biotime_export` — the corpus's own arrival path. */
  sourceKind?: ImportSourceKind
  /**
   * `device_id` REFERENCES `device(id)` (`0304:81-83`). PRE-CONDITION: the row must exist —
   * pass `ensureCorpusDevicesFixture()`'s id, not a serial. A `filo_xls` batch with no device
   * named gets Attarat's, because `import_batch_filo_names_a_device` demands one.
   */
  deviceId?: string | null
  /** `site_id` REFERENCES `site(id)` (`0300:55`). Nullable, and left NULL by default. */
  siteId?: string | null
  status?: ImportStatus
  /** Default: a sha256 that is UNIQUE PER CALL. See the doc comment. */
  checksum?: string | null
  /** Rows PARSED (`0300:64`), not rows landed. Default 0. */
  rowCount?: number
  /** New natural keys written (`0300:65`). Default 0 — the punches are somebody else's call. */
  insertedCount?: number
  quarantinedCount?: number
  /** The window the file DECLARES (BioTime writes it in row 2), never the rows' own span. */
  windowStart?: string
  windowEnd?: string
  /** Supplied automatically when `status = 'failed'` — see the doc comment. */
  error?: string | null
  warnings?: readonly ImportWarning[]
  /** True → a `stored_object` row first, and `source_file_key`/`source_file_name` written. */
  withStoredObject?: boolean
}

/** What a seeded `failed` batch says when the caller did not say. */
const FIXTURE_FAILURE_REASON =
  'fixture: seeded failure (import_batch_failed_has_reason, 0300:95)'

/**
 * One `import_batch` row — the parent every `punch_event` needs, because
 * `punch_event.import_batch_id` is NOT NULL REFERENCES `import_batch(id)` (`0300:147`).
 *
 * FIVE WAYS A HAND-WRITTEN INSERT FAILS, ALL OWNED HERE:
 *
 *   1. `import_batch_file_has_checksum` (`0300:98`) — a NULL checksum is legal for
 *      `biotime_pull` and for nothing else, because a pull has no file to hash. Passing
 *      `checksum: null` with any other `source_kind` is refused here, by name.
 *   2. `import_batch_checksum_per_entity` (`0300:110-112`) is a partial UNIQUE on
 *      `(legal_entity_id, checksum)`, so **the default checksum is unique per call**. A shared
 *      literal default would make the second batch in a test — and every C spec that seeds a
 *      BioTime batch beside a FILO one has two — a `23505` about idempotency the case was not
 *      testing. `import-biotime-idempotent` gets its collision by passing the SAME checksum on
 *      purpose, which is the only way it should ever happen.
 *   3. `import_batch_filo_names_a_device` (`0300:104`) — `device_id` is NOT NULL for
 *      `filo_xls`. The sheet carries no device identity in any of its ten columns and the
 *      importer synthesises `punch_event.device_serial` from THIS column, so a FILO batch
 *      without one is an importer with nothing to synthesise from. Unnamed, it is Attarat's.
 *   4. `import_batch_failed_has_reason` (`0300:95`) — `status = 'failed'` demands a non-null
 *      `error`. The helper SUPPLIES one when the caller did not, including when the caller
 *      passed an explicit `null`: a fixture that trips a CHECK is the one failure mode this
 *      task forbids, and a spec that wants to prove the CHECK writes its own INSERT. `l1`'s
 *      assertion lands on the error TEXT, so `l1` passes its own.
 *   5. `source_file_key REFERENCES stored_object(key)` (`0300:49`) — `withStoredObject` writes
 *      the ledger row first, through p0's `seedStoredObjectFixture`, and names the file.
 *
 * Also `import_batch_window` (`0300:93-94`, `window_start <= window_end`), checked here so the
 * two dates arrive as a named error rather than a `23514`.
 *
 * AND IT WRITES `inserted_count` (`0300:64`, NOT NULL DEFAULT 0) — the column `ImportBatchRow`
 * did not expose until PD-141 and the one the console headlines. It defaults to 0 rather than
 * to `rowCount`, because how many rows LANDED is a fact about the punches and this helper
 * writes none; the two corpus adapters below fill it in for the batches they create.
 *
 * `physical_rows` is not written by THIS helper, though the column now exists
 * (`0307_import_batch_physical_rows.sql`, 6 Sep 2026) and defaults to 0. Same reasoning as
 * `inserted_count` above: how many LINES the file had is a fact about a file, and this helper
 * has none — the two corpus adapters below, and the real importer, are what fill it. A spec
 * that needs a non-zero `physical_rows` imports through `PunchSourceRunner` (c1, l2); a spec
 * that only needs a batch to exist (inv-18's cleaning report) gets 0, which is the truth.
 */
export async function seedImportBatchFixture(
  options: SeedImportBatchOptions = {},
): Promise<ImportBatchFixture> {
  seededImportBatches += 1
  const n = seededImportBatches
  const sourceKind = options.sourceKind ?? 'biotime_export'
  const status = options.status ?? 'completed'
  const id = options.id ?? p3FixtureId('IMPB', String(n))

  const checksum =
    options.checksum === undefined
      ? placeholderSha256(`tajwal-fixture:import-batch:${id}:${n}`)
      : options.checksum
  if (checksum === null && sourceKind !== 'biotime_pull') {
    throw new Error(
      `seedImportBatchFixture: a NULL checksum is legal only for source_kind 'biotime_pull' ` +
        `(import_batch_file_has_checksum, 0300:98) — got '${sourceKind}'.`,
    )
  }

  let deviceId = options.deviceId ?? null
  if (sourceKind === 'filo_xls' && deviceId === null) {
    deviceId = (await ensureCorpusDevicesFixture()).attarat.id
  }

  const windowStart = options.windowStart ?? null
  const windowEnd = options.windowEnd ?? null
  if (windowStart !== null && windowEnd !== null && windowStart > windowEnd) {
    throw new Error(
      `seedImportBatchFixture: windowStart ${windowStart} is after windowEnd ${windowEnd} ` +
        '(import_batch_window, 0300:93-94).',
    )
  }

  let objectKey: string | null = null
  let objectName: string | null = null
  if (options.withStoredObject === true) {
    const object = await seedStoredObjectFixture({
      key: `imports/${id}/fixture-import-${String(n).padStart(4, '0')}.csv`,
      contentType: 'text/csv',
    })
    objectKey = object.key
    objectName = object.key.slice(object.key.lastIndexOf('/') + 1)
  }

  await ownerPool().query(
    `INSERT INTO import_batch
       (id, source_kind, source_file_key, source_file_name, device_id, site_id, imported_by,
        window_start, window_end, row_count, inserted_count, quarantined_count, status,
        checksum, warnings, error)
     VALUES ($1, $2, $3, $4, $5, $6, $7, $8::date, $9::date, $10, $11, $12, $13, $14,
             $15::jsonb, $16)`,
    [
      id,
      sourceKind,
      objectKey,
      objectName,
      deviceId,
      options.siteId ?? null,
      FIXTURE_ACTOR,
      windowStart,
      windowEnd,
      options.rowCount ?? 0,
      options.insertedCount ?? 0,
      options.quarantinedCount ?? 0,
      status,
      checksum,
      JSON.stringify(options.warnings ?? []),
      options.error ?? (status === 'failed' ? FIXTURE_FAILURE_REASON : null),
    ],
  )

  return { id, checksum, objectKey }
}

// ------------------------------------------------------ §A.2.5 punch_event, the bulk writer

export type SeedPunchEventRow = {
  /** Per ROW, never per batch — see the doc comment. Its `device` row is created here. */
  deviceSerial: string
  deviceName?: string | null
  rawBadge: string
  /** A full ISO instant. Amman wall-clock strings go through `ammanInstant()` first. */
  punchedAt: string
  punchState: PunchState
  sourceRowNo?: number | null
  workCode?: string | null
  workCodeAlias?: string | null
  dataSource?: string | null
  personId?: string | null
  resolutionStatus?: ResolutionStatus
  resolutionReason?: ResolutionReason | null
  foreignEvidence?: Record<string, unknown> | null
  entryDateProvisional?: string | null
  cleaningState?: CleaningState
}

export type SeededPunchEvent = {
  id: string
  /** The database's own rendering. It travels WITH the id — see the doc comment. */
  punchedAt: string
  deviceSerial: string
  rawBadge: string
}

export type SeedPunchEventsResult = {
  /** One entry per DISTINCT natural key, in first-appearance order. */
  events: readonly SeededPunchEvent[]
  /** New natural keys written by this call. */
  inserted: number
  /** `rows.length - inserted`: keys already in the table, and duplicates within `rows`. */
  alreadyPresent: number
}

export type SeedPunchEventsOptions = {
  /**
   * `'skip'` (default) adds `ON CONFLICT … DO NOTHING`; `'throw'` removes it AND stops the
   * helper deduplicating its own input, so a spec proving that the natural key refuses the
   * second row gets its `23505`.
   */
  onNaturalKeyConflict?: 'skip' | 'throw'
  /** Where a device created by this call is placed. Defaults to the shared fixture site. */
  deviceSiteId?: string
}

/**
 * The low-level bulk writer: N `punch_event` rows under one `import_batch`, in two statements.
 *
 * **IT CREATES EVERY DISTINCT DEVICE FIRST.** `0304:85-86` added
 * `punch_event_device_serial_fk FOREIGN KEY (device_serial) REFERENCES device(serial)`, whose
 * own COMMENT says the key is what makes FR-ATT-1's «fails the batch loudly» unavoidable. A
 * survey lane's original signature took ONE `deviceSerial` for the whole call; the July corpus
 * carries two, and **17 of the 37 BioTime ids punch on both** (8, 9, 12, 13, 14, 16, 17, 29,
 * 31, 46, 49, 50, 54, 55, 58, 61, 64 — PD-133). A one-serial helper kills 156 rows with a
 * foreign-key error in six specs at once, so the serial is a property of the ROW.
 *
 * **`ON CONFLICT ON CONSTRAINT punch_event_natural_key DO NOTHING`, expressed by inference.**
 * `0300:192-193` makes `(device_serial, raw_badge, punched_at, punch_state)` UNIQUE, and the
 * July corpus contains exactly THREE byte-identical collisions — rows 202/203, 1470/1471 and
 * 1662/1663 (`TRANSACTION_JULY_NATURAL_KEY_COLLISIONS`). Without the clause the `c1` fixture
 * raises `23505` on a file the case is meant to import successfully, which is PD-128's whole
 * subject.
 *
 * It is written as `ON CONFLICT (columns…)` and NOT as `ON CONSTRAINT <name>`, which §A.2.5
 * asks for verbatim, because that form does not exist for this index. `punch_event_natural_key`
 * is a UNIQUE INDEX (`CREATE UNIQUE INDEX`, `0300:192-193`) and not a table constraint, so it
 * has no `pg_constraint` row for `ON CONFLICT ON CONSTRAINT` to resolve. **Both halves verified
 * against the migrated test database, read-only:** `pg_constraint` for `punch_event` holds nine
 * rows — the primary key, four foreign keys and four CHECKs — and no unique among them;
 * `ON CONFLICT ON CONSTRAINT punch_event_natural_key` answers
 * `42704 constraint "punch_event_natural_key" for table "punch_event" does not exist`, while
 * `EXPLAIN` of the statement below reports `Conflict Arbiter Indexes: punch_event_natural_key`.
 * The two forms were meant to name the same index; only one of them can.
 *
 * **`{id, punchedAt}` COME BACK TOGETHER, ALWAYS.** The primary key is `(id, punched_at)`
 * (`0300:186`, PD-106 — a partitioned table's key must contain the partition key) and
 * `punch_pair`'s two foreign keys are composite (`0300:356-357`). A helper returning bare ids
 * makes `seedPunchPairFixture` uncallable, and `punchedAt` is returned as the DATABASE's own
 * rendering so it can be handed straight back without a round-trip through `Date`.
 *
 * THE COUNTS CLOSE. `rows.length === inserted + alreadyPresent`, always — for
 * `TRANSACTION_JULY.punches` that is `1560 = 1557 + 3`, which is `CleaningSummary`'s own
 * identity (`punch.ts:588-594`). `events.length` is a different number: the count of DISTINCT
 * natural keys, which for the same corpus is that sum's 1,557 and never the 1,560 offered.
 * `alreadyPresent` counts both kinds of collision (a key already in the table from an earlier
 * call, and a key repeated inside `rows`) because both mean the same thing to the caller:
 * a row the file offered and the database already had.
 *
 * `events` is resolved by a SELECT on the natural key rather than by `RETURNING`, so a key that
 * was already present — written by an earlier call, or by the seed with an id of its own — comes
 * back with the id the DATABASE holds instead of the one this helper would have chosen.
 *
 * PARTITIONING IS A NON-ISSUE and two lanes flagged it as a risk. `0300:205` ran
 * `ensure_month_partitions('punch_event', 12, 12)` and `0300:206` created `punch_event_default`,
 * so a stray date lands in the default partition rather than raising.
 *
 * `entry_date_provisional` is written when given, and left NULL when not. `0300:177-179` says
 * identity validity is checked against THIS column and `spec.md:239` titles the whole section
 * «on `entry_date`, never on `punched_at`» — a resolution fixture that leaves it NULL is
 * testing resolution against the wrong date, and that is the caller's decision to make
 * explicitly rather than this helper's to guess.
 *
 * CONSTRAINTS THIS HELPER OWNS: the natural-key UNIQUE above; `punch_event_device_serial_fk`;
 * `punch_state` and `resolution_status`/`resolution_reason`/`cleaning_state`'s CHECK lists
 * (`0300:157-198`, enforced by the TypeScript types, which come from the same enums);
 * `import_batch_id` NOT NULL (the caller supplies it, and the two adapters below create it).
 * `legal_entity_id` is left to `default_legal_entity_id()`.
 */
export async function seedPunchEventsFixture(
  importBatchId: string,
  rows: readonly SeedPunchEventRow[],
  options: SeedPunchEventsOptions = {},
): Promise<SeedPunchEventsResult> {
  if (rows.length === 0) return { events: [], inserted: 0, alreadyPresent: 0 }

  const skipConflicts = (options.onNaturalKeyConflict ?? 'skip') === 'skip'

  // Every distinct serial gets its `device` row before any punch names it. ON CONFLICT DO
  // NOTHING inside `ensureDeviceFixture` means a serial already registered by
  // `ensureCorpusDevicesFixture` keeps the connection and the site that helper gave it.
  const serials = [...new Set(rows.map((row) => row.deviceSerial))]
  for (const serial of serials) {
    const named = rows.find((row) => row.deviceSerial === serial && row.deviceName)
    await ensureDeviceFixture(serial, {
      siteId: options.deviceSiteId,
      name: named?.deviceName ?? undefined,
    })
  }

  // Deduplicated by natural key so the three corpus collisions are one row each. Under
  // 'throw' the input is passed through untouched — the point of that mode is the 23505.
  const seen = new Set<string>()
  const distinct = skipConflicts
    ? rows.filter((row) => {
        const key = naturalKeyOf(row)
        if (seen.has(key)) return false
        seen.add(key)
        return true
      })
    : rows

  const conflictClause = skipConflicts
    ? 'ON CONFLICT (device_serial, raw_badge, punched_at, punch_state) DO NOTHING'
    : ''

  const inserted = await ownerPool().query(
    `INSERT INTO punch_event
       (id, import_batch_id, source_row_no, device_serial, device_name, raw_badge, punched_at,
        punch_state, work_code, work_code_alias, data_source, person_id, resolution_status,
        resolution_reason, foreign_evidence, entry_date_provisional, cleaning_state)
     SELECT r.id, $1, r.source_row_no, r.device_serial, r.device_name, r.raw_badge,
            r.punched_at, r.punch_state, r.work_code, r.work_code_alias, r.data_source,
            r.person_id, r.resolution_status, r.resolution_reason, r.foreign_evidence::jsonb,
            r.entry_date_provisional, r.cleaning_state
       FROM unnest($2::text[], $3::int[], $4::text[], $5::text[], $6::text[],
                   $7::timestamptz[], $8::text[], $9::text[], $10::text[], $11::text[],
                   $12::text[], $13::text[], $14::text[], $15::text[], $16::date[],
                   $17::text[])
            AS r(id, source_row_no, device_serial, device_name, raw_badge, punched_at,
                 punch_state, work_code, work_code_alias, data_source, person_id,
                 resolution_status, resolution_reason, foreign_evidence,
                 entry_date_provisional, cleaning_state)
     ${conflictClause}`,
    [
      importBatchId,
      distinct.map((row) => punchEventFixtureId(row)),
      distinct.map((row) => row.sourceRowNo ?? null),
      distinct.map((row) => row.deviceSerial),
      distinct.map((row) => row.deviceName ?? null),
      distinct.map((row) => row.rawBadge),
      distinct.map((row) => row.punchedAt),
      distinct.map((row) => row.punchState),
      distinct.map((row) => row.workCode ?? null),
      distinct.map((row) => row.workCodeAlias ?? null),
      distinct.map((row) => row.dataSource ?? null),
      distinct.map((row) => row.personId ?? null),
      distinct.map((row) => row.resolutionStatus ?? 'unresolved'),
      distinct.map((row) => row.resolutionReason ?? null),
      distinct.map((row) => (row.foreignEvidence ? JSON.stringify(row.foreignEvidence) : null)),
      distinct.map((row) => row.entryDateProvisional ?? null),
      distinct.map((row) => row.cleaningState ?? 'kept'),
    ],
  )

  const { rows: found } = await ownerPool().query<{
    id: string
    punched_at: string
    device_serial: string
    raw_badge: string
  }>(
    `SELECT e.id, e.punched_at::text AS punched_at, e.device_serial, e.raw_badge
       FROM unnest($1::text[], $2::text[], $3::timestamptz[], $4::text[]) WITH ORDINALITY
            AS k(device_serial, raw_badge, punched_at, punch_state, ord)
       JOIN punch_event e
         ON e.device_serial = k.device_serial
        AND e.raw_badge = k.raw_badge
        AND e.punched_at = k.punched_at
        AND e.punch_state = k.punch_state
      ORDER BY k.ord`,
    [
      distinct.map((row) => row.deviceSerial),
      distinct.map((row) => row.rawBadge),
      distinct.map((row) => row.punchedAt),
      distinct.map((row) => row.punchState),
    ],
  )

  const insertedCount = inserted.rowCount ?? 0
  return {
    events: found.map((row) => ({
      id: row.id,
      punchedAt: row.punched_at,
      deviceSerial: row.device_serial,
      rawBadge: row.raw_badge,
    })),
    inserted: insertedCount,
    alreadyPresent: rows.length - insertedCount,
  }
}

/** The four columns `punch_event_natural_key` (`0300:192-193`) is built on. */
function naturalKeyOf(row: SeedPunchEventRow): string {
  return `${row.deviceSerial}|${row.rawBadge}|${row.punchedAt}|${row.punchState}`
}

/**
 * Derived from the natural key, so the same punch offered twice is the same id and a helper
 * called from two `beforeEach` blocks is idempotent rather than a `23505` about a primary key
 * nobody chose.
 */
function punchEventFixtureId(row: SeedPunchEventRow): string {
  return p3FixtureId('PNCH', naturalKeyOf(row))
}

// ------------------------------------------------------ §A.2.6 the BioTime corpus adapter

export type SeedCorpusPunchesOptions = {
  /** An existing batch. When absent a `biotime_export` batch is created and its counts set. */
  importBatchId?: string
  sourceKind?: ImportSourceKind
  /** Written onto the created batch and onto any device this call has to create. */
  siteId?: string
  /** `biotime_id` → `person.id`, for a spec that wants punches to arrive already resolved. */
  personBy?: (biotimeId: string) => string | null
}

export type SeedCorpusPunchesResult = SeedPunchEventsResult & { importBatchId: string }

/**
 * `BioTimePunch[]` — the committed July export, as JSON — into `punch_event`.
 *
 * **IT READS EACH ROW'S OWN `serial`.** The corpus carries two (PD-133), and the whole reason
 * §A.2.5 takes the serial per row is that this adapter must not flatten them.
 *
 * **IT CONVERTS `date` + `time` THROUGH `ammanInstant()`** (`corpus/index.ts:251`) and this is
 * the line that matters most. The export carries a wall clock with NO offset, the database
 * session is UTC (CONVENTIONS §3), and a bare `'2026-07-31 17:44'` literal therefore lands
 * three hours late — on the wrong Amman day for every evening punch, which silently changes
 * `punch_pair.crosses_midnight`, which is BR-5 money. 263 pairs in this corpus cross midnight
 * and 9 cross the month boundary; none of them survives a bare literal.
 *
 * THE CLOSURE THE CALLER CAN ASSERT: `rows.length === inserted + alreadyPresent`, and for the
 * full `TRANSACTION_JULY.punches` that is `1560 = 1557 + 3` (PD-128). Neither number is
 * converted into the other, and a natural-key rejection is reported as `alreadyPresent` —
 * `punch_events_already_present` in `CleaningSummary`'s vocabulary — never as a collapse. The
 * 48 duplicates the FILE contains are a pre-cleaning scan of 1,560 rows; at most 45 collapses
 * can ever be WRITTEN, because three of the 48 are byte-identical and the database refuses the
 * second of each.
 *
 * WHEN IT CREATES THE BATCH it sets `row_count` to `rows.length` (rows PARSED) and
 * `inserted_count` to what actually landed — so PD-128's identity can be read off the
 * `import_batch` row rather than reconstructed. It leaves the counts alone on a batch the
 * caller supplied, because a caller's batch may already describe a bigger file.
 *
 * `mask` and `temperature` are NOT written. The corpus carries the string `'N/A'` in both for
 * every one of the 1,560 rows; there is nothing in them to assert on, and a column full of
 * `'N/A'` is worse than a NULL because it looks like data.
 *
 * `entry_date_provisional` is left NULL. It is §3.5's OUTPUT, not the file's input: the
 * corpus's `date` is the punch's own Amman date, which is the provisional entry day for an
 * in-punch and the WRONG one for an out-punch after midnight. `resolution-entry-date.spec.ts`
 * sets it explicitly through `seedPunchEventsFixture`.
 */
export async function seedCorpusPunchesFixture(
  rows: readonly BioTimePunch[],
  options: SeedCorpusPunchesOptions = {},
): Promise<SeedCorpusPunchesResult> {
  const ownsBatch = options.importBatchId === undefined
  const importBatchId =
    options.importBatchId ??
    (
      await seedImportBatchFixture({
        sourceKind: options.sourceKind ?? 'biotime_export',
        siteId: options.siteId ?? null,
        windowStart: TRANSACTION_JULY.window.start,
        windowEnd: TRANSACTION_JULY.window.end,
        rowCount: rows.length,
      })
    ).id

  const written = await seedPunchEventsFixture(
    importBatchId,
    rows.map((row) => {
      const personId = options.personBy?.(row.biotime_id) ?? null
      return {
        deviceSerial: row.serial,
        deviceName: row.device,
        rawBadge: row.biotime_id,
        punchedAt: ammanInstant(row.date, row.time),
        punchState: row.punch_state === 'Check In' ? 'check_in' : 'check_out',
        sourceRowNo: row.row,
        workCode: row.work_code,
        workCodeAlias: row.work_code_alias,
        dataSource: row.data_source,
        personId,
        // A punch that names a person is `resolved`; §2.4's other three states are outcomes
        // of the resolver and are not inferred here.
        resolutionStatus: personId === null ? ('unresolved' as const) : ('resolved' as const),
      }
    }),
    { deviceSiteId: options.siteId },
  )

  if (ownsBatch) {
    await ownerPool().query(
      'UPDATE import_batch SET row_count = $2, inserted_count = $3 WHERE id = $1',
      [importBatchId, rows.length, written.inserted],
    )
  }

  return { importBatchId, ...written }
}

// --------------------------------------------------------- §A.2.7 the FILO corpus adapter

export type SeedFiloPunchesOptions = {
  /** Defaults to `ATR-DEV-01`. Stamped on EVERY event — the sheet names no device. */
  deviceSerial?: string
  importBatchId?: string
  siteId?: string
}

export type SeedFiloPunchesResult = SeedPunchEventsResult & {
  importBatchId: string
  /** Events the rows PRODUCED, before the natural key had its say. See the doc comment. */
  synthesised: number
}

/**
 * `FiloRow[]` — the August FILO sheet, as JSON — into `punch_event`.
 *
 * SEPARATE FROM §A.2.6 BECAUSE THE SHAPES GENUINELY DIFFER, in three ways that each break a
 * shared adapter:
 *
 *   1. **A `side: 'both'` row synthesises TWO events.** `punch.ts:596-599` states the identity:
 *      213 rows → 214 punches. One row is not one punch here.
 *   2. **The sheet carries no serial**, in any of its ten columns (`0300:100-103`), so the
 *      helper stamps the BATCH's device onto every event — and `import_batch_filo_names_a_device`
 *      (`0300:104`) is the constraint that guarantees there is one to stamp.
 *   3. **`punched_at` is MINUTE-RESOLUTION.** The sheet writes `HH:MM`, so two same-minute rows
 *      for one badge collapse under the natural key. That is why `synthesised` is returned
 *      BESIDE `inserted`: a spec asserts what actually landed rather than assuming 214, and the
 *      gap between the two numbers is a fact about the sheet rather than a fixture failure.
 *
 * `foreign_evidence` carries the client's own department string and its code, verbatim
 * (`spec.md` §2.3). It is EVIDENCE, never a verdict — INV-8, and the reason v1.0's terminal
 * `foreign` state left a Tajwal employee off payroll in silence.
 *
 * **THE SHEET'S NAME IS DELIBERATELY NOT COPIED INTO IT.** `first_name`/`last_name` are the
 * client's real employees ('Hossam Ebraheem Hamad Elzoghby', …), and `spec.md:457` and PD-162
 * are explicit that customer identity data does not enter a fixture. Nothing needs it either:
 * `punch_event.foreign_evidence`'s own DDL comment (`0300:220-224`) names the DEPARTMENT
 * string as what a `foreign_candidate` carries, and that is what `c9` asserts on. A case that
 * genuinely wants a name in the evidence invents one and writes it through
 * `seedPunchEventsFixture`, which takes `foreignEvidence` raw.
 *
 * `data_source` is `'filo'` on every event, per §2.3.
 *
 * `entry_date_provisional` is left NULL for the same reason as the BioTime adapter, and here it
 * matters more: a night repair's entry day is D−1 and the sheet's `date` is D. Writing the
 * sheet's date would pre-decide the exact fact `c4` and `filo-verification-unit` exist to check.
 */
export async function seedFiloPunchesFixture(
  rows: readonly FiloRow[],
  options: SeedFiloPunchesOptions = {},
): Promise<SeedFiloPunchesResult> {
  const deviceSerial = options.deviceSerial ?? CORPUS_DEVICE_SERIALS.attarat
  const device = await ensureDeviceFixture(deviceSerial, {
    siteId: options.siteId,
    connection: deviceSerial === CORPUS_DEVICE_SERIALS.attarat ? 'client_device' : undefined,
  })

  const ownsBatch = options.importBatchId === undefined
  const importBatchId =
    options.importBatchId ??
    (
      await seedImportBatchFixture({
        sourceKind: 'filo_xls',
        deviceId: device.id,
        siteId: options.siteId ?? null,
        rowCount: rows.length,
      })
    ).id

  const events: SeedPunchEventRow[] = []
  for (const row of rows) {
    // The department string and its code, and NOT `row.first_name`/`row.last_name`: those
    // are customer identity data and stop at the corpus (see the doc comment).
    const evidence = {
      department_code: row.dept_code,
      department: row.dept,
    }
    const base = {
      deviceSerial,
      rawBadge: row.badge,
      sourceRowNo: row.row,
      dataSource: 'filo',
      foreignEvidence: evidence,
    }
    if (row.side === 'in' || row.side === 'both') {
      events.push({
        ...base,
        punchedAt: ammanInstant(row.date, filoClock(row, 'in')),
        punchState: 'check_in',
      })
    }
    if (row.side === 'out' || row.side === 'both') {
      events.push({
        ...base,
        punchedAt: ammanInstant(row.date, filoClock(row, 'out')),
        punchState: 'check_out',
      })
    }
  }

  const written = await seedPunchEventsFixture(importBatchId, events, {
    deviceSiteId: options.siteId,
  })

  if (ownsBatch) {
    await ownerPool().query(
      'UPDATE import_batch SET row_count = $2, inserted_count = $3 WHERE id = $1',
      [importBatchId, rows.length, written.inserted],
    )
  }

  return { importBatchId, synthesised: events.length, ...written }
}

/**
 * The clock on the side a `FiloRow` says it carries.
 *
 * `side` and the two clock columns are two statements about one row, and the sheet is a
 * spreadsheet: `{side: 'in', in: ''}` is expressible. Left alone it reaches `ammanInstant()`
 * as `2026-08-14T:00+03:00` and arrives as a `22007 invalid_datetime_format` from inside a
 * bulk INSERT of 214 rows, naming none of them.
 */
function filoClock(row: FiloRow, side: 'in' | 'out'): string {
  const clock = side === 'in' ? row.in : row.out
  if (clock === '') {
    throw new Error(
      `seedFiloPunchesFixture: row ${row.row} (badge ${row.badge}, ${row.date}) says ` +
        `side='${row.side}' but its '${side}' clock is empty — the two disagree, and one of ` +
        'them is wrong before any importer sees it.',
    )
  }
  return clock
}

// ---------------------------------------------------------- §A.2.8 the corpus's identities

export type CorpusIdentityFixture = {
  personId: string
  /** `null` when `withContract: false` — a badge can exist before anybody is employed. */
  contractId: string | null
  identifierId: string
}

/** Everything the two shapes below share; the `kind` and its `scope` are what differ. */
export type SeedCorpusIdentitiesBase = {
  /** The raw badges, exactly as the file writes them: `'12'`, `'TB121'`. */
  values: readonly string[]
  /** Where the CONTRACTS sit. Usually the same site as a site scope; not required to be. */
  siteId: string
  validFrom?: string
  validTo?: string | null
  /** Default true. False leaves the person contract-less — an unresolvable badge's owner. */
  withContract?: boolean
  /** Passed to the contract. Omitted leaves the contract at the site with no department. */
  departmentId?: string
}

/**
 * **PD-133 IS IN THE TYPE AND NOT ONLY IN THE PROSE**: `biotime_id` takes a SITE scope,
 * `client_badge` takes a DEVICE one, and a discriminated union is what makes the other two
 * pairings unspellable rather than merely discouraged. `{kind: 'biotime_id', scope:
 * {deviceSerial}}` is the exact mistake PD-133 exists to prevent — it quarantines the 156
 * punches of `BRMC220860113` as `unknown_badge` and puts `pairing-rate.spec.ts` out of reach
 * of its ≥ 99 % gate for a reason that has nothing to do with pairing — and while `kind` and
 * `scope` were two independent fields it compiled.
 *
 * The scope is also EXPLICIT and never defaulted, for the reason the doc comment below gives
 * at length: an omitted scope is not a neutral scope, it is `'JPM-DEV-02'`.
 *
 * A SPEC WITH A GENUINE REASON TO INVERT IT — one proving the quarantine itself, or a badge
 * deliberately scoped to the wrong device — can still do so, one badge at a time, through
 * `seedIdentifierFixture` (`p1:941`), which takes `scopeDeviceSerial` and `scopeSiteId` raw
 * and is under no such rule. This helper is the BULK path for the corpus's own population,
 * and the bulk path is where the mistake costs 37 badges rather than one.
 */
export type SeedCorpusIdentitiesOptions =
  | (SeedCorpusIdentitiesBase & {
      kind: 'biotime_id'
      /** PD-133: BioTime numbering is per-installation, and an installation is a SITE. */
      scope: { siteId: string }
    })
  | (SeedCorpusIdentitiesBase & {
      kind: 'client_badge'
      /** PD-133: a FILO badge is the client's own, and belongs to the client's own device. */
      scope: { deviceSerial: string }
    })

/**
 * One person, one contract and one identifier chain per raw badge — the population the corpus
 * punches resolve against.
 *
 * BUILT ON THE THREE LANDED PHASE-1 BUILDERS — `seedPersonFixture` (`p1:716`),
 * `seedContractFixture` (`p1:831`) and `seedIdentifierFixture` (`p1:941`) — and never on new
 * SQL. A second copy of the person INSERT is a second place for `person.status = 'draft'` to
 * stop meaning «cannot hold a contract» (the 0106 trigger).
 *
 * **THE NAMES ARE FICTIONAL AND THAT IS NOT NEGOTIABLE.** The corpus's real names are customer
 * data; `spec.md:457` says the fixtures invent their own, and `CONVENTIONS §7` is why the
 * workbooks themselves are on their way out of the tree. Every person here is «موظف نظام
 * البصمة <badge>», keyed by the badge so a failing assertion names something a person can grep
 * for in one file.
 *
 * **THE TRAP THIS CLOSES, and it is worth 156 punches.** `seedIdentifierFixture` DEFAULTS
 * `scopeDeviceSerial` to `SIGHTING_DEVICE_SERIAL` — `'JPM-DEV-02'`, `p1:151` — when the option
 * is `undefined`, and accepts only an EXPLICIT `null` to mean site scope. A caller that simply
 * omits the field therefore scopes 37 BioTime badges to a JPMC device, every punch quarantines
 * as `unknown_badge`, and `pairing-rate.spec.ts` cannot reach its ≥ 99 % gate for a reason that
 * has nothing to do with pairing. The `scope` discriminator above makes omission impossible;
 * this helper always passes BOTH scope columns explicitly, one of them `null`.
 *
 * **PD-133 RULES THE SCOPES: `biotime_id` is SITE-scoped, `client_badge` is DEVICE-scoped.**
 * BioTime numbering is per-installation, and both Phosphate readers are one installation at one
 * site — device scope would quarantine the 156 punches on `BRMC220860113`, 10 % of the month.
 * A FILO badge is the client's own and belongs to the client's own device. `resolve.ts:99`
 * already filters `AND (pi.scope_device_serial = $3 OR pi.scope_site_id = $4)`, so the landed
 * resolver is scope-agnostic and the ruling costs no code — only this comment and the caller's
 * one line. **The ruling is ENFORCED by `SeedCorpusIdentitiesOptions` above**, which is a
 * discriminated union on `kind`: the wrong pairing does not compile, and a spec that needs the
 * inversion on purpose goes through `seedIdentifierFixture` instead.
 *
 * IDENTITY COLUMNS ARE DERIVED FROM THE `kind:value` TAG, not from p1's `n` counter.
 * `person.master_job_number` is globally UNIQUE (`0103:34`) and `person_national_id_live`
 * (`0103:64-66`) is unique among live persons, so 37 people built from one default `n` would
 * collide on both. Both are prefixed out of phase 1's witnesses' space (`90000+n` job numbers,
 * `99…` national ids) and out of the corpus's (82xxx, `999…`).
 *
 * **THE TAG, AND NOT THE BADGE ALONE — that distinction is `inv-18`.** The two columns were
 * written `FX-<value>` and `FXN-<value>` while every other id in the same loop was keyed on
 * `<kind>:<value>`, so badge `'8'` seeded as a `biotime_id` and then as a `client_badge` — two
 * different people, which is the whole subject of `inv-18` — raised a `23505` on the second
 * call, inside the fixture. They are `FX-<kind>:<value>` and `FXN-<kind>:<value>` now, keyed
 * exactly like the person, the contract and the identifier beside them.
 *
 * CONSTRAINTS THIS HELPER OWNS: `person_identifier_one_live_owner` (`0103:118-126`, an EXCLUDE
 * over `(kind, value, both scopes, validity range)`) — one badge, one live owner, per scope, so
 * two calls with the same kind, value and scope over overlapping dates is a `23P01` and the
 * caller's error to fix, not something to be silently deduplicated here.
 *
 * PRE-CONDITION, THE DEVICE HALF: a `deviceSerial` scope creates its `device` row
 * automatically — through `seedIdentifierFixture`, which already calls `ensureDeviceFixture`
 * itself (`p1:953-963`), so this helper deliberately does NOT call it a second time.
 *
 * PRE-CONDITION, THE SITE HALF, AND IT IS THE ONE MOST CALLERS ARE ON: a `siteId` scope creates
 * NOTHING. `person_identifier.scope_site_id` REFERENCES `site(id)` (`0103:107`) and nothing on
 * this path inserts a site, so the row must already exist — and PD-133 makes site scope the
 * PRIMARY path, the one all 37 BioTime badges take. `options.siteId`, where the contracts sit,
 * is under the same rule (`employment_contract.site_id`). Pass a site something else already
 * wrote: `seedOrgFixture()`'s, or the one `ensureCorpusDevicesFixture({siteId})` was given. A
 * site that does not exist is a `23503` on the identifier or on the contract, one layer under
 * the badge the case was actually about.
 *
 * **IT SEEDS A WHOLE PHASE-1 ORG AS A SIDE EFFECT, and a caller counting rows must know.**
 * With `withContract` true — the default — it calls `seedLookupsFixture()` with NO arguments,
 * and that helper's `commercialContractId` falls through to `(await seedOrgFixture())`
 * (`p1:490`): a client, a commercial contract, a SITE, two departments and a work package
 * appear under phase 1's own fixed ids, none of which this call asked for. The behaviour is
 * deliberate and stays — `employment_contract` needs a commercial contract and a job title
 * behind it, and a contract-less population cannot be resolved against — but it is visible to
 * any assertion that counts `client`, `site` or `department` rows, or that says «the site».
 * `withContract: false` writes none of it, and no contract either.
 *
 * NOT IDEMPOTENT, deliberately. Every row it writes is keyed on `kind:value`, so a second call
 * for a badge already seeded in the same test is a `23505` on `person`'s primary key — and if
 * it were not, `person_identifier_one_live_owner` would refuse the badge one line later. Seed
 * each badge once; two disjoint calls (the 37 BioTime ids, then the FILO badges) never collide,
 * because the kind is part of every key.
 */
export async function seedCorpusIdentitiesFixture(
  options: SeedCorpusIdentitiesOptions,
): Promise<Map<string, CorpusIdentityFixture>> {
  const withContract = options.withContract ?? true
  const scopeDeviceSerial = 'deviceSerial' in options.scope ? options.scope.deviceSerial : null
  const scopeSiteId = 'siteId' in options.scope ? options.scope.siteId : null

  // One catalogue for the whole call. `seedLookupsFixture` is idempotent and its ids do not
  // vary with `n` (reference data, one catalogue per database), but letting each
  // `seedContractFixture` seed its own would run the same nine INSERTs 37 times.
  const catalogue = withContract ? await seedLookupsFixture() : undefined

  const out = new Map<string, CorpusIdentityFixture>()
  for (const value of options.values) {
    const tag = `${options.kind}:${value}`
    const personId = p3FixtureId('PRSNC', tag)

    const person = await seedPersonFixture({
      id: personId,
      nameAr: `موظف نظام البصمة ${value}`,
      nameEn: `Fixture Employee ${value}`,
      // On the TAG, like everything else in this loop: badge '8' as a `biotime_id` and
      // badge '8' as a `client_badge` are two people, and `person.master_job_number` is
      // TEXT UNIQUE (`0103:34`) while `person_national_id_live` is a unique index.
      masterJobNumber: `FX-${tag}`,
      nationalId: `FXN-${tag}`,
    })

    const contract = withContract
      ? await seedContractFixture({
          id: p3FixtureId('EMPCC', tag),
          personId: person.id,
          siteId: options.siteId,
          departmentId: options.departmentId ?? null,
          jobTitleId: catalogue?.jobTitleIds[0],
          gradeId: null,
        })
      : null

    const identifier = await seedIdentifierFixture({
      id: p3FixtureId('CHANC', tag),
      personId: person.id,
      kind: options.kind,
      value,
      scopeDeviceSerial,
      scopeSiteId,
      validFrom: options.validFrom,
      validTo: options.validTo ?? null,
    })

    out.set(value, {
      personId: person.id,
      contractId: contract?.id ?? null,
      identifierId: identifier.id,
    })
  }
  return out
}

// ------------------------------------------------------------------------ §A.2.9 punch_pair

export type SeedPunchPairOptions = {
  /**
   * PD-673 R5: the user who accepted a `supervisor_typed` / `roster_suggestion_accepted`
   * segment. Omit it and the helper resolves an active staff account, because the
   * `punch_pair_acceptance_is_recorded` trigger refuses a human origin nobody vouched for
   * once the cut-over date is set.
   */
  acceptedBy?: string | null
  /** With `inEventPunchedAt`, or neither: the FK is composite and the CHECK is on the pair. */
  inEventId?: string | null
  inEventPunchedAt?: string | null
  outEventId?: string | null
  outEventPunchedAt?: string | null
  /** Denormalised, and NOT NULL. The pair is the fact, even with no events behind it. */
  inAt: string
  /**
   * NOT NULL since WS-B (PD-673 R1): a half interval is evidence waiting for a supervisor,
   * not a segment, so an open `punch_pair` is no longer representable. The argument stays
   * ALLOWED so a caller that wants one fails on the CONSTRAINT — which is the assertion —
   * rather than on an `undefined` reaching the driver.
   */
  outAt?: string | null
  /**
   * PD-673 R1. Defaults to `segmentOrigin(pairingMethod, null)` — the production mapping in
   * `api/src/operations/attendance/segments/origin.ts`, so a fixture cannot invent a fifth
   * meaning for the column. Override only to plant a row whose origin an assertion reads
   * back, such as an accepted-suggestion segment.
   */
  origin?: SegmentOrigin
  /** BR-5: the day the shift STARTED, in Asia/Amman, across midnight and across month end. */
  entryDate: string
  personId?: string | null
  employmentContractId?: string | null
  /** Default `state_machine`. `manual` and `manual_pair` are two different acts — PD-135. */
  pairingMethod?: PairingMethod
  confidence?: PairConfidence
  importBatchId?: string | null
  reasonCodeId?: string | null
  note?: string | null
  /** Optional caller-owned transaction — see the note at the INSERT below. */
  tx?: { query: <T>(sql: string, values?: unknown[]) => Promise<{ rows: T[] }> }
}

/**
 * One `punch_pair` row — station B's output, and the row six constraints stand between a
 * hand-written INSERT and.
 *
 * CONSTRAINTS THIS HELPER OWNS:
 *
 *   - `punch_pair_in_event_complete` / `punch_pair_out_event_complete` (`0300:350-353`) — the id
 *     and the instant travel together or neither does, because the FK into a partitioned table
 *     carries the partition key (PD-106). A survey lane's signature omitted the two
 *     `*_punched_at` columns entirely, which makes every machine pair unwritable. Passing one
 *     half is refused here, by name.
 *   - `punch_pair_duration_is_exact` (`0300:343-349`) — the helper **COMPUTES**
 *     `duration_seconds` and never accepts one. The CHECK admits only
 *     `EXTRACT(EPOCH FROM (out_at - in_at))::int`, so it is computed in the same SQL expression
 *     the CHECK uses rather than in JavaScript, where a millisecond subtraction and an integer
 *     cast are two chances to be one second out. FR-ATT-14: nothing at station B rounds.
 *   - `punch_pair_order` (`0300:340`) — `out_at > in_at`, STRICTLY. A zero-length pair is c2's
 *     noise shape and it is expressed with two different instants, not with one.
 *   - `punch_pair_manual_has_no_events` (`0300:354-355`) — it binds `pairing_method = 'manual'`
 *     ONLY, and NOT `'manual_pair'` (PD-135). `manual` is PD-12's from-to ENTRY, typed by a
 *     supervisor with no punches behind it; `manual_pair` is `POST /punches/pair`, a supervisor
 *     joining two REAL events, and demanding NULL ids of it would make the endpoint
 *     unsatisfiable. Both values exist in `PAIRING_METHODS` (eight of them); only one is
 *     constrained.
 *   - `punch_pair_one_per_in_event` / `punch_pair_one_per_out_event` (`0300:362-365`) — two
 *     pairs claiming one check-out is how a day gets counted twice. Pre-checked here so the
 *     answer is «event X is already in pair Y» instead of a bare `23505`.
 *
 * NOT ACCEPTED: `crosses_midnight`, which is GENERATED (`0300:315-321`) from the two instants
 * AT TIME ZONE 'Asia/Amman' — writing it is refused by the database, and it is returned instead.
 *
 * Also worth knowing, and NOT pre-checked because a caller who trips it is describing a real
 * double-submit: `punch_pair_one_manual_per_person_start` (`0300:369-371`) is a partial UNIQUE
 * on `(person_id, entry_date, in_at)` for pairs with no in-event — posting the same 18:00 → 06:00
 * twice doubled a man's day, and `Idempotency-Key` stops a replay, not a second deliberate
 * submit.
 *
 * The whole `PunchPairRow` comes back, read out of the database by the INSERT's own
 * `RETURNING` rather than echoed from the arguments, so `duration_seconds` and
 * `crosses_midnight` are the values the database computed — and so a caller can never be
 * handed another call's row: the id is derived from EVERY field a caller can set (see the
 * comment on it below), and the INSERT carries no `ON CONFLICT`, so a genuine collision is a
 * `23505` naming the pair rather than a silent substitution.
 */
export async function seedPunchPairFixture(options: SeedPunchPairOptions): Promise<PunchPairRow> {
  const inEventId = options.inEventId ?? null
  const inEventPunchedAt = options.inEventPunchedAt ?? null
  const outEventId = options.outEventId ?? null
  const outEventPunchedAt = options.outEventPunchedAt ?? null
  const outAt = options.outAt ?? null
  const pairingMethod = options.pairingMethod ?? 'state_machine'
  // Hoisted for the same reason `pairingMethod` is: the derived primary key below now
  // DEPENDS on this default, so two copies of the expression are two places for it to
  // drift — and a digest that stops matching the row it names collides silently under
  // `ON CONFLICT (id) DO NOTHING`.
  const confidence = options.confidence ?? 'machine'
  // PD-673 R1 / WS-B: `origin` is NOT NULL and every writer sets it, so the fixture sets it
  // from the SAME mapping the product uses rather than from a second list. A fixture with
  // its own origin table is how a test ends up asserting a value no writer can produce.
  const origin = options.origin ?? segmentOrigin(pairingMethod, null)

  // PD-673 R5, live since the WS-F cut-over: `punch_pair_acceptance_is_recorded` refuses a
  // `supervisor_typed` / `roster_suggestion_accepted` segment that names no accepting user.
  // While `segments_required_from` was NULL the trigger was dormant, so this helper wrote
  // those origins freely and the failure only appeared when 1156 set the date.
  //
  // A HUMAN origin vouched for by nobody is not a shape the product can produce, so the
  // acceptor is resolved here — once, only for the origins that need one, and only when the
  // caller did not name it. A machine segment carries neither column, so it is unaffected.
  const needsAcceptor = origin === 'supervisor_typed' || origin === 'roster_suggestion_accepted'
  let acceptedBy: string | null = null
  if (needsAcceptor && options.acceptedBy === undefined) {
    const { rows: acceptors } = await ownerPool().query<{ id: string }>(
      `SELECT id FROM user_account WHERE realm = 'staff' AND status = 'active' ORDER BY created_at LIMIT 1`,
    )
    acceptedBy = acceptors[0]?.id ?? null
    if (acceptedBy === null) {
      throw new Error(
        'seedPunchPairFixture: a supervisor_typed / roster_suggestion_accepted segment must name ' +
          'an accepting user (PD-673 R5, enforced by punch_pair_acceptance_is_recorded), and no ' +
          'active staff account exists. Seed one with seedUserFixture, or pass `acceptedBy`.',
      )
    }
  } else if (needsAcceptor) {
    acceptedBy = options.acceptedBy ?? null
  }

  if ((inEventId === null) !== (inEventPunchedAt === null)) {
    throw new Error(
      'seedPunchPairFixture: inEventId and inEventPunchedAt travel together or not at all ' +
        '(punch_pair_in_event_complete, 0300:350-351) — the foreign key into a partitioned ' +
        'table carries its partition key (PD-106). `seedPunchEventsFixture` returns both.',
    )
  }
  if ((outEventId === null) !== (outEventPunchedAt === null)) {
    throw new Error(
      'seedPunchPairFixture: outEventId and outEventPunchedAt travel together or not at all ' +
        '(punch_pair_out_event_complete, 0300:352-353).',
    )
  }
  if (pairingMethod === 'manual' && (inEventId !== null || outEventId !== null)) {
    throw new Error(
      "seedPunchPairFixture: pairing_method 'manual' is PD-12's from-to ENTRY and may carry no " +
        'event ids (punch_pair_manual_has_no_events, 0300:354-355). A supervisor joining two ' +
        "REAL events is 'manual_pair', which the CHECK does not bind (PD-135).",
    )
  }
  if (outAt !== null && !(Date.parse(outAt) > Date.parse(options.inAt))) {
    throw new Error(
      `seedPunchPairFixture: outAt (${outAt}) must be strictly after inAt (${options.inAt}) ` +
        '(punch_pair_order, 0300:340).',
    )
  }

  if (inEventId !== null || outEventId !== null) {
    const { rows: claimed } = await ownerPool().query<{ id: string; which: string }>(
      `SELECT id, CASE WHEN in_event_id = $1 THEN 'in_event_id' ELSE 'out_event_id' END AS which
         FROM punch_pair
        WHERE ($1::text IS NOT NULL AND in_event_id = $1)
           OR ($2::text IS NOT NULL AND out_event_id = $2)
        LIMIT 1`,
      [inEventId, outEventId],
    )
    const claim = claimed[0]
    if (claim) {
      throw new Error(
        `seedPunchPairFixture: punch_pair ${claim.id} already claims that ${claim.which} ` +
          '(punch_pair_one_per_in_event / _out_event, 0300:362-365). Two pairs over one punch ' +
          'is how a day gets counted twice.',
      )
    }
  }

  // EVERY COLUMN A CALLER CAN VARY GOES IN THE DIGEST, and that is the point of deriving the
  // key at all: the same pair offered twice is the same row, and two DIFFERENT pairs are two
  // rows. Built from the six instants-and-events fields alone it was neither — `c6` («same
  // state, same outcome») and `c4` both seed pairs that agree on all six and differ only by
  // `pairing_method`, so the second landed on the first's primary key: a `23505` raised inside
  // the fixture here, and — under any `ON CONFLICT … DO NOTHING` a later hand might add — the
  // far worse failure of handing the second caller the first caller's row to assert against.
  // `confidence` is digested at its DEFAULT rather than at `undefined`, so the digested string
  // is the value actually inserted below.
  const id = p3FixtureId(
    'PPAIR',
    options.inAt,
    outAt ?? '',
    options.entryDate,
    options.personId ?? '',
    inEventId ?? '',
    outEventId ?? '',
    options.employmentContractId ?? '',
    pairingMethod,
    confidence,
    options.importBatchId ?? '',
    options.reasonCodeId ?? '',
    options.note ?? '',
  )

  // `tx` EXISTS FOR ONE REASON (PD-673 WS-C, migration 1151). The effective-segment exclusion
  // constraint is DEFERRABLE INITIALLY DEFERRED, so an overlapping pair is refused at COMMIT —
  // which means a spec that seeds an overlapping pair and supersedes it LATER, in a second
  // transaction, now fails exactly as the database would fail a writer that did the same. The
  // production writer does both in one transaction (offline-capture.ts:629-658), and this
  // option lets a spec do the same instead of weakening the constraint to accommodate it.
  const { rows } = await (options.tx ?? ownerPool()).query<PunchPairRow>(
    // `duration_seconds` is the CHECK's own expression, evaluated by the same database that
    // will then check it; `crosses_midnight` is GENERATED and therefore absent from the list.
    `INSERT INTO punch_pair
       (id, in_event_id, in_event_punched_at, out_event_id, out_event_punched_at,
        in_at, out_at, entry_date, duration_seconds, pairing_method, origin, confidence,
        person_id, employment_contract_id, import_batch_id, reason_code_id, note, created_by,
        accepted_by, accepted_at)
     VALUES ($1, $2, $3::timestamptz, $4, $5::timestamptz, $6::timestamptz, $7::timestamptz,
             $8::date,
             CASE WHEN $7::timestamptz IS NULL THEN NULL
                  ELSE EXTRACT(EPOCH FROM ($7::timestamptz - $6::timestamptz))::int END,
             $9, $17, $10, $11, $12, $13, $14, $15, $16,
             $18, CASE WHEN $18::text IS NULL THEN NULL ELSE now() END)
     RETURNING id, legal_entity_id,
               in_event_id, in_event_punched_at::text AS in_event_punched_at,
               out_event_id, out_event_punched_at::text AS out_event_punched_at,
               in_at::text AS in_at, out_at::text AS out_at, entry_date::text AS entry_date,
               duration_seconds, crosses_midnight, pairing_method, origin, confidence,
               person_id, employment_contract_id, import_batch_id, review_item_id,
               reason_code_id, note, created_by, created_at::text AS created_at`,
    [
      id,
      inEventId,
      inEventPunchedAt,
      outEventId,
      outEventPunchedAt,
      options.inAt,
      outAt,
      options.entryDate,
      pairingMethod,
      confidence,
      options.personId ?? null,
      options.employmentContractId ?? null,
      options.importBatchId ?? null,
      options.reasonCodeId ?? null,
      options.note ?? null,
      FIXTURE_ACTOR,
      origin,
      acceptedBy,
    ],
  )

  const pair = rows[0]
  if (!pair) throw new Error(`seedPunchPairFixture: no punch_pair row came back for id ${id}`)
  return pair
}

// ------------------------------------------------------------------ §A.2.19 cleaning_action

export type SeedCleaningActionOptions = {
  importBatchId: string
  /** One of the EIGHT (`enums.ts:91-101`, `0300:263-269`). See the hard limit below. */
  rule: CleaningRule
  /** One of the SIX (`enums.ts:103-111`, `0300:270-272`). */
  action: CleaningActionKind
  /** Default 1, and NOT optional in the assertion — see the doc comment. */
  runNo?: number
  punchEventIds?: readonly string[]
  /**
   * There is no `punch_pair_id` COLUMN (`0300:245-266`); the pair travels inside `detail` as
   * `punch_pair_id`, which is where a reader will look for it.
   */
  punchPairId?: string | null
  detail?: Record<string, unknown>
  /** The parameter VALUE the engine used — «3 minutes», not the rule id (`0300:272-275`). */
  parameterValue?: string | null
  /** `rule_id` REFERENCES `rule(id)` (`0300:276`). PRE-CONDITION: the rule must exist. */
  ruleId?: string | null
}

/**
 * One row of THE cleaning report. Not a summary written beside the work: one row per thing the
 * engine did, naming the rule, the parameter value it used and the punches it touched.
 *
 * **`run_no` EXISTS BECAUSE OF `no-silent-cleaning.spec.ts`, so it is not optional in the
 * assertion.** `0300:255-261`'s own DDL comment: `POST /imports/{id}/rerun` re-runs resolve,
 * clean and pair over the same punches, and without this column both passes' rows sit in one
 * batch indistinguishable — the itemised report doubles and «one action per moved punch» sees
 * two. An `EXISTS` predicate that ignores `run_no` therefore stays green forever, which is the
 * exact defect the file was written to catch.
 *
 * **THE HARD LIMIT, and it is a scope limit rather than a fixture limit: there is no rule value
 * and no action value that can represent a REJECTED or SKIPPED row.** The eight rules are
 * `same_state_duplicate`, `noise_pair`, `orphan`, `over_20h_span`, `roster_aware_pair`,
 * `punch_state_breach`, `filo_night_repair`, `manual_pair`; the six actions are `collapsed`,
 * `discarded`, `queued`, `flagged`, `paired`, `monitored`. Both are closed CHECK lists, and an
 * INSERT outside them is a `23514`. A survey lane listed «cleaning_action (to justify any
 * excluded row)» among `l2`'s needs; that row cannot be written, and the reason is the design:
 * a punch is NEVER deleted by cleaning (`0300:180-183`) — its state moves and this table says
 * why — so «excluded» has no vocabulary here. A rejected FILE row is a batch `warning`
 * (`ImportWarning`) or a `quarantined_count`, not a cleaning action. Both vocabularies are
 * re-checked at runtime below, so an `as never` caller gets a named error rather than a 23514.
 *
 * CONSTRAINTS THIS HELPER OWNS: `cleaning_action_run_no_check` (`0300:261`, `run_no >= 1`); the
 * two closed CHECK lists above; `import_batch_id` NOT NULL REFERENCES `import_batch(id)`
 * (`0300:253`); `punch_event_ids TEXT[] NOT NULL DEFAULT '{}'` (`0300:277`), which has no
 * foreign key — it is an array, and nothing stops it naming a punch that does not exist.
 */
export async function seedCleaningActionFixture(
  options: SeedCleaningActionOptions,
): Promise<{ id: string; runNo: number }> {
  const runNo = options.runNo ?? 1
  if (!Number.isInteger(runNo) || runNo < 1) {
    throw new Error(
      `seedCleaningActionFixture: runNo must be an integer >= 1 (0300:261), got ${String(runNo)}`,
    )
  }
  if (!(CLEANING_RULES as readonly string[]).includes(options.rule)) {
    throw new Error(
      `seedCleaningActionFixture: '${options.rule}' is not one of the eight cleaning rules ` +
        `(0300:263-269): ${CLEANING_RULES.join(', ')}. No value here means «rejected row».`,
    )
  }
  if (!(CLEANING_ACTIONS as readonly string[]).includes(options.action)) {
    throw new Error(
      `seedCleaningActionFixture: '${options.action}' is not one of the six cleaning actions ` +
        `(0300:270-272): ${CLEANING_ACTIONS.join(', ')}. No value here means «skipped row».`,
    )
  }

  seededCleaningActions += 1
  const id = p3FixtureId('CLNA', String(seededCleaningActions))
  const detail = {
    ...options.detail,
    ...(options.punchPairId ? { punch_pair_id: options.punchPairId } : {}),
  }

  await ownerPool().query(
    `INSERT INTO cleaning_action
       (id, import_batch_id, run_no, rule, action, parameter_value, rule_id, punch_event_ids,
        detail)
     VALUES ($1, $2, $3, $4, $5, $6, $7, $8::text[], $9::jsonb)`,
    [
      id,
      options.importBatchId,
      runNo,
      options.rule,
      options.action,
      options.parameterValue ?? null,
      options.ruleId ?? null,
      [...(options.punchEventIds ?? [])],
      JSON.stringify(detail),
    ],
  )

  return { id, runNo }
}

// ----------------------------------------------------------- R-12 / PD-142 the CSV builder

/**
 * The ten columns of the BioTime export, verbatim from `extract.py:67-68`'s `TX_COLS` — and,
 * per `spec.md:226`, the column contract of a `csv_upload` too: «the manual-upload column
 * contract is the BioTime one».
 */
export const CSV_UPLOAD_HEADER = [
  'Date',
  'Time',
  'Punch State',
  'Mask',
  'Temperature',
  'Work Code',
  'Work Code Alias',
  'Serial Number',
  'Device Name',
  'Data Sources',
] as const

export type BuildCsvUploadOptions = {
  /** Default `CSV_UPLOAD_HEADER`. Anything else is a LYING header — the values do not move. */
  header?: readonly string[]
  /** Written as row 2, in BioTime's own `From <date> To <date>` shape. Omitted → no row 2. */
  declaredWindow?: { start: string; end: string }
  corrupt?: 'nbsp' | 'broken_date' | 'name_in_code_column' | 'bare_duration_column'
  /** Blank spacer lines, distributed between the employee blocks. */
  extraPhysicalRows?: number
}

export type CsvUploadFixture = {
  buffer: Buffer
  filename: string
  /** Every LINE in the file: title + window + per block (header + column header) + rows + blanks. */
  physicalRowCount: number
}

/** A non-breaking space (U+00A0) — the L8 corruption the parser must tolerate, not drop on. */
const NBSP = ' '

/**
 * A `csv_upload` file, as bytes. **PURE: it opens no database and reads no clock**, so two
 * calls with the same arguments produce two BYTE-IDENTICAL buffers — which is exactly what
 * `import-biotime-idempotent` needs, since `checksum = sha256(file)` and `0300:110-112`'s
 * partial UNIQUE is the whole of §5.3.7's idempotency.
 *
 * **WHY A CSV AT ALL (PD-142).** No `exceljs`, no `xlsx` and no BIFF reader exists in any of
 * the five `package.json` files; CONVENTIONS §2 puts ExcelJS in phase 8 and `tasks.md:34`
 * leaves the `.xls` reader to P3-T06's brief. A survey lane proposed
 * `buildImportFileFixture(kind: 'biotime_export' | 'filo_xls' | 'csv_upload')` returning a
 * Buffer; two of those three kinds are unbuildable today and every spec on them would be red
 * at the FIXTURE. `spec.md:226` gives `csv_upload` BioTime's column contract, so one text
 * builder carries the whole L family: a lying header (l1), extra physical rows (l2), a row-2
 * declared window (l5), NBSP and broken-date corruption (l8) and an undeclared numeric column
 * (l9) — with no dependency added.
 *
 * THE LAYOUT IS THE BIOTIME ONE (`spec.md:219-222`, `extract.py`):
 *
 *     Transaction                                   ← row 1, the title
 *     From 2026-07-01 To 2026-08-01                 ← row 2, the DECLARED window (optional)
 *     Employee: <name>[<id>] Position: [<pos>] Department: <dept>[<code>]   ← per block
 *     Date,Time,Punch State,…                       ← per block, the column header
 *     2026-07-01,05:57,Check In,…                   ← the punches of that block
 *     (blank)                                       ← spacer lines
 *
 * Rows are grouped into blocks by `biotime_id` in first-appearance order, and the BADGE LIVES
 * IN THE SECTION HEADER, not in a column — which is the whole reason `TX_COLS` has ten entries
 * and none of them is an employee id. Within a block, rows keep the order they were given; the
 * real export writes them descending by date and the importer sorts, so neither order is a fact
 * a spec may assert on.
 *
 * **THE ARITHMETIC CLOSES ON THE CORPUS.** `physicalRowCount` is
 * `1 title + (window ? 1 : 0) + 2 × blocks + rows.length + extraPhysicalRows`, so the whole July
 * corpus — 1,560 punches over 37 blocks, with a declared window and 72 blank rows — gives
 * `1 + 1 + 74 + 1560 + 72 = 1708`, which is `TRANSACTION_JULY.expected.rows` exactly (PD-130).
 * That is `l2`'s golden number, and it is the number `gate.md:31` asks a batch summary for.
 * **Do not confuse the gap with the unpaired count**: `1708 − 1560 = 148` and 148 is ALSO
 * `expected.unpaired_naive`. Two unrelated facts, one integer; an author who lands on
 * `rows_rejected === 148` has found a number that looks corroborated and is not.
 *
 * THE FOUR CORRUPTIONS, each applied deterministically:
 *   - `nbsp` — a NBSP is prepended to the FIRST data row's `Time` cell. It goes in a data row
 *     rather than in a section header because `ImportWarning.source_row_no` has to name a line
 *     an operator can open the file and look at (`punch.ts:277-283`).
 *   - `broken_date` — the FIRST data row's `Date` is re-written `DD/MM/YYYY` from its own
 *     parts. Nothing is invented: it is the same day, in the notation §2.2 calls a «text date»
 *     and requires the parser to recover rather than drop.
 *   - `name_in_code_column` — the block's employee NAME is written into the FIRST data row's
 *     `Work Code` cell.
 *   - `bare_duration_column` — EVERY data row gains an eleventh field that the ten-column
 *     header does not declare, carrying `6.3`. It is a column-shaped defect, so it is on every
 *     row. **`6.3` is the DURATION `6:30` in hour-notation** — both
 *     `verification-scripts/07/amco-housekeeping/تحقق برمجي.md:59-69` and the audited
 *     `AMCO Housekeeping 7-2026.py:85,89` say so, and `gate.md:24`'s reading of it as the TIME
 *     15:30 is the misreading PD-142 corrects.
 *
 * The names in the section headers are FABRICATED — `Fixture Employee <badge>` — for the same
 * reason §A.2.8's are: the corpus's real names are customer data and never enter a fixture.
 *
 * Line ending is `\n` and there is no trailing blank line; a spacer row is a real, countable
 * empty line between blocks, because that is what `physicalRowCount` is claiming.
 */
export function buildCsvUploadFixture(
  rows: readonly Partial<BioTimePunch>[],
  options: BuildCsvUploadOptions = {},
): CsvUploadFixture {
  const header = options.header ?? CSV_UPLOAD_HEADER
  const extras = Math.max(0, options.extraPhysicalRows ?? 0)

  // Blocks in first-appearance order, each keyed by the badge that will sit in its header.
  const blocks = new Map<string, Array<{ row: Partial<BioTimePunch>; index: number }>>()
  for (const [index, row] of rows.entries()) {
    const badge = row.biotime_id ?? CSV_DEFAULTS.biotime_id
    const block = blocks.get(badge)
    if (block) block.push({ row, index })
    else blocks.set(badge, [{ row, index }])
  }

  const lines: string[] = ['Transaction']
  if (options.declaredWindow) {
    lines.push(`From ${options.declaredWindow.start} To ${options.declaredWindow.end}`)
  }

  const blockCount = blocks.size
  const perBlockBlanks = blockCount === 0 ? 0 : Math.floor(extras / blockCount)
  const remainder = blockCount === 0 ? 0 : extras % blockCount

  for (const [position, [badge, entries]] of [...blocks.entries()].entries()) {
    const name = `Fixture Employee ${badge}`
    lines.push(
      `Employee: ${name}[${badge}] Position: [Fixture Position] Department: Fixture Department[1]`,
    )
    lines.push(header.map(csvCell).join(','))
    for (const entry of entries) {
      lines.push(csvDataRow(entry.row, entry.index === 0, name, options.corrupt))
    }
    const blanks = perBlockBlanks + (position < remainder ? 1 : 0)
    for (let i = 0; i < blanks; i += 1) lines.push('')
  }
  if (blockCount === 0) for (let i = 0; i < extras; i += 1) lines.push('')

  return {
    buffer: Buffer.from(lines.join('\n'), 'utf8'),
    filename: 'csv-upload-fixture.csv',
    physicalRowCount: lines.length,
  }
}

/**
 * What a `Partial<BioTimePunch>` does not say.
 *
 * `date` and the two device fields come from the corpus rather than from thin air — the window
 * the July export declares, and the serial its 156-punch reader carries — so a row built with
 * `{}` is a row the rest of these fixtures can still resolve. `mask`, `temperature` and
 * `data_source` are the literal strings the corpus writes in all 1,560 of its rows.
 */
const CSV_DEFAULTS = {
  biotime_id: '1',
  date: TRANSACTION_JULY.window.start,
  time: '07:00',
  punch_state: 'Check In' as const,
  mask: 'N/A',
  temperature: 'N/A',
  work_code: '',
  work_code_alias: '',
  serial: CORPUS_DEVICE_SERIALS.karaj,
  data_source: 'Device',
}

/** One data line, in `TX_COLS` order whatever the header claims the columns are called. */
function csvDataRow(
  row: Partial<BioTimePunch>,
  isFirstDataRow: boolean,
  employeeName: string,
  corrupt: BuildCsvUploadOptions['corrupt'],
): string {
  const serial = row.serial ?? CSV_DEFAULTS.serial
  let date = row.date ?? CSV_DEFAULTS.date
  let time = row.time ?? CSV_DEFAULTS.time
  let workCode = row.work_code ?? CSV_DEFAULTS.work_code

  if (isFirstDataRow && corrupt === 'broken_date') {
    const [year, month, day] = date.split('-')
    if (year && month && day) date = `${day}/${month}/${year}`
  }
  if (isFirstDataRow && corrupt === 'nbsp') time = `${NBSP}${time}`
  if (isFirstDataRow && corrupt === 'name_in_code_column') workCode = employeeName

  const cells = [
    date,
    time,
    row.punch_state ?? CSV_DEFAULTS.punch_state,
    row.mask ?? CSV_DEFAULTS.mask,
    row.temperature ?? CSV_DEFAULTS.temperature,
    workCode,
    row.work_code_alias ?? CSV_DEFAULTS.work_code_alias,
    serial,
    row.device ?? TRANSACTION_JULY.devices[serial] ?? serial,
    row.data_source ?? CSV_DEFAULTS.data_source,
  ]
  // The undeclared eleventh column (l9): the header still declares ten.
  if (corrupt === 'bare_duration_column') cells.push('6.3')
  return cells.map(csvCell).join(',')
}

/**
 * RFC-4180 quoting, and ONLY where a delimiter forces it, so the common row stays
 * byte-obvious. A leading NBSP is deliberately left unquoted: quoting it would announce the
 * corruption to the parser as «a quoted field that begins with whitespace», which is not what
 * a spreadsheet export does and not what `l8` is about.
 */
function csvCell(value: string | null | undefined): string {
  const text = value ?? ''
  if (!/[",\n\r]/.test(text)) return text
  return `"${text.replaceAll('"', '""')}"`
}
