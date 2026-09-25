import { describe, expect, it } from 'vitest'
import { Dec, semanticFieldRowSchema, type FilterTree, type SemanticFieldRow } from '@tajwal/contracts'
import { createReportFilterCompiler } from '../../../src/surfaces/reporting/index.js'
import { fixtureId } from '../../fixtures/p0/index.js'
import { seedReportingWorld } from '../../fixtures/p8/reporting-world.js'
import { ownerPool } from '../../setup.js'

/**
 * Gate `docs/phases/phase-8-reporting-migration/gate.md:16`; spec §2.2 (171–180);
 * P8-RULINGS R-10 / PD-22 / A-21 require two-valued NULL semantics and numeric money/hour
 * equality. Golden workload is
 * 1,000 report rows × 200 seeded filter trees. Seed `0x8f2a2026` is printed on any
 * semantic mismatch. Owed by P8-T04.
 */

const SEED = 0x8f2a2026
type Row = { id: string; amount: string | null; hours: string | null; label: string; active: boolean; nickname: string | null }

const semanticFields = (): SemanticFieldRow[] => [
  ['amount', 'money'], ['hours', 'hours'], ['label', 'text'], ['active', 'bool'], ['nickname', 'text'],
].map(([key, dataType], sortOrder) => semanticFieldRowSchema.parse({
  id: fixtureId('P8FIELD', sortOrder + 1), root: 'payslip', key, label_ar: key, label_en: key,
  data_type: dataType, measure: key === 'amount', summable: key === 'amount', source_expr: key,
  visibility_entity: null, visibility_field: null, scope_kind: null, enum_source: null,
  sort_order: sortOrder, deprecated_at: null,
}))

function seededRandom(seed: number): () => number {
  let state = seed >>> 0
  return () => {
    state = (1664525 * state + 1013904223) >>> 0
    return state / 0x1_0000_0000
  }
}

function compareDecimal(left: string, right: string): number {
  const a = new Dec(left)
  const b = new Dec(right)
  return a.lt(b) ? -1 : a.gt(b) ? 1 : 0
}

function equalValue(field: string, left: unknown, right: unknown): boolean {
  if (left === null || left === undefined || right === null || right === undefined) return false
  if (field === 'amount' || field === 'hours') return compareDecimal(String(left), String(right)) === 0
  return String(left) === String(right)
}

function matches(row: Row, node: FilterTree): boolean {
  if ('all' in node) return node.all.every((child) => matches(row, child))
  if ('any' in node) return node.any.some((child) => matches(row, child))
  if ('not' in node) return !matches(row, node.not)
  const value = row[node.field as keyof Row]
  const operand = node.value
  switch (node.op) {
    case 'is_null': return value === null
    case 'is_true': return value === true
    case 'is_false': return value === false
    case 'eq': return equalValue(node.field, value, operand)
    // PD-22: unlike SQL's bare <> this is true for a NULL subject.
    case 'neq': return value === null || !equalValue(node.field, value, operand)
    case 'in': return Array.isArray(operand) && operand.some((item) => equalValue(node.field, value, item))
    // PD-22: NULL is included in a not_in result.
    case 'not_in': return value === null || (Array.isArray(operand) && !operand.some((item) => equalValue(node.field, value, item)))
    case 'contains': return value !== null && String(value).includes(String(operand))
    case 'gt': return value !== null && compareDecimal(String(value), String(operand)) > 0
    case 'gte': return value !== null && compareDecimal(String(value), String(operand)) >= 0
    case 'lt': return value !== null && compareDecimal(String(value), String(operand)) < 0
    case 'lte': return value !== null && compareDecimal(String(value), String(operand)) <= 0
    case 'between': {
      if (value === null || typeof operand !== 'object' || Array.isArray(operand)) return false
      const lower = compareDecimal(String(value), String(operand.from)) >= 0
      const upper = operand.to === null || compareDecimal(String(value), String(operand.to)) <= 0
      return lower && upper
    }
  }
}

function randomTree(random: () => number, depth = 0): FilterTree {
  if (depth < 2 && random() < 0.48) {
    const children = Array.from({ length: 2 + Math.floor(random() * 2) }, () => randomTree(random, depth + 1))
    return random() < 0.5 ? { all: children } : { any: children }
  }
  if (depth < 2 && random() < 0.12) return { not: randomLeaf(random) }
  return randomLeaf(random)
}

function randomLeaf(random: () => number): FilterTree {
  const field = ['amount', 'hours', 'label', 'active', 'nickname'][Math.floor(random() * 5)] as string
  const amountOps = ['eq', 'neq', 'in', 'not_in', 'gt', 'gte', 'lt', 'lte', 'between'] as const
  const textOps = ['eq', 'neq', 'in', 'not_in', 'contains', 'is_null'] as const
  const op = field === 'amount' || field === 'hours'
    ? amountOps[Math.floor(random() * amountOps.length)]
    : field === 'active'
      ? (random() < 0.5 ? 'is_true' : 'is_false')
      : textOps[Math.floor(random() * textOps.length)]
  const resolvedOp = op ?? 'eq'
  if (resolvedOp === 'is_null' || resolvedOp === 'is_true' || resolvedOp === 'is_false') return { field, op: resolvedOp }
  const scalar = field === 'amount' || field === 'hours'
    ? ['1', '2', '5', '250', '750', '1000'][Math.floor(random() * 6)] as string
    : field === 'active'
      ? random() < 0.5
      : ['عمر', 'موظف', 'التقارير', '82308'][Math.floor(random() * 4)] as string
  if (resolvedOp === 'in' || resolvedOp === 'not_in') return { field, op: resolvedOp, value: [scalar, scalar] }
  if (resolvedOp === 'between') return { field, op: resolvedOp, value: { from: scalar, to: '1000' } }
  return { field, op: resolvedOp, value: scalar }
}

describe('P8 filter compiler property', () => {
  it('matches an in-test predicate over 1,000 rows for 200 seeded trees (including null-safe neq/not_in)', async () => {
    const world = await seedReportingWorld({ payslipCount: 1000 })
    const client = await ownerPool().connect()
    try {
      await client.query(`CREATE TEMP TABLE p8_filter_population AS
        SELECT ps.id,
               CASE WHEN row_number() OVER (ORDER BY ps.id) % 17 = 0 THEN NULL ELSE ps.net END AS amount,
               CASE WHEN row_number() OVER (ORDER BY ps.id) % 19 = 0 THEN NULL
                    ELSE (row_number() OVER (ORDER BY ps.id) % 12)::numeric END AS hours,
               p.name_ar AS label,
               (row_number() OVER (ORDER BY ps.id) % 2 = 0) AS active,
               CASE WHEN row_number() OVER (ORDER BY ps.id) % 3 = 0 THEN NULL ELSE p.name_ar END AS nickname
          FROM payslip ps JOIN person p ON p.id = ps.person_id
         WHERE ps.id = ANY($1::text[])`, [world.payslipIds])
      const { rows } = await client.query<Row>('SELECT id, amount, hours, label, active, nickname FROM p8_filter_population ORDER BY id')
      expect(rows).toHaveLength(1000)
      const random = seededRandom(SEED)
      const trees: FilterTree[] = Array.from({ length: 200 }, () => randomTree(random))
      trees[0] = { field: 'nickname', op: 'neq', value: 'absent' }
      trees[1] = { field: 'nickname', op: 'not_in', value: ['absent'] }
      trees[2] = { field: 'amount', op: 'eq', value: '1000' }
      trees[3] = { field: 'amount', op: 'neq', value: '1000.0000' }
      trees[4] = { field: 'amount', op: 'in', value: ['1000'] }
      trees[5] = { field: 'amount', op: 'not_in', value: ['1000.0000'] }
      trees[6] = { not: { field: 'amount', op: 'eq', value: '1000.0000' } }
      trees[7] = { not: { field: 'hours', op: 'gt', value: '5' } }
      trees[8] = { not: { field: 'amount', op: 'is_null' } }
      trees[9] = { field: 'hours', op: 'eq', value: '1.0000' }
      trees[10] = { field: 'hours', op: 'neq', value: '1' }
      trees[11] = { field: 'hours', op: 'in', value: ['1.0000'] }
      trees[12] = { field: 'hours', op: 'not_in', value: ['1'] }
      const compiler = createReportFilterCompiler()
      for (const [index, tree] of trees.entries()) {
        const params: unknown[] = ['sentinel']
        const sql = compiler.compileReportFilter(tree, semanticFields(), params)
        const { rows: compiledRows } = await client.query<{ id: string }>(
          `SELECT r.id FROM p8_filter_population r WHERE $1::text = 'sentinel' AND ${sql} ORDER BY r.id`, params,
        )
        const expected = rows.filter((row) => matches(row, tree)).map((row) => row.id)
        expect(compiledRows.map((row) => row.id), `seed=${SEED} tree=${index} ${JSON.stringify(tree)}`).toEqual(expected)
      }
    } catch (error) {
      if (error instanceof Error && /not implemented yet — P8-T04/.test(error.message)) throw error
      throw new Error(
        `filter mismatch at seed=${SEED}: ${error instanceof Error ? error.message : String(error)}`,
        { cause: error },
      )
    } finally {
      client.release()
      await world.cleanup()
    }
  })
})
