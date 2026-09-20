import { createHash } from 'node:crypto'
import type { RuleKind, ScopeLevel, Targeting } from '@tajwal/contracts'
import { ulid } from 'ulid'
import { appPool } from '../../platform/db/pool.js'
import { inTransaction, type Tx } from '../../platform/db/tx.js'
import type {
  RuleRow,
  RuleSetDiff,
  RuleSetRow,
  RuleSetService,
  RuleSetStatus,
  TemplateRow,
} from './index.js'
import { assertRuleSaveable } from './rule.service.js'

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

export class PgRuleSetService implements RuleSetService {
  private async rulesOf(ruleSetId: string): Promise<RuleRow[]> {
    return rulesIn(appPool(), ruleSetId)
  }

  async get(id: string): Promise<RuleSetRow & { rules: RuleRow[] }> {
    const set = await readSet(appPool(), id)
    return { ...set, rules: await this.rulesOf(id) }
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
    const contentKey = (rule: RuleRow) =>
      `${rule.kind}|${canonical(rule.targeting)}|${rule.priority}`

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
   */
  async saveRule(ruleSetId: string, rule: Omit<RuleRow, 'ruleSetId'>): Promise<RuleRow> {
    return inTransaction(async (tx) => {
      const set = await readSet(tx, ruleSetId)
      const { rows: templateRows } = await tx.query<{
        id: string
        kind: RuleKind
        code: string
        template_version: number
        parameter_schema: Record<string, unknown>
        implementation_key: string
      }>(
        `SELECT id, kind, code, template_version, parameter_schema, implementation_key
           FROM rule_template WHERE id = $1`,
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

      const targeting = assertRuleSaveable(set, rule, template)

      const id = rule.id === '' ? ulid() : rule.id
      const { rows: existing } = await tx.query<{ rule_set_id: string }>(
        'SELECT rule_set_id FROM rule WHERE id = $1',
        [id],
      )
      const owner = existing[0]?.rule_set_id
      if (owner !== undefined && owner !== ruleSetId) {
        throw new Error(`rule ${id} already exists on rule set ${owner}`)
      }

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

      return mapRule(saved)
    })
  }

  /** The hash of the set's CURRENT rules — computed live, never trusted from storage. */
  async versionHash(id: string): Promise<string> {
    const set = await this.get(id)
    return hashRules(set.rules)
  }
}
