import { createHash } from 'node:crypto'
import { DOMAIN_ERROR_CODES, DomainError, type RuleKind, type ScopeLevel, type Targeting } from '@tajwal/contracts'
import { ulid } from 'ulid'
import { appPool } from '../../platform/db/pool.js'
import { inTransaction, type Tx } from '../../platform/db/tx.js'
import { createAuditWriter } from '../audit/index.js'
import { createLookupService } from '../lookups/index.js'
import type {
  RebaseConflict,
  RebaseResult,
  RuleRow,
  RuleSetDiff,
  RuleSetRow,
  RuleSetService,
  RuleSetStatus,
  StaleAgainst,
  TemplateRow,
} from './index.js'
import { assertRuleSaveable, assertSetWritable } from './rule.service.js'

/**
 * Rule sets and their rules (spec §1.2, §2.5).
 *
 * A rule set is versioned and NEVER edited in place (guardrail 2): `fork()` makes
 * a new draft at version + 1 with every rule copied under a new id, pointing at
 * the SAME template version rows — adopting a newer template is a decision the
 * author makes on the draft and the dry run reports, never something the fork
 * does on their behalf. The freeze itself is the INV-15 trigger; the service only
 * refuses early, with a code the UI can render.
 *
 * Writes go through `inTransaction` so they join the request's transaction when
 * one is in scope (AD-7) and open one otherwise.
 */

type RuleDbRow = {
  id: string
  rule_set_id: string
  kind: RuleKind
  targeting: Targeting
  priority: number
  scope_level: ScopeLevel
  template_id: string
  parameters: Record<string, unknown>
  notes: string | null
}

type RuleSetDbRow = {
  id: string
  legal_entity_id: string
  name: string
  kind: 'system' | 'site_profile'
  status: RuleSetStatus
  version: number
  version_hash: string | null
  effective_from: string | null
  forked_from_id: string | null
  superseded_by: string | null
  created_by: string
  created_by_display_name: string | null
  activated_by: string | null
  activated_by_display_name: string | null
  dry_run_report_id: string | null
  completeness_report_id: string | null
}

const RULE_COLUMNS =
  'id, rule_set_id, kind, targeting, priority, scope_level, template_id, parameters, notes'

// DATE comes back as text explicitly: pg's default parser hands back a JS Date at
// UTC midnight, and a business date is a string here (CONVENTIONS §3).
const SET_COLUMNS = `s.id, s.legal_entity_id, s.name, s.kind, s.status, s.version, s.version_hash,
  s.effective_from::text AS effective_from, s.forked_from_id, s.superseded_by, s.created_by,
  created_by_user.display_name AS created_by_display_name,
  s.activated_by, activated_by_user.display_name AS activated_by_display_name,
  s.dry_run_report_id, s.completeness_report_id`

const SET_FROM = `FROM rule_set s
  LEFT JOIN user_account created_by_user ON created_by_user.id = s.created_by
  LEFT JOIN user_account activated_by_user ON activated_by_user.id = s.activated_by`

function mapRule(row: RuleDbRow): RuleRow {
  return {
    id: row.id,
    ruleSetId: row.rule_set_id,
    kind: row.kind,
    targeting: row.targeting,
    priority: row.priority,
    scopeLevel: row.scope_level,
    templateId: row.template_id,
    parameters: row.parameters,
    notes: row.notes ?? undefined,
  }
}

function mapRuleSet(row: RuleSetDbRow): RuleSetRow {
  return {
    id: row.id,
    legalEntityId: row.legal_entity_id,
    name: row.name,
    kind: row.kind,
    status: row.status,
    version: row.version,
    versionHash: row.version_hash,
    effectiveFrom: row.effective_from,
    forkedFromId: row.forked_from_id,
    supersededBy: row.superseded_by,
    createdBy: row.created_by,
    createdByDisplayName: row.created_by_display_name,
    activatedBy: row.activated_by,
    activatedByDisplayName: row.activated_by_display_name,
    dryRunReportId: row.dry_run_report_id,
    completenessReportId: row.completeness_report_id,
  }
}

/** Key-sorted JSON: two equal values must hash identically however their keys were ordered. */
function canonical(value: unknown): string {
  if (value === null || typeof value !== 'object') return JSON.stringify(value)
  if (Array.isArray(value)) return `[${value.map(canonical).join(',')}]`
  const entries = Object.keys(value)
    .toSorted()
    .map((key) => `${JSON.stringify(key)}:${canonical((value as Record<string, unknown>)[key])}`)
  return `{${entries.join(',')}}`
}

/**
 * The hash activation reports are bound to (guardrail 3): a content hash over the
 * set's live rules — kind, targeting, priority, scope level, template row and
 * parameters. Rule ids are excluded: they carry no semantics, and including them
 * would make a byte-faithful fork look like a different rule set.
 */
/**
 * The set's live rules, read through whichever connection is passed. Taking the
 * queryable rather than reaching for the pool matters inside a transaction: the
 * hash has to be computed over the rows this transaction just wrote, and a separate
 * pool connection cannot see them until it commits.
 */
async function rulesIn(queryable: Pick<Tx, 'query'>, ruleSetId: string): Promise<RuleRow[]> {
  const { rows } = await queryable.query<RuleDbRow>(
    `SELECT ${RULE_COLUMNS} FROM rule
      WHERE rule_set_id = $1 AND archived_at IS NULL
      ORDER BY sort_order, id`,
    [ruleSetId],
  )
  return rows.map(mapRule)
}

/**
 * A rule's IDENTITY across a fork boundary — `diff()`'s own `contentKey`, extracted
 * so `rebase()` (RE-013) can use exactly the same matching rule: a rule id is always
 * REISSUED by `fork()`, so nothing that survives a fork can be recognised by id —
 * only by (kind, targeting, priority). A targeting or priority edit is therefore a
 * removal plus an addition under two different keys, never a "change" in this
 * comparison — the same reading `diff()`'s own comment gives.
 */
function contentKeyOf(rule: RuleRow): string {
  return `${rule.kind}|${canonical(rule.targeting)}|${rule.priority}`
}

/** What actually prices differently: the template version and its parameters. */
function ruleSignatureOf(rule: RuleRow): string {
  return canonical({ templateId: rule.templateId, parameters: rule.parameters })
}

function hashRules(rules: readonly RuleRow[]): string {
  const content = rules
    .map((rule) =>
      canonical({
        kind: rule.kind,
        targeting: rule.targeting,
        priority: rule.priority,
        scopeLevel: rule.scopeLevel,
        templateId: rule.templateId,
        parameters: rule.parameters,
      }),
    )
    .toSorted()
  return createHash('sha256').update(`[${content.join(',')}]`).digest('hex')
}

async function readSet(queryable: Pick<Tx, 'query'>, id: string): Promise<RuleSetRow> {
  const { rows } = await queryable.query<RuleSetDbRow>(
    `SELECT ${SET_COLUMNS} ${SET_FROM} WHERE s.id = $1`,
    [id],
  )
  const row = rows[0]
  if (!row) throw new Error(`rule set ${id} does not exist`)
  return mapRuleSet(row)
}

/**
 * RE-013 follow-up (coordinator, 26 Sep 2026): the ONE function both `activate()`'s
 * guardrail 0 and `RuleSetService.get()` call, so a draft's server-computed
 * staleness and the guardrail that actually enforces it can never disagree — A-9
 * used to derive "is this draft stale" from `activeRow` off the CURRENT PAGE of
 * `GET /rule-sets`, which misses the active row the moment it is not on that page.
 *
 * `null` covers every case where staleness does not apply or cannot be determined
 * yet: `kind !== 'system'` (no "currently active" concept for a site_profile row,
 * `activation.service.ts`'s own comment explains why), no `forked_from_id` (the
 * bootstrap/foundational-row shape), no active system set exists yet for the legal
 * entity (first-ever activation), or the ancestor IS the current active set (not
 * stale at all).
 */
export async function computeStaleAgainst(
  queryable: Pick<Tx, 'query'>,
  set: { kind: 'system' | 'site_profile'; legalEntityId: string; forkedFromId: string | null },
): Promise<StaleAgainst> {
  if (set.kind !== 'system' || set.forkedFromId === null) return null
  const { rows } = await queryable.query<{ id: string; version: number; name: string }>(
    `SELECT id, version, name FROM rule_set
      WHERE legal_entity_id = $1 AND kind = 'system' AND status = 'active'`,
    [set.legalEntityId],
  )
  const currentActive = rows[0]
  if (!currentActive || currentActive.id === set.forkedFromId) return null
  return { activeId: currentActive.id, activeVersion: currentActive.version, activeName: currentActive.name }
}

export class PgRuleSetService implements RuleSetService {
  private async rulesOf(ruleSetId: string): Promise<RuleRow[]> {
    return rulesIn(appPool(), ruleSetId)
  }

  async get(id: string): Promise<RuleSetRow & { rules: RuleRow[] }> {
    const set = await readSet(appPool(), id)
    const staleAgainst = await computeStaleAgainst(appPool(), set)
    return { ...set, staleAgainst, rules: await this.rulesOf(id) }
  }

  /**
   * The system set GOVERNING `date` for the entity — decision time (PRD §3.4, PD-351).
   * «Active on a date» is a window test: `[effective_from, effective_to)` for
   * `status IN ('active', 'superseded')`, because a superseded set still governs the
   * window it closed at (PRD AD-2; phase-0 spec §1.2). The window is the law, the status
   * is the lifecycle.
   *
   * `rule_set_system_windows_disjoint` (0406) now makes a second answer at one date
   * structurally impossible, and `rule_set_one_active_system` keeps exactly one CURRENT
   * set. The «more than one row» defence below is retained as a canary: reaching it means
   * one of those two rails was dropped, and an invariant that fails silently is worse than
   * one that says so.
   */
  async activeFor(legalEntityId: string, date: string): Promise<RuleSetRow> {
    const { rows } = await appPool().query<RuleSetDbRow>(
      `SELECT ${SET_COLUMNS} ${SET_FROM}
        WHERE s.legal_entity_id = $1
          AND s.kind = 'system'
          AND s.status IN ('active', 'superseded')
          AND s.effective_from <= $2::date
          AND (s.effective_to IS NULL OR $2::date < s.effective_to)`,
      [legalEntityId, date],
    )
    const row = rows[0]
    if (!row) {
      throw new Error(`no active system rule set for legal entity ${legalEntityId} on ${date}`)
    }
    if (rows.length > 1) {
      throw new Error(
        `multiple system rule sets govern legal entity ${legalEntityId} on ${date} — ` +
          'rule_set_system_windows_disjoint and rule_set_one_active_system should make this ' +
          'impossible',
      )
    }
    return mapRuleSet(row)
  }

  /**
   * Spec §2.5: a new draft at version + 1 with `forked_from_id` set and every
   * unarchived rule copied under a new id — new ids, because the copy and the
   * original diverge from the moment of the fork and must never be confused.
   */
  async fork(id: string, by: string): Promise<RuleSetRow> {
    return inTransaction(async (tx) => {
      const source = await readSet(tx, id)
      const { rows: rules } = await tx.query<RuleDbRow & { sort_order: number }>(
        `SELECT ${RULE_COLUMNS}, sort_order FROM rule
          WHERE rule_set_id = $1 AND archived_at IS NULL
          ORDER BY sort_order, id`,
        [id],
      )

      const draftId = ulid()
      const copied: Array<RuleRow & { sortOrder: number }> = []
      for (const row of rules) {
        const rule = mapRule(row)
        rule.id = ulid()
        copied.push(Object.assign(rule, { sortOrder: row.sort_order }))
      }
      await tx.query(
        `INSERT INTO rule_set
           (id, legal_entity_id, name, kind, status, version, version_hash, forked_from_id, created_by)
         VALUES ($1, $2, $3, $4, 'draft', $5, $6, $7, $8)`,
        [
          draftId,
          source.legalEntityId,
          source.name,
          source.kind,
          source.version + 1,
          hashRules(copied),
          id,
          by,
        ],
      )
      for (const rule of copied) {
        await tx.query(
          `INSERT INTO rule
             (id, rule_set_id, kind, targeting, priority, scope_level, template_id, parameters, notes, sort_order)
           VALUES ($1, $2, $3, $4::jsonb, $5, $6, $7, $8::jsonb, $9, $10)`,
          [
            rule.id,
            draftId,
            rule.kind,
            JSON.stringify(rule.targeting),
            rule.priority,
            rule.scopeLevel,
            rule.templateId,
            JSON.stringify(rule.parameters),
            rule.notes ?? null,
            rule.sortOrder,
          ],
        )
      }

      // RE-006 (26 Sep QA run): a fork used to leave no `audit_event` row at all,
      // even though `fork` was already an allowed `action` (0107) — the schema
      // anticipated the write and nothing ever made it. `before` is null: nothing
      // existed at `draftId` a moment ago; `after` names the ancestor and version so
      // "who created this draft, and from what" is answerable without the created_by/
      // created_at columns alone.
      await createAuditWriter().write({
        actorId: by,
        legalEntityId: source.legalEntityId,
        actorRole: null,
        realm: null,
        entityType: 'rule_set',
        entityId: draftId,
        action: 'fork',
        before: null,
        after: {
          forked_from_id: id,
          version: source.version + 1,
          rule_count: copied.length,
        },
        reason: null,
        reasonCodeId: null,
        ip: null,
        station: null,
        requestId: null,
      })

      return readSet(tx, draftId)
    })
  }

  /**
   * Per-rule diff of two sets (spec §2.5). Rules match by id first — saveRule
   * edits keep the id — then by content (kind, targeting, priority), which is how
   * a forked copy is recognised as "the same rule" despite its new id. A rule
   * whose targeting changed is a removal plus an addition: it answers for
   * different people now, and calling it a change would hide that.
   */
  async diff(a: string, b: string): Promise<RuleSetDiff> {
    const [aRules, bRules] = await Promise.all([this.rulesOf(a), this.rulesOf(b)])
    const contentKey = contentKeyOf

    const matchedA = new Set<string>()
    const pairs: Array<{ a: RuleRow; b: RuleRow }> = []

    const aById = new Map(aRules.map((rule) => [rule.id, rule]))
    const unmatchedB: RuleRow[] = []
    for (const bRule of bRules) {
      const sameId = aById.get(bRule.id)
      if (sameId && sameId.kind === bRule.kind) {
        matchedA.add(sameId.id)
        pairs.push({ a: sameId, b: bRule })
      } else {
        unmatchedB.push(bRule)
      }
    }

    const added: RuleRow[] = []
    for (const bRule of unmatchedB) {
      const twin = aRules.find(
        (aRule) => !matchedA.has(aRule.id) && contentKey(aRule) === contentKey(bRule),
      )
      if (twin) {
        matchedA.add(twin.id)
        pairs.push({ a: twin, b: bRule })
      } else {
        added.push(bRule)
      }
    }
    const removed = aRules.filter((rule) => !matchedA.has(rule.id))

    const templateIds = [
      ...new Set(
        pairs
          .filter((pair) => pair.a.templateId !== pair.b.templateId)
          .flatMap((pair) => [pair.a.templateId, pair.b.templateId]),
      ),
    ]
    const versionByTemplateId = new Map<string, number>()
    if (templateIds.length > 0) {
      const { rows } = await appPool().query<{ id: string; template_version: number }>(
        'SELECT id, template_version FROM rule_template WHERE id = ANY($1)',
        [templateIds],
      )
      for (const row of rows) versionByTemplateId.set(row.id, row.template_version)
    }

    const changed: RuleSetDiff['changed'] = []
    for (const { a: before, b: after } of pairs) {
      const entry: RuleSetDiff['changed'][number] = { ruleId: after.id, parameters: [] }
      if (canonical(before.targeting) !== canonical(after.targeting)) {
        entry.targeting = { before: before.targeting, after: after.targeting }
      }
      if (before.priority !== after.priority) {
        entry.priority = { before: before.priority, after: after.priority }
      }
      if (before.templateId !== after.templateId) {
        const beforeVersion = versionByTemplateId.get(before.templateId)
        const afterVersion = versionByTemplateId.get(after.templateId)
        if (beforeVersion !== undefined && afterVersion !== undefined) {
          entry.templateVersion = { before: beforeVersion, after: afterVersion }
        }
      }
      const parameterNames = [
        ...new Set([...Object.keys(before.parameters), ...Object.keys(after.parameters)]),
      ].toSorted()
      for (const name of parameterNames) {
        const beforeValue = before.parameters[name]
        const afterValue = after.parameters[name]
        if (canonical(beforeValue) !== canonical(afterValue)) {
          entry.parameters.push({
            name,
            before: beforeValue ?? null,
            after: afterValue ?? null,
          })
        }
      }
      if (entry.targeting || entry.priority || entry.templateVersion || entry.parameters.length) {
        changed.push(entry)
      }
    }

    return { added, removed, changed }
  }

  /**
   * Creates or updates a rule on a DRAFT set. All validation runs before the
   * write (rule.service.ts), so a rejected rule leaves nothing behind: no row,
   * no partial edit. The INV-15 trigger is the backstop; `assertSetWritable`
   * raises the 409 with `RuleSetFrozen` first because the UI needs a code, not a
   * Postgres error.
   *
   * `by` is optional (default `'system'`) so every pre-existing service-level
   * caller in the phase-0/1/3 gate specs keeps compiling and behaving exactly as
   * before; the controller and `site-profile.apply.ts` (RE-006) both pass the real
   * actor.
   */
  async saveRule(
    ruleSetId: string,
    rule: Omit<RuleRow, 'ruleSetId'>,
    by = 'system',
    reasonCodeId: string | null = null,
  ): Promise<RuleRow> {
    return inTransaction(async (tx) => {
      const set = await readSet(tx, ruleSetId)
      const { rows: templateRows } = await tx.query<{
        id: string
        kind: RuleKind
        code: string
        template_version: number
        parameter_schema: Record<string, unknown>
        implementation_key: string
        retired_at: Date | null
      }>(
        `SELECT id, kind, code, template_version, parameter_schema, implementation_key, retired_at
           FROM rule_template WHERE id = $1 FOR SHARE`,
        [rule.templateId],
      )
      const templateRow = templateRows[0]
      const template: TemplateRow | undefined = templateRow
        ? {
            id: templateRow.id,
            kind: templateRow.kind,
            code: templateRow.code,
            templateVersion: templateRow.template_version,
            parameterSchema: templateRow.parameter_schema,
            implementationKey: templateRow.implementation_key,
          }
        : undefined

      const targeting = assertRuleSaveable(set, rule, template, reasonCodeId)
      if (rule.kind === 'queue_sla' && template) {
        const property = template.parameterSchema.properties &&
          typeof template.parameterSchema.properties === 'object'
          ? (template.parameterSchema.properties as Record<string, { default?: unknown }>).escalates_to_role
          : undefined
        const roleCode = (rule.parameters as Record<string, unknown>).escalates_to_role ?? property?.default
        if (typeof roleCode === 'string') {
          const { rows: roles } = await tx.query<{ id: string }>(
            "SELECT id FROM role WHERE code = $1 AND realm = 'staff' LIMIT 1", [roleCode],
          )
          if (!roles[0]) {
            throw new DomainError({
              code: DOMAIN_ERROR_CODES.ValidationFailed,
              status: 400,
              messageAr: 'الدور المحدد غير موجود ضمن أدوار الموظفين',
              messageEn: 'escalates_to_role must name an existing staff role',
              details: { fields: [{ path: 'parameters.escalates_to_role', code: 'unknown_role', message_ar: 'الدور المحدد غير موجود', message_en: 'unknown staff role' }] },
            })
          }
        }
      }
      // PD-673 R9 / §12.0b A-9/A-10: the reason a `standard` exempt-cohort policy was
      // saved against must be a real `rules-reasons` row, not a free-text note — the
      // same discipline as the SS pot warning's `assertReferenceable('ss-reasons', …)`.
      // Checked AFTER the battery so an unrelated bad payload is still refused first.
      if (reasonCodeId) {
        await createLookupService().assertReferenceable('rules-reasons', [reasonCodeId])
      }

      const id = rule.id === '' ? ulid() : rule.id
      const { rows: existing } = await tx.query<{ rule_set_id: string; template_id: string; parameters: Record<string, unknown> }>(
        'SELECT rule_set_id, template_id, parameters FROM rule WHERE id = $1',
        [id],
      )
      const owner = existing[0]?.rule_set_id
      // Item 7 of the RE-fix review (26 Sep QA run): RE-001 made `id` reach here
      // straight from the wire (`body['id']`, rule-set.controller.ts) — before that
      // fix, A-10 never sent one and this branch was reachable only from a spec
      // calling the service directly. A caller can now name ANY rule id, including
      // one that belongs to another set, a frozen set, or another legal entity
      // entirely (this same check catches every one of those, since a mismatch on
      // `owner` is refused regardless of what the OTHER set's own status or entity
      // is) — but the refusal used to be a bare `Error`, which
      // `error-envelope.filter.ts` has no mapping for and answers with a 500. A
      // client-supplied id that does not resolve where the caller claims must be a
      // clean 4xx, the same as any other bad reference, never a crash.
      if (owner !== undefined && owner !== ruleSetId) {
        throw new DomainError({
          code: DOMAIN_ERROR_CODES.ValidationFailed,
          status: 422,
          messageAr: 'القاعدة المحددة تنتمي إلى مجموعة قواعد أخرى — لا يمكن تعديلها من هنا',
          messageEn: `rule ${id} belongs to rule set ${owner}, not ${ruleSetId} — a save may ` +
            'never retarget a rule across rule sets',
          details: {
            fields: [{
              path: 'id',
              code: 'rule_belongs_to_another_set',
              message_en: `rule ${id} belongs to rule set ${owner}`,
              message_ar: 'القاعدة المحددة تنتمي إلى مجموعة قواعد أخرى',
            }],
          },
        })
      }
      // A draft may still edit a rule already pinned to this version, but it
      // cannot choose a retired version for a new rule or switch another rule to it.
      if (templateRow?.retired_at && (owner !== ruleSetId || existing[0]?.template_id !== rule.templateId)) {
        throw new DomainError({
          code: DOMAIN_ERROR_CODES.ValidationFailed,
          status: 422,
          messageAr: 'نسخة قالب القاعدة متقاعدة ولا يمكن اختيارها لقاعدة جديدة',
          messageEn: `rule template ${rule.templateId} is retired and cannot be selected for a new rule`,
        })
      }
      const before = owner === ruleSetId ? existing[0] : undefined

      if (owner === ruleSetId) {
        await tx.query(
          `UPDATE rule
              SET kind = $2, targeting = $3::jsonb, priority = $4, scope_level = $5,
                  template_id = $6, parameters = $7::jsonb, notes = $8
            WHERE id = $1`,
          [
            id,
            rule.kind,
            JSON.stringify(targeting),
            rule.priority,
            rule.scopeLevel,
            rule.templateId,
            JSON.stringify(rule.parameters),
            rule.notes ?? null,
          ],
        )
      } else {
        await tx.query(
          `INSERT INTO rule
             (id, rule_set_id, kind, targeting, priority, scope_level, template_id, parameters, notes)
           VALUES ($1, $2, $3, $4::jsonb, $5, $6, $7, $8::jsonb, $9)`,
          [
            id,
            ruleSetId,
            rule.kind,
            JSON.stringify(targeting),
            rule.priority,
            rule.scopeLevel,
            rule.templateId,
            JSON.stringify(rule.parameters),
            rule.notes ?? null,
          ],
        )
      }

      const { rows } = await tx.query<RuleDbRow>(`SELECT ${RULE_COLUMNS} FROM rule WHERE id = $1`, [id])
      const saved = rows[0]
      if (!saved) throw new Error(`rule ${id} vanished after save`)

      // The edit moves the set's stored version hash, in the same transaction.
      //
      // Guardrail 3 is "you may not activate against a report that predates the last
      // edit", and it is enforced by comparing a report's version_hash to the set's.
      // If an edit left the stored hash where fork() put it, that comparison could
      // never fail from an actual edit — you could dry-run a draft, change a pay
      // model, and activate on the report that described the old one. The guard
      // would still be there, and it would still be green, and it would be dead.
      await tx.query('UPDATE rule_set SET version_hash = $2 WHERE id = $1', [
        ruleSetId,
        hashRules(await rulesIn(tx, ruleSetId)),
      ])

      // RE-006: every rule create/update is audited, with the before/after
      // parameters — the same before/after shape A-12's fix links and A-9's diff
      // rely on for "what did this rule use to say".
      await createAuditWriter().write({
        actorId: by,
        legalEntityId: set.legalEntityId,
        actorRole: null,
        realm: null,
        entityType: 'rule',
        entityId: id,
        action: before ? 'update' : 'create',
        before: before ? { ruleSetId, parameters: before.parameters } : null,
        after: { ruleSetId, kind: rule.kind, templateId: rule.templateId, parameters: rule.parameters },
        reason: null,
        reasonCodeId,
        ip: null,
        station: null,
        requestId: null,
      })

      return mapRule(saved)
    })
  }

  /**
   * RE-005 (26 Sep QA run): the only cleanup route for a draft or dry_run_ready set
   * nobody wants any more. A soft delete onto `retired` — a status the schema
   * already reserved (0006_rules.sql's CHECK) but nothing ever wrote — rather than
   * a hard DELETE: `rule.rule_set_id` is `ON DELETE RESTRICT`, and
   * `dry_run_report`/`completeness_report` both carry `rule_set_id` foreign keys
   * with no ON DELETE at all, so a real DELETE would either 23503 the moment a
   * report exists or leave orphaned reports pointing at nothing. `retired` also
   * means the freeze trigger (`rule_set_is_frozen()`) picks it up for free: once
   * retired, the row is exactly as immutable as `active`/`superseded` — a retired
   * draft cannot be un-retired, edited, or reactivated; the only way forward is a
   * fresh fork of whatever set is current.
   */
  async retire(id: string, by: string): Promise<RuleSetRow> {
    return inTransaction(async (tx) => {
      const set = await readSet(tx, id)
      assertSetWritable(set)

      await tx.query(`UPDATE rule_set SET status = 'retired' WHERE id = $1`, [id])

      await createAuditWriter().write({
        actorId: by,
        legalEntityId: set.legalEntityId,
        actorRole: null,
        realm: null,
        entityType: 'rule_set',
        entityId: id,
        action: 'retire',
        before: { status: set.status },
        after: { status: 'retired' },
        reason: null,
        reasonCodeId: null,
        ip: null,
        station: null,
        requestId: null,
      })

      return readSet(tx, id)
    })
  }

  /**
   * RE-005: archives one rule on a draft/dry_run_ready set. The `archived_at`
   * column and the `rules.rule.archive` permission both existed already
   * (`0006_rules.sql`, `api/test/authz/matrix.ts:658-663`) with no route reaching
   * either — this is that route. `rulesIn()` already excludes archived rows
   * (`WHERE archived_at IS NULL`), so an archive changes the set's content and
   * MUST move `version_hash`, exactly like `saveRule()`'s own edit does, or
   * guardrail 3 would let an activation go through on a report that describes a
   * rule that is no longer there.
   */
  async archiveRule(ruleSetId: string, ruleId: string, by: string): Promise<void> {
    return inTransaction(async (tx) => {
      const set = await readSet(tx, ruleSetId)
      assertSetWritable(set)

      const { rows } = await tx.query<{ rule_set_id: string; kind: RuleKind; template_id: string }>(
        'SELECT rule_set_id, kind, template_id FROM rule WHERE id = $1 AND archived_at IS NULL',
        [ruleId],
      )
      const row = rows[0]
      // The same clean-4xx-not-a-crash reasoning as saveRule()'s ownership check
      // above (item 7 of the RE-fix review): a rule id that does not belong to
      // this set — wrong set, already archived, or simply invented — is a 422
      // naming the field, never a bare Postgres 0 rows silently doing nothing or a
      // 500 from an assumption that the row exists.
      if (!row || row.rule_set_id !== ruleSetId) {
        throw new DomainError({
          code: DOMAIN_ERROR_CODES.ValidationFailed,
          status: 422,
          messageAr: 'القاعدة المحددة لا تنتمي إلى هذه المجموعة أو غير موجودة أو مؤرشفة سابقاً',
          messageEn: `rule ${ruleId} does not belong to rule set ${ruleSetId} (or does not exist, ` +
            'or is already archived)',
          details: {
            fields: [{
              path: 'rule_id',
              code: 'rule_not_in_set',
              message_en: `rule ${ruleId} is not an active rule of rule set ${ruleSetId}`,
              message_ar: 'القاعدة غير موجودة ضمن هذه المجموعة',
            }],
          },
        })
      }

      await tx.query('UPDATE rule SET archived_at = now() WHERE id = $1', [ruleId])
      await tx.query('UPDATE rule_set SET version_hash = $2 WHERE id = $1', [
        ruleSetId,
        hashRules(await rulesIn(tx, ruleSetId)),
      ])

      await createAuditWriter().write({
        actorId: by,
        legalEntityId: set.legalEntityId,
        actorRole: null,
        realm: null,
        entityType: 'rule',
        entityId: ruleId,
        action: 'archive',
        before: { ruleSetId, kind: row.kind, templateId: row.template_id, archivedAt: null },
        after: { archivedAt: 'now' },
        reason: null,
        reasonCodeId: null,
        ip: null,
        station: null,
        requestId: null,
      })
    })
  }

  /**
   * RE-013's rebase: the third of the three defensible directions the issue named
   * ("refuse, warn, or rebase") — this is the one that neither loses the stale
   * draft's own intent nor discards everything activated since it was forked.
   *
   * The mechanics: `staleDraftId`'s own edits are computed against ITS OWN parent
   * (`forkedFromId`) — added, removed, changed, exactly as `diff()` computes them,
   * matching by (kind, targeting, priority) rather than by rule id, because a fork
   * always reissues ids. The SAME parent is then compared against the CURRENT
   * active system set, using the SAME matching, to find what changed there too. A
   * rule identity untouched by the current set replays cleanly; one touched by
   * BOTH sides since the common ancestor is a `RuleSetRebaseConflict` (409) —
   * refused whole, before anything is written, rather than silently preferring
   * either side.
   *
   * One narrow exception: if BOTH sides independently added the exact same
   * identity with the exact same template/parameters, that is convergence, not a
   * conflict — nothing is written twice and nothing is flagged.
   */
  async rebase(staleDraftId: string, by: string): Promise<RebaseResult> {
    return inTransaction(async (tx) => {
      const stale = await readSet(tx, staleDraftId)
      assertSetWritable(stale)

      const parentId = stale.forkedFromId
      if (!parentId) {
        throw new DomainError({
          code: DOMAIN_ERROR_CODES.ValidationFailed,
          status: 422,
          messageAr: 'هذا إصدار تأسيسي بلا مسودة أصل — لا يمكن إعادة بنائه',
          messageEn: `rule set ${staleDraftId} has no forkedFromId — there is no ancestor to ` +
            'rebase its edits against',
          details: { fields: [{ path: 'forked_from_id', code: 'missing', message_en: 'no ancestor', message_ar: 'لا يوجد أصل' }] },
        })
      }

      const { rows: activeRows } = await tx.query<{ id: string }>(
        `SELECT id FROM rule_set WHERE legal_entity_id = $1 AND kind = 'system' AND status = 'active'`,
        [stale.legalEntityId],
      )
      const currentActiveId = activeRows[0]?.id
      if (!currentActiveId) {
        throw new Error(
          `rebase: no active system rule set for legal entity ${stale.legalEntityId} — nothing to rebase onto`,
        )
      }
      if (currentActiveId === parentId) {
        throw new DomainError({
          code: DOMAIN_ERROR_CODES.ValidationFailed,
          status: 422,
          messageAr: 'هذه المسودة مُفرَّعة أصلاً من الإصدار النشط الحالي — لا حاجة لإعادة البناء',
          messageEn: `rule set ${staleDraftId} was forked from ${parentId}, which is already the ` +
            'current active set — it is not stale',
          details: { rule_set_id: staleDraftId, forked_from_id: parentId },
        })
      }

      const [parentRules, staleRules, currentRules] = await Promise.all([
        rulesIn(tx, parentId),
        rulesIn(tx, staleDraftId),
        rulesIn(tx, currentActiveId),
      ])
      const parentByKey = new Map(parentRules.map((rule) => [contentKeyOf(rule), rule]))
      const staleByKey = new Map(staleRules.map((rule) => [contentKeyOf(rule), rule]))
      const currentByKey = new Map(currentRules.map((rule) => [contentKeyOf(rule), rule]))

      const conflicts: RebaseConflict[] = []
      const toAdd: RuleRow[] = []
      const toRemoveKeys: string[] = []
      const toChange: Array<{ key: string; templateId: string; parameters: Record<string, unknown> }> = []

      function conflictOf(rule: { kind: RuleKind; targeting: Targeting; priority: number }): Omit<RebaseConflict, 'staleAction' | 'currentAction'> {
        return { kind: rule.kind, targeting: rule.targeting, priority: rule.priority }
      }

      // Rules the stale draft ADDED since its own parent — a new identity absent
      // from the parent entirely.
      for (const [key, staleRule] of staleByKey) {
        if (parentByKey.has(key)) continue
        const currentRule = currentByKey.get(key)
        if (currentRule) {
          if (ruleSignatureOf(currentRule) !== ruleSignatureOf(staleRule)) {
            conflicts.push({ ...conflictOf(staleRule), staleAction: 'added', currentAction: 'added' })
          }
          // Identical independent additions converge — nothing to write, nothing to flag.
          continue
        }
        toAdd.push(staleRule)
      }

      // Rules the parent HAD: untouched, removed, or changed — on either side.
      for (const [key, parentRule] of parentByKey) {
        const staleRule = staleByKey.get(key)
        const currentRule = currentByKey.get(key)
        const staleTouched = !staleRule || ruleSignatureOf(staleRule) !== ruleSignatureOf(parentRule)
        const currentTouched = !currentRule || ruleSignatureOf(currentRule) !== ruleSignatureOf(parentRule)

        if (!staleTouched) continue // the stale draft never touched this rule — nothing to replay

        if (currentTouched) {
          if (!staleRule && !currentRule) continue // both removed it — they agree, no-op
          conflicts.push({
            ...conflictOf(parentRule),
            staleAction: staleRule ? 'changed' : 'removed',
            currentAction: currentRule ? 'changed' : 'removed',
          })
          continue
        }

        // Only the stale draft touched this identity, and the current set's copy
        // still matches the parent exactly — safe to replay.
        if (!staleRule) {
          toRemoveKeys.push(key)
        } else {
          toChange.push({ key, templateId: staleRule.templateId, parameters: staleRule.parameters })
        }
      }

      if (conflicts.length > 0) {
        throw new DomainError({
          code: DOMAIN_ERROR_CODES.RuleSetRebaseConflict,
          status: 409,
          messageAr:
            `تعذّرت إعادة البناء — ${conflicts.length} قاعدة عُدِّلت في المسودة القديمة وفي الإصدار ` +
            'النشط الحالي معاً منذ التفريع المشترك. راجع كل قاعدة يدوياً قبل إعادة المحاولة.',
          messageEn:
            `rebase refused — ${conflicts.length} rule identity was changed by both the stale ` +
            'draft and the current active set since their common ancestor; neither edit is ' +
            'silently discarded',
          details: { staleDraftId, parentId, currentActiveId, conflicts },
        })
      }

      const newDraft = await this.fork(currentActiveId, by)

      for (const rule of toAdd) {
        await this.saveRule(newDraft.id, {
          id: '',
          kind: rule.kind,
          targeting: rule.targeting,
          priority: rule.priority,
          scopeLevel: rule.scopeLevel,
          templateId: rule.templateId,
          parameters: rule.parameters,
          notes: rule.notes,
        }, by)
      }
      for (const change of toChange) {
        const target = (await rulesIn(tx, newDraft.id)).find((rule) => contentKeyOf(rule) === change.key)
        if (!target) continue // already handled by an add/remove above in a degenerate key collision
        await this.saveRule(newDraft.id, {
          id: target.id,
          kind: target.kind,
          targeting: target.targeting,
          priority: target.priority,
          scopeLevel: target.scopeLevel,
          templateId: change.templateId,
          parameters: change.parameters,
          notes: target.notes,
        }, by)
      }
      for (const key of toRemoveKeys) {
        const target = (await rulesIn(tx, newDraft.id)).find((rule) => contentKeyOf(rule) === key)
        if (target) await this.archiveRule(newDraft.id, target.id, by)
      }

      await createAuditWriter().write({
        actorId: by,
        legalEntityId: newDraft.legalEntityId,
        actorRole: null,
        realm: null,
        entityType: 'rule_set',
        entityId: newDraft.id,
        action: 'rebase',
        before: { staleDraftId, parentId },
        after: {
          currentActiveId,
          addedCount: toAdd.length,
          removedCount: toRemoveKeys.length,
          changedCount: toChange.length,
        },
        reason: null,
        reasonCodeId: null,
        ip: null,
        station: null,
        requestId: null,
      })

      return {
        ruleSetId: newDraft.id,
        addedCount: toAdd.length,
        removedCount: toRemoveKeys.length,
        changedCount: toChange.length,
      }
    })
  }

  /** The hash of the set's CURRENT rules — computed live, never trusted from storage. */
  async versionHash(id: string): Promise<string> {
    const set = await this.get(id)
    return hashRules(set.rules)
  }
}
