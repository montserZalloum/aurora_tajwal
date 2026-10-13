import { execFileSync } from 'node:child_process'
import { closeContext, createContext, launchBrowser } from '../browser.js'
import { loadConfig } from '../config.js'
import { HarnessError } from '../errors.js'
import { loginAs } from '../auth.js'
import type { BrowserContext } from 'playwright-core'
import * as a1 from './a1.js'
import * as a2 from './a2.js'
import * as a13 from './a13.js'
import * as a14 from './a14.js'
import * as b1 from './b1.js'
import * as b2 from './b2.js'
import * as c1 from './c1.js'
import * as p2 from './p2.js'
import * as p11 from './p11.js'
import * as t2 from './t2.js'
import * as t16 from './t16.js'
import * as t8 from './t8.js'
import * as n1 from './n1.js'

const CLIENT_NAME_BY_SEED_KEY: Record<string, string> = {
  'CL-01': 'شركة مصانع الإسمنت — سمنترا',
  'CL-02': 'شركة مناجم الفوسفات الأردنية',
  'CL-03': 'المثلث الذهبي للخدمات اللوجستية',
  'CL-04': 'شركة الغاز الوطنية',
  'CL-05': 'مصانع التضامن',
  'CL-06': 'AMCO للفنادق والمنتجعات',
  'CL-07': 'العطارات للطاقة',
}

function clientNameForSeedKey(key: string): string {
  const name = CLIENT_NAME_BY_SEED_KEY[key]
  if (!name) throw new HarnessError('CONFIGURATION', `Unknown seeded client key ${key}.`)
  return name
}

const WORKTREE = process.env.TAJWAL_E2E_WORKTREE ?? '/Users/montaser/projects/corex-customers/tajwal-qa-work/wt-qp8'
const QA_RUN = process.env.TAJWAL_E2E_QA_RUNNER ?? `${process.env.TAJWAL_E2E_RUN_DIR ?? '/Users/montaser/projects/corex-customers/tajwal/qa/approval-routing-runs/2026-10-01-qp8'}/scripts/qa-run.sh`
const TARGET_DB = process.env.TAJWAL_E2E_EXPECTED_DB ?? 'tajwal_qa_e2e_qp8'
type SmokeToken = 'a1' | 'a2' | 'a13' | 'a14' | 'n1' | 't2' | 't2-manual' | 't2-u4-refusal' | 't2-route-probe' | 't16' | 'c1' | 'p11' | 'p2' | 'b1' | 'b2' | 't8'

function guardedQuery(sql: string): string {
  return execFileSync(QA_RUN, [
    'psql', '-X', '-q', '-A', '-t', '-F', '\t', '-v', 'ON_ERROR_STOP=1', '-c', sql,
  ], { cwd: WORKTREE, encoding: 'utf8' }).trim()
}

function guardedSetup(sql: string): void {
  guardedQuery(sql)
}

function oneValue(sql: string, description: string): string {
  const value = guardedQuery(sql)
  if (!value) throw new HarnessError('CONFIGURATION', `QP8 smoke setup could not resolve ${description}.`)
  return value
}

function safePipeValues(sql: string, description: string): string[] {
  const values = oneValue(sql, description).split('\t')
  if (values.some((value) => !value)) throw new HarnessError('CONFIGURATION', `QP8 smoke setup returned an incomplete ${description}.`)
  return values
}

function chainStations(clientCode: string): a14.ChainStationDraft[] {
  const json = oneValue(`SELECT COALESCE(json_agg(json_build_object(
      'role', r.name_ar,
      'kind', ast.station_kind,
      'required', ast.required,
      'mode', CASE WHEN ast.allows_dual THEN 'dual' WHEN ast.rotating THEN 'rotating' ELSE 'single' END,
      'sla', ast.turnaround_sla_hours
    ) ORDER BY ast.sequence), '[]'::json)::text
    FROM approval_chain ac
    JOIN approval_station ast ON ast.chain_id=ac.id
    JOIN role r ON r.id=ast.role_id
    WHERE ac.scope_kind='client'
      AND ac.scope_ref=(SELECT id FROM client WHERE name_ar='${clientNameForSeedKey(clientCode)}')
      AND ac.valid_from <= DATE '2026-08-01'
      AND (ac.valid_to IS NULL OR ac.valid_to >= DATE '2026-08-01')`, `chain topology for ${clientCode}`)
  const parsed = JSON.parse(json) as a14.ChainStationDraft[]
  if (parsed.length < 2) throw new HarnessError('CONFIGURATION', `QP8 smoke setup found no usable chain for ${clientCode}.`)
  return parsed
}

function deriveNoChain(clientCode: string, date: string): void {
  const target = `DATE '${date}'`
  const before = guardedQuery(`SELECT count(*) FROM approval_chain ac
    WHERE ac.scope_kind='client'
      AND ac.scope_ref=(SELECT id FROM client WHERE name_ar='${clientNameForSeedKey(clientCode)}')
      AND ac.valid_from <= ${target}
      AND (ac.valid_to IS NULL OR ac.valid_to >= ${target})`)
  if (before !== '0') {
    guardedSetup(`UPDATE approval_chain
      SET valid_to=${target} - 1
      WHERE id=(SELECT ac.id FROM approval_chain ac
        WHERE ac.scope_kind='client'
          AND ac.scope_ref=(SELECT id FROM client WHERE name_ar='${clientNameForSeedKey(clientCode)}')
          AND ac.valid_from < ${target}
          AND (ac.valid_to IS NULL OR ac.valid_to >= ${target})
        ORDER BY ac.valid_from DESC LIMIT 1)`)
  }
  const after = guardedQuery(`SELECT count(*) FROM approval_chain ac
    WHERE ac.scope_kind='client'
      AND ac.scope_ref=(SELECT id FROM client WHERE name_ar='${clientNameForSeedKey(clientCode)}')
      AND ac.valid_from <= ${target}
      AND (ac.valid_to IS NULL OR ac.valid_to >= ${target})`)
  if (after !== '0') throw new HarnessError('CONFIGURATION', `Could not derive a no-chain date for ${clientCode}.`)
}

function openDates(count: number): string[] {
  const json = oneValue(`SELECT COALESCE(json_agg(to_char(ds.sheet_date, 'YYYY-MM-DD') ORDER BY ds.sheet_date), '[]'::json)::text
    FROM (
      SELECT DISTINCT sheet_date FROM daily_sheet
      WHERE department_id=(SELECT d.id FROM department d JOIN site s ON s.id=d.site_id JOIN client c ON c.id=s.client_id
        WHERE c.name_ar='شركة مصانع الإسمنت — سمنترا' AND d.name_ar='الصيانة الكهربائية'
          AND daterange(d.opened_on,d.closed_on,'[)') @> DATE '2026-08-06' ORDER BY d.opened_on DESC,d.id LIMIT 1)
        AND sheet_date >= DATE '2026-08-06' AND sheet_date < DATE '2026-09-01'
        AND status='open' AND supervisor_signed_at IS NULL
      ORDER BY sheet_date LIMIT ${count}
    ) ds`, `open C01 smoke sheet date(s)`)
  const values = JSON.parse(json) as string[]
  if (values.length !== count) throw new HarnessError('CONFIGURATION', `QP8 smoke setup needs ${count} untouched open C01 daily sheet(s).`)
  return values
}

function workflowReason(): { label: string } {
  const label = oneValue("SELECT name_ar FROM reason_code WHERE domain='workflow' AND name_ar='الساعات لا تطابق كشف الموقع' AND retired_at IS NULL LIMIT 1", 'workflow rejection reason')
  return { label }
}

function ensureDerivedOpenPeriod(clientCode: string, departmentName: string, month: string): void {
  const existing = guardedQuery(`SELECT ap.status FROM accounting_period ap
    JOIN department d ON d.id=ap.department_id JOIN site s ON s.id=d.site_id
    JOIN client c ON c.id=s.client_id
    WHERE c.name_ar='${clientNameForSeedKey(clientCode)}' AND s.name_ar='سمنترا' AND d.name_ar='${departmentName}'
      AND daterange(d.opened_on,d.closed_on,'[)') @> to_date('${month}-01','YYYY-MM-DD') AND ap.year_month='${month}'
    ORDER BY d.opened_on DESC,d.id LIMIT 1`)
  if (!existing) {
    guardedSetup(`INSERT INTO accounting_period (id, legal_entity_id, department_id, year_month, status, reopened_count)
      SELECT gen_random_uuid()::text, d.legal_entity_id, d.id, '${month}', 'open', 0
      FROM department d JOIN site s ON s.id=d.site_id JOIN client c ON c.id=s.client_id
      WHERE c.name_ar='${clientNameForSeedKey(clientCode)}' AND s.name_ar='سمنترا' AND d.name_ar='${departmentName}'
        AND daterange(d.opened_on,d.closed_on,'[)') @> to_date('${month}-01','YYYY-MM-DD')
      ORDER BY d.opened_on DESC,d.id LIMIT 1
      ON CONFLICT (department_id, year_month) DO NOTHING`)
  }
  const status = guardedQuery(`SELECT ap.status FROM accounting_period ap
    JOIN department d ON d.id=ap.department_id JOIN site s ON s.id=d.site_id
    JOIN client c ON c.id=s.client_id
    WHERE c.name_ar='${clientNameForSeedKey(clientCode)}' AND s.name_ar='سمنترا' AND d.name_ar='${departmentName}'
      AND daterange(d.opened_on,d.closed_on,'[)') @> to_date('${month}-01','YYYY-MM-DD') AND ap.year_month='${month}'
    ORDER BY d.opened_on DESC,d.id LIMIT 1`)
  if (status !== 'open') throw new HarnessError('CONFIGURATION', `The derived payroll period for ${clientCode}/${departmentName}/${month} is not open.`)
}

function noChainT2Scope(): { date: string; site: string; department: string } {
  const json = oneValue(`SELECT json_build_object(
      'date', to_char(min(ar.entry_date), 'YYYY-MM-DD'),
      'site', s.name_ar,
      'department', d.name_ar
    )::text
    FROM department d
    JOIN site s ON s.id=d.site_id
    JOIN attendance_record ar ON ar.department_id=d.id
    WHERE s.client_id=(SELECT id FROM client WHERE name_ar='العطارات للطاقة')
      AND ar.entry_date >= DATE '2026-08-10' AND ar.entry_date < DATE '2026-09-01'
      AND NOT EXISTS (SELECT 1 FROM daily_sheet ds WHERE ds.department_id=d.id AND ds.sheet_date=ar.entry_date)
    GROUP BY s.name_ar, d.name_ar
    ORDER BY min(ar.entry_date), d.name_ar LIMIT 1`, `C07 no-chain T-2 scope`)
  const row = JSON.parse(json) as { date: string | null; site: string; department: string }
  if (!row.date) throw new HarnessError('CONFIGURATION', 'No C07 attendance day is available for the no-chain T-2 smoke.')
  return { date: row.date, site: row.site, department: row.department }
}

function ensureNoChainDailySheet(clientCode: string, input: { date: string; site: string; department: string }): void {
  // DERIVED fixture: T-2's signed-sheet list intentionally does not create a sheet for
  // an attendance day on every role/build. Materialise only this missing row on the
  // guarded QA DB so the UI can exercise the real ApprovalChainMissing refusal.
  guardedSetup(`INSERT INTO daily_sheet (id, legal_entity_id, site_id, department_id, sheet_date, status)
    SELECT gen_random_uuid()::text, d.legal_entity_id, d.site_id, d.id, DATE '${input.date}', 'open'
    FROM department d
    JOIN site s ON s.id=d.site_id
    JOIN client c ON c.id=s.client_id
    WHERE c.name_ar='${clientNameForSeedKey(clientCode)}' AND s.name_ar='${input.site}' AND d.name_ar='${input.department}'
      AND daterange(d.opened_on,d.closed_on,'[)') @> DATE '${input.date}'
      AND NOT EXISTS (SELECT 1 FROM daily_sheet existing WHERE existing.department_id=d.id AND existing.sheet_date=DATE '${input.date}')
      AND EXISTS (SELECT 1 FROM attendance_record ar WHERE ar.department_id=d.id AND ar.entry_date=DATE '${input.date}')
    ON CONFLICT (department_id, sheet_date) DO NOTHING`)
  const count = guardedQuery(`SELECT count(*) FROM daily_sheet ds
    JOIN department d ON d.id=ds.department_id
    JOIN site s ON s.id=d.site_id JOIN client c ON c.id=s.client_id
    WHERE c.name_ar='${clientNameForSeedKey(clientCode)}' AND s.name_ar='${input.site}' AND d.name_ar='${input.department}'
      AND daterange(d.opened_on,d.closed_on,'[)') @> DATE '${input.date}'
      AND ds.sheet_date=DATE '${input.date}' AND ds.status='open'`)
  if (count !== '1') throw new HarnessError('CONFIGURATION', `Could not materialise the derived no-chain T-2 sheet for ${clientCode}.`)
}

export async function runApprovalRoutingSmoke(token: SmokeToken): Promise<void> {
  const config = loadConfig()
  if (config.expectedDb !== TARGET_DB) throw new HarnessError('CONFIGURATION', 'QP8 approval-routing smoke requires the exact guarded QP8 database.')
  const health = await fetch(`${config.appUrl}/api/health`)
  if (!health.ok || health.headers.get('x-qa-upstream-port') !== String(config.apiPort)) throw new HarnessError('CONFIGURATION', 'QP8 app proxy is not connected to the configured API.')

  const browser = await launchBrowser(config)
  const contexts: BrowserContext[] = []
  const pages = new Map<string, Awaited<ReturnType<typeof loginAs>>>()
  const pageFor = async (userId: string, realm: 'staff' | 'external' = 'staff') => {
    const pageKey = `${realm}:${userId}`
    const existing = pages.get(pageKey)
    if (existing) return existing
    const context = await createContext(browser, { config, userId })
    contexts.push(context)
    const page = await loginAs(context, userId, config, realm)
    pages.set(pageKey, page)
    return page
  }

  try {
    const c01Labels = safePipeValues(`SELECT s.name_ar || E'\\t' || d.name_ar
      FROM department d JOIN site s ON s.id=d.site_id JOIN client c ON c.id=s.client_id
      WHERE c.name_ar='شركة مصانع الإسمنت — سمنترا' AND s.name_ar='سمنترا' AND d.name_ar='الصيانة الكهربائية'
        AND daterange(d.opened_on,d.closed_on,'[)') @> DATE '2026-08-01'
      ORDER BY d.opened_on DESC,d.id LIMIT 1`, 'C01 site and department labels')
    const [c01Site, c01Department] = c01Labels as [string, string]
    const managerRole = oneValue(`SELECT r.name_ar
      FROM approval_chain ac JOIN approval_station ast ON ast.chain_id=ac.id JOIN role r ON r.id=ast.role_id
      WHERE ac.scope_kind='client' AND ac.scope_ref=(SELECT id FROM client WHERE name_ar='شركة مصانع الإسمنت — سمنترا')
        AND ac.valid_to IS NULL AND ast.station_kind='custom' AND r.code='project_manager'
      ORDER BY ast.sequence LIMIT 1`, 'C01 project-manager station label')
    const siteManagerRole = oneValue(`SELECT r.name_ar
      FROM approval_chain ac JOIN approval_station ast ON ast.chain_id=ac.id JOIN role r ON r.id=ast.role_id
      WHERE ac.scope_kind='client' AND ac.scope_ref=(SELECT id FROM client WHERE name_ar='شركة مصانع الإسمنت — سمنترا')
        AND ac.valid_to IS NULL AND ast.station_kind='supervisor' AND r.code='site_manager'
      ORDER BY ast.sequence LIMIT 1`, 'C01 site-manager station label')
    const dates = token === 'c1' ? openDates(2) : token === 't16' ? openDates(3) : token === 't2' ? openDates(1) : []

    const started = Date.now()
    if (token === 'n1') {
      const [departmentId, sheetId] = safePipeValues(`SELECT d.id || E'\\t' || ds.id
        FROM daily_sheet ds JOIN department d ON d.id=ds.department_id
        JOIN site s ON s.id=d.site_id JOIN client c ON c.id=s.client_id
        WHERE c.name_ar='شركة مصانع الإسمنت — سمنترا' AND s.name_ar='سمنترا' AND d.name_ar='الصيانة الكهربائية'
          AND daterange(d.opened_on,d.closed_on,'[)') @> ds.sheet_date
          AND ds.sheet_date=DATE '2026-08-05' ORDER BY ds.id LIMIT 1`, 'N-1 staff arrival destination')
      const staff = await pageFor('U-140')
      const opened = await n1.followApprovalNotification(staff, {
        date: '2026-08-05', department: c01Department!, recipientRealm: 'staff',
        expectedSheetId: sheetId!, expectedDepartmentId: departmentId!,
      }, { config, evidence: 'shot', evidenceKey: 'n1-staff-arrival-t16' })
      if (opened.pathname !== '/attendance/approval-inbox' || !opened.urlSheetMatches || !opened.targetScreenVisible) {
        throw new Error(`N-1 staff arrival mismatch: pathname=${opened.pathname}; hasSheetId=${Boolean(opened.sheetIdFromUrl)}; sheetMatches=${opened.urlSheetMatches}; t16Visible=${opened.targetScreenVisible}`)
      }
    } else if (token === 'a1') {
      const admin = await pageFor('U-152')
      const clientName = 'عميل فحص QP8 C2'
      const exists = guardedQuery(`SELECT count(*) FROM client WHERE name_ar='${clientName}'`)
      if (exists === '0') {
        const created = await a1.createClient(admin, { nameAr: clientName, nameEn: 'QP8 C2 Action Smoke' }, { config })
        if (created.status < 200 || created.status >= 300) throw new Error('A-1 create client action failed')
      }
      if (guardedQuery(`SELECT count(*) FROM commercial_contract WHERE contract_number='C2-SMOKE-CONTRACT'`) === '0') {
        const contract = await a1.createCommercialContract(admin, { clientName, contractNumber: 'C2-SMOKE-CONTRACT', validFrom: '2026-01-01' }, { config })
        if (contract.status < 200 || contract.status >= 300) throw new Error('A-1 create commercial contract action failed')
      }
      const clients = await a1.readClients(admin, { config })
      if (!clients.some((row) => Object.values(row).includes(clientName))) throw new Error('A-1 smoke client is absent from the visible client list')
    } else if (token === 'a2') {
      const admin = await pageFor('U-152')
      const [site, department] = ['موقع فحص QP8 C2', 'قسم فحص QP8 C2']
      const clientName = 'عميل فحص QP8 C2'
      if (guardedQuery(`SELECT count(*) FROM site WHERE name_ar='${site}'`) === '0') {
        const created = await a2.createSite(admin, { client: clientName, nameAr: site }, { config })
        if (created.status < 200 || created.status >= 300) throw new Error('A-2 create site action failed')
      }
      const siteName = site
      const sites = await a2.readSites(admin, { config })
      if (!sites.some((row) => Object.values(row).includes(siteName))) throw new Error('A-2 smoke site is absent from the visible site list')
      if (guardedQuery(`SELECT count(*) FROM department WHERE site_id=(SELECT id FROM site WHERE name_ar='${site}') AND name_ar='${department}'`) === '0') {
        const created = await a2.createDepartment(admin, { site: siteName, nameAr: department, openedOn: '2026-01-01' }, { config })
        if (created.status < 200 || created.status >= 300) throw new Error('A-2 create department action failed')
      }
      const departments = await a2.readDepartments(admin, { site: siteName }, { config })
      if (!departments.some((row) => Object.values(row).includes(department))) throw new Error('A-2 smoke department is absent from the visible site departments')
    } else if (token === 'a13') {
      const admin = await pageFor('U-152')
      const roles = await a13.readRoleCatalog(admin, { config })
      if (!roles.some((row) => Object.values(row).some((value) => value.includes('site_manager')))) throw new Error('A-13 role catalog omits the site-manager role')
      const start = '2026-08-01'
      const reason = 'QP-8 Lane C2 — منح اختبار المسار والنطاق'
      if (guardedQuery(`SELECT count(*) FROM user_role ur JOIN user_account ua ON ua.id=ur.user_account_id JOIN role r ON r.id=ur.role_id WHERE ua.login='U-112' AND r.code='site_manager' AND ur.valid_from=DATE '${start}' AND ur.withdrawn_at IS NULL`) === '0') {
        const role = await a13.grantRole(admin, { login: 'U-112', role: 'مدير الموقع', validFrom: start, reason }, { config })
        if (role.status < 200 || role.status >= 300) throw new Error('A-13 grant role action failed')
      }
      if (guardedQuery(`SELECT count(*) FROM data_scope ds JOIN user_account ua ON ua.id=ds.user_account_id JOIN client c ON c.id=ds.scope_ref WHERE ua.login='U-112' AND ds.scope_kind='client' AND c.name_ar='المثلث الذهبي للخدمات اللوجستية' AND ds.valid_from=DATE '${start}' AND ds.withdrawn_at IS NULL`) === '0') {
        const scope = await a13.grantScope(admin, { login: 'U-112', scopeKind: 'client', scopeRef: 'CL-03', validFrom: start, reason }, { config })
        if (scope.status < 200 || scope.status >= 300) throw new Error('A-13 grant scope action failed')
      }
      if (guardedQuery(`SELECT count(*) FROM user_role ur JOIN user_account ua ON ua.id=ur.user_account_id JOIN role r ON r.id=ur.role_id WHERE ua.login='U-140' AND r.code='site_manager' AND ur.valid_from=DATE '${start}' AND ur.withdrawn_at IS NULL`) === '0') {
        const role = await a13.grantRole(admin, { login: 'U-140', role: 'مدير الموقع', validFrom: start, reason }, { config })
        if (role.status < 200 || role.status >= 300) throw new Error('A-13 carry-through role grant failed')
      }
      if (guardedQuery(`SELECT count(*) FROM data_scope ds JOIN user_account ua ON ua.id=ds.user_account_id JOIN client c ON c.id=ds.scope_ref WHERE ua.login='U-121' AND ds.scope_kind='client' AND c.name_ar='المثلث الذهبي للخدمات اللوجستية' AND ds.valid_from=DATE '${start}' AND ds.withdrawn_at IS NULL`) === '0') {
        const scope = await a13.grantScope(admin, { login: 'U-121', scopeKind: 'client', scopeRef: 'CL-03', validFrom: start, reason }, { config })
        if (scope.status < 200 || scope.status >= 300) throw new Error('A-13 preparer scope grant failed')
      }
      const grants = await a13.readUserGrants(admin, { login: 'U-112' }, { config })
      if (!grants.text.includes('مدير الموقع') || !grants.text.includes('المثلث الذهبي')) throw new Error('A-13 grants are not visible after the A-13 setup actions')
    } else if (token === 'a14') {
      const clientCode = 'CL-06'
      const validFrom = '2026-10-01'
      const client = oneValue(`SELECT name_ar FROM client WHERE name_ar='${clientNameForSeedKey(clientCode)}'`, 'A14 derived client label')
      const stations = chainStations(clientCode)
      deriveNoChain(clientCode, validFrom)
      const admin = await pageFor('U-152')
      const coverage = await a14.readClientsWithoutChain(admin, {}, { config })
      if (!coverage.rows.some((row) => row.text.includes(client))) throw new Error('A-14 derived no-chain client is absent from the coverage list')
      const detail = await a14.openClientChain(admin, client, { config })
      if (detail.versions.some((version) => version.text.includes('سارية حالياً'))) throw new Error('A-14 derived no-chain client still has a current chain version')
      const created = await a14.createChainVersion(admin, { client, valid_from: validFrom, stations, name: 'QP8 smoke chain' }, { config })
      if (created.status < 200 || created.status >= 300) throw new Error('A-14 chain creation failed')
      const edited = await a14.editStationInPlace(admin, { client, station: stations[2]!.role, change: { sla: 72 } }, { config })
      if (edited.status < 200 || edited.status >= 300) throw new Error('A-14 live station edit failed')
      const forked = await a14.forkWithChange(admin, {
        client,
        station: stations[1]!.role,
        valid_from: '2026-12-01',
        reason: 'اختبار تعديل ضوابط سلسلة الاعتماد',
        change: { required: true },
      }, { config })
      if (forked.status < 200 || forked.status >= 300) throw new Error('A-14 chain fork failed')
      process.stdout.write('UNSUPPORTED a14.endChain reason=no end-chain control or endpoint on build 3dcd8d4a\n')
    } else if (token === 't2') {
      const missing = noChainT2Scope()
      deriveNoChain('CL-07', missing.date)
      ensureNoChainDailySheet('CL-07', missing)
      const admin = await pageFor('U-152')
      const refused = await t2.expectApprovalChainMissing(admin, missing, { config })
      if (refused.code !== 'ApprovalChainMissing' || !/[\u0600-\u06FF]/.test(refused.message)) throw new Error('T-2 did not return the served Arabic ApprovalChainMissing message')
      const preparer = await pageFor('U-121')
      const date = dates[0]!
      const sheet = await t2.readDailySheet(preparer, { date, site: c01Site, department: c01Department }, { config })
      if (!sheet.rows.length) throw new Error('T-2 daily sheet read has no visible rows')
      await t2.readUnsignedDays(preparer, { date, site: c01Site, department: c01Department }, { config })
      const sent = await t2.signAndSend(preparer, { date, site: c01Site, department: c01Department, route: [managerRole] }, { config })
      if (sent.status < 200 || sent.status >= 300) throw new Error('T-2 sign-and-send failed')
      const noOriginReject = await t2.assertOriginCannotReject(preparer, { date, site: c01Site, department: c01Department }, { config, evidence: 'shot', evidenceKey: 't2-origin-no-reject' })
      if (noOriginReject.rejectControlCount !== 0) throw new Error('T-2 origin exposed a reject control')
      const strip = await t2.readApprovalStrip(preparer, { date, site: c01Site, department: c01Department }, { config })
      if (!strip.path) throw new Error('T-2 approval strip is empty after send')
    } else if (token === 't2-manual') {
      const [site, department] = safePipeValues(`SELECT s.name_ar || E'\\t' || d.name_ar
        FROM site s JOIN department d ON d.site_id=s.id
        WHERE s.name_ar='موقع فحص QP8 C2' AND d.name_ar='قسم فحص QP8 C2'`, 'C2 U4 T-2 scope')
      const date = '2026-08-03'
      const worker = oneValue(`SELECT p.name_ar FROM employment_contract ec
        JOIN person p ON p.id=ec.person_id JOIN department d ON d.id=ec.department_id
        WHERE d.name_ar='قسم فحص QP8 C2' AND ec.effective_from<=DATE '2026-08-03'
          AND (ec.effective_to IS NULL OR ec.effective_to>=DATE '2026-08-03')
        ORDER BY p.name_ar LIMIT 1`, 'C2 U4 employee with an active department contract')
      const reason = oneValue("SELECT name_ar FROM reason_code WHERE domain='attendance_correction' AND retired_at IS NULL AND requires_note=false ORDER BY name_ar LIMIT 1", 'C2 U4 manual-entry reason')
      const preparer = await pageFor('U-121')
      const sheetRowsBeforeManual = guardedQuery(`SELECT count(*) FROM daily_sheet ds JOIN department d ON d.id=ds.department_id
        WHERE d.name_ar='قسم فحص QP8 C2' AND ds.sheet_date=DATE '2026-08-03'`)
      // PD-673 R1: the day is typed as SEGMENT CLOCKS (08:00–09:30 — the same 1.5 h the
      // retired `seconds` body carried), because `POST /attendance/manual` no longer takes
      // a total and the T-2 row is the shared segment row.
      const created = await t2.createManualWorkerDay(preparer, { date, site: site!, department: department!, worker, clockIn: '08:00', clockOut: '09:30', reason }, { config, evidence: 'shot', evidenceKey: 'c2-u4-t2-manual' })
      if (created.status < 200 || created.status >= 300) throw new Error('T-2 preparer could not create the U4 manual worker-day')
      const sheetRowsAfterManual = guardedQuery(`SELECT count(*) FROM daily_sheet ds JOIN department d ON d.id=ds.department_id
        WHERE d.name_ar='قسم فحص QP8 C2' AND ds.sheet_date=DATE '2026-08-03'`)
      const materialised = await t2.materialiseDailySheetFromT2(preparer, { date, site: site!, department: department! }, { config, evidence: 'full', evidenceKey: 'c2-u4-materialised-sheet' })
      if (materialised.rowCount !== 1) throw new Error('T-2 did not materialise one U4 daily-sheet row')
      const sheetRowsAfterT2Get = guardedQuery(`SELECT count(*) FROM daily_sheet ds JOIN department d ON d.id=ds.department_id
        WHERE d.name_ar='قسم فحص QP8 C2' AND ds.sheet_date=DATE '2026-08-03'`)
      if (sheetRowsAfterT2Get !== '1') throw new Error('Exact T-2 department/day GET did not leave one U4 daily-sheet row')
      process.stdout.write(`ASSERT U4 daily-sheet rows before manual=${sheetRowsBeforeManual}, after manual=${sheetRowsAfterManual}, after exact T-2 GET=${sheetRowsAfterT2Get}\n`)
      const refused = await t2.expectApprovalChainMissing(preparer, { date, site: site!, department: department! }, { config, evidence: 'shot', evidenceKey: 'c2-u4-no-chain-refusal' })
      if (refused.code !== 'ApprovalChainMissing' || !/[\u0600-\u06FF]/.test(refused.message)) throw new Error('T-2 U4 sign did not return the served Arabic no-chain refusal')
    } else if (token === 't2-u4-refusal') {
      const [site, department] = safePipeValues(`SELECT s.name_ar || E'\\t' || d.name_ar
        FROM site s JOIN department d ON d.site_id=s.id
        WHERE s.name_ar='موقع فحص QP8 C2' AND d.name_ar='قسم فحص QP8 C2'`, 'C2 U4 T-2 scope')
      const date = '2026-08-03'
      const before = guardedQuery(`SELECT
        (SELECT count(*) FROM daily_sheet ds JOIN department d ON d.id=ds.department_id
          WHERE d.name_ar='قسم فحص QP8 C2' AND ds.sheet_date=DATE '${date}')::text || E'\\t' ||
        (SELECT count(*) FROM approval_instance ai JOIN daily_sheet ds ON ds.id=ai.daily_sheet_id
          JOIN department d ON d.id=ds.department_id WHERE d.name_ar='قسم فحص QP8 C2' AND ds.sheet_date=DATE '${date}')::text`)
      if (before !== '1\t0') throw new Error(`T-2 U4 requires one prepared daily sheet and no approval instance; got ${before}`)
      const preparer = await pageFor('U-121')
      const rows = await t2.readDailySheet(preparer, { date, site: site!, department: department! }, { config })
      if (!rows.rows.length) throw new Error('T-2 U4 prepared daily sheet has no visible attendance rows')
      const refused = await t2.expectApprovalChainMissing(preparer, { date, site: site!, department: department! }, { config, evidence: 'shot', evidenceKey: 'c2-u4-no-chain-refusal' })
      const after = guardedQuery(`SELECT
        (SELECT count(*) FROM daily_sheet ds JOIN department d ON d.id=ds.department_id
          WHERE d.name_ar='قسم فحص QP8 C2' AND ds.sheet_date=DATE '${date}')::text || E'\\t' ||
        (SELECT count(*) FROM approval_instance ai JOIN daily_sheet ds ON ds.id=ai.daily_sheet_id
          JOIN department d ON d.id=ds.department_id WHERE d.name_ar='قسم فحص QP8 C2' AND ds.sheet_date=DATE '${date}')::text`)
      if (refused.code !== 'ApprovalChainMissing' || !/[\u0600-\u06FF]/.test(refused.message)) throw new Error('T-2 U4 sign did not return the served Arabic no-chain refusal')
      if (after !== before) throw new Error(`T-2 U4 refusal changed the daily sheet or created an approval instance: before=${before} after=${after}`)
      process.stdout.write(JSON.stringify({ case: 'U4 prepared T-2 refusal', code: refused.code, message: refused.message, dailySheetsAndApprovalInstances: { before, after } }) + '\n')
    } else if (token === 't2-route-probe') {
      const [site, department] = safePipeValues(`SELECT s.name_ar || E'\\t' || d.name_ar
        FROM site s JOIN department d ON d.site_id=s.id JOIN client c ON c.id=s.client_id
        WHERE c.name_ar='المثلث الذهبي للخدمات اللوجستية' AND d.name_ar='المناولة'`, 'C2 required-station skip T-2 scope')
      const preparer = await pageFor('U-121')
      const opened = await t2.readDailySheet(preparer, { date: '2026-08-05', site: site!, department: department! }, { config, evidence: 'shot', evidenceKey: 'c2-required-skip-sheet' })
      if (!opened.rows.length) throw new Error('C2 required-station skip sheet has no visible attendance rows')
      const materialised = await t2.materialiseDailySheetFromT2(preparer, { date: '2026-08-05', site: site!, department: department! }, { config })
      if (materialised.rowCount !== 1) throw new Error('T-2 did not materialise one required-station skip daily-sheet row')
      const [sheetId, destinationStationId, destinationRole] = safePipeValues(`SELECT ds.id || E'\\t' || ast.id || E'\\t' || r.name_ar
        FROM site s JOIN department d ON d.site_id=s.id JOIN client c ON c.id=s.client_id
        JOIN daily_sheet ds ON ds.department_id=d.id AND ds.sheet_date=DATE '2026-08-05'
        JOIN approval_chain ac ON ac.scope_kind='client' AND ac.scope_ref=c.id AND ac.valid_to IS NULL
        JOIN approval_station ast ON ast.chain_id=ac.id AND ast.station_kind='custom'
        JOIN role r ON r.id=ast.role_id
        WHERE c.name_ar='المثلث الذهبي للخدمات اللوجستية' AND d.name_ar='المناولة' AND ast.sequence=3`, 'C2 required-station skip fixture')
      const probe = await t2.probeDirectInvalidNextStation(preparer, {
        date: '2026-08-05', site: site!, department: department!, sheetId: sheetId!,
        destinationStationId: destinationStationId!, destinationRole: destinationRole!,
      }, { config, evidence: 'shot', evidenceKey: 'c2-required-skip-422' })
      if (probe.status !== 422 || probe.code !== 'InvalidNextStation') throw new Error('Required-station skip was not refused as InvalidNextStation')
      process.stdout.write(JSON.stringify({ case: 'required-station skip', status: probe.status, code: probe.code, requiredDestination: destinationRole, offeredDestinations: probe.offered }) + '\n')
    } else if (token === 't16') {
      const prep = await pageFor('U-121')
      const internal = await pageFor('U-140')
      const batchActorLogin = oneValue(`SELECT ua.login
        FROM user_account ua
        JOIN user_role ur ON ur.user_account_id=ua.id
        JOIN role r ON r.id=ur.role_id
        JOIN role_permission rp ON rp.role_id=r.id
        JOIN permission p ON p.id=rp.permission_id
        JOIN data_scope ds ON ds.user_account_id=ua.id AND ds.scope_kind='client'
          AND ds.scope_ref=(SELECT id FROM client WHERE name_ar='شركة مصانع الإسمنت — سمنترا')
          AND ds.withdrawn_at IS NULL AND (ds.valid_to IS NULL OR ds.valid_to>=CURRENT_DATE)
        WHERE ua.status='active' AND r.code='site_manager' AND p.code='workflow.approval.batch'
        ORDER BY ua.login LIMIT 1`, 'C01 scoped site-manager batch approver')
      const [rejectDate, batchDate1, batchDate2] = dates as [string, string, string]
      await t2.signAndSend(prep, { date: rejectDate, site: c01Site, department: c01Department, route: [managerRole] }, { config })
      for (const date of [batchDate1, batchDate2]) {
        await t2.signAndSend(prep, { date, site: c01Site, department: c01Department, route: [siteManagerRole] }, { config })
      }
      const inbox = await t16.readInbox(internal, { department: c01Department, from: rejectDate, to: rejectDate }, { config })
      if (inbox.pendingCount < 1) throw new Error('T-16 inbox did not return the signed smoke sheet')
      const key = { date: rejectDate, department: c01Department }
      const opened = await t16.openSheet(internal, key, { config })
      if (!opened.detail || !opened.workers.length) throw new Error('T-16 open sheet did not return its details and workers')
      await t16.readPath(internal, key, { config })
      await t16.readHistory(internal, key, { config })
      await t16.readChanges(internal, key, { config })
      const rejected = await t16.reject(internal, { ...key, reason: workflowReason(), note: 'فحص مكتبة الإجراءات' }, { config })
      if (rejected.response.status < 200 || !rejected.returnsTo.includes('سيعود إلى')) throw new Error('T-16 rejection did not return its destination')
      const returned = await t16.openSheet(prep, key, { config })
      const worker = returned.workers[0]
      if (!worker) throw new Error('T-16 returned sheet has no worker to adjust')
      const workerName = worker.cells.person ?? worker.text
      const current = await t16.readReturnedSegments(prep, { ...key, worker: workerName }, { config })
      const segments = current.segments.map((segment) => ({ ...segment }))
      const targetIndex = segments.findIndex((segment) => {
        if (segment.starts_next_day || segment.ends_next_day || segment.out_at <= segment.in_at) return false
        const [hour, minute] = segment.in_at.split(':').map(Number)
        const next = hour! * 60 + minute! + 1
        const [endHour, endMinute] = segment.out_at.split(':').map(Number)
        return next < endHour! * 60 + endMinute!
      })
      if (targetIndex < 0) throw new HarnessError('SELECTOR_NOT_FOUND', 'T-16 returned worker had no daytime segment with a one-minute adjustment window.')
      const [hour, minute] = segments[targetIndex]!.in_at.split(':').map(Number)
      const next = hour! * 60 + minute! + 1
      segments[targetIndex]!.in_at = `${String(Math.floor(next / 60)).padStart(2, '0')}:${String(next % 60).padStart(2, '0')}`
      const correctionReason = oneValue("SELECT name_ar FROM reason_code WHERE domain='attendance_correction' AND retired_at IS NULL AND requires_note=false ORDER BY name_ar LIMIT 1", 'attendance correction reason label')
      await t16.editReturnedSegments(prep, {
        ...key,
        worker: workerName,
        segments,
        reason: correctionReason,
        note: 'تصحيح أوقات الحضور المعادة بعد مراجعة التسجيلات',
      }, { config })
      const resubmitted = await t16.resubmit(prep, { ...key, route: [managerRole] }, { config })
      if (resubmitted.status < 200) throw new Error('T-16 resubmission failed')
      await t16.readChanges(internal, key, { config })
      const approved = await t16.approve(internal, { ...key, route: 'final' }, { config })
      if (approved.status < 200) throw new Error('T-16 individual approval failed')
      const batchActor = await pageFor(batchActorLogin)
      const batchInbox = await t16.readInbox(batchActor, { department: c01Department, from: batchDate1, to: batchDate2 }, { config })
      if (batchInbox.pendingCount < 2) throw new Error('T-16 scoped site-manager inbox did not return both batch smoke sheets')
      const batch = await t16.batchApprove(batchActor, {
        sheets: [
          { date: batchDate1, department: c01Department },
          { date: batchDate2, department: c01Department },
        ],
        route: 'final',
        reason: 'فحص اعتماد الدفعة',
      }, { config })
      if (batch.status < 200) throw new Error('T-16 batch approval failed')
    } else if (token === 'c1') {
      const prep = await pageFor('U-121')
      const clientRep = await pageFor('p7-billing-review-cl-01', 'external')
      const [rejectDate, approveDate] = dates as [string, string]
      await t2.signAndSend(prep, { date: rejectDate, site: c01Site, department: c01Department, route: 'final' }, { config })
      await t2.signAndSend(prep, { date: approveDate, site: c01Site, department: c01Department, route: 'final' }, { config })
      const list = await c1.readClientSheets(clientRep, { date: rejectDate, department: c01Department }, { config })
      if (!list.rows.length) throw new Error('C-1 daily client sheet list is empty')
      await c1.assertNoEditControls(clientRep, { date: rejectDate, department: c01Department }, { config })
      await c1.readHistory(clientRep, { date: rejectDate, department: c01Department }, { config })
      const reasonRefusal = await c1.probeRejectWithoutReason(clientRep, { date: rejectDate, department: c01Department }, { config, evidence: 'shot', evidenceKey: 'c1-reject-without-reason' })
      if (!reasonRefusal.refused) throw new Error('C-1 rejection was not refused without a reason')
      const rejection = await c1.rejectSheet(clientRep, { date: rejectDate, department: c01Department, reason: workflowReason(), note: 'فحص مكتبة الإجراءات' }, { config })
      if (!rejection.returnsTo.includes('سيعود إلى')) throw new Error('C-1 rejection did not return its destination')
      const month = await c1.readClientSheets(clientRep, { month: rejectDate.slice(0, 7), department: c01Department }, { config })
      if (!month.rows.length) throw new Error('C-2 monthly client sheet list is empty')
      const approval = await c1.approveSheet(clientRep, { date: approveDate, department: c01Department, route: 'final' }, { config })
      if (approval.status < 200) throw new Error('C-1 final client approval failed')
      // PD-673 R4: the probe body is the from-to arm that survived on `PUT /attendance/{id}`
      // (no `to_seconds`, no `correction` kind). The 403 comes from the permission guard,
      // which runs before the body is validated — so these clocks are never evaluated and
      // the fixture no longer has to hand the action an hours figure.
      const [recordId, versionText, reasonCodeId] = safePipeValues(`SELECT ar.id || E'\\t' || ar.version || E'\\t' || (SELECT id FROM reason_code WHERE domain='attendance_correction' AND retired_at IS NULL ORDER BY name_ar LIMIT 1)
        FROM attendance_record ar
        WHERE ar.department_id=(SELECT d.id FROM department d JOIN site s ON s.id=d.site_id JOIN client c ON c.id=s.client_id
          WHERE c.name_ar='شركة مصانع الإسمنت — سمنترا' AND d.name_ar='الصيانة الكهربائية' AND daterange(d.opened_on,d.closed_on,'[)') @> DATE '${approveDate}'
          ORDER BY d.opened_on DESC,d.id LIMIT 1) AND ar.entry_date=DATE '${approveDate}'
        ORDER BY ar.id LIMIT 1`, 'C-1 external edit permission probe fixture')
      const editRefusal = await c1.probeEditApiForbidden(clientRep, {
        date: approveDate,
        department: c01Department,
        attendanceRecordId: recordId!,
        expectedVersion: Number(versionText),
        clockIn: '08:00',
        clockOut: '16:00',
        reasonCodeId: reasonCodeId!,
      }, { config, evidence: 'shot', evidenceKey: 'c1-edit-api-403' })
      if (editRefusal.status !== 403) throw new Error('External C-1 edit API was not refused with HTTP 403')
      process.stdout.write('ASSERT c1 external edit API HTTP 403; no attendance write accepted\n')
    } else if (token === 'p11') {
      ensureDerivedOpenPeriod('CL-01', 'الصيانة الكهربائية', '2026-08')
      const payroll = await pageFor('U-104')
      const readiness = await p11.readReadiness(payroll, { month: '2026-08', scope: c01Department }, { config })
      if (!readiness.status || !Array.isArray(readiness.approvalBlockers) || readiness.approvalBlockers.length === 0) throw new Error('P-11 readiness lacks approval blocker rows')
      if (readiness.approvalBlockers.some((row) => row.state === 'unknown' || row.workerCount === null)) throw new Error('P-11 approval blocker rows lack parsed state or worker count')
      if (readiness.approvalBlockers.some((row) => !row.entryDate || !row.clientNameAr || !row.departmentNameAr || !row.structuralReason)) throw new Error('P-11 approval blocker rows lack day, client, department or structural reason')
    } else if (token === 'p2') {
      ensureDerivedOpenPeriod('CL-01', 'الصيانة الكهربائية', '2026-08')
      const payroll = await pageFor('U-104')
      const refusal = await p2.startPayment(payroll, { month: '2026-08', scope: c01Department }, { config })
      if (!refusal.refused || refusal.code !== 'BlockingItems' || refusal.status !== 409) throw new Error('P-2 payment did not return the BlockingItems refusal')
      const details = refusal.details as { items?: unknown }
      if (!Array.isArray(details.items)) throw new Error('P-2 BlockingItems refusal has no details.items array')
    } else if (token === 'b1') {
      const contract = oneValue(`SELECT COALESCE(cc.contract_number, cl.name_ar || ' — من ' || cc.valid_from::text) FROM commercial_contract cc JOIN client cl ON cl.id=cc.client_id
        WHERE cl.name_ar='شركة مصانع الإسمنت — سمنترا' AND cc.valid_from <= DATE '2026-08-01'
          AND (cc.valid_to IS NULL OR cc.valid_to >= DATE '2026-08-01')
        ORDER BY cc.valid_from DESC LIMIT 1`, 'C01 billing contract code')
      const billing = await pageFor('U-104')
      const run = await b1.runBilling(billing, { contract, period: '2026-08' }, { config })
      if (!Number.isFinite(run.approval_incomplete) || !run.summary) throw new Error('B-1 run lacks its approval-incomplete summary')
    } else if (token === 'b2') {
      const contract = oneValue(`SELECT COALESCE(cc.contract_number, cl.name_ar || ' — من ' || cc.valid_from::text) FROM commercial_contract cc JOIN client cl ON cl.id=cc.client_id
        WHERE cl.name_ar='شركة مصانع الإسمنت — سمنترا' AND cc.valid_from <= DATE '2026-08-01'
          AND (cc.valid_to IS NULL OR cc.valid_to >= DATE '2026-08-01')
        ORDER BY cc.valid_from DESC LIMIT 1`, 'C01 invoice contract code')
      const billing = await pageFor('U-104')
      const preview = await b2.previewInvoice(billing, { contract, period: '2026-08' }, { config })
      if (!Array.isArray(preview.blockers)) throw new Error('B-2 invoice preview lacks blocker rows')
      const issue = await b2.issueInvoice(billing, { contract, period: '2026-08' }, { config })
      if (typeof issue.refused !== 'boolean' || (issue.refused && !issue.message)) throw new Error('B-2 invoice issue did not return a refusal or issue result')
    } else {
      const date = oneValue(`SELECT to_char(min(ds.sheet_date), 'YYYY-MM-DD')
        FROM daily_sheet ds JOIN department d ON d.id=ds.department_id JOIN site s ON s.id=d.site_id JOIN client c ON c.id=s.client_id
        WHERE c.name_ar='شركة مصانع الإسمنت — سمنترا' AND s.name_ar='سمنترا' AND d.name_ar='الصيانة الكهربائية'
          AND daterange(d.opened_on,d.closed_on,'[)') @> ds.sheet_date
          AND ds.status='open' AND ds.sheet_date>=DATE '2026-08-12'
          AND EXISTS (SELECT 1 FROM attendance_record ar WHERE ar.department_id=d.id AND ar.entry_date=ds.sheet_date
            AND NOT EXISTS (SELECT 1 FROM attendance_adjustment aa WHERE aa.attendance_record_id=ar.id))`, 'T8 empty-history smoke date')
      // PD-673 R8: the target below the day's own hours is a CUT, so the surviving kind is
      // `approved_reduction` — `correction` is retired and a raise would be a `discretion`
      // measured against BR-16's ceiling. R8 measures a reduction against the day's EFFECTIVE
      // segment seconds, so a legacy totals-only day (hours, no segments) is refused here by
      // the server's own rule; that refusal is a product answer, not a harness gap.
      const [alias, targetHours] = safePipeValues(`SELECT p.name_ar || E'\\t' || to_char((floor(GREATEST(COALESCE(ar.device_seconds,0)-900,0)::numeric/900)*900)/3600,'FM999990.00')
        FROM attendance_record ar JOIN person p ON p.id=ar.person_id
        WHERE ar.department_id=(SELECT d.id FROM department d JOIN site s ON s.id=d.site_id JOIN client c ON c.id=s.client_id
          WHERE c.name_ar='شركة مصانع الإسمنت — سمنترا' AND d.name_ar='الصيانة الكهربائية' AND daterange(d.opened_on,d.closed_on,'[)') @> DATE '${date}'
          ORDER BY d.opened_on DESC,d.id LIMIT 1) AND ar.entry_date=DATE '${date}'
          AND NOT EXISTS (SELECT 1 FROM attendance_adjustment aa WHERE aa.attendance_record_id=ar.id)
        ORDER BY p.name_ar LIMIT 1`, 'T8 worker and reduction target hours')
      const adjustmentReason = oneValue(`SELECT name_ar FROM reason_code WHERE domain='attendance_correction' AND retired_at IS NULL AND requires_note=false ORDER BY name_ar LIMIT 1`, 'T8 correction reason')
      const adjusted = await t8.createAdjustment(await pageFor('U-140'), {
        alias: alias!, date, siteName: c01Site, departmentName: c01Department,
        toHours: targetHours!, reasonText: adjustmentReason,
        note: 'فحص إجراء T-8 من المكتبة', kind: 'approved_reduction',
      }, { config })
      const persisted = await t8.readAdjustments(await pageFor('U-140'), { alias: alias!, date, siteName: c01Site, departmentName: c01Department }, { config })
      if (adjusted.status < 200 || adjusted.status >= 300 || !persisted.rows.length) throw new Error('T-8 adjustment did not persist from an initially empty history state')
    }
    process.stdout.write(`PASS ${token} ${Date.now() - started}ms\nSUMMARY 1/1 PASS\n`)
  } finally {
    for (const context of contexts) await closeContext(context)
    await browser.close()
  }
}
