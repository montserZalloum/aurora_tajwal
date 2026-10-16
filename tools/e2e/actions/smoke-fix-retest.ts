import { execFileSync } from 'node:child_process'
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import path from 'node:path'
import { closeContext, createContext, launchBrowser } from '../browser.js'
import { loginAs } from '../auth.js'
import { loadConfig } from '../config.js'
import { HarnessError } from '../errors.js'
import { readonlyQuery } from '../sql.js'
import * as e3 from './e3.js'
import * as e4 from './e4.js'
import * as a7 from './a7.js'
import * as e9 from './e9.js'
import * as p5 from './p5.js'
import * as p12 from './p12.js'
import * as t2 from './t2.js'
import * as t16 from './t16.js'
import * as t7 from './t7.js'

export type FixRetestSmokeToken = 'a7-read' | 'e9-read' | 'e9-installment-schedule' | 'p5-read' | 'e3-allowances-read' | 'p12-readiness' | 't2-readiness-links' | 't2-grid-cell' | 't2-immutable' | 't2-manual-immutable' | 't16-inbox-read' | 'e4-map-scope' | 'e4-map-raw-badge' | 'e4-map-badge' | 't7-queue-overview' | 't7-paired-fails-closed' | 't7-deep-link' | 't7-midnight-detail' | 't7-filtered-row-deep-link' | 't7-pending-detail-waiter'

function requiredE4SmokeValue(name: string, pattern?: RegExp): string {
  const value = process.env[name]?.trim()
  if (!value || (pattern && !pattern.test(value))) throw new HarnessError('CONFIGURATION', `Set a valid ${name} for the guarded E-4 action smoke.`)
  return value
}

function sqlLiteral(value: string): string {
  return `'${value.replaceAll("'", "''")}'`
}

export async function runFixRetestActionSmoke(token: FixRetestSmokeToken): Promise<void> {
  const config = loadConfig()
  const amcoUiSmoke = (token === 'e4-map-scope' || token === 'e4-map-raw-badge' || token === 't7-queue-overview') && config.expectedDb === 'tajwal_qa_amco_202607'
  const tadamonUiSmoke = token === 't7-queue-overview' && config.expectedDb === 'tajwal_qa_tadamon_202607_r2'
  const tadamonE9Smoke = token === 'e9-installment-schedule' && config.expectedDb === 'tajwal_qa_tadamon_202607_r2'
  // The env-driven E-4 badge-map smoke runs on any guarded tajwal_qa_* clone (QA-A Phosphate run).
  const guardedE4MapBadgeSmoke = token === 'e4-map-badge' && Boolean(config.expectedDb?.startsWith('tajwal_qa_'))
  const guardedA7ReadSmoke = token === 'a7-read' && Boolean(config.expectedDb?.startsWith('tajwal_qa_'))
  const guardedP5ReadSmoke = token === 'p5-read' && Boolean(config.expectedDb?.startsWith('tajwal_qa_gfva_'))
  const guardedMaintAllowanceRead = token === 'e3-allowances-read' && Boolean(config.expectedDb?.startsWith('tajwal_qa_gfva_maint05_'))
  const standaloneT7Smoke = token === 't7-paired-fails-closed' || token === 't7-deep-link' || token === 't7-midnight-detail' || token === 't7-filtered-row-deep-link' || token === 't7-pending-detail-waiter'
  if (!config.expectedDb?.startsWith('tajwal_qa_pfr') && !amcoUiSmoke && !tadamonUiSmoke && !tadamonE9Smoke && !standaloneT7Smoke && !guardedE4MapBadgeSmoke && !guardedA7ReadSmoke && !guardedP5ReadSmoke && !guardedMaintAllowanceRead) {
    throw new HarnessError('CONFIGURATION', 'Phosphate fix-retest action smoke requires one guarded pfr clone.')
  }
  const p5ReadUserId = token === 'p5-read' ? process.env.TAJWAL_E2E_P5_USER_ID?.trim() : undefined
  const p5ReadPerson = token === 'p5-read' ? process.env.TAJWAL_E2E_P5_PERSON?.trim() : undefined
  const e3AllowanceUserId = token === 'e3-allowances-read' ? process.env.TAJWAL_E2E_E3_USER_ID?.trim() : undefined
  const e3AllowancePerson = token === 'e3-allowances-read' ? process.env.TAJWAL_E2E_E3_PERSON?.trim() : undefined
  if (token === 'e3-allowances-read' && (e3AllowanceUserId !== 'QA-MAINT05-HR' || !e3AllowancePerson || !guardedMaintAllowanceRead)) {
    throw new HarnessError('CONFIGURATION', 'E-3 allowance read smoke requires QA-MAINT05-HR, a person key, and a guarded Maint clone.')
  }
  const maintP5ReadUser = p5ReadUserId === 'QA-MAINT05-HR' && Boolean(config.expectedDb?.startsWith('tajwal_qa_gfva_maint05_'))
  if (p5ReadUserId && !['U-104', 'U-133'].includes(p5ReadUserId) && !maintP5ReadUser) {
    throw new HarnessError('CONFIGURATION', 'P-5 read smoke accepts only the seeded payroll or HR read actor.')
  }
  const browser = await launchBrowser(config)
  const userId = token === 't2-readiness-links' || token === 't2-grid-cell' ? 'U-121' : token === 't2-immutable' || token === 't2-manual-immutable' || token === 't16-inbox-read' || token === 't7-queue-overview' || token === 't7-paired-fails-closed' || token === 't7-deep-link' || token === 't7-midnight-detail' || token === 't7-filtered-row-deep-link' ? 'U-140' : token === 'p12-readiness' ? 'U-104' : token === 'a7-read' ? process.env.TAJWAL_E2E_A7_READ_USER_ID?.trim() || 'U-133' : token === 'e3-allowances-read' ? e3AllowanceUserId! : p5ReadUserId || 'U-133'
  const actorRole = token === 't7-pending-detail-waiter' ? 'test_harness' : token === 't2-readiness-links' || token === 't2-grid-cell' ? 'preparer' : token === 't2-immutable' || token === 't2-manual-immutable' || token === 't16-inbox-read' || token === 't7-queue-overview' || token === 't7-paired-fails-closed' || token === 't7-deep-link' || token === 't7-midnight-detail' || token === 't7-filtered-row-deep-link' ? 'project_manager' : token === 'p12-readiness' || (token === 'p5-read' && userId === 'U-104') ? 'payroll_accountant' : 'HR'
  const context = await createContext(browser, { config, ...(token === 't7-pending-detail-waiter' ? {} : { userId }) })
  try {
    const page = token === 't7-pending-detail-waiter' ? await context.newPage() : await loginAs(context, userId, config)
    let result: Record<string, unknown>
    if (token === 't7-pending-detail-waiter') {
      const pendingRejections: unknown[] = []
      const onUnhandledRejection = (reason: unknown) => pendingRejections.push(reason)
      process.on('unhandledRejection', onUnhandledRejection)
      let actionError: unknown
      let smokeRowCount = 0
      let smokeRowVisible = false
      try {
        page.setDefaultTimeout(1000)
        await page.setContent('<main><div data-testid="t7-row" data-row-key="t7-local-smoke" aria-selected="false" style="width:300px;height:32px"><span data-row-key="t7-local-smoke">item</span></div><div aria-hidden="true" style="position:fixed;inset:0;z-index:10;background:transparent"></div></main>')
        const smokeRow = page.getByTestId('t7-row').filter({ has: page.locator('[data-row-key="t7-local-smoke"]') })
        smokeRowCount = await smokeRow.count()
        smokeRowVisible = smokeRowCount === 1 && await smokeRow.isVisible().catch(() => false)
        try {
          await t7.openItem(page, { id: 't7-local-smoke' }, { config: { ...config, timeoutMs: 250 } })
        } catch (error) {
          actionError = error
        }
      } finally {
        await page.close().catch(() => undefined)
        await new Promise((resolve) => setTimeout(resolve, 0))
        process.off('unhandledRejection', onUnhandledRejection)
      }
      const originalClickTimeout = actionError instanceof HarnessError && actionError.kind === 'TIMEOUT' &&
        actionError.cause instanceof Error && actionError.cause.name === 'TimeoutError'
      if (!originalClickTimeout || pendingRejections.length > 0) {
        const observed = actionError instanceof HarnessError ? actionError.kind : actionError instanceof Error ? actionError.name : 'unknown'
        throw new HarnessError('AUTOMATION', `T-7 pending waiter smoke expected preserved click TIMEOUT with no unhandled rejection; observed ${observed}, ${pendingRejections.length} unhandled rejection(s), and target ${smokeRowCount}/${smokeRowVisible}.`)
      }
      result = { failureKind: 'TIMEOUT', clickCause: 'TimeoutError', pendingWaiterRejections: pendingRejections.length, originalFailurePreserved: true }
    } else if (token === 't7-deep-link') {
      const queue = await t7.listQueueByKind(page, { kind: 'unpaired_punch' }, { config })
      const row = queue.rows[0]
      if (!row?.id) throw new HarnessError('CONFIGURATION', 'T-7 deep-link smoke needs an unresolved unpaired-punch queue item.')
      const detail = await t7.openDeepLinkedItem(page, { id: row.id }, { config })
      const controls = await t7.readResolutionControls(page, {}, { config })
      if (detail.id !== row.id || !detail.renderedText || controls.length === 0) {
        throw new HarnessError('CONFIGURATION', 'T-7 deep link did not render the selected detail and its resolution controls.')
      }
      result = { kind: row.kind, status: detail.status, resolutionControls: controls.length, rendered: true }
    } else if (token === 't7-midnight-detail') {
      const itemId = process.env.TAJWAL_E2E_T7_MIDNIGHT_ITEM_ID?.trim()
      if (!itemId || !/^[0-9A-Z]{26}$/.test(itemId)) throw new HarnessError('CONFIGURATION', 'Set TAJWAL_E2E_T7_MIDNIGHT_ITEM_ID to an open midnight_ph_choice ULID.')
      const detail = await t7.openDeepLinkedItem(page, { id: itemId }, { config, evidence: 'shot', evidenceKey: 'action-smoke-t7-midnight-detail' })
      const decideCount = await page.getByTestId('t7-midnight-ph-decide').count()
      const overtimeFirstCount = await page.getByTestId('t7-midnight-ph-candidate-overtime_first').count()
      const basicFirstCount = await page.getByTestId('t7-midnight-ph-candidate-basic_first').count()
      const reasonCount = await page.getByTestId('t7-midnight-ph-reason').count()
      if (detail.id !== itemId || detail.kind !== 'midnight_ph_choice' || !detail.renderedText
        || decideCount !== 1 || overtimeFirstCount !== 1 || basicFirstCount !== 1 || reasonCount !== 1) {
        throw new HarnessError('CONFIGURATION', `T-7 midnight detail did not render its specialized choice controls for ${itemId}.`)
      }
      result = { itemId, kind: detail.kind, specializedDecisionControl: decideCount,
        offeredCandidates: ['overtime_first', 'basic_first'], reasonControl: reasonCount, rendered: true }
    } else if (token === 't7-filtered-row-deep-link') {
      const roster = await t7.listQueueByKind(page, { kind: 'roster_mismatch' }, { config })
      const row = roster.rows.find(item => item.status === 'open')
      if (!row?.id) throw new HarnessError('CONFIGURATION', 'T-7 filtered-row smoke needs an open roster-mismatch item.')
      const filtered = await t7.listQueueByKind(page, { kind: 'unpaired_punch' }, { config })
      if (filtered.rows.length !== 0) throw new HarnessError('CONFIGURATION', 'T-7 filtered-row smoke requires the unpaired-punch filter to be empty.')
      const detail = await t7.openItem(page, { id: row.id }, { config })
      if (detail.id !== row.id || detail.kind !== 'roster_mismatch' || detail.status !== 'open' || !detail.renderedText) {
        throw new HarnessError('CONFIGURATION', 'T-7 did not open the known roster-mismatch detail from the empty unpaired-punch filter.')
      }
      result = { initialKind: 'roster_mismatch', currentFilter: 'unpaired_punch', currentFilterCount: 0, detailKind: detail.kind, detailStatus: detail.status, rendered: true }
    } else if (token === 'e4-map-scope') {
      result = await e4.inspectMappingScope(page, {}, { config })
      if (!result.deviceScopeExplicit) throw new HarnessError('CONFIGURATION', 'E-4 device-specific scope is not explicitly labelled.')
    } else if (token === 'e4-map-raw-badge') {
      const runDir = config.runDir
      const people = (JSON.parse(readFileSync(path.join(runDir, 'data/people.json'), 'utf8')) as { people: Array<{ alias: string; name_ar: string }> }).people
      const registered = JSON.parse(readFileSync(path.join(runDir, 'data/registered-people.json'), 'utf8')) as Array<{ alias: string; personId: string; jobNumber: string }>
      const manifest = JSON.parse(readFileSync(path.resolve(runDir, '../../punches/manifest.json'), 'utf8')) as { alias_to_synthetic_badge: Record<string, string> }
      const alias = 'A01'
      const person = people.find((row) => row.alias === alias)
      const employee = registered.find((row) => row.alias === alias)
      const rawBadge = manifest.alias_to_synthetic_badge[alias]
      if (!person || !employee || !rawBadge) throw new HarnessError('CONFIGURATION', 'AMCO E-4 smoke fixture A01 is incomplete.')
      const punchCount = Number(readonlyQuery(`SELECT punch_count FROM unresolved_badge_sighting WHERE device_serial='AMCO-SYNTH-01' AND raw_badge='${rawBadge}' AND status='open'`, { name: 'amco-e4-smoke-open-sighting', config }).result.trim())
      if (!punchCount) throw new HarnessError('CONFIGURATION', 'AMCO E-4 smoke needs one open A01 synthetic badge sighting.')
      const mapped = await e4.mapUnknownBadge(page, {
        deviceSerial: 'AMCO-SYNTH-01', rawBadge, punchCount, personAlias: person.name_ar,
        personJobNumber: employee.jobNumber, validFrom: '2026-07-01', scope: 'site',
      }, { config, evidence: 'shot', evidenceKey: 'stage2-e4-job-number-map-smoke' })
      const mappedPerson = readonlyQuery(`SELECT resolved_person_id FROM unresolved_badge_sighting WHERE device_serial='AMCO-SYNTH-01' AND raw_badge='${rawBadge}' AND status='mapped'`, { name: 'amco-e4-smoke-mapped-person', config }).result.trim()
      if (mapped.status < 200 || mapped.status >= 300 || mapped.rawBadge !== rawBadge || mappedPerson !== employee.personId) {
        throw new HarnessError('CONFIGURATION', `AMCO E-4 smoke did not map ${rawBadge} to the exact expected person.`)
      }
      result = { alias, rawBadge, punchCount, jobNumber: employee.jobNumber, mappedPersonId: mappedPerson, exactBadgeTarget: true, exactJobNumber: true }
    } else if (token === 't7-queue-overview') {
      const siteId = tadamonUiSmoke
        ? readonlyQuery("SELECT id FROM site WHERE name_ar='تضامن'", { name: 'tadamon-t7-smoke-site-id', config }).result.trim()
        : readonlyQuery("SELECT id FROM site WHERE code='AMCO-HK-SITE'", { name: 'amco-t7-smoke-site-id', config }).result.trim()
      if (!siteId) throw new HarnessError('CONFIGURATION', `${tadamonUiSmoke ? 'Tadamon' : 'AMCO'} T-7 overview smoke cannot find the stage-1 site.`)
      const overview = await t7.readQueueOverview(page, { siteId }, { config, evidence: 'shot', evidenceKey: 'action-smoke-t7-queue-overview' })
      const apiKinds = overview.kinds.map(entry => entry.kind)
      const uiKinds = overview.uiKinds.map(entry => entry.kind)
      const apiAndUiKindsMatch = apiKinds.length === uiKinds.length && apiKinds.every((kind, index) => kind === uiKinds[index])
      if (!apiKinds.length || !uiKinds.length || !apiAndUiKindsMatch
        || overview.listScope !== 'overview-only' || overview.selectedList !== null || overview.selectedKind !== null
        || overview.rows.length > overview.total_row_count) {
        throw new HarnessError('CONFIGURATION', `T-7 no-kind overview contract mismatch: ${JSON.stringify({ apiKinds, uiKinds, apiAndUiKindsMatch, listScope: overview.listScope, selectedList: overview.selectedList, selectedKind: overview.selectedKind, rows: overview.rows.length, totalRowCount: overview.total_row_count })}`)
      }
      result = {
        site: overview.site,
        selectedKind: overview.selectedKind,
        listScope: overview.listScope,
        selectedList: overview.selectedList,
        apiKindCount: apiKinds.length,
        uiKindCount: uiKinds.length,
        apiAndUiKindsMatch,
        requestKind: overview.requestKind,
        noKindRows: overview.rows.length,
        totalRowCount: overview.total_row_count,
        railKinds: overview.kinds,
        totals: overview.totals,
      }
    } else if (token === 'e4-map-badge') {
      const rawBadge = requiredE4SmokeValue('TAJWAL_E2E_E4_RAW_BADGE', /^PHO-E\d{2}$/)
      const alias = requiredE4SmokeValue('TAJWAL_E2E_E4_PERSON_ALIAS', /^E\d{2}$/)
      const deviceSerial = requiredE4SmokeValue('TAJWAL_E2E_E4_DEVICE_SERIAL', /^[A-Za-z0-9-]+$/)
      const personSearchKey = requiredE4SmokeValue('TAJWAL_E2E_E4_PERSON_SEARCH_KEY')
      const personDisplayKey = process.env.TAJWAL_E2E_E4_PERSON_DISPLAY_KEY?.trim() || personSearchKey
      const validFrom = requiredE4SmokeValue('TAJWAL_E2E_E4_VALID_FROM', /^\d{4}-\d{2}-\d{2}$/)
      if (rawBadge !== `PHO-${alias}`) throw new HarnessError('CONFIGURATION', 'E-4 badge and alias smoke inputs do not agree.')
      const fixture = JSON.parse(readonlyQuery(
        `SELECT json_build_object('matches',count(*),'punchCount',min(punch_count)) FROM unresolved_badge_sighting WHERE status='open' AND raw_badge=${sqlLiteral(rawBadge)} AND device_serial=${sqlLiteral(deviceSerial)}`,
        { name: 'smoke-e4-open-badge', config },
      ).result) as { matches: number; punchCount: number | null }
      if (fixture.matches !== 1 || fixture.punchCount === null) throw new HarnessError('CONFIGURATION', 'E-4 badge-map smoke requires one matching open sighting in the guarded QA database.')
      // main's mapUnknownBadge searches by the unique job number (the display key) and refuses ambiguous rows.
      const mapped = await e4.mapUnknownBadge(page, { deviceSerial, punchCount: fixture.punchCount, rawBadge, personAlias: alias, personJobNumber: personDisplayKey, validFrom }, { config })
      if (mapped.status < 200 || mapped.status >= 300) throw new HarnessError('CONFIGURATION', 'E-4 mapping action smoke did not receive success.')
      result = { alias, status: mapped.status, scope: mapped.scope, reprocessReported: mapped.reprocess !== null && mapped.reprocess !== undefined }
    } else if (token === 'a7-read') {
      const namesRaw = process.env.TAJWAL_E2E_A7_EXPECTED_NAMES?.trim()
      let expectedNames: string[] = []
      if (namesRaw) {
        try { expectedNames = JSON.parse(namesRaw) as string[] } catch { throw new HarnessError('CONFIGURATION', 'TAJWAL_E2E_A7_EXPECTED_NAMES must be a JSON string array.') }
        if (!Array.isArray(expectedNames) || expectedNames.some((name) => typeof name !== 'string' || !name.trim())) {
          throw new HarnessError('CONFIGURATION', 'TAJWAL_E2E_A7_EXPECTED_NAMES must be a JSON string array of non-empty names.')
        }
      }
      const read = await a7.readTypes(page, { expectedNames }, { config, ...(expectedNames.length ? { evidence: 'shot', evidenceKey: 'action-smoke-a7-read-expected-names' } : {}) })
      const visibleExpectedNames = expectedNames.filter((name) => read.types.some((row) => Object.values(row).includes(name)))
      if (visibleExpectedNames.length !== expectedNames.length) throw new HarnessError('CONFIGURATION', `A-7 expected-name readback omitted rows: ${JSON.stringify({ expectedNames, visibleExpectedNames })}.`)
      result = { typeRows: read.types.length, expectedNames, visibleExpectedNames }
    } else if (token === 'e9-read') {
      const read = await e9.readWorkbench(page, {}, { config })
      result = { hasBatchPicker: read.hasBatchPicker, planRows: read.planRows, canOpenBatch: read.canOpenBatch }
    } else if (token === 'e9-installment-schedule') {
      const batch = process.env.TAJWAL_E2E_E9_BATCH?.trim() ?? ''
      const sourceRef = process.env.TAJWAL_E2E_E9_SOURCE_REF?.trim() ?? ''
      const scheduleRaw = process.env.TAJWAL_E2E_E9_INSTALLMENTS?.trim() ?? ''
      if (!/^[A-Za-z0-9_-]+$/.test(batch) || !/^[A-Za-z0-9_-]+$/.test(sourceRef) || !scheduleRaw) {
        throw new HarnessError('CONFIGURATION', 'Set the guarded E-9 batch, source reference and installment JSON for this smoke.')
      }
      let amounts: string[]
      try { amounts = JSON.parse(scheduleRaw) as string[] } catch { throw new HarnessError('CONFIGURATION', 'E-9 installment smoke schedule must be a JSON string array.') }
      if (!Array.isArray(amounts) || amounts.length < 2 || amounts.some((amount) => typeof amount !== 'string' || !/^\d+(?:\.\d{1,4})?$/.test(amount) || Number(amount) <= 0)) {
        throw new HarnessError('CONFIGURATION', 'E-9 installment smoke schedule must contain at least two positive decimal strings.')
      }
      const edited = await e9.setPlanInstallmentAmounts(page, { batch, sourceRef, amounts }, { config })
      const savedRaw = readonlyQuery(`SELECT COALESCE(json_agg(i.amount::text ORDER BY i.sequence),'[]'::json)::text
        FROM opening_balance_installment i JOIN opening_balance_plan p ON p.id=i.plan_id
        JOIN opening_balance_batch b ON b.id=p.batch_id WHERE b.label_ar='${batch}' AND p.source_ref='${sourceRef}'`,
      { name: 'smoke-e9-installment-schedule-readback', config }).result.trim()
      const saved = JSON.parse(savedRaw || '[]') as string[]
      if (saved.length !== amounts.length || saved.some((amount, index) => Math.abs(Number(amount) - Number(amounts[index])) >= 0.00005)) {
        throw new HarnessError('CONFIGURATION', 'E-9 installment schedule did not match the persisted readback.')
      }
      result = { status: edited.status, batch, sourceRef, updatedInstallments: edited.updatedInstallments, schedule: saved }
    } else if (token === 'p5-read') {
      const person = p5ReadPerson
      const annualOnlyMaintRead = maintP5ReadUser && Boolean(person)
      let personLookup: { status: number; rowCount: number | null } | null = null
      const capturePersonLookup = async (response: import('playwright-core').Response) => {
        const url = new URL(response.url())
        if (!person || !url.pathname.endsWith('/persons') || url.searchParams.get('q') !== person) return
        const body = await response.json().catch(() => null) as { rows?: unknown[] } | null
        personLookup = { status: response.status(), rowCount: Array.isArray(body?.rows) ? body.rows.length : null }
      }
      if (person) page.on('response', capturePersonLookup)
      let summary: Awaited<ReturnType<typeof p5.readSummary>>
      try {
        summary = await p5.readSummary(page, person ? { person, ...(annualOnlyMaintRead ? { leaveType: 'إجازة سنوية' } : {}) } : {}, { config })
      } catch (error) {
        if (!person) throw error
        const optionCount = await page.getByTestId('person-picker-option').count().catch(() => 0)
        const errorVisible = await page.getByTestId('person-picker-error').isVisible().catch(() => false)
        const cause = error instanceof Error && error.cause instanceof Error ? error.cause.name : error instanceof Error ? error.name : 'unknown'
        const lookup = personLookup as { status: number; rowCount: number | null } | null
        throw new HarnessError('AUTOMATION', `P-5 summary smoke failed (${cause}); person search HTTP ${lookup?.status ?? 'unobserved'}, returned rows ${lookup?.rowCount ?? 'unknown'}, visible options ${optionCount}, API error callout ${errorVisible}.`)
      } finally {
        if (person) page.off('response', capturePersonLookup)
      }
      if (!Array.isArray(summary.balances) || (person && summary.balanceRows !== summary.balances.length)) {
        throw new HarnessError('CONFIGURATION', 'P-5 balance summary did not return structured balance rows.')
      }
      if (annualOnlyMaintRead) {
        if (summary.balanceRows !== 1 || summary.balances.length !== 1 || !summary.balances[0]?.leaveType.includes('سنوية')) {
          throw new HarnessError('CONFIGURATION', 'Maint P-5 smoke expected the selected annual leave balance only.')
        }
        result = summary
      } else {
        const requests = await p5.readRequests(page, {}, { config })
        result = { ...summary, requestStatuses: requests.map((request) => request.status) }
      }
    } else if (token === 'e3-allowances-read') {
      const contractRead = await e3.readContracts(page, { person: e3AllowancePerson!, asOf: '2026-05-01' }, { config })
      const contracts = contractRead.contracts.filter((row) => row.id)
      if (contracts.length !== 1) throw new HarnessError('CONFIGURATION', `E-3 allowance smoke needs one readable contract row; found ${contracts.length}.`)
      const contractId = contracts[0]?.id
      if (!contractId) throw new HarnessError('CONFIGURATION', 'E-3 allowance smoke contract key is empty.')
      const summary = await e3.readAllowances(page, { person: e3AllowancePerson!, contract: contractId, asOf: '2026-05-01' }, { config })
      if (summary.allowances.length === 0) throw new HarnessError('CONFIGURATION', 'E-3 allowance smoke needs at least one visible allowance row.')
      result = { person: 'N16', asOf: summary.asOf, contractRows: contracts.length, allowanceRows: summary.allowances.length, scopes: summary.allowances.map((row) => row.scope) }
    } else if (token === 't2-grid-cell') {
      const cohort = '/Users/montaser/projects/corex-customers/tajwal/qa/coverage/2026-07/phosphate/runs/2026-10-04-run-01/calc/ui-cohort.json'
      const inventory = '/Users/montaser/projects/corex-customers/tajwal/docs/self-learning/cohorts/phosphate-2026-07/inventory.yaml'
      const name = execFileSync('ruby', ['-e', "require 'json';require 'yaml';c=JSON.parse(File.read(ARGV[0]));e=YAML.load_file(ARGV[1])['employees'];x=c['employees'].find{|v|v['alias']=='E18'};y=e.find{|r|r['row']==x['salary_row']||r['dowam_sheet_row']==x['salary_row']};puts y['name']", cohort, inventory], { encoding: 'utf8' }).trim()
      const cell = await t2.readDailySheetGridCell(page, { date: '2026-07-02', site: 'الفوسفات — الشيدية', department: 'الفوسفات', worker: name }, { config })
      result = { alias: 'E18', date: cell.date, recordPresent: cell.recordPresent, hours: cell.hours, locked: cell.locked, segmentCount: cell.segmentCount }
    } else if (token === 'p12-readiness') {
      const cohort = '/Users/montaser/projects/corex-customers/tajwal/qa/coverage/2026-07/phosphate/runs/2026-10-04-run-01/calc/ui-cohort.json'
      const inventory = '/Users/montaser/projects/corex-customers/tajwal/docs/self-learning/cohorts/phosphate-2026-07/inventory.yaml'
      const name = execFileSync('ruby', ['-e', "require 'json';require 'yaml';c=JSON.parse(File.read(ARGV[0]));e=YAML.load_file(ARGV[1])['employees'];x=c['employees'].find{|v|v['alias']=='E18'};y=e.find{|r|r['row']==x['salary_row']||r['dowam_sheet_row']==x['salary_row']};puts y['name']", cohort, inventory], { encoding: 'utf8' }).trim()
      const read = await p12.readRunReadiness(page, { person: name, month: '2026-07' }, { config })
      if (!read.readinessVisible || read.assembleEnabled || read.settleEnabled || !read.readinessText.includes('تجميد')) throw new HarnessError('CONFIGURATION', 'The seeded P-12 pre-freeze gate should be visible with both settlement controls unavailable.')
      result = { alias: 'E18', month: '2026-07', readinessVisible: read.readinessVisible, assembleControlPresent: read.assembleControlPresent, settleControlPresent: read.settleControlPresent, assembleEnabled: read.assembleEnabled, settleEnabled: read.settleEnabled }
    } else if (token === 't2-immutable') {
      const cohort = '/Users/montaser/projects/corex-customers/tajwal/qa/coverage/2026-07/phosphate/runs/2026-10-04-run-01/calc/ui-cohort.json'
      const inventory = '/Users/montaser/projects/corex-customers/tajwal/docs/self-learning/cohorts/phosphate-2026-07/inventory.yaml'
      const names = JSON.parse(execFileSync('ruby', ['-e', "require 'json';require 'yaml';c=JSON.parse(File.read(ARGV[0]));e=YAML.load_file(ARGV[1])['employees'];puts JSON.generate(c['employees'].to_h{|x|y=e.find{|r|r['row']==x['salary_row']||r['dowam_sheet_row']==x['salary_row']};[x['alias'],y['name']]})", cohort, inventory], { encoding: 'utf8' })) as Record<string, string>
      const scope = { site: 'الفوسفات — الشيدية', department: 'الفوسفات' }
      let verified: Awaited<ReturnType<typeof t2.assertDailySheetImmutable>> | null = null
      let selected: { alias: string; date: string } | null = null
      for (const date of ['2026-07-02', '2026-07-16', '2026-07-31']) {
        for (const alias of ['E18', 'E40', 'E04', 'E05', 'E12', 'E16', 'E20', 'E25', 'E27', 'E37', 'E39']) {
          try {
            verified = await t2.assertDailySheetImmutable(page, { ...scope, date, worker: names[alias]! }, { config })
            selected = { alias, date }
            break
          } catch (error) {
            if (!(error instanceof HarnessError) || error.kind !== 'SELECTOR_NOT_FOUND') throw error
          }
        }
        if (verified) break
      }
      if (!verified || !selected) throw new HarnessError('CONFIGURATION', 'No locked July client-final attendance cell was available for the T-2 immutability smoke.')
      result = { ...selected, status: verified.status, code: verified.code, locked: verified.locked }
    } else if (token === 't2-manual-immutable') {
      const cohort = '/Users/montaser/projects/corex-customers/tajwal/qa/coverage/2026-07/phosphate/runs/2026-10-04-run-01/calc/ui-cohort.json'
      const inventory = '/Users/montaser/projects/corex-customers/tajwal/docs/self-learning/cohorts/phosphate-2026-07/inventory.yaml'
      const name = execFileSync('ruby', ['-e', "require 'json';require 'yaml';c=JSON.parse(File.read(ARGV[0]));e=YAML.load_file(ARGV[1])['employees'];x=c['employees'].find{|v|v['alias']=='E18'};y=e.find{|r|r['row']==x['salary_row']||r['dowam_sheet_row']==x['salary_row']};puts y['name']", cohort, inventory], { encoding: 'utf8' }).trim()
      const verified = await t2.assertManualAttendanceImmutable(page, { date: '2026-07-02', site: 'الفوسفات — الشيدية', department: 'الفوسفات', worker: name }, { config })
      result = { alias: 'E18', date: verified.date, status: verified.status, code: verified.code }
    } else if (token === 't16-inbox-read') {
      const inbox = await t16.readInbox(page, { from: '2026-07-01', to: '2026-07-31' }, { config })
      if (inbox.returnedCount !== 0 || inbox.pendingCount !== 0) throw new HarnessError('CONFIGURATION', 'The DB A July T-16 read smoke expected no routed sheet rows.')
      result = { returnedCount: inbox.returnedCount, pendingCount: inbox.pendingCount, emptyStatesExcluded: true }
    } else if (token === 't7-paired-fails-closed') {
      const cohort = '/Users/montaser/projects/corex-customers/tajwal/qa/coverage/2026-07/phosphate/runs/2026-10-04-run-01/calc/ui-cohort.json'
      const inventory = '/Users/montaser/projects/corex-customers/tajwal/docs/self-learning/cohorts/phosphate-2026-07/inventory.yaml'
      const names = JSON.parse(execFileSync('ruby', ['-e', "require 'json';require 'yaml';c=JSON.parse(File.read(ARGV[0]));e=YAML.load_file(ARGV[1])['employees'];puts JSON.generate(c['employees'].to_h{|x|y=e.find{|r|r['row']==x['salary_row']||r['dowam_sheet_row']==x['salary_row']};[x['alias'],y['name']]})", cohort, inventory], { encoding: 'utf8' })) as Record<string, string>
      const queue = await t7.listQueueByKind(page, { kind: 'unpaired_punch' }, { config })
      const row = queue.rows.find(item => item.status === 'open' && item.person_name_ar === names.E18)
      if (!row) throw new HarnessError('CONFIGURATION', 'An open E18 unpaired-punch queue item is required for the fail-closed smoke.')
      const before = await t7.openItem(page, { id: row.id }, { config })
      const offered = await t7.readResolutionControls(page, {}, { config })
      let errorCode = ''
      try {
        await t7.resolveItem(page, { resolution: 'paired', reference: 'T6-owned-pairing' }, { config })
      } catch (error) {
        if (!(error instanceof HarnessError) || error.kind !== 'SELECTOR_NOT_FOUND') throw error
        errorCode = error.kind
      }
      const after = await t7.openItem(page, { id: row.id }, { config })
      const unchanged = before.status === after.status && before.resolution_kind === after.resolution_kind
      if (!errorCode || !unchanged) throw new HarnessError('CONFIGURATION', 'Unsupported paired resolution did not fail closed without changing the queue item.')
      result = { alias: 'E18', kind: 'unpaired_punch', statusBefore: before.status, statusAfter: after.status, resolutionBefore: before.resolution_kind ?? null, resolutionAfter: after.resolution_kind ?? null, offeredResolutionCount: offered.length, errorCode, unchanged }
    } else {
      const scope = { site: 'الفوسفات — الشيدية', department: 'الفوسفات' }
      let linked = null as Awaited<ReturnType<typeof t2.probeReadinessResolutionLinks>> | null
      for (const day of ['2026-07-02', '2026-07-12', '2026-07-29', '2026-07-30', '2026-07-31']) {
        const readiness = await t2.readDailySheetReadiness(page, { ...scope, date: day }, { config })
        if (readiness.blockers.length) {
          linked = await t2.probeReadinessResolutionLinks(page, { ...scope, date: day }, { config })
          break
        }
      }
      if (!linked || linked.opened.length !== linked.uniqueResolverCount) {
        throw new HarnessError('CONFIGURATION', 'T-2 readiness-link smoke needs one seeded July blocker with a working resolver.')
      }
      result = linked
    }
    const buildCommit = execFileSync('git', ['rev-parse', 'HEAD'], { cwd: config.worktree, encoding: 'utf8' }).trim()
    const evidence = { buildCommit, database: config.expectedDb, actorRole, token, status: 'PASS', result }
    mkdirSync(path.join(config.runDir, 'data'), { recursive: true, mode: 0o700 })
    writeFileSync(path.join(config.runDir, 'data', `action-smoke-${token}.json`), `${JSON.stringify(evidence, null, 2)}\n`, { mode: 0o600 })
    process.stdout.write(`${JSON.stringify(evidence)}\n`)
  } finally {
    await closeContext(context)
    await browser.close()
  }
}
