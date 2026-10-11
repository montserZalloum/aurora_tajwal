import { createFlipService } from '../../../src/operations/rostering/index.js'
import { SITES } from '@tajwal/seed-data'
import { appPool } from '../../../src/platform/db/pool.js'
import type { WriteContext } from '../../../src/platform/db/repository.js'
import { inTransaction } from '../../../src/platform/db/tx.js'
import { departmentCode } from '../p1/org.js'
import { SEED_ACTOR as P1_SEED_ACTOR, siteId } from '../p1/keys.js'
import { FLIP_SEGMENT_START, SEED_ACTOR, assignmentId, authoredPatternId, seedRowIds } from './keys.js'

/**
 * One open-ended `pattern_assignment` segment per seed contract, from its own
 * `effective_from` — written directly, by SQL — and a second segment from
 * `FLIP_SEGMENT_START` (2026-06-16) for a deterministically-chosen subset, created THROUGH
 * THE FLIP SERVICE so `flip_event` and `transition_day_override` rows exist for R-11 (spec §6).
 *
 * WHY THE SECOND SEGMENT IS SCOPED TO JPMC ONLY. The flip service's `split_at_handover` rule
 * — the cycle default every `cycle_definition` row in this seed carries — re-derives the
 * OUTGOING pattern's shift on the flip date and reads `pattern_day` for it
 * (`flip/transition.ts#computeTransitionDay`): a pattern with no row on that date, or a
 * `rest` row, makes it THROW rather than silently produce a zero. **P3-FIX-02 changed the
 * premise of this paragraph and not its conclusion.** The six non-Phosphate site patterns now
 * span 2026-01-01 → 2026-12-31 (Shutdown 2026-08-01 → 2026-12-31), so they DO have a row on
 * 2026-06-16 — the one-month coverage this header used to cite left six sites with no roster
 * at all in the demo month, which is what phase 3's seeded month found. What still holds is
 * the reason the flip population is JPMC-only: **each of those sites owns exactly one authored
 * pattern**, so a flip there would move a contract onto the roster it is already on, and
 * giving every OTHER contract an `enforced_rest` override
 * just to reach a literal "~30 % of every contract" would flip them onto a pattern that
 * cannot represent anything different from what they already have (each of those sites owns
 * exactly one authored pattern) — a flip that changes nothing is not what spec §6 asks for.
 * REPORTED: the ~30 % here is of JPMC's own population, not of the whole estate.
 *
 * WORKING OUT WHICH CONTRACTS PRODUCE A REAL SPLIT (2026-06-16, a Tuesday — the brief's own
 * challenge). `split_at_handover`'s arithmetic does not care whether the flip date is a
 * "boundary day" of the OUTGOING pattern's own cycle; it only needs that pattern to be
 * WORKING that day, on a shift whose handover falls strictly inside its window
 * (`boundarySplit()`, packages/contracts/src/rostering/shift-type.ts). So the question is
 * simply: which of the eight yearly plans are `work` on 2026-06-16, and on which shift?
 * `cycle.ts#dayAt`'s own index is `mod(daysBetween(anchor, date) - crewOffset, cycleLength)`;
 * `daysBetween('2026-01-04', '2026-06-16') = 163`. Working it out per pattern (anchor
 * 2026-01-04, `fixed_morning`/`fixed_evening` 14-day cycles `[work 7, rest 7]`, `flipping`
 * 28-day cycle `[D12 7, rest 7, N12 7, rest 7]`, crew offsets from `patterns.ts`):
 *
 *   A1 (morning, offset 0):  163 mod 14 =  9 → rest
 *   B1 (morning, offset 7):  156 mod 14 =  2 → work, SH-D12  — SPLITS 6 + 6
 *   A2 (evening, offset 0):  163 mod 14 =  9 → rest
 *   B2 (evening, offset 7):  156 mod 14 =  2 → work, SH-N12  — edge, whole transfer (0 + 12)
 *   A3 (flip,   offset 0):   163 mod 28 = 23 → rest
 *   A4 (flip,   offset 14):  149 mod 28 =  9 → rest
 *   B3 (flip,   offset 21):  142 mod 28 =  2 → work, SH-D12  — SPLITS 6 + 6
 *   B4 (flip,   offset 7):   156 mod 28 = 16 → work, SH-N12  — edge, whole transfer (0 + 12)
 *
 * So B1 and B3 are the Phosphate MORNING patterns working 2026-06-16 — SH-D12 handed over
 * at 12:00, strictly inside its 06:00–18:00 window — and they are the only two of the eight
 * that produce a GENUINE split. A contract outgoing on A1/A2/A3/A4 would make the flip
 * service throw under `split_at_handover` (no shift on a rest day to split), so those are
 * flipped with an EXPLICIT `enforced_rest` override instead — always safe, since it never
 * reads `pattern_day` at all — onto a fixed, always-valid destination.
 *
 * `SEED_ROW_IDS` MAKES THE FLIP REPRODUCIBLE (PD-100): `createFlipService({ ids: seedRowIds,
 * asOf: FLIP_SEGMENT_START })`. `asOf` is PD-101's exception to the forward-only guard — a
 * fixed date, never `today()`, because the seed is RECONSTRUCTING 2026-06-16 as a past
 * decision, not making one on whatever day `pnpm db:seed` happens to run.
 *
 * THE SECOND-RUN GUARD. `flip_event`/`transition_day_override` are append-only by privilege
 * (0200) and `confirmFlip()`'s own writes carry no `ON CONFLICT` — a second `preview()` +
 * `confirm()` for a contract already flipped would find its FIRST segment already closed at
 * `FLIP_SEGMENT_START` (so `valid_from = valid_to` on `findCovering`'s result, or no covering
 * segment at all) and raise. So before calling the service for a contract, this loader
 * derives the SAME `flip_event.id` `confirmFlip()` would mint (`ids.newId('flip_event',
 * '<scope_kind>:<scope_ref>:<effective_from>:<new_pattern_id>')`) and skips the contract
 * outright when that row already exists — `pnpm db:seed` twice finds its own prior work and
 * does nothing more to it, never re-attempts it.
 */

// ------------------------------------------------------------------- pattern lookup

type ContractRow = {
  id: string
  person_id: string
  department_id: string | null
  effective_from: string
  job_number: string
  site_id: string
  site_code: string
}

const SITE_SEED_KEY_BY_ID = new Map(SITES.map((site) => [siteId(site.id), site.id]))

/** `SITE_AUTHORED_PATTERNS` in `patterns.ts`, restated. Duplicated on purpose (this file's
 *  header, and `keys.ts`'s own precedent for `generatedPatternId`): the authored pattern's
 *  identity is a business fact this loader needs to point at, not an implementation detail
 *  of the write path that created it. */
const SITE_AUTHORED_PATTERN: Readonly<Record<string, { code: string; periodStart: string }>> = {
  CEM: { code: 'CEM-D8-A', periodStart: '2026-01-01' },
  GLD: { code: 'GLD-D8-A', periodStart: '2026-01-01' },
  GAS: { code: 'GAS-D8-A', periodStart: '2026-01-01' },
  TAD: { code: 'TAD-D8-A', periodStart: '2026-01-01' },
  AMCO: { code: 'AMCO-HK-A', periodStart: '2026-01-01' },
  ATR: { code: 'ATR-D8-A', periodStart: '2026-01-01' },
  SHD: { code: 'SHD-D10-A', periodStart: '2026-08-01' },
}

const PHOSPHATE_CODES = ['A1', 'A2', 'A3', 'A4', 'B1', 'B2', 'B3', 'B4'] as const

/** Working on 2026-06-16 (per this file's header table) — safe under `split_at_handover`. */
const WORKING_ON_FLIP_DATE = new Set(['B1', 'B2', 'B3', 'B4'])
/** The two that produce a GENUINE split — the anti-degenerate control's own requirement. */
const SPLIT_CAPABLE = new Set(['B1', 'B3'])

/** outgoing → incoming for a `split_at_handover` flip: the crew's OWN offset, day ⇄ night. */
const SAFE_FLIP_TARGET: Readonly<Record<string, string>> = { B1: 'A2', B2: 'A1', B3: 'A4', B4: 'A3' }
/** Any always-valid destination for an `enforced_rest` override (the incoming pattern's own
 *  days are never read by that rule, so which one it is does not matter to the arithmetic). */
const RESTING_FLIP_TARGET = 'B1'

/** A stable, non-cryptographic string hash (FNV-1a) — deterministic, never `Math.random()`
 *  or `Date.now()` (spec's own "a stable hash or modulus" instruction). */
function stableHash(input: string): number {
  let hash = 0x811c9dc5
  for (let i = 0; i < input.length; i += 1) {
    hash ^= input.charCodeAt(i)
    hash = Math.imul(hash, 0x01000193)
  }
  return hash >>> 0
}

async function loadContracts(): Promise<ContractRow[]> {
  // P1 stamps both its EMPLOYEES and corpus witnesses with the reserved seed actor.
  // This persisted provenance keeps operator-added contracts out without losing witnesses.
  const { rows } = await appPool().query<Omit<ContractRow, 'site_code'>>(
    `SELECT ec.id, ec.person_id, ec.department_id, ec.effective_from::text AS effective_from,
            p.master_job_number AS job_number, s.id AS site_id
       FROM employment_contract ec
       JOIN person p ON p.id = ec.person_id
       JOIN site s   ON s.id = ec.site_id
      WHERE ec.created_by = $1
      ORDER BY ec.id`,
    [P1_SEED_ACTOR],
  )
  return rows.map((row) => {
    const site_code = SITE_SEED_KEY_BY_ID.get(row.site_id)
    if (!site_code) throw new Error(`assignments: site ${row.site_id} has no seed-local site key`)
    return { ...row, site_code }
  })
}

async function loadJpmcYearlyPlans(): Promise<Map<string, string>> {
  const { rows } = await appPool().query<{ id: string; code: string }>(
    `SELECT id, code FROM roster_pattern
      WHERE scope_site_id = $1 AND period_kind = 'yearly_plan' AND retired_at IS NULL`,
    [siteId('JPMC')],
  )
  const byCode = new Map(rows.map((row) => [row.code, row.id]))
  if (byCode.size !== PHOSPHATE_CODES.length) {
    throw new Error(
      `assignments: expected ${PHOSPHATE_CODES.length} live JPMC yearly-plan patterns, found ` +
        `${byCode.size} — did loadPatterns() run first?`,
    )
  }
  return byCode
}

type Assigned = { contract: ContractRow; patternId: string; patternCode: string | null }

function assignPattern(
  contract: ContractRow,
  jpmcPatterns: ReadonlyMap<string, string>,
): Assigned {
  if (contract.site_code === 'JPMC') {
    const code = PHOSPHATE_CODES[stableHash(contract.id) % PHOSPHATE_CODES.length]
    const patternId = jpmcPatterns.get(code as string)
    if (!patternId) throw new Error(`assignments: no JPMC pattern for code ${code}`)
    return { contract, patternId, patternCode: code as string }
  }

  const spec = SITE_AUTHORED_PATTERN[contract.site_code]
  if (!spec) throw new Error(`assignments: no authored pattern known for site ${contract.site_code}`)
  const patternId = authoredPatternId(
    contract.site_code,
    departmentCode(contract.site_code, 0),
    spec.code,
    spec.periodStart,
  )
  return { contract, patternId, patternCode: null }
}

// --------------------------------------------------------------- the first segment

async function insertFirstSegment(assigned: Assigned): Promise<void> {
  await appPool().query(
    `INSERT INTO pattern_assignment
       (id, legal_entity_id, person_id, employment_contract_id, department_id,
        roster_pattern_id, valid_from, valid_to, reason, flip_event_id, created_by)
     VALUES ($1, default_legal_entity_id(), $2, $3, $4, $5, $6::date, NULL, $7, NULL, $8)
     ON CONFLICT (id) DO NOTHING`,
    [
      assignmentId(assigned.contract.id, assigned.contract.effective_from),
      assigned.contract.person_id,
      assigned.contract.id,
      assigned.contract.department_id,
      assigned.patternId,
      assigned.contract.effective_from,
      'إسناد أولي عند المباشرة',
      SEED_ACTOR,
    ],
  )
}

// -------------------------------------------------------------- the second segment

/** ~30 % of JPMC's own contracts, by a stable hash of the job number — never `Math.random()`
 *  — WITH a deterministic top-up so at least one `SPLIT_CAPABLE` contract is always chosen
 *  (the anti-degenerate control: every assertion the gate makes on a transition day is
 *  satisfied by a whole `0 + 12` transfer, so at least one real `6 + 6` split must exist). */
function chooseFlipCandidates(jpmcAssigned: readonly Assigned[]): Assigned[] {
  const selected = jpmcAssigned.filter((a) => stableHash(a.contract.job_number) % 10 < 3)
  const hasSplitCapable = selected.some((a) => SPLIT_CAPABLE.has(a.patternCode ?? ''))
  if (hasSplitCapable) return selected

  const forced = jpmcAssigned.find((a) => SPLIT_CAPABLE.has(a.patternCode ?? ''))
  if (!forced) {
    throw new Error(
      'assignments: no JPMC contract landed on B1/B3 — the anti-degenerate split control ' +
        'cannot be satisfied; widen PHOSPHATE_CODES coverage or the JPMC population',
    )
  }
  return [...selected, forced]
}

async function alreadyFlipped(flipEventId: string): Promise<boolean> {
  const { rows } = await appPool().query('SELECT 1 FROM flip_event WHERE id = $1', [flipEventId])
  return rows.length > 0
}

async function flipCandidate(
  assigned: Assigned,
  jpmcPatterns: ReadonlyMap<string, string>,
): Promise<void> {
  const code = assigned.patternCode
  if (!code) throw new Error('assignments: flip candidate carries no pattern code')

  const isWorking = WORKING_ON_FLIP_DATE.has(code)
  const rule = isWorking ? 'split_at_handover' : 'enforced_rest'
  const targetCode = isWorking ? (SAFE_FLIP_TARGET[code] ?? RESTING_FLIP_TARGET) : RESTING_FLIP_TARGET
  const targetId = jpmcPatterns.get(targetCode)
  if (!targetId) throw new Error(`assignments: no JPMC pattern for flip target ${targetCode}`)

  const flipEventId = seedRowIds.newId(
    'flip_event',
    `contract:${assigned.contract.id}:${FLIP_SEGMENT_START}:${targetId}`,
  )
  if (await alreadyFlipped(flipEventId)) return

  const flipService = createFlipService({ ids: seedRowIds, asOf: FLIP_SEGMENT_START })
  const ctx: WriteContext = {
    actorId: SEED_ACTOR,
    actorRole: 'project_manager',
    realm: 'staff',
    requestId: `seed:flip:${assigned.contract.id}`,
    reason: 'قلب روستر — قرار تشغيلي (بذرة قاعدة البيانات، إعادة بناء قرار 2026-06-16)',
  }

  const preview = await flipService.preview(
    {
      scope_kind: 'contract',
      scope_ref: assigned.contract.id,
      effective_from: FLIP_SEGMENT_START,
      new_pattern_id: targetId,
      transition_day_rule: rule,
      reason: ctx.reason ?? '',
      compensation_allowance_rule_id: null,
    },
    ctx,
  )
  await flipService.confirm(preview.preview_id, ctx.reason ?? '', ctx)
}

// ----------------------------------------------------------- the refresh backlog

/**
 * Marks `rostering_projection_refresh_queue` consumed — for EVERY registered consumer
 * (0298, PD-117) — before this loader returns, and computes nothing. A consumption row is
 * the status record CONVENTIONS §3 prescribes, used as a status column rather than as a
 * work log.
 *
 * WHY THIS LOADER DRAINS ITS OWN BACKLOG, RATHER THAN LEAVING IT FOR THE NEXT CALLER TO
 * FIND. Every open-ended `pattern_assignment` this loader writes enqueues up to 24 months
 * of `(contract, period)` pairs (migration 0201's `rostering_enqueue_from_assignment`:
 * `valid_from … COALESCE(valid_to − 1, valid_from + 2 years)`), and with ~259 contracts
 * hired across eleven different years (`EMPLOYEES`' own `hireYear` spread), the UNION of
 * every dirtied period across the whole population spans well over a decade — almost all
 * of it years before any `roster_pattern` this seed writes has a single `pattern_day` row.
 * Nothing else in `seedAll()` drains that backlog, so on an UNDRAINED database it sits
 * outstanding until the NEXT `pnpm db:seed` call's `loadPatterns()` regenerates the SAME,
 * already-live patterns and finds `mayHaveDirtiedLiveAssignments = true`
 * (`generator/yearly-plan.ts`) — which drains the ENTIRE backlog as a side effect of a step
 * that has nothing to do with it, with a scope that is the CARTESIAN PRODUCT of every
 * DISTINCT contract and every DISTINCT period the whole backlog names (`RefreshScope` is
 * "contracts × periods, both explicit" — `index.ts`'s own words): tens of thousands of
 * `rostering_projection` rows, computed by walking years that carry no data at all, produced
 * on the SECOND `pnpm db:seed` and not the first. That fails `gates/p0` and `gates/p1`'s own
 * "identical row counts across two runs" checks, which are MORE general than `gates/p2`'s
 * own (which excludes `rostering_projection` by name, precisely because a cache of a pure
 * function warming up differently across two runs is not an idempotency signal —
 * PRD-INV-2), AND it is measurably slow: ~17 s for this population on a from-scratch seed,
 * paid again by every `beforeEach(seedAll)` in `gates/p0`/`gates/p1`'s OWN test files
 * (`test/setup.ts`'s global `beforeEach` truncates first — every `it()` in those describe
 * blocks reseeds from empty). DISCOVERED AND REPORTED, not silently patched around.
 *
 * THE FIX MARKS THE WHOLE BACKLOG CONSUMED AND COMPUTES NOTHING, and the reason it is
 * allowed to is one line of landed code: `projections/read.ts` calls
 * `refreshProjection(tx, scope)` BEFORE it selects. **Every read refreshes.** So the
 * projection is computed on demand and the seed has no obligation to warm it — a demo
 * database with an empty `rostering_projection` shows R-7 exactly the same numbers as one
 * with a warm cache, because opening R-7 is what computes them.
 *
 * That is PRD-INV-2 read forwards rather than worked around. `rostering_projection` is a
 * cache of a pure function; mechanism 1 forbids any write path outside the refresh function
 * (and this marks the QUEUE, never the projection), and mechanism 2 — a payroll run
 * recomputes inside its own snapshot, unconditionally — is what makes an absent row safe
 * where a STALE row would not be. An absent projection is «not computed yet», which is a
 * true statement; a projection warmed for 2013 by a walk over years with no `pattern_day`
 * rows is a row that says المطلوب is zero, which is not.
 *
 * The first version of this function computed a «meaningful» slice (2026-01 … 2027-02) and
 * marked the rest consumed. It was measured before it was replaced: **7,705 queue rows
 * pending, 0 consumed, 22 projection rows** — the marking never took effect, and the
 * backlog therefore grew by the whole population on every seed. That is P2-T09b's 32,605 ms
 * failure returning by another door, and it made `seedAll()` slow enough that
 * `gates/p2/seed-idempotent.spec.ts` began timing out its 60 s truncation hook — after
 * which the aborted `seedAll()` kept writing while the next test truncated underneath it,
 * producing deadlocks and duplicate keys in PHASE 0's seed. Four runs of the same file gave
 * 13, 6, 3 and 4 failures. A slow seed is not a performance note in a harness that
 * truncates and reseeds per test; it is a correctness problem with a random face.
 */
async function drainAssignmentRefreshBacklog(): Promise<void> {
  await inTransaction(async (tx) => {
    // ONE statement, no computation. A consumption row says «a refresh was asked for and
    // served», and for a seed the honest service is «nothing to serve»: the pairs this
    // marks are periods the walk would write nothing for, and the few that do carry data
    // are recomputed by the very next read (see the header). `now()` rather than a fixed
    // instant because this column is TRANSACTION TIME, not validity time (CONVENTIONS §3),
    // and it is not part of any row's identity — `gates/p2/seed-idempotent.spec.ts`
    // fingerprints primary keys, and this table has none of its own in that set.
    // 0298 (PD-117) moved «consumed» off the queue row and onto
    // `rostering_refresh_consumption`, one row per (pair, consumer), because there is more
    // than one reader from phase 3 on. The seed's honest service is «nothing to serve» for
    // EVERY registered consumer, not only the projection: an attendance record's own insert
    // trigger sets its `out_of_roster` from the roster as it stands, and the seed writes its
    // records after its assignments — so the attendance consumer has nothing outstanding
    // here either. Marking only the projection would leave the whole backlog outstanding for
    // attendance and reintroduce, one consumer over, the growth this function exists to stop.
    await tx.query(
      `INSERT INTO rostering_refresh_consumption (employment_contract_id, period, consumer)
       SELECT q.employment_contract_id, q.period, c.name
         FROM rostering_projection_refresh_queue q
         CROSS JOIN rostering_refresh_consumer c
       ON CONFLICT DO NOTHING`,
    )
  })
}

// ------------------------------------------------------------------------- loader

export async function loadAssignments(): Promise<void> {
  const contracts = await loadContracts()
  const jpmcPatterns = await loadJpmcYearlyPlans()
  const assigned = contracts.map((contract) => assignPattern(contract, jpmcPatterns))

  // P5-T30a: phase 5's walk seeds SEASONAL shutdown contracts AFTER this loader runs, and
  // `loadContracts()` reads every contract attributed to the reserved seed actor, including
  // phase 5's contracts on a second `pnpm db:seed`. This loader must not assign phase 2's
  // authored pattern to a walk contract that already carries the walk's grid pattern — the
  // ids differ, the exclusion constraint
  // `pattern_assignment_no_overlap` does not, and the seed abort with 23P01. Skipping a
  // contract that already has ANY live segment is the idempotency this loader always
  // relied on (deterministic ids colliding harmlessly); a contract added by a later phase
  // is the one case the collision cannot cover. The flip population is NOT filtered, so
  // second-seed flip behaviour is unchanged (`alreadyFlipped` still guards it).
  const { rows: existing } = await appPool().query<{ employment_contract_id: string }>(
    `SELECT DISTINCT employment_contract_id FROM pattern_assignment`,
  )
  const alreadyAssigned = new Set(existing.map((row) => row.employment_contract_id))

  for (const row of assigned) {
    if (alreadyAssigned.has(row.contract.id)) continue
    await insertFirstSegment(row)
  }

  const jpmcAssigned = assigned.filter((a) => a.contract.site_code === 'JPMC')
  const flipCandidates = chooseFlipCandidates(jpmcAssigned)

  for (const candidate of flipCandidates) {
    await flipCandidate(candidate, jpmcPatterns)
  }

  await drainAssignmentRefreshBacklog()
}
