import { afterAll, beforeEach, describe, expect, it } from 'vitest'
import { seedAll, seedThrough } from '../../../db/seed/index.js'
import { seedId } from '../../../db/seed/ids.js'
import { siteId } from '../../../db/seed/p1/keys.js'
import { WITNESS_KEYS, witnessContractId, witnessPersonId } from '../../../db/seed/p1/witnesses.js'
import { ownerPool, seedOnceForFile, truncateAll } from '../../setup.js'

/**
 * Phase 4 gate, the DEV-SEED half of the P4-T14 repair — `gate.md` §3's running-app
 * checklist must be runnable against the database `pnpm db:seed` actually produces.
 *
 * ## Why this file exists
 *
 * The 15 Sep 2026 P4-T14 gate was RED (`docs/handoffs/2026-09-15-p4-t14-gate.md`). The
 * automated phase-4 suite was green, but the manual checks were not: the dev seed
 * generated only the August 2026 attendance month, and the active system rule set was
 * activated with `effective_from` equal to the seed/run day (`2026-09-14` in the gate
 * database). `POST /classification/run` therefore had no effective rules for May or
 * July and the requested May-Cementra / July-JPMC scenarios did not exist as source
 * data at all. The Atwil and performance specs backdate a PRIVATE fixture's active set,
 * which is exactly what hid the dev-seed gap — a test-only substitute is not evidence
 * the operator can run the gate.
 *
 * This spec drives the REAL seed (`seedAll`, the body `pnpm db:seed` executes) and pins
 * the smallest set of SOURCE-INPUT invariants that makes the recorded manual checks
 * genuinely runnable after a fresh seed. It deliberately does NOT run classification to
 * make itself pass: `classification_run`, `day_classification`,
 * `person_day_classification`, `midnight_ph_decision` and the two phase-4 queue kinds
 * must stay empty for the operator/run to produce. That is repair scope 1 in the
 * handoff, and its own case below refuses a fix that "cheats" by pre-inserting outcomes.
 *
 * ## The six dimensions (one case each, so a red report names what is missing)
 *
 *   1. the active system rule set is effective for BOTH May and July 2026, via the real
 *      activation path (no direct `status = 'active'` insert) — spec §6 line 351;
 *   2. a selectable Cementra department carries May 2026 attendance inputs (the
 *      classification run and T-1 read them);
 *   3. a selectable JPMC department carries July 2026 attendance inputs;
 *   4. an authored midnight/PH-crossing night exists in May source data and resolves
 *      through the roster and the client's holiday recognition (`gate.md` §3 item 3);
 *   5. عتويل's two simultaneous May contracts carry DISTINCT attendance inputs, enough
 *      for T-4's two contract rows and the person-day reconciliation (D2);
 *   6. re-seeding leaves the historical witness ids / counts / content stable, and the
 *      seed pre-inserts NO phase-4 outcomes.
 *
 * ## Judgment calls (recorded for the orchestrator; the source docs are ambiguous)
 *
 * - "Cementra main" in `gate.md` §3 item 1 and "Cementra main" in spec §6 line 351 name
 *   a CORPUS unit (`05-cementra-main`), while the DB seed is organised by SITE. The
 *   strongest sourced invariant is site-grained: a CEM `department` that is open during
 *   May and has May `attendance_record` rows. This file pins that and does not invent a
 *   department code or a record count the docs do not require.
 * - "عثويل's two simultaneous May contracts" is the seed witness A2
 *   (`witnesses.ts`/`witness-persons.ts`, contracts n:1 and n:2, `2026-05-01` →
 *   `2026-07-01`). The query is scoped by `witnessPersonId(WITNESS_KEYS.a2_atwil)`, not
 *   by name, because `packages/seed-data`'s `LAST` list can also generate an unrelated
 *   person whose name ends in «عتويل».
 * - "resolves through roster/holiday context" is pinned as: at least one May crossing
 *   whose entry day `rostering_day()` actually covers (a non-null `day_kind`) AND whose
 *   entry day or next day is a `holiday` the contract's client recognises. That is the
 *   roster+holiday machinery the second pass reads, without pinning an invented date.
 * - The effective-date case asserts `activated_by`/`activated_at` are set as well as the
 *   effective window, so a fix that loops around the activation service with a raw
 *   `INSERT ... status = 'active'` cannot make this green. The freeze trigger (0006)
 *   permits moving a lifecycle column such as `effective_from` on an active set, so
 *   threading a historical date through activation is a legitimate repair.
 *
 * RED ON `5eeb3ee`: dimensions 1–5 fail (no May/July data, `effective_from` is the run
 * date); dimension 6 fails on its own floors. Dimension 7 (no pre-inserted outcomes) is
 * a guard that is green today and must STAY green.
 */

const CEM = `site_id = '${siteId('CEM')}'`
const JPMC = `site_id = '${siteId('JPMC')}'`

/** Scoped `attendance_record` fingerprint: row count plus an id-and-value digest. */
type Fingerprint = { count: number; digest: string }

async function attendanceFingerprint(where: string, params: unknown[] = []): Promise<Fingerprint> {
  const { rows } = await ownerPool().query<{ n: string; digest: string | null }>(
    `SELECT count(*)::text AS n,
            md5(string_agg(id || '|' || entry_date::text || '|' || payable_seconds::text,
                           ',' ORDER BY id)) AS digest
       FROM attendance_record
      WHERE ${where}`,
    params,
  )
  return { count: Number(rows[0]?.n ?? -1), digest: rows[0]?.digest ?? 'none' }
}

/** The May crossings' pairs, fingerprinted on their own ids and instants. */
async function crossingFingerprint(): Promise<Fingerprint> {
  const { rows } = await ownerPool().query<{ n: string; digest: string | null }>(
    `SELECT count(*)::text AS n,
            md5(string_agg(pp.id || '|' || pp.entry_date::text || '|' || pp.duration_seconds::text,
                           ',' ORDER BY pp.id)) AS digest
       FROM attendance_record ar
       JOIN punch_pair pp ON pp.id = ar.punch_pair_id
      WHERE ar.entry_date BETWEEN DATE '2026-05-01' AND DATE '2026-05-31'
        AND pp.crosses_midnight`,
  )
  return { count: Number(rows[0]?.n ?? -1), digest: rows[0]?.digest ?? 'none' }
}

const ATWIL = witnessPersonId(WITNESS_KEYS.a2_atwil)

async function atwilFingerprint(): Promise<{
  contracts: number
  may: Fingerprint
  sharedDates: number
}> {
  const { rows } = await ownerPool().query<{
    contracts: string
    shared_dates: string
  }>(
    `SELECT
       (SELECT count(*)::text
          FROM employment_contract
         WHERE person_id = $1
           AND effective_from <= DATE '2026-05-31'
           AND (effective_to IS NULL OR effective_to > DATE '2026-05-01')) AS contracts,
       (SELECT count(*)::text FROM (
          SELECT ar.entry_date
            FROM attendance_record ar
            JOIN employment_contract ec ON ec.id = ar.employment_contract_id
           WHERE ec.person_id = $1
             AND ar.entry_date BETWEEN DATE '2026-05-01' AND DATE '2026-05-31'
           GROUP BY ar.entry_date
          HAVING count(DISTINCT ar.employment_contract_id) >= 2
        ) shared) AS shared_dates`,
    [ATWIL],
  )
  return {
    contracts: Number(rows[0]?.contracts ?? -1),
    may: await attendanceFingerprint(
      `person_id = $1 AND entry_date BETWEEN DATE '2026-05-01' AND DATE '2026-05-31'`,
      [ATWIL],
    ),
    sharedDates: Number(rows[0]?.shared_dates ?? -1),
  }
}

async function witnessFingerprint(): Promise<{
  mayCem: Fingerprint
  julyJpmc: Fingerprint
  crossings: Fingerprint
  atwil: { contracts: number; may: Fingerprint; sharedDates: number }
}> {
  return {
    mayCem: await attendanceFingerprint(
      `entry_date BETWEEN DATE '2026-05-01' AND DATE '2026-05-31' AND ${CEM}`,
    ),
    julyJpmc: await attendanceFingerprint(
      `entry_date BETWEEN DATE '2026-07-01' AND DATE '2026-07-31' AND ${JPMC}`,
    ),
    crossings: await crossingFingerprint(),
    atwil: await atwilFingerprint(),
  }
}

describe('P4 · the dev seed carries the historical May/July gate witnesses', () => {
  describe('read-only historical witnesses', () => {
    seedOnceForFile(seedAll, 300_000)

    it('the active system rule set is effective for May AND July 2026, through activation', async () => {
      const { rows } = await ownerPool().query<{
        n: string
        covers_may: boolean
        covers_july: boolean
        activated: boolean
      }>(
        `SELECT count(*)::text AS n,
                bool_and(effective_from <= DATE '2026-05-01') AS covers_may,
                bool_and(effective_to IS NULL OR effective_to > DATE '2026-07-31') AS covers_july,
                bool_and(activated_by IS NOT NULL AND activated_at IS NOT NULL) AS activated
           FROM rule_set
          WHERE kind = 'system' AND status = 'active'`,
      )
      const row = rows[0]
      expect(Number(row?.n), 'no ACTIVE system rule set, or more than one').toBe(1)
      expect(
        row?.covers_may,
        'the active system rule set is not effective by 2026-05-01 — the May `classification_run` resolves no rules',
      ).toBe(true)
      expect(
        row?.covers_july,
        'the active system rule set does not remain effective through July 2026 — the July run resolves no rules',
      ).toBe(true)
      expect(
        row?.activated,
        'the active system rule set has no activation actor/timestamp — it was forced active, not activated',
      ).toBe(true)
    })

    it('a selectable Cementra department carries May 2026 attendance inputs', async () => {
      const { rows } = await ownerPool().query<{ records: number; departments: number }>(
        `SELECT count(*)::int AS records,
                count(DISTINCT ar.department_id)::int AS departments
           FROM attendance_record ar
           JOIN site s ON s.id = ar.site_id
           JOIN department d ON d.id = ar.department_id
          WHERE s.id = '${siteId('CEM')}'
            AND ar.entry_date BETWEEN DATE '2026-05-01' AND DATE '2026-05-31'
            AND d.closed_on IS NULL
            AND d.opened_on <= DATE '2026-05-31'`,
      )
      const row = rows[0]
      expect(
        Number(row?.departments),
        'Cementra has no open department with May 2026 attendance — the run/T-1 scenario does not exist',
      ).toBeGreaterThan(0)
      expect(
        Number(row?.records),
        'the selectable Cementra department has no May 2026 attendance records',
      ).toBeGreaterThan(0)
    })

    it('a selectable JPMC department carries July 2026 attendance inputs', async () => {
      const { rows } = await ownerPool().query<{ records: number; departments: number }>(
        `SELECT count(*)::int AS records,
                count(DISTINCT ar.department_id)::int AS departments
           FROM attendance_record ar
           JOIN site s ON s.id = ar.site_id
           JOIN department d ON d.id = ar.department_id
          WHERE s.id = '${siteId('JPMC')}'
            AND ar.entry_date BETWEEN DATE '2026-07-01' AND DATE '2026-07-31'
            AND d.closed_on IS NULL
            AND d.opened_on <= DATE '2026-07-31'`,
      )
      const row = rows[0]
      expect(
        Number(row?.departments),
        'JPMC has no open department with July 2026 attendance — the run/T-1 scenario does not exist',
      ).toBeGreaterThan(0)
      expect(
        Number(row?.records),
        'the selectable JPMC department has no July 2026 attendance records',
      ).toBeGreaterThan(0)
    })

    it('the authored May midnight/PH crossing exists and resolves through roster and holiday context', async () => {
      const { rows } = await ownerPool().query<{
        crossings: string
        roster_ok: string
        holiday_ok: string
      }>(
        `WITH crossing AS (
           SELECT ar.id, ar.employment_contract_id AS contract_id, ar.entry_date AS entry
             FROM attendance_record ar
             JOIN punch_pair pp ON pp.id = ar.punch_pair_id
            WHERE ar.entry_date BETWEEN DATE '2026-05-01' AND DATE '2026-05-31'
              AND pp.crosses_midnight
         ), roster_ok AS (
           SELECT c.id FROM crossing c
            WHERE EXISTS (
              SELECT 1 FROM rostering_day(ARRAY[c.contract_id], c.entry, c.entry) rd
               WHERE rd.day_kind IS NOT NULL
            )
         ), holiday_ok AS (
           SELECT c.id FROM crossing c
             JOIN employment_contract ec ON ec.id = c.contract_id
             JOIN site s ON s.id = ec.site_id
             JOIN commercial_contract cc ON cc.client_id = s.client_id
             JOIN holiday h ON h.date IN (c.entry, c.entry + 1)
             JOIN client_holiday_recognition chr
               ON chr.commercial_contract_id = cc.id
              AND chr.holiday_id = h.id
              AND chr.recognised
         )
         SELECT (SELECT count(*)::text FROM crossing) AS crossings,
                (SELECT count(*)::text FROM roster_ok) AS roster_ok,
                (SELECT count(*)::text FROM holiday_ok) AS holiday_ok`,
      )
      const row = rows[0]
      expect(
        Number(row?.crossings),
        'the dev seed has no May 2026 midnight-crossing source input — the authored PH-crossing witness is absent',
      ).toBeGreaterThan(0)
      expect(
        Number(row?.roster_ok),
        'a May crossing exists but no crossing resolves through `rostering_day` (no real roster context)',
      ).toBeGreaterThan(0)
      expect(
        Number(row?.holiday_ok),
        'a May crossing exists but none sits against a holiday the contract client recognises — the PH half is missing',
      ).toBeGreaterThan(0)
    })

    it('عتويل’s two simultaneous May contracts carry distinct attendance inputs', async () => {
      const contracts = await ownerPool().query<{ n: string }>(
        `SELECT count(*)::text AS n
           FROM employment_contract
          WHERE person_id = $1
            AND effective_from <= DATE '2026-05-31'
            AND (effective_to IS NULL OR effective_to > DATE '2026-05-01')`,
        [ATWIL],
      )
      expect(
        Number(contracts.rows[0]?.n),
        'the A2 witness does not hold exactly two simultaneous May 2026 contracts',
      ).toBe(2)

      const { rows } = await ownerPool().query<{ with_records: string; shared_dates: string }>(
        `SELECT
           (SELECT count(DISTINCT ar.employment_contract_id)::text
              FROM attendance_record ar
              JOIN employment_contract ec ON ec.id = ar.employment_contract_id
             WHERE ec.person_id = $1
               AND ar.entry_date BETWEEN DATE '2026-05-01' AND DATE '2026-05-31') AS with_records,
           (SELECT count(*)::text FROM (
              SELECT ar.entry_date
                FROM attendance_record ar
                JOIN employment_contract ec ON ec.id = ar.employment_contract_id
               WHERE ec.person_id = $1
                 AND ar.entry_date BETWEEN DATE '2026-05-01' AND DATE '2026-05-31'
               GROUP BY ar.entry_date
              HAVING count(DISTINCT ar.employment_contract_id) >= 2
            ) shared) AS shared_dates`,
        [ATWIL],
      )
      expect(
        Number(rows[0]?.with_records),
        'عتويل’s two May contracts do not BOTH carry May attendance — T-4 has no second contract row to reconcile',
      ).toBe(2)
      expect(
        Number(rows[0]?.shared_dates),
        'no May day has attendance from both of عتويل’s contracts — the person-day reconciliation has no cross-contract day',
      ).toBeGreaterThan(0)
    })
  })

  describe('the historical fixtures remain idempotent', () => {
    beforeEach(async () => {
      // The historical source witnesses are owned by phase 3. The full dev seed is exercised
      // by the read-only witness setup above; this idempotency check should stop at its owner.
      await seedThrough('p3')
    }, 300_000)

    it('re-seeding leaves the historical witness ids, counts and content stable', async () => {
      const before = await witnessFingerprint()

      // The floors are taken on the FIRST seed: two empty fingerprints compare equal, so
      // without these a seed carrying no historical witness at all would pass this case.
      expect(before.mayCem.count, 'no May Cementra attendance to fingerprint').toBeGreaterThan(0)
      expect(before.julyJpmc.count, 'no July JPMC attendance to fingerprint').toBeGreaterThan(0)
      expect(before.crossings.count, 'no May crossing to fingerprint').toBeGreaterThan(0)
      expect(before.atwil.contracts, 'عتويل holds no two May contracts to fingerprint').toBe(2)
      expect(before.atwil.may.count, 'عتويل has no May attendance to fingerprint').toBeGreaterThan(0)

      await seedThrough('p3')
      const after = await witnessFingerprint()

      expect(
        after,
        'a second `pnpm db:seed` moved a witness id, count or value — the historical fixtures are not idempotent',
      ).toEqual(before)
      // The body runs a second full seedAll(), like its beforeEach: same 300 s budget. The seed drives
      // approvals through the engine since PD-650/656 (snapshots + fingerprints), so it outgrew 30 s under load.
    }, 300_000)

    afterAll(async () => {
      await truncateAll()
    })
  })

  describe('the historical seed leaves Phase-4 outcomes for the operator to produce', () => {
    seedOnceForFile(seedAll, 300_000)

    it('the seed pre-inserts NO Phase-4 classification outcomes FOR THE WITNESSES', async () => {
      // P5-T30a: the phase-5 walk DEV SEED legitimately classifies its own walk cohorts (a
      // seeded two-contract person's primary department must HAVE been run for gate.md §3
      // item 3, and the operator's P-2 run needs grids). Those outcomes are not this case's
      // subject. What this case still guarantees — and what the P4-T14 repair was about — is
      // that the HISTORICAL WITNESSES (May Cementra A2, July JPMC A4) carry NO pre-inserted
      // classification, so the operator's own May/July run is still the thing that produces
      // their outcomes. The assertion is scoped to those subjects, not deleted.
      const A2_MAY_A = witnessContractId(WITNESS_KEYS.a2_atwil, 1)
      const A2_MAY_B = witnessContractId(WITNESS_KEYS.a2_atwil, 2)
      const A4_JPMC = witnessContractId(`${WITNESS_KEYS.a4_cross_site}:1`, 2)
      const witnessContracts = [A2_MAY_A, A2_MAY_B, A4_JPMC]
      const witnessPersons = [
        witnessPersonId(WITNESS_KEYS.a2_atwil),
        witnessPersonId(`${WITNESS_KEYS.a4_cross_site}:1`),
      ]
      const { rows } = await ownerPool().query<{
        runs: number
        days: number
        person_days: number
        decisions: number
        classification_items: number
      }>(
        `SELECT
           (SELECT count(*)::int FROM classification_run
             WHERE scope_ref = ANY($1::text[]) OR scope_ref = ANY($2::text[])) AS runs,
           (SELECT count(*)::int FROM day_classification
             WHERE employment_contract_id = ANY($1::text[])) AS days,
           (SELECT count(*)::int FROM person_day_classification
             WHERE person_id = ANY($2::text[])) AS person_days,
           (SELECT count(*)::int FROM midnight_ph_decision) AS decisions,
           (SELECT count(*)::int FROM review_queue_item
             WHERE kind IN ('midnight_ph_choice', 'unauthorised_overtime')
               AND (person_id = ANY($2::text[])
                    OR subject_ref->>'employment_contract_id' = ANY($1::text[]))) AS classification_items`,
        [witnessContracts, witnessPersons],
      )
      const row = rows[0]
      expect(Number(row?.runs), 'a seeded classification_run for a witness — the operator/run must produce it').toBe(0)
      expect(Number(row?.days), 'a seeded day_classification for a witness — the operator/run must produce it').toBe(0)
      expect(
        Number(row?.person_days),
        'a seeded person_day_classification for a witness — the operator/run must produce it',
      ).toBe(0)
      expect(
        Number(row?.decisions),
        'a seeded midnight_ph_decision — the operator must make the choice',
      ).toBe(0)
      expect(
        Number(row?.classification_items),
        'seeded classification queue items for a witness — the run must open them',
      ).toBe(0)
    })
  })

  describe('the window normalization audit remains idempotent', () => {
    beforeEach(async () => {
      // The normalization and its audit live in the reference prefix; the large phase-5/7
      // runtime walks are unrelated to this audit witness.
      await seedThrough('p0')
    }, 300_000)

    it('the window normalisation is audited exactly once, continuous with the activation', async () => {
      const systemSetId = seedId('rule_set', 'system-v1')

      const normalisations = async () =>
        (
          await ownerPool().query<{
            actor_id: string | null
            after_effective_from: string | null
            after_effective_to: string | null
            before_effective_from: string | null
          }>(
            `SELECT actor_id,
                    after->>'effective_from' AS after_effective_from,
                    after->>'effective_to' AS after_effective_to,
                    before->>'effective_from' AS before_effective_from
               FROM audit_event
              WHERE entity_type = 'rule_set' AND entity_id = $1 AND action = 'update'`,
            [systemSetId],
          )
        ).rows

      const updates = await normalisations()
      expect(
        updates,
        'the seeded window normalisation was not audited exactly once — the trail and the row disagree',
      ).toHaveLength(1)
      const update = updates[0]
      expect(update?.actor_id, 'the normalisation was not attributed to the reserved `system` actor').toBe('system')
      expect(update?.after_effective_from).toBe('2026-01-01')
      expect(update?.after_effective_to, 'the normalised window is not open-ended').toBeNull()

      const { rows: activations } = await ownerPool().query<{ after_effective_from: string | null }>(
        `SELECT after->>'effective_from' AS after_effective_from
           FROM audit_event
          WHERE entity_type = 'rule_set' AND entity_id = $1 AND action = 'activate'`,
        [systemSetId],
      )
      expect(
        activations,
        'the system set carries no activation event to be continuous with',
      ).toHaveLength(1)
      expect(
        update?.before_effective_from,
        "the normalisation's before is not the activation's after — the audit trail is discontinuous",
      ).toBe(activations[0]?.after_effective_from)

      // The early-return path a second seed takes must not re-audit a write it did not perform.
      await seedThrough('p0')
      expect(
        await normalisations(),
        'a second seed re-audited a normalisation it did not perform — the no-op is not audited',
      ).toHaveLength(1)
    })

    afterAll(async () => {
      await truncateAll()
    })
  })
})
