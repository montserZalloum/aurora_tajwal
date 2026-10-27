import assert from 'node:assert/strict'
import path from 'node:path'
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { launchBrowser, createContext, closeContext } from '../browser.js'
import { loginAs } from '../auth.js'
import { loadConfig } from '../config.js'
import { readonlyQuery } from '../sql.js'
import { HarnessError } from '../errors.js'
import { r2, r4, r7, r9, r10 } from './index.js'
const expected = JSON.parse(readFileSync(new URL('../walks/features/shifts/expected.json', import.meta.url), 'utf8')) as {
  month: string
  organisation: { client: { value: string }; site: { value: string }; department: { value: string } }
  crews: Array<{ code: string; declaration: { heads: { value: number }; duty: { value: string } } }>
  variance: Record<string, number>
}

/** Idempotent live smoke on the completed, disposable feature-walk fixture only. */
export async function runRosterFeatureActionsSmoke(): Promise<void> {
  const config = loadConfig()
  if (config.expectedDb !== 'tajwal_qa_walk_features_shifts' || config.apiPort !== 3650 || config.appPort !== 4823) {
    throw new HarnessError('CONFIGURATION', 'roster-feature smoke requires the completed features/shifts walk on 3650/4823')
  }
  const scope = { client: expected.organisation.client.value, site: expected.organisation.site.value, department: expected.organisation.department.value, month: expected.month }
  const browser = await launchBrowser(config)
  const context = await createContext(browser, { userId: 'U-140', config })
  try {
    const page = await loginAs(context, 'U-140', config)
    const projection = await r2.inspectCycleProjection(page, { cycle: 'B1', from: '2026-07-01' }, { config })
    assert.equal(projection.projection.length, 28)
    assert.match(projection.projection[0]!, /01\/07/)
    assert.match(projection.projection[0]!, /06:00–18:00/)
    const plan = await r4.readYearlyPlan(page, { month: expected.month, pattern: 'صباحي ثابت' }, { config })
    assert.equal(plan.days.length, 365)
    assert.equal(plan.days.filter((d: { date: string }) => d.date.startsWith(expected.month)).reduce((sum: number, d: { seconds: number }) => sum + d.seconds / 3600, 0), 204)
    const imported = await r9.enterDeclaration(page, { ...scope, rows: expected.crews.map(c => ({ code: c.code, heads: c.declaration.heads.value, duty: c.declaration.duty.value })) }, { config })
    assert.equal((imported.preview as { written: boolean }).written, false)
    assert.equal((imported.saved as { written: boolean }).written, true)
    for (const crew of expected.crews) {
      const id = readonlyQuery(`SELECT id FROM roster_pattern WHERE code='${crew.code}-JUL26' AND retired_at IS NULL`, { name: 'roster-smoke-pattern', config }).result.trim()
      await r9.mapDeclaration(page, { ...scope, code: crew.code, pattern: `${crew.code}-JUL26`, patternId: id }, { config })
    }
    const declarations = await r9.readDeclarations(page, scope, { config })
    assert.equal(declarations.rows.length, 4)
    for (const crew of expected.crews) {
      const row = declarations.rows.find((r: { declared_shift_code: string }) => r.declared_shift_code === crew.code)
      assert.equal(row.declared_headcount, crew.declaration.heads.value)
      assert.ok(row.mapped_pattern_id)
    }
    await context.clearCookies()
    const payPage = await loginAs(context, 'U-104', config)
    const worker = readonlyQuery("SELECT master_job_number FROM person WHERE name_ar='عبدالله ضيف الله سعد دويليب'", { name: 'roster-smoke-person', config }).result.trim()
    const required = await r7.readMatloub(payPage, { month: expected.month, person: worker, showDays: true }, { config })
    assert.equal(required.dayRows?.length, 31)
    assert.match(required.contracts[0]!.requiredHours, /204/)
    const variance = await r10.readVariance(payPage, scope, { config })
    assert.equal(variance.rows.length, 1)
    for (const key of ['declared_heads', 'employed_heads', 'head_gap', 'declared_seconds', 'roster_seconds', 'seconds_gap'] as const) {
      assert.equal(variance.rows[0][key], expected.variance[key])
    }
    mkdirSync(config.runDir, { recursive: true })
    writeFileSync(path.join(config.runDir, 'roster-feature-action-smoke.json'), JSON.stringify({ status: 'PASS', actions: ['r2.inspectCycleProjection(from)', 'r4.readYearlyPlan', 'r7.readMatloub(showDays)', 'r9.enterDeclaration', 'r9.mapDeclaration', 'r9.readDeclarations', 'r10.readVariance'], projection, planDays: plan.days.length, required, declarations, variance }, null, 2) + '\n')
    process.stdout.write('PASS roster-feature: 7 actions, dated projection, 365 plan days, 31 person days, preview/confirm, 4 mappings and 6 variance measures\n')
  } finally {
    await closeContext(context)
    await browser.close()
  }
}
