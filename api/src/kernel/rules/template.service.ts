import { RULE_KINDS, type RuleKind } from '@tajwal/contracts'
import { appPool } from '../../platform/db/pool.js'
import { inTransaction } from '../../platform/db/tx.js'
import type { TemplateRegistry, TemplateRow } from './index.js'

/**
 * The template registry (spec §1.2) — layer 3 of the rules engine.
 *
 * Templates are versioned rows: evaluator and parameter fields remain seed-owned;
 * only the retirement marker may change at runtime. A new template version is a NEW row;
 * an activated rule set keeps resolving against the row it was activated against,
 * which is what makes recomputing a closed month reproducible (AD-2).
 */

type TemplateDbRow = {
  id: string
  kind: RuleKind
  code: string
  template_version: number
  parameter_schema: Record<string, unknown>
  implementation_key: string
}

const COLUMNS = 'id, kind, code, template_version, parameter_schema, implementation_key'

function mapTemplate(row: TemplateDbRow): TemplateRow {
  return {
    id: row.id,
    kind: row.kind,
    code: row.code,
    templateVersion: row.template_version,
    parameterSchema: row.parameter_schema,
    implementationKey: row.implementation_key,
  }
}

export class PgTemplateRegistry implements TemplateRegistry {
  async all(): Promise<TemplateRow[]> {
    const { rows } = await appPool().query<TemplateDbRow>(
      `SELECT ${COLUMNS} FROM rule_template WHERE retired_at IS NULL ORDER BY kind, code, template_version`,
    )
    return rows.map(mapTemplate)
  }

  async byKind(kind: RuleKind): Promise<TemplateRow[]> {
    const { rows } = await appPool().query<TemplateDbRow>(
      `SELECT ${COLUMNS} FROM rule_template WHERE kind = $1 AND retired_at IS NULL ORDER BY code, template_version`,
      [kind],
    )
    return rows.map(mapTemplate)
  }

  /**
   * Guardrail 1, asserted rather than assumed: every kind has at least one
   * template, and every parameter of every registered template carries a default.
   * A kind with no template is invisible to the completeness check, and a
   * parameter with no default lets a set activate half-specified.
   */
  async assertComplete(): Promise<void> {
    const templates = await this.all()

    const present = new Set(templates.map((template) => template.kind))
    const missing = RULE_KINDS.filter((kind) => !present.has(kind))
    if (missing.length > 0) {
      throw new Error(
        `template registry is incomplete: no template registered for kind(s): ${missing.join(', ')}`,
      )
    }

    const withoutDefault: string[] = []
    for (const template of templates) {
      const properties = (
        template.parameterSchema as { properties?: Record<string, Record<string, unknown>> }
      ).properties ?? {}
      for (const [name, property] of Object.entries(properties)) {
        if (!Object.hasOwn(property, 'default')) {
          withoutDefault.push(
            `${template.kind}.${template.code} v${template.templateVersion}: parameter ${name} has no default`,
          )
        }
      }
    }
    if (withoutDefault.length > 0) {
      throw new Error(
        `template registry is incomplete (guardrail 1: every parameter carries a default): ${withoutDefault.join('; ')}`,
      )
    }
  }

  /**
   * Retirement is a refusal-first operation: while any NON-DRAFT set references the
   * version it is pinned, because an activated set must keep resolving against it
   * (AD-2) — `dry_run_ready` pins too, since its report is bound to a version hash
   * computed against this row. The row is never deleted (INV-10).
   *
   * The lock serializes this check with a new rule's template read. No rule may
   * arrive between the pin scan and the retirement marker write.
   */
  async retire(templateId: string, _by: string): Promise<TemplateRow> {
    return inTransaction(async (tx) => {
      const { rows } = await tx.query<TemplateDbRow>(
        `SELECT ${COLUMNS} FROM rule_template WHERE id = $1 FOR UPDATE`,
        [templateId],
      )
      const template = rows[0]
      if (!template) throw new Error(`template ${templateId} does not exist`)

      const { rows: pinning } = await tx.query<{ rule_set_id: string; status: string }>(
        `SELECT DISTINCT s.id AS rule_set_id, s.status
           FROM rule r
           JOIN rule_set s ON s.id = r.rule_set_id
          WHERE r.template_id = $1 AND s.status <> 'draft'
          ORDER BY 1`,
        [templateId],
      )
      if (pinning.length > 0) {
        throw new Error(
          `template ${template.kind}.${template.code} v${template.template_version} (${templateId}) ` +
            `cannot be retired: non-draft rule set(s) ${pinning.map((row) => `${row.rule_set_id} (${row.status})`).join(', ')} ` +
            'still resolve against it (AD-2). The row is never deleted (INV-10).',
        )
      }
      await tx.query('UPDATE rule_template SET retired_at = coalesce(retired_at, now()) WHERE id = $1', [templateId])
      return mapTemplate(template)
    })
  }
}
