import { afterAll, afterEach, beforeAll, describe, expect, it } from 'vitest'
import { DOMAIN_ERROR_CODES, DomainError } from '@tajwal/contracts'
import { createChainService } from '../../../src/surfaces/workflow/index.js'
import { createDailySheetService } from '../../../src/surfaces/sync/index.js'
import type { ScopeContext } from '../../../src/kernel/iam/index.js'
import type { WriteContext } from '../../../src/platform/db/repository.js'
import { withTransaction } from '../../../src/platform/db/tx.js'
import { today } from '../../../src/platform/time.js'
import { seedChainFixture } from '../../fixtures/p6/chains.js'
import { ownerPool } from '../../setup.js'
import { createTestApp, type TestApp } from '../../support/app.js'
import { seedRoutingWorld } from './fixtures.js'

// PD-720 §3: removing (archiving) a chain and signing a sheet onto the same chain serialise.
//   (a) a sign that has resolved the chain (FOR SHARE) and not yet committed makes a concurrent
//       archive wait; once the sign commits, the archive is refused `chain_in_use`.
//   (b) an archive that holds the chain (FOR UPDATE) and has not committed makes a concurrent
//       resolve wait; once the archive commits, the resolve finds no chain (ChainNotResolved), so
//       the sign is refused with ApprovalChainMissing.
// Both interleavings run on separate pooled connections. The holder transaction is the real
// service call (`remove` / `sign` join the transaction in scope through `inTransaction`), and it
// is held open by a test-owned gate, not by a sleep. "Blocked" is observed in `pg_stat_activity`
// (a backend waiting on the holder's pid), and "still pending" is a timed probe.

const SHEET_DATE = '2026-09-01'
const STILL_PENDING_MS = 300
const BLOCK_WAIT_MS = 5_000

type Outcome = { status: 'fulfilled'; value: unknown } | { status: 'rejected'; reason: unknown }

/** A promise that is resolved by the test, so a holder can be held open until the test says so. */
function deferred(): { promise: Promise<void>; resolve: () => void } {
  let resolve!: () => void
  const promise = new Promise<void>((done) => { resolve = done })
  return { promise, resolve }
}

/** Tracks a promise without ever leaving it unhandled. `done` never rejects. */
function track<T>(work: Promise<T>): { settled: () => boolean; done: Promise<Outcome> } {
  let settled = false
  const done = work.then(
    (value): Outcome => { settled = true; return { status: 'fulfilled', value } },
    (reason: unknown): Outcome => { settled = true; return { status: 'rejected', reason } },
  )
  return { settled: () => settled, done }
}

function fieldPaths(error: unknown): Array<{ path: string; code: string }> {
  if (!(error instanceof DomainError)) throw new Error(`expected a DomainError, got ${String(error)}`)
  const fields = (error.details?.['fields'] as Array<{ path: string; code: string }> | undefined) ?? []
  return fields.map(({ path, code }) => ({ path, code }))
}

async function backendPid(tx: { query: (sql: string) => Promise<{ rows: Array<{ pid: number }> }> }): Promise<number> {
  const { rows } = await tx.query('SELECT pg_backend_pid() AS pid')
  return rows[0]!.pid
}

/**
 * Polls `pg_stat_activity` until a backend waits behind the holder's pid on a statement that
 * names `approval_chain`. Returns that statement's text. Throws after BLOCK_WAIT_MS with the
 * blocked backends it did see, so a missing lock is a clear failure, not a hang.
 */
async function waitForWaiterBehind(holderPid: number, mentions: RegExp): Promise<string> {
  const deadline = Date.now() + BLOCK_WAIT_MS
  for (;;) {
    const { rows } = await ownerPool().query<{ pid: number; query: string; wait_event_type: string | null }>(
      `SELECT pid, query, wait_event_type FROM pg_stat_activity
        WHERE datname = current_database() AND $1 = ANY(pg_blocking_pids(pid))`,
      [holderPid],
    )
    const waiter = rows.find((row) => mentions.test(row.query))
    if (waiter) return waiter.query
    if (Date.now() > deadline) {
      throw new Error(
        `no approval_chain statement waited behind holder pid ${holderPid} within ${BLOCK_WAIT_MS} ms; ` +
          `blocked backends: ${JSON.stringify(rows)}`,
      )
    }
    await new Promise((resume) => setTimeout(resume, 25))
  }
}

function pending(label: string, settled: () => boolean): Promise<void> {
  return new Promise((resume) => setTimeout(resume, STILL_PENDING_MS)).then(() => {
    if (settled()) throw new Error(`${label} finished while it should have been blocked`)
  })
}

async function chainRow(chainId: string) {
  const { rows } = await ownerPool().query<{ archived_at: Date | null }>(
    'SELECT archived_at FROM approval_chain WHERE id = $1', [chainId])
  return rows[0]
}

async function instanceCount(where: { chainId?: string; sheetId?: string }): Promise<number> {
  const clauses: string[] = []
  const values: string[] = []
  if (where.chainId) { values.push(where.chainId); clauses.push(`chain_id = $${values.length}`) }
  if (where.sheetId) { values.push(where.sheetId); clauses.push(`daily_sheet_id = $${values.length}`) }
  const { rows } = await ownerPool().query<{ n: number }>(
    `SELECT count(*)::int AS n FROM approval_instance WHERE ${clauses.join(' AND ')}`, values)
  return rows[0]!.n
}

/** The whole-spec invariant: no approval_instance row names an archived chain. */
async function expectNoInstanceOnArchivedChain(): Promise<void> {
  const { rows } = await ownerPool().query<{ n: number }>(
    `SELECT count(*)::int AS n FROM approval_instance ai
       JOIN approval_chain c ON c.id = ai.chain_id
      WHERE c.archived_at IS NOT NULL`,
  )
  expect(rows[0]?.n, 'approval_instance rows pinned to an archived chain').toBe(0)
}

/** The department override the race is about, plus the sign and archive contexts for the world. */
async function raceWorld(app: TestApp, n: number) {
  const world = await seedRoutingWorld(app, [SHEET_DATE], { n })
  const override = await seedChainFixture({
    n: n + 1,
    scopeKind: 'department',
    scopeRef: world.org.openDepartmentId,
    clientApprovalEnabled: false,
    validFrom: '2026-01-01',
    stations: [
      { sequence: 1, stationKind: 'preparer', roleCode: 'site_supervisor' },
      { sequence: 2, stationKind: 'custom', roleCode: 'department_head' },
    ],
  })
  const sheet = world.sheets[0]!
  const writeAs = (requestId: string): WriteContext => ({
    actorId: world.preparer.userAccountId,
    actorRole: 'site_supervisor',
    realm: 'staff',
    requestId,
    legalEntityId: world.org.legalEntityId,
  })
  const archiveBy = { ...writeAs(`chain-race-archive-${n}`), actorRole: 'super_admin' }
  const scope: ScopeContext = {
    principal: {
      userAccountId: world.preparer.userAccountId,
      realm: 'staff',
      roles: ['site_supervisor'],
      permissions: ['attendance.attendance_record.manage', 'workflow.approval.act', 'workflow.approval.read'],
      legalEntityId: world.org.legalEntityId,
    },
    scopes: [
      { kind: 'legal_entity', ref: world.org.legalEntityId },
      { kind: 'department', ref: world.org.openDepartmentId },
    ],
    asOf: today(),
  }
  const signInput = { signed_by: world.preparer.userAccountId, note: null, route: [override.stations[1]!.id] }
  // `sign` opens its own transaction with `inTransaction`, which joins one already in scope.
  const sign = () => createDailySheetService().sign(sheet.id, signInput, writeAs(`chain-race-sign-${n}`), scope)
  return { override, sheet, archiveBy, sign }
}

describe('S · archive and sign on one chain serialise (PD-720 §3)', () => {
  let app: TestApp

  beforeAll(async () => { app = await createTestApp() })
  // The whole-spec check, after every case. Each test truncates the database before it starts
  // (test/setup.ts beforeEach), so a check written as a later `it` would see an empty database
  // and pass whatever the earlier cases left behind. afterEach runs before the next truncation,
  // so every case's leftovers are counted, including the last case's.
  afterEach(async () => { await expectNoInstanceOnArchivedChain() })
  afterAll(async () => { await app?.close() })

  it('(a) a sign holding the chain FOR SHARE makes the archive wait; after the sign commits the archive is refused chain_in_use', async () => {
    const { override, sheet, archiveBy, sign } = await raceWorld(app, 8901)
    const signed = deferred()
    const release = deferred()
    let holderPid = 0
    // The holder is the sign itself, run inside one transaction: `sign` joins it, so its
    // FOR SHARE on the resolved chain and its approval_instance insert stay uncommitted.
    const holder = track(withTransaction(async (tx) => {
      holderPid = await backendPid(tx)
      await sign()
      signed.resolve()
      await release.promise
    }))
    let archive: ReturnType<typeof track> | undefined
    try {
      await Promise.race([
        signed.promise,
        holder.done.then((outcome) => {
          if (outcome.status === 'rejected') throw outcome.reason
        }),
      ])
      // Only now does the archive start: the sign holds the chain, so the archive must queue behind it.
      archive = track(createChainService().remove(override.chainId, archiveBy))
      // The archive's own statement (FOR UPDATE or the archived_at UPDATE) is the one that waits.
      const waiter = await waitForWaiterBehind(holderPid, /approval_chain/)
      expect(waiter).toMatch(/approval_chain/)
      await pending('archive', archive.settled)

      release.resolve()
      expect((await holder.done).status, 'the sign must commit').toBe('fulfilled')
      const archived = await archive.done
      expect(archived.status).toBe('rejected')
      if (archived.status === 'rejected') {
        expect(fieldPaths(archived.reason)).toContainEqual({ path: 'chain_id', code: 'chain_in_use' })
      }
      expect(await chainRow(override.chainId)).toEqual({ archived_at: null })
      expect(await instanceCount({ chainId: override.chainId })).toBe(1)
      expect(await instanceCount({ sheetId: sheet.id })).toBe(1)
    } finally {
      release.resolve()
      await Promise.allSettled([holder.done, archive?.done])
    }
  })

  it('(b) an archive holding the chain FOR UPDATE makes the resolve wait; after the archive commits the sign is refused ApprovalChainMissing', async () => {
    const { override, sheet, archiveBy, sign } = await raceWorld(app, 8911)
    const archived = deferred()
    const release = deferred()
    let holderPid = 0
    // The holder is the archive itself, run inside one transaction: `remove` joins it, so its
    // FOR UPDATE and its archived_at UPDATE stay uncommitted until the gate opens.
    const holder = track(withTransaction(async (tx) => {
      holderPid = await backendPid(tx)
      await createChainService().remove(override.chainId, archiveBy)
      archived.resolve()
      await release.promise
    }))
    const signing = track(sign())
    try {
      await Promise.race([
        archived.promise,
        holder.done.then((outcome) => {
          if (outcome.status === 'rejected') throw outcome.reason
        }),
      ])
      // The sign's own statement waits: its resolve (FOR SHARE), or its approval_instance insert,
      // whose foreign-key check takes the same chain row.
      const waiter = await waitForWaiterBehind(holderPid, /approval_chain|approval_instance/)
      expect(waiter).toMatch(/approval_chain|approval_instance/)
      await pending('sign', signing.settled)

      release.resolve()
      expect((await holder.done).status, 'the archive must commit').toBe('fulfilled')
      const outcome = await signing.done
      expect(outcome.status).toBe('rejected')
      if (outcome.status === 'rejected') {
        expect(outcome.reason).toBeInstanceOf(DomainError)
        expect((outcome.reason as DomainError).code).toBe(DOMAIN_ERROR_CODES.ApprovalChainMissing)
      }
      expect(await chainRow(override.chainId)).toEqual({ archived_at: expect.any(Date) })
      expect(await instanceCount({ chainId: override.chainId })).toBe(0)
      expect(await instanceCount({ sheetId: sheet.id })).toBe(0)
      const { rows } = await ownerPool().query<{ status: string }>(
        'SELECT status FROM daily_sheet WHERE id = $1', [sheet.id])
      expect(rows[0]?.status).toBe('open')
    } finally {
      release.resolve()
      await Promise.allSettled([holder.done, signing.done])
    }
  })

})
