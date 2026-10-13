import assert from 'node:assert/strict'
import { closeContext, createContext, launchBrowser, loadConfig, loginAs, readonlyQuery } from '../index.js'
import { HarnessError } from '../errors.js'
import * as a10 from './a10.js'

/** Live A-10 scope/parameter roundtrip; writes only one disposable draft rule. */
export async function runA10TargetingSmoke() {
  const config = loadConfig()
  const explicitExpectedDb = process.env.TAJWAL_E2E_EXPECTED_DB?.trim() || process.env.QA_EXPECTED_DB?.trim()
  if (explicitExpectedDb !== 'tajwal_qa_gx_b2' || config.expectedDb !== explicitExpectedDb) {
    throw new HarnessError('CONFIGURATION', 'A-10 targeting smoke requires the explicit tajwal_qa_gx_b2 QA clone.')
  }
  const fixture = JSON.parse(readonlyQuery(`SELECT json_build_object(
    'ruleSetId',rs.id,
    'site',(SELECT name_ar FROM site WHERE archived_at IS NULL ORDER BY name_ar LIMIT 1),
    'template',(SELECT code || ' · v' || template_version FROM rule_template WHERE kind='rest_day_multiplier' AND retired_at IS NULL ORDER BY template_version DESC LIMIT 1))
    FROM rule_set rs WHERE rs.kind='system' AND rs.status IN ('draft','dry_run_ready') ORDER BY rs.created_at DESC LIMIT 1`,
    {config,name:'gx-b2-a10-targeting-smoke-fixture'}).result) as {ruleSetId:string;site:string;template:string}
  assert(fixture.ruleSetId && fixture.site && fixture.template, 'A-10 smoke needs a mutable draft and a live site/template.')
  const notes = `QA A10 targeting smoke ${Date.now()}`
  const read = () => JSON.parse(readonlyQuery(`SELECT COALESCE(json_agg(json_build_object('id',id,'targeting',targeting,'parameters',parameters,'archived',archived_at IS NOT NULL)),'[]'::json) FROM rule WHERE rule_set_id='${fixture.ruleSetId}' AND notes='${notes}'`,
    {config,name:'gx-b2-a10-targeting-smoke-readback'}).result) as Array<{id:string;targeting:{all:Array<{attr:string;value:string}>};parameters:{enabled:boolean;multiplier:string};archived:boolean}>
  const browser = await launchBrowser(config)
  const context = await createContext(browser,{config,userId:'U-104'})
  let page: Awaited<ReturnType<typeof loginAs>> | undefined
  let createAttempted = false
  let operationError: unknown
  try {
    page = await loginAs(context,'U-104',config)
    const draft = {kind:'rest_day_multiplier',template:fixture.template,ruleSetId:fixture.ruleSetId,priority:71,
      targeting:{conditions:[{attribute:'site',operator:'eq',value:fixture.site},{attribute:'attendance_type',operator:'eq',value:'شفتات'}]},
      parameters:{enabled:true,multiplier:'1.2500'},notes}
    createAttempted = true
    await a10.createRule(page,draft,{config})
    let rows = read()
    assert.equal(rows.length,1)
    const id = rows[0]!.id
    assert.equal(rows[0]!.targeting.all.length,2)
    assert.deepEqual(rows[0]!.targeting.all.map(c=>c.attr),['site','attendance_type'])
    assert.equal(rows[0]!.targeting.all[1]!.value,'شفتات')
    assert.equal(rows[0]!.parameters.enabled,true)
    assert.equal(Number(rows[0]!.parameters.multiplier),1.25)
    await a10.editRule(page,{...draft,ruleId:id,targeting:{conditions:[{attribute:'site',operator:'eq',value:fixture.site},{attribute:'attendance_type',operator:'eq',value:'شهري'}]},parameters:{enabled:false,multiplier:'1.5000'}},{config})
    rows = read()
    assert.equal(rows.length,1)
    assert.equal(rows[0]!.id,id)
    assert.equal(rows[0]!.targeting.all.length,2)
    assert.equal(rows[0]!.targeting.all[1]!.value,'شهري')
    assert.equal(rows[0]!.parameters.enabled,false)
    assert.equal(Number(rows[0]!.parameters.multiplier),1.5)
    await a10.archiveRule(page,{ruleSetId:fixture.ruleSetId,ruleId:id},{config})
    assert.equal(read()[0]!.archived,true)
    process.stdout.write('PASS a10-targeting: exact site/type AND scope, numeric/boolean roundtrip, stable id, archived cleanup\n')
  } catch (error) {
    operationError = error
    throw error
  } finally {
    let cleanupError: unknown
    try {
      if (createAttempted && page) {
        for (const row of read()) {
          if (row.archived) continue
          await a10.archiveRule(page,{ruleSetId:fixture.ruleSetId,ruleId:row.id},{config})
          if (!read().some((current) => current.id === row.id && current.archived)) {
            throw new Error('A-10 targeting smoke cleanup did not archive its disposable rule.')
          }
        }
      }
    } catch (error) {
      cleanupError = error
    }
    try {
      await closeContext(context)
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
    if (cleanupError && operationError) process.stderr.write('WARN a10-targeting smoke could not complete disposable-rule cleanup after a prior failure\n')
  }
}
