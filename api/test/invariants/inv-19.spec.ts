import { beforeEach, describe, expect, it } from 'vitest'
import { appRolePool, ownerPool } from '../setup.js'
import {
  DOC_NEXT_PERIOD,
  DOC_PERIOD,
  addAttendanceDay,
  insertRow,
  nextDocId,
  seedDocumentsWorld,
  type DocumentsWorld,
} from '../fixtures/p7/documents-world.js'

/**
 * `api/test/invariants/inv-19.spec.ts` — the phase-7 gate row at
 * `docs/phases/phase-7-billing/gate.md:17`:
 *
 *   > `UPDATE` and `DELETE` on a `billing_line` whose invoice is `issued` raise from the
 *   > trigger; on `credited` / `superseded` likewise; an `adjustment` line with
 *   > `adjusts_billing_line_id` inserts fine; `invoice_line` rows of an issued invoice
 *   > reject `UPDATE`.
 *
 * WHAT THIS FILE IS, AND IS NOT. `gates/p7/schema-0701-0708.spec.ts` owns the DDL in depth;
 * this file is the INVARIANT-level statement: an issued (or credited, or superseded)
 * document freezes the lines that belong to it, and the ONLY way past that freeze is a NEW
 * adjusting line. It asserts the assertable contract the API maps `InvoiceImmutable` from —
 * SQLSTATE **P7001** — not merely that a write "did not happen" (CONVENTIONS §5).
 *
 * INV-19 IS ALREADY ENFORCED by the landed 0704 triggers (`billing_line`,
 * `invoice_line`, `invoice`, `credit_note`, `credit_note_line`). This file is therefore
 * EXPECTED GREEN, and is only trusted because it was SABOTAGE-PROVEN (ORCHESTRATION §2.5 A):
 * `ALTER TABLE … DISABLE TRIGGER` in a transaction makes the guarded UPDATE land (the
 * control below, run every time), and a lane-DB run with both triggers disabled is RED.
 *
 * R-5's order is respected in the arrange: a DRAFT invoice is built, its lines are attached
 * (attaching to an issued document is itself refused), and only then does the invoice move to
 * `issued` — the same order the issue transaction uses.
 *
 * The app role is the actor for the UPDATEs: it HAS `UPDATE` on `billing_line` / `invoice_line`
 * (0703, 0704), so the trigger — not a missing grant — is the rail. `DELETE` is a different
 * rail entirely: the app role has no DELETE (INV-10, 42501), and the trigger catches the owner.
 * Both are asserted, because "no hard delete" and "issued means frozen" are two different laws.
 */

const HOUR = 3600

type Frozen = {
  world: DocumentsWorld
  invoiceId: string
  lineId: string
  invoiceLineId: string
}

async function seedOneLineWorld(): Promise<DocumentsWorld> {
  const world = await seedDocumentsWorld({ names: ['ماهر كفنيّ'] })
  const person = world.people[0]
  if (!person) throw new Error('inv-19: the fixture seeded no person')
  await addAttendanceDay(world, person.id, `${DOC_PERIOD}-01`, [
    { hour_class: 'regular', seconds: 8 * HOUR },
  ])
  return world
}

/** The R-5 order: build DRAFT, attach the lines, then set the invoice `issued`/`credited`/`superseded`. */
async function frozenInvoice(
  world: DocumentsWorld,
  status: 'issued' | 'credited' | 'superseded',
): Promise<Frozen> {
  const person = world.people[0]
  if (!person) throw new Error('inv-19: the fixture seeded no person')
  const line = (
    await ownerPool().query<{ id: string }>(
      'SELECT id FROM billing_line WHERE person_id = $1 ORDER BY id LIMIT 1',
      [person.id],
    )
  ).rows[0]
  if (!line) throw new Error('inv-19: no billing_line was seeded')

  const invoiceId = nextDocId('INVC')
  await insertRow('invoice', {
    id: invoiceId,
    client_id: world.org.clientId,
    commercial_contract_id: world.org.commercialContractId,
    work_package_id: world.org.workPackageId,
    period: DOC_PERIOD,
    status: 'draft',
  })
  // Attached WHILE DRAFT — E4's INSERT rail refuses attaching to an issued document.
  await ownerPool().query(
    "UPDATE billing_line SET invoice_id = $2, status = 'invoiced' WHERE id = $1",
    [line.id, invoiceId],
  )
  const invoiceLineId = nextDocId('INVL')
  await insertRow('invoice_line', {
    id: invoiceLineId,
    invoice_id: invoiceId,
    sort_order: 1,
    description_ar: 'بند احتساب',
    uom: 'hour',
    quantity_seconds: 8 * HOUR,
    unit_rate: '2.5000',
    amount: '20.0000',
    period_of_work: DOC_PERIOD,
  })
  await ownerPool().query(
    `UPDATE invoice SET status = 'issued', number = $2, issued_at = now(), issued_by = $3
      WHERE id = $1`,
    [invoiceId, 'INV-2026-0001', world.readerUserId],
  )

  if (status === 'credited') {
    await ownerPool().query("UPDATE invoice SET status = 'credited' WHERE id = $1", [invoiceId])
  } else if (status === 'superseded') {
    const replacement = nextDocId('INVC')
    await insertRow('invoice', {
      id: replacement,
      client_id: world.org.clientId,
      commercial_contract_id: world.org.commercialContractId,
      work_package_id: world.org.workPackageId,
      period: DOC_NEXT_PERIOD,
      status: 'draft',
    })
    await ownerPool().query(
      "UPDATE invoice SET status = 'superseded', superseded_by_invoice_id = $2 WHERE id = $1",
      [invoiceId, replacement],
    )
  }

  return { world, invoiceId, lineId: line.id, invoiceLineId }
}

describe('INV-19 — an issued document freezes its lines (gate.md:17, R-5, 0704)', () => {
  let world: DocumentsWorld
  beforeEach(async () => {
    world = await seedOneLineWorld()
  })

  it.each(['issued', 'credited', 'superseded'] as const)(
    'the app role cannot UPDATE a billing_line of a %s invoice (P7001)',
    async (status) => {
      const { lineId } = await frozenInvoice(world, status)
      const pool = appRolePool()
      try {
        await expect(
          pool.query('UPDATE billing_line SET trace_id = $2 WHERE id = $1', [lineId, 'x']),
        ).rejects.toMatchObject({ code: 'P7001' })
      } finally {
        await pool.end()
      }
    },
  )

  it.each(['issued', 'credited', 'superseded'] as const)(
    'the app role cannot UPDATE an invoice_line of a %s invoice (P7001)',
    async (status) => {
      const { invoiceLineId } = await frozenInvoice(world, status)
      const pool = appRolePool()
      try {
        await expect(
          pool.query('UPDATE invoice_line SET description_ar = $2 WHERE id = $1', [
            invoiceLineId,
            'x',
          ]),
        ).rejects.toMatchObject({ code: 'P7001' })
      } finally {
        await pool.end()
      }
    },
  )

  it('an invoice_line cannot be ATTACHED to an issued invoice (P7001)', async () => {
    const { invoiceId } = await frozenInvoice(world, 'issued')
    const pool = appRolePool()
    try {
      await expect(
        pool.query(
          `INSERT INTO invoice_line
             (id, invoice_id, sort_order, description_ar, uom, quantity_seconds, unit_rate, amount,
              period_of_work)
           VALUES ($1, $2, 2, 'بند ثانٍ', 'hour', 3600, '2.5000', '2.5000', $3)`,
          [nextDocId('INVL'), invoiceId, DOC_PERIOD],
        ),
      ).rejects.toMatchObject({ code: 'P7001' })
    } finally {
      await pool.end()
    }
  })

  it('DELETE is refused twice over: the app role by privilege (42501), the owner by the trigger (P7001)', async () => {
    const { lineId } = await frozenInvoice(world, 'issued')
    const pool = appRolePool()
    try {
      await expect(
        pool.query('DELETE FROM billing_line WHERE id = $1', [lineId]),
      ).rejects.toMatchObject({ code: '42501' })
    } finally {
      await pool.end()
    }
    await expect(
      ownerPool().query('DELETE FROM billing_line WHERE id = $1', [lineId]),
    ).rejects.toMatchObject({ code: 'P7001' })
  })

  it('an adjustment line with adjusts_billing_line_id inserts fine on a DRAFT document', async () => {
    const { lineId } = await frozenInvoice(world, 'issued')
    // A DRAFT invoice to hold the adjustment: the correction is a NEW line (§2.7),
    // never an edit of the frozen original.
    const draftId = nextDocId('INVC')
    await insertRow('invoice', {
      id: draftId,
      client_id: world.org.clientId,
      commercial_contract_id: world.org.commercialContractId,
      work_package_id: world.org.workPackageId,
      period: DOC_NEXT_PERIOD,
      status: 'draft',
    })
    const pool = appRolePool()
    try {
      await expect(
        pool.query(
          `INSERT INTO billing_line
             (id, source_kind, adjusts_billing_line_id, period_of_work, commercial_contract_id,
              hour_class, classification_source, quantity_seconds, uom, unit_rate, rate_source,
              exact_amount, amount, invoice_id)
           VALUES ($1, 'adjustment', $2, $3, $4, 'overtime', 'none', 3600, 'hour',
                   '3.7500', 'price_list', '3.7500', '3.7500', $5)`,
          [nextDocId('BLIN'), lineId, DOC_PERIOD, world.org.commercialContractId, draftId],
        ),
      ).resolves.toBeDefined()
    } finally {
      await pool.end()
    }
  })

  it('the trigger is load-bearing — disabled in a transaction, the guarded UPDATE lands; rollback restores it', async () => {
    const { lineId } = await frozenInvoice(world, 'issued')
    const client = await ownerPool().connect()
    try {
      await client.query('BEGIN')
      await client.query(
        'ALTER TABLE billing_line DISABLE TRIGGER billing_line_immutable_when_issued',
      )
      const updated = await client.query('UPDATE billing_line SET trace_id = $2 WHERE id = $1', [
        lineId,
        'sabotage',
      ])
      // With the rail off the violation goes through — which is what makes the assertion
      // above a test of the trigger rather than of some unrelated accident.
      expect(updated.rowCount).toBe(1)
    } finally {
      await client.query('ROLLBACK').catch(() => undefined)
      client.release()
    }
    // After the rollback the rail is back, and the same write is refused again.
    const pool = appRolePool()
    try {
      await expect(
        pool.query('UPDATE billing_line SET trace_id = $2 WHERE id = $1', [lineId, 'x']),
      ).rejects.toMatchObject({ code: 'P7001' })
    } finally {
      await pool.end()
    }
  })
})
