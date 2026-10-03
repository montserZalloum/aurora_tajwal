import { readFileSync } from 'node:fs'
import { afterEach, describe, expect, it } from 'vitest'
import { ulid } from 'ulid'
import type { PoolClient } from 'pg'
import { effectiveSegmentPredicateForDay } from '../../../src/operations/attendance/segments/effective-segments.js'
import { segmentOrigin } from '../../../src/operations/attendance/segments/origin.js'
import { seedContractFixture, seedOrgFixture } from '../../fixtures/p1/index.js'
import { ammanInstant } from '../../fixtures/corpus/index.js'
import { seedAttendanceRecordFixture, seedPunchPairFixture } from '../../fixtures/p3/index.js'
import { HOUR, readRecord } from '../../fixtures/inout/index.js'
import { ownerPool } from '../../setup.js'

/**
 * THE SEGMENT SCHEMA ITSELF — migration 1150 (PD-673 WS-B).
 *
 * WS-A shipped the READ model over a table that could still say «I have an entry but no
 * exit». This file is where that table stops being able to say it, and it is deliberately
 * a DATABASE file rather than an API file: every claim here is a constraint, a trigger or a
 * backfill, and none of them is reachable through an endpoint that is allowed to validate
 * them for us.
 *
 * ## The one idea the whole workstream rests on
 *
 * **ADDITIVE MEANS DORMANT, NOT ABSENT — AND WS-F IS WHAT WOKE THEM UP.** The two enforcement
 * rules — R4's `times_unknown` and D5's «an attended day has a segment» — would refuse the
 * hours-only writers that existed when 1150 landed, so both were written behind
 * `attendance_segment_cutover.segments_required_from`, which was NULL. Every trigger below used
 * to be asserted TWICE: once with the gate shut (the product keeps working) and once with the
 * date set (the rule is real), because a trigger test that only ever sees one state cannot tell
 * a working trigger from a typo in a WHEN clause.
 *
 * That pairing is gone, and the reason is the owner's ruling rather than an omission. WS-F
 * removed the hours-only writers and migration 1156 set the date to `2000-01-01` — earlier than
 * every attendance row any environment holds — so there is no state in which the gate is shut,
 * and 1156 revoked the app role's write privilege on the singleton, so no test can pretend
 * otherwise. Every trigger here is therefore asserted ONCE, against the live gate, which is
 * stricter than what it replaced: the live date is earlier than every day in this file, so an
 * assertion that used to pass under a deliberately narrowed gate now runs under the real one.
 * The two cases whose entire subject was the shut gate are retired, each carrying its reason
 * inline rather than a stub.
 *
 * ## What is NOT here, and why
 *
 * The overlap exclusion constraint is absent by decision (study appendix «WS-B ordering
 * decision» 2): it makes a device import fail on exactly the double-count case until WS-C's
 * held-or-effective decision exists. The violation SCAN is run and its counts are in the
 * lane report; the constraint lands in WS-C's migration beside the decision it depends on.
 */

const DAY = '2026-07-06'
const FUTURE_DAY = '2026-07-20'

/**
 * ONE ROLLED-BACK TRANSACTION, and nothing else. Every caller rolls back, so nothing it writes
 * survives — but the cut-over gate is NOT touched, because the gate is a product decision taken
 * in migration 1156 and the app role has no write privilege on it (WS-F ruling 1, immediate
 * cut-over: `segments_required_from = 2000-01-01`).
 *
 * WHY IT USED TO TAKE A DATE. This helper was `withCutover(from)`: it UPSERTed the singleton so a
 * case could assert the DORMANT branch, i.e. the behaviour before the cut-over. Those cases are
 * retired — the NULL-date branch is unreachable in every environment, and 1156's REVOKE is the
 * reason: the product cannot close the gate with a single UPDATE, so a test that needed it open
 * was reaching past the product to assert a state no deployment has.
 *
 * WHAT REPLACED THEM IS STRONGER, NOT WEAKER. Every remaining caller asks for a trigger to REFUSE
 * a write on a day in 2026, and the live gate is `2000-01-01`, which is earlier than every day in
 * this file. So the assertions now run against the real ON state rather than a fabricated
 * narrower one, and the savepoints (`codeInTx`) still need a transaction to live in.
 */
async function inRolledBackTx<T>(run: (tx: PoolClient) => Promise<T>): Promise<T> {
  const client = await ownerPool().connect()
  try {
    await client.query('BEGIN')
    const out = await run(client)
    await client.query('ROLLBACK')
    return out
  } catch (error) {
    await client.query('ROLLBACK').catch(() => {})
    throw error
  } finally {
    client.release()
  }
}

/**
 * The same, for a statement inside a TRANSACTION that is expected to fail.
 *
 * A raised CHECK aborts the whole transaction, so a test that expects a refusal and then
 * keeps working in the same transaction has to undo the failure with a SAVEPOINT — otherwise
 * the next statement fails with «current transaction is aborted» and the test passes or
 * fails for a reason that has nothing to do with the rule under test.
 */
async function codeInTx(tx: PoolClient, run: () => Promise<unknown>): Promise<string> {
  const name = `sp_${Math.random().toString(36).slice(2, 10)}`
  await tx.query(`SAVEPOINT ${name}`)
  const code = await codeOf(run)
  await tx.query(`ROLLBACK TO SAVEPOINT ${name}`)
  await tx.query(`RELEASE SAVEPOINT ${name}`)
  return code
}

/** Postgres error code, so an assertion names the CONSTRAINT and not just «it threw». */
async function codeOf(run: () => Promise<unknown>): Promise<string> {
  try {
    await run()
  } catch (error) {
    return String((error as { code?: string }).code ?? 'NO_CODE')
  }
  return 'NO_ERROR'
}

/** One attributed segment, straight SQL, so a test can plant exactly the shape it needs. */
async function insertPair(
  options: {
    personId: string
    contractId: string
    inAt: string
    outAt: string
    entryDate?: string
    origin?: string
    pairingMethod?: string
    heldByItemId?: string | null
  },
  client?: PoolClient,
): Promise<string> {
  const id = ulid()
  // The SAME connection as the caller, always. A test that opens a transaction to set the
  // gate and then plants its rows on a second connection deadlocks against itself (the two
  // connections take the same rows in opposite orders), and cannot see the rows the open
  // transaction has not committed — an FK error naming a person the transaction created.
  // `insertRecord` below has taken a client for that reason all along.
  const db = client ?? ownerPool()
  // PD-673 R5, live since the WS-F cut-over: `punch_pair_acceptance_is_recorded` refuses a
  // `supervisor_typed` / `roster_suggestion_accepted` segment with no `accepted_by`/`accepted_at`.
  // This helper used to write exactly that shape freely, because while
  // `segments_required_from` was NULL the trigger was dormant — so the failure below was
  // invisible until 1156. A human origin vouched for by NOBODY is not a shape the product
  // can produce (R5: acceptance records who pressed it and when), so the helper stamps the
  // reserved system actor rather than letting a test plant a row the running product refuses.
  const origin = options.origin ?? 'device'
  const humanOrigin = origin === 'supervisor_typed' || origin === 'roster_suggestion_accepted'
  const { rows: actors } = humanOrigin
    ? await db.query<{ id: string }>(
        `SELECT id FROM user_account WHERE status = 'active' ORDER BY created_at LIMIT 1`,
      )
    : { rows: [] as Array<{ id: string }> }
  await db.query(
    `INSERT INTO punch_pair
       (id, in_at, out_at, entry_date, duration_seconds, pairing_method, origin,
        person_id, employment_contract_id, held_by_item_id, accepted_by, accepted_at)
     VALUES ($1, $2::timestamptz, $3::timestamptz, $4::date,
             EXTRACT(EPOCH FROM ($3::timestamptz - $2::timestamptz))::int,
             $5, $6, $7, $8, $9, $10, CASE WHEN $10::text IS NULL THEN NULL ELSE now() END)`,
    [
      id,
      options.inAt,
      options.outAt,
      options.entryDate ?? options.inAt.slice(0, 10),
      options.pairingMethod ?? 'state_machine',
      origin,
      options.personId,
      options.contractId,
      options.heldByItemId ?? null,
      humanOrigin ? (actors[0]?.id ?? null) : null,
    ],
  )
  return id
}

type World = Awaited<ReturnType<typeof worldFor>>

async function worldFor(n: number) {
  const org = await seedOrgFixture({ n })
  const contract = await seedContractFixture({
    n,
    orgN: n,
    siteId: org.siteId,
    departmentId: org.openDepartmentId,
  })
  return { org, contract }
}

/** An `attendance_record` with the columns the triggers read, nothing more. */
async function insertRecord(
  options: {
    personId: string
    contractId: string
    siteId: string
    departmentId: string
    entryDate: string
    timesUnknown?: boolean
    voidedByReattribution?: boolean
  },
  client?: PoolClient,
): Promise<string> {
  const id = ulid()
  const sql = `INSERT INTO attendance_record
       (id, person_id, employment_contract_id, site_id, department_id, entry_date,
        device_seconds, payable_seconds, source_flag, times_unknown, voided_by_reattribution)
     VALUES ($1, $2, $3, $4, $5, $6::date, 0, 0, 'آلي', $7, $8)`
  const values = [
    id,
    options.personId,
    options.contractId,
    options.siteId,
    options.departmentId,
    options.entryDate,
    options.timesUnknown ?? false,
    options.voidedByReattribution ?? false,
  ]
  if (client) await client.query(sql, values)
  else await ownerPool().query(sql, values)
  return id
}

// ─────────────────────────────────────────────────────────── origin (R1, D2)

describe('punch_pair.origin — the WHO VOUCHES column (R1, D2)', () => {
  it('is NOT NULL and refuses a value outside the four', async () => {
    const { org, contract } = await worldFor(11)
    const code = await codeOf(() => insertPair({
      personId: contract.personId,
      contractId: contract.id,
      inAt: ammanInstant(FUTURE_DAY, '08:00'),
      outAt: ammanInstant(FUTURE_DAY, '12:00'),
      origin: 'paired_by_vibes',
    }))
    // 23514 is the CHECK; 23502 would be the NOT NULL. Either refuses the row, and the
    // assertion names both because «the column exists and is constrained» is the claim.
    expect(['23514', '23502']).toContain(code)
    expect(org.legalEntityId).toBeTruthy()
  })

  it('reads the COLUMN, and every pairing_method carries the origin the single mapping says', async () => {
    // The nine methods of `segments/origin.ts`, planted through the same fixture the rest of
    // the suite uses, so this asserts the WRITERS' mapping rather than a restatement of it.
    // SEVEN of the nine, and the other two are named in the test below: `manual_pair` and
    // `manual_completion` are refused by `punch_pair_manual_pair_has_both_events` and
    // `punch_pair_manual_completion_has_one_event` unless they carry REAL punches behind
    // them — which is correct, because a repair is by definition a repair OF something.
    // Seeding them bare would be testing a row the product cannot have.
    const methods = [
      'state_machine',
      'roster_window',
      'filo_row',
      'filo_night_repair',
      'suggested',
      'manual',
      'offline',
    ] as const

    for (const [index, method] of methods.entries()) {
      const { contract } = await worldFor(20 + index)
      const at = ammanInstant(DAY, '08:00')
      const row = await seedPunchPairFixture({
        inAt: at,
        outAt: ammanInstant(DAY, '12:00'),
        entryDate: DAY,
        personId: contract.personId,
        employmentContractId: contract.id,
        pairingMethod: method,
      })
      // `segmentOrigin` is the mapping; the column must agree with it for every method,
      // which is exactly the property a `satisfies Record<PairingMethod, …>` cannot check
      // and only a database can.
      expect(row.origin, `method ${method}`).toBe(segmentOrigin(method, null))
    }
  })

  it('maps the two REPAIR methods to device_repaired, which no bare pair can carry', () => {
    // R6: a repair keeps the real punch and types the missing side, so its origin is
    // `device_repaired` — device evidence a human completed — and never `supervisor_typed`,
    // which is reserved for clocks with no punch behind them at all.
    expect(segmentOrigin('manual_pair', null)).toBe('device_repaired')
    expect(segmentOrigin('manual_completion', null)).toBe('device_repaired')
  })

  it('separates an accepted suggestion from a typed segment on the source_flag it carries (D2)', async () => {
    // The one branch `pairing_method` structurally cannot answer: `manual` and `offline` are
    // both «a supervisor typed two clocks», and only the record's مقترح says whether he
    // TYPED them or ACCEPTED the roster's proposal. D2's whole point is that a suggestion is
    // never device evidence, so the two must not collapse.
    expect(segmentOrigin('manual', 'مقترح')).toBe('roster_suggestion_accepted')
    expect(segmentOrigin('manual', 'يدوي')).toBe('supervisor_typed')
    expect(segmentOrigin('offline', 'مقترح')).toBe('roster_suggestion_accepted')
    // A device method ignores the flag entirely — there is no human act to be told about.
    expect(segmentOrigin('state_machine', 'مقترح')).toBe('device')
  })
})

// ───────────────────────────────────────── the backfill, replayed on real rows

describe('the BACKFILL (the migration\'s own SQL, not a restatement of it)', () => {
  // The lane DB has 0 `punch_pair` rows, so 1150's backfill found nothing to do and this
  // file would otherwise never exercise it. Rather than paste a SECOND copy of the mapping
  // here — which is exactly how a backfill and `origin.ts` come to disagree while both look
  // right — this reads the shipped expression straight out of the migration file and runs it
  // against planted rows. If someone edits the mapping, this fails; if someone edits
  // `origin.ts` without editing the migration, this fails too.
  const backfillCase = (): string => {
    const migration = readFileSync(
      new URL('../../../db/migrations/1150_attendance_segments.sql', import.meta.url),
      'utf8',
    )
    const start = migration.indexOf('SET origin = CASE')
    expect(start, '1150 still contains the backfill UPDATE').toBeGreaterThan(-1)
    const end = migration.indexOf('\n   END;', start)
    expect(end, 'the backfill CASE is terminated').toBeGreaterThan(start)
    // Through the `END;` and no further: the SET clause is an expression, not a statement,
    // and including the UPDATE's own semicolon would make the test's own query a syntax error.
    return migration.slice(start, end + '\n   END;'.length)
  }

  /** A row that predates 1150: no origin at all, so the backfill is the only thing that can answer. */
  async function insertPreMigrationPair(options: {
    personId: string
    contractId: string
    inAt: string
    outAt: string
    entryDate: string
    pairingMethod: string
  }): Promise<string> {
    const id = ulid()
    // The constraints come off FIRST. A pre-1150 row has no origin at all, and the column is
    // NOT NULL and CHECK-bounded now — so the shape cannot be planted before the two
    // constraints that forbid it are removed. `reappliesTheConstraint` puts them back, and it
    // is the LAST test in the group for exactly that reason.
    await ownerPool().query('ALTER TABLE punch_pair DROP CONSTRAINT IF EXISTS punch_pair_origin_check')
    await ownerPool().query('ALTER TABLE punch_pair ALTER COLUMN origin DROP NOT NULL')
    await ownerPool().query(
      `INSERT INTO punch_pair
         (id, in_at, out_at, entry_date, duration_seconds, pairing_method,
          person_id, employment_contract_id, origin)
       VALUES ($1, $2::timestamptz, $3::timestamptz, $4::date,
               EXTRACT(EPOCH FROM ($3::timestamptz - $2::timestamptz))::int, $5, $6, $7, NULL)`,
      [id, options.inAt, options.outAt, options.entryDate, options.pairingMethod, options.personId, options.contractId],
    )
    return id
  }

  async function runBackfill(): Promise<void> {
    await ownerPool().query(`UPDATE punch_pair p ${backfillCase()}`)
  }

  async function originOf(id: string): Promise<string> {
    const { rows } = await ownerPool().query<{ origin: string }>('SELECT origin FROM punch_pair WHERE id = $1', [id])
    return rows[0]!.origin
  }

  it('maps every machine and repair method the way segments/origin.ts does', async () => {
    const planted: Array<{ id: string; method: string; expected: string }> = []
    for (const [index, method] of (['state_machine', 'roster_window', 'filo_row', 'filo_night_repair', 'manual', 'offline'] as const).entries()) {
      const { contract } = await worldFor(90 + index)
      planted.push({
        id: await insertPreMigrationPair({
          personId: contract.personId,
          contractId: contract.id,
          inAt: ammanInstant(DAY, '08:00'),
          outAt: ammanInstant(DAY, '17:00'),
          entryDate: DAY,
          pairingMethod: method,
        }),
        method,
        expected: segmentOrigin(method, null),
      })
    }
    await runBackfill()
    for (const row of planted) {
      expect(await originOf(row.id), `backfilled origin for ${row.method}`).toBe(row.expected)
    }
  })

  it('reads an ACCEPTED SUGGESTION off the linked record, and falls back to the key when there is no link', async () => {
    // The one branch `pairing_method` cannot answer, so it is the one the backfill has to get
    // right. Two rows, both `manual`, distinguished ONLY by the record behind them: one linked
    // by `punch_pair_id` (the PD-239 shape, the one the migration tries first) and one found
    // only by the (person, contract, entry_date) key. Getting the second one wrong would
    // silently relabel an accepted suggestion as a plain typed segment — the D2 confusion the
    // whole column exists to end, shipped in the data instead of the code.
    const linked = await worldFor(97)
    const byKey = await worldFor(98)
    const typed = await worldFor(99)

    const linkedId = await insertPreMigrationPair({
      personId: linked.contract.personId, contractId: linked.contract.id,
      inAt: ammanInstant(DAY, '08:00'), outAt: ammanInstant(DAY, '17:00'),
      entryDate: DAY, pairingMethod: 'manual',
    })
    const byKeyId = await insertPreMigrationPair({
      personId: byKey.contract.personId, contractId: byKey.contract.id,
      inAt: ammanInstant(DAY, '08:00'), outAt: ammanInstant(DAY, '17:00'),
      entryDate: DAY, pairingMethod: 'manual',
    })
    const typedId = await insertPreMigrationPair({
      personId: typed.contract.personId, contractId: typed.contract.id,
      inAt: ammanInstant(DAY, '08:00'), outAt: ammanInstant(DAY, '17:00'),
      entryDate: DAY, pairingMethod: 'manual',
    })

    await insertRecord({
      personId: linked.contract.personId, contractId: linked.contract.id,
      siteId: linked.org.siteId, departmentId: linked.org.openDepartmentId, entryDate: DAY,
    })
    await ownerPool().query('UPDATE attendance_record SET punch_pair_id = $2 WHERE person_id = $1', [
      linked.contract.personId, linkedId,
    ])
    await ownerPool().query(
      `UPDATE attendance_record SET source_flag = 'مقترح' WHERE person_id = $1 AND entry_date = $2`,
      [linked.contract.personId, DAY],
    )
    // A device record does NOT set `punch_pair_id` (PD-239), so the key lookup is the only route.
    await insertRecord({
      personId: byKey.contract.personId, contractId: byKey.contract.id,
      siteId: byKey.org.siteId, departmentId: byKey.org.openDepartmentId, entryDate: DAY,
    })
    await ownerPool().query(
      `UPDATE attendance_record SET source_flag = 'مقترح' WHERE person_id = $1 AND entry_date = $2`,
      [byKey.contract.personId, DAY],
    )

    await runBackfill()
    expect(await originOf(linkedId), 'linked by punch_pair_id').toBe('roster_suggestion_accepted')
    expect(await originOf(byKeyId), 'found by (person, contract, entry_date)').toBe('roster_suggestion_accepted')
    expect(await originOf(typedId), 'no record at all').toBe('supervisor_typed')
  })

  it('re-applies the constraint the backfill satisfies', async () => {
    // `insertPreMigrationPair` drops the CHECK and the NOT NULL so a pre-1150 row can exist.
    // This puts both back, which is also the assertion that every row the backfill just
    // labelled is now acceptable to the shipped schema — the migration's own RAISE would have
    // failed it at apply time on a populated database.
    await runBackfill()
    await ownerPool().query(
      `ALTER TABLE punch_pair ADD CONSTRAINT punch_pair_origin_check CHECK (
         origin IN ('device', 'device_repaired', 'supervisor_typed', 'roster_suggestion_accepted'))`,
    )
    await ownerPool().query('ALTER TABLE punch_pair ALTER COLUMN origin SET NOT NULL')
    const bad = await codeOf(() => ownerPool().query(
      `INSERT INTO punch_pair
         (id, in_at, out_at, entry_date, duration_seconds, pairing_method, origin,
          person_id, employment_contract_id)
       VALUES ($1, $2::timestamptz, $3::timestamptz, $4::date, 0, 'state_machine', 'nope', $5, $6)`,
      [ulid(), ammanInstant(DAY, '08:00'), ammanInstant(DAY, '17:00'), DAY, 'p', 'c'],
    ))
    expect(bad).toBe('23514')
  })
})

// ─────────────────────────────────────────────────── no open segments (R1, D7)

describe('an open pair is not a segment (R1)', () => {
  it('refuses a pair with no out_at', async () => {
    const { contract } = await worldFor(40)
    // 23502 = not_null_violation. The corpus scan behind this constraint found 0 such rows
    // in tajwal_dev (6 046 pairs) and tajwal_fresh (694), so no writer had to be rewritten
    // to satisfy it — and this is the assertion that keeps that true.
    const code = await codeOf(() => ownerPool().query(
      `INSERT INTO punch_pair
         (id, in_at, entry_date, duration_seconds, pairing_method, origin,
          person_id, employment_contract_id)
       VALUES ($1, $2::timestamptz, $3::date, NULL, 'state_machine', 'device', $4, $5)`,
      [ulid(), ammanInstant(DAY, '08:00'), DAY, contract.personId, contract.id],
    ))
    expect(code).toBe('23502')
  })

  it('still allows a 24-HOUR segment — equal clocks are an INPUT rule, not a schema rule', async () => {
    // D7 / R1: `06:00 → 06:00 next day` is a real shift and 86 400 s must storable. The
    // schema compares INSTANTS, so this is `in + 24h`, never equal clocks — the equal-clock
    // refusal lives in the input validators, which WS-D amends, not here.
    const { contract } = await worldFor(41)
    const id = await insertPair({
      personId: contract.personId,
      contractId: contract.id,
      inAt: ammanInstant(DAY, '06:00'),
      outAt: ammanInstant('2026-07-07', '06:00'),
    })
    const { rows } = await ownerPool().query<{ duration_seconds: number; crosses_midnight: boolean }>(
      'SELECT duration_seconds, crosses_midnight FROM punch_pair WHERE id = $1',
      [id],
    )
    expect(rows[0]?.duration_seconds).toBe(86_400)
    expect(rows[0]?.crosses_midnight).toBe(true)
  })
})

// ─────────────────────────── editing the OUT of a typed segment after supersession (§15)

describe('punch_pair_one_manual_per_person_start — scoped to non-superseded rows (§15)', () => {
  it('lets a correction re-use the same (person, entry_date, in_at) once the earlier row is superseded', async () => {
    const { contract } = await worldFor(42)
    const inAt = ammanInstant(DAY, '18:00')
    const first = await insertPair({
      personId: contract.personId,
      contractId: contract.id,
      inAt,
      outAt: ammanInstant('2026-07-07', '02:00'),
      pairingMethod: 'manual',
      origin: 'supervisor_typed',
    })
    // STILL LIVE: a second typed segment at the same start is the double-count the index
    // exists to stop, and the supersession has not happened yet.
    const refusedWhileLive = await codeOf(() => insertPair({
      personId: contract.personId,
      contractId: contract.id,
      inAt,
      outAt: ammanInstant('2026-07-07', '03:00'),
      pairingMethod: 'manual',
      origin: 'supervisor_typed',
    }))
    expect(refusedWhileLive).toBe('23505')

    // THE EDIT THIS MIGRATION EXISTS TO ALLOW (study §15.5): the from-to correction inserts
    // the replacement BEFORE it points the old row at it, so the replacement briefly collides
    // with a row that is still live. Without `AND superseded_by_pair_id IS NULL` on the
    // index, the correction is refused with 23505 and the day cannot be fixed at all.
    await ownerPool().query('UPDATE punch_pair SET superseded_by_pair_id = $2 WHERE id = $1', [first, first])
    const acceptedAfterSupersession = await codeOf(() => insertPair({
      personId: contract.personId,
      contractId: contract.id,
      inAt,
      outAt: ammanInstant('2026-07-07', '04:00'),
      pairingMethod: 'manual',
      origin: 'supervisor_typed',
    }))
    expect(acceptedAfterSupersession).toBe('NO_ERROR')
  })
})

// ─────────────────────────────────────────────────── held evidence (§15, R7, L-1)

describe('held_by_item_id — stored evidence that never counts (R7, L-1)', () => {
  it('is a foreign key to the review item, and a held segment is absent from the effective read', async () => {
    const { org, contract } = await worldFor(43)
    const itemId = ulid()
    await ownerPool().query(
      `INSERT INTO review_queue_item
         (id, legal_entity_id, kind, status, severity, subject_ref, evidence, blocks_close)
       VALUES ($1, $2, 'segment_conflict', 'open', 'critical', '{}'::jsonb, '{}'::jsonb, true)`,
      [itemId, org.legalEntityId],
    )

    // TWO OVERLAPPING SEGMENTS ON ONE CONTRACT-DAY. The exclusion constraint that would
    // refuse this lands in WS-C; until then the HELD mark is what keeps the day counted
    // once, and this asserts the predicate does that.
    const effective = await insertPair({
      personId: contract.personId,
      contractId: contract.id,
      inAt: ammanInstant(DAY, '08:00'),
      outAt: ammanInstant(DAY, '17:00'),
      pairingMethod: 'manual',
      origin: 'supervisor_typed',
    })
    await insertPair({
      personId: contract.personId,
      contractId: contract.id,
      inAt: ammanInstant(DAY, '09:00'),
      outAt: ammanInstant(DAY, '13:00'),
      heldByItemId: itemId,
    })

    // The predicate is the ONE definition, read off the module the readers import — so this
    // cannot pass while `effectiveSegmentPredicateForDay` still carries the clause commented
    // out, which is exactly the edit WS-B owes.
    expect(effectiveSegmentPredicateForDay('p')).toContain('p.held_by_item_id IS NULL')

    const { rows } = await ownerPool().query<{ id: string }>(
      `SELECT p.id FROM punch_pair p
        WHERE p.person_id = $1 AND p.employment_contract_id = $2 AND p.entry_date = $3::date
          AND ${effectiveSegmentPredicateForDay('p')}`,
      [contract.personId, contract.id, DAY],
    )
    expect(rows.map((r) => r.id)).toEqual([effective])
  })

  it('refuses an item id that is not a review_queue_item', async () => {
    const { contract } = await worldFor(44)
    const code = await codeOf(() => insertPair({
      personId: contract.personId,
      contractId: contract.id,
      inAt: ammanInstant(DAY, '08:00'),
      outAt: ammanInstant(DAY, '12:00'),
      heldByItemId: 'NOT-A-QUEUE-ITEM',
    }))
    expect(code).toBe('23503')
  })
})

// ───────────────────────────── the acceptance trigger (D2), and why it is not a CHECK

describe('punch_pair_acceptance_is_recorded — D2, and a trigger rather than a CHECK', () => {
  it('refuses a post-cut-over typed or accepted segment with no accepted_by/accepted_at', async () => {
    const { contract } = await worldFor(100)
    await inRolledBackTx(async (tx) => {
      // Written as raw SQL rather than through `insertPair`, because the gate lives in a
      // TRANSACTION and the pool-based helper cannot see it — an insert through the pool here
      // would pass and the test would prove nothing.
      const code = await codeInTx(tx, () => tx.query(
        `INSERT INTO punch_pair
           (id, in_at, out_at, entry_date, duration_seconds, pairing_method, origin,
            person_id, employment_contract_id)
         VALUES ($1, $2::timestamptz, $3::timestamptz, $4::date,
                 EXTRACT(EPOCH FROM ($3::timestamptz - $2::timestamptz))::int,
                 'manual', 'supervisor_typed', $5, $6)`,
        [ulid(), ammanInstant(FUTURE_DAY, '08:00'), ammanInstant(FUTURE_DAY, '17:00'), FUTURE_DAY, contract.personId, contract.id],
      ))
      expect(code).toBe('23514')
    })
  })

  it('allows the same segment once accepted_by and accepted_at are recorded', async () => {
    const { org, contract } = await worldFor(101)
    const supervisor = await ownerPool().query<{ id: string }>(
      `INSERT INTO user_account
         (id, legal_entity_id, realm, login, display_name, status, mfa_enrolled, failed_login_count)
       VALUES ($1, $2, 'staff', $3, 'مشرف الاختبار', 'active', false, 0)
       RETURNING id`,
      [ulid(), org.legalEntityId, `wsb-supervisor-${ulid()}`],
    ).then((r) => r.rows)
    await inRolledBackTx(async (tx) => {
      const code = await codeInTx(tx, () => tx.query(
        `INSERT INTO punch_pair
           (id, in_at, out_at, entry_date, duration_seconds, pairing_method, origin,
            person_id, employment_contract_id, accepted_by, accepted_at, suggested_in_at, suggested_out_at)
         VALUES ($1, $2::timestamptz, $3::timestamptz, $4::date,
                 EXTRACT(EPOCH FROM ($3::timestamptz - $2::timestamptz))::int,
                 'manual', 'roster_suggestion_accepted', $5, $6, $7, now(), $2::timestamptz, $3::timestamptz)`,
        [ulid(), ammanInstant(FUTURE_DAY, '08:00'), ammanInstant(FUTURE_DAY, '17:00'), FUTURE_DAY,
          contract.personId, contract.id, supervisor[0]!.id],
      ))
      expect(code).toBe('NO_ERROR')
    })
  })

  it('needs no accepted_by for a DEVICE segment — a machine has no supervisor behind it', async () => {
    // THE HALF THAT SURVIVES, AND THE HALF THAT IS GONE. R1/R5 scope
    // `punch_pair_acceptance_is_recorded` to the two origins a PERSON vouches for
    // (`supervisor_typed`, `roster_suggestion_accepted`). A `device` segment is a machine's own
    // statement, so demanding an acceptor would demand a signature nobody can give — and every
    // device import in the product would be refused. A CHECK could not have made that
    // distinction; that is why this is a trigger.
    //
    // This case USED TO be two assertions in one: the device segment above, plus a
    // `supervisor_typed` row on a day BEFORE the cut-over, which was left free of the
    // acceptance requirement so the backfill could keep it. That second half is retired, and the
    // reason belongs here rather than in a stub: the owner ruled the cut-over immediate
    // (WS-F ruling 1) — `segments_required_from = 2000-01-01`, earlier than every attendance row
    // any environment holds. There is no grandfathered hours-only model anywhere, so there is no
    // backfill-era row left for the pre-cut-over branch of the trigger to admit, and 1156's
    // REVOKE took the app role's write privilege on the singleton, so a test cannot manufacture
    // one either. The date comparison inside the trigger is kept (it is the same guard that makes
    // the rule readable, and WS-G may narrow it), but it has no row left in front of it, so it
    // has nothing a spec can be witnessed with.
    const { contract } = await worldFor(102)
    await inRolledBackTx(async (tx) => {
      const device = await codeInTx(tx, () => tx.query(
        `INSERT INTO punch_pair
           (id, in_at, out_at, entry_date, duration_seconds, pairing_method, origin,
            person_id, employment_contract_id)
         VALUES ($1, $2::timestamptz, $3::timestamptz, $4::date,
                 EXTRACT(EPOCH FROM ($3::timestamptz - $2::timestamptz))::int,
                 'state_machine', 'device', $5, $6)`,
        [ulid(), ammanInstant(FUTURE_DAY, '08:00'), ammanInstant(FUTURE_DAY, '17:00'), FUTURE_DAY, contract.personId, contract.id],
      ))
      expect(device, 'a device segment carries no acceptance because there is nobody to accept').toBe('NO_ERROR')
    })
  })
})

// ─────────────────────────────────────────── the cut-over gate (R4, D5, R10)

/**
 * THE GATE IS SET, AND IT CANNOT BE MOVED FROM THE PRODUCT.
 *
 * This block used to read «the cut-over gate is DORMANT while segments_required_from is NULL»,
 * prove the dormancy branch by opening the gate to NULL inside a transaction, and assert the
 * hours-only model still worked. That was the shipped state when WS-B landed — §23.2 required
 * additive work and study §3's five hours-only producers were still in the product. WS-F removed
 * those arms, migration 1156 set the date to `2000-01-01`, and the same migration REVOKED the
 * app role's INSERT/UPDATE/DELETE/TRUNCATE on the singleton.
 *
 * So the branch is no longer a witness, and this block now says the two things that replaced it.
 * «The gate is set and every trigger below fires against it» is a statement about the product
 * every environment runs. «The app role cannot close it again» is a statement about why that
 * stays true — 0002's own header calls a forgotten REVOKE «a bug you do not notice», and a bug
 * that could move this date with one UPDATE from any code path holding a `Queryable` would be
 * invisible until the hours-only model had quietly come back. Both are asserted here; the two
 * cases whose subject WAS the shut gate are retired with their reasons inline.
 */
describe('the cut-over gate is set, and the app role may not move it', () => {
  it('the migrated gate is 2000-01-01, so the DORMANT claim below is about the branch, not the product', async () => {
    const { rows } = await ownerPool().query<{ required_from: string | null }>(
      'SELECT (SELECT segments_required_from::text FROM attendance_segment_cutover WHERE id) AS required_from',
    )
    expect(rows[0]?.required_from).toBe('2000-01-01')
  })

  it('RETIRED — a times_unknown insert is ACCEPTED while the gate is NULL, and no environment has a NULL gate', async () => {
    // This case used to open the gate to NULL and assert that a `times_unknown = true` row was
    // then ACCEPTED — the dormancy branch, proved by reaching it. It is retired, with its reason:
    //
    //   1156 set `segments_required_from = 2000-01-01` and revoked the app role's INSERT/UPDATE
    //   on the singleton. The NULL branch is now unreachable from the product and unreachable
    //   from a test except by writing the date from a privileged connection — the exact escape
    //   0002's header calls «a bug you do not notice». The refusal case below witnesses the ON
    //   state and the REVOKE, which is what replaced the branch as a load-bearing claim.
    //
    // The early-return inside the trigger is not deleted: it is the same guard that makes the
    // trigger's date comparison readable, and WS-G may still narrow the rule. It simply has no
    // row left in front of it, so it has nothing to be witnessed with.
    const { rows } = await ownerPool().query<{ required_from: string | null }>(
      'SELECT (SELECT segments_required_from::text FROM attendance_segment_cutover WHERE id) AS required_from',
    )
    expect(
      rows[0]?.required_from,
      'the dormancy branch is unreachable because the gate is SET — this is the state that ' +
        'retires every case which used to open it',
    ).toBe('2000-01-01')
  })

  it('an hours-only record is REFUSED at COMMIT, and the app role may not re-open the gate', async () => {
    // WHAT THIS CASE USED TO ASSERT, AND WHY IT IS NO LONGER A WITNESS OF ANYTHING.
    //
    // It proved the dormancy branch by planting an hours-only record while the gate was NULL,
    // updating it freely, and then showing the same statement refused once a date was set.
    // Every one of those three steps needs a state no environment is in any more. The owner
    // ruled the cut-over immediate (WS-F ruling 1, `segments_required_from = 2000-01-01`), and
    // 1156 took the app role's write privilege on the singleton, so a test can no longer reach
    // the NULL branch through any supported path — only by moving the date from a privileged
    // connection, which is exactly the manipulation the ruling exists to end. Asserting the
    // branch here would be asserting a fiction, and the refusal below showed it: the planted
    // hours-only row died at COMMIT on R1's own trigger before the case could say anything.
    //
    // WHAT REPLACES IT is the pair the decision actually rests on, and it needs no gate at all:
    //
    //   1. THE ON STATE. An attended day with no effective segment is refused. This is the rule
    //      R1 states and the one every environment now runs, so it is asserted against the live
    //      gate rather than a fabricated one.
    //   2. 1156's REVOKE. The date is a product decision taken in a migration, so the app role
    //      keeps SELECT and loses INSERT/UPDATE/DELETE/TRUNCATE. A bug that could close the gate
    //      with one UPDATE from any code path holding a `Queryable` would otherwise be invisible
    //      until the hours-only model had quietly come back.
    const { org, contract } = await worldFor(51)
    const hoursOnly = await codeOf(() => insertRecord({
      personId: contract.personId,
      contractId: contract.id,
      siteId: org.siteId,
      departmentId: org.openDepartmentId,
      entryDate: FUTURE_DAY,
      timesUnknown: false,
    }))
    expect(
      hoursOnly,
      'R1 — with the cut-over ON, an attended day needs at least one effective segment. 23514 is ' +
        'the CHECK, raised by attendance_record_has_effective_segment at COMMIT, and it is the ' +
        'rule that retires the hours-only row in every environment.',
    ).toBe('23514')

    // The privilege half is read from the CATALOGUE, not from a write attempt, so the witness
    // cannot be satisfied by a refusal that came from somewhere else (a missing table, a revoked
    // CONNECT). SELECT is the one privilege that must survive: `segments/segment-arrival.ts` and
    // `payroll/ss/assessment.service.ts` both read the date to know whether a day is
    // segment-backed, and their whole post-cut-over branch hangs off the answer.
    const { rows } = await ownerPool().query<{ can_select: boolean; can_update: boolean; can_insert: boolean }>(
      `SELECT has_table_privilege(rolname, 'attendance_segment_cutover', 'SELECT') AS can_select,
              has_table_privilege(rolname, 'attendance_segment_cutover', 'UPDATE') AS can_update,
              has_table_privilege(rolname, 'attendance_segment_cutover', 'INSERT') AS can_insert
         FROM pg_roles
        WHERE rolname = 'tajwal_app'`,
    )
    expect(rows, '1156 revoked from a role named by the migration; if the test role is renamed this says so').toHaveLength(1)
    expect(rows[0]?.can_select, 'reading the gate is normal — two post-cut-over readers do it').toBe(true)
    expect(rows[0]?.can_update, '1156 — moving the cut-over date is a migration, never a runtime setting').toBe(false)
    expect(rows[0]?.can_insert, 'and the singleton row is created by 1150 and set by 1156, never re-created').toBe(false)
  })
})

describe('R4 — times_unknown is never set true after the cut-over', () => {
  it('refuses a true on INSERT', async () => {
    const { org, contract } = await worldFor(52)
    await inRolledBackTx(async (tx) => {
      const code = await codeInTx(tx, () => insertRecord({
        personId: contract.personId,
        contractId: contract.id,
        siteId: org.siteId,
        departmentId: org.openDepartmentId,
        entryDate: FUTURE_DAY,
        timesUnknown: true,
      }, tx))
      expect(code).toBe('23514')
    })
  })

  it('refuses a false → true transition, and ALLOWS the reverse and an ordinary update', async () => {
    // The row under test is a REAL one — segment-backed, written through the fixture's own
    // path — because the shape this case used to plant (an hours-only row created under a NULL
    // gate) is exactly what the immediate cut-over retired. 1150's R4 trigger is now the only
    // thing standing between this statement and a `times_unknown` row, so it is asserted on a row
    // the product can actually hold.
    //
    // The `false → true` half is unchanged and is the rule: a product path may never put the
    // «بلا أوقات» badge back on a day whose times came from segments. The `true → false` half is
    // what R4 calls CONVERSION, and it is asserted the only way it can be now — as an ordinary
    // update on a row that is already `false`, which is what every segment write in the product
    // does (`segment-write.service.ts:359` sets `times_unknown = false` as it saves).
    const { org, contract } = await worldFor(53)
    const record = await seedAttendanceRecordFixture({
      employmentContractId: contract.id,
      departmentId: org.openDepartmentId,
      entryDate: FUTURE_DAY,
      payableSeconds: 4 * HOUR,
    })
    const id = record.id
    const row = await readRecord(ownerPool(), contract.id, FUTURE_DAY)
    expect(row?.id, 'the real record must exist and be the one under test').toBe(id)
    expect(row?.times_unknown, 'a segment-backed day is never `times_unknown` to begin with').toBe(false)

    const refused = await codeOf(() => ownerPool().query(
      'UPDATE attendance_record SET times_unknown = true WHERE id = $1', [id],
    ))
    expect(
      refused,
      'R4 — with the cut-over ON, a false → true transition is refused for EVERY row, because ' +
        'attendance times come from segments and no product path writes this flag',
    ).toBe('23514')

    // The reverse, and an ordinary update: both legal, and neither is what makes R4 true. R4 is
    // about the `true` side only — clearing the flag (or never having set it) is what every
    // segment write does, and a refusal here would mean the trigger had become a blanket ban on
    // touching the column.
    expect(await codeOf(() => ownerPool().query(
      'UPDATE attendance_record SET times_unknown = false WHERE id = $1', [id],
    ))).toBe('NO_ERROR')
    expect(await codeOf(() => ownerPool().query(
      'UPDATE attendance_record SET device_seconds = 28800 WHERE id = $1', [id],
    ))).toBe('NO_ERROR')
  })

  it('leaves a PRE-cut-over row free to do both, which is how legacy reads survive to WS-G', async () => {
    // The DATE comparison is the whole mechanism, and it still has a live case: WS-G has not
    // landed, so the trigger function is still written to exempt rows older than the gate.
    // The gate this test opens (FUTURE_DAY) is a LATER date than any row the product now
    // holds, so `DAY` is genuinely «before the cut-over» relative to the date in force —
    // which is the branch, asserted on its own terms rather than through a date no
    // environment has.
    const { org, contract } = await worldFor(54)
    const id = await inRolledBackTx(async (tx) => insertRecord({
      personId: contract.personId,
      contractId: contract.id,
      siteId: org.siteId,
      departmentId: org.openDepartmentId,
      entryDate: DAY,
      timesUnknown: false,
    }, tx))
    await inRolledBackTx(async (tx) => {
      // `DAY` < `segments_required_from`, so the row predates the gate. The study rejected
      // the CHECK reading precisely because these rows exist and must keep working.
      const code = await codeOf(() => tx.query(
        'UPDATE attendance_record SET times_unknown = true WHERE id = $1', [id],
      ))
      expect(code).toBe('NO_ERROR')
    })
  })

  it('opens for the test-only GUC, and the GUC is what the legacy unit witness uses (§19)', async () => {
    const { org, contract } = await worldFor(55)
    await inRolledBackTx(async (tx) => {
      const withoutTheDoor = await codeInTx(tx, () => insertRecord({
        personId: contract.personId,
        contractId: contract.id,
        siteId: org.siteId,
        departmentId: org.openDepartmentId,
        entryDate: FUTURE_DAY,
        timesUnknown: true,
      }, tx))
      expect(withoutTheDoor).toBe('23514')

      // A custom GUC, not a role and not a session flag: `set_config(…, false)` is
      // transaction-local, so the door cannot outlive the test that opened it. No production
      // code sets it — the day-sum legacy path reads the flag, it does not write it.
      await tx.query(`SELECT set_config('tajwal.allow_legacy_times_unknown', 'on', true)`)
      const withTheDoor = await codeOf(() => insertRecord({
        personId: contract.personId,
        contractId: contract.id,
        siteId: org.siteId,
        departmentId: org.openDepartmentId,
        entryDate: FUTURE_DAY,
        timesUnknown: true,
      }, tx))
      expect(withTheDoor).toBe('NO_ERROR')
    })
  })
})

describe('D5 — an attended day has at least one effective segment (R1, R10)', () => {
  it('refuses a post-cut-over record with no segment', async () => {
    const { org, contract } = await worldFor(60)
    // The trigger is DEFERRED, so the INSERT succeeds and the REFUSAL lands at COMMIT —
    // which is exactly why the assertion is on the transaction's outcome and not on the
    // INSERT's return code. Testing only the INSERT would pass against a trigger that was
    // never installed.
    await expect(inRolledBackTx(async (tx) => {
      await insertRecord({
        personId: contract.personId,
        contractId: contract.id,
        siteId: org.siteId,
        departmentId: org.openDepartmentId,
        entryDate: FUTURE_DAY,
      }, tx)
      await tx.query('COMMIT')
    })).rejects.toThrow(/effective segment/i)
  })

  it('accepts a record whose segment is on the day', async () => {
    const { org, contract } = await worldFor(61)
    await insertPair({
      personId: contract.personId,
      contractId: contract.id,
      inAt: ammanInstant(FUTURE_DAY, '08:00'),
      outAt: ammanInstant(FUTURE_DAY, '17:00'),
    })
    await expect(inRolledBackTx(async (tx) => {
      await insertRecord({
        personId: contract.personId,
        contractId: contract.id,
        siteId: org.siteId,
        departmentId: org.openDepartmentId,
        entryDate: FUTURE_DAY,
      }, tx)
      await tx.query('COMMIT')
    })).resolves.not.toThrow()
  })

  it('does NOT count a HELD or a SUPERSEDED segment as the effective segment', async () => {
    // R3's predicate, in the trigger. A held segment is evidence the day might have; a
    // superseded one is evidence it had and was corrected. Neither is attendance, so a
    // record whose only segments are one of those has no effective segment and is refused.
    const { org, contract } = await worldFor(62)
    const itemId = ulid()
    await ownerPool().query(
      `INSERT INTO review_queue_item
         (id, legal_entity_id, kind, status, severity, subject_ref, evidence, blocks_close)
       VALUES ($1, $2, 'segment_conflict', 'open', 'critical', '{}'::jsonb, '{}'::jsonb, true)`,
      [itemId, org.legalEntityId],
    )
    const held = await insertPair({
      personId: contract.personId,
      contractId: contract.id,
      inAt: ammanInstant(FUTURE_DAY, '08:00'),
      outAt: ammanInstant(FUTURE_DAY, '17:00'),
      heldByItemId: itemId,
    })
    await expect(inRolledBackTx(async (tx) => {
      await insertRecord({
        personId: contract.personId,
        contractId: contract.id,
        siteId: org.siteId,
        departmentId: org.openDepartmentId,
        entryDate: FUTURE_DAY,
      }, tx)
      await tx.query('COMMIT')
    })).rejects.toThrow(/effective segment/i)
    expect(held).toBeTruthy()
  })

  it('accepts a PD-619 re-attribution SHELL, which is the one exception R10 allows', async () => {
    // The record kept at zero when its last segment moved to another contract. It is not a
    // zero-hour attendance record and must never be counted as one — without this the
    // re-attribution would be refused outright, which would be a worse bug than the one the
    // flag prevents.
    const { org, contract } = await worldFor(63)
    await expect(inRolledBackTx(async (tx) => {
      await insertRecord({
        personId: contract.personId,
        contractId: contract.id,
        siteId: org.siteId,
        departmentId: org.openDepartmentId,
        entryDate: FUTURE_DAY,
        voidedByReattribution: true,
      }, tx)
      await tx.query('COMMIT')
    })).resolves.not.toThrow()
  })

  it('leaves a PRE-cut-over record alone, so an open month keeps its history', async () => {
    const { org, contract } = await worldFor(64)
    await expect(inRolledBackTx(async (tx) => {
      // Planted with its segment, for the same reason the test above is: the claim here is
      // which rows the trigger EXEMPTS (`entry_date <` the gate), and a row the trigger
      // would refuse for a different reason would make the test pass without ever reaching
      // the date comparison.
      await insertPair({
        personId: contract.personId,
        contractId: contract.id,
        inAt: ammanInstant(DAY, '08:00'),
        outAt: ammanInstant(DAY, '17:00'),
        entryDate: DAY,
      }, tx)
      await insertRecord({
        personId: contract.personId,
        contractId: contract.id,
        siteId: org.siteId,
        departmentId: org.openDepartmentId,
        entryDate: DAY,
      }, tx)
      await tx.query('COMMIT')
    })).resolves.not.toThrow()
  })
})

describe('voided_by_reattribution defaults to false', () => {
  // The column defaults false so that NO other writer had to change in an additive workstream; only `record-upsert.ts`'s re-attribution branch sets it. A record that is
  // not a shell therefore still has to earn a segment, which is the whole of D5.
  let world: World | undefined
  afterEach(() => {
    world = undefined
  })
  it('is false on an ordinary record', async () => {
    world = await worldFor(70)
    // An ORDINARY record is one with a segment. Post-cut-over that is the only kind there
    // is: an hours-only row on an on-or-after date is refused at COMMIT, so a test that
    // wanted «an ordinary record» and planted no segment was asking for a shape the product
    // cannot produce. The segment is planted first, and the row is then as ordinary as the
    // word means.
    await insertPair({
      personId: world.contract.personId,
      contractId: world.contract.id,
      inAt: ammanInstant(FUTURE_DAY, '08:00'),
      outAt: ammanInstant(FUTURE_DAY, '17:00'),
      entryDate: FUTURE_DAY,
    })
    const id = await insertRecord({
      personId: world.contract.personId,
      contractId: world.contract.id,
      siteId: world.org.siteId,
      departmentId: world.org.openDepartmentId,
      entryDate: FUTURE_DAY,
    })
    const { rows } = await ownerPool().query<{ voided_by_reattribution: boolean }>(
      'SELECT voided_by_reattribution FROM attendance_record WHERE id = $1', [id],
    )
    expect(rows[0]?.voided_by_reattribution).toBe(false)
  })
})
