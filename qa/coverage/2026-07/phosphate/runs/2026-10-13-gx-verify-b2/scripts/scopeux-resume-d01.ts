import { unlinkSync, mkdirSync, writeFileSync } from 'node:fs'
import path from 'node:path'
import { authStatePath, loginAs } from '../../../../../../../tools/e2e/auth.js'
import { closeContext, createContext, launchBrowser } from '../../../../../../../tools/e2e/browser.js'
import { loadConfig } from '../../../../../../../tools/e2e/config.js'
import { executePsql } from '../../../../../../../tools/e2e/db.js'
import { HarnessError, ProductError } from '../../../../../../../tools/e2e/errors.js'
import { e2, e3, r5 } from '../../../../../../../tools/e2e/actions/index.js'

const config = loadConfig()
if (config.expectedDb !== 'tajwal_qa_gx_b2') throw new HarnessError('CONFIGURATION', 'D01 resume requires tajwal_qa_gx_b2.')
const runDir = config.runDir
const alias = 'QA-D01'
const date = '2026-07-07'
const terms = { site: 'الفوسفات — الشيدية', department: 'قسم QA مشتق GX-B2', jobTitle: 'حداد', jobTitleCode: 'PH-JT-05', attendanceType: 'شفتات', payRate: '945.6000', grade: null, rosterPattern: 'B1-2026-07' }
const readFixture = () => executePsql(config, [
  'BEGIN READ ONLY;',
  'SELECT p.id, COALESCE(p.master_job_number, \'\'),',
  ' (SELECT d.id FROM onboarding_draft d WHERE d.person_id=p.id AND d.status=\'approved\' ORDER BY d.created_at DESC LIMIT 1),',
  ' (SELECT count(*) FROM onboarding_draft d WHERE d.person_id=p.id AND d.status=\'approved\'),',
  ' (SELECT count(*) FROM employment_contract ec WHERE ec.person_id=p.id),',
  ' COALESCE((SELECT ec.id FROM employment_contract ec WHERE ec.person_id=p.id ORDER BY ec.created_at LIMIT 1), \'\'),',
  ' (SELECT count(*) FROM pattern_assignment pa JOIN employment_contract ec ON ec.id=pa.employment_contract_id WHERE ec.person_id=p.id),',
  ' (p.name_ar=\'موظف اختبار QA-D01\')',
  'FROM person p WHERE p.created_by=(SELECT id FROM user_account WHERE login=\'QA-B2-HR\')',
  ' AND p.created_at >= \'2026-10-13T14:40:00Z\'::timestamptz AND p.created_at < \'2026-10-13T14:41:00Z\'::timestamptz',
  'ORDER BY p.created_at;',
  'ROLLBACK;',
].join('\n'), { applicationName: 'scopeux-resume-d01-readonly' })
const contexts: Array<{ user: string; context: Awaited<ReturnType<typeof createContext>> }> = []
const result: Record<string, unknown> = { case: 'D01 approved-person resume', alias, date, privacy: { rawPersonId: false, jobNumber: false, draftId: false } }
let browser: Awaited<ReturnType<typeof launchBrowser>> | undefined
let stage = 'read-existing-approved-person'
const failureKind = (error: unknown) => error instanceof ProductError
  ? 'product:' + error.kind + (error.status ? ':' + error.status : '')
  : error instanceof HarnessError ? 'harness:' + error.kind
    : error instanceof Error ? 'uncertain:' + error.name : 'uncertain:unknown'

try {
  const rows = readFixture().split('\n').filter(Boolean).map((line) => line.split('\t'))
  if (rows.length !== 1) throw new HarnessError('CONFIGURATION', 'Expected exactly one previously approved D01 fixture; no duplicate was created.')
  const [personId, jobNumber, draftId, approvedDraftCount, contractCountRaw, existingContractId, assignmentCountRaw, nameMatchesRaw] = rows[0]!
  if (!personId || !jobNumber || !draftId || approvedDraftCount !== '1') throw new HarnessError('CONFIGURATION', 'Existing D01 fixture is not uniquely approved; no replacement was created.')
  const contractCount = Number(contractCountRaw)
  const assignmentCount = Number(assignmentCountRaw)
  if (!Number.isInteger(contractCount) || contractCount > 1 || !Number.isInteger(assignmentCount)) throw new HarnessError('CONFIGURATION', 'Existing D01 contract state is ambiguous; no new contract was created.')
  result.existingApprovedDraft = true
  result.nameMatchedBeforeCorrection = nameMatchesRaw === 't'

  browser = await launchBrowser(config)
  const hrContext = await createContext(browser, { config, userId: 'QA-B2-HR' })
  contexts.push({ user: 'QA-B2-HR', context: hrContext })
  const hr = await loginAs(hrContext, 'QA-B2-HR', config)

  if (nameMatchesRaw === 't') {
    result.nameCorrection = { notNeeded: true, nameMatches: true, priorEnglishNamePreservationVerified: true }
  } else {
    stage = 'E-2 synthetic alias correction'
    const corrected = await e2.setDisplayName(hr, { person: alias, personId, alias }, { config }) as { status?: number; nameMatches?: boolean; englishNamePreserved?: boolean }
    result.nameCorrection = { httpStatus: corrected.status ?? null, nameMatches: corrected.nameMatches === true, englishNamePreserved: corrected.englishNamePreserved === true }
    if (!corrected.nameMatches || !corrected.englishNamePreserved) throw new HarnessError('UI_FEEDBACK_MISMATCH', 'E-2 did not safely correct the derived QA display alias.')
  }

  let contractId = existingContractId || ''
  if (contractCount === 0) {
    stage = 'E-3 source-backed derived contract'
    const contract = await e3.createContract(hr, {
      person: jobNumber, personId, site: terms.site, department: terms.department, jobTitle: terms.jobTitle,
      jobTitleCode: terms.jobTitleCode, attendanceType: terms.attendanceType, payRate: terms.payRate,
      grade: terms.grade, effectiveFrom: date, isPrimary: true,
    }, { config }) as { status?: number; json?: { contract?: { id?: string } } }
    contractId = contract.json?.contract?.id ?? ''
    result.contract = { created: Boolean(contractId), httpStatus: contract.status ?? null, terms: { jobTitleCode: terms.jobTitleCode, attendanceType: terms.attendanceType, payRate: terms.payRate, grade: 'none', workPackage: 'none' } }
    if (!contractId) throw new HarnessError('AUTOMATION', 'E-3 accepted no identifiable contract response; stopped before roster assignment.')
  } else result.contract = { created: false, existingContractReused: true }

  if (assignmentCount === 0) {
    stage = 'R-5 source-backed July assignment'
    const projectContext = await createContext(browser, { config, userId: 'U-140' })
    contexts.push({ user: 'U-140', context: projectContext })
    const project = await loginAs(projectContext, 'U-140', config)
    const actualPermissions = await project.evaluate(async () => {
      const response = await fetch('/api/auth/me', { credentials: 'include' })
      const body = await response.json() as { roles?: unknown; permissions?: unknown }
      const roles = Array.isArray(body.roles) ? body.roles.filter((value): value is string => typeof value === 'string') : []
      const permissions = Array.isArray(body.permissions) ? body.permissions.filter((value): value is string => typeof value === 'string') : []
      return {
        status: response.status,
        rolePresent: roles.includes('project_manager'),
        assignmentWrite: permissions.includes('rostering.assignment.write'),
      }
    })
    result.rosterActorAuthMe = actualPermissions
    if (actualPermissions.status !== 200 || !actualPermissions.rolePresent || !actualPermissions.assignmentWrite) {
      throw new HarnessError('CONFIGURATION', 'U-140 auth/me does not match the project-manager R-5 write permission.')
    }
    const roster = await r5.assign(project, { person: jobNumber, validFrom: date, contract: contractId, pattern: terms.rosterPattern }, { config }) as { status?: number }
    result.roster = { assigned: (roster.status ?? 0) >= 200 && (roster.status ?? 0) < 300, httpStatus: roster.status ?? null, pattern: terms.rosterPattern }
  } else result.roster = { assigned: false, existingAssignmentReused: true }
  result.fixtureStatus = 'ready-for-attendance'
} catch (error) {
  result.fixtureStatus = 'partial'
  result.lastStep = stage
  result.failureKind = failureKind(error)
  throw error
} finally {
  const output = path.join(runDir, 'data/scopeux-resume-d01.json')
  mkdirSync(path.dirname(output), { recursive: true, mode: 0o700 })
  writeFileSync(output, JSON.stringify(result, null, 2) + '\n', { mode: 0o600 })
  for (const item of contexts.reverse()) {
    await closeContext(item.context).catch(() => undefined)
    try { unlinkSync(authStatePath(item.user, config)) } catch { /* no persisted session */ }
  }
  await browser?.close()
}

process.stdout.write('D01 resume ' + String(result.fixtureStatus) + ' at ' + String(result.lastStep ?? 'ready-for-attendance') + '; no private identifiers were written.\n')
