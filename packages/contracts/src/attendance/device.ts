import { z } from 'zod'
import { code, id, nameAr, periodString, reasonText } from '../common.js'
import type { DeviceHealthListTotals } from '../list-totals.js'
import { pageQuerySchema } from '../pagination.js'
import type { SecondsObject } from '../common.js'
import type { IdentifierKind } from '../identity.js'
import { badgeSource, deviceConnection, instantString } from './enums.js'
import type {
  BadgeSource,
  DeviceAlertKind,
  DeviceConnection,
  DevicePullStatus,
  ImportStatus,
  QueueKind,
  SourceFlag,
  TravelMatrixSource,
} from './enums.js'

/**
 * Devices, their pulls, their silence, the travel-time matrix and §7.7's metrics
 * (migration 0304, spec §1.3 · §2.9 · §2.16 · §7.7, screens A-15 · A-20 · T-12).
 *
 * TWO SENTENCES CARRY THIS WHOLE FILE.
 *
 * The first: **the device registry is what gives a punch its site.** A BioTime export
 * carries a serial and no site identity at all (FR-ATT-1, analysis §7.1 — 1,560 punches,
 * two serials, nothing else), so `device.serial` is the join and an unknown serial fails
 * the batch. That is why `serial` is not amendable below, and why retiring a device is a
 * status change and never a delete (INV-10): a retired device's punches must keep
 * resolving to the site they were worked at.
 *
 * The second: **a silent device is indistinguishable from a site with no attendance**
 * (PRD §7.7). A device that stopped reporting on the 3rd produces a month that reads as
 * 28 days of absence, and the first person to notice is the man being paid for 28 days.
 * Everything under «health» exists to make that difference visible, which is why
 * `DeviceSilence` is a discriminated union and not a nullable timestamp: «never
 * succeeded», «succeeded eleven hours ago», «we were never given the password»
 * (PRD §11.3) and «this device is not polled at all» are four different facts, and a
 * `silent_since: string | null` collapses the first three into one null.
 *
 * The travel matrix has its own version of the same discipline. A pair absent from the
 * matrix, or a site with no coordinates, is **NOT EVALUATED** — which is a different
 * answer from **plausible**, and `GeographicCheckOutcome` refuses to let a caller write
 * code that cannot tell them apart. v1.0 stored `site.geo` and never read it (§5.3.5);
 * v1.1's failure mode is subtler and worse — a matrix with holes in it that reports a
 * clean bill of health for the pairs it never looked at.
 *
 * Nothing in this file is money. MEASURED durations are integer seconds as `{ seconds }`
 * (CONVENTIONS §3). Two AUTHORED thresholds keep the unit a human types and the DDL
 * stores — `travel_time_matrix.minimum_minutes` and `device_alert_rule.silent_hours`,
 * both `INTEGER` columns — and both are documented where they appear. Every quantity
 * derived from them (`silent_for`, `required_minimum`, `shortfall`, `observed_drift`)
 * converts to seconds once, server-side, so no client re-derives the comparison.
 */

/* ------------------------------------------------------------------------- device */

/**
 * A polling cadence in minutes (`device.poll_minutes`, `CHECK (poll_minutes > 0)`).
 *
 * The upper bound is ours and not the DDL's. A device polled less often than the alert
 * rule's `silent_hours` is a device that is *guaranteed* to be reported silent between
 * two healthy pulls — a permanent alert nobody can clear, which is the «a queue that
 * repeats itself is a queue people learn to ignore» failure 0304 warns about in its own
 * comment. A day is the largest cadence that can still be reconciled with the loosest
 * sensible rule; the pairing of the two values is checked by the alert job, not here,
 * because the rule lives in another table.
 */
const pollMinutes = z.int().min(1).max(1440)

/** Message-or-null so the same cross-field rule can be applied by create and update. */
function credentialsMismatch(connection: DeviceConnection, hasCredentials: boolean): string | null {
  if (hasCredentials && connection !== 'pull') {
    return 'only a polled device can hold credentials — there is nothing to authenticate to on an export-file or client device'
  }
  return null
}

const deviceFields = z.strictObject({
  /**
   * THE JOIN (FR-ATT-1). `code` and not a free string: a serial is typed by a site
   * engineer off a sticker and grepped for in an import error, and a serial with an
   * Arabic character or a space in it cannot be typed on the devices they carry.
   * Uniqueness is the DDL's (`serial TEXT NOT NULL UNIQUE`) and a duplicate is a 409,
   * not a validation error — the schema cannot see the other rows.
   */
  serial: code,
  /**
   * Length-bounded, not script-bounded: the seed registry names devices in Arabic
   * («البوابة الرئيسية» sits in `location`) while BioTime's own `Device Name` column is
   * Latin, and both end up here depending on who enrolled the device.
   */
  name: nameAr,
  model: z.string().max(120).nullable().default(null),
  /**
   * The site every punch on this device inherits. Moving a device re-binds FUTURE
   * punches only — the ones already imported carry the site their `attendance_record`
   * was attributed to, and rewriting those from a device row would be a silent
   * re-attribution of paid work.
   */
  site_id: id,
  /** «كرفان السقالات» — where on the site it stands. Free text: the DDL puts no CHECK on it. */
  location: z.string().max(200).nullable().default(null),
  /**
   * FR-ATT-10, and it decides how `resolve()` reads a raw badge (§2.4): a device-issued
   * number, an HR-system id, or a number from a spreadsheet somebody uploads. Wrong here
   * means every badge on the device resolves against the wrong identifier space.
   */
  badge_source: badgeSource.default('device'),
  connection: deviceConnection.default('pull'),
  /**
   * Deliberately loose. The DDL puts no CHECK on it, a client-owned device is reached
   * through whatever the client's network offers (a LAN address today, a hostname
   * tomorrow), and a schema that rejected a hostname would make an unreachable device
   * *unregistrable* — which loses the site binding too. The pull is the real validation
   * and its failure is recorded with a reason.
   */
  ip: z.string().max(255).nullable().default(null),
  poll_minutes: pollMinutes.default(60),
  /**
   * PRD §11.3: BioTime credentials are pending. False means a scheduled pull records
   * `skipped_no_credentials` and raises an alert — it never records a successful pull of
   * zero punches, which is the same row a working device at a quiet site produces.
   * §2.16 refuses to conflate «we cannot reach it» with «we have not been given the
   * password», and this boolean is the whole of that distinction.
   */
  has_credentials: z.boolean().default(false),
  notes: z.string().max(2000).nullable().default(null),
})

/** `POST /devices` (A-15). `legal_entity_id`, `enrolled_at` and `created_by` are the server's. */
export const createDeviceSchema = deviceFields.superRefine((device, ctx) => {
  const message = credentialsMismatch(device.connection, device.has_credentials)
  if (message !== null) ctx.addIssue({ code: 'custom', message, path: ['has_credentials'] })
})
export type CreateDeviceInput = z.infer<typeof createDeviceSchema>

/**
 * `PUT /devices/{id}` — a full-body replacement, as in `org.ts`, **minus the serial**.
 *
 * The omission is the database's decision, not a policy: `punch_event.device_serial` and
 * `person_identifier.scope_device_serial` both reference `device(serial)` with no
 * `ON UPDATE CASCADE`, so a serial change on a device that has ever seen a punch is
 * refused by Postgres. Accepting the field would mean offering an edit that fails at the
 * end of the transaction for reasons the form cannot explain. A device whose serial was
 * mistyped is retired and re-enrolled.
 */
export const updateDeviceSchema = deviceFields.omit({ serial: true }).superRefine((device, ctx) => {
  const message = credentialsMismatch(device.connection, device.has_credentials)
  if (message !== null) ctx.addIssue({ code: 'custom', message, path: ['has_credentials'] })
})
export type UpdateDeviceInput = z.infer<typeof updateDeviceSchema>

/**
 * `POST /devices/{id}/retire` — the only way a device leaves the registry (INV-10; the
 * app role has no DELETE grant on `device`).
 *
 * The reason is REQUIRED, which departs from `lookups.ts`'s optional archive reason, and
 * the reason it departs is that retiring changes nothing structurally and everything
 * operationally: the serial stays live and still resolves, so punches arriving on a
 * retired device import *silently and correctly*, while T-12 stops watching it. The
 * recorded reason is the only thing that later tells somebody whether the silence after
 * that date was expected.
 */
export const retireDeviceSchema = z.strictObject({
  reason: reasonText,
  /**
   * Back-dating for a device physically removed last week. Null = now. The DDL has no
   * `CHECK (retired_at >= enrolled_at)`, so the service checks it and returns 422.
   */
  retired_at: instantString.nullable().default(null),
})
export type RetireDeviceInput = z.infer<typeof retireDeviceSchema>

export const listDevicesQuerySchema = z.strictObject({
  site: id.optional(),
  connection: deviceConnection.optional(),
  /**
   * Default false. A retired device must stay reachable — it owns punches and an
   * identifier scope — but A-15's list is what a site engineer looks at, and a registry
   * that shows every device ever enrolled is a registry he stops reading.
   */
  /** PD-294/PD-316: a URL carries only strings — `gridQuerySchema.exceptions_only`'s
   *  preprocessor (`grid.ts:100-103`), copied verbatim. */
  include_retired: z.preprocess(
    (v) => (v === undefined ? undefined : v === 'true' || v === '1' ? true : v === 'false' || v === '0' ? false : v),
    z.boolean().default(false),
  ),
  ...pageQuerySchema.shape,
})
export type ListDevicesQuery = z.infer<typeof listDevicesQuerySchema>

export type DeviceRow = {
  id: string
  legal_entity_id: string
  serial: string
  name: string
  model: string | null
  site_id: string
  /** Denormalised for A-15's list: the site is the point of the row, not a second fetch. */
  site_name_ar: string
  location: string | null
  badge_source: BadgeSource
  connection: DeviceConnection
  ip: string | null
  poll_minutes: number
  has_credentials: boolean
  /** ISO-8601 with an offset, as every instant in this package. */
  enrolled_at: string
  /** Non-null = retired. INV-10: there is no other end state and no delete. */
  retired_at: string | null
  notes: string | null
  created_by: string | null
  created_at: string
}

/**
 * `GET /devices`. INV-9: the totals are computed over the whole registry the caller's
 * data scope admits, not over the page — `without_credentials` in particular is the
 * number A-15 exists to drive down, and a page-local count of it would fall as the
 * operator paged forward.
 */
export type DeviceListResponse = {
  rows: readonly DeviceRow[]
  total_row_count: number
  totals: {
    active: number
    retired: number
    /** Polled devices with `has_credentials = false` — PRD §11.3's outstanding delivery. */
    without_credentials: number
    by_connection: Record<DeviceConnection, number>
  }
}

/* ------------------------------------------------------------------------- badges */

/**
 * `GET /devices/badges?device=&site=` — which badges are enrolled on a device, and whose.
 *
 * THE SERIAL IS THE JOIN, here as everywhere in this file. `person_identifier` scopes a
 * badge by `scope_device_serial` and NOT by a device id (`0103:106`, whose own comment
 * says why: the BioTime export carries the serial, so the serial is what the estate can
 * actually key on). `device` below is therefore the SERIAL, and `code` — the same type
 * `deviceFields.serial` uses — is what it is validated as.
 *
 * WHY A LIST ACROSS THE ESTATE RATHER THAN `GET /devices/{id}/badges`. A-15 asks three
 * questions of this data at once: which badges are on the device the operator selected
 * (`rows`), how many are on EVERY device on the page («عدد البطاقات», a column), and how
 * many exist across the estate (a KPI). A by-id route answers the first and forces a fetch
 * per row for the second — so `totals` carries the other two, and `device` narrows only
 * `rows`, exactly as `include_retired` narrows only `rows` on `GET /devices` (INV-9).
 */
export const listDeviceBadgesQuerySchema = z.strictObject({
  /** A device SERIAL. Narrows `rows` and NEVER `totals`. */
  device: code.optional(),
  /**
   * A badge VALUE, matched exactly as `person_identifier.value` holds it (the overlap check
   * in `identifier.repository.ts` compares it with `=`). Narrows `rows` and NEVER `totals`,
   * as `device` does. E-4's «ربط بطاقة بموظف قبل الاستيراد» asks «who already holds this
   * value on this serial» before it writes — and a device with more badges than one page
   * would otherwise answer that question only for the first page (PD-527).
   */
  value: z.string().min(1).max(120).optional(),
  /** Narrows BOTH, like `GET /devices`'s own `site`. */
  site: id.optional(),
  ...pageQuerySchema.shape,
})
export type ListDeviceBadgesQuery = z.infer<typeof listDeviceBadgesQuerySchema>

/**
 * One enrolled badge — one `person_identifier` row whose scope names a device, with the
 * person it belongs to resolved. ONE ROW PER CHAIN PER PERIOD, never one per person: a
 * badge handed to somebody else last Tuesday is two rows on one serial, and collapsing
 * them would erase the very handover the dates exist to record.
 */
export type DeviceBadgeRow = {
  id: string
  /** `person_identifier.scope_device_serial` — never null on a row this endpoint returns. */
  device_serial: string
  /** The badge as the hardware reports it. */
  value: string
  kind: IdentifierKind
  person_id: string
  /** Denormalised, for the same reason `DeviceRow.site_name_ar` is: the man is the point
   *  of the row, and a panel that had to fetch him per badge would not be a panel. */
  person_name_ar: string
  master_job_number: string | null
  /**
   * The title on the person's live contract AT THIS DEVICE'S SITE, as of the caller's
   * as-of date. Null when he holds none there — which is a real and readable state
   * (a badge outliving the contract that justified it), not a missing join: one man may
   * hold two contracts at two sites under two titles (FR-EMP-1, case A1), so «his title»
   * unqualified has no answer and this endpoint does not invent one.
   */
  job_title_ar: string | null
  /** Dates, not instants: `person_identifier.valid_from/valid_to` are DATE columns. */
  valid_from: string
  /** Null = still live. The panel's «ساري». */
  valid_to: string | null
  source: string | null
  created_at: string
}

export type DeviceBadgeListResponse = {
  rows: readonly DeviceBadgeRow[]
  total_row_count: number
  totals: {
    /** `valid_to IS NULL` — live TODAY is the only «live» a registry screen means. */
    live: number
    ended: number
    /**
     * Per serial over the site-narrowed estate, NEVER narrowed by `device` (INV-9). A
     * serial with no enrolled badge is ABSENT rather than zero: the keys are the badges
     * that exist, and A-15 reads a missing key as the zero it is.
     */
    by_device_serial: Record<string, number>
  }
}

/* -------------------------------------------------------------------------- pulls */

/**
 * `POST /devices/{id}/pull` — T-12's manual pull button. Carries NO idempotency: PD-157/PD-219 require a second POST to write a second, different
 * `device_pull` row, and `device-pull-and-silence.spec.ts:277-296` asserts exactly that. A double-tap is two
 * recorded pulls, the honest record of two attempts (PD-255).
 *
 * THERE IS NO CALLER-SUPPLIED WINDOW, and that is deliberate. §2.2 fixes the window at
 * `[first of month − 1 day, first of next month + 2 days]` precisely so a month-crossing
 * night shift is never missed; a caller who could send his own would eventually send a
 * tidy `[1st, 31st]` and lose the night of the 31st, which is the single failure the
 * overlap exists to prevent. The caller names a PERIOD and the server derives the window
 * — and records it on `device_pull.window_start`/`window_end`, because «what did we ask
 * for» is the first question when a night is missing.
 */
export const triggerDevicePullSchema = z.strictObject({
  /** Null = the current period in Asia/Amman. */
  period: periodString.nullable().default(null),
})
export type TriggerDevicePullInput = z.infer<typeof triggerDevicePullSchema>

export type DevicePullRow = {
  id: string
  device_id: string
  started_at: string
  /** Null only while `status = 'running'` (`device_pull_finished`). */
  finished_at: string | null
  status: DevicePullStatus
  /**
   * Zero unless `status = 'succeeded'` (`device_pull_count_only_on_success`). A failed
   * pull that got half a window reports nothing, because a half count reads as a thin
   * day rather than as a broken pull.
   */
  punch_count: number
  window_start: string | null
  window_end: string | null
  /** Non-null whenever the status is `failed` or `skipped_no_credentials` (CHECK). */
  error: string | null
  /** The batch the punches were imported through (§2.2); null for a pull that got none. */
  import_batch_id: string | null
}

/* ------------------------------------------------------------------------- health */

/**
 * How long this device has been quiet, and WHY that quiet means what it means.
 *
 * §2.16 asks for `silent_since = now − last succeeded`, which is a subtraction that has
 * no answer for a device that never succeeded — and every device on its first day is
 * that device, as is Attarat's client-owned FILO reader, which is not polled at all and
 * never will be. Reporting all of them as `silent_since: null` is how a permanent,
 * unclearable `silent` alert gets raised against a device that is behaving exactly as
 * designed, and how the one device that genuinely went dark stops standing out.
 *
 * `not_polled` deliberately carries NO `silent_for`. There is no such quantity for a
 * device nobody asks anything of, and a zero there would be read as «healthy».
 */
export type DeviceSilence =
  /** Polled, and a pull has succeeded. `silent_for` is now − that finish: §2.16's number. */
  | { state: 'succeeded'; last_success_at: string; silent_for: SecondsObject }
  /**
   * Polled, credentials in hand, and not one pull has ever succeeded. `since` is
   * `enrolled_at`, so the age is honest from the moment of enrolment rather than
   * starting the clock at the first failure.
   */
  | { state: 'never_succeeded'; since: string; silent_for: SecondsObject }
  /**
   * PRD §11.3. Every pull records `skipped_no_credentials`; the device may or may not
   * have succeeded in the past, so `last_success_at` survives here rather than being
   * flattened away. Raising `silent` on top of `no_credentials` would be two alerts for
   * one condition, and the one that gets fixed is the one that names the fix.
   */
  | {
      state: 'awaiting_credentials'
      since: string
      last_success_at: string | null
      silent_for: SecondsObject
    }
  /**
   * `connection ≠ 'pull'` — an export-file or client device. Silence is not a fact about it.
   * The `Exclude` is the comment made enforceable: a `pull` device is never `not_polled`
   * (without credentials it is `awaiting_credentials`), and a state that ADMITTED `'pull'`
   * would let a writer park a genuinely dark BioTime reader in the one bucket T-12 does
   * not raise an alert on.
   */
  | {
      state: 'not_polled'
      connection: Exclude<DeviceConnection, 'pull'>
      last_success_at: string | null
    }

export const deviceHealthQuerySchema = z.strictObject({
  site: id.optional(),
  /** T-12's derived status bucket; site and status are server-side filters. */
  status: z
    .enum(['healthy', 'warning', 'silent', 'breaching', 'awaiting_credentials', 'never_succeeded', 'not_polled'])
    .optional(),
  /** T-12's default view is everything; this is the «show me what is wrong» filter. */
  /** PD-242's preprocess, applied here too (PD-253): Express hands query params as STRINGS, so a bare
   *  `z.boolean()` 422s `?breaching_only=true` and the route's only filter is unreachable over HTTP. */
  breaching_only: z.preprocess(
    (v) => (v === undefined ? undefined : v === 'true' || v === '1' ? true : v === 'false' || v === '0' ? false : v),
    z.boolean().default(false),
  ),
  ...pageQuerySchema.shape,
})
export type DeviceHealthQuery = z.infer<typeof deviceHealthQuerySchema>

/** `GET /devices/health`, one row per device (T-12, PRD §6.4 T-12 row, §2.16). */
export type DeviceHealthRow = {
  device_id: string
  serial: string
  name: string
  site_id: string
  site_name_ar: string
  connection: DeviceConnection
  has_credentials: boolean
  retired_at: string | null
  /** The most recent pull of any status — what happened last, which is not the same question. */
  last_pull: DevicePullRow | null
  /**
   * §2.16's «last successful pull». Null whenever the device has never had one — ALWAYS
   * for `never_succeeded`, and also for an `awaiting_credentials` or `not_polled` device
   * that never succeeded either (both carry `last_success_at: string | null` for exactly
   * that reason). It is non-null iff `silence` exposes a non-null `last_success_at`.
   */
  last_success: DevicePullRow | null
  silence: DeviceSilence
  /**
   * Counted by `punch_event.punched_at`, not by ingestion time: the question T-12 asks is
   * «is this device recording people», and a five-day backfill that lands this morning
   * would otherwise make a device that was dark all week look like its best day of the
   * month.
   */
  punches_last_24h: number
  /**
   * Consecutive `failed` pulls since the last success. `skipped_no_credentials` is NOT
   * counted — 0304 calls it «a first-class outcome, not an error dressed up», and a
   * device that is behaving perfectly while waiting for a password would otherwise
   * accumulate a failure count that makes a real fault invisible.
   */
  consecutive_failures: number
  /** The skipped ones, kept separately so the two conditions can never be summed by accident. */
  skipped_pulls_since_success: number
  /**
   * Which `device_alert_rule` was resolved for this device — the site's own, or the
   * entity-wide default (`site_id = null`). Returned because the client would otherwise
   * have to re-implement the scope resolution to explain the flag below, and two
   * implementations of «which rule applies» is how T-12 and the alert job come to
   * disagree in front of a customer.
   */
  applied_rule: { id: string; site_id: string | null; silent_hours: number } | null
  /**
   * Server-computed: `silence.silent_for.seconds > applied_rule.silent_hours × 3600`.
   * False for `not_polled` and for a device with no enabled rule — «no rule watches this
   * device» is not «this device is fine», and `applied_rule: null` is how the screen
   * says so.
   */
  breaches_silent_hours: boolean
  /** Uncleared alerts (`cleared_at IS NULL`), at most one per kind by unique index. */
  open_alerts: readonly DeviceAlertRow[]
}

export type DeviceHealthResponse = {
  rows: readonly DeviceHealthRow[]
  total_row_count: number
  /** INV-9: over every device in scope, so the header count cannot shrink as the list pages. */
  totals: DeviceHealthListTotals
}

/* ------------------------------------------------------- alert rules and alerts */

/**
 * `PUT /devices/alert-rules` — one rule per scope (`UNIQUE (legal_entity_id, site_id)`).
 *
 * `site_id: null` is the entity-wide default and every site without its own rule inherits
 * it. Shidiya's remoteness is the reason the scope exists at all: a six-hour silence at
 * an Amman-side gate is an incident, and at a camp on a bad link it is Tuesday.
 */
export const alertRuleSchema = z.strictObject({
  /** Null = the entity-wide default rule. */
  site_id: id.nullable().default(null),
  /**
   * The DDL's `CHECK (silent_hours > 0)` plus a ceiling of a week. Runbook 2 is «a device
   * goes dark for five days across a month boundary»; a rule that waits longer than that
   * cannot raise its alert before the month it ruined is closed, and a rule that never
   * fires in time is a rule that only documents an intention.
   */
  silent_hours: z.int().min(1).max(168).default(6),
  escalates_to_role_id: id.nullable().default(null),
  enabled: z.boolean().default(true),
})
export type AlertRuleInput = z.infer<typeof alertRuleSchema>

/**
 * The collection PUT. The array is what A-15's rules editor submits in one save.
 *
 * The duplicate-scope refinement is not decoration: `UNIQUE (legal_entity_id, site_id)`
 * does NOT constrain two rows whose `site_id` is NULL, because Postgres treats NULLs as
 * distinct in a unique index unless the index says `NULLS NOT DISTINCT`. So the database
 * will happily hold two entity-wide defaults with different `silent_hours`, and which one
 * the alert job resolves is then a matter of physical row order. Until that index is
 * fixed by a migration, this check is the only thing standing between the customer and
 * two defaults — so it treats null as a value, exactly as the intent does.
 */
export const putAlertRulesSchema = z
  .strictObject({ rules: z.array(alertRuleSchema).min(1).max(64) })
  .superRefine((body, ctx) => {
    const seen = new Set<string>()
    body.rules.forEach((rule, index) => {
      const scope = rule.site_id ?? '__entity_default__'
      if (seen.has(scope)) {
        ctx.addIssue({
          code: 'custom',
          message:
            'one rule per scope: this site (or the entity-wide default) already has a rule in this request',
          path: ['rules', index, 'site_id'],
        })
      }
      seen.add(scope)
    })
  })
export type PutAlertRulesInput = z.infer<typeof putAlertRulesSchema>

export type DeviceAlertRuleRow = {
  id: string
  legal_entity_id: string
  site_id: string | null
  /** Null on the entity-wide default row; A-15 renders «كل المواقع» for it. */
  site_name_ar: string | null
  silent_hours: number
  escalates_to_role_id: string | null
  /** Nullable when the referenced role has since been removed. */
  escalates_to_role_name_ar?: string | null
  enabled: boolean
  created_at: string
  /** How many devices currently resolve to this rule — what an operator wants before editing it. */
  device_count: number
}

export type DeviceAlertRuleListResponse = {
  rows: readonly DeviceAlertRuleRow[]
  total_row_count: number
  totals: {
    enabled: number
    /** Devices covered by no enabled rule at all — silence nobody is watching for. */
    devices_uncovered: number
  }
}

/**
 * `device_alert.detail`, which the DDL stores as unconstrained `JSONB`. Discriminated by
 * `kind` so T-12's alert card renders the evidence rather than the words «تحذير»: an
 * alert that cannot say what it saw is an alert that gets cleared without being read.
 */
export type DeviceAlertDetail =
  | {
      kind: 'silent'
      /** The rule's threshold and the measured silence, so the card explains its own trigger. */
      silent_hours: number
      silent_for: SecondsObject
      last_success_at: string | null
    }
  | { kind: 'pull_failed'; device_pull_id: string; consecutive_failures: number; error: string }
  | { kind: 'no_credentials'; device_pull_id: string; since: string }
  /**
   * Reserved. `clock_drift` is in the DDL's CHECK and in `enums.ts`, and NOTHING in this
   * phase raises it — §2.13's detector table and §2.16 both stop short of it. The shape
   * is here so phase 4's detector does not invent a second one; no phase-3 code writes it.
   */
  | { kind: 'clock_drift'; observed_drift: SecondsObject; sampled_at: string }

export type DeviceAlertRow = {
  id: string
  device_id: string
  /** Denormalised: an alert that names only an opaque id cannot be read in a notification. */
  device_serial: string
  device_name: string
  site_id: string
  kind: DeviceAlertKind
  detail: DeviceAlertDetail
  raised_at: string
  /** Null = open. A successful pull clears the `silent` alert (0304's table comment). */
  cleared_at: string | null
  notified_role_id: string | null
}

/* ------------------------------------------------------------------ travel matrix */

/**
 * A minimum plausible travel time, in MINUTES, and the one place this package does not
 * speak integer seconds.
 *
 * It is minutes because it is not a measured duration — it is a number a human types into
 * A-20 («Shidiya ≈ 270, Attarat ≈ 135»), seeded from `site.geo` great-circle distance
 * ÷ 70 km/h, and stored as `minimum_minutes INTEGER`. Rendering seconds in that editor
 * would invite an operator to fine-tune a threshold that is an estimate to the nearest
 * half hour. The comparison itself is done in seconds (see `GeographicCheckOutcome`),
 * derived from this value once, server-side.
 *
 * The ceiling is a day. A travel time longer than that makes every pair of records on one
 * entry day implausible for ever, which converts A-20 from a check into a generator of
 * queue items; the longest domestic drive in Jordan is around five hours.
 */
const minimumMinutes = z.int().min(0).max(1440)

export const travelMatrixQuerySchema = z.strictObject({
  /** Every pair touching this site — A-20 opens on one site's row. */
  site: id.optional(),
})
export type TravelMatrixQuery = z.infer<typeof travelMatrixQuerySchema>

/**
 * `PUT /travel-matrix` (A-20, audited, carries `Idempotency-Key`).
 *
 * DIRECTION IS THE CALLER'S CONVENIENCE AND THE WRITER'S PROBLEM. The table stores the
 * ordered pair only (`CHECK (site_a_id < site_b_id)`, PD-114), so `(A,B)` and `(B,A)`
 * cannot disagree because `(B,A)` cannot exist. The API accepts either direction and the
 * writer orders it; `travel-matrix-symmetric.spec.ts` writes one and reads the other. A
 * matrix stored in both directions is a matrix that drifts the first time somebody edits
 * one cell.
 *
 * `source` is NOT accepted. A pair that arrives through this endpoint is `edited` by
 * definition; `computed` is written only by the seeding job, and a caller able to claim
 * `computed` could hide a hand-typed threshold behind the authority of the geo formula.
 *
 * The body is an object with `pairs` rather than the bare array §4's table sketches,
 * because React Hook Form binds a form to an object and CONVENTIONS §6 makes this the
 * same schema the A-20 editor validates with.
 *
 * AND IT IS A BULK WRITE, so it obeys the preview rule. CONVENTIONS §4 («no bulk change
 * without a preview») and spec §4's own preamble («every bulk write returns a preview
 * first») are not satisfied by a result that explains a write already committed: up to
 * 500 thresholds change in one save, and A-20's operator must see the diff BEFORE the
 * matrix that drives `geographic_implausibility` moves under him. `preview: true` runs
 * every check and the whole per-pair `created | updated | unchanged` comparison and
 * WRITES NOTHING — the same `TravelMatrixWriteResult`, with `applied: false`.
 */
export const putTravelMatrixSchema = z
  .strictObject({
    pairs: z
      .array(
        z.strictObject({
          /** Either order. The writer sorts the two ids into `site_a_id`/`site_b_id`. */
          site_a: id,
          site_b: id,
          minimum_minutes: minimumMinutes,
        }),
      )
      .min(1)
      .max(500),
    /**
     * Default FALSE, and deliberately so: a default-true preview would make a caller who
     * forgot the flag believe he had saved. The A-20 editor sends `true` first, renders
     * the diff, and sends the identical body with `false` on confirm — which is why the
     * flag lives in the body and not in the URL, so the two calls are one payload.
     */
    preview: z.boolean().default(false),
  })
  .superRefine((body, ctx) => {
    const seen = new Set<string>()
    body.pairs.forEach((pair, index) => {
      if (pair.site_a === pair.site_b) {
        ctx.addIssue({
          code: 'custom',
          // The DDL's ordered-pair CHECK rejects this as a 23514 deep inside a
          // transaction; a site is never implausibly far from itself, and the operator
          // deserves the field name rather than a constraint name.
          message: 'a site pair needs two different sites',
          path: ['pairs', index, 'site_b'],
        })
        return
      }
      // The separator is a NUL, written as an ESCAPE and never as a raw byte: `id` admits
      // any string, so joining on a space would let ('a b','c') and ('a','b c') hash to one
      // key, and a raw control character in the source turns this file binary to grep and
      // invisible to review — it reads as a space in every diff.
      const key = [pair.site_a, pair.site_b].sort().join('\u0000')
      if (seen.has(key)) {
        ctx.addIssue({
          code: 'custom',
          // Both directions of one pair in one body collapse to one row, and the last
          // one silently wins — the drift PD-114 abolished, reintroduced inside a single
          // request.
          message: 'this pair appears twice in the request, once in each direction',
          path: ['pairs', index],
        })
      }
      seen.add(key)
    })
  })
export type PutTravelMatrixInput = z.infer<typeof putTravelMatrixSchema>

export type TravelMatrixRow = {
  /** Always the lower id of the two: the ordered pair is the primary key (PD-114). */
  site_a_id: string
  site_b_id: string
  /** Denormalised because A-20 is a grid of site names and the queue evidence needs them too. */
  site_a_name_ar: string
  site_b_name_ar: string
  minimum_minutes: number
  source: TravelMatrixSource
  updated_by: string | null
  updated_at: string
}

/**
 * `GET /travel-matrix`. The totals are the point of the screen, not a footer.
 *
 * `pairs_not_evaluated` is what A-20 exists to drive to zero: every site pair that has no
 * row here is a pair the geographic check silently skips (§5.3.5, «sites with no
 * coordinates simply do not participate»). A matrix that is 40 % populated reports no
 * findings for the other 60 % and looks exactly like a matrix with nothing wrong.
 */
export type TravelMatrixResponse = {
  rows: readonly TravelMatrixRow[]
  total_row_count: number
  totals: {
    computed: number
    edited: number
    /** Unordered pairs of live sites: `n × (n − 1) / 2`, the denominator of coverage. */
    pairs_possible: number
    pairs_not_evaluated: number
    sites_without_geo: number
  }
}

/**
 * What `PUT /travel-matrix` answers with.
 *
 * CONVENTIONS §4 forbids a bulk write that only says «ok», and a matrix PUT is a bulk
 * write. §4's table sketches no second path, so the PREVIEW IS THE SAME CALL with
 * `preview: true` and the same result shape — the before-and-after of every pair the body
 * touches. `applied` is which of the two happened: A-20 shows what would change, then
 * what did, and a no-op save is visible as one in both.
 */
export type TravelMatrixWriteResult = {
  /** False on a `preview: true` call — the rows below are what WOULD happen, and nothing was written. */
  applied: boolean
  rows: readonly {
    site_a_id: string
    site_b_id: string
    outcome: 'created' | 'updated' | 'unchanged'
    /** Null on `created` — the pair was NOT EVALUATED before this write, not zero. */
    previous_minimum_minutes: number | null
    minimum_minutes: number
  }[]
  total_row_count: number
  totals: { created: number; updated: number; unchanged: number }
}

/* ---------------------------------------------------- the geographic check (§2.9) */

/** One side of the comparison: the record, where it was, and when the man arrived. */
export type GeographicEvidenceRecord = {
  attendance_record_id: string
  employment_contract_id: string
  site_id: string
  site_name_ar: string
  /** Null on a `times_unknown` site — which is why the check cannot run there at all. */
  in_at: string | null
  out_at: string | null
  /**
   * FR-ATT-11's flag: a صامت device and a hand-typed row are not equally strong evidence.
   * `SourceFlag` and not `string`: `SOURCE_FLAGS` is a CLOSED vocabulary backed by
   * `attendance_record.source_flag`'s CHECK, `record.ts` already types the column with it,
   * and a bare `string` here is how a reviewer's screen comes to render a fifth flag that
   * no grid style keys on.
   */
  source_flag: SourceFlag
}

/**
 * The `geographic_implausibility` evidence (§2.9, FR-ATT-5, PRD §5.3.5) — the shape that
 * lands in `review_queue_item.evidence`.
 *
 * NEVER AN AUTOMATIC REJECTION. Two records for one man at Shidiya and Attarat thirty
 * minutes apart are impossible, and a badge-sharing or clock-drift explanation exists
 * which only a human has. So this is a queue item with both records side by side, and
 * `resolution_kinds` for the kind are `acknowledged | corrected` — there is no «reject»
 * (`RESOLUTION_KINDS_BY_QUEUE_KIND`, enums.ts).
 *
 * The two durations are seconds (CONVENTIONS §3) while the matrix row keeps its authored
 * minutes: `required_minimum` is `matrix.minimum_minutes × 60`, converted once here so no
 * client re-derives it, and `observed_separation` is exact so a shortfall of fifty
 * seconds cannot round itself away.
 */
export type GeographicSeparationEvidence = {
  person_id: string
  entry_date: string
  /** Ordered by `in_at`, so «earlier» and «later» mean the same thing in every item. */
  earlier: GeographicEvidenceRecord
  later: GeographicEvidenceRecord
  observed_separation: SecondsObject
  required_minimum: SecondsObject
  /** `required_minimum − observed_separation`; positive by construction on an implausible pair. */
  shortfall: SecondsObject
  /** The matrix row verbatim — including `source`, so a reviewer sees a hand-edited threshold. */
  matrix: TravelMatrixRow
}

/**
 * The full answer of the geographic check, INCLUDING the answers that are not findings.
 *
 * «NOT EVALUATED» IS NOT «PLAUSIBLE», and this union is the type-level statement of it.
 * A pair of sites missing from the matrix, a site with no coordinates, or a totals-only
 * site where no `in_at` exists (§2.9: the concurrency check «degrades to the day-sum and
 * the UI says so») all produce `not_evaluated` — a fact the screen must show, because
 * v1.0's version of this bug was a check that existed on paper and read nothing.
 *
 * The reasons are a literal union rather than an entry in `enums.ts` on purpose: no
 * column holds them, so there is no `CHECK` for `enums.ts` to mirror. They live in the
 * evidence `jsonb` and nowhere else.
 */
export type GeographicCheckOutcome =
  | ({ verdict: 'implausible' } & GeographicSeparationEvidence)
  | {
      verdict: 'plausible'
      person_id: string
      entry_date: string
      observed_separation: SecondsObject
      required_minimum: SecondsObject
      matrix: TravelMatrixRow
    }
  | {
      verdict: 'not_evaluated'
      person_id: string
      entry_date: string
      reason:
        /** No row in `travel_time_matrix` for this ordered pair — `travel_minimum_minutes()` returned NULL. */
        | 'pair_not_in_matrix'
        /** One or both sites have no `geo_lat`/`geo_lng`, so no minimum could ever be seeded. */
        | 'site_missing_geo'
        /** A totals-only site (Cementra today): no times exist, so there is no separation to measure. */
        | 'times_unknown'
        /** Both records are at the same site; the ordered-pair key cannot represent it and needn't. */
        | 'same_site'
      site_a_id: string
      site_b_id: string
    }
  | {
      verdict: 'not_evaluated'
      person_id: string
      entry_date: string
      /**
       * Fewer than two `attendance_record` rows on the day — there is no pair to measure. The
       * first punch of a person's day is the ordinary case, not an error: `geographic()` is
       * declared total over "the answers that are not findings" (this file, above), and the four
       * pair-shaped reasons above are each a statement about a PAIR and each declare `site_a_id`
       * and `site_b_id` non-nullable, so none of them can carry this state without lying (PD-228).
       */
      reason: 'insufficient_records'
      /** The single record's site, or null when the day has no records at all. */
      site_a_id: string | null
      site_b_id: null
    }

/* ------------------------------------------------------- §7.7 attendance metrics */

/**
 * The ≥ 99 % paired target (PRD §7.7, phase-3 gate: «pairing ≥99% against
 * `Transaction_July`»), as a decimal STRING for the same reason money is one: the gate
 * asserts `rate >= target`, and a float that prints `0.98999999` fails a comparison that
 * should pass. The July corpus is the baseline this is measured against — 798 in, 762
 * out, 148 unpaired before cleaning. That last figure is
 * `TRANSACTION_JULY.expected.unpaired_naive`; it read 172 here until PD-131 corrected it,
 * and the fixture is the source of it, never this line.
 */
export const PAIRED_RATE_TARGET = '0.9900'

export const attendanceMetricsQuerySchema = z.strictObject({
  /** Null = the current period in Asia/Amman. Scopes the queue, quarantine and pairing figures. */
  period: periodString.nullable().default(null),
  site: id.optional(),
})
export type AttendanceMetricsQuery = z.infer<typeof attendanceMetricsQuerySchema>

/**
 * Age buckets for the open queue, in whole hours since `detected_at`. The boundaries are
 * the SLA's: `queue_sla` is 48 h (PRD §4.3) and §1.6 wants a close within three working
 * days, so «under a day», «inside the SLA», «past it» and «past the close window» are the
 * four states an operations lead can act on differently.
 *
 * The four buckets sum to `open` — INV-9's discipline applied to a histogram, and the
 * arithmetic a dashboard silently gets wrong when it draws percentages of a subtotal.
 */
export type QueueAgeBuckets = {
  under_24h: number
  from_24h_to_48h: number
  from_48h_to_72h: number
  over_72h: number
}

export type QueueKindMetricRow = {
  kind: QueueKind
  open: number
  deferred: number
  escalated: number
  /** `now > due_at` and unresolved — §1.6's ≤ 3-working-day close has no other measure. */
  overdue: number
  /** Of the open ones, those whose `blocks_close` is true: the subset that stops a payroll. */
  blocking_close: number
  ages: QueueAgeBuckets
  /**
   * Age of the oldest OPEN item — the number that says whether a queue is worked or merely
   * listed. NULL when `open` is zero, and null rather than `{ seconds: 0 }` for the reason
   * this whole file exists: a kind with nothing open and a kind whose oldest item arrived
   * this second are different facts, and a zero collapses them into the healthier one.
   */
  oldest_age: SecondsObject | null
}

/**
 * `GET /metrics/attendance` — PRD §7.7's business-level metrics, logged with `trace_id`
 * so a support question and an engineering question resolve through one key (§7).
 *
 * The response STATES ITS OWN WINDOWS. The queue, quarantine and pairing figures are
 * scoped to `period`; the import and device-pull counters are a rolling 24 hours, because
 * an import duration averaged over a month says nothing about this morning. A dashboard
 * that had to guess which figure covered which window would mislabel one of them, and the
 * one it mislabels is the one somebody escalates.
 */
export type AttendanceMetricsResponse = {
  period: string
  /** ISO-8601 bounds of the rolling window the import and pull counters cover. */
  window_start: string
  window_end: string
  generated_at: string
  trace_id?: string

  /**
   * INV-9, and read the two counts carefully: `total_row_count` is the number of KINDS
   * present (at most the twenty of `QUEUE_KINDS`), while `totals.open_items` is the number
   * of items. They are different quantities and a dashboard that prints the first as «open
   * items» is wrong by two orders of magnitude.
   */
  queue: {
    rows: readonly QueueKindMetricRow[]
    total_row_count: number
    totals: {
      open_items: number
      overdue_items: number
      blocking_close: number
      ages: QueueAgeBuckets
    }
  }

  /**
   * PRD §7.7's «quarantined badges». A badge is never turned into a person by a machine
   * (requirements §7-13), so this number only ever falls because a human worked it — which
   * makes `oldest_first_seen_at` the honest measure of whether anybody is.
   */
  quarantine: {
    /** `punch_event` rows with `resolution_status = 'quarantined'` in the period. */
    quarantined_punches: number
    /** Distinct raw badges behind them: forty punches from one badge is one problem. */
    distinct_unknown_badges: number
    /** INV-18: a quarantine, never a verdict — counted apart so it is never read as settled. */
    foreign_candidate_badges: number
    oldest_first_seen_at: string | null
  }

  /**
   * The ≥ 99 % target. `paired_rate` is a decimal string with four places, compared
   * against `PAIRED_RATE_TARGET` by `Dec`/`Money`, never by `parseFloat`.
   */
  pairing: {
    punches: number
    paired_punches: number
    unpaired_punches: number
    paired_rate: string
    target_rate: string
    meets_target: boolean
  }

  /**
   * §7's budget is under three minutes for a BioTime month of ~80k punches, so the
   * percentiles are the observable half of that assertion in production. `by_status` is a
   * `Record` over `ImportStatus` so a new status added in a migration is a compile error
   * here rather than a bar missing from a chart.
   */
  imports: {
    batches: number
    by_status: Record<ImportStatus, number>
    punches_ingested: number
    duration: { p50: SecondsObject; p95: SecondsObject; max: SecondsObject }
  }

  /**
   * «Every scheduled device pull reports success/failure per device» (PRD §7.7). The
   * device counters below are the aggregate of `DeviceHealthRow.silence`, kept in the same
   * four terms so the metric and T-12 cannot tell different stories about one device.
   */
  device_pulls: {
    pulls: number
    by_status: Record<DevicePullStatus, number>
    devices_polled: number
    devices_breaching_silent_hours: number
    devices_never_succeeded: number
    devices_awaiting_credentials: number
    open_alerts_by_kind: Record<DeviceAlertKind, number>
  }
}
