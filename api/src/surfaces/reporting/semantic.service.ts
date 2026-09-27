import {
  semanticFieldRowSchema,
  type SemanticFieldRow,
  type SemanticFieldsResponse,
} from '@tajwal/contracts'
import type { Pool, PoolClient } from 'pg'
import { createAuthService, MissingScopeContext, type ScopeContext } from '../../kernel/iam/index.js'
import { appPool } from '../../platform/db/pool.js'
import { ROOT_READ_PERMISSION } from './root-permissions.js'

type SemanticDbRow = Omit<SemanticFieldRow, 'deprecated_at'> & {
  deprecated_at: Date | string | null
}

function requireVisibilityContext(ctx: ScopeContext): void {
  if (ctx.fieldVisibility === undefined) throw new MissingScopeContext('reporting semantic field visibility')
}

function toSemanticField(row: SemanticDbRow): SemanticFieldRow {
  const deprecatedAt = row.deprecated_at === null
    ? null
    : row.deprecated_at instanceof Date
      ? row.deprecated_at.toISOString()
      : new Date(row.deprecated_at).toISOString()
  return semanticFieldRowSchema.parse({ ...row, deprecated_at: deprecatedAt })
}

function fieldVisibility(field: SemanticFieldRow, ctx: ScopeContext): 'visible' | 'masked' | 'hidden' {
  if (!field.visibility_entity || !field.visibility_field) return 'visible'
  return ctx.fieldVisibility?.[field.visibility_entity]?.[field.visibility_field] ?? 'visible'
}

export async function semanticFieldsForRoot(
  root: string,
  connection: Pool | PoolClient = appPool(),
): Promise<SemanticFieldRow[]> {
  const { rows } = await connection.query<SemanticDbRow>(
    `SELECT id, root, key, label_ar, label_en, data_type, measure, summable, source_expr,
            visibility_entity, visibility_field, scope_kind, enum_source, sort_order, deprecated_at
       FROM semantic_field
      WHERE root = $1 AND deprecated_at IS NULL
      ORDER BY sort_order, key`,
    [root],
  )
  return rows.map(toSemanticField)
}

export function createSemanticRegistry() {
  return {
    async list(ctx: ScopeContext, root?: string): Promise<SemanticFieldsResponse> {
      requireVisibilityContext(ctx)
      const { rows } = await appPool().query<SemanticDbRow>(
        `SELECT id, root, key, label_ar, label_en, data_type, measure, summable, source_expr,
                visibility_entity, visibility_field, scope_kind, enum_source, sort_order, deprecated_at
           FROM semantic_field
          WHERE deprecated_at IS NULL
            AND ($1::text IS NULL OR root = $1)
          ORDER BY root, sort_order, key`,
        [root ?? null],
      )
      const auth = createAuthService()
      const readableRoots = new Set(Object.entries(ROOT_READ_PERMISSION)
        .filter(([, permission]) => auth.can(ctx.principal, permission))
        .map(([readableRoot]) => readableRoot))
      const visible = rows.map(toSemanticField)
        .filter((field) => readableRoots.has(field.root) && fieldVisibility(field, ctx) !== 'hidden')
      return { rows: visible, total_row_count: visible.length }
    },

    async get(root: string, key: string): Promise<SemanticFieldRow | null> {
      const { rows } = await appPool().query<SemanticDbRow>(
        `SELECT id, root, key, label_ar, label_en, data_type, measure, summable, source_expr,
                visibility_entity, visibility_field, scope_kind, enum_source, sort_order, deprecated_at
           FROM semantic_field
          WHERE root = $1 AND key = $2 AND deprecated_at IS NULL`,
        [root, key],
      )
      const row = rows[0]
      return row ? toSemanticField(row) : null
    },
  }
}
