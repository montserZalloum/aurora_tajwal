import { loadOvertimeAuthorizations } from './authorisations.js'
import {
  loadAttendanceSettings,
  loadDeviceAlertRules,
  loadDevicePullsAndAlerts,
  loadSyncClients,
  loadTravelMatrix,
} from './estate.js'
import { loadHistoricalWitnesses } from './historical.js'
import { loadImportBatches } from './imports.js'
import { loadAttendanceMonth } from './month.js'
import { loadReviewQueue } from './queue.js'

/**
 * `pnpm db:seed`, phase-3 half — the estate, one month of attendance, the queues and the
 * authorisations (spec §6).
 *
 * `loadDevices()` IS NOT HERE, and its absence is the one thing to read before adding
 * anything to this file. The device registry runs inside PHASE 1's order, between
 * `seedOrg()` and `seedPersons()`, because `person_identifier.scope_device_serial` gained its
 * foreign key to `device` in `0304` (PD-115) — so the ten devices must exist before the
 * identifier rows that point at them. A device reachable only from here made `pnpm db:seed`
 * fail on a fresh database, once, which is why `p3/devices.ts` says so in its own header too.
 *
 * IT RUNS LAST, after `seedPhase2()`, for the reason phase 2's own half runs after phase 1's:
 * every table below points at something an earlier phase loaded — a site, a department, a
 * person, an employment contract, a rule, a device — and `attendance_record`'s own INSERT
 * trigger calls `rostering_day()`, so the roster has to be there before the first record is
 * written or every seeded day would come back `out_of_roster = true`.
 *
 * THE ORDER IS A DEPENDENCY ORDER, not a preference:
 *
 *   1. attendance settings — `legal_entity.ot_authorization_gate_from` and
 *                            `sync_staleness_window_days`. First because they are
 *                            configuration the rest of the load reads, and because an
 *                            UPDATE on one row costs nothing to repeat.
 *   2. alert rules         — `device_alert_rule` before the alerts that are raised under it.
 *   3. pulls and alerts    — `device_pull` names a device (phase 1 loaded them) and a
 *                            `device_alert` names the rule's role.
 *   4. travel matrix       — reads `site.geo_lat/geo_lng` back OUT of the database, so it
 *                            cannot disagree with what `p1/org.ts` wrote.
 *   5. sync clients        — `sync_device_client` before anything that could reference one.
 *   6. import batches      — T-5's console history. Its five batches carry NO punches; the
 *                            generated month makes its own batches, which is stated in both
 *                            files because it is the kind of gap somebody later "fixes".
 *   7. the generated month — punches → pairs → records. The longest step by far, and the
 *                            only one that writes through a database guard on purpose
 *                            (PD-110: it declares `tajwal.payable_recompute` because there
 *                            is no payable layer yet and the seed is standing in for it).
 *   8. review queue        — its items resolve their `due_at`, escalation role and
 *                            `blocks_close` from the seeded `queue_sla` RULE (PD-122), so it
 *                            must run after the rule sets, and its subjects point at punches
 *                            and records, so it must run after step 7.
 *   9. authorisations      — `overtime_authorization` needs its `stored_object` document
 *                            (INV-21) and a department; both exist by now.
 *  10. historical witnesses — the May 2026 Cementra and July 2026 JPMC SOURCE rows the phase-4
 *                            gate's manual checklist runs against (`p3/historical.ts`, T14
 *                            repair). LAST, so a source row added for a manual scenario can
 *                            never change what an earlier step — or the generated August
 *                            month — wrote; it needs only phase 1's contracts and phase 2's
 *                            roster, both of which exist the moment step 7 runs.
 *
 * Idempotent means IDENTICAL, not merely non-duplicating: `pnpm db:seed` twice leaves the
 * same rows with the same ids, and so does `pnpm db:reset && pnpm db:seed`. Nothing here
 * calls `ulid()` and nothing reads the clock — every id comes from `p3/keys.ts` and every
 * instant is derived from `CURRENT_PERIOD`. `gates/p3/seed-idempotent.spec.ts` empties the
 * database and re-seeds from scratch to catch either, and compares the INSTANTS as well as
 * the ids, because that is what phase 3 newly made possible to get wrong.
 */
export async function seedPhase3(): Promise<void> {
  await loadAttendanceSettings()
  await loadDeviceAlertRules()
  await loadDevicePullsAndAlerts()
  await loadTravelMatrix()
  await loadSyncClients()
  await loadImportBatches()
  await loadAttendanceMonth()
  await loadReviewQueue()
  await loadOvertimeAuthorizations()
  await loadHistoricalWitnesses()
}
