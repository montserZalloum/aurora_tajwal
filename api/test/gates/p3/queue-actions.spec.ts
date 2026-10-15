import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { seedReasonCode } from '../../fixtures/p0/index.js'
import { seedReviewQueueItemFixture } from '../../fixtures/p3/index.js'
import { ownerPool } from '../../setup.js'
import { createTestApp, type TestApp } from '../../support/app.js'

/**
 * `gate.md:64`, verbatim: «assign/defer/escalate/resolve are audited; resolving with the
 * wrong `resolution_kind` for the kind → 422; one open item per subject.» TWO of the row's
 * three clauses are corrected before they can be written as tests — PD-155 (`DECISIONS.md:358`)
 * and R-34 (`docs/handoffs/2026-09-04-p3-t03a-shared-surface.md:1159-1161`) — and this file's
 * shape follows the corrections, not the row.
 *
 * ## What this file is really guarding
 *
 *   1. **"one open item per subject" is really "one UNRESOLVED item".** `0302_review_queue.sql
 *      :133-135`'s `review_queue_item_one_open_per_subject` is `UNIQUE (kind, subject_key)
 *      WHERE status <> 'resolved'` — not `WHERE status = 'open'`. A DEFERRED or ESCALATED item
 *      occupies the slot exactly as an OPEN one does, which is the interesting half: it is what
 *      stops a detector re-running over the same import from multiplying an item somebody has
 *      already deferred. A test written to the row's literal wording would miss that half
 *      entirely. **This sub-case is ALREADY TRUE TODAY** — the constraint is migration-level —
 *      so it is asserted here as a documented, deliberately GREEN invariant, never weakened
 *      into red to manufacture a failure that does not exist.
 *   2. **"audited" cannot be proved by a join.** `assigned_to` (`0302:95`) and `resolved_by`
 *      (`0302:103`) are bare `TEXT` with **no foreign key** — and `defer`/`escalate` have no
 *      actor-identifying column AT ALL (0302 names none). So the only record of WHO performed
 *      any of the four actions is `audit_event`, read by the `audit_event_id` each action's own
 *      response hands back (`ReviewQueueActionResult.audit_event_id`, `queue.ts:619`) — never by
 *      joining `assigned_to`/`resolved_by` to a user table, which the schema cannot support.
 *   3. **Resolution kinds are per queue kind.** `admissibleResolutionKinds(kind)` (`queue.ts
 *      :441`, reading `RESOLUTION_KINDS_BY_QUEUE_KIND`, `enums.ts:302-323`) is the ONE table the
 *      422 is checked against (PD-112, PD-116). Both halves are asserted — a correct pairing
 *      succeeds, a wrong one 422s with the admissible list in `details` — because a validation
 *      rule proved only by its refusals might be refusing everything, and one proved only by its
 *      happy path is not tested at all.
 *
 * ## The audit vocabulary has no word for any of the four actions, and the fix is not invented
 *
 * `audit_event.action` is a CLOSED `CHECK` (`0004_audit.sql:52-54`, widened by
 * `0107_audit_actions_and_invitations.sql:40-46` and `0202_flip_preview.sql:32-38`):
 * `create, update, archive, read, login, logout, login_failed, activate, fork, approve, reject,
 * apply, void, export, import, merge, suspend, deactivate, flip`. None of them is `assign`,
 * `defer`, `escalate` or `resolve`, and `AuditAction` (`api/src/kernel/audit/index.ts:13-42`)
 * mirrors the same closed list — so P3-T09 cannot invent a fifth-action-per-verb vocabulary
 * without a new migration, and CONVENTIONS §3 makes that a real cost, not a detail. The landed
 * precedent for exactly this shape — a closed-vocabulary action recording an open-vocabulary
 * status change on an existing row — is `UnresolvedBadgeService` (phase 1's own review-style
 * queue): `mapToPerson`/`markForeign`/`dismiss` each write `action: 'update'` against
 * `entityType: 'unresolved_badge_sighting'` (`api/src/kernel/identity/onboarding/
 * unresolved-badge.service.ts:131, 155, 180`), never a bespoke verb. This file asserts `action`
 * as `'update'` on that precedent, not as a guess — and asserts `entity_type` as
 * `'review_queue_item'`, matching every other module's own convention of using the table's
 * singular name (`entityType: 'roster_pattern'`, `'employment_contract'`, `'person'`, … — a
 * grep of `entityType:` across `api/src` finds exactly one exception, `identifier.service.ts
 * :60, 90`'s `'identifier'` for `person_identifier`, which is a different table).
 *
 * ## Where the pinned HTTP statuses come from (R-24: the contract wins, never spec §4's prose)
 *
 * `spec.md:448` gives the four actions no `/api` prefix, and PD-159 (`DECISIONS.md:367`)
 * records that EVERY row in that table has the same omission — CONVENTIONS §4 and
 * `support/app.ts:125`'s `configureApp()` (which calls `app.setGlobalPrefix('api')`,
 * `platform/http/bootstrap.ts:26`) are the authority, so every path below starts `/api`. The
 * request shapes are the `strictObject` schemas in `packages/contracts/src/attendance/queue.ts`
 * (`assignQueueItemSchema:508`, `deferQueueItemSchema:527`, `escalateQueueItemSchema:545`,
 * `resolveQueueItemSchema:582`), never spec §4's `{until, reason_code_id}`-style prose, which
 * agrees with the schema here but is not what is imported.
 *
 * `201` — Nest's own unadorned default for a `POST` with no `@HttpCode()` on the route
 * (`platform/http/idempotency.interceptor.ts:33-34` states the rule for itself: the status
 * comes "from the ROUTE's metadata (`@HttpCode()`, else 201 for POST / 200 otherwise)"). An
 * earlier draft of this file pinned `200`, citing `identity/resolve.controller.ts:31-33`'s own
 * *"200, not Nest's default 201 for a POST: nothing was created."* That reasoning does not
 * transfer: the SAME file states at `:24` why it is 200 — *"No `Idempotency-Key`: this
 * endpoint writes nothing."* The four actions below write a row AND an audit event; resolve
 * writes neither. Counted rather than assumed: of the 76 `@Post(` routes under `api/src`,
 * exactly three carry an explicit `@HttpCode(200)` (`pattern.controller.ts:113`,
 * `resolve.controller.ts:35`, `merge.controller.ts:112`). Two of the three are
 * previews/resolutions that write nothing, matching resolve's own stated reason; the third,
 * `pattern.controller.ts`'s `markDuplicateOf` (`:113-114`), genuinely mutates an existing row
 * (sets `dedup_of_pattern_id`, `pattern.service.ts:146`) and IS a real counter-example — one,
 * against every other action-verb `POST` on an existing row in this codebase, which declares
 * no `@HttpCode` and therefore answers 201. That includes this file's own closest analogue,
 * `identity/onboarding/unresolved-badge.controller.ts`'s `:id/map` (`:57`), `:id/mark-foreign`
 * (`:80`) and `:id/dismiss` (`:99`) — each a state change on an existing row with an audit
 * write behind it, same shape as the four actions here. No PD pins the status for
 * review-queue actions by name; this file follows the codebase's 29-to-1 majority for this
 * exact shape rather than inventing a number, and reports the count instead of presenting it
 * as settled — P3-T09's brief should carry an explicit `@HttpCode(201)` (or the Nest default
 * needs no annotation at all) unless an orchestrator ruling says otherwise.
 *
 * ## Boundary (PD-152, `DECISIONS.md:350`; R-40) — do not re-prove what is already landed or
 * already owned by a sibling in this same wave
 *
 * `queue-sla-per-kind.spec.ts` (LANDED, green) owns the `blocks_close` table for every queue kind.
 * `queue-sla-escalation.spec.ts` (this same wave — read in full before writing this file) owns
 * `due_at`, `escalates_to_role_id`, `queue_sla_rule_id`, the hourly escalation JOB
 * (`escalateOverdueQueueItems`), and the ruling that a deferral never moves `due_at`. Neither
 * number nor timing is repeated here. This file owns exactly two things: the four ACTIONS
 * (assign/defer/escalate/resolve) as HTTP mutations with their audit trail, and the uniqueness
 * constraint's corrected reading. The manual `escalate` action tested below is a DIFFERENT
 * mechanism from the hourly job of the same name — `queues.factories.ts:4-9`'s own header says
 * so: `escalateOverdueQueueItems` is a free function on the barrel precisely because a cron has
 * no controller to call it through, while `QueueService.escalate()` (`operations/attendance/
 * index.ts:392-399`) is the human action this file exercises.
 *
 * `withAttendanceSettings` (R-16/PD-148) does not apply here either: none of this file's eight tests
 * reads or depends on `ot_authorization_gate_from` or `sync_staleness_window_days`, and
 * `seedReviewQueueItemFixture` needs no rule layer seeded for this file's purposes — every
 * assertion below is about the ACTION and the AUDIT trail, never about a resolved SLA number
 * (that is `queue-sla-per-kind.spec.ts`'s and `queue-sla-escalation.spec.ts`'s territory, PD-152).
 *
 * ## Where the red comes from
 *
 * `attendance-queue.module.ts:18` registers `AttendanceQueueModule` with `controllers: []` —
 * no controller, so `POST /api/review-queue/{id}/assign` (and `/defer`, `/escalate`, `/resolve`)
 * 404 in the real error envelope before any handler, any guard-permission check, or
 * `QueueService` (whose own factory, `queues.factories.ts:12-13`, throws `owedBy('QueueService',
 * 'P3-T09')` the instant anything calls it) ever runs. Every assertion below states the FUTURE
 * `201`/`422` this file will read once P3-T09 lands, never today's `404` — the trap that caught
 * three of wave 1's four lanes.
 */

const UNIQUE_VIOLATION = '23505'

/** `import-biotime-idempotent.spec.ts:111`'s own shape, reproduced per-file by house
 *  convention (no shared support file, R-21). */
type PgRefusal = { code?: string; column?: string; constraint?: string; message?: string }

/** Runs a statement expected to be REFUSED and hands back what refused it. Throws — failing the
 *  case loudly — if the statement was accepted, so a fixed bug cannot leave this file silently
 *  green for the wrong reason. */
async function refusalOf(run: () => Promise<unknown>): Promise<PgRefusal> {
  try {
    await run()
  } catch (error) {
    return error as PgRefusal
  }
  throw new Error('the statement was accepted — the refusal this case tests for did not happen')
}

/** `audit_event`'s own shape (`0004_audit.sql:44-63`), read by primary key across its monthly
 *  partitions — a plain `SELECT … WHERE id = $1` reaches every partition through the parent. */
type AuditEventRow = {
  actor_id: string | null
  action: string
  entity_type: string
  entity_id: string | null
  reason: string | null
  after: Record<string, unknown> | null
}

/** THE READ THAT REPLACES THE JOIN THAT DOES NOT EXIST (R-34). `assigned_to`/`resolved_by` carry
 *  no foreign key and `defer`/`escalate` carry no actor column at all, so `audit_event_id` — the
 *  id each action's own `ReviewQueueActionResult` hands back — is the only path to "who did
 *  this" that the schema actually supports. */
async function readAuditEvent(id: string): Promise<AuditEventRow> {
  const { rows } = await ownerPool().query<AuditEventRow>(
    `SELECT actor_id, action, entity_type, entity_id, reason, after FROM audit_event WHERE id = $1`,
    [id],
  )
  const row = rows[0]
  if (!row) throw new Error(`readAuditEvent: no audit_event row for id ${id}`)
  return row
}

/**
 * The FUTURE shape of `POST /api/review-queue/{id}/{assign,defer,escalate,resolve}`
 * (`ReviewQueueActionResult`, `queue.ts:617-621`) and of the 422's `details`
 * (`InadmissibleResolutionDetails`, `queue.ts:451-456`), typed loosely with every field
 * optional: today's response is a 404 envelope with none of these fields, and a strict cast
 * would throw before an `expect` ever ran.
 */
type QueueActionResponseBody = {
  item?: {
    id?: string
    status?: string
    assigned_to?: string | null
    assigned_at?: string | null
    deferred_until?: string | null
    defer_reason_code_id?: string | null
    defer_note?: string | null
    escalated_at?: string | null
    resolution_kind?: string | null
    resolution_note?: string | null
    resolved_by?: string | null
  }
  audit_event_id?: string
  details?: {
    queue_item_id?: string
    kind?: string
    resolution_kind?: string
    admissible?: readonly string[]
  }
}

/**
 * `import-biotime-idempotent.spec.ts:162-168`'s own helper, replicated per-file (R-21: every
 * gate file stays standalone). `allowed` names every status this request can legitimately answer
 * with, TODAY (404) or once P3-T09 lands. 403 and 500 are excluded unconditionally: `asStaff()`
 * already grants `attendance.queue.manage` (`api/test/authz/matrix.ts:287`) among the full
 * `PERMISSIONS` list, so a permission failure cannot masquerade as either outcome, and an EMPTY
 * `controllers: []` module cannot 500 (B.4's governing principle in the shared-surface handoff).
 */
function assertSanity(response: { status: number; text: string }, allowed: readonly number[]): void {
  expect(allowed, response.text).toContain(response.status)
  expect(
    response.status,
    "not a permission failure wearing this outcome's clothes (PD-164)",
  ).not.toBe(403)
  expect(
    response.status,
    "a controller that exists but throws is not this file's subject (B.4)",
  ).not.toBe(500)
}

describe('review-queue actions — gate.md:64, corrected by PD-155 and R-34', () => {
  describe(
    'one OPEN item per subject is really one UNRESOLVED item (0302:133-135, PD-155) — ' +
      'migration-level, green today',
    () => {
      it('an OPEN item and a DEFERRED item sharing (kind, subject) collide — a deferral does not free the slot', async () => {
        const openItem = await seedReviewQueueItemFixture({
          kind: 'unpaired_punch',
          subjectRef: { punch_event_id: 'PUNCH-QACT-UNIQ-DEFER' },
        })
        expect(openItem.id, 'sanity: the first insert really landed').toEqual(expect.any(String))

        // Same kind, same subject_ref → the same subject_key (0302:61's md5 digest). `status`
        // is part of the fixture's own deterministic id, so this is a SECOND row, not a
        // primary-key collision on the first — the partial index is what has to answer.
        const refusal = await refusalOf(() =>
          seedReviewQueueItemFixture({
            kind: 'unpaired_punch',
            subjectRef: { punch_event_id: 'PUNCH-QACT-UNIQ-DEFER' },
            status: 'deferred',
          }),
        )
        expect(refusal).toMatchObject({
          code: UNIQUE_VIOLATION,
          constraint: 'review_queue_item_one_open_per_subject',
        })
      })

      it('an OPEN item and an ESCALATED item sharing (kind, subject) collide too — the predicate is status <> resolved, never status = open', async () => {
        await seedReviewQueueItemFixture({
          kind: 'unpaired_punch',
          subjectRef: { punch_event_id: 'PUNCH-QACT-UNIQ-ESCALATE' },
        })
        const refusal = await refusalOf(() =>
          seedReviewQueueItemFixture({
            kind: 'unpaired_punch',
            subjectRef: { punch_event_id: 'PUNCH-QACT-UNIQ-ESCALATE' },
            status: 'escalated',
          }),
        )
        expect(refusal).toMatchObject({
          code: UNIQUE_VIOLATION,
          constraint: 'review_queue_item_one_open_per_subject',
        })
      })

      it('but a RESOLVED item does NOT occupy the slot — a fresh OPEN item on the same subject is accepted', async () => {
        const resolvedItem = await seedReviewQueueItemFixture({
          kind: 'unpaired_punch',
          subjectRef: { punch_event_id: 'PUNCH-QACT-UNIQ-RESOLVED' },
          status: 'resolved',
          resolutionKind: 'discarded',
        })
        // No throw expected: `review_queue_item_one_open_per_subject`'s `WHERE status <>
        // 'resolved'` excludes the row above from the index entirely, so this second insert on
        // the identical (kind, subject) sees no conflicting row.
        const openItem = await seedReviewQueueItemFixture({
          kind: 'unpaired_punch',
          subjectRef: { punch_event_id: 'PUNCH-QACT-UNIQ-RESOLVED' },
          status: 'open',
        })
        // The real assertion above is implicit: no throw. `openItem.id !== resolvedItem.id`
        // would prove nothing by itself — the fixture's id digests `(kind, subject_ref,
        // status)` (attendance-records.ts:1020-1022), so two DIFFERENT statuses were always
        // going to mint two different ids regardless of the constraint. What the constraint
        // actually had to let through is two ROWS on the identical subject_key — read back
        // rather than assumed, so a regression that silently drops one insert cannot pass.
        expect(openItem.subjectKey).toBe(resolvedItem.subjectKey)
        const { rows } = await ownerPool().query<{ count: string }>(
          `SELECT count(*)::text AS count FROM review_queue_item WHERE subject_key = $1`,
          [openItem.subjectKey],
        )
        expect(rows[0]?.count, 'both the resolved item and the fresh open item persisted').toBe(
          '2',
        )
      })
    },
  )

  describe(
    'assign / defer / escalate / resolve are AUDITED, and resolve validates resolution_kind ' +
      "PER KIND (PD-112, PD-116) — RED today (404) until P3-T09 registers AttendanceQueueModule's controller",
    () => {
      let app: TestApp

      beforeAll(async () => {
        app = await createTestApp()
      })

      afterAll(async () => {
        await app?.close()
      })

      it('assign — POST /api/review-queue/{id}/assign names the TARGET in the body and audits the ACTOR who called it, never the same string (R-34)', async () => {
        const item = await seedReviewQueueItemFixture({
          kind: 'unpaired_punch',
          subjectRef: { punch_event_id: 'PUNCH-QACT-ASSIGN-1' },
        })
        const { agent, userAccountId: actorId } = await app.asStaff()
        // A bare label `review_queue_item.assigned_to` (0302:95) accepts with NO foreign key —
        // deliberately NOT the actor's own id, so a test that conflated "who is named" with
        // "who called the endpoint" could not accidentally pass.
        const ASSIGNEE = 'SUP-ASSIGNEE-1'

        const response = await agent
          .post(`/api/review-queue/${item.id}/assign`)
          .send({ assignee: ASSIGNEE })
        assertSanity(response, [404, 201])
        expect(response.status, `POST .../assign: got ${response.status}`).toBe(201)

        const body = response.body as QueueActionResponseBody
        expect(body.item?.assigned_to, 'assigned_to is the TARGET the caller named').toBe(ASSIGNEE)
        expect(
          body.item?.assigned_at,
          'review_queue_item_assignment_complete (0302:127-128): assigned_to and assigned_at are all-or-nothing',
        ).toEqual(expect.any(String))
        expect(
          typeof body.audit_event_id,
          'ReviewQueueActionResult.audit_event_id (queue.ts:619) is what §2.13 "every action is audited" is assertable against',
        ).toBe('string')

        // R-34: assigned_to has no FK and cannot prove who performed the assignment — only the
        // audit row, read by the id the CONTRACT handed back, can.
        const audit = await readAuditEvent(body.audit_event_id as string)
        expect(audit.entity_type, "matches every other module's own table-name convention").toBe(
          'review_queue_item',
        )
        expect(audit.entity_id).toBe(item.id)
        expect(audit.actor_id, 'the ACTOR who called the endpoint, not the assignee it named').toBe(
          actorId,
        )
        expect(
          audit.action,
          "audit_event.action has no 'assign' word (0004:52-54, 0107:40-46) — the landed " +
            "unresolved_badge_sighting precedent records a state change on an existing row as 'update'",
        ).toBe('update')
      })

      it('defer — POST .../defer requires {until, reason_code_id} and persists an optional note (0302:122-124), moves status to deferred, and is audited — the ONLY record of who deferred it', async () => {
        const item = await seedReviewQueueItemFixture({
          kind: 'unpaired_punch',
          subjectRef: { punch_event_id: 'PUNCH-QACT-DEFER-1' },
        })
        const { agent, userAccountId: actorId } = await app.asStaff()
        const reasonCodeId = await seedReasonCode({ domain: 'attendance', code: 'QDEFER' })
        const UNTIL = '2026-10-05T00:00:00.000Z'
        const NOTE = 'مراجعة مستندات المصدر قبل استكمال المعالجة'

        const response = await agent
          .post(`/api/review-queue/${item.id}/defer`)
          .send({ until: UNTIL, reason_code_id: reasonCodeId, note: `  ${NOTE}  ` })
        assertSanity(response, [404, 201])
        expect(response.status, `POST .../defer: got ${response.status}`).toBe(201)

        const body = response.body as QueueActionResponseBody
        expect(body.item?.status).toBe('deferred')
        expect(body.item?.deferred_until).toBe(UNTIL)
        expect(body.item?.defer_reason_code_id).toBe(reasonCodeId)
        expect(body.item?.defer_note).toBe(NOTE)

        // 0302 has NO `deferred_by` column at all — unlike assign/resolve, there is not even a
        // bare, FK-less column to (mis)read. audit_event is not merely the safer choice here;
        // it is the only record in the schema of who deferred this item.
        const audit = await readAuditEvent(body.audit_event_id as string)
        expect(audit.entity_type).toBe('review_queue_item')
        expect(audit.entity_id).toBe(item.id)
        expect(audit.actor_id).toBe(actorId)
        expect(audit.action).toBe('update')
        expect(audit.reason).toBe(NOTE)
        expect(audit.after).toMatchObject({ defer_note: NOTE })
      })

      it('escalate — POST .../escalate {} (strictObject, queue.ts:545 — the empty body IS the contract) moves status to escalated and is audited', async () => {
        const item = await seedReviewQueueItemFixture({
          kind: 'unpaired_punch',
          subjectRef: { punch_event_id: 'PUNCH-QACT-ESCALATE-1' },
        })
        const { agent, userAccountId: actorId } = await app.asStaff()

        const response = await agent.post(`/api/review-queue/${item.id}/escalate`).send({})
        assertSanity(response, [404, 201])
        expect(response.status, `POST .../escalate: got ${response.status}`).toBe(201)

        const body = response.body as QueueActionResponseBody
        expect(body.item?.status).toBe('escalated')
        expect(
          body.item?.escalated_at,
          'review_queue_item_escalated_has_time (0302:125-126) demands it non-null',
        ).toEqual(expect.any(String))

        // Same absence as defer: 0302 has no `escalated_by` column. This is a DIFFERENT
        // mechanism from the hourly `escalateOverdueQueueItems` job queue-sla-escalation.spec.ts
        // owns (PD-152) — a human action, not a cron tick, which is exactly why it has an actor
        // to audit at all.
        const audit = await readAuditEvent(body.audit_event_id as string)
        expect(audit.entity_type).toBe('review_queue_item')
        expect(audit.entity_id).toBe(item.id)
        expect(audit.actor_id).toBe(actorId)
        expect(audit.action).toBe('update')
      })

      it('resolve — an ADMISSIBLE resolution_kind for the item\'s own kind succeeds and is audited (PD-116)', async () => {
        const item = await seedReviewQueueItemFixture({
          kind: 'unpaired_punch',
          subjectRef: { punch_event_id: 'PUNCH-QACT-RESOLVE-OK-1' },
        })
        const { agent, userAccountId: actorId } = await app.asStaff()
        const REASON = 'تصرّف اختباري: لا يوجد مقابل في المصدر المورَّد'

        // 'discarded' is admissible for unpaired_punch (enums.ts:303) and its
        // RESOLUTION_REF_FIELD is null (queue.ts:419) — no resolution_ref object is required.
        const missingReason = await agent
          .post(`/api/review-queue/${item.id}/resolve`)
          .send({ resolution_kind: 'discarded' })
        expect(missingReason.status, missingReason.text).toBe(422)

        const shortReason = await agent
          .post(`/api/review-queue/${item.id}/resolve`)
          .send({ resolution_kind: 'discarded', note: '   x  ' })
        expect(shortReason.status, shortReason.text).toBe(422)

        const response = await agent
          .post(`/api/review-queue/${item.id}/resolve`)
          .send({ resolution_kind: 'discarded', note: `  ${REASON}  ` })
        assertSanity(response, [404, 201])
        expect(response.status, `POST .../resolve (admissible kind): got ${response.status}`).toBe(
          201,
        )

        const body = response.body as QueueActionResponseBody
        expect(body.item?.status).toBe('resolved')
        expect(body.item?.resolution_kind).toBe('discarded')
        expect(body.item?.resolution_note).toBe(REASON)
        // Unlike assign's `assignee`, `resolveQueueItemSchema` (queue.ts:582-590) names
        // resolution_kind, resolution_ref, reason_code_id and note — NEVER a resolver id — so
        // resolved_by (bare TEXT, no FK, 0302:103) can only be the calling actor, not a caller
        // supplied value. This is the service's own returned field, not a join.
        expect(body.item?.resolved_by).toBe(actorId)

        const audit = await readAuditEvent(body.audit_event_id as string)
        expect(audit.entity_type).toBe('review_queue_item')
        expect(audit.entity_id).toBe(item.id)
        expect(audit.actor_id).toBe(actorId)
        expect(audit.action).toBe('update')
        expect(audit.reason).toBe(REASON)
        expect(audit.after).toMatchObject({ resolution_note: REASON })

        // A resolved item is off the queue: the list no longer returns it (it came back with
        // its «إقرار» button after a refresh, and the second click hit the 409), and its own
        // detail offers no resolution.
        const listed = await agent.get('/api/review-queue?kind=unpaired_punch')
        expect(listed.status, listed.text).toBe(200)
        expect((listed.body as { rows: { id: string }[] }).rows.map((row) => row.id)).not.toContain(item.id)
        const detail = await agent.get(`/api/review-queue/${item.id}`)
        expect(detail.status, detail.text).toBe(200)
        expect((detail.body as { admissible_resolutions: string[]; resolution_note: string }).admissible_resolutions).toEqual([])
        expect((detail.body as { resolution_note: string }).resolution_note).toBe(REASON)

        // RP-4: the item is a searchable audit record, and its resolve — stored as `update`,
        // the only word audit_event.action admits — is named by the operator's verb.
        const entities = await agent.get(`/api/audit/entities?type=review_queue_item&q=${item.id}`)
        expect(entities.status, entities.text).toBe(200)
        const entityRows = (entities.body as { rows: { id: string; type: string; label_ar: string }[] }).rows
        expect(entityRows.map((row) => row.id)).toEqual([item.id])
        expect(entityRows[0]?.label_ar).toContain('بصمات غير مقترنة')
        const timeline = await agent.get(`/api/audit?entity_type=review_queue_item&entity_id=${item.id}`)
        expect(timeline.status, timeline.text).toBe(200)
        const events = (timeline.body as { rows: { id: string; action: string; action_detail_ar?: string | null }[] }).rows
        expect(events.find((event) => event.id === body.audit_event_id)).toMatchObject({
          action: 'update',
          action_detail_ar: 'استبعاد',
        })
      })

      it('resolve — a resolution_kind admissible for SOME kind but not for THIS item\'s kind is refused with 422 and the admissible list (PD-112, PD-116)', async () => {
        const item = await seedReviewQueueItemFixture({
          kind: 'unpaired_punch',
          subjectRef: { punch_event_id: 'PUNCH-QACT-RESOLVE-422-1' },
        })
        const { agent } = await app.asStaff()

        // 'acknowledged' is a real ResolutionKind (enums.ts:280) and is schema-legal on its own
        // (RESOLUTION_REF_FIELD.acknowledged is null, queue.ts:424) — it is refused ONLY because
        // RESOLUTION_KINDS_BY_QUEUE_KIND.unpaired_punch (enums.ts:303) never names it. This
        // request differs from the admissible one above in exactly one field, on purpose: a
        // validation rule proved only by its refusals might be refusing everything, and one
        // proved only by its happy path is not tested at all.
        const response = await agent
          .post(`/api/review-queue/${item.id}/resolve`)
          .send({ resolution_kind: 'acknowledged' })
        assertSanity(response, [404, 422])
        expect(
          response.status,
          `POST .../resolve (inadmissible kind): got ${response.status}`,
        ).toBe(422)

        const body = response.body as QueueActionResponseBody
        // InadmissibleResolutionDetails (queue.ts:451-456). The admissible list is a GOLDEN
        // NUMBER and is hand-typed, cited to its source, rather than read through
        // admissibleResolutionKinds() — the function the endpoint will itself use to build
        // this same list (queue.ts:441) — because comparing the response to the exact
        // function that builds it lets one edit to enums.ts:303 change the behaviour and its
        // own expectation together (CONVENTIONS §5: a number the implementer computed is not
        // a test). The two admissible resolutions for 'unpaired_punch' are enums.ts:303's own
        // literal, exactly as two landed siblings already hand-type their own kind's pair:
        // c6-same-state-same-outcome.spec.ts:647 and attribution-chain.spec.ts:924.
        expect(body.details).toEqual({
          queue_item_id: item.id,
          kind: 'unpaired_punch',
          resolution_kind: 'acknowledged',
          admissible: ['paired', 'discarded'],
        })

        // Two requests, two different futures: this one 422s where the admissible one above
        // 201s. Neither assertion can ever satisfy the other's request, so both can go green
        // together the day P3-T09 lands — the property a red-first spec exists to have.
      })
    },
  )
})
