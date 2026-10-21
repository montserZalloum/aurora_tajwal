import type { AttendanceType, PersonListRow } from '@tajwal/contracts'
import { appPool } from '../../platform/db/pool.js'
import { scoped, type ScopeContext } from '../iam/index.js'
import type { ListResult, PersonListQuery } from './index.js'
import {
  contractScopeClause,
  personInScopeClause,
  personScopeColumns,
} from './person.repository.js'

/**
 * `GET /persons` — E-1's one search box (F3), case A5's own file.
 *
 * INV-8, made literal: `q` never JOINS on a name. It matches `master_job_number` by
 * PREFIX, `national_id` EXACTLY and `name_ar`/`name_en` by CONTAINS — three clauses
 * OR'ed together in the WHERE of a query whose only JOINs are on ids
 * (`employment_contract.person_id`, `tag_membership.subject_ref`). سامي العموش is two
 * men sharing one name string and nothing else; a name-keyed JOIN made one of them
 * invisible to a total. This file's whole purpose is to make that shape impossible to
 * write here again — `invariants/inv-08.spec.ts` scans this directory's SQL text for
 * exactly the pattern this comment is warning against.
 *
 * Kept apart from `person.service.ts` so the one query this case is about is the one
 * a reviewer can read in one file, start to finish.
 */

type PersonListDbRow = {
  id: string
  master_job_number: string | null
  name_ar: string
  status: PersonListRow['status']
  merged_into_person_id: string | null
  sites: string[]
  attendance_types: AttendanceType[]
  tags: string[]
  total_row_count?: number
  __paged_list_row_present?: boolean
}

function parseScopeRow(
  raw: PersonListQuery['scope'],
  ctx: ScopeContext,
  contractWindow?: { from: number; to: number },
): { column: string; existsClause: (paramIndex: number, asOfIndex: number) => string } | undefined {
  if (!raw) return undefined
  // A narrowing INSIDE the caller's granted scopes, never a widening of them: a name
  // the caller was not granted returns no rows rather than somebody else's (spec §4's
  // own words for `?scope=`).
  const granted = ctx.scopes.some((s) => s.kind === raw.kind && s.ref === raw.ref)
  if (!granted) return { column: 'FALSE', existsClause: () => 'FALSE' }

  if (raw.kind === 'legal_entity') {
    return { column: 'legal_entity', existsClause: (i) => `p.legal_entity_id = $${i}` }
  }
  if (raw.kind === 'client') {
    return {
      column: 'client',
      existsClause: (i, asOf) =>
        `EXISTS (SELECT 1 FROM employment_contract ecs JOIN site ss ON ss.id = ecs.site_id
                  WHERE ecs.person_id = p.id AND ss.client_id = $${i}
                    AND ${contractDatePredicate('ecs', asOf, contractWindow)})`,
    }
  }
  const column = { site: 'site_id', department: 'department_id', work_package: 'work_package_id' }[raw.kind]
  return {
    column: raw.kind,
    existsClause: (i, asOf) =>
      `EXISTS (SELECT 1 FROM employment_contract ecs
                WHERE ecs.person_id = p.id AND ecs.${column} = $${i}
                  AND ${contractDatePredicate('ecs', asOf, contractWindow)})`,
  }
}

function contractDatePredicate(
  alias: string,
  asOfIndex: number,
  contractWindow?: { from: number; to: number },
): string {
  if (!contractWindow) {
    return `${alias}.effective_from <= $${asOfIndex}::date
      AND (${alias}.effective_to IS NULL OR $${asOfIndex}::date < ${alias}.effective_to)`
  }
  return `${alias}.effective_from <= $${contractWindow.to}::date
      AND (${alias}.effective_to IS NULL OR ${alias}.effective_to > $${contractWindow.from}::date)`
}

/** A date-aware copy of the person grant predicate, local to GET /persons. The shared
 *  `personInScopeClause()` remains the default for every caller that does not pass a window. */
function personInContractWindowScopeClause(
  ctx: ScopeContext,
  values: unknown[],
  contractWindow: { from: number; to: number },
): string | undefined {
  const columns: ReadonlyArray<readonly [
    'client' | 'site' | 'department' | 'work_package',
    string,
  ]> = [
    ['client', 'scope_site.client_id'],
    ['site', 'scope_ec.site_id'],
    ['department', 'scope_ec.department_id'],
    ['work_package', 'scope_ec.work_package_id'],
  ]
  const granted = columns.filter(([kind]) => ctx.scopes.some((scope) => scope.kind === kind))
  if (granted.length === 0) return undefined

  const scopeClauses = granted.map(([kind, column]) => {
    const before = values.length
    const scopedContract = scoped(
      {
        text: `SELECT 1
                 FROM employment_contract scope_ec
                 JOIN site scope_site ON scope_site.id = scope_ec.site_id
                WHERE scope_ec.id = visible_ec.id`,
        values: values.slice(),
      },
      ctx,
      { [kind]: column },
    )
    values.push(...scopedContract.values.slice(before))
    return `EXISTS (${scopedContract.text})`
  })

  return `EXISTS (SELECT 1
                    FROM employment_contract visible_ec
                   WHERE visible_ec.person_id = p.id
                     AND ${contractDatePredicate('visible_ec', 1, contractWindow)}
                     AND (${scopeClauses.join(' OR ')}))`
}

export async function searchPersons(
  query: PersonListQuery,
  ctx: ScopeContext,
): Promise<ListResult<PersonListRow>> {
  const values: unknown[] = [ctx.asOf]
  const asOfIdx = 1
  const contractWindow = query.contract_window_from !== undefined && query.contract_window_to !== undefined
    ? (() => {
      values.push(query.contract_window_from, query.contract_window_to)
      return { from: values.length - 1, to: values.length }
    })()
    : undefined
  const conditions: string[] = []

  // §2.7, twice over. `andFilterScope()` narrows the ?site / ?attendance_type / ?tag
  // probes to contracts the caller may see, so a rep cannot use a filter as an oracle
  // about where else his client's man works; `andRowScope` narrows the row's OWN
  // aggregates, so `sites[]`, `attendance_types[]` and `tags[]` never name a posting
  // outside the caller's scope. Both are empty — and every use below a no-op — for a
  // legal-entity-scoped staff account, which is every staff account in phase 1.
  //
  // The filter half is built ON FIRST USE and memoised, and that is not a micro
  // optimisation: `contractScopeClause` appends the scope refs to `values`, and a
  // parameter that ends up in no clause makes Postgres refuse the whole statement with
  // «could not determine data type of parameter $n». Memoised rather than rebuilt so
  // the three filters share one set of refs.
  let filterScope: string | undefined | null = null
  const andFilterScope = (): string => {
    if (filterScope === null) filterScope = contractScopeClause(ctx, values, 'ecs') ?? undefined
    return filterScope === undefined ? '' : ` AND ${filterScope}`
  }
  // The LEFT JOIN is always in the query, so this one is always used.
  const rowScope = contractScopeClause(ctx, values, 'ec')
  const andRowScope = rowScope ? ` AND ${rowScope}` : ''
  const contractDate = (alias: string) => contractDatePredicate(alias, asOfIdx, contractWindow)

  // FR-EMP-8: a person field onboarding created and HR has not approved is not a
  // member of the workforce E-1 lists by default.
  if (!query.include_drafts) conditions.push("p.status <> 'draft'")

  if (query.status) {
    values.push(query.status)
    conditions.push(`p.status = $${values.length}`)
  }

  if (query.q) {
    values.push(query.q)
    const i = values.length
    // PREFIX on the job number, EXACT on the national id, CONTAINS on the name — three
    // clauses, none of them a JOIN, all of them over rows already selected from `person`.
    conditions.push(
      `(p.master_job_number LIKE $${i} || '%' OR p.national_id = $${i} OR ` +
        `p.name_ar ILIKE '%' || $${i} || '%' OR p.name_en ILIKE '%' || $${i} || '%')`,
    )
  }

  if (query.site) {
    values.push(query.site)
    const i = values.length
    conditions.push(
      `EXISTS (SELECT 1 FROM employment_contract ecs
                WHERE ecs.person_id = p.id AND ecs.site_id = $${i}
                  AND ${contractDate('ecs')}${andFilterScope()})`,
    )
  }

  if (query.department) {
    values.push(query.department)
    const i = values.length
    conditions.push(
      `EXISTS (SELECT 1 FROM employment_contract ecs
                WHERE ecs.person_id = p.id AND ecs.department_id = $${i}
                  AND ${contractDate('ecs')}${andFilterScope()})`,
    )
  }

  if (query.attendance_type) {
    values.push(query.attendance_type)
    const i = values.length
    conditions.push(
      `EXISTS (SELECT 1 FROM employment_contract ecs
                WHERE ecs.person_id = p.id AND ecs.attendance_type = $${i}
                  AND ${contractDate('ecs')}${andFilterScope()})`,
    )
  }

  if (query.tag) {
    values.push(query.tag)
    const i = values.length
    conditions.push(
      `EXISTS (SELECT 1 FROM tag_membership tms
                JOIN employment_contract ecs ON ecs.id = tms.subject_ref
                WHERE tms.subject_kind = 'contract' AND ecs.person_id = p.id
                  AND tms.tag_id = $${i}
                  AND tms.valid_from <= $${asOfIdx}::date
                  AND (tms.valid_to IS NULL OR $${asOfIdx}::date < tms.valid_to)${andFilterScope()})`,
    )
  }

  const scopeNarrowing = parseScopeRow(query.scope, ctx, contractWindow)
  if (scopeNarrowing) {
    if (scopeNarrowing.column === 'FALSE') {
      conditions.push('FALSE')
    } else {
      values.push(query.scope?.ref)
      conditions.push(scopeNarrowing.existsClause(values.length, asOfIdx))
    }
  }

  // §2.7's own sentence: a `data_scope` row of kind client/site/department/work_package
  // is a predicate over `employment_contract`, and the person is visible when ANY of his
  // contracts that has started by today — live or since ended (PD-776) — is in scope; with
  // a window, ANY contract overlapping it. An ex-employee stays findable for the months
  // he worked; whether he may take a NEW roster, sheet or advance is the action's own
  // check against a contract valid on its date, never this list's. The
  // predicate sits in the WHERE and not in a join, so the aggregate CTE below counts
  // exactly the people this caller may see — INV-9's «the whole set» is the whole SCOPED
  // set, and a rep must never learn the estate's headcount from a number
  // at the bottom of his own list.
  const personInScope = contractWindow
    ? personInContractWindowScopeClause(ctx, values, contractWindow)
    : personInScopeClause(ctx, values, asOfIdx, 'historical')
  if (personInScope) conditions.push(personInScope)

  // PD-310 / P3-FIX-10: `scoped()` decides WHERE vs AND with a /\bwhere\b/i test over
  // the whole text, and the aggregate `FILTER (WHERE ...)` tokens above satisfy it even
  // when there is no real top-level WHERE (e.g. `?include_drafts=true` with no other
  // filters) — the tenancy predicate then lands on the final LEFT JOIN's ON clause and
  // the person rows leak across legal entities. `WHERE TRUE` guarantees a genuine
  // top-level WHERE without changing any filtered behavior.
  const where = `WHERE TRUE${conditions.length > 0 ? ` AND ${conditions.join(' AND ')}` : ''}`

  const baseText = `
    SELECT p.id, p.master_job_number, p.name_ar, p.status, p.merged_into_person_id,
           COALESCE(array_agg(DISTINCT ec.site_id) FILTER (WHERE ec.id IS NOT NULL), ARRAY[]::text[]) AS sites,
           COALESCE(array_agg(DISTINCT ec.attendance_type) FILTER (WHERE ec.id IS NOT NULL), ARRAY[]::text[]) AS attendance_types,
           COALESCE(array_agg(DISTINCT t.id) FILTER (WHERE t.id IS NOT NULL), ARRAY[]::text[]) AS tags
      FROM person p
      LEFT JOIN employment_contract ec
        ON ec.person_id = p.id
       AND ${contractDate('ec')}${andRowScope}
      LEFT JOIN tag_membership tm
        ON tm.subject_kind = 'contract' AND tm.subject_ref = ec.id
       AND tm.valid_from <= $${asOfIdx}::date
       AND (tm.valid_to IS NULL OR $${asOfIdx}::date < tm.valid_to)
      LEFT JOIN tag t ON t.id = tm.tag_id
      ${where}`

  // The mandatory floor: a query built without a ScopeContext throws here by design
  // (kernel/iam/index.ts). `?scope=` above only ever NARROWS inside what this already
  // grants.
  const scopedQuery = scoped({ text: baseText, values }, ctx, personScopeColumns(ctx))

  const limitIdx = scopedQuery.values.length + 1
  const offsetIdx = scopedQuery.values.length + 2
  const filteredText = `${scopedQuery.text}
      GROUP BY p.id, p.master_job_number, p.name_ar, p.status, p.merged_into_person_id`
  const finalText = `
    WITH filtered AS MATERIALIZED (
      ${filteredText}
    ),
    aggregate AS (
      SELECT count(*)::int AS total_row_count
      FROM filtered
    ),
    page AS (
      SELECT filtered.*, TRUE AS __paged_list_row_present
      FROM filtered
      ORDER BY master_job_number NULLS LAST, id
      LIMIT $${limitIdx} OFFSET $${offsetIdx}
    )
    SELECT page.*, aggregate.total_row_count
      FROM aggregate
      LEFT JOIN page ON true
     ORDER BY page.master_job_number NULLS LAST, page.id`
  const finalValues = [...scopedQuery.values, query.limit, query.offset]

  const { rows } = await appPool().query<PersonListDbRow>(finalText, finalValues)

  const listRows: PersonListRow[] = rows.filter((row) => row.__paged_list_row_present === true).map((row) => ({
    id: row.id,
    master_job_number: row.master_job_number,
    name_ar: row.name_ar,
    status: row.status,
    sites: row.sites,
    attendance_types: row.attendance_types,
    tags: row.tags,
    merged: row.merged_into_person_id !== null,
  }))
  const totalRowCount = Number(rows[0]?.total_row_count ?? 0)

  // PD-620: person lists return projected rows without recording who viewed them.
  return { rows: listRows, total_row_count: totalRowCount }
}
