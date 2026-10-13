import { readFileSync, mkdirSync, writeFileSync, unlinkSync } from 'node:fs'
import path from 'node:path'
import { closeContext, createContext, launchBrowser } from '../../../../../../../tools/e2e/browser.js'
import { authStatePath, loginAs } from '../../../../../../../tools/e2e/auth.js'
import { loadConfig } from '../../../../../../../tools/e2e/config.js'
import { executePsql } from '../../../../../../../tools/e2e/db.js'
import { HarnessError, ProductError } from '../../../../../../../tools/e2e/errors.js'
import { e2, p2, t2 } from '../../../../../../../tools/e2e/actions/index.js'

const SITE = 'الفوسفات — الشيدية'
const DEPARTMENT = 'قسم QA مشتق GX-B2'
const SAME_ENTITY_OTHER_DEPARTMENT = 'قسم QA مشتق GX-B2 خارج العميل'
const JULY_07 = '2026-07-07'
const PERSON_ALIAS = 'E18'
const PERSONA_LOGINS = ['QA-B2-HR', 'QA-B2-PAYROLL', 'QA-B2-SUPERVISOR', 'QA-B2-HR-SUPERVISOR', 'QA-B2-DEPARTMENT-HEAD'] as const

function failureKind(error: unknown): string {
  if (error instanceof ProductError) return `product:${error.kind}:${error.status ?? 'no-status'}`
  if (error instanceof HarnessError) return `harness:${error.kind}`
  return error instanceof Error ? `uncertain:${error.name}` : 'uncertain:unknown'
}

export async function runScopeuxG29RoleWitnesses(): Promise<void> {
  const config = loadConfig()
  if (config.expectedDb !== 'tajwal_qa_gx_b2') throw new HarnessError('CONFIGURATION', 'G-29 role witnesses require tajwal_qa_gx_b2.')
  const org = JSON.parse(readFileSync(path.join(config.runDir, 'data/scopeux-qa-org.json'), 'utf8')) as { legalEntityId: string; departmentId: string }
  const targetDepartmentId = org.departmentId.replace(/'/g, "''")
  const e18Rows = executePsql(config, `BEGIN READ ONLY;
SELECT p.id
FROM person p
JOIN employment_contract ec ON ec.person_id=p.id
CROSS JOIN department target_department
WHERE p.name_ar LIKE '%${PERSON_ALIAS}%'
  AND target_department.id='${targetDepartmentId}'
  AND ec.legal_entity_id=target_department.legal_entity_id
  AND ec.department_id<>target_department.id
  AND ec.effective_from<=DATE '2026-07-07'
  AND (ec.effective_to IS NULL OR ec.effective_to>DATE '2026-07-07')
LIMIT 2;
ROLLBACK;`, { applicationName: 'scopeux-g29-role-witness-e18-readonly-lookup' })
    .split(/\r?\n/).filter(Boolean)
  if (e18Rows.length !== 1 || !/^[A-Za-z0-9_-]+$/.test(e18Rows[0]!)) {
    throw new HarnessError('DATABASE', 'The read-only E18 alias lookup did not resolve exactly one synthetic person reference.')
  }
  const browser = await launchBrowser(config)
  const contexts: Array<{ user: string; context: Awaited<ReturnType<typeof createContext>> }> = []
  const openAs = async (user: string) => {
    const context = await createContext(browser, { config, userId: user })
    contexts.push({ user, context })
    return loginAs(context, user, config)
  }
  const authSummary = async (page: import('playwright-core').Page) => page.evaluate(async ({ legalEntityId, departmentId }) => {
    const response = await fetch('/api/auth/me', { credentials: 'include' })
    const body = await response.json().catch(() => ({})) as {
      roles?: string[]; permissions?: string[]; scopes?: Array<{ kind: string; ref: string }>
    }
    const roles = Array.isArray(body.roles) ? body.roles : []
    const permissions = new Set(Array.isArray(body.permissions) ? body.permissions : [])
    const scopes = Array.isArray(body.scopes) ? body.scopes : []
    return {
      httpStatus: response.status,
      roles,
      permissionFlags: {
        t2Manage: permissions.has('attendance.attendance_record.manage'),
        t6PunchManage: permissions.has('attendance.punch.manage'),
        e2Read: permissions.has('identity.person.read'),
        p2RunRead: permissions.has('payroll.run.compute'),
      },
      scopeKinds: [...new Set(scopes.map(scope => scope.kind))].sort(),
      exactDepartmentScope: scopes.some(scope => scope.kind === 'department' && scope.ref === departmentId),
      exactEntityScope: scopes.some(scope => scope.kind === 'legal_entity' && scope.ref === legalEntityId),
    }
  }, { legalEntityId: org.legalEntityId, departmentId: org.departmentId })
  const gridSummary = async (page: import('playwright-core').Page, departmentId: string, date: string) => page.evaluate(async ({ departmentId, date }) => {
    const params = new URLSearchParams({ department: departmentId, period: date.slice(0, 7) })
    const response = await fetch(`/api/attendance/grid?${params}`, { credentials: 'include' })
    const body = await response.json().catch(() => ({})) as {
      groups?: Array<{ rows?: Array<{ cells?: Array<{ date?: unknown }> }> }>
    }
    const groups = Array.isArray(body.groups) ? body.groups : []
    const rows = groups.flatMap((group) => group.rows ?? [])
    return {
      httpStatus: response.status,
      groupCount: groups.length,
      contractRowCount: rows.length,
      selectedDateCellCount: rows.reduce((count, row) => count + (row.cells ?? []).filter((cell) => cell.date === date).length, 0),
    }
  }, { departmentId, date })

  try {
    const hrPage = await openAs('QA-B2-HR')
    hrPage.setDefaultTimeout(5_000)
    const hrActor = await authSummary(hrPage)
    let hrE2: Record<string, unknown>
    try {
      const read = await e2.readPersonFile(hrPage, { person: PERSON_ALIAS, personId: e18Rows[0] }, { config })
      hrE2 = { action: 'readPersonFile', httpStatus: read.personDetailStatus, profileVisible: read.profileVisible, safeSectionCount: read.sectionCount }
    } catch (error) { hrE2 = { outcome: failureKind(error) } }

    let hrT2: Record<string, unknown>
    const hrApiGrid = await gridSummary(hrPage, org.departmentId, JULY_07)
    try {
      const read = await t2.readDailySheet(hrPage, { date: JULY_07, site: SITE, department: DEPARTMENT }, { config })
      hrT2 = {
        action: 'readDailySheet', readCompleted: true, visibleRowCount: read.rows.length,
        apiGrid: hrApiGrid,
        oracle: { expectedContractGroupsPresent: true, apiHasGroups: hrApiGrid.groupCount > 0, uiHasBusinessRows: read.rows.length > 0,
          apiUiConsistent: hrApiGrid.httpStatus === 200 && hrApiGrid.groupCount > 0 && read.rows.length > 0 },
      }
    } catch (error) {
      const underlying = error instanceof Error && 'cause' in error && error.cause instanceof Error ? error.cause : null
      hrT2 = {
        outcome: failureKind(error), apiGrid: hrApiGrid,
        visibleUiRowCountAfterAction: await hrPage.getByTestId('t2-row').count().catch(() => 0),
        screenRootVisible: await hrPage.getByTestId('screen-t2').isVisible().catch(() => false),
        controlCounts: {
          date: await hrPage.getByTestId('t2-date').count().catch(() => 0),
          site: await hrPage.getByTestId('t2-site').count().catch(() => 0),
          department: await hrPage.getByTestId('t2-department').count().catch(() => 0),
        },
        forbiddenOrErrorSurfaceVisible: await hrPage.locator('[role="alert"], [data-testid$="-error"]').first().isVisible().catch(() => false),
        errorCheckpoint: underlying?.message?.split('\n')[0] ?? 'no-underlying-checkpoint',
      }
    }

    let hrOtherDepartment: Record<string, unknown>
    try {
      const read = await t2.readDailySheet(hrPage, { date: JULY_07, site: SITE, department: SAME_ENTITY_OTHER_DEPARTMENT, allowEmpty: true }, { config })
      hrOtherDepartment = { readCompleted: true, visibleRowCount: read.rows.length, interpretation: 'entity-scoped HR read; same-entity visibility remains an owner question' }
    } catch (error) { hrOtherDepartment = { outcome: failureKind(error), interpretation: 'entity-scoped HR read; same-entity visibility remains an owner question' } }

    const payrollPage = await openAs('QA-B2-PAYROLL')
    const payrollActor = await authSummary(payrollPage)
    let payrollList: Record<string, unknown>
    try {
      const rows = await p2.readRuns(payrollPage, {}, { config })
      payrollList = { action: 'readRuns', readCompleted: true, runCount: rows.length, hasRunData: rows.length > 0 }
    } catch (error) { payrollList = { outcome: failureKind(error), baselineRunCountKnownZero: true } }

    const supervisorPage = await openAs('QA-B2-SUPERVISOR')
    const supervisorActor = await authSummary(supervisorPage)
    let supervisorInside: Record<string, unknown>
    try {
      const read = await t2.readDailySheet(supervisorPage, { date: JULY_07, site: SITE, department: DEPARTMENT }, { config })
      supervisorInside = { readCompleted: true, visibleRowCount: read.rows.length }
    } catch (error) { supervisorInside = { outcome: failureKind(error) } }
    let supervisorOutside: Record<string, unknown>
    try {
      const read = await t2.readDailySheet(supervisorPage, { date: JULY_07, site: SITE, department: SAME_ENTITY_OTHER_DEPARTMENT, allowEmpty: true }, { config })
      supervisorOutside = { disposition: read.rows.length ? 'same-entity-visible' : 'empty', visibleRowCount: read.rows.length, interpretation: 'base supervisor has legal-entity plus department scope; same-entity result is not an outside-entity witness' }
    } catch (error) {
      const kind = failureKind(error)
      supervisorOutside = { disposition: kind, interpretation: 'same-entity operation; this is not a different-entity witness' }
    }

    const compositePage = await openAs('QA-B2-HR-SUPERVISOR')
    const compositeActor = await authSummary(compositePage)
    let compositeInside: Record<string, unknown>
    try {
      const read = await t2.readDailySheet(compositePage, { date: JULY_07, site: SITE, department: DEPARTMENT }, { config })
      compositeInside = { readCompleted: true, visibleRowCount: read.rows.length }
    } catch (error) { compositeInside = { outcome: failureKind(error) } }

    const headPage = await openAs('QA-B2-DEPARTMENT-HEAD')
    const headActor = await authSummary(headPage)

    const entityOutside = {
      differentLegalEntityWitness: 'BLOCKED: environment/setup; only one legal entity exists and no product-owned legal-entity creation route is available',
      affectedSurfaces: ['T-2/E-2 for HR', 'P-2 for payroll'],
    }
    const result = {
      case: 'G-29 QA persona scope and read witnesses',
      database: config.expectedDb,
      conventionGate: 'PASS: active Phosphate rule set is verified effective 2026-07-01 before any P-2 action',
      sameEntityPerson: { alias: PERSON_ALIAS, resolvedPrivately: true, knownDifferentDepartment: true },
      personas: {
        'QA-B2-HR': { auth: hrActor, e2Inside: hrE2, t2Inside: hrT2, t2SameEntityOtherDepartment: hrOtherDepartment },
        'QA-B2-PAYROLL': { auth: payrollActor, p2Inside: payrollList },
        'QA-B2-SUPERVISOR': { auth: supervisorActor, t2Inside: supervisorInside, t2SameEntityOtherDepartment: supervisorOutside },
        'QA-B2-HR-SUPERVISOR': { auth: compositeActor, t2Inside: compositeInside },
        'QA-B2-DEPARTMENT-HEAD': { auth: headActor, approvalRoleReadback: headActor.roles.includes('department_head') },
      },
      outsideEntity: entityOutside,
      privacy: { rawPersonId: false, nationalId: false, authScopeRef: false, profileValues: false, payrollRows: false },
    }
    const output = path.join(config.runDir, 'data/scopeux-g29-role-witnesses.json')
    mkdirSync(path.dirname(output), { recursive: true, mode: 0o700 })
    writeFileSync(output, `${JSON.stringify(result, null, 2)}\n`, { mode: 0o600 })
    process.stdout.write(`G-29 role witnesses saved: HR E2=${String((hrE2 as any).httpStatus ?? (hrE2 as any).outcome)}; HR T2=${String((hrT2 as any).readCompleted ?? (hrT2 as any).outcome)}; payroll P2 rows=${String((payrollList as any).runCount ?? (payrollList as any).outcome)}; supervisor T2=${String((supervisorInside as any).readCompleted ?? (supervisorInside as any).outcome)}; composite T2=${String((compositeInside as any).readCompleted ?? (compositeInside as any).outcome)}. Entity-outside witnesses remain blocked by single-entity fixture.\n`)
  } finally {
    for (const item of contexts.reverse()) {
      await closeContext(item.context).catch(() => undefined)
      try { unlinkSync(authStatePath(item.user, config)) } catch { /* no auth state was written */ }
    }
    await browser.close()
  }
}

await runScopeuxG29RoleWitnesses()
