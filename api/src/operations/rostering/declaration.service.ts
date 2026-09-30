import {
  DOMAIN_ERROR_CODES,
  DomainError,
  patternFitsDepartment,
  type DeclarationImportPreview,
  type DeclarationRow,
  type ImportDeclarationInput,
  type ListDeclarationsQuery,
  type VarianceQuery,
  type VarianceRow,
} from '@tajwal/contracts'
import { ulid } from 'ulid'
import { createAuditWriter } from '../../kernel/audit/index.js'
import { scoped, type ScopeContext } from '../../kernel/iam/index.js'
import { appPool } from '../../platform/db/pool.js'
import { Repository, type WriteContext } from '../../platform/db/repository.js'
import { inTransaction, type Tx } from '../../platform/db/tx.js'
import { pageOf, pagedList } from '../../platform/http/pagination.js'
import {
  DECLARATION_SCOPE_COLUMNS,
  onlyRow,
} from './declaration-support.js'
import type { DeclarationService, ListResult } from './index.js'
import { readVariance, readVarianceMonth, type VarianceMonthRow, type VarianceReadQuery } from './variance.js'

/**
 * `client_roster_declaration` (BR-24, FR-ROS-8; spec §1.4, §2.7; migration 0200) — the
 * client's own plan, imported, listed and mapped, plus the variance
 * (`variance.ts` owns the walk over `pattern_assignment`/`pattern_day` the variance also
 * needs; kept apart for the reason that file's own header gives).
 *
 * THE PREVIEW-BEFORE-BULK LAW (CONVENTIONS §4). `import()` always parses and returns the
 * diff; only `confirm=true` writes. The dedup key is `client_roster_declaration_one_per_code`
 * — `(commercial_contract_id, department_id, period, declared_shift_code)` — never the
 * `import_batch_ref`, so an operator can re-upload the SAME file after fixing a mapping
 * and the importer answers `unchanged` rather than doubling the rows (R-9's flow).
 *
 * MAPPING IS A POLICY, NEVER AN INFERENCE (س62). A new declaration row always starts
 * `mapped_pattern_id = NULL`; only `setMapping()` (a human, through `PUT …/mapping`) ever
 * sets it, and re-importing the same code never moves a mapping already made.
 */

type Queryable = Pick<Tx, 'query'>

type DeclarationDbRow = {
  id: string
  legal_entity_id: string
  commercial_contract_id: string
  department_id: string
  period: string
  declared_shift_code: string
  duty_string: string | null
  declared_headcount: number
  mapped_pattern_id: string | null
  import_batch_ref: string | null
  imported_at: string
  imported_by: string | null
  mapped_pattern_name_ar: string | null
  imported_by_display_name: string | null
}

const DECLARATION_COLUMNS = `
  id, legal_entity_id, commercial_contract_id, department_id, period, declared_shift_code,
  duty_string, declared_headcount, mapped_pattern_id, import_batch_ref,
  imported_at::text AS imported_at, imported_by,
  (SELECT rp.name_ar FROM roster_pattern rp WHERE rp.id = mapped_pattern_id) AS mapped_pattern_name_ar,
  (SELECT ua.display_name FROM user_account ua WHERE ua.id = imported_by) AS imported_by_display_name
`

async function readDeclarationDbRow(
  queryable: Queryable,
  id: string,
): Promise<DeclarationDbRow | undefined> {
  const { rows } = await queryable.query<DeclarationDbRow>(
    `SELECT ${DECLARATION_COLUMNS} FROM client_roster_declaration WHERE id = $1`,
    [id],
  )
  return rows[0]
}

async function findExistingDeclaration(
  queryable: Queryable,
  args: { commercialContractId: string; departmentId: string; period: string; code: string },
): Promise<DeclarationDbRow | undefined> {
  const { rows } = await queryable.query<DeclarationDbRow>(
    `SELECT ${DECLARATION_COLUMNS}
       FROM client_roster_declaration
      WHERE commercial_contract_id = $1 AND department_id = $2 AND period = $3
        AND declared_shift_code = $4`,
    [args.commercialContractId, args.departmentId, args.period, args.code],
  )
  return rows[0]
}

/** `roster_pattern.code` for every mapped pattern id in one round trip. */
async function patternCodeMap(
  queryable: Queryable,
  ids: readonly (string | null)[],
): Promise<Map<string, { code: string; name_ar: string }>> {
  const distinct = [...new Set(ids.filter((id): id is string => id !== null))]
  if (distinct.length === 0) return new Map()
  const { rows } = await queryable.query<{ id: string; code: string; name_ar: string }>(
    'SELECT id, code, name_ar FROM roster_pattern WHERE id = ANY($1)',
    [distinct],
  )
  return new Map(rows.map((row) => [row.id, { code: row.code, name_ar: row.name_ar }]))
}

function toDeclarationRow(
  row: DeclarationDbRow,
  pattern: { code: string; name_ar: string } | null,
): DeclarationRow {
  return {
    ...row,
    mapped_pattern_code: pattern?.code ?? null,
    mapped_pattern_name_ar: pattern?.name_ar ?? null,
    import_batch_label: row.import_batch_ref ? `دفعة استيراد ${row.import_batch_ref}` : null,
  }
}

class DeclarationRepository extends Repository<DeclarationDbRow> {
  protected readonly table = 'client_roster_declaration'

  /** The only write path onto `mapped_pattern_id` — never the import (spec §2.7, س62). */
  async setMapping(
    id: string,
    mappedPatternId: string | null,
    ctx: WriteContext,
    before: DeclarationDbRow,
  ): Promise<DeclarationDbRow> {
    return this.writeAudited({ ...ctx, action: 'update', before }, async (tx) => {
      const { rows } = await tx.query<DeclarationDbRow>(
        `UPDATE client_roster_declaration SET mapped_pattern_id = $2
          WHERE id = $1
        RETURNING ${DECLARATION_COLUMNS}`,
        [id, mappedPatternId],
      )
      return onlyRow(rows, 'client_roster_declaration', id)
    })
  }
}

/**
 * PD-503: a declared code maps onto a pattern its department may use — one of the
 * declaration department's own site, scoped to that department or site-wide. R-9's picker
 * offers only those (`patternFitsDepartment`); this is the same rule for any other caller.
 */
async function assertPatternFitsDeclaration(patternId: string, departmentId: string): Promise<void> {
  const { rows } = await appPool().query<{ scope_department_id: string | null; same_site: boolean }>(
    `SELECT rp.scope_department_id, rp.scope_site_id = d.site_id AS same_site
       FROM roster_pattern rp, department d
      WHERE rp.id = $1 AND d.id = $2`,
    [patternId, departmentId],
  )
  const pattern = rows[0]
  if (!pattern) return // an unknown id is the foreign key's to refuse
  if (pattern.same_site && patternFitsDepartment(pattern, departmentId)) return
  const messageEn = `pattern ${patternId} is not a pattern of department ${departmentId} or of its whole site`
  throw new DomainError({
    code: DOMAIN_ERROR_CODES.ValidationFailed,
    status: 422,
    messageAr: 'النمط المختار ليس لقسم هذا الإعلان ولا لكل أقسام موقعه',
    messageEn: `request body failed validation: mapped_pattern_id: ${messageEn}`,
    details: {
      fields: [{
        path: 'mapped_pattern_id',
        code: 'pattern_scope_mismatch',
        message_en: messageEn,
        message_ar: 'النمط ليس لقسم الإعلان ولا لكل أقسام موقعه',
      }],
    },
  })
}

/** One input row's shape, named once rather than re-derived at every call site below. */
type DeclarationInputRow = ImportDeclarationInput['rows'][number]

type RowChange = 'added' | 'changed' | 'unchanged'

/** True when nothing an operator typed actually moved — `raw_source` is evidence, not the fact. */
function unchangedAgainst(existing: DeclarationDbRow, row: DeclarationInputRow): boolean {
  return existing.duty_string === row.duty_string && existing.declared_headcount === row.declared_headcount
}

export class PgDeclarationService implements DeclarationService {
  private readonly repo = new DeclarationRepository()

  /**
   * PARSES AND RETURNS THE DIFF BEFORE ANYTHING IS WRITTEN — `confirm=true` is the only
   * call that writes (CONVENTIONS §4, PD-77 binds to `importDeclarationSchema` over
   * spec §4's prose). Every row's `mapped_pattern_id` comes from whatever declaration
   * already stands for that (contract, department, period, code); the import itself never
   * sets one, and an unmapped code is REPORTED, never guessed (spec §2.7).
   */
  async import(
    input: ImportDeclarationInput,
    confirm: boolean,
    ctx: WriteContext,
  ): Promise<DeclarationImportPreview> {
    return inTransaction(async (tx) => {
      const changes: RowChange[] = []
      const existingByRow: Array<DeclarationDbRow | undefined> = []

      for (const row of input.rows) {
        const existing = await findExistingDeclaration(tx, {
          commercialContractId: input.commercial_contract_id,
          departmentId: input.department_id,
          period: input.period,
          code: row.declared_shift_code,
        })
        existingByRow.push(existing)
        if (!existing) changes.push('added')
        else changes.push(unchangedAgainst(existing, row) ? 'unchanged' : 'changed')
      }

      const patternIds = existingByRow.map((existing) => existing?.mapped_pattern_id ?? null)
      const codes = await patternCodeMap(tx, patternIds)

      const previewRows = input.rows.map((row, index) => {
        const existing = existingByRow[index]
        const mappedPatternId = existing?.mapped_pattern_id ?? null
        return {
          declared_shift_code: row.declared_shift_code,
          duty_string: row.duty_string,
          declared_headcount: row.declared_headcount,
          mapped_pattern_id: mappedPatternId,
          mapped_pattern_code: mappedPatternId ? (codes.get(mappedPatternId)?.code ?? null) : null,
          mapped_pattern_name_ar: mappedPatternId ? (codes.get(mappedPatternId)?.name_ar ?? null) : null,
          change: changes[index] ?? 'added',
        }
      })

      let wroteAnything = false
      if (confirm) {
        for (const [index, row] of input.rows.entries()) {
          const change = changes[index]
          const existing = existingByRow[index]
          if (change === 'added') {
            await tx.query(
              `INSERT INTO client_roster_declaration
                 (id, commercial_contract_id, department_id, period, declared_shift_code,
                  duty_string, declared_headcount, raw_source, import_batch_ref, imported_by)
               VALUES ($1, $2, $3, $4, $5, $6, $7, $8::jsonb, $9, $10)`,
              [
                ulid(),
                input.commercial_contract_id,
                input.department_id,
                input.period,
                row.declared_shift_code,
                row.duty_string,
                row.declared_headcount,
                JSON.stringify(row.raw_source),
                input.import_batch_ref,
                ctx.actorId,
              ],
            )
            wroteAnything = true
          } else if (change === 'changed' && existing) {
            await tx.query(
              `UPDATE client_roster_declaration
                  SET duty_string = $2, declared_headcount = $3, raw_source = $4::jsonb,
                      import_batch_ref = $5, imported_at = now(), imported_by = $6
                WHERE id = $1`,
              [
                existing.id,
                row.duty_string,
                row.declared_headcount,
                JSON.stringify(row.raw_source),
                input.import_batch_ref,
                ctx.actorId,
              ],
            )
            wroteAnything = true
          }
        }

        // ONE event for the batch, not one per row (the same choice
        // `mobilization.service.ts`'s commit makes, for the same reason): up to 2,000 rows
        // saying «import» would bury the per-row detail the preview already carries.
        if (wroteAnything) {
          const { rows: subjectEntities } = await tx.query<{ legal_entity_id: string }>(
            `SELECT DISTINCT legal_entity_id FROM client_roster_declaration
              WHERE commercial_contract_id = $1 AND department_id IS NOT DISTINCT FROM $2
                AND period = $3`,
            [input.commercial_contract_id, input.department_id, input.period],
          )
          if (subjectEntities.length !== 1) throw new Error('declaration batch has no single legal entity')
          await createAuditWriter().write({
            actorId: ctx.actorId,
            legalEntityId: subjectEntities[0]!.legal_entity_id,
            actorRole: ctx.actorRole,
            realm: ctx.realm,
            entityType: 'client_roster_declaration',
            entityId: null,
            action: 'import',
            before: null,
            after: {
              commercial_contract_id: input.commercial_contract_id,
              department_id: input.department_id,
              period: input.period,
              import_batch_ref: input.import_batch_ref,
              rows: previewRows.map((row) => ({
                declared_shift_code: row.declared_shift_code,
                change: row.change,
              })),
            },
            reason: ctx.reason ?? null,
            reasonCodeId: null,
            ip: ctx.ip ?? null,
            station: ctx.station ?? null,
            requestId: ctx.requestId,
          })
        }
      }

      return {
        commercial_contract_id: input.commercial_contract_id,
        department_id: input.department_id,
        period: input.period,
        unmapped_codes: previewRows
          .filter((row) => row.mapped_pattern_id === null)
          .map((row) => ({
            declared_shift_code: row.declared_shift_code,
            duty_string: row.duty_string,
            declared_headcount: row.declared_headcount,
          })),
        rows: previewRows,
        declared_headcount_total: input.rows.reduce((sum, row) => sum + row.declared_headcount, 0),
        written: confirm,
      }
    })
  }

  async list(
    ctx: ScopeContext,
    query: ListDeclarationsQuery,
  ): Promise<ListResult<DeclarationRow>> {
    const conditions: string[] = []
    const values: unknown[] = []
    if (query['department'] !== undefined) {
      values.push(query['department'])
      conditions.push(`cd.department_id = $${values.length}`)
    }
    if (query['period'] !== undefined) {
      values.push(query['period'])
      conditions.push(`cd.period = $${values.length}`)
    }
    if (query['contract'] !== undefined) {
      values.push(query['contract'])
      conditions.push(`cd.commercial_contract_id = $${values.length}`)
    }

    const base = {
      text: `SELECT cd.id, cd.legal_entity_id, cd.commercial_contract_id, cd.department_id,
                    cd.period, cd.declared_shift_code, cd.duty_string, cd.declared_headcount,
                    cd.mapped_pattern_id, rp.code AS mapped_pattern_code,
                    rp.name_ar AS mapped_pattern_name_ar, cd.import_batch_ref,
                    cd.imported_at::text AS imported_at, cd.imported_by,
                    imported_user.display_name AS imported_by_display_name
               FROM client_roster_declaration cd
               LEFT JOIN roster_pattern rp ON rp.id = cd.mapped_pattern_id
               LEFT JOIN user_account imported_user ON imported_user.id = cd.imported_by
              ${conditions.length > 0 ? `WHERE ${conditions.join(' AND ')}` : ''}`,
      values,
    }
    const scopedQuery = scoped(base, ctx, DECLARATION_SCOPE_COLUMNS)
    type ListedRow = DeclarationDbRow & {
      mapped_pattern_code: string | null
      mapped_pattern_name_ar: string | null
      imported_by_display_name: string | null
    }
    return await pagedList<DeclarationRow>(appPool(), {
      select: 'declarations.*',
      from: `(${scopedQuery.text}) AS declarations`,
      values: scopedQuery.values,
      orderBy: ['declared_shift_code ASC', 'id'],
      mapRow: (raw) => {
        const row = raw as unknown as ListedRow
        return {
          id: row.id,
          legal_entity_id: row.legal_entity_id,
          commercial_contract_id: row.commercial_contract_id,
          department_id: row.department_id,
          period: row.period,
          declared_shift_code: row.declared_shift_code,
          duty_string: row.duty_string,
          declared_headcount: row.declared_headcount,
          mapped_pattern_id: row.mapped_pattern_id,
          mapped_pattern_code: row.mapped_pattern_code,
          mapped_pattern_name_ar: row.mapped_pattern_name_ar,
          import_batch_ref: row.import_batch_ref,
          import_batch_label: row.import_batch_ref ? `دفعة استيراد ${row.import_batch_ref}` : null,
          imported_at: row.imported_at,
          imported_by: row.imported_by,
          imported_by_display_name: row.imported_by_display_name,
        }
      },
      page: pageOf(query),
    })
  }

  async setMapping(
    id: string,
    mappedPatternId: string | null,
    ctx: WriteContext,
  ): Promise<DeclarationRow> {
    const before = await readDeclarationDbRow(appPool(), id)
    if (!before) throw new Error(`client_roster_declaration ${id} does not exist`)
    if (mappedPatternId !== null) await assertPatternFitsDeclaration(mappedPatternId, before.department_id)

    const after = await inTransaction(() => this.repo.setMapping(id, mappedPatternId, ctx, before))
    const codes = await patternCodeMap(appPool(), [after.mapped_pattern_id])
    return toDeclarationRow(after, after.mapped_pattern_id ? (codes.get(after.mapped_pattern_id) ?? null) : null)
  }

  async variance(ctx: ScopeContext, query: VarianceQuery): Promise<ListResult<VarianceRow>> {
    return readVariance(ctx, query)
  }

  async varianceMonth(
    ctx: ScopeContext,
    query: VarianceReadQuery,
    departmentIds?: readonly string[],
  ): Promise<VarianceMonthRow[]> {
    return readVarianceMonth(ctx, query, departmentIds)
  }
}
