import { mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import path from 'node:path'
import { a1, a2, a5, a13 } from '../../../../../../../tools/e2e/actions/index.js'
import { closeContext, createContext, launchBrowser } from '../../../../../../../tools/e2e/browser.js'
import { assertGuardedDatabase, loadConfig } from '../../../../../../../tools/e2e/config.js'
import { HarnessError, ProductError } from '../../../../../../../tools/e2e/errors.js'
import { loginAs } from '../../../../../../../tools/e2e/auth.js'
import { readonlyQuery } from '../../../../../../../tools/e2e/sql.js'

type Money = { value: string | null; source?: { cell?: string } }
type SourceRow = {
  salary_row: number
  employee_number: { value: string }
  job_title: { value: string | null }
  attendance_type: { value: string }
  pattern_code: { value: string }
  salary_money_columns: Record<string, Money>
}
type SourceEmployee = { alias: string; source_rows: SourceRow[] }

const config = loadConfig()
assertGuardedDatabase(config)
const database = 'tajwal_qa_cemo05_202605'
const startDate = '2026-05-01'
const clientName = 'شركة سمنترا (Cementra)'
const siteName = 'سمنترا — الأقسام الأخرى'
const departmentName = 'الراجحي-اقسام'
if (config.expectedDb !== database || config.apiPort !== 3610 || config.appPort !== 4783) {
  throw new HarnessError('CONFIGURATION', 'CEMO05 world setup requires the guarded 3610/4783 stack.')
}

const inputPath = path.resolve(config.runDir, '../../reference/employees.json')
const source = JSON.parse(readFileSync(inputPath, 'utf8')) as { employees: SourceEmployee[] }
if (source.employees.length !== 10 || source.employees[0]?.alias !== 'O01' || source.employees.at(-1)?.alias !== 'O10') {
  throw new HarnessError('CONFIGURATION', 'CEMO05 input must contain aliases O01–O10.')
}
const people = source.employees.map((person) => ({
  alias: person.alias,
  contracts: [...person.source_rows].sort((left, right) => left.salary_row - right.salary_row).map((row, index) => {
    const rate = row.salary_money_columns.C?.value
    if (!rate || !Number.isFinite(Number(rate))) throw new HarnessError('CONFIGURATION', `SALARY C is missing or invalid at row ${row.salary_row}.`)
    if (row.attendance_type.value !== 'يوميات' || row.pattern_code.value !== 'KK') {
      throw new HarnessError('CONFIGURATION', `${person.alias} SALARY row ${row.salary_row} is not يوميات / KK.`)
    }
    return {
      contractKey: `${person.alias}-R${row.salary_row}`,
      alias: person.alias,
      salaryRow: row.salary_row,
      employeeNumber: row.employee_number.value,
      role: index === 0 ? 'primary' as const : 'second' as const,
      rawJobTitle: row.job_title.value ?? '',
      jobTitle: (row.job_title.value ?? '').trim(),
      attendanceType: row.attendance_type.value,
      patternCode: row.pattern_code.value,
      payRateJodPerHour: String(Number(rate)),
      payRateSource: row.salary_money_columns.C?.source?.cell ?? `C${row.salary_row}`,
      allowanceGeneralJod: row.salary_money_columns.D?.value && Number(row.salary_money_columns.D.value) > 0
        ? String(Number(row.salary_money_columns.D.value)) : null,
      allowanceSource: row.salary_money_columns.D?.source?.cell ?? `D${row.salary_row}`,
      deviceWorkCode: index === 0 ? 'CEMO-P' : 'CEMO-S',
      contractStart: startDate,
      contractEnd: null,
    }
  }),
}))
const rows = people.flatMap((person) => person.contracts)
const titles = [...new Set(rows.map((row) => row.jobTitle))].sort((left, right) => left.localeCompare(right, 'ar'))
if (new Set(people.map((person) => person.alias)).size !== 10 || rows.length !== 12
  || people.filter((person) => person.contracts.length === 2).map((person) => person.alias).join(',') !== 'O02,O04') {
  throw new HarnessError('CONFIGURATION', 'CEMO05 input must preserve 10 people, 12 contracts and concurrent P/S only for O02 and O04.')
}
const quote = (value: string) => `'${value.replaceAll("'", "''")}'`
const query = (sql: string, key: string) => readonlyQuery(sql, { name: `cemo05-world-${key}`, config }).result.trim()
const count = (sql: string, key: string) => Number(query(sql, key))
const saveData = (name: string, value: unknown) => {
  const output = path.join(config.runDir, 'data', name)
  mkdirSync(path.dirname(output), { recursive: true, mode: 0o700 })
  writeFileSync(output, `${JSON.stringify(value, null, 2)}\n`, { mode: 0o600 })
}

const browser = await launchBrowser(config)
const context = await createContext(browser, { config, userId: 'U-152' })
let reusedClient = false
let rosterAdminScopeReadback: Array<{ kind: string; ref: string; validFrom: string }> = []
try {
  const admin = await loginAs(context, 'U-152', config)
  const clientCount = count(`SELECT count(*) FROM client WHERE name_ar=${quote(clientName)} AND archived_at IS NULL`, 'client-before')
  if (clientCount > 1) throw new HarnessError('DATABASE', 'More than one live Cementra client has the requested name.')
  reusedClient = clientCount === 1
  if (!reusedClient) {
    const created = await a1.createClient(admin, { nameAr: clientName }, { config, evidence: 'shot', evidenceKey: 'stage1-cemo05-client-a1' })
    if (created.status < 200 || created.status >= 300) throw new ProductError('API_NON_2XX', `A-1 Cementra client create returned HTTP ${created.status}.`)
  }

  const siteCount = count(`SELECT count(*) FROM site s JOIN client c ON c.id=s.client_id WHERE c.name_ar=${quote(clientName)} AND s.name_ar=${quote(siteName)} AND s.archived_at IS NULL`, 'site-before')
  if (siteCount > 1) throw new HarnessError('DATABASE', 'More than one live Cementra Other site has the requested name.')
  if (siteCount === 0) {
    const created = await a2.createSite(admin, { client: clientName, nameAr: siteName }, { config, evidence: 'shot', evidenceKey: 'stage1-cemo05-site-a2' })
    if (created.status < 200 || created.status >= 300) throw new ProductError('API_NON_2XX', `A-2 Cementra site create returned HTTP ${created.status}.`)
  }

  const departmentCount = count(`
    SELECT count(*) FROM department d JOIN site s ON s.id=d.site_id JOIN client c ON c.id=s.client_id
    WHERE c.name_ar=${quote(clientName)} AND s.name_ar=${quote(siteName)} AND d.name_ar=${quote(departmentName)} AND d.closed_on IS NULL
  `, 'department-before')
  if (departmentCount > 1) throw new HarnessError('DATABASE', 'Duplicate live Cementra Other department.')
  if (departmentCount === 0) {
    const created = await a2.createDepartment(admin, { site: siteName, nameAr: departmentName, openedOn: startDate }, { config, evidence: 'shot', evidenceKey: 'stage1-cemo05-department-a2' })
    if (created.status < 200 || created.status >= 300) throw new ProductError('API_NON_2XX', `A-2 Cementra department create returned HTTP ${created.status}.`)
  }

  for (const [index, title] of titles.entries()) {
    const existing = count(`SELECT count(*) FROM job_title WHERE name_ar=${quote(title)} AND archived_at IS NULL`, `job-title-before-${index}`)
    if (existing > 1) throw new HarnessError('DATABASE', `Duplicate live job title ${title}.`)
    if (existing === 0) {
      const created = await a5.createJobTitle(admin, { nameAr: title }, { config, ...(index === 0 ? { evidence: 'shot' as const, evidenceKey: 'stage1-cemo05-first-job-title-a5' } : {}) })
      if (created.status < 200 || created.status >= 300) throw new ProductError('API_NON_2XX', `A-5 title create returned HTTP ${created.status} for ${title}.`)
    }
  }

  // The roster administration permissions belong to project_manager, but G-29
  // cannot seed a scoped project-manager persona. Give the existing non-super-admin
  // roster owner only this client/site/department scope through A-13, as in the July
  // recipe. The scoped G-29 accounts remain the actors for their owning-role actions.
  const scopeIds = JSON.parse(query(`
    SELECT json_build_object('legalEntityId',s.legal_entity_id,'siteId',s.id,'departmentId',d.id)::text
    FROM site s JOIN department d ON d.site_id=s.id JOIN client c ON c.id=s.client_id
    WHERE c.name_ar=${quote(clientName)} AND s.name_ar=${quote(siteName)} AND d.name_ar=${quote(departmentName)} AND d.closed_on IS NULL
  `, 'roster-admin-scope-ids')) as { legalEntityId: string; siteId: string; departmentId: string }
  const rosterAdminLogin = 'U-140'
  const scopeReason = 'CEMO05 May 2026 coverage: minimum scope for roster configuration by the project-manager owner.'
  const scopeSpecs = [
    { kind: 'legal_entity' as const, ref: scopeIds.legalEntityId },
    { kind: 'site' as const, ref: scopeIds.siteId, label: siteName, hint: clientName },
    { kind: 'department' as const, ref: scopeIds.departmentId, label: departmentName, hint: siteName },
  ]
  for (const [index, spec] of scopeSpecs.entries()) {
    const existing = count(`
      SELECT count(*) FROM data_scope ds JOIN user_account u ON u.id=ds.user_account_id
      WHERE u.login=${quote(rosterAdminLogin)} AND ds.scope_kind=${quote(spec.kind)} AND ds.scope_ref=${quote(spec.ref)}
        AND ds.valid_from=DATE '${startDate}' AND ds.withdrawn_at IS NULL
    `, `roster-admin-${spec.kind}-scope-before`)
    if (!existing) {
      const result = await a13.grantScope(admin, {
        login: rosterAdminLogin,
        scopeKind: spec.kind,
        ...(spec.kind !== 'legal_entity' ? { scopeRef: spec.label, scopeHint: spec.hint } : {}),
        validFrom: startDate,
        reason: scopeReason,
      }, { config, ...(index === 0 ? { evidence: 'shot' as const, evidenceKey: 'stage1-cemo05-roster-admin-legal-scope-a13' } : {}) })
      if (result.status < 200 || result.status >= 300) throw new ProductError('API_NON_2XX', `A-13 ${spec.kind} scope failed for ${rosterAdminLogin}.`)
    }
  }
  rosterAdminScopeReadback = JSON.parse(query(`
    SELECT coalesce(json_agg(json_build_object('kind',ds.scope_kind,'ref',ds.scope_ref,'validFrom',ds.valid_from::text)
      ORDER BY ds.scope_kind),'[]'::json)::text
    FROM data_scope ds JOIN user_account u ON u.id=ds.user_account_id
    WHERE u.login=${quote(rosterAdminLogin)} AND ds.valid_from=DATE '${startDate}' AND ds.withdrawn_at IS NULL
      AND ((ds.scope_kind='legal_entity' AND ds.scope_ref=${quote(scopeIds.legalEntityId)})
        OR (ds.scope_kind='site' AND ds.scope_ref=${quote(scopeIds.siteId)})
        OR (ds.scope_kind='department' AND ds.scope_ref=${quote(scopeIds.departmentId)}))
  `, 'roster-admin-scope-readback')) as Array<{ kind: string; ref: string; validFrom: string }>
  if (rosterAdminScopeReadback.length !== 3 || rosterAdminScopeReadback.some((row) => row.validFrom !== startDate)) {
    throw new HarnessError('DATABASE', `A-13 roster admin scopes do not match the exact CEMO05 site/department: ${JSON.stringify(rosterAdminScopeReadback)}`)
  }
} finally {
  await closeContext(context)
  await browser.close()
}

const persistedRaw = query(`
  SELECT json_build_object('legalEntityId',s.legal_entity_id,
    'clientId',c.id,'siteId',s.id,'departmentId',d.id)::text
  FROM client c JOIN site s ON s.client_id=c.id JOIN department d ON d.site_id=s.id
  WHERE c.name_ar=${quote(clientName)} AND s.name_ar=${quote(siteName)} AND d.name_ar=${quote(departmentName)} AND d.closed_on IS NULL
`, 'persisted-org-ids')
if (!persistedRaw) throw new HarnessError('DATABASE', 'CEMO05 persisted client/site/department IDs could not be read back.')
const ids = JSON.parse(persistedRaw) as { legalEntityId: string; clientId: string; siteId: string; departmentId: string }
if (!ids.legalEntityId || !ids.clientId || !ids.siteId || !ids.departmentId) throw new HarnessError('DATABASE', 'CEMO05 organization IDs are incomplete.')
const qaOrgPath = path.join(config.runDir, 'qa-org.json')
writeFileSync(qaOrgPath, `${JSON.stringify({ ...ids, prefix: 'QA-CEMO05', compositePersonas: ['department_head'] }, null, 2)}\n`, { mode: 0o600 })
saveData('cemo05-setup-map.json', {
  database,
  client: clientName,
  site: siteName,
  department: departmentName,
  source: path.relative(config.worktree, inputPath),
  conventions: {
    billing: 'Payroll only; no work package, A-4, B-1 or billed contracts.',
    peopleAndContracts: '10 aliases O01–O10 / 12 salary rows. O02 and O04 have concurrent P and S contracts.',
    jobTitles: 'Trimmed titles are used; raw source values, including trailing spaces, are retained per contract.',
    attendance: 'يوميات / KK. SALARY C is entered as a personal hourly JOD rate.',
    workCodes: 'CEMO-P for P contracts and CEMO-S for S contracts in the create request; never amend.',
    dates: 'Every contract starts 2026-05-01 and has no end date. Advance-bearer hire dates change separately through E-2.',
    rosterAdminScope: 'U-140 / project_manager receives only legal-entity, site and department scopes through A-13 because G-29 has no scoped project-manager seed persona; G-29 accounts handle owning-role actions.',
  },
  people,
})
saveData('cemo05-org-readback.json', {
  database,
  reusedClientFromP0: reusedClient,
  client: clientName,
  site: siteName,
  department: departmentName,
  persistedIds: ids,
  scopedRosterAdmin: { login: 'U-140', role: 'project_manager', scopes: rosterAdminScopeReadback, configuredThrough: 'A-13 by U-152; not a G-29 persona' },
  jobTitles: titles,
  qaAccountSeed: { file: 'qa-org.json', prefix: 'QA-CEMO05', compositePersonas: ['department_head'], command: 'pnpm -C api db:seed:qa <absolute-path>/qa-org.json' },
  billing: { workPackageContracts: 0, priceList: 0, invoices: 0, billingRuns: 0 },
})
process.stdout.write(`PASS CEMO05 org setup ${JSON.stringify({ database, reusedClient, people: people.length, contracts: rows.length, qaOrg: 'qa-org.json' })}\n`)
