import { execFileSync } from 'node:child_process'
import { readFileSync, mkdirSync, writeFileSync } from 'node:fs'
import path from 'node:path'
import { closeContext, createContext, launchBrowser } from '../../../../tools/e2e/browser.js'
import { loadConfig } from '../../../../tools/e2e/config.js'
import { loginAs } from '../../../../tools/e2e/auth.js'
import { readonlyQuery } from '../../../../tools/e2e/sql.js'
import { a1, a2, a5, a6, a7, a11, a13, a14, a15, a18, a21, e2, e3, e7, e9, r1, r2, r5 } from '../../../../tools/e2e/actions/index.js'

type CohortEmployee = {
  alias: string; salary_row: number; monthly_salary: string; required_hours: string
  attendance_type: 'شهري' | 'شفتات' | 'يوميات'; pattern: string; job_title: string; job_title_code: string
  channel: 'cash' | 'bank'; personal_allowance: string | null; daily_rate: string
}
type CohortFile = { employees: CohortEmployee[] }
type PersonState = { jobNumber: string; personId: string; displayName: string; contractId: string }

const config = loadConfig()
const runDir = path.resolve(config.worktree, 'qa/coverage/2026-07/phosphate/runs/2026-10-10-run-02-prep')
const guardPath = path.join(runDir, 'scripts/guard-db.sh')
const cohort = JSON.parse(readFileSync(path.join(runDir, 'data/cohort-inputs.json'), 'utf8')) as CohortFile
const expectedAliases = ['E04','E05','E12','E16','E18','E20','E25','E27','E37','E39','E40']
const actualAliases = cohort.employees.map((employee) => employee.alias).sort()
if (JSON.stringify(actualAliases) !== JSON.stringify(expectedAliases)) throw new Error('Sanitized cohort aliases do not match the Run-02 selection.')
if (!config.expectedDb || !['tajwal_qa_phos_run02','tajwal_qa_phos_run02_proof'].includes(config.expectedDb)) throw new Error('World setup refuses an unallowlisted Run-02 working/proof database.')

const clientCode = 'PHOSPHATE'
const clientName = 'شركة مناجم الفوسفات الأردنية'
const contractCode = 'PHOSPHATE-2026'
const siteCode = 'PH-001'
const siteName = 'الفوسفات — الشيدية'
const departmentCode = 'PHOSPHATE'
const departmentName = 'الفوسفات'
const workaroundScope = 'WORKAROUND: p0 seed has no data_scope rows'
const pendingHireDate = 'WORKAROUND: workbook has no hire date; client input C17 pending'
const steps: Array<{ step: string; actor: string; status: 'PASS' | 'SKIP'; readback: string }> = []
const people = new Map<string, PersonState>()

function guardUi(): void {
  execFileSync('bash', [guardPath, '--api', '--app'], { stdio: 'inherit', env: process.env })
}
function sqlValue(sql: string, name: string): string {
  return readonlyQuery(sql, { name, config }).result.trim()
}
function sqlCount(sql: string, name: string): number {
  const value = Number(sqlValue(sql, name))
  if (!Number.isFinite(value)) throw new Error(`Readback ${name} was not numeric.`)
  return value
}
function record(step: string, actor: string, status: 'PASS' | 'SKIP', readback: string) {
  steps.push({ step, actor, status, readback })
  process.stdout.write(`${status} ${step} actor=${actor} readback=${readback}\n`)
}
function assertActionStatus(value: unknown, step: string) {
  const status = value && typeof value === 'object' ? (value as { status?: unknown }).status : undefined
  if (typeof status === 'number' && (status < 200 || status >= 300)) throw new Error(`${step} returned HTTP ${status}.`)
}
async function uiStep<T>(step: string, actor: string, action: () => Promise<T>): Promise<T> {
  guardUi()
  process.stdout.write(`START ${step} actor=${actor}\n`)
  const started = Date.now()
  try {
    const result = await action()
    assertActionStatus(result, step)
    process.stdout.write(`DONE ${step} actor=${actor} elapsedMs=${Date.now() - started}\n`)
    return result
  } catch (error) {
    process.stdout.write(`FAIL ${step} actor=${actor} elapsedMs=${Date.now() - started}\n`)
    throw error
  }
}
function readback(step: string, actor: string, sql: string, name: string, expected: (value: string) => boolean) {
  const value = sqlValue(sql, name)
  if (!expected(value)) throw new Error(`Setup readback failed: ${step}.`)
  record(step, actor, 'PASS', value)
  return value
}
async function ensureLookup(step: string, actor: string, countSql: string, countName: string, create: () => Promise<unknown>, verifySql: string, verifyName: string) {
  const before = sqlCount(countSql, `${countName}-before`)
  if (before === 0) await uiStep(step, actor, create)
  const after = sqlValue(verifySql, verifyName)
  if (!after || after === '0') throw new Error(`Setup readback failed: ${step}.`)
  record(step, actor, before ? 'SKIP' : 'PASS', after)
}

if (sqlCount("SELECT count(*) FROM person", 'world-setup-fresh-person-count') !== 0 || sqlCount("SELECT count(*) FROM client", 'world-setup-fresh-client-count') !== 0) {
  throw new Error('World setup only runs on a fresh p0 database; refusing a partial/manual rerun.')
}

const browser = await launchBrowser(config)
const adminContext = await createContext(browser, { config, userId: 'U-152' })
const hrContext = await createContext(browser, { config, userId: 'U-133' })
const projectContext = await createContext(browser, { config, userId: 'U-140' })
const payrollContext = await createContext(browser, { config, userId: 'U-104' })
try {
  guardUi()
  const admin = await loginAs(adminContext, 'U-152', config)
  guardUi()
  const hr = await loginAs(hrContext, 'U-133', config)
  guardUi()
  const project = await loginAs(projectContext, 'U-140', config)
  guardUi()
  const payroll = await loginAs(payrollContext, 'U-104', config)

  await ensureLookup('A-1 client', 'U-152', `SELECT count(*) FROM client WHERE code='${clientCode}'`, 'world-client',
    () => a1.createClient(admin, { code: clientCode, nameAr: clientName, nameEn: clientName }, { config }),
    `SELECT count(*) FROM client WHERE code='${clientCode}'`, 'world-client-readback')
  await ensureLookup('A-1 commercial contract', 'U-152', `SELECT count(*) FROM commercial_contract WHERE code='${contractCode}'`, 'world-commercial-contract',
    () => a1.createCommercialContract(admin, { clientCode, code: contractCode, validFrom: '2026-01-01', validTo: '2026-12-31' }, { config }),
    `SELECT count(*) FROM commercial_contract WHERE code='${contractCode}'`, 'world-commercial-contract-readback')
  await ensureLookup('A-2 site', 'U-152', `SELECT count(*) FROM site WHERE code='${siteCode}'`, 'world-site',
    () => a2.createSite(admin, { client: clientCode, code: siteCode, nameAr: siteName, nameEn: siteName }, { config }),
    `SELECT count(*) FROM site WHERE code='${siteCode}'`, 'world-site-readback')
  await ensureLookup('A-2 department', 'U-152', `SELECT count(*) FROM department WHERE code='${departmentCode}'`, 'world-department',
    () => a2.createDepartment(admin, { site: siteCode, code: departmentCode, nameAr: departmentName, nameEn: departmentName, openedOn: '2026-07-01' }, { config }),
    `SELECT count(*) FROM department WHERE code='${departmentCode}'`, 'world-department-readback')

  readback('p0 scope-gap confirmation', 'U-152', `SELECT count(*) FROM data_scope`, 'scope-gap-zero-readback', (value) => value === '0')

  const scopeGrants = [
    { login: 'U-140', kind: 'legal_entity' as const }, { login: 'U-140', kind: 'site' as const, ref: siteCode },
    { login: 'U-121', kind: 'legal_entity' as const }, { login: 'U-121', kind: 'site' as const, ref: siteCode },
    { login: 'U-112', kind: 'legal_entity' as const }, { login: 'U-112', kind: 'department' as const, ref: departmentCode },
    { login: 'U-133', kind: 'legal_entity' as const }, { login: 'U-133', kind: 'site' as const, ref: siteCode },
    { login: 'U-104', kind: 'legal_entity' as const }, { login: 'U-104', kind: 'site' as const, ref: siteCode },
  ]
  for (const grant of scopeGrants) {
    const ref = grant.kind === 'legal_entity' ? 'default_legal_entity_id()' : `(SELECT id FROM ${grant.kind} WHERE code='${grant.ref}')`
    const where = `ua.login='${grant.login}' AND ds.scope_kind='${grant.kind}' AND ds.scope_ref=${ref} AND ds.valid_from=DATE '2026-07-01' AND ds.withdrawn_at IS NULL`
    const before = sqlCount(`SELECT count(*) FROM data_scope ds JOIN user_account ua ON ua.id=ds.user_account_id WHERE ${where}`, `scope-${grant.login}-${grant.kind}-before`)
    if (before === 0) await uiStep(`A-13 ${grant.login} ${grant.kind} scope`, 'U-152', () => a13.grantScope(admin, {
      login: grant.login, scopeKind: grant.kind, ...(grant.ref ? { scopeRef: grant.ref } : {}), validFrom: '2026-07-01', reason: workaroundScope,
    }, { config }))
    readback(`A-13 ${grant.login} ${grant.kind} scope`, 'U-152', `SELECT count(*) FROM data_scope ds JOIN user_account ua ON ua.id=ds.user_account_id WHERE ${where}`, `scope-${grant.login}-${grant.kind}-readback`, (value) => value === '1')
  }
  const jobTitlesByCode = new Map<string, string>()
  for (const employee of cohort.employees) {
    const prior = jobTitlesByCode.get(employee.job_title_code)
    if (prior && prior !== employee.job_title) throw new Error(`Run-02 title code ${employee.job_title_code} maps to multiple source titles.`)
    jobTitlesByCode.set(employee.job_title_code, employee.job_title)
  }
  const jobTitles = [...jobTitlesByCode.entries()].sort(([left], [right]) => left.localeCompare(right))
  if (jobTitles.length !== 9 || jobTitles.some(([code], index) => code !== `PH-JT-${String(index + 1).padStart(2, '0')}`)) {
    throw new Error('Run-02 job-title codes must match the nine Run-01 source titles PH-JT-01 through PH-JT-09.')
  }
  for (const [code, nameAr] of jobTitles) {
    await ensureLookup(`A-5 job title ${code}`, 'U-133', `SELECT count(*) FROM job_title WHERE code='${code}' AND archived_at IS NULL`, `title-${code}`,
      () => a5.createJobTitle(hr, { code, nameAr }, { config }),
      `SELECT count(*) FROM job_title WHERE code='${code}' AND archived_at IS NULL`, `title-${code}-readback`)
  }
  const banks = [['PH-BANK-HOUSING','بنك الاسكان'],['PH-BANK-ARABI','البنك العربي'],['PH-BANK-ARABIC','بنك العربي']] as const
  for (const [code, nameAr] of banks) await ensureLookup(`A-6 bank ${code}`, 'U-152', `SELECT count(*) FROM bank WHERE code='${code}' AND archived_at IS NULL`, `bank-${code}`,
    () => a6.createLookup(admin, { domain: 'banks', label: 'البنوك', nameLabel: 'البنك', code, nameAr }, { config }),
    `SELECT count(*) FROM bank WHERE code='${code}' AND archived_at IS NULL`, `bank-${code}-readback`)

  const annualTiers = [{ fromDay: 1, toDay: null, percentage: '100.00', conditionKind: 'none' as const, evidenceRequired: false }]
  const sickTiers = [
    { fromDay: 1, toDay: 14, percentage: '100.00', conditionKind: 'none' as const, evidenceRequired: false },
    { fromDay: 15, toDay: 28, percentage: '100.00', conditionKind: 'hospitalised' as const, evidenceRequired: true },
    { fromDay: 15, toDay: 28, percentage: '50.00', conditionKind: 'medical_committee' as const, evidenceRequired: true },
  ]
  for (const [code, name, tiers] of [
    ['ANNUAL','إجازة سنوية',annualTiers], ['SICK','إجازة مرضية',sickTiers],
  ] as const) {
    const before = sqlCount(`SELECT count(*) FROM leave_type WHERE code='${code}' AND archived_at IS NULL`, `leave-type-${code}-before`)
    if (before === 0) await uiStep(`A-7 ${code} leave type and complete tiers`, 'U-133', () => a7.createType(hr, {
      code, name, annualEntitlement: '14', accrualRule: code === 'ANNUAL' ? 'annual_grant' : 'monthly_pro_rata',
      windowKind: 'per_contract_year', carriesOver: true, expiresWithContractYear: false,
      requiresDocument: code === 'SICK', tiers,
    }, { config }))
    const typeCount = sqlCount(`SELECT count(*) FROM leave_type WHERE code='${code}' AND archived_at IS NULL`, `leave-type-${code}-readback`)
    if (typeCount !== 1) throw new Error(`A-7 ${code} type was not saved.`)
    const readTiers = async () => await uiStep(`A-7 read ${code} leave tiers`, 'U-133', () => a7.readTypeTiers(hr, { typeCode: code }, { config })) as {
      tiers?: Array<{ fromDay: number; toDay: number | null; percentage: string; conditionKind: string; evidenceRequired: boolean }>
    }
    const matchesSchedule = (saved: Awaited<ReturnType<typeof readTiers>>['tiers']) => JSON.stringify(saved?.map((tier) => ({
      fromDay: tier.fromDay, toDay: tier.toDay, percentage: tier.percentage,
      conditionKind: tier.conditionKind, evidenceRequired: tier.evidenceRequired,
    }))) === JSON.stringify(tiers.map((tier) => ({
      fromDay: tier.fromDay, toDay: tier.toDay, percentage: tier.percentage,
      conditionKind: tier.conditionKind ?? 'none', evidenceRequired: tier.evidenceRequired ?? false,
    })))
    let tierRows = await readTiers()
    const alreadyMatched = matchesSchedule(tierRows.tiers)
    if (!alreadyMatched) {
      await uiStep(`A-7 set ${code} complete tier schedule`, 'U-133', () => a7.saveTypeTiers(hr, {
        typeCode: code, tiers, replaceExisting: true,
      }, { config }))
      tierRows = await readTiers()
    }
    const tierCount = tierRows.tiers?.length ?? 0
    if (tierCount !== tiers.length || !matchesSchedule(tierRows.tiers)) throw new Error(`A-7 ${code} tier readback did not match the complete schedule.`)
    record(`A-7 ${code} complete tier schedule`, 'U-133', before && alreadyMatched ? 'SKIP' : 'PASS', `${typeCount} type; ${tierCount} tiers`)
  }

  const profileRows = await uiStep('A-11 read site profiles', 'U-104', () => a11.readProfiles(payroll, { config })) as Array<{ code: string; text: string }>
  const phosphateProfile = profileRows.find((profile) => profile.code === 'PHOSPHATE')
  if (!phosphateProfile) throw new Error('A-11 p0 profile PHOSPHATE is missing.')
  const profileAssigned = sqlCount(`SELECT count(*) FROM site s WHERE s.code='${siteCode}' AND s.profile_id IS NOT NULL`, 'profile-existing-readback')
  if (profileAssigned === 0) await uiStep('A-11 activate PHOSPHATE site profile', 'U-104', () => a11.applyProfileToSite(payroll, {
    profile: phosphateProfile.code, site: siteCode, reason: 'Run-02 site profile activation from p0 catalogue.',
  }, { config }))
  readback('A-11 PHOSPHATE profile activation', 'U-152', `SELECT count(*) FROM site s JOIN site_profile sp ON sp.id=s.profile_id WHERE s.code='${siteCode}' AND sp.code='PHOSPHATE'`, 'profile-readback', (value) => value === '1')

  const otReasons = await uiStep('A-21 read overtime reasons', 'U-152', () => a21.listReasonCodes(admin, { domain: 'overtime_authorization' }, { config })) as Array<Record<string, unknown>>
  if (!otReasons.some((row) => Object.values(row).includes('OT-01'))) await uiStep('A-21 create OT-01 reason', 'U-152', () => a21.addReasonCode(admin, {
    domain: 'overtime_authorization', code: 'OT-01', nameAr: 'عمل إضافي معتمد من العميل', nameEn: 'Customer approved overtime', requiresNote: true,
  }, { config }))
  readback('A-21 OT-01 reason', 'U-152', `SELECT count(*) FROM reason_code WHERE domain='overtime_authorization' AND code='OT-01'`, 'ot-reason-readback', (value) => value === '1')

  await ensureLookup('A-6 negative settlement category C16', 'U-152', `SELECT count(*) FROM settlement_category WHERE code='PHOS-C16-OTHER-DEDUCTION'`, 'c16-category',
    () => a6.createLookup(admin, { domain: 'settlement-categories', label: 'فئات التسويات', nameLabel: 'الفئة', code: 'PHOS-C16-OTHER-DEDUCTION', nameAr: 'استقطاع آخر', sign: '-1' }, { config }),
    `SELECT sign::text FROM settlement_category WHERE code='PHOS-C16-OTHER-DEDUCTION'`, 'c16-category-sign-readback')

  const repLogin = 'U-171b'
  const repCount = sqlCount(`SELECT count(*) FROM user_account WHERE login='${repLogin}'`, 'client-rep-existing')
  let repId = ''
  if (repCount === 0) {
    const invited = await uiStep('A-18 invite client representative U-171b', 'U-152', () => a18.inviteClientRepresentative(admin, {
      client: clientName, displayName: repLogin, email: 'U-171b@qa.test', includeInvitationToken: true,
    }, { config })) as { userId?: string; invitationToken?: string }
    if (!invited.userId || !invited.invitationToken) throw new Error('A-18 did not return an in-memory invitation for U-171b.')
    repId = invited.userId
    const invitedPassword = process.env.INVITED_USER_PASSWORD
    if (!invitedPassword || invitedPassword.length < 12) throw new Error('Separate INVITED_USER_PASSWORD is missing or too short.')
    const inviteContext = await createContext(browser, { config })
    try {
      const invitePage = await inviteContext.newPage()
      await uiStep('A-18 activate U-171b with invited password', 'U-171b', () => a13.acceptInvitation(invitePage, {
        userId: repId, token: invited.invitationToken!, password: invitedPassword,
      }, { config }))
    } finally { await closeContext(inviteContext) }
  }
  const repState = JSON.parse(sqlValue(`SELECT json_build_object(
    'active',(SELECT count(*) FROM user_account WHERE login='${repLogin}' AND status='active'),
    'link',(SELECT count(*) FROM external_user_link l JOIN user_account u ON u.id=l.user_account_id JOIN client c ON c.id=l.client_id WHERE u.login='${repLogin}' AND c.code='${clientCode}' AND l.offboarded_at IS NULL),
    'scope',(SELECT count(*) FROM data_scope ds JOIN user_account u ON u.id=ds.user_account_id WHERE u.login='${repLogin}' AND ds.scope_kind='client' AND ds.scope_ref=(SELECT id FROM client WHERE code='${clientCode}') AND ds.withdrawn_at IS NULL)
  )::text`, 'client-rep-link-and-scope')) as { active: number; link: number; scope: number }
  if (Number(repState.active) !== 1 || Number(repState.link) !== 1) throw new Error('A-18 U-171b activation/client link readback failed.')
  if (Number(repState.scope) === 0) await uiStep('A-13 U-171b PHOSPHATE client scope', 'U-152', () => a13.grantScope(admin, {
    login: repLogin, scopeKind: 'client', scopeRef: clientCode, validFrom: '2026-07-01', reason: 'A-18 invited representative client scope.',
  }, { config }))
  readback('A-18 U-171b linked and scoped', 'U-152', `SELECT json_build_object(
    'active',(SELECT count(*) FROM user_account WHERE login='${repLogin}' AND status='active'),
    'link',(SELECT count(*) FROM external_user_link l JOIN user_account u ON u.id=l.user_account_id JOIN client c ON c.id=l.client_id WHERE u.login='${repLogin}' AND c.code='${clientCode}' AND l.offboarded_at IS NULL),
    'scope',(SELECT count(*) FROM data_scope ds JOIN user_account u ON u.id=ds.user_account_id WHERE u.login='${repLogin}' AND ds.scope_kind='client' AND ds.scope_ref=(SELECT id FROM client WHERE code='${clientCode}') AND ds.withdrawn_at IS NULL)
  )::text`, 'client-rep-final-readback', (value) => {
    const row = JSON.parse(value) as { active: number; link: number; scope: number }
    return Number(row.active) === 1 && Number(row.link) === 1 && Number(row.scope) === 1
  })

  const chainCount = sqlCount(`SELECT count(*) FROM approval_chain ac JOIN client c ON c.id=ac.scope_ref WHERE c.code='${clientCode}' AND ac.scope_kind='client' AND ac.valid_from=DATE '2026-07-01'`, 'chain-existing')
  if (chainCount === 0) await uiStep('A-14 PHOSPHATE client approval chain', 'U-152', () => a14.createChainVersion(admin, {
    client: clientName, valid_from: '2026-07-01', name: 'PHOSPHATE Run-02 July approval chain',
    stations: [
      { role: 'مشرف الموقع', kind: 'preparer', required: true, mode: 'single', sla: null },
      { role: 'رئيس القسم', kind: 'supervisor', required: true, mode: 'single', sla: 24 },
      { role: 'الموارد البشرية', kind: 'hr', required: true, mode: 'single', sla: 24 },
      { role: 'ممثل العميل', kind: 'client_rep', required: true, mode: 'single', sla: 24 },
    ],
  }, { config }))
  const chain = await uiStep('A-14 read PHOSPHATE approval chain', 'U-152', () => a14.openClientChain(admin, clientName, { config })) as { selected: string }
  if (/لا يوجد حساب نشط ومرتبط لممثل العميل|PD-714/.test(chain.selected)) throw new Error('A-14 reports the PD-714 unstaffed client-rep station warning.')
  const stationCount = sqlCount(`SELECT count(*) FROM approval_station st JOIN approval_chain ac ON ac.id=st.chain_id JOIN client c ON c.id=ac.scope_ref WHERE c.code='${clientCode}' AND ac.scope_kind='client' AND ac.valid_from=DATE '2026-07-01'`, 'approval-chain-station-readback')
  if (stationCount !== 4) throw new Error('A-14 client chain did not persist four approval stations.')
  record('A-14 client chain has active linked client representative; no PD-714', 'U-152', 'PASS', `stations=${stationCount}; warning=absent`)

  const shifts = [
    { code: 'DY', name: 'صباحي 12 ساعة', start: '06:00', end: '18:00' },
    { code: 'NG', name: 'مسائي 12 ساعة', start: '18:00', end: '06:00' },
    { code: 'HM', name: 'نصف صباحي', start: '06:00', end: '12:00' },
    { code: 'HP', name: 'نصف مسائي', start: '12:00', end: '18:00' },
    { code: 'D8', name: 'دوام 8 ساعات (مشتق)', start: '08:00', end: '16:00' },
  ]
  for (const shift of shifts) await ensureLookup(`R-1 shift ${shift.code}`, 'U-140', `SELECT count(*) FROM shift_type WHERE code='${shift.code}' AND retired_at IS NULL`, `shift-${shift.code}`,
    () => r1.createShiftType(project, shift, { config }),
    `SELECT count(*) FROM shift_type WHERE code='${shift.code}' AND retired_at IS NULL`, `shift-${shift.code}-readback`)

  const explicitCycles = [
    { code: 'B1', lengthDays: 14, anchorDate: '2026-06-28', segments: [{ shift: 'HP', days: 1 },{ shift: 'DY', days: 6 },{ shift: 'HM', days: 1 },{ shift: '', days: 6 }] },
    { code: 'B2', lengthDays: 14, anchorDate: '2026-06-28', segments: [{ shift: 'NG', days: 7 },{ shift: '', days: 7 }] },
    { code: 'B3', lengthDays: 28, anchorDate: '2026-06-28', segments: [{ shift: 'NG', days: 7 },{ shift: '', days: 7 },{ shift: 'HP', days: 1 },{ shift: 'DY', days: 6 },{ shift: 'HM', days: 1 },{ shift: '', days: 6 }] },
    { code: 'A1', lengthDays: 14, anchorDate: '2026-07-05', segments: [{ shift: 'HP', days: 1 },{ shift: 'DY', days: 6 },{ shift: 'HM', days: 1 },{ shift: '', days: 6 }] },
  ]
  const monthlyCycles: Record<string, Array<number | null>> = {
    M: [8,8,null,8,8,8,8,8,8,null,8,8,8,8,8,8,null,8,8,8,8,8,8,null,8,8,8,8,8,8,null],
    F: [null,null,null,null,6,12,12,12,12,12,12,12,12,12,null,null,null,null,6,12,12,12,12,12,12,12,12,12,null,null,null],
    T: Array.from({ length: 31 }, (_, index) => index < 27 ? 12 : null),
    KK: [12,12,12,12,12,12,12,null,null,null,null,12,12,12,12,12,12,12,12,12,null,null,null,null,null,12,12,12,12,12,12],
    MM: Array.from({ length: 31 }, () => 8),
  }
  const cycleSegments = (hours: Array<number | null>, night = false) => {
    const segments: Array<{ shift: string; days: number }> = []
    hours.forEach((value, index) => {
      const shift = value === null ? '' : value === 12 ? (night ? 'NG' : 'DY') : value === 8 ? 'D8' : (index === 0 || hours[index - 1] === null ? 'HP' : 'HM')
      const last = segments.at(-1)
      if (last?.shift === shift) last.days += 1
      else segments.push({ shift, days: 1 })
    })
    return segments
  }
  const cycles = [
    ...explicitCycles.map((cycle) => ({ ...cycle, name: cycle.code })),
    ...Object.entries(monthlyCycles).map(([code, hours]) => ({ code, name: `${code} مصدر يوليو`, lengthDays: 31, anchorDate: '2026-07-01', segments: cycleSegments(hours, code === 'KK') })),
  ]
  for (const cycle of cycles) await ensureLookup(`R-2 cycle ${cycle.code}`, 'U-140', `SELECT count(*) FROM cycle_definition WHERE code='${cycle.code}' AND retired_at IS NULL`, `cycle-${cycle.code}`,
    () => r2.createCycle(project, { ...cycle, site: siteName, department: departmentName }, { config }),
    `SELECT count(*) FROM cycle_definition WHERE code='${cycle.code}' AND retired_at IS NULL`, `cycle-${cycle.code}-readback`)
  for (const cycle of cycles) {
    const patternCode = `${cycle.code}-2026-07`
    await ensureLookup(`R-2 July roster ${patternCode}`, 'U-140', `SELECT count(*) FROM roster_pattern WHERE code='${patternCode}' AND retired_at IS NULL`, `pattern-${cycle.code}`,
      () => r2.generatePatterns(project, { cycle: cycle.code, from: '2026-07-01', to: '2026-07-31', periodKind: 'monthly_slice', patternCode }, { config }),
      `SELECT count(*) FROM roster_pattern WHERE code='${patternCode}' AND retired_at IS NULL`, `pattern-${cycle.code}-readback`)
  }

  for (const device of [
    { serial: 'BRMC225360022', name: 'Restaurant', model: 'BioTime', location: 'Restaurant' },
    { serial: 'BRMC220860113', name: 'Karaj', model: 'BioTime', location: 'Karaj' },
  ]) await ensureLookup(`A-15 device ${device.serial}`, 'U-140', `SELECT count(*) FROM device WHERE serial='${device.serial}'`, `device-${device.serial}`,
    () => a15.createDevice(project, { ...device, site: siteName }, { config }),
    `SELECT count(*) FROM device WHERE serial='${device.serial}'`, `device-${device.serial}-readback`)

  for (const employee of cohort.employees) {
    const displayName = `موظف اختبار ${employee.alias}`
    const exists = sqlCount(`SELECT count(*) FROM person WHERE name_ar='${displayName}'`, `person-${employee.alias}-before`)
    if (exists !== 0) throw new Error(`Fresh setup unexpectedly contains alias ${employee.alias}.`)
    const draft = await uiStep(`E-7 create alias ${employee.alias}`, 'U-133', () => e7.createDraft(hr, { alias: employee.alias, site: siteName, hireDate: '2026-07-01' }, { config })) as { id: string }
    if (!draft.id) throw new Error(`E-7 did not return draft ID for alias ${employee.alias}.`)
    await uiStep(`E-7 submit alias ${employee.alias}`, 'U-133', () => e7.submit(hr, { draftId: draft.id, alias: employee.alias }, { config }))
    const approval = await uiStep(`E-7 approve alias ${employee.alias}`, 'U-133', () => e7.approve(hr, { draftId: draft.id, alias: employee.alias }, { config })) as { json?: { personId?: string; masterJobNumber?: string } }
    const personId = approval.json?.personId
    const jobNumber = approval.json?.masterJobNumber
    if (!personId || !jobNumber) throw new Error(`E-7 approval did not return the in-memory business key for ${employee.alias}.`)
    readback(`E-7 alias ${employee.alias} person`, 'U-133', `SELECT count(*) FROM person WHERE name_ar='${displayName}' AND master_job_number='${jobNumber}'`, `person-${employee.alias}-readback`, (value) => value === '1')
    const payRate = employee.attendance_type === 'يوميات' ? employee.daily_rate : employee.monthly_salary
    const contract = await uiStep(`E-3 contract ${employee.alias}`, 'U-133', () => e3.createContract(hr, {
      person: jobNumber!, personId: personId!, site: siteName, department: departmentName,
      jobTitle: employee.job_title, jobTitleCode: employee.job_title_code, attendanceType: employee.attendance_type, payRate,
      effectiveFrom: '2026-07-01', isPrimary: true,
    }, { config })) as { json?: { contract?: { id?: string } } }
    const contractId = contract.json?.contract?.id
    if (!contractId) throw new Error(`E-3 did not return contract key for ${employee.alias}.`)
    readback(`E-3 contract ${employee.alias}`, 'U-133', `SELECT count(*) FROM employment_contract WHERE person_id='${personId}' AND attendance_type='${employee.attendance_type}' AND pay_rate::text='${payRate}'`, `contract-${employee.alias}-readback`, (value) => value === '1')
    await uiStep(`E-2 social security ${employee.alias}`, 'U-133', () => e2.setSsEnrolment(hr, {
      person: jobNumber!, personId: personId!, enrolled: true, enrolledFrom: '2026-07-01',
      registeredWage: employee.monthly_salary, reason: 'Run-02 source monthly salary for registered wage; no statutory contribution value inferred.',
    }, { config }))
    readback(`E-2 social security ${employee.alias}`, 'U-133', `SELECT count(*) FROM person WHERE id='${personId}' AND ss_enrolled=true AND ss_registered_wage::text='${employee.monthly_salary}'`, `ss-${employee.alias}-readback`, (value) => value === '1')
    if (employee.channel === 'cash') {
      await uiStep(`E-2 cash disbursement ${employee.alias}`, 'U-133', () => e2.setDisbursement(hr, { person: jobNumber!, personId: personId!, channel: 'cash', validFrom: '2026-07-01' }, { config }))
      readback(`E-2 cash disbursement ${employee.alias}`, 'U-133', `SELECT count(*) FROM person_disbursement_profile WHERE person_id='${personId}' AND channel='cash' AND valid_from=DATE '2026-07-01'`, `cash-${employee.alias}-readback`, (value) => value === '1')
    } else {
      const existingBankProfile = sqlValue(`SELECT count(*) FROM person_disbursement_profile WHERE person_id='${personId}' AND channel='bank' AND valid_from=DATE '2026-07-01'`, `bank-${employee.alias}-deferred-readback`)
      if (existingBankProfile !== '0') throw new Error(`Bank disbursement for ${employee.alias} exists without a source IBAN.`)
      record(`E-2 bank disbursement deferred ${employee.alias}`, 'U-133', 'SKIP', 'source names bank channel but supplies no IBAN; no bank account was invented')
    }
    if (employee.personal_allowance) {
      await uiStep(`E-3 personal allowance ${employee.alias}`, 'U-133', () => e3.addAllowance(hr, {
        person: jobNumber!, personId: personId!, contract: contractId!, scope: 'personal', amount: employee.personal_allowance,
        validFrom: '2026-07-01', reason: 'Source personal allowance BB; amount retained from the selected source row.',
      }, { config }))
      readback(`E-3 personal allowance ${employee.alias}`, 'U-133', `SELECT count(*) FROM contract_allowance WHERE employment_contract_id='${contractId}' AND scope='personal' AND amount='${employee.personal_allowance}'::numeric`, `allowance-${employee.alias}-readback`, (value) => value === '1')
    }
    const hireDate = ['E18','E20','E25','E39'].includes(employee.alias) ? '2026-06-30' : '2026-07-01'
    const reason = ['E18','E20','E25','E39'].includes(employee.alias) ? pendingHireDate : 'Run-02 source setup hire-date convention for July 2026.'
    await uiStep(`E-2 hire date ${employee.alias}`, 'U-133', () => e2.setHireDate(hr, { person: jobNumber!, personId: personId!, hireDate, reason }, { config }))
    readback(`E-2 hire date ${employee.alias}`, 'U-133', `SELECT hire_date::text FROM person WHERE id='${personId}'`, `hire-date-${employee.alias}-readback`, (value) => value === hireDate)
    await uiStep(`R-5 July pattern ${employee.alias}`, 'U-140', () => r5.assign(project, { person: jobNumber!, validFrom: '2026-07-01', contract: contractId!, pattern: `${employee.pattern}-2026-07` }, { config }))
    readback(`R-5 July pattern ${employee.alias}`, 'U-140', `SELECT count(*) FROM pattern_assignment WHERE person_id='${personId}' AND valid_from=DATE '2026-07-01'`, `pattern-assignment-${employee.alias}-readback`, (value) => value !== '0')
    people.set(employee.alias, { jobNumber, personId, displayName, contractId })
  }

  const batch = 'PHOS-JUL26-OPENING-02'
  const batchCount = sqlCount(`SELECT count(*) FROM opening_balance_batch WHERE label_ar='${batch}'`, 'opening-batch-before')
  if (batchCount === 0) await uiStep('E-9 open July opening-balance batch', 'U-133', () => e9.openBatch(hr, { asOf: '2026-07-01', label: batch, source: 'customer' }, { config }))
  readback('E-9 opening batch', 'U-133', `SELECT count(*) FROM opening_balance_batch WHERE label_ar='${batch}'`, 'opening-batch-readback', (value) => value === '1')
  const openingPlans = [
    { alias: 'E18', kind: 'leave_balance' as const, sourceRef: 'PHOS-JUL26-E18-ANNUAL', leaveType: 'إجازة سنوية', days: '14.00' },
    { alias: 'E18', kind: 'leave_balance' as const, sourceRef: 'PHOS-JUL26-E18-SICK', leaveType: 'إجازة مرضية', days: '8.17' },
    { alias: 'E20', kind: 'leave_balance' as const, sourceRef: 'PHOS-JUL26-E20-ANNUAL', leaveType: 'إجازة سنوية', days: '2.75' },
    { alias: 'E20', kind: 'leave_balance' as const, sourceRef: 'PHOS-JUL26-E20-SICK', leaveType: 'إجازة مرضية', days: '7.42' },
    { alias: 'E25', kind: 'leave_balance' as const, sourceRef: 'PHOS-JUL26-E25-ANNUAL', leaveType: 'إجازة سنوية', days: '2.00' },
    { alias: 'E25', kind: 'leave_balance' as const, sourceRef: 'PHOS-JUL26-E25-SICK', leaveType: 'إجازة مرضية', days: '8.17' },
    { alias: 'E39', kind: 'leave_balance' as const, sourceRef: 'PHOS-JUL26-E39-ANNUAL', leaveType: 'إجازة سنوية', days: '12.87' },
    { alias: 'E39', kind: 'leave_balance' as const, sourceRef: 'PHOS-JUL26-E39-SICK', leaveType: 'إجازة مرضية', days: '8.17' },
    ...['E18','E20','E25','E39','E40'].map((alias) => ({ alias, kind: 'hire_date' as const, sourceRef: `PHOS-JUL26-${alias}-HIREDATE`, hireDate: ['E18','E20','E25','E39'].includes(alias) ? '2026-06-30' : '2026-07-01' })),
  ]
  for (const plan of openingPlans) {
    const person = people.get(plan.alias)
    if (!person) throw new Error(`E-9 setup person is missing for ${plan.alias}.`)
    const before = sqlCount(`SELECT count(*) FROM opening_balance_plan p JOIN opening_balance_batch b ON b.id=p.batch_id WHERE b.label_ar='${batch}' AND p.source_ref='${plan.sourceRef}' AND p.status<>'void'`, `plan-${plan.sourceRef}-before`)
    if (before === 0) await uiStep(`E-9 opening plan ${plan.alias} ${plan.kind}`, 'U-133', () => e9.createPlan(hr, {
      batch, kind: plan.kind, person: person.displayName, sourceRef: plan.sourceRef,
      ...(plan.kind === 'leave_balance' ? { days: plan.days, leaveType: plan.leaveType, contractYearAnchor: '2026-01-01' } : { hireDate: plan.hireDate }),
      note: plan.kind === 'hire_date'
        ? `${['E18','E20','E25','E39'].includes(plan.alias) ? pendingHireDate : 'C17 client hire date remains pending; July 1 is the setup convention'}; E-9 mirror of the E-2 setup value for reconciliation.`
        : 'Source opening leave balance; days retained from the Run-01 setup input.',
    }, { config }))
    readback(`E-9 opening plan ${plan.alias} ${plan.kind}`, 'U-133', `SELECT count(*) FROM opening_balance_plan p JOIN opening_balance_batch b ON b.id=p.batch_id WHERE b.label_ar='${batch}' AND p.source_ref='${plan.sourceRef}' AND p.status<>'void'`, `plan-${plan.sourceRef}-readback`, (value) => value === '1')
  }
  const e40 = people.get('E40')!
  const advanceRef = 'PHOS-JUL26-E40-ADV-OPEN'
  const priorAdvance = sqlCount(`SELECT count(*) FROM opening_balance_plan p JOIN opening_balance_batch b ON b.id=p.batch_id WHERE b.label_ar='${batch}' AND p.source_ref='${advanceRef}' AND p.status<>'void'`, 'advance-plan-before')
  if (priorAdvance === 0) await uiStep('E-9 E40 opening advance', 'U-133', () => e9.createPlan(hr, {
    batch, kind: 'advance_plan', person: e40.displayName, sourceRef: advanceRef, amount: '3000.0000',
    voucherNo: advanceRef, channel: 'cash', installmentsTotal: '9', installmentsPosted: '5',
    note: 'Source opening advance total; voucher reference is synthetic because no source voucher key was supplied.',
  }, { config }))
  const schedule = ['300.0000','300.0000','400.0000','400.0000','200.0000','400.0000','400.0000','400.0000','200.0000']
  await uiStep('E-9 E40 advance installment schedule', 'U-133', () => e9.setPlanInstallmentAmounts(hr, { batch, sourceRef: advanceRef, amounts: schedule }, { config }))
  readback('E-9 E40 advance schedule amounts', 'U-133', `SELECT COALESCE(json_agg(i.amount::text ORDER BY i.sequence),'[]'::json)::text FROM opening_balance_installment i JOIN opening_balance_plan p ON p.id=i.plan_id JOIN opening_balance_batch b ON b.id=p.batch_id WHERE b.label_ar='${batch}' AND p.source_ref='${advanceRef}'`, 'advance-schedule-readback', (value) => JSON.stringify(JSON.parse(value)) === JSON.stringify(schedule))
  for (const plan of openingPlans.map((item) => ({ alias: item.alias, sourceRef: item.sourceRef })).concat([{ alias: 'E40', sourceRef: advanceRef }])) {
    const state = sqlCount(`SELECT count(*) FROM opening_balance_plan p JOIN opening_balance_batch b ON b.id=p.batch_id WHERE b.label_ar='${batch}' AND p.source_ref='${plan.sourceRef}' AND p.status='verified'`, `verify-${plan.sourceRef}-before`)
    if (state === 0) await uiStep(`E-9 verify opening plan ${plan.alias}`, 'U-104', () => e9.verifyPlan(payroll, { batch, sourceRef: plan.sourceRef, note: 'Reviewed against the alias-only Run-02 setup source values.' }, { config }))
    readback(`E-9 verified opening plan ${plan.alias}`, 'U-104', `SELECT count(*) FROM opening_balance_plan p JOIN opening_balance_batch b ON b.id=p.batch_id WHERE b.label_ar='${batch}' AND p.source_ref='${plan.sourceRef}' AND p.status='verified'`, `verify-${plan.sourceRef}-readback`, (value) => value === '1')
  }
  await uiStep('E-9 supply opening control totals', 'U-104', () => e9.supplyControlTotals(payroll, {
    batch, suppliedBy: 'Run-02 alias-only setup', sourceDocumentKey: 'PHOS-JUL26-OPENING',
    controls: [
      { key: 'advances_total', value: '3000.0000' }, { key: 'advances_outstanding_total', value: '1400.0000' },
      { key: 'advances_withheld_total', value: '1600.0000' }, { key: 'withheld_unvouchered_total', value: '0.0000' },
      { key: 'suspense_held_total', value: '0.0000' }, { key: 'ss_registered_wage_total', value: '0.0000' },
      { key: 'hire_date_verified_count', value: '5.0000' }, { key: 'persons_in_batch_count', value: '5.0000' },
      { key: 'in_flight_transfer_count', value: '0.0000' }, { key: 'open_review_item_count', value: '0.0000' },
      { key: 'leave_liability_days:ANNUAL', value: '31.6200' }, { key: 'leave_liability_days:SICK', value: '31.9300' },
    ],
  }, { config }))
  readback('E-9 opening control totals stored', 'U-104', `SELECT count(*) FROM migration_control_total m JOIN opening_balance_batch b ON b.id=m.batch_id WHERE b.label_ar='${batch}'`, 'opening-controls-stored-readback', (value) => Number(value) === 12)
  await uiStep('E-9 reconcile opening batch', 'U-104', () => e9.reconcileBatch(payroll, { batch }, { config }))
  readback('E-9 opening control totals matched', 'U-104', `SELECT count(*) FROM migration_control_total m JOIN opening_balance_batch b ON b.id=m.batch_id WHERE b.label_ar='${batch}' AND m.status='match'`, 'opening-controls-matched-readback', (value) => Number(value) === 12)
  readback('E-9 opening batch reconciled', 'U-104', `SELECT count(*) FROM opening_balance_batch WHERE label_ar='${batch}' AND status='reconciled'`, 'opening-reconcile-readback', (value) => value === '1')
  await uiStep('E-9 post opening batch', 'U-104', () => e9.postBatch(payroll, { batch, reason: 'Run-02 opening balances reconciled from alias-only source values.' }, { config }))
  readback('E-9 opening batch posted', 'U-104', `SELECT count(*) FROM opening_balance_batch WHERE label_ar='${batch}' AND status='posted'`, 'opening-post-readback', (value) => value === '1')

  const final = JSON.parse(sqlValue(`SELECT json_build_object(
    'persons',(SELECT count(*) FROM person WHERE name_ar LIKE 'موظف اختبار E%'),
    'contracts',(SELECT count(*) FROM employment_contract ec JOIN person p ON p.id=ec.person_id WHERE p.name_ar LIKE 'موظف اختبار E%'),
    'patterns',(SELECT count(*) FROM pattern_assignment pa JOIN person p ON p.id=pa.person_id WHERE p.name_ar LIKE 'موظف اختبار E%'),
    'scopes',(SELECT count(*) FROM data_scope ds JOIN user_account u ON u.id=ds.user_account_id WHERE u.login IN ('U-140','U-121','U-112','U-133','U-104')),
    'workflowReasons',(SELECT count(*) FROM reason_code WHERE domain='workflow' AND code LIKE 'RC-W%'),
    'leaveTiers',(SELECT count(*) FROM leave_tier),
    'openings',(SELECT count(*) FROM opening_balance_plan p JOIN opening_balance_batch b ON b.id=p.batch_id WHERE b.label_ar='${batch}' AND p.status='posted')
  )::text`, 'world-final-readback')) as Record<string, number>
  if (Number(final.persons) !== 11 || Number(final.contracts) !== 11 || Number(final.patterns) !== 11 || Number(final.openings) !== 14) throw new Error('Final world readback did not match the required setup counts.')
  record('Run-02 setup world final count readback', 'setup', 'PASS', JSON.stringify(final))
  mkdirSync(path.join(runDir, 'data'), { recursive: true, mode: 0o700 })
  writeFileSync(path.join(runDir, `data/setup-stages-${config.expectedDb}.json`), `${JSON.stringify({ database: config.expectedDb, aliases: expectedAliases, steps }, null, 2)}\n`, { mode: 0o600 })
  process.stdout.write(`SETUP WORLD PASS aliases=${people.size} openingPlans=14\n`)
} finally {
  await closeContext(adminContext)
  await closeContext(hrContext)
  await closeContext(projectContext)
  await closeContext(payrollContext)
  await browser.close()
}
