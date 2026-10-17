import {
  CLASSIFICATION_QUEUE_KINDS,
  PHASE_3_QUEUE_KINDS,
  QUEUE_KINDS,
  RESOLUTION_REF_FIELD,
  type ErrorEnvelope,
  type QueueKind,
  type ReviewQueueItemDetail,
  type ReviewQueueListResponse,
} from '@tajwal/contracts'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { seedOrgFixture, seedPersonFixture } from '../../fixtures/p1/index.js'
import { seedAttendanceRuleLayer, seedReviewQueueItemFixture } from '../../fixtures/p3/index.js'
import { ownerPool } from '../../setup.js'
import {
  createTestApp,
  seedSecondLegalEntity,
  type SecondLegalEntity,
  type TestApp,
} from '../../support/app.js'
import { expectPagedList } from '../../support/paging.js'

/**
 * P3-T26 — `GET /api/review-queue` and `GET /api/review-queue/{id}` (spec §2.13, §4:461;
 * `queue.ts:703-721` and `:723-745` are the contract). The orchestrator's falsifier, written
 * FIRST (PD-179: «each deferral task owes its falsifying spec FIRST, and that spec is the
 * orchestrator's to write»).
 *
 * ## Where the red came from (written red on 8 Sep 2026, `1a545d9`; green the same day)
 *
 * When this file was committed, `queue.controller.ts`'s header said the two GETs were
 * «DELIBERATELY NOT REGISTERED (PD-179)», so every request answered Nest's router-miss 404 in
 * the real error envelope before any guard or service ran, while `PgQueueService.list()`/
 * `.get()` existed unexercised. Every assertion states the 200/404/403/422 the landed route
 * answers, and never asserted the 404 — the trap that caught three of wave 1's four lanes.
 *
 * ## What this file is really guarding
 *
 *   1. **The rail's three properties** (`tasks.md` P3-T26; `queue.ts:670-696`): it counts
 *      every `QUEUE_KINDS` entry, in that order; it is scoped by the CALLER and explicitly
 *      NOT by the `?kind=` filter beside it («a rail that honoured its own selection would
 *      empty every bar but the one the user just clicked»); detector availability follows
 *      the shipped-kind set, while undetected kinds remain visible grey (P4-FIX-07).
 *      Every SLA number on a rail entry comes from the RESOLVED `queue_sla` rule — asserted
 *      against what `seedReviewQueueItemFixture` itself resolved (`sla`, `queueSlaRuleId` —
 *      the fixture's own reader over the `rule` row, never `resolveQueueSla()`), and never
 *      against a literal 48 (PD-122).
 *   2. **INV-9 on the list**: `total_row_count` and `totals` are computed over the FULL
 *      filtered set and not over the page (`queue.ts:698-701`, «متأخر عن الموعد: 17 must be
 *      seventeen in the queue, not seventeen on this screen»). The page size is 50
 *      (`queue.service.ts`'s `pageSize`; phase 1's `unresolvedBadgeListQuerySchema` precedent) — so
 *      52 items make a page of 50 with a `total_row_count` of 52, which is the one shape
 *      that can tell «over the set» from «over the page».
 *   3. **The `scoped()` + ORDER BY precondition (tasks.md P3-T26, F4)**: before T26,
 *      `list()` put `ORDER BY … LIMIT … OFFSET` in the text BEFORE `scopedQueueQuery` appended
 *      its `AND q.legal_entity_id IN (…)` at the literal end (`kernel/iam/index.ts:111-144`),
 *      so the FIRST scoped request answered 42601 → 500 — and the lane found a second trap
 *      in the same family: `scoped()`'s `/\bwhere\b/i` also matches `FILTER (WHERE …)`, so
 *      the totals and rail aggregates picked `AND` with no WHERE. Both now scope a plain
 *      SELECT first and order/aggregate over it. The very first `it()` below is that
 *      request; `assertSanity` refuses a 500 by name.
 *   4. **Query-string coercion is the route owner's precondition (PD-294, PD-300, PD-303)**:
 *      `queueQuerySchema`'s `age`, `overdue` and `page` had NO `z.preprocess` when this file
 *      was written, and a URL can only carry `'24'`, `'true'`, `'2'` —
 *      `app/src/api/queues.ts` sends exactly those strings. The three filters are exercised
 *      below AS STRINGS, and the garbage forms (`page=abc`, `overdue=maybe`, `age=-1`) are
 *      asserted to 422, so a coercion that swallows garbage cannot pass either.
 *   5. **Tenancy** (ORCHESTRATION §2.5 A): `/{id}` addresses an entity-scoped row by id, so a
 *      session in a SECOND legal entity reaching for the first entity's item answers 404 in
 *      the envelope — never 403 (a 403 leaks existence) — with the positive control run
 *      FIRST inside the same `it()` (`tenancy-probe.spec.ts`'s M2 rule).
 *   6. **Permission**: both reads guard on `attendance.queue.manage` — the ONE queue code in
 *      `api/test/authz/matrix.ts:287, :1281`, and the code T-7's own `screens.ts` row is on.
 *      There is no `attendance.queue.read`, and inventing one would need a matrix row this
 *      file may not add (PD-164). Ruled for T26 by the orchestrator; a `403` is asserted from
 *      an `asStaffWith([])` account so the guard is proved by a refusal AND a success.
 *
 * ## Pins, sourced
 *
 *   · `200` — a GET with no `@HttpCode()` (Nest's default; `idempotency.interceptor.ts:33-34`).
 *   · `404` for an unknown or foreign id — `queue-support.ts`'s `notFoundOn404` translates the
 *     repository's «… does not exist» (`requireQueueItemRow`) into `NotFoundException`, and
 *     `error-envelope.filter.ts:53` makes the envelope's `code` the constructor name.
 *   · `422 ValidationFailed` — `validation.pipe.ts:33` for a `strictObject` refusal
 *     (`page=0` fails `.min(1)`; an unknown key fails `strictObject`).
 *   · `ORDER BY q.detected_at DESC, q.id` — the landed order the screen relies on (newest
 *     first; the id tiebreaker makes LIMIT/OFFSET a partition over equal instants).
 *   · `admissible_resolutions` = `admissibleResolutionKinds(kind)` and `resolution_ref_field`
 *     = `RESOLUTION_REF_FIELD` — PD-116: the SAME table the 422 is checked against ships on the
 *     detail. `discarded` is admissible for `unpaired_punch` (`enums.ts:302-323`;
 *     `tenancy-probe.spec.ts:282` relies on the same row); `candidate_chosen` is phase 4's and
 *     is not.
 *
 * ## Boundary (PD-152)
 *
 * `queue-actions.spec.ts` owns the four POST actions; `queue-sla-per-kind.spec.ts` owns the
 * `blocks_close` table for every queue kind; `queue-sla-escalation.spec.ts` owns `due_at` and the
 * hourly job. None of that is re-proved here. This file owns the two READS and nothing else.
 *
 * ## `seedAttendanceRuleLayer()` is called INSIDE each test that reads a rail number
 *
 * PD-147: truncation is per TEST, so a `beforeAll` rule layer is gone by the second `it()`.
 * Tests that assert only shapes, filters and statuses do not seed it — the fixture then
 * resolves the template defaults through the same reader, and the assertion is still
 * «equals what the fixture resolved», never a literal.
 */

/** `queue-actions.spec.ts:191-200`'s helper, replicated per file (R-21). 403 and 500 are
 *  excluded unconditionally: `asStaff()` holds `attendance.queue.manage`
 *  (`matrix.ts:287`), and a registered route that throws is the F4 precondition unmet, not
 *  this file's subject. */
function assertSanity(response: { status: number; text: string }, allowed: readonly number[]): void {
  expect(allowed, response.text).toContain(response.status)
  expect(response.status, "not a permission failure wearing this outcome's clothes (PD-164)").not.toBe(403)
  expect(
    response.status,
    'a registered route that 500s is the scoped()+ORDER BY precondition (tasks.md P3-T26, F4) unmet',
  ).not.toBe(500)
}

const PAGE_SIZE = 50

/** The kinds whose detectors have landed: phase 3's fifteen, the two classification kinds
 *  phase 4 shipped (P4-FIX-07), and every payroll/billing kind that raises an item (R02-012).
 *  Only `roster_exceeds_nominal` (a halt flag, never a queue item) and `ss_pot_divergence`
 *  (no detector) stay unshipped. */
const SHIPPED_QUEUE_KINDS = new Set<QueueKind>([
  ...PHASE_3_QUEUE_KINDS,
  ...CLASSIFICATION_QUEUE_KINDS,
  'negative_net',
  'tax_brackets_missing',
  'cycle_window_breach',
  'advance_reconciliation_gap',
  'advance_recovery',
  'negative_rest_gap',
  'cross_statement_duplicate',
  'billing_no_rate',
  'billing_correction_choice',
  // PD-673 WS-C1: `segment_conflict` is raised by the arrival path
  // (`segments/segment-arrival.ts`), so it is a shipped detector and the rail must not grey it.
  // It moved here in WS-C3, the lane that gave it its money effects — leaving it out would have
  // made this list a false statement about the product rather than a fixture gap.
  'segment_conflict',
  // G-93: the payroll live-measurement hook raises this conflict kind.
  'sick_leave_attendance_conflict',
])
const NOT_YET_SHIPPED_QUEUE_KINDS = QUEUE_KINDS.filter((kind) => !SHIPPED_QUEUE_KINDS.has(kind))

/** `detected_at` values that ORDER deterministically and sit in the past — `age` is measured
 *  from `aged_since`, and `?age=` is «older than N hours». */
const OLD = '2026-07-01T05:00:00Z'
const OLDER = '2026-06-30T05:00:00Z'
const PAST_DUE = '2026-07-02T05:00:00Z'
const FUTURE_DUE = '2099-01-01T00:00:00Z'

describe('GET /api/review-queue and /{id} — P3-T26 (PD-179; queue.ts:703-745)', () => {
  let app: TestApp

  beforeAll(async () => {
    app = await createTestApp()
  })

  afterAll(async () => {
    await app.close()
  })

  describe('the list (INV-9, the rail, the filters)', () => {
    it('labels an over_20h_span item with its attendance day rather than only the period month', async () => {
      const item = await seedReviewQueueItemFixture({
        kind: 'over_20h_span',
        subjectRef: { punch_pair_id: 'PAIR-T26-OVER20-DATE' },
        evidence: { entry_date: '2026-08-05', duration_seconds: 23 * 3600, max_span_hours: 20 },
        period: '2026-08',
      })
      const { agent } = await app.asStaff()

      const response = await agent.get('/api/review-queue?kind=over_20h_span')
      assertSanity(response, [200])
      const body = response.body as ReviewQueueListResponse
      const row = body.rows.find((candidate) => candidate.id === item.id)

      expect(row?.subject).toContain('05/08/2026')
      expect(row?.subject).not.toBe('2026-08')
    })

    it('answers 200 with rows newest-first, total_row_count and totals over the FULL set, and a twenty-entry rail — the first scoped request, which the unfixed ORDER BY trap answers with a 500', async () => {
      await seedAttendanceRuleLayer()
      // `dueAt` is EXPLICIT and in the future: omitted, the fixture derives
      // `detected_at + due_after_hours` (`attendance-records.ts:1064-1065`), which for these
      // July instants is already past — and this test wants two OPEN, NOT-overdue items.
      const first = await seedReviewQueueItemFixture({
        kind: 'unpaired_punch',
        subjectRef: { punch_event_id: 'PUNCH-T26-LIST-1' },
        detectedAt: OLDER,
        agedSince: OLDER,
        dueAt: FUTURE_DUE,
      })
      const second = await seedReviewQueueItemFixture({
        kind: 'unpaired_punch',
        subjectRef: { punch_event_id: 'PUNCH-T26-LIST-2' },
        detectedAt: OLD,
        agedSince: OLD,
        dueAt: FUTURE_DUE,
      })
      const { agent } = await app.asStaff()

      const response = await agent.get('/api/review-queue')
      assertSanity(response, [200])
      const body = response.body as ReviewQueueListResponse

      expect(body.rows.map((row) => row.id)).toEqual([second.id, first.id])
      expect(body.total_row_count).toBe(2)
      expect(body.totals).toEqual({
        open: 2,
        overdue: 0,
        deferred: 0,
        escalated: 0,
        blocks_close: 0,
        unassigned: 2,
      })

      // The rail contains every registered queue kind in QUEUE_KINDS order. Detector
      // availability comes from SHIPPED_QUEUE_KINDS, so undetected kinds remain visible grey.
      expect(body.kinds.map((entry) => entry.kind)).toEqual([...QUEUE_KINDS])
      for (const entry of body.kinds) {
        expect(entry.detector_shipped, entry.kind).toBe(SHIPPED_QUEUE_KINDS.has(entry.kind))
      }
      // R02-012: every kind with a detector is shipped; only the halt flag
      // `roster_exceeds_nominal` and the detector-less `ss_pot_divergence` remain greyed.
      expect(NOT_YET_SHIPPED_QUEUE_KINDS, 'the two unshipped kinds').toEqual(['roster_exceeds_nominal', 'ss_pot_divergence'])

      // Every SLA number on the rail is the RESOLVED rule's — what the fixture's own reader
      // answered, never 48 (PD-122). `queue_sla_rule_id` is the rule row it came from.
      const unpaired = body.kinds.find((entry) => entry.kind === 'unpaired_punch')
      expect(unpaired).toMatchObject({
        open_count: 2,
        overdue_count: 0,
        due_after_hours: second.sla.due_after_hours,
        blocks_close: second.sla.blocks_close,
        queue_sla_rule_id: second.queueSlaRuleId,
        escalates_to_role_id: second.escalatesToRoleId,
      })
      expect(second.queueSlaRuleId, 'sanity: the rule layer resolved a real rule').toEqual(expect.any(String))
      // gate.md:64 / PD-122: exactly two kinds block the close under the shipped rule.
      expect(body.kinds.find((entry) => entry.kind === 'unauthorised_overtime')?.blocks_close).toBe(true)
      expect(body.kinds.find((entry) => entry.kind === 'negative_rest_gap')?.blocks_close).toBe(true)
      expect(unpaired?.blocks_close).toBe(false)
    })

    it('pages at 50 and keeps total_row_count and totals over the whole set — and `page=2` arrives as the STRING "2" (PD-294)', async () => {
      const ids: string[] = []
      for (let n = 1; n <= PAGE_SIZE + 2; n += 1) {
        const item = await seedReviewQueueItemFixture({
          kind: 'orphan_out',
          subjectRef: { punch_event_id: `PUNCH-T26-PAGE-${String(n).padStart(3, '0')}` },
          detectedAt: OLD,
          agedSince: OLD,
        })
        ids.push(item.id)
      }
      const { agent } = await app.asStaff()

      const pageOne = await agent.get('/api/review-queue')
      assertSanity(pageOne, [200])
      const one = pageOne.body as ReviewQueueListResponse
      expect(one.rows).toHaveLength(PAGE_SIZE)
      expect(one.total_row_count).toBe(PAGE_SIZE + 2)
      expect(one.totals.open).toBe(PAGE_SIZE + 2)
      expect(one.totals.unassigned).toBe(PAGE_SIZE + 2)
      expect(one.kinds.find((entry) => entry.kind === 'orphan_out')?.open_count).toBe(PAGE_SIZE + 2)

      const pageTwo = await agent.get('/api/review-queue?page=2')
      assertSanity(pageTwo, [200])
      const two = pageTwo.body as ReviewQueueListResponse
      expect(two.rows).toHaveLength(2)
      expect(two.total_row_count).toBe(PAGE_SIZE + 2)
      const seen = new Set([...one.rows, ...two.rows].map((row) => row.id))
      expect(seen.size, 'the two pages partition the set — no row on both, none missing').toBe(PAGE_SIZE + 2)
      for (const id of ids) expect(seen.has(id), id).toBe(true)

      await expectPagedList(agent, '/api/review-queue', {
        limit: 2,
        orderKey: 'id',
        totalsKeys: ['open', 'overdue', 'deferred', 'escalated', 'blocks_close', 'unassigned'],
      })
    })

    it('`?kind=` narrows the rows, total_row_count and totals — and leaves the rail counting every kind', async () => {
      await seedReviewQueueItemFixture({
        kind: 'unpaired_punch',
        subjectRef: { punch_event_id: 'PUNCH-T26-KIND-A1' },
      })
      await seedReviewQueueItemFixture({
        kind: 'unpaired_punch',
        subjectRef: { punch_event_id: 'PUNCH-T26-KIND-A2' },
      })
      const orphan = await seedReviewQueueItemFixture({
        kind: 'orphan_out',
        subjectRef: { punch_event_id: 'PUNCH-T26-KIND-B1' },
      })
      const { agent } = await app.asStaff()

      const response = await agent.get('/api/review-queue?kind=orphan_out')
      assertSanity(response, [200])
      const body = response.body as ReviewQueueListResponse
      expect(body.rows.map((row) => row.id)).toEqual([orphan.id])
      expect(body.total_row_count).toBe(1)
      expect(body.totals.open).toBe(1)
      // THE RAIL IGNORES `?kind=`: the two unpaired punches are still counted.
      expect(body.kinds.find((entry) => entry.kind === 'unpaired_punch')?.open_count).toBe(2)
      expect(body.kinds.find((entry) => entry.kind === 'orphan_out')?.open_count).toBe(1)

      // NO rule layer is seeded in this test, so `resolveQueueSlaForEntity` resolves nothing —
      // and the rail still answers the TEMPLATE's own defaults through `resolveQueueSla()`
      // (PD-122: the ONE place the fallback is applied; the fixture resolved the same way), with
      // `queue_sla_rule_id: null` as the honest half. A `?? false` on `blocks_close` is the
      // client-side constant this payload exists to abolish (review A).
      const orphanRail = body.kinds.find((entry) => entry.kind === 'orphan_out')
      expect(orphan.queueSlaRuleId, 'sanity: nothing resolved a rule row').toBeNull()
      expect(orphanRail).toMatchObject({
        due_after_hours: orphan.sla.due_after_hours,
        blocks_close: orphan.sla.blocks_close,
        queue_sla_rule_id: null,
      })
      expect(orphanRail?.due_after_hours).toEqual(expect.any(Number))
      expect(body.kinds.find((entry) => entry.kind === 'unauthorised_overtime')?.blocks_close).toBe(true)
      expect(body.kinds.find((entry) => entry.kind === 'negative_rest_gap')?.blocks_close).toBe(true)
    })

    it('`?overdue=true` (the string) returns only items past due_at, and totals.overdue counts them over the set', async () => {
      const overdue = await seedReviewQueueItemFixture({
        kind: 'unpaired_punch',
        subjectRef: { punch_event_id: 'PUNCH-T26-OVERDUE' },
        detectedAt: OLD,
        agedSince: OLD,
        dueAt: PAST_DUE,
      })
      await seedReviewQueueItemFixture({
        kind: 'unpaired_punch',
        subjectRef: { punch_event_id: 'PUNCH-T26-ONTIME' },
        dueAt: FUTURE_DUE,
      })
      const { agent } = await app.asStaff()

      const response = await agent.get('/api/review-queue?overdue=true')
      assertSanity(response, [200])
      const body = response.body as ReviewQueueListResponse
      expect(body.rows.map((row) => row.id)).toEqual([overdue.id])
      expect(body.rows[0]?.overdue).toBe(true)
      expect(body.total_row_count).toBe(1)
      expect(body.totals.overdue).toBe(1)
      // Unfiltered, both are open and exactly one is overdue — the rail sees the same one.
      const all = await agent.get('/api/review-queue')
      assertSanity(all, [200])
      const everything = all.body as ReviewQueueListResponse
      expect(everything.totals).toMatchObject({ open: 2, overdue: 1 })
      expect(everything.kinds.find((entry) => entry.kind === 'unpaired_punch')).toMatchObject({
        open_count: 2,
        overdue_count: 1,
      })
    })

    it('excludes an active deferral from the overdue filter and counts while retaining its original due date (BD-B24, PD-155)', async () => {
      const deferred = await seedReviewQueueItemFixture({
        kind: 'unpaired_punch',
        subjectRef: { punch_event_id: 'PUNCH-T26-DEFERRED-WINDOW' },
        detectedAt: OLD,
        agedSince: OLD,
        dueAt: PAST_DUE,
        status: 'deferred',
        deferredUntil: new Date(Date.now() + 86_400_000).toISOString(),
      })
      const open = await seedReviewQueueItemFixture({
        kind: 'unpaired_punch',
        subjectRef: { punch_event_id: 'PUNCH-T26-OPEN-OVERDUE' },
        detectedAt: OLD,
        agedSince: OLD,
        dueAt: PAST_DUE,
      })
      const { agent } = await app.asStaff()
      const filtered = await agent.get('/api/review-queue?overdue=true')
      assertSanity(filtered, [200])
      expect((filtered.body as ReviewQueueListResponse).rows.map((row) => row.id)).toEqual([open.id])

      const all = await agent.get('/api/review-queue')
      assertSanity(all, [200])
      const body = all.body as ReviewQueueListResponse
      const deferredRow = body.rows.find((row) => row.id === deferred.id)
      expect(deferredRow?.due_at).toBe(new Date(PAST_DUE).toISOString())
      // PD-155 preserves the historical breach badge even while the actionable KPI waits.
      expect(deferredRow?.overdue).toBe(true)
      expect(body.totals).toMatchObject({ overdue: 1, deferred: 1 })
      expect(body.kinds.find((entry) => entry.kind === 'unpaired_punch')?.overdue_count).toBe(1)
    })

    it('`?age=24` (the string; HOURS, queue.ts:474-480) keeps only items aged at least that long; `?site=` keeps only that site', async () => {
      const org = await seedOrgFixture()
      const aged = await seedReviewQueueItemFixture({
        kind: 'unpaired_punch',
        subjectRef: { punch_event_id: 'PUNCH-T26-AGED' },
        detectedAt: OLD,
        agedSince: OLD,
        siteId: org.siteId,
        departmentId: org.openDepartmentId,
        assignedTo: 'USER-T26-ASSIGNEE',
        assignedAt: OLD,
      })
      const fresh = await seedReviewQueueItemFixture({
        kind: 'unpaired_punch',
        subjectRef: { punch_event_id: 'PUNCH-T26-FRESH' },
        detectedAt: new Date().toISOString(),
        agedSince: new Date().toISOString(),
        siteId: null,
      })
      const { agent } = await app.asStaff()

      const byAge = await agent.get('/api/review-queue?age=24')
      assertSanity(byAge, [200])
      expect((byAge.body as ReviewQueueListResponse).rows.map((row) => row.id)).toEqual([aged.id])

      const bySite = await agent.get(`/api/review-queue?site=${org.siteId}`)
      assertSanity(bySite, [200])
      const sited = bySite.body as ReviewQueueListResponse
      expect(sited.rows.map((row) => row.id)).toEqual([aged.id])
      expect(sited.rows[0]?.site_id).toBe(org.siteId)
      expect(sited.total_row_count).toBe(1)
      // The rail is scoped by the CALLER, not by the `?site=` filter beside it (queue.ts:686-689).
      expect(sited.kinds.find((entry) => entry.kind === 'unpaired_punch')?.open_count).toBe(2)

      // The two remaining filters (review A): each narrows to the one item that carries it.
      const byDepartment = await agent.get(`/api/review-queue?department=${org.openDepartmentId}`)
      assertSanity(byDepartment, [200])
      expect((byDepartment.body as ReviewQueueListResponse).rows.map((row) => row.id)).toEqual([aged.id])
      const byAssignee = await agent.get('/api/review-queue?assigned=USER-T26-ASSIGNEE')
      assertSanity(byAssignee, [200])
      const assigned = byAssignee.body as ReviewQueueListResponse
      expect(assigned.rows.map((row) => row.id)).toEqual([aged.id])
      expect(assigned.totals.unassigned, 'totals are over the FILTERED set: the assigned item is not unassigned').toBe(0)
      const all = await agent.get('/api/review-queue')
      assertSanity(all, [200])
      expect((all.body as ReviewQueueListResponse).rows.map((row) => row.id).toSorted()).toEqual([aged.id, fresh.id].toSorted())
    })

    it('`page=0` and an unknown parameter are 422 ValidationFailed (strictObject, queue.ts:472)', async () => {
      const { agent } = await app.asStaff()
      // The garbage strings are the preprocessors' REFUSAL half (review A): a coercion written
      // `Number(v) || 1` or `v !== 'false'` passes the well-formed cases and turns these into
      // page 1 / overdue true.
      for (const query of ['page=0', 'unknown=1', 'kind=not_a_kind', 'page=abc', 'overdue=maybe', 'age=-1', 'age=1.5']) {
        const response = await agent.get(`/api/review-queue?${query}`)
        assertSanity(response, [422])
        expect((response.body as ErrorEnvelope).code, query).toBe('ValidationFailed')
      }
    })
  })

  describe('the detail', () => {
    it('answers 200 with the row plus admissible_resolutions and resolution_ref_field from the one table the 422 is checked against (PD-116)', async () => {
      const org = await seedOrgFixture()
      const person = await seedPersonFixture({ nameAr: 'عامل المراجعة', masterJobNumber: 'JOB-42' })
      const item = await seedReviewQueueItemFixture({
        kind: 'unpaired_punch',
        subjectRef: { punch_event_id: 'PUNCH-T26-DETAIL' },
        severity: 'high',
        siteId: org.siteId,
        departmentId: org.openDepartmentId,
        personId: person.id,
        period: '2026-08',
      })
      const { agent } = await app.asStaff()

      const response = await agent.get(`/api/review-queue/${item.id}`)
      assertSanity(response, [200])
      const body = response.body as ReviewQueueItemDetail
      expect(body).toMatchObject({
        id: item.id,
        kind: 'unpaired_punch',
        severity: 'high',
        status: 'open',
        subject_ref: { punch_event_id: 'PUNCH-T26-DETAIL' },
        subject_key: item.subjectKey,
        subject: 'عامل المراجعة · JOB-42 · 2026-08 · التعبئة',
      })
      expect(body.admissible_resolutions).toContain('discarded')
      expect(body.admissible_resolutions).not.toContain('candidate_chosen')
      expect(body.resolution_ref_field).toEqual(RESOLUTION_REF_FIELD)
      expect(body.age).toEqual({ seconds: expect.any(Number) })
      expect(body.age.seconds).toBeGreaterThanOrEqual(0)
    })

    it('an id nobody has is 404 in the envelope, with the repository\'s own "does not exist" text', async () => {
      const { agent } = await app.asStaff()
      const response = await agent.get('/api/review-queue/RQI-T26-NOBODY')
      assertSanity(response, [404])
      const body = response.body as ErrorEnvelope
      expect(body.code).toBe('NotFoundException')
      expect(body.message_en).toContain('does not exist')
    })

    it('a caller in a SECOND legal entity reaching for the first entity\'s item gets 404 — never 403, never the row (tenancy probe, ORCHESTRATION §2.5 A)', async () => {
      let second: SecondLegalEntity | null = null
      try {
        second = await seedSecondLegalEntity()
        const item = await seedReviewQueueItemFixture({
          kind: 'unpaired_punch',
          subjectRef: { punch_event_id: 'PUNCH-T26-TENANCY' },
        })

        // POSITIVE CONTROL FIRST: the owning entity sees it.
        const own = await app.asStaff()
        const control = await own.agent.get(`/api/review-queue/${item.id}`)
        assertSanity(control, [200])

        const foreign = await app.asStaffOf(second.id)
        const probe = await foreign.agent.get(`/api/review-queue/${item.id}`)
        expect(probe.status, probe.text).toBe(404)
        expect((probe.body as ErrorEnvelope).code).toBe('NotFoundException')

        // And the list, scoped by the caller, shows the second entity nothing at all —
        // the rail included (open_count 0 on every kind).
        const list = await foreign.agent.get('/api/review-queue')
        expect(list.status, list.text).toBe(200)
        const body = list.body as ReviewQueueListResponse
        expect(body.rows).toEqual([])
        expect(body.total_row_count).toBe(0)
        // The totals aggregate is scoped too (review C: it was the one unkilled predicate).
        expect(body.totals).toEqual({ open: 0, overdue: 0, deferred: 0, escalated: 0, blocks_close: 0, unassigned: 0 })
        expect(body.kinds).toHaveLength(QUEUE_KINDS.length)
        expect(body.kinds.every((entry) => entry.open_count === 0)).toBe(true)
      } finally {
        await second?.cleanup()
      }
    })
  })

  describe('the guard', () => {
    it('both reads are behind attendance.queue.manage (matrix.ts:287; T-7\'s own screens.ts row) — a session without it is 403, one with it is 200', async () => {
      const item = await seedReviewQueueItemFixture({
        kind: 'unpaired_punch',
        subjectRef: { punch_event_id: 'PUNCH-T26-GUARD' },
      })
      const denied = await app.asStaffWith(['attendance.attendance_record.read'])
      const list = await denied.agent.get('/api/review-queue')
      expect(list.status, list.text).toBe(403)
      const detail = await denied.agent.get(`/api/review-queue/${item.id}`)
      expect(detail.status, detail.text).toBe(403)

      const allowed = await app.asStaffWith(['attendance.queue.manage'])
      const okList = await allowed.agent.get('/api/review-queue')
      expect(okList.status, okList.text).toBe(200)
      const okDetail = await allowed.agent.get(`/api/review-queue/${item.id}`)
      expect(okDetail.status, okDetail.text).toBe(200)
    })
  })

  it('sanity: the fixture writes the SUBJECT of these tests and none of their OUTCOMES (ORCHESTRATION §2.5 A, «reaches the writer»)', async () => {
    // The list's `age`, `overdue`, the totals and the rail are computed by the service at
    // read time; the fixture writes `detected_at`, `aged_since`, `due_at` and `status`. This
    // guards the file against a future fixture that starts writing a derived column.
    const { rows } = await ownerPool().query<{ column_name: string }>(
      `SELECT column_name FROM information_schema.columns WHERE table_name = 'review_queue_item'`,
    )
    const columns = new Set(rows.map((row) => row.column_name))
    for (const derived of ['age', 'overdue', 'open_count', 'overdue_count', 'total_row_count']) {
      expect(columns.has(derived), `${derived} must be computed, never stored`).toBe(false)
    }
  })
})
