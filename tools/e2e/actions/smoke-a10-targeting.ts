import { closeContext, createContext, launchBrowser, loadConfig, loginAs, readonlyQuery } from '../index.js'
import { HarnessError } from '../errors.js'
import { readRuleEditor, createRule, editRule, archiveRule } from './a10.js'

type RuleCondition = { attribute: string; operator: string; value: unknown }
type PersistedCondition = { attr: string; op: string; value: unknown }
type SmokeRule = {
  id: string
  targeting: { all?: PersistedCondition[] }
  parameters: { enabled?: unknown; multiplier?: unknown }
  archived: boolean
}

function requireCheck(condition: boolean, message: string): void {
  if (!condition) throw new Error(message)
}

function uiConditionsMatch(actual: unknown, expected: RuleCondition[]): boolean {
  if (!Array.isArray(actual) || actual.length !== expected.length) return false
  return actual.every((condition, index) => {
    const row = condition as Partial<RuleCondition>
    const wanted = expected[index]!
    return row.attribute === wanted.attribute && row.operator === wanted.operator && row.value === wanted.value
  })
}

function sqlConditionsMatch(actual: unknown, expected: PersistedCondition[]): boolean {
  if (!Array.isArray(actual) || actual.length !== expected.length) return false
  return actual.every((condition, index) => {
    const row = condition as Partial<PersistedCondition>
    const wanted = expected[index]!
    return row.attr === wanted.attr && row.op === wanted.op && row.value === wanted.value
  })
}

/** One guarded live smoke for compound A-10 targeting, UI/SQL readback, and template fields. */
export async function runA10TargetingSmoke() {
  const config = loadConfig()
  const explicitExpectedDb = process.env.TAJWAL_E2E_EXPECTED_DB?.trim() || process.env.QA_EXPECTED_DB?.trim()
  if (!explicitExpectedDb?.startsWith('tajwal_qa_') || config.expectedDb !== explicitExpectedDb) {
    throw new HarnessError('CONFIGURATION', 'A-10 targeting smoke requires an explicit expected tajwal_qa_* QA clone.')
  }

  const requestedRuleSetId = process.env.TAJWAL_E2E_A10_RULE_SET_ID?.trim() || undefined
  const requestedSiteId = process.env.TAJWAL_E2E_A10_SITE_ID?.trim() || undefined
  if (Boolean(requestedRuleSetId) !== Boolean(requestedSiteId)) {
    throw new HarnessError('CONFIGURATION', 'A-10 targeting smoke needs both rule-set and site fixture IDs, or neither.')
  }
  const idPattern = /^[0-9A-HJKMNP-TV-Z]{26}$/
  if ((requestedRuleSetId && !idPattern.test(requestedRuleSetId)) || (requestedSiteId && !idPattern.test(requestedSiteId))) {
    throw new HarnessError('CONFIGURATION', 'A-10 targeting smoke fixture IDs must be valid ULIDs.')
  }

  const appHealth = await fetch(`${config.appUrl}/api/health`)
  const apiHealth = await fetch(`${config.apiUrl}/api/health`)
  if (!appHealth.ok || appHealth.headers.get('x-qa-upstream-port') !== String(config.apiPort) || !apiHealth.ok) {
    throw new HarnessError('CONFIGURATION', 'A-10 targeting smoke needs the configured QA app and API to be healthy.')
  }

  const siteLookup = requestedSiteId
    ? `(SELECT id FROM site WHERE id='${requestedSiteId}' AND archived_at IS NULL)`
    : '(SELECT id FROM site WHERE archived_at IS NULL ORDER BY name_ar,id LIMIT 1)'
  const ruleSetFilter = requestedRuleSetId
    ? `rs.id='${requestedRuleSetId}'`
    : `rs.kind='system' AND rs.status='draft'`
  const fixtureRaw = readonlyQuery(`SELECT json_build_object(
    'ruleSetId',rs.id,
    'ruleSetStatus',rs.status,
    'siteId',${siteLookup},
    'template',(SELECT code || ' · v' || template_version FROM rule_template WHERE kind='rest_day_multiplier' AND retired_at IS NULL ORDER BY template_version DESC LIMIT 1))
    FROM rule_set rs WHERE ${ruleSetFilter} AND rs.status='draft' ORDER BY rs.created_at DESC LIMIT 1`,
    { config, name: 'a10-targeting-smoke-fixture' }).result.trim()
  if (!fixtureRaw) throw new HarnessError('CONFIGURATION', 'A-10 targeting smoke needs a mutable draft, active site, and rest-day template.')
  const fixture = JSON.parse(fixtureRaw) as { ruleSetId: string | null; ruleSetStatus: string | null; siteId: string | null; template: string | null }
  if (!fixture.ruleSetId || fixture.ruleSetStatus !== 'draft' || !fixture.siteId || !fixture.template) {
    throw new HarnessError('CONFIGURATION', 'A-10 targeting smoke could not resolve the requested clone fixtures.')
  }

  const note = `QB2 A10 targeting smoke ${Date.now()}`
  const read = (): SmokeRule[] => {
    const raw = readonlyQuery(`SELECT COALESCE(json_agg(json_build_object(
      'id',id,'targeting',targeting,'parameters',parameters,'archived',archived_at IS NOT NULL)),'[]'::json)
      FROM rule WHERE rule_set_id='${fixture.ruleSetId}' AND notes='${note}'`,
      { config, name: 'a10-targeting-smoke-readback' }).result.trim()
    return JSON.parse(raw) as SmokeRule[]
  }

  const browser = await launchBrowser(config)
  let context: Awaited<ReturnType<typeof createContext>> | undefined
  let page: Awaited<ReturnType<typeof loginAs>> | undefined
  let createdRuleId: string | undefined
  let createAttempted = false
  let operationError: unknown
  try {
    context = await createContext(browser, { config, userId: 'U-104' })
    page = await loginAs(context, 'U-104', config)
    requireCheck(read().length === 0, 'A-10 targeting smoke found a note collision before creation.')

    const initialConditions: RuleCondition[] = [
      { attribute: 'site', operator: 'eq', value: fixture.siteId },
      { attribute: 'attendance_type', operator: 'eq', value: 'يوميات' },
    ]
    const initialSqlConditions: PersistedCondition[] = [
      { attr: 'site', op: 'eq', value: fixture.siteId },
      { attr: 'attendance_type', op: 'eq', value: 'يوميات' },
    ]
    const draft = {
      kind: 'rest_day_multiplier',
      template: fixture.template,
      ruleSetId: fixture.ruleSetId,
      priority: 71,
      targeting: { conditions: initialConditions },
      parameters: { enabled: true, multiplier: '1.2345' },
      notes: note,
    }

    createAttempted = true
    const created = await createRule(page, draft, { config })
    requireCheck(created.status >= 200 && created.status < 300, 'A-10 targeting smoke create did not succeed.')
    let rows = read()
    requireCheck(rows.length === 1 && !rows[0]!.archived, 'A-10 targeting smoke create did not persist one active rule.')
    createdRuleId = rows[0]!.id
    const createdUi = await readRuleEditor(page, { ruleSetId: fixture.ruleSetId, ruleId: createdRuleId }, { config })
    requireCheck(uiConditionsMatch(createdUi.targeting.conditions, initialConditions), 'A-10 create UI readback did not preserve both targeting conditions in order.')
    requireCheck(sqlConditionsMatch(rows[0]!.targeting.all, initialSqlConditions), 'A-10 create SQL readback did not preserve both targeting conditions in order.')
    requireCheck(rows[0]!.parameters.enabled === true && Number(rows[0]!.parameters.multiplier) === 1.2345,
      'A-10 create SQL readback did not preserve the four-decimal enabled/multiplier template parameters.')

    const replacementConditions: RuleCondition[] = [
      { attribute: 'site', operator: 'eq', value: fixture.siteId },
      { attribute: 'attendance_type', operator: 'eq', value: 'شهري' },
    ]
    const replacementSqlConditions: PersistedCondition[] = [
      { attr: 'site', op: 'eq', value: fixture.siteId },
      { attr: 'attendance_type', op: 'eq', value: 'شهري' },
    ]
    const edited = await editRule(page, {
      ...draft,
      ruleId: createdRuleId,
      targeting: { conditions: replacementConditions },
      parameters: { enabled: false, multiplier: '1.5000' },
    }, { config })
    requireCheck(edited.status >= 200 && edited.status < 300, 'A-10 targeting smoke edit did not succeed.')
    const editedUi = await readRuleEditor(page, { ruleSetId: fixture.ruleSetId, ruleId: createdRuleId }, { config })
    requireCheck(uiConditionsMatch(editedUi.targeting.conditions, replacementConditions), 'A-10 edit UI readback did not replace the targeted attendance type.')
    rows = read()
    requireCheck(rows.length === 1 && rows[0]!.id === createdRuleId && !rows[0]!.archived,
      'A-10 targeting smoke edit changed the rule identity or active-row count.')
    requireCheck(sqlConditionsMatch(rows[0]!.targeting.all, replacementSqlConditions), 'A-10 edit SQL readback did not replace the targeting conjunction in order.')
    requireCheck(rows[0]!.parameters.enabled === false && Number(rows[0]!.parameters.multiplier) === 1.5,
      'A-10 edit SQL readback did not preserve the updated template parameters.')

    const archived = await archiveRule(page, { ruleSetId: fixture.ruleSetId, ruleId: createdRuleId }, { config })
    requireCheck(archived.status >= 200 && archived.status < 300, 'A-10 targeting smoke archive did not succeed.')
    rows = read()
    requireCheck(rows.length === 1 && rows[0]!.id === createdRuleId && rows[0]!.archived,
      'A-10 targeting smoke archive readback did not find its rule archived.')
    createdRuleId = undefined
    process.stdout.write('PASS a10-targeting: compound site/type replace, UI/SQL readback, parameter roundtrip, stable id, archived cleanup\n')
  } catch (error) {
    operationError = error
    throw error
  } finally {
    let cleanupError: unknown
    try {
      if (createAttempted && page) {
        for (const row of read()) {
          if (row.archived || (createdRuleId && row.id !== createdRuleId)) continue
          await archiveRule(page, { ruleSetId: fixture.ruleSetId, ruleId: row.id }, { config })
          if (!read().some(current => current.id === row.id && current.archived)) {
            throw new Error('A-10 targeting smoke cleanup did not archive its created rule.')
          }
        }
      }
    } catch (error) {
      cleanupError = error
    }
    try {
      if (context) await closeContext(context)
    } catch (error) {
      cleanupError ??= error
    } finally {
      try {
        await browser.close()
      } catch (error) {
        cleanupError ??= error
      }
    }
    if (cleanupError && !operationError) throw cleanupError
    if (cleanupError && operationError) process.stderr.write('WARN a10-targeting smoke cleanup failed after an earlier failure\n')
  }
}
