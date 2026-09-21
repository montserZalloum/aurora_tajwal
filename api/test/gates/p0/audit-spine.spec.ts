import { DOMAIN_ERROR_CODES, SCOPE_LEVELS } from '@tajwal/contracts'
import { beforeEach, describe, expect, it } from 'vitest'
import { createAuditWriter, type AuditEvent } from '../../../src/kernel/audit/index.js'
import {
  fixtureId,
  seedDraftRuleSet,
  seedReasonCode,
  seedTemplates,
  seedUser,
  target,
} from '../../fixtures/p0/index.js'
import { ownerPool } from '../../setup.js'

/**
 * Phase-0 exit gate, `api/test/gates/p0/audit-spine.spec.ts` (gate.md §2):
 * "a rule save writes `audit_event` with `before`/`after`, actor, role, realm,
 * request id; a sensitive action without `reason` → 422; a read of `user_account`
 * by a non-owner writes `action = 'read'`".
 *
 * Green when P0-T06 lands (`createAuditWriter()` throws today).
 *
 * Records here are potential court evidence (PRD §7.4, AD-3), and that raises the
 * bar past "we log things". An entry that names an action but not the request, or
 * an actor but not the role they were acting in, cannot answer the only question
 * anyone ever asks of an audit trail a year later: who decided this, under what
 * authority, and what did the number look like before they touched it. So the
 * spine is asserted column by column, not by counting rows.
 *
 * Two of the three clauses are unusual enough to say why they exist:
 *
 *   the mandatory reason   A deviation nobody explained is not a decision, it is a
 *                          discrepancy waiting to be discovered by the customer.
 *                          The catalogue flags which permissions are sensitive
 *                          (`permission.is_sensitive`) and the write path refuses
 *                          without a reason — 422, and nothing recorded, because
 *                          half an event reads to a later auditor as an explained
 *                          decision.
 *   the audited read       PRD §7.4 and §7.3: who LOOKED at someone's file is
 *                          itself evidence, and it is the clause that makes
 *                          `audit_event` grow without bound and therefore
 *                          partitioned from day one. Phase 1 turns it on for
 *                          `person`; P0 builds the mechanism and proves it on
 *                          `user_account`, which is the only person-shaped table
 *                          that exists yet.
 *
 * Sensitivity is looked up in the permission catalogue by the event's own
 * `entity_type` and `action` — `permission WHERE entity = entity_type AND
 * action = action`, the catalogue's `'<module>.<entity>.<action>'` minus the module
 * the event does not carry. That is the contract this spec fixes; the fixture seeds
 * `rules.rule_set.activate` (sensitive) and `rules.rule.update` (not).
 */

const ACTOR_ID = fixtureId('USERACTOR', 1)
const SUBJECT_ID = fixtureId('USERSUBJECT', 2)
const RULE_SET_ID = fixtureId('SETAUDIT', 1)
const RULE_ID = fixtureId('RULEAUDIT', 1)
const REQUEST_ID = fixtureId('REQ', 1)
const ACTOR_ROLE = 'payroll_accountant'

/** Postgres SQLSTATEs, so a failure message says which constraint refused. */
const CHECK_VIOLATION = '23514'

/** What the repository base hands the writer: everything except the id and the clock. */
type WrittenEvent = Omit<AuditEvent, 'id' | 'at'>

/**
 * A complete event with the boring fields filled in. Every field is required by the
 * type on purpose — an optional `requestId` is an audit row that quietly loses its
 * link to the request that made it — so each scenario overrides only what it is about.
 */
function event(overrides: Partial<WrittenEvent>): WrittenEvent {
  return {
    actorId: ACTOR_ID,
    actorRole: ACTOR_ROLE,
    realm: 'staff',
    entityType: 'rule',
    entityId: RULE_ID,
    action: 'update',
    before: null,
    after: null,
    reason: null,
    reasonCodeId: null,
    ip: '10.0.0.7',
    station: 'ACC-01',
    requestId: REQUEST_ID,
    ...overrides,
  }
}

type AuditRow = {
  id: string
  at: Date
  actor_id: string | null
  actor_role: string | null
  realm: string | null
  entity_type: string
  entity_id: string | null
  action: string
  before: Record<string, unknown> | null
  after: Record<string, unknown> | null
  reason: string | null
  reason_code_id: string | null
  ip: string | null
  station: string | null
  request_id: string | null
}

async function auditRows(entityType: string, entityId: string): Promise<AuditRow[]> {
  const { rows } = await ownerPool().query<AuditRow>(
    `SELECT id, at, actor_id, actor_role, realm, entity_type, entity_id, action,
            before, after, reason, reason_code_id, host(ip) AS ip, station, request_id
       FROM audit_event
      WHERE entity_type = $1 AND entity_id = $2
      ORDER BY at, id`,
    [entityType, entityId],
  )
  return rows
}

/** The parameters as they stand in the database — the honest `before` of a rule save. */
async function ruleParameters(ruleId: string): Promise<Record<string, unknown>> {
  const { rows } = await ownerPool().query<{ parameters: Record<string, unknown> }>(
    'SELECT parameters FROM rule WHERE id = $1',
    [ruleId],
  )
  return rows[0]?.parameters ?? {}
}

let reasonCodeId: string

beforeEach(async () => {
  // One role holding both permissions, in this order: the fixture derives permission
  // ids from the code and the index, so two permissions granted to the same role get
  // distinct ids. It also flags `activate` and `approve` sensitive, which is the
  // catalogue this spec's 422 depends on.
  await seedUser({
    id: ACTOR_ID,
    login: 'accountant',
    roles: [
      {
        code: ACTOR_ROLE,
        permissions: ['rules.rule.update', 'rules.rule_set.activate', 'iam.user_account.read'],
      },
    ],
  })
  // The person being looked at. No roles: this account is the subject of the read,
  // never the actor of one.
  await seedUser({ id: SUBJECT_ID, login: 'subject' })
  reasonCodeId = await seedReasonCode({ domain: 'rules', code: 'RULECHANGE' })

  const templates = await seedTemplates()
  const template = templates.get('ph_multiplier')!
  await seedDraftRuleSet({
    id: RULE_SET_ID,
    name: 'audit spine',
    rules: [
      {
        id: RULE_ID,
        kind: 'ph_multiplier',
        targeting: target('site', 'eq', 'SITE-JPMC'),
        scopeLevel: SCOPE_LEVELS.site,
        templateId: template.id,
        parameters: { enabled: true, multiplier: '1.5000' },
      },
    ],
  })
})

describe('phase-0 gate · a rule save leaves a complete audit event', () => {
  it('records before, after, actor, role, realm and request id', async () => {
    const writer = createAuditWriter()

    // The save itself. In production the repository base does this UPDATE and the
    // audit write in the request's one transaction; here the point is only that
    // `before` is read from the database rather than asserted from a literal.
    const before = await ruleParameters(RULE_ID)
    const after = { enabled: true, multiplier: '2.0000' }
    await ownerPool().query('UPDATE rule SET parameters = $2::jsonb WHERE id = $1', [
      RULE_ID,
      JSON.stringify(after),
    ])

    const id = await writer.write(
      event({ action: 'update', before, after, reason: 'تعديل معامل العطل الرسمية' }),
    )

    const rows = await auditRows('rule', RULE_ID)
    expect(rows).toHaveLength(1)
    const row = rows[0]
    // The writer hands back the id so the caller can cite it — in the response
    // envelope, in an error, in the exceptions report.
    expect(id).toBe(row?.id)
    expect(row?.actor_id).toBe(ACTOR_ID)
    // The role is recorded as well as the account, because a user's grants are dated
    // and may have lapsed by the time anybody reads this row. "Under what authority"
    // has to be answerable from the row itself.
    expect(row?.actor_role).toBe(ACTOR_ROLE)
    expect(row?.realm).toBe('staff')
    expect(row?.action).toBe('update')
    expect(row?.before).toEqual({ enabled: true, multiplier: '1.5000' })
    expect(row?.after).toEqual({ enabled: true, multiplier: '2.0000' })
    // Without the request id an event cannot be joined to the other events of the
    // same request, which is how a save that touched four rows is read as four
    // unrelated decisions.
    expect(row?.request_id).toBe(REQUEST_ID)
    expect(row?.ip).toBe('10.0.0.7')
    expect(row?.station).toBe('ACC-01')
    expect(row?.at).toBeInstanceOf(Date)
  })

  it('returns the event through query() with the total row count over the full set', async () => {
    const writer = createAuditWriter()
    const before = await ruleParameters(RULE_ID)
    for (const multiplier of ['1.7500', '2.0000', '2.2500']) {
      await writer.write(event({ before, after: { enabled: true, multiplier } }))
    }

    // INV-9 / CONVENTIONS §4: the count is computed over the whole set, not over the
    // page. A-16 and RP-4 both paginate this endpoint, and a total that counts the
    // page is how "3 changes this month" becomes the answer to "how many changes".
    const page = await writer.query({ entityType: 'rule', entityId: RULE_ID, limit: 2 })
    expect(page.rows).toHaveLength(2)
    expect(page.total_row_count).toBe(3)
    expect(page.rows.every((r) => r.entityId === RULE_ID)).toBe(true)
    expect(page.rows.every((r) => r.actorDisplayName === 'accountant')).toBe(true)
  })
})

describe('phase-0 gate · a sensitive action without a reason is refused', () => {
  it('refuses with 422 and records nothing', async () => {
    const writer = createAuditWriter()
    const sensitive = event({
      entityType: 'rule_set',
      entityId: RULE_SET_ID,
      action: 'activate',
      reason: null,
    })

    await expect(writer.write(sensitive)).rejects.toMatchObject({
      code: DOMAIN_ERROR_CODES.ReasonRequired,
      status: 422,
    })

    // Nothing at all, not an event with a null reason. An unexplained row reads to a
    // later auditor exactly like an explained one until they open it, and by then the
    // person who could have explained it has left.
    expect(await auditRows('rule_set', RULE_SET_ID)).toEqual([])
  })

  it('does not accept whitespace as a reason', async () => {
    // A form that submits a space satisfies a NOT NULL check and satisfies nobody
    // else. INV-8: a reason that cannot be read is not a reason.
    const writer = createAuditWriter()
    await expect(
      writer.write(
        event({ entityType: 'rule_set', entityId: RULE_SET_ID, action: 'activate', reason: '   ' }),
      ),
    ).rejects.toMatchObject({ code: DOMAIN_ERROR_CODES.ReasonRequired, status: 422 })
    expect(await auditRows('rule_set', RULE_SET_ID)).toEqual([])
  })

  it('accepts the same action once it is explained, and keeps the reason code', async () => {
    const writer = createAuditWriter()
    await writer.write(
      event({
        entityType: 'rule_set',
        entityId: RULE_SET_ID,
        action: 'activate',
        reason: 'اعتماد النسخة الثانية بعد مراجعة تقرير الاكتمال',
        reasonCodeId,
      }),
    )

    const rows = await auditRows('rule_set', RULE_SET_ID)
    expect(rows).toHaveLength(1)
    expect(rows[0]?.reason).toContain('اعتماد')
    // The free text explains this one event; the code is what makes two hundred of
    // them countable (reason_code's table comment, INV-8).
    expect(rows[0]?.reason_code_id).toBe(reasonCodeId)
  })

  it('does not demand a reason for an action the catalogue does not flag sensitive', async () => {
    // The rule must bite where the catalogue says and nowhere else. A write path that
    // demands a reason everywhere trains everyone to type "update" into the box.
    const writer = createAuditWriter()
    await writer.write(event({ entityType: 'rule', entityId: RULE_ID, action: 'update' }))
    const rows = await auditRows('rule', RULE_ID)
    expect(rows).toHaveLength(1)
    expect(rows[0]?.reason).toBeNull()
  })
})

describe('phase-0 gate · reads of a person-shaped record are audited', () => {
  it("writes action = 'read' when a non-owner opens someone else's account", async () => {
    const writer = createAuditWriter()
    await writer.write(
      event({ entityType: 'user_account', entityId: SUBJECT_ID, action: 'read', before: null }),
    )

    const rows = await auditRows('user_account', SUBJECT_ID)
    expect(rows).toHaveLength(1)
    expect(rows[0]?.action).toBe('read')
    // The actor is the person who looked, the entity is the person looked at. Getting
    // this the wrong way round produces a table in which everyone appears to have
    // read their own file and nobody appears to have read anyone else's.
    expect(rows[0]?.actor_id).toBe(ACTOR_ID)
    expect(rows[0]?.entity_id).toBe(SUBJECT_ID)
    // A read changes nothing, so there is no state to record. An `after` on a read
    // would be a fabricated version of a row that was never written.
    expect(rows[0]?.before).toBeNull()
    expect(rows[0]?.after).toBeNull()
  })

  it('records every look, not the first one', async () => {
    const writer = createAuditWriter()
    const read = event({ entityType: 'user_account', entityId: SUBJECT_ID, action: 'read' })
    await writer.write(read)
    await writer.write(read)

    // Deduplicating reads would be the natural way to keep this table small, and it
    // would destroy the evidence: "opened it once in May" and "opened it every day
    // in May" are different facts. Growth is answered by partitioning (PRD §7.4),
    // not by dropping events.
    const rows = await auditRows('user_account', SUBJECT_ID)
    expect(rows).toHaveLength(2)

    const byActor = await writer.query({ actorId: ACTOR_ID, entityType: 'user_account' })
    expect(byActor.total_row_count).toBe(2)
    const bySubject = await writer.query({ actorId: SUBJECT_ID, entityType: 'user_account' })
    expect(bySubject.total_row_count, 'the subject did not do the reading').toBe(0)
  })
})

describe('phase-0 gate · the audit vocabulary is closed', () => {
  // Green today: migration 0004 already constrains `action`. Asserted here anyway,
  // because the read clause above is only meaningful if 'read' is one of a fixed set
  // — an open TEXT column collects 'READ', 'view' and 'opened' within a year, and no
  // report can then count anything.
  it('refuses an action outside the enumerated set', async () => {
    await expect(
      ownerPool().query(
        `INSERT INTO audit_event (id, at, entity_type, entity_id, action, actor_id)
         VALUES ($1, now(), 'user_account', $2, 'peek', $3)`,
        [fixtureId('AUDITPEEK', 1), SUBJECT_ID, ACTOR_ID],
      ),
    ).rejects.toMatchObject({ code: CHECK_VIOLATION })
  })
})
