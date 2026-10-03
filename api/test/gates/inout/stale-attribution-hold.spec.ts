import { beforeEach, describe, expect, it } from 'vitest'
import { createAttributionService } from '../../../src/operations/attendance/index.js'
import { attendanceDayFacts } from '../../../src/operations/attendance/facts/day-facts.js'
import {
  legalEntityGateScope,
  readUnassessedDayGaps,
} from '../../../src/operations/attendance/facts/unassessed-day-gaps.js'
import {
  defaultLegalEntityId,
  seedContractFixture,
  seedOrgFixture,
  seedPersonFixture,
} from '../../fixtures/p1/index.js'
import { seedAttendanceRuleLayer, seedImportBatchFixture, seedPunchEventsFixture, seedPunchPairFixture } from '../../fixtures/p3/index.js'
import { seedRosterCoverFixture } from '../../fixtures/p2/index.js'
import { ammanInstant } from '../../fixtures/corpus/index.js'
import { ownerPool } from '../../setup.js'
import { seedRoles } from '../../../db/seed/access-control.js'

/**
 * PD-673 WS-F lane H1 — a STALE `attribution_ambiguous` item must not hold a day (owner
 * ruling, 3 Oct 2026: «a hold whose subject no longer exists is stale and must not hold a day»).
 *
 * ## THE DEFECT, IN THE ORDER THE PRODUCT ACTUALLY DOES THINGS
 * `attribution_ambiguous` is step 4 of the four-step chain: when the person holds several live
 * contracts and the pair cannot be placed, the FALLBACK IS OFFERED, NEVER APPLIED. The item's
 * subject is therefore not «a person-day» — it is «the UNATTRIBUTED punch pair(s) on that
 * person-day», which is exactly the promise its one admissible resolution makes.
 *
 * That subject can go away while the item stays open. Nothing in the chain closes it: a later
 * run answers at step 1, 2 or 3 (a work code lands, a roster rule is written, a contract is
 * amended), the pair is attributed, and the item raised about the decision that no longer exists
 * is still `open`. Its own resolution then refuses with the truth —
 * «there is no current unattributed punch pair left on this person-day, so no resolution was
 * recorded» (`queue.service.ts`'s `assignAttributionContracts`, 409 `DatedRowStarted`) — so an
 * operator is left holding a ticket that can never be closed.
 *
 * ## WHY THAT IS MONEY, NOT COSMETICS (this is what the seed witnesses caught)
 * One person, two live contracts. The pair is attributed to the FIRST contract, so the first
 * contract's day has a record. The SECOND contract's day has none — correctly, nobody worked it —
 * and reads its state from day-facts, where the open item is a `PRESENCE_HOLDING_KIND`. So:
 *   · the second contract-day reads `pending`, not `absent`: still a hold, so the ABSENCE POLICY
 *     cannot resolve it, and no absence decision can ever be taken for it;
 *   · under the immediate cut-over (PD-673 R10) a `pending` day with no record IS an
 *     `unassessed_day` gap — the loud refusal the owner ruled for;
 *   · so the payroll run for that contract refuses, its payment run can never start, and the
 *     gate names a day that nobody is waiting to decide anything about.
 * That is the `GAS-D02` sibling refusal the dev-seed witnesses hit, and it is a product defect
 * wearing a seed's clothes: the seed only exposes it, it does not cause it.
 *
 * ## THE FIX, IN TWO HALVES, AND WHY BOTH
 * 1. AT THE SOURCE (`attribution.service.ts`): the chain answering a person-day settles the
 *    ambiguity in fact, so it closes the item in the same transaction as the attribution, as one
 *    audited system act — the shape and precedent of `resolvePairedUnpairedPunchItems` (a
 *    committed pair closes its `unpaired_punch` item). Conditional on the subject being gone;
 *    a pair still waiting for a contract keeps its item open and keeps holding the day.
 * 2. AT THE READER (`day-facts.ts`'s `loadHoldingItems`): a subject-gone hold does not hold a
 *    day. The attribution writer above covers every path that goes through the chain, but the
 *    day-facts read is also reached by worlds the chain never saw — a re-attribution shell, a
 *    merge, an import rerun, and the seed's own direct SQL — and «a hold with nothing to decide»
 *    is not a hold whoever created it.
 * The two halves share ONE predicate, character for character, with the refusal that already
 * says the same thing out loud, so the writer and the reader cannot drift apart about what
 * «the subject still exists» means.
 *
 * ## WHAT IS NOT ASSERTED HERE
 * No payroll run is started. This file pins the CAUSE — item closed, day not held, no gap — and
 * the end-to-end money consequence is the dev-seed witnesses themselves
 * (`gates/p5/dev-seed-walk`, `gates/p6/seed-witnesses`,
 * `gates/p4/dev-seed-historical-witnesses`), which start the sibling run and are asserted there.
 * Two witnesses of one defect in two layers is the proportion the QA rule asks for; a third copy
 * of a payroll run would be evidence without coverage.
 */

const ENTRY_DATE = '2026-08-02'
const PERIOD = '2026-08'
const IN_TIME = '08:00'
const OUT_TIME = '16:00'

type World = {
  personId: string
  legalEntityId: string
  batchId: string
  firstContractId: string
  secondContractId: string
  pairId: string
  inPunchId: string
}

let world: World

describe('PD-673 R7/R10 · a settled attribution closes its own ambiguity item, and a subject-gone hold does not hold a day', () => {
  beforeEach(async () => {
    // `role` is truncated before every test and the rule layer seeds no catalogue, so the queue
    // SLA's default `escalates_to_role` would resolve to nothing (attribution-chain's own note).
    await seedRoles()
    await seedAttendanceRuleLayer()

    const org = await seedOrgFixture()
    const worker = await seedPersonFixture({ n: 1, nameAr: 'إسناد ملتبس ثم محسوم' })

    // TWO live contracts, no work code anywhere, no roster for either: only step 4 can answer.
    // The sibling carries `departmentId: null` for the same reason attribution-chain's own
    // step-4 world does: `employment_contract_no_same_post_overlap` (0103) refuses two
    // contracts of one person at the same site+department+job title, and the sibling is a
    // second post, not a second copy of the first.
    const first = await seedContractFixture({
      n: 1,
      personId: worker.id,
      siteId: org.siteId,
      departmentId: org.openDepartmentId,
    })
    const second = await seedContractFixture({
      n: 2,
      personId: worker.id,
      siteId: org.siteId,
      departmentId: null,
    })

    // Roster BOTH contracts, on the SAME window, so the day is a rostered WORK day — the only
    // kind of day a hold can keep `pending`, and the only kind the unassessed-day gap counts
    // (so the money story is real). It does NOT make the attribution decidable: step 2 asks for
    // EXACTLY ONE contract whose window contains the IN, and two contracts on one window leave
    // it with nothing to answer with, which is precisely the ambiguity this file is about.
    await seedRosterCoverFixture({
      contractIds: [first.id, second.id],
      period: PERIOD,
      siteId: org.siteId,
    })

    const batch = await seedImportBatchFixture({ siteId: org.siteId })
    const inAt = ammanInstant(ENTRY_DATE, IN_TIME)
    const outAt = ammanInstant(ENTRY_DATE, OUT_TIME)
    const { events } = await seedPunchEventsFixture(
      batch.id,
      [
        {
          deviceSerial: 'H1-DEV',
          rawBadge: 'H1-BADGE',
          punchedAt: inAt,
          punchState: 'check_in',
          entryDateProvisional: ENTRY_DATE,
          personId: worker.id,
          resolutionStatus: 'resolved',
        },
        {
          deviceSerial: 'H1-DEV',
          rawBadge: 'H1-BADGE',
          punchedAt: outAt,
          punchState: 'check_out',
          entryDateProvisional: ENTRY_DATE,
          personId: worker.id,
          resolutionStatus: 'resolved',
        },
      ],
      { deviceSiteId: org.siteId },
    )
    const [inPunch, outPunch] = events
    if (!inPunch || !outPunch) throw new Error('H1 witness: seedPunchEventsFixture returned no punches')

    const pair = await seedPunchPairFixture({
      inEventId: inPunch.id,
      inEventPunchedAt: inPunch.punchedAt,
      outEventId: outPunch.id,
      outEventPunchedAt: outPunch.punchedAt,
      inAt,
      outAt,
      entryDate: ENTRY_DATE,
      personId: worker.id,
      importBatchId: batch.id,
    })

    world = {
      personId: worker.id,
      legalEntityId: await defaultLegalEntityId(),
      batchId: batch.id,
      firstContractId: first.id,
      secondContractId: second.id,
      pairId: pair.id,
      inPunchId: inPunch.id,
    }
  })

  async function openItem(): Promise<{ id: string; status: string; resolution_kind: string | null; resolved_by: string | null; resolution_ref: Record<string, unknown> | null } | undefined> {
    const { rows } = await ownerPool().query<{
      id: string
      status: string
      resolution_kind: string | null
      resolved_by: string | null
      resolution_ref: Record<string, unknown> | null
    }>(
      `SELECT id, status, resolution_kind, resolved_by, resolution_ref
         FROM review_queue_item
        WHERE kind = 'attribution_ambiguous'
          AND legal_entity_id = $1
          AND subject_ref ->> 'person_id' = $2
          AND (subject_ref ->> 'entry_date')::date = $3::date`,
      [world.legalEntityId, world.personId, ENTRY_DATE],
    )
    return rows[0]
  }

  async function dayState(contractId: string): Promise<{ status: string; pending_reasons: string[] }> {
    const facts = await attendanceDayFacts(legalEntityGateScope(world.legalEntityId, ENTRY_DATE), {
      employmentContractIds: [contractId],
      from: ENTRY_DATE,
      to: ENTRY_DATE,
    })
    const fact = facts.find((f) => f.employment_contract_id === contractId && f.date === ENTRY_DATE)
    if (!fact) throw new Error(`H1 witness: no day fact for ${contractId} on ${ENTRY_DATE}`)
    return { status: fact.status, pending_reasons: fact.pending_reasons }
  }

  it('an ambiguity that is still open holds the day and reads pending — the half the fix must not touch', async () => {
    const outcome = await createAttributionService().attribute(world.pairId)
    expect(outcome.outcome, 'two live contracts, no work code, no roster ⇒ step 4').toBe('ambiguous')
    if (outcome.outcome !== 'ambiguous') throw new Error('expected ambiguous')

    const item = await openItem()
    expect(item?.status).toBe('open')

    // LIVE HOLD, and it is a HOLD and not merely `pending`: the second contract's day is held
    // by the open item, which is why an absence policy cannot resolve it.
    const second = await dayState(world.secondContractId)
    expect(second.status).toBe('pending')
    expect(second.pending_reasons).toContain('attribution_ambiguous')
  })

  it('settling the ambiguity closes the item in the same transaction, audited, and releases the sibling day', async () => {
    const first = await createAttributionService().attribute(world.pairId)
    expect(first.outcome).toBe('ambiguous')
    if (first.outcome !== 'ambiguous') throw new Error('expected ambiguous')
    const itemId = first.queue_item_id

    // The world moves: the work code now matches EXACTLY ONE contract, so step 1 answers and
    // the pair is attributed. This is the ordinary product way an ambiguity settles in fact —
    // a re-run of the same chain, a rerun, a reprocess — not a synthetic write.
    await ownerPool().query(
      `UPDATE punch_event SET work_code = 'H1-CODE' WHERE id = $1`,
      [world.inPunchId],
    )
    await ownerPool().query(
      `UPDATE employment_contract SET device_work_code = 'H1-CODE' WHERE id = $1`,
      [world.firstContractId],
    )

    const second = await createAttributionService().attribute(world.pairId)
    expect(second.outcome, 'step 1 now answers').toBe('attributed')
    if (second.outcome !== 'attributed') throw new Error('expected attributed')
    expect(second.step).toBe('work_code')
    expect(second.employment_contract_id).toBe(world.firstContractId)

    // (1) THE ITEM IS CLOSED — the ambiguity it was raised about no longer exists.
    const item = await openItem()
    expect(item?.id).toBe(itemId)
    expect(item?.status, 'the settled ambiguity closes its own item').toBe('resolved')
    // `assigned_contract` is the kind's ONLY admissible resolution (`RESOLUTION_KINDS_BY_QUEUE_KIND`),
    // and it is honest here: the pair on this person-day now HAS a contract. `system` is the
    // actor, exactly as `resolvePairedUnpairedPunchItems` writes it.
    expect(item?.resolution_kind).toBe('assigned_contract')
    expect(item?.resolved_by).toBe('system')
    expect(item?.resolution_ref).toMatchObject({
      settled_by_system: true,
      attributed_contract_ids: [world.firstContractId],
    })

    // …and it is AUDITED: one act, before/after, like every other resolution of a queue item.
    const { rows: audit } = await ownerPool().query<{ n: number }>(
      `SELECT count(*)::int AS n FROM audit_event
        WHERE entity_type = 'review_queue_item' AND entity_id = $1
          AND action = 'update' AND before IS NOT NULL AND after IS NOT NULL`,
      [itemId],
    )
    expect(audit[0]?.n ?? 0, 'the system resolution is audited, not silent').toBeGreaterThan(0)

    // (2) THE SIBLING DAY IS RELEASED — this is the money. It is no longer held, so the absence
    // policy can resolve it and the unassessed-day gate stops refusing a run for it.
    const sibling = await dayState(world.secondContractId)
    expect(sibling.status, 'nothing holds the sibling day any more').not.toBe('pending')
    expect(sibling.pending_reasons).not.toContain('attribution_ambiguous')
  })

  it('a pair still waiting for a contract keeps its item open — the closure is not unconditional', async () => {
    const first = await createAttributionService().attribute(world.pairId)
    expect(first.outcome).toBe('ambiguous')
    if (first.outcome !== 'ambiguous') throw new Error('expected ambiguous')

    // Attribute the pair, then put a SECOND, still-unattributed pair on the same person-day:
    // there is now a live question, so the item must stay open and keep holding the day.
    await ownerPool().query(
      `UPDATE punch_event SET work_code = 'H1-CODE' WHERE id = $1`,
      [world.inPunchId],
    )
    await ownerPool().query(
      `UPDATE employment_contract SET device_work_code = 'H1-CODE' WHERE id = $1`,
      [world.firstContractId],
    )
    const attributed = await createAttributionService().attribute(world.pairId)
    expect(attributed.outcome).toBe('attributed')

    const inAt = ammanInstant(ENTRY_DATE, '20:00')
    const outAt = ammanInstant(ENTRY_DATE, '23:00')
    const { events } = await seedPunchEventsFixture(
      world.batchId,
      [
        {
          deviceSerial: 'H1-DEV',
          rawBadge: 'H1-BADGE',
          punchedAt: inAt,
          punchState: 'check_in',
          entryDateProvisional: ENTRY_DATE,
          personId: world.personId,
          resolutionStatus: 'resolved',
        },
        {
          deviceSerial: 'H1-DEV',
          rawBadge: 'H1-BADGE',
          punchedAt: outAt,
          punchState: 'check_out',
          entryDateProvisional: ENTRY_DATE,
          personId: world.personId,
          resolutionStatus: 'resolved',
        },
      ],
    )
    const [lateIn, lateOut] = events
    if (!lateIn || !lateOut) throw new Error('H1 witness: second pair events missing')
    const latePair = await seedPunchPairFixture({
      inEventId: lateIn.id,
      inEventPunchedAt: lateIn.punchedAt,
      outEventId: lateOut.id,
      outEventPunchedAt: lateOut.punchedAt,
      inAt,
      outAt,
      entryDate: ENTRY_DATE,
      personId: world.personId,
    })

    // Run the chain on the LATE pair too. Nothing answers for it — its punches carry no work
    // code, 20:00–23:00 is outside the rostered 06:00–18:00 window, and two contracts are live
    // — so step 4 raises a FRESH open item for the person-day (§2.13's partial UNIQUE covers
    // OPEN items only, so a resolved predecessor does not block it). This is the live question:
    // the late pair still has no contract, and a human is being asked about it.
    const lateOutcome = await createAttributionService().attribute(latePair.id)
    expect(lateOutcome.outcome, 'the late pair is a fresh, undecidable ambiguity').toBe('ambiguous')

    // …while the FIRST item, whose subject was the earlier pair, is genuinely settled.
    const item = await openItem()
    expect(item?.status).toBe('resolved')

    // The live question keeps holding the day: the late pair is unattributed, so the day is
    // still `pending` — this time for a reason that is really there.
    const sibling = await dayState(world.secondContractId)
    expect(sibling.status).toBe('pending')
    expect(sibling.pending_reasons).toContain('attribution_ambiguous')
  })
})
