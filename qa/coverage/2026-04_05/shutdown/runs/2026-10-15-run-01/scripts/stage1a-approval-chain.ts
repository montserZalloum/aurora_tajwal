import { mkdirSync, writeFileSync } from 'node:fs'
import path from 'node:path'
import { a14 } from '../../../../../../../tools/e2e/actions/index.js'
import { closeContext, createContext, launchBrowser } from '../../../../../../../tools/e2e/browser.js'
import { assertGuardedDatabase, loadConfig } from '../../../../../../../tools/e2e/config.js'
import { HarnessError, ProductError } from '../../../../../../../tools/e2e/errors.js'
import { loginAs } from '../../../../../../../tools/e2e/auth.js'
import { readonlyQuery } from '../../../../../../../tools/e2e/sql.js'

const config = loadConfig()
assertGuardedDatabase(config)
const database = 'tajwal_qa_shut0405_202605'
const startDate = '2026-04-13'
const clientName = 'شركة العطارات للتشغيل والصيانة (OMCO)'
const actor = 'QA-SHUT0405-PM'
const stationsExpected = [
  { role: 'مشرف الموقع', kind: 'preparer', required: true, mode: 'single', sla: null },
  { role: 'رئيس القسم', kind: 'supervisor', required: true, mode: 'single', sla: 24 },
  { role: 'الموارد البشرية', kind: 'hr', required: true, mode: 'single', sla: 24 },
  { role: 'ممثل العميل', kind: 'client_rep', required: true, mode: 'single', sla: 24 },
] as const
if (config.expectedDb !== database || config.apiPort !== 3650 || config.appPort !== 4823) {
  throw new HarnessError('CONFIGURATION', 'SHUT0405 A-14 requires the guarded 3650/4823 stack.')
}
const quote = (value: string) => `'${value.replaceAll("'", "''")}'`
const query = (sql: string, name: string) => readonlyQuery(sql, { name: `shut0405-a14-${name}`, config }).result.trim()
const clientRaw = query(`SELECT json_build_object('id',id,'legalEntityId',legal_entity_id,'nameAr',name_ar)::text FROM client WHERE name_ar=${quote(clientName)}`, 'client')
if (!clientRaw) throw new HarnessError('DATABASE', `SHUT0405 client ${clientName} was not found.`)
const client = JSON.parse(clientRaw) as { id: string; legalEntityId: string; nameAr: string }
const dailySheetsBefore = Number(query('SELECT count(*)::text FROM daily_sheet', 'daily-sheets-before'))
if (dailySheetsBefore !== 0) throw new HarnessError('DATABASE', `A-14 chain must be configured before any daily sheet; found ${dailySheetsBefore}.`)
const before = Number(query(`SELECT count(*)::text FROM approval_chain WHERE scope_kind='client' AND scope_ref=${quote(client.id)} AND valid_from=DATE '${startDate}'`, 'chain-before'))
if (before > 1) throw new HarnessError('DATABASE', `Duplicate SHUT0405 client approval chains at ${startDate}: ${before}.`)

let writeReadback: unknown = null
let created = false
if (before === 0) {
  const browser = await launchBrowser(config)
  const context = await createContext(browser, { config, userId: actor })
  try {
    const projectManager = await loginAs(context, actor, config)
    const result = await a14.createChainVersion(projectManager, {
      client: clientName,
      valid_from: startDate,
      name: 'SHUT0405 shutdown daily-sheet approval chain — 2026-04-13',
      stations: stationsExpected.map((station) => ({ ...station })),
    }, { config, evidence: 'shot', evidenceKey: 'stage1a-a14-shut0405-client-chain' })
    if (result.status < 200 || result.status >= 300) throw new ProductError('API_NON_2XX', `A-14 SHUT0405 approval chain returned HTTP ${result.status}.`, { status: result.status, payload: result.json })
    writeReadback = result.json
    created = true
  } finally {
    await closeContext(context)
    await browser.close()
  }
}

const chainRaw = query(`
  SELECT json_build_object('id',ac.id,'name',ac.name_ar,'scopeKind',ac.scope_kind,'scopeRef',ac.scope_ref,
    'clientId',c.id,'clientName',c.name_ar,'legalEntityId',ac.legal_entity_id,'validFrom',to_char(ac.valid_from,'YYYY-MM-DD'),
    'validTo',to_char(ac.valid_to,'YYYY-MM-DD'),'createdByLogin',ua.login,
    'stations',coalesce((SELECT json_agg(json_build_object('sequence',ast.sequence,'roleName',r.name_ar,'roleCode',r.code,
      'kind',ast.station_kind,'required',ast.required,'allowsDual',ast.allows_dual,'rotating',ast.rotating,
      'slaHours',ast.turnaround_sla_hours,'holdsSubject',ast.holds_subject,'gates',ast.gates) ORDER BY ast.sequence)
      FROM approval_station ast JOIN role r ON r.id=ast.role_id WHERE ast.chain_id=ac.id),'[]'::json))::text
  FROM approval_chain ac JOIN client c ON c.id=ac.scope_ref LEFT JOIN user_account ua ON ua.id=ac.created_by
  WHERE ac.scope_kind='client' AND ac.scope_ref=${quote(client.id)} AND ac.valid_from=DATE '${startDate}'
  ORDER BY ac.created_at DESC LIMIT 1
`, 'chain-readback')
if (!chainRaw) throw new HarnessError('DATABASE', 'A-14 SHUT0405 client chain was not persisted.')
const chain = JSON.parse(chainRaw) as { id: string; name: string; scopeKind: string; scopeRef: string; clientId: string; clientName: string; legalEntityId: string; validFrom: string; validTo: string | null; createdByLogin: string; stations: Array<Record<string, unknown>> }
if (chain.scopeKind !== 'client' || chain.scopeRef !== client.id || chain.clientId !== client.id || chain.validFrom !== startDate
  || chain.stations.length !== 4 || chain.stations.some((station, index) => station.roleName !== stationsExpected[index]!.role
    || station.kind !== stationsExpected[index]!.kind || station.required !== true || station.allowsDual !== false
    || station.rotating !== false || (index === 0 ? station.slaHours !== null : Number(station.slaHours) !== 24)
    || station.holdsSubject !== true || !Array.isArray(station.gates) || !station.gates.includes('payroll')
    || station.roleCode === 'super_admin')) {
  throw new HarnessError('DATABASE', `A-14 SHUT0405 chain scope/stations differ: ${chainRaw}`)
}
const dailySheetsAfter = Number(query('SELECT count(*)::text FROM daily_sheet', 'daily-sheets-after'))
if (dailySheetsAfter !== 0) throw new HarnessError('DATABASE', `Daily sheets must remain absent in delta 1a; found ${dailySheetsAfter}.`)
const output = { database, actor: `${actor} / entity-scoped project manager`, created, writeReadback, chain, stationsExpected, dailySheetsBefore, dailySheetsAfter,
  readyFor: 'Client daily sheets in delta 1b; configured before any sheet exists.' }
const outputPath = path.join(config.runDir, 'data/stage1a-approval-chain.json')
mkdirSync(path.dirname(outputPath), { recursive: true, mode: 0o700 })
writeFileSync(outputPath, `${JSON.stringify(output, null, 2)}\n`, { mode: 0o600 })
process.stdout.write(`PASS SHUT0405 A-14 chain ${JSON.stringify({ created, chainId: chain.id, client: chain.clientName, stations: chain.stations.length, dailySheetsBefore, dailySheetsAfter, output: 'data/stage1a-approval-chain.json' })}\n`)
