import type { PunchEventRow } from '@tajwal/contracts'
import { describe, expect, it } from 'vitest'
import {
  createAttributionService,
  createPayableService,
  createResolutionService,
} from '../../../src/operations/attendance/index.js'
import { TADAMON_FINGERPRINT_IDS, TADAMON_SITE_VS_SALARY, TRANSACTION_JULY, ammanInstant, salaryCell, type BioTimePunch } from '../../fixtures/corpus/index.js'
import { seedOrgFixture } from '../../fixtures/p1/index.js'
import { seedRosterCoverFixture } from '../../fixtures/p2/index.js'
import {
  CORPUS_DEVICE_SERIALS,
  ensureCorpusDevicesFixture,
  seedAttendanceRecordFixture,
  seedCorpusIdentitiesFixture,
  seedCorpusPunchesFixture,
  seedPunchPairFixture,
} from '../../fixtures/p3/index.js'
import { ownerPool } from '../../setup.js'

/**
 * C8 — Tadamon: which evidence wins (`requirements.md` §10, line 502; `gate.md:22`):
 * "Tadamon: a punch-backed record wins over a template grid; 33 of 36 rows with zero
 * punches produce **no** records (INV-7, blank ≠ 0); the three «يوجد بصمه» employees resolve
 * through Phosphate's devices (`FR-ATT-13`)." `requirements.md:502` adds the same three
 * numbers from the other side: "33/36 rows zero punches; grid is a normalized template."
 *
 * ## The three 36s, and why THIS one is not corrected (PD-131 / R-36)
 *
 * `gate.md` §2a (`gate.md:103`) corrects a DIFFERENT "36" — the July export's own
 * distinct-`biotime_id` count — to **37** (34 Phosphate rows + the three of this case).
 * **STALE CITATION, VERIFIED HERE AND WORTH RECORDING**: `gate.md:103` and `PD-131`
 * (`DECISIONS.md:309`) both still point at "`spec.md:456`'s «the 36 BioTime employees»", but
 * that fix has already LANDED and moved: `spec.md:456` today is an unrelated API-table row
 * (`GET /sync/status?device_client_id=`), and the phrase now lives, reworded, at
 * `spec.md:479-480` — "the export carries **37** distinct BioTime ids … for the **37**
 * BioTime IDs". `spec.md:479` is also where `tadamon-site-vs-salary.json` is named `(C8)` —
 * this file's own corpus fixture. **THIS file's 36 is a different sheet entirely —
 * `TADAMON_SITE_VS_SALARY.rows.length` — and it is TRUE**, verified below rather than
 * retyped. Applying §2a's 36→37 correction here would replace a true count with a wrong one
 * (PD-131). §2a carries no row for `c8` itself; the `gate.md:22` row above stands exactly as
 * written.
 *
 * ## The hierarchy, and what P3-T03b/T03a leaves provable today
 *
 * "Punch-backed record wins over a template grid" is not a database feature to flip on:
 * NOTHING in this tree ever reads `TADAMON_SITE_VS_SALARY` into `attendance_record` — the
 * sheet is a customer artifact this fixture module never ingests. The hierarchy is real
 * because the ONLY path into a record is a real punch (`spec.md` §§2.4/2.7/2.8, cited by
 * line below); the template simply has no path in at all. This file proves that on the one
 * day the two genuinely disagree: Tadamon's own rows/`الدوام` grid (`work_code: 'T'`, a
 * MECHANICALLY generated template — every 7th day written `0`, never observed) claims
 * **2026-07-31 is a rest day** for biotime_id 65; Phosphate's own Restaurant reader
 * (`BRMC225360022`) recorded a real ~13-hour shift starting that evening. R-36 flags exactly
 * this trap: `GridCell.hours` renders `payable_seconds`, not `device_seconds` — with no
 * payable layer a punch-backed row reads `'0.0'` and a template-only row reads `null`, so
 * "punch-backed wins" is provable only down to the STAGE each service is thrown at, never as
 * a rendered number. Every assertion below is scoped to say which stage that is.
 *
 * ## Golden numbers, and where each one comes from
 *
 *   · **36** = `TADAMON_SITE_VS_SALARY.rows.length` — read, not retyped (PD-131).
 *   · **3**  = `TADAMON_SITE_VS_SALARY.site_fingerprint_markers.length` = `TADAMON_FINGERPRINT
 *     _IDS.length` — biotime_id 8, 65, 68.
 *   · **33** = `36 − 3`, and STRUCTURALLY so: `TRANSACTION_JULY.punches` names exactly 37
 *     distinct `biotime_id`s all month (34 Phosphate + these 3) — verified below — so none of
 *     the other 33 Tadamon rows could ever resolve to a punch, this file or any other.
 *   · **46,980** = the exact seconds between `TRANSACTION_JULY.punches` row 1526 (biotime_id
 *     65, 2026-07-31 17:32, Check In, `BRMC225360022`) and row 1525 (2026-08-01 06:35, Check
 *     Out, same serial) — looked up by ROW NUMBER (never array position) and computed by
 *     `secondsBetween`, copied from `attribution-chain.spec.ts:333-335` (the house
 *     self-contained-spec convention, A.4 of the T03a handoff) rather than hand-typed, so a
 *     regenerated corpus that moved these rows fails loudly instead of asserting a stale
 *     number.
 *   · **0** = `salaryCell(TADAMON_SITE_VS_SALARY, '65', 31)` — Tadamon's own written claim
 *     for the same day, read through the accessor rather than the raw array.
 *
 * ## Binding rulings
 *
 *   · **PD-131 / R-36** (`DECISIONS.md:309`) — the 36 above, not §2a's 37.
 *   · **PD-133 / R-1** (`DECISIONS.md:316`) — `biotime_id` is SITE-scoped, `client_badge`
 *     DEVICE-scoped. LOAD-BEARING here, not incidental: this case turns on an employee whose
 *     SITE (Tadamon, where the contract sits) and DEVICE (Phosphate's Restaurant reader)
 *     genuinely disagree — FR-ATT-13's whole reason for existing. `seedCorpusIdentitiesFixture`
 *     (`p3/index.ts:1219`) makes the wrong pairing unspellable by type.
 *   · **PD-137 / R-6** (`DECISIONS.md:325`) — `seedRosterCoverFixture` is MANDATORY here.
 *     Without it, `0301`'s AFTER-INSERT trigger lands the eventual record `out_of_roster =
 *     true` and `PayableOutOfRosterGate` withholds the whole day to zero — so the hierarchy
 *     this file exists to prove would run on two zeroes, never on the punch's real 46,980.
 *   · **PD-147 / R-21** (`DECISIONS.md:345`) — truncation is per TEST. `c8` is NOT on the
 *     one-`it()`-per-heavy-import list (`c1, c3, no-silent-cleaning, pairing-rate, c5, c6`):
 *     every `it()` below imports one or two rows, never the 1,560-row file, so each rebuilds
 *     its own small world exactly as `attribution-chain.spec.ts` and `person-day-alerts
 *     .spec.ts` do.
 *   · **PD-152** (`DECISIONS.md:350`) — boundaries are binding; see below.
 *
 * ## The boundary — what this file does NOT re-prove
 *
 *   · **`inv-07.spec.ts:342-343`** (landed) already asserts, from the SAME corpus, that
 *     `tadamonSiteCell(51, 1)` is genuinely blank — SITE row 51 IS one of the three «يوجد
 *     بصمه» markers this file also resolves through. This file does not repeat that
 *     demonstration; it asserts the CASE's own count instead (the `it()` below).
 *   · **`attribution-chain.spec.ts:86-88`** (landed) already names this file by its own
 *     title: "`c8-attendance-truth-hierarchy.spec.ts` … will own WHICH EVIDENCE WINS when the
 *     machine, a manual entry and a suggestion disagree about one record's numbers." That
 *     file owns §2.7's STEP ORDER (work code → roster window → sole contract → ambiguous);
 *     this file seeds a world where only ONE contract exists at all and does not assert
 *     WHICH of steps 2/3 the real implementation reports (a roster window now exists here,
 *     per PD-137 — attribution-chain's question, not this one's) — only that attribution
 *     succeeds and names the right contract and day.
 *   · **`resolution-entry-date.spec.ts`** (landed, wave 2) owns `resolve()`'s own mechanics
 *     (badge-validity edge cases, reassignment). This file needs only the ANSWER FR-ATT-13
 *     depends on: that a Tadamon-contracted person resolves at all through a Phosphate-scoped
 *     identifier.
 *
 * ## Where the red comes from
 *
 * `createResolutionService()` throws `owedBy('ResolutionService', 'P3-T07')`
 * (`cleaning.factories.ts:6-8`); `createAttributionService()` and `createPayableService()`
 * throw `owedBy('…Service', 'P3-T08')` (`records.factories.ts:6-8, :10-12`) — both the
 * INSTANT they are called, before `.resolve()` / `.attribute()` / `.payable()` are ever
 * reached (`not-implemented.ts:11-13`). None of the three services this file exercises has
 * an HTTP surface in `spec.md` §4 — `operations/attendance/index.ts:257-259, :355-357,
 * :369-371` declare them only because a named spec would fail to compile otherwise (T03a
 * handoff §B.1) — so this file makes no HTTP request and needs no `createTestApp()`, exactly
 * as `attribution-chain.spec.ts` and `person-day-alerts.spec.ts` (this wave's siblings) state
 * for the same reason.
 */

/** biotime_id 8, 65, 68 — `TADAMON_FINGERPRINT_IDS`. This case is built on 65: it has the
 *  cleanest single disagreement day of the three (no other pending check-in complicates the
 *  pairing on either end — verified against the surrounding week below). */
const BADGE = '65'
/** The day Tadamon's own template calls REST. BR-5: the day the shift STARTED. */
const SHIFT_ENTRY_DATE = '2026-07-31'

/** Copied from `attribution-chain.spec.ts:333-335` — the house self-contained-spec
 *  convention (A.4): each file may keep its own copy of a small helper rather than share one. */
function secondsBetween(inAt: string, outAt: string): number {
  return (new Date(outAt).getTime() - new Date(inAt).getTime()) / 1000
}

/**
 * The two real `TRANSACTION_JULY.punches` rows this file's disagreement day turns on, looked
 * up by ROW NUMBER rather than by re-deriving the date arithmetic or trusting array position
 * — a regenerated corpus that moved rows 1525/1526 fails loudly here instead of silently
 * pairing the wrong shift. Pure lookup, no assertions: `expect()` cannot run outside a test,
 * and this is called from `describe`-level scope as well as from inside `it()`s.
 */
function fingerprintShiftPunches(): {
  checkIn: BioTimePunch
  checkOut: BioTimePunch
  durationSeconds: number
} {
  const checkIn = TRANSACTION_JULY.punches.find((p) => p.biotime_id === BADGE && p.row === 1526)
  const checkOut = TRANSACTION_JULY.punches.find((p) => p.biotime_id === BADGE && p.row === 1525)
  if (!checkIn || !checkOut) {
    throw new Error(
      'c8: TRANSACTION_JULY rows 1525/1526 for badge 65 did not come back as expected — the ' +
        'corpus has moved under this file. Re-derive the disagreement day from ' +
        'transaction-july.json and tadamon-site-vs-salary.json directly before trusting ' +
        'anything below, per the brief’s citation-verification rule.',
    )
  }
  const durationSeconds = secondsBetween(
    ammanInstant(checkIn.date, checkIn.time),
    ammanInstant(checkOut.date, checkOut.time),
  )
  return { checkIn, checkOut, durationSeconds }
}

/**
 * Phosphate's own site (n=1, where the two REAL BioTime readers physically sit) and Tadamon's
 * own site/department (n=2, where badge 65's CONTRACT sits) — PD-133/R-1's disagreement built
 * as a fixture: the identifier is scoped to the DEVICE's site, never to the CONTRACT's.
 */
async function seedFingerprintWorld(): Promise<{
  phosphateSiteId: string
  tadamonDepartmentId: string
  personId: string
  contractId: string
}> {
  const phosphate = await seedOrgFixture({ n: 1 })
  await ensureCorpusDevicesFixture({ siteId: phosphate.siteId })
  const tadamon = await seedOrgFixture({ n: 2 })

  const identities = await seedCorpusIdentitiesFixture({
    kind: 'biotime_id',
    values: [BADGE],
    // PD-133/R-1: biotime_id is SITE-scoped, and it is PHOSPHATE's site — the installation's
    // own, never Tadamon's. This is the load-bearing line in the whole file.
    scope: { siteId: phosphate.siteId },
    // FR-ATT-13: the CONTRACT sits at TADAMON — the source is per EMPLOYEE, not per site.
    siteId: tadamon.siteId,
    departmentId: tadamon.openDepartmentId,
  })
  const identity = identities.get(BADGE)
  if (!identity) throw new Error('seedFingerprintWorld: seedCorpusIdentitiesFixture seeded nothing for badge 65')
  if (!identity.contractId) throw new Error('seedFingerprintWorld: no contract — withContract defaults true')

  // PD-137/R-6, MANDATORY here (see the file header): without this, the eventual record lands
  // out_of_roster and its payable is withheld to zero. `hours: 12` is the roster's NOMINAL
  // shift length, independent of the punch-derived duration asserted below — the roster
  // proves the day is a work day, never how many hours were actually punched (p2/index.ts's
  // own doc comment on `seedRosterCoverFixture`).
  await seedRosterCoverFixture({ contractIds: [identity.contractId], period: '2026-07', hours: 12 })

  return {
    phosphateSiteId: phosphate.siteId,
    tadamonDepartmentId: tadamon.openDepartmentId,
    personId: identity.personId,
    contractId: identity.contractId,
  }
}

/** Copied from `resolution-entry-date.spec.ts:159-173` (also `inv-18.spec.ts:163-177`) — the
 *  same self-contained-spec convention as `secondsBetween` above. Every column
 *  `PunchEventRow` declares (`punch.ts:414-465`), read back rather than constructed. */
async function readPunchEventRow(id: string, punchedAt: string): Promise<PunchEventRow> {
  const { rows } = await ownerPool().query<PunchEventRow>(
    `SELECT id, punched_at::text AS punched_at, legal_entity_id, import_batch_id, source_row_no,
            device_serial, device_name, raw_badge, punch_state, work_code, work_code_alias,
            temperature, mask, data_source, person_id, resolution_status, resolution_reason,
            foreign_evidence, entry_date_provisional::text AS entry_date_provisional,
            cleaning_state, created_at::text AS created_at
       FROM punch_event
      WHERE id = $1 AND punched_at = $2::timestamptz`,
    [id, punchedAt],
  )
  const row = rows[0]
  if (!row) throw new Error(`readPunchEventRow: no punch_event for (${id}, ${punchedAt})`)
  return row
}

describe('C8 — Tadamon: which evidence wins (requirements.md §10, line 502)', () => {
  describe("Tadamon's own numbers, verified rather than retyped", () => {
    it('36 rows, 3 with real machine evidence, 33 that structurally cannot have any (PD-131/R-36; inv-07.spec.ts owns the blank-vs-zero half, not repeated here)', () => {
      // THIS 36, and not §2a's 37 (gate.md:103) — see PD-131 in the file header.
      expect(TADAMON_SITE_VS_SALARY.rows).toHaveLength(36)
      expect(TADAMON_SITE_VS_SALARY.site_fingerprint_markers).toHaveLength(3)
      expect(TADAMON_FINGERPRINT_IDS).toEqual(['8', '65', '68'])

      const rowsWithNoPossibleEvidence =
        TADAMON_SITE_VS_SALARY.rows.length - TADAMON_FINGERPRINT_IDS.length
      // gate.md:22 / requirements.md:502's "33/36 rows zero punches". inv-07.spec.ts (landed)
      // owns the count-PREDICATE invariant these 33 instantiate ("no record is no row"); this
      // file owns the CASE, on Tadamon's own real data, and asserts the COUNT.
      expect(rowsWithNoPossibleEvidence, '33 of 36 rows have no possible machine evidence at all').toBe(
        33,
      )

      // Not merely "nobody queried them for this fixture" — STRUCTURALLY impossible: no
      // biotime_id besides these three fingerprint ones exists anywhere in the whole export.
      const idsInExport = new Set(TRANSACTION_JULY.punches.map((p) => p.biotime_id))
      expect(idsInExport.size, "34 Phosphate ids + Tadamon's 3, nothing else").toBe(34 + 3)
      for (const id of TADAMON_FINGERPRINT_IDS) {
        expect(idsInExport.has(id), `fingerprint id ${id} must have real punches`).toBe(true)
      }
    })

    it('the three «يوجد بصمه» employees resolve through PHOSPHATE’s devices, never a Tadamon device (FR-ATT-13 — Tadamon has none)', () => {
      const phosphateSerials = new Set<string>([
        CORPUS_DEVICE_SERIALS.karaj,
        CORPUS_DEVICE_SERIALS.restaurant,
      ])
      for (const id of TADAMON_FINGERPRINT_IDS) {
        const serials = new Set(
          TRANSACTION_JULY.punches.filter((p) => p.biotime_id === id).map((p) => p.serial),
        )
        expect(serials.size, `fingerprint id ${id} must have at least one real punch`).toBeGreaterThan(0)
        for (const serial of serials) {
          expect(phosphateSerials.has(serial), `id ${id} punched on ${serial}, not a Phosphate reader`).toBe(
            true,
          )
        }
      }
    })
  })

  describe('the hierarchy: a punch-backed record must survive Tadamon’s own rest-day template (spec.md §§2.4, 2.7, 2.8; FR-ATT-13)', () => {
    it("identity resolution must answer through PHOSPHATE's site scope even though the contract sits at TADAMON (PD-133/R-1)", async () => {
      const world = await seedFingerprintWorld()

      // GREEN: the fixture really did scope the identifier to Phosphate's SITE, never to a
      // device and never to Tadamon's own site — read back, not assumed.
      const { rows: idRows } = await ownerPool().query<{
        scope_site_id: string | null
        scope_device_serial: string | null
      }>(
        `SELECT scope_site_id, scope_device_serial FROM person_identifier
          WHERE person_id = $1 AND kind = 'biotime_id'`,
        [world.personId],
      )
      expect(idRows[0]?.scope_site_id).toBe(world.phosphateSiteId)
      expect(idRows[0]?.scope_device_serial).toBeNull()

      const { checkIn } = fingerprintShiftPunches()
      const seeded = await seedCorpusPunchesFixture([checkIn], { siteId: world.phosphateSiteId })
      expect(seeded.inserted).toBe(1)
      const [event] = seeded.events
      if (!event) throw new Error('unreachable — one row offered, one event expected')
      const eventRow = await readPunchEventRow(event.id, event.punchedAt)
      // Seeded UNRESOLVED on purpose — resolve() is what this it() is about.
      expect(eventRow.resolution_status).toBe('unresolved')
      expect(eventRow.person_id).toBeNull()

      // WHERE THE RED COMES FROM (file header): `createResolutionService()` throws the
      // instant it is called. `resolution-entry-date.spec.ts` (landed) owns `.resolve()`'s
      // own mechanics; this file only needs the ANSWER FR-ATT-13 depends on.
      const resolution = createResolutionService()
      const verdict = await resolution.resolve(eventRow, SHIFT_ENTRY_DATE)
      expect(verdict.person_id).toBe(world.personId)
      expect(verdict.resolution_status).toBe('resolved')
    })

    it('AttributionService must upsert the record from the PAIR, never from Tadamon’s template, on the day they disagree', async () => {
      const world = await seedFingerprintWorld()
      const { checkIn, checkOut, durationSeconds } = fingerprintShiftPunches()
      // See the file header's golden-numbers section for how this is derived.
      expect(durationSeconds, 'the two real Restaurant-reader punches this case pins').toBe(46_980)

      // THE DISAGREEMENT. Tadamon's own rows/`الدوام` grid names this a TEMPLATE row
      // (`work_code: 'T'`, a mechanically generated pattern — every 7th day a written `0`,
      // never an observation) and claims day 31 is rest.
      const templateIndex = TADAMON_SITE_VS_SALARY.biotime_id_to_row[BADGE]
      const templateRow = TADAMON_SITE_VS_SALARY.rows.find((r) => r.index === templateIndex)
      expect(templateRow?.work_code, 'a TEMPLATE row, not an observed one').toBe('T')
      expect(
        salaryCell(TADAMON_SITE_VS_SALARY, BADGE, 31),
        "Tadamon's own grid claims day 31 is rest",
      ).toBe(0)

      const seeded = await seedCorpusPunchesFixture([checkIn, checkOut], {
        siteId: world.phosphateSiteId,
        // Already resolved — this it() is about attribution, never re-proving the resolution
        // it() above.
        personBy: () => world.personId,
      })
      expect(seeded.inserted).toBe(2)
      const [inEvent, outEvent] = seeded.events
      if (!inEvent || !outEvent) throw new Error('unreachable — two rows offered, two events expected')

      const pair = await seedPunchPairFixture({
        inEventId: inEvent.id,
        inEventPunchedAt: inEvent.punchedAt,
        outEventId: outEvent.id,
        outEventPunchedAt: outEvent.punchedAt,
        inAt: inEvent.punchedAt,
        outAt: outEvent.punchedAt,
        entryDate: SHIFT_ENTRY_DATE,
        personId: world.personId,
        employmentContractId: world.contractId,
        pairingMethod: 'state_machine',
        importBatchId: seeded.importBatchId,
      })
      // The database COMPUTED this — seedPunchPairFixture never accepts a duration.
      expect(pair.duration_seconds).toBe(46_980)
      expect(pair.entry_date).toBe(SHIFT_ENTRY_DATE)

      // WHERE THE RED COMES FROM (file header): `createAttributionService()` throws the
      // instant it is called, before `.attribute()` is ever reached.
      const attribution = createAttributionService()
      const outcome = await attribution.attribute(pair.id)
      expect(outcome.outcome, 'exactly one active Tadamon contract — never ambiguous').toBe('attributed')
      if (outcome.outcome !== 'attributed') throw new Error('unreachable — asserted attributed above')
      expect(outcome.employment_contract_id).toBe(world.contractId)
      expect(outcome.entry_date).toBe(SHIFT_ENTRY_DATE)
      // WHICH of §2.7's steps 2 or 3 the real implementation reports is attribution-chain
      // .spec.ts's question (see the boundary in the file header), not asserted here — only
      // one contract exists either way, so both name the same one.
    })

    it("the payable trace must carry the punch's 46,980 seconds, never Tadamon's written 0, and must not be silently withheld by the out-of-roster gate (PD-137/R-6)", async () => {
      const world = await seedFingerprintWorld()
      const { durationSeconds } = fingerprintShiftPunches()

      // The disagreement, restated at the record's own doorstep.
      expect(salaryCell(TADAMON_SITE_VS_SALARY, BADGE, 31)).toBe(0)

      // Seeded directly rather than through AttributionService (unimplemented — see the it()
      // above), exactly as `person-day-alerts.spec.ts` and `geographic-implausibility.spec.ts`
      // test their own next stage in isolation: `deviceSeconds` is the PUNCH's own number.
      const record = await seedAttendanceRecordFixture({
        employmentContractId: world.contractId,
        departmentId: world.tadamonDepartmentId,
        entryDate: SHIFT_ENTRY_DATE,
        deviceSeconds: durationSeconds,
        payableSeconds: durationSeconds,
      })
      // PD-137/R-6's own precondition, read back rather than assumed: roster cover means this
      // day is NOT out of roster, so the comparison below is not vacuous.
      expect(record.outOfRoster, 'out of roster — the hierarchy comparison below would be vacuous').toBe(
        false,
      )
      expect(record.deviceSeconds).toBe(46_980)

      // WHERE THE RED COMES FROM (file header): `createPayableService()` throws the instant
      // it is called, before `.payable()` is ever reached.
      const payable = createPayableService()
      const trace = await payable.payable(record.id)
      // Step 1 is "what the machine said … unchanged" (record.ts) — never rounded, never
      // replaced. The number that survives into the trace is the PUNCH's, never Tadamon's
      // written 0 for the same day.
      expect(trace.device_seconds).toEqual({ seconds: 46_980 })
      expect(trace.out_of_roster_gate.out_of_roster).toBe(false)
      expect(trace.out_of_roster_gate.withheld_seconds).toEqual({ seconds: 0 })
    })
  })
})
