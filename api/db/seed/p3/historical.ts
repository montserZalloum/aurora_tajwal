import { WITNESS_KEYS, witnessContractId } from '../p1/witnesses.js'
import { ownerPool } from '../owner-pool.js'
import { SEED_ACTOR, attendanceRecordId, punchPairId } from './keys.js'

/**
 * `loadHistoricalWitnesses()` — the SOURCE rows behind the phase-4 gate's manual checklist
 * (`docs/phases/phase-4-classification/gate.md` §3), whose scenarios the generated August
 * month never contained: May 2026 Cementra (items 1/2/3/5) and July 2026 JPMC (item 1's
 * second half, D1). The 15 Sep 2026 gate was RED for exactly this gap
 * (`docs/handoffs/2026-09-15-p4-t14-gate.md`, repair scope 1): a fresh `pnpm db:seed`
 * produced only آب 2026, so «run May for Cementra» and «July for JPMC» had no data at all
 * and the Atwil/T-4 and authored-PH-crossing checks could not run.
 *
 * WHAT THIS IS, AND WHAT IT DELIBERATELY IS NOT. Every row below is a SOURCE input — a
 * punch pair, or a totals-only day — whose downstream classification is produced by the
 * phase-4 RUN, never by the seed. `classification_run`, `day_classification`,
 * `person_day_classification`, `midnight_ph_decision` and the two classification queue
 * kinds stay EMPTY after a seed; `gates/p4/dev-seed-historical-witnesses.spec.ts` pins
 * that, and its comment (`its case 7`) says why. A seed that pre-inserted outcomes would
 * make the manual workflow look runnable while proving nothing.
 *
 * THE POPULATION IS DELIBERATELY TINY. Two of عتويل's A2 contracts (`p1/witness-persons.ts`)
 * carry the May Cementra half — a timed midnight-crossing night plus two further segments, on
 * SHARED entry dates across the two contracts, which is what T-4's two-contract reconciliation
 * (D2) needs to read. A4's cross-site JPMC contract carries the July half. Nothing else in
 * the corpus is touched: the generated آب 2026 month is left exactly as `p3/month.ts` wrote
 * it (6,067 `attendance_record` rows), because the only thing the red contract asks for is
 * the minimum historical source evidence, not a second generated month.
 *
 * THE MIDNIGHT CROSSING IS A REAL ONE, ON A REAL ROSTER DAY, AGAINST A REAL HOLIDAY. The
 * authored night is عتويل's A2 contract n:1 on 2026-05-24, 18:00 → 2026-05-25 06:00
 * (Asia/Amman): `punch_pair.crosses_midnight` is a GENERATED column (0300) and computes
 * TRUE from those two instants. 2026-05-24 is a `work` day for that contract's own
 * assignment (`rostering_day()`), so the crossing resolves through real roster context, and
 * 2026-05-25 is عيد الاستقلال — a holiday CEM's client CL-01 recognises
 * (`client_holiday_recognition`). The gate's authored-crossing query joins all three; none
 * of the three is spoofed here.
 *
 * EVIDENCE SHAPES, per `0300`/`0301`:
 *   - the crossing is a MANUAL punch pair (PD-12/PD-108): `pairing_method = 'manual'`,
 *     NULL event ids, real `in_at`/`out_at`, and the `attendance_record` carries
 *     `punch_pair_id` AND the two `manual_*_at` instants (`p3/month.ts`'s `pushManual()`
 *     shape, reused rather than reinvented);
 *   - **PD-673 R1/R4: THERE IS NO LONGER A TOTALS-ONLY SHAPE.** This file used to seed six of
 *     them (spec §8's «a day sum with no clock times, `times_unknown = true`, no pair») — the
 *     state R4 retires, whose old witness is a day state and not a record. They are gone rather
 *     than converted: a day that says «8 h, nobody says when» is the ambiguity the segment
 *     model exists to remove, so leaving a seedable version of it would teach a reader to
 *     expect it. Each such day is now a real segment with a real window, and
 *     `times_unknown` is written FALSE everywhere. `source_flag = 'يدوي'` throughout: these
 *     are a supervisor's imported tally, not a device read.
 * `payable_seconds` is written with `tajwal.payable_recompute = on` declared once for the
 * whole transaction — PD-110's guard (0301) and 0301's own «option (b)» for a batch — the
 * same standing-in-for-the-payable-layer the month loader does, not a bypass.
 *
 * DETERMINISM. Every id is `p3/keys.ts`'s derived `attendanceRecordId`/`punchPairId`; every
 * instant is a literal Amman wall-clock string with an explicit `+03:00` offset (Jordan is
 * fixed UTC+3); nothing calls `ulid()`, `Math.random()`, `Date.now()` or `now()`. A second
 * `pnpm db:seed` is a no-op (`ON CONFLICT (id) DO NOTHING`), so the witness ids, instants
 * and counts are stable — the property `gates/p4/dev-seed-historical-witnesses.spec.ts`'s
 * fingerprint case and `gates/p3/seed-idempotent.spec.ts` both check.
 */

const AMMAN_OFFSET = '+03:00'
const HOUR = 3600

const A2 = WITNESS_KEYS.a2_atwil
/** عتويل's two simultaneous May Cementra contracts — `witness-persons.ts` n:1 and n:2. */
const A2_MAY_A = witnessContractId(A2, 1)
const A2_MAY_B = witnessContractId(A2, 2)
/** A4's first cross-site man: his n:2 contract is the JPMC one («billed at Cementra, paid
 *  from another site entirely» — the reason the July JPMC scenario has a witness at all). */
const A4_JPMC = witnessContractId(`${WITNESS_KEYS.a4_cross_site}:1`, 2)

/** The authored crossing's own two instants (see the header): 18:00 → 06:00, next day. */
const CROSSING_ENTRY_DATE = '2026-05-24'
const CROSSING_IN_AT = `${CROSSING_ENTRY_DATE}T18:00:00${AMMAN_OFFSET}`
const CROSSING_OUT_AT = `2026-05-25T06:00:00${AMMAN_OFFSET}`
const CROSSING_SECONDS = 12 * HOUR
/** An ordinary Cementra work day (spec §8) — the roster's own 8 h, now as a real window. */
const ORDINARY_DAY_SECONDS = 8 * HOUR

type ContractRow = {
  id: string
  personId: string
  siteId: string
  departmentId: string
}

/** The contract's OWN person/site/department, read back from the row `p1/persons.ts` wrote
 *  — never re-derived, for the reason `p3/month.ts`'s own `loadContracts()` comment gives. */
async function loadContract(id: string): Promise<ContractRow> {
  const { rows } = await ownerPool().query<{
    id: string
    person_id: string
    site_id: string
    department_id: string | null
  }>(
    `SELECT ec.id, ec.person_id, ec.site_id, ec.department_id
       FROM employment_contract ec
      WHERE ec.id = $1`,
    [id],
  )
  const row = rows[0]
  if (!row) {
    throw new Error(
      `historical witnesses: no employment_contract ${id} — did phase 1 (the witnesses) run first?`,
    )
  }
  if (!row.department_id) {
    throw new Error(
      `historical witnesses: contract ${id} carries no department_id — every historical row ` +
        'must carry the real department relationship (the gate joins it)',
    )
  }
  return {
    id: row.id,
    personId: row.person_id,
    siteId: row.site_id,
    departmentId: row.department_id,
  }
}

/**
 * ONE ATTENDED DAY, as PD-673 R1 writes it: two instants, a derived length, and the record
 * behind it. There is no longer a `TotalsPlan` arm — a totals-only day is a
 * `times_unknown` row with no segment behind it, and R4 retires the whole state (its witness
 * is a day state, not a record). The six such rows this file used to seed are gone rather
 * than converted, because «worked 8 h, nobody says when» is precisely the ambiguity the model
 * removes; a seeded day that stays ambiguous teaches a reader to expect it.
 */
type TimedPlan = {
  contract: ContractRow
  entryDate: string
  inAt: string
  outAt: string
  durationSeconds: number
}

/**
 * The May Cementra half: the authored crossing plus two more segments on the SHARED entry
 * dates, so both of عتويل's contracts still reconcile (T-4/D2).
 *
 * **THE SEGMENT PLACEMENT IS NOT ARBITRARY.** The old totals rows sat on 2026-05-26 with no
 * instants, and a derived 8 h window there would have landed on 12:00→20:00 — overlapping the
 * crossing on the same person-day, which 1151's exclusion constraint correctly refuses. Each
 * day therefore gets its own non-overlapping window, and the shared dates are what make the
 * two-contract reconciliation worth asserting.
 */
function mayPlans(a: ContractRow, b: ContractRow): TimedPlan[] {
  return [
    {
      contract: a,
      entryDate: CROSSING_ENTRY_DATE,
      inAt: CROSSING_IN_AT,
      outAt: CROSSING_OUT_AT,
      durationSeconds: CROSSING_SECONDS,
    },
    { contract: a, entryDate: '2026-05-26', inAt: '2026-05-26T06:00:00+03:00', outAt: '2026-05-26T14:00:00+03:00', durationSeconds: ORDINARY_DAY_SECONDS },
    // B's HALF OF THE CROSS-CONTRACT DAYS, and the reason these two contracts exist together.
    // T-4 reconciles a person-MONTH across the contracts a person holds, and the only thing
    // that exercises it is a day BOTH contracts carry attendance on — so the two days below
    // are the witness, not filler. They were here before the cut-over: on `cfa01019` these were
    // `totals` rows for `b` on 2026-05-24 and 2026-05-26, and converting them to segment-backed
    // plans moved `b` to 05-27, which quietly left contract B with no shared day at all. The
    // gate's read-only witness caught it the moment the payroll refusal that had been masking
    // the whole file was fixed.
    //
    // R7 (1151) is why the hours are what they are and not a copy of A's: one person's
    // effective segments never overlap, so B works the hours A does not. On 2026-05-24 A is on
    // the crossing night 18:00 → 06:00, so B takes 06:00–14:00; on 2026-05-26 A takes
    // 06:00–14:00, so B takes 14:00–22:00. Same person, same day, two contracts, no overlap —
    // which is the whole claim the witness exists to make.
    { contract: b, entryDate: CROSSING_ENTRY_DATE, inAt: '2026-05-24T06:00:00+03:00', outAt: '2026-05-24T14:00:00+03:00', durationSeconds: ORDINARY_DAY_SECONDS },
    { contract: b, entryDate: '2026-05-26', inAt: '2026-05-26T14:00:00+03:00', outAt: '2026-05-26T22:00:00+03:00', durationSeconds: ORDINARY_DAY_SECONDS },
  ]
}

/** The July JPMC half: a small span of segments inside JPMC-D01's own roster work days. */
function julyPlans(jpmc: ContractRow): TimedPlan[] {
  // 08:00 → 16:00 IS the 8 h the roster asked for, and the two have to agree:
  // `punch_pair_duration_is_exact` CHECKs `duration_seconds` against the instants, so a
  // window and a length written by hand drift apart the moment one of them is edited.
  return ['2026-07-12', '2026-07-13', '2026-07-14'].map((entryDate) => ({
    contract: jpmc,
    entryDate,
    inAt: `${entryDate}T08:00:00+03:00`,
    outAt: `${entryDate}T16:00:00+03:00`,
    durationSeconds: ORDINARY_DAY_SECONDS,
  }))
}

async function insertPunchPairs(timed: readonly TimedPlan[]): Promise<void> {
  if (timed.length === 0) return
  await ownerPool().query(
    // `crosses_midnight` is GENERATED (0300) — never written. NULL event ids and NULL
    // `*_event_punched_at` are PD-12/PD-108's manual pair; `created_at` is `out_at`, the
    // instant the supervisor's typed out-time closes it.
    // origin (PD-673 R1, WS-B): every row here is a manual from-to with no record
    // behind it yet -- these ARE the Cementra/JPMC historical witnesses, and none of them
    // is an accepted roster suggestion, so the mapping's flag branch cannot fire and the
    // origin is supervisor_typed without asking. Written through the same CASE as
    // month.ts rather than hardcoded, so the seed and segments/origin.ts cannot drift.
    //
    // PD-673 R1/R5: A `supervisor_typed` SEGMENT MUST RECORD WHO ACCEPTED IT once the
    // cut-over date is set (`punch_pair_acceptance_is_recorded`, 1150:154-160 — a trigger
    // rather than a CHECK, so pre-cut-over rows keep updating). The acceptor is the seed's
    // supervisor user of each contract's legal entity, resolved per row in the SELECT, and
    // `accepted_at` is the pair's own `out_at` — the instant the typed out-time closed it,
    // which is the same reading as `created_at` above.
    `INSERT INTO punch_pair
       (id, in_at, out_at, entry_date, duration_seconds, pairing_method, origin, confidence,
        person_id, employment_contract_id, created_by, created_at, accepted_by, accepted_at,
        legal_entity_id)
     SELECT r.id, r.in_at::timestamptz, r.out_at::timestamptz, r.entry_date::date,
            r.duration_seconds, 'manual',
            CASE
              WHEN EXISTS (SELECT 1 FROM attendance_record ar
                            WHERE ar.punch_pair_id = r.id AND ar.source_flag = 'مقترح')
                THEN 'roster_suggestion_accepted'
              ELSE 'supervisor_typed'
            END,
            'manual', r.person_id, r.contract_id, $8,
            r.out_at::timestamptz,
            (SELECT ua.id FROM user_account ua
               JOIN employment_contract ec ON ec.legal_entity_id = ua.legal_entity_id
              WHERE ec.id = r.contract_id AND ua.realm = 'staff' AND ua.status = 'active'
              ORDER BY ua.created_at LIMIT 1),
            r.out_at::timestamptz,
            (SELECT ec.legal_entity_id FROM employment_contract ec WHERE ec.id = r.contract_id)
       FROM unnest($1::text[], $2::timestamptz[], $3::timestamptz[], $4::date[], $5::int[],
                   $6::text[], $7::text[])
            AS r(id, in_at, out_at, entry_date, duration_seconds, person_id, contract_id)
     ON CONFLICT (id) DO NOTHING`,
    [
      timed.map((p) => punchPairId(p.contract.id, p.entryDate)),
      timed.map((p) => p.inAt),
      timed.map((p) => p.outAt),
      timed.map((p) => p.entryDate),
      timed.map((p) => p.durationSeconds),
      timed.map((p) => p.contract.personId),
      timed.map((p) => p.contract.id),
      SEED_ACTOR,
    ],
  )
}

async function insertAttendanceRecords(timed: readonly TimedPlan[]): Promise<void> {
  if (timed.length === 0) return

  // One shape, one statement. `times_unknown` is written FALSE and unconditionally (R4: the
  // state is retired — its old witness is a day state, not a record), and `device_seconds` is
  // the segment's own length (R3), where the old totals arm wrote a flat 0 beside a real
  // payable number and no pair at all.
  const ids = timed.map((p) => attendanceRecordId(p.contract.id, p.entryDate))
  const personIds = timed.map((p) => p.contract.personId)
  const contractIds = timed.map((p) => p.contract.id)
  const siteIds = timed.map((p) => p.contract.siteId)
  const departmentIds = timed.map((p) => p.contract.departmentId)
  const entryDates = timed.map((p) => p.entryDate)
  const pairIds = timed.map((p) => punchPairId(p.contract.id, p.entryDate))
  const manualInAts = timed.map((p) => p.inAt)
  const manualOutAts = timed.map((p) => p.outAt)
  // The instant a person would have captured it: a manual entry closes at its own out-time.
  const capturedAts = timed.map((p) => p.outAt)

  const client = await ownerPool().connect()
  try {
    await client.query('BEGIN')
    // PD-110: `payable_seconds` is refused outside a transaction that has declared the
    // payable layer — declared once for the whole batched insert (0301's option (b)).
    await client.query(`SELECT set_config('tajwal.payable_recompute', 'on', true)`)
    await client.query(
      `INSERT INTO attendance_record
         (id, person_id, employment_contract_id, site_id, department_id, entry_date,
          device_seconds, payable_seconds, source_flag, suggested_seconds, punch_pair_id,
          manual_in_at, manual_out_at, times_unknown, captured_at, created_by, created_at,
          updated_at)
       SELECT r.id, r.person_id, r.contract_id, r.site_id, r.department_id, r.entry_date::date,
              r.payable_seconds, r.payable_seconds, 'يدوي', NULL, r.punch_pair_id,
              r.manual_in_at::timestamptz, r.manual_out_at::timestamptz, false,
              r.captured_at::timestamptz, $12, r.captured_at::timestamptz,
              r.captured_at::timestamptz
         FROM unnest($1::text[], $2::text[], $3::text[], $4::text[], $5::text[], $6::date[],
                     $7::int[], $8::text[], $9::timestamptz[], $10::timestamptz[], $11::timestamptz[])
              AS r(id, person_id, contract_id, site_id, department_id, entry_date,
                   payable_seconds, punch_pair_id, manual_in_at, manual_out_at, captured_at)
       -- RE-012/0724, same reasoning as p3/month.ts's loader: a re-seed's row already
       -- exists, possibly in a month a later seed phase has since closed, and 0724's
       -- BEFORE INSERT guard fires per row before the ON CONFLICT clause is consulted.
       -- Filtering the existing id out of the SELECT keeps this file's own promised
       -- idempotency (see this file's header comment) true under the new trigger.
       WHERE NOT EXISTS (SELECT 1 FROM attendance_record ar WHERE ar.id = r.id)
       ON CONFLICT (id) DO NOTHING`,
      [
        ids,
        personIds,
        contractIds,
        siteIds,
        departmentIds,
        entryDates,
        timed.map((p) => p.durationSeconds),
        pairIds,
        manualInAts,
        manualOutAts,
        capturedAts,
        SEED_ACTOR,
      ],
    )
    await client.query('COMMIT')
  } catch (error) {
    await client.query('ROLLBACK')
    throw error
  } finally {
    client.release()
  }
}

export async function loadHistoricalWitnesses(): Promise<void> {
  const [a2a, a2b, a4Jpmc] = await Promise.all([loadContract(A2_MAY_A), loadContract(A2_MAY_B), loadContract(A4_JPMC)])

  // PD-673 R1: EVERY day here is a segment plus the record behind it. The pairs go in first
  // so `punch_pair` and `attendance_record` land in the same idempotent shape, and so a re-seed
  // that finds the pairs already present still finds the records.
  const all = [...mayPlans(a2a, a2b), ...julyPlans(a4Jpmc)]

  await insertPunchPairs(all)
  await insertAttendanceRecords(all)
}
