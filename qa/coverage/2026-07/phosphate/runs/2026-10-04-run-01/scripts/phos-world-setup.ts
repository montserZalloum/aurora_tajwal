import { mkdirSync, writeFileSync } from 'node:fs'
import { closeContext, createContext, launchBrowser } from '/Users/montaser/projects/corex-customers/tajwal-qa-work/wt-phos/tools/e2e/browser.js'
import { loadConfig } from '/Users/montaser/projects/corex-customers/tajwal-qa-work/wt-phos/tools/e2e/config.js'
import { loginAs } from '/Users/montaser/projects/corex-customers/tajwal-qa-work/wt-phos/tools/e2e/auth.js'
import { readonlyQuery } from '/Users/montaser/projects/corex-customers/tajwal-qa-work/wt-phos/tools/e2e/sql.js'
import { a1, a2, a5, a6, a7, a13, a14, a15, r1, r2 } from '/Users/montaser/projects/corex-customers/tajwal-qa-work/wt-phos/tools/e2e/actions/index.js'

const config = loadConfig()
if (config.expectedDb !== 'tajwal_qa_phosphate') throw new Error('Phosphate setup refuses a non-phosphate QA database.')

const runDir = '/Users/montaser/projects/corex-customers/tajwal/qa/coverage/2026-07/phosphate/runs/2026-10-04-run-01'
const clientCode = 'PHOSPHATE'
const clientName = 'شركة مناجم الفوسفات الأردنية'
const contractCode = 'PHOSPHATE-2026'
const siteCode = 'PH-001'
const siteName = 'الفوسفات — الشيدية'
const departmentCode = 'PHOSPHATE'
const departmentName = 'الفوسفات'
const adminOnlyCode = (sql: string, name: string) => readonlyQuery(sql, { name, config }).result.trim()
const exists = (sql: string, name: string) => adminOnlyCode(sql, name) !== '0'
const status = (result: unknown) => Number((result as { status?: number } | null)?.status ?? 200)
const stages: Array<{ stage: string; actor: string; status: number | string; note?: string }> = []

async function stage(name: string, actor: string, action: () => Promise<unknown>, note?: string) {
  try {
    const result = await action()
    const code = status(result)
    stages.push({ stage: name, actor, status: code, ...(note ? { note } : {}) })
    process.stdout.write(`PHOS ${name} ${code}\n`)
    return code
  } catch (error) {
    const message = error instanceof Error ? error.message.replace(/\s+/g, ' ').slice(0, 240) : 'Unknown action failure'
    stages.push({ stage: name, actor, status: 'blocked', note: message })
    process.stdout.write(`PHOS ${name} BLOCKED ${message}\n`)
    return null
  }
}

function cycleSegments(hours: Array<number | null>, orientation: 'day' | 'night') {
  const full = orientation === 'night' ? 'NG' : 'DY'
  const halfStart = orientation === 'night' ? 'HP' : 'HP'
  const halfEnd = orientation === 'night' ? 'HM' : 'HM'
  const shifts = hours.map((value, index) => {
    if (value === null) return ''
    if (value === 12) return full
    if (value === 8) return 'D8'
    if (value === 6) return index === 0 || hours[index - 1] === null ? halfStart : halfEnd
    throw new Error(`Unsupported source day length ${value}`)
  })
  const segments: Array<{ shift: string; days: number }> = []
  for (const shift of shifts) {
    const prior = segments.at(-1)
    if (prior?.shift === shift) prior.days += 1
    else segments.push({ shift, days: 1 })
  }
  return segments
}

const browser = await launchBrowser(config)
const adminContext = await createContext(browser, { config, userId: 'U-152' })
const projectContext = await createContext(browser, { config, userId: 'U-140' })
const hrContext = await createContext(browser, { config, userId: 'U-133' })
try {
  const admin = await loginAs(adminContext, 'U-152', config)
  const project = await loginAs(projectContext, 'U-140', config)
  const hr = await loginAs(hrContext, 'U-133', config)

  if (!exists(`SELECT count(*) FROM client WHERE code='${clientCode}'`, 'phos-client-precheck')) {
    await stage('A-1 client', 'U-152/admin', () => a1.createClient(admin, { code: clientCode, nameAr: clientName }, { config, evidence: 'shot', evidenceKey: 'PHOS-A1-client' }))
  } else stages.push({ stage: 'A-1 client', actor: 'U-152/admin', status: 'already-present' })
  if (!exists(`SELECT count(*) FROM commercial_contract WHERE code='${contractCode}'`, 'phos-contract-precheck')) {
    await stage('A-1 commercial contract', 'U-152/admin', () => a1.createCommercialContract(admin, {
      clientCode, code: contractCode, validFrom: '2026-01-01', validTo: '2026-12-31',
    }, { config, evidence: 'shot', evidenceKey: 'PHOS-A1-commercial-contract' }), 'Validity is the documented 2026 convention.')
  } else stages.push({ stage: 'A-1 commercial contract', actor: 'U-152/admin', status: 'already-present' })

  if (!exists(`SELECT count(*) FROM site WHERE code='${siteCode}'`, 'phos-site-precheck')) {
    await stage('A-2 site', 'U-152/admin', () => a2.createSite(admin, {
      client: clientCode, code: siteCode, nameAr: siteName,
    }, { config, evidence: 'shot', evidenceKey: 'PHOS-A2-site' }), 'No location or profile supplied; the journey specifies system default profile.')
  } else stages.push({ stage: 'A-2 site', actor: 'U-152/admin', status: 'already-present' })
  if (!exists(`SELECT count(*) FROM department WHERE code='${departmentCode}'`, 'phos-department-precheck')) {
    await stage('A-2 department', 'U-152/admin', () => a2.createDepartment(admin, {
      site: siteCode, code: departmentCode, nameAr: departmentName, openedOn: '2026-07-01',
    }, { config, evidence: 'shot', evidenceKey: 'PHOS-A2-department' }))
  } else stages.push({ stage: 'A-2 department', actor: 'U-152/admin', status: 'already-present' })

  const workaround = 'WORKAROUND: p0 seed has no data_scope rows; grant minimal PHOSPHATE scope for this July coverage run.'
  const scopes = [
    // R-1/R-2 shift and cycle catalogue queries scope only by legal entity. The p0
    // seed has no staff scopes, so the named site scope alone still fails closed.
    { login: 'U-140', scopeKind: 'legal_entity' as const },
    // The same p0 gap affects site pickers and the employee, attendance, and payroll
    // screens; their owner roles need the one QA legal entity to read the PHOSPHATE world.
    { login: 'U-140', scopeKind: 'site' as const, scopeRef: siteCode },
    { login: 'U-121', scopeKind: 'legal_entity' as const },
    { login: 'U-121', scopeKind: 'site' as const, scopeRef: siteCode },
    { login: 'U-112', scopeKind: 'legal_entity' as const },
    { login: 'U-112', scopeKind: 'department' as const, scopeRef: departmentCode },
    { login: 'U-133', scopeKind: 'legal_entity' as const },
    { login: 'U-133', scopeKind: 'site' as const, scopeRef: siteCode },
    { login: 'U-104', scopeKind: 'legal_entity' as const },
    { login: 'U-104', scopeKind: 'site' as const, scopeRef: siteCode },
    { login: 'U-171', scopeKind: 'client' as const, scopeRef: clientCode },
  ]
  for (const grant of scopes) {
    const scopedRef = grant.scopeKind === 'legal_entity'
      ? 'default_legal_entity_id()'
      : `(SELECT id FROM ${grant.scopeKind} WHERE code='${grant.scopeRef}')`
    const hasScope = exists(`SELECT count(*) FROM data_scope ds JOIN user_account ua ON ua.id=ds.user_account_id
      WHERE ua.login='${grant.login}' AND ds.scope_kind='${grant.scopeKind}' AND ds.scope_ref=${scopedRef}
      AND ds.valid_from=DATE '2026-07-01' AND ds.withdrawn_at IS NULL`, `phos-scope-${grant.login}-${grant.scopeKind}`)
    if (!hasScope) await stage(`A-13 scope ${grant.login}/${grant.scopeKind}`, 'U-152/admin', () => a13.grantScope(admin, {
      login: grant.login, scopeKind: grant.scopeKind, ...(grant.scopeRef ? { scopeRef: grant.scopeRef } : {}), validFrom: '2026-07-01', reason: workaround,
    }, { config }))
    else stages.push({ stage: `A-13 scope ${grant.login}/${grant.scopeKind}`, actor: 'U-152/admin', status: 'already-present', note: workaround })
  }

  const jobTitles = ['ميكانيكي', 'طاهي', 'عامل نظافه', 'مشحم', 'حداد', 'سائق غارفة', 'كهربائي', 'مراسل', 'مراقب حداد وصيانة']
  for (let index = 0; index < jobTitles.length; index += 1) {
    const code = `PH-JT-${String(index + 1).padStart(2, '0')}`
    if (!exists(`SELECT count(*) FROM job_title WHERE code='${code}' AND archived_at IS NULL`, `phos-title-${code}`)) {
      await stage(`A-5 job title ${code}`, 'U-133/hr', () => a5.createJobTitle(hr, { code, nameAr: jobTitles[index]! }, { config }))
    } else stages.push({ stage: `A-5 job title ${code}`, actor: 'U-133/hr', status: 'already-present' })
  }

  const banks = [
    ['PH-BANK-HOUSING', 'بنك الاسكان'],
    ['PH-BANK-ARABI', 'البنك العربي'],
    ['PH-BANK-ARABIC', 'بنك العربي'],
  ] as const
  for (const [code, nameAr] of banks) {
    if (!exists(`SELECT count(*) FROM bank WHERE code='${code}' AND archived_at IS NULL`, `phos-bank-${code}`)) {
      await stage(`A-6 bank ${code}`, 'U-152/admin', () => a6.createLookup(admin, {
        domain: 'banks', label: 'البنوك', nameLabel: 'البنك', code, nameAr,
      }, { config }))
    } else stages.push({ stage: `A-6 bank ${code}`, actor: 'U-152/admin', status: 'already-present' })
  }

  if (!exists("SELECT count(*) FROM leave_type WHERE code='ANNUAL' AND archived_at IS NULL", 'phos-leave-annual')) await stage('A-7 annual leave type', 'U-133/hr', () => a7.createType(hr, {
    code: 'ANNUAL', name: 'إجازة سنوية', annualEntitlement: '14', accrualRule: 'annual_grant',
    windowKind: 'per_contract_year', carriesOver: true, requiresDocument: false, tiers: [],
  }, { config }))
  else stages.push({ stage: 'A-7 annual leave type', actor: 'U-133/hr', status: 'already-present' })
  if (!exists("SELECT count(*) FROM leave_type WHERE code='SICK' AND archived_at IS NULL", 'phos-leave-sick')) await stage('A-7 sick leave type', 'U-133/hr', () => a7.createType(hr, {
    code: 'SICK', name: 'إجازة مرضية', annualEntitlement: '14', accrualRule: 'monthly_pro_rata',
    windowKind: 'per_contract_year', carriesOver: true, requiresDocument: true, tiers: [],
  }, { config }), 'WORKAROUND: carry-over enabled because E-9 refuses the source opening balance when the leave type does not carry over; no pay tier invented.')
  else stages.push({ stage: 'A-7 sick leave type', actor: 'U-133/hr', status: 'already-present' })

  const shifts = [
    { code: 'DY', name: 'صباحي 12 ساعة', start: '06:00', end: '18:00' },
    { code: 'NG', name: 'مسائي 12 ساعة', start: '18:00', end: '06:00' },
    { code: 'HM', name: 'نصف صباحي', start: '06:00', end: '12:00' },
    { code: 'HP', name: 'نصف مسائي', start: '12:00', end: '18:00' },
    { code: 'D8', name: 'دوام 8 ساعات (مشتق)', start: '08:00', end: '16:00' },
  ]
  for (const shift of shifts) {
    if (!exists(`SELECT count(*) FROM shift_type WHERE code='${shift.code}' AND retired_at IS NULL`, `phos-shift-${shift.code}`)) await stage(`R-1 shift ${shift.code}`, 'U-140/project_manager', () => r1.createShiftType(project, shift, { config }))
    else stages.push({ stage: `R-1 shift ${shift.code}`, actor: 'U-140/project_manager', status: 'already-present' })
  }

  const explicitCycles = [
    { code: 'B1', lengthDays: 14, anchorDate: '2026-06-28', segments: [{ shift: 'HP', days: 1 }, { shift: 'DY', days: 6 }, { shift: 'HM', days: 1 }, { shift: '', days: 6 }] },
    { code: 'B2', lengthDays: 14, anchorDate: '2026-06-28', segments: [{ shift: 'NG', days: 7 }, { shift: '', days: 7 }] },
    { code: 'B3', lengthDays: 28, anchorDate: '2026-06-28', segments: [{ shift: 'NG', days: 7 }, { shift: '', days: 7 }, { shift: 'HP', days: 1 }, { shift: 'DY', days: 6 }, { shift: 'HM', days: 1 }, { shift: '', days: 6 }] },
    { code: 'A1', lengthDays: 14, anchorDate: '2026-07-05', segments: [{ shift: 'HP', days: 1 }, { shift: 'DY', days: 6 }, { shift: 'HM', days: 1 }, { shift: '', days: 6 }] },
  ]
  for (const cycle of explicitCycles) {
    if (!exists(`SELECT count(*) FROM cycle_definition WHERE code='${cycle.code}' AND retired_at IS NULL`, `phos-cycle-${cycle.code}`)) await stage(`R-2 cycle ${cycle.code}`, 'U-140/project_manager', () => r2.createCycle(project, {
      ...cycle, name: cycle.code, site: siteName, department: departmentName,
    }, { config }))
    else stages.push({ stage: `R-2 cycle ${cycle.code}`, actor: 'U-140/project_manager', status: 'already-present' })
  }

  const sourcePatterns = {
    M: [8,8,null,8,8,8,8,8,8,null,8,8,8,8,8,8,null,8,8,8,8,8,8,null,8,8,8,8,8,8,null],
    F: [null,null,null,null,6,12,12,12,12,12,12,12,12,12,null,null,null,null,6,12,12,12,12,12,12,12,12,12,null,null,null],
    T: Array.from({ length: 31 }, (_, i) => i < 27 ? 12 : null),
    KK: [12,12,12,12,12,12,12,null,null,null,null,12,12,12,12,12,12,12,12,12,null,null,null,null,null,12,12,12,12,12,12],
    MM: Array.from({ length: 31 }, () => 8),
  } as const
  for (const [code, hours] of Object.entries(sourcePatterns)) {
    const orientation = code === 'KK' ? 'night' : 'day'
    const segments = cycleSegments([...hours], orientation)
    if (!exists(`SELECT count(*) FROM cycle_definition WHERE code='${code}' AND retired_at IS NULL`, `phos-cycle-${code}`)) await stage(`R-2 cycle ${code}`, 'U-140/project_manager', () => r2.createCycle(project, {
      code, name: `${code} مصدر يوليو`, site: siteName, department: departmentName,
      lengthDays: 31, anchorDate: '2026-07-01', segments,
    }, { config }), `Generated from the listed daily-hour pattern. ${code === 'M' || code === 'MM' ? 'D8 uses a derived 08:00–16:00 roster window because the workbook supplies hours, not shift clocks.' : ''}`)
    else stages.push({ stage: `R-2 cycle ${code}`, actor: 'U-140/project_manager', status: 'already-present' })
  }

  const allCodes = ['B1','B2','B3','A1','M','F','T','KK','MM']
  const patterns = new Set<string>()
  for (const code of allCodes) {
    const patternCode = `${code}-2026-07`
    const found = adminOnlyCode(`SELECT count(*) FROM roster_pattern WHERE code='${patternCode}' AND retired_at IS NULL`, `phos-pattern-${code}`) !== '0'
    if (!found) await stage(`R-2 July pattern ${patternCode}`, 'U-140/project_manager', () => r2.generatePatterns(project, {
      cycle: code, from: '2026-07-01', to: '2026-07-31', periodKind: 'monthly_slice', patternCode,
    }, { config }))
    else stages.push({ stage: `R-2 July pattern ${patternCode}`, actor: 'U-140/project_manager', status: 'already-present' })
    patterns.add(patternCode)
  }

  for (const device of [
    { serial: 'BRMC225360022', name: 'Restaurant', model: 'BioTime', location: 'Restaurant' },
    { serial: 'BRMC220860113', name: 'Karaj', model: 'BioTime', location: 'Karaj' },
  ]) {
    if (!exists(`SELECT count(*) FROM device WHERE serial='${device.serial}'`, `phos-device-${device.serial}`)) {
      await stage(`A-15 device ${device.name}`, 'U-140/project_manager', () => a15.createDevice(project, { ...device, site: siteName }, { config }))
    } else stages.push({ stage: `A-15 device ${device.name}`, actor: 'U-140/project_manager', status: 'already-present' })
  }

  if (!exists(`SELECT count(*) FROM approval_chain ac JOIN client c ON c.id=ac.scope_ref
      WHERE c.code='${clientCode}' AND ac.scope_kind='client' AND ac.valid_from=DATE '2026-07-01'
      AND ac.legal_entity_id=default_legal_entity_id()`, 'phos-chain-precheck')) {
    await stage('A-14 initial client approval chain', 'U-152/admin', () => a14.createChainVersion(admin, {
      client: clientName,
      valid_from: '2026-07-01',
      name: 'PHOSPHATE July daily-sheet approvals',
      stations: [
        { role: 'مشرف الموقع', kind: 'preparer', required: true, mode: 'single', sla: null },
        { role: 'رئيس القسم', kind: 'supervisor', required: true, mode: 'single', sla: 24 },
        { role: 'الموارد البشرية', kind: 'hr', required: true, mode: 'single', sla: 24 },
        { role: 'ممثل العميل', kind: 'client_rep', required: true, mode: 'single', sla: 24 },
      ],
    }, { config, evidence: 'shot', evidenceKey: 'PHOS-A14-chain' }))
  } else stages.push({ stage: 'A-14 initial client approval chain', actor: 'U-152/admin', status: 'already-present' })

  const readback = JSON.parse(adminOnlyCode(`SELECT json_build_object(
    'database',current_database(),
    'client', (SELECT count(*) FROM client WHERE code='${clientCode}'),
    'commercialContract',(SELECT count(*) FROM commercial_contract WHERE code='${contractCode}'),
    'site',(SELECT count(*) FROM site WHERE code='${siteCode}'),
    'department',(SELECT count(*) FROM department WHERE code='${departmentCode}'),
    'jobTitles',(SELECT count(*) FROM job_title WHERE code LIKE 'PH-JT-%' AND archived_at IS NULL),
    'banks',(SELECT count(*) FROM bank WHERE code LIKE 'PH-BANK-%' AND archived_at IS NULL),
    'patterns',(SELECT count(*) FROM roster_pattern WHERE code IN ('B1-2026-07','B2-2026-07','B3-2026-07','A1-2026-07','M-2026-07','F-2026-07','T-2026-07','KK-2026-07','MM-2026-07') AND retired_at IS NULL),
    'devices',(SELECT count(*) FROM device WHERE serial IN ('BRMC225360022','BRMC220860113'))
  )::text`, 'phos-world-readback')) as Record<string, unknown>

  mkdirSync(`${runDir}/data`, { recursive: true })
  const result = {
    database: config.expectedDb,
    businessWrites: '@tajwal/e2e/actions only',
    actors: { admin: 'U-152', projectManager: 'U-140', hr: 'U-133' },
    site: siteCode,
    department: departmentCode,
    scopeWorkaround: workaround,
    cycles: allCodes,
    patterns: [...patterns],
    leaveTypes: ['ANNUAL','SICK'],
    stages,
    readback,
  }
  writeFileSync(`${runDir}/data/world-setup.json`, `${JSON.stringify(result, null, 2)}\n`, { mode: 0o600 })
  process.stdout.write(`PHOS WORLD READBACK ${JSON.stringify(readback)}\n`)
} finally {
  await closeContext(adminContext)
  await closeContext(projectContext)
  await closeContext(hrContext)
  await browser.close()
}
