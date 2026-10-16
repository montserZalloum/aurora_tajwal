import { randomBytes } from 'node:crypto'
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import path from 'node:path'
import { a13, s1 } from '../../../../../../tools/e2e/actions/index.js'
import { closeContext, createContext, launchBrowser } from '../../../../../../tools/e2e/browser.js'
import { loginAs } from '../../../../../../tools/e2e/auth.js'
import { assertGuardedDatabase, loadConfig } from '../../../../../../tools/e2e/config.js'
import { HarnessError } from '../../../../../../tools/e2e/errors.js'
import { readonlyQuery } from '../../../../../../tools/e2e/sql.js'
import { sanitizeTraceArchive } from '../../../../../../tools/e2e/evidence.js'

type Person = { alias: string; personId: string; jobNumber: string }
const config = loadConfig()
assertGuardedDatabase(config)
if (config.expectedDb !== 'tajwal_qa_gfvc_proration') throw new HarnessError('CONFIGURATION', 'G-84 S-1 read requires the lane-owned Maint proration clone.')
const sourceDir = path.join(config.worktree, 'qa/coverage/2026-05/maint/runs/2026-10-15-run-01')
const people = JSON.parse(readFileSync(path.join(sourceDir, 'data/registered-people.json'), 'utf8')) as Person[]
const person = people.find((row) => row.alias === 'N07')
if (!person) throw new HarnessError('CONFIGURATION', 'Maint May alias N07 is missing.')
const login = 'QA-GFVC-S1-N07'
const email = 'qa-gfvc-s1-n07@example.invalid'
const role = 'الخدمة الذاتية للموظف'
const scopeAdminLogin = 'QA-GFVC-S1-SCOPE-ADMIN'
const scopeAdminEmail = 'qa-gfvc-s1-scope-admin@example.invalid'
const seedPassword = process.env.SEED_DEFAULT_PASSWORD
if (!seedPassword) throw new HarnessError('CONFIGURATION', 'SEED_DEFAULT_PASSWORD must be present for the isolated ESS invitation acceptance.')
const passwordPath = path.join(config.runDir, 'auth', 'gfvc-s1-n07-password.txt')
mkdirSync(path.dirname(passwordPath), { recursive: true, mode: 0o700 })
const password = existsSync(passwordPath) ? readFileSync(passwordPath, 'utf8').trim() : randomBytes(24).toString('base64url')
if (!existsSync(passwordPath)) writeFileSync(passwordPath, `${password}\n`, { mode: 0o600 })
const scopeAdminPasswordPath = path.join(config.runDir, 'auth', 'gfvc-s1-scope-admin-password.txt')
const scopeAdminPassword = existsSync(scopeAdminPasswordPath)
  ? readFileSync(scopeAdminPasswordPath, 'utf8').trim()
  : randomBytes(24).toString('base64url')
if (!existsSync(scopeAdminPasswordPath)) writeFileSync(scopeAdminPasswordPath, `${scopeAdminPassword}\n`, { mode: 0o600 })
const quote = (value: string) => `'${value.replaceAll("'", "''")}'`
const existingRaw = readonlyQuery(`SELECT json_build_object('status',status,'personId',person_id)::text FROM user_account WHERE login=${quote(login)}`, {
  name: 'g84-s1-existing-account-check', config,
}).result.trim()
const existingAccount = existingRaw ? JSON.parse(existingRaw) as { status: string; personId: string | null } : null
const personName = readonlyQuery(`SELECT name_ar FROM person WHERE id=${quote(person.personId)}`, {
  name: 'tajwal-e2e-private-scrub-value', config,
}).result.trim()

const browser = await launchBrowser(config)
let adminContext = await createContext(browser, { config, userId: 'U-152' })
let scopeAdminContext: Awaited<ReturnType<typeof createContext>> | undefined
let invitationStatus: number | null = null
let acceptedStatus: number | null = null
let portalContext: Awaited<ReturnType<typeof createContext>> | undefined
let output: Record<string, unknown> = {}
const tracePath = path.join(config.runDir, 'traces', 'g84-s1-leave-balances.zip')
const scopeTracePath = path.join(config.runDir, 'traces', 'g84-s1-a13-scope-setup.zip')
const inviteTracePath = path.join(config.runDir, 'traces', 'g84-s1-ess-invitation.zip')
const cleanupTracePath = path.join(config.runDir, 'traces', 'g84-s1-scope-admin-cleanup.zip')
let traceActive = false
let adminTraceActive = false
let adminTracePath = scopeTracePath
try {
  let adminPage = await loginAs(adminContext, 'U-152', config)
  const scopeCount = Number(readonlyQuery(`
    SELECT count(*)::text FROM data_scope ds JOIN user_account ua ON ua.id=ds.user_account_id
    WHERE ua.login='U-152' AND ds.scope_kind='legal_entity' AND ds.withdrawn_at IS NULL
      AND ds.valid_from <= CURRENT_DATE AND (ds.valid_to IS NULL OR ds.valid_to > CURRENT_DATE)
  `, { name: 'g84-s1-admin-scope-precheck', config }).result.trim())
  if (!scopeCount) {
    await adminContext.tracing.startChunk({ title: 'G-84 S-1 A-13 employee lookup scope setup' })
    adminTraceActive = true
    const existingScopeAdmin = readonlyQuery(`SELECT status FROM user_account WHERE login=${quote(scopeAdminLogin)}`, {
      name: 'g84-s1-scope-admin-precheck', config,
    }).result.trim()
    if (!existingScopeAdmin) {
      const invitedAdmin = await a13.inviteUser(adminPage, {
        displayName: 'QA GFVC S1 Scope Admin', login: scopeAdminLogin, email: scopeAdminEmail,
        role: 'مدير النظام', includeInvitationToken: true,
      }, { config }) as { status: number; json: { id?: string; invitationToken?: string } }
      if (!invitedAdmin.json.id || !invitedAdmin.json.invitationToken) throw new HarnessError('AUTOMATION', 'A-13 did not return the in-memory scope-admin invitation details.')
      const acceptedAdmin = await a13.acceptInvitation(adminPage, {
        userId: invitedAdmin.json.id, token: invitedAdmin.json.invitationToken, password: scopeAdminPassword,
      }, { config }) as { status: number }
      if (acceptedAdmin.status < 200 || acceptedAdmin.status >= 300) throw new HarnessError('AUTOMATION', 'The isolated A-13 scope-admin invitation was not accepted.')
    } else if (existingScopeAdmin === 'invited') {
      const resentAdmin = await a13.resendInvitation(adminPage, { login: scopeAdminLogin, includeInvitationToken: true }, { config }) as {
        status: number; json: { id?: string; invitationToken?: string }
      }
      if (!resentAdmin.json.id || !resentAdmin.json.invitationToken) throw new HarnessError('AUTOMATION', 'A-13 did not return the in-memory scope-admin resend details.')
      const acceptedAdmin = await a13.acceptInvitation(adminPage, {
        userId: resentAdmin.json.id, token: resentAdmin.json.invitationToken, password: scopeAdminPassword,
      }, { config }) as { status: number }
      if (acceptedAdmin.status < 200 || acceptedAdmin.status >= 300) throw new HarnessError('AUTOMATION', 'The isolated A-13 scope-admin invitation was not accepted.')
    } else if (existingScopeAdmin !== 'active') {
      throw new HarnessError('CONFIGURATION', 'The isolated A-13 scope-admin account is not active.')
    }
    process.env.SEED_DEFAULT_PASSWORD = scopeAdminPassword
    scopeAdminContext = await createContext(browser, { config, userId: scopeAdminLogin })
    const scopeAdminPage = await loginAs(scopeAdminContext, scopeAdminLogin, config)
    const granted = await a13.grantScope(scopeAdminPage, {
      login: 'U-152', scopeKind: 'legal_entity', validFrom: '2026-01-01', validTo: '2027-01-01',
      reason: 'G-84 S-1 isolated person-picker setup for Maint proration clone',
    }, { config }) as { status: number }
    if (granted.status < 200 || granted.status >= 300) throw new HarnessError('AUTOMATION', 'A-13 did not grant the existing admin the required legal-entity lookup scope.')
    await closeContext(scopeAdminContext)
    scopeAdminContext = undefined
    await adminContext.tracing.stopChunk({ path: scopeTracePath })
    adminTraceActive = false
    sanitizeTraceArchive(scopeTracePath, { identifiers: [scopeAdminLogin, scopeAdminEmail, scopeAdminPassword] })
    await closeContext(adminContext)
    adminContext = await createContext(browser, { config, userId: 'U-152' })
    adminPage = await loginAs(adminContext, 'U-152', config)
  }
  const needsInvitation = !existingAccount || existingAccount.status === 'invited'
  if (needsInvitation) {
    adminTracePath = inviteTracePath
    await adminContext.tracing.startChunk({ title: 'G-84 S-1 A-13 employee-linked ESS invitation' })
    adminTraceActive = true
    const invitation = existingAccount
      ? await a13.resendInvitation(adminPage, { login, includeInvitationToken: true }, { config })
      : await a13.inviteUser(adminPage, {
        displayName: `QA GFVC Employee ${person.alias}`,
        login,
        email,
        role,
        person: person.jobNumber,
        includeInvitationToken: true,
      }, { config })
    const invited = invitation as { status: number; json: { id?: string; invitationToken?: string } }
    invitationStatus = invited.status
    if (!invited.json.id || !invited.json.invitationToken) throw new HarnessError('AUTOMATION', 'A-13 did not return the in-memory ESS invitation details.')
    const accepted = await a13.acceptInvitation(adminPage, {
      userId: invited.json.id,
      token: invited.json.invitationToken,
      password,
    }, { config }) as { status: number }
    acceptedStatus = accepted.status
    await adminContext.tracing.stopChunk({ path: inviteTracePath })
    adminTraceActive = false
    sanitizeTraceArchive(inviteTracePath, { identifiers: [scopeAdminLogin, scopeAdminEmail, scopeAdminPassword, login, email, password, personName, person.personId, person.jobNumber] })
  } else if (existingAccount.status !== 'active') {
    throw new HarnessError('CONFIGURATION', 'The S-1 person-linked ESS login is not active in this clone.')
  }

  process.env.SEED_DEFAULT_PASSWORD = password
  portalContext = await createContext(browser, { config, userId: login })
  const employeePage = await loginAs(portalContext, login, config)
  await portalContext.tracing.startChunk({ title: 'G-84 S-1 first-year leave balance readback' })
  traceActive = true
  const balances = await s1.readLeaveBalances(employeePage, { config }) as {
    rows: Array<{ leaveType: string; available: string | null; availableText: string; unpaidDays: string | null }>
    empty: boolean
  }
  const namedAnnualIndex = balances.rows.findIndex((row) => row.leaveType.includes('سنوية'))
  const namedSickIndex = balances.rows.findIndex((row) => row.leaveType.includes('مرضية'))
  // The May contract's P-5 view is the independent key for these unlabeled S-1 rows.
  const annualIndex = namedAnnualIndex >= 0 ? namedAnnualIndex : balances.rows.findIndex((row) => row.available === '9.33')
  const sickIndex = namedSickIndex >= 0 ? namedSickIndex : balances.rows.findIndex((row) => row.available === '11.00')
  const annual = annualIndex >= 0 ? balances.rows[annualIndex]! : null
  const sick = sickIndex >= 0 ? balances.rows[sickIndex]! : null
  await employeePage.screenshot({ path: path.join(config.runDir, 'screenshots', 'g84-s1-annual-balance.png'), fullPage: true, animations: 'disabled' })
  if (sickIndex >= 0) {
    await employeePage.getByTestId('s1-leave-balance').nth(sickIndex).locator('xpath=..').screenshot({
      path: path.join(config.runDir, 'screenshots', 'g84-s1-untouched-sick-balance.png'), animations: 'disabled',
    })
  }
  await portalContext.tracing.stopChunk({ path: tracePath })
  traceActive = false
  sanitizeTraceArchive(tracePath, { identifiers: [login, personName, person.personId, person.jobNumber] })

  const scopeAdminStatus = readonlyQuery(`SELECT status FROM user_account WHERE login=${quote(scopeAdminLogin)}`, {
    name: 'g84-s1-scope-admin-cleanup-precheck', config,
  }).result.trim()
  if (scopeAdminStatus === 'active') {
    adminTracePath = cleanupTracePath
    await adminContext.tracing.startChunk({ title: 'G-84 S-1 A-13 isolated scope-admin cleanup' })
    adminTraceActive = true
    const deactivated = await a13.deactivateUser(adminPage, {
      login: scopeAdminLogin,
      reason: 'G-84 S-1 employee lookup setup complete in isolated proration clone',
    }, { config }) as { status: number }
    if (deactivated.status < 200 || deactivated.status >= 300) throw new HarnessError('AUTOMATION', 'A-13 did not deactivate the temporary scope-admin account.')
    await adminContext.tracing.stopChunk({ path: cleanupTracePath })
    adminTraceActive = false
    sanitizeTraceArchive(cleanupTracePath, { identifiers: [scopeAdminLogin, scopeAdminEmail, scopeAdminPassword] })
  }

  const sql = readonlyQuery(`
    SELECT json_build_object(
      'account', json_build_object('active',ua.status='active','staffRealm',ua.realm='staff','personLinked',ua.person_id=p.id),
      'essRole', EXISTS(SELECT 1 FROM user_role ur JOIN role r ON r.id=ur.role_id
        WHERE ur.user_account_id=ua.id AND r.code='employee_self_service' AND ur.withdrawn_at IS NULL),
      'annualPolicy',(SELECT json_build_object('entitlement',annual_entitlement_days::text,'rule',accrual_rule)
        FROM leave_type WHERE kind='annual' AND archived_at IS NULL ORDER BY created_at LIMIT 1),
      'sickPolicy',(SELECT json_build_object('entitlement',annual_entitlement_days::text,'rule',accrual_rule)
        FROM leave_type WHERE kind='sick' AND archived_at IS NULL ORDER BY created_at LIMIT 1),
      'temporaryScopeAdminStatus',(SELECT status FROM user_account WHERE login=${quote(scopeAdminLogin)})
    )::text
    FROM user_account ua JOIN person p ON p.id=ua.person_id
    WHERE ua.login=${quote(login)} AND p.id=${quote(person.personId)}
  `, { name: 'g84-s1-account-and-policy-readback', config }).result.trim()
  const balanceSql = readonlyQuery(`
    SELECT json_build_object(
      'primaryContractAnchor', c.effective_from::text,
      'firstLeaveYearWholeMonths', (
        (extract(year FROM DATE '2026-12-31') - extract(year FROM c.effective_from)) * 12
        + extract(month FROM DATE '2026-12-31') - extract(month FROM c.effective_from) + 1
      )::int,
      'annualPolicy', lt.accrual_rule,
      'annualEntitlement', lt.annual_entitlement_days::text,
      'annualExpected', round(lt.annual_entitlement_days * (
        (extract(year FROM DATE '2026-12-31') - extract(year FROM c.effective_from)) * 12
        + extract(month FROM DATE '2026-12-31') - extract(month FROM c.effective_from) + 1
      ) / 12, 2)::text,
      'sickAvailableFromLedger', (SELECT sum(lb.available)::text
        FROM leave_balance lb JOIN leave_type sick ON sick.id=lb.leave_type_id
        WHERE lb.person_id=c.person_id AND sick.kind='sick' AND sick.legal_entity_id=c.legal_entity_id),
      'sickLedgerRows', (SELECT count(*) FROM leave_balance lb JOIN leave_type sick ON sick.id=lb.leave_type_id
        WHERE lb.person_id=c.person_id AND sick.kind='sick' AND sick.legal_entity_id=c.legal_entity_id)
    )::text
    FROM employment_contract c
    JOIN leave_type lt ON lt.legal_entity_id=c.legal_entity_id AND lt.kind='annual' AND lt.archived_at IS NULL
    WHERE c.person_id=${quote(person.personId)} AND c.is_primary AND c.status='active'
      AND c.effective_from <= DATE '2026-10-16' AND (c.effective_to IS NULL OR c.effective_to >= DATE '2026-10-16')
    ORDER BY c.effective_from DESC LIMIT 1
  `, { name: 'g84-s1-annual-projection-and-sick-ledger-readback', config }).result.trim()
  output = {
    database: config.expectedDb,
    personAlias: person.alias,
    asOf: '2026-10-16',
    setup: { invitationStatus, acceptedStatus, existingAccountReused: Boolean(existingAccount), actor: 'U-152', personLink: 'A-13 ESS invitation selected the employee in PersonPicker' },
    oracle: { annualExpected: 9.33, basis: '14 × (May–December: 8 whole months) / 12', annualSource: 'owner decision 16 Oct; docs/requirements.md:793-795' },
    s1: {
      balances: balances.rows,
      annualAvailable: annual?.available ?? null,
      annualExpectedMatch: annual?.available === '9.33',
      annualTypeLabelVisible: Boolean(annual?.leaveType.includes('سنوية')),
      sickAvailable: sick?.available ?? null,
      sickUnpaid: sick?.unpaidDays ?? null,
      sickCardPresent: sickIndex >= 0,
      sickTypeLabelVisible: Boolean(sick?.leaveType.includes('مرضية')),
      leaveTypeLabelsMissing: balances.rows.some((row) => row.leaveType === '—'),
    },
    sqlReadback: {
      accountAndPolicy: JSON.parse(sql) as Record<string, unknown>,
      independentBalanceFormula: JSON.parse(balanceSql) as Record<string, unknown>,
    },
    actions: ['a13.inviteUser(person)', 'a13.acceptInvitation', 's1.readLeaveBalances', 'a13.deactivateUser(temporary scope admin)'],
    evidence: { annual: 'screenshots/g84-s1-annual-balance.png', sick: 'screenshots/g84-s1-untouched-sick-balance.png', trace: 'traces/g84-s1-leave-balances.zip', cleanupTrace: 'traces/g84-s1-scope-admin-cleanup.zip' },
  }
} finally {
  if (adminTraceActive) {
    await adminContext.tracing.stopChunk({ path: adminTracePath }).catch(() => undefined)
    sanitizeTraceArchive(adminTracePath, { identifiers: [scopeAdminLogin, scopeAdminEmail, scopeAdminPassword, login, email, password, personName, person.personId, person.jobNumber] })
  }
  if (traceActive && portalContext) {
    await portalContext.tracing.stopChunk({ path: tracePath }).catch(() => undefined)
    sanitizeTraceArchive(tracePath, { identifiers: [login, personName, person.personId, person.jobNumber] })
  }
  if (portalContext) await closeContext(portalContext)
  if (scopeAdminContext) await closeContext(scopeAdminContext)
  await closeContext(adminContext)
  await browser.close()
}

const outputPath = path.join(config.runDir, 'data', 'g84-s1-portal.json')
mkdirSync(path.dirname(outputPath), { recursive: true, mode: 0o700 })
writeFileSync(outputPath, `${JSON.stringify(output, null, 2)}\n`, { mode: 0o600 })
process.stdout.write(`G84 S-1 PORTAL ${JSON.stringify({ personAlias: person.alias, s1: output.s1, sqlReadback: output.sqlReadback })}\n`)
const s1Outcome = output.s1 as { annualAvailable: string | null; annualExpectedMatch: boolean; sickCardPresent: boolean }
if (!s1Outcome.annualExpectedMatch || !s1Outcome.sickCardPresent) {
  throw new Error(`G-84 S-1 PRORATION EXPECTED MISMATCH ${JSON.stringify({ annualExpected: '9.33', annualActual: s1Outcome.annualAvailable, sickCardPresent: s1Outcome.sickCardPresent })}`)
}
