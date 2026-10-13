import { readFileSync } from 'node:fs'
import { writeFile } from 'node:fs/promises'
import assert from 'node:assert/strict'
import path from 'node:path'
import { a9, a10, a12 } from '/Users/montaser/projects/corex-customers/tajwal-qa-work/wt-gx-qb1/tools/e2e/actions/index.js'
import { closeContext, createContext, launchBrowser } from '/Users/montaser/projects/corex-customers/tajwal-qa-work/wt-gx-qb1/tools/e2e/browser.js'
import { loginAs } from '/Users/montaser/projects/corex-customers/tajwal-qa-work/wt-gx-qb1/tools/e2e/auth.js'
import { loadConfig } from '/Users/montaser/projects/corex-customers/tajwal-qa-work/wt-gx-qb1/tools/e2e/config.js'
import { readonlyQuery } from '/Users/montaser/projects/corex-customers/tajwal-qa-work/wt-gx-qb1/tools/e2e/sql.js'

const config = loadConfig()
if (config.expectedDb !== 'tajwal_qa_gx_b1') throw new Error('GX-B1 convention preflight requires the guarded QB1 clone.')
const runDir = config.runDir
const stage = process.env.GX_B1_CONVENTION_STAGE ?? 'read'
if (stage !== 'read' && stage !== 'apply') throw new Error('GX_B1_CONVENTION_STAGE must be read or apply.')
const sourceSetId = 'bb972d7eb886d0b68320bf2da8'
const existingDraftId = '01M4KNB6TCZRZ1RMWE8YZZY7QE'
const siteId = '01M4KNA4WYMXDANX13CJ1AN29N'

const baselineSql = `
SELECT json_build_object(
  'database', current_database(),
  'sets', COALESCE((
    SELECT json_agg(json_build_object(
      'id', rs.id, 'name', rs.name, 'kind', rs.kind, 'status', rs.status,
      'version', rs.version, 'forkedFromId', rs.forked_from_id,
      'effectiveFrom', rs.effective_from, 'effectiveTo', rs.effective_to,
      'ruleCount', (SELECT count(*)::int FROM rule r WHERE r.rule_set_id=rs.id AND r.archived_at IS NULL)
    ) ORDER BY rs.version)
    FROM rule_set rs
    WHERE rs.status='active' OR rs.id='${existingDraftId}' OR rs.forked_from_id='${sourceSetId}'
  ), '[]'::json),
  'rules', COALESCE((
    SELECT json_agg(json_build_object(
      'setId', rs.id, 'setStatus', rs.status, 'ruleId', r.id, 'kind', r.kind,
      'priority', r.priority, 'scopeLevel', r.scope_level, 'targeting', r.targeting,
      'parameters', r.parameters, 'template', rt.code, 'templateVersion', rt.template_version,
      'notes', r.notes
    ) ORDER BY rs.version, r.kind, r.priority DESC, r.sort_order)
    FROM rule r
    JOIN rule_set rs ON rs.id=r.rule_set_id
    JOIN rule_template rt ON rt.id=r.template_id
    WHERE (rs.status='active' OR rs.id='${existingDraftId}' OR rs.forked_from_id='${sourceSetId}')
      AND r.archived_at IS NULL
  ), '[]'::json),
  'payrollRuns', COALESCE((
    SELECT json_agg(json_build_object('id', id, 'status', status, 'kind', version_kind, 'periodId', accounting_period_id, 'ruleSnapshotId', rule_snapshot_id) ORDER BY started_at)
    FROM payroll_run
  ), '[]'::json),
  'attendanceApprovals', json_build_object(
    'distinctDailySheets', (SELECT count(DISTINCT daily_sheet_id)::int FROM attendance_day_approval),
    'completedDistinctDailySheets', (SELECT count(DISTINCT daily_sheet_id)::int FROM attendance_day_approval WHERE instance_state='completed'),
    'nonCompletedDistinctDailySheets', (SELECT count(DISTINCT daily_sheet_id)::int FROM attendance_day_approval WHERE instance_state<>'completed'),
    'rowsByState', COALESCE((
    SELECT json_agg(json_build_object('state', state, 'count', count) ORDER BY state)
    FROM (SELECT instance_state AS state, count(*)::int AS count FROM attendance_day_approval GROUP BY instance_state) q
    ), '[]'::json)
  )
)::text`

const dbRead = readonlyQuery(baselineSql, { name: 'gx-b1-convention-preactivation-readback', config }).result.trim()
if (!dbRead) throw new Error('Convention SQL baseline read-back was empty.')
const dbBaseline = JSON.parse(dbRead) as {
  database: string
  sets: Array<{ id: string; name: string; status: string; version: number; ruleCount: number }>
  rules: Array<{ setId: string; setStatus: string; ruleId: string; kind: string; priority: number; targeting: unknown; parameters: Record<string, unknown>; template: string }>
  payrollRuns: Array<Record<string, unknown>>
  attendanceApprovals: { distinctDailySheets: number; completedDistinctDailySheets: number; nonCompletedDistinctDailySheets: number; rowsByState: Array<{ state: string; count: number }> }
}
if (dbBaseline.database !== config.expectedDb) throw new Error('Convention baseline read the wrong database.')
const activeSets = dbBaseline.sets.filter((set) => set.status === 'active')
if (activeSets.length !== 1 || activeSets[0]?.id !== sourceSetId) {
  throw new Error(`Expected only active system rule set v1; got ${JSON.stringify(activeSets)}`)
}
const activeRules = dbBaseline.rules.filter((rule) => rule.setId === activeSets[0]!.id)
if (activeRules.length !== 29) throw new Error(`Active v1 rule count changed from the inspected 29-row baseline: ${activeRules.length}`)
const existingForks = dbBaseline.sets.filter((set) => set.forkedFromId === sourceSetId && set.id !== existingDraftId)
let forkedRuleSetId: string | undefined
if (stage === 'apply') {
  const smokePath = path.join(runDir, 'data/gx-b1-a9-fork-action-smoke.json')
  const smoke = JSON.parse(readFileSync(smokePath, 'utf8')) as { source?: { id?: string }; forkedDraftId?: string; readback?: { draft?: { status?: string; forkedFromId?: string } } }
  forkedRuleSetId = smoke.forkedDraftId
  if (!forkedRuleSetId || smoke.source?.id !== sourceSetId || smoke.readback?.draft?.status !== 'draft' || smoke.readback?.draft?.forkedFromId !== sourceSetId) {
    throw new Error('The A-9 fork action smoke does not identify the expected verified active-v1 child draft.')
  }
  if (existingForks.length !== 1 || existingForks[0]?.id !== forkedRuleSetId) {
    throw new Error(`Expected only the verified fork-smoke candidate; found ${JSON.stringify(existingForks)}.`)
  }
} else if (existingForks.length) {
  throw new Error(`A candidate fork of active v1 already exists; refusing a duplicate fork: ${JSON.stringify(existingForks)}`)
}
if (dbBaseline.attendanceApprovals.distinctDailySheets !== 31
  || dbBaseline.attendanceApprovals.completedDistinctDailySheets !== 31
  || dbBaseline.attendanceApprovals.nonCompletedDistinctDailySheets !== 0) {
  throw new Error(`The expected 31 distinct completed July approval sheets are not present: ${JSON.stringify(dbBaseline.attendanceApprovals)}`)
}

function nestedId(value: unknown): string | undefined {
  if (!value || typeof value !== 'object') return undefined
  if (Array.isArray(value)) {
    for (const item of value) {
      const id = nestedId(item)
      if (id) return id
    }
    return undefined
  }
  const object = value as Record<string, unknown>
  if (typeof object.id === 'string' && /^[0-9A-HJKMNP-TV-Z]{26}$/.test(object.id) && object.id !== sourceSetId) return object.id
  for (const child of Object.values(object)) {
    const id = nestedId(child)
    if (id) return id
  }
  return undefined
}

function canonical(value: unknown): unknown {
  if (Array.isArray(value)) return value.map(canonical)
  if (value && typeof value === 'object') {
    return Object.fromEntries(Object.entries(value as Record<string, unknown>).sort(([a], [b]) => a.localeCompare(b)).map(([key, item]) => [key, canonical(item)]))
  }
  return value
}

const browser = await launchBrowser(config)
const context = await createContext(browser, { config, userId: 'U-140' })
try {
  const page = await loginAs(context, 'U-140', config)
  const visibleSets = await a9.readRuleSets(page, {}, { config, evidence: 'shot', evidenceKey: 'QB1-A9-rule-sets-before-convention' })
  const evidence = {
    database: config.expectedDb,
    actor: 'U-140/project_manager',
    activeSet: activeSets[0],
    activeRuleCount: activeRules.length,
    activeRestRules: activeRules.filter((rule) => rule.kind === 'rest_day_multiplier'),
    activeTaxRules: activeRules.filter((rule) => rule.kind === 'income_tax'),
    draftV2: dbBaseline.sets.find((set) => set.id === existingDraftId) ?? null,
    draftV2RestAndTaxRules: dbBaseline.rules.filter((rule) => rule.setId === existingDraftId && ['rest_day_multiplier', 'income_tax'].includes(rule.kind)),
    payrollRunsBefore: dbBaseline.payrollRuns,
    attendanceApprovalSheetsBefore: dbBaseline.attendanceApprovals,
    visibleSets,
    actionsUsed: ['a9.readRuleSets'],
    mutationPerformed: false,
  }
  await writeFile(path.join(runDir, 'data/gx-b1-convention-preflight.json'), `${JSON.stringify(evidence, null, 2)}\n`, { mode: 0o600 })
  process.stdout.write(`${JSON.stringify({ ...evidence, visibleSets: visibleSets.map((row) => ({ name: Object.values(row).find((value) => String(value).includes('system rule set')) ?? null, status: Object.values(row).find((value) => ['active', 'draft'].includes(String(value))) ?? null })) })}\n`)

  if (stage === 'apply') {
  const visibleForks = await a9.readRuleSets(page, {}, { config })
  const visibleV2Drafts = visibleForks.filter((row) => row.version === 'v2' && row.status === 'مسوّدة')
  if (visibleV2Drafts.length < 2) {
    throw new Error(`A-9 does not visibly list the pre-existing and fork-smoke v2 drafts: ${JSON.stringify(visibleForks)}`)
  }

  const secondContext = await createContext(browser, { config, userId: 'U-104' })
  try {
    const payrollPage = await loginAs(secondContext, 'U-104', config)
    const restRule = activeRules.find((rule) => rule.kind === 'rest_day_multiplier')!
    const taxRule = activeRules.find((rule) => rule.kind === 'income_tax')!
    const restTemplate = `${restRule.template} · v${restRule.templateVersion}`
    const taxTemplate = `${taxRule.template} · v${taxRule.templateVersion}`
    const matrix = [
      { attendanceType: 'شهري', multiplier: '1.5000', expected: [{ attribute: 'site', operator: 'eq', value: siteId }, { attribute: 'attendance_type', operator: 'eq', value: 'شهري' }] },
      { attendanceType: 'شفتات', multiplier: '1.2500', expected: [{ attribute: 'site', operator: 'eq', value: siteId }, { attribute: 'attendance_type', operator: 'eq', value: 'شفتات' }] },
      { attendanceType: 'يوميات', multiplier: '1.0000', expected: [{ attribute: 'site', operator: 'eq', value: siteId }, { attribute: 'attendance_type', operator: 'eq', value: 'يوميات' }] },
    ]
    const createdRules: Array<{ id: string; kind: string; conditions: unknown; parameters: Record<string, unknown>; response: unknown }> = []
    for (const [index, row] of matrix.entries()) {
      const note = `CONVENTION — Phosphate July 2026 written rest matrix — ${row.attendanceType}`
      const created = await a10.createRule(payrollPage, {
        ruleSetId: forkedRuleSetId,
        kind: 'rest_day_multiplier',
        template: restTemplate,
        priority: 0,
        targeting: { conditions: [
          { attribute: 'site', operator: 'eq', value: siteId },
          { attribute: 'attendance_type', operator: 'eq', value: row.attendanceType },
        ] },
        parameters: { enabled: true, multiplier: row.multiplier },
        notes: note,
      }, { config, evidence: 'shot', evidenceKey: `QB1-A10-rest-convention-${index + 1}` })
      if (created.status < 200 || created.status >= 300) throw new Error(`A-10 rest matrix row ${row.attendanceType} returned HTTP ${created.status}.`)
      const id = nestedId(created.json)
      if (!id) throw new Error(`A-10 rest matrix response did not expose a returned rule id for ${row.attendanceType}.`)
      const readback = await a10.readRuleEditor(payrollPage, { ruleSetId: forkedRuleSetId, ruleId: id }, { config })
      assert.deepEqual(readback.targeting.conditions, row.expected, `A-10 visible targeting readback for ${row.attendanceType}`)
      createdRules.push({ id, kind: 'rest_day_multiplier', conditions: readback.targeting.conditions, parameters: { multiplier: row.multiplier }, response: created.json })
    }
    const taxCreated = await a10.createRule(payrollPage, {
      ruleSetId: forkedRuleSetId,
      kind: 'income_tax',
      template: taxTemplate,
      priority: 0,
      targeting: { conditions: [{ attribute: 'site', operator: 'eq', value: siteId }] },
      parameters: { applies: false },
      notes: 'CONVENTION — Phosphate owner ruling: ignore income tax pending confirmed source brackets.',
    }, { config, evidence: 'shot', evidenceKey: 'QB1-A10-site-tax-exempt' })
    if (taxCreated.status < 200 || taxCreated.status >= 300) throw new Error(`A-10 site income-tax rule returned HTTP ${taxCreated.status}.`)
    const taxId = nestedId(taxCreated.json)
    if (!taxId) throw new Error('A-10 site income-tax response did not expose a returned rule id.')
    const taxReadback = await a10.readRuleEditor(payrollPage, { ruleSetId: forkedRuleSetId, ruleId: taxId }, { config })
    assert.deepEqual(taxReadback.targeting.conditions, [{ attribute: 'site', operator: 'eq', value: siteId }], 'A-10 site-tax targeting readback')
    createdRules.push({ id: taxId, kind: 'income_tax', conditions: taxReadback.targeting.conditions, parameters: { applies: false }, response: taxCreated.json })

    const idsSql = createdRules.map((rule) => `'${rule.id.replaceAll("'", "''")}'`).join(',')
    const compareSql = `
    SELECT json_build_object(
      'database', current_database(),
      'sourceSet', (SELECT json_build_object('id',rs.id,'status',rs.status,'version',rs.version,'ruleCount',(SELECT count(*)::int FROM rule r WHERE r.rule_set_id=rs.id AND r.archived_at IS NULL)) FROM rule_set rs WHERE rs.id='${sourceSetId}'),
      'forkSet', (SELECT json_build_object('id',rs.id,'status',rs.status,'version',rs.version,'forkedFromId',rs.forked_from_id,'ruleCount',(SELECT count(*)::int FROM rule r WHERE r.rule_set_id=rs.id AND r.archived_at IS NULL)) FROM rule_set rs WHERE rs.id='${forkedRuleSetId}'),
      'sourceRules', (SELECT json_agg(json_build_object('kind',r.kind,'targeting',r.targeting,'priority',r.priority,'scopeLevel',r.scope_level,'templateId',r.template_id,'parameters',r.parameters,'notes',r.notes) ORDER BY r.kind,r.targeting::text,r.priority,r.sort_order) FROM rule r WHERE r.rule_set_id='${sourceSetId}' AND r.archived_at IS NULL),
      'forkBaseRules', (SELECT json_agg(json_build_object('kind',r.kind,'targeting',r.targeting,'priority',r.priority,'scopeLevel',r.scope_level,'templateId',r.template_id,'parameters',r.parameters,'notes',r.notes) ORDER BY r.kind,r.targeting::text,r.priority,r.sort_order) FROM rule r WHERE r.rule_set_id='${forkedRuleSetId}' AND r.archived_at IS NULL AND r.id NOT IN (${idsSql})),
      'newRules', (SELECT json_agg(json_build_object('id',r.id,'kind',r.kind,'targeting',r.targeting,'priority',r.priority,'scopeLevel',r.scope_level,'parameters',r.parameters,'notes',r.notes) ORDER BY r.kind,r.targeting::text) FROM rule r WHERE r.rule_set_id='${forkedRuleSetId}' AND r.id IN (${idsSql}))
    )::text`
    const compareRaw = readonlyQuery(compareSql, { name: 'gx-b1-convention-fork-and-targeted-rules-readback', config }).result.trim()
    if (!compareRaw) throw new Error('Convention fork comparison SQL returned no rows.')
    const compare = JSON.parse(compareRaw) as {
      database: string
      sourceSet: { id: string; status: string; version: number; ruleCount: number }
      forkSet: { id: string; status: string; version: number; forkedFromId: string; ruleCount: number }
      sourceRules: unknown[]
      forkBaseRules: unknown[]
      newRules: Array<{ id: string; kind: string; targeting: { all?: Array<{ attr: string; op: string; value: unknown }> }; priority: number; scopeLevel: number; parameters: Record<string, unknown> }>
    }
    if (compare.database !== config.expectedDb || compare.sourceSet.status !== 'active' || compare.sourceSet.ruleCount !== 29
      || compare.forkSet.status !== 'draft' || compare.forkSet.forkedFromId !== sourceSetId || compare.forkSet.ruleCount !== 33) {
      throw new Error(`Fork baseline metadata mismatch: ${compareRaw}`)
    }
    assert.deepEqual(canonical(compare.forkBaseRules), canonical(compare.sourceRules), 'Fork must preserve every active v1 rule before convention additions')
    if (compare.newRules.length !== 4) throw new Error(`Expected four new convention rows; got ${compare.newRules.length}.`)
    for (const row of matrix) {
      const found = compare.newRules.filter((rule) => rule.kind === 'rest_day_multiplier'
        && rule.targeting?.all?.some((condition) => condition.attr === 'attendance_type' && condition.value === row.attendanceType)
        && rule.targeting?.all?.some((condition) => condition.attr === 'site' && condition.value === siteId))
      assert.equal(found.length, 1, `One site + ${row.attendanceType} rest rule`)
      assert.equal(found[0]!.priority, 0)
      assert.equal(found[0]!.scopeLevel, 3)
      assert.equal(found[0]!.parameters.multiplier, row.multiplier)
    }
    const siteTaxRule = compare.newRules.filter((rule) => rule.kind === 'income_tax'
      && rule.targeting?.all?.some((condition) => condition.attr === 'site' && condition.value === siteId))
    assert.equal(siteTaxRule.length, 1, 'One site-scoped income-tax convention row')
    assert.equal(siteTaxRule[0]!.scopeLevel, 3)
    assert.equal(siteTaxRule[0]!.parameters.applies, false)

    const dryRun = await a9.dryRun(page, { ruleSet: `${activeSets[0]!.name} (QB1 convention fork)`, ruleSetId: forkedRuleSetId, period: '2026-07' }, { config, evidence: 'shot', evidenceKey: 'QB1-A9-July-convention-dry-run' })
    const completenessRun = await a9.runCompleteness(page, { ruleSetId: forkedRuleSetId }, { config, evidence: 'shot', evidenceKey: 'QB1-A12-convention-completeness' })
    const completeness = await a12.readCompleteness(page, { ruleSetId: forkedRuleSetId }, { config, evidence: 'shot', evidenceKey: 'QB1-A12-convention-completeness-readback' })
    const preview = await a9.previewActivation(page, { ruleSet: `${activeSets[0]!.name} (QB1 convention fork)`, ruleSetId: forkedRuleSetId, effectiveFrom: '2026-07-01' }, { config, evidence: 'shot', evidenceKey: 'QB1-A9-July-convention-activation-preview' })
    const conventionPreflight = {
      database: config.expectedDb,
      actors: { A9: 'U-140/project_manager', A10: 'U-104/payroll_owner' },
      sourceSetId,
      forkedRuleSetId,
      effectiveFrom: '2026-07-01',
      matrix: matrix.map(({ attendanceType, multiplier }) => ({ site: 'Phosphate', attendanceType, multiplier })),
      incomeTax: { site: 'Phosphate', applies: false, basis: 'owner ruling: no confirmed source brackets' },
      all29ActiveRulesPreserved: true,
      visibleV2DraftCount: visibleV2Drafts.length,
      comparison: compare,
      a9DryRun: { status: dryRun.status, json: dryRun.json },
      completenessRun: { status: completenessRun.status, json: completenessRun.json },
      completenessReadback: completeness,
      activationPreview: preview,
      activationSubmitted: false,
      actionsUsed: ['a9.readRuleSets', 'a9.forkRuleSet (isolated smoke)', 'a10.createRule', 'a10.readRuleEditor', 'a9.dryRun', 'a9.runCompleteness', 'a12.readCompleteness', 'a9.previewActivation'],
    }
    await writeFile(path.join(runDir, 'data/gx-b1-convention-preactivation.json'), `${JSON.stringify(conventionPreflight, null, 2)}\n`, { mode: 0o600 })
    process.stdout.write(`${JSON.stringify({ ...conventionPreflight, comparison: { ...compare, sourceRules: `[${compare.sourceRules.length} rows]`, forkBaseRules: `[${compare.forkBaseRules.length} rows]` }, completenessReadback: { reportLoaded: completeness.reportLoaded, rowCount: completeness.rows.length }, a9DryRun: { status: dryRun.status }, completenessRun: { status: completenessRun.status }, activationPreview: preview })}\n`)
    if (dryRun.status < 200 || dryRun.status >= 300 || completenessRun.status < 200 || completenessRun.status >= 300 || !preview.allowed) {
      throw new Error(`A-9 convention preflight is not activation-ready; no activation was submitted. See gx-b1-convention-preactivation.json.`)
    }
  } finally {
    await closeContext(secondContext)
  }

  const activated = await a9.activateRuleSet(page, {
    ruleSet: `${activeSets[0]!.name} (QB1 convention fork)`, ruleSetId: forkedRuleSetId!,
    effectiveFrom: '2026-07-01',
    reason: 'CONVENTION — Phosphate July 2026 written rest-day pay matrix by attendance type; site income tax ignored under owner ruling pending confirmed source brackets.',
  }, { config, evidence: 'full', evidenceKey: 'QB1-A9-July-convention-activation' })
  const afterSql = `
    SELECT json_build_object(
      'database', current_database(),
      'activeSet', (SELECT json_build_object('id',rs.id,'status',rs.status,'effectiveFrom',rs.effective_from,'effectiveTo',rs.effective_to,'forkedFromId',rs.forked_from_id,'ruleCount',(SELECT count(*)::int FROM rule r WHERE r.rule_set_id=rs.id AND r.archived_at IS NULL)) FROM rule_set rs WHERE rs.id='${forkedRuleSetId}'),
      'predecessor', (SELECT json_build_object('id',id,'status',status,'effectiveFrom',effective_from,'effectiveTo',effective_to,'supersededBy',superseded_by) FROM rule_set WHERE id='${sourceSetId}'),
      'payrollRuns', (SELECT count(*)::int FROM payroll_run),
      'approvalSheets', json_build_object(
        'distinctDailySheets',(SELECT count(DISTINCT daily_sheet_id)::int FROM attendance_day_approval),
        'completedDistinctDailySheets',(SELECT count(DISTINCT daily_sheet_id)::int FROM attendance_day_approval WHERE instance_state='completed'),
        'nonCompletedDistinctDailySheets',(SELECT count(DISTINCT daily_sheet_id)::int FROM attendance_day_approval WHERE instance_state<>'completed')
      )
    )::text`
  const afterRaw = readonlyQuery(afterSql, { name: 'gx-b1-convention-activation-readback', config }).result.trim()
  if (!afterRaw) throw new Error('Convention activation read-back was empty.')
  const after = JSON.parse(afterRaw) as {
    database: string
    activeSet: { id: string; status: string; effectiveFrom: string; effectiveTo: string | null; forkedFromId: string; ruleCount: number }
    predecessor: { id: string; status: string; effectiveFrom: string; effectiveTo: string; supersededBy: string }
    payrollRuns: number
    approvalSheets: { distinctDailySheets: number; completedDistinctDailySheets: number; nonCompletedDistinctDailySheets: number }
  }
  const activationEvidence = {
    database: config.expectedDb,
    actor: 'U-140/project_manager',
    status: activated.status,
    response: activated.json,
    readback: after,
    approvalsUnchanged: after.approvalSheets.distinctDailySheets === dbBaseline.attendanceApprovals.distinctDailySheets
      && after.approvalSheets.completedDistinctDailySheets === dbBaseline.attendanceApprovals.completedDistinctDailySheets
      && after.approvalSheets.nonCompletedDistinctDailySheets === dbBaseline.attendanceApprovals.nonCompletedDistinctDailySheets,
    actionsUsed: ['a9.activateRuleSet'],
  }
  await writeFile(path.join(runDir, 'data/gx-b1-convention-activation.json'), `${JSON.stringify(activationEvidence, null, 2)}\n`, { mode: 0o600 })
  process.stdout.write(`${JSON.stringify(activationEvidence)}\n`)
  if (activated.status < 200 || activated.status >= 300) throw new Error(`A-9 activation returned HTTP ${activated.status}; see captured refusal.`)
  if (after.database !== config.expectedDb || after.activeSet.id !== forkedRuleSetId || after.activeSet.status !== 'active'
    || after.activeSet.effectiveFrom !== '2026-07-01' || after.activeSet.ruleCount !== 33
    || after.predecessor.status !== 'superseded' || after.predecessor.effectiveTo !== '2026-07-01') {
    throw new Error(`The activated convention differs from its reviewed profile: ${afterRaw}`)
  }
  if (!activationEvidence.approvalsUnchanged) {
    throw new Error('A-9 activation changed the daily-sheet approval state; stop before any payroll write and alert the lane owner.')
  }
  }
} finally {
  await closeContext(context)
  await browser.close()
}
