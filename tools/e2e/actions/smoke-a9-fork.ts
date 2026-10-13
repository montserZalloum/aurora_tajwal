import assert from 'node:assert/strict'
import { writeFileSync } from 'node:fs'
import path from 'node:path'
import { a9 } from './index.js'
import { closeContext, createContext, launchBrowser } from '../browser.js'
import { loadConfig } from '../config.js'
import { HarnessError } from '../errors.js'
import { loginAs } from '../auth.js'
import { readonlyQuery } from '../sql.js'

function returnedId(value: unknown, excludedId?: string): string | undefined {
  if (!value || typeof value !== 'object') return undefined
  if (Array.isArray(value)) {
    for (const item of value) {
      const id = returnedId(item, excludedId)
      if (id) return id
    }
    return undefined
  }
  const row = value as Record<string, unknown>
  if (typeof row.id === 'string' && /^[0-9A-HJKMNP-TV-Z]{26}$/.test(row.id) && row.id !== excludedId) return row.id
  for (const child of Object.values(row)) {
    const id = returnedId(child, excludedId)
    if (id) return id
  }
  return undefined
}

const config = loadConfig()
if (!config.expectedDb?.startsWith('tajwal_qa_')) {
  throw new HarnessError('CONFIGURATION', 'A-9 fork action smoke requires a guarded tajwal_qa_* database.')
}
const apiHealth = await fetch(`${config.apiUrl}/api/health`)
const appHealth = await fetch(`${config.appUrl}/api/health`)
if (!apiHealth.ok || !appHealth.ok || appHealth.headers.get('x-qa-upstream-port') !== String(config.apiPort)) {
  throw new HarnessError('CONFIGURATION', 'A-9 fork action smoke requires the configured guarded app and API to be healthy.')
}

const fixtureRaw = readonlyQuery(`
  SELECT json_build_object(
    'database', current_database(),
    'activeSets', COALESCE((
      SELECT json_agg(json_build_object('id',rs.id,'name',rs.name,'kind',rs.kind,'status',rs.status,
        'version',rs.version,'ruleCount',(SELECT count(*)::int FROM rule r WHERE r.rule_set_id=rs.id AND r.archived_at IS NULL)))
      FROM rule_set rs WHERE rs.kind='system' AND rs.status='active'
    ), '[]'::json)
  )::text`, { name: 'smoke-a9-fork-active-source', config }).result.trim()
if (!fixtureRaw) throw new HarnessError('CONFIGURATION', 'A-9 fork smoke could not read the active rule-set fixture.')
const fixture = JSON.parse(fixtureRaw) as { database: string; activeSets: Array<{ id: string; name: string; kind: string; status: string; version: number; ruleCount: number }> }
if (fixture.database !== config.expectedDb || fixture.activeSets.length !== 1 || fixture.activeSets[0]?.kind !== 'system') {
  throw new HarnessError('CONFIGURATION', `A-9 fork smoke requires one active system rule set: ${fixtureRaw}`)
}
const source = fixture.activeSets[0]!

const browser = await launchBrowser(config)
const context = await createContext(browser, { config, userId: 'U-104' })
try {
  const page = await loginAs(context, 'U-104', config)
  const visibleSets = await a9.readRuleSets(page, {}, { config, evidence: 'shot', evidenceKey: 'smoke-a9-fork-active-set-list' })
  if (!visibleSets.some((row) => Object.values(row).some((value) => value.includes(source.name)))) {
    throw new HarnessError('SELECTOR_NOT_FOUND', 'A-9 did not display the active system rule set selected by the guarded fixture read.')
  }

  const resumedDraftId = process.env.TAJWAL_E2E_A9_FORK_DRAFT_ID
  const forked = resumedDraftId
    ? undefined
    : await a9.forkRuleSet(page, { ruleSet: source.id }, { config, evidence: 'shot', evidenceKey: 'smoke-a9-fork-created-draft' })
  if (forked && (forked.status < 200 || forked.status >= 300)) throw new Error(`A-9 fork returned HTTP ${forked.status}.`)
  const draftId = resumedDraftId ?? returnedId(forked?.json, source.id)
  if (!draftId || draftId === source.id) throw new Error(`A-9 fork did not return a distinct created draft id: ${JSON.stringify(forked?.json)}`)

  const escapedSource = source.id.replaceAll("'", "''")
  const escapedDraft = draftId.replaceAll("'", "''")
  const readbackRaw = readonlyQuery(`
    SELECT json_build_object(
      'database', current_database(),
      'source', (SELECT json_build_object('id',rs.id,'status',rs.status,'version',rs.version,
        'ruleCount',(SELECT count(*)::int FROM rule r WHERE r.rule_set_id=rs.id AND r.archived_at IS NULL)) FROM rule_set rs WHERE rs.id='${escapedSource}'),
      'draft', (SELECT json_build_object('id',rs.id,'status',rs.status,'version',rs.version,'forkedFromId',rs.forked_from_id,'createdBy',rs.created_by,
        'creatorLogin',(SELECT ua.login FROM user_account ua WHERE ua.id=rs.created_by),
        'ruleCount',(SELECT count(*)::int FROM rule r WHERE r.rule_set_id=rs.id AND r.archived_at IS NULL)) FROM rule_set rs WHERE rs.id='${escapedDraft}'),
      'copiedRuleDifferences', (SELECT count(*)::int FROM (
        (SELECT kind,targeting,priority,scope_level,template_id,parameters,notes,sort_order FROM rule WHERE rule_set_id='${escapedSource}' AND archived_at IS NULL
         EXCEPT
         SELECT kind,targeting,priority,scope_level,template_id,parameters,notes,sort_order FROM rule WHERE rule_set_id='${escapedDraft}' AND archived_at IS NULL)
        UNION ALL
        (SELECT kind,targeting,priority,scope_level,template_id,parameters,notes,sort_order FROM rule WHERE rule_set_id='${escapedDraft}' AND archived_at IS NULL
         EXCEPT
         SELECT kind,targeting,priority,scope_level,template_id,parameters,notes,sort_order FROM rule WHERE rule_set_id='${escapedSource}' AND archived_at IS NULL)
      ) differences)
    )::text`, { name: 'smoke-a9-fork-created-draft-readback', config }).result.trim()
  if (!readbackRaw) throw new Error('A-9 fork smoke SQL readback returned no result.')
  const readback = JSON.parse(readbackRaw) as {
    database: string
    source: { id: string; status: string; version: number; ruleCount: number }
    draft: { id: string; status: string; version: number; forkedFromId: string; createdBy: string; creatorLogin: string; ruleCount: number }
    copiedRuleDifferences: number
  }
  assert.equal(readback.database, config.expectedDb)
  assert.equal(readback.source.id, source.id)
  assert.equal(readback.source.status, 'active')
  assert.equal(readback.source.ruleCount, source.ruleCount)
  assert.equal(readback.draft.id, draftId)
  assert.equal(readback.draft.status, 'draft')
  assert.equal(readback.draft.forkedFromId, source.id)
  assert.equal(readback.draft.creatorLogin, 'U-104')
  assert.equal(readback.draft.ruleCount, source.ruleCount)
  assert.equal(readback.copiedRuleDifferences, 0)

  const evidence = {
    database: config.expectedDb,
    actor: 'U-104/payroll_accountant',
    source,
    forkedDraftId: draftId,
    status: forked?.status ?? 200,
    forkActionPerformedInThisInvocation: Boolean(forked),
    readback,
    retainedFor: 'QB1 Phosphate July convention continuation; no activation in this smoke.',
  }
  const outPath = path.join(config.runDir, 'data/gx-b1-a9-fork-action-smoke.json')
  writeFileSync(outPath, `${JSON.stringify(evidence, null, 2)}\n`, { mode: 0o600 })
  process.stdout.write(`PASS a9-fork-action ${JSON.stringify(evidence)}\n`)
} finally {
  await closeContext(context)
  await browser.close()
}
